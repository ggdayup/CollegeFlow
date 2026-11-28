/**
 * @intent Shared domain contracts for US undergrad exploration, soft tiering, shortlist, and conversational discovery (PRD-011, PRD-309).
 * @constraint Every statistical field maps strictly to verifiable IPEDS/CDS provenance; chat criteria stay 1:1 with /api/explore/universities filters.
 * @hard-gate Keep types aligned across server/exploreRoutes.ts, server/exploreChat.ts, and src/pages/* without fabricating metrics.
 */
export type ControlType = 'PUBLIC' | 'PRIVATE_NONPROFIT';

export type TieringSensitivity = 'CONSERVATIVE' | 'BALANCED' | 'AGGRESSIVE';

export type AdmissionTier = 'REACH' | 'TARGET' | 'SAFETY' | 'UNRATED';

export type TierDataGap =
  | 'NO_STUDENT_SCORES'
  | 'NO_TEST_PERCENTILES'
  | 'NO_ACCEPTANCE_RATE'
  | 'NO_ADMISSIONS_DATA';

export type BudgetFit = 'WITHIN' | 'STRETCH' | 'OVER' | 'UNKNOWN';

export interface StudentBackground {
  sat?: number | null;
  act?: number | null;
  annualBudgetUsd?: number | null;
  intendedCip?: string | null;
  sensitivity?: TieringSensitivity;
}

export interface TierAssessment {
  tier: AdmissionTier;
  compositeScore: number | null;
  scorePos: number | null;
  selectivityScore: number | null;
  usedTest: 'SAT' | 'ACT' | null;
  sensitivity: TieringSensitivity;
  dataGap: TierDataGap | null;
  lowSelectivityAdvisoryEn: string | null;
  lowSelectivityAdvisoryZh: string | null;
  rawSummaryEn: string;
  rawSummaryZh: string;
  reasonsEn: string[];
  reasonsZh: string[];
}

export interface BudgetAssessment {
  fit: BudgetFit;
  estimatedCoa: number | null;
  annualBudgetUsd: number | null;
  deltaUsd: number | null;
  labelEn: string;
  labelZh: string;
  reasonEn: string;
  reasonZh: string;
}

export interface ExploreUniversityAdmissions {
  acceptanceRate: number | null;
  applicants: number | null;
  admitted: number | null;
  enrolled: number | null;
  satTotal25: number | null;
  satTotal75: number | null;
  satReading25: number | null;
  satReading75: number | null;
  satMath25: number | null;
  satMath75: number | null;
  actComposite25: number | null;
  actComposite75: number | null;
}

export interface ExploreUniversityCost {
  tuitionInState: number | null;
  tuitionOutOfState: number | null;
  roomAndBoard: number | null;
  otherExpenses: number | null;
  estimatedOutOfStateCoa: number | null;
}

export interface ExploreUniversityOutcomes {
  gradRate6yr: number | null;
  retentionRate: number | null;
  undergradEnrollment: number | null;
}

export interface ExploreUniversityAcademics {
  bachelorMajorCount: number;
  topCipFamilies: string[];
}

export interface ExploreUniversityProvenance {
  sourceSystem: 'IPEDS';
  academicYear: string;
  releaseKey: string;
  programReleaseKey?: string | null;
  programAcademicYear?: string | null;
  hasCdsData: boolean;
  verificationIds: Record<string, string>;
}

export interface ExploreDataProvenanceSummary {
  sourceSystem: 'IPEDS';
  academicYearLabel: string;
  latestAcademicYear: string;
  releases: string[];
  programReleaseKey: string | null;
  programAcademicYear: string | null;
}

export interface ExploreUniversityItem {
  universityId: string;
  unitId: string | null;
  countryCode: string;
  nameEn: string;
  nameZh: string | null;
  city: string | null;
  state: string | null;
  controlType: ControlType;
  rankingUsNews: number | null;
  rankingQs: number | null;
  admissions: ExploreUniversityAdmissions;
  cost: ExploreUniversityCost;
  outcomes: ExploreUniversityOutcomes;
  academics: ExploreUniversityAcademics;
  provenance: ExploreUniversityProvenance;
  tierAssessment?: TierAssessment;
  budgetAssessment?: BudgetAssessment;
}

export interface ExploreProgramItem {
  cipCode: string;
  cip2: string;
  displayTitle: string;
  familyNameEn: string;
  familyNameZh: string;
  completionsTotal: number | null;
  standardMajorId: string | null;
  standardMajorName: string | null;
  standardMajorNameZh: string | null;
}

export interface CdsHighlight {
  section: string;
  path: string;
  labelEn: string;
  labelZh: string;
  value: string;
  academicYear: string;
}

export interface ExploreUniversityDetail extends ExploreUniversityItem {
  programs: ExploreProgramItem[];
  cdsHighlights: CdsHighlight[];
}

