# PRD Index

This directory is the product requirement source of truth for **CollegeFlow**.

PRDs define product intent, user value, decision rules, data asset contracts, and acceptance boundaries. Technical design, database schemas, API contracts, and implementation plans do not belong in `docs/prd/` (use `prisma/schema.prisma`, `graphify-out/`, `docs/adr/`, and in-code Stigmergy headers instead).

## Active Scope (Phase 1 — Nov 2026 Restart)

Start here for current product decisions:

- **[PRD-011: Restart Goal & Scope (Highest Priority Baseline)](00-charter/PRD-011-restart-goal-and-scope.md)**
- **[MVP Scope (Re-baselined to PRD-011)](MVP-SCOPE.md)**
- **[PRD-002: Data Trust and Citation Principles](00-charter/PRD-002-data-trust-and-citation-principles.md)**
- **[PRD-309: Conversational Discovery Entry (`/`)](30-user-experience/PRD-309-conversational-discovery-entry.md)**
- **[PRD-310: Booking-Style Faceted School Filtering (`/explore`)](30-user-experience/PRD-310-faceted-school-filtering.md)**
- **[PRD-311: Financial Aid & Scholarship Filtering, Sorting & Comparison](30-user-experience/PRD-311-financial-aid-and-scholarship-filtering.md)**
- **[PRD-312: `/explore` Conversational Filter Sync & Plain-Language Q&A](30-user-experience/PRD-312-explore-conversational-filter-sync.md)**
- **[PRD-313: Adaptive Guided Discovery Tree (Live-DB 20 Questions + Decision 1)](30-user-experience/PRD-313-adaptive-guided-discovery-tree.md)**
- **[PRD-403: Family Shortlist Share View (`/share/:token`)](40-collaboration/PRD-403-family-shortlist-share.md)**
- **[PRD-206: School / Program Comparison](20-intelligence-products/PRD-206-school-program-comparison.md)** & **[PRD-303: Program Comparison](30-user-experience/PRD-303-program-comparison.md)**
- **[PRD Glossary](PRD-GLOSSARY.md)**

## Directory Layers & Dependency Direction

Dependencies flow strictly downward from charter and data contracts to downstream UX and commercial surfaces:

```text
00-charter -> 10-data-assets -> 20-intelligence-products -> 30-user-experience -> 40-collaboration -> 50-commercial -> 60-trust-operations
```

| Layer | Directory | Current Status in Restart Phase |
| :--- | :--- | :--- |
| Charter & Principles | `00-charter/` (`PRD-000`–`PRD-011`) | **Active** (`PRD-011` and `PRD-002` govern Phase 1) |
| Data Assets | `10-data-assets/` (`10-overview/`, `11-institution-data/`, `12-ranking-data/`, `13-academic-program-data/`, `14-outcomes-data/`) | **Active** (upstream source authority & provenance contracts) |
| Intelligence Products | `20-intelligence-products/` (`PRD-200`–`PRD-206`) | **Partial** (`PRD-206` active; `PRD-200`–`PRD-205` progressive/optional) |
| User Experience | `30-user-experience/` (`PRD-300`–`PRD-313`) | **Active** (`PRD-309`–`PRD-313` govern `/` & `/explore`; `PRD-300` onboarding is optional, not a gate) |
| Collaboration | `40-collaboration/` (`PRD-400`–`PRD-403`) | **Partial** (`PRD-403` active; `PRD-400` counselor CRM frozen for Phase 1) |
| Commercial | `50-commercial/` (`PRD-500`–`PRD-506`) | **Frozen** in Restart Phase per `PRD-011` |
| Trust Operations | `60-trust-operations/` (`PRD-600`–`PRD-602`) | **Supporting** (admin data audit & privacy guardrails) |
