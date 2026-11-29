/**
 * @deprecated Retired per AGENTS.md zero-fabrication policy.
 * Heuristic/hash-generated and unverified LLM rankings are prohibited from entering PostgreSQL.
 * Use `scripts/rankings/ingest-rankings.ts` with schema-validated manifests under `data/rankings/`.
 */
console.error(
  '[DEPRECATED] src/ingest/ingestRankings.ts is disabled to prevent fabricated rankings. Use scripts/rankings/ingest-rankings.ts instead.'
);
process.exit(1);
