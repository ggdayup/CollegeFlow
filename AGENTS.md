# AGENTS.md

## Project Source Of Truth
- `docs/prd/` — Product requirements, commercial thesis, data governance, and user-facing acceptance boundaries.
- `docs/architecture/` — System architecture, module map, data domains, auth/entitlements, API contracts, and deployment runbooks.
- `memory/project-notes.md` — Condensed historical decisions, operational lessons, and restart/deprecation records.
- `graphify-out/` — Local knowledge graph (`GRAPH_REPORT.md` and `graph.json`) for fast architectural orientation and dependency queries.
- 必须及时提取对话中的用户新需求，整理并以 PRD 文档的形式记录到 `docs/prd/` 目录中，确保项目的需求追踪机制完整。

## Graphify & Stigmergy Orientation

- Before broad code exploration or cross-module changes:
  1. Run `python3 ~/.gemini/scripts/stigmergy_sense.py --radar` to sense in-code `@hard-gate`, `@rejected`, and `@adr-decision` invariants across core modules.
  2. Inspect `graphify-out/GRAPH_REPORT.md` / `graphify-out/graph.json` (or run `graphify query`, `graphify explain`, `graphify path`) for live module, model, and route topology instead of relying on static hand-written inventories.
  3. When using the shared `graphify` MCP server (`127.0.0.1:8769`), **always pass `project_path="/Users/ggdayup/ggdayup-syncthing/code/CollegeFlow"`** (otherwise it falls back to its default graph in another repository).
- `graphify-out/` is local and gitignored. A git post-commit hook automatically rebuilds the code graph after commits; run `/graphify . --update` manually when docs or PRDs change significantly.

## Architecture Map

| Doc | Purpose |
|-----|---------|
| [01-system-overview](docs/architecture/01-system-overview.md) | C4 container topology, ports, data domains, auth & entitlement boundaries |
| [02-production-checklist](docs/architecture/02-production-checklist.md) | Production deployment architecture and pre-launch checklist |
| [ADRs](docs/adr/README.md) | Macro architecture decision records (`ADR-001`–`ADR-006`) |
| [README](README.md) & [.env.example](.env.example) | Single source of truth for local setup and environment variables |

## System Containers

```
Browser (:38030) ←Vite→ Express BFF (:38090) ←Prisma PG Adapter→ PostgreSQL (:35432)
                              ↕ /api/proxy                           ↕
                         FastAPI (:38080)                     Redis (:36379)
                         (Python data pipeline)               (sessions, cache)
```

| Container | Port | Technology | Owns |
|-----------|------|------------|------|
| React SPA | 38030 | Vite + React 19 + Tailwind | UI rendering, client routing |
| Express BFF | 38090 | Express + Better Auth + Prisma 7 | Auth, API, entitlements, PDF, Stripe |
| FastAPI Pipeline | 38080 | FastAPI + Scrapy + Celery | Data ingestion, crawling, IPEDS ETL |
| PostgreSQL | 35432 | pgvector/pg16 | All persistent data (`prisma/schema.prisma`) |
| Redis | 36379 | redis:alpine | Proxy and comparison cache (in-memory fallback) |

### Key Architecture Decisions

- **Unified User Model**: Better Auth writes directly to Prisma's `User` table (`user.modelName = "User"`). No separate `"user"` table. The `syncAppUserFromAuthUser()` hack has been removed.
- **Better Auth tables**: `account`, `session`, `verification` are managed by Better Auth directly via raw PG pool (not Prisma). FK points to `User(id)`.
- **Role vs UserType**: `userType` = persona (STUDENT/COUNSELOR/PARENT), `role` = entitlement tier (GUEST/FREE/PRO/COUNSELOR/ADMIN). Both fields serve different purposes.
- **Entitlement enforcement**: Backend route-level entitlement middleware (`requireEntitlement('PRO' | 'COUNSELOR')` in `server/server.ts`, tier order `GUEST < FREE < PRO < COUNSELOR < ADMIN`) enforces PRO+ gating (e.g., `/api/report/generate`), alongside inline quota checks for comparisons and counselor student limits. Client-side `useEntitlements.ts` / `FrostedGlass` handle UI teaser overlays.
- **Self-proxy auth**: BFF calls `auth.handler(new Request(baseUrl + '/api/auth/get-session'))` to validate sessions. `BETTER_AUTH_URL` must be correct.

## Data Model Domains

