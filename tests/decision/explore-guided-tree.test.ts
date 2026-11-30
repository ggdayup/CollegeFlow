import assert from 'node:assert/strict';
import test from 'node:test';
import type {
  DiscoveryPreviewResponse,
  ExtractedExploreCriteria,
  GuidedSplitAxis,
} from '../../src/types/explore.ts';
import type { DecisionAnswer, DecisionTelemetry } from '../../server/decisionClient.ts';
import {
  buildExploreDecisionInputText,
  buildExploreDecisionQuestions,
  DECISION_NLU_THRESHOLDS,
  parseExploreDecisionAnswers,
  runExploreDecisionNlu,
  type ExploreDecisionResult,
} from '../../server/exploreDecisionNlu.ts';
import { handleDiscoveryChat } from '../../server/exploreChat.ts';
import {
  ALL_GUIDED_SPLIT_AXES,
  buildAxisBranches,
  buildAxisConceptExplanation,
  buildDeterministicGuidedSplitReply,
  buildGuidedActionPills,
  computeDecision1ContextBoost,
  computeLocaleBaseWeight,
  computeSplitBalance,
  CONCEPT_BARRIER_AXES,
  detectActiveAxes,
  determineGuidanceStage,
  inferAnxietyHeuristically,
  inferConceptExplanationHeuristically,
  inferIndifferenceHeuristically,
  resolveEffectiveAidPerspective,
  scoreAndSelectNextSplitAxis,
  type GuidedSplitStats,
} from '../../server/exploreGuidedTree.ts';

const MOCK_TELEMETRY: DecisionTelemetry = {
  ok: true,
  model: 'gemini-decision-1',
  latencyMs: 280,
  questionCount: 74,
  attempts: 1,
  httpStatus: 200,
  inputTokens: 1650,
};

function makeBalancedStats(total = 1000, overrides?: Partial<GuidedSplitStats>): GuidedSplitStats {
  return {
    total,
    budget: {
      coaLe50k: Math.round(total * 0.48),
      coaGt50k: Math.round(total * 0.44),
      coaLe60k: Math.round(total * 0.65),
      coaGt60k: Math.round(total * 0.27),
      netPriceLe25k: Math.round(total * 0.50),
      netPriceGt25k: Math.round(total * 0.45),
      netPriceLe35k: Math.round(total * 0.72),
      netPriceGt35k: Math.round(total * 0.23),
    },
    schoolType: {
      publicControl: Math.round(total * 0.46),
      privateControl: Math.round(total * 0.54),
      smallCampus: Math.round(total * 0.42),
      largeCampus: Math.round(total * 0.58),
    },
    selectivityOutcomes: {
      selective: Math.round(total * 0.30),
      accessible: Math.round(total * 0.60),
      accessibleHighGrad: Math.round(total * 0.35),
    },
    majorCluster: {
      topCips: [
        { code: '11', count: Math.round(total * 0.45) },
        { code: '52', count: Math.round(total * 0.52) },
        { code: '14', count: Math.round(total * 0.32) },
      ],
    },
    financialAid: {
      intlNeedAid: Math.round(total * 0.40),
      intlMeritAid: Math.round(total * 0.45),
      intlAnyAid: Math.round(total * 0.55),
      meetsFullNeed: Math.round(total * 0.28),
      domNeedBlind: Math.round(total * 0.60),
      noLoan: Math.round(total * 0.18),
      meritAid: Math.round(total * 0.55),
    },
    rankingTier: {
      top50: Math.round(total * 0.15),
      top100: Math.round(total * 0.25),
      ranked: Math.round(total * 0.45),
      pragmaticHighGrad: Math.round(total * 0.42),
    },
    region: {
      eastWest: Math.round(total * 0.49),
      midwestSouth: Math.round(total * 0.51),
    },
    proxies: {
      smallPrivateOrLac: Math.round(total * 0.31),
      highRetention90: Math.round(total * 0.18),
      highGrad85Budget60k: Math.round(total * 0.16),
      generousAid: Math.round(total * 0.44),
      accessibleHighGrad: Math.round(total * 0.35),
      nationalResearch: Math.round(total * 0.38),
      liberalArts: Math.round(total * 0.21),
    },
    ...overrides,
  };
}

// =============================================================================
// 1. Decision 1 PRD-313 Question Schema, Threshold Parsing & Fail-Open Defaults
// =============================================================================

test('buildExploreDecisionQuestions includes all 17 PRD-313 closed-set probes in single-pass schema', () => {
  const questions = buildExploreDecisionQuestions();
  const keys = Object.keys(questions);
  assert.equal(keys.length, 74, `Expected 74 total questions, got ${keys.length}`);

  const clarityQ = questions.parent_clarity_stage;
  assert.equal(clarityQ.type, 'choice');
  assert.deepEqual(
    Object.keys(clarityQ.criteria).sort(),
    ['blank_slate', 'partial_criteria', 'targeted_refinement', 'vague_anxiety']
  );

  const familyQ = questions.implied_family_context;
  assert.equal(familyQ.type, 'choice');
  assert.deepEqual(
    Object.keys(familyQ.criteria).sort(),
    ['domestic', 'international', 'unspecified']
  );

  const anxietyKeys = [
    'anxiety_cost_roi',
    'anxiety_nurturing_small_env',
    'anxiety_undecided_major',
    'anxiety_admission_pressure',
    'anxiety_prestige_vs_fit',
    'anxiety_safety_location',
  ];
  for (const k of anxietyKeys) {
    assert.equal(questions[k]?.type, 'noul', `Expected ${k} to be noul`);
  }

  assert.equal(questions.expresses_axis_indifference?.type, 'noul');
  assert.equal(questions.needs_concept_explanation?.type, 'noul');

  for (const axis of ALL_GUIDED_SPLIT_AXES) {
    const q = questions[`axis_relevance_${axis}`];
    assert.equal(q?.type, 'score', `Expected axis_relevance_${axis} to be score`);
    if (q && q.type === 'score') {
      assert.equal(q.criteria.length, 5, `Expected 0..4 rubric (5 levels) for axis_relevance_${axis}`);
    }
  }
});

