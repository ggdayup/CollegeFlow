-- =============================================================================
-- CollegeFlow PostgreSQL 16 Row-Level Security (RLS) Policies
-- Reference: docs/prd/60-trust-operations/PRD-603-security-hardening-and-anti-scraping.md
--
-- Idempotent script. Enables fail-closed RLS on tenant-owned tables:
--   - public."StudentWorkspace"
--   - public."CounselorNote"
--   - public."SavedItem"
--   - public."ComparisonSession"
--   - public."ReportGeneration"
--
-- Application sessions (running as `bff_app_rw` with NOBYPASSRLS) MUST set
-- transaction-local context via Prisma `$extends` before querying:
--   SELECT set_config('app.current_user_id', '<user-uuid>', true);
--   SELECT set_config('app.current_role',    '<USER_ROLE>', true);
--
-- Fail-closed invariant:
--   When `app.current_user_id` is unset or empty AND `app.current_role` is not
--   'ADMIN', every policy evaluates to FALSE and returns 0 rows / denies writes.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. StudentWorkspace ("id", "counselorId", "studentId")
--    Accessible by the owning counselor, linked student, or ADMIN.
-- -----------------------------------------------------------------------------
ALTER TABLE public."StudentWorkspace" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_student_workspace_tenant ON public."StudentWorkspace";
CREATE POLICY rls_student_workspace_tenant
  ON public."StudentWorkspace"
  FOR ALL
  USING (
    current_setting('app.current_role', true) = 'ADMIN'
    OR (
      NULLIF(current_setting('app.current_user_id', true), '') IS NOT NULL
      AND (
        "counselorId" = current_setting('app.current_user_id', true)
        OR "studentId" = current_setting('app.current_user_id', true)
      )
    )
  )
  WITH CHECK (
    current_setting('app.current_role', true) = 'ADMIN'
    OR (
      NULLIF(current_setting('app.current_user_id', true), '') IS NOT NULL
      AND (
        "counselorId" = current_setting('app.current_user_id', true)
        OR "studentId" = current_setting('app.current_user_id', true)
      )
    )
  );

-- -----------------------------------------------------------------------------
-- 2. CounselorNote ("id", "workspaceId", "counselorId", "isShared")
--    - SELECT: owning counselor, ADMIN, or linked student when "isShared" = true.
--    - INSERT/UPDATE/DELETE: owning counselor of the workspace, or ADMIN.
-- -----------------------------------------------------------------------------
ALTER TABLE public."CounselorNote" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_counselor_note_select ON public."CounselorNote";
CREATE POLICY rls_counselor_note_select
  ON public."CounselorNote"
  FOR SELECT
  USING (
    current_setting('app.current_role', true) = 'ADMIN'
    OR (
      NULLIF(current_setting('app.current_user_id', true), '') IS NOT NULL
      AND (
        "counselorId" = current_setting('app.current_user_id', true)
        OR (
          "isShared" = true
          AND EXISTS (
            SELECT 1
            FROM public."StudentWorkspace" w
            WHERE w."id" = "CounselorNote"."workspaceId"
              AND w."studentId" = current_setting('app.current_user_id', true)
          )
        )
      )
    )
  );

DROP POLICY IF EXISTS rls_counselor_note_write ON public."CounselorNote";
CREATE POLICY rls_counselor_note_write
  ON public."CounselorNote"
  FOR INSERT
  WITH CHECK (
    current_setting('app.current_role', true) = 'ADMIN'
    OR (
      NULLIF(current_setting('app.current_user_id', true), '') IS NOT NULL
      AND "counselorId" = current_setting('app.current_user_id', true)
      AND EXISTS (
        SELECT 1
        FROM public."StudentWorkspace" w
        WHERE w."id" = "CounselorNote"."workspaceId"
          AND w."counselorId" = current_setting('app.current_user_id', true)
      )
    )
  );

DROP POLICY IF EXISTS rls_counselor_note_update ON public."CounselorNote";
CREATE POLICY rls_counselor_note_update
  ON public."CounselorNote"
  FOR UPDATE
  USING (
    current_setting('app.current_role', true) = 'ADMIN'
    OR (
      NULLIF(current_setting('app.current_user_id', true), '') IS NOT NULL
      AND "counselorId" = current_setting('app.current_user_id', true)
    )
  )
  WITH CHECK (
    current_setting('app.current_role', true) = 'ADMIN'
    OR (
      NULLIF(current_setting('app.current_user_id', true), '') IS NOT NULL
      AND "counselorId" = current_setting('app.current_user_id', true)
    )
  );

