# CollegeFlow

A bilingual college-major and university exploration platform for comparing US undergraduate institutions, academic fields, costs, outcomes, and source-backed institutional data. Built with React 19 + Express BFF + Prisma 7 / PostgreSQL + an IPEDS/FastAPI Python data pipeline.

## What This App Does

- **Zero-barrier US undergrad discovery** (`/` conversational entry and `/explore` data workbench) backed by official NCES IPEDS data and bilingual CIP 2020 program titles.
- **Transparent Reach / Target / Safety tiering & shortlist sharing** (`/compare` and `/share/:token`) with optional student background inputs and printable family handouts.
- **Standardized major intelligence** across 152 bachelor majors (salary, employment, ROI, prerequisites, and subject demands).
- **Authenticated workspaces & admin audit surfaces** with Better Auth, role-based entitlements, and Stripe subscriptions.

## Stack

- **Frontend**: React 19, Vite 6, TypeScript, Tailwind CSS v4, Motion, Recharts.
- **BFF**: Express in [server/](server) (`server.ts`, `exploreRoutes.ts`, `exploreChat.ts`, `stripe.ts`, `email.ts`, `pdfGenerator.tsx`), proxied by Vite under `/api`.
- **Database**: PostgreSQL 16 (`pgvector`) via Prisma 7, `pg`, and `@prisma/adapter-pg`.
- **Auth**: Better Auth writing directly to Prisma's `User` table (with `account`/`session`/`verification` managed via raw `pg.Pool`).
- **Optional Services**: Redis for proxy/comparison caching (falls back to in-memory cache); FastAPI + Scrapy (`uv`) for catalog crawling and IPEDS ETL.

## Default Local Ports

| Service | Default Port | Command |
| --- | ---: | --- |
| Vite frontend | `38030` | `npm run dev` |
| Express BFF | `38090` | `npm run dev:bff` |
| FastAPI pipeline (optional) | `38080` | `uv run --project backend uvicorn backend.main:app --reload --port 38080` |
| PostgreSQL (Docker) | `35432` | `docker compose up -d` |
| Redis (Docker) | `36379` | `docker compose up -d` |

Ports can be overridden via environment variables or project config (`vite.config.ts`, `.env`, `docker-compose.yml`) when local port conflicts arise.

## Prerequisites

- Node.js 22+
- Docker Desktop (or compatible runtime for PostgreSQL + Redis)
- Python `>=3.11,<3.13` and [Astral `uv`](https://docs.astral.sh/uv/) (for `backend/` and `scripts/ipeds/`)

## Environment

Copy the complete template in [.env.example](.env.example):

```sh
cp .env.example .env
```

Generate a local auth secret for `BETTER_AUTH_SECRET`:

```sh
openssl rand -base64 32
```

Never commit real secrets or raw private data.

## Local Setup

```sh
# 1. Install JS dependencies
npm install

# 2. Start PostgreSQL + Redis
docker compose up -d

# 3. Apply migrations & seed baseline data
npx prisma migrate deploy
npx prisma db seed

# 4. Start Express BFF (terminal 1)
npm run dev:bff

# 5. Start Vite frontend (terminal 2)
npm run dev
```

Open `http://localhost:38030`.

## Verification

```sh
npm run lint
npm run build
npx prisma validate
npx prisma migrate status
```

Smoke-check the BFF:

```sh
curl -sS -D - http://127.0.0.1:38090/api/explore/filters -o /tmp/explore-filters.json
curl -sS -D - http://127.0.0.1:38090/api/auth/me -o /tmp/auth-me.json
```

An anonymous `/api/auth/me` request returns `401`, confirming the BFF is running.

## Backend Catalog Service & IPEDS ETL (`uv`)

Initialize the Python environment once:

```sh
cd backend && uv sync
```

Run the optional FastAPI service from the repo root:

```sh
uv run --project backend uvicorn backend.main:app --reload --port 38080
```

For the IPEDS ingestion pipeline (using `$IPEDS_SOURCE_DIR`, never committed to git), see:

- [scripts/ipeds/README.md](scripts/ipeds/README.md)
- [docs/adr/ADR-005-ipeds-raw-mirror-and-product-projection.md](docs/adr/ADR-005-ipeds-raw-mirror-and-product-projection.md)

## Documentation & Navigation

- [AGENTS.md](AGENTS.md) — Project operating rules, data authenticity boundaries, and coding conventions.
- [docs/architecture/README.md](docs/architecture/README.md) — System overview and production deployment checklist.
- [docs/adr/README.md](docs/adr/README.md) — Architecture Decision Records (`ADR-001` through `ADR-006`).
- [docs/prd/README.md](docs/prd/README.md) — Product requirements (anchored on `PRD-011`).
- [memory/project-notes.md](memory/project-notes.md) — Condensed historical decisions and restart notes.
- In-code invariants: run `python3 ~/.gemini/scripts/stigmergy_sense.py --radar` to inspect `@hard-gate:`, `@rejected:`, and `@adr-decision:` headers across core modules.