test('buildExploreDecisionInputText injects ACTIVE_SPLIT_AXIS and SKIPPED_AXES when provided', () => {
  const inputText = buildExploreDecisionInputText({
    latestMessage: '地区无所谓，换个角度问吧',
    surface: 'home',
    currentCriteria: { maxCoa: 50000 },
    activeSplitAxis: 'region',
    skippedAxes: ['ranking_tier', 'major_cluster'],
  });
  assert.match(inputText, /ACTIVE_SPLIT_AXIS: region/);
  assert.match(inputText, /SKIPPED_AXES: ranking_tier, major_cluster/);
  assert.match(inputText, /LATEST_USER_MESSAGE:\n地区无所谓，换个角度问吧/);
});

test('parseExploreDecisionAnswers enforces PRD-313 thresholds and never mutates patch from qualitative anxieties', () => {
  const answers: Record<string, DecisionAnswer> = {
    turn_intent: { type: 'choice', choice: 'general_admissions_chat', confidence: 0.91 },
    parent_clarity_stage: { type: 'choice', choice: 'vague_anxiety', confidence: 0.84 },
    implied_family_context: { type: 'choice', choice: 'domestic', confidence: 0.82 },
    anxiety_nurturing_small_env: { type: 'noul', noul: 0.89, confidence: 0.89 },
    anxiety_cost_roi: { type: 'noul', noul: 0.74, confidence: 0.74 },
    anxiety_undecided_major: { type: 'noul', noul: 0.69, confidence: 0.69 }, // below 0.70 threshold
    expresses_axis_indifference: { type: 'noul', noul: 0.72, confidence: 0.72 },
    needs_concept_explanation: { type: 'noul', noul: 0.20, confidence: 0.80 },
    axis_relevance_budget: { type: 'score', score: 3.2, confidence: 0.85 },
    axis_relevance_school_type: { type: 'score', score: 4.0, confidence: 0.92 },
    axis_relevance_region: { type: 'score', score: 0.5, confidence: 0.80 },
  };

  const parsed = parseExploreDecisionAnswers(answers, MOCK_TELEMETRY);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.parentClarityStage, 'vague_anxiety');
  assert.equal(parsed.impliedFamilyContext, 'domestic');
  assert.deepEqual(parsed.qualitativeAnxieties, ['nurturing_small_env', 'cost_roi']);
  assert.equal(parsed.expressesAxisIndifference, true);
  assert.equal(parsed.needsConceptExplanation, false);
  assert.equal(parsed.axisRelevanceScores?.school_type, 4.0);
  assert.equal(parsed.axisRelevanceScores?.budget, 3.2);
  assert.equal(parsed.axisRelevanceScores?.region, 0.5);
  assert.deepEqual(parsed.patch, {}, 'Qualitative anxieties must NEVER mutate criteria patch');
  assert.deepEqual(parsed.clearFields, []);
});

test('parseExploreDecisionAnswers drops below-threshold clarity/family signals and locks patch on needs_concept_explanation', () => {
  const belowThresholdAnswers: Record<string, DecisionAnswer> = {
    turn_intent: { type: 'choice', choice: 'filter_mutate', confidence: 0.90 },
    parent_clarity_stage: {
      type: 'choice',
      choice: 'blank_slate',
      confidence: DECISION_NLU_THRESHOLDS.parentClarityStage - 0.01,
    },
    implied_family_context: {
      type: 'choice',
      choice: 'domestic',
      confidence: DECISION_NLU_THRESHOLDS.impliedFamilyContext - 0.01,
    },
    needs_concept_explanation: {
      type: 'noul',
      noul: DECISION_NLU_THRESHOLDS.conceptExplanation,
      confidence: 0.9,
    },
    // Even if facet questions fired, needs_concept_explanation MUST lock patch = {} and clearFields = []
    control: { type: 'choice', choice: 'PRIVATE_NONPROFIT', confidence: 0.95 },
    clear_location: { type: 'noul', noul: 0.95, confidence: 0.95 },
  };

  const parsed = parseExploreDecisionAnswers(belowThresholdAnswers, MOCK_TELEMETRY);
  assert.equal(parsed.parentClarityStage, null);
  assert.equal(parsed.impliedFamilyContext, 'unspecified');
  assert.equal(parsed.needsConceptExplanation, true);
  assert.deepEqual(parsed.patch, {});
  assert.deepEqual(parsed.clearFields, []);
});

