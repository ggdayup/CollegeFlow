import { toSimplified, toTraditional } from './chineseLocalization.ts';
import type {
  AcceptanceTierBucket,
  AidPerspective,
  AidPolicyFilter,
  CampusSizeBucket,
  ExploreMultiSortField,
  ExploreMultiSortRule,
  NicheGradeTier,
  SortDirection,
  UsCensusRegion,
  UsNewsCategory,
} from '../types/explore.ts';

export interface RegionDefinition {
  code: UsCensusRegion;
  labelZh: string;
  labelEn: string;
  states: readonly string[];
}

export const US_CENSUS_REGIONS: readonly RegionDefinition[] = [
  {
    code: 'NORTHEAST',
    labelZh: '美东 / 东北部',
    labelEn: 'Northeast',
    states: ['CT', 'ME', 'MA', 'NH', 'RI', 'VT', 'NJ', 'NY', 'PA'],
  },
  {
    code: 'WEST',
    labelZh: '美西 / 西部',
    labelEn: 'West',
    states: ['AK', 'AZ', 'CA', 'CO', 'HI', 'ID', 'MT', 'NV', 'NM', 'OR', 'UT', 'WA', 'WY'],
  },
  {
    code: 'MIDWEST',
    labelZh: '中西部',
    labelEn: 'Midwest',
    states: ['IL', 'IN', 'IA', 'KS', 'MI', 'MN', 'MO', 'NE', 'ND', 'OH', 'SD', 'WI'],
  },
  {
    code: 'SOUTH',
    labelZh: '南部',
    labelEn: 'South',
    states: [
      'AL', 'AR', 'DE', 'DC', 'FL', 'GA', 'KY', 'LA', 'MD', 'MS', 'NC', 'OK', 'SC', 'TN', 'TX', 'VA', 'WV',
    ],
  },
] as const;

export const REGION_TO_STATES: Readonly<Record<UsCensusRegion, readonly string[]>> = {
  NORTHEAST: US_CENSUS_REGIONS[0].states,
  WEST: US_CENSUS_REGIONS[1].states,
  MIDWEST: US_CENSUS_REGIONS[2].states,
  SOUTH: US_CENSUS_REGIONS[3].states,
};

export const US_STATE_LABELS: Readonly<Record<string, { zh: string; en: string }>> = {
  AL: { zh: '亚拉巴马州', en: 'Alabama' },
  AK: { zh: '阿拉斯加州', en: 'Alaska' },
  AZ: { zh: '亚利桑那州', en: 'Arizona' },
  AR: { zh: '阿肯色州', en: 'Arkansas' },
  CA: { zh: '加利福尼亚州', en: 'California' },
  CO: { zh: '科罗拉多州', en: 'Colorado' },
  CT: { zh: '康涅狄格州', en: 'Connecticut' },
  DE: { zh: '特拉华州', en: 'Delaware' },
  DC: { zh: '华盛顿特区', en: 'District of Columbia' },
  FL: { zh: '佛罗里达州', en: 'Florida' },
  GA: { zh: '佐治亚州', en: 'Georgia' },
  HI: { zh: '夏威夷州', en: 'Hawaii' },
  ID: { zh: '爱达荷州', en: 'Idaho' },
  IL: { zh: '伊利诺伊州', en: 'Illinois' },
  IN: { zh: '印第安纳州', en: 'Indiana' },
  IA: { zh: '爱荷华州', en: 'Iowa' },
  KS: { zh: '堪萨斯州', en: 'Kansas' },
  KY: { zh: '肯塔基州', en: 'Kentucky' },
  LA: { zh: '路易斯安那州', en: 'Louisiana' },
  ME: { zh: '缅因州', en: 'Maine' },
  MD: { zh: '马里兰州', en: 'Maryland' },
  MA: { zh: '马萨诸塞州', en: 'Massachusetts' },
  MI: { zh: '密歇根州', en: 'Michigan' },
  MN: { zh: '明尼苏达州', en: 'Minnesota' },
  MS: { zh: '密西西比州', en: 'Mississippi' },
  MO: { zh: '密苏里州', en: 'Missouri' },
  MT: { zh: '蒙大拿州', en: 'Montana' },
  NE: { zh: '内布拉斯加州', en: 'Nebraska' },
  NV: { zh: '内华达州', en: 'Nevada' },
  NH: { zh: '新罕布什尔州', en: 'New Hampshire' },
  NJ: { zh: '新泽西州', en: 'New Jersey' },
  NM: { zh: '新墨西哥州', en: 'New Mexico' },
  NY: { zh: '纽约州', en: 'New York' },
  NC: { zh: '北卡罗来纳州', en: 'North Carolina' },
  ND: { zh: '北达科他州', en: 'North Dakota' },
  OH: { zh: '俄亥俄州', en: 'Ohio' },
  OK: { zh: '俄克拉荷马州', en: 'Oklahoma' },
  OR: { zh: '俄勒冈州', en: 'Oregon' },
  PA: { zh: '宾夕法尼亚州', en: 'Pennsylvania' },
  RI: { zh: '罗德岛州', en: 'Rhode Island' },
  SC: { zh: '南卡罗来纳州', en: 'South Carolina' },
  SD: { zh: '南达科他州', en: 'South Dakota' },
  TN: { zh: '田纳西州', en: 'Tennessee' },
  TX: { zh: '德克萨斯州', en: 'Texas' },
  UT: { zh: '犹他州', en: 'Utah' },
  VT: { zh: '佛蒙特州', en: 'Vermont' },
  VA: { zh: '弗吉尼亚州', en: 'Virginia' },
  WA: { zh: '华盛顿州', en: 'Washington' },
  WV: { zh: '西弗吉尼亚州', en: 'West Virginia' },
  WI: { zh: '威斯康星州', en: 'Wisconsin' },
  WY: { zh: '怀俄明州', en: 'Wyoming' },
  PR: { zh: '波多黎各', en: 'Puerto Rico' },
  GU: { zh: '关岛', en: 'Guam' },
  VI: { zh: '美属维尔京群岛', en: 'U.S. Virgin Islands' },
};

