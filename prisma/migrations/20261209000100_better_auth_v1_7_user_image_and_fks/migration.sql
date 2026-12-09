-- Better Auth 1.7 schema compatibility & unified Prisma "User" FK alignment
ALTER TABLE "User"
  ADD COLUMN IF NOT EXISTS "image" TEXT;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'session'
  ) AND NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_class rel ON rel.oid = c.confrelid
    WHERE c.conname = 'session_userId_fkey' AND rel.relname = 'User'
  ) THEN
    ALTER TABLE "session" DROP CONSTRAINT IF EXISTS "session_userId_fkey";
    ALTER TABLE "session"
      ADD CONSTRAINT "session_userId_fkey"
      FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'account'
  ) AND NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_class rel ON rel.oid = c.confrelid
    WHERE c.conname = 'account_userId_fkey' AND rel.relname = 'User'
  ) THEN
    ALTER TABLE "account" DROP CONSTRAINT IF EXISTS "account_userId_fkey";
    ALTER TABLE "account"
      ADD CONSTRAINT "account_userId_fkey"
      FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
