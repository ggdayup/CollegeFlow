import assert from 'node:assert/strict';
import {
  assertSafeOutputPath,
  buildAliasDecisionQuestions,
  buildProposedAliasMap,
  classifyAliasSuggestion,
  deduplicateUnmatchedRecords,
  evaluateUnmatchedEntries,
  formatCandidateDescription,
  parseCliArgs,
  rankCandidateUniversities,
  type DeduplicatedUnmatchedEntry,
  type UniversityCandidateRecord,
} from '../../scripts/rankings/suggest-aliases.ts';
import type { DecisionCreateResult } from '../../server/decisionClient.ts';

const SAMPLE_UNIVERSITIES: UniversityCandidateRecord[] = [
  {
    id: 'u-umass-amherst',
    nameEn: 'University of Massachusetts-Amherst',
    scorecardUnitId: '166629',
    city: 'Amherst',
    state: 'MA',
  },
  {
    id: 'u-umass-boston',
    nameEn: 'University of Massachusetts-Boston',
    scorecardUnitId: '166638',
    city: 'Boston',
    state: 'MA',
  },
  {
    id: 'u-umass-lowell',
    nameEn: 'University of Massachusetts-Lowell',
    scorecardUnitId: '166513',
    city: 'Lowell',
    state: 'MA',
  },
  {
    id: 'u-amherst-college',
    nameEn: 'Amherst College',
    scorecardUnitId: '164465',
    city: 'Amherst',
    state: 'MA',
  },
  {
    id: 'u-rutgers-nb',
    nameEn: 'Rutgers University-New Brunswick',
    scorecardUnitId: '186380',
    city: 'New Brunswick',
    state: 'NJ',
  },
  {
    id: 'u-rutgers-newark',
    nameEn: 'Rutgers University-Newark',
    scorecardUnitId: '186399',
    city: 'Newark',
    state: 'NJ',
  },
  {
    id: 'u-rutgers-camden',
    nameEn: 'Rutgers University-Camden',
    scorecardUnitId: '186371',
    city: 'Camden',
    state: 'NJ',
  },
  {
    id: 'u-cuny-grad',
    nameEn: 'CUNY Graduate School and University Center',
    scorecardUnitId: '190576',
    city: 'New York',
    state: 'NY',
  },
  {
    id: 'u-cuny-city',
    nameEn: 'CUNY City College',
    scorecardUnitId: '190567',
    city: 'New York',
    state: 'NY',
  },
  {
    id: 'u-cuny-hunter',
    nameEn: 'CUNY Hunter College',
    scorecardUnitId: '190594',
    city: 'New York',
    state: 'NY',
  },
  {
    id: 'u-calpoly-slo',
    nameEn: 'California Polytechnic State University-San Luis Obispo',
    scorecardUnitId: '110422',
    city: 'San Luis Obispo',
    state: 'CA',
  },
  {
    id: 'u-suny-downstate',
    nameEn: 'SUNY Downstate Health Sciences University',
    scorecardUnitId: '196255',
    city: 'Brooklyn',
    state: 'NY',
  },
  {
    id: 'u-mayo',
    nameEn: 'Mayo Clinic College of Medicine and Science',
    scorecardUnitId: '173957',
    city: 'Rochester',
    state: 'MN',
  },
  {
    id: 'u-evms',
    nameEn: 'Eastern Virginia Medical School',
    scorecardUnitId: '232025',
    city: 'Norfolk',
    state: 'VA',
  },
  {
    id: 'u-no-unitid',
    nameEn: 'Example Independent University',
    scorecardUnitId: null,
    city: 'Boston',
    state: 'MA',
  },
];

function makeEntry(nameEn: string): DeduplicatedUnmatchedEntry {
  return {
    nameEn,
    occurrences: 3,
    sources: ['QS_SUBJECT'],
    files: ['data/rankings/subjects/qs_subject/2026.json'],
    categories: ['OVERALL'],
    years: [2026],
    verificationIds: ['QS-2026-SUBJ-00001'],
    unitIds: [],
    wikidataIds: [],
  };
}

