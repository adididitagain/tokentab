# Contributing

Thanks for helping keep TokenTab useful.

## Pricing updates

1. Use the provider's official pricing page.
2. Update `data/pricing.json`.
3. Set `updated` and `updatedLabel` to the day you verified the change.
4. Include the official source URL in the pull request.
5. Run `npm test`.

Store token rates in USD per 1,000,000 tokens. Cached input means cache hits or
cache reads, not cache writes. Add a `longContext` rule when a provider changes
the full-request rate above a token threshold.

## Scope

TokenTab prioritizes text-generation API pricing. Tool fees, image/audio/video
generation, storage, fine-tuning, cloud marketplace premiums, and negotiated
enterprise discounts should stay out of the primary model table unless the UI
gains a clear way to represent them.

## Instrumentation and evals

Provider adapters must be built from documented response usage fields. Never
serialize prompts, responses, messages, code, credentials, or arbitrary request
objects. Add synthetic regression tests for every response shape.

Eval assertions must be deterministic and locally scored. A new command that
sends user content to a provider needs an explicit consent boundary and a test
that proves content is absent from local state.

Before opening a pull request, run:

```bash
npm run lint
npm test
npm run test:python
npm audit
```