test('runExploreDecisionNlu fails open with safe PRD-313 defaults when GEMINI_API_KEY is empty', async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = '';
  try {
    const res = await runExploreDecisionNlu({
      latestMessage: '第一次看美本完全没头绪',
      surface: 'home',
      language: 'zh',
    });
    assert.equal(res.ok, false);
    assert.equal(res.parentClarityStage, null);
    assert.equal(res.impliedFamilyContext, 'unspecified');
    assert.deepEqual(res.qualitativeAnxieties, []);
    assert.equal(res.expressesAxisIndifference, false);
    assert.equal(res.needsConceptExplanation, false);
    assert.deepEqual(res.axisRelevanceScores, {});
    assert.deepEqual(res.patch, {});
  } finally {
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevKey;
  }
});

// =============================================================================
// 2. 7-Axis Scoring, <10% / >90% / 0 Exclusion & Locale / Family Context Rules
// =============================================================================

test('computeSplitBalance enforces <10%, >90%, and count===0 exclusion and peaks at 50/50', () => {
  assert.equal(computeSplitBalance(0, 500, 1000), 0);
  assert.equal(computeSplitBalance(500, 0, 1000), 0);
  assert.equal(computeSplitBalance(99, 901, 1000), 0, '<10% and >90% must be excluded');
  assert.equal(computeSplitBalance(95, 500, 1000), 0, '<10% branch A must be excluded');
  assert.equal(computeSplitBalance(500, 910, 1000), 0, '>90% branch B must be excluded');
  assert.equal(computeSplitBalance(500, 500, 1000), 1.0, '50/50 split should peak at 1.0');
  const bal3070 = computeSplitBalance(300, 700, 1000);
  assert.ok(bal3070 > 0.5 && bal3070 < 1.0, `Expected 30/70 balance in (0.5, 1.0), got ${bal3070}`);
});

test('computeDecision1ContextBoost maps 0..4 into [0.8, 1.8] and fails open to 1.0', () => {
  assert.equal(computeDecision1ContextBoost('budget', null), 1.0);
  assert.equal(computeDecision1ContextBoost('budget', {}), 1.0);
  assert.equal(computeDecision1ContextBoost('budget', { budget: 0 }), 0.8);
  assert.equal(computeDecision1ContextBoost('budget', { budget: 2 }), 1.3);
  assert.equal(computeDecision1ContextBoost('budget', { budget: 4 }), 1.8);
  assert.equal(computeDecision1ContextBoost('budget', { budget: 99 }), 1.8);
  assert.equal(computeDecision1ContextBoost('budget', { budget: -3 }), 0.8);
});

test('scoreAndSelectNextSplitAxis applies SplitBalance × LocaleBaseWeight × Decision1ContextBoost and excludes active/skipped/skewed axes', () => {
  const stats = makeBalancedStats(1000, {
    // Skew region to 5% / 95% -> must be excluded
    region: { eastWest: 50, midwestSouth: 950 },
  });

  // 1. Default CN international baseline prefers budget (COA)
  const zhSelection = scoreAndSelectNextSplitAxis({
    criteria: {},
    stats,
    language: 'zh',
  });
  assert.equal(zhSelection.effectiveAidPerspective, 'international');
  assert.equal(zhSelection.selected?.axis, 'budget');
  assert.ok(
    zhSelection.selected?.branches[0].actionPatch.maxCoa === 50000,
    'CN international budget split should default to COA'
  );
  assert.ok(
    !zhSelection.candidates.some((c) => c.axis === 'region'),
    'Skewed 5%/95% region axis must be excluded'
  );

  // 2. Decision 1 context boost on school_type (score=4.0 -> 1.8x) overtakes budget (score=0.5 -> 0.925x)
  const boostedSelection = scoreAndSelectNextSplitAxis({
    criteria: {},
    stats,
    language: 'zh',
    axisRelevanceScores: {
      school_type: 4.0,
      budget: 0.5,
      financial_aid: 1.0,
    },
  });
  assert.equal(boostedSelection.selected?.axis, 'school_type');
  assert.equal(boostedSelection.selected?.contextBoost, 1.8);
  const expectedScore = Number(
    (
      boostedSelection.selected!.splitBalance *
      boostedSelection.selected!.localeBaseWeight *
      boostedSelection.selected!.contextBoost
    ).toFixed(4)
  );
  assert.equal(boostedSelection.selected?.score, expectedScore);

  // 3. Skipping budget + having school_type already active excludes both
  const filteredSelection = scoreAndSelectNextSplitAxis({
    criteria: { control: 'PRIVATE_NONPROFIT' },
    stats,
    skippedAxes: ['budget'],
    language: 'zh',
  });
  assert.ok(filteredSelection.activeAxes.includes('school_type'));
  assert.ok(!filteredSelection.candidates.some((c) => c.axis === 'budget'));
  assert.ok(!filteredSelection.candidates.some((c) => c.axis === 'school_type'));
});

