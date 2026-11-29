# PRD-128: Subject and Major Rankings

Status: Draft

## Purpose

Define the product strategy, source contracts, taxonomy alignment, and UX rules for **subject-level and major-level rankings**, enabling students and counselors to evaluate target-field strength independently from overall institutional prestige.

## Data Asset Contract

- Source Authority (P0):
  1. **U.S. News Best Undergraduate Programs** (Business, Engineering, Computer Science, Nursing, Economics, Psychology, and sub-specialties).
  2. **QS World University Rankings by Subject** (5 broad faculty areas and 55+ narrow subjects).
  3. **CSRankings** (metrics-based Computer Science department rankings by research area: AI, Systems, Theory, Interdisciplinary).
  4. **Niche Best Colleges by Major** (broad U.S. undergraduate major rankings combining federal outcomes and student reviews).
- Product Value: Solves the core applicant mistake of choosing schools solely by overall rank. Surfaces "hidden gem" programs (strong target major at a moderately ranked university) and warns when a prestigious university has limited or unranked standing in the student's intended major.
- User-visible Fields: Source name, published subject/major name, degree scope (`Undergraduate` vs. `All / Research` vs. `Graduate`), rank (including range/band such as `#51-100` where published), tie status, year, verification ID, mapped platform standard major (`Major` / CIP-aligned).
- Verification Requirement: Every subject ranking record must preserve the source's original subject label, degree level scope, publication year, rank/band, and verification ID.
- Freshness Requirement: Annual refresh for U.S. News, QS Subject, and Niche Major; semi-annual or snapshot-versioned refresh for CSRankings (which updates continuously with publication windows, e.g., 10-year rolling window).
- Versioning Rule: Subject rankings are year-specific (or snapshot-date + window-specific for CSRankings). Historical ranks are preserved.
- Known Limitations:
  - Subject taxonomies differ across sources (e.g., QS "Computer Science and Information Systems" vs. U.S. News "Undergraduate Computer Science" vs. CSRankings "CS Overall / AI").
  - QS Subject and CSRankings reflect research and global reputation across all levels (including graduate/faculty output), whereas U.S. News Undergraduate and Niche Major focus specifically on undergraduate programs.
  - Lower ranks in QS Subject are published as bands (e.g., `#51-100`, `#101-150`) rather than exact integers.
- Downstream Consumers: Major discovery & listing pages, university detail pages, comparison workspace (Overall vs. Major divergence highlighting), fit engine, counselor reports.

## Source Context (P0 Sources)

### 1. U.S. News Best Undergraduate Programs
- **Scope**: U.S. undergraduate programs (explicitly distinct from U.S. News Best Graduate Schools).
- **Key Fields**: Business (plus Finance, Accounting, Marketing, Management, etc.), Engineering (with/without doctorate), Computer Science (plus AI, Cybersecurity, Software Engineering, etc.), Nursing, Economics, Psychology.
- **Methodology**: Peer assessment surveys by deans and senior faculty at accredited undergraduate programs.

### 2. QS World University Rankings by Subject
- **Scope**: Global universities across 5 broad faculty areas and 55+ narrow subjects.
- **Methodology**: Academic reputation, employer reputation, research citations per paper, H-index, and International Research Network (IRN), with discipline-specific weights.
- **Band Handling**: Exact ranks for top tiers (e.g., `#1`–`#50`), rank bands thereafter (`#51-100`, `#101-150`, etc.). Must preserve bands verbatim.

### 3. CSRankings
- **Scope**: Computer Science departments (U.S. and Global cohorts), filterable by sub-area (AI, Systems, Theory, Interdisciplinary) and publication year window.
- **Methodology**: 100% metrics-based count of faculty publications at top-tier peer-reviewed CS conferences, geometric-mean weighted across sub-areas.
- **Product Value**: High trust among CS applicants and counselors; completely transparent and immune to subjective survey bias, though biased toward research-active faculty volume rather than undergraduate teaching quality.

### 4. Niche Best Colleges by Major
- **Scope**: Broad U.S. undergraduate majors (dozens of standard majors including CS, Business, Biology, Communications, Design, Pre-Med/Health, Engineering, Performing Arts, etc.).
- **Methodology**: Blends U.S. Department of Education data (major popularity, earnings, graduation outcomes) with Niche student reviews and overall college grades.

## P1 / P2 Subject Expansion Roadmap

- **Multi-discipline**: THE World University Rankings by Subject (11 core subjects), ARWU Global Ranking of Academic Subjects (GRAS, 55 subjects).
- **Vertical / Specialty**: Poets&Quants / Financial Times (Undergraduate Business, MBA, Finance), DesignIntelligence (Architecture & Interior Design), The Hollywood Reporter / Animation Career Review (Film, Animation & Game Design).

## Product Rules

1. **Preserve Degree Scope**: Never label a research/graduate-driven subject rank (e.g., QS Subject or CSRankings) as an "Undergraduate Teaching Rank". Always display a clear scope badge (`Undergrad`, `Global Research/Subject`, `CS Research Output`).
2. **Preserve Official Subject Names**: Map source subjects to platform standard majors (`Major` / CIP-aligned) for filtering and comparison, while displaying the source's original published subject title in provenance tooltips/details.
3. **Preserve Rank Bands and Ties**: Keep `#51-100` bands and tied ranks intact; never collapse a band into its upper or lower bound for display (midpoint may be used only for normalized visual positioning per [PRD-125](PRD-125-ranking-normalization-and-ties.md)).
4. **Listing Page Multi-Source Sort**: On major-specific discovery lists, allow users to switch and sort by any P0 subject ranking source available for that major (e.g., for Computer Science: switch between U.S. News Undergrad CS, QS CS Subject, CSRankings, and Niche CS).
5. **Comparison Workspace — Overall vs. Major Divergence**: Automatically highlight when a school's target-major rank diverges materially from its overall rank (e.g., `"CSRankings #6 vs. U.S. News National #33 — specialist strength in Computer Science"`).

## Data Gap Handling

- If a university offers a major (verified via IPEDS/official catalog) but has no published subject rank in a given source, display `"Program offered; not ranked by [Source] ([Year])"` — never imply the program does not exist or is weak.
- Never substitute an institution's overall rank into a missing subject-rank slot.
- Never fabricate or interpolate subject ranks from parent broad-field ranks.
