# Project Notes

This file preserves condensed historical context that is useful but too bulky for prompt-resident `AGENTS.md`. Keep durable rules in `AGENTS.md`; keep task narratives and lower-frequency lessons here.

## Restart & Deprecations (Nov 2026)

- **Plane Deprecated**: Plane task-tracker integration was completely deprecated and removed from `AGENTS.md`, `docs/prd/README.md`, and UI placeholders. Local sources of truth are `docs/prd/`, `docs/architecture/`, `memory/project-notes.md`, and `graphify-out/`.
- **Python Environment (`uv`)**: The `backend/` Python data pipeline environment was migrated to `uv` (`uv sync` / `uv run`).
- **FastAPI Port Standardized (`38080`)**: Standardized FastAPI pipeline port across docs and config to `38080` (matching `src/utils/apiProxy.ts`).
- **Graphify Installed**: Local knowledge graph tooling (`graphify`) was installed for repository navigation (`graphify-out/` gitignored, updated via post-commit hook and `/graphify . --update`).

## Historical Strategy Notes

- Plane synchronization has been a recurring source of drift. Successful agents created or updated Plane issues in parallel with local planning artifacts, used robust temporary JSON payload files for HTML-rich updates, and always recorded modified files plus verification results before closing issues.
- Prisma 7 migration work established the current pattern: keep datasource URLs in `prisma.config.ts`, use `@prisma/adapter-pg` and `pg.Pool` for runtime clients and standalone scripts, and avoid old direct datasource initialization options.
- Docker port conflicts previously caused containers to start without host bindings. Reliable recovery was to stop the conflicting process, run `docker compose down`, then recreate services instead of changing configured app ports.
- Ranking and university ingestion stabilized after switching from broad public searches to targeted identifiers: IPEDS/Scorecard for U.S. schools, Wikidata IPEDS `P1771`, Wikidata QS `P5584`, source-specific ranking audit IDs, fallback datasets, and tie-preserving sync.
- SPARQL ingestion became reliable after replacing heavy `skos:altLabel` scans with indexed exact English label checks, local acronym filtering, strict timeouts, pagination, and fallback data.
- Ranking cleanup required deterministic allocation and purification: seed verified elite ranks first, distribute fallback ranges only when clearly marked as fallback, preserve direct ties, and null ranks for non-matching records.
- Curriculum crawling became stable by isolating Scrapy/Twisted in subprocesses, using FastAPI `BackgroundTasks` as a local execution path, treating Celery/Redis as optional, and storing task status in JSON files for uniform polling.
- Parser resilience improved after adding deterministic regex fallbacks for LLM failures such as `RESOURCE_EXHAUSTED`, especially for credit distributions, required courses, and prerequisite codes.
- Database and vector setup issues were resolved by cleaning ORM-specific connection parameters for native drivers and creating the pgvector extension before registering vector adapters.
- Frontend performance and UX improved through state lifting between landing and dashboard search, pre-wired entitlement gates, guest-mode paywall interceptions, custom SVG charts, and dynamic empty states for degree-level filters.
- Localization work succeeded by centralizing translations in `src/utils/chineseLocalization.ts`, extending component language props, translating dynamic data in memoized transformations, and using targeted scripts for repetitive JSX string conversions.
- University navigator data integrity issues included substring classification bugs such as matching `art` inside `Dartmouth`; prefer word boundaries and explicit category rules in enrichment scripts.
- Static premium university data and PostgreSQL records are blended at runtime. When updating official university majors, seed both static source data and PostgreSQL so the BFF output reflects the change.
- Previous UI/seed milestones include Harvard official undergraduate concentration seeding, multi-source major rankings, graduate/doctoral degree-level filtering, radar charts, cascade-card demands previews, and in-platform verification badges. Check Plane issue history for full task details.

## Source And Verification Reminders

- Authoritative university program data should come from official handbooks/catalogs or recognized public datasets. Example: Harvard undergraduate concentrations were aligned to the Harvard College Office of Undergraduate Education concentration handbook and recorded with a Harvard-specific audit ID.
- Academic routing should be deterministic: map verified standard majors into generic or official school divisions without inventing schools or programs.
- UI validation should retain users in-platform: source names, static citations, verification IDs, and badges are preferred over outbound links.

## Local Tooling Notes

- Scratch scripts under `scratch/` have been used for ingestion checks, ranking cleanup, Plane batch updates, and targeted file rewrites. Treat them as local utilities and verify behavior before reusing.
- If a compaction or interrupted edit leaves JSX syntax damaged, inspect terminal errors and conversation logs if available, then restore the nearest missing conditional/container structure before broad refactors.

