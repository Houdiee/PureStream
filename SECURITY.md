# Security

Report a vulnerability privately, through GitHub's
[private vulnerability reporting](https://github.com/Houdiee/PureStream/security/advisories/new), never in a
public issue. Say what's affected and how to reproduce it.

What matters most:

- **The anonymous reporter ID** works like a password: anyone who has it can change that person's shared reports.
  Anything that reveals it (to a page, a log, another extension) is a vulnerability.
- **The API** (`api/`): anything that lets someone change or read someone else's reports, or read what the
  server stores. One person counting as many through new anonymous IDs is known: each network
  brings in at most a few a day ([`docs/report-algorithm.md`](docs/report-algorithm.md), _Known limitations_). A way
  around that limit, or around the check that requests came through Cloudflare, is a vulnerability.
- **What the extension reads from pages:** the streaming sites' pages and share links are untrusted input, read
  in the browser (`extension/src/platforms/`, `extension/src/share/link.ts`).
- **The donate page's checkout** (`website/functions/api/checkout.ts`).

Bugs in what gets filtered (a scene missed, the wrong one skipped) are ordinary bugs: use the
[bug report form](https://github.com/Houdiee/PureStream/issues/new?template=bug_report.yml).
