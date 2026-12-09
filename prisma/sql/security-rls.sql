-- =============================================================================
-- CollegeFlow PostgreSQL 16 Row-Level Security (RLS) Policies
-- Reference: docs/prd/60-trust-operations/PRD-603-security-hardening-and-anti-scraping.md
--
-- Idempotent script. Enables + FORCES fail-closed RLS on tenant-owned tables:
--   - public."StudentWorkspace"
--   - public."CounselorNote"
--   - public."SavedItem"
--   - public."ComparisonSession"
--   - public."ComparisonOption"
--   - public."DecisionProfile"
--   - public."ProfileWeight"
--   - public."ReportGeneration"
--   - public."BillingSubscription"
--   - public."StripeSubscription"
--   - public."SubscriptionHistory"
--
-- Identity/Better Auth tables (`User`, `account`, `session`, `verification`):
--   - Intentionally NOT row-scoped via `app.current_user_id` because Better Auth
--     queries them directly via `pg.Pool` during unauthenticated sign-in/OAuth/OTP
--     flows before a session exists.
--   - Strictly isolated at the role layer in `security-roles.sql`:
--     ZERO access for `bff_explore_ro` and `etl_pipeline`; `pgaudit` enabled.
--
-- Application sessions (running as `bff_app_rw` with NOBYPASSRLS) MUST set
-- transaction-local context via `forTenant` / `withTenantTx` (`server/prismaRls.ts`):
--   SELECT set_config('app.current_user_id', '<user-uuid>', true);
--   SELECT set_config('app.current_role',    '<USER_ROLE>', true);
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. StudentWorkspace ("id", "counselorId", "studentId", "inviteToken", ...)
--    Accessible by owning counselor, linked student, ADMIN, or scoped invite
--    preview/acceptance via transaction-local `app.invite_token`.
-- -----------------------------------------------------------------------------
ALTER TABLE public."StudentWorkspace" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."StudentWorkspace" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_student_workspace_tenant ON public."StudentWorkspace";
DROP POLICY IF EXISTS rls_student_workspace_select ON public."StudentWorkspace";
DROP POLICY IF EXISTS rls_student_workspace_insert ON public."StudentWorkspace";
DROP POLICY IF EXISTS rls_student_workspace_update ON public."StudentWorkspace";
DROP POLICY IF EXISTS rls_student_workspace_delete ON public."StudentWorkspace";

CREATE POLICY rls_student_workspace_select
  ON public."StudentWorkspace"
  FOR SELECT
  USING (
    current_setting('app.current_role', true) = 'ADMIN'
    OR (
      NULLIF(current_setting('app.current_user_id', true), '') IS NOT NULL
      AND (
        "counselorId" = current_setting('app.current_user_id', true)
        OR "studentId" = current_setting('app.current_user_id', true)
      )
    )
    OR (
      NULLIF(current_setting('app.invite_token', true), '') IS NOT NULL
      AND "inviteToken" = current_setting('app.invite_token', true)
      AND "inviteAccepted" = false
      AND "inviteRevokedAt" IS NULL
      AND ("inviteExpiresAt" IS NULL OR "inviteExpiresAt" > NOW())
    )
  );

CREATE POLICY rls_student_workspace_insert
  ON public."StudentWorkspace"
  FOR INSERT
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

CREATE POLICY rls_student_workspace_update
  ON public."StudentWorkspace"
  FOR UPDATE
  USING (
    current_setting('app.current_role', true) = 'ADMIN'
    OR (
      NULLIF(current_setting('app.current_user_id', true), '') IS NOT NULL
      AND (
        (
          NULLIF(current_setting('app.invite_token', true), '') IS NULL
          AND (
            "counselorId" = current_setting('app.current_user_id', true)
            OR "studentId" = current_setting('app.current_user_id', true)
          )
        )
        OR (
          NULLIF(current_setting('app.invite_token', true), '') IS NOT NULL
          AND NULLIF(current_setting('app.current_user_email', true), '') IS NOT NULL
          AND "inviteToken" = current_setting('app.invite_token', true)
          AND "inviteAccepted" = false
          AND "inviteRevokedAt" IS NULL
          AND ("inviteExpiresAt" IS NULL OR "inviteExpiresAt" > NOW())
          AND lower("inviteEmail") = lower(current_setting('app.current_user_email', true))
          AND "counselorId" <> current_setting('app.current_user_id', true)
        )
      )
    )
  )
  WITH CHECK (
    current_setting('app.current_role', true) = 'ADMIN'
    OR (
      NULLIF(current_setting('app.current_user_id', true), '') IS NOT NULL
      AND (
        (
          NULLIF(current_setting('app.invite_token', true), '') IS NULL
          AND (
            "counselorId" = current_setting('app.current_user_id', true)
            OR "studentId" = current_setting('app.current_user_id', true)
          )
        )
        OR (
          NULLIF(current_setting('app.invite_token', true), '') IS NOT NULL
          AND "studentId" = current_setting('app.current_user_id', true)
          AND "counselorId" <> current_setting('app.current_user_id', true)
        )
      )
    )
  );

