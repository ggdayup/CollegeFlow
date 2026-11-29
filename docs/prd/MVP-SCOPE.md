# CollegeFlow MVP Scope Document

**Date**: 2026-11-29 (Re-baselined to `PRD-011`)  
**Status**: Active — Aligned with [PRD-011: Restart Goal & Scope](00-charter/PRD-011-restart-goal-and-scope.md)

> [!IMPORTANT]
> The May 2026 B2B counselor-first SaaS MVP hypothesis (`\$49/month` counselor paywall, mandatory onboarding, no public search) was explicitly superseded by [PRD-011](00-charter/PRD-011-restart-goal-and-scope.md). Commercial paywalls, Stripe gating, and multi-tenant counselor CRM are frozen until the core undergraduate discovery-to-shortlist loop is validated with real families.

## Active MVP Hypothesis (Phase 1 — US Undergrad)

Students, parents, and advisors can explore US undergraduate universities with **zero background gate** and produce a source-backed, family-discussable **Reach / Target / Safety** shortlist within **30 minutes**, replacing fragmented rankings, LLM hallucinations, and manual spreadsheets.

## MoSCoW Classification (Phase 1)

### Must Have (Active / Shipped in Phase 1)

| Feature | PRD Reference | Role in Loop |
| :--- | :--- | :--- |
| Zero-barrier conversational discovery (`/`) | [PRD-309](30-user-experience/PRD-309-conversational-discovery-entry.md) | Lowest-friction entry with live PostgreSQL count handoff to `/explore` |
| Open US undergrad data workbench (`/explore`) | [PRD-011](00-charter/PRD-011-restart-goal-and-scope.md) | Filter by state, control, cost, acceptance rate, and NCES CIP 2020 majors |
| Data trust & plain-language source attribution | [PRD-002](00-charter/PRD-002-data-trust-and-citation-principles.md) | Every admission/cost/program claim traces to NCES IPEDS / CDS; zero fabrication |
| Optional background & transparent soft tiering | [PRD-011](00-charter/PRD-011-restart-goal-and-scope.md) | Progressive SAT/ACT/budget input adds Reach/Target/Safety badges without blocking browsing |
| Side-by-side comparison & print handout (`/compare`) | [PRD-206](20-intelligence-products/PRD-206-school-program-comparison.md), [PRD-303](30-user-experience/PRD-303-program-comparison.md) | Compare shortlisted options across admissions, cost, and programs |
| Read-only family shortlist sharing (`/share/:token`) | [PRD-403](40-collaboration/PRD-403-family-shortlist-share.md) | Shareable, live-hydrated family discussion page and printable handout |

### Next (Phase 2 — Multi-Region Expansion)

- UK, Hong Kong, Singapore, Australia, and Canada undergraduate coverage with unified official entry requirements (A-Level / IB / AP / Gaokao / language) and tuition.

### Frozen in Restart Phase (Deferred until Core Loop Validated)

- Commercial paywalls, Stripe checkout enforcement, and subscription tier locks (`PRD-500`–`PRD-506`).
- Counselor multi-tenant CRM, agency seat billing, and revenue-share attribution (`PRD-400`, `PRD-503`, `PRD-504`).
- Full-catalog syllabus/prerequisite crawling pipeline (`backend/` Scrapy + Gemini parser).
- Graduate (Master's/PhD) admissions, application submission, and black-box acceptance probability predictions.
