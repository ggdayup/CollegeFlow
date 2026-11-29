import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NICHE_GRADE_TO_ORDER,
  RANKING_SOURCE_META,
  SUBJECT_RANKING_SOURCE_META,
  computeRankPercentile,
  detectRankingDivergences,
  formatRankDisplay,
  getNicheGradeOrder,
} from './rankingEngine';
import type { MajorRankingItem, RankingSnapshot } from '../types/explore';

test('RANKING_SOURCE_META and SUBJECT_RANKING_SOURCE_META define all P0 sources and warnings', () => {
  assert.deepEqual(Object.keys(RANKING_SOURCE_META).sort(), [
    'NICHE',
    'PRINCETON_REVIEW',
    'QS',
    'THE',
    'US_NEWS',
    'WSJ',
  ]);
  assert.deepEqual(Object.keys(SUBJECT_RANKING_SOURCE_META).sort(), [
    'CSRANKINGS',
    'NICHE_MAJOR',
    'QS_SUBJECT',
    'USN_UNDERGRAD',
  ]);
  assert.equal(RANKING_SOURCE_META.US_NEWS.methodologyWarning?.effectiveYear, 2025);
  assert.equal(RANKING_SOURCE_META.WSJ.methodologyWarning?.effectiveYear, 2024);
  assert.equal(RANKING_SOURCE_META.NICHE.sortType, 'GRADE');
  assert.equal(RANKING_SOURCE_META.PRINCETON_REVIEW.sortType, 'TOPICAL');
  assert.equal(SUBJECT_RANKING_SOURCE_META.CSRANKINGS.defaultDegreeScope, 'RESEARCH');
});

test('getNicheGradeOrder maps A+ through D- monotonically and rejects invalid values', () => {
  assert.equal(NICHE_GRADE_TO_ORDER['A+'], 1);
  assert.equal(NICHE_GRADE_TO_ORDER['D-'], 12);
  assert.equal(getNicheGradeOrder('A+'), 1);
  assert.equal(getNicheGradeOrder(' a- '), 3);
  assert.equal(getNicheGradeOrder('B'), 5);
  assert.equal(getNicheGradeOrder('D-'), 12);
  assert.equal(getNicheGradeOrder('F'), null);
  assert.equal(getNicheGradeOrder(''), null);
  assert.equal(getNicheGradeOrder(null), null);
  assert.equal(getNicheGradeOrder(undefined), null);
});

test('computeRankPercentile uses midpoint for bands and returns null when cohort size is missing', () => {
  assert.equal(computeRankPercentile(1, null, 100), 99);
  assert.equal(computeRankPercentile(51, 100, 500), 84.9);
  assert.equal(computeRankPercentile(15, 20, 400), 95.6);
  assert.equal(computeRankPercentile(10, null, null), null);
  assert.equal(computeRankPercentile(10, null, 0), null);
  assert.equal(computeRankPercentile(10, null, -50), null);
  assert.equal(computeRankPercentile(0, null, 100), null);
  assert.equal(computeRankPercentile(null, null, 100), null);
});

test('formatRankDisplay preserves ties, bands, Niche grades, and explicit Not ranked states', () => {
  assert.equal(formatRankDisplay(null, 'en'), 'Not ranked');
  assert.equal(formatRankDisplay(undefined, 'zh'), '未上榜');
  assert.equal(formatRankDisplay({ rankInteger: null }, 'en'), 'Not ranked');

  assert.equal(formatRankDisplay({ rankInteger: 12 }, 'en'), '#12');
  assert.equal(formatRankDisplay({ rankInteger: 15, rankUpper: 20, tieCount: 6 }, 'en'), '#15-20 (Tied)');
  assert.equal(formatRankDisplay({ rankInteger: 15, rankUpper: 20, tieCount: 6 }, 'zh'), '#15-20 (并列)');
  assert.equal(formatRankDisplay({ rankInteger: 15, rankUpper: 20, tieCount: 6 }, 'zht'), '#15-20 (並列)');

  assert.equal(formatRankDisplay({ rankInteger: 51, rankUpper: 100 }, 'en'), '#51-100');
  assert.equal(formatRankDisplay({ rankInteger: 51, rankUpper: 100, rankDisplay: '#51-100' }, 'en'), '#51-100');

  assert.equal(formatRankDisplay({ letterGrade: 'A+', rankInteger: 12 }, 'en'), 'A+ · #12');
  assert.equal(formatRankDisplay({ letterGrade: 'A+' }, 'en'), 'A+');
  assert.equal(formatRankDisplay({ letterGrade: 'A-', rankDisplay: 'A- · #42' }, 'en'), 'A- · #42');
});

