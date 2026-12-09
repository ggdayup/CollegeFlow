# PLAN-ux-100x — CollegeFlow 全链路 100× 体验跃迁技术方案

## 1. Scope & Worktree
- **Worktree**: `/Users/ggdayup/ggdayup-syncthing/code/CollegeFlow-ux100x`
- **Branch**: `feat/ux-100x` (branched from `main @ d22ddee`)
- **Shared Local Services**: PostgreSQL `:35432` (pgvector/pg16), Redis `:36379`

## 2. Decision-1-First Governance & Exclusion Rationale
- **Where `gemini-decision-1` IS used**: Continues to power closed-set NLU, intent routing, prompt-injection guarding, qualitative anxiety probes, and 7-axis relevance scoring in `server/exploreDecisionNlu.ts` (zero output tokens, single prefill call, deterministic fail-open).
- **Explicit Exclusion Rationale for New Endpoints**:
  - **`POST /api/explore/copilot/draft` (AI Shortlist Draft Generator)**: Explicitly excludes `gemini-decision-1` and generative LLM hallucination risk for candidate selection and tiering. Candidate eligibility is computed deterministically via PostgreSQL (`buildExploreWhereClause`, shared 1:1 with `/api/explore/universities`), tiering is computed deterministically via `evaluateUniversityTier` & `evaluateBudgetFit` (`src/utils/tieringEngine.ts`), and per-school grounded rationales are synthesized deterministically from verified official columns so every number, badge, and source citation has zero drift and sub-100ms latency.
  - **`POST /api/explore/shortlists/:token/feedback` (Family Collaboration Feedback)**: Pure deterministic CRUD validation + atomic PostgreSQL JSONB update; no LLM or probabilistic judgment required.

## 3. Data & API Changes

### 3.1 Prisma Schema & Migration (Backward-Compatible with `main`)
- Add nullable `feedbackJson Json?` column to `SharedShortlistSnapshot` in `prisma/schema.prisma`.
- Migration: `prisma/migrations/20261208030000_add_shared_shortlist_feedback/migration.sql` (`ALTER TABLE "SharedShortlistSnapshot" ADD COLUMN IF NOT EXISTS "feedbackJson" JSONB;`).

### 3.2 New & Enhanced Explore APIs (`server/exploreRoutes.ts` + `server/exploreCopilotDraft.ts`)
1. **`POST /api/explore/copilot/draft`**:
   - Input: `{ criteria?, background?, language?, aidPerspective?, excludeUniversityIds?, targetCount?, focusTier? }`
   - Uses `buildExploreWhereClause` to fetch top candidates from `UniversityUndergradProfile`.
   - Runs pure `buildAiShortlistDraft()` engine (`server/exploreCopilotDraft.ts`): dual-mode allocation (`PERSONALIZED` vs `SELECTIVITY_GRADIENT`), budget/diversity ranking, grounded per-school `reasonsZh`/`reasonsEn`, and portfolio `diagnostics`.
   - Strictly honors `PRD-002` copy guard (no bare `IPEDS`, no outbound URLs, never fabricates missing fields).
2. **`GET /api/explore/shortlists/:token` (Enhanced)**:
   - Hydrates `feedback` (`reactions` summary per school + `comments` list) alongside existing `items`, `tierSummary`, `balanceHints`.
3. **`POST /api/explore/shortlists/:token/feedback`**:
   - Login-free family interaction endpoint protected by `exploreWriteRateLimiter`.
   - Supports `{ action: 'react', universityId, reaction: 'LIKE' | 'QUESTION' | 'OVER_BUDGET', authorName, clientId }` (toggle per client/author) and `{ action: 'comment', universityId?, authorName, body }` (sanitized plain text, strips URLs, capped length & total entries).

## 4. Frontend Modules & UX Refactor

### 4.1 Editorial Academic Light Design System (`src/index.css`, `index.html`, `src/App.tsx`)
- Warm stone/alabaster canvas (`#FAFAF9`), deep indigo primary (`#312E81` / `#4338CA`), refined serif display accent for editorial headings + clean sans body + tabular monospace numerals.
- Clean header with `AI 选校草案` quick button alongside `选校单`.

### 4.2 Decision Insight Visuals (`src/components/InsightVisuals.tsx`)
- `AdmissionsFitRuler`: SAT/ACT 25%–75% percentile band + student score marker + plain-language placement label.
- `BudgetComparisonBar`: Sticker COA vs. Net Price / Aid offset vs. Family Budget marker.
- `RankingDivergenceBadge`: Inline compact divergence indicator.
- `computeCompareWinners()` (`src/utils/compareInsights.ts`): Pure helper computing best-in-class badges on `/compare`.

### 4.3 Active AI Draft Tray (`src/components/AiDraftDrawer.tsx`) & Non-Intrusive Nudges (`src/components/SmartNudgeBanner.tsx`)
- Slide-over drawer showing Reach/Target/Safety draft cards, inline SAT/Budget quick tuning, grounded "Why it fits" explanations, per-school tier toggle/remove/adopt, and 1-click non-destructive merge into `shortlistStore`.
- `SmartNudgeBanner`: Dismissible single-line diagnostic nudge on `/explore` when filter conflict or shortlist tier imbalance is detected.

### 4.4 Surface Upgrades
- `src/pages/HomeDiscoveryPage.tsx`: Editorial hero polish + 1-click "生成 AI 选校草案" CTA on the criteria dock.
- `src/pages/ExploreSchoolsPage.tsx` + `src/components/BackgroundBar.tsx` + `src/components/ExploreFilterSidebar.tsx`: Unified top command & background capsule bar, collapsed secondary ranking strip & long-tail facets, progressive disclosure cards with `AdmissionsFitRuler` & `BudgetComparisonBar`.
- `src/pages/ComparisonPage.tsx`: Best-in-class metric winner badges + inline visual bars + quick AI fill-gap button.
- `src/pages/SharedShortlistPage.tsx`: Mobile-first responsive polish, family role identity bar, per-school reactions & comments via `/feedback`, and co-create "Save as New Share Link" mode.

## 5. Verification Plan
1. Unit tests (`tests/explore/copilot-draft.test.ts` + `src/utils/compareInsights.test.ts`) + existing test suite (`npm test`, including `prd002-copy-guard.test.ts`).
2. TypeScript lint (`npm run lint`) & Vite production build (`npm run build`).
3. Live PostgreSQL migration + BFF & Vite startup + Playwright / HTTP end-to-end verification across `/`, `/explore`, `/compare`, `/share/:token` (desktop + mobile viewport screenshots).
