import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NICHE_GRADE_TO_ORDER,
  RANKING_SOURCE_META,
  SUBJECT_RANKING_SOURCE_META,
  SUBJECT_RANKING_SOURCE_ORDER,
  computeRankPercentile,
  detectRankingDivergences,
  formatRankDisplay,
  getNicheGradeOrder,
  groupMajorRankingsBySource,
} from './rankingEngine';
import {
  formatInstitutionRankingCategory,
  formatSubjectRankingDisplay,
} from './subjectLocalization';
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
  assert.equal(
    formatRankDisplay({ rankInteger: 38, rankDisplay: '#38 (Tied)', tieCount: 2 }, 'zh'),
    '#38 (并列)'
  );
  assert.equal(
    formatRankDisplay({ rankInteger: 38, rankDisplay: '#38 (Tied)', tieCount: 2 }, 'zht'),
    '#38 (並列)'
  );
  assert.equal(
    formatRankDisplay({ rankInteger: 38, rankDisplay: '#38 (Tied)', tieCount: 2 }, 'en'),
    '#38 (Tied)'
  );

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

test('groupMajorRankingsBySource orders sources canonically, sorts items cleanly, and avoids mutating input', () => {
  assert.deepEqual(groupMajorRankingsBySource([]), []);

  const input: MajorRankingItem[] = [
    {
      source: 'NICHE_MAJOR',
      category: 'OVERALL',
      sourceSubjectName: 'Economics',
      degreeScope: 'UNDERGRAD',
      cip2: '45',
      rankInteger: 2,
      year: 2027,
      verificationId: 'NICHE-2027-MAJ-ECON-0002',
    },
    {
      source: 'CSRANKINGS',
      category: 'AI',
      sourceSubjectName: 'Artificial Intelligence',
      degreeScope: 'RESEARCH',
      cip2: '11',
      rankInteger: 37,
      year: 2026,
      verificationId: 'CSR-2026-AI-037',
    },
    {
      source: 'CSRANKINGS',
      category: 'INTERDISCIPLINARY',
      sourceSubjectName: 'Interdisciplinary Areas',
      degreeScope: 'RESEARCH',
      cip2: '11',
      rankInteger: 27,
      year: 2026,
      verificationId: 'CSR-2026-INTER-027',
    },
    {
      source: 'CSRANKINGS',
      category: 'OVERALL',
      sourceSubjectName: 'Computer Science',
      degreeScope: 'RESEARCH',
      cip2: '11',
      rankInteger: 38,
      year: 2026,
      verificationId: 'CSR-2026-OVERALL-039',
    },
    {
      source: 'USN_UNDERGRAD',
      category: 'OVERALL',
      sourceSubjectName: 'Psychology Programs',
      degreeScope: 'UNDERGRAD',
      cip2: '42',
      rankInteger: 2,
      year: 2027,
      verificationId: 'USN-2027-UG-PSY-0002',
    },
    {
      source: 'USN_UNDERGRAD',
      category: 'OVERALL',
      sourceSubjectName: 'Economics',
      degreeScope: 'UNDERGRAD',
      cip2: '45',
      rankInteger: 1,
      year: 2027,
      verificationId: 'USN-2027-UG-ECON-0001',
    },
    {
      source: 'USN_UNDERGRAD',
      category: 'UNRANKED',
      sourceSubjectName: 'Special Track',
      degreeScope: 'UNDERGRAD',
      cip2: null,
      rankInteger: null,
      year: 2027,
      verificationId: 'USN-2027-UG-SPEC-0000',
    },
  ];

  const snapshotBefore = input.map((item) => item.verificationId);
  const grouped = groupMajorRankingsBySource(input);

  // Input order preserved
  assert.deepEqual(
    input.map((item) => item.verificationId),
    snapshotBefore
  );

  // Only present sources returned, in canonical order (QS_SUBJECT omitted because absent)
  assert.deepEqual(SUBJECT_RANKING_SOURCE_ORDER, [
    'USN_UNDERGRAD',
    'QS_SUBJECT',
    'CSRANKINGS',
    'NICHE_MAJOR',
  ]);
  assert.deepEqual(
    grouped.map((g) => g.source),
    ['USN_UNDERGRAD', 'CSRANKINGS', 'NICHE_MAJOR']
  );

  // USN_UNDERGRAD sorted by rankInteger ascending with null rank last
  assert.deepEqual(
    grouped[0].items.map((item) => item.sourceSubjectName),
    ['Economics', 'Psychology Programs', 'Special Track']
  );

  // CSRANKINGS keeps OVERALL first, then sub-areas sorted by rankInteger ascending
  assert.deepEqual(
    grouped[1].items.map((item) => item.category),
    ['OVERALL', 'INTERDISCIPLINARY', 'AI']
  );

  assert.equal(grouped[2].items[0].sourceSubjectName, 'Economics');
});

