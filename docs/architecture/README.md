# Architecture Documentation

CollegeFlow splits technical knowledge by change frequency so documentation does not rot:

- **Structure & Inventory** (files, routes, Prisma models, component graph): live code (`prisma/schema.prisma`, `server/`, `src/`) + `graphify-out/GRAPH_REPORT.md` (rebuilt automatically on commit).
- **In-Situ Invariants & Scars** (hard gates, rejected approaches, auth/data boundaries): Stigmergy tags (`@intent`, `@adr-decision`, `@rejected`, `@hard-gate`, `@taste-rule`) in core module headers, scanned via `python3 ~/.gemini/scripts/stigmergy_sense.py --radar`.
- **Macro Decisions**: [docs/adr/](../adr/README.md).
- **Local Setup & Env Vars**: [README.md](../../README.md) and [.env.example](../../.env.example).

## Durable Architecture Docs

| # | Document | Purpose |
|---|----------|---------|
| 01 | [System Overview](01-system-overview.md) | C4 container topology, port map, data domain & auth boundaries |
| 02 | [Production Checklist](02-production-checklist.md) | Production deployment architecture and pre-launch checklist |
| 03 | [Cloudflare Edge Operations](03-cloudflare-edge-operations.md) | Cloudflare Tunnel topology, hostname-scoped WAF/Cache/TLS rules & Access gate SOP |