function makeTelemetry(ok: boolean, fallbackReason?: DecisionCreateResult['telemetry']['fallbackReason']) {
  return {
    ok,
    model: 'gemini-decision-1',
    latencyMs: 120,
    questionCount: 2,
    attempts: ok ? 1 : 0,
    ...(ok ? { httpStatus: 200, inputTokens: 320 } : { fallbackReason: fallbackReason ?? 'timeout' }),
  };
}

function testLexicalCandidateRanking() {
  const umassRanked = rankCandidateUniversities(
    'University of Massachusetts Amherst',
    SAMPLE_UNIVERSITIES,
    8
  );
  assert.ok(umassRanked.length > 0, 'should return ranked candidates');
  assert.equal(
    umassRanked[0].nameEn,
    'University of Massachusetts-Amherst',
    'hyphen-stripped UMass Amherst should rank #1'
  );

  const rutgersRanked = rankCandidateUniversities(
    'Rutgers University–New Brunswick',
    SAMPLE_UNIVERSITIES,
    8
  );
  assert.equal(
    rutgersRanked[0].nameEn,
    'Rutgers University-New Brunswick',
    'en-dash Rutgers New Brunswick should rank #1'
  );

  const calPolyRanked = rankCandidateUniversities(
    'California Polytechnic State University',
    SAMPLE_UNIVERSITIES,
    8
  );
  assert.equal(
    calPolyRanked[0].nameEn,
    'California Polytechnic State University-San Luis Obispo',
    'substring Cal Poly should rank #1'
  );

  const sunyRanked = rankCandidateUniversities(
    'State University of New York Health Science Center at Brooklyn',
    SAMPLE_UNIVERSITIES,
    8
  );
  assert.ok(
    sunyRanked.some((c) => c.nameEn === 'SUNY Downstate Health Sciences University'),
    'SUNY acronym + Brooklyn city bonus should surface SUNY Downstate in top-8'
  );

  const cunyRanked = rankCandidateUniversities('City University of New York', SAMPLE_UNIVERSITIES, 8);
  assert.ok(
    cunyRanked.some((c) => c.nameEn.startsWith('CUNY ')),
    'CUNY acronym expansion should surface CUNY campuses for disambiguation'
  );

  const mayoRanked = rankCandidateUniversities('Mayo Medical School', SAMPLE_UNIVERSITIES, 8);
  assert.equal(
    mayoRanked[0].nameEn,
    'Mayo Clinic College of Medicine and Science',
    'IDF-weighted rare token should rank Mayo Clinic above generic Medical School matches'
  );
}

function testDeduplicationAndQuestionFormatting() {
  const deduped = deduplicateUnmatchedRecords([
    {
      file: 'a.json',
      source: 'QS_SUBJECT',
      category: 'OVERALL',
      year: 2026,
      nameEn: 'University of Massachusetts Amherst',
      verificationId: 'QS-1',
    },
    {
      file: 'a.json',
      source: 'QS_SUBJECT',
      category: 'CHEMISTRY',
      year: 2026,
      nameEn: 'University of Massachusetts Amherst',
      verificationId: 'QS-2',
    },
    {
      file: 'b.json',
      source: 'THE',
      category: 'OVERALL',
      year: 2026,
      nameEn: 'City University of New York',
      verificationId: 'THE-1',
    },
  ]);

  assert.equal(deduped.length, 2);
  assert.equal(deduped[0].nameEn, 'University of Massachusetts Amherst');
  assert.equal(deduped[0].occurrences, 2);
  assert.deepEqual(deduped[0].verificationIds, ['QS-1', 'QS-2']);

  assert.equal(
    formatCandidateDescription(SAMPLE_UNIVERSITIES[0]),
    'University of Massachusetts-Amherst (Amherst, MA, UNITID=166629)'
  );
  const noUnitUni = SAMPLE_UNIVERSITIES.find((u) => u.id === 'u-no-unitid');
  assert.ok(noUnitUni);
  assert.equal(
    formatCandidateDescription(noUnitUni),
    'Example Independent University (Boston, MA, UNITID=N/A)'
  );

  const questions = buildAliasDecisionQuestions(SAMPLE_UNIVERSITIES.slice(0, 2));
  assert.equal(questions.matched_university.type, 'choice');
  assert.equal(
    questions.matched_university.criteria.cand_1,
    'University of Massachusetts-Amherst (Amherst, MA, UNITID=166629)'
  );
  assert.equal(
    questions.matched_university.criteria.NONE,
    'None of the candidates is the exact same single institution, or this refers to a multi-campus system or non-US institution'
  );
  assert.equal(questions.is_multi_campus_system.type, 'noul');
}

