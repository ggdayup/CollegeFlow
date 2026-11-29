/**
 * @intent: Offline human-in-the-loop CLI that disambiguates unmatched ranking institution names against PostgreSQL University records using lexical candidate retrieval and the Gemini Decisions API (`gemini-decision-1`).
 * @hard-gate: NEVER writes to PostgreSQL (read-only `findMany`) and NEVER modifies `data/rankings/institution-aliases.json`; writes reviewable suggestions to `scratch/alias-suggestions.json` (or `--out`) only (`PRD-002` Tier-1 identity protection).
 * @rejected: Never auto-commit aliases or bind multi-campus systems (e.g. CUNY, SUNY, UC System) to a single campus; fail open into the `errors` bucket on API errors, timeouts, or malformed responses.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import pLimit from 'p-limit';
import {
  callDecisionsApi,
  isDecisionApiConfigured,
  type DecisionCreateRequest,
  type DecisionCreateResult,
  type DecisionQuestion,
  type DecisionTelemetry,
} from '../../server/decisionClient.ts';

export const DEFAULT_INPUT_FILE = 'scratch/unmatched-rankings.json';
export const DEFAULT_OUTPUT_FILE = 'scratch/alias-suggestions.json';
export const PROTECTED_ALIAS_FILE = 'data/rankings/institution-aliases.json';
export const DEFAULT_TOP_K = 8;
export const DEFAULT_CONCURRENCY = 4;
export const DEFAULT_TIMEOUT_MS = 10_000;
export const DEFAULT_MAX_RETRIES = 2;

export const HIGH_CONFIDENCE_MIN = 0.92;
export const HIGH_CONFIDENCE_MAX_SYSTEM_NOUL = 0.25;
export const REJECTED_MIN_SYSTEM_NOUL = 0.5;

export interface UnmatchedRankingRecord {
  file: string;
  source: string;
  category: string;
  year: number;
  unitId?: string;
  wikidataId?: string;
  nameEn?: string;
  verificationId: string;
}

export interface DeduplicatedUnmatchedEntry {
  nameEn: string;
  occurrences: number;
  sources: string[];
  files: string[];
  categories: string[];
  years: number[];
  verificationIds: string[];
  unitIds: string[];
  wikidataIds: string[];
}

export interface UniversityCandidateRecord {
  id: string;
  nameEn: string;
  scorecardUnitId: string | null;
  city: string | null;
  state: string | null;
  countryEn?: string | null;
}

export interface RankedUniversityCandidate extends UniversityCandidateRecord {
  score: number;
  tokenJaccard: number;
  bigramDice: number;
  substringBonus: number;
}

export type AliasSuggestionBucket =
  | 'high_confidence'
  | 'manual_review'
  | 'rejected_system_or_non_us'
  | 'errors';

export interface ClassificationThresholds {
  highConfidenceMin: number;
  highConfidenceMaxSystemNoul: number;
  rejectedMinSystemNoul: number;
}

export interface CandidateSummary {
  key: string;
  id: string;
  nameEn: string;
  scorecardUnitId: string | null;
  city: string | null;
  state: string | null;
  score: number;
}

export interface MatchedUniversitySummary {
  id: string;
  nameEn: string;
  scorecardUnitId: string | null;
  city: string | null;
  state: string | null;
  proposedAliasTarget: string;
}

export interface AliasSuggestionItem {
  bucket: AliasSuggestionBucket;
  nameEn: string;
  occurrences: number;
  sources: string[];
  files: string[];
  categories: string[];
  years: number[];
  verificationIds: string[];
  choiceKey: string | null;
  choiceConfidence: number | null;
  multiCampusSystemNoul: number | null;
  matchedUniversity: MatchedUniversitySummary | null;
  reason: string;
  topCandidates: CandidateSummary[];
  telemetry: DecisionTelemetry | null;
}

export interface DryRunSuggestionItem {
  nameEn: string;
  occurrences: number;
  sources: string[];
  files: string[];
  categories: string[];
  years: number[];
  verificationIds: string[];
  topCandidates: CandidateSummary[];
}

export interface AliasSuggestionsReport {
  generatedAt: string;
  mode: 'live' | 'dry-run';
  inputFile: string;
  thresholds: ClassificationThresholds & { topK: number };
  summary: {
    totalInputRecords: number;
    uniqueUnmatchedNames: number;
    processedCount: number;
    universitiesLoaded: number;
    buckets: Record<AliasSuggestionBucket, number>;
    totalInputTokens: number;
    totalLatencyMs: number;
  };
  proposedAliasMap: Record<string, string>;
  buckets: Record<AliasSuggestionBucket, AliasSuggestionItem[]>;
  dryRunEntries?: DryRunSuggestionItem[];
}

export interface CliOptions {
  inFile: string;
  outFile: string;
  limit: number | null;
  concurrency: number;
  topK: number;
  dryRun: boolean;
}

const GENERIC_INSTITUTION_WORDS = new Set([
  'the',
  'of',
  'at',
  'in',
  'and',
  'for',
  'on',
  'to',
  'a',
  'an',
  'university',
  'college',
  'school',
  'institute',
  'campus',
  'main',
  'center',
]);

const ACRONYM_PHRASES: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bstate university of new york\b/g, 'suny'],
  [/\bcity university of new york\b/g, 'cuny'],
  [/\buniversity of california\b/g, 'uc'],
  [/\buniversity of massachusetts\b/g, 'umass'],
  [/\bcalifornia state university\b/g, 'csu'],
  [/\bcalifornia polytechnic\b/g, 'cal poly'],
];

export function loadRankingsEnv(cwd = process.cwd()): void {
  dotenv.config({ path: path.resolve(cwd, '.env.local') });
  dotenv.config({ path: path.resolve(cwd, '.env') });
}

export function normalizeInstitutionText(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u02bb\u2018\u2019']/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/\buniv\.?(?=\s|$)/g, 'university')
    .replace(/\binst\.?(?=\s|$)/g, 'institute')
    .replace(/\bst\.?(?=\s|$)/g, 'st')
    .replace(/[–—\-_,/|()[\].:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stemSimplePlural(token: string): string {
  if (
    token.length > 4 &&
    token.endsWith('s') &&
    !token.endsWith('ss') &&
    !token.endsWith('us') &&
    !token.endsWith('is')
  ) {
    return token.slice(0, -1);
  }
  return token;
}

function tokenizeWithSynonyms(normalized: string): {
  allTokens: Set<string>;
  distinctiveTokens: Set<string>;
  firstDistinctiveToken: string | null;
} {
  const baseTokens = normalized
    ? normalized.split(' ').filter(Boolean).map(stemSimplePlural)
    : [];
  const allTokens = new Set<string>(baseTokens);

  for (const [pattern, acronym] of ACRONYM_PHRASES) {
    if (pattern.test(normalized)) {
      for (const part of acronym.split(' ')) {
        allTokens.add(part);
      }
    }
    pattern.lastIndex = 0;
  }

  const distinctiveTokens = new Set<string>();
  let firstDistinctiveToken: string | null = null;
  for (const token of allTokens) {
    if (!GENERIC_INSTITUTION_WORDS.has(token) && token.length > 1) {
      if (firstDistinctiveToken === null) firstDistinctiveToken = token;
      distinctiveTokens.add(token);
    }
  }

  return {
    allTokens,
    distinctiveTokens: distinctiveTokens.size > 0 ? distinctiveTokens : allTokens,
    firstDistinctiveToken,
  };
}

function computeWeightedJaccard(
  a: ReadonlySet<string>,
  b: ReadonlySet<string>,
  weightFn: (token: string) => number
): number {
  if (a.size === 0 && b.size === 0) return 0;
  let intersection = 0;
  let union = 0;
  for (const token of a) {
    const w = weightFn(token);
    union += w;
    if (b.has(token)) intersection += w;
  }
  for (const token of b) {
    if (!a.has(token)) union += weightFn(token);
  }
  return union > 0 ? intersection / union : 0;
}

function buildCharBigrams(normalized: string): Map<string, number> {
  const compact = normalized.replace(/\s+/g, ' ').trim();
  const counts = new Map<string, number>();
  if (compact.length < 2) {
    if (compact.length === 1) counts.set(compact, 1);
    return counts;
  }
  for (let i = 0; i < compact.length - 1; i += 1) {
    const bg = compact.slice(i, i + 2);
    counts.set(bg, (counts.get(bg) ?? 0) + 1);
  }
  return counts;
}

function computeBigramDice(
  aCounts: ReadonlyMap<string, number>,
  aTotal: number,
  bCounts: ReadonlyMap<string, number>,
  bTotal: number
): number {
  if (aTotal === 0 || bTotal === 0) return 0;
  let intersection = 0;
  const [smaller, larger] = aCounts.size <= bCounts.size ? [aCounts, bCounts] : [bCounts, aCounts];
  for (const [bg, countA] of smaller) {
    const countB = larger.get(bg);
    if (countB !== undefined) {
      intersection += Math.min(countA, countB);
    }
  }
  return (2 * intersection) / (aTotal + bTotal);
}

function stripLeadingTheAndMainCampus(normalized: string): string {
  return normalized
    .replace(/^the\s+/, '')
    .replace(/\s+main campus$/, '')
    .replace(/\s+at\s+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function rankCandidateUniversities(
  queryName: string,
  universities: readonly UniversityCandidateRecord[],
  topK = DEFAULT_TOP_K
): RankedUniversityCandidate[] {
  const safeTopK = Math.max(0, Math.floor(topK));
  if (safeTopK === 0 || universities.length === 0) return [];

  const queryNorm = normalizeInstitutionText(queryName);
  if (!queryNorm) return [];

  const queryCore = stripLeadingTheAndMainCampus(queryNorm);
  const queryTokens = tokenizeWithSynonyms(queryNorm);
  const queryBigrams = buildCharBigrams(queryNorm);
  const queryBigramTotal = Math.max(0, queryNorm.length - 1) || (queryNorm.length === 1 ? 1 : 0);

  const prepared = universities
    .map((uni) => {
      const candNorm = normalizeInstitutionText(uni.nameEn);
      if (!candNorm) return null;
      return {
        uni,
        candNorm,
        candCore: stripLeadingTheAndMainCampus(candNorm),
        candTokens: tokenizeWithSynonyms(candNorm),
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  const docFreq = new Map<string, number>();
  for (const item of prepared) {
    for (const token of item.candTokens.allTokens) {
      docFreq.set(token, (docFreq.get(token) ?? 0) + 1);
    }
  }
  const corpusSize = prepared.length;
  const idfWeight = (token: string): number =>
    Math.log(1 + (corpusSize + 1) / ((docFreq.get(token) ?? 0) + 1));

  const scored: RankedUniversityCandidate[] = [];

  for (const { uni, candNorm, candCore, candTokens } of prepared) {
    const candBigrams = buildCharBigrams(candNorm);
    const candBigramTotal = Math.max(0, candNorm.length - 1) || (candNorm.length === 1 ? 1 : 0);

    const fullJaccard = computeWeightedJaccard(
      queryTokens.allTokens,
      candTokens.allTokens,
      idfWeight
    );
    const distinctiveJaccard = computeWeightedJaccard(
      queryTokens.distinctiveTokens,
      candTokens.distinctiveTokens,
      idfWeight
    );
    const tokenJaccard = 0.35 * fullJaccard + 0.65 * distinctiveJaccard;
    const bigramDice = computeBigramDice(
      queryBigrams,
      queryBigramTotal,
      candBigrams,
      candBigramTotal
    );

    let substringBonus = 0;
    if (queryNorm === candNorm) {
      substringBonus += 0.35;
    } else if (queryCore && queryCore === candCore) {
      substringBonus += 0.3;
    } else {
      const minLen = Math.min(queryCore.length, candCore.length);
      const maxLen = Math.max(queryCore.length, candCore.length);
      if (minLen >= 6 && (candCore.includes(queryCore) || queryCore.includes(candCore))) {
        substringBonus += 0.2 * (minLen / maxLen);
      }
    }

    let matchedDistinctive = 0;
    for (const token of queryTokens.distinctiveTokens) {
      if (candTokens.distinctiveTokens.has(token) || candTokens.allTokens.has(token)) {
        matchedDistinctive += 1;
      }
    }
    if (
      queryTokens.distinctiveTokens.size > 0 &&
      matchedDistinctive === queryTokens.distinctiveTokens.size
    ) {
      substringBonus += 0.1;
    }

    if (
      queryTokens.firstDistinctiveToken !== null &&
      queryTokens.firstDistinctiveToken === candTokens.firstDistinctiveToken
    ) {
      substringBonus += 0.12;
    }

    let cityBonus = 0;
    if (uni.city) {
      const cityNorm = normalizeInstitutionText(uni.city);
      if (cityNorm.length >= 4 && queryNorm.includes(cityNorm) && tokenJaccard > 0) {
        cityBonus = 0.12;
      }
    }

    const rawScore = 0.5 * tokenJaccard + 0.32 * bigramDice + substringBonus + cityBonus;
    if (rawScore <= 0) continue;

    scored.push({
      ...uni,
      score: Math.min(1, Number(rawScore.toFixed(4))),
      tokenJaccard: Number(tokenJaccard.toFixed(4)),
      bigramDice: Number(bigramDice.toFixed(4)),
      substringBonus: Number((substringBonus + cityBonus).toFixed(4)),
    });
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.tokenJaccard !== a.tokenJaccard) return b.tokenJaccard - a.tokenJaccard;
    if (b.bigramDice !== a.bigramDice) return b.bigramDice - a.bigramDice;
    const unitDiff = (b.scorecardUnitId ? 1 : 0) - (a.scorecardUnitId ? 1 : 0);
    if (unitDiff !== 0) return unitDiff;
    return a.nameEn.localeCompare(b.nameEn);
  });

  return scored.slice(0, safeTopK);
}

export function deduplicateUnmatchedRecords(
  records: readonly UnmatchedRankingRecord[]
): DeduplicatedUnmatchedEntry[] {
  const byName = new Map<
    string,
    {
      nameEn: string;
      occurrences: number;
      sources: Set<string>;
      files: Set<string>;
      categories: Set<string>;
      years: Set<number>;
      verificationIds: Set<string>;
      unitIds: Set<string>;
      wikidataIds: Set<string>;
    }
  >();

  for (const rec of records) {
    const cleaned = (rec.nameEn ?? '').trim();
    if (!cleaned) continue;

    let bucket = byName.get(cleaned);
    if (!bucket) {
      bucket = {
        nameEn: cleaned,
        occurrences: 0,
        sources: new Set(),
        files: new Set(),
        categories: new Set(),
        years: new Set(),
        verificationIds: new Set(),
        unitIds: new Set(),
        wikidataIds: new Set(),
      };
      byName.set(cleaned, bucket);
    }

    bucket.occurrences += 1;
    if (rec.source) bucket.sources.add(rec.source);
    if (rec.file) bucket.files.add(rec.file);
    if (rec.category) bucket.categories.add(rec.category);
    if (typeof rec.year === 'number' && Number.isFinite(rec.year)) bucket.years.add(rec.year);
    if (rec.verificationId) bucket.verificationIds.add(rec.verificationId);
    if (rec.unitId?.trim()) bucket.unitIds.add(rec.unitId.trim());
    if (rec.wikidataId?.trim()) bucket.wikidataIds.add(rec.wikidataId.trim());
  }

  return Array.from(byName.values())
    .map((entry) => ({
      nameEn: entry.nameEn,
      occurrences: entry.occurrences,
      sources: Array.from(entry.sources).sort(),
      files: Array.from(entry.files).sort(),
      categories: Array.from(entry.categories).sort(),
      years: Array.from(entry.years).sort((a, b) => a - b),
      verificationIds: Array.from(entry.verificationIds).sort(),
      unitIds: Array.from(entry.unitIds).sort(),
      wikidataIds: Array.from(entry.wikidataIds).sort(),
    }))
    .sort((a, b) => {
      if (b.occurrences !== a.occurrences) return b.occurrences - a.occurrences;
      return a.nameEn.localeCompare(b.nameEn);
    });
}

export function formatCandidateDescription(candidate: UniversityCandidateRecord): string {
  const city = candidate.city?.trim() || 'Unknown city';
  const state = candidate.state?.trim() || 'Unknown state';
  const unitId = candidate.scorecardUnitId?.trim() || 'N/A';
  return `${candidate.nameEn} (${city}, ${state}, UNITID=${unitId})`;
}

export function buildAliasDecisionInput(entry: DeduplicatedUnmatchedEntry): string {
  const sampleCategories = entry.categories.slice(0, 8).join(', ') || 'N/A';
  const lines = [
    `Unmatched ranking institution name: "${entry.nameEn}"`,
    `Ranking sources: ${entry.sources.join(', ') || 'Unknown'}`,
    `Ranking years: ${entry.years.join(', ') || 'Unknown'}`,
    `Sample categories: ${sampleCategories}`,
    `Occurrences in unmatched queue: ${entry.occurrences}`,
  ];
  if (entry.unitIds.length > 0) {
    lines.push(`Provided UNITID(s): ${entry.unitIds.join(', ')}`);
  }
  if (entry.wikidataIds.length > 0) {
    lines.push(`Provided Wikidata ID(s): ${entry.wikidataIds.join(', ')}`);
  }
  lines.push(
    '',
    'Disambiguation policy: Match ONLY when a candidate is strictly the same single US institution (allowing punctuation, hyphenation, official campus naming, or former official name). Select NONE if the name refers to an entire multi-campus university system (e.g. City University of New York, University of California System, SUNY), a different campus of a system, a non-US institution, or a distinct institution with a similar name.'
  );
  return lines.join('\n');
}

export function buildAliasDecisionQuestions(
  candidates: readonly UniversityCandidateRecord[]
): Record<string, DecisionQuestion> {
  const criteria: Record<string, string> = {};
  candidates.forEach((candidate, idx) => {
    criteria[`cand_${idx + 1}`] = formatCandidateDescription(candidate);
  });
  criteria.NONE =
    'None of the candidates is the exact same single institution, or this refers to a multi-campus system or non-US institution';

  return {
    matched_university: {
      type: 'choice',
      instructions:
        'Which candidate is the exact same single US institution as the unmatched ranking institution name? Choose NONE if none matches strictly, or if it is a multi-campus system, a different branch campus, or a non-US institution.',
      criteria,
    },
    is_multi_campus_system: {
      type: 'noul',
      instructions:
        'Does this name refer to an entire multi-campus university system (such as City University of New York, University of California System, SUNY) rather than one specific campus?',
    },
  };
}

function summarizeCandidates(candidates: readonly RankedUniversityCandidate[]): CandidateSummary[] {
  return candidates.map((cand, idx) => ({
    key: `cand_${idx + 1}`,
    id: cand.id,
    nameEn: cand.nameEn,
    scorecardUnitId: cand.scorecardUnitId,
    city: cand.city,
    state: cand.state,
    score: cand.score,
  }));
}

export function classifyAliasSuggestion(params: {
  entry: DeduplicatedUnmatchedEntry;
  candidates: readonly RankedUniversityCandidate[];
  decisionResult: DecisionCreateResult;
  thresholds?: Partial<ClassificationThresholds>;
}): AliasSuggestionItem {
  const { entry, candidates, decisionResult } = params;
  const highConfidenceMin = params.thresholds?.highConfidenceMin ?? HIGH_CONFIDENCE_MIN;
  const highConfidenceMaxSystemNoul =
    params.thresholds?.highConfidenceMaxSystemNoul ?? HIGH_CONFIDENCE_MAX_SYSTEM_NOUL;
  const rejectedMinSystemNoul =
    params.thresholds?.rejectedMinSystemNoul ?? REJECTED_MIN_SYSTEM_NOUL;

  const base = {
    nameEn: entry.nameEn,
    occurrences: entry.occurrences,
    sources: entry.sources,
    files: entry.files,
    categories: entry.categories,
    years: entry.years,
    verificationIds: entry.verificationIds,
    topCandidates: summarizeCandidates(candidates),
    telemetry: decisionResult.telemetry,
  };

  if (!decisionResult.ok || !decisionResult.answers) {
    return {
      ...base,
      bucket: 'errors',
      choiceKey: null,
      choiceConfidence: null,
      multiCampusSystemNoul: null,
      matchedUniversity: null,
      reason: decisionResult.telemetry.fallbackReason ?? 'decision_api_failed',
    };
  }

  const matchedAnswer = decisionResult.answers.matched_university;
  const systemAnswer = decisionResult.answers.is_multi_campus_system;

  if (
    !matchedAnswer ||
    matchedAnswer.type !== 'choice' ||
    !systemAnswer ||
    systemAnswer.type !== 'noul'
  ) {
    return {
      ...base,
      bucket: 'errors',
      choiceKey: null,
      choiceConfidence: null,
      multiCampusSystemNoul: null,
      matchedUniversity: null,
      reason: 'missing_or_invalid_decision_answers',
    };
  }

  const choiceKey = matchedAnswer.choice;
  const choiceConfidence = matchedAnswer.confidence;
  const multiCampusSystemNoul = systemAnswer.noul;

  let chosenCandidate: RankedUniversityCandidate | null = null;
  if (choiceKey !== 'NONE') {
    const match = /^cand_(\d+)$/.exec(choiceKey);
    const index = match ? Number(match[1]) - 1 : -1;
    if (!Number.isInteger(index) || index < 0 || index >= candidates.length) {
      return {
        ...base,
        bucket: 'errors',
        choiceKey,
        choiceConfidence,
        multiCampusSystemNoul,
        matchedUniversity: null,
        reason: `invalid_choice_key:${choiceKey}`,
      };
    }
    chosenCandidate = candidates[index];
  }

  if (multiCampusSystemNoul >= rejectedMinSystemNoul) {
    return {
      ...base,
      bucket: 'rejected_system_or_non_us',
      choiceKey,
      choiceConfidence,
      multiCampusSystemNoul,
      matchedUniversity: null,
      reason: 'multi_campus_system_detected',
    };
  }

  if (choiceKey === 'NONE' || !chosenCandidate) {
    return {
      ...base,
      bucket: 'rejected_system_or_non_us',
      choiceKey,
      choiceConfidence,
      multiCampusSystemNoul,
      matchedUniversity: null,
      reason: 'no_matching_single_us_institution',
    };
  }

  const proposedAliasTarget = chosenCandidate.scorecardUnitId?.trim() || chosenCandidate.nameEn;
  const matchedUniversity: MatchedUniversitySummary = {
    id: chosenCandidate.id,
    nameEn: chosenCandidate.nameEn,
    scorecardUnitId: chosenCandidate.scorecardUnitId,
    city: chosenCandidate.city,
    state: chosenCandidate.state,
    proposedAliasTarget,
  };

  if (
    choiceConfidence >= highConfidenceMin &&
    multiCampusSystemNoul < highConfidenceMaxSystemNoul
  ) {
    return {
      ...base,
      bucket: 'high_confidence',
      choiceKey,
      choiceConfidence,
      multiCampusSystemNoul,
      matchedUniversity,
      reason: 'high_confidence_single_institution_match',
    };
  }

  return {
    ...base,
    bucket: 'manual_review',
    choiceKey,
    choiceConfidence,
    multiCampusSystemNoul,
    matchedUniversity,
    reason:
      multiCampusSystemNoul >= highConfidenceMaxSystemNoul
        ? 'elevated_multi_campus_score_requires_review'
        : 'below_high_confidence_threshold',
  };
}

export function buildProposedAliasMap(
  highConfidenceItems: readonly AliasSuggestionItem[]
): Record<string, string> {
  const entries: Array<[string, string]> = [];
  for (const item of highConfidenceItems) {
    if (item.bucket === 'high_confidence' && item.matchedUniversity) {
      entries.push([item.nameEn, item.matchedUniversity.proposedAliasTarget]);
    }
  }
  entries.sort((a, b) => a[0].localeCompare(b[0]));
  return Object.fromEntries(entries);
}

export function parseCliArgs(argv: readonly string[]): CliOptions {
  let inFile = DEFAULT_INPUT_FILE;
  let outFile = DEFAULT_OUTPUT_FILE;
  let limit: number | null = null;
  let concurrency = DEFAULT_CONCURRENCY;
  let topK = DEFAULT_TOP_K;
  let dryRun = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const readValue = (): string => {
      const eqIdx = arg.indexOf('=');
      if (eqIdx >= 0) return arg.slice(eqIdx + 1);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        throw new Error(`Missing value for CLI flag ${arg}`);
      }
      i += 1;
      return next;
    };

    if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--in' || arg.startsWith('--in=')) {
      inFile = readValue();
    } else if (arg === '--out' || arg.startsWith('--out=')) {
      outFile = readValue();
    } else if (arg === '--limit' || arg.startsWith('--limit=')) {
      const parsed = Number(readValue());
      if (!Number.isInteger(parsed) || parsed <= 0) {
        throw new Error('--limit must be a positive integer');
      }
      limit = parsed;
    } else if (arg === '--concurrency' || arg.startsWith('--concurrency=')) {
      const parsed = Number(readValue());
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 16) {
        throw new Error('--concurrency must be an integer between 1 and 16');
      }
      concurrency = parsed;
    } else if (arg === '--top-k' || arg.startsWith('--top-k=')) {
      const parsed = Number(readValue());
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 20) {
        throw new Error('--top-k must be an integer between 1 and 20');
      }
      topK = parsed;
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  return { inFile, outFile, limit, concurrency, topK, dryRun };
}

export function assertSafeOutputPath(outFile: string, cwd = process.cwd()): string {
  const resolvedOut = path.resolve(cwd, outFile);
  const protectedPath = path.resolve(cwd, PROTECTED_ALIAS_FILE);
  if (resolvedOut === protectedPath) {
    throw new Error(
      `Refusing to write directly to protected alias file (${PROTECTED_ALIAS_FILE}). Review suggestions in scratch/ first.`
    );
  }
  return resolvedOut;
}

export async function evaluateUnmatchedEntries(params: {
  entries: readonly DeduplicatedUnmatchedEntry[];
  universities: readonly UniversityCandidateRecord[];
  topK?: number;
  concurrency?: number;
  timeoutMs?: number;
  maxRetries?: number;
  decisionFn?: (req: DecisionCreateRequest) => Promise<DecisionCreateResult>;
}): Promise<{
  buckets: Record<AliasSuggestionBucket, AliasSuggestionItem[]>;
  proposedAliasMap: Record<string, string>;
  totalInputTokens: number;
  totalLatencyMs: number;
}> {
  const topK = params.topK ?? DEFAULT_TOP_K;
  const concurrency = params.concurrency ?? DEFAULT_CONCURRENCY;
  const timeoutMs = params.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxRetries = params.maxRetries ?? DEFAULT_MAX_RETRIES;
  const decisionFn = params.decisionFn ?? callDecisionsApi;

  const limit = pLimit(concurrency);

  const evaluated = await Promise.all(
    params.entries.map((entry) =>
      limit(async (): Promise<AliasSuggestionItem> => {
        const candidates = rankCandidateUniversities(entry.nameEn, params.universities, topK);
        const decisionResult = await decisionFn({
          input: buildAliasDecisionInput(entry),
          questions: buildAliasDecisionQuestions(candidates),
          timeoutMs,
          maxRetries,
        });
        return classifyAliasSuggestion({ entry, candidates, decisionResult });
      })
    )
  );

  const buckets: Record<AliasSuggestionBucket, AliasSuggestionItem[]> = {
    high_confidence: [],
    manual_review: [],
    rejected_system_or_non_us: [],
    errors: [],
  };

  let totalInputTokens = 0;
  let totalLatencyMs = 0;

  for (const item of evaluated) {
    buckets[item.bucket].push(item);
    totalInputTokens += item.telemetry?.inputTokens ?? 0;
    totalLatencyMs += item.telemetry?.latencyMs ?? 0;
  }

  return {
    buckets,
    proposedAliasMap: buildProposedAliasMap(buckets.high_confidence),
    totalInputTokens,
    totalLatencyMs,
  };
}

async function loadUniversitiesFromDb(): Promise<UniversityCandidateRecord[]> {
  const { createRankingsDb } = await import('./db.ts');
  const { pool, prisma } = createRankingsDb();
  try {
    const rows = await prisma.university.findMany({
      select: {
        id: true,
        nameEn: true,
        scorecardUnitId: true,
        countryEn: true,
        undergradProfile: {
          select: {
            city: true,
            state: true,
          },
        },
        institutionCandidates: {
          take: 1,
          select: {
            state: true,
          },
        },
      },
    });

    return rows.map((row) => ({
      id: row.id,
      nameEn: row.nameEn,
      scorecardUnitId: row.scorecardUnitId,
      city: row.undergradProfile?.city ?? null,
      state: row.undergradProfile?.state ?? row.institutionCandidates[0]?.state ?? null,
      countryEn: row.countryEn,
    }));
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

async function main(): Promise<void> {
  loadRankingsEnv();
  const options = parseCliArgs(process.argv.slice(2));
  const resolvedIn = path.resolve(process.cwd(), options.inFile);
  const resolvedOut = assertSafeOutputPath(options.outFile);

  const rawText = await fs.readFile(resolvedIn, 'utf8');
  const parsed = JSON.parse(rawText) as unknown;
  if (!Array.isArray(parsed)) {
    throw new Error(`Expected JSON array in ${options.inFile}`);
  }
  const records = parsed as UnmatchedRankingRecord[];
  const deduplicated = deduplicateUnmatchedRecords(records);
  const targetEntries =
    options.limit !== null ? deduplicated.slice(0, options.limit) : deduplicated;

  const universities = await loadUniversitiesFromDb();

  if (options.dryRun) {
    const dryRunEntries: DryRunSuggestionItem[] = targetEntries.map((entry) => ({
      nameEn: entry.nameEn,
      occurrences: entry.occurrences,
      sources: entry.sources,
      files: entry.files,
      categories: entry.categories,
      years: entry.years,
      verificationIds: entry.verificationIds,
      topCandidates: summarizeCandidates(
        rankCandidateUniversities(entry.nameEn, universities, options.topK)
      ),
    }));

    const report: AliasSuggestionsReport = {
      generatedAt: new Date().toISOString(),
      mode: 'dry-run',
      inputFile: options.inFile,
      thresholds: {
        highConfidenceMin: HIGH_CONFIDENCE_MIN,
        highConfidenceMaxSystemNoul: HIGH_CONFIDENCE_MAX_SYSTEM_NOUL,
        rejectedMinSystemNoul: REJECTED_MIN_SYSTEM_NOUL,
        topK: options.topK,
      },
      summary: {
        totalInputRecords: records.length,
        uniqueUnmatchedNames: deduplicated.length,
        processedCount: targetEntries.length,
        universitiesLoaded: universities.length,
        buckets: {
          high_confidence: 0,
          manual_review: 0,
          rejected_system_or_non_us: 0,
          errors: 0,
        },
        totalInputTokens: 0,
        totalLatencyMs: 0,
      },
      proposedAliasMap: {},
      buckets: {
        high_confidence: [],
        manual_review: [],
        rejected_system_or_non_us: [],
        errors: [],
      },
      dryRunEntries,
    };

    await fs.mkdir(path.dirname(resolvedOut), { recursive: true });
    await fs.writeFile(resolvedOut, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    console.log(
      `[SuggestAliases] Dry run complete: ${targetEntries.length}/${deduplicated.length} unique names (${records.length} records) ranked against ${universities.length} universities -> ${options.outFile}`
    );
    return;
  }

  if (!isDecisionApiConfigured()) {
    console.warn(
      '[SuggestAliases] Decisions API is not configured (GEMINI_API_KEY missing or DECISION_API_ENABLED=false); entries will fail open into the errors bucket.'
    );
  }

  const evaluated = await evaluateUnmatchedEntries({
    entries: targetEntries,
    universities,
    topK: options.topK,
    concurrency: options.concurrency,
  });

  const report: AliasSuggestionsReport = {
    generatedAt: new Date().toISOString(),
    mode: 'live',
    inputFile: options.inFile,
    thresholds: {
      highConfidenceMin: HIGH_CONFIDENCE_MIN,
      highConfidenceMaxSystemNoul: HIGH_CONFIDENCE_MAX_SYSTEM_NOUL,
      rejectedMinSystemNoul: REJECTED_MIN_SYSTEM_NOUL,
      topK: options.topK,
    },
    summary: {
      totalInputRecords: records.length,
      uniqueUnmatchedNames: deduplicated.length,
      processedCount: targetEntries.length,
      universitiesLoaded: universities.length,
      buckets: {
        high_confidence: evaluated.buckets.high_confidence.length,
        manual_review: evaluated.buckets.manual_review.length,
        rejected_system_or_non_us: evaluated.buckets.rejected_system_or_non_us.length,
        errors: evaluated.buckets.errors.length,
      },
      totalInputTokens: evaluated.totalInputTokens,
      totalLatencyMs: evaluated.totalLatencyMs,
    },
    proposedAliasMap: evaluated.proposedAliasMap,
    buckets: evaluated.buckets,
  };

  await fs.mkdir(path.dirname(resolvedOut), { recursive: true });
  await fs.writeFile(resolvedOut, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  console.log(
    `[SuggestAliases] Processed ${targetEntries.length}/${deduplicated.length} unique names (${records.length} records) against ${universities.length} universities:`
  );
  console.log(
    `  high_confidence=${report.summary.buckets.high_confidence}, manual_review=${report.summary.buckets.manual_review}, rejected_system_or_non_us=${report.summary.buckets.rejected_system_or_non_us}, errors=${report.summary.buckets.errors}`
  );
  console.log(
    `  inputTokens=${report.summary.totalInputTokens}, totalLatencyMs=${report.summary.totalLatencyMs}, out=${options.outFile}`
  );
}

const isDirectExecution =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  main().catch((err) => {
    console.error('[SuggestAliases] Fatal error:', err);
    process.exit(1);
  });
}