## Null-Safe Decoupled Catalog Design (May 2026)

- **Optional Relational Schema**: Enforcing strict program catalog authenticity required decoupling crawled custom university programs from standard national majors. Making `standardMajorId` nullable in `UniversityMajorAssociation` allows newly crawled custom registrar programs to exist natively in the database without being forced into incorrect or imagined standard major links.
- **Strict Matcher Threshold Gating**: Standard major vector mappings must use a strict confidence threshold. Hybrid lexical-semantic scores below **0.85** are saved with `standardMajorId = NULL` and flagged as `isValidated = FALSE`. This strictly prevents weak matches from displaying incorrect or imagined relationships to users.
- **BFF Null-Safety Blending**: The Express BFF blending layer must tolerantly map nullable `standardMajor` associations using optional chaining (e.g. `cm.standardMajor?.nameZh`), providing clean fallbacks to custom registrar program names and degree levels while omitting standard metrics when unmapped.
- **Frontend Bento Empty States**: When a selected university has no schools or parsed majors mapped dynamically (uningested state), the React client should replace the split selector layout with a unified, glassmorphic "Catalog Sync Pending" card. This card displays the university's authentic database facts (ranks, cost, IPEDS/Wikidata entity links) and explains that catalog data is currently syncing with zero fabricated listings.

## Official Catalog Source Traceability (May 2026)

- **Source Traceability Field (`sourceUrl`)**: To prevent data fabrication and establish absolute verification traceability, every custom university major listing (`UniversityMajorAssociation` table) must store its exact official catalog reference URL.
- **Seeding Pipeline Alignment**: Static curated premium university seeds (`src/data/universitiesData.ts` and `prisma/seed.ts`) must carry these official catalog URLs directly to populate the database reliably on startup.
- **Crawled URL Capture**: When dynamic crawls are triggered, the crawler entrypoint URL must be saved in the database as `sourceUrl` upon task completion, ensuring that scraped programs automatically record their source catalog path.
- **Unified BFF and Frontend Badging**: The Express BFF server must propagate `sourceUrl` to the client, allowing the frontend React Next.js components to render elegant **"Verify Catalog / 查阅官方大纲"** micro-badges that redirect users to authentic university registrar handbooks in new tabs.

## Dynamic Catalog Program-Level URL Scraping & Matching (May 2026)

- **Bachelors-First Key-Merging Strategy**: Solve this by merging all degree listings under the same normalized program key, and then filtering them using a robust Bachelor's filter (e.g. `deg.startswith("b")` to capture BA, BS, BSCS, BArch, BMus, etc., and exclude MME, MS, PhD). This preserves 100% program-level URL purity in the database.

## Dynamic Catalog-First Crawler Discovery & School-Division Parsing (May 2026)

- **Dynamic School Resolution & Table Grouping**: University registrar catalogs often group academic programs under decorative category rows (e.g., `<tr class="areaheader">` for school divisions). By statefully tracking `current_school`, we can dynamically extract these academic schools, automatically upsert them into the database, and map the discovered custom majors directly to their correct official school divisions.
- **Double-Table Duplicate Bypass**: Some directories list programs twice: first alphabetically grouped under Degree Types (e.g., `Bachelor of Arts (BA)`, `Bachelor of Science (BS)`), and then alphabetically under School Divisions. We solved this duplication by initializing `current_school = None` and filtering out non-school headers with `is_real_school()` (skipping headers containing `Bachelor of`, `Artist Diploma`, `Minor`, etc.). This state-reset strategy elegantly discards the entire redundant first half of the table, isolating exactly the 81 authentic school-grouped undergraduate majors.
- **BeautifulSoup Cell Label Decomposition**: Responsive catalog tables often put label tags inside individual table cells (e.g., `<span class="table-header-text">Program</span>`). To prevent column shifting bugs, copy each cell `td` and use `.decompose()` on the label span before calling `.get_text()`. This isolates the exact program text and URLs, making the parser completely immune to layout and DOM shifts.
- **SentenceTransformers Vector Alignment**: pgvector semantic matching requires pre-seeded comparison reference vectors. By executing `python3 backend/matcher.py seed` to generate embeddings for all 152 standard national majors using SentenceTransformers, we activated the vector matching layer. This achieved near-perfect $1.0000$ and $0.9996$ coupling scores for newly crawled majors like `Computer Science`, `Chemistry`, `Mathematics`, and `Economics`.





