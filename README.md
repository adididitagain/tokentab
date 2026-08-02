# TokenTab

**One dashboard. Every model bill.**

TokenTab is a local-first LLM cost dashboard, calculator, and CLI for OpenAI,
Anthropic, and Google. The CLI collects usage on your machine and opens a full
browser dashboard at `127.0.0.1`; provider credentials and raw events never
need to pass through a TokenTab server.

## Why this one

- Current model IDs and auditable USD list prices
- Local browser dashboard launched by the CLI
- OpenAI Usage API and Anthropic Admin API connectors
- Per-request local event ingestion for any provider
- Provider, model, and project spend attribution
- Price-only alternative recommendations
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

Alternative recommendations preserve request volume, cache usage, batch mode,
and context requirements. They intentionally make no claim that model quality
is equivalent; benchmark quality and latency before switching production
traffic.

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

## Contributing

Pricing corrections, provider adapters, normalized event integrations, and
newly generally available text models are welcome. See
[`CONTRIBUTING.md`](CONTRIBUTING.md).

## License

MIT
