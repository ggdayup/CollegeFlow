# Project Notes

This file preserves condensed historical context that does not belong in prompt-resident `AGENTS.md` or in-code Stigmergy headers. Durable module invariants live directly in code headers (`@hard-gate`, `@rejected`, `@adr-decision`).

## Restart & Deprecations (Nov 2026)

- **Plane Deprecated**: Plane task-tracker integration was removed from the project. Local sources of truth are `docs/prd/` (anchored on `PRD-011`), `docs/architecture/`, `docs/adr/`, `graphify-out/`, and in-code Stigmergy headers.
- **Python Environment (`uv`)**: `backend/` migrated from `venv`/`pip` to Astral `uv` (`cd backend && uv sync`, `uv run --project backend ...`).
- **FastAPI Port Standardized (`38080`)**: Standardized FastAPI pipeline port to `38080` and Express BFF default port to `38090`.
- **Graphify + Stigmergy**: Graphify (`graphify-out/`) owns structural navigation; Stigmergy headers (`stigmergy_sense.py --radar`) own module-level invariants and rejected patterns.

## Historical Lessons & Decisions

- **Docker Port Conflicts**: When containers start without host port bindings due to local port conflicts, stop the conflicting process, run `docker compose down`, and recreate services.
- **Wikidata & Ranking Ingestion**: Prefer targeted identifiers (IPEDS/Scorecard `scorecardUnitId`, Wikidata `P1771` / `P5584`), exact English label checks instead of `skos:altLabel`, strict HTTP timeouts, and tie-preserving sync. Never fabricate ranks; null out non-matching records.
- **University Classification Bug**: Substring matching previously matched `art` inside `Dartmouth`; always use word boundaries and explicit category rules in enrichment scripts.
- **Official Catalog Traceability**: `UniversityMajorAssociation.sourceUrl` stores exact official catalog URLs for backend/admin auditability. Public UI must retain users in-platform using static citations, badges, and verification IDs (never outbound redirects to external sites).
- **Registrar Table Parsing**: Track `current_school` statefully across `<tr class="areaheader">` rows while filtering non-school headers (`Bachelor of`, `Minor`, etc.) to skip duplicate degree-grouped tables; copy `td` and `.decompose()` responsive label spans before `.get_text()`. Merge degrees by normalized program key before filtering Bachelor's (`deg.startswith("b")`).
- **Vector Matching Seeding**: Run `uv run --project backend python backend/matcher.py seed` to populate SentenceTransformers reference vectors for the 152 standard majors before semantic matching.
- **Scratch Utilities**: `scratch/` contains one-off local investigation and enrichment scripts. Verify behavior before reusing.
