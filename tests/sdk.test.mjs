import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import { flush, instrument, normalizeResponse, withTask } from "../sdk/index.mjs";

async function ingestionServer(context) {
  const payloads = [];
  const server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    payloads.push(JSON.parse(Buffer.concat(chunks).toString("utf8")));
    response.writeHead(202, { "content-type": "application/json" });
    response.end('{"accepted":1}');
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  context.after(() => new Promise((resolve) => server.close(resolve)));
  const { port } = server.address();
  return { payloads, endpoint: `http://127.0.0.1:${port}/api/ingest` };
}

test("normalizes usage from OpenAI, OpenRouter, Anthropic, Groq, Together and Gemini responses", () => {
  const openai = normalizeResponse({ model: "gpt-5.6-sol", usage: { input_tokens: 100, input_tokens_details: { cached_tokens: 40 }, output_tokens: 20 } });
  const anthropic = normalizeResponse({ model: "claude-sonnet-5", usage: { input_tokens: 80, cache_read_input_tokens: 30, output_tokens: 12 } });
  const google = normalizeResponse({ modelVersion: "gemini-3.1-pro-preview", usageMetadata: { promptTokenCount: 70, cachedContentTokenCount: 20, candidatesTokenCount: 9 } });
  const openrouter = normalizeResponse({ model: "openai/gpt-4o-mini", usage: { prompt_tokens: 194, prompt_tokens_details: { cached_tokens: 10 }, completion_tokens: 2, cost: 0.95 } }, {}, { provider: "openrouter" });
  const groq = normalizeResponse({ model: "llama-3.3-70b-versatile", usage: { input_tokens: 82, input_tokens_details: { cached_tokens: 17 }, output_tokens: 266 } }, {}, { provider: "groq" });
  const together = normalizeResponse({ model: "Qwen/Qwen3.5-9B", usage: { prompt_tokens: 123, completion_tokens: 103 } }, {}, { provider: "together" });

  assert.deepEqual([openai.provider, anthropic.provider, google.provider, openrouter.provider, groq.provider, together.provider], ["openai", "anthropic", "google", "openrouter", "groq", "together"]);
  assert.deepEqual([openai.cached_tokens, anthropic.cached_tokens, google.cached_tokens, openrouter.cached_tokens, groq.cached_tokens], [40, 30, 20, 10, 17]);
  // no cached tokens for Together
  assert.deepEqual([together.input_tokens, together.output_tokens], [123, 103]);
});
test("uses provider-reported cost when available", () => {
  const openrouter = normalizeResponse({ model: "openai/gpt-4o-mini", usage: { prompt_tokens: 194, completion_tokens: 2, cost: 0.95 } }, {}, { provider: "openrouter" });
  const groq = normalizeResponse({ model: "llama-3.3-70b-versatile", usage: { input_tokens: 82, output_tokens: 266 } }, {}, { provider: "groq" });
  const together = normalizeResponse({ model: "Qwen/Qwen3.5-9B", usage: { prompt_tokens: 123, completion_tokens: 123 } }, {}, { provider: "together" });

  assert.deepEqual([openrouter.cost_usd, groq.cost_usd, together.cost_usd], [0.95, null, null]);
});

test("falls back to custom for ambiguous models without an explicit provider", () => {
  const result = normalizeResponse({model: "Qwen/Qwen3.5-9B", usage: {}, });

  assert.equal(result.provider, "custom");
});

test("the same ambiguous model can belong to different providers", () => {
  const model = "Qwen/Qwen3.5-9B";

  const groq = normalizeResponse({ model, usage: {} }, {}, { provider: "groq" });
  const together = normalizeResponse({ model, usage: {} }, {}, { provider: "together" });

  assert.deepEqual([groq.provider, together.provider], ["groq", "together"]);
});

test("instruments an SDK client without retaining prompts", async (context) => {
  const sink = await ingestionServer(context);
  const fake = {
    responses: {
      async create(request) {
        return { id: "resp_1", model: request.model, output_text: "private output", usage: { input_tokens: 10, output_tokens: 4 } };
      },
    },
  };
  const client = instrument(fake, { endpoint: sink.endpoint, provider: "openai", project: "Agent" });
  await client.responses.create({ model: "gpt-5.6-sol", input: "private prompt" });
  await flush();
  assert.equal(sink.payloads.length, 1);
  assert.equal(sink.payloads[0].project, "Agent");
  assert.equal(sink.payloads[0].input_tokens, 10);
  assert.doesNotMatch(JSON.stringify(sink.payloads), /private prompt|private output/);
});

test("buffers every model call into one anonymous task outcome", async (context) => {
  const sink = await ingestionServer(context);
  const fake = {
    messages: {
      async create(request) {
        return { id: `msg_${request.part}`, model: "claude-sonnet-5", usage: { input_tokens: 20, output_tokens: 5 } };
      },
    },
  };
  const client = instrument(fake, { provider: "anthropic", project: "Support" });
  await withTask({ id: "eval-42", endpoint: sink.endpoint, testsPassed: true, quality: 96 }, async () => {
    await client.messages.create({ part: 1, messages: [{ role: "user", content: "secret one" }] });
    await client.messages.create({ part: 2, messages: [{ role: "user", content: "secret two" }] });
  });
  assert.equal(sink.payloads.length, 1);
  assert.equal(sink.payloads[0].length, 2);
  assert.equal(sink.payloads[0][0].task, "eval-42");
  assert.equal(sink.payloads[0][0].success, true);
  assert.equal(sink.payloads[0][1].success, undefined);
  assert.doesNotMatch(JSON.stringify(sink.payloads), /secret one|secret two/);
});
