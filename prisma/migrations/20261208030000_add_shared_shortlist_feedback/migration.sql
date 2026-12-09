-- AlterTable
ALTER TABLE "SharedShortlistSnapshot" ADD COLUMN IF NOT EXISTS "feedbackJson" JSONB;
