-- Additive, idempotent DDL for PRD-507 Multi-Provider Billing Engine.
-- Safe to apply alongside non-Prisma Better Auth and CDS tables.

CREATE TABLE IF NOT EXISTS "BillingSubscription" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "providerCustomerId" TEXT NOT NULL,
    "providerSubscriptionId" TEXT,
    "planType" TEXT NOT NULL,
    "billingMode" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "currentPeriodEnd" TIMESTAMP(3),
    "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BillingSubscription_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "BillingWebhookEvent" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "providerEventId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "processedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BillingWebhookEvent_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "BillingSubscription_userId_provider_key"
    ON "BillingSubscription"("userId", "provider");

CREATE UNIQUE INDEX IF NOT EXISTS "BillingSubscription_provider_providerSubscriptionId_key"
    ON "BillingSubscription"("provider", "providerSubscriptionId");

CREATE INDEX IF NOT EXISTS "BillingSubscription_userId_idx"
    ON "BillingSubscription"("userId");

CREATE INDEX IF NOT EXISTS "BillingSubscription_status_idx"
    ON "BillingSubscription"("status");

CREATE UNIQUE INDEX IF NOT EXISTS "BillingWebhookEvent_provider_providerEventId_key"
    ON "BillingWebhookEvent"("provider", "providerEventId");

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'BillingSubscription_userId_fkey'
    ) THEN
        ALTER TABLE "BillingSubscription"
            ADD CONSTRAINT "BillingSubscription_userId_fkey"
            FOREIGN KEY ("userId") REFERENCES "User"("id")
            ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;
