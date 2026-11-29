# PRD-311: Financial Aid & Scholarship Filtering, Sorting & Comparison

- **Status**: Implemented & Verified
- **Owner**: Product & Engineering
- **Related PRDs**: `PRD-002`, `PRD-011`, `PRD-206`, `PRD-303`, `PRD-310`
- **Target Surfaces**:
  - `/explore` — Left Faceted Sidebar, Quick Presets, Active Filter Chips, Multi-Level Sorting, University List Cards
  - `/compare` — Side-by-Side University Comparison Table

## 1. Problem Statement

Current school exploration (`PRD-310`) evaluates affordability solely through sticker price (`estimatedOutOfStateCoa` / Tuition & Fees). For budget-conscious families, sticker price alone is systematically misleading:
- Many high-sticker private universities ($85k+ COA) offer generous need-based grants (including `Need-Blind` admission and `100% Demonstrated Need Met`), resulting in substantially lower actual out-of-pocket Net Price.
- Conversely, many lower-sticker public universities offer little or no institutional aid to out-of-state or international students.
- International applicants face an additional cliff: most U.S. institutions that are `Need-Blind` for domestic students are `Need-Aware` or offer zero need-based aid to international students.

Without financial aid and scholarship dimensions in the discovery funnel, students and parents cannot screen for affordable, aid-friendly institutions early in shortlisting.

## 2. Product Goals

Elevate **Financial Aid (Need-Based)** and **Scholarships (Merit-Based)** to first-class filtering, sorting, card display, and comparison dimensions while strictly upholding `PRD-002` (Data Trust & Citation Principles):