test('detectRankingDivergences detects OVERALL_VS_MAJOR by percentile gap and filters by targetCip', () => {
  const overallSnapshots: RankingSnapshot[] = [
    {
      source: 'US_NEWS',
      category: 'NATIONAL',
      year: 2026,
      rankInteger: 110,
      totalRanked: 400,
      verificationId: 'USN-2026-110',
    },
  ];
  const majorRankings: MajorRankingItem[] = [
    {
      source: 'CSRANKINGS',
      category: 'OVERALL',
      sourceSubjectName: 'Computer Science',
      degreeScope: 'RESEARCH',
      cip2: '11',
      rankInteger: 12,
      totalRanked: 200,
      year: 2026,
      verificationId: 'CSR-2026-012',
    },
    {
      source: 'USN_UNDERGRAD',
      category: 'OVERALL',
      sourceSubjectName: 'Business',
      degreeScope: 'UNDERGRAD',
      cip2: '52',
      rankInteger: 95,
      totalRanked: 300,
      year: 2026,
      verificationId: 'USN-UG-BIZ-095',
    },
  ];

  const csInsights = detectRankingDivergences({
    overallSnapshots,
    majorRankings,
    targetCip: '11',
  });
  assert.equal(csInsights.length, 1);
  assert.equal(csInsights[0].type, 'OVERALL_VS_MAJOR');
  assert.equal(csInsights[0].severity, 'MODERATE');
  assert.equal(csInsights[0].citations.length, 2);
  assert.equal(csInsights[0].citations[1].verificationId, 'CSR-2026-012');

  const bizInsights = detectRankingDivergences({
    overallSnapshots,
    majorRankings,
    targetCip: '52',
  });
  assert.equal(bizInsights.length, 0);
});

test('detectRankingDivergences detects OVERALL_VS_MAJOR via raw rank thresholds when totalRanked is absent', () => {
  const majorStronger = detectRankingDivergences({
    overallSnapshots: [
      { source: 'US_NEWS', category: 'NATIONAL', year: 2026, rankInteger: 64 },
    ],
    majorRankings: [
      {
        source: 'USN_UNDERGRAD',
        category: 'OVERALL',
        sourceSubjectName: 'Computer Science',
        degreeScope: 'UNDERGRAD',
        cip2: '11',
        rankInteger: 8,
        year: 2026,
        verificationId: 'USN-UG-CS-008',
      },
    ],
    targetCip: '11',
  });
  assert.equal(majorStronger.length, 1);
  assert.equal(majorStronger[0].type, 'OVERALL_VS_MAJOR');
  assert.equal(majorStronger[0].severity, 'HIGH');
  assert.match(majorStronger[0].headlineEn, /Stronger Computer Science/);

  const overallStronger = detectRankingDivergences({
    overallSnapshots: [
      { source: 'US_NEWS', category: 'NATIONAL', year: 2026, rankInteger: 9 },
    ],
    majorRankings: [
      {
        source: 'CSRANKINGS',
        category: 'OVERALL',
        sourceSubjectName: 'Computer Science',
        degreeScope: 'RESEARCH',
        cip2: '11',
        rankInteger: 72,
        year: 2026,
        verificationId: 'CSR-2026-072',
      },
    ],
    targetCip: '11',
  });
  assert.equal(overallStronger.length, 1);
  assert.equal(overallStronger[0].type, 'OVERALL_VS_MAJOR');
  assert.equal(overallStronger[0].severity, 'HIGH');
  assert.match(overallStronger[0].headlineEn, /Higher overall institutional standing/);
});

test('detectRankingDivergences detects CROSS_SOURCE divergence by percentile spread and raw rank fallback', () => {
  const byPercentile = detectRankingDivergences({
    overallSnapshots: [
      {
        source: 'US_NEWS',
        category: 'NATIONAL',
        year: 2026,
        rankInteger: 18,
        totalRanked: 400,
        verificationId: 'USN-2026-018',
      },
      {
        source: 'QS',
        category: 'WORLD',
        year: 2026,
        rankInteger: 450,
        totalRanked: 1500,
        verificationId: 'QS-2026-450',
      },
      {
        source: 'PRINCETON_REVIEW',
        category: 'HAPPIEST_STUDENTS',
        year: 2026,
        rankInteger: 3,
        totalRanked: 20,
        verificationId: 'PR-2026-003',
      },
    ],
  });
  assert.equal(byPercentile.length, 1);
  assert.equal(byPercentile[0].type, 'CROSS_SOURCE');
  assert.equal(byPercentile[0].citations[0].source, 'US_NEWS');
  assert.equal(byPercentile[0].citations[1].source, 'QS');

  const byRawRankFallback = detectRankingDivergences({
    overallSnapshots: [
      { source: 'WSJ', category: 'US_COMBINED', year: 2026, rankInteger: 15 },
      { source: 'THE', category: 'WORLD', year: 2026, rankInteger: 120 },
    ],
  });
  assert.equal(byRawRankFallback.length, 1);
  assert.equal(byRawRankFallback[0].type, 'CROSS_SOURCE');
  assert.equal(byRawRankFallback[0].severity, 'HIGH');
});

test('detectRankingDivergences returns empty array when data is missing or sources align', () => {
  assert.deepEqual(detectRankingDivergences({}), []);
  assert.deepEqual(
    detectRankingDivergences({
      overallSnapshots: [
        { source: 'US_NEWS', category: 'NATIONAL', year: 2026, rankInteger: 10, totalRanked: 400 },
        { source: 'WSJ', category: 'US_COMBINED', year: 2026, rankInteger: 12, totalRanked: 400 },
      ],
    }),
    []
  );
  assert.deepEqual(
    detectRankingDivergences({
      overallSnapshots: [
        { source: 'US_NEWS', category: 'NATIONAL', year: 2026, rankInteger: 20 },
      ],
    }),
    []
  );
});
