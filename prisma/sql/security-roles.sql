-- =============================================================================
-- CollegeFlow PostgreSQL 16 Least-Privilege Roles & Schema Isolation
-- Reference: docs/prd/60-trust-operations/PRD-603-security-hardening-and-anti-scraping.md
--
-- Idempotent script. Run as a superuser (e.g. `postgres`) against the target
-- database (`college_major`).
--
-- IMPORTANT: Rotate all placeholder passwords immediately after applying:
--   ALTER ROLE db_migrator    WITH PASSWORD '<strong-random-password>';
--   ALTER ROLE bff_app_rw     WITH PASSWORD '<strong-random-password>';
--   ALTER ROLE bff_explore_ro WITH PASSWORD '<strong-random-password>';
--   ALTER ROLE etl_pipeline   WITH PASSWORD '<strong-random-password>';
-- =============================================================================

BEGIN;

-- Ensure IPEDS schemas exist so revokes and grants are idempotent on fresh DBs.
CREATE SCHEMA IF NOT EXISTS ipeds_raw;
CREATE SCHEMA IF NOT EXISTS ipeds_meta;
CREATE SCHEMA IF NOT EXISTS ipeds_curated;

-- -----------------------------------------------------------------------------
-- 1. Lock down PUBLIC across current database and all application schemas
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  v_db text := current_database();
BEGIN
  EXECUTE format('REVOKE ALL ON DATABASE %I FROM PUBLIC', v_db);
END $$;

REVOKE ALL ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON SCHEMA ipeds_raw FROM PUBLIC;
REVOKE ALL ON SCHEMA ipeds_meta FROM PUBLIC;
REVOKE ALL ON SCHEMA ipeds_curated FROM PUBLIC;

-- -----------------------------------------------------------------------------
-- 2. Create 4 least-privilege login roles + pgaudit NOLOGIN auditor role
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'db_migrator') THEN
    CREATE ROLE db_migrator
      LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT
      PASSWORD 'CHANGE_ME_ROTATE_DB_MIGRATOR_PASSWORD';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bff_app_rw') THEN
    CREATE ROLE bff_app_rw
      LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT
      PASSWORD 'CHANGE_ME_ROTATE_BFF_APP_RW_PASSWORD';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bff_explore_ro') THEN
    CREATE ROLE bff_explore_ro
      LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT
      PASSWORD 'CHANGE_ME_ROTATE_BFF_EXPLORE_RO_PASSWORD';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'etl_pipeline') THEN
    CREATE ROLE etl_pipeline
      LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT
      PASSWORD 'CHANGE_ME_ROTATE_ETL_PIPELINE_PASSWORD';
  END IF;

  -- NOLOGIN role used by pgaudit (pgaudit.role = 'auditor') for targeted
  -- object-level auditing of PII/Identity/Workspace tables.
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'auditor') THEN
    CREATE ROLE auditor NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;
  END IF;
END $$;

-- Enforce role attributes on re-runs (in case roles already existed)
ALTER ROLE db_migrator    NOSUPERUSER NOCREATEDB NOCREATEROLE;
ALTER ROLE bff_app_rw     NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
ALTER ROLE bff_explore_ro NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
ALTER ROLE etl_pipeline   NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;

-- Grant CONNECT on current database to the 4 service roles
DO $$
DECLARE
  v_db text := current_database();
BEGIN
  EXECUTE format('GRANT CONNECT, CREATE ON DATABASE %I TO db_migrator', v_db);
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO bff_app_rw', v_db);
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO bff_explore_ro', v_db);
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO etl_pipeline', v_db);
END $$;

-- -----------------------------------------------------------------------------
-- 3. db_migrator: DDL & migration owner across application schemas
-- -----------------------------------------------------------------------------
GRANT USAGE, CREATE ON SCHEMA public, ipeds_raw, ipeds_meta, ipeds_curated TO db_migrator;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public, ipeds_raw, ipeds_meta, ipeds_curated TO db_migrator;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public, ipeds_raw, ipeds_meta, ipeds_curated TO db_migrator;
GRANT ALL PRIVILEGES ON ALL FUNCTIONS IN SCHEMA public, ipeds_raw, ipeds_meta, ipeds_curated TO db_migrator;

-- -----------------------------------------------------------------------------
-- 4. bff_app_rw: Authenticated Express BFF read/write pool (subject to RLS)
--    - DML on public (Prisma models + Better Auth account/session/verification)
--    - SELECT only on ipeds_meta and ipeds_curated
--    - ZERO access to ipeds_raw
-- -----------------------------------------------------------------------------
REVOKE ALL ON SCHEMA ipeds_raw FROM bff_app_rw;
REVOKE ALL ON ALL TABLES IN SCHEMA ipeds_raw FROM bff_app_rw;

