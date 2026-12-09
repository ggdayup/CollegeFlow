/**
 * @intent: Shared domain contracts for US undergrad exploration, soft tiering, shortlist, conversational discovery, and adaptive guided discovery tree (PRD-011, PRD-309, PRD-312, PRD-313).
 * @hard-gate: Every statistical field maps strictly to verifiable IPEDS/CDS provenance; chat criteria stay 1:1 with `/api/explore/universities` filters; keep types aligned across `server/exploreRoutes.ts`, `server/exploreChat.ts`, `server/exploreGuidedTree.ts`, and `src/pages/*` without fabricating metrics.
 */
export type ControlType = 'PUBLIC' | 'PRIVATE_NONPROFIT';

export type UsCensusRegion = 'NORTHEAST' | 'MIDWEST' | 'SOUTH' | 'WEST';

export type UsNewsCategory = 'NATIONAL' | 'LIBERAL_ARTS';

export type AcceptanceTierBucket = 'ultra' | 'selective' | 'moderate' | 'accessible';

export type CampusSizeBucket = 'tiny' | 'small' | 'medium' | 'large';

export type NicheGradeTier = 'A+' | 'A' | 'A-' | 'B+';

export type AidPerspective = 'international' | 'domestic';

export type AidPolicyFilter =
  | 'intl_need_blind'
  | 'intl_need_aid'
  | 'intl_merit_aid'
  | 'dom_need_blind'
  | 'meets_full_need'
  | 'no_loan';

export interface ExploreAidCoverage {
  netPriceCount: number;
  cdsAidCount: number;
  intlAidCount: number;
  policyVerifiedCount: number;
}

export interface ExploreCoaHistogramBin {
  min: number;
  max: number;
  count: number;
}

export interface ExploreCoaDistribution {
  min: number | null;
  max: number | null;
  actualMin: number | null;
  actualMax: number | null;
  step: number;
  bins: ExploreCoaHistogramBin[];
}

export interface ExploreLiveFacets {
  control: Record<ControlType, number>;
  usnCategory: Record<UsNewsCategory, number>;
  acceptTier: Record<AcceptanceTierBucket, number>;
  size: Record<CampusSizeBucket, number>;
  region: Record<UsCensusRegion, number>;
  states: Record<string, number>;
  nicheGrade: Record<NicheGradeTier, number>;
  gradRateMin: { '85': number; '75': number; '60': number };
  retentionMin: { '90': number; '80': number };
  rankMax: { '20': number; '50': number; '100': number };
  coaMax: { '30000': number; '45000': number; '60000': number; '75000': number };
  coaDistribution?: ExploreCoaDistribution;
  princetonTopics: Record<string, number>;
  aidPolicy: Record<AidPolicyFilter, number>;
  meritAidCount: number;
  aidCoverage: ExploreAidCoverage;
}

export type TieringSensitivity = 'CONSERVATIVE' | 'BALANCED' | 'AGGRESSIVE';

export type AdmissionTier = 'REACH' | 'TARGET' | 'SAFETY' | 'UNRATED';

export type TierDataGap =
  | 'NO_STUDENT_SCORES'
  | 'NO_TEST_PERCENTILES'
  | 'NO_ACCEPTANCE_RATE'
  | 'NO_ADMISSIONS_DATA';

export type BudgetFit = 'WITHIN' | 'STRETCH' | 'OVER' | 'UNKNOWN';

export type InstitutionRankingSource =
  | 'US_NEWS'
  | 'QS'
  | 'THE'
  | 'WSJ'
  | 'NICHE'
  | 'PRINCETON_REVIEW';

export type OrdinalInstitutionRankingSource = Exclude<
  InstitutionRankingSource,
  'PRINCETON_REVIEW'
>;

export type SubjectRankingSource =
  | 'USN_UNDERGRAD'
  | 'QS_SUBJECT'
  | 'CSRANKINGS'
  | 'NICHE_MAJOR';

export type DegreeScope = 'UNDERGRAD' | 'GLOBAL_SUBJECT' | 'RESEARCH' | 'GRADUATE';

