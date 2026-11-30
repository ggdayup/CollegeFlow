# PRD-312: `/explore` Conversational Filter Sync & Plain-Language Q&A

- **Status**: Implemented & Verified (2026-11-29)
- **Owner**: Product & Engineering
- **Related PRDs**: `PRD-002`, `PRD-011`, `PRD-309`, `PRD-310`, `PRD-311`
- **Target Surfaces**:
  - `/explore` (`src/pages/ExploreSchoolsPage.tsx`, `src/components/ExploreChatAssistant.tsx`)
  - `/` (`src/pages/HomeDiscoveryPage.tsx`, shared session continuity)
  - `POST /api/explore/chat`, `POST /api/explore/chat/preview` (`server/exploreRoutes.ts`, `server/exploreChat.ts`)

## 1. Goal Brief

- **True End Goal (1 Sentence)**: 让不熟悉美本申请术语的学生和家长，无需跳离 `/explore` 学校列表即可用大白话持续调整全维度筛选条件、理解筛选结果与术语差异，并实时看到左侧筛选器与真实学校列表同步联动。
- **Primary Value Driver**: Experience（消除 COA、Need-blind、CIP、Merit Aid、Retention Rate 等美本申请术语墙，降低 `/explore` 高阶多维筛选器的使用门槛，把「看列表 → 改条件 → 懂差异」收束在单一页面内完成）。

## 2. Problem Statement

Currently, CollegeFlow splits conversational discovery (`/`, PRD-309) and multi-dimensional data filtering (`/explore`, PRD-310 / PRD-311) into two separate pages:
1. First-time students and parents landing on `/explore` face 20+ specialized filter dimensions (COA, Need-blind, Merit Aid, Net Price, CIP-2, Niche Grade, Retention Rate, Princeton Review lists, multi-level sorting) that assume familiarity with U.S. admissions terminology.
2. When users want to refine filters after inspecting real results (e.g., *"学费控制在 5 万以内、对国际生给奖学金多一点、别太卷"*), they must either hunt through nested filter panels or leave `/explore` to restart chat on `/`.
3. The existing discovery chat engine (`server/exploreChat.ts`) only maps 6 basic dimensions (`q`, `cip`, `states`, `control`, `maxCoa`, `onlyRanked`, `sort`) and does not cover selectivity tiers, campus size, graduation/retention rates, rankings/Niche/Princeton Review lists, financial aid policies, or net price.

## 3. Core Product Rules & Interaction Model

### 3.1 Low-Intrusion Surface ("Top Plain-Language Bar + Collapsible Right Drawer")
1. **Top Natural-Language Bar on `/explore`**:
   - A compact single-row natural-language input sits above the results workspace with 3–4 beginner-friendly clickable prompt pills (automatically switching to one-click constraint-relaxation pills when matching count is `0`).
   - A persistent toggle button displays existing conversation count (`AI 选校助手` / `继续对话 (N)`) so users can open or collapse the drawer at any time without cramping the left sidebar or university list cards.
2. **Collapsible Right-Side Chat Drawer (Non-Modal on Desktop)**:
   - Submitting from the top bar or clicking the toggle opens a right-docked chat drawer while keeping the left faceted sidebar and school list visible and interactive on desktop (`<dialog popover>` / non-blocking panel with explicit close button and `Esc` dismiss).
   - The drawer header displays the live matched university count and active filter summary synced directly from the URL.

### 3.2 Full-Dimension Bidirectional Filter Synchronization
1. **URL as Single Source of Truth**:
   - Every `/explore` filter dimension is serialized bidirectionally between `URLSearchParams` and `ExtractedExploreCriteria`:
     - `q`, `cip`, `state`, `region`, `control`, `usnCategory`
     - `minCoa`, `maxCoa`, `acceptTier`, `satMin`, `satMax`, `actMin`, `actMax`
     - `size`, `nicheGrade`, `gradRateMin`, `retentionMin`, `rankMax`, `onlyRanked`
     - `majorRankingSource`, `princetonTopic`
     - `aidPerspective`, `aidPolicy`, `meritAid`, `minNetPrice`, `maxNetPrice`, `minAvgAid`
     - `sort`, `sortBy`
