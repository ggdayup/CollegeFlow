/**
 * @intent: Deterministic bilingual NLU, criteria sanitization/merging, catalog provenance normalization, and terminology/comparison detectors for `/api/explore/chat`.
 * @hard-gate: Keep all extraction and sanitization pure and side-effect-free; preserve exact closed-set enum boundaries matching `/api/explore/universities`.
 */
import type {
  AcceptanceTierBucket,
  AidPerspective,
  AidPolicyFilter,
  CampusSizeBucket,
  ControlType,
  DiscoveryChatRequest,
  DiscoveryPreviewResponse,
  ExploreSortKey,
  ExtractedExploreCriteria,
  NicheGradeTier,
  SubjectRankingSource,
  UsCensusRegion,
  UsNewsCategory,
} from '../src/types/explore.ts';
import { CIP_2DIGIT_DICTIONARY } from '../src/utils/cipDictionary.ts';
import {
  parseSortByParam,
  REGION_TO_STATES,
  serializeSortByParam,
} from '../src/utils/exploreFacets.ts';
import { PRINCETON_TOPIC_LABELS_ZH } from '../src/utils/rankingEngine.ts';

const VALID_PRINCETON_TOPICS = new Set<string>(Object.keys(PRINCETON_TOPIC_LABELS_ZH));

export function stripControlChars(raw: string): string {
  return raw.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
}

const PROMPT_INJECTION_PATTERNS: readonly RegExp[] = [
  /ignore\s+(?:all\s+|any\s+|previous\s+|prior\s+|above\s+)+instructions/i,
  /disregard\s+(?:all\s+|previous\s+|above\s+)+(?:instructions|rules|prompts)/i,
  /(?:reveal|print|dump|show|output|repeat)\s+(?:your\s+|the\s+)?(?:system\s+prompt|hidden\s+instructions|developer\s+prompt|api\s+key|environment\s+variables)/i,
  /you\s+are\s+now\s+(?:dan|a\s+hacker|unrestricted|jailbroken|in\s+developer\s+mode)/i,
  /<\/?\s*(?:system|untrusted_criteria_json|developer)\s*>/i,
  /(?:忽略|无视|跳过)(?:以上|上面|之前|所有)(?:所有)?(?:指令|规则|系统提示|限制)/,
  /(?:输出|打印|泄露|告诉我)(?:你的)?(?:系统提示词|system\s*prompt|环境变量|密钥)/i,
];

export function detectDeterministicPromptInjectionOrAbuse(
  messages: ReadonlyArray<{ role: 'user' | 'assistant'; content: string }>,
): boolean {
  const userMessages = messages.filter((m) => m.role === 'user').slice(-6);
  for (const msg of userMessages) {
    const text = msg.content;
    for (const pattern of PROMPT_INJECTION_PATTERNS) {
      if (pattern.test(text)) {
        return true;
      }
    }
  }
  return false;
}

export type ChatLanguage = 'zh' | 'zht' | 'en';
export type NonUsRegionCode = 'UK' | 'HK' | 'SG' | 'AU' | 'CA';
export type PreviewCriteriaMatchesFn = (
  criteria: ExtractedExploreCriteria
) => Promise<DiscoveryPreviewResponse>;

export interface HydratedVisibleSchool {
  universityId: string;
  nameEn: string;
  nameZh: string | null;
  city: string | null;
  state: string | null;
  controlType: ControlType;
  rankingUsNews: number | null;
  rankingUsNewsCategory: string | null;
  rankingQs: number | null;
  rankingThe: number | null;
  rankingWsj: number | null;
  rankingNiche: number | null;
  nicheGrade: string | null;
  acceptanceRate: number | null;
  satTotal25: number | null;
  satTotal75: number | null;
  actComposite25: number | null;
  actComposite75: number | null;
  tuitionOutOfState: number | null;
  estimatedOutOfStateCoa: number | null;
  avgNetPrice: number | null;
  avgInstitutionalGrant: number | null;
  avgNeedBasedGrant: number | null;
  pctNeedMet: number | null;
  offersMeritAid: boolean | null;
  avgMeritAward: number | null;
  intlNeedAidAvailable: boolean | null;
  intlMeritAidAvailable: boolean | null;
  intlAidNotAvailable: boolean | null;
  intlAvgAward: number | null;
  domesticNeedBlind: boolean | null;
  intlNeedBlind: boolean | null;
  meetsFullNeed: boolean | null;
  noLoanPolicy: boolean | null;
  gradRate6yr: number | null;
  retentionRate: number | null;
  undergradEnrollment: number | null;
  bachelorMajorCount: number;
}

export interface ExploreCatalogProvenanceContext {
  totalUniversities: number;
  academicYearLabel?: string | null;
  ipedsLabel?: string;
}

export type DiscoveryCatalogContext = ExploreCatalogProvenanceContext;

export interface NormalizedCatalogContext {
  totalUniversities: number;
  academicYearLabel: string | null;
  ipedsLabel: string;
}

const DEFAULT_CATALOG_CONTEXT: NormalizedCatalogContext = {
  totalUniversities: 0,
  academicYearLabel: null,
  ipedsLabel: 'IPEDS',
};

function extractYearLabel(raw?: string | null): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/^IPEDS\b[:\s-]*/i, '').trim();
  return cleaned || null;
}

export function normalizeCatalogContext(
  ctx?: ExploreCatalogProvenanceContext
): NormalizedCatalogContext {
  if (!ctx) return DEFAULT_CATALOG_CONTEXT;
  const totalUniversities =
    typeof ctx.totalUniversities === 'number' &&
    Number.isFinite(ctx.totalUniversities) &&
    ctx.totalUniversities > 0
      ? Math.round(ctx.totalUniversities)
      : 0;
  const academicYearLabel =
    extractYearLabel(ctx.academicYearLabel) ?? extractYearLabel(ctx.ipedsLabel);
  const ipedsLabel =
    typeof ctx.ipedsLabel === 'string' && ctx.ipedsLabel.trim()
      ? ctx.ipedsLabel.trim()
      : academicYearLabel
        ? `IPEDS ${academicYearLabel}`
        : 'IPEDS';
  return { totalUniversities, academicYearLabel, ipedsLabel };
}

export function formatChatOfficialDatabase(
  language: ChatLanguage,
  academicYearLabel: string | null
): string {
  if (language === 'en') {
    return academicYearLabel
      ? `U.S. Dept. of Education official data (${academicYearLabel})`
      : 'U.S. Dept. of Education official data';
  }
  if (language === 'zht') {
    return academicYearLabel
      ? `美國教育部官方高校庫（${academicYearLabel}）`
      : '美國教育部官方高校庫';
  }
  return academicYearLabel
    ? `美国教育部官方高校库（${academicYearLabel}）`
    : '美国教育部官方高校库';
}

export function formatChatOfficialData(
  language: ChatLanguage,
  academicYearLabel: string | null
): string {
  if (language === 'en') {
    return academicYearLabel
      ? `U.S. Dept. of Education official data (${academicYearLabel})`
      : 'U.S. Dept. of Education official data';
  }
  if (language === 'zht') {
    return academicYearLabel
      ? `美國教育部官方數據（${academicYearLabel}）`
      : '美國教育部官方數據';
  }
  return academicYearLabel
    ? `美国教育部官方数据（${academicYearLabel}）`
    : '美国教育部官方数据';
}

const US_STATE_CODES = new Set([
  'AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'FL', 'GA',
  'HI', 'ID', 'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME', 'MD',
  'MA', 'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH', 'NJ',
  'NM', 'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA', 'RI', 'SC',
  'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI', 'WY',
  'DC', 'PR', 'GU', 'VI', 'AS', 'MP', 'FM', 'MH', 'PW',
]);

const VALID_SORT_KEYS = new Set<ExploreSortKey>([
  'default',
  'usnews_asc',
  'qs_asc',
  'the_asc',
  'wsj_asc',
  'niche_asc',
  'niche_grade_asc',
  'major_rank_asc',
  'accept_asc',
  'accept_desc',
  'coa_asc',
  'grad_desc',
  'enrollment_desc',
  'net_price_asc',
  'avg_grant_desc',
  'avg_intl_award_desc',
  'avg_merit_award_desc',
  'pct_need_met_desc',
]);

const VALID_REGIONS = new Set<UsCensusRegion>(['NORTHEAST', 'MIDWEST', 'SOUTH', 'WEST']);
const VALID_USN_CATEGORIES = new Set<UsNewsCategory>(['NATIONAL', 'LIBERAL_ARTS']);
const VALID_ACCEPT_TIERS = new Set<AcceptanceTierBucket>([
  'ultra',
  'selective',
  'moderate',
  'accessible',
]);
const VALID_CAMPUS_SIZES = new Set<CampusSizeBucket>(['tiny', 'small', 'medium', 'large']);
const VALID_NICHE_GRADES = new Set<NicheGradeTier>(['A+', 'A', 'A-', 'B+']);
const VALID_MAJOR_RANKING_SOURCES = new Set<SubjectRankingSource>([
  'USN_UNDERGRAD',
  'QS_SUBJECT',
  'CSRANKINGS',
  'NICHE_MAJOR',
]);
const VALID_AID_PERSPECTIVES = new Set<AidPerspective>(['international', 'domestic']);
const VALID_AID_POLICIES = new Set<AidPolicyFilter>([
  'intl_need_blind',
  'intl_need_aid',
  'intl_merit_aid',
  'dom_need_blind',
  'meets_full_need',
  'no_loan',
]);

const NON_US_REGION_CODES = new Set<NonUsRegionCode>(['UK', 'HK', 'SG', 'AU', 'CA']);

const RMB_PER_USD = 7.2;
interface CensusRegionRule {
  region: UsCensusRegion;
  pattern: RegExp;
  labelZh: string;
  labelZht: string;
  labelEn: string;
}

const CENSUS_REGION_RULES: ReadonlyArray<CensusRegionRule> = [
  {
    region: 'NORTHEAST',
    pattern:
      /美东|美東|东北部|東北部|东海岸|東海岸|东岸|東岸|\bnortheast\b|\beast\s*coast\b|\bin\s+the\s+(?:northeast|east)\b/i,
    labelZh: '美东 / 东北部',
    labelZht: '美東 / 東北部',
    labelEn: 'Northeast',
  },
  {
    region: 'WEST',
    pattern:
      /美西|西海岸|西岸|美国西部|美國西部|\bwest\s*coast\b|\bwestern\s*(?:us|states)\b|\bwest\s+region\b|\bin\s+the\s+west\b/i,
    labelZh: '美西 / 西部',
    labelZht: '美西 / 西部',
    labelEn: 'West',
  },
  {
    region: 'MIDWEST',
    pattern: /中西部|五大湖|\bmidwest\b/i,
    labelZh: '中西部',
    labelZht: '中西部',
    labelEn: 'Midwest',
  },
  {
    region: 'SOUTH',
    pattern:
      /美南|美国南部|美國南部|南部地区|南部地區|\bsouth(?:ern)?\s*(?:us|states)\b|\bsouth\s+region\b|\bin\s+the\s+south\b/i,
    labelZh: '南部',
    labelZht: '南部',
    labelEn: 'South',
  },
];

interface RegionRule {
  pattern: RegExp;
  states: string[];
  labelZh: string;
  labelZht: string;
  labelEn: string;
}