function testConfidenceBucketingAndMultiCampusRejection() {
  const umassCandidates = rankCandidateUniversities(
    'University of Massachusetts Amherst',
    SAMPLE_UNIVERSITIES,
    8
  );

  const highConf = classifyAliasSuggestion({
    entry: makeEntry('University of Massachusetts Amherst'),
    candidates: umassCandidates,
    decisionResult: {
      ok: true,
      answers: {
        matched_university: { type: 'choice', choice: 'cand_1', confidence: 0.97 },
        is_multi_campus_system: { type: 'noul', noul: 0.04, confidence: 0.96 },
      },
      telemetry: makeTelemetry(true),
    },
  });
  assert.equal(highConf.bucket, 'high_confidence');
  assert.equal(highConf.matchedUniversity?.scorecardUnitId, '166629');
  assert.equal(highConf.matchedUniversity?.proposedAliasTarget, '166629');

  const noUnitCandidates = rankCandidateUniversities(
    'Example Independent Univ.',
    SAMPLE_UNIVERSITIES,
    8
  );
  const highConfFallbackName = classifyAliasSuggestion({
    entry: makeEntry('Example Independent Univ.'),
    candidates: noUnitCandidates,
    decisionResult: {
      ok: true,
      answers: {
        matched_university: { type: 'choice', choice: 'cand_1', confidence: 0.95 },
        is_multi_campus_system: { type: 'noul', noul: 0.02, confidence: 0.98 },
      },
      telemetry: makeTelemetry(true),
    },
  });
  assert.equal(highConfFallbackName.bucket, 'high_confidence');
  assert.equal(
    highConfFallbackName.matchedUniversity?.proposedAliasTarget,
    'Example Independent University',
    'when scorecardUnitId is null, proposedAliasTarget must fall back to canonical nameEn'
  );

  const aliasMap = buildProposedAliasMap([highConf, highConfFallbackName]);
  assert.deepEqual(aliasMap, {
    'Example Independent Univ.': 'Example Independent University',
    'University of Massachusetts Amherst': '166629',
  });

  const cunyCandidates = rankCandidateUniversities(
    'City University of New York',
    SAMPLE_UNIVERSITIES,
    8
  );
  const cunyRejectedEvenIfCampusChosen = classifyAliasSuggestion({
    entry: makeEntry('City University of New York'),
    candidates: cunyCandidates,
    decisionResult: {
      ok: true,
      answers: {
        matched_university: { type: 'choice', choice: 'cand_1', confidence: 0.96 },
        is_multi_campus_system: { type: 'noul', noul: 0.91, confidence: 0.91 },
      },
      telemetry: makeTelemetry(true),
    },
  });
  assert.equal(
    cunyRejectedEvenIfCampusChosen.bucket,
    'rejected_system_or_non_us',
    'multi-campus system noul >= 0.50 must ALWAYS reject even if choice picked a campus'
  );
  assert.equal(cunyRejectedEvenIfCampusChosen.matchedUniversity, null);

  const noneRejected = classifyAliasSuggestion({
    entry: makeEntry('University of Oxford'),
    candidates: umassCandidates,
    decisionResult: {
      ok: true,
      answers: {
        matched_university: { type: 'choice', choice: 'NONE', confidence: 0.99 },
        is_multi_campus_system: { type: 'noul', noul: 0.03, confidence: 0.97 },
      },
      telemetry: makeTelemetry(true),
    },
  });
  assert.equal(noneRejected.bucket, 'rejected_system_or_non_us');
  assert.equal(noneRejected.matchedUniversity, null);

  const manualLowConf = classifyAliasSuggestion({
    entry: makeEntry('University of Massachusetts Amherst'),
    candidates: umassCandidates,
    decisionResult: {
      ok: true,
      answers: {
        matched_university: { type: 'choice', choice: 'cand_1', confidence: 0.84 },
        is_multi_campus_system: { type: 'noul', noul: 0.08, confidence: 0.92 },
      },
      telemetry: makeTelemetry(true),
    },
  });
  assert.equal(manualLowConf.bucket, 'manual_review');

  const manualAmbiguousSystem = classifyAliasSuggestion({
    entry: makeEntry('University of Massachusetts Amherst'),
    candidates: umassCandidates,
    decisionResult: {
      ok: true,
      answers: {
        matched_university: { type: 'choice', choice: 'cand_1', confidence: 0.96 },
        is_multi_campus_system: { type: 'noul', noul: 0.35, confidence: 0.65 },
      },
      telemetry: makeTelemetry(true),
    },
  });
  assert.equal(
    manualAmbiguousSystem.bucket,
    'manual_review',
    'system noul in [0.25, 0.50) must be held for manual_review rather than high_confidence'
  );
}