export interface RankingSnapshot {
  source: InstitutionRankingSource;
  category: string;
  year: number;
  rankInteger: number | null;
  rankUpper?: number | null;
  rankDisplay?: string | null;
  letterGrade?: string | null;
  score?: number | null;
  totalRanked?: number | null;
  tieCount?: number;
  reviewCount?: number | null;
  isGlobal?: boolean;
  verificationId?: string | null;
  metadataJson?: Record<string, unknown> | null;
}

export type UniversityRankingsSummary = Partial<
  Record<OrdinalInstitutionRankingSource, RankingSnapshot>
>;

export interface PrincetonReviewBadge {
  listKey: string;
  listLabelEn: string;
  listLabelZh: string;
  rank: number;
  year: number;
  verificationId: string;
}

export interface MajorRankingItem {
  source: SubjectRankingSource;
  category: string;
  sourceSubjectName: string;
  degreeScope: DegreeScope;
  cip2: string | null;
  standardMajorId?: string | null;
  rankInteger: number;
  rankUpper?: number | null;
  rankDisplay?: string | null;
  tieCount?: number;
  totalRanked?: number | null;
  year: number;
  snapshotDate?: string | null;
  verificationId: string;
}

export type RankingDivergenceType = 'OVERALL_VS_MAJOR' | 'CROSS_SOURCE';

export type RankingDivergenceSeverity = 'HIGH' | 'MODERATE';

export interface RankingDivergenceCitation {
  source: InstitutionRankingSource | SubjectRankingSource;
  labelEn: string;
  labelZh: string;
  rankDisplay: string;
  year: number;
  percentile?: number | null;
  verificationId?: string | null;
}

export interface RankingDivergenceInsight {
  type: RankingDivergenceType;
  severity: RankingDivergenceSeverity;
  headlineEn: string;
  headlineZh: string;
  explanationEn: string;
  explanationZh: string;
  methodologyCueEn: string;
  methodologyCueZh: string;
  citations: RankingDivergenceCitation[];
}

export interface ExploreRankingSourceSummary {
  source: InstitutionRankingSource;
  count: number;
  latestYear: number | null;
}

export interface ExplorePrincetonTopicOption {
  listKey: string;
  listLabelEn: string;
  listLabelZh: string;
  count: number;
  latestYear: number | null;
}

export interface ExploreMajorRankingSourceSummary {
  source: SubjectRankingSource;
  count: number;
  latestYear: number | null;
  cipFamilies: string[];
}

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

export interface ExploreUniversityFinancialAidSources {
  ipedsSfa?: string;
  ipedsNetPrice?: string;
  cdsH?: string;
  policyAuditId?: string;
}