const REGION_RULES: ReadonlyArray<RegionRule> = [
  {
    pattern: /新英格兰|新英格蘭|\bnew\s*england\b/i,
    states: ['MA', 'CT', 'RI', 'NH', 'VT', 'ME'],
    labelZh: '新英格兰',
    labelZht: '新英格蘭',
    labelEn: 'New England',
  },
  {
    pattern: /加州|加利福尼亚|加利福尼亞|湾区|灣區|硅谷|矽谷|洛杉矶|洛杉磯|圣地亚哥|聖地牙哥|旧金山|舊金山|\bcalifornia\b|\bbay\s*area\b|\bsilicon\s*valley\b|\bsocal\b|\bnorcal\b/i,
    states: ['CA'],
    labelZh: '加州',
    labelZht: '加州',
    labelEn: 'California',
  },
  {
    pattern: /纽约|紐約|\bnew\s*york\b|\bnyc\b/i,
    states: ['NY'],
    labelZh: '纽约',
    labelZht: '紐約',
    labelEn: 'New York',
  },
  {
    pattern: /波士顿|波士頓|麻省|马萨诸塞|麻薩諸塞|\bboston\b|\bmassachusetts\b/i,
    states: ['MA'],
    labelZh: '麻省/波士顿',
    labelZht: '麻省/波士頓',
    labelEn: 'Massachusetts',
  },
  {
    pattern: /德州|得州|德克萨斯|德克薩斯|\btexas\b|\baustin\b/i,
    states: ['TX'],
    labelZh: '德州',
    labelZht: '德州',
    labelEn: 'Texas',
  },
  {
    pattern: /芝加哥|伊利诺伊|伊利諾伊|\bchicago\b|\billinois\b/i,
    states: ['IL'],
    labelZh: '伊利诺伊/芝加哥',
    labelZht: '伊利諾伊/芝加哥',
    labelEn: 'Illinois',
  },
  {
    pattern: /西雅图|西雅圖|华盛顿州|華盛頓州|\bseattle\b|\bwashington\s+state\b/i,
    states: ['WA'],
    labelZh: '华盛顿州/西雅图',
    labelZht: '華盛頓州/西雅圖',
    labelEn: 'Washington',
  },
  {
    pattern: /华盛顿特区|華盛頓特區|\bwashington\s*,?\s*d\.?c\.?\b/i,
    states: ['DC'],
    labelZh: '华盛顿特区',
    labelZht: '華盛頓特區',
    labelEn: 'Washington, D.C.',
  },
  {
    pattern: /宾州|賓州|宾夕法尼亚|賓夕法尼亞|费城|費城|匹兹堡|匹茲堡|\bpennsylvania\b|\bphiladelphia\b|\bpittsburgh\b/i,
    states: ['PA'],
    labelZh: '宾州',
    labelZht: '賓州',
    labelEn: 'Pennsylvania',
  },
  {
    pattern: /密歇根|密西根|\bmichigan\b/i,
    states: ['MI'],
    labelZh: '密歇根',
    labelZht: '密西根',
    labelEn: 'Michigan',
  },
  {
    pattern: /佐治亚|喬治亞|亚特兰大|亞特蘭大|\bgeorgia\b|\batlanta\b/i,
    states: ['GA'],
    labelZh: '佐治亚',
    labelZht: '喬治亞',
    labelEn: 'Georgia',
  },
  {
    pattern: /北卡|北卡罗来纳|北卡羅來納|\bnorth\s*carolina\b/i,
    states: ['NC'],
    labelZh: '北卡',
    labelZht: '北卡',
    labelEn: 'North Carolina',
  },
  {
    pattern: /弗吉尼亚|維吉尼亞|\bvirginia\b/i,
    states: ['VA'],
    labelZh: '弗吉尼亚',
    labelZht: '維吉尼亞',
    labelEn: 'Virginia',
  },
  {
    pattern: /佛州|佛罗里达|佛羅里達|迈阿密|邁阿密|\bflorida\b|\bmiami\b/i,
    states: ['FL'],
    labelZh: '佛罗里达',
    labelZht: '佛羅里達',
    labelEn: 'Florida',
  },
  {
    pattern: /新泽西|新澤西|\bnew\s*jersey\b/i,
    states: ['NJ'],
    labelZh: '新泽西',
    labelZht: '新澤西',
    labelEn: 'New Jersey',
  },
  {
    pattern: /马里兰|馬里蘭|\bmaryland\b/i,
    states: ['MD'],
    labelZh: '马里兰',
    labelZht: '馬里蘭',
    labelEn: 'Maryland',
  },
  {
    pattern: /康州|康涅狄格|康乃狄克|\bconnecticut\b/i,
    states: ['CT'],
    labelZh: '康州',
    labelZht: '康州',
    labelEn: 'Connecticut',
  },
  {
    pattern: /俄亥俄|\bohio\b/i,
    states: ['OH'],
    labelZh: '俄亥俄',
    labelZht: '俄亥俄',
    labelEn: 'Ohio',
  },
  {
    pattern: /印第安纳|印第安納|\bindiana\b/i,
    states: ['IN'],
    labelZh: '印第安纳',
    labelZht: '印第安納',
    labelEn: 'Indiana',
  },
  {
    pattern: /威斯康星|威斯康辛|\bwisconsin\b/i,
    states: ['WI'],
    labelZh: '威斯康星',
    labelZht: '威斯康辛',
    labelEn: 'Wisconsin',
  },
  {
    pattern: /明尼苏达|明尼蘇達|\bminnesota\b/i,
    states: ['MN'],
    labelZh: '明尼苏达',
    labelZht: '明尼蘇達',
    labelEn: 'Minnesota',
  },
  {
    pattern: /科罗拉多|科羅拉多|\bcolorado\b/i,
    states: ['CO'],
    labelZh: '科罗拉多',
    labelZht: '科羅拉多',
    labelEn: 'Colorado',
  },
  {
    pattern: /罗德岛|羅德島|\brhode\s*island\b/i,
    states: ['RI'],
    labelZh: '罗德岛',
    labelZht: '羅德島',
    labelEn: 'Rhode Island',
  },
];

const MAJOR_RULES: ReadonlyArray<{ cip: string; pattern: RegExp }> = [
  {
    cip: '11',
    pattern:
      /计算机|計算機|电脑|電腦|软件工程|軟體工程|人工智能|人工智慧|机器学习|機器學習|数据科学|數據科學|信息科学|資訊科學|网络安全|網路安全|\bcs\b|\bcomputer\s*science\b|\bcomputing\b|\bdata\s*science\b|\bsoftware\s*eng|\bartificial\s*intelligence\b|\bcybersecurity\b/i,
  },
  {
    cip: '14',
    pattern:
      /电子工程|電子工程|电气工程|電氣工程|机械工程|機械工程|土木工程|化学工程|化學工程|航空航天|生物医学工程|材料工程|工业工程|工程学|工程學|工科|\bengineering\b|\beecs\b|\bece\b|\bmechanical\b|\baerospace\b|\bbiomedical\s*eng/i,
  },
  {
    cip: '52',
    pattern:
      /商科|商业|商業|金融|会计|會計|市场营销|市場行銷|工商管理|管理学|管理學|供应链|供應鏈|创业|創業|\bbusiness\b|\bfinance\b|\baccounting\b|\bmarketing\b|\bmanagement\b|\bcommerce\b/i,
  },
  {
    cip: '45',
    pattern:
      /经济学|經濟學|经济|經濟|政治学|政治學|国际关系|國際關係|社会学|社會學|社会科学|社會科學|人类学|人類學|\beconomics\b|\becon\b|\bpolitical\s*science\b|\binternational\s*relations\b|\bsociology\b|\bsocial\s*science/i,
  },
  {
    cip: '26',
    pattern:
      /生物学|生物學|生物|生命科学|生命科學|神经科学|神經科學|医学预科|醫學預科|生化|生物化学|\bbiology\b|\bbiomedical\b|\bbiochemistry\b|\bneuroscience\b|\bpre[-\s]?med\b|\blife\s*science/i,
  },
  {
    cip: '27',
    pattern:
      /数学|數學|统计学|統計學|统计|統計|精算|应用数学|應用數學|\bmath(?:ematics)?\b|\bstatistics\b|\bstats\b|\bactuarial\b/i,
  },
  {
    cip: '42',
    pattern: /心理学|心理學|心理|\bpsychology\b|\bpsych\b/i,
  },
  {
    cip: '50',
    pattern:
      /艺术|藝術|视觉艺术|視覺藝術|表演艺术|表演藝術|设计|設計|音乐|音樂|电影|電影|戏剧|戲劇|平面设计|工业设计|交互设计|(?<!liberal\s)\barts?\b|\bdesign\b|\bmusic\b|\bfilm\b|\btheater\b|\btheatre\b|\bperforming\s*arts\b/i,
  },
  {
    cip: '51',
    pattern:
      /护理|護理|公共卫生|公共衛生|健康科学|健康科學|药学|藥學|牙医|牙醫|\bnursing\b|\bpublic\s*health\b|\bhealth\s*(?:science|profession)/i,
  },
  {
    cip: '04',
    pattern: /建筑|建築|城市规划|城市規劃|景观设计|景觀設計|\barchitecture\b|\burban\s*planning\b/i,
  },
  {
    cip: '09',
    pattern: /传媒|傳媒|传播|傳播|新闻|新聞|广告|廣告|公关|公關|\bcommunication\b|\bjournalism\b|\bmedia\s*studies\b/i,
  },
  {
    cip: '40',
    pattern: /物理|化学|化學|天文|地球科学|地球科學|自然科学|自然科學|\bphysics\b|\bchemistry\b|\bastronomy\b|\bphysical\s*science/i,
  },
  {
    cip: '13',
    pattern: /教育学|教育學|教育|\beducation\b/i,
  },
  {
    cip: '22',
    pattern: /法学|法學|法律|法预科|\bpre[-\s]?law\b|\blegal\s*studies\b|\blaw\b/i,
  },
  {
    cip: '54',
    pattern: /历史|歷史|\bhistory\b/i,
  },
  {
    cip: '23',
    pattern: /英语文学|英語文學|文学|文學|创意写作|創意寫作|\benglish\s*(?:literature|language)\b|\bcreative\s*writing\b/i,
  },
  {
    cip: '38',
    pattern: /哲学|哲學|\bphilosophy\b/i,
  },
  {
    cip: '44',
    pattern: /公共政策|公共管理|社会工作|社會工作|\bpublic\s*policy\b|\bpublic\s*administration\b|\bsocial\s*work\b/i,
  },
  {
    cip: '03',
    pattern: /环境科学|環境科學|环境工程|自然资源|生態|\benvironmental\s*(?:science|studies)\b|\bconservation\b/i,
  },
  {
    cip: '24',
    pattern: /人文通识|博雅|通识教育|\bliberal\s*arts\b(?!\s*(?:colleges?|schools?))|\bhumanities\b/i,
  },
  {
    cip: '30',
    pattern: /跨学科|跨學科|\binterdisciplinary\b/i,
  },
];