async function testFailOpenHandlingAndGuards() {
  const candidates = rankCandidateUniversities(
    'University of Massachusetts Amherst',
    SAMPLE_UNIVERSITIES,
    8
  );

  const apiError = classifyAliasSuggestion({
    entry: makeEntry('University of Massachusetts Amherst'),
    candidates,
    decisionResult: {
      ok: false,
      answers: null,
      telemetry: makeTelemetry(false, 'rate_limited'),
    },
  });
  assert.equal(apiError.bucket, 'errors');
  assert.equal(apiError.reason, 'rate_limited');
  assert.equal(apiError.matchedUniversity, null);

  const invalidChoice = classifyAliasSuggestion({
    entry: makeEntry('University of Massachusetts Amherst'),
    candidates,
    decisionResult: {
      ok: true,
      answers: {
        matched_university: { type: 'choice', choice: 'cand_99', confidence: 0.99 },
        is_multi_campus_system: { type: 'noul', noul: 0.01, confidence: 0.99 },
      },
      telemetry: makeTelemetry(true),
    },
  });
  assert.equal(invalidChoice.bucket, 'errors');
  assert.equal(invalidChoice.reason, 'invalid_choice_key:cand_99');

  const evaluated = await evaluateUnmatchedEntries({
    entries: [makeEntry('University of Massachusetts Amherst'), makeEntry('City University of New York')],
    universities: SAMPLE_UNIVERSITIES,
    concurrency: 2,
    decisionFn: async (req) => {
      const inputStr = typeof req.input === 'string' ? req.input : '';
      if (inputStr.includes('Unmatched ranking institution name: "City University of New York"')) {
        return {
          ok: true,
          answers: {
            matched_university: { type: 'choice', choice: 'NONE', confidence: 0.98 },
            is_multi_campus_system: { type: 'noul', noul: 0.96, confidence: 0.96 },
          },
          telemetry: makeTelemetry(true),
        };
      }
      return {
        ok: false,
        answers: null,
        telemetry: makeTelemetry(false, 'missing_api_key'),
      };
    },
  });

  assert.equal(evaluated.buckets.rejected_system_or_non_us.length, 1);
  assert.equal(evaluated.buckets.errors.length, 1);
  assert.equal(Object.keys(evaluated.proposedAliasMap).length, 0);

  assert.throws(
    () => assertSafeOutputPath('data/rankings/institution-aliases.json'),
    /Refusing to write directly to protected alias file/
  );

  const parsed = parseCliArgs([
    '--in',
    'scratch/custom.json',
    '--out=scratch/out.json',
    '--limit',
    '5',
    '--concurrency=3',
    '--dry-run',
  ]);
  assert.deepEqual(parsed, {
    inFile: 'scratch/custom.json',
    outFile: 'scratch/out.json',
    limit: 5,
    concurrency: 3,
    topK: 8,
    dryRun: true,
  });
}

async function main() {
  testLexicalCandidateRanking();
  testDeduplicationAndQuestionFormatting();
  testConfidenceBucketingAndMultiCampusRejection();
  await testFailOpenHandlingAndGuards();
  console.log('ALL RANKINGS ALIAS SUGGESTION TESTS PASSED');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
