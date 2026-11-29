# PRD-125: Ranking Normalization and Ties

Status: Draft

## Purpose

Define product requirements for comparing ranking sources without distorting source-specific meaning — so users can see how different sources evaluate the same institution without creating false equivalence.

## Problem

Students and parents see different rankings from US News, QS, and THE and want to understand what they mean together. However, each source uses different methodology, scope, and category definitions. Combining them without context creates misleading impressions.

## Product Rules

- Preserve original ranks and ties from each source.
- Do not invent ranks for missing institutions.
- Normalize only for comparison views that clearly label the normalized interpretation.
- Show source, year, category, and known limitation context for ranking-derived comparisons.
- Missing ranking data should remain missing rather than being inferred.

## Normalization Approach

### Percentile-Based Normalization (for comparison views only)

When displaying multiple ranking sources side-by-side:

- Convert each rank to a percentile within that source's cohort: `percentile = (1 - rank / total_ranked) * 100`
- Display the original rank alongside the percentile: "US News: #15 (Top 5%)"
- Percentile values enable visual comparison while preserving original rank meaning

### Tie Handling

- When a source publishes tied ranks (e.g., "ranked #15-20"), preserve the range.
- Percentile for tied ranks should use the midpoint of the range.
- Display: "US News: #15-20 (Tied)" — the tie status must be visible.

### Missing Data

- When a source has not ranked an institution, do not assign a percentile or inferred rank.
- Display: "Not ranked by [source]" — the absence of data is itself meaningful information.

### Methodology Change Warnings

- When a source has changed its methodology, rankings before and after the change should be flagged:
  - "US News methodology changed in 2025. Ranks from 2024 and 2025 may not be directly comparable."
- Users should not compare pre- and post-methodology-change ranks as if they measure the same thing.

## Comparison View & Listing Sort Requirements

### Multi-Source Listing Sort Behavior

When users switch the active ranking source on university or major listing pages:

1. **Ordinal sources** (U.S. News, QS, THE, WSJ, CSRankings, Niche ordinal lists): sort ascending by published rank within the selected source and category, preserving ties (secondary tie-breaker: alphabetical or institution name, never an invented sub-rank).
2. **Grade-based sources** (Niche letter grades A+ through D-): sort by grade tier (`A+ > A > A- > ...`) with secondary sort by published ordinal rank if available, and clearly label the grade basis.
3. **Topical / non-global lists** (The Princeton Review Top-20 lists): do not force onto a global ordinal sort; instead provide topic-list filtering (e.g., "Best Career Services Top 20") and sort ranked members #1–#20 first, followed by unranked schools.
4. **Unranked / missing institutions**: always appear after ranked institutions with an explicit `"Not ranked by [source]"` label — never imputed, hidden silently, or assigned rank `#9999`.

### Automated Divergence Highlighting (Comparison Workspace)

When the platform compares multiple institutions or programs inside the Comparison Workspace, it should automatically detect and highlight two distinct divergence signals:

1. **Overall vs. Subject/Major Divergence**:
   - Triggered when an institution's target-major rank differs materially from its overall rank (e.g., percentile gap ≥ 15 percentage points, or top-20 target major paired with outside-top-50 overall rank, or vice versa).
   - Framed neutrally with source attribution: e.g., `"Stronger in Computer Science (#8 CSRankings) than overall standing (#42 U.S. News National)"` or `"Higher overall prestige (#12 U.S. News) than published target-major standing."`
2. **Cross-Source Divergence**:
   - Triggered when two or more P0 overall sources disagree materially on the same institution (e.g., percentile gap ≥ 20 percentage points across U.S. News, QS, THE, WSJ, or Niche).
   - Paired with an inline methodology cue explaining *why* they diverge (e.g., `"QS weighs global employer & academic reputation heavily; WSJ weighs graduate salary impact and graduation rates"`).

### Multi-Source Display Rules

When the platform shows multiple ranking sources for the same institution:

1. Each source's original rank, category, and year must be displayed.
2. Percentile normalization may be used for visual comparison (e.g., radar charts, bar charts).
3. A methodology comparison cue should be available: `"Why do these rankings differ?"`
4. No `"average rank"` or `"combined score"` should be computed across sources — this creates false precision.

## Downstream Consumers

- Ranking comparison (PRD-120)
- University discovery (PRD-302)
- Fit engine (PRD-201)
- Reports and deliverables (PRD-402)
