/**
 * @intent: Deterministic PRD-002 copy guardrail preventing bare `IPEDS` jargon and outbound `https?://` links across guided discovery outputs and starter prompt tables.
 * @hard-gate: Must include reverse control assertions proving the detector fires on planted `"IPEDS"` and `"https://usnews.com"` strings, and must fail loudly if starter prompt blocks cannot be parsed.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import type {
  AidPerspective,
  DiscoveryChatSurface,
  DiscoveryGuidanceStage,
  ExtractedExploreCriteria,
  QualitativeAnxietyTag,
} from '../../src/types/explore.ts';
import {
  ALL_GUIDED_SPLIT_AXES,
  buildAxisBranches,
  buildAxisConceptExplanation,
  buildDeterministicGuidedSplitReply,
  buildGuidedActionPills,
  type GuidedChatLanguage,
  type GuidedSplitStats,
  type ScoredGuidedAxis,
} from '../../server/exploreGuidedTree.ts';

const LANGUAGES: readonly GuidedChatLanguage[] = ['zh', 'zht', 'en'];
const PERSPECTIVES: readonly AidPerspective[] = ['international', 'domestic'];
const SURFACES: readonly DiscoveryChatSurface[] = ['home', 'explore'];
const STAGES: readonly DiscoveryGuidanceStage[] = ['exploring', 'converged', 'compare', 'zero_match'];
const ANXIETIES: readonly QualitativeAnxietyTag[] = [
  'cost_roi',
  'nurturing_small_env',
  'undecided_major',
  'admission_pressure',
  'prestige_vs_fit',
  'safety_location',
];

const BARE_IPEDS_RE = /\bIPEDS\b/i;
const OUTBOUND_URL_RE = /https?:\/\/\S+/i;

interface CopyViolation {
  rule: 'bare_ipeds' | 'outbound_url';
  match: string;
}

function findPrd002CopyViolations(text: string): CopyViolation[] {
  const violations: CopyViolation[] = [];
  const ipedsMatch = text.match(BARE_IPEDS_RE);
  if (ipedsMatch) {
    violations.push({ rule: 'bare_ipeds', match: ipedsMatch[0] });
  }
  const urlMatch = text.match(OUTBOUND_URL_RE);
  if (urlMatch) {
    violations.push({ rule: 'outbound_url', match: urlMatch[0] });
  }
  return violations;
}

function assertCleanPrd002Copy(context: string, text: string): void {
  assert.ok(text.trim().length > 0, `Expected non-empty copy for ${context}`);
  const violations = findPrd002CopyViolations(text);
  assert.deepEqual(
    violations,
    [],
    `PRD-002 copy violation in ${context}: ${JSON.stringify(violations)} | text="${text}"`
  );
}

function makeBalancedStats(total = 1000): GuidedSplitStats {
  return {
    total,
    budget: {
      coaLe50k: 480,
      coaGt50k: 440,
      coaLe60k: 650,
      coaGt60k: 270,
      netPriceLe25k: 450,
      netPriceGt25k: 430,
      netPriceLe35k: 620,
      netPriceGt35k: 260,
    },
    schoolType: {
      publicControl: 460,
      privateControl: 540,
      smallCampus: 470,
      largeCampus: 530,
    },
    selectivityOutcomes: {
      selective: 280,
      accessible: 660,
      accessibleHighGrad: 340,
    },
    majorCluster: {
      topCips: [
        { code: '11', count: 520 },
        { code: '52', count: 490 },
        { code: '14', count: 410 },
        { code: '45', count: 460 },
      ],
    },
    financialAid: {
      intlNeedAid: 360,
      intlMeritAid: 410,
      intlAnyAid: 540,
      meetsFullNeed: 240,
      domNeedBlind: 420,
      noLoan: 180,
      meritAid: 640,
    },
    rankingTier: {
      top50: 150,
      top100: 260,
      ranked: 550,
      pragmaticHighGrad: 420,
    },
    region: {
      eastWest: 490,
      midwestSouth: 510,
      northeast: 270,
      west: 220,
      midwest: 250,
      south: 260,
    },
    proxies: {
      smallPrivateOrLac: 320,
      highRetention90: 240,
      highGrad85Budget60k: 180,
      generousAid: 460,
      accessibleHighGrad: 340,
      nationalResearch: 410,
      liberalArts: 210,
    },
  };
}

function extractConstArrayStrings(filePath: string, constName: string): string[] {
  const source = fs.readFileSync(filePath, 'utf8');
  const startPattern = new RegExp(`const\\s+${constName}[^=]*=\\s*\\[`);
  const startMatch = startPattern.exec(source);
  assert.ok(startMatch, `Could not locate ${constName} in ${filePath}`);

  const arrayStart = startMatch.index + startMatch[0].length - 1;
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  let arrayEnd = -1;

  for (let i = arrayStart; i < source.length; i += 1) {
    const ch = source[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (inSingle) {
      if (ch === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      if (ch === '"') inDouble = false;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      continue;
    }
    if (ch === '[') depth += 1;
    if (ch === ']') {
      depth -= 1;
      if (depth === 0) {
        arrayEnd = i + 1;
        break;
      }
    }
  }

  assert.ok(arrayEnd > arrayStart, `Could not find closing bracket for ${constName} in ${filePath}`);
  const block = source.slice(arrayStart, arrayEnd);

  const values: string[] = [];
  const fieldPattern = /\b(?:zh|zht|en)\s*:\s*(['"])((?:\\.|(?!\1).)*)\1/g;
  let m: RegExpExecArray | null;
  while ((m = fieldPattern.exec(block)) !== null) {
    values.push(m[2]);
  }
  return values;
}

test('reverse control assertions: PRD-002 copy validator catches planted IPEDS and outbound links', () => {
  const ipedsUpper = findPrd002CopyViolations('Data sourced from IPEDS 2024 institutional survey.');
  assert.equal(ipedsUpper.length, 1);
  assert.equal(ipedsUpper[0].rule, 'bare_ipeds');

  const ipedsLower = findPrd002CopyViolations('Check ipeds records for graduation rates.');
  assert.equal(ipedsLower.length, 1);
  assert.equal(ipedsLower[0].rule, 'bare_ipeds');

  const usnewsHttps = findPrd002CopyViolations('See full rankings at https://usnews.com/best-colleges');
  assert.equal(usnewsHttps.length, 1);
  assert.equal(usnewsHttps[0].rule, 'outbound_url');

  const httpLink = findPrd002CopyViolations('Visit http://example.edu/admissions for details.');
  assert.equal(httpLink.length, 1);
  assert.equal(httpLink[0].rule, 'outbound_url');

  const bothViolations = findPrd002CopyViolations('IPEDS table: https://usnews.com');
  assert.deepEqual(
    bothViolations.map((v) => v.rule),
    ['bare_ipeds', 'outbound_url']
  );

  assert.deepEqual(
    findPrd002CopyViolations('全美官方高校数据库收录 1,400+ 所认证本科高校，支持按预算和毕业率筛选。'),
    []
  );
  assert.deepEqual(
    findPrd002CopyViolations('Our official U.S. university catalog tracks verified tuition and graduation rates.'),
    []
  );
});

test('buildAxisConceptExplanation emits zero bare IPEDS tokens or outbound links across all 7 axes and 3 locales', () => {
  for (const language of LANGUAGES) {
    for (const axis of ALL_GUIDED_SPLIT_AXES) {
      const explanation = buildAxisConceptExplanation(axis, language);
      assertCleanPrd002Copy(`buildAxisConceptExplanation(${axis}, ${language})`, explanation);
    }
  }
});

test('buildGuidedActionPills emits zero bare IPEDS tokens or outbound links across all axes, anxieties, and stages', () => {
  const stats = makeBalancedStats(1000);
  const fullZeroMatchCriteria: ExtractedExploreCriteria = {
    maxCoa: 25000,
    aidPolicies: ['intl_need_blind'],
    rankMax: 20,
    regions: ['NORTHEAST'],
    acceptTiers: ['ultra'],
    control: 'PRIVATE_NONPROFIT',
    cip: '11',
  };
  const zeroMatchVariants: Array<{ name: string; criteria: ExtractedExploreCriteria }> = [
    { name: 'empty', criteria: {} },
    { name: 'full', criteria: fullZeroMatchCriteria },
    { name: 'region_selectivity_type_major', criteria: { regions: ['WEST'], acceptTiers: ['selective'], control: 'PUBLIC', cip: '52' } },
  ];

  for (const language of LANGUAGES) {
    for (const perspective of PERSPECTIVES) {
      for (const axis of ALL_GUIDED_SPLIT_AXES) {
        const branches = buildAxisBranches(axis, stats, perspective, language, false);
        assert.ok(branches, `Expected branches for ${axis} (${perspective}, ${language})`);

        const selectedAxis: ScoredGuidedAxis = {
          axis,
          score: 1.0,
          splitBalance: 0.9,
          localeBaseWeight: 1.0,
          contextBoost: 1.0,
          branches,
        };

        const exploringPills = buildGuidedActionPills({
          criteria: {},
          stats,
          matchCount: 500,
          surface: 'home',
          language,
          effectiveSplitTurns: 1,
          selectedAxis,
          impliedFamilyContext: perspective,
        });
        assert.ok(exploringPills.length >= 2);
        for (const pill of exploringPills) {
          assertCleanPrd002Copy(`pill:exploring:${axis}:${perspective}:${language}:${pill.id}`, pill.label);
        }

        const explainPills = buildGuidedActionPills({
          criteria: {},
          stats,
          matchCount: 500,
          surface: 'home',
          language,
          effectiveSplitTurns: 1,
          selectedAxis,
          explainAxis: axis,
          impliedFamilyContext: perspective,
        });
        for (const pill of explainPills) {
          assertCleanPrd002Copy(`pill:explain:${axis}:${perspective}:${language}:${pill.id}`, pill.label);
        }

        const convergedPills = buildGuidedActionPills({
          criteria: {},
          stats,
          matchCount: 32,
          surface: 'home',
          language,
          effectiveSplitTurns: 2,
          selectedAxis,
          impliedFamilyContext: perspective,
        });
        for (const pill of convergedPills) {
          assertCleanPrd002Copy(`pill:converged:${axis}:${perspective}:${language}:${pill.id}`, pill.label);
        }
      }

      const comparePills = buildGuidedActionPills({
        criteria: {},
        stats,
        matchCount: 18,
        surface: 'explore',
        language,
        effectiveSplitTurns: 2,
        impliedFamilyContext: perspective,
      });
      for (const pill of comparePills) {
        assertCleanPrd002Copy(`pill:compare:${perspective}:${language}:${pill.id}`, pill.label);
      }

      const fallbackPills = buildGuidedActionPills({
        criteria: {},
        stats,
        matchCount: 80,
        surface: 'explore',
        language,
        effectiveSplitTurns: 1,
        selectedAxis: null,
        impliedFamilyContext: perspective,
      });
      for (const pill of fallbackPills) {
        assertCleanPrd002Copy(`pill:fallback:${perspective}:${language}:${pill.id}`, pill.label);
      }
    }

    for (const anxiety of ANXIETIES) {
      const anxietyPills = buildGuidedActionPills({
        criteria: {},
        stats,
        matchCount: 600,
        surface: 'home',
        language,
        effectiveSplitTurns: 0,
        primaryAnxiety: anxiety,
        hasExplicitFilterMutation: false,
      });
      assert.ok(anxietyPills.length >= 2, `Expected proxy pills for ${anxiety} (${language})`);
      for (const pill of anxietyPills) {
        assertCleanPrd002Copy(`pill:anxiety:${anxiety}:${language}:${pill.id}`, pill.label);
      }
    }

    for (const variant of zeroMatchVariants) {
      const relaxPills = buildGuidedActionPills({
        criteria: variant.criteria,
        stats: null,
        matchCount: 0,
        surface: 'explore',
        language,
        effectiveSplitTurns: 1,
      });
      assert.ok(relaxPills.length >= 1);
      for (const pill of relaxPills) {
        assertCleanPrd002Copy(`pill:zero_match:${variant.name}:${language}:${pill.id}`, pill.label);
      }
    }
  }
});

test('buildDeterministicGuidedSplitReply emits zero bare IPEDS tokens or outbound links across all stages, axes, and anxieties', () => {
  const stats = makeBalancedStats(1000);

  for (const language of LANGUAGES) {
    for (const stage of STAGES) {
      for (const surface of SURFACES) {
        const matchCount = stage === 'zero_match' ? 0 : stage === 'compare' ? 18 : stage === 'converged' ? 35 : 420;
        const replyNoAxis = buildDeterministicGuidedSplitReply({
          language,
          matchCount,
          surface,
          guidanceStage: stage,
          selectedAxis: null,
        });
        assertCleanPrd002Copy(`reply:${stage}:${surface}:${language}:noAxis`, replyNoAxis);
      }
    }

    for (const perspective of PERSPECTIVES) {
      for (const axis of ALL_GUIDED_SPLIT_AXES) {
        const branches = buildAxisBranches(axis, stats, perspective, language, false);
        assert.ok(branches);
        const selectedAxis: ScoredGuidedAxis = {
          axis,
          score: 1.0,
          splitBalance: 0.9,
          localeBaseWeight: 1.0,
          contextBoost: 1.0,
          branches,
        };

        const exploringReply = buildDeterministicGuidedSplitReply({
          language,
          matchCount: 420,
          surface: 'home',
          guidanceStage: 'exploring',
          selectedAxis,
          effectiveAidPerspective: perspective,
        });
        assertCleanPrd002Copy(`reply:exploring:${axis}:${perspective}:${language}`, exploringReply);

        const skippedReply = buildDeterministicGuidedSplitReply({
          language,
          matchCount: 420,
          surface: 'home',
          guidanceStage: 'exploring',
          selectedAxis,
          skippedAxisJustNow: axis,
          effectiveAidPerspective: perspective,
        });
        assertCleanPrd002Copy(`reply:skipped:${axis}:${perspective}:${language}`, skippedReply);

        const explainReply = buildDeterministicGuidedSplitReply({
          language,
          matchCount: 420,
          surface: 'home',
          guidanceStage: 'exploring',
          selectedAxis,
          explainAxis: axis,
          effectiveAidPerspective: perspective,
        });
        assertCleanPrd002Copy(`reply:explain:${axis}:${perspective}:${language}`, explainReply);
      }
    }

    for (const anxiety of ANXIETIES) {
      const anxietyReply = buildDeterministicGuidedSplitReply({
        language,
        matchCount: 600,
        surface: 'home',
        guidanceStage: 'exploring',
        primaryAnxiety: anxiety,
      });
      assertCleanPrd002Copy(`reply:anxiety:${anxiety}:${language}`, anxietyReply);
    }
  }
});

test('frontend STARTER_TOPICS and STARTER_PROMPTS contain zero bare IPEDS tokens or outbound links', () => {
  const rootDir = process.cwd();
  const homePath = path.join(rootDir, 'src', 'pages', 'HomeDiscoveryPage.tsx');
  const assistantPath = path.join(rootDir, 'src', 'components', 'ExploreChatAssistant.tsx');

  const starterTopics = extractConstArrayStrings(homePath, 'STARTER_TOPICS');
  assert.ok(
    starterTopics.length >= 8,
    `Expected at least 8 localized strings in STARTER_TOPICS, found ${starterTopics.length}`
  );
  for (const [idx, text] of starterTopics.entries()) {
    assertCleanPrd002Copy(`HomeDiscoveryPage.STARTER_TOPICS[${idx}]`, text);
  }

  const starterPrompts = extractConstArrayStrings(assistantPath, 'STARTER_PROMPTS');
  assert.ok(
    starterPrompts.length >= 6,
    `Expected at least 6 localized strings in STARTER_PROMPTS, found ${starterPrompts.length}`
  );
  for (const [idx, text] of starterPrompts.entries()) {
    assertCleanPrd002Copy(`ExploreChatAssistant.STARTER_PROMPTS[${idx}]`, text);
  }
});