## Core SaaS Strategic Refinement (May 2026)

- **Core SaaS Value Realignment**: Shifted the platform's authentication positioning from a simple login utility to a **Unified Decision Space (Decision Profile)**. Realized that authentication serves as the low-friction entry point for users to secure and persist their high-value decision-making assets (Holland RIASEC assessment results, GPA and course history, parent budget bentos, and target university wishlists) across long-cycle college applications.
- **B2B2C Workspace Collaboration (Sponsor Gating & Penetration)**: Designed the multitenant access penetration model where a paid PRO counselor's subscription premium access "penetrates" down to the workspace boards of their invited free students. This creates a powerful organic referral and viral loop where free students invite their counselors and parents to view their Decision Profile, securing long-term user retention.
- **CRM-First Strategic Re-prioritization**: Reframed the collaborative boards into an interactive **Admission Workspace (升学决策 CRM)** containing Student Profiles, Major Shortlists with intelligent risk tags, University Shortlists (Reach/Target/Safety), Net Cost ROI graphs, private Counselor Notes, Action Checklists, and structured CSV reports. Prioritized this B2B2C CRM tool as the primary commercial vehicle for Phase 1 (over general referral marketing), enabling quick B2B2C user viral acquisition.
- **Dynamic Decision Engine & Retention Trigger**: Upgraded profiles to a dynamic **Decision Engine** containing a *Profile Completeness Score*, *Recommendation Confidence* indicators, *What Changed Since Last Time* diff alerts, and a *Decision Timeline* activity log. Mapped onboarding paths using a first-mile role-based onboarding selector (Student, Parent, Counselor) to minimize user bounce.
- **Embedded Parent Decision & Counselor CRM Nesting**: Nested workspaces under a high-efficiency **Counselor Dashboard** that displays active students, quotas, and missing context. Redefined the Parent View from a simple passive info panel into an interactive **Parent Decision Approval Page** (Cost, ROI, Risk, Counselor Rec, and Decision actions like Approve/Discuss/Ask).
- **Shareable Read-Only links & Seat Quota Models**: Pre-allocated fair pricing quotas based on active workspaces (Starter: 5; Pro: 25). Created secure, 14-day validity **No-PII Shareable Read-only Report Links** as the platform's primary viral growth loop, enabling families to safely forward advisor deliverables to other prospective clients.

## Socratic PRD Refinement & Premium UX-Commercial Design (May 2026)

- **Socratic Grilling & Refinement Workflow**: Perfecting product requirements prior to engineering implementation is highly cost-effective (high ROI). By walking down the product design tree one step at a time via relentless Socratic grilling and providing structured recommended options, we successfully resolved complex experience gaps and commercial ambiguities.
- **Search Entry Experience (PRD-305)**: Standardized a Google-like 100vh minimalist landing page. Refined the quick suggestion tags' dual interaction model: clicking tags triggers **instant redirection to a structured results page (`/search-results?q=...`)** under default conditions, but **appends as keywords** when the search input is actively focused. Added unrecorded university/major gap states (honest declaration, similar seeded UMich/Rice recommendations, demand voting).
- **Onboarding Experience (PRD-300)**: Defined a clean 3-step onboarding wizard featuring "Skip for Now" safeguards (applying baseline metrics to protect activation velocity). Created dynamic role-specific forms:
  - *Students* input GPA/SAT and weights for salary, prestige, and course flexibilities.
  - *Parents* input tuition budget and weights for cost sensitivity and 40-year Yield (completely bypassing academic prerequisites).
  - *Counselors* input target advising countries and utility desires (PDF reporting, mapping audits), routing directly to the counselor SaaS multiclient panel.
  - Initialized a 3-second data synthesis loading animation to build weight, landing on a customized **First Insight Card** presenting bespoke recommendation hooks and Pro upselling CTAs.
- **Workspace Boundary & Conversion (PRD-506)**: Upgraded paywall boundaries to support both Direct Checkout (Stripe direct Pro upgrade) and a **Parent Invitation / Split-Payer Pathway** (Student generates and emails a beautifully tailored "Parent Teaser Portal URL" displaying a customized **Decision Readiness Matrix** and pre-major risk warning triggers). Implemented **Dynamic Teaser Gating** (frosted glass overlays blurring 40-year ROI curves and advanced coursework beyond the 5-year/base-course free baseline), hook-driving conversions through risk aversion.
