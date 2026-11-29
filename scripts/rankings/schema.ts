import type {
  DegreeScope,
  InstitutionRankingSource,
  SubjectRankingSource,
} from '../../src/types/explore.ts';

export const INSTITUTION_SOURCES = new Set<InstitutionRankingSource>([
  'US_NEWS',
  'QS',
  'THE',
  'WSJ',
  'NICHE',
  'PRINCETON_REVIEW',
]);

export const SUBJECT_SOURCES = new Set<SubjectRankingSource>([
  'USN_UNDERGRAD',
  'QS_SUBJECT',
  'CSRANKINGS',
  'NICHE_MAJOR',
]);

export const DEGREE_SCOPES = new Set<DegreeScope>([
  'UNDERGRAD',
  'GLOBAL_SUBJECT',
  'RESEARCH',
  'GRADUATE',
]);

export interface InstitutionRankingEntry {
  source: InstitutionRankingSource;
  year: number;
  category: string;
  unitId?: string;
  wikidataId?: string;
  nameEn?: string;
  rankInteger: number;
  rankUpper?: number | null;
  rankDisplay?: string | null;
  letterGrade?: string | null;
  score?: number | null;
  totalRanked?: number | null;
  tieCount?: number;
  reviewCount?: number | null;
  isGlobal?: boolean;
  verificationId: string;
  sourceUrl?: string | null;
  metadataJson?: Record<string, unknown> | null;
}

export interface SubjectRankingEntry {
  source: SubjectRankingSource;
  year: number;
  category: string;
  sourceSubjectName: string;
  degreeScope: DegreeScope;
  cip2?: string | null;
  standardMajorId?: string | null;
  unitId?: string;
  wikidataId?: string;
  nameEn?: string;
  rankInteger: number;
  rankUpper?: number | null;
  rankDisplay?: string | null;
  tieCount?: number;
  totalRanked?: number | null;
  snapshotDate?: string | null;
  verificationId: string;
  sourceUrl?: string | null;
}

export interface InstitutionRankingManifest {
  kind: 'INSTITUTION';
  source: InstitutionRankingSource;
  year: number;
  generatedAt?: string;
  sourceUrl?: string;
  entries: InstitutionRankingEntry[];
}

export interface SubjectRankingManifest {
  kind: 'SUBJECT';
  source: SubjectRankingSource;
  year: number;
  generatedAt?: string;
  sourceUrl?: string;
  entries: SubjectRankingEntry[];
}

export type RankingManifest = InstitutionRankingManifest | SubjectRankingManifest;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function asNonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function asPositiveInt(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) return null;
  return value;
}

function asOptionalPositiveInt(value: unknown, fieldName: string, ctx: string): number | null {
  if (value === undefined || value === null) return null;
  const parsed = asPositiveInt(value);
  if (parsed === null) {
    throw new Error(`${ctx}: ${fieldName} must be a positive integer`);
  }
  return parsed;
}

function asOptionalNonNegInt(value: unknown, fieldName: string, ctx: string): number | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new Error(`${ctx}: ${fieldName} must be a non-negative integer`);
  }
  return value;
}

function asOptionalFiniteNumber(value: unknown, fieldName: string, ctx: string): number | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`${ctx}: ${fieldName} must be a finite number`);
  }
  return value;
}

function assertInstitutionKey(
  record: Record<string, unknown>,
  ctx: string
): { unitId?: string; wikidataId?: string; nameEn?: string } {
  const unitId = asNonEmptyString(record.unitId) ?? undefined;
  const wikidataId = asNonEmptyString(record.wikidataId) ?? undefined;
  const nameEn = asNonEmptyString(record.nameEn) ?? undefined;
  if (!unitId && !wikidataId && !nameEn) {
    throw new Error(`${ctx}: requires at least one of unitId, wikidataId, or nameEn`);
  }
  return { unitId, wikidataId, nameEn };
}

