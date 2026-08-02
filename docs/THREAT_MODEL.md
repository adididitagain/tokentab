# Threat model

## Protected assets

API credentials, prompts, model responses, source code, local usage history, and
task outcomes are the primary assets. TokenTab assumes the local operating-system
account and provider endpoints are trusted; a fully compromised user account is
out of scope.

## Controls

- Dashboard and ingestion server bind only to the loopback interface.
- State directories and files request `0700` and `0600` permissions.
- Request bodies are capped at 1 MB.
- Known raw-content fields are rejected before persistence.
- SDK instrumentation fails open by default, so telemetry cannot break the host
  application; `strict` is available for test environments.
- Provider keys are environment-only and omitted from state, logs, and reports.
- Eval provider transmission requires an explicit command-line consent flag.
- CI runs unit tests, package inspection, pricing validation, and CodeQL.

## Residual risks

- Unknown fields are dropped, but a caller can still misuse a label such as
  `project` or `task` to carry sensitive text. Use anonymous IDs and the official
  SDK wrappers.
- Local malware or another process running as the same OS user may read state.
- Provider reporting APIs can lag and negotiated rates can differ from catalog
  prices.
- Deterministic evals measure the cases supplied; they cannot prove universal
  model quality.

## Deployment rule

The hosted site is a calculator and demonstration dashboard. Live usage remains
on the user's machine. TokenTab intentionally does not expose its local engine on
`0.0.0.0` or accept remote dashboard connections.
