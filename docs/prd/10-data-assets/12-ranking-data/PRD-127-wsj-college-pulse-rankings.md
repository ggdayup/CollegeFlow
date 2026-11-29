# PRD-127: WSJ / College Pulse Rankings

Status: Draft

## Data Asset Contract

- Source Authority: The Wall Street Journal / College Pulse *Best Colleges in the U.S.* annual rankings (produced in partnership with Statista).
- Product Value: Provides a strong **career outcomes, salary impact, and social mobility** counterweight to prestige-heavy rankings like U.S. News and QS. Highly relevant for ROI-focused families and students prioritizing post-graduation earnings and graduation speed.
- User-visible Fields: Overall U.S. rank, overall score (where published), sub-pillar scores/ranks (Student Outcomes, Learning Environment, Diversity), publication year, tie status, verification ID.
- Verification Requirement: Ranking claims must retain source (`WSJ / College Pulse`), edition year, rank, and tie context.
- Freshness Requirement: Annual refresh aligned with WSJ / College Pulse publication cycle (typically September).
- Versioning Rule: Annual rankings remain year-specific; note methodology changes (e.g., 2024 overhaul that shifted 70% weight to student outcomes).
- Known Limitations: Covers U.S. four-year institutions meeting WSJ/College Pulse survey and federal data thresholds (typically Top 400–500 U.S. colleges); does not cover non-U.S. institutions. Heavy weighting on salary impact and graduation rate uplift can produce rankings that diverge sharply from traditional reputation-based lists.
- Downstream Consumers: University discovery (multi-source sort), comparison workspace (cross-source divergence highlighting), ROI / fit explanations, counselor reports.

## Source Context

**Coverage**: U.S. four-year colleges and universities (combining national universities and liberal arts colleges into a single U.S. cohort).

**Ranking Categories**:
- Best Colleges in the U.S. (overall combined U.S. list)
- Sub-rankings: Best Salaries, Best Social Mobility, Best Student Experience (where published)

**Methodology Notes**:
- Heavily weighted toward **Student Outcomes (70%)**: salary impact vs. similar peers, years to pay off net price, and graduation rate impact.
- Remaining weight covers **Learning Environment (20%)** (student survey on teaching, career prep, facilities) and **Diversity (10%)**.
- Unlike U.S. News, WSJ/College Pulse evaluates National Universities and Liberal Arts Colleges in one combined list, which should be noted when comparing against U.S. News categories.

## Product Rules

- Always label year and combined U.S. scope (e.g., `"WSJ / College Pulse 2026 — Best U.S. Colleges #12"`).
- Support sorting university lists by WSJ / College Pulse rank on discovery pages.
- In the comparison workspace, when WSJ / College Pulse rank diverges materially from U.S. News or QS, automatically highlight the divergence with methodology context (e.g., `"Ranks higher on WSJ due to strong graduate salary impact and net-price payoff"`).
- Preserve published ties and never average WSJ rank with U.S. News or QS.

## Data Gap Handling

- If an institution is outside the published WSJ / College Pulse list (or is a non-U.S. institution), display `"Not ranked by WSJ / College Pulse ([Year])"` rather than leaving blank or estimating.
- Never extrapolate missing sub-pillar scores from federal IPEDS/Scorecard data.