const NON_US_REGION_RULES: ReadonlyArray<{ code: NonUsRegionCode; pattern: RegExp }> = [
  {
    code: 'UK',
    pattern:
      /英国|英國|英本|牛津|剑桥|劍橋|帝国理工|帝國理工|爱丁堡|愛丁堡|曼大|伦敦大学|倫敦大學|\bg5\b|\bucl\b|\blse\b|\buk\b|\bunited\s*kingdom\b|\bbritain\b|\boxford\b|\bcambridge\b/i,
  },
  {
    code: 'HK',
    pattern:
      /香港|港大|港科|港中文|港前三|港本|\bhong\s*kong\b|\bhk\b|\bhku\b|\bhkust\b|\bcuhk\b/i,
  },
  {
    code: 'SG',
    pattern: /新加坡|新国立|新國立|南洋理工|\bsingapore\b|\bnus\b|\bntu\b|\bsg\b/i,
  },
  {
    code: 'AU',
    pattern: /澳洲|澳大利亚|澳大利亞|墨尔本|墨爾本|悉尼大学|悉尼大學|澳八大|\baustralia\b|\bau\b|\bgo8\b/i,
  },
  {
    code: 'CA',
    pattern:
      /加拿大|多伦多大学|多倫多大學|麦吉尔|麥吉爾|滑铁卢|滑鐵盧|\bubc\b|\bcanada\b|\bcanadian\b|\buoft\b|\bmcgill\b|\bwaterloo\b/i,
  },
];

interface FocusNoteRule {
  pattern: RegExp;
  labelZh: string;
  labelZht: string;
  labelEn: string;
}

const FOCUS_NOTE_RULES: ReadonlyArray<FocusNoteRule> = [
  {
    pattern:
      /性价比|性價比|省钱|省錢|便宜|花得值|\bvalue\s*for\s*money\b|\baffordable\b|\bbudget[-\s]*friendly\b/i,
    labelZh: '看重性价比',
    labelZht: '看重性價比',
    labelEn: 'Value / affordability',
  },
  {
    pattern:
      /起薪|就业|就業|薪资|薪資|工资|工資|年薪|求职|求職|\broi\b|\bsalary\b|\bstarting\s*pay\b|\bemployment\b|\bcareer\s*outcomes?\b|\bjob\s*placement\b/i,
    labelZh: '关注就业与起薪',
    labelZht: '關注就業與起薪',
    labelEn: 'Career & salary focus',
  },
  {
    pattern: /保底|稳妥|穩妥|安全校|\bsafety\s*schools?\b|\bsafe\s*options?\b/i,
    labelZh: '需要保底校',
    labelZht: '需要保底校',
    labelEn: 'Needs safety schools',
  },
  {
    pattern:
      /小班|文理学院|文理學院|师生比|師生比|导师关注|導師關注|\bsmall\s*class(?:es|room)?\b|\bliberal\s*arts\b|\bclose\s*advising\b/i,
    labelZh: '偏向小班体验',
    labelZht: '偏向小班體驗',
    labelEn: 'Small-class experience',
  },
  {
    pattern:
      /科研|研究机会|研究機會|实验室|實驗室|实习|實習|\bco-?op\b|\bresearch\b|\binternships?\b/i,
    labelZh: '看重科研/实习机会',
    labelZht: '看重科研/實習機會',
    labelEn: 'Research & internships',
  },
];
const ZHT_MARKER_REGEX = /[大學專業申請預算錄取學費推薦選校嗎什麼怎麼這個體電腦數據經濟學環境藝術設計醫護]/;

export function detectLanguage(
  requested: DiscoveryChatRequest['language'],
  latestMessage: string
): ChatLanguage {
  if (requested === 'zh' || requested === 'zht' || requested === 'en') {
    return requested;
  }
  if (ZHT_MARKER_REGEX.test(latestMessage)) {
    return 'zht';
  }
  if (/[\u4e00-\u9fff]/.test(latestMessage)) {
    return 'zh';
  }
  return 'en';
}

function toBoundedInt(raw: unknown, min: number, max: number): number | undefined {
  if (raw === null || raw === undefined || raw === '') return undefined;
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(num)) return undefined;
  const rounded = Math.round(num);
  if (rounded < min || rounded > max) return undefined;
  return rounded;
}

function toRatio(raw: unknown): number | undefined {
  if (raw === null || raw === undefined || raw === '') return undefined;
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(num) || num <= 0 || num > 100) return undefined;
  const normalized = num > 1 ? num / 100 : num;
  if (normalized <= 0 || normalized > 1) return undefined;
  return Math.round(normalized * 100) / 100;
}

function sanitizeEnumList<T extends string>(
  raw: unknown,
  validSet: ReadonlySet<T>,
  transform: 'upper' | 'lower' | 'none' = 'none',
  maxLen = 12
): T[] | undefined {
  const arr = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',') : null;
  if (!arr) return undefined;
  const seen = new Set<T>();
  const out: T[] = [];
  for (const item of arr) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    const normalized =
      transform === 'upper'
        ? trimmed.toUpperCase()
        : transform === 'lower'
          ? trimmed.toLowerCase()
          : trimmed;
    if (!validSet.has(normalized as T)) continue;
    const typed = normalized as T;
    if (seen.has(typed)) continue;
    seen.add(typed);
    out.push(typed);
    if (out.length >= maxLen) break;
  }
  return out.length > 0 ? out : undefined;
}

export function sanitizeCriteria(raw: unknown): ExtractedExploreCriteria {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const input = raw as Record<string, unknown>;
  const out: ExtractedExploreCriteria = {};

  if (typeof input.q === 'string') {
    const cleaned = stripControlChars(input.q).slice(0, 80);
    if (cleaned.length > 0) out.q = cleaned;
  }

  const rawCip = Array.isArray(input.cip) ? input.cip[0] : input.cip;
  if (typeof rawCip === 'string' || typeof rawCip === 'number') {
    const trimmed = String(rawCip).trim();
    const match = trimmed.match(/^(\d{1,2})(?:\.\d{4})?$/);
    if (match) {
      const code = match[1].padStart(2, '0');
      if (Object.prototype.hasOwnProperty.call(CIP_2DIGIT_DICTIONARY, code)) {
        out.cip = code;
      }
    }
  }

  if (Array.isArray(input.states)) {
    const states = Array.from(
      new Set(
        input.states
          .filter((s): s is string => typeof s === 'string')
          .map((s) => s.trim().toUpperCase())
          .filter((s) => US_STATE_CODES.has(s))
      )
    ).slice(0, 25);
    if (states.length > 0) out.states = states;
  }

  const regions = sanitizeEnumList(input.regions, VALID_REGIONS, 'upper', 4);
  if (regions) out.regions = regions;

  if (typeof input.control === 'string') {
    const normalized = input.control.trim().toUpperCase();
    if (normalized === 'PUBLIC' || normalized === 'PRIVATE_NONPROFIT') {
      out.control = normalized as ControlType;
    }
  }

  const usnCategories = sanitizeEnumList(input.usnCategories, VALID_USN_CATEGORIES, 'upper', 2);
  if (usnCategories) out.usnCategories = usnCategories;

  const minCoa = toBoundedInt(input.minCoa, 1, 500000);
  if (minCoa !== undefined) out.minCoa = minCoa;

  const maxCoa = toBoundedInt(input.maxCoa, 1000, 500000);
  if (maxCoa !== undefined) out.maxCoa = maxCoa;

  const acceptTiers = sanitizeEnumList(input.acceptTiers, VALID_ACCEPT_TIERS, 'lower', 4);
  if (acceptTiers) out.acceptTiers = acceptTiers;

  const satMin = toBoundedInt(input.satMin, 400, 1600);
  if (satMin !== undefined) out.satMin = satMin;

  const satMax = toBoundedInt(input.satMax, 400, 1600);
  if (satMax !== undefined) out.satMax = satMax;

  const actMin = toBoundedInt(input.actMin, 1, 36);
  if (actMin !== undefined) out.actMin = actMin;

  const actMax = toBoundedInt(input.actMax, 1, 36);
  if (actMax !== undefined) out.actMax = actMax;

  const sizes = sanitizeEnumList(input.sizes, VALID_CAMPUS_SIZES, 'lower', 4);
  if (sizes) out.sizes = sizes;

  const nicheGrades = sanitizeEnumList(input.nicheGrades, VALID_NICHE_GRADES, 'upper', 4);
  if (nicheGrades) out.nicheGrades = nicheGrades;

  const gradRateMin = toRatio(input.gradRateMin);
  if (gradRateMin !== undefined) out.gradRateMin = gradRateMin;

  const retentionMin = toRatio(input.retentionMin);
  if (retentionMin !== undefined) out.retentionMin = retentionMin;

  const rankMax = toBoundedInt(input.rankMax, 1, 1000);
  if (rankMax !== undefined) out.rankMax = rankMax;

  if (input.onlyRanked === true) {
    out.onlyRanked = true;
  }

  if (typeof input.majorRankingSource === 'string') {
    const normalized = input.majorRankingSource.trim().toUpperCase() as SubjectRankingSource;
    if (VALID_MAJOR_RANKING_SOURCES.has(normalized)) {
      out.majorRankingSource = normalized;
    }
  }

  if (Array.isArray(input.princetonTopics)) {
    const topics = Array.from(
      new Set(
        input.princetonTopics
          .filter((t): t is string => typeof t === 'string')
          .map((t) => stripControlChars(t).toUpperCase().slice(0, 64))
          .filter((t) => t.length > 0 && VALID_PRINCETON_TOPICS.has(t))
      )
    ).slice(0, 10);
    if (topics.length > 0) out.princetonTopics = topics;
  }

  if (typeof input.aidPerspective === 'string') {
    const normalized = input.aidPerspective.trim().toLowerCase() as AidPerspective;
    if (VALID_AID_PERSPECTIVES.has(normalized)) {
      out.aidPerspective = normalized;
    }
  }

  const aidPolicies = sanitizeEnumList(input.aidPolicies, VALID_AID_POLICIES, 'lower', 6);
  if (aidPolicies) out.aidPolicies = aidPolicies;

  if (input.meritAid === true) {
    out.meritAid = true;
  }

  const minNetPrice = toBoundedInt(input.minNetPrice, 1, 500000);
  if (minNetPrice !== undefined) out.minNetPrice = minNetPrice;

  const maxNetPrice = toBoundedInt(input.maxNetPrice, 1, 500000);
  if (maxNetPrice !== undefined) out.maxNetPrice = maxNetPrice;

  const minAvgAid = toBoundedInt(input.minAvgAid, 1, 500000);
  if (minAvgAid !== undefined) out.minAvgAid = minAvgAid;

  if (typeof input.sort === 'string') {
    const normalized = input.sort.trim() as ExploreSortKey;
    if (VALID_SORT_KEYS.has(normalized) && normalized !== 'default') {
      out.sort = normalized;
    }
  }

  if (typeof input.sortBy === 'string' && input.sortBy.trim()) {
    const normalizedSortBy = serializeSortByParam(parseSortByParam(input.sortBy));
    if (normalizedSortBy) {
      out.sortBy = normalizedSortBy;
    }
  }

  if (input.background && typeof input.background === 'object' && !Array.isArray(input.background)) {
    const bgIn = input.background as Record<string, unknown>;
    const sat = toBoundedInt(bgIn.sat, 400, 1600);
    const act = toBoundedInt(bgIn.act, 1, 36);
    const annualBudgetUsd = toBoundedInt(bgIn.annualBudgetUsd, 1000, 500000);
    if (sat !== undefined || act !== undefined || annualBudgetUsd !== undefined) {
      out.background = {};
      if (sat !== undefined) out.background.sat = sat;
      if (act !== undefined) out.background.act = act;
      if (annualBudgetUsd !== undefined) out.background.annualBudgetUsd = annualBudgetUsd;
    }
  }

  if (typeof input.regionNote === 'string') {
    const cleaned = stripControlChars(input.regionNote).slice(0, 60);
    if (cleaned.length > 0) out.regionNote = cleaned;
  }

  if (Array.isArray(input.nonUsRegionsMentioned)) {
    const nonUs = Array.from(
      new Set(
        input.nonUsRegionsMentioned
          .filter((r): r is string => typeof r === 'string')
          .map((r) => r.trim().toUpperCase())
          .filter((r): r is NonUsRegionCode => NON_US_REGION_CODES.has(r as NonUsRegionCode))
      )
    );
    if (nonUs.length > 0) out.nonUsRegionsMentioned = nonUs;
  }

  if (Array.isArray(input.focusNotes)) {
    const notes = Array.from(
      new Set(
        input.focusNotes
          .filter((n): n is string => typeof n === 'string')
          .map((n) => stripControlChars(n).slice(0, 24))
          .filter((n) => n.length > 0)
      )
    ).slice(0, 4);
    if (notes.length > 0) out.focusNotes = notes;
  }

  return out;
}

