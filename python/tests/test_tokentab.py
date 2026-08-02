import json
import pathlib
import sys
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

sys.path.insert(0, str(pathlib.Path(__file__).parents[1] / "src"))

from tokentab import flush, instrument, normalize_response, task  # noqa: E402


class Sink(BaseHTTPRequestHandler):
    payloads = []

    def do_POST(self):
        length = int(self.headers.get("content-length", 0))
        self.payloads.append(json.loads(self.rfile.read(length)))
        self.send_response(202)
        self.end_headers()

    def log_message(self, *_):
        pass


class FakeResponses:
    def create(self, **request):
        return {
            "id": "resp_python",
            "model": request["model"],
            "output_text": "private output",
            "usage": {"input_tokens": 12, "output_tokens": 3},
        }


class FakeClient:
    responses = FakeResponses()


class TokenTabTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        Sink.payloads = []
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), Sink)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.endpoint = f"http://127.0.0.1:{cls.server.server_port}/api/ingest"

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def test_normalizes_provider_usage(self):
        event = normalize_response({
            "model": "gemini-3.1-pro-preview",
            "usageMetadata": {"promptTokenCount": 20, "candidatesTokenCount": 4},
        })
        self.assertEqual(event["provider"], "google")
        self.assertEqual(event["input_tokens"], 20)

    def test_task_records_metadata_without_content(self):
        Sink.payloads = []
        client = instrument(FakeClient(), project="Python agent")
        with task("python-eval-1", endpoint=self.endpoint, tests_passed=True):
            client.responses.create(model="gpt-5.6-sol", input="private prompt")
        self.assertEqual(len(Sink.payloads), 1)
        event = Sink.payloads[0]
        self.assertEqual(event["task"], "python-eval-1")
        self.assertTrue(event["success"])
        self.assertNotIn("private prompt", json.dumps(event))
        self.assertNotIn("private output", json.dumps(event))

    def test_flush_waits_for_background_delivery(self):
        Sink.payloads = []
        client = instrument(FakeClient(), project="Python agent", endpoint=self.endpoint)
        client.responses.create(model="gpt-5.6-sol", input="never serialized")
        flush()
        self.assertEqual(len(Sink.payloads), 1)
        self.assertNotIn("never serialized", json.dumps(Sink.payloads[0]))


if __name__ == "__main__":
    unittest.main()
