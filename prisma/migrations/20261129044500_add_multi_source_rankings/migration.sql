-- Safe additive migration for multi-source university and subject rankings.
-- Avoids prisma db push --accept-data-loss, which would drop unmanaged CDS and Better Auth tables.

-- DropForeignKey
ALTER TABLE "MajorRanking" DROP CONSTRAINT IF EXISTS "MajorRanking_standardMajorId_fkey";

-- DropIndex
DROP INDEX IF EXISTS "MajorRanking_universityId_standardMajorId_year_source_key";
DROP INDEX IF EXISTS "UniversityRankingLineage_universityId_year_source_isGlobal_key";

-- AlterTable MajorRanking
ALTER TABLE "MajorRanking"
  ADD COLUMN IF NOT EXISTS "category" TEXT NOT NULL DEFAULT 'OVERALL',
  ADD COLUMN IF NOT EXISTS "cip2" TEXT,
  ADD COLUMN IF NOT EXISTS "degreeScope" TEXT NOT NULL DEFAULT 'UNDERGRAD',
  ADD COLUMN IF NOT EXISTS "rankDisplay" TEXT,
  ADD COLUMN IF NOT EXISTS "rankUpper" INTEGER,
  ADD COLUMN IF NOT EXISTS "snapshotDate" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "sourceSubjectName" TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS "tieCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "totalRanked" INTEGER,
  ALTER COLUMN "standardMajorId" DROP NOT NULL;

-- AlterTable UniversityRankingLineage
ALTER TABLE "UniversityRankingLineage"
  ADD COLUMN IF NOT EXISTS "category" TEXT NOT NULL DEFAULT 'OVERALL',
  ADD COLUMN IF NOT EXISTS "letterGrade" TEXT,
  ADD COLUMN IF NOT EXISTS "metadataJson" JSONB,
  ADD COLUMN IF NOT EXISTS "rankDisplay" TEXT,
  ADD COLUMN IF NOT EXISTS "rankUpper" INTEGER,
  ADD COLUMN IF NOT EXISTS "reviewCount" INTEGER,
  ADD COLUMN IF NOT EXISTS "score" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "totalRanked" INTEGER,
  ADD COLUMN IF NOT EXISTS "verificationId" TEXT;

-- AlterTable UniversityUndergradProfile
ALTER TABLE "UniversityUndergradProfile"
  ADD COLUMN IF NOT EXISTS "nicheGrade" TEXT,
  ADD COLUMN IF NOT EXISTS "nicheGradeOrder" INTEGER,
  ADD COLUMN IF NOT EXISTS "princetonReviewBadges" JSONB,
  ADD COLUMN IF NOT EXISTS "princetonTopicKeys" TEXT[] DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS "rankingNiche" INTEGER,
  ADD COLUMN IF NOT EXISTS "rankingThe" INTEGER,
  ADD COLUMN IF NOT EXISTS "rankingUsNewsCategory" TEXT,
  ADD COLUMN IF NOT EXISTS "rankingWsj" INTEGER,
  ADD COLUMN IF NOT EXISTS "rankingsSummary" JSONB;

-- CreateIndex
CREATE INDEX IF NOT EXISTS "MajorRanking_source_cip2_year_rankInteger_idx" ON "MajorRanking"("source", "cip2", "year", "rankInteger");
CREATE INDEX IF NOT EXISTS "MajorRanking_standardMajorId_source_year_idx" ON "MajorRanking"("standardMajorId", "source", "year");
CREATE UNIQUE INDEX IF NOT EXISTS "MajorRanking_universityId_source_category_degreeScope_sourc_key" ON "MajorRanking"("universityId", "source", "category", "degreeScope", "sourceSubjectName", "year");

CREATE INDEX IF NOT EXISTS "UniversityRankingLineage_source_category_year_rankInteger_idx" ON "UniversityRankingLineage"("source", "category", "year", "rankInteger");
CREATE UNIQUE INDEX IF NOT EXISTS "UniversityRankingLineage_universityId_year_source_category_key" ON "UniversityRankingLineage"("universityId", "year", "source", "category");

CREATE INDEX IF NOT EXISTS "UniversityUndergradProfile_countryCode_rankingQs_idx" ON "UniversityUndergradProfile"("countryCode", "rankingQs");
CREATE INDEX IF NOT EXISTS "UniversityUndergradProfile_countryCode_rankingThe_idx" ON "UniversityUndergradProfile"("countryCode", "rankingThe");
CREATE INDEX IF NOT EXISTS "UniversityUndergradProfile_countryCode_rankingWsj_idx" ON "UniversityUndergradProfile"("countryCode", "rankingWsj");
CREATE INDEX IF NOT EXISTS "UniversityUndergradProfile_countryCode_rankingNiche_idx" ON "UniversityUndergradProfile"("countryCode", "rankingNiche");
CREATE INDEX IF NOT EXISTS "UniversityUndergradProfile_countryCode_nicheGradeOrder_idx" ON "UniversityUndergradProfile"("countryCode", "nicheGradeOrder");
CREATE INDEX IF NOT EXISTS "UniversityUndergradProfile_princetonTopicKeys_idx" ON "UniversityUndergradProfile" USING GIN ("princetonTopicKeys");

-- AddForeignKey
ALTER TABLE "MajorRanking" ADD CONSTRAINT "MajorRanking_standardMajorId_fkey" FOREIGN KEY ("standardMajorId") REFERENCES "Major"("id") ON DELETE SET NULL ON UPDATE CASCADE;