test('CN vs EN locale weights and implied_family_context override work cleanly without overriding explicit aidPerspective', () => {
  // Locale weights differ between international (CN default) and domestic (EN default)
  assert.ok(
    computeLocaleBaseWeight('financial_aid', 'zh', 'international') >
      computeLocaleBaseWeight('financial_aid', 'en', 'domestic')
  );
  assert.ok(
    computeLocaleBaseWeight('school_type', 'en', 'domestic') >
      computeLocaleBaseWeight('school_type', 'zh', 'international')
  );
  assert.ok(
    computeLocaleBaseWeight('region', 'en', 'domestic') >
      computeLocaleBaseWeight('region', 'zh', 'international')
  );

  // implied_family_context='domestic' overrides CN default -> switches budget split to Net Price
  assert.equal(resolveEffectiveAidPerspective({}, 'zh', 'domestic'), 'domestic');
  assert.equal(resolveEffectiveAidPerspective({}, 'en', 'international'), 'international');
  // Explicit criteria.aidPerspective MUST NOT be overridden by impliedFamilyContext
  assert.equal(
    resolveEffectiveAidPerspective({ aidPerspective: 'international' }, 'en', 'domestic'),
    'international'
  );

  const stats = makeBalancedStats(1000);
  const zhDomesticBudget = buildAxisBranches('budget', stats, 'domestic', 'zh', true);
  assert.ok(zhDomesticBudget, 'Expected valid domestic net-price branches');
  assert.equal(zhDomesticBudget![0].actionPatch.maxNetPrice, 25000);
  assert.equal(zhDomesticBudget![0].actionPatch.aidPerspective, 'domestic');
});

test('detectActiveAxes accurately identifies all 7 axes from criteria', () => {
  const fullCriteria: ExtractedExploreCriteria = {
    maxCoa: 50000,
    control: 'PUBLIC',
    gradRateMin: 0.8,
    cip: '11',
    aidPolicies: ['intl_need_aid'],
    rankMax: 50,
    regions: ['NORTHEAST'],
  };
  assert.deepEqual(detectActiveAxes(fullCriteria).sort(), [...ALL_GUIDED_SPLIT_AXES].sort());
});

// =============================================================================
// 3. Action Pills, Escape-Hatch Explain/Skip, Anxiety Bridge & Convergence
// =============================================================================

test('buildGuidedActionPills emits 2 split + 1 skip + conditional 4th explain pill ONLY on concept-barrier axes', () => {
  const stats = makeBalancedStats(1000);

  // Concept-barrier axis ('budget') -> 4 pills (2 split + 1 skip + 1 explain)
  const budgetSelection = scoreAndSelectNextSplitAxis({
    criteria: {},
    stats,
    language: 'zh',
    axisRelevanceScores: { budget: 4 },
  });
  assert.equal(budgetSelection.selected?.axis, 'budget');
  assert.ok(CONCEPT_BARRIER_AXES.has('budget'));

  const budgetPills = buildGuidedActionPills({
    criteria: {},
    stats,
    matchCount: 1000,
    surface: 'home',
    language: 'zh',
    effectiveSplitTurns: 0,
    selectedAxis: budgetSelection.selected,
  });
  assert.equal(budgetPills.length, 4);
  assert.deepEqual(
    budgetPills.map((p) => p.kind),
    ['split', 'split', 'skip', 'explain']
  );
  assert.equal(budgetPills[2].skipAxis, 'budget');
  assert.equal(budgetPills[3].explainAxis, 'budget');
  assert.ok((budgetPills[0].count ?? 0) > 0 && (budgetPills[1].count ?? 0) > 0);

  // Non-concept-barrier axis ('region') -> 3 pills (2 split + 1 skip, NO explain pill)
  const regionSelection = scoreAndSelectNextSplitAxis({
    criteria: {},
    stats,
    language: 'en',
    axisRelevanceScores: { region: 4, budget: 0, school_type: 0, selectivity_outcomes: 0, major_cluster: 0, financial_aid: 0, ranking_tier: 0 },
  });
  assert.equal(regionSelection.selected?.axis, 'region');
  const regionPills = buildGuidedActionPills({
    criteria: {},
    stats,
    matchCount: 1000,
    surface: 'home',
    language: 'en',
    effectiveSplitTurns: 0,
    selectedAxis: regionSelection.selected,
  });
  assert.equal(regionPills.length, 3);
  assert.deepEqual(
    regionPills.map((p) => p.kind),
    ['split', 'split', 'skip']
  );
});

test('buildGuidedActionPills in explain mode preserves the 2 original split pills + 1 skip pill', () => {
  const stats = makeBalancedStats(1000);
  const pills = buildGuidedActionPills({
    criteria: {},
    stats,
    matchCount: 1000,
    surface: 'home',
    language: 'zh',
    effectiveSplitTurns: 0,
    explainAxis: 'school_type',
  });
  assert.equal(pills.length, 3);
  assert.deepEqual(
    pills.map((p) => p.kind),
    ['split', 'split', 'skip']
  );
  assert.equal(pills[0].axis, 'school_type');
  assert.equal(pills[1].axis, 'school_type');
  assert.equal(pills[2].skipAxis, 'school_type');
});