1. **Applicant Aid Perspective Switch (`International` ↔ `Domestic / U.S.`)**:
   - Provide an explicit perspective toggle at the top of the Financial Aid & Scholarships filter group (defaulting to the user's profile/locale context or `International` for `zh`/`zh-Hant` and `Domestic` for `en`, always user-overridable and URL-synced).
   - Switching perspective dynamically adapts which backing policy and aid metrics govern the filters, card badges, and comparison rows (e.g., `International Need-Blind` & `International Aid Available` vs. `Domestic Need-Blind`, `IPEDS Average Net Price`, and `Domestic Need-Based Grant`).
2. **Phase 1 Core Filter Dimensions**:
   - **Admissions Aid Policy (Perspective-Aware)**:
     - International perspective: `International Need-Blind`, `International Need-Based Aid Available`, `International Merit/Non-Need Aid Available`.
     - Domestic perspective: `Domestic Need-Blind`, `Meets 100% Demonstrated Need` (or `≥ 90% Need Met`), `No-Loan Policy` (where verified).
   - **Merit Scholarship Availability**:
     - Filter for institutions offering institutional Merit (Non-Need-Based) scholarships, plus optional minimum average Merit award threshold (backed by CDS `H2A`).
   - **Net Price & Average Aid Range**:
     - **Average Net Price** range filter (Domestic perspective, backed by IPEDS SFA `NPT4` across all U.S. institutions).
     - **Average Financial Aid / Grant Award** threshold filter (International average award from CDS `H6`; Domestic average institutional grant from IPEDS SFA `IGRNT_A` / CDS `H2`).
   - **Quick Presets Integration**:
     - Add high-intent presets to the Popular Presets section (e.g., `国际生 Need-Blind`, `提供国际生助学金`, `提供 Merit 奖学金`, `低净费用 ≤ $25K`).
3. **Unified Exposure Across Discovery & Comparison**:
   - **University List Cards (`/explore`)**: Display compact, scannable aid badges (e.g., `Intl Need-Blind`, `Intl Aid Available`, `Merit Scholarships`, `Avg Net Price $XXk` / `Avg Intl Award $XXk`) alongside existing COA and selectivity metrics.
   - **Filter-Linked Multi-Level Sorting (`sortBy`)**: Add sortable aid dimensions (`netPrice`, `avgGrant`, `avgIntlAward`, `avgMeritAward`, `pctNeedMet`) following `PRD-310` Section 3.5 (`NULLS LAST`, filter-linked `+ 按此排序` suggestions).
   - **Side-by-Side Comparison (`/compare`)**: Add a dedicated **Financial Aid & Scholarships** section in the comparison matrix showing perspective-aware policy badges, Average Net Price, Average Need-Based Grant, % Need Met, Merit Scholarship Availability & Average Award, and International Aid Availability & Average Award, each with inline provenance cues.

## 3. Authoritative Data Asset Contracts (`PRD-002` Compliance)

Every metric and policy flag must trace to an authoritative source with a verification cue. Missing records must remain `null` and render explicitly as "Official data unavailable / 暂无官方数据" — never inferred, estimated, or defaulted to `false`.

| Dimension | Primary Authoritative Source | Current Local Availability | Coverage Scope |
| :--- | :--- | :--- | :--- |
| **Average Net Price & Institutional Grant Aid (Domestic)** | IPEDS Student Financial Aid (`sfa2324.csv` / `sfa2223_p1.csv`, `sfa2223_p2.csv`) | On disk in `data/ipeds/2024-25/provisional/` & `2023-24/final/` (requires ETL ingestion into `InstitutionMetric` & projection) | ~2,484 U.S. institutions |
| **International Aid Availability & Average Award** | Common Data Set (CDS) Section `H6` (`need_based_available`, `non_need_based_available`, `not_available`, `average_award`, `number_awarded`) | In PostgreSQL `cds_values` (`83` universities availability, `72` universities average award) | 83+ top U.S. universities (expanding with CDS ingestion) |
| **Merit (Non-Need-Based) Scholarships** | Common Data Set (CDS) Section `H2` / `H2A` (`awarded_non_need_based_scholarship_grant`, `first_time_merit_avg`, `first_time_merit_count`) | In PostgreSQL `cds_values` (`84` universities availability, `79` universities average merit) | 79–84+ top U.S. universities |
| **Need-Based Aid Generosity (`% Need Met`, Avg Package/Grant)** | Common Data Set (CDS) Section `H2` (`percent_need_met`, `average_need_based_scholarship_grant`, `average_financial_aid_package`) | In PostgreSQL `cds_values` (`84` universities) | 84+ top U.S. universities |
| **Need-Blind / Need-Aware & No-Loan Policy Flags** | Verified Institutional Admissions & Financial Aid Policy Registry (official university policy records with per-institution audit/verification IDs and academic-year effective dates) | Not yet seeded — must be curated strictly from official university admissions/aid pages with verification IDs | Explicitly verified institutions only (unverified institutions marked `UNKNOWN`, never guessed) |

### Data Integrity & Display Rules
1. **No False Negatives on Partial Coverage**: When filtering by CDS-backed dimensions (e.g., Merit availability or International Aid) or verified policy flags (`Need-Blind`), the UI must display a subtle coverage indicator (e.g., *"Based on 83 schools with official CDS H6 data"*) so users understand that unmatched schools may lack published CDS records rather than definitively offering zero aid.
2. **Perspective Disambiguation**: Never display Domestic `Need-Blind` without clearly labeling it `Domestic` when the user is browsing in `International` perspective, and vice versa.
3. **In-Platform Provenance Only**: Show source badges (`IPEDS SFA 2023-24`, `CDS H6`, `CDS H2A`, `Official Policy Audit ID`) inline without outbound external links.

## 4. URL & Filter State Contract

All new parameters persist in the `/explore` URL query string for shareability and reload stability:
- `aidPerspective`: `international` | `domestic`
- `aidPolicy`: multi-value (`intl_need_blind`, `intl_need_aid`, `intl_merit_aid`, `dom_need_blind`, `meets_full_need`)
- `meritAid`: boolean / flag (`1` for schools offering institutional Merit scholarships)
- `maxNetPrice` / `minNetPrice`: numeric USD bounds (IPEDS Average Net Price)
- `minAvgAid`: numeric USD lower bound (perspective-aware: International Average Award in `international` mode; Average Need-Based Grant / Institutional Grant in `domestic` mode)
- `sortBy`: extended with `netPrice`, `avgGrant`, `avgIntlAward`, `avgMeritAward`, `pctNeedMet`

## 5. Acceptance Criteria

- [x] **Data Pipeline**: IPEDS SFA (`sfa2324.csv` with `sfa2223` fallback) and PostgreSQL `cds_values` (`H2`, `H2A`, `H6`) plus verified Need-Blind policy records are projected onto `UniversityUndergradProfile` (and `hasCdsData` accurately reflects linked CDS records) with full provenance/verification IDs.
- [x] **Perspective Toggle**: Users can switch between `International` and `Domestic` aid perspectives in `/explore` and `/compare`; filter options, live facet counts, card badges, and sort suggestions update consistently.
- [x] **Faceted Filtering & Live Counts**: `GET /api/explore/universities` supports all Section 4 parameters and returns accurate disjunctive live facet counts for each aid option.
- [x] **Cards & Sorting**: University cards surface verified aid/scholarship badges and key amounts; multi-level sorting supports `netPrice`, `avgGrant`, `avgIntlAward`, `avgMeritAward`, and `pctNeedMet` with `NULLS LAST`.
- [x] **Comparison Parity**: `/compare` includes a dedicated **Financial Aid & Scholarships** section comparing policy, net price, need-based aid, merit aid, and international aid side by side.
- [x] **Bilingual & Trust Compliance**: Full `zh` / `zh-Hant` / `en` localization, zero fabricated values, clear coverage disclosures, and passing type-check (`npm run lint`), build (`npm run build`), and browser verification.
