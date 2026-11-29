# PRD-120: Ranking Product Strategy

Status: Draft

## Purpose

Define how third-party rankings function as product evidence without becoming the sole decision authority.

## Ranking Roles

Ranking serves four product roles:

1. **Attraction Signal**: ranking is a primary reason students and parents become curious enough to compare options.
2. **Comparison Lens**: ranking helps compare schools, subjects, programs, and reputation context inside the Full Decision Workspace.
3. **Explanation Trigger**: ranking differences create useful explanations for reports and counselor discussions.
4. **Trust Test**: ranking claims are easy to challenge, so source, year, category, scope, tie, and missing-data context must be explicit.

## Ranking Layers

Ranking and reputation data must distinguish:

- **Institution-level ranking**: overall school reputation or broad institutional standing.
- **Subject / discipline ranking**: ranking for a broad academic field.
- **Program / major-related ranking**: ranking related to a student's intended program, major, or pathway.
- **Regional / country ranking**: ranking within a country, region, state, or market.
- **Reputation / review-style signal**: student perception, campus experience, or review-style signals when the source supports them.

Overall ranking and subject/program ranking are different signals. A school can be generally prestigious without being strongest in the student's target field, and a school can be less prominent overall while being highly relevant in a target field.

## P0 Ranking Portfolio & Expansion Roadmap

To break single-source bias (previously U.S. News only), the platform organizes rankings across four decision lenses: **Global Reputation & Research**, **U.S. Domestic Standing & Outcomes**, **Campus Experience & Fit**, and **Subject / Major Strength**.

### P0 Institution / Overall Rankings

| Source | Primary Lens | PRD |
| :--- | :--- | :--- |
| **U.S. News & World Report** (National Universities & Liberal Arts Colleges) | U.S. domestic academic benchmark | [PRD-121](PRD-121-usnews-rankings.md) |
| **QS World University Rankings** | Global academic & employer reputation (key for international students) | [PRD-122](PRD-122-qs-rankings.md) |
| **Times Higher Education (THE)** | Global teaching, research & citations | [PRD-123](PRD-123-times-higher-education-rankings.md) |
| **Niche Best Colleges** | Student perception, campus life & letter grades (A+ to D-) | [PRD-124](PRD-124-niche-rankings.md) |
| **The Princeton Review** | Topical Top-20 lists (career services, quality of life, happiness, dorms, food, value) | [PRD-126](PRD-126-princeton-review-rankings.md) |
| **WSJ / College Pulse Best Colleges** | U.S. career outcomes, salary impact & social mobility | [PRD-127](PRD-127-wsj-college-pulse-rankings.md) |

### P0 Subject / Major Rankings

| Source | Primary Lens | PRD |
| :--- | :--- | :--- |
| **U.S. News Best Undergraduate Programs** | U.S. undergraduate specialty programs (Business, Engineering, CS, Nursing, etc.) | [PRD-121](PRD-121-usnews-rankings.md), [PRD-128](PRD-128-subject-and-major-rankings.md) |
| **QS World University Rankings by Subject** | Global discipline standing across 5 broad areas & 55+ subjects | [PRD-122](PRD-122-qs-rankings.md), [PRD-128](PRD-128-subject-and-major-rankings.md) |
| **CSRankings** | Metric-driven Computer Science research output by sub-area | [PRD-128](PRD-128-subject-and-major-rankings.md) |
| **Niche Best Colleges by Major** | Broad U.S. undergraduate major coverage blending outcomes & student reviews | [PRD-124](PRD-124-niche-rankings.md), [PRD-128](PRD-128-subject-and-major-rankings.md) |

### P1 / P2 Expansion Roadmap

- **Institution-level**: ARWU (ShanghaiRanking), U.S. News Best Global Universities, Forbes America's Top Colleges, Washington Monthly, PayScale College Salary Report, Georgetown CEW (10/20/40-year ROI/NPV), QS Graduate Employability.
- **Subject / Vertical**: THE World University Rankings by Subject, ARWU GRAS, Poets&Quants / Financial Times (Business & Finance), DesignIntelligence (Architecture), The Hollywood Reporter / Animation Career Review (Film, Animation & Game Design).

## P0 Ranking Lens

The first paid comparison experience should support:

- overall institution ranking where available across all P0 sources;
- subject, discipline, program, or major-related ranking where available across all P0 subject sources;
- ranking source, year, category, and scope;
- tie handling and missing/unranked/unavailable states;
- **listing-page source switching and sorting**: users can switch the active ranking source on university and major discovery lists and sort by that source (unranked institutions appear after ranked ones with an explicit `"Not ranked"` state; non-ordinal sources such as Niche letter grades or Princeton Review topical Top-20 lists support grade/topic filtering and badge sorting rather than forced global ordinal mixing);
- **comparison workspace automated divergence highlighting**: automatically surface and explain both:
  1. **Overall vs. Subject/Major Divergence** (e.g., strong target-major rank despite moderate overall rank, or prestigious overall rank with weaker/unranked target-major standing);
  2. **Cross-Source Divergence** (e.g., significant gap between U.S. News, QS, THE, WSJ, and Niche for the same school, paired with methodology context).

The contrast between overall reputation and target-field strength, together with transparent cross-source divergence, is a P0 product value because it helps users avoid treating prestige as a single undifferentiated signal.

## Product Rules

- Rankings must be source-specific and year-specific.
- Ties must be preserved when the source publishes ties.
- Ranking category definitions must be visible or explainable when users compare sources.
- Conflicting rankings should be treated as signal diversity, not automatically resolved into a single truth.
- Rankings may support discovery, filtering, comparison, and reporting, but should not override verified institution or program facts.
- Ranking claims must not mix institution-level, subject-level, program-level, regional, and review-style signals without labeling their scope.
- Missing ranking data must not be treated as proof that an option is weak.
- Ranking is one decision lens, not the decision.

## Product Examples

Ranking explanations may highlight patterns such as:

- an option has stronger overall reputation than target-field evidence;
- an option has stronger target-field relevance than its overall ranking suggests;
- sources disagree or cover different scopes;
- one source ranks an option while another source lacks comparable coverage.

These explanations should be source-backed and should not invent ranking conclusions when source data is missing.

## Downstream Consumers

- University discovery
- Program comparison
- Fit engine
- Counselor reports
- Commercial packaging