DROP POLICY IF EXISTS rls_counselor_note_delete ON public."CounselorNote";
CREATE POLICY rls_counselor_note_delete
  ON public."CounselorNote"
  FOR DELETE
  USING (
    current_setting('app.current_role', true) = 'ADMIN'
    OR (
      NULLIF(current_setting('app.current_user_id', true), '') IS NOT NULL
      AND "counselorId" = current_setting('app.current_user_id', true)
    )
  );

-- -----------------------------------------------------------------------------
-- 3. SavedItem ("id", "userId")
--    Accessible strictly by the owning user or ADMIN.
-- -----------------------------------------------------------------------------
ALTER TABLE public."SavedItem" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_saved_item_owner ON public."SavedItem";
CREATE POLICY rls_saved_item_owner
  ON public."SavedItem"
  FOR ALL
  USING (
    current_setting('app.current_role', true) = 'ADMIN'
    OR (
      NULLIF(current_setting('app.current_user_id', true), '') IS NOT NULL
      AND "userId" = current_setting('app.current_user_id', true)
    )
  )
  WITH CHECK (
    current_setting('app.current_role', true) = 'ADMIN'
    OR (
      NULLIF(current_setting('app.current_user_id', true), '') IS NOT NULL
      AND "userId" = current_setting('app.current_user_id', true)
    )
  );

-- -----------------------------------------------------------------------------
-- 4. ComparisonSession ("id", "workspaceId")
--    Accessible by the parent workspace's counselor or student, or ADMIN.
-- -----------------------------------------------------------------------------
ALTER TABLE public."ComparisonSession" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_comparison_session_workspace ON public."ComparisonSession";
CREATE POLICY rls_comparison_session_workspace
  ON public."ComparisonSession"
  FOR ALL
  USING (
    current_setting('app.current_role', true) = 'ADMIN'
    OR (
      NULLIF(current_setting('app.current_user_id', true), '') IS NOT NULL
      AND EXISTS (
        SELECT 1
        FROM public."StudentWorkspace" w
        WHERE w."id" = "ComparisonSession"."workspaceId"
          AND (
            w."counselorId" = current_setting('app.current_user_id', true)
            OR w."studentId" = current_setting('app.current_user_id', true)
          )
      )
    )
  )
  WITH CHECK (
    current_setting('app.current_role', true) = 'ADMIN'
    OR (
      NULLIF(current_setting('app.current_user_id', true), '') IS NOT NULL
      AND EXISTS (
        SELECT 1
        FROM public."StudentWorkspace" w
        WHERE w."id" = "ComparisonSession"."workspaceId"
          AND (
            w."counselorId" = current_setting('app.current_user_id', true)
            OR w."studentId" = current_setting('app.current_user_id', true)
          )
      )
    )
  );

-- -----------------------------------------------------------------------------
-- 5. ReportGeneration ("id", "sessionId", "generatedBy")
--    Accessible by the report generator, parent workspace's counselor/student,
--    or ADMIN.
-- -----------------------------------------------------------------------------
ALTER TABLE public."ReportGeneration" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_report_generation_tenant ON public."ReportGeneration";
CREATE POLICY rls_report_generation_tenant
  ON public."ReportGeneration"
  FOR ALL
  USING (
    current_setting('app.current_role', true) = 'ADMIN'
    OR (
      NULLIF(current_setting('app.current_user_id', true), '') IS NOT NULL
      AND (
        "generatedBy" = current_setting('app.current_user_id', true)
        OR EXISTS (
          SELECT 1
          FROM public."ComparisonSession" cs
          JOIN public."StudentWorkspace" w ON w."id" = cs."workspaceId"
          WHERE cs."id" = "ReportGeneration"."sessionId"
            AND (
              w."counselorId" = current_setting('app.current_user_id', true)
              OR w."studentId" = current_setting('app.current_user_id', true)
            )
        )
      )
    )
  )
  WITH CHECK (
    current_setting('app.current_role', true) = 'ADMIN'
    OR (
      NULLIF(current_setting('app.current_user_id', true), '') IS NOT NULL
      AND "generatedBy" = current_setting('app.current_user_id', true)
      AND EXISTS (
        SELECT 1
        FROM public."ComparisonSession" cs
        JOIN public."StudentWorkspace" w ON w."id" = cs."workspaceId"
        WHERE cs."id" = "ReportGeneration"."sessionId"
          AND (
            w."counselorId" = current_setting('app.current_user_id', true)
            OR w."studentId" = current_setting('app.current_user_id', true)
          )
      )
    )
  );

COMMIT;
