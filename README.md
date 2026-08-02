# TokenTab

**One dashboard. Every model bill.**

TokenTab is a local-first LLM cost and efficiency dashboard. It discovers
separately authorized providers, normalizes usage from any AI vendor, and
measures cost per successful task without collecting prompts or responses.

## Why this one

- Current model IDs and auditable USD list prices
- Local browser dashboard launched by the CLI
- OpenAI Usage API and Anthropic Admin API connectors
- One local workspace onboarding flow with truthful per-provider consent
- Universal metadata ingestion for any provider or custom model
- Provider, model, and project spend attribution
- Quality-aware recommendations from paired task outcomes
- Success rate, retries, latency, tests, quality, and cost per successful task
- Uncached input, cache-read, output, batch, and long-context math
- Historical cross-provider CSV analysis as a fallback
- JSON output for CI, budget gates, and shell scripts
- Provider keys read from environment variables and never persisted

## Local dashboard

Requirements: Node.js 22.13 or newer.

Run from the repository:

```bash
npm link
tokentab dashboard
```

The command opens the same dashboard UI locally at
[http://127.0.0.1:3737](http://127.0.0.1:3737). Use another port with
`--port`, or start without opening a browser using `--no-open`.

### One workspace, separate provider consent

An email labels the local TokenTab workspace; it does not grant access to an AI
account. TokenTab then discovers credentials already present in the process and
checks each provider independently:

```bash
tokentab onboard --email dev@example.com --workspace "Acme AI"
```

The email, provider state, and usage history stay in the local TokenTab state
file. Provider secrets remain in environment variables and are never persisted.

### Live provider connections

TokenTab uses organization-level reporting APIs. Keys are read from the current
process environment and are never written to TokenTab state.

```bash
export OPENAI_ADMIN_KEY="..."
tokentab connect openai

export ANTHROPIC_ADMIN_KEY="..."
tokentab connect anthropic

tokentab dashboard
```

The dashboard refreshes every 60 seconds. Provider reporting can still arrive a
few minutes after a request; “live” means continuously synchronized official
usage, not an invented second-by-second bill.

### Instant local events

For immediate per-request tracking—including Gemini—record token usage from an
API response:

```bash
tokentab record \
  --project support-copilot \
  --model gpt-5.6-terra \
  --input 18000 \
  --cached 8000 \
  --output 2000
```

Apps can also post the same data to the loopback-only local engine:

```bash
curl -X POST http://127.0.0.1:3737/api/ingest \
  -H 'content-type: application/json' \
  -d '{"project":"support","model":"gemini-3.5-flash","input_tokens":18000,"cached_tokens":8000,"output_tokens":2000}'
```

The local server binds only to `127.0.0.1`.

### Effective cost, not cheap tokens

Attach metadata-only outcomes to requests or evaluation runs:

```bash
tokentab record \
  --project support-copilot \
  --model gpt-5.6-terra \
  --input 18000 \
  --output 2000 \
  --task eval-42 \
  --success \
  --attempts 1 \
  --duration-ms 42000 \
  --quality 96 \
  --tests-passed
```

Run the same anonymous task IDs through an alternative model. After at least
three paired tasks, TokenTab verifies a switch only when the alternative stays
within five percentage points of the current success rate and does not reduce
the observed test pass rate. Otherwise the dashboard labels it as a price-only
estimate, needing evaluation, or rejected by the quality gate.

Raw `prompt`, `response`, `messages`, `content`, and `code` fields are rejected
by the local ingestion API. Only task IDs and aggregate outcome measurements are
stored.

For a provider outside the bundled pricing catalog, include its name, model,
and reported cost:

```bash
tokentab record --provider groq --model llama-custom --cost 0.04 \
  --project router --task job-42 --success
```

## Calculator CLI

Calculate one workload:

```bash
tokentab calculate \
  --model gpt-5.6-terra \
  --input 18000 \
  --cached 8000 \
  --output 2000 \
  --requests 12000
```

Compare the same workload across providers:

```bash
tokentab compare \
  --input 18000 \
  --cached 8000 \
  --output 2000 \
  --requests 12000 \
  --providers openai,anthropic,google
```

Use `--json` for machine-readable output and `--batch` to apply eligible
asynchronous batch rates.

## CSV fallback

Analyze historical or unsupported provider exports:

```bash
tokentab analyze --file examples/usage.csv
tokentab analyze --file examples/usage.csv --json
```

The normalized format uses one aggregate row per project and model:

```text
project,provider,model,requests,input_tokens,cached_tokens,output_tokens,billing,cost_usd
```

`cost_usd` is optional. When present it becomes the current-spend baseline;
otherwise TokenTab models current spend from its pricing catalog. CSV processing
is local, but it is a fallback—the live local dashboard is the primary product.

Price estimates preserve request volume, cache usage, batch mode, and context
requirements. Quality claims appear only when paired local outcomes pass the
success and test gates.

## Hosted web app

```bash
npm install
npm run dev
```

Then open [http://localhost:3000](http://localhost:3000). The hosted dashboard
runs with clearly labeled demonstration data. Launching through
`tokentab dashboard` swaps that demo for local usage automatically.

## Pricing data

All rates live in [`data/pricing.json`](data/pricing.json) as USD per million
tokens. Each entry includes provider, model ID, standard input/cache/output
rates, context limits, batch eligibility, and long-context multipliers.

Sources:

- [OpenAI API pricing](https://openai.com/api/pricing/)
- [Anthropic model pricing](https://platform.claude.com/docs/en/about-claude/pricing)
- [Google Gemini API pricing](https://ai.google.dev/gemini-api/docs/pricing)

## Formula

```text
uncached input = (input − cached) / 1,000,000 × input rate
cached input   = cached / 1,000,000 × cache-read rate
output         = output / 1,000,000 × output rate
```

Long-context and batch multipliers are applied before request volume.

```text
effective cost = tracked model spend / successful tasks
```

## Contributing

Pricing corrections, provider adapters, normalized event integrations, and
newly generally available text models are welcome. See
[`CONTRIBUTING.md`](CONTRIBUTING.md).

## License

MIT