test('formatSubjectRankingDisplay localizes all sources cleanly and suppresses raw SNAKE_CASE category leaks', () => {
  const usn = formatSubjectRankingDisplay(
    {
      source: 'USN_UNDERGRAD',
      category: 'INTERNATIONAL_ECONOMICS',
      sourceSubjectName: 'International Economics',
    },
    'zh'
  );
  assert.equal(usn.primary, '国际经济学');
  assert.equal(usn.secondary, 'International Economics');
  assert.equal(usn.qualifierBadge, null);

  const usnZht = formatSubjectRankingDisplay(
    {
      source: 'USN_UNDERGRAD',
      category: 'INTERNATIONAL_ECONOMICS',
      sourceSubjectName: 'International Economics',
    },
    'zht'
  );
  assert.equal(usnZht.primary, '國際經濟學');

  const noDoc = formatSubjectRankingDisplay(
    {
      source: 'USN_UNDERGRAD',
      category: 'NODOC_CIVIL',
      sourceSubjectName: 'Civil',
    },
    'zh'
  );
  assert.equal(noDoc.primary, '土木工程');
  assert.equal(noDoc.qualifierBadge, '无博士点院校');
  assert.equal(noDoc.secondary, 'Civil');

  const qs = formatSubjectRankingDisplay(
    {
      source: 'QS_SUBJECT',
      category: 'SOCIAL_SCIENCES_MANAGEMENT',
      sourceSubjectName: 'Social Sciences & Management',
    },
    'zh'
  );
  assert.equal(qs.primary, '社会科学与管理');
  assert.equal(qs.qualifierBadge, null);

  const csr = formatSubjectRankingDisplay(
    {
      source: 'CSRANKINGS',
      category: 'THEORY',
      sourceSubjectName: 'Theory',
    },
    'zh'
  );
  assert.equal(csr.primary, '计算理论');

  const niche = formatSubjectRankingDisplay(
    {
      source: 'NICHE_MAJOR',
      category: 'ANTHROPOLOGY_ARCHAEOLOGY',
      sourceSubjectName: 'Anthropology Archaeology',
    },
    'zh'
  );
  assert.equal(niche.primary, '人类学与考古学');

  const en = formatSubjectRankingDisplay(
    {
      source: 'USN_UNDERGRAD',
      category: 'NODOC_CIVIL',
      sourceSubjectName: 'Civil',
    },
    'en'
  );
  assert.equal(en.primary, 'Civil');
  assert.equal(en.secondary, null);
  assert.equal(en.qualifierBadge, 'No Doctorate');
});

test('formatInstitutionRankingCategory localizes institutional ranking category tokens across sources', () => {
  assert.equal(formatInstitutionRankingCategory('US_NEWS', 'NATIONAL', 'zh'), '全美综合大学');
  assert.equal(formatInstitutionRankingCategory('US_NEWS', 'LIBERAL_ARTS', 'zh'), '全美文理学院');
  assert.equal(formatInstitutionRankingCategory('QS', 'WORLD', 'zh'), '全球综合榜');
  assert.equal(formatInstitutionRankingCategory('WSJ', 'US_COMBINED', 'zh'), '全美本科综合');
  assert.equal(formatInstitutionRankingCategory('NICHE', 'BEST_COLLEGES', 'zh'), '全美综合大学');
  assert.equal(
    formatInstitutionRankingCategory('PRINCETON_REVIEW', 'HAPPIEST_STUDENTS', 'zh'),
    '幸福感最高的学生'
  );
  assert.equal(formatInstitutionRankingCategory('US_NEWS', 'NATIONAL', 'en'), 'National Universities');
});
