# TokenTab launch copy

These drafts are written in my first-person voice. I will tailor each post to
the community instead of publishing the same text everywhere at once.

## Show HN

### Title

Show HN: TokenTab – local-first LLM cost and quality tracking

### Post

I built TokenTab because most LLM calculators compare token prices but ignore
whether the cheaper model actually completes the task.

TokenTab wraps OpenAI, Anthropic, Gemini, and custom clients, records usage
metadata locally, calculates cost per successful task, and only verifies a
cheaper alternative after paired evaluations. It includes JavaScript and Python
SDKs, a CLI, GitHub Actions budget gates, and a private local dashboard.

It does not store prompts or responses. I would especially appreciate feedback
on the instrumentation API, privacy contract, and quality-gating methodology.

Repository: https://github.com/adididitagain/tokentab

Live calculator: https://tokentab.adityabisht27006.chatgpt.site

## Reddit

### Title

I built a local-first LLM tracker that measures cost per successful task, not just cost per token

### Post

I kept running into the same problem: a model can look cheaper per token and
still cost more after retries or failed tasks.

I built TokenTab to track OpenAI, Anthropic, Gemini, and custom-provider usage
locally. It combines token cost, attempts, test outcomes, and task success, then
requires paired evidence before calling a cheaper model verified.

The JavaScript and Python wrappers extract response usage metadata without
storing prompts, responses, messages, code, or credentials. There is also a
CLI, a private browser dashboard, deterministic cross-provider evals, and a CI
budget gate.

I would love to know which provider adapter or dashboard export would make it
useful in your workflow.

GitHub: https://github.com/adididitagain/tokentab

## X / LinkedIn

I got tired of LLM calculators calling a model cheaper without checking whether
it finishes the work, so I built TokenTab.

✓ OpenAI, Anthropic, Gemini, and custom providers
✓ JavaScript and Python instrumentation
✓ Cost per successful task
✓ Paired quality evaluations
✓ Local-first: prompts and responses are not stored

It is open source, and I would love feedback from developers running multiple
LLM providers:

https://github.com/adididitagain/tokentab

If TokenTab is useful for your stack, a GitHub star helps more people find it.

## Product Hunt

### Name

TokenTab

### Tagline

Know what every LLM task costs—and whether the cheaper model still works

### Maker comment

I built TokenTab after realizing that token-price tables answer only half the
question. A cheaper model is not a saving when it needs more retries or fails
the work.

TokenTab combines a multi-provider calculator with local SDK instrumentation,
task outcomes, deterministic evaluations, CI budget gates, and a private
dashboard. It supports OpenAI, Anthropic, Gemini, and custom providers without
requiring an account or collecting prompts and responses.

I am launching it as an MIT-licensed project because pricing corrections,
provider adapters, and evaluation methods benefit from community review. I
would love feedback on the provider coverage and what you want to see next.

## Launch order

1. Publish and verify the npm package.
2. Publish Show HN while I can remain available to answer comments.
3. Share the dashboard animation on X and LinkedIn.
4. Publish one community-specific Reddit post after checking its rules.
5. Prepare and schedule the Product Hunt launch from my personal maker account.