| Domain | Models | Purpose |
|--------|--------|---------|
| **Identity** | User, SavedItem, SubscriptionHistory | Authentication, bookmarks, billing audit |
| **Workspace** | StudentWorkspace, DecisionProfile, ProfileWeight, ComparisonSession, ComparisonOption, CounselorNote, ReportGeneration | Counselor-student collaboration |
| **Data Asset** | University, School, Major, BroadField, DetailedField, UniversityMajorAssociation, CipCode, MajorCipMapping, MajorRanking, UniversityRankingLineage, UniversityExternalIdentifier | University/major taxonomy and rankings |
| **IPEDS** | MetricDefinition, InstitutionMetric, InstitutionProgramField, InstitutionCandidate, InstitutionPublishDecision | Government data with provenance |

## Project Directory Map

```
docs/architecture/    ← System overview & production checklist
docs/prd/             ← Product requirements (anchored on PRD-011)
docs/adr/             ← Architecture Decision Records (ADR-001 ~ ADR-006)
docs/customer-research/ ← User research and personas

server/               ← Express BFF (server.ts, exploreRoutes.ts, exploreChat.ts, stripe.ts, email.ts, pdfGenerator.tsx)
src/                  ← React frontend (pages/, components/, utils/, types/, data/)
backend/              ← Python data pipeline (FastAPI + Scrapy + uv)
prisma/               ← Database layer (schema.prisma, migrations/, seed.ts)
scripts/ipeds/        ← IPEDS ETL & undergrad projection builders
data/cds/             ← Common Data Set ingestion pipeline
```

## Commands

| Command | Purpose |
|---------|---------|
| `npm install` | Install frontend dependencies |
| `npm run dev` | Start Vite dev server (frontend, port 38030) |
| `npm run dev:bff` | Start Express BFF server (port 38090) |
| `npm run build` | Build production frontend bundle |
| `npm run start` | Start Express BFF in production mode |
| `npm run lint` | TypeScript type check (`tsc --noEmit`) |
| `npm run clean` | Remove build artifacts |
| `docker compose up -d` | Start PostgreSQL + Redis |
| `docker compose down` | Stop infrastructure |
| `npx prisma db push` | Sync schema to database |
| `npx prisma generate` | Generate Prisma Client |
| `npx prisma migrate dev --name <name>` | Create + apply migration (dev) |
| `npx prisma studio` | Open database browser |
| `cd backend && uv sync` | Sync Python pipeline environment (`uv`) |
| `uv run --project backend uvicorn backend.main:app --reload --port 38080` | Start FastAPI pipeline (port 38080) |

## Data Authenticity

- Never fabricate university admissions, degree programs, schools, divisions, rankings, salary statistics, identifiers, or academic outcomes.
- Every database record and rendered academic/ranking/statistical attribute must trace to an authoritative source and carry a verification cue such as `USN-2026-CS-001`, `IPEDS-123456`, or equivalent source-specific audit ID.
- Do not redirect users to external ranking or university sites from product UI. Show static in-platform citations, badges, verification IDs, and source names instead.
- For U.S. universities, prefer IPEDS/Scorecard identifiers such as `scorecardUnitId`; for Wikidata, use stable properties such as IPEDS ID `P1771` and QS ID `P5584`.
- Rankings can contain ties. Preserve tied ranks from authentic sources; only null out non-matching records when purifying ranking sync output.
- When mapping official university programs to standard majors, map to verified national major IDs/CIP-aligned entries and keep the official program name intact.

## Absolutely Forbidden

- Do not invent, infer, or "fill in" any university, program, ranking, admissions, salary, school, or source data without authoritative provenance.
- Do not write fake citations, fake audit IDs, fake verification flags, placeholder rankings, or guessed IPEDS/Wikidata/QS identifiers into code, seed data, database records, screenshots, or UI copy.
- Do not add outbound UI links or redirects to external ranking/university sites as a validation shortcut; verification must remain in-platform.
- Do not bypass Prisma 7 driver-adapter setup by instantiating `new PrismaClient()` without the required adapter in runtime or standalone database scripts.
- Do not hardcode ad-hoc port overrides across source files; when local port conflicts arise, override ports via environment variables or project config (defaults: `38030` Vite, `38090` BFF, `38080` FastAPI, `35432` PostgreSQL, `36379` Redis).
- Do not edit generated, dependency, cache, or environment directories such as `node_modules/`, `dist/`, `backend/.venv/`, `backend/venv/`, `.git/`, or `.DS_Store` unless the user explicitly asks.
- Do not commit secrets, API keys, private user data, raw personal data, or credentials into `AGENTS.md`, `memory/`, source files, or seed files.
- Do not delete or revert user changes, scratch investigations, migrations, seed data, or dirty working-tree files unless the user explicitly requests that exact cleanup.

## Architecture Rules