GRANT USAGE ON SCHEMA public, ipeds_meta, ipeds_curated TO bff_app_rw;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO bff_app_rw;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO bff_app_rw;
GRANT SELECT ON ALL TABLES IN SCHEMA ipeds_meta, ipeds_curated TO bff_app_rw;

ALTER DEFAULT PRIVILEGES FOR ROLE db_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO bff_app_rw;
ALTER DEFAULT PRIVILEGES FOR ROLE db_migrator IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO bff_app_rw;
ALTER DEFAULT PRIVILEGES FOR ROLE db_migrator IN SCHEMA ipeds_meta
  GRANT SELECT ON TABLES TO bff_app_rw;
ALTER DEFAULT PRIVILEGES FOR ROLE db_migrator IN SCHEMA ipeds_curated
  GRANT SELECT ON TABLES TO bff_app_rw;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO bff_app_rw;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO bff_app_rw;
ALTER DEFAULT PRIVILEGES IN SCHEMA ipeds_meta
  GRANT SELECT ON TABLES TO bff_app_rw;
ALTER DEFAULT PRIVILEGES IN SCHEMA ipeds_curated
  GRANT SELECT ON TABLES TO bff_app_rw;

ALTER ROLE bff_app_rw SET statement_timeout = '10s';
ALTER ROLE bff_app_rw SET idle_in_transaction_session_timeout = '15s';
ALTER ROLE bff_app_rw SET lock_timeout = '3s';
ALTER ROLE bff_app_rw SET work_mem = '16MB';