export function validateRankingManifest(raw: unknown, fileLabel = 'manifest'): RankingManifest {
  if (!isRecord(raw)) {
    throw new Error(`${fileLabel}: root must be a JSON object`);
  }

  const kind = raw.kind;
  const year = asPositiveInt(raw.year);
  if (year === null || year < 1990 || year > 2100) {
    throw new Error(`${fileLabel}: year must be an integer between 1990 and 2100`);
  }

  if (!Array.isArray(raw.entries)) {
    throw new Error(`${fileLabel}: entries must be an array`);
  }

  const generatedAt = asNonEmptyString(raw.generatedAt) ?? undefined;
  const manifestSourceUrl = asNonEmptyString(raw.sourceUrl) ?? undefined;

  if (kind === 'INSTITUTION') {
    const source = raw.source as InstitutionRankingSource;
    if (typeof source !== 'string' || !INSTITUTION_SOURCES.has(source)) {
      throw new Error(`${fileLabel}: invalid institution source "${String(raw.source)}"`);
    }

    const entries: InstitutionRankingEntry[] = raw.entries.map((item, idx) => {
      const ctx = `${fileLabel}[${idx}]`;
      if (!isRecord(item)) {
        throw new Error(`${ctx}: entry must be an object`);
      }
      const entrySource = (item.source ?? source) as InstitutionRankingSource;
      if (typeof entrySource !== 'string' || !INSTITUTION_SOURCES.has(entrySource)) {
        throw new Error(`${ctx}: invalid source "${String(item.source)}"`);
      }
      const entryYear = asPositiveInt(item.year ?? year);
      if (entryYear === null) {
        throw new Error(`${ctx}: year must be a positive integer`);
      }
      const category = asNonEmptyString(item.category);
      if (!category) {
        throw new Error(`${ctx}: category is required`);
      }
      const rankInteger = asPositiveInt(item.rankInteger);
      if (rankInteger === null) {
        throw new Error(`${ctx}: rankInteger must be > 0`);
      }
      const verificationId = asNonEmptyString(item.verificationId);
      if (!verificationId) {
        throw new Error(`${ctx}: verificationId is required`);
      }

      const rankUpper = asOptionalPositiveInt(item.rankUpper, 'rankUpper', ctx);
      if (rankUpper !== null && rankUpper < rankInteger) {
        throw new Error(`${ctx}: rankUpper (${rankUpper}) cannot be less than rankInteger (${rankInteger})`);
      }

      const keys = assertInstitutionKey(item, ctx);
      const metadataJson =
        item.metadataJson === undefined || item.metadataJson === null
          ? null
          : isRecord(item.metadataJson)
            ? item.metadataJson
            : (() => {
                throw new Error(`${ctx}: metadataJson must be an object`);
              })();

      return {
        source: entrySource,
        year: entryYear,
        category,
        ...keys,
        rankInteger,
        rankUpper,
        rankDisplay: asNonEmptyString(item.rankDisplay),
        letterGrade: asNonEmptyString(item.letterGrade),
        score: asOptionalFiniteNumber(item.score, 'score', ctx),
        totalRanked: asOptionalPositiveInt(item.totalRanked, 'totalRanked', ctx),
        tieCount: asOptionalNonNegInt(item.tieCount, 'tieCount', ctx) ?? 0,
        reviewCount: asOptionalNonNegInt(item.reviewCount, 'reviewCount', ctx),
        isGlobal: typeof item.isGlobal === 'boolean' ? item.isGlobal : undefined,
        verificationId,
        sourceUrl: asNonEmptyString(item.sourceUrl) ?? manifestSourceUrl ?? null,
        metadataJson,
      };
    });

    return {
      kind: 'INSTITUTION',
      source,
      year,
      generatedAt,
      sourceUrl: manifestSourceUrl,
      entries,
    };
  }

  if (kind === 'SUBJECT') {
    const source = raw.source as SubjectRankingSource;
    if (typeof source !== 'string' || !SUBJECT_SOURCES.has(source)) {
      throw new Error(`${fileLabel}: invalid subject source "${String(raw.source)}"`);
    }

    const entries: SubjectRankingEntry[] = raw.entries.map((item, idx) => {
      const ctx = `${fileLabel}[${idx}]`;
      if (!isRecord(item)) {
        throw new Error(`${ctx}: entry must be an object`);
      }
      const entrySource = (item.source ?? source) as SubjectRankingSource;
      if (typeof entrySource !== 'string' || !SUBJECT_SOURCES.has(entrySource)) {
        throw new Error(`${ctx}: invalid source "${String(item.source)}"`);
      }
      const entryYear = asPositiveInt(item.year ?? year);
      if (entryYear === null) {
        throw new Error(`${ctx}: year must be a positive integer`);
      }
      const category = asNonEmptyString(item.category);
      if (!category) {
        throw new Error(`${ctx}: category is required`);
      }
      const sourceSubjectName = asNonEmptyString(item.sourceSubjectName);
      if (!sourceSubjectName) {
        throw new Error(`${ctx}: sourceSubjectName is required`);
      }
      const degreeScope = item.degreeScope as DegreeScope;
      if (typeof degreeScope !== 'string' || !DEGREE_SCOPES.has(degreeScope)) {
        throw new Error(`${ctx}: invalid degreeScope "${String(item.degreeScope)}"`);
      }
      const rankInteger = asPositiveInt(item.rankInteger);
      if (rankInteger === null) {
        throw new Error(`${ctx}: rankInteger must be > 0`);
      }
      const verificationId = asNonEmptyString(item.verificationId);
      if (!verificationId) {
        throw new Error(`${ctx}: verificationId is required`);
      }

      const rankUpper = asOptionalPositiveInt(item.rankUpper, 'rankUpper', ctx);
      if (rankUpper !== null && rankUpper < rankInteger) {
        throw new Error(`${ctx}: rankUpper (${rankUpper}) cannot be less than rankInteger (${rankInteger})`);
      }

      const keys = assertInstitutionKey(item, ctx);
      const snapshotDate = asNonEmptyString(item.snapshotDate);
      if (snapshotDate && Number.isNaN(Date.parse(snapshotDate))) {
        throw new Error(`${ctx}: snapshotDate "${snapshotDate}" is not a valid ISO date`);
      }

      return {
        source: entrySource,
        year: entryYear,
        category,
        sourceSubjectName,
        degreeScope,
        cip2: asNonEmptyString(item.cip2),
        standardMajorId: asNonEmptyString(item.standardMajorId),
        ...keys,
        rankInteger,
        rankUpper,
        rankDisplay: asNonEmptyString(item.rankDisplay),
        tieCount: asOptionalNonNegInt(item.tieCount, 'tieCount', ctx) ?? 0,
        totalRanked: asOptionalPositiveInt(item.totalRanked, 'totalRanked', ctx),
        snapshotDate,
        verificationId,
        sourceUrl: asNonEmptyString(item.sourceUrl) ?? manifestSourceUrl ?? null,
      };
    });

    return {
      kind: 'SUBJECT',
      source,
      year,
      generatedAt,
      sourceUrl: manifestSourceUrl,
      entries,
    };
  }

  throw new Error(`${fileLabel}: kind must be "INSTITUTION" or "SUBJECT"`);
}
