# Security policy

TokenTab 1.x receives security fixes. Please do not open a public issue for a
suspected vulnerability. Use GitHub's **Report a vulnerability** flow in the
Security tab of `adididitagain/tokentab` so details remain private until a fix is
available.

Never include API keys, admin keys, prompts, responses, source code, or a real
TokenTab state file in a report. Synthetic metadata and a minimal reproduction
are enough. We aim to acknowledge reports within five business days.

The local dashboard binds to `127.0.0.1`. Provider credentials are read from the
process environment, used only for the requested provider call, and are never
written into TokenTab state. See [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md).