-- -----------------------------------------------------------------------------
-- 5. bff_explore_ro: Dedicated read-only pool for public /api/explore/*
--    - SELECT ONLY on public catalog tables + ipeds_curated + ipeds_meta
--    - ZERO access to Identity, Workspace, Billing, Better Auth, or ipeds_raw
--    - default_transaction_read_only = on, statement_timeout = 5s
-- -----------------------------------------------------------------------------
REVOKE ALL ON SCHEMA public, ipeds_raw, ipeds_meta, ipeds_curated FROM bff_explore_ro;
REVOKE ALL ON ALL TABLES IN SCHEMA public, ipeds_raw, ipeds_meta, ipeds_curated FROM bff_explore_ro;

GRANT USAGE ON SCHEMA public, ipeds_meta, ipeds_curated TO bff_explore_ro;
GRANT SELECT ON ALL TABLES IN SCHEMA ipeds_meta, ipeds_curated TO bff_explore_ro;

ALTER DEFAULT PRIVILEGES FOR ROLE db_migrator IN SCHEMA ipeds_meta
  GRANT SELECT ON TABLES TO bff_explore_ro;
ALTER DEFAULT PRIVILEGES FOR ROLE db_migrator IN SCHEMA ipeds_curated
  GRANT SELECT ON TABLES TO bff_explore_ro;
ALTER DEFAULT PRIVILEGES IN SCHEMA ipeds_meta
  GRANT SELECT ON TABLES TO bff_explore_ro;
ALTER DEFAULT PRIVILEGES IN SCHEMA ipeds_curated
  GRANT SELECT ON TABLES TO bff_explore_ro;

DO $$
DECLARE
  v_table text;
  v_explore_catalog_tables text[] := ARRAY[
    'BroadField',
    'DetailedField',
    'Major',
    'University',
    'School',
    'UniversityMajorAssociation',
    'UniversityRankingLineage',
    'MajorRanking',
    'UniversityExternalIdentifier',
    'MetricDefinition',
    'InstitutionMetric',
    'CipCode',
    'MajorCipMapping',
    'InstitutionCandidate',
    'InstitutionProgramField',
    'InstitutionPublishDecision',
    'UniversityUndergradProfile',
    'SharedShortlistSnapshot'
  ];
  v_pii_tables text[] := ARRAY[
    'User',
    'SavedItem',
    'SubscriptionHistory',
    'StripeSubscription',
    'BillingSubscription',
    'BillingWebhookEvent',
    'StudentWorkspace',
    'DecisionProfile',
    'ProfileWeight',
    'ComparisonSession',
    'ComparisonOption',
    'CounselorNote',
    'ReportGeneration',
    'account',
    'session',
    'verification'
  ];
BEGIN
  FOREACH v_table IN ARRAY v_explore_catalog_tables LOOP
    IF to_regclass(format('public.%I', v_table)) IS NOT NULL THEN
      EXECUTE format('GRANT SELECT ON TABLE public.%I TO bff_explore_ro', v_table);
    END IF;
  END LOOP;

  FOREACH v_table IN ARRAY v_pii_tables LOOP
    IF to_regclass(format('public.%I', v_table)) IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM bff_explore_ro', v_table);
    END IF;
  END LOOP;
END $$;

ALTER ROLE bff_explore_ro SET default_transaction_read_only = on;
ALTER ROLE bff_explore_ro SET statement_timeout = '5s';
ALTER ROLE bff_explore_ro SET idle_in_transaction_session_timeout = '10s';
ALTER ROLE bff_explore_ro SET lock_timeout = '2s';
ALTER ROLE bff_explore_ro SET work_mem = '16MB';

-- -----------------------------------------------------------------------------
-- 6. etl_pipeline: Python FastAPI / IPEDS / CDS ingestion worker
--    - Full read/write on ipeds_raw, ipeds_meta, ipeds_curated
--    - DML on public catalog & IPEDS asset tables
--    - ZERO access to Identity, Workspace, Billing, or Better Auth tables
-- -----------------------------------------------------------------------------
REVOKE ALL ON SCHEMA public FROM etl_pipeline;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM etl_pipeline;

GRANT USAGE, CREATE ON SCHEMA ipeds_raw, ipeds_meta, ipeds_curated TO etl_pipeline;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA ipeds_raw, ipeds_meta, ipeds_curated TO etl_pipeline;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA ipeds_raw, ipeds_meta, ipeds_curated TO etl_pipeline;

ALTER DEFAULT PRIVILEGES FOR ROLE db_migrator IN SCHEMA ipeds_raw
  GRANT ALL PRIVILEGES ON TABLES TO etl_pipeline;
ALTER DEFAULT PRIVILEGES FOR ROLE db_migrator IN SCHEMA ipeds_meta
  GRANT ALL PRIVILEGES ON TABLES TO etl_pipeline;
ALTER DEFAULT PRIVILEGES FOR ROLE db_migrator IN SCHEMA ipeds_curated
  GRANT ALL PRIVILEGES ON TABLES TO etl_pipeline;

GRANT USAGE ON SCHEMA public TO etl_pipeline;

DO $$
DECLARE
  v_table text;
  v_etl_asset_tables text[] := ARRAY[
    'BroadField',
    'DetailedField',
    'Major',
    'University',
    'School',
    'UniversityMajorAssociation',
    'UniversityRankingLineage',
    'MajorRanking',
    'UniversityExternalIdentifier',
    'MetricDefinition',
    'InstitutionMetric',
    'CipCode',
    'MajorCipMapping',
    'InstitutionCandidate',
    'InstitutionProgramField',
    'InstitutionPublishDecision',
    'UniversityUndergradProfile'
  ];
  v_restricted_tables text[] := ARRAY[
    'User',
    'SavedItem',
    'SubscriptionHistory',
    'StripeSubscription',
    'BillingSubscription',
    'BillingWebhookEvent',
    'StudentWorkspace',
    'DecisionProfile',
    'ProfileWeight',
    'ComparisonSession',
    'ComparisonOption',
    'CounselorNote',
    'ReportGeneration',
    'SharedShortlistSnapshot',
    'account',
    'session',
    'verification'
  ];
BEGIN
  FOREACH v_table IN ARRAY v_etl_asset_tables LOOP
    IF to_regclass(format('public.%I', v_table)) IS NOT NULL THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO etl_pipeline', v_table);
    END IF;
  END LOOP;

  FOREACH v_table IN ARRAY v_restricted_tables LOOP
    IF to_regclass(format('public.%I', v_table)) IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM etl_pipeline', v_table);
    END IF;
  END LOOP;
END $$;

ALTER ROLE etl_pipeline SET idle_in_transaction_session_timeout = '60s';
ALTER ROLE etl_pipeline SET lock_timeout = '10s';

-- -----------------------------------------------------------------------------
-- 7. pgaudit object-level auditing on PII / Billing / Workspace tables
--    (Paired with `pgaudit.role = 'auditor'` in deploy/db/postgresql.conf)
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  v_table text;
  v_audited_tables text[] := ARRAY[
    'User',
    'SavedItem',
    'SubscriptionHistory',
    'StripeSubscription',
    'BillingSubscription',
    'BillingWebhookEvent',
    'StudentWorkspace',
    'DecisionProfile',
    'ProfileWeight',
    'CounselorNote',
    'ComparisonSession',
    'ComparisonOption',
    'ReportGeneration',
    'account',
    'session'
  ];
BEGIN
  FOREACH v_table IN ARRAY v_audited_tables LOOP
    IF to_regclass(format('public.%I', v_table)) IS NOT NULL THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO auditor', v_table);
    END IF;
  END LOOP;
END $$;

COMMIT;