export interface ExplorePagination {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface ExploreUniversitiesResponse {
  items: ExploreUniversityItem[];
  pagination: ExplorePagination;
}

export interface ExploreFilterStateOption {
  code: string;
  count: number;
}

export interface ExploreFilterCipOption {
  code: string;
  nameEn: string;
  nameZh: string;
  universityCount: number;
  completionsTotal: number;
}

export interface ExploreFilterCoaOption {
  maxUsd: number;
  count: number;
}

export interface ExploreFiltersResponse {
  states: ExploreFilterStateOption[];
  cipFamilies: ExploreFilterCipOption[];
  controlCounts: Record<ControlType, number>;
  coaOptions: ExploreFilterCoaOption[];
  summary: {
    totalUniversities: number;
    rankedCount: number;
    rankRange: { min: number | null; max: number | null };
    withAcceptanceRate: number;
    withSat: number;
    withCoa: number;
    coaRange: {
      min: number | null;
      p25: number | null;
      p50: number | null;
      p75: number | null;
      p90: number | null;
      max: number | null;
    };
    coaPercentiles: { p25: number | null; p50: number | null; p75: number | null };
    acceptancePercentiles: { p25: number | null; p50: number | null; p75: number | null };
    dataProvenance?: ExploreDataProvenanceSummary;
  };
}

export interface ExploreCompareItem extends ExploreUniversityItem {
  topPrograms: ExploreProgramItem[];
}

export interface ExploreCompareResponse {
  items: ExploreCompareItem[];
}

export interface ShortlistItem {
  universityId: string;
  unitId: string | null;
  nameEn: string;
  nameZh: string | null;
  state: string | null;
  controlType: ControlType;
  rankingUsNews: number | null;
  acceptanceRate: number | null;
  estimatedOutOfStateCoa: number | null;
  satTotal25: number | null;
  satTotal75: number | null;
  actComposite25?: number | null;
  actComposite75?: number | null;
  systemTier: AdmissionTier;
  manualTier: Exclude<AdmissionTier, 'UNRATED'> | null;
  note: string;
  addedAt: string;
}

export type ExploreSortKey =
  | 'default'
  | 'usnews_asc'
  | 'accept_asc'
  | 'accept_desc'
  | 'coa_asc'
  | 'grad_desc'
  | 'enrollment_desc';

export type DiscoveryChatMode = 'llm' | 'guided';

export interface ExtractedExploreCriteria {
  q?: string | null;
  cip?: string | null;
  states?: string[];
  control?: ControlType | null;
  maxCoa?: number | null;
  onlyRanked?: boolean | null;
  sort?: ExploreSortKey | null;
  background?: {
    sat?: number | null;
    act?: number | null;
    annualBudgetUsd?: number | null;
  };
  regionNote?: string | null;
  nonUsRegionsMentioned?: string[];
  focusNotes?: string[];
}

export interface DiscoveryCriteriaDelta {
  added: string[];
  updated: string[];
  removed: string[];
  previousMatchCount: number | null;
  currentMatchCount: number;
}

export interface DiscoveryChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  suggestedReplies?: string[];
  mode?: DiscoveryChatMode;
  model?: string | null;
  criteriaDelta?: DiscoveryCriteriaDelta | null;
}

export interface DiscoverySampleSchool {
  universityId: string;
  nameEn: string;
  nameZh: string | null;
  state: string | null;
  controlType?: ControlType | null;
  rankingUsNews: number | null;
  acceptanceRate?: number | null;
  estimatedOutOfStateCoa?: number | null;
}

export interface DiscoveryChatRequest {
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  currentCriteria?: ExtractedExploreCriteria;
  previousMatchCount?: number | null;
  language?: 'zh' | 'zht' | 'en';
}

export interface DiscoveryChatResponse {
  reply: string;
  suggestedReplies: string[];
  extractedCriteria: ExtractedExploreCriteria;
  criteriaDelta?: DiscoveryCriteriaDelta;
  readyToExplore: boolean;
  matchCount: number;
  sampleSchools: DiscoverySampleSchool[];
  mode: DiscoveryChatMode;
  model?: string | null;
}

export interface DiscoveryPreviewResponse {
  matchCount: number;
  sampleSchools: DiscoverySampleSchool[];
}

export interface SharedShortlistInputItem {
  universityId: string;
  manualTier: Exclude<AdmissionTier, 'UNRATED'> | null;
  note: string;
  addedAt?: string;
}

export interface CreateSharedShortlistRequest {
  title?: string;
  familySummary?: string | null;
  background?: StudentBackground | null;
  items: SharedShortlistInputItem[];
}

export interface CreateSharedShortlistResponse {
  token: string;
  sharePath: string;
  title: string;
  itemCount: number;
  createdAt: string;
}

export interface SharedShortlistHydratedItem extends ExploreCompareItem {
  manualTier: Exclude<AdmissionTier, 'UNRATED'> | null;
  effectiveTier: AdmissionTier;
  note: string;
}

export interface SharedShortlistResponse {
  token: string;
  title: string;
  familySummary: string | null;
  background: StudentBackground | null;
  items: SharedShortlistHydratedItem[];
  tierSummary: Record<AdmissionTier, number> & { total: number };
  balanceHintsZh: string[];
  balanceHintsEn: string[];
  viewCount: number;
  createdAt: string;
}