2. **Incremental Patch Semantics & Manual Awareness**:
   - Before every `/explore` chat request, the client parses the live URL query string into `currentCriteria`, ensuring manual sidebar clicks/sliders/chips are immediately visible to the assistant.
   - By default, natural-language instructions apply **incremental additions, updates, or targeted removals (`clearFields`)** rather than wiping untouched manual filters.
   - Pure terminology or school-comparison questions leave `criteriaPatch` empty so current filters remain undisturbed.
3. **Transparent Diffs & One-Click Undo**:
   - Every assistant reply that modifies filters renders compact, plain-language change badges (`added` / `updated` / `removed`) plus an inline **Undo (`撤销本次改动`)** button that restores the exact pre-turn URL query string.
   - Newly changed active filter chips on `/explore` briefly highlight to give clear visual linkage (respecting `prefers-reduced-motion`).

### 3.3 Grounded Plain-Language Q&A (`PRD-002` Compliance)
1. **Terminology Translation**: Explain U.S. admissions terms (COA, Net Price, Need-Blind vs. Need-Aware, Merit Aid vs. Need-Based Aid, CIP, Retention Rate, Liberal Arts vs. National) in plain parent-friendly language (`zh` / `zh-Hant` / `en`), avoiding bare unexplained acronyms such as raw `IPEDS`.
2. **Server-Hydrated Visible School Grounding**:
   - When the user asks about currently displayed schools on `/explore` (e.g., comparing affordability, aid policies, or selectivity among top results), the client sends up to 6 `visibleUniversityIds`, and the backend hydrates their authoritative PostgreSQL `UniversityUndergradProfile` fields directly on the server.
   - The assistant must cite only verified PostgreSQL fields and explicitly disclose missing fields (`暂无官方数据 / Not reported`). Never fabricate acceptance rates, tuition, aid awards, rankings, starting salaries, or employment rates.
3. **Deterministic Fallback**:
   - When the LLM provider is unavailable or times out, deterministic NLU (`extractCriteriaDeterministically`) + guided responses still parse common plain-language requests across all major filter dimensions (including financial aid, selectivity, campus size, graduation rate, region, rankings, and sorting) and answer core terminology questions.

### 3.4 Seamless `/` ↔ `/explore` Continuity
1. `/` (`HomeDiscoveryPage`) remains intact per `PRD-309`.
2. Both `/` and `/explore` share the same local session store (`discoveryChatStore.ts`) with no login gate.
3. Navigating from `/` to `/explore?from=chat&...` carries over both the URL filters and the conversation history so users can open the `/explore` drawer and keep refining immediately.

## 4. Observable Success Metrics

- All 20+ `/explore` filter and sort dimensions map 1:1 between URL parameters, left sidebar controls, and conversational updates.
- Users can type plain-language multi-criteria queries (covering cost, international aid/merit, selectivity, size, region, major, outcomes, or sorting) and observe immediate synchronization in URL, left sidebar checkboxes/ranges, active filter chips, and university list cards.
- Every AI filter update displays exact change deltas and supports 1-click undo back to the prior filter state.
- Asking a terminology question or comparing currently displayed schools produces grounded, zero-hallucination answers without corrupting active filters.
- LLM outage degrades gracefully to deterministic plain-language filtering and guided explanations.

## 5. Explicit Non-Goals (Out of Scope)

- Do not remove or replace the `/` cold-start conversational entry (`PRD-309`).
- Do not build generic essay coaching, extracurricular advising, or off-topic chat.
- Do not invent admissions probabilities, starting salaries, employment placement rates, or unverified school statistics; do not add outbound university/ranking links (`PRD-002`).
- Do not require login or mandatory student-profile forms before chatting on `/explore`.
