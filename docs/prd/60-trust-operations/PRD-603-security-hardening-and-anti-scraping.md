# PRD-603: Platform Security Hardening, Anti-Scraping, and Core Database Protection

Status: Active

## Depends On

- PRD-002: Data Trust and Citation Principles
- PRD-011: Restart Goal & Scope
- PRD-309: Conversational Discovery Entry
- PRD-602: Privacy, Compliance, and Audit

## Purpose

Define product and operational requirements for defending CollegeFlow against automated data scraping, API abuse, LLM quota exhaustion, unauthorized access, and core database exfiltration using mature open-source solutions rather than bespoke security primitives.

## Problem

CollegeFlow aggregates high-value verified institutional data (IPEDS, CDS, College Scorecard, curated rankings) alongside sensitive user data (student profiles, counselor notes, billing records). Public zero-barrier discovery endpoints (`/api/explore/*`) and legacy unpaginated endpoints (`GET /api/universities`) create direct bulk-scraping, LLM Denial-of-Wallet, and unauthorized access surfaces if left unhardened.

## Product Rules

1. **Zero-Reinvent Policy**: Adopt battle-tested, permissively licensed open-source security components over custom cryptography, custom WAF engines, or bespoke CAPTCHAs.
2. **Preserve Zero-Barrier Discovery UX**: Normal students, parents, and counselors must browse `/api/explore/*` without intrusive visual CAPTCHA puzzles; automated scrapers and AI crawlers must face escalating friction (invisible Proof-of-Work, rate limits, and IP bans).
3. **Preserve SEO Indexability**: Verified search engine crawlers (Googlebot, Bingbot verified by official IP ranges) remain allowed on public HTML surfaces while raw JSON catalog APIs carry `X-Robots-Tag: noindex`.
4. **Data Authenticity Preserved**: Anti-scraping measures must never inject fabricated universities, rankings, or statistics into user-visible catalog data (per PRD-002).
5. **No Single-Request Bulk Dumps**: Legacy full-catalog dump endpoint `GET /api/universities` is retired; all university browsing and discovery flows use paginated `/api/explore/universities` (or static fallback bundles where applicable).

## Requirements

### 1. Eliminating Critical Exposure Surfaces (Phase 0)

- Retire unauthenticated legacy user endpoints (`GET /api/users/:email`, `POST /api/users`) and preserve `/api/users/me*` session-authenticated routes.
- Retire `GET /api/universities` and migrate remaining callers (`useUniversityNavigator`, `MajorsDirectory`, E2E tests) to paginated `/api/explore/universities` or static catalog seeds.
- Lock `/api/proxy` behind admin authentication with path allowlisting, enforce `INTERNAL_FASTAPI_SECRET` inside FastAPI, block private-network crawl URLs (SSRF), and validate `task_id` as strict UUID.
- Enforce fail-fast startup validation on `BETTER_AUTH_SECRET` in production.
- Enforce workspace ownership checks on `POST /api/report/generate` (closing IDOR).
- Ensure Stripe webhook route receives raw request bodies prior to global JSON parsing.

### 2. Edge Anti-Scraping & WAF (Modular Open-Source Stack)

- Deploy a lightweight, permissively licensed modular edge stack: **Nginx (TLS termination) + CrowdSec (`cs-nginx-bouncer` + AppSec WAF) + Anubis (MIT SHA-256 PoW reverse proxy)**.
- Block known AI scrapers and malicious botnet IPs at the edge; issue short-lived signed PoW cookies to real browsers so same-origin SPA calls to `/api/explore/*` pass transparently.

### 3. Application-Layer API Hardening & Abuse Control

- Enforce HTTP security headers (`helmet`), strict `cors` allowlists, exact `trust proxy` hop count, and route-level JSON body size limits.
- Enforce tiered Redis-backed rate limiting with automatic in-memory fallback (`rate-limiter-flexible` + `ioredis` with `enableOfflineQueue: false`, IPv6 `/56` normalization).
- Enable Better Auth built-in distributed rate limiting via Redis `secondaryStorage` and production secure cookies.
- Protect high-cost public endpoints (`POST /api/explore/chat`, `POST /api/explore/shortlists/share`) with invisible self-hosted Proof-of-Work (`altcha-lib`), per-IP token budgets, and a global daily LLM spend circuit-breaker.
- Cap anonymous pagination depth on `/api/explore/universities` and deploy unlinked honeypot routes that immediately trigger IP blocks.

### 4. Core Database & Infrastructure Protection

- Eliminate runtime `postgres` superuser usage via four least-privilege roles: `db_migrator`, `bff_app_rw`, `bff_explore_ro` (dedicated read-only pool for `/api/explore/*` isolated from user PII and `ipeds_raw`), and `etl_pipeline` (isolated from user PII).
- Enable PostgreSQL Row-Level Security (RLS) on tenant-owned tables (`StudentWorkspace`, `CounselorNote`, `SavedItem`, `ComparisonSession`, `ReportGeneration`) via Prisma `$extends` transaction-local `set_config`.
- Deploy `PgBouncer` (transaction pooling, `scram-sha-256`), `pgaudit` (targeted object auditing on PII tables + DDL/role auditing), `pg_stat_statements` anomaly monitoring, and `pgBackRest` encrypted PITR backups.
- Isolate PostgreSQL and Redis onto internal Docker networks (`internal: true` in prod, `127.0.0.1`-only in dev) and enforce Redis ACLs disabling dangerous/admin commands.

## Acceptance Criteria

- Zero unauthenticated access to user PII, `passwordHash`, FastAPI proxy, or full-database university dumps.
- Automated scripts (`curl` / Python `requests`) attempting bulk scraping of `/api/explore/universities` or spamming `/api/explore/chat` are blocked by Anubis PoW, ALTCHA verification, or `429` rate limits.
- `bff_explore_ro` database connections cannot `SELECT` from `User` or `ipeds_raw` tables at the PostgreSQL permission layer.
- `npm run lint` and end-to-end verification pass after each phase without regressing normal student/parent discovery UX.
