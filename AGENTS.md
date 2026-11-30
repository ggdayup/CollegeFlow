# AGENTS.md

## Navigation Pointers

- **Product scope & requirements**: `docs/prd/` (anchored on `PRD-011` and `PRD-002`). Record newly confirmed user requirements as PRDs under `docs/prd/`.
- **Architecture, ports, & auth boundaries**: [docs/architecture/01-system-overview.md](docs/architecture/01-system-overview.md) and [docs/adr/README.md](docs/adr/README.md) (`ADR-001`–`ADR-006`).
- **Commands, env vars, & schema**: Read `package.json`, `.env.example`, and `prisma/schema.prisma` directly as source of truth.
- **Historical decisions & lessons**: `memory/project-notes.md`.

## Code & Architecture Discovery

- **Symbol lookup, call sites, and file APIs**: Use `graft` (`graft ask`, `graft grep`, `graft skeleton`, `graft callers`). For files `>500` lines, run `graft skeleton <file>` or `graft ask "<symbol>" --source` first and read only the target edit span.
- **Cross-module topology, god nodes, and PRD relationships**: Use `graphify` (`graphify query` / `explain` / `path`), or run `python3 ~/.gemini/scripts/stigmergy_sense.py --radar` for in-code `@hard-gate` / `@adr-decision` invariants. When calling the shared `graphify` MCP (`127.0.0.1:8769`), always pass `project_path="/Users/ggdayup/ggdayup-syncthing/code/CollegeFlow"`.
- `graphify-out/` is local and gitignored; a post-commit hook rebuilds it automatically.

## Data Authenticity Invariants (`PRD-002`)

- Ground every university, program, ranking, admissions, cost, aid, and outcome field in an authoritative source with an in-platform verification cue (`USN-2026-CS-001`, `IPEDS-123456`, etc.). Leave missing data explicitly missing rather than inventing or interpolating values.
- Keep verification strictly in-platform via static citations, badges, and audit IDs (no outbound UI redirects to university or ranking sites).
- Anchor U.S. institutions on official IPEDS `scorecardUnitId` (`ipeds_raw.hd2024`); for Wikidata use `P1771` (IPEDS) and `P5584` (QS). Preserve tied ranks faithfully and keep official university program names intact when mapping to standard CIP/majors.

## System & Runtime Invariants

- **Default local ports** (override via env/config, never hardcode ad-hoc overrides): `38030` Vite SPA, `38090` Express BFF, `38080` FastAPI pipeline, `35432` PostgreSQL (`pgvector/pg16`), `36379` Redis.
- **Prisma 7 driver adapter**: `prisma.config.ts` holds the datasource URL (`prisma/schema.prisma` omits it). Every runtime and standalone script must construct `PrismaClient` with `pg.Pool` + `@prisma/adapter-pg`.
- **Unified User & Better Auth**: Better Auth writes directly to Prisma `User` (`user.modelName = "User"`), while managing `account`, `session`, and `verification` via raw `pg.Pool` with FKs to `User(id)`. Keep `userType` (persona) and `role` (`GUEST < FREE < PRO < COUNSELOR < ADMIN`) distinct.
- **BFF route ordering & resilience**: Register API routes before static asset serving in `server/server.ts` (or in `server/exploreRoutes.ts` for `/api/explore/*`), keep Stigmergy headers current, and preserve graceful fallbacks (static UI data when DB/BFF is down, in-memory cache when Redis is down, deterministic fallback when Decision 1 or LLM fails/times out).
- **FastAPI & Scrapy**: Treat local `BackgroundTasks` + JSON task files as first-class (Celery/Redis optional), and run Scrapy spiders in isolated subprocesses (`scrapy runspider ...`).
- **Workspace hygiene**: Leave `node_modules/`, `dist/`, `.venv/`, `.git/`, secrets, and unrelated dirty working-tree files untouched unless explicitly asked.

## Recurring Pitfalls

- **Native Python PG & pgvector**: Strip Prisma `?schema=public` query params before `psycopg2.connect`; create the `vector` extension before registering pgvector adapters (`register=False` on initial migration).
- **Wikidata SPARQL**: Use small batches, strict HTTP timeouts, exponential backoff, and exact English labels (avoid broad `skos:altLabel` or short acronyms).
- **Localization & static blends**: Complete DB-only lookup entries in `src/utils/chineseLocalization.ts`; re-run `npx prisma db seed` after static university changes if serving blended endpoints.
- **Playwright / `ego-browser` E2E**: Probe port `38030` before `3000`; batch multi-step flows (`goto -> click -> wait -> screenshot`) into 1–2 scripts; use `force=True` on `.click()` when elements sit under `sticky top-0` headers or visual lock overlays.
- **ALTCHA on `/api/explore/chat`**: Direct HTTP probes fail with `403` without `X-Altcha-Payload`; in local verification scripts, set `ALTCHA_ENABLED=false` or invoke `handleDiscoveryChat` / `createExploreRouter` directly.
- **Self-contained skills**: Copy all helper/config/schema dependencies inside `.agents/skills/<skill>/` and point `SKILL.md` commands to those local copies.

## Maintenance

- Keep this file concise: store durable project-specific invariants and pitfalls here; put task logs and one-time plans in `memory/` or `docs/`.
