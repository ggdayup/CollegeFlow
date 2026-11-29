# PRD-310: Booking-Style Faceted School Filtering (`/explore`)

- **Status**: Approved & In Implementation
- **Owner**: Product & Engineering
- **Related PRDs**: `PRD-011`, `PRD-120`, `PRD-302`, `PRD-308`, `PRD-309`
- **Target Surface**: `/explore` (`src/pages/ExploreSchoolsPage.tsx`), `GET /api/explore/universities`, `GET /api/explore/filters` (`server/exploreRoutes.ts`)

## 1. Problem Statement
`/explore` previously offered only a flat top bar of single-select dropdowns (search, single CIP-2 major, single state, public/private toggle, max COA, `onlyRanked`). Although `UniversityUndergradProfile` and multi-source ranking tables already store rich, authoritative IPEDS + 10-source ranking data, students and parents could not progressively combine multiple criteria (e.g., *Northeast + West states*, *Acceptance Rate 15–30%*, *U.S. News National Top 50*, *Medium/Large campus*, *6-year graduation rate ≥ 75%*, *Niche A+ / A*, *multiple Princeton Review campus traits*) or see live matching counts per filter option before clicking.

## 2. Product Goals
Deliver a **Booking.com-style progressive faceted filtering experience** on `/explore` grounded 100% in authoritative PostgreSQL data:
1. **Left Faceted Sidebar (Desktop) + Slide-Over Drawer (Mobile)**: Collapsible filter groups with checkboxes, quick preset buckets, and range inputs.
2. **Dynamic Live Facet Counts (Disjunctive / Context-Aware)**: Every filter option displays the live count of matching universities under the user's current filters (excluding the facet's own dimension where appropriate so users can safely multi-select within a group without seeing zeroed-out siblings).
3. **Active Filter Chips Bar**: Selected filters appear as removable chips directly above the results list with a one-click "Clear all" action.
4. **Full URL Synchronization**: All multi-select and numeric range parameters persist in the URL query string for reload/shareability.
5. **Bilingual Parity (`zh` / `zh-Hant` / `en`)**: All facet headings, US region names, state names, size/selectivity/graduation buckets, and Princeton Review topics localize cleanly.

## 3. Authoritative Filter Dimensions (Zero Fabricated Fields)
All dimensions map strictly to populated columns in `UniversityUndergradProfile`, `UniversityRankingLineage`, and `MajorRanking`:

| Group | URL Param(s) | Filter Mode | Authoritative Backing Field(s) |
|---|---|---|---|
| **Popular / Quick Presets** | Combination shortcuts | One-click toggle | Top 50 U.S. News, Acceptance < 30%, COA ≤ $50K, Niche A+/A, Grad Rate ≥ 85% |
| **Institution Category & Control** | `control`, `usnCategory` | Multi-select checkboxes | `controlType` (`PUBLIC`, `PRIVATE_NONPROFIT`), `rankingUsNewsCategory` (`NATIONAL`, `LIBERAL_ARTS`) |
| **Annual Budget (COA)** | `minCoa`, `maxCoa` | Booking-style dynamic min–max dual-thumb range slider + live distribution histogram (computed on current non-COA filtered set) + synced min/max numeric inputs | `estimatedOutOfStateCoa` |
| **Admissions Selectivity** | `acceptTier` (or `acceptMin`/`acceptMax`) | Multi-select buckets (`<=15%`, `15-30%`, `30-50%`, `>50%`) + custom range | `acceptanceRate` |
| **Test Scores (SAT / ACT)** | `satMin`, `satMax`, `actMin`, `actMax` | Preset tiers + custom range (matches school 25–75% band) | `satTotal25`/`satTotal75`, `actComposite25`/`actComposite75` |
| **Campus Size (Undergrad Enrollment)** | `size` (`tiny`, `small`, `medium`, `large`) | Multi-select checkboxes (`<2k`, `2k–5k`, `5k–15k`, `15k+`) | `undergradEnrollment` |
| **Region & State** | `region`, `state` | Multi-select US Census Regions (`NORTHEAST`, `WEST`, `MIDWEST`, `SOUTH`) + searchable multi-select States | `state` |
| **Rankings & Niche Grade** | `onlyRanked`, `rankMax`, `nicheGrade`, `princetonTopic` | Top-N cutoff (`Top 20/50/100`), multi-select Niche grades (`A+`, `A`, `A-`, `B+`), multi-select Princeton Review topics (19 localized lists) | `rankingUsNews`/`rankingQs`/`rankingThe`/`rankingWsj`/`rankingNiche`, `nicheGrade`, `princetonTopicKeys` |
| **Outcomes & Retention** | `gradRateMin`, `retentionMin` | Threshold checkboxes (`≥85%`, `≥75%`, `≥60%` 6-yr grad; `≥90%`, `≥80%` retention) | `gradRate6yr`, `retentionRate` |
| **Major / Subject Rankings** | `cip`, `majorRankingSource` | Searchable CIP-2 major family selector + 4 subject ranking sources | `InstitutionProgramField`, `MajorRanking` |

*Note*: `hasCdsData` is intentionally excluded from the filter UI until `UniversityUndergradProfile.hasCdsData` has non-zero coverage in PostgreSQL.

## 3.5 Filter-Linked Multi-Level Sorting (`sortBy`)
- **URL Contract**: `sortBy=<field>:<dir>,<field>:<dir>,...` (up to 4 ordered levels, e.g., `sortBy=gradRate6yr:desc,coa:asc,usnews:asc`), fully backward-compatible with single-key `sort`.
- **Sortable Fields**: `usnews`, `qs`, `the`, `wsj`, `niche`, `nicheGrade`, `coa`, `acceptanceRate`, `sat`, `act`, `gradRate6yr`, `retentionRate`, `enrollment`, and `majorRank` (when a subject ranking source is active). All map strictly to an explicit SQL column allowlist with `NULLS LAST`.
- **Filter-Linked UX**: Directly in the Active Filter Chips / Results toolbar area:
  - Active sort levels display in priority order (`① → ② → ③`) with one-click `↑ / ↓` direction toggle, priority reorder (`← / →`), and `×` removal.
  - Currently active quantitative filters (e.g., COA, Graduation Rate, Retention Rate, Selectivity, SAT/ACT, Campus Size, Niche Grade, Rank) automatically surface as one-click `+ 按此排序` suggestions if not already in the sort sequence, alongside a `+ 添加排序维度` menu for any other metric.

## 4. Acceptance Criteria
- [ ] `GET /api/explore/universities` supports all new multi-select & range params (`usnCategory`, `minCoa`, `size`, `region`, `acceptTier`, `actMin`, `actMax`, `nicheGrade`, `gradRateMin`, `retentionMin`, `rankMax`, multi-value `princetonTopic`, multi-value `state`, multi-value `control`) and returns live `facets` counts alongside `items` and `pagination`.
- [ ] `/explore` renders a sticky left faceted sidebar on desktop (`lg:grid-cols-[300px_minmax(0,1fr)]`) and a "Filters (N)" slide-over drawer on mobile/tablet.
- [ ] Selecting multiple checkboxes within a group (e.g., `NATIONAL` + `LIBERAL_ARTS`, or `CA` + `NY` + `MA`, or `A+` + `A`) uses OR within the group and AND across groups, matching Booking.com behavior.
- [ ] Active Filter Chips bar displays every active filter with an `×` button to remove individually and a "Clear all" button.
- [ ] Zero fabricated fields, zero outbound external links, and full TypeScript (`npm run lint`) + build (`npm run build`) + live browser verification pass.
