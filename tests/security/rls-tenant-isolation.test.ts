import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import dotenv from 'dotenv';
import pg from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import {
  forTenant,
  withInviteAcceptTx,
  withInviteTokenTx,
  withTenantTx,
} from '../../server/prismaRls';
import { getSecurityRedis } from '../../server/security';

dotenv.config({ path: '.env.local' });
dotenv.config();

function stripSchemaParam(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    parsed.searchParams.delete('schema');
    return parsed.toString();
  } catch {
    return rawUrl.replace(/[?&]schema=[^&]+/, '');
  }
}

function buildAppRoleUrl(rawUrl: string, username: string, password: string): string {
  const parsed = new URL(stripSchemaParam(rawUrl));
  parsed.username = username;
  parsed.password = password;
  return parsed.toString();
}

async function runTests(): Promise<void> {
  const requireDb = process.env.REQUIRE_DB_TESTS === '1';
  const rawDbUrl = process.env.DATABASE_URL?.trim();

  if (!rawDbUrl) {
    if (requireDb) {
      throw new Error('REQUIRE_DB_TESTS=1 is set but DATABASE_URL is missing');
    }
    console.log('SKIP tests/security/rls-tenant-isolation.test.ts (no DATABASE_URL)');
    return;
  }

  const adminConnStr = stripSchemaParam(rawDbUrl);
  const appPassword = process.env.TEST_BFF_APP_RW_PASSWORD || 'CHANGE_ME_ROTATE_BFF_APP_RW_PASSWORD';
  const appConnStr = buildAppRoleUrl(rawDbUrl, 'bff_app_rw', appPassword);

  const adminPool = new pg.Pool({ connectionString: adminConnStr });
  const appPool = new pg.Pool({ connectionString: appConnStr });
  const adminPrisma = new PrismaClient({ adapter: new PrismaPg(adminPool) });
  const appPrisma = new PrismaClient({ adapter: new PrismaPg(appPool) });

  const suffix = crypto.randomBytes(6).toString('hex');
  const createdUserIds: string[] = [];
  let createdUniversityId: string | null = null;

  try {
    // Verify connectivity and non-bypass role identity
    try {
      const roleCheck = await appPool.query<{ current_user: string; rolbypassrls: boolean }>(
        `SELECT current_user, r.rolbypassrls FROM pg_roles r WHERE r.rolname = current_user`,
      );
      assert.equal(roleCheck.rows[0]?.current_user, 'bff_app_rw');
      assert.equal(roleCheck.rows[0]?.rolbypassrls, false, 'bff_app_rw must have NOBYPASSRLS');
    } catch (err) {
      if (requireDb) throw err;
      console.warn('SKIP tests/security/rls-tenant-isolation.test.ts (DB unavailable):', (err as Error).message);
      return;
    }

    // Seed fixture users & university
    const counselorA = await adminPrisma.user.create({
      data: {
        email: `rls-counselor-a-${suffix}@example.com`,
        name: 'Counselor A',
        role: 'COUNSELOR',
        userType: 'COUNSELOR',
        emailVerified: true,
      },
    });
    createdUserIds.push(counselorA.id);

    const studentA = await adminPrisma.user.create({
      data: {
        email: `rls-student-a-${suffix}@example.com`,
        name: 'Student A',
        role: 'FREE',
        userType: 'STUDENT',
        emailVerified: true,
      },
    });
    createdUserIds.push(studentA.id);

    const otherB = await adminPrisma.user.create({
      data: {
        email: `rls-other-b-${suffix}@example.com`,
        name: 'Counselor B',
        role: 'COUNSELOR',
        userType: 'COUNSELOR',
        emailVerified: true,
      },
    });
    createdUserIds.push(otherB.id);

    const testUni = await adminPrisma.university.create({
      data: {
        nameEn: `RLS Test University ${suffix}`,
        countryEn: 'United States',
      },
    });
    createdUniversityId = testUni.id;

    // 2. Seed Tenant A data across all 11 RLS tables via Tenant A context (+ ADMIN for SubscriptionHistory)
    const {
      workspaceA,
      profileA,
      sessionA,
      sharedNoteA,
      privateNoteA,
      savedItemA,
      reportA,
      billingSubA,
      stripeSubA,
    } = await withTenantTx(
      counselorA.id,
      'COUNSELOR',
      async (tx) => {
        const ws = await tx.studentWorkspace.create({
          data: {
            counselorId: counselorA.id,
            studentId: studentA.id,
            inviteEmail: studentA.email,
            inviteToken: `linked-ws-tok-${suffix}`,
            inviteAccepted: true,
          },
        });
        const prof = await tx.decisionProfile.create({
          data: { workspaceId: ws.id, gpa: 3.9, satScore: 1510 },
        });
        await tx.profileWeight.create({
          data: { profileId: prof.id, salaryWeight: 0.4, prestigeWeight: 0.3, costWeight: 0.2, fitWeight: 0.1 },
        });
        const sess = await tx.comparisonSession.create({
          data: { workspaceId: ws.id, name: 'Fall Shortlist' },
        });
        await tx.comparisonOption.create({
          data: { sessionId: sess.id, universityId: testUni.id, sortOrder: 0 },
        });
        const shared = await tx.counselorNote.create({
          data: { workspaceId: ws.id, counselorId: counselorA.id, content: 'Shared feedback', isShared: true },
        });
        const priv = await tx.counselorNote.create({
          data: { workspaceId: ws.id, counselorId: counselorA.id, content: 'Private counselor note', isShared: false },
        });
        const saved = await tx.savedItem.create({
          data: { userId: counselorA.id, itemType: 'university', itemId: testUni.id },
        });
        const rep = await tx.reportGeneration.create({
          data: { sessionId: sess.id, generatedBy: counselorA.id, pdfUrl: `/tmp/${suffix}.pdf` },
        });
        const bsub = await tx.billingSubscription.create({
          data: {
            userId: counselorA.id,
            provider: 'stripe',
            providerCustomerId: `cus_rls_b_${suffix}`,
            providerSubscriptionId: `sub_rls_b_${suffix}`,
            planType: 'counselor_monthly',
            billingMode: 'subscription',
            status: 'active',
          },
        });
        const ssub = await tx.stripeSubscription.create({
          data: {
            userId: counselorA.id,
            stripeCustomerId: `cus_rls_s_${suffix}`,
            stripeSubscriptionId: `sub_rls_s_${suffix}`,
            planType: 'counselor_monthly',
            status: 'active',
          },
        });
        return {
          workspaceA: ws,
          profileA: prof,
          sessionA: sess,
          sharedNoteA: shared,
          privateNoteA: priv,
          savedItemA: saved,
          reportA: rep,
          billingSubA: bsub,
          stripeSubA: ssub,
        };
      },
      appPrisma,
    );

    // Non-admin insert into SubscriptionHistory must be rejected by RLS
    await assert.rejects(
      () =>
        withTenantTx(
          counselorA.id,
          'COUNSELOR',
          (tx) =>
            tx.subscriptionHistory.create({
              data: { userId: counselorA.id, changedBy: counselorA.id, field: 'role', newValue: 'ADMIN' },
            }),
          appPrisma,
        ),
      /row-level security/i,
      'Non-ADMIN write to SubscriptionHistory must fail RLS WITH CHECK',
    );

    // ADMIN tx succeeds for SubscriptionHistory
    const historyA = await withTenantTx(
      counselorA.id,
      'ADMIN',
      (tx) =>
        tx.subscriptionHistory.create({
          data: {
            userId: counselorA.id,
            changedBy: 'billing-webhook',
            field: 'role',
            oldValue: 'FREE',
            newValue: 'COUNSELOR',
          },
        }),
      appPrisma,
    );

    // 1. Fail-closed with NO tenant context across all 11 RLS tables (via bff_app_rw)
    {
      const [wsRows, noteRows, savedRows, sessRows, optRows, profRows, weightRows, repRows, billRows, stripeRows, histRows] =
        await Promise.all([
          appPrisma.studentWorkspace.findMany({ where: { id: workspaceA.id } }),
          appPrisma.counselorNote.findMany({ where: { workspaceId: workspaceA.id } }),
          appPrisma.savedItem.findMany({ where: { id: savedItemA.id } }),
          appPrisma.comparisonSession.findMany({ where: { id: sessionA.id } }),
          appPrisma.comparisonOption.findMany({ where: { sessionId: sessionA.id } }),
          appPrisma.decisionProfile.findMany({ where: { id: profileA.id } }),
          appPrisma.profileWeight.findMany({ where: { profileId: profileA.id } }),
          appPrisma.reportGeneration.findMany({ where: { id: reportA.id } }),
          appPrisma.billingSubscription.findMany({ where: { id: billingSubA.id } }),
          appPrisma.stripeSubscription.findMany({ where: { id: stripeSubA.id } }),
          appPrisma.subscriptionHistory.findMany({ where: { id: historyA.id } }),
        ]);

      assert.equal(wsRows.length, 0);
      assert.equal(noteRows.length, 0);
      assert.equal(savedRows.length, 0);
      assert.equal(sessRows.length, 0);
      assert.equal(optRows.length, 0);
      assert.equal(profRows.length, 0);
      assert.equal(weightRows.length, 0);
      assert.equal(repRows.length, 0);
      assert.equal(billRows.length, 0);
      assert.equal(stripeRows.length, 0);
      assert.equal(histRows.length, 0);

      await assert.rejects(
        () =>
          appPrisma.savedItem.create({
            data: { userId: counselorA.id, itemType: 'university', itemId: testUni.id },
          }),
        /row-level security/i,
        'Insert without app.current_user_id must throw RLS policy violation',
      );
    }

    // 2. Owner Counselor A & Linked Student A visibility vs CounselorNote private gate
    {
      const counselorTenant = forTenant(counselorA.id, 'COUNSELOR', appPrisma);
      const counselorNotes = await counselorTenant.counselorNote.findMany({
        where: { workspaceId: workspaceA.id },
      });
      assert.equal(counselorNotes.length, 2, 'Owning counselor must see both shared and private notes');
      const counselorHist = await counselorTenant.subscriptionHistory.findMany({
        where: { id: historyA.id },
      });
      assert.equal(counselorHist.length, 1, 'Owning user must be able to read own SubscriptionHistory');

      const studentTenant = forTenant(studentA.id, 'FREE', appPrisma);
      const studentWorkspaces = await studentTenant.studentWorkspace.findMany({ where: { id: workspaceA.id } });
      const studentProfiles = await studentTenant.decisionProfile.findMany({ where: { id: profileA.id } });
      const studentSessions = await studentTenant.comparisonSession.findMany({ where: { id: sessionA.id } });
      const studentNotes = await studentTenant.counselorNote.findMany({ where: { workspaceId: workspaceA.id } });

      assert.equal(studentWorkspaces.length, 1);
      assert.equal(studentProfiles.length, 1);
      assert.equal(studentSessions.length, 1);
      assert.equal(studentNotes.length, 1, 'Linked student must see ONLY isShared=true notes');
      assert.equal(studentNotes[0].id, sharedNoteA.id);
      assert.notEqual(studentNotes[0].id, privateNoteA.id);
    }

    // 3. Cross-tenant isolation: Other User B sees 0 rows & cannot update/delete A's rows across all 11 tables
    {
      const tenantB = forTenant(otherB.id, 'COUNSELOR', appPrisma);
      const [wsB, noteB, savedB, sessB, optB, profB, weightB, repB, billB, stripeB, histB] = await Promise.all([
        tenantB.studentWorkspace.findMany({ where: { id: workspaceA.id } }),
        tenantB.counselorNote.findMany({ where: { workspaceId: workspaceA.id } }),
        tenantB.savedItem.findMany({ where: { id: savedItemA.id } }),
        tenantB.comparisonSession.findMany({ where: { id: sessionA.id } }),
        tenantB.comparisonOption.findMany({ where: { sessionId: sessionA.id } }),
        tenantB.decisionProfile.findMany({ where: { id: profileA.id } }),
        tenantB.profileWeight.findMany({ where: { profileId: profileA.id } }),
        tenantB.reportGeneration.findMany({ where: { id: reportA.id } }),
        tenantB.billingSubscription.findMany({ where: { id: billingSubA.id } }),
        tenantB.stripeSubscription.findMany({ where: { id: stripeSubA.id } }),
        tenantB.subscriptionHistory.findMany({ where: { id: historyA.id } }),
      ]);

      assert.equal(wsB.length, 0);
      assert.equal(noteB.length, 0);
      assert.equal(savedB.length, 0);
      assert.equal(sessB.length, 0);
      assert.equal(optB.length, 0);
      assert.equal(profB.length, 0);
      assert.equal(weightB.length, 0);
      assert.equal(repB.length, 0);
      assert.equal(billB.length, 0);
      assert.equal(stripeB.length, 0);
      assert.equal(histB.length, 0);

      const updNote = await tenantB.counselorNote.updateMany({
        where: { id: sharedNoteA.id },
        data: { content: 'tampered' },
      });
      const delSess = await tenantB.comparisonSession.deleteMany({
        where: { id: sessionA.id },
      });
      assert.equal(updNote.count, 0, 'Tenant B must update 0 Tenant A notes');
      assert.equal(delSess.count, 0, 'Tenant B must delete 0 Tenant A sessions');
    }

    // 4. Invite lifecycle isolation (withInviteTokenTx & withInviteAcceptTx)
    {
      const { activeInvite, expiredInvite, revokedInvite } = await withTenantTx(
        counselorA.id,
        'COUNSELOR',
        async (tx) => {
          const active = await tx.studentWorkspace.create({
            data: {
              counselorId: counselorA.id,
              inviteEmail: studentA.email,
              inviteToken: `inv-active-${suffix}`,
              inviteAccepted: false,
              inviteExpiresAt: new Date(Date.now() + 7 * 24 * 3600 * 1000),
              inviteRevokedAt: null,
            },
          });
          const expired = await tx.studentWorkspace.create({
            data: {
              counselorId: counselorA.id,
              inviteEmail: studentA.email,
              inviteToken: `inv-expired-${suffix}`,
              inviteAccepted: false,
              inviteExpiresAt: new Date(Date.now() - 3600 * 1000),
              inviteRevokedAt: null,
            },
          });
          const revoked = await tx.studentWorkspace.create({
            data: {
              counselorId: counselorA.id,
              inviteEmail: studentA.email,
              inviteToken: `inv-revoked-${suffix}`,
              inviteAccepted: false,
              inviteExpiresAt: new Date(Date.now() + 7 * 24 * 3600 * 1000),
              inviteRevokedAt: new Date(),
            },
          });
          return { activeInvite: active, expiredInvite: expired, revokedInvite: revoked };
        },
        appPrisma,
      );

      const previewActive = await withInviteTokenTx(
        activeInvite.inviteToken,
        (tx) => tx.studentWorkspace.findMany({ where: { counselorId: counselorA.id } }),
        appPrisma,
      );
      assert.equal(previewActive.length, 1);
      assert.equal(previewActive[0].id, activeInvite.id);

      const previewExpired = await withInviteTokenTx(
        expiredInvite.inviteToken,
        (tx) => tx.studentWorkspace.findMany(),
        appPrisma,
      );
      assert.equal(previewExpired.length, 0, 'Expired invite token must fail RLS');

      const previewRevoked = await withInviteTokenTx(
        revokedInvite.inviteToken,
        (tx) => tx.studentWorkspace.findMany(),
        appPrisma,
      );
      assert.equal(previewRevoked.length, 0, 'Revoked invite token must fail RLS');

      // Wrong-email acceptance blocked
      const wrongEmailAccept = await withInviteAcceptTx(
        otherB.id,
        'FREE',
        otherB.email,
        activeInvite.inviteToken,
        (tx) =>
          tx.studentWorkspace.updateMany({
            where: { inviteToken: activeInvite.inviteToken },
            data: { studentId: otherB.id, inviteAccepted: true },
          }),
        appPrisma,
      );
      assert.equal(wrongEmailAccept.count, 0, 'Wrong email acceptance must be blocked by RLS');

      // Self-acceptance by counselor (even presenting target student email) blocked by counselorId <> current_user_id
      const selfAccept = await withInviteAcceptTx(
        counselorA.id,
        'COUNSELOR',
        studentA.email,
        activeInvite.inviteToken,
        (tx) =>
          tx.studentWorkspace.updateMany({
            where: { inviteToken: activeInvite.inviteToken },
            data: { studentId: counselorA.id, inviteAccepted: true },
          }),
        appPrisma,
      );
      assert.equal(selfAccept.count, 0, 'Self-acceptance by owning counselor must be blocked by RLS');

      // Valid student acceptance succeeds
      const validAccept = await withInviteAcceptTx(
        studentA.id,
        'FREE',
        studentA.email,
        activeInvite.inviteToken,
        (tx) =>
          tx.studentWorkspace.updateMany({
            where: { inviteToken: activeInvite.inviteToken },
            data: { studentId: studentA.id, inviteAccepted: true },
          }),
        appPrisma,
      );
      assert.equal(validAccept.count, 1, 'Matching student email acceptance must succeed');

      // Once accepted, unauthenticated token preview returns 0 rows
      const previewPostAccept = await withInviteTokenTx(
        activeInvite.inviteToken,
        (tx) => tx.studentWorkspace.findMany(),
        appPrisma,
      );
      assert.equal(previewPostAccept.length, 0, 'Accepted invite must no longer expose preview rows');
    }

    console.log('PASS tests/security/rls-tenant-isolation.test.ts');
  } finally {
    if (createdUserIds.length > 0) {
      await adminPrisma.user.deleteMany({ where: { id: { in: createdUserIds } } }).catch(() => {});
    }
    if (createdUniversityId) {
      await adminPrisma.university.deleteMany({ where: { id: createdUniversityId } }).catch(() => {});
    }
    await appPrisma.$disconnect().catch(() => {});
    await adminPrisma.$disconnect().catch(() => {});
    await appPool.end().catch(() => {});
    await adminPool.end().catch(() => {});
    getSecurityRedis()?.disconnect();
  }
}

runTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('FAIL tests/security/rls-tenant-isolation.test.ts:', err);
    getSecurityRedis()?.disconnect();
    process.exit(1);
  });