export interface ExploreUniversityFinancialAid {
  avgNetPrice: number | null;
  avgInstitutionalGrant: number | null;
  pctReceivingGrant: number | null;
  avgNeedBasedGrant: number | null;
  avgFinancialAidPackage: number | null;
  pctNeedMet: number | null;
  offersMeritAid: boolean | null;
  avgMeritAward: number | null;
  intlNeedAidAvailable: boolean | null;
  intlMeritAidAvailable: boolean | null;
  intlAidNotAvailable: boolean | null;
  intlAvgAward: number | null;
  intlAidRecipients: number | null;
  domesticNeedBlind: boolean | null;
  intlNeedBlind: boolean | null;
  meetsFullNeed: boolean | null;
  noLoanPolicy: boolean | null;
  aidDataSources?: ExploreUniversityFinancialAidSources | null;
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
  rankingUsNewsCategory?: string | null;
  rankingQs: number | null;
  rankingThe?: number | null;
  rankingWsj?: number | null;
  rankingNiche?: number | null;
  nicheGrade?: string | null;
  rankingsSummary?: UniversityRankingsSummary | null;
  princetonReviewBadges?: PrincetonReviewBadge[];
  matchedMajorRanking?: MajorRankingItem | null;
  admissions: ExploreUniversityAdmissions;
  cost: ExploreUniversityCost;
  financialAid?: ExploreUniversityFinancialAid;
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
  rankingLineages?: RankingSnapshot[];
  majorRankings?: MajorRankingItem[];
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
  facets?: ExploreLiveFacets;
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
  rankingSources?: ExploreRankingSourceSummary[];
  princetonTopics?: ExplorePrincetonTopicOption[];
  majorRankingSources?: ExploreMajorRankingSourceSummary[];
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
  majorRankings?: MajorRankingItem[];
  divergences?: RankingDivergenceInsight[];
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
  | 'qs_asc'
  | 'the_asc'
  | 'wsj_asc'
  | 'niche_asc'
  | 'niche_grade_asc'
  | 'major_rank_asc'
  | 'accept_asc'
  | 'accept_desc'
  | 'coa_asc'
  | 'grad_desc'
  | 'enrollment_desc'
  | 'net_price_asc'
  | 'avg_grant_desc'
  | 'avg_intl_award_desc'
  | 'avg_merit_award_desc'
  | 'pct_need_met_desc';

export type ExploreMultiSortField =
  | 'usnews'
  | 'qs'
  | 'the'
  | 'wsj'
  | 'niche'
  | 'nicheGrade'
  | 'coa'
  | 'acceptanceRate'
  | 'sat'
  | 'act'
  | 'gradRate6yr'
  | 'retentionRate'
  | 'enrollment'
  | 'majorRank'
  | 'netPrice'
  | 'avgGrant'
  | 'avgIntlAward'
  | 'avgMeritAward'
  | 'pctNeedMet';

export type SortDirection = 'asc' | 'desc';

export interface ExploreMultiSortRule {
  field: ExploreMultiSortField;
  dir: SortDirection;
}

export type DiscoveryChatMode = 'llm' | 'guided';

export type DiscoveryChatSurface = 'home' | 'explore';

export type GuidedSplitAxis =
  | 'budget'
  | 'school_type'
  | 'selectivity_outcomes'
  | 'major_cluster'
  | 'financial_aid'
  | 'ranking_tier'
  | 'region';

export type DiscoveryPillKind =
  | 'split'
  | 'proxy_split'
  | 'skip'
  | 'explain'
  | 'action'
  | 'relax';

export type ParentClarityStage =
  | 'blank_slate'
  | 'vague_anxiety'
  | 'partial_criteria'
  | 'targeted_refinement';

export type QualitativeAnxietyTag =
  | 'cost_roi'
  | 'nurturing_small_env'
  | 'undecided_major'
  | 'admission_pressure'
  | 'prestige_vs_fit'
  | 'safety_location';

export type DiscoveryGuidanceStage =
  | 'exploring'
  | 'converged'
  | 'compare'
  | 'zero_match';

export interface DiscoveryActionPill {
  id: string;
  label: string;
  kind: DiscoveryPillKind;
  axis?: GuidedSplitAxis;
  count?: number | null;
  actionPatch?: ExtractedExploreCriteria;
  clearFields?: string[];
  skipAxis?: GuidedSplitAxis;
  explainAxis?: GuidedSplitAxis;
  navigateToExplore?: boolean;
}

export interface DiscoveryPillActionPayload {
  id?: string;
  kind: DiscoveryPillKind;
  axis?: GuidedSplitAxis;
  actionPatch?: ExtractedExploreCriteria;
  clearFields?: string[];
  skipAxis?: GuidedSplitAxis;
  explainAxis?: GuidedSplitAxis;
}

export interface ExtractedExploreCriteria {
  q?: string | null;
  cip?: string | null;
  states?: string[];
  regions?: UsCensusRegion[];
  control?: ControlType | null;
  usnCategories?: UsNewsCategory[];
  minCoa?: number | null;
  maxCoa?: number | null;
  acceptTiers?: AcceptanceTierBucket[];
  satMin?: number | null;
  satMax?: number | null;
  actMin?: number | null;
  actMax?: number | null;
  sizes?: CampusSizeBucket[];
  nicheGrades?: NicheGradeTier[];
  gradRateMin?: number | null;
  retentionMin?: number | null;
  rankMax?: number | null;
  onlyRanked?: boolean | null;
  majorRankingSource?: SubjectRankingSource | null;
  princetonTopics?: string[];
  aidPerspective?: AidPerspective | null;
  aidPolicies?: AidPolicyFilter[];
  meritAid?: boolean | null;
  minNetPrice?: number | null;
  maxNetPrice?: number | null;
  minAvgAid?: number | null;
  sort?: ExploreSortKey | null;
  sortBy?: string | null;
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
  changedKeys?: string[];
  previousMatchCount: number | null;
  currentMatchCount: number;
}

export interface DiscoveryChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  suggestedReplies?: string[];
  actionPills?: DiscoveryActionPill[];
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
  surface?: DiscoveryChatSurface;
  visibleUniversityIds?: string[];
  skippedAxes?: GuidedSplitAxis[];
  activeSplitAxis?: GuidedSplitAxis | null;
  pillAction?: DiscoveryPillActionPayload | null;
  effectiveSplitTurns?: number;
}