test('buildGuidedActionPills produces proxy_split pills for qualitative anxieties with counts > 0', () => {
  const stats = makeBalancedStats(1000);

  const nurturingPills = buildGuidedActionPills({
    criteria: {},
    stats,
    matchCount: 1000,
    surface: 'home',
    language: 'zh',
    effectiveSplitTurns: 0,
    primaryAnxiety: 'nurturing_small_env',
    hasExplicitFilterMutation: false,
  });
  assert.equal(nurturingPills.length, 3);
  assert.deepEqual(
    nurturingPills.map((p) => p.kind),
    ['proxy_split', 'proxy_split', 'skip']
  );
  assert.equal(nurturingPills[0].count, stats.proxies.smallPrivateOrLac);
  assert.equal(nurturingPills[1].count, stats.proxies.highRetention90);

  const roiPills = buildGuidedActionPills({
    criteria: {},
    stats,
    matchCount: 1000,
    surface: 'home',
    language: 'zh',
    effectiveSplitTurns: 0,
    primaryAnxiety: 'cost_roi',
    hasExplicitFilterMutation: false,
  });
  assert.equal(roiPills.length, 3);
  assert.equal(roiPills[0].kind, 'proxy_split');
  assert.equal(roiPills[0].count, stats.proxies.highGrad85Budget60k);
  assert.equal(roiPills[1].kind, 'proxy_split');
  assert.equal(roiPills[1].count, stats.proxies.generousAid);
});

test('determineGuidanceStage & buildGuidedActionPills enforce PRD-313 convergence rules on / vs /explore', () => {
  // Home converges at <=50 schools OR >=3 effective splits
  assert.equal(
    determineGuidanceStage({ surface: 'home', matchCount: 51, effectiveSplitTurns: 1, hasValidSplitAxis: true }),
    'exploring'
  );
  assert.equal(
    determineGuidanceStage({ surface: 'home', matchCount: 50, effectiveSplitTurns: 1, hasValidSplitAxis: true }),
    'converged'
  );
  assert.equal(
    determineGuidanceStage({ surface: 'home', matchCount: 240, effectiveSplitTurns: 3, hasValidSplitAxis: true }),
    'converged'
  );

  // Explore continues splitting at >30, switches to compare at <=30
  assert.equal(
    determineGuidanceStage({ surface: 'explore', matchCount: 31, effectiveSplitTurns: 3, hasValidSplitAxis: true }),
    'exploring'
  );
  assert.equal(
    determineGuidanceStage({ surface: 'explore', matchCount: 30, effectiveSplitTurns: 1, hasValidSplitAxis: true }),
    'compare'
  );

  // Zero match on either surface
  assert.equal(
    determineGuidanceStage({ surface: 'home', matchCount: 0, effectiveSplitTurns: 2, hasValidSplitAxis: false }),
    'zero_match'
  );
  assert.equal(
    determineGuidanceStage({ surface: 'explore', matchCount: 0, effectiveSplitTurns: 2, hasValidSplitAxis: false }),
    'zero_match'
  );

  const stats = makeBalancedStats(45);
  const selected = scoreAndSelectNextSplitAxis({ criteria: {}, stats, language: 'zh' }).selected;

  // Home converged (45 schools > 15): at most 2 pills (1 optional refine + 1 navigateToExplore action)
  const homeConvergedPills = buildGuidedActionPills({
    criteria: {},
    stats,
    matchCount: 45,
    surface: 'home',
    language: 'zh',
    effectiveSplitTurns: 2,
    selectedAxis: selected,
  });
  assert.ok(homeConvergedPills.length <= 2);
  assert.ok(homeConvergedPills.some((p) => p.kind === 'action' && p.navigateToExplore === true));

  // Explore compare (24 schools <= 30): compare/sort/explain pills without forced splitting
  const exploreComparePills = buildGuidedActionPills({
    criteria: {},
    stats: makeBalancedStats(24),
    matchCount: 24,
    surface: 'explore',
    language: 'zh',
    effectiveSplitTurns: 2,
    selectedAxis: selected,
  });
  assert.ok(exploreComparePills.every((p) => p.kind === 'action' || p.kind === 'explain'));
  assert.ok(exploreComparePills.some((p) => p.actionPatch?.sort === 'grad_desc'));
});

test('plain-language explanations and deterministic replies never leak raw IPEDS/NCES/CIP jargon', () => {
  for (const axis of ALL_GUIDED_SPLIT_AXES) {
    for (const lang of ['zh', 'zht', 'en'] as const) {
      const explanation = buildAxisConceptExplanation(axis, lang);
      assert.ok(explanation.length > 20);
      assert.ok(!/\b(IPEDS|NCES|CIP)\b/i.test(explanation), `Jargon leaked in ${axis}/${lang}: ${explanation}`);
    }
  }

  const roiReply = buildDeterministicGuidedSplitReply({
    language: 'zh',
    matchCount: 1200,
    surface: 'home',
    guidanceStage: 'exploring',
    primaryAnxiety: 'cost_roi',
  });
  assert.match(roiReply, /暂未收录/);
  assert.ok(!/\b(IPEDS|NCES|CIP)\b/i.test(roiReply));
});

test('fail-open heuristics detect soft anxiety, skip indifference, and concept questions', () => {
  assert.ok(inferAnxietyHeuristically('孩子内向怕大校没人管').includes('nurturing_small_env'));
  assert.ok(inferAnxietyHeuristically('担心花 200 万值不值，毕业好找工作吗').includes('cost_roi'));
  assert.ok(inferAnxietyHeuristically('孩子还没定专业怕转专业难').includes('undecided_major'));
  assert.ok(inferAnxietyHeuristically('怕太卷不想盲目冲刺').includes('admission_pressure'));
  assert.equal(inferIndifferenceHeuristically('地区无所谓，换个角度挑'), true);
  assert.equal(inferIndifferenceHeuristically('Skip this for now'), true);
  assert.equal(inferConceptExplanationHeuristically('这俩区别大吗？'), true);
  assert.equal(inferConceptExplanationHeuristically("What's the difference?"), true);
});

