# Security Policy

## Reporting a vulnerability

Please **do not** open a public issue for security problems.
Report privately through GitHub Security Advisories ("Report a vulnerability" on the
repository's Security tab). We aim to acknowledge reports within 72 hours.

Include: affected version or commit, a description of the impact, and steps to reproduce.

## Scope and design notes

- The browser connects directly to exchange public market-data endpoints. No API keys are
  used in Phase 0, and none must ever be committed to this repository.
- User-written Pine Script runs **only in the browser** (in a Web Worker). Running user Pine on
  the server would be remote code execution; server-side alerts use only price rules and
  built-in indicators until a proper sandbox exists.
- Server API and WebSocket endpoints (Phase 2) are rate limited.

## Supported versions

Only the latest commit on `main` is supported while the project is pre-1.0.
