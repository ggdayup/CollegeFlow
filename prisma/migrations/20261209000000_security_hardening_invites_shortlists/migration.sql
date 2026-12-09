-- Security Hardening (Issue #1 W2.3): Invite expiration/revocation & Shared shortlist lifecycle
ALTER TABLE "StudentWorkspace"
  ADD COLUMN IF NOT EXISTS "inviteExpiresAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "inviteRevokedAt" TIMESTAMP(3);

ALTER TABLE "SharedShortlistSnapshot"
  ADD COLUMN IF NOT EXISTS "creatorUserId" TEXT,
  ADD COLUMN IF NOT EXISTS "revokeTokenHash" TEXT,
  ADD COLUMN IF NOT EXISTS "expiresAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "revokedAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "SharedShortlistSnapshot_expiresAt_idx"
  ON "SharedShortlistSnapshot"("expiresAt");