// =============================================================================
// 4. End-to-End handleDiscoveryChat Guided Discovery Integration Tests
// =============================================================================

function makePreviewStubForCriteria(
  resolver: (criteria: ExtractedExploreCriteria) => number
): (c: ExtractedExploreCriteria) => Promise<DiscoveryPreviewResponse> {
  return async (criteria) => ({
    matchCount: resolver(criteria),
    sampleSchools: [
      {
        universityId: 'u-sample-1',
        nameEn: 'Sample University',
        nameZh: '示例大学',
        state: 'MA',
        controlType: 'PRIVATE_NONPROFIT',
        rankingUsNews: 30,
        acceptanceRate: 0.28,
        estimatedOutOfStateCoa: 52000,
      },
    ],
  });
}

function makeDecisionStub(overrides: Partial<ExploreDecisionResult>): ExploreDecisionResult {
  return {
    ok: true,
    turnIntent: 'general_admissions_chat',
    turnIntentConfidence: 0.92,
    isPromptInjection: false,
    promptInjectionProb: 0.01,
    asksUnavailableOutcomes: false,
    asksUnavailableOutcomesProb: 0.02,
    hasOpenEndedQuestion: false,
    hasOpenEndedQuestionProb: 0.05,
    mentionsSpecificSchoolName: false,
    mentionsSpecificSchoolNameProb: 0.01,
    patch: {},
    clearFields: [],
    terminologyTopics: [],
    parentClarityStage: 'blank_slate',
    parentClarityStageConfidence: 0.9,
    impliedFamilyContext: 'unspecified',
    impliedFamilyContextConfidence: 0.3,
    qualitativeAnxieties: [],
    qualitativeAnxietyScores: {},
    expressesAxisIndifference: false,
    expressesAxisIndifferenceProb: 0.02,
    needsConceptExplanation: false,
    needsConceptExplanationProb: 0.02,
    axisRelevanceScores: {},
    telemetry: MOCK_TELEMETRY,
    rawAnswers: null,
    ...overrides,
  };
}

test('handleDiscoveryChat escape-hatch: skip adds axis to skippedAxes and never repeats it; explain locks criteria and preserves 2 split + 1 skip pills', async () => {
  let llmCalled = false;
  let decisionCalled = false;
  const stats = makeBalancedStats(1000);

  // 1) Click explain on budget
  const explainRes = await handleDiscoveryChat(
    {
      messages: [{ role: 'user', content: '总费用和净费用区别大吗？' }],
      currentCriteria: {},
      surface: 'home',
      language: 'zh',
      activeSplitAxis: 'budget',
      skippedAxes: [],
      effectiveSplitTurns: 0,
      pillAction: { kind: 'explain', axis: 'budget', explainAxis: 'budget' },
    },
    makePreviewStubForCriteria(() => 1000),
    { totalUniversities: 2487 },
    [],
    {
      splitStatsFn: async () => stats,
      decisionNluFn: async () => {
        decisionCalled = true;
        return makeDecisionStub({});
      },
      llmCallFn: async () => {
        llmCalled = true;
        return null;
      },
    }
  );

  assert.equal(llmCalled, false, 'Explain pill must not call generative LLM');
  assert.equal(decisionCalled, false, 'Explain pill must not call Decision 1 NLU');
  assert.deepEqual(explainRes.extractedCriteria, {}, 'Explain must keep criteria unchanged');
  assert.equal(explainRes.activeSplitAxis, 'budget');
  assert.equal(explainRes.effectiveSplitTurns, 0);
  assert.equal(explainRes.actionPills?.length, 3);
  assert.deepEqual(
    explainRes.actionPills?.map((p) => p.kind),
    ['split', 'split', 'skip']
  );
  assert.equal(explainRes.actionPills?.[0].axis, 'budget');
  assert.equal(explainRes.actionPills?.[1].axis, 'budget');
  assert.equal(explainRes.actionPills?.[2].skipAxis, 'budget');
  assert.ok(!/\b(IPEDS|NCES|CIP)\b/i.test(explainRes.reply));

  // 2) Click skip on budget -> budget added to skippedAxes and next split moves away from budget
  const skipRes = await handleDiscoveryChat(
    {
      messages: [{ role: 'user', content: '先不限这个，换个角度挑' }],
      currentCriteria: {},
      surface: 'home',
      language: 'zh',
      activeSplitAxis: 'budget',
      skippedAxes: [],
      effectiveSplitTurns: 0,
      pillAction: { kind: 'skip', axis: 'budget', skipAxis: 'budget' },
    },
    makePreviewStubForCriteria(() => 1000),
    { totalUniversities: 2487 },
    [],
    {
      splitStatsFn: async () => stats,
      decisionNluFn: async () => {
        decisionCalled = true;
        return makeDecisionStub({});
      },
      llmCallFn: async () => {
        llmCalled = true;
        return null;
      },
    }
  );

  assert.equal(llmCalled, false);
  assert.equal(decisionCalled, false);
  assert.deepEqual(skipRes.extractedCriteria, {}, 'Skip must keep criteria unchanged');
  assert.ok(skipRes.skippedAxes?.includes('budget'));
  assert.notEqual(skipRes.activeSplitAxis, 'budget', 'Skipped axis must never repeat');
  assert.ok(
    skipRes.actionPills?.every((p) => p.axis !== 'budget'),
    'No split pill on skipped budget axis'
  );
});