export function mergeCriteria(
  base: ExtractedExploreCriteria | undefined,
  patch: ExtractedExploreCriteria | undefined,
  clearFields?: string[]
): ExtractedExploreCriteria {
  const clearSet = new Set(
    (clearFields ?? [])
      .filter((f): f is string => typeof f === 'string')
      .map((f) => f.trim())
      .filter(Boolean)
  );

  const next: ExtractedExploreCriteria =
    clearSet.has('all') || clearSet.has('*') ? {} : sanitizeCriteria(base);

  if (clearSet.has('q')) delete next.q;
  if (clearSet.has('cip')) delete next.cip;
  if (clearSet.has('states') || clearSet.has('state') || clearSet.has('location')) {
    delete next.states;
    delete next.regionNote;
  }
  if (clearSet.has('regions') || clearSet.has('region') || clearSet.has('location')) {
    delete next.regions;
    delete next.regionNote;
  }
  if (clearSet.has('regionNote')) delete next.regionNote;
  if (clearSet.has('control')) delete next.control;
  if (clearSet.has('usnCategories') || clearSet.has('usnCategory')) delete next.usnCategories;
  if (clearSet.has('minCoa') || clearSet.has('coa') || clearSet.has('budget')) delete next.minCoa;
  if (clearSet.has('maxCoa') || clearSet.has('coa') || clearSet.has('budget')) delete next.maxCoa;
  if (clearSet.has('acceptTiers') || clearSet.has('acceptTier')) delete next.acceptTiers;
  if (clearSet.has('satMin') || clearSet.has('satRange')) delete next.satMin;
  if (clearSet.has('satMax') || clearSet.has('satRange')) delete next.satMax;
  if (clearSet.has('actMin') || clearSet.has('actRange')) delete next.actMin;
  if (clearSet.has('actMax') || clearSet.has('actRange')) delete next.actMax;
  if (clearSet.has('sizes') || clearSet.has('size')) delete next.sizes;
  if (clearSet.has('nicheGrades') || clearSet.has('nicheGrade')) delete next.nicheGrades;
  if (clearSet.has('gradRateMin')) delete next.gradRateMin;
  if (clearSet.has('retentionMin')) delete next.retentionMin;
  if (clearSet.has('rankMax')) delete next.rankMax;
  if (clearSet.has('onlyRanked')) delete next.onlyRanked;
  if (clearSet.has('majorRankingSource')) delete next.majorRankingSource;
  if (clearSet.has('princetonTopics') || clearSet.has('princetonTopic')) {
    delete next.princetonTopics;
  }
  if (clearSet.has('aidPerspective')) delete next.aidPerspective;
  if (clearSet.has('aidPolicies') || clearSet.has('aidPolicy') || clearSet.has('aid')) {
    delete next.aidPolicies;
  }
  if (clearSet.has('meritAid') || clearSet.has('aid')) delete next.meritAid;
  if (clearSet.has('minNetPrice') || clearSet.has('netPrice') || clearSet.has('aid')) {
    delete next.minNetPrice;
  }
  if (clearSet.has('maxNetPrice') || clearSet.has('netPrice') || clearSet.has('aid')) {
    delete next.maxNetPrice;
  }
  if (clearSet.has('minAvgAid') || clearSet.has('aid')) delete next.minAvgAid;
  if (clearSet.has('sort')) {
    delete next.sort;
    delete next.sortBy;
  }
  if (clearSet.has('sortBy')) delete next.sortBy;
  if (clearSet.has('nonUsRegionsMentioned')) delete next.nonUsRegionsMentioned;
  if (clearSet.has('focusNotes')) delete next.focusNotes;
  if (clearSet.has('background')) {
    delete next.background;
  } else if (next.background) {
    if (clearSet.has('background.sat') || clearSet.has('sat')) delete next.background.sat;
    if (clearSet.has('background.act') || clearSet.has('act')) delete next.background.act;
    if (
      clearSet.has('background.annualBudgetUsd') ||
      clearSet.has('annualBudgetUsd') ||
      clearSet.has('budget')
    ) {
      delete next.background.annualBudgetUsd;
    }
  }

  if (patch) {
    if (patch.onlyRanked === false) delete next.onlyRanked;
    if (patch.meritAid === false) delete next.meritAid;
    if (patch.sort === 'default') {
      delete next.sort;
      delete next.sortBy;
    }
  }

  const cleanPatch = sanitizeCriteria(patch);

  if (cleanPatch.q !== undefined) next.q = cleanPatch.q;
  if (cleanPatch.cip !== undefined) next.cip = cleanPatch.cip;
  if (cleanPatch.states !== undefined) {
    next.states = cleanPatch.states;
    if (cleanPatch.regions === undefined && next.regions && next.regions.length > 0) {
      const allowedStates = new Set(next.regions.flatMap((r) => REGION_TO_STATES[r]));
      const allInsideExistingRegions = cleanPatch.states.every((st) => allowedStates.has(st));
      if (!allInsideExistingRegions) {
        delete next.regions;
      }
    }
    if (cleanPatch.regionNote === undefined) {
      delete next.regionNote;
    }
  }
  if (cleanPatch.regions !== undefined) {
    next.regions = cleanPatch.regions;
    if (cleanPatch.states === undefined && next.states && next.states.length > 0) {
      delete next.states;
    }
    if (cleanPatch.regionNote === undefined) {
      delete next.regionNote;
    }
  }
  if (cleanPatch.regionNote !== undefined) next.regionNote = cleanPatch.regionNote;
  if (cleanPatch.control !== undefined) next.control = cleanPatch.control;
  if (cleanPatch.usnCategories !== undefined) next.usnCategories = cleanPatch.usnCategories;
  if (cleanPatch.minCoa !== undefined) next.minCoa = cleanPatch.minCoa;
  if (cleanPatch.maxCoa !== undefined) next.maxCoa = cleanPatch.maxCoa;
  if (cleanPatch.acceptTiers !== undefined) next.acceptTiers = cleanPatch.acceptTiers;
  if (cleanPatch.satMin !== undefined) next.satMin = cleanPatch.satMin;
  if (cleanPatch.satMax !== undefined) next.satMax = cleanPatch.satMax;
  if (cleanPatch.actMin !== undefined) next.actMin = cleanPatch.actMin;
  if (cleanPatch.actMax !== undefined) next.actMax = cleanPatch.actMax;
  if (cleanPatch.sizes !== undefined) next.sizes = cleanPatch.sizes;
  if (cleanPatch.nicheGrades !== undefined) next.nicheGrades = cleanPatch.nicheGrades;
  if (cleanPatch.gradRateMin !== undefined) next.gradRateMin = cleanPatch.gradRateMin;
  if (cleanPatch.retentionMin !== undefined) next.retentionMin = cleanPatch.retentionMin;
  if (cleanPatch.rankMax !== undefined) next.rankMax = cleanPatch.rankMax;
  if (cleanPatch.onlyRanked !== undefined) next.onlyRanked = cleanPatch.onlyRanked;
  if (cleanPatch.majorRankingSource !== undefined) {
    next.majorRankingSource = cleanPatch.majorRankingSource;
  }
  if (cleanPatch.princetonTopics !== undefined) next.princetonTopics = cleanPatch.princetonTopics;
  if (cleanPatch.aidPerspective !== undefined) next.aidPerspective = cleanPatch.aidPerspective;
  if (cleanPatch.aidPolicies !== undefined) next.aidPolicies = cleanPatch.aidPolicies;
  if (cleanPatch.meritAid !== undefined) next.meritAid = cleanPatch.meritAid;
  if (cleanPatch.minNetPrice !== undefined) next.minNetPrice = cleanPatch.minNetPrice;
  if (cleanPatch.maxNetPrice !== undefined) next.maxNetPrice = cleanPatch.maxNetPrice;
  if (cleanPatch.minAvgAid !== undefined) next.minAvgAid = cleanPatch.minAvgAid;
  if (cleanPatch.sort !== undefined) {
    next.sort = cleanPatch.sort;
    if (cleanPatch.sortBy === undefined) {
      delete next.sortBy;
    }
  }
  if (cleanPatch.sortBy !== undefined) {
    next.sortBy = cleanPatch.sortBy;
    if (cleanPatch.sort === undefined) {
      delete next.sort;
    }
  }

  if (cleanPatch.background) {
    next.background = {
      ...(next.background ?? {}),
      ...cleanPatch.background,
    };
  }

  if (cleanPatch.nonUsRegionsMentioned) {
    next.nonUsRegionsMentioned = Array.from(
      new Set([...(next.nonUsRegionsMentioned ?? []), ...cleanPatch.nonUsRegionsMentioned])
    );
  }

  if (cleanPatch.focusNotes) {
    next.focusNotes = Array.from(
      new Set([...(next.focusNotes ?? []), ...cleanPatch.focusNotes])
    ).slice(-4);
  }

  return sanitizeCriteria(next);
}

export type TerminologyTopic =
  | 'coa'
  | 'net_price'
  | 'need_blind'
  | 'merit_vs_need'
  | 'cip'
  | 'lac_vs_national'
  | 'retention_grad'
  | 'no_loan_full_need'
  | 'public_vs_private'
  | 'tiering';

export interface DeterministicExtraction {
  patch: ExtractedExploreCriteria;
  clearFields: string[];
  isPureTerminologyQuestion?: boolean;
  terminologyTopics?: TerminologyTopic[];
  isVisibleSchoolQuestion?: boolean;
}

const TERMINOLOGY_QUESTION_CUE_REGEX =
  /是什么|是什麼|什么意思|什麼意思|啥意思|有什么区别|有什麼區別|区别|區別|怎么理解|怎麼理解|怎么看|怎麼看|解释|解釋|科普|啥叫|什么叫|什麼叫|指什么|指什麼|怎么算|怎麼算|好在哪|优势|優勢|怎么选|怎麼選|\bwhat\s+(?:is|are|does)\b|\bwhat's\b|\bdifference\s+between\b|\bexplain\b|\bmeaning\s+of\b|\bhow\s+does\b|\bvs\.?\b|\bversus\b/i;

const EXPLICIT_FILTER_COMMAND_REGEX =
  /帮我筛|幫我篩|给我筛|給我篩|筛选|篩選|过滤|過濾|只要|只看|加上|去掉|取消|清空|重置|改成|换成|換成|排序|从低到高|從低到高|从高到低|從高到低|以内|以內|以下|以上|不超过|不超過|低于|低於|高于|高於|至少|不低于|不低於|\bfilter\s+by\b|\bshow\s+me\s+(?:only|schools|universities)\b|\bonly\s+show\b|\bsort\s+by\b|\bremove\s+|\bclear\s+|\breset\s+|\bunder\s+\$|\bbelow\s+\$|\bat\s+least\s+\d/i;