export function formatStateLabel(code: string, language: 'zh' | 'zht' | 'en'): string {
  const upper = code.trim().toUpperCase();
  const entry = Object.hasOwn(US_STATE_LABELS, upper) ? US_STATE_LABELS[upper] : undefined;
  if (!entry) return upper;
  if (language === 'en') return `${entry.en} (${upper})`;
  const labelZh = language === 'zht' ? toTraditional(entry.zh) : toSimplified(entry.zh);
  return `${labelZh} (${upper})`;
}

export const USN_CATEGORY_OPTIONS: ReadonlyArray<{
  value: UsNewsCategory;
  labelZh: string;
  labelEn: string;
}> = [
  { value: 'NATIONAL', labelZh: '综合研究型大学 (National)', labelEn: 'National Universities' },
  { value: 'LIBERAL_ARTS', labelZh: '文理学院 (Liberal Arts)', labelEn: 'Liberal Arts Colleges' },
];

export const ACCEPT_TIER_OPTIONS: ReadonlyArray<{
  value: AcceptanceTierBucket;
  labelZh: string;
  labelEn: string;
}> = [
  { value: 'ultra', labelZh: '顶尖精选 (≤ 15%)', labelEn: 'Most Selective (≤ 15%)' },
  { value: 'selective', labelZh: '高选择性 (15%–30%)', labelEn: 'Very Selective (15%–30%)' },
  { value: 'moderate', labelZh: '适中门槛 (30%–50%)', labelEn: 'Selective (30%–50%)' },
  { value: 'accessible', labelZh: '录取友好 (> 50%)', labelEn: 'More Accessible (> 50%)' },
];

export const CAMPUS_SIZE_OPTIONS: ReadonlyArray<{
  value: CampusSizeBucket;
  labelZh: string;
  labelEn: string;
}> = [
  { value: 'tiny', labelZh: '袖珍校园 (< 2,000 人)', labelEn: 'Very Small (< 2,000)' },
  { value: 'small', labelZh: '小型校园 (2,000–5,000 人)', labelEn: 'Small (2,000–5,000)' },
  { value: 'medium', labelZh: '中型校园 (5,000–15,000 人)', labelEn: 'Medium (5,000–15,000)' },
  { value: 'large', labelZh: '大型校园 (≥ 15,000 人)', labelEn: 'Large (15,000+)' },
];

export const NICHE_GRADE_OPTIONS: ReadonlyArray<{
  value: NicheGradeTier;
  labelZh: string;
  labelEn: string;
}> = [
  { value: 'A+', labelZh: 'Niche A+', labelEn: 'Niche A+' },
  { value: 'A', labelZh: 'Niche A', labelEn: 'Niche A' },
  { value: 'A-', labelZh: 'Niche A-', labelEn: 'Niche A-' },
  { value: 'B+', labelZh: 'Niche B+', labelEn: 'Niche B+' },
];

export const GRAD_RATE_OPTIONS: ReadonlyArray<{
  value: string;
  facetKey: '85' | '75' | '60';
  labelZh: string;
  labelEn: string;
}> = [
  { value: '0.85', facetKey: '85', labelZh: '6 年毕业率 ≥ 85%', labelEn: '6-Yr Grad Rate ≥ 85%' },
  { value: '0.75', facetKey: '75', labelZh: '6 年毕业率 ≥ 75%', labelEn: '6-Yr Grad Rate ≥ 75%' },
  { value: '0.60', facetKey: '60', labelZh: '6 年毕业率 ≥ 60%', labelEn: '6-Yr Grad Rate ≥ 60%' },
];

export const RETENTION_OPTIONS: ReadonlyArray<{
  value: string;
  facetKey: '90' | '80';
  labelZh: string;
  labelEn: string;
}> = [
  { value: '0.90', facetKey: '90', labelZh: '大一留存率 ≥ 90%', labelEn: '1st-Yr Retention ≥ 90%' },
  { value: '0.80', facetKey: '80', labelZh: '大一留存率 ≥ 80%', labelEn: '1st-Yr Retention ≥ 80%' },
];

export const RANK_MAX_OPTIONS: ReadonlyArray<{
  value: string;
  facetKey: '20' | '50' | '100';
  labelZh: string;
  labelEn: string;
}> = [
  { value: '20', facetKey: '20', labelZh: '榜单 Top 20', labelEn: 'Top 20' },
  { value: '50', facetKey: '50', labelZh: '榜单 Top 50', labelEn: 'Top 50' },
  { value: '100', facetKey: '100', labelZh: '榜单 Top 100', labelEn: 'Top 100' },
];

export const COA_BUCKET_OPTIONS: ReadonlyArray<{
  maxUsd: string;
  facetKey: '30000' | '45000' | '60000' | '75000';
  labelZh: string;
  labelEn: string;
}> = [
  { maxUsd: '30000', facetKey: '30000', labelZh: '≤ $30K / 年', labelEn: '≤ $30K / yr' },
  { maxUsd: '45000', facetKey: '45000', labelZh: '≤ $45K / 年', labelEn: '≤ $45K / yr' },
  { maxUsd: '60000', facetKey: '60000', labelZh: '≤ $60K / 年', labelEn: '≤ $60K / yr' },
  { maxUsd: '75000', facetKey: '75000', labelZh: '≤ $75K / 年', labelEn: '≤ $75K / yr' },
];

export function resolveAidPerspective(
  raw: string | null | undefined,
  language: 'zh' | 'zht' | 'en'
): AidPerspective {
  if (raw === 'international' || raw === 'domestic') return raw;
  return language === 'en' ? 'domestic' : 'international';
}

export interface AidPolicyOption {
  value: AidPolicyFilter;
  perspective: AidPerspective;
  labelZh: string;
  labelEn: string;
}

export const INTL_AID_POLICY_OPTIONS: readonly AidPolicyOption[] = [
  {
    value: 'intl_need_blind',
    perspective: 'international',
    labelZh: '国际生 Need-Blind',
    labelEn: 'International Need-Blind',
  },
  {
    value: 'intl_need_aid',
    perspective: 'international',
    labelZh: '提供国际生助学金',
    labelEn: 'International Need-Based Aid',
  },
  {
    value: 'intl_merit_aid',
    perspective: 'international',
    labelZh: '提供国际生奖学金',
    labelEn: 'International Merit Aid',
  },
];

export const DOMESTIC_AID_POLICY_OPTIONS: readonly AidPolicyOption[] = [
  {
    value: 'dom_need_blind',
    perspective: 'domestic',
    labelZh: '本土生 Need-Blind',
    labelEn: 'Domestic Need-Blind',
  },
  {
    value: 'meets_full_need',
    perspective: 'domestic',
    labelZh: '满足 100% 需求',
    labelEn: 'Meets 100% Demonstrated Need',
  },
  {
    value: 'no_loan',
    perspective: 'domestic',
    labelZh: '无贷款政策 (No-Loan)',
    labelEn: 'No-Loan Policy',
  },
];

export const ALL_AID_POLICY_OPTIONS: readonly AidPolicyOption[] = [
  ...INTL_AID_POLICY_OPTIONS,
  ...DOMESTIC_AID_POLICY_OPTIONS,
];

export const NET_PRICE_MAX_OPTIONS: ReadonlyArray<{
  value: string;
  labelZh: string;
  labelEn: string;
}> = [
  { value: '20000', labelZh: '≤ $20K', labelEn: '≤ $20K' },
  { value: '30000', labelZh: '≤ $30K', labelEn: '≤ $30K' },
  { value: '45000', labelZh: '≤ $45K', labelEn: '≤ $45K' },
];

export const MIN_AVG_AID_OPTIONS: ReadonlyArray<{
  value: string;
  labelZh: string;
  labelEn: string;
}> = [
  { value: '20000', labelZh: '≥ $20K', labelEn: '≥ $20K' },
  { value: '40000', labelZh: '≥ $40K', labelEn: '≥ $40K' },
  { value: '60000', labelZh: '≥ $60K', labelEn: '≥ $60K' },
];

export interface PopularPreset {
  id: string;
  labelZh: string;
  labelEn: string;
  params: Record<string, string>;
}

export const POPULAR_PRESETS: readonly PopularPreset[] = [
  {
    id: 'top50',
    labelZh: 'Top 50 名校',
    labelEn: 'Top 50 Ranked',
    params: { rankMax: '50' },
  },
  {
    id: 'intl_need_blind',
    labelZh: '国际生 Need-Blind',
    labelEn: 'Intl Need-Blind',
    params: { aidPerspective: 'international', aidPolicy: 'intl_need_blind' },
  },
  {
    id: 'intl_need_aid',
    labelZh: '提供国际生助学金',
    labelEn: 'Intl Need-Based Aid',
    params: { aidPerspective: 'international', aidPolicy: 'intl_need_aid' },
  },
  {
    id: 'merit_aid',
    labelZh: '提供 Merit 奖学金',
    labelEn: 'Offers Merit Scholarships',
    params: { meritAid: '1' },
  },
  {
    id: 'low_net_price',
    labelZh: '低净费用 ≤ $25K',
    labelEn: 'Low Net Price ≤ $25K',
    params: { maxNetPrice: '25000' },
  },
  {
    id: 'high_grad',
    labelZh: '高毕业率 (≥ 85%)',
    labelEn: 'High Grad Rate (≥ 85%)',
    params: { gradRateMin: '0.85' },
  },
  {
    id: 'budget_50k',
    labelZh: '高性价比 (≤ $45K)',
    labelEn: 'Value COA (≤ $45K)',
    params: { maxCoa: '45000' },
  },
  {
    id: 'niche_a',
    labelZh: 'Niche 口碑 A+ / A',
    labelEn: 'Niche A+ / A',
    params: { nicheGrade: 'A+,A' },
  },
  {
    id: 'selective_under_30',
    labelZh: '高选择性 (录取率 ≤ 30%)',
    labelEn: 'Selective (≤ 30% Accept)',
    params: { acceptTier: 'ultra,selective' },
  },
];

export function parseMultiParam(raw: string | null | undefined): string[] {
  if (!raw) return [];
  return Array.from(
    new Set(
      raw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    )
  );
}

export function toggleMultiParam(
  current: URLSearchParams,
  key: string,
  value: string
): URLSearchParams {
  const next = new URLSearchParams(current);
  const items = parseMultiParam(next.get(key));
  const exists = items.includes(value);
  const updated = exists ? items.filter((v) => v !== value) : [...items, value];
  if (updated.length > 0) {
    next.set(key, updated.join(','));
  } else {
    next.delete(key);
  }
  next.delete('page');
  return next;
}

export interface MultiSortFieldMeta {
  field: ExploreMultiSortField;
  labelZh: string;
  labelEn: string;
  defaultDir: SortDirection;
  ascLabelZh: string;
  descLabelZh: string;
  ascLabelEn: string;
  descLabelEn: string;
}

export const MULTI_SORT_FIELD_META: Readonly<Record<ExploreMultiSortField, MultiSortFieldMeta>> = {
  usnews: {
    field: 'usnews',
    labelZh: 'U.S. News 排名',
    labelEn: 'U.S. News Rank',
    defaultDir: 'asc',
    ascLabelZh: '高→低 (#1优先)',
    descLabelZh: '低→高',
    ascLabelEn: '#1 first',
    descLabelEn: 'Reverse',
  },
  qs: {
    field: 'qs',
    labelZh: 'QS 世界排名',
    labelEn: 'QS World Rank',
    defaultDir: 'asc',
    ascLabelZh: '高→低 (#1优先)',
    descLabelZh: '低→高',
    ascLabelEn: '#1 first',
    descLabelEn: 'Reverse',
  },
  the: {
    field: 'the',
    labelZh: 'THE 世界排名',
    labelEn: 'THE World Rank',
    defaultDir: 'asc',
    ascLabelZh: '高→低 (#1优先)',
    descLabelZh: '低→高',
    ascLabelEn: '#1 first',
    descLabelEn: 'Reverse',
  },
  wsj: {
    field: 'wsj',
    labelZh: 'WSJ 排名',
    labelEn: 'WSJ Rank',
    defaultDir: 'asc',
    ascLabelZh: '高→低 (#1优先)',
    descLabelZh: '低→高',
    ascLabelEn: '#1 first',
    descLabelEn: 'Reverse',
  },
  niche: {
    field: 'niche',
    labelZh: 'Niche 排名',
    labelEn: 'Niche Rank',
    defaultDir: 'asc',
    ascLabelZh: '高→低 (#1优先)',
    descLabelZh: '低→高',
    ascLabelEn: '#1 first',
    descLabelEn: 'Reverse',
  },
  nicheGrade: {
    field: 'nicheGrade',
    labelZh: 'Niche 评级',
    labelEn: 'Niche Grade',
    defaultDir: 'asc',
    ascLabelZh: 'A+ 优先',
    descLabelZh: '低→高',
    ascLabelEn: 'A+ first',
    descLabelEn: 'Reverse',
  },
  coa: {
    field: 'coa',
    labelZh: '年度预估费用',
    labelEn: 'Est. Annual COA',
    defaultDir: 'asc',
    ascLabelZh: '低→高',
    descLabelZh: '高→低',
    ascLabelEn: 'Low→High',
    descLabelEn: 'High→Low',
  },
  acceptanceRate: {
    field: 'acceptanceRate',
    labelZh: '录取率',
    labelEn: 'Acceptance Rate',
    defaultDir: 'asc',
    ascLabelZh: '低→高',
    descLabelZh: '高→低',
    ascLabelEn: 'Low→High',
    descLabelEn: 'High→Low',
  },
  sat: {
    field: 'sat',
    labelZh: 'SAT 分数',
    labelEn: 'SAT Score',
    defaultDir: 'desc',
    ascLabelZh: '低→高',
    descLabelZh: '高→低',
    ascLabelEn: 'Low→High',
    descLabelEn: 'High→Low',
  },
  act: {
    field: 'act',
    labelZh: 'ACT 分数',
    labelEn: 'ACT Score',
    defaultDir: 'desc',
    ascLabelZh: '低→高',
    descLabelZh: '高→低',
    ascLabelEn: 'Low→High',
    descLabelEn: 'High→Low',
  },
  gradRate6yr: {
    field: 'gradRate6yr',
    labelZh: '6 年毕业率',
    labelEn: '6-Yr Grad Rate',
    defaultDir: 'desc',
    ascLabelZh: '低→高',
    descLabelZh: '高→低',
    ascLabelEn: 'Low→High',
    descLabelEn: 'High→Low',
  },
  retentionRate: {
    field: 'retentionRate',
    labelZh: '大一留存率',
    labelEn: '1st-Yr Retention',
    defaultDir: 'desc',
    ascLabelZh: '低→高',
    descLabelZh: '高→低',
    ascLabelEn: 'Low→High',
    descLabelEn: 'High→Low',
  },
  enrollment: {
    field: 'enrollment',
    labelZh: '本科规模',
    labelEn: 'Undergrad Size',
    defaultDir: 'desc',
    ascLabelZh: '小→大',
    descLabelZh: '大→小',
    ascLabelEn: 'Small→Large',
    descLabelEn: 'Large→Small',
  },
  majorRank: {
    field: 'majorRank',
    labelZh: '专业排名',
    labelEn: 'Subject Rank',
    defaultDir: 'asc',
    ascLabelZh: '高→低 (#1优先)',
    descLabelZh: '低→高',
    ascLabelEn: '#1 first',
    descLabelEn: 'Reverse',
  },
  netPrice: {
    field: 'netPrice',
    labelZh: '平均净费用 (Net Price)',
    labelEn: 'Avg Net Price',
    defaultDir: 'asc',
    ascLabelZh: '低→高',
    descLabelZh: '高→低',
    ascLabelEn: 'Low→High',
    descLabelEn: 'High→Low',
  },
  avgGrant: {
    field: 'avgGrant',
    labelZh: '平均助学金 (Grant)',
    labelEn: 'Avg Grant Aid',
    defaultDir: 'desc',
    ascLabelZh: '低→高',
    descLabelZh: '高→低',
    ascLabelEn: 'Low→High',
    descLabelEn: 'High→Low',
  },
  avgIntlAward: {
    field: 'avgIntlAward',
    labelZh: '国际生平均资助',
    labelEn: 'Avg Intl Award',
    defaultDir: 'desc',
    ascLabelZh: '低→高',
    descLabelZh: '高→低',
    ascLabelEn: 'Low→High',
    descLabelEn: 'High→Low',
  },
  avgMeritAward: {
    field: 'avgMeritAward',
    labelZh: 'Merit 平均奖学金',
    labelEn: 'Avg Merit Award',
    defaultDir: 'desc',
    ascLabelZh: '低→高',
    descLabelZh: '高→低',
    ascLabelEn: 'Low→High',
    descLabelEn: 'High→Low',
  },
  pctNeedMet: {
    field: 'pctNeedMet',
    labelZh: '需求满足比例',
    labelEn: '% Need Met',
    defaultDir: 'desc',
    ascLabelZh: '低→高',
    descLabelZh: '高→低',
    ascLabelEn: 'Low→High',
    descLabelEn: 'High→Low',
  },
};

export const ALL_MULTI_SORT_FIELDS: readonly ExploreMultiSortField[] = [
  'usnews',
  'qs',
  'the',
  'wsj',
  'niche',
  'nicheGrade',
  'coa',
  'netPrice',
  'avgIntlAward',
  'avgGrant',
  'avgMeritAward',
  'pctNeedMet',
  'acceptanceRate',
  'gradRate6yr',
  'retentionRate',
  'sat',
  'act',
  'enrollment',
  'majorRank',
] as const;

export const MAX_MULTI_SORT_RULES = 4;

export function parseSortByParam(raw: string | null | undefined): ExploreMultiSortRule[] {
  if (!raw || !raw.trim()) return [];
  const rules: ExploreMultiSortRule[] = [];
  const seen = new Set<ExploreMultiSortField>();

  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const [rawField, rawDir] = trimmed.split(':');
    const field = rawField?.trim() as ExploreMultiSortField;
    if (!field || !Object.hasOwn(MULTI_SORT_FIELD_META, field) || seen.has(field)) {
      continue;
    }
    const dir: SortDirection =
      rawDir?.trim().toLowerCase() === 'asc'
        ? 'asc'
        : rawDir?.trim().toLowerCase() === 'desc'
          ? 'desc'
          : MULTI_SORT_FIELD_META[field].defaultDir;
    seen.add(field);
    rules.push({ field, dir });
    if (rules.length >= MAX_MULTI_SORT_RULES) break;
  }

  return rules;
}

