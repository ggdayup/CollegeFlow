/**
 * @intent: Unit tests for AI Copilot dual-mode shortlist draft builder and PRD-002 copy compliance (PRD-002, PRD-011, PRD-314).
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { buildAiShortlistDraft } from '../../server/exploreCopilotDraft.ts';
import type { ExploreUniversityItem } from '../../src/types/explore.ts';

function makeCandidate(overrides: {
  universityId: string;
  nameEn: string;
  nameZh?: string | null;
  state: string;
  controlType?: 'PUBLIC' | 'PRIVATE_NONPROFIT';
  rankingUsNews?: number | null;
  acceptanceRate: number | null;
  satTotal25?: number | null;
  satTotal75?: number | null;
  estimatedOutOfStateCoa?: number | null;
  avgNetPrice?: number | null;
  intlNeedBlind?: boolean | null;
  intlNeedAidAvailable?: boolean | null;
  intlAvgAward?: number | null;
  offersMeritAid?: boolean | null;
  gradRate6yr?: number | null;
  retentionRate?: number | null;
}): ExploreUniversityItem {
  return {
    universityId: overrides.universityId,
    unitId: `100${overrides.universityId.slice(-3)}`,
    countryCode: 'US',
    nameEn: overrides.nameEn,
    nameZh: overrides.nameZh ?? null,
    city: 'Sample City',
    state: overrides.state,
    controlType: overrides.controlType ?? 'PRIVATE_NONPROFIT',
    rankingUsNews: overrides.rankingUsNews ?? null,
    rankingUsNewsCategory: 'NATIONAL',
    rankingQs: null,
    admissions: {
      acceptanceRate: overrides.acceptanceRate,
      applicants: 25000,
      admitted: 5000,
      enrolled: 1500,
      satTotal25: overrides.satTotal25 ?? null,
      satTotal75: overrides.satTotal75 ?? null,
      satReading25: null,
      satReading75: null,
      satMath25: null,
      satMath75: null,
      actComposite25: null,
      actComposite75: null,
    },
    cost: {
      tuitionInState: 15000,
      tuitionOutOfState: 55000,
      roomAndBoard: 16000,
      otherExpenses: 3000,
      estimatedOutOfStateCoa: overrides.estimatedOutOfStateCoa ?? 74000,
    },
    financialAid: {
      avgNetPrice: overrides.avgNetPrice ?? 28000,
      avgInstitutionalGrant: 24000,
      pctReceivingGrant: 0.55,
      avgNeedBasedGrant: 32000,
      avgFinancialAidPackage: 36000,
      pctNeedMet: 0.92,
      offersMeritAid: overrides.offersMeritAid ?? true,
      avgMeritAward: 15000,
      intlNeedAidAvailable: overrides.intlNeedAidAvailable ?? true,
      intlMeritAidAvailable: false,
      intlAidNotAvailable: false,
      intlAvgAward: overrides.intlAvgAward ?? 28000,
      intlAidRecipients: 120,
      domesticNeedBlind: true,
      intlNeedBlind: overrides.intlNeedBlind ?? false,
      meetsFullNeed: false,
      noLoanPolicy: false,
    },
    outcomes: {
      gradRate6yr: overrides.gradRate6yr ?? 0.85,
      retentionRate: overrides.retentionRate ?? 0.93,
      undergradEnrollment: 12000,
    },
    academics: {
      bachelorMajorCount: 55,
      topCipFamilies: ['11', '14', '52'],
    },
    provenance: {
      sourceSystem: 'IPEDS',
      academicYear: '2024–25',
      releaseKey: '2024-25-provisional',
      hasCdsData: true,
      verificationIds: { admission: 'TEST-ADM-001' },
    },
  };
}

const SAMPLE_POOL: ExploreUniversityItem[] = [
  makeCandidate({
    universityId: 'u-reach-1',
    nameEn: 'Reach University Alpha',
    nameZh: '冲刺甲大学',
    state: 'CA',
    rankingUsNews: 6,
    acceptanceRate: 0.06,
    satTotal25: 1510,
    satTotal75: 1570,
    estimatedOutOfStateCoa: 85000,
    intlNeedBlind: true,
    gradRate6yr: 0.96,
  }),
  makeCandidate({
    universityId: 'u-reach-2',
    nameEn: 'Reach University Beta',
    nameZh: '冲刺乙大学',
    state: 'MA',
    rankingUsNews: 12,
    acceptanceRate: 0.09,
    satTotal25: 1490,
    satTotal75: 1560,
    estimatedOutOfStateCoa: 83000,
    gradRate6yr: 0.94,
  }),
  makeCandidate({
    universityId: 'u-reach-3',
    nameEn: 'Reach University Gamma',
    state: 'NY',
    rankingUsNews: 18,
    acceptanceRate: 0.14,
    satTotal25: 1470,
    satTotal75: 1550,
    estimatedOutOfStateCoa: 82000,
    gradRate6yr: 0.92,
  }),
  makeCandidate({
    universityId: 'u-target-1',
    nameEn: 'Target State University',
    nameZh: '匹配公立大学',
    state: 'MI',
    controlType: 'PUBLIC',
    rankingUsNews: 28,
    acceptanceRate: 0.27,
    satTotal25: 1380,
    satTotal75: 1510,
    estimatedOutOfStateCoa: 58000,
    gradRate6yr: 0.91,
  }),
  makeCandidate({
    universityId: 'u-target-2',
    nameEn: 'Target Tech Institute',
    state: 'GA',
    controlType: 'PUBLIC',
    rankingUsNews: 34,
    acceptanceRate: 0.31,
    satTotal25: 1370,
    satTotal75: 1500,
    estimatedOutOfStateCoa: 52000,
    gradRate6yr: 0.89,
  }),
  makeCandidate({
    universityId: 'u-target-3',
    nameEn: 'Target Research University',
    state: 'WA',
    controlType: 'PUBLIC',
    rankingUsNews: 42,
    acceptanceRate: 0.42,
    satTotal25: 1330,
    satTotal75: 1480,
    estimatedOutOfStateCoa: 59000,
    gradRate6yr: 0.86,
  }),
  makeCandidate({
    universityId: 'u-target-4',
    nameEn: 'Target Liberal Arts College',
    state: 'PA',
    controlType: 'PRIVATE_NONPROFIT',
    rankingUsNews: 39,
    acceptanceRate: 0.35,
    satTotal25: 1360,
    satTotal75: 1490,
    estimatedOutOfStateCoa: 62000,
    gradRate6yr: 0.88,
  }),
  makeCandidate({
    universityId: 'u-safety-1',
    nameEn: 'Safety Flagship University',
    nameZh: '保底甲大学',
    state: 'IN',
    controlType: 'PUBLIC',
    rankingUsNews: 65,
    acceptanceRate: 0.62,
    satTotal25: 1210,
    satTotal75: 1410,
    estimatedOutOfStateCoa: 46000,
    gradRate6yr: 0.83,
  }),
  makeCandidate({
    universityId: 'u-safety-2',
    nameEn: 'Safety Polytech University',
    state: 'VA',
    controlType: 'PUBLIC',
    rankingUsNews: 74,
    acceptanceRate: 0.68,
    satTotal25: 1180,
    satTotal75: 1380,
    estimatedOutOfStateCoa: 48000,
    gradRate6yr: 0.81,
  }),
  makeCandidate({
    universityId: 'u-safety-3',
    nameEn: 'Safety Honors College',
    state: 'OH',
    controlType: 'PUBLIC',
    rankingUsNews: 88,
    acceptanceRate: 0.74,
    satTotal25: 1150,
    satTotal75: 1360,
    estimatedOutOfStateCoa: 44000,
    gradRate6yr: 0.78,
  }),
];

const BARE_IPEDS_RE = /\bIPEDS\b/i;
const OUTBOUND_URL_RE = /https?:\/\/\S+/i;

function assertPrd002Safe(label: string, text: string): void {
  assert.equal(BARE_IPEDS_RE.test(text), false, `Bare IPEDS found in ${label}: "${text}"`);
  assert.equal(OUTBOUND_URL_RE.test(text), false, `Outbound URL found in ${label}: "${text}"`);
}

test('buildAiShortlistDraft runs PERSONALIZED mode with balanced tiers, exclusions, and grounded reasons', () => {
  const draft = buildAiShortlistDraft({
    candidates: SAMPLE_POOL,
    candidatePoolTotal: SAMPLE_POOL.length,
    background: { sat: 1480, annualBudgetUsd: 65000, sensitivity: 'BALANCED' },
    language: 'zh',
    aidPerspective: 'international',
    excludeUniversityIds: ['u-reach-1'],
    targetCount: 8,
  });

  assert.equal(draft.mode, 'PERSONALIZED');
  assert.equal(draft.items.length, 8);
  assert.ok(
    draft.items.every((item) => item.universityId !== 'u-reach-1'),
    'Excluded universityId must not appear in draft'
  );
  assert.ok(draft.tierCounts.REACH >= 1, 'Expected at least 1 Reach school');
  assert.ok(draft.tierCounts.TARGET >= 2, 'Expected at least 2 Target schools');
  assert.ok(draft.tierCounts.SAFETY >= 1, 'Expected at least 1 Safety school');

  for (const item of draft.items) {
    assert.ok(item.reasonsZh.length >= 1, `Expected grounded Chinese reasons for ${item.nameEn}`);
    assert.ok(item.reasonsEn.length >= 1, `Expected grounded English reasons for ${item.nameEn}`);
    assert.ok(item.tierAssessment, `Expected tierAssessment in PERSONALIZED mode for ${item.nameEn}`);
    assert.ok(item.budgetAssessment, `Expected budgetAssessment when annualBudgetUsd is set`);
  }
});

test('buildAiShortlistDraft runs SELECTIVITY_GRADIENT mode when SAT/ACT are absent', () => {
  const draft = buildAiShortlistDraft({
    candidates: SAMPLE_POOL,
    candidatePoolTotal: SAMPLE_POOL.length,
    background: { sat: null, act: null, annualBudgetUsd: null },
    language: 'en',
    targetCount: 8,
  });

  assert.equal(draft.mode, 'SELECTIVITY_GRADIENT');
  assert.equal(draft.items.length, 8);
  assert.ok(draft.tierCounts.REACH >= 1);
  assert.ok(draft.tierCounts.TARGET >= 2);
  assert.ok(draft.tierCounts.SAFETY >= 1);
  assert.ok(
    draft.diagnosticsEn.some((d) => d.includes('No SAT/ACT score entered yet')),
    'Expected zero-background diagnostic note'
  );
  for (const item of draft.items) {
    assert.equal(item.tierAssessment, undefined);
  }
});

test('buildAiShortlistDraft respects focusTier=SAFETY by returning only Safety items', () => {
  const draft = buildAiShortlistDraft({
    candidates: SAMPLE_POOL,
    candidatePoolTotal: SAMPLE_POOL.length,
    background: { sat: 1460, annualBudgetUsd: 60000 },
    language: 'zh',
    focusTier: 'SAFETY',
    targetCount: 4,
  });

  assert.ok(draft.items.length >= 2);
  assert.ok(
    draft.items.every((item) => item.recommendedTier === 'SAFETY'),
    'focusTier=SAFETY must only include SAFETY schools'
  );
  assert.equal(draft.tierCounts.REACH, 0);
  assert.equal(draft.tierCounts.TARGET, 0);
  assert.equal(draft.tierCounts.SAFETY, draft.items.length);
});

test('buildAiShortlistDraft satisfies PRD-002 copy guard across zh, zht, and en', () => {
  for (const language of ['zh', 'zht', 'en'] as const) {
    for (const bg of [
      { sat: 1480, annualBudgetUsd: 65000 },
      { sat: null, act: null, annualBudgetUsd: null },
    ]) {
      const draft = buildAiShortlistDraft({
        candidates: SAMPLE_POOL,
        candidatePoolTotal: SAMPLE_POOL.length,
        background: bg,
        language,
      });

      assertPrd002Safe(`headlineZh(${language})`, draft.headlineZh);
      assertPrd002Safe(`headlineEn(${language})`, draft.headlineEn);
      assertPrd002Safe(`summaryZh(${language})`, draft.summaryZh);
      assertPrd002Safe(`summaryEn(${language})`, draft.summaryEn);

      for (const d of [...draft.diagnosticsZh, ...draft.diagnosticsEn]) {
        assertPrd002Safe(`diagnostic(${language})`, d);
      }

      for (const item of draft.items) {
        assertPrd002Safe(`tierBadgeLabelZh(${item.universityId})`, item.tierBadgeLabelZh);
        assertPrd002Safe(`tierBadgeLabelEn(${item.universityId})`, item.tierBadgeLabelEn);
        assertPrd002Safe(`sourceSummaryZh(${item.universityId})`, item.sourceSummaryZh);
        assertPrd002Safe(`sourceSummaryEn(${item.universityId})`, item.sourceSummaryEn);
        for (const r of [...item.reasonsZh, ...item.reasonsEn]) {
          assertPrd002Safe(`reason(${item.universityId})`, r);
        }
      }
    }
  }
});
