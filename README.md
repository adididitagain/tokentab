# TokenTab

**Know the bill before the deploy.**

TokenTab is a fast, auditable LLM API cost calculator for OpenAI, Anthropic,
and Google. It ships as a web calculator and a zero-dependency CLI, both backed
by the same versioned pricing file.

## Why this one

- Current model IDs and official USD list prices
- Uncached input, cache-read, and output token math
- Batch API discounts
- Long-context thresholds that automatically change the rate
- Monthly workload comparison across every included model
- Local cross-provider usage CSV analysis
- Spend attribution and price-only alternative recommendations
- Shareable calculator URLs
- JSON output for CI, budget gates, and shell scripts
- No account, analytics, or API key

## CLI

Run from the repository:

```bash
npm link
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

Machine-readable output:

```bash
tokentab calculate \
  --model claude-sonnet-5 \
  --input 100000 \
  --output 5000 \
  --requests 25000 \
  --json
```

Use `--batch` to apply eligible asynchronous batch rates.

Analyze real usage from multiple providers:

```bash
tokentab analyze --file examples/usage.csv
tokentab analyze --file examples/usage.csv --json
```

The CSV uses one aggregate row per project and model:

```text
project,provider,model,requests,input_tokens,cached_tokens,output_tokens,billing,cost_usd
```

`cost_usd` is optional. When present it is used as the current-spend baseline;
otherwise TokenTab models current spend from its pricing catalog. Imports are
processed locally. Alternative recommendations preserve request volume, cache
usage, batch mode, and context requirements, but intentionally make no claim
that model quality is equivalent.

## Web app

Requirements: Node.js 22.13 or newer.

```bash
npm install
npm run dev
```

Then open [http://localhost:3000](http://localhost:3000).

## Pricing data

All rates live in [`data/pricing.json`](data/pricing.json) as USD per million
tokens. Each entry includes its provider, model ID, standard input/cache/output
rates, context limits, batch eligibility, and any long-context multiplier.

Sources:

- [OpenAI API pricing](https://openai.com/api/pricing/)
- [Anthropic model pricing](https://platform.claude.com/docs/en/about-claude/pricing)
- [Google Gemini API pricing](https://ai.google.dev/gemini-api/docs/pricing)

The UI shows the last verification date. Pricing changes fast; please open an
issue or pull request when a provider changes a rate.

## Formula

```text
uncached_input_cost =
  (input_tokens - cached_tokens) / 1,000,000 × input_rate

cached_input_cost =
  cached_tokens / 1,000,000 × cached_input_rate

output_cost =
  output_tokens / 1,000,000 × output_rate
```

Long-context and batch multipliers are applied before request volume.

## Contributing

Focused pricing corrections and newly generally available text models are very
welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT
