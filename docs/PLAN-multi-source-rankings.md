# Technical Design & Implementation Plan: Multi-Source University & Major Rankings

> **Plan File**: `docs/PLAN-multi-source-rankings.md`
> **Mode**: Architecture & Implementation Plan (No code written yet)
> **Source PRDs**:
> - [PRD-120: Ranking Product Strategy](prd/10-data-assets/12-ranking-data/PRD-120-ranking-product-strategy.md)
> - [PRD-121: US News](prd/10-data-assets/12-ranking-data/PRD-121-usnews-rankings.md) | [PRD-122: QS](prd/10-data-assets/12-ranking-data/PRD-122-qs-rankings.md) | [PRD-123: THE](prd/10-data-assets/12-ranking-data/PRD-123-times-higher-education-rankings.md) | [PRD-124: Niche](prd/10-data-assets/12-ranking-data/PRD-124-niche-rankings.md)
> - [PRD-125: Normalization, Ties & Divergence](prd/10-data-assets/12-ranking-data/PRD-125-ranking-normalization-and-ties.md)
> - [PRD-126: The Princeton Review](prd/10-data-assets/12-ranking-data/PRD-126-princeton-review-rankings.md) | [PRD-127: WSJ / College Pulse](prd/10-data-assets/12-ranking-data/PRD-127-wsj-college-pulse-rankings.md) | [PRD-128: Subject & Major Rankings](prd/10-data-assets/12-ranking-data/PRD-128-subject-and-major-rankings.md)

---

## 1. Scope & Non-Negotiable Constraints

### P0 Ranking Coverage
- **Institution / Overall (6 sources)**: U.S. News (National & Liberal Arts), QS World, Times Higher Education (THE), Niche Best Colleges, The Princeton Review (topical Top-20 lists), WSJ / College Pulse Best Colleges.
- **Subject / Major (4 sources)**: U.S. News Best Undergraduate Programs, QS World University Rankings by Subject, CSRankings, Niche Best Colleges by Major.

### Core UX Capabilities
1. **Listing Page Multi-Source Switching & Sorting** (`ExploreSchoolsPage.tsx` + `/api/explore/universities`): switch active ranking source and sort by ordinal rank, Niche letter grade, Princeton Review topic Top-20, or subject rank when a major/CIP filter is active. Unranked schools always sort `NULLS LAST` with explicit `"Not ranked"` labeling.
2. **Comparison Workspace Automated Divergence Highlighting** (`ComparisonPage.tsx` + `/api/explore/compare`): automatically detect and explain:
   - **Overall vs. Subject/Major Divergence** (综排 vs 专排)
   - **Cross-Source Divergence** (跨榜单分歧) with inline methodology context.
3. **University Detail Multi-Source Matrix** (`UniversityDetailPage.tsx`): display all P0 overall rankings, Princeton Review badges, and subject rankings with scope tags (`Undergrad` vs. `Global Subject / Research`) and verification IDs.

### Hard Invariants (from `AGENTS.md`)
- **Zero fabrication**: Never invent, hash-generate, or interpolate rankings, grades, review counts, or verification IDs. Every persisted row must carry a real `verificationId` (e.g., `QS-2026-WUR-001`, `WSJ-2026-US-012`, `CSR-2026-CS-001`) tracing to an authoritative published dataset.
- **No outbound UI links**: Keep `sourceUrl` as internal provenance metadata only; UI renders static in-platform badges, methodology explanations, and audit IDs.
- **Prisma 7 driver adapter**: All ingestion and sync scripts must instantiate `PrismaClient` via `pg.Pool` + `@prisma/adapter-pg`.
- **Backward compatibility**: Keep `rankingUsNews` and `rankingQs` fields on `University`, `UniversityUndergradProfile`, and `/api/explore/*` responses intact so existing pages and shared shortlists never break.

---

## 2. System Architecture Overview

```text
data/rankings/{source}/{year}.json   (Verified, schema-validated source manifests)
        │
        ▼
scripts/rankings/ingest-rankings.ts  (Idempotent upsert → UniversityRankingLineage & MajorRanking)
        │
        ▼
scripts/rankings/sync-profile-rankings.ts  (Materialize fast sort columns + JSON summary into UniversityUndergradProfile)
        │
        ▼
PostgreSQL (:35432)
  ├── UniversityRankingLineage (canonical multi-year, multi-source, multi-category institution ranks)
  ├── MajorRanking             (canonical subject/major ranks with degreeScope, bands, CIP link)
  └── UniversityUndergradProfile (denormalized sort columns + rankingsSummary + princetonReviewBadges)
        │
        ▼
src/utils/rankingEngine.ts (Shared domain logic: source metadata, percentile normalization, divergence detector)
        │
        ├──► server/exploreRoutes.ts (/universities, /filters, /universities/:id, /compare)
        └──► React Frontend (ExploreSchoolsPage, ComparisonPage, UniversityDetailPage, RankingBadge, RankingDivergenceCallout)
```

---

## 3. Phase-by-Phase Technical Design & Task Breakdown

### Phase 1: Database Schema & Migration (`prisma/schema.prisma`)
**Owner**: Database / Backend Agent (`poteto-agent`)

1. **Extend `UniversityRankingLineage`**:
   - Add fields:
     - `category String @default("OVERALL")` — distinguishes `NATIONAL`, `LIBERAL_ARTS`, `WORLD`, `US_COMBINED`, or Princeton Review topic slugs (`BEST_CAREER_SERVICES`, `HAPPIEST_STUDENTS`, etc.).
     - `rankUpper Int?` — upper bound for ties or bands (e.g., `#51-100` → `rankInteger: 51, rankUpper: 100`).
     - `rankDisplay String?` — exact published display string (`#15`, `#15-20`, `#51-100`, `A+`).
     - `letterGrade String?` — Niche grades (`A+`, `A`, `A-`, ..., `D-`).
     - `score Float?` — published overall score (QS/THE/WSJ where available).
     - `totalRanked Int?` — cohort size for PRD-125 percentile normalization.
     - `reviewCount Int?` — Niche student review count.
     - `verificationId String` — required audit ID (backfill existing rows before enforcing non-null or default to migration-safe nullable + ingestion gate).
     - `metadataJson Json?` — sub-pillar scores (WSJ pillars, Niche category grades: campusLife, food, dorms, safety, value, professors).
   - Update unique constraint:
     - Replace `@@unique([universityId, year, source, isGlobal])` with `@@unique([universityId, year, source, category])` so a school can hold multiple Princeton Review topical lists or both U.S. News National + Best Value in the same year.
   - Add index: `@@index([source, category, year, rankInteger])`.

2. **Extend `MajorRanking`**:
   - Add fields:
     - `category String @default("OVERALL")` — e.g., CSRankings sub-area (`AI`, `SYSTEMS`, `THEORY`, `OVERALL`) or U.S. News specialty.
     - `sourceSubjectName String` — source's original published subject/major name (per PRD-128).
     - `degreeScope String @default("UNDERGRAD")` — `UNDERGRAD` | `GLOBAL_SUBJECT` | `RESEARCH` | `GRADUATE`.
     - `cip2 String?` — 2-digit CIP family code (`11`, `14`, `52`, etc.) for direct join with `/api/explore/universities?cip=11`.
     - `rankUpper Int?` and `rankDisplay String?` — preserves QS Subject bands (`#51-100`) and ties.
     - `tieCount Int @default(0)` and `totalRanked Int?`.
     - `snapshotDate DateTime?` — for CSRankings rolling-window snapshots.
   - Update unique constraint:
     - `@@unique([universityId, standardMajorId, year, source, category, degreeScope])`.
   - Add indexes: `@@index([source, cip2, year, rankInteger])`, `@@index([standardMajorId, source, year])`.

3. **Extend `UniversityUndergradProfile` (Denormalized Explore Read Model)**:
   - Add fast SQL sort columns & indexes:
     - `rankingUsNewsCategory String?` (`NATIONAL` | `LIBERAL_ARTS`)
     - `rankingThe Int?`
     - `rankingWsj Int?`
     - `rankingNiche Int?`
     - `nicheGrade String?` (plus `nicheGradeOrder Int?` — `1` for `A+` .. `12` for `D-` so SQL `ORDER BY` is trivial and indexable)
     - `rankingsSummary Json?` — compact latest-year map keyed by source (`US_NEWS`, `QS`, `THE`, `WSJ`, `NICHE`) containing `{ rankInteger, rankUpper, rankDisplay, letterGrade, year, category, totalRanked, tieCount, reviewCount, verificationId }`.
     - `princetonReviewBadges Json?` — array of latest Top-20 badges `{ listKey, listLabelEn, listLabelZh, rank, year, verificationId }`.
     - `princetonTopicKeys String[] @default([])` — GIN-indexed array of topic keys for O(1) topic filtering on `/api/explore/universities`.
   - Add indexes:
     - `@@index([countryCode, rankingQs])`
     - `@@index([countryCode, rankingThe])`
     - `@@index([countryCode, rankingWsj])`
     - `@@index([countryCode, rankingNiche])`
     - `@@index([countryCode, nicheGradeOrder])`
     - `@@index([princetonTopicKeys], type: Gin)`

4. **Update Architecture Docs**:
   - Update `docs/architecture/03-data-architecture.md` with the updated models and denormalization sync contract.

---

### Phase 2: Shared Ranking Domain Engine (`src/utils/rankingEngine.ts` + `src/types/explore.ts`)
**Owner**: Full-Stack / Domain Agent (`poteto-agent`)

1. **Type Contracts (`src/types/explore.ts`)**:
   - Define `InstitutionRankingSource = 'US_NEWS' | 'QS' | 'THE' | 'WSJ' | 'NICHE' | 'PRINCETON_REVIEW'`.
   - Define `SubjectRankingSource = 'USN_UNDERGRAD' | 'QS_SUBJECT' | 'CSRANKINGS' | 'NICHE_MAJOR'`.
   - Define `RankingSnapshot`, `PrincetonReviewBadge`, `MajorRankingItem`, `RankingDivergenceInsight` (`type: 'OVERALL_VS_MAJOR' | 'CROSS_SOURCE'`, `severity: 'HIGH' | 'MODERATE'`, `headlineEn/Zh`, `explanationEn/Zh`, `methodologyCueEn/Zh`, `citations[]`).
   - Extend `ExploreSortKey` with `'qs_asc' | 'the_asc' | 'wsj_asc' | 'niche_asc' | 'niche_grade_asc' | 'major_rank_asc'`.
   - Extend `ExploreUniversityItem` with optional `rankingsSummary`, `princetonReviewBadges`, `matchedMajorRanking` (when `cip` filter is active), and `ExploreCompareItem` with `rankingLineages`, `majorRankings`, `divergences`.

2. **Ranking Metadata & Normalization Engine (`src/utils/rankingEngine.ts`)**:
   - `RANKING_SOURCE_META`: static registry for all 6 institution + 4 subject sources with bilingual names, short badges, sort mode (`ORDINAL` | `GRADE` | `TOPICAL`), scope badge, methodology summary (EN/ZH), and methodology-change advisories (e.g., U.S. News 2025, WSJ 2024).
   - `computeRankPercentile(rankInteger, rankUpper, totalRanked)`: implements PRD-125 midpoint percentile formula `((1 - midpoint / totalRanked) * 100)`. Returns `null` if `totalRanked` is missing (never guesses).
   - `formatRankDisplay(snapshot)`: preserves ties (`#15-20 (Tied)`), bands (`#51-100`), Niche grades (`A+ · #12`), and `"Not ranked"` states.
   - `detectRankingDivergences({ overallSnapshots, majorRankings, targetCip, language })`:
     - **Overall vs. Major**: compares best available overall percentile against target-major percentile; triggers when `|overallPct - majorPct| >= 15` OR (major rank `<= 20` and overall rank `> 50`, or vice versa).
     - **Cross-Source**: compares all available P0 ordinal overall sources (`US_NEWS`, `QS`, `THE`, `WSJ`, `NICHE`); triggers when `maxPct - minPct >= 20` (minimum 2 sources present); selects the highest- and lowest-ranked sources and attaches their methodology contrast cue.
   - Unit tests (`src/utils/__tests__/rankingEngine.test.ts` or Vitest/Node test runner) covering ties, bands, missing data, percentile midpoints, and both divergence detectors.

---

### Phase 3: Verified Data Ingestion Pipeline (`scripts/rankings/` & `data/rankings/`)
**Owner**: Data Pipeline Agent (`poteto-agent`)

1. **Manifest Schema (`scripts/rankings/schema.ts`)**:
   - Strict validation schema for JSON manifests under `data/rankings/{source}/{year}.json`.
   - Rejects any entry without `verificationId`, `source`, `year`, `category`, and at least one stable institution key (`unitId` / `wikidataId` / exact `nameEn`).
   - Includes a canonical `data/rankings/subject-cip-map.json` mapping each source's published subject name to platform `Major.id` and `cip2` (keeping `sourceSubjectName` verbatim).

2. **Idempotent Ingestion & Profile Sync Scripts**:
   - `scripts/rankings/ingest-rankings.ts`: reads validated manifests, resolves `universityId` via `scorecardUnitId` → `wikidataId` → exact `nameEn` (no fuzzy guessing; writes unresolved names to `scratch/unmatched-rankings.json` for manual review), upserts `UniversityRankingLineage` and `MajorRanking` in transactions using Prisma 7 `pg.Pool` + `@prisma/adapter-pg`.
   - `scripts/rankings/sync-profile-rankings.ts`: aggregates latest verified year per source from `UniversityRankingLineage` into `UniversityUndergradProfile` (`rankingUsNews`, `rankingQs`, `rankingThe`, `rankingWsj`, `rankingNiche`, `nicheGrade`, `nicheGradeOrder`, `rankingsSummary`, `princetonReviewBadges`, `princetonTopicKeys`).
   - `scripts/rankings/verify-rankings.ts`: post-ingestion audit checking coverage counts per source, zero missing `verificationId`, zero negative/zero ranks, and tie/band integrity.

3. **Initial P0 Verified Dataset Rollout**:
   - Retire/replace heuristic rank generation in `src/ingest/ingestRankings.ts` (mark deprecated or remove hash fallback so fabricated ranks can never re-enter the DB).
   - Prepare verified seed manifests for P0 sources (starting with top U.S. institutions already in `UniversityUndergradProfile` + CSRankings open dataset + verified U.S. News / QS / THE / WSJ / Niche / Princeton Review datasets provided/verified from official published tables).

---

### Phase 4: Backend API Extensions (`server/exploreRoutes.ts` & `docs/architecture/05-api-contracts.md`)
**Owner**: Backend Agent (`poteto-agent`)

1. **`GET /api/explore/universities`**:
   - Extend `SORT_SQL` for `qs_asc`, `the_asc`, `wsj_asc`, `niche_asc`, `niche_grade_asc` (all `ASC NULLS LAST, p."nameEn" ASC`).
   - Support `princetonTopic=<listKey>`: filters or prioritizes schools matching `p."princetonTopicKeys" @> ARRAY[$n]::text[]`, ordering by their rank within that topic (`#1`–`#20`) first, then unranked schools.
   - Support `majorRankingSource=<source>` when `cip=<cip2>` is present: joins latest verified `MajorRanking` for `(universityId, source, cip2)` so `sort=major_rank_asc` sorts by `mr."rankInteger" ASC NULLS LAST` and returns `matchedMajorRanking` on each card.
   - Return `rankingsSummary` and `princetonReviewBadges` on each `ExploreUniversityItem`.

2. **`GET /api/explore/filters`**:
   - Add `rankingSources` summary (available counts per P0 institution source, latest year per source), `princetonTopics` list (with school counts), and `majorRankingSources` counts.

3. **`GET /api/explore/universities/:id`**:
   - Fetch and return full `rankingLineages` (all sources + years) and `majorRankings` (with `sourceSubjectName`, `degreeScope`, `rankDisplay`, `verificationId`).

4. **`GET /api/explore/compare`**:
   - Hydrate each compared university with full `rankingsSummary`, `princetonReviewBadges`, and `majorRankings` (filtered/prioritized by `intendedCip` if supplied).
   - Run `detectRankingDivergences()` server-side and return `divergences` on each `ExploreCompareItem` plus comparison-level cross-school divergence summary.

5. **Update `docs/architecture/05-api-contracts.md`** to document all new query parameters and response fields.

---

### Phase 5: Frontend UX Implementation
**Owner**: Frontend Agent (`poteto-agent`)

1. **Reusable Ranking Components**:
   - `src/components/RankingBadge.tsx`: renders source-aware badges (ordinal `#12`, tied `#15-20 (Tied)`, band `#51-100`, Niche `A+`, Princeton Review topical ribbon, or muted `"Not ranked"`), with hover/click methodology tooltip + audit `verificationId` (no outbound links).
   - `src/components/RankingDivergenceCallout.tsx`: renders bilingual callouts for **「综排 vs 专排」分歧** and **「跨榜单分歧」** with expandable `"Why do these rankings differ?"` methodology comparison drawer/popover.

