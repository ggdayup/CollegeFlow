## Code & Knowledge Graph Routing

This repo has both `graft/` (per-file symbol & call-edge index) and `graphify-out/` (architecture communities & cross-doc knowledge graph). Pick the right tool by branch:

- **Symbol lookup, file APIs, and exact call edges**: Use `graft` (`graft ask`, `graft grep`, `graft skeleton`, `graft callers`).
- **Cross-module architecture, god nodes, and PRD/doc topology**: Use `graphify query "<question>"`, `graphify path "<A>" "<B>"`, `graphify explain "<concept>"`, or `graphify section "<heading>"`. When calling the shared `graphify` MCP (`127.0.0.1:8769`), always pass `project_path="/Users/ggdayup/ggdayup-syncthing/code/CollegeFlow"`.
- Read `graphify-out/GRAPH_REPORT.md` only for broad architecture reviews when targeted queries are insufficient.
- A post-commit hook rebuilds `graphify-out/` automatically; run `graphify update .` manually only when you need a fresh graph before committing.