CREATE POLICY rls_student_workspace_delete
  ON public."StudentWorkspace"
  FOR DELETE
  USING (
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
ALTER TABLE public."CounselorNote" FORCE ROW LEVEL SECURITY;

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
--    - SELECT: owning user, linked counselor (via StudentWorkspace), or ADMIN.
--    - INSERT/UPDATE/DELETE: strictly owning user or ADMIN.
-- -----------------------------------------------------------------------------
ALTER TABLE public."SavedItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."SavedItem" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_saved_item_owner ON public."SavedItem";
DROP POLICY IF EXISTS rls_saved_item_select ON public."SavedItem";
DROP POLICY IF EXISTS rls_saved_item_insert ON public."SavedItem";
DROP POLICY IF EXISTS rls_saved_item_update ON public."SavedItem";
DROP POLICY IF EXISTS rls_saved_item_delete ON public."SavedItem";

CREATE POLICY rls_saved_item_select
  ON public."SavedItem"
  FOR SELECT
  USING (
    current_setting('app.current_role', true) = 'ADMIN'
    OR (
      NULLIF(current_setting('app.current_user_id', true), '') IS NOT NULL
      AND (
        "userId" = current_setting('app.current_user_id', true)
        OR EXISTS (
          SELECT 1
          FROM public."StudentWorkspace" w
          WHERE w."studentId" = "SavedItem"."userId"
            AND w."counselorId" = current_setting('app.current_user_id', true)
        )
      )
    )
  );

CREATE POLICY rls_saved_item_insert
  ON public."SavedItem"
  FOR INSERT
  WITH CHECK (
    current_setting('app.current_role', true) = 'ADMIN'
    OR (
      NULLIF(current_setting('app.current_user_id', true), '') IS NOT NULL
      AND "userId" = current_setting('app.current_user_id', true)
    )
  );

CREATE POLICY rls_saved_item_update
  ON public."SavedItem"
  FOR UPDATE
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

CREATE POLICY rls_saved_item_delete
  ON public."SavedItem"
  FOR DELETE
  USING (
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
ALTER TABLE public."ComparisonSession" FORCE ROW LEVEL SECURITY;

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
ALTER TABLE public."ReportGeneration" FORCE ROW LEVEL SECURITY;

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

-- -----------------------------------------------------------------------------
-- 6. DecisionProfile ("id", "workspaceId")
--    Accessible by parent workspace's counselor or student, or ADMIN.
-- -----------------------------------------------------------------------------
ALTER TABLE public."DecisionProfile" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."DecisionProfile" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_decision_profile_workspace ON public."DecisionProfile";
CREATE POLICY rls_decision_profile_workspace
  ON public."DecisionProfile"
  FOR ALL
  USING (
    current_setting('app.current_role', true) = 'ADMIN'
    OR (
      NULLIF(current_setting('app.current_user_id', true), '') IS NOT NULL
      AND EXISTS (
        SELECT 1
        FROM public."StudentWorkspace" w
        WHERE w."id" = "DecisionProfile"."workspaceId"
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
        WHERE w."id" = "DecisionProfile"."workspaceId"
          AND (
            w."counselorId" = current_setting('app.current_user_id', true)
            OR w."studentId" = current_setting('app.current_user_id', true)
          )
      )
    )
  );

-- -----------------------------------------------------------------------------
-- 7. ProfileWeight ("id", "profileId")
--    Accessible via DecisionProfile -> StudentWorkspace, or ADMIN.
-- -----------------------------------------------------------------------------
ALTER TABLE public."ProfileWeight" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ProfileWeight" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_profile_weight_workspace ON public."ProfileWeight";
CREATE POLICY rls_profile_weight_workspace
  ON public."ProfileWeight"
  FOR ALL
  USING (
    current_setting('app.current_role', true) = 'ADMIN'
    OR (
      NULLIF(current_setting('app.current_user_id', true), '') IS NOT NULL
      AND EXISTS (
        SELECT 1
        FROM public."DecisionProfile" dp
        JOIN public."StudentWorkspace" w ON w."id" = dp."workspaceId"
        WHERE dp."id" = "ProfileWeight"."profileId"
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
        FROM public."DecisionProfile" dp
        JOIN public."StudentWorkspace" w ON w."id" = dp."workspaceId"
        WHERE dp."id" = "ProfileWeight"."profileId"
          AND (
            w."counselorId" = current_setting('app.current_user_id', true)
            OR w."studentId" = current_setting('app.current_user_id', true)
          )
      )
    )
  );

-- -----------------------------------------------------------------------------
-- 8. ComparisonOption ("id", "sessionId")
--    Accessible via ComparisonSession -> StudentWorkspace, or ADMIN.
-- -----------------------------------------------------------------------------
ALTER TABLE public."ComparisonOption" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ComparisonOption" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_comparison_option_workspace ON public."ComparisonOption";
CREATE POLICY rls_comparison_option_workspace
  ON public."ComparisonOption"
  FOR ALL
  USING (
    current_setting('app.current_role', true) = 'ADMIN'
    OR (
      NULLIF(current_setting('app.current_user_id', true), '') IS NOT NULL
      AND EXISTS (
        SELECT 1
        FROM public."ComparisonSession" cs
        JOIN public."StudentWorkspace" w ON w."id" = cs."workspaceId"
        WHERE cs."id" = "ComparisonOption"."sessionId"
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
        FROM public."ComparisonSession" cs
        JOIN public."StudentWorkspace" w ON w."id" = cs."workspaceId"
        WHERE cs."id" = "ComparisonOption"."sessionId"
          AND (
            w."counselorId" = current_setting('app.current_user_id', true)
            OR w."studentId" = current_setting('app.current_user_id', true)
          )
      )
    )
  );

-- -----------------------------------------------------------------------------
-- 9. BillingSubscription ("id", "userId")
--    Accessible strictly by owning user or ADMIN (webhooks run under ADMIN tx).
-- -----------------------------------------------------------------------------
ALTER TABLE public."BillingSubscription" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."BillingSubscription" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_billing_subscription_owner ON public."BillingSubscription";
CREATE POLICY rls_billing_subscription_owner
  ON public."BillingSubscription"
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
-- 10. StripeSubscription ("id", "userId")
--     Accessible strictly by owning user or ADMIN.
-- -----------------------------------------------------------------------------
ALTER TABLE public."StripeSubscription" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."StripeSubscription" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_stripe_subscription_owner ON public."StripeSubscription";
CREATE POLICY rls_stripe_subscription_owner
  ON public."StripeSubscription"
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
-- 11. SubscriptionHistory ("id", "userId")
--     - SELECT: owning user or ADMIN.
--     - INSERT/UPDATE/DELETE: ADMIN (and billing webhook ADMIN tx) only.
-- -----------------------------------------------------------------------------
ALTER TABLE public."SubscriptionHistory" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."SubscriptionHistory" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_subscription_history_select ON public."SubscriptionHistory";
CREATE POLICY rls_subscription_history_select
  ON public."SubscriptionHistory"
  FOR SELECT
  USING (
    current_setting('app.current_role', true) = 'ADMIN'
    OR (
      NULLIF(current_setting('app.current_user_id', true), '') IS NOT NULL
      AND "userId" = current_setting('app.current_user_id', true)
    )
  );

DROP POLICY IF EXISTS rls_subscription_history_write ON public."SubscriptionHistory";
CREATE POLICY rls_subscription_history_write
  ON public."SubscriptionHistory"
  FOR ALL
  USING (current_setting('app.current_role', true) = 'ADMIN')
  WITH CHECK (current_setting('app.current_role', true) = 'ADMIN');

COMMIT;
