# TokenTab

<p align="center">
  <img src="https://raw.githubusercontent.com/adididitagain/tokentab/main/.github/assets/tokentab-demo.gif" alt="TokenTab comparing LLM API costs and launching its private local dashboard" width="850">
</p>

[![CI](https://github.com/adididitagain/tokentab/actions/workflows/ci.yml/badge.svg)](https://github.com/adididitagain/tokentab/actions/workflows/ci.yml)
[![release](https://img.shields.io/github/v/release/adididitagain/tokentab)](https://github.com/adididitagain/tokentab/releases/latest)
[![license](https://img.shields.io/badge/license-MIT-111111)](LICENSE)

**Know what every LLM task costs—and whether the cheaper model still works.**

TokenTab is a fast, local-first cost calculator, live token tracker, quality gate,
CLI, and browser dashboard for OpenAI, Anthropic, Gemini, and custom providers.
It records usage metadata, not prompts or responses.

[Try the web calculator](https://tokentab-mu.vercel.app) ·
[Read the privacy contract](docs/PRIVACY.md) ·
[See the eval format](examples/evals.json)

## Why TokenTab

- **One-line instrumentation.** Wrap JavaScript or Python SDK clients and capture
  real response token counts immediately.
- **Effective cost.** Compare cost per successful task, retries, latency, tests,
  and quality—not just cheap tokens.
- **Honest recommendations.** A cheaper model is “verified” only after at least
  30 paired tasks and a 95% confidence-bound quality gate.
- **Three ways to measure.** Instant SDK events, official OpenAI/Anthropic
  organization usage sync, or local CSV imports.
- **Local by design.** The engine binds to `127.0.0.1`; credentials stay in the
  environment and raw model content is rejected by ingestion.
- **Useful everywhere.** Human dashboard, calculator CLI, JSON output, and a
  GitHub Actions job summary with an optional budget gate.

## Two-minute start

Node.js 22.12 or newer:

```bash
npx --yes --package=github:adididitagain/tokentab#v1.0.0 tokentab dashboard
```

That opens the private dashboard at
[`http://127.0.0.1:3737`](http://127.0.0.1:3737). No account or email is
required. Until the npm registry release is approved, install the CLI globally
from the tagged GitHub source archive if preferred:

```bash
npm install --global https://github.com/adididitagain/tokentab/releases/download/v1.0.0/tokentab-ai-1.0.0.tgz
tokentab dashboard
```

The hosted site uses demonstration data. Live usage exists only in the local
dashboard launched by the CLI.

### Private live dashboard

<p align="center">
  <img src="https://raw.githubusercontent.com/adididitagain/tokentab/main/.github/assets/tokentab-dashboard.gif" alt="TokenTab moving through live spend, project attribution, and quality-aware efficiency views" width="760">
</p>

## Automatic JavaScript tracking

```bash
npm install https://github.com/adididitagain/tokentab/releases/download/v1.0.0/tokentab-ai-1.0.0.tgz openai
```

```js
import OpenAI from "openai";
import { flush, instrument, withTask } from "tokentab-ai";

const openai = instrument(new OpenAI(), { project: "support-agent" });

await withTask({ id: "ticket-42", testsPassed: true }, async () => {
  await openai.responses.create({
    model: "gpt-5.6-terra",
    input: "This request reaches OpenAI, but never TokenTab.",
  });
});

await flush();
```

The same wrapper recognizes usage responses from Anthropic and Gemini clients.
For an unlisted provider, pass `{ provider: "groq" }`; reported provider cost is
used when present, otherwise TokenTab still tracks tokens and outcomes.

## Automatic Python tracking

```bash
pip install "tokentab-ai @ git+https://github.com/adididitagain/tokentab.git@v1.0.0#subdirectory=python"
```

```python
from openai import OpenAI
from tokentab import flush, instrument, task

client = instrument(OpenAI(), project="support-agent")

with task("ticket-42", tests_passed=True):
    client.responses.create(
        model="gpt-5.6-terra",
        input="Private model input",
    )

flush()
```

Both SDKs are dependency-free and fail open by default: if the local dashboard
is not running, instrumentation does not break the application. Use `strict`
inside tests when delivery must be enforced.

## Quality-aware cross-provider evals

Create deterministic cases like [`examples/evals.json`](examples/evals.json),
set inference keys for the providers you selected, and run:

```bash
export OPENAI_API_KEY="..."
export ANTHROPIC_API_KEY="..."
export GEMINI_API_KEY="..."

tokentab eval \
  --file examples/evals.json \
  --models gpt-5.6-terra,claude-sonnet-5,gemini-3.5-flash \
  --allow-provider-data
```

The consent flag is mandatory because eval inputs must reach the selected model
providers. TokenTab scores outputs in memory, stores only metadata and pass/fail,
and never uses another model as a hidden judge.

Supported assertions are `exact`, `contains`, `regex`, and `json-valid`.
Ten paired cases can produce an **observed** recommendation. At 30 paired cases,
the alternative is **verified** only when the lower end of its 95% confidence
interval stays within five percentage points of the current model and its test
pass rate does not regress. Configure thresholds with
`TOKENTAB_MIN_OBSERVED_TASKS`, `TOKENTAB_MIN_VERIFIED_TASKS`, and
`TOKENTAB_QUALITY_TOLERANCE`.

## Official usage sync

Provider reporting APIs are useful for organization-wide reconciliation. They
can lag behind live requests, so SDK events are the instant path.

```bash
tokentab onboard --workspace "Acme AI"

export OPENAI_ADMIN_KEY="..."
tokentab connect openai

export ANTHROPIC_ADMIN_KEY="..."
tokentab connect anthropic
```

An email cannot authorize an AI account. Each provider credential is explicit,
read from the current process, sent only to that provider's official API, and
never persisted.

## Calculator and comparison CLI

```bash
tokentab calculate \
  --model gpt-5.6-terra \
  --input 18000 --cached 8000 --output 2000 --requests 12000

tokentab compare \
  --input 18000 --cached 8000 --output 2000 --requests 12000 \
  --providers openai,anthropic,google
```

Use `--batch` for eligible asynchronous batch rates and `--json` for scripts.
Long-context pricing is applied per request before multiplying by volume.

Historical exports remain available as a local fallback:

```bash
tokentab analyze --file examples/usage.csv
```

## GitHub Actions report and budget gate

After running instrumented tests, add a Markdown report to the job summary and
optionally fail when spend exceeds a limit:

```yaml
- run: tokentab ci --fail-over 25
  env:
    TOKENTAB_HOME: ${{ runner.temp }}/tokentab
```

See the complete [`examples/github-actions.yml`](examples/github-actions.yml).

## What is stored

```text
provider · model · project · token counts · cost · timestamp
anonymous task ID · pass/fail · attempts · duration · tests · quality score
```

Top-level `prompt`, `response`, `messages`, `content`, and `code` fields are
rejected. The state file is `~/.tokentab/state.json` with user-only permissions.
See [the privacy contract](docs/PRIVACY.md) and
[threat model](docs/THREAT_MODEL.md) before production adoption.

## Pricing data

Rates in [`data/pricing.json`](data/pricing.json) are USD per million tokens and
include cache-read pricing, context/output limits, batch eligibility, and
long-context rules. A weekly workflow checks freshness and official source
reachability.

- [OpenAI API pricing](https://openai.com/api/pricing/)
- [Anthropic model pricing](https://platform.claude.com/docs/en/about-claude/pricing)
- [Google Gemini API pricing](https://ai.google.dev/gemini-api/docs/pricing)

Catalog estimates are list-price guidance, not an invoice. Negotiated pricing,
regional taxes, tools, storage, and non-text modalities can differ.

## Contributing

Pricing corrections, provider response adapters, eval assertions, and small
reproducible improvements are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md),
the [code of conduct](CODE_OF_CONDUCT.md), and [security policy](SECURITY.md).

MIT licensed.


## Expand community-maintained pricing coverage

Documentation reference and guidelines for #4.
