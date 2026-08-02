# Privacy contract

TokenTab is local-first and does not require an account or email address.

## Stored locally

- provider, model, project, timestamp, request and token counts
- reported or catalog-derived cost
- anonymous task ID, pass/fail, attempts, duration, test result, and quality score
- provider connection status (never the credential)

The default state file is `~/.tokentab/state.json`, created with user-only file
permissions where the operating system supports them. Set `TOKENTAB_HOME` to
move it.

## Never accepted by ingestion

The local API rejects top-level `prompt`, `response`, `messages`, `content`,
`code`, and credential data. The JavaScript and Python wrappers extract usage
metadata from SDK responses and do not serialize request or response bodies.

## Provider data boundary

Organization usage sync sends an admin credential only to that provider's
official reporting API. The `eval` command is different: it sends the eval input
to each selected inference provider. It therefore refuses to run unless
`--allow-provider-data` is supplied. Eval inputs and model outputs are scored in
memory and are not saved by TokenTab. Provider retention policies still apply.

## No quality surveillance

TokenTab measures user-supplied outcomes and deterministic eval assertions. It
does not read conversations, code, files, or judge semantic quality by uploading
content to another model. Delete the state file to remove all local history.