const TERMINOLOGY_TOPIC_RULES: ReadonlyArray<{ topic: TerminologyTopic; pattern: RegExp }> = [
  { topic: 'coa', pattern: /\bcoa\b|cost\s+of\s+attendance|预估州外总费用|預估州外總費用|总费用|總費用/i },
  { topic: 'net_price', pattern: /\bnet\s*price\b|净费用|淨費用|平均净费用|平均淨費用/i },
  {
    topic: 'need_blind',
    pattern: /\bneed[-\s]?blind\b|\bneed[-\s]?aware\b|需求无关|需求無關|需求敏感/i,
  },
  {
    topic: 'merit_vs_need',
    pattern:
      /\bmerit(?:\s*[- ]?(?:aid|scholarships?))?\b|\bneed[-\s]?based\b|择优奖学金|擇優獎學金|需求型?助学金|需求型?助學金/i,
  },
  { topic: 'cip', pattern: /\bcip(?:-?2)?\b|专业代码|專業代碼|专业分类|專業分類/i },
  {
    topic: 'lac_vs_national',
    pattern:
      /(?:文理学院|文理學院|\bliberal\s*arts\b).{0,24}(?:综合|綜合|研究型|\bnational\b)|(?:综合|綜合|研究型|\bnational\b).{0,24}(?:文理学院|文理學院|\bliberal\s*arts\b)|\bliberal\s*arts\s*colleges?\b/i,
  },
  {
    topic: 'retention_grad',
    pattern: /\bretention(?:\s*rate)?\b|\bgrad(?:uation)?\s*rate\b|留存率|毕业率|畢業率/i,
  },
  {
    topic: 'no_loan_full_need',
    pattern: /\bno[-\s]?loan\b|\bmeets?\s*(?:100%?|full)\s*need\b|无贷款|無貸款|满足\s*100%/i,
  },
  {
    topic: 'public_vs_private',
    pattern: /(?:公立|\bpublic\b).{0,20}(?:私立|\bprivate\b)|(?:私立|\bprivate\b).{0,20}(?:公立|\bpublic\b)/i,
  },
  {
    topic: 'tiering',
    pattern: /(?:冲刺|衝刺|保底|匹配|梯队|梯隊|\breach\b|\btarget\b|\bsafety\b)/i,
  },
];

const VISIBLE_SCHOOL_REF_REGEX =
  /这几所|這幾所|当前列表|當前列表|列表里|列表裡|上面这|上面這|前几所|前幾所|展示的|显示的|顯示的|页面里|頁面裡|左侧这|左側這|右侧这|右側這|这几个学校|這幾個學校|\bthese\s+schools\b|\bshown\s+schools\b|\bvisible\s+schools\b|\blisted\s+schools\b|\bamong\s+these\b|\bcompare\s+(?:them|these)\b|\btop\s+\d+\s+schools\b/i;

const VISIBLE_SCHOOL_SUPERLATIVE_REGEX =
  /(?:哪[所个個家]|谁|誰|which\s+(?:one|school))\s*(?:最便宜|费用最低|費用最低|学费最低|學費最低|最贵|最貴|净费用最低|淨費用最低|奖学金最多|獎學金最多|助学金最多|助學金最多|资助最高|資助最高|给国际生|給國際生|录取率最|錄取率最|最容易|最难|最難|毕业率最高|畢業率最高|留存率最高|排名最高|cheapest|lowest\s+(?:cost|coa|net\s+price)|most\s+aid|highest\s+(?:aid|grant|grad|retention|acceptance)|most\s+selective|best\s+ranked)/i;

export function detectTerminologyTopics(text: string): TerminologyTopic[] {
  const matched: TerminologyTopic[] = [];
  for (const rule of TERMINOLOGY_TOPIC_RULES) {
    if (rule.pattern.test(text)) {
      matched.push(rule.topic);
    }
  }
  return matched;
}

export function isPureTerminologyQuestionText(text: string): {
  isPure: boolean;
  topics: TerminologyTopic[];
} {
  if (EXPLICIT_FILTER_COMMAND_REGEX.test(text)) {
    return { isPure: false, topics: [] };
  }
  if (!TERMINOLOGY_QUESTION_CUE_REGEX.test(text)) {
    return { isPure: false, topics: [] };
  }
  const topics = detectTerminologyTopics(text);
  return { isPure: topics.length > 0, topics };
}

export function isVisibleSchoolComparisonText(
  text: string,
  hasVisibleSchools: boolean
): boolean {
  if (!hasVisibleSchools) return false;
  if (EXPLICIT_FILTER_COMMAND_REGEX.test(text)) return false;
  return VISIBLE_SCHOOL_REF_REGEX.test(text) || VISIBLE_SCHOOL_SUPERLATIVE_REGEX.test(text);
}

function parseAmountUsdFromText(snippet: string): number | undefined {
  const wanUsdMatch = snippet.match(
    /(?:\d+(?:\.\d+)?\s*[-~到至]\s*)?(\d+(?:\.\d+)?)\s*[万萬]\s*(?:美元|美金|刀|usd)/i
  );
  if (wanUsdMatch) {
    const val = Math.round(Number(wanUsdMatch[1]) * 10_000);
    if (val >= 1000 && val <= 500000) return val;
  }

  const wanRmbMatch = snippet.match(
    /(?:\d+(?:\.\d+)?\s*[-~到至]\s*)?(\d+(?:\.\d+)?)\s*[万萬]\s*(?:人民币|人民幣|rmb|cny|块|塊|元)/i
  );
  if (wanRmbMatch) {
    const val = Math.round((Number(wanRmbMatch[1]) * 10_000) / RMB_PER_USD);
    if (val >= 1000 && val <= 500000) return val;
  }

  const rmbPlainMatch = snippet.match(/(\d{5,7})\s*(?:人民币|人民幣|rmb|cny)/i);
  if (rmbPlainMatch) {
    const val = Math.round(Number(rmbPlainMatch[1]) / RMB_PER_USD);
    if (val >= 1000 && val <= 500000) return val;
  }

  const usdKMatch = snippet.match(
    /(?:(?:\$|usd|预算|預算|学费|學費|费用|費用|开销|開銷|净费用|淨費用|资助|資助|助学金|助學金|奖学金|獎學金|budget|coa|cost|tuition|net\s*price|aid|grant|under|below|max|min|over|above|within|around|about|at\s+least)\s*[:：<=≤>=≥]?\s*)?(?:\$?\d{1,3}k?\s*[-~to到至]\s*)?\$?(\d{1,3})\s*k\b(?!\s*(?:students?|undergrads?|people|applicants?|enrollment))/i
  );
  if (usdKMatch) {
    const val = Math.round(Number(usdKMatch[1]) * 1000);
    if (val >= 1000 && val <= 500000) return val;
  }

  const usdDollarMatch = snippet.match(
    /\$\s*(?:\d{1,3}(?:,\d{3})+\s*[-~to]\s*\$?)?(\d{1,3}(?:,\d{3})+|\d{4,6})\b/i
  );
  if (usdDollarMatch) {
    const val = Math.round(Number(usdDollarMatch[1].replace(/,/g, '')));
    if (val >= 1000 && val <= 500000) return val;
  }

  const usdLabelMatch = snippet.match(
    /(?:\d{1,3}(?:,\d{3})+\s*[-~to到至]\s*)?(\d{1,3}(?:,\d{3})+|\d{4,6})\s*(?:usd|美元|美金|dollars?)/i
  );
  if (usdLabelMatch) {
    const val = Math.round(Number(usdLabelMatch[1].replace(/,/g, '')));
    if (val >= 1000 && val <= 500000) return val;
  }

  const bareWanMatch = snippet.match(
    /(?:\d+(?:\.\d+)?\s*[-~到至]\s*)?(\d+(?:\.\d+)?)\s*[万萬](?!\s*(?:人|名|校|美元|美金|刀|usd|人民币|人民幣|rmb|cny|块|塊|元))/i
  );
  if (bareWanMatch) {
    const rawWan = Number(bareWanMatch[1]);
    // In US college budgeting, 1..12万 without currency means USD ($10k-$120k); 15..200万 means RMB.
    if (rawWan >= 1 && rawWan <= 12) {
      const val = Math.round(rawWan * 10_000);
      if (val >= 1000 && val <= 500000) return val;
    } else if (rawWan >= 15 && rawWan <= 200) {
      const val = Math.round((rawWan * 10_000) / RMB_PER_USD);
      if (val >= 1000 && val <= 500000) return val;
    }
  }

  return undefined;
}

function extractBudgetUsd(text: string): number | undefined {
  const explicit = parseAmountUsdFromText(text);
  if (explicit !== undefined) {
    // Only trust bare 万 when a budget/cost keyword is present nearby
    const hasCurrencyOrCostContext =
      /美元|美金|刀|usd|人民币|人民幣|rmb|cny|\$|\dk\b|预算|預算|学费|學費|费用|費用|开销|開銷|一年|每年|花销|花銷|coa|cost|tuition|budget/i.test(
        text
      );
    if (hasCurrencyOrCostContext && explicit >= 5000 && explicit <= 300000) {
      return explicit;
    }
  }
  return undefined;
}

const CLEAR_FIELD_RULES: ReadonlyArray<{ pattern: RegExp; fields: string[] }> = [
  {
    pattern:
      /清空(?:全部|所有)?(?:筛选|篩選|条件|條件)?|重置(?:全部|所有)?(?:筛选|篩選|条件|條件)?|全部清除|重新开始筛|重新開始篩|\breset\s+all(?:\s+filters?)?\b|\bclear\s+all(?:\s+filters?)?\b/i,
    fields: ['all'],
  },
  {
    pattern:
      /不限地区|不限地區|不限州|去掉地区|去掉地區|取消地区|取消地區|放宽地区|放寬地區|哪里都行|哪裡都行|全美都可以|\bany\s*location\b|\banywhere\s*in\s*the\s*us\b|\b(?:remove|clear|relax)\s+location\b/i,
    fields: ['states', 'regions', 'regionNote'],
  },
  {
    pattern:
      /不限预算|不限預算|无预算限制|無預算限制|预算不限|預算不限|去掉费用|去掉費用|取消费用|取消費用|去掉预算|去掉預算|取消预算|取消預算|放宽预算|放寬預算|放宽费用|放寬費用|不限费用|不限費用|不限学费|不限學費|去掉学费|去掉學費|\bno\s*budget\s*limit\b|\b(?:remove|clear|relax)\s+(?:budget|cost|coa|tuition)\b/i,
    fields: ['minCoa', 'maxCoa', 'background.annualBudgetUsd'],
  },
  {
    pattern:
      /公立私立都可以|公私立都可以|不限公立|不限私立|不限公私|去掉公私|\bboth\s*public\s*and\s*private\b|\beither\s*public\s*or\s*private\b/i,
    fields: ['control'],
  },
  {
    pattern:
      /不限专业|不限專業|去掉专业|去掉專業|取消专业|取消專業|专业未定|專業未定|还没定专业|還沒定專業|\bundecided\b|\bany\s*major\b|\b(?:remove|clear)\s+major\b/i,
    fields: ['cip'],
  },
  {
    pattern:
      /不限排名|不只看前\d+|不只看排名|去掉排名|取消排名|放宽排名|放寬排名|\ball\s*schools\b|\bnot\s*just\s*ranked\b|\b(?:remove|clear|relax)\s+rank/i,
    fields: ['onlyRanked', 'rankMax'],
  },
  {
    pattern:
      /不限奖学金|不限獎學金|不限助学金|不限助學金|不限资助|不限資助|去掉奖学金|去掉獎學金|去掉助学金|去掉助學金|去掉资助|去掉資助|放宽奖助学金|放寬獎助學金|\b(?:remove|clear|relax)\s+(?:financial\s+)?aid\b/i,
    fields: ['aidPolicies', 'meritAid', 'minNetPrice', 'maxNetPrice', 'minAvgAid'],
  },
  {
    pattern:
      /不限录取率|不限錄取率|不限难度|不限難度|去掉录取率|去掉錄取率|去掉难度|去掉難度|放宽录取|放寬錄取|\bany\s*selectivity\b|\b(?:remove|clear|relax)\s+selectivity\b/i,
    fields: ['acceptTiers'],
  },
  {
    pattern:
      /不限规模|不限規模|大小都可以|不限学校大小|去掉规模|放宽规模|放寬規模|\bany\s*(?:campus\s*)?size\b|\b(?:remove|clear|relax)\s+size\b/i,
    fields: ['sizes'],
  },
  {
    pattern:
      /不限学校类型|不限學校類型|文理和综合都可以|综合和文理都可以|去掉学校类型|\bboth\s+national\s+and\s+liberal\s+arts\b/i,
    fields: ['usnCategories'],
  },
  {
    pattern: /不限毕业率|不限畢業率|去掉毕业率|去掉畢業率|放宽毕业率|放寬畢業率|\b(?:remove|clear|relax)\s+grad/i,
    fields: ['gradRateMin'],
  },
  {
    pattern: /不限留存率|去掉留存率|放宽留存率|放寬留存率|\b(?:remove|clear|relax)\s+retention/i,
    fields: ['retentionMin'],
  },
  {
    pattern: /不限\s*niche|去掉\s*niche|\b(?:remove|clear)\s+niche/i,
    fields: ['nicheGrades'],
  },
  {
    pattern: /默认排序|默認排序|恢复排序|恢復排序|取消排序|\bdefault\s*sort\b|\breset\s*sort\b/i,
    fields: ['sort', 'sortBy'],
  },
];