- The app blends static curated frontend data with dynamic PostgreSQL records. `server/server.ts` queries Prisma, then merges DB universities, schools, majors, metrics, and rankings with static premium university metadata.
- Default local service ports are `38030` (Vite frontend, proxying `/api` to BFF), `38090` (Express BFF), `38080` (FastAPI pipeline via `FASTAPI_SERVICE_URL`), `35432` (PostgreSQL), and `36379` (Redis). Ports are configurable via environment variables or project config (`vite.config.ts`, `.env`, `docker-compose.yml`) when local port conflicts arise.
- Prisma 7 is configured through `prisma.config.ts`; `schema.prisma` intentionally has no datasource `url`.
- Runtime Prisma clients in app or standalone scripts must use `pg.Pool`, `@prisma/adapter-pg`, and `new PrismaClient({ adapter })`.
- PostgreSQL and Redis are provided by `docker-compose.yml` on host ports `35432` and `36379`.
- The frontend has resilient fallbacks: dynamic DB APIs should degrade to static definitions when the DB/BFF is unavailable, and Redis-backed proxy cache should fall back to in-memory cache.
- The FastAPI backend runs crawl/parse jobs with local `BackgroundTasks` first-class; Celery/Redis is optional. Status polling reads JSON task files when present.
- Scrapy/Twisted should run in isolated subprocesses (`scrapy runspider ...`) rather than inside FastAPI/Celery worker threads.
- Better Auth tables (`account`, `session`, `verification`) are managed directly by Better Auth via raw PG pool. Their FK references `User(id)`. Do not manage these through Prisma.
- When adding a new API route, register it before the static file serving section in `server/server.ts` (or in `server/exploreRoutes.ts` for `/api/explore/*`) and keep Stigmergy headers (`@hard-gate:` / `@adr-decision:`) current.
- When adding a new Prisma model, push schema, regenerate client, and type-check (`npm run lint`); update `docs/architecture/01-system-overview.md` only if a new data domain is introduced.

## Coding Conventions

- Keep frontend data types in sync with `src/types.ts`, Prisma models, seed data, and BFF response mapping.
- When adding locale support, update `src/utils/chineseLocalization.ts` and pass `language`/translation helpers through component props instead of scattering ad hoc ternaries.
- For duplicated JSX text conversions, prefer a targeted Node regex script in `scratch/` and inspect the diff rather than hand-editing dozens of near-identical branches.
- For interactive visualizations, custom SVG helpers are acceptable when they avoid fragile library configuration and keep dimensions stable across responsive layouts.
- For cross-widget state such as landing-page search and dashboard search, lift state to the nearest common parent and pass explicit props.
- For university school/category filters, compute visible categories from the active filtered majors and render a polished empty state when a degree level has no programs.
- For coordinate-based diagrams such as prerequisite paths, calculate SVG links from container-relative `getBoundingClientRect()` values on resize, scroll, and drag.
- When packaging repository scripts into an autonomous AI agent skill directory (under `.agents/skills/`), copy all parent/sibling dependencies (helpers, configurations, schemas) to maintain import integrity. Update all script command paths in the skill's `SKILL.md` to reference the localized files under the skill's subdirectory, ensuring absolute self-containment.

## Ingestion And Matching Pitfalls

- Public Wikidata SPARQL can time out or rate-limit. Use small batches, strict HTTP timeouts, exponential backoff, and local fallback seed data.
- Avoid broad `skos:altLabel` SPARQL matches. Prefer indexed exact English label checks and skip short acronyms locally.
- Clean Prisma-only URL parameters such as `?schema=public` before using native drivers like `psycopg2`.
- For pgvector setup, create the `vector` extension before registering vector adapters; initial migration connections should run with vector registration disabled.
- If Gemini or another LLM parser is exhausted or rate-limited, trigger deterministic regex/heuristic parsing for course requirements and prerequisites.
- For database-driven localization, query the DB for all unique lookup names and complete the dictionary for records that exist only in PostgreSQL.
- When static university data changes, re-run `npx prisma db seed` if the UI is served from BFF/PostgreSQL-blended endpoints.

## Testing And E2E Pitfalls

- Playwright tests should use robust port probing (e.g., trying default Vite dev port `38030` first and falling back to `3000`) to remain adaptive across local environments.
- To prevent Playwright scroll timeouts/interceptions when clicking elements under a `sticky top-0` header or under dynamic visual lock overlays (blur layers), use `force=True` on `.click()` to directly dispatch the event.


## Update Rules

- Add only reusable, project-specific knowledge to this file: paths, commands, schemas, ports, source-of-truth rules, and recurring pitfalls.
- Move task history, long lessons, raw logs, and one-time plans to `memory/`. Do not append long post-task narratives here.
- Replace stale guidance in place. Do not add contradictory rules.
- Keep secrets, tokens, private personal data, and unverified claims out of both `AGENTS.md` and `memory/`.