export interface DiscoveryChatResponse {
  reply: string;
  suggestedReplies: string[];
  actionPills?: DiscoveryActionPill[];
  activeSplitAxis?: GuidedSplitAxis | null;
  skippedAxes?: GuidedSplitAxis[];
  effectiveSplitTurns?: number;
  guidanceStage?: DiscoveryGuidanceStage;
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

export type FamilyReactionKind = 'LIKE' | 'QUESTION' | 'OVER_BUDGET';

export interface FamilyReactionEntry {
  authorName: string;
  clientId: string;
  reaction: FamilyReactionKind;
  updatedAt: string;
}

export interface FamilyCommentEntry {
  id: string;
  universityId: string | null;
  authorName: string;
  body: string;
  createdAt: string;
}

export interface SharedShortlistFeedback {
  reactionsByUniversity: Record<string, FamilyReactionEntry[]>;
  comments: FamilyCommentEntry[];
}

export interface SubmitSharedShortlistFeedbackRequest {
  action: 'react' | 'comment';
  authorName: string;
  clientId?: string;
  universityId?: string | null;
  reaction?: FamilyReactionKind;
  body?: string;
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
  feedback?: SharedShortlistFeedback;
  viewerClientId?: string;
  viewCount: number;
  createdAt: string;
}

export type AiShortlistDraftMode = 'PERSONALIZED' | 'SELECTIVITY_GRADIENT';

export interface AiShortlistDraftItem {
  universityId: string;
  unitId: string | null;
  nameEn: string;
  nameZh: string | null;
  city: string | null;
  state: string | null;
  controlType: ControlType;
  rankingUsNews: number | null;
  rankingUsNewsCategory?: string | null;
  rankingQs: number | null;
  nicheGrade?: string | null;
  admissions: ExploreUniversityAdmissions;
  cost: ExploreUniversityCost;
  financialAid?: ExploreUniversityFinancialAid;
  outcomes: ExploreUniversityOutcomes;
  provenance: ExploreUniversityProvenance;
  recommendedTier: Exclude<AdmissionTier, 'UNRATED'>;
  tierBadgeLabelZh: string;
  tierBadgeLabelEn: string;
  tierAssessment?: TierAssessment;
  budgetAssessment?: BudgetAssessment;
  reasonsZh: string[];
  reasonsEn: string[];
  sourceSummaryZh: string;
  sourceSummaryEn: string;
}

export interface AiShortlistDraftRequest {
  criteria?: ExtractedExploreCriteria;
  background?: StudentBackground | null;
  language?: 'zh' | 'zht' | 'en';
  aidPerspective?: AidPerspective;
  excludeUniversityIds?: string[];
  targetCount?: number;
  focusTier?: Exclude<AdmissionTier, 'UNRATED'> | null;
}

export interface AiShortlistDraftResponse {
  mode: AiShortlistDraftMode;
  candidatePoolTotal: number;
  items: AiShortlistDraftItem[];
  tierCounts: Record<Exclude<AdmissionTier, 'UNRATED'>, number> & { total: number };
  headlineZh: string;
  headlineEn: string;
  summaryZh: string;
  summaryEn: string;
  diagnosticsZh: string[];
  diagnosticsEn: string[];
}
