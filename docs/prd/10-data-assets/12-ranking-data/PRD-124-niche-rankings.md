# PRD-124: Niche Rankings

Status: Draft

## Data Asset Contract

- Source Authority: Niche published rankings and ratings (Best Colleges, Best Colleges by Major, Best Campus, student reviews).
- Product Value: Supports student-facing perception, fit, qualitative campus-life comparison, and broad U.S. undergraduate major discovery. Niche provides student-sourced data on campus life, safety, diversity, and student satisfaction alongside major-level rankings that complement official ranking sources.
- User-visible Fields: Overall rank and letter grade (A+ to D-), major-specific rank (Best Colleges by Major), category-specific grades (academics, campus life, value, professors, diversity, safety, food, housing), review count, rating year.
- Verification Requirement: Ranking or rating claims must retain source, category, year or release context.
- Freshness Requirement: Annual refresh aligned with Niche data availability.
- Versioning Rule: Source-specific rating and ranking changes must remain traceable.
- Known Limitations: Niche ratings are based on student reviews and surveys, which introduce self-selection bias. Review counts vary significantly by institution, and smaller schools may have insufficient data. Ratings are subjective and should not be treated as authoritative academic measures.
- Downstream Consumers: Discovery, fit explanation, reports.

## Source Context

**Coverage**: U.S. colleges and universities with significant student review data.

**Rating & Ranking Categories**:
- Best Colleges (overall rank & letter grade A+ to D-)
- Best Colleges by Major (P0 subject/major coverage; see [PRD-128](PRD-128-subject-and-major-rankings.md))
- Category grades: Academics, Campus Life, Value, Professors, Diversity, Safety, Food, Housing
- Student review counts and sentiment

## Product Rules

- Niche ratings must be displayed as student-sourced data, not as authoritative academic rankings.
- Review count should be prominently displayed alongside ratings: "Based on X student reviews."
- Low review count warning: "This rating is based on fewer than X reviews and may not be representative."
- Niche ratings should not be compared directly with US News, QS, or THE rankings. They serve a different purpose (student perception vs. academic standing).
- When Niche data is used in fit explanations, it should be framed as: "Student perception data suggests..."

## Data Gap Handling

- When Niche data is unavailable for an institution, the system should not infer ratings.
- Users should see: "Student review data is not available for this institution."
- Demand vote integration: Users can request Niche coverage for institutions without review data.
