# TokenTab for Python

Zero-dependency, metadata-only instrumentation for OpenAI, Anthropic, Gemini,
and compatible Python clients.

```bash
pip install "tokentab-ai @ git+https://github.com/adididitagain/tokentab.git@v1.0.0#subdirectory=python"
```

```python
from openai import OpenAI
from tokentab import flush, instrument, task

client = instrument(OpenAI(), project="support-agent")

with task("eval-42", tests_passed=True):
    client.responses.create(model="gpt-5.6-sol", input="private prompt")

flush()
```

Prompts and responses are never sent to TokenTab. Run `tokentab dashboard`
from the JavaScript package to start the loopback-only local ingestion engine.
If the engine is unavailable, instrumentation does not break the application by
default; pass `strict=True` in tests when delivery must be enforced.
