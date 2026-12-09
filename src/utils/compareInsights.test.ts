/**
 * @intent: Unit tests for compare winner badges and non-intrusive portfolio/filter diagnostic nudges (PRD-002, PRD-314).
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { computeCompareWinners, evaluateExploreNudge } from './compareInsights.ts';
import type { ExploreCompareItem, ShortlistItem } from '../types/explore.ts';

function makeCompareItem(params: {
  id: string;
  coa: number | null;
  netPrice: number | null;
  gradRate: number | null;
  acceptRate: number | null;
  intlAvgAward: number | null;
  avgGrant?: number | null;
}): ExploreCompareItem {
  return {
    universityId: params.id,
    unitId: null,
    countryCode: 'US',
    nameEn: `University ${params.id}`,
    nameZh: null,
    city: 'Boston',
    state: 'MA',
    controlType: 'PRIVATE_NONPROFIT',
    rankingUsNews: 20,
    rankingQs: 30,
    admissions: {
      acceptanceRate: params.acceptRate,
      applicants: null,
      admitted: null,
      enrolled: null,
      satTotal25: 1400,
      satTotal75: 1530,
      satReading25: null,
      satReading75: null,
      satMath25: null,
      satMath75: null,
      actComposite25: 31,
      actComposite75: 34,
    },
    cost: {
      tuitionInState: 60000,
      tuitionOutOfState: 60000,
      roomAndBoard: 18000,
      otherExpenses: 2000,
      estimatedOutOfStateCoa: params.coa,
    },
    financialAid: {
      avgNetPrice: params.netPrice,
      avgInstitutionalGrant: params.avgGrant ?? 20000,
      pctReceivingGrant: 0.5,
      avgNeedBasedGrant: params.avgGrant ?? null,
      avgFinancialAidPackage: null,
      pctNeedMet: 0.9,
      offersMeritAid: true,
      avgMeritAward: 15000,
      intlNeedAidAvailable: true,
      intlMeritAidAvailable: false,
      intlAidNotAvailable: false,
      intlAvgAward: params.intlAvgAward,
      intlAidRecipients: 50,
      domesticNeedBlind: true,
      intlNeedBlind: false,
      meetsFullNeed: true,
      noLoanPolicy: false,
    },
    outcomes: {
      gradRate6yr: params.gradRate,
      retentionRate: 0.94,
      undergradEnrollment: 8000,
    },
    academics: {
      bachelorMajorCount: 40,
      topCipFamilies: ['11'],
    },
    provenance: {
      sourceSystem: 'IPEDS',
      academicYear: '2024–25',
      releaseKey: '2024-25',
      hasCdsData: true,
      verificationIds: {},
    },
    topPrograms: [],
  };
}

function makeShortlistItem(overrides: {
  id: string;
  coa?: number | null;
  acceptanceRate?: number | null;
  sat25?: number | null;
  sat75?: number | null;
  manualTier?: 'REACH' | 'TARGET' | 'SAFETY' | null;
}): ShortlistItem {
  return {
    universityId: overrides.id,
    unitId: null,
    nameEn: `School ${overrides.id}`,
    nameZh: null,
    state: 'CA',
    controlType: 'PRIVATE_NONPROFIT',
    rankingUsNews: 20,
    acceptanceRate: overrides.acceptanceRate ?? 0.25,
    estimatedOutOfStateCoa: overrides.coa ?? 70000,
    satTotal25: overrides.sat25 ?? 1400,
    satTotal75: overrides.sat75 ?? 1530,
    actComposite25: null,
    actComposite75: null,
    systemTier: 'TARGET',
    manualTier: overrides.manualTier ?? null,
    note: '',
    addedAt: '2026-12-08T00:00:00.000Z',
  };
}

test('computeCompareWinners identifies best metrics and skips ties or <2 valid entries', () => {
  const items = [
    makeCompareItem({
      id: 'a',
      coa: 82000,
      netPrice: 22000,
      gradRate: 0.95,
      acceptRate: 0.07,
      intlAvgAward: 45000,
      avgGrant: 40000,
    }),
    makeCompareItem({
      id: 'b',
      coa: 54000,
      netPrice: 31000,
      gradRate: 0.88,
      acceptRate: 0.34,
      intlAvgAward: 20000,
      avgGrant: 25000,
    }),
    makeCompareItem({
      id: 'c',
      coa: 68000,
      netPrice: null,
      gradRate: 0.95,
      acceptRate: 0.19,
      intlAvgAward: null,
      avgGrant: 25000,
    }),
  ];

  const winners = computeCompareWinners(items, 'international');
  assert.deepEqual([...winners.lowestCoaIds], ['b']);
  assert.deepEqual([...winners.lowestNetPriceIds], ['a']);
  assert.deepEqual([...winners.highestGradRateIds].sort(), ['a', 'c']);
  assert.deepEqual([...winners.mostAccessibleIds], ['b']);
  assert.deepEqual([...winners.highestIntlAidIds], ['a']);
  assert.deepEqual([...winners.highestGrantIds], ['a']);

  // Fewer than 2 valid entries or equal entries yield empty winner sets
  const singleMetric = computeCompareWinners([
    makeCompareItem({ id: 'x', coa: 50000, netPrice: null, gradRate: 0.9, acceptRate: 0.2, intlAvgAward: 30000 }),
    makeCompareItem({ id: 'y', coa: 50000, netPrice: 25000, gradRate: 0.9, acceptRate: 0.2, intlAvgAward: null }),
  ]);
  assert.equal(singleMetric.lowestCoaIds.size, 0);
  assert.equal(singleMetric.lowestNetPriceIds.size, 0);
  assert.equal(singleMetric.highestGradRateIds.size, 0);
  assert.equal(singleMetric.highestIntlAidIds.size, 0);
});

test('evaluateExploreNudge detects filter conflicts, narrow pools, missing safety, over-budget, and balanced state', () => {
  const zeroMatch = evaluateExploreNudge({
    matchTotal: 0,
    activeFilterCount: 2,
    shortlist: [],
    background: {},
  });
  assert.equal(zeroMatch?.id, 'zero-match-conflict');
  assert.equal(zeroMatch?.actionKind, 'RESET_FILTERS');

  const narrowPool = evaluateExploreNudge({
    matchTotal: 3,
    activeFilterCount: 4,
    shortlist: [],
    background: {},
  });
  assert.equal(narrowPool?.id, 'narrow-pool-nudge');
  assert.equal(narrowPool?.actionKind, 'OPEN_DRAFT_FULL');

  const missingSafety = evaluateExploreNudge({
    matchTotal: 50,
    activeFilterCount: 1,
    shortlist: [
      makeShortlistItem({ id: '1', manualTier: 'REACH', coa: 55000 }),
      makeShortlistItem({ id: '2', manualTier: 'TARGET', coa: 55000 }),
      makeShortlistItem({ id: '3', manualTier: 'TARGET', coa: 55000 }),
    ],
    background: { sat: 1450, annualBudgetUsd: 60000 },
  });
  assert.equal(missingSafety?.id, 'shortlist-missing-safety');
  assert.equal(missingSafety?.actionKind, 'OPEN_DRAFT_SAFETY');

  const overBudget = evaluateExploreNudge({
    matchTotal: 50,
    activeFilterCount: 1,
    shortlist: [
      makeShortlistItem({ id: '1', manualTier: 'REACH', coa: 85000 }),
      makeShortlistItem({ id: '2', manualTier: 'TARGET', coa: 79000 }),
      makeShortlistItem({ id: '3', manualTier: 'SAFETY', coa: 45000 }),
    ],
    background: { sat: 1450, annualBudgetUsd: 60000 },
  });
  assert.equal(overBudget?.id, 'shortlist-over-budget');
  assert.equal(overBudget?.actionKind, 'OPEN_DRAFT_FULL');

  const balanced = evaluateExploreNudge({
    matchTotal: 40,
    activeFilterCount: 1,
    shortlist: [
      makeShortlistItem({ id: '1', manualTier: 'REACH', coa: 55000 }),
      makeShortlistItem({ id: '2', manualTier: 'TARGET', coa: 50000 }),
      makeShortlistItem({ id: '3', manualTier: 'SAFETY', coa: 42000 }),
    ],
    background: { sat: 1450, annualBudgetUsd: 60000 },
  });
  assert.equal(balanced, null);
});