test('handleDiscoveryChat qualitative anxiety bridge emits proxy_split pills with counts and does NOT auto-mutate criteria', async () => {
  const stats = makeBalancedStats(1200);

  // Case A: "孩子内向怕没人管"
  const introvertRes = await handleDiscoveryChat(
    {
      messages: [{ role: 'user', content: '孩子内向怕没人管，怎么选美国大学？' }],
      currentCriteria: {},
      surface: 'home',
      language: 'zh',
    },
    makePreviewStubForCriteria(() => 1200),
    { totalUniversities: 2487 },
    [],
    {
      splitStatsFn: async () => stats,
      decisionNluFn: async () =>
        makeDecisionStub({
          turnIntent: 'general_admissions_chat',
          parentClarityStage: 'vague_anxiety',
          qualitativeAnxieties: ['nurturing_small_env'],
          qualitativeAnxietyScores: { nurturing_small_env: 0.94 },
        }),
      llmCallFn: async () => null,
    }
  );

  assert.deepEqual(
    introvertRes.extractedCriteria,
    {},
    'Soft anxiety input must NEVER auto-mutate criteria'
  );
  assert.equal(
    introvertRes.actionPills?.filter((p) => p.kind === 'proxy_split').length,
    2
  );
  assert.equal(introvertRes.actionPills?.[0].count, stats.proxies.smallPrivateOrLac);
  assert.equal(introvertRes.actionPills?.[1].count, stats.proxies.highRetention90);

  // Case B: "担心花 200 万值不值"
  const roiRes = await handleDiscoveryChat(
    {
      messages: [{ role: 'user', content: '担心花 200 万值不值，毕业好不好找工作？' }],
      currentCriteria: {},
      surface: 'home',
      language: 'zh',
    },
    makePreviewStubForCriteria(() => 1200),
    { totalUniversities: 2487 },
    [],
    {
      splitStatsFn: async () => stats,
      decisionNluFn: async () =>
        makeDecisionStub({
          turnIntent: 'general_admissions_chat',
          asksUnavailableOutcomes: true,
          asksUnavailableOutcomesProb: 0.91,
          parentClarityStage: 'vague_anxiety',
          qualitativeAnxieties: ['cost_roi'],
          qualitativeAnxietyScores: { cost_roi: 0.95 },
        }),
      llmCallFn: async () => null,
    }
  );

  assert.deepEqual(
    roiRes.extractedCriteria,
    {},
    'Cost ROI anxiety must NOT auto-mutate criteria before user clicks a pill'
  );
  assert.equal(
    roiRes.actionPills?.filter((p) => p.kind === 'proxy_split').length,
    2
  );
  assert.equal(roiRes.actionPills?.[0].count, stats.proxies.highGrad85Budget60k);
  assert.equal(roiRes.actionPills?.[1].count, stats.proxies.generousAid);
});

test('handleDiscoveryChat deterministic pillAction applies exact actionPatch without LLM guesswork and matches previewed count', async () => {
  let llmCalled = false;
  let decisionCalled = false;
  const initialStats = makeBalancedStats(1000);
  const expectedCount = initialStats.budget.coaLe50k; // 480

  const res = await handleDiscoveryChat(
    {
      messages: [{ role: 'user', content: '每年总费用控在 5 万美元内' }],
      currentCriteria: {},
      previousMatchCount: 1000,
      surface: 'home',
      language: 'zh',
      effectiveSplitTurns: 0,
      pillAction: {
        id: 'split-budget-coa-50k',
        kind: 'split',
        axis: 'budget',
        actionPatch: { maxCoa: 50000 },
      },
    },
    makePreviewStubForCriteria((c) => (c.maxCoa === 50000 ? expectedCount : 1000)),
    { totalUniversities: 2487 },
    [],
    {
      splitStatsFn: async (c) => makeBalancedStats(c.maxCoa === 50000 ? expectedCount : 1000),
      decisionNluFn: async () => {
        decisionCalled = true;
        return makeDecisionStub({});
      },
      llmCallFn: async () => {
        llmCalled = true;
        return null;
      },
    }
  );

  assert.equal(llmCalled, false, 'Deterministic pill click must skip generative LLM');
  assert.equal(decisionCalled, false, 'Deterministic pill click must skip Decision 1 NLU');
  assert.equal(res.model, 'guided-tree-deterministic');
  assert.equal(res.extractedCriteria.maxCoa, 50000);
  assert.equal(res.matchCount, expectedCount, 'Match count must equal previewed pill count exactly');
  assert.equal(res.effectiveSplitTurns, 1);
  assert.notEqual(res.activeSplitAxis, 'budget', 'Next split must advance past already-active budget axis');
});

