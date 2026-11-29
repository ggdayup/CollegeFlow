# 01 — System Overview

> Durable C4 container map and core boundaries for CollegeFlow. For exact module lists, routes, and Prisma fields, query `graphify-out/` or read the source directly. For file-level invariants, run `python3 ~/.gemini/scripts/stigmergy_sense.py --radar`.

## C4 Level 1 — System Context

CollegeFlow is a college decision intelligence platform helping students, parents, and counselors compare US universities using verified institutional data (IPEDS, CDS, College Scorecard) and generate shareable comparison shortlists and reports.

```mermaid
flowchart LR
    Student["Student / Parent"] --> CF
    Counselor["Counselor"] --> CF
    Admin["Admin / Operator"] --> CF

    subgraph CollegeFlow
        CF["CollegeFlow Platform"]
    end

    CF --> LLM["OpenAI-Compatible / Gemini LLM\n(Conversational Discovery & Parsing)"]
    CF --> Stripe["Stripe\n(Payments & Subscriptions)"]
    CF --> Email["SMTP Provider\n(Email Verification)"]
    CF --> IPEDS["NCES / IPEDS\n(Government Data)"]
    CF --> CDS["Universities\n(Common Data Set)"]
    CF --> Scorecard["College Scorecard\n(Outcomes Data)"]
```

## C4 Level 2 — Containers

```mermaid
flowchart TB
    Browser["Browser\n(React SPA)"]

    subgraph "Node.js Runtime"
        Vite["Vite Dev Server\n:38030\n(Frontend HMR)"]
        BFF["Express BFF\n:38090\n(Auth · API · Explore · PDF)"]
    end

    subgraph "Python Runtime (uv)"
        FastAPI["FastAPI\n:38080\n(Data Ingestion)"]
        Celery["Celery Worker\n(Optional Async Crawling)"]
    end

    subgraph "Infrastructure"
        PG["PostgreSQL\n:35432\n(pgvector)"]
        Redis["Redis\n:36379\n(Caching)"]
    end

    Browser --> Vite
    Vite -- "/api proxy" --> BFF
    Browser -- "direct (prod)" --> BFF
    BFF -- "/api/proxy" --> FastAPI
    BFF --> PG
    FastAPI --> PG
    BFF -. cache .-> Redis
    Celery --> PG
    Celery -- crawling --> External["External Websites"]
```

### Container Responsibilities

| Container | Default Port | Technology | Owns | Does NOT Own |
|-----------|--------------|------------|------|--------------|
| **React SPA** | `38030` | Vite + React 19 + Tailwind | UI rendering, client routing, shortlist UX, teaser overlays | Persistent storage, auth secrets, server-side gating |
| **Express BFF** | `38090` | Express + Better Auth + Prisma 7 | Auth sessions, `/api/explore/*`, entitlement enforcement, PDF generation, Stripe webhooks | Data ingestion, web scraping, Python ETL |
| **FastAPI Pipeline** | `38080` | FastAPI + Scrapy + `uv` | Data ingestion, catalog crawling, curriculum parsing, IPEDS ETL | User management, public web serving, auth |
| **PostgreSQL** | `35432` | PostgreSQL 16 + pgvector | Persistent data across `public`, `ipeds_meta`, `ipeds_raw`, `ipeds_curated` schemas | Transient cache |
| **Redis** | `36379` | Redis | Proxy/comparison cache (degrades to in-memory cache when unavailable) | Authoritative relational records |

## Durable Data & Auth Boundaries

- **4 Data Domains** (exact models live in `prisma/schema.prisma`):
  - **Identity**: `User`, `SavedItem`, `SubscriptionHistory`, `StripeSubscription`
  - **Workspace & Sharing**: `StudentWorkspace`, `DecisionProfile`, `ProfileWeight`, `ComparisonSession`, `ComparisonOption`, `CounselorNote`, `ReportGeneration`, `SharedShortlistSnapshot`
  - **Data Asset**: `University`, `School`, `Major`, `BroadField`, `DetailedField`, `UniversityMajorAssociation`, `CipCode`, `MajorCipMapping`, `MajorRanking`, `UniversityRankingLineage`, `UniversityExternalIdentifier`
  - **IPEDS & Undergrad Projection**: `MetricDefinition`, `InstitutionMetric`, `InstitutionProgramField`, `InstitutionCandidate`, `InstitutionPublishDecision`, `UniversityUndergradProfile`
- **Unified User & Auth Tables**: Better Auth writes directly to Prisma's `User` table (`user.modelName = "User"`). Better Auth manages `account`, `session`, and `verification` via raw `pg.Pool` (not Prisma), with FKs referencing `User(id)`.
- **`role` vs `userType`**: `userType` is persona (`STUDENT | COUNSELOR | PARENT`); `role` is entitlement tier (`GUEST < FREE < PRO < COUNSELOR < ADMIN`).
- **Open vs Gated Routes**: `/api/explore/*` and `/share/:token` are public zero-barrier endpoints (PRD-011, PRD-309, PRD-403). Paid routes enforce `requireSession` + `requireEntitlement('PRO' | 'COUNSELOR')` in `server/server.ts`.

## Related ADRs

- [ADR-001](../adr/ADR-001-postgresql-source-of-truth.md)
- [ADR-003](../adr/ADR-003-vite-middleware-vs-reusable-bff.md)
- [ADR-004](../adr/ADR-004-saas-entitlement-boundary.md)
- [ADR-005](../adr/ADR-005-ipeds-raw-mirror-and-product-projection.md)
- [ADR-006](../adr/ADR-006-role-based-user-management-and-collaborative-sharing.md)