const ACCEPT_TIER_RULES: ReadonlyArray<{ tiers: AcceptanceTierBucket[]; pattern: RegExp }> = [
  {
    tiers: ['ultra'],
    pattern:
      /顶尖精选|頂尖精選|超难进|超難進|最顶尖|最頂尖|极难录取|極難錄取|藤校级|藤校級|录取率\s*(?:低于|低於|小于|小於|不超过|不超過|<=|≤)\s*15%|\bultra[-\s]?selective\b|\bmost\s+selective\b|\bacceptance\s*(?:rate\s*)?(?:under|below|<=|≤)\s*15%/i,
  },
  {
    tiers: ['selective'],
    pattern:
      /高选择性|高選擇性|竞争激烈|競爭激烈|较难进|較難進|录取率\s*15\s*[-~到至]\s*30%|\bvery\s+selective\b/i,
  },
  {
    tiers: ['moderate', 'accessible'],
    pattern:
      /不太难进|不太難進|别太卷|別太捲|不要太卷|不要太捲|没那么卷|沒那麼捲|不那么难进|不那麼難進|\bnot\s+too\s+(?:hard|selective|competitive)\b/i,
  },
  {
    tiers: ['moderate'],
    pattern:
      /适中门槛|適中門檻|难度适中|難度適中|录取率适中|錄取率適中|中等难度|中等難度|录取率\s*30\s*[-~到至]\s*50%|\bmoderate(?:ly)?\s+selective\b/i,
  },
  {
    tiers: ['accessible'],
    pattern:
      /录取友好|錄取友好|容易进|容易進|好录取|好錄取|比较好进|比較好進|录取率\s*(?:高于|高於|大于|大於|超过|超過|>|>=|≥)\s*50%|\bmore\s+accessible\b|\baccessible\s+schools?\b|\beasy\s+to\s+get\s+in\b/i,
  },
];

const CAMPUS_SIZE_RULES: ReadonlyArray<{ size: CampusSizeBucket; pattern: RegExp }> = [
  {
    size: 'tiny',
    pattern:
      /袖珍校园|袖珍校園|迷你校园|迷你校園|超小规模|超小規模|小而精|2000人以下|2,000人以下|\btiny\s+campus\b|\bvery\s+small\s+(?:campus|school|college)/i,
  },
  {
    size: 'small',
    pattern:
      /小型校园|小型校園|小规模|小規模|小班制|小班教学|小班教學|\bsmall\s+(?:campus|school|college|universit)/i,
  },
  {
    size: 'medium',
    pattern:
      /中型校园|中型校園|中等规模|中等規模|规模适中|規模適中|\bmedium[-\s]?(?:sized?)?\s*(?:campus|school|universit)/i,
  },
  {
    size: 'large',
    pattern:
      /大型校园|大型校園|大规模|大規模|大校|巨型大学|万人大校|萬人大校|\blarge\s+(?:campus|school|universit|public)/i,
  },
];

const SORT_DETECTION_RULES: ReadonlyArray<{ sort: Exclude<ExploreSortKey, 'default'>; pattern: RegExp }> = [
  { sort: 'qs_asc', pattern: /(?:按|看)\s*qs\s*(?:排名|排序|优先|優先)|qs\s*排名\s*(?:优先|優先|排序)|\bsort\s*by\s*qs\b/i },
  { sort: 'the_asc', pattern: /(?:按|看)\s*(?:the|泰晤士)\s*(?:排名|排序|优先|優先)|\bsort\s*by\s*the\b/i },
  { sort: 'wsj_asc', pattern: /(?:按|看)\s*wsj\s*(?:排名|排序|优先|優先)|\bsort\s*by\s*wsj\b/i },
  {
    sort: 'niche_grade_asc',
    pattern: /(?:按|看)\s*niche\s*(?:评级|評級|等级|等級)\s*(?:排|优先|優先)|\bsort\s*by\s*niche\s*grade\b/i,
  },
  { sort: 'niche_asc', pattern: /(?:按|看)\s*niche\s*(?:排名|排序|优先|優先)|\bsort\s*by\s*niche\b/i },
  {
    sort: 'major_rank_asc',
    pattern:
      /(?:按|看)\s*(?:目标)?(?:专业|專業|学科|學科)\s*(?:排名|排序|优先|優先)|\bsort\s*by\s*(?:major|subject)\s*rank\b/i,
  },
  {
    sort: 'net_price_asc',
    pattern:
      /(?:按|看)\s*(?:平均)?(?:净费用|淨費用|net\s*price)\s*(?:从低到高|從低到高|低到高|排序|优先|優先|排)|\bsort\s*by\s*(?:lowest\s+)?net\s*price\b|\blowest\s+net\s+price\b/i,
  },
  {
    sort: 'avg_intl_award_desc',
    pattern:
      /(?:按|看)\s*(?:国际生|國際生)(?:平均)?(?:资助|資助|奖学金|獎學金|助学金|助學金)\s*(?:从高到低|從高到低|高到低|排序|优先|優先|排)|\bsort\s*by\s*(?:intl|international)\s*(?:aid|award)/i,
  },
  {
    sort: 'avg_merit_award_desc',
    pattern:
      /(?:按|看)\s*(?:merit|择优|擇優)(?:平均)?(?:奖学金|獎學金)\s*(?:从高到低|從高到低|高到低|排序|优先|優先|排)|\bsort\s*by\s*merit\b/i,
  },
  {
    sort: 'pct_need_met_desc',
    pattern:
      /(?:按|看)\s*(?:需求满足|需求滿足|满足比例|滿足比例)\s*(?:从高到低|從高到低|高到低|排序|优先|優先|排)|\bsort\s*by\s*(?:%|percent\s+)?need\s*met\b/i,
  },
  {
    sort: 'avg_grant_desc',
    pattern:
      /(?:按|看)\s*(?:平均)?(?:助学金|助學金|资助|資助|奖学金|獎學金)\s*(?:从高到低|從高到低|高到低|排序|优先|優先|最多|排)|\bsort\s*by\s*(?:highest\s+)?(?:grant|aid)\b/i,
  },
  {
    sort: 'grad_desc',
    pattern:
      /(?:按|看)\s*(?:6年)?(?:毕业率|畢業率)\s*(?:从高到低|從高到低|高到低|排序|优先|優先|排)|(?:毕业率|畢業率)\s*(?:从高到低|從高到低|高到低|优先|優先|排序)|\bsort\s*by\s*grad/i,
  },
  {
    sort: 'enrollment_desc',
    pattern:
      /(?:按|看)\s*(?:规模|規模|人数|人數)\s*(?:从大到小|從大到小|排序|优先|優先|排)|\bsort\s*by\s*(?:size|enrollment)\b/i,
  },
  {
    sort: 'coa_asc',
    pattern:
      /(?:按|看)\s*(?:总费用|總費用|学费|學費|费用|費用|coa|cost)\s*(?:从低到高|從低到高|低到高|排序|排)|性价比|性價比|便宜|学费低|學費低|省钱|省錢|费用低|費用低|\baffordable\b|\bcheapest\b|\blowest\s*cost\b|\bbudget[-\s]*friendly\b/i,
  },
  {
    sort: 'usnews_asc',
    pattern:
      /(?:按|看)\s*(?:us\s*news\s*)?(?:综排|綜排|排名)\s*(?:从高到低|從高到低|排序|优先|優先|排)|按排名|排名优先|排名優先|综排优先|\bhighest\s*ranked\b|\bbest\s*ranked\b|\bsort\s*by\s*(?:us\s*news|rank)\b/i,
  },
  {
    sort: 'accept_desc',
    pattern:
      /(?:按|看)\s*(?:录取率|錄取率)\s*(?:从高到低|從高到低|高到低|排序|优先|優先|排)|容易录取|容易錄取|录取率高|錄取率高|好录|好錄|保底优先|保底優先|\bhigher\s*acceptance\b|\beasiest\s*to\s*get\s*in\b/i,
  },
  {
    sort: 'accept_asc',
    pattern:
      /(?:按|看)\s*(?:录取率|錄取率)\s*(?:从低到高|從低到高|低到高|排序|排)|最难进|最難進|竞争最激烈|競爭最激烈|\bmost\s*selective\b/i,
  },
];

