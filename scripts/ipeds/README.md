# IPEDS ETL

This folder contains the [ADR-005](../../docs/adr/ADR-005-ipeds-raw-mirror-and-product-projection.md) IPEDS ingestion pipeline.

Set `IPEDS_SOURCE_DIR` (or place files under `$HOME/Downloads/college/IPEDS_2024-25_Provisional`) so scripts can locate:

- `IPEDS202425.accdb` (immutable authoritative raw survey source)
- `IPEDS202425Tablesdoc.xlsx` (metadata/data-dictionary workbook for expected tables, variables, and value labels)
- `ReadMe2024-25.docx`

All Python commands run via `uv` from the repository root (`cd backend && uv sync` once to initialize).

## Phase 1: Metadata

Apply the SQL migration, then import the IPEDS metadata workbook into `ipeds_meta`:

```sh
uv run --project backend python scripts/ipeds/import_metadata_from_xlsx.py
```

Import reports are written to `memory/ipeds/import-runs/`.

## Phase 2: Raw Data Extraction

Build the Dockerized `mdbtools` image when local `mdb-tables` / `mdb-export` are unavailable:

```sh
docker build -f docker/ipeds-mdbtools.Dockerfile -t ipeds-mdbtools:latest .
```

Extract all documented IPEDS tables (or run `--check-only` first):

```sh
uv run --project backend python scripts/ipeds/extract_access_to_csv.py --check-only
uv run --project backend python scripts/ipeds/extract_access_to_csv.py --mode docker
```

Do not commit the Access database, extracted CSV files, or raw dumps.

## Phase 3: Raw PostgreSQL Import

Load extracted CSVs into source-shaped `ipeds_raw` tables:

```sh
uv run --project backend python scripts/ipeds/import_raw_to_postgres.py
# Single-table smoke test:
uv run --project backend python scripts/ipeds/import_raw_to_postgres.py --tables HD2024
```

## Phase 4: Metric Definitions

Sync the product metric whitelist into PostgreSQL:

```sh
uv run --project backend python scripts/ipeds/import_metric_definitions.py
```

## Phase 5: Curated Product Projection & Undergrad Materialization

Sync curated views (`ipeds_curated`), `InstitutionMetric`, `CipCode`, and `InstitutionProgramField`:

```sh
uv run --project backend python scripts/ipeds/sync_curated_projection.py
uv run --project backend python scripts/ipeds/score_eligibility.py
```

Build the US undergraduate explorer projection (`UniversityUndergradProfile`) and sync CIP 2020 titles:

```sh
npx tsx scripts/ipeds/sync_cip2020_titles.ts
npx tsx scripts/ipeds/build_undergrad_projection.ts
```
