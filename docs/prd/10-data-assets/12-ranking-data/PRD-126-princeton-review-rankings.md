# PRD-126: The Princeton Review Rankings

Status: Draft

## Data Asset Contract

- Source Authority: The Princeton Review published annual college rankings (*The Best 390 Colleges* / *Best Value Colleges* topical Top-20 lists).
- Product Value: Captures student experience, campus culture, career support, and quality-of-life dimensions that traditional prestige rankings miss. Particularly valuable for fit matching and differentiating schools with similar academic standing.
- User-visible Fields: Topical list name (e.g., Best Career Services, Happiest Students, Best Quality of Life, Best Campus Food, Best College Dorms, Best Value Colleges), rank within Top 20 (`#1`–`#20`), publication year, source verification ID.
- Verification Requirement: Every topical badge or rank must retain the exact Princeton Review list title, rank (`#1`–`#20`), and publication year.
- Freshness Requirement: Annual refresh aligned with The Princeton Review's late-summer publication cycle.
- Versioning Rule: Topical list memberships and ranks are year-specific; historical appearances are preserved for trend visibility.
- Known Limitations: The Princeton Review intentionally does **not** publish a single overall national university ranking. Its lists are survey-based (160,000+ student surveys) and only publish the Top 20 (or Top 50 for Best Value) per topic, meaning absence from a list does not imply poor performance.
- Downstream Consumers: University discovery (topic filters & badges), fit engine, comparison workspace, counselor reports.

## Source Context

**Coverage**: U.S. undergraduate institutions featured in *The Best 390 Colleges* and *Best Value Colleges* editions.

**Priority Topical Lists (P0)**:
- **Career & Outcomes**: Best Career Services, Best Schools for Internships, Best Alumni Network, Best Value Colleges.
- **Student Experience & Quality of Life**: Happiest Students, Best Quality of Life, Best Campus Food, Best College Dorms, Their Students Love These Colleges.
- **Academics & Faculty**: Best Classroom Experience, Professors Get High Marks, Most Accessible Professors.

**Methodology Notes**:
- Based primarily on student survey responses across 60+ survey questions, combined with institutional data for Best Value / financial aid lists.
- Measures perceived student experience and institutional support rather than research output or selectivity.

## Product Rules

- Never synthesize or display an "overall Princeton Review rank" — always label the exact topical list name and year (e.g., `"Princeton Review 2026 — Best Career Services #4"`).
- On university listing pages, Princeton Review lists act as **topical filters / highlight badges** (selecting a topic list sorts its `#1`–`#20` schools first, followed by other institutions).
- In the comparison workspace, surface topical badges to explain campus-experience differentiation between schools with similar academic ranks.
- Do not mix Princeton Review topical ranks into cross-source overall percentile calculations.

## Data Gap Handling

- Absence from a Top-20 list must be displayed neutrally (e.g., `"Not in Princeton Review Top 20 for [Topic] ([Year])"`), never as a negative rating or low rank.
- Do not infer or extrapolate ranks beyond the published Top-20 / Top-50 cutoff.