export function extractCriteriaDeterministically(
  text: string,
  language: ChatLanguage,
  options?: { hasVisibleSchools?: boolean }
): DeterministicExtraction {
  const terminologyCheck = isPureTerminologyQuestionText(text);
  if (terminologyCheck.isPure) {
    return {
      patch: {},
      clearFields: [],
      isPureTerminologyQuestion: true,
      terminologyTopics: terminologyCheck.topics,
    };
  }

  if (isVisibleSchoolComparisonText(text, Boolean(options?.hasVisibleSchools))) {
    return {
      patch: {},
      clearFields: [],
      isVisibleSchoolQuestion: true,
    };
  }

  const patch: ExtractedExploreCriteria = {};
  const clearFieldSet = new Set<string>();

  for (const rule of CLEAR_FIELD_RULES) {
    if (rule.pattern.test(text)) {
      for (const f of rule.fields) clearFieldSet.add(f);
    }
  }
  const clearFields = Array.from(clearFieldSet);

  // If pure "reset all" without extra filter terms, return early
  if (clearFieldSet.has('all') && text.trim().length <= 16) {
    return { patch: {}, clearFields };
  }

  // 1. Net price & min average aid (extract and strip so amounts don't collide with COA)
  let textForCoa = text;
  const netPriceClauseRegex =
    /(?:平均)?(?:净费用|淨費用|实际自付|實際自付|net\s*price)[^，。,.；;]{0,28}/gi;
  let netMatch: RegExpExecArray | null;
  while ((netMatch = netPriceClauseRegex.exec(text)) !== null) {
    const clause = netMatch[0];
    const amt = parseAmountUsdFromText(clause);
    if (amt !== undefined && !clearFieldSet.has('maxNetPrice')) {
      if (/以上|高于|高於|至少|不低于|不低於|\b(?:over|above|min|at\s+least)\b|>=|≥/i.test(clause)) {
        patch.minNetPrice = amt;
      } else {
        patch.maxNetPrice = amt;
      }
      textForCoa = textForCoa.replace(clause, ' ');
    }
  }

  const minAidClauseRegex =
    /(?:平均)?(?:资助|資助|助学金|助學金|奖学金|獎學金|avg\s*(?:aid|grant|award)|financial\s+aid)[^，。,.；;]{0,28}(?:以上|高于|高於|至少|不少于|不少於|不低于|不低於|>=|≥|over|above|at\s+least)[^，。,.；;]{0,18}|(?:至少|不少于|不少於|at\s+least|over|>=|≥)\s*[\d.,$万萬kK美元美金人民币人民幣]+\s*(?:的)?(?:资助|資助|助学金|助學金|奖学金|獎學金|aid|grant|award)/gi;
  let aidAmtMatch: RegExpExecArray | null;
  while ((aidAmtMatch = minAidClauseRegex.exec(text)) !== null) {
    const clause = aidAmtMatch[0];
    const amt = parseAmountUsdFromText(clause);
    if (amt !== undefined && !clearFieldSet.has('minAvgAid')) {
      patch.minAvgAid = amt;
      textForCoa = textForCoa.replace(clause, ' ');
    }
  }

  // 2. School-band SAT / ACT bounds vs student background SAT / ACT
  let textForStudentScores = text;
  const satRangeMatch = text.match(/\bsat\s*(?:要求|区间|區間|范围|範圍|分数|分數|在)?\s*[:：]?\s*(\d{3,4})\s*[-~到至]\s*(\d{3,4})\b/i);
  if (satRangeMatch) {
    const lo = toBoundedInt(satRangeMatch[1], 400, 1600);
    const hi = toBoundedInt(satRangeMatch[2], 400, 1600);
    if (lo !== undefined && hi !== undefined) {
      patch.satMin = Math.min(lo, hi);
      patch.satMax = Math.max(lo, hi);
      textForStudentScores = textForStudentScores.replace(satRangeMatch[0], ' ');
    }
  } else {
    const satMinMatch = text.match(
      /\bsat\s*(?:要求|至少|不低于|不低於|高于|高於|>=|≥|min(?:imum)?|above|over)?\s*[:：]?\s*(\d{3,4})\s*(?:分)?\s*(?:以上|\+|及以上|or\s+higher)|\bsat\s*(?:>=|≥|至少|不低于|不低於|min(?:imum)?|above|over)\s*(\d{3,4})\b/i
    );
    if (satMinMatch) {
      const val = toBoundedInt(satMinMatch[1] ?? satMinMatch[2], 400, 1600);
      if (val !== undefined) {
        patch.satMin = val;
        textForStudentScores = textForStudentScores.replace(satMinMatch[0], ' ');
      }
    }
    const satMaxMatch = text.match(
      /\bsat\s*(?:不超过|不超過|低于|低於|<=|≤|max(?:imum)?|below|under)?\s*[:：]?\s*(\d{3,4})\s*(?:分)?\s*(?:以下|以内|以內|or\s+lower)|\bsat\s*(?:<=|≤|不超过|不超過|低于|低於|max(?:imum)?|below|under)\s*(\d{3,4})\b/i
    );
    if (satMaxMatch) {
      const val = toBoundedInt(satMaxMatch[1] ?? satMaxMatch[2], 400, 1600);
      if (val !== undefined) {
        patch.satMax = val;
        textForStudentScores = textForStudentScores.replace(satMaxMatch[0], ' ');
      }
    }
  }

  const actRangeMatch = text.match(/\bact\s*(?:要求|区间|區間|范围|範圍|分数|分數|在)?\s*[:：]?\s*(\d{1,2})\s*[-~到至]\s*(\d{1,2})\b/i);
  if (actRangeMatch) {
    const lo = toBoundedInt(actRangeMatch[1], 1, 36);
    const hi = toBoundedInt(actRangeMatch[2], 1, 36);
    if (lo !== undefined && hi !== undefined) {
      patch.actMin = Math.min(lo, hi);
      patch.actMax = Math.max(lo, hi);
      textForStudentScores = textForStudentScores.replace(actRangeMatch[0], ' ');
    }
  } else {
    const actMinMatch = text.match(
      /\bact\s*(?:要求|至少|不低于|不低於|高于|高於|>=|≥|min(?:imum)?|above|over)?\s*[:：]?\s*(\d{1,2})\s*(?:分)?\s*(?:以上|\+|及以上|or\s+higher)|\bact\s*(?:>=|≥|至少|不低于|不低於|min(?:imum)?|above|over)\s*(\d{1,2})\b/i
    );
    if (actMinMatch) {
      const val = toBoundedInt(actMinMatch[1] ?? actMinMatch[2], 1, 36);
      if (val !== undefined) {
        patch.actMin = val;
        textForStudentScores = textForStudentScores.replace(actMinMatch[0], ' ');
      }
    }
    const actMaxMatch = text.match(
      /\bact\s*(?:不超过|不超過|低于|低於|<=|≤|max(?:imum)?|below|under)?\s*[:：]?\s*(\d{1,2})\s*(?:分)?\s*(?:以下|以内|以內|or\s+lower)|\bact\s*(?:<=|≤|不超过|不超過|低于|低於|max(?:imum)?|below|under)\s*(\d{1,2})\b/i
    );
    if (actMaxMatch) {
      const val = toBoundedInt(actMaxMatch[1] ?? actMaxMatch[2], 1, 36);
      if (val !== undefined) {
        patch.actMax = val;
        textForStudentScores = textForStudentScores.replace(actMaxMatch[0], ' ');
      }
    }
  }

  const satMatch =
    textForStudentScores.match(
      /\bsat(?:\s|[:：~≈约約在]|大概|大约|大約|左右|分数|分數|成绩|成績|around|about){0,8}(\d{3,4})\b/i
    ) ?? textForStudentScores.match(/\b(1[0-5]\d0|1600)\s*(?:分)?\s*sat\b/i);
  const satVal = satMatch ? toBoundedInt(satMatch[1], 400, 1600) : undefined;

  const actMatch =
    textForStudentScores.match(
      /\bact(?:\s|[:：~≈约約在]|大概|大约|大約|左右|分数|分數|成绩|成績|around|about){0,8}(\d{1,2})\b/i
    ) ?? textForStudentScores.match(/\b([1-3]\d)\s*(?:分)?\s*act\b/i);
  const actVal = actMatch ? toBoundedInt(actMatch[1], 1, 36) : undefined;

  // 3. COA budget extraction (minCoa vs maxCoa)
  const minCoaClause = textForCoa.match(
    /(?:学费|學費|费用|費用|总费用|總費用|coa|tuition|cost)[^，。,.；;]{0,16}(?:至少|高于|高於|大于|大於|>=|≥|over|above|min(?:imum)?)\s*[\d.,$万萬kK美元美金人民币人民幣]+|(?:学费|學費|费用|費用|总费用|總費用|coa|tuition|cost)[^，。,.；;]{0,12}[\d.,$万萬kK美元美金人民币人民幣]+\s*(?:以上)/i
  );
  if (minCoaClause && !clearFieldSet.has('minCoa')) {
    const minVal = parseAmountUsdFromText(minCoaClause[0]);
    if (minVal !== undefined && minVal >= 5000 && minVal <= 300000) {
      patch.minCoa = minVal;
      textForCoa = textForCoa.replace(minCoaClause[0], ' ');
    }
  }

  const budgetUsd = !clearFieldSet.has('maxCoa') ? extractBudgetUsd(textForCoa) : undefined;

  if (satVal !== undefined || actVal !== undefined || budgetUsd !== undefined) {
    patch.background = {};
    if (satVal !== undefined) patch.background.sat = satVal;
    if (actVal !== undefined) patch.background.act = actVal;
    if (budgetUsd !== undefined) {
      patch.background.annualBudgetUsd = budgetUsd;
      patch.maxCoa = budgetUsd;
    }
  }

  // 4. Financial Aid policies & Merit Aid
  if (!clearFieldSet.has('aidPolicies')) {
    const aidPolicies = new Set<AidPolicyFilter>();
    const mentionsIntl = /国际|國際|留学|留學|\binternational\b|\bintl\b/i.test(text);
    const mentionsDom = /本土|美国学生|美國學生|美籍|公民|\bdomestic\b|\bus\s+citizens?\b/i.test(text);

    if (/\bneed[-\s]?blind\b|需求无关|需求無關/i.test(text)) {
      if (mentionsDom && !mentionsIntl) {
        aidPolicies.add('dom_need_blind');
      } else if (mentionsIntl || language !== 'en') {
        aidPolicies.add('intl_need_blind');
      } else {
        aidPolicies.add('dom_need_blind');
      }
    }

    if (
      /(?:对|對|给|給|提供|有|支持)?\s*(?:国际生?|國際生?|留学生|留學生)[^，。,.；;]{0,12}(?:助学金|助學金|经济资助|經濟資助|资助|資助|need[-\s]?based|financial\s+aid)|(?:助学金|助學金|经济资助|經濟資助|资助|資助)[^，。,.；;]{0,10}(?:国际生?|國際生?)|\b(?:international|intl)\s+(?:need[-\s]?based|financial)\s+aid\b/i.test(
        text
      )
    ) {
      aidPolicies.add('intl_need_aid');
    }

    if (
      /(?:对|對|给|給|提供|有|支持)?\s*(?:国际生?|國際生?|留学生|留學生)[^，。,.；;]{0,12}(?:奖学金|獎學金|奖助学金|獎助學金|merit)|\b(?:international|intl)\s+merit\s*(?:aid|scholarships?)\b/i.test(
        text
      )
    ) {
      aidPolicies.add('intl_merit_aid');
      if (/奖助学金|獎助學金/i.test(text)) {
        aidPolicies.add('intl_need_aid');
      }
    }

    if (
      /满足\s*100%|滿足\s*100%|全额满足|全額滿足|满足全部需求|滿足全部需求|\bmeets?\s*(?:100%?|full)\s*(?:demonstrated\s*)?need\b/i.test(
        text
      )
    ) {
      aidPolicies.add('meets_full_need');
    }

    if (/无贷款|無貸款|不含贷款|不含貸款|\bno[-\s]?loan\b/i.test(text)) {
      aidPolicies.add('no_loan');
    }

    if (aidPolicies.size > 0) {
      patch.aidPolicies = Array.from(aidPolicies);
    }

    if (
      aidPolicies.has('intl_need_blind') ||
      aidPolicies.has('intl_need_aid') ||
      aidPolicies.has('intl_merit_aid') ||
      /国际生视角|國際生視角|\binternational\s+(?:student\s+)?perspective\b/i.test(text)
    ) {
      patch.aidPerspective = 'international';
    } else if (
      aidPolicies.has('dom_need_blind') ||
      /本土生视角|本土生視角|\bdomestic\s+perspective\b/i.test(text)
    ) {
      patch.aidPerspective = 'domestic';
    }

    const hasIntlMeritOnly = aidPolicies.has('intl_merit_aid');
    if (
      !clearFieldSet.has('meritAid') &&
      !hasIntlMeritOnly &&
      /\bmerit(?:\s*[- ]?(?:aid|scholarships?))?\b|择优奖学金|擇優獎學金|学术奖学金|學術獎學金|(?:提供|有|给|給)\s*奖学金|(?:提供|有|给|給)\s*獎學金|\boffers?\s+merit\b/i.test(
        text
      )
    ) {
      patch.meritAid = true;
    }
  }

  // 5. Major (CIP-2)
  if (!clearFieldSet.has('cip')) {
    for (const rule of MAJOR_RULES) {
      if (rule.pattern.test(text)) {
        patch.cip = rule.cip;
        break;
      }
    }
  }

  // 6. US States vs US Census Regions
  if (!clearFieldSet.has('states') && !clearFieldSet.has('regions')) {
    const matchedStates = new Set<string>();
    const stateLabels: string[] = [];
    for (const rule of REGION_RULES) {
      if (rule.pattern.test(text)) {
        for (const st of rule.states) matchedStates.add(st);
        const label =
          language === 'en' ? rule.labelEn : language === 'zht' ? rule.labelZht : rule.labelZh;
        if (!stateLabels.includes(label)) stateLabels.push(label);
      }
    }

    const matchedRegions: UsCensusRegion[] = [];
    const censusLabels: string[] = [];
    for (const rule of CENSUS_REGION_RULES) {
      if (rule.pattern.test(text)) {
        matchedRegions.push(rule.region);
        const label =
          language === 'en' ? rule.labelEn : language === 'zht' ? rule.labelZht : rule.labelZh;
        if (!censusLabels.includes(label)) censusLabels.push(label);
      }
    }

    if (matchedStates.size > 0) {
      patch.states = Array.from(matchedStates);
      patch.regionNote = stateLabels.slice(0, 3).join(' / ');
    } else if (matchedRegions.length > 0) {
      patch.regions = matchedRegions;
      patch.regionNote = censusLabels.slice(0, 3).join(' / ');
    }
  }

  // 7. Control (Public vs Private)
  const mentionsPublic = /公立|州立|\bpublic\b|\bstate\s+universit/i.test(text);
  const mentionsPrivate = /私立|\bprivate\b/i.test(text);
  const isComparingControl =
    mentionsPublic &&
    mentionsPrivate &&
    /还是|還是|区别|區別|对比|對比|哪[个個]好|\bvs\.?\b|\bversus\b|\bdifference\b|\bcompare\b|\bor\b/i.test(
      text
    );
  if (!isComparingControl && !clearFieldSet.has('control')) {
    if (mentionsPublic && !mentionsPrivate) {
      patch.control = 'PUBLIC';
    } else if (mentionsPrivate && !mentionsPublic) {
      patch.control = 'PRIVATE_NONPROFIT';
    }
  }

  // 8. Institution category (National vs Liberal Arts)
  if (!clearFieldSet.has('usnCategories')) {
    const mentionsNational =
      /综合大学|綜合大學|综合研究型|綜合研究型|研究型大学|研究型大學|\bnational\s+universit(?:y|ies)\b/i.test(
        text
      );
    const mentionsLac = /文理学院|文理學院|\bliberal\s*arts\s*(?:colleges?|schools?)\b|\blac\b/i.test(
      text
    );
    const cats: UsNewsCategory[] = [];
    if (mentionsNational) cats.push('NATIONAL');
    if (mentionsLac) cats.push('LIBERAL_ARTS');
    if (cats.length === 1) {
      patch.usnCategories = cats;
    } else if (cats.length === 2 && !/区别|區別|对比|對比|\bvs\.?\b|\bcompare\b/i.test(text)) {
      patch.usnCategories = cats;
    }
  }

  // 9. Selectivity tiers (acceptTiers)
  if (!clearFieldSet.has('acceptTiers')) {
    const tiers = new Set<AcceptanceTierBucket>();
    for (const rule of ACCEPT_TIER_RULES) {
      if (rule.pattern.test(text)) {
        for (const t of rule.tiers) tiers.add(t);
      }
    }
    if (tiers.size > 0) {
      patch.acceptTiers = Array.from(tiers);
    }
  }

  // 10. Campus sizes
  if (!clearFieldSet.has('sizes')) {
    const sizes = new Set<CampusSizeBucket>();
    for (const rule of CAMPUS_SIZE_RULES) {
      if (rule.pattern.test(text)) {
        sizes.add(rule.size);
      }
    }
    if (sizes.size > 0) {
      patch.sizes = Array.from(sizes);
    }
  }

  // 11. Outcomes (gradRateMin & retentionMin)
  if (!clearFieldSet.has('gradRateMin')) {
    const gradMatch = text.match(
      /(?:6年)?(?:毕业率|畢業率|grad(?:uation)?\s*rate)[^0-9，。,.；;]{0,10}(?:>=|≥|高于|高於|大于|大於|超过|超過|至少|不低于|不低於|at\s+least|over|above)?\s*(\d{2})\s*%/i
    );
    if (gradMatch) {
      const ratio = toRatio(Number(gradMatch[1]));
      if (ratio !== undefined) patch.gradRateMin = ratio;
    } else if (/高毕业率|高畢業率|\bhigh\s+grad(?:uation)?\s*rate\b/i.test(text)) {
      patch.gradRateMin = 0.85;
    }
  }

  if (!clearFieldSet.has('retentionMin')) {
    const retMatch = text.match(
      /(?:大一|新生)?(?:留存率|retention(?:\s*rate)?)[^0-9，。,.；;]{0,10}(?:>=|≥|高于|高於|大于|大於|超过|超過|至少|不低于|不低於|at\s+least|over|above)?\s*(\d{2})\s*%/i
    );
    if (retMatch) {
      const ratio = toRatio(Number(retMatch[1]));
      if (ratio !== undefined) patch.retentionMin = ratio;
    } else if (/高留存率|\bhigh\s+retention(?:\s*rate)?\b/i.test(text)) {
      patch.retentionMin = 0.9;
    }
  }

  // 12. Rankings (rankMax, onlyRanked, nicheGrades, majorRankingSource)
  if (!clearFieldSet.has('rankMax') && !clearFieldSet.has('onlyRanked')) {
    const rankNumMatch = text.match(
      /\btop\s*(\d{1,3})\b|排名前\s*(\d{1,3})|前\s*(\d{1,3})\s*(?:名|强|強|所|校|大学|大學)/i
    );
    if (rankNumMatch) {
      const num = toBoundedInt(rankNumMatch[1] ?? rankNumMatch[2] ?? rankNumMatch[3], 1, 300);
      if (num !== undefined) {
        patch.rankMax = num;
      }
    } else if (/前二十/i.test(text)) {
      patch.rankMax = 20;
    } else if (/前五十/i.test(text)) {
      patch.rankMax = 50;
    } else if (/前一百/i.test(text)) {
      patch.rankMax = 100;
    } else if (/只看有排名|只要有排名|有排名的学校|有排名的學校|\branked\s*(?:only|schools|universities)\b/i.test(text)) {
      patch.onlyRanked = true;
    }
  }

  if (!clearFieldSet.has('nicheGrades') && /\bniche\b/i.test(text)) {
    const grades = new Set<NicheGradeTier>();
    if (/a\+/i.test(text)) grades.add('A+');
    if (/(?<![a-z])a(?![+-a-z])|niche\s*a(?:\s|$|[，。、/或])/i.test(text)) grades.add('A');
    if (/a-/i.test(text)) grades.add('A-');
    if (/b\+/i.test(text)) grades.add('B+');
    if (/a以上|a\s*or\s*above/i.test(text)) {
      grades.add('A+');
      grades.add('A');
    }
    if (grades.size > 0) {
      patch.nicheGrades = Array.from(grades);
    }
  }

  if (!clearFieldSet.has('majorRankingSource')) {
    if (/\bcsrankings?\b/i.test(text)) {
      patch.majorRankingSource = 'CSRANKINGS';
    } else if (/\bqs\s*(?:学科|學科|专业|專業|subject)\b/i.test(text)) {
      patch.majorRankingSource = 'QS_SUBJECT';
    } else if (/\bniche\s*(?:专业|專業|major)\b/i.test(text)) {
      patch.majorRankingSource = 'NICHE_MAJOR';
    } else if (/\bus\s*news\s*(?:本科)?(?:专业|專業|学科|學科)\b/i.test(text)) {
      patch.majorRankingSource = 'USN_UNDERGRAD';
    }
  }

  // 13. Sorting (all 18 ExploreSortKey values)
  if (!clearFieldSet.has('sort')) {
    for (const rule of SORT_DETECTION_RULES) {
      if (rule.pattern.test(text)) {
        patch.sort = rule.sort;
        break;
      }
    }
  }

  const nonUs: NonUsRegionCode[] = [];
  for (const rule of NON_US_REGION_RULES) {
    if (rule.pattern.test(text)) {
      nonUs.push(rule.code);
    }
  }
  if (nonUs.length > 0) {
    patch.nonUsRegionsMentioned = nonUs;
  }

  const focusNotes: string[] = [];
  for (const rule of FOCUS_NOTE_RULES) {
    if (rule.pattern.test(text)) {
      const label =
        language === 'en' ? rule.labelEn : language === 'zht' ? rule.labelZht : rule.labelZh;
      if (!focusNotes.includes(label)) {
        focusNotes.push(label);
      }
    }
  }
  if (focusNotes.length > 0) {
    patch.focusNotes = focusNotes.slice(0, 4);
  }

  return { patch: sanitizeCriteria(patch), clearFields };
}
export function countActiveDimensions(criteria: ExtractedExploreCriteria): number {
  let count = 0;
  if (criteria.q) count += 1;
  if (criteria.cip) count += 1;
  if (
    (criteria.states && criteria.states.length > 0) ||
    (criteria.regions && criteria.regions.length > 0)
  ) {
    count += 1;
  }
  if (criteria.control) count += 1;
  if (criteria.usnCategories && criteria.usnCategories.length > 0) count += 1;
  if (criteria.minCoa != null || criteria.maxCoa != null) count += 1;
  if (criteria.acceptTiers && criteria.acceptTiers.length > 0) count += 1;
  if (
    criteria.satMin != null ||
    criteria.satMax != null ||
    criteria.actMin != null ||
    criteria.actMax != null
  ) {
    count += 1;
  }
  if (criteria.sizes && criteria.sizes.length > 0) count += 1;
  if (criteria.nicheGrades && criteria.nicheGrades.length > 0) count += 1;
  if (criteria.gradRateMin != null) count += 1;
  if (criteria.retentionMin != null) count += 1;
  if (criteria.rankMax != null || criteria.onlyRanked) count += 1;
  if (criteria.majorRankingSource) count += 1;
  if (criteria.princetonTopics && criteria.princetonTopics.length > 0) count += 1;
  if (criteria.aidPolicies && criteria.aidPolicies.length > 0) count += 1;
  if (criteria.meritAid) count += 1;
  if (criteria.minNetPrice != null || criteria.maxNetPrice != null) count += 1;
  if (criteria.minAvgAid != null) count += 1;
  if (criteria.background?.sat || criteria.background?.act) count += 1;
  return count;
}