2. **Discovery & Listing Page (`src/pages/ExploreSchoolsPage.tsx`)**:
   - Upgrade sort selector into a clear **Ranking Source & Sort** bar:
     - Institution sources: `U.S. News` | `QS` | `THE` | `WSJ / College Pulse` | `Niche (Rank / Grade)` | `Princeton Review (Top-20 Topic Filter)`.
     - Subject sources (auto-activated when user selects a Major / CIP filter): `U.S. News 本科专业` | `QS Subject` | `CSRankings` | `Niche Major`.
   - Update university cards to highlight the currently selected ranking source as primary badge + compact secondary pills for other available P0 sources + matched major rank badge when filtering by major.
   - Show methodology-change info pill when sorting by U.S. News or WSJ.

3. **Comparison Workspace (`src/pages/ComparisonPage.tsx` & `src/pages/SharedShortlistPage.tsx`)**:
   - Replace the single `US News` row with a structured **Multi-Source Rankings** comparison group:
     - U.S. News (National / Liberal Arts)
     - QS World
     - Times Higher Education (THE)
     - WSJ / College Pulse
     - Niche (Grade + Rank + Review count)
     - Princeton Review (Top-20 Topical Badges)
     - Target Major Rankings (when an intended major/CIP is selected, showing U.S. News Undergrad, QS Subject, CSRankings, Niche Major side-by-side with `degreeScope` badge).
   - Render `RankingDivergenceCallout` automatically at the top of the Rankings section whenever `divergences.length > 0`, highlighting hidden-gem major strength or cross-source methodology gaps.

4. **University Detail Page (`src/pages/UniversityDetailPage.tsx`)**:
   - Replace the single U.S. News pill in the hero header with a multi-source summary strip.
   - Add a **Rankings & Reputation Matrix** section (institution-level multi-source table + Princeton Review topical badges + verification IDs).
   - Add a **Subject & Major Rankings** section showing all P0 subject rankings with `degreeScope` tags and source subject names.

5. **Localization (`src/utils/chineseLocalization.ts`)**:
   - Add EN/ZH/ZHT labels for all 10 P0 ranking sources, Princeton Review topic names, degree scopes, methodology summaries, and divergence templates.

---

## 4. Open Technical Decisions to Confirm Before Execution

1. **Data Sourcing for Initial P0 Seed**: Because `AGENTS.md` strictly forbids fabricated rankings, how would you like to supply the initial P0 datasets?
   - **Option A (Recommended)**: Start with **CSRankings** (open GitHub dataset) + existing verified U.S. News/QS records in DB, and provide/curate verified JSON/CSV files for **THE, WSJ, Niche, Princeton Review, U.S. News Undergrad, QS Subject, Niche Major** covering the top ~50–100 U.S. universities first, then expand coverage iteratively.
   - **Option B**: Build the full schema, ingestion CLI, API, and UI first with a verified starter pack (top 20–30 flagship U.S. universities across all P0 sources) so the end-to-end UX can be verified immediately while broader data curation continues.

---

## 5. Verification Checklist (Phase X)

- [ ] **Schema & Migration**: `npx prisma db push && npx prisma generate` succeeds cleanly; `npm run lint` (`tsc --noEmit`) passes with 0 errors.
- [ ] **Data Authenticity Audit**: `npx tsx scripts/rankings/verify-rankings.ts` confirms 100% of ingested `UniversityRankingLineage` and `MajorRanking` rows have non-empty `verificationId`, valid `rankInteger > 0`, preserved ties/bands, and zero heuristic/fabricated records.
- [ ] **Unit Tests**: `rankingEngine.ts` tests pass for percentile midpoint calculation, tie/band formatting, Niche grade ordering, Overall-vs-Major divergence detection, and Cross-Source divergence detection.
- [ ] **API Verification**:
  - `GET /api/explore/universities?sort=qs_asc`, `wsj_asc`, `the_asc`, `niche_asc` return strictly ordered results with `NULLS LAST` and tie stability.
  - `GET /api/explore/universities?cip=11&majorRankingSource=CSRANKINGS&sort=major_rank_asc` sorts by CS rank and attaches `matchedMajorRanking`.
  - `GET /api/explore/compare?ids=...&intendedCip=11` returns multi-source ranks and accurate `divergences` payloads.
- [ ] **UI & E2E Verification**:
  - Listing page switches between all P0 sources smoothly and renders explicit `"Not ranked"` states for unranked schools.
  - Comparison page renders multi-source rows and automatically displays **「综排 vs 专排」** and **「跨榜单分歧」** callouts with methodology tooltips and zero outbound links.
  - University detail page renders full multi-source matrix + subject rankings with `degreeScope` badges.
  - `npm run build` succeeds cleanly.