export function serializeSortByParam(rules: readonly ExploreMultiSortRule[]): string {
  const seen = new Set<ExploreMultiSortField>();
  const parts: string[] = [];
  for (const rule of rules) {
    if (!Object.hasOwn(MULTI_SORT_FIELD_META, rule.field) || seen.has(rule.field)) continue;
    seen.add(rule.field);
    parts.push(`${rule.field}:${rule.dir}`);
    if (parts.length >= MAX_MULTI_SORT_RULES) break;
  }
  return parts.join(',');
}

const LEGACY_SORT_TO_RULE_MAP: Readonly<Record<string, ExploreMultiSortRule>> = {
  usnews_asc: { field: 'usnews', dir: 'asc' },
  qs_asc: { field: 'qs', dir: 'asc' },
  the_asc: { field: 'the', dir: 'asc' },
  wsj_asc: { field: 'wsj', dir: 'asc' },
  niche_asc: { field: 'niche', dir: 'asc' },
  niche_grade_asc: { field: 'nicheGrade', dir: 'asc' },
  major_rank_asc: { field: 'majorRank', dir: 'asc' },
  accept_asc: { field: 'acceptanceRate', dir: 'asc' },
  accept_desc: { field: 'acceptanceRate', dir: 'desc' },
  coa_asc: { field: 'coa', dir: 'asc' },
  coa_desc: { field: 'coa', dir: 'desc' },
  grad_desc: { field: 'gradRate6yr', dir: 'desc' },
  enrollment_desc: { field: 'enrollment', dir: 'desc' },
  net_price_asc: { field: 'netPrice', dir: 'asc' },
  avg_grant_desc: { field: 'avgGrant', dir: 'desc' },
  avg_intl_award_desc: { field: 'avgIntlAward', dir: 'desc' },
  avg_merit_award_desc: { field: 'avgMeritAward', dir: 'desc' },
  pct_need_met_desc: { field: 'pctNeedMet', dir: 'desc' },
};

export function legacySortToRule(sort: string | null | undefined): ExploreMultiSortRule | null {
  if (!sort) return null;
  const trimmed = sort.trim();
  return Object.hasOwn(LEGACY_SORT_TO_RULE_MAP, trimmed) ? LEGACY_SORT_TO_RULE_MAP[trimmed] : null;
}

export function deriveFilterLinkedSortFields(params: URLSearchParams): ExploreMultiSortField[] {
  const suggested: ExploreMultiSortField[] = [];
  const add = (field: ExploreMultiSortField) => {
    if (!suggested.includes(field)) {
      suggested.push(field);
    }
  };

  if (params.get('minCoa') || params.get('maxCoa')) add('coa');
  if (params.get('minNetPrice') || params.get('maxNetPrice')) add('netPrice');
  if (params.get('meritAid') === '1') add('avgMeritAward');
  const aidPolicies = parseMultiParam(params.get('aidPolicy'));
  if (
    aidPolicies.includes('intl_need_blind') ||
    aidPolicies.includes('intl_need_aid') ||
    aidPolicies.includes('intl_merit_aid')
  ) {
    add('avgIntlAward');
  }
  if (
    aidPolicies.includes('dom_need_blind') ||
    aidPolicies.includes('meets_full_need') ||
    aidPolicies.includes('no_loan')
  ) {
    add('pctNeedMet');
    add('avgGrant');
    add('netPrice');
  }
  if (params.get('minAvgAid')) {
    if (params.get('aidPerspective') === 'domestic') {
      add('avgGrant');
    } else {
      add('avgIntlAward');
    }
  }
  if (params.get('gradRateMin')) add('gradRate6yr');
  if (params.get('retentionMin')) add('retentionRate');
  if (params.get('acceptTier') || params.get('acceptMin') || params.get('acceptMax')) {
    add('acceptanceRate');
  }
  if (params.get('satMin') || params.get('satMax')) add('sat');
  if (params.get('actMin') || params.get('actMax')) add('act');
  if (params.get('size')) add('enrollment');
  if (params.get('nicheGrade')) add('nicheGrade');
  if (params.get('rankMax') || params.get('onlyRanked') === 'true' || params.get('usnCategory')) {
    add('usnews');
  }
  if (params.get('majorRankingSource')) add('majorRank');

  return suggested;
}