test('handleDiscoveryChat convergence rules on / (<=50 or >=3 turns) vs /explore (>30 split, <=30 compare)', async () => {
  // 1) Home with 42 matches -> converged
  const homeSmall = await handleDiscoveryChat(
    {
      messages: [{ role: 'user', content: '优先看全美前 50 名校' }],
      currentCriteria: { maxCoa: 60000 },
      surface: 'home',
      language: 'zh',
      effectiveSplitTurns: 1,
      pillAction: { kind: 'split', axis: 'ranking_tier', actionPatch: { rankMax: 50 } },
    },
    makePreviewStubForCriteria(() => 42),
    { totalUniversities: 2487 },
    [],
    { splitStatsFn: async () => makeBalancedStats(42) }
  );
  assert.equal(homeSmall.guidanceStage, 'converged');
  assert.equal(homeSmall.readyToExplore, true);
  assert.ok(homeSmall.actionPills?.some((p) => p.navigateToExplore === true));

  // 2) Home with 180 matches after 3rd effective split -> converged
  const home3Turns = await handleDiscoveryChat(
    {
      messages: [{ role: 'user', content: '美东 / 美西沿海大区' }],
      currentCriteria: { maxCoa: 60000, control: 'PUBLIC' },
      surface: 'home',
      language: 'zh',
      effectiveSplitTurns: 2,
      pillAction: { kind: 'split', axis: 'region', actionPatch: { regions: ['NORTHEAST', 'WEST'] } },
    },
    makePreviewStubForCriteria(() => 180),
    { totalUniversities: 2487 },
    [],
    { splitStatsFn: async () => makeBalancedStats(180) }
  );
  assert.equal(home3Turns.effectiveSplitTurns, 3);
  assert.equal(home3Turns.guidanceStage, 'converged');
  assert.equal(home3Turns.readyToExplore, true);

  // 3) Explore with 65 matches (>30) -> continues splitting ('exploring')
  const exploreLarge = await handleDiscoveryChat(
    {
      messages: [{ role: 'user', content: '美东 / 美西沿海大区' }],
      currentCriteria: { maxCoa: 60000 },
      surface: 'explore',
      language: 'zh',
      effectiveSplitTurns: 3,
      pillAction: { kind: 'split', axis: 'region', actionPatch: { regions: ['NORTHEAST', 'WEST'] } },
    },
    makePreviewStubForCriteria(() => 65),
    { totalUniversities: 2487 },
    [],
    { splitStatsFn: async () => makeBalancedStats(65) }
  );
  assert.equal(exploreLarge.guidanceStage, 'exploring');
  assert.ok(exploreLarge.actionPills?.some((p) => p.kind === 'split'));

  // 4) Explore with 22 matches (<=30) -> switches to compare mode
  const exploreCompare = await handleDiscoveryChat(
    {
      messages: [{ role: 'user', content: '优先看全美前 50 名校' }],
      currentCriteria: { maxCoa: 60000, regions: ['NORTHEAST', 'WEST'] },
      surface: 'explore',
      language: 'zh',
      effectiveSplitTurns: 2,
      pillAction: { kind: 'split', axis: 'ranking_tier', actionPatch: { rankMax: 50 } },
    },
    makePreviewStubForCriteria(() => 22),
    { totalUniversities: 2487 },
    [],
    { splitStatsFn: async () => makeBalancedStats(22) }
  );
  assert.equal(exploreCompare.guidanceStage, 'compare');
  assert.ok(exploreCompare.actionPills?.every((p) => p.kind === 'action' || p.kind === 'explain'));
});

test('handleDiscoveryChat full fail-open resilience when GEMINI_API_KEY is empty and LLM is unavailable', async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = '';
  const stats = makeBalancedStats(2487);

  try {
    // Blank slate cold start with no Decision 1 and no LLM
    const coldRes = await handleDiscoveryChat(
      {
        messages: [{ role: 'user', content: '我第一次看美本选校完全没头绪，你直接问我第一个最关键的问题吧' }],
        currentCriteria: {},
        surface: 'home',
        language: 'zh',
      },
      makePreviewStubForCriteria(() => 2487),
      { totalUniversities: 2487 },
      [],
      {
        splitStatsFn: async () => stats,
        llmCallFn: async () => null,
      }
    );

    assert.equal(coldRes.mode, 'guided');
    assert.deepEqual(coldRes.extractedCriteria, {});
    assert.equal(coldRes.guidanceStage, 'exploring');
    assert.ok((coldRes.actionPills?.length ?? 0) >= 3);
    assert.equal(coldRes.actionPills?.filter((p) => p.kind === 'split').length, 2);
    assert.ok(coldRes.actionPills?.some((p) => p.kind === 'skip'));
    assert.ok(!/\b(IPEDS|NCES|CIP)\b/i.test(coldRes.reply));

    // Heuristic anxiety fallback with no Decision 1 and no LLM
    const anxietyRes = await handleDiscoveryChat(
      {
        messages: [{ role: 'user', content: '孩子比较内向，怕去大校没人管' }],
        currentCriteria: {},
        surface: 'home',
        language: 'zh',
      },
      makePreviewStubForCriteria(() => 2487),
      { totalUniversities: 2487 },
      [],
      {
        splitStatsFn: async () => stats,
        llmCallFn: async () => null,
      }
    );

    assert.equal(anxietyRes.mode, 'guided');
    assert.deepEqual(anxietyRes.extractedCriteria, {});
    assert.equal(anxietyRes.actionPills?.filter((p) => p.kind === 'proxy_split').length, 2);
  } finally {
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevKey;
  }
});
