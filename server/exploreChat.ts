/**
 * @intent Conversational admissions discovery engine for POST /api/explore/chat (OpenAI-compatible LLM + guided bilingual fallback, PRD-309).
 * @constraint Never fabricate university stats; sanitize all extracted filter criteria at the boundary and verify counts strictly against PostgreSQL.
 */
import type {
  ControlType,
  DiscoveryChatRequest,
  DiscoveryChatResponse,
  DiscoveryCriteriaDelta,
  DiscoveryPreviewResponse,
  ExploreSortKey,
  ExtractedExploreCriteria,
} from '../src/types/explore.ts';
import { CIP_2DIGIT_DICTIONARY, getCip2Label } from '../src/utils/cipDictionary.ts';

export type ChatLanguage = 'zh' | 'zht' | 'en';
export type NonUsRegionCode = 'UK' | 'HK' | 'SG' | 'AU' | 'CA';
export type PreviewCriteriaMatchesFn = (
  criteria: ExtractedExploreCriteria
) => Promise<DiscoveryPreviewResponse>;

export interface ExploreCatalogProvenanceContext {
  totalUniversities: number;
  academicYearLabel?: string | null;
  ipedsLabel?: string;
}

export type DiscoveryCatalogContext = ExploreCatalogProvenanceContext;

interface NormalizedCatalogContext {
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

function normalizeCatalogContext(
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

function formatChatOfficialDatabase(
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

function formatChatOfficialData(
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
  'accept_asc',
  'accept_desc',
  'coa_asc',
  'grad_desc',
  'enrollment_desc',
]);

const NON_US_REGION_CODES = new Set<NonUsRegionCode>(['UK', 'HK', 'SG', 'AU', 'CA']);

const RMB_PER_USD = 7.2;
const DEFAULT_LLM_TIMEOUT_MS = 45_000;
const DEFAULT_LLM_MODEL = 'ggdayup/free/good';

function resolveLlmTimeoutMs(): number {
  const raw = Number(process.env.LLM_TIMEOUT_MS);
  if (Number.isFinite(raw) && raw >= 3_000 && raw <= 120_000) {
    return Math.round(raw);
  }
  return DEFAULT_LLM_TIMEOUT_MS;
}

interface RegionRule {
  pattern: RegExp;
  states: string[];
  labelZh: string;
  labelZht: string;
  labelEn: string;
}

const REGION_RULES: ReadonlyArray<RegionRule> = [
  {
    pattern: /美东|东海岸|东岸|美東|東海岸|東岸|\beast\s*coast\b|\bnortheast\b/i,
    states: ['NY', 'MA', 'PA', 'NJ', 'CT', 'MD', 'VA', 'DC', 'RI', 'NH'],
    labelZh: '美东',
    labelZht: '美東',
    labelEn: 'East Coast',
  },
  {
    pattern: /新英格兰|新英格蘭|\bnew\s*england\b/i,
    states: ['MA', 'CT', 'RI', 'NH', 'VT', 'ME'],
    labelZh: '新英格兰',
    labelZht: '新英格蘭',
    labelEn: 'New England',
  },
  {
    pattern: /美西|西海岸|西岸|\bwest\s*coast\b/i,
    states: ['CA', 'WA', 'OR'],
    labelZh: '美西',
    labelZht: '美西',
    labelEn: 'West Coast',
  },
  {
    pattern: /中西部|五大湖|\bmidwest\b/i,
    states: ['IL', 'MI', 'OH', 'IN', 'WI', 'MN', 'MO', 'IA'],
    labelZh: '中西部',
    labelZht: '中西部',
    labelEn: 'Midwest',
  },
  {
    pattern: /美南|美国南部|美國南部|\bsouth(?:ern)?\s*(?:us|states)\b/i,
    states: ['TX', 'GA', 'NC', 'FL', 'VA', 'TN', 'LA'],
    labelZh: '美南',
    labelZht: '美南',
    labelEn: 'US South',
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
      /艺术|藝術|视觉艺术|視覺藝術|表演艺术|表演藝術|设计|設計|音乐|音樂|电影|電影|戏剧|戲劇|平面设计|工业设计|交互设计|\barts?\b|\bdesign\b|\bmusic\b|\bfilm\b|\btheater\b|\btheatre\b|\bperforming\s*arts\b/i,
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
    pattern: /人文通识|博雅|通识教育|\bliberal\s*arts\b|\bhumanities\b/i,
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

const SORT_LABELS: Record<Exclude<ExploreSortKey, 'default'>, Record<ChatLanguage, string>> = {
  usnews_asc: {
    zh: '排序：US News 排名',
    zht: '排序：US News 排名',
    en: 'Sort: US News Rank',
  },
  accept_asc: {
    zh: '排序：录取率从低到高',
    zht: '排序：錄取率從低到高',
    en: 'Sort: Most Selective',
  },
  accept_desc: {
    zh: '排序：录取率从高到低',
    zht: '排序：錄取率從高到低',
    en: 'Sort: Highest Acceptance',
  },
  coa_asc: {
    zh: '排序：费用从低到高',
    zht: '排序：費用從低到高',
    en: 'Sort: Lowest Cost',
  },
  grad_desc: {
    zh: '排序：毕业率优先',
    zht: '排序：畢業率優先',
    en: 'Sort: Graduation Rate',
  },
  enrollment_desc: {
    zh: '排序：规模从大到小',
    zht: '排序：規模從大到小',
    en: 'Sort: Largest Enrollment',
  },
};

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

export function sanitizeCriteria(raw: unknown): ExtractedExploreCriteria {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const input = raw as Record<string, unknown>;
  const out: ExtractedExploreCriteria = {};

  if (typeof input.q === 'string') {
    const trimmed = input.q.trim().slice(0, 80);
    if (trimmed.length > 0) out.q = trimmed;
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

  if (typeof input.control === 'string') {
    const normalized = input.control.trim().toUpperCase();
    if (normalized === 'PUBLIC' || normalized === 'PRIVATE_NONPROFIT') {
      out.control = normalized as ControlType;
    }
  }

  const maxCoa = toBoundedInt(input.maxCoa, 5000, 300000);
  if (maxCoa !== undefined) out.maxCoa = maxCoa;

  if (input.onlyRanked === true) {
    out.onlyRanked = true;
  }

  if (typeof input.sort === 'string') {
    const normalized = input.sort.trim() as ExploreSortKey;
    if (VALID_SORT_KEYS.has(normalized)) {
      out.sort = normalized;
    }
  }

  if (input.background && typeof input.background === 'object' && !Array.isArray(input.background)) {
    const bgIn = input.background as Record<string, unknown>;
    const sat = toBoundedInt(bgIn.sat, 400, 1600);
    const act = toBoundedInt(bgIn.act, 1, 36);
    const annualBudgetUsd = toBoundedInt(bgIn.annualBudgetUsd, 5000, 300000);
    if (sat !== undefined || act !== undefined || annualBudgetUsd !== undefined) {
      out.background = {};
      if (sat !== undefined) out.background.sat = sat;
      if (act !== undefined) out.background.act = act;
      if (annualBudgetUsd !== undefined) out.background.annualBudgetUsd = annualBudgetUsd;
    }
  }

  if (typeof input.regionNote === 'string') {
    const trimmed = input.regionNote.trim().slice(0, 60);
    if (trimmed.length > 0) out.regionNote = trimmed;
  }

  if (Array.isArray(input.nonUsRegionsMentioned)) {
    const regions = Array.from(
      new Set(
        input.nonUsRegionsMentioned
          .filter((r): r is string => typeof r === 'string')
          .map((r) => r.trim().toUpperCase())
          .filter((r): r is NonUsRegionCode => NON_US_REGION_CODES.has(r as NonUsRegionCode))
      )
    );
    if (regions.length > 0) out.nonUsRegionsMentioned = regions;
  }

  if (Array.isArray(input.focusNotes)) {
    const notes = Array.from(
      new Set(
        input.focusNotes
          .filter((n): n is string => typeof n === 'string')
          .map((n) => n.trim().slice(0, 24))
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
  const next: ExtractedExploreCriteria = sanitizeCriteria(base);
  const clearSet = new Set(
    (clearFields ?? [])
      .filter((f): f is string => typeof f === 'string')
      .map((f) => f.trim())
      .filter(Boolean)
  );

  if (clearSet.has('q')) delete next.q;
  if (clearSet.has('cip')) delete next.cip;
  if (clearSet.has('states')) {
    delete next.states;
    delete next.regionNote;
  }
  if (clearSet.has('regionNote')) delete next.regionNote;
  if (clearSet.has('control')) delete next.control;
  if (clearSet.has('maxCoa')) delete next.maxCoa;
  if (clearSet.has('onlyRanked')) delete next.onlyRanked;
  if (clearSet.has('sort')) delete next.sort;
  if (clearSet.has('nonUsRegionsMentioned')) delete next.nonUsRegionsMentioned;
  if (clearSet.has('focusNotes')) delete next.focusNotes;
  if (clearSet.has('background')) {
    delete next.background;
  } else if (next.background) {
    if (clearSet.has('background.sat') || clearSet.has('sat')) delete next.background.sat;
    if (clearSet.has('background.act') || clearSet.has('act')) delete next.background.act;
    if (clearSet.has('background.annualBudgetUsd') || clearSet.has('annualBudgetUsd')) {
      delete next.background.annualBudgetUsd;
    }
  }

  if (patch && patch.onlyRanked === false) {
    delete next.onlyRanked;
  }

  const cleanPatch = sanitizeCriteria(patch);

  if (cleanPatch.q !== undefined) next.q = cleanPatch.q;
  if (cleanPatch.cip !== undefined) next.cip = cleanPatch.cip;
  if (cleanPatch.states !== undefined) {
    next.states = cleanPatch.states;
    if (cleanPatch.regionNote === undefined) {
      delete next.regionNote;
    }
  }
  if (cleanPatch.regionNote !== undefined) next.regionNote = cleanPatch.regionNote;
  if (cleanPatch.control !== undefined) next.control = cleanPatch.control;
  if (cleanPatch.maxCoa !== undefined) next.maxCoa = cleanPatch.maxCoa;
  if (cleanPatch.onlyRanked !== undefined) next.onlyRanked = cleanPatch.onlyRanked;
  if (cleanPatch.sort !== undefined) next.sort = cleanPatch.sort;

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

export interface DeterministicExtraction {
  patch: ExtractedExploreCriteria;
  clearFields: string[];
}

function extractBudgetUsd(text: string): number | undefined {
  const wanUsdMatch = text.match(
    /(?:\d+(?:\.\d+)?\s*[-~到至]\s*)?(\d+(?:\.\d+)?)\s*[万萬]\s*(?:美元|美金|刀|usd)/i
  );
  if (wanUsdMatch) {
    const val = Math.round(Number(wanUsdMatch[1]) * 10_000);
    if (val >= 5000 && val <= 300000) return val;
  }

  const wanRmbMatch = text.match(
    /(?:\d+(?:\.\d+)?\s*[-~到至]\s*)?(\d+(?:\.\d+)?)\s*[万萬]\s*(?:人民币|人民幣|rmb|cny|块|塊|元)/i
  );
  if (wanRmbMatch) {
    const val = Math.round((Number(wanRmbMatch[1]) * 10_000) / RMB_PER_USD);
    if (val >= 5000 && val <= 300000) return val;
  }

  const rmbPlainMatch = text.match(
    /(\d{5,7})\s*(?:人民币|人民幣|rmb|cny)/i
  );
  if (rmbPlainMatch) {
    const val = Math.round(Number(rmbPlainMatch[1]) / RMB_PER_USD);
    if (val >= 5000 && val <= 300000) return val;
  }

  const usdKMatch = text.match(
    /(?:(?:\$|usd|预算|預算|学费|學費|费用|費用|开销|開銷|budget|coa|cost|tuition|under|below|max|within|around|about)\s*[:：]?\s*)?(?:\$?\d{1,3}k?\s*[-~to到至]\s*)?\$?(\d{1,3})\s*k\b(?!\s*(?:students?|undergrads?|people|applicants?|enrollment))/i
  );
  if (usdKMatch) {
    const val = Math.round(Number(usdKMatch[1]) * 1000);
    if (val >= 5000 && val <= 300000) return val;
  }

  const usdDollarMatch = text.match(
    /\$\s*(?:\d{1,3}(?:,\d{3})+\s*[-~to]\s*\$?)?(\d{1,3}(?:,\d{3})+|\d{5,6})\b/i
  );
  if (usdDollarMatch) {
    const val = Math.round(Number(usdDollarMatch[1].replace(/,/g, '')));
    if (val >= 5000 && val <= 300000) return val;
  }

  const usdLabelMatch = text.match(
    /(?:\d{1,3}(?:,\d{3})+\s*[-~to到至]\s*)?(\d{1,3}(?:,\d{3})+|\d{5,6})\s*(?:usd|美元|美金|dollars?)/i
  );
  if (usdLabelMatch) {
    const val = Math.round(Number(usdLabelMatch[1].replace(/,/g, '')));
    if (val >= 5000 && val <= 300000) return val;
  }

  const contextWanMatch = text.match(
    /(?:预算|預算|学费|學費|费用|費用|开销|開銷|一年|每年|花销|花銷)[^0-9]{0,10}(?:\d+(?:\.\d+)?\s*[-~到至]\s*)?(\d+(?:\.\d+)?)\s*[万萬](?!\s*(?:人|名|校|美元|美金|刀|usd))/i
  );
  if (contextWanMatch) {
    const rawWan = Number(contextWanMatch[1]);
    // In Chinese undergrad budgeting, >= 15万 without a currency unit refers to annual RMB.
    if (rawWan >= 15 && rawWan <= 200) {
      const val = Math.round((rawWan * 10_000) / RMB_PER_USD);
      if (val >= 5000 && val <= 300000) return val;
    }
  }

  return undefined;
}

export function extractCriteriaDeterministically(
  text: string,
  language: ChatLanguage
): DeterministicExtraction {
  const patch: ExtractedExploreCriteria = {};
  const clearFields: string[] = [];

  if (/不限地区|不限地區|不限州|哪里都行|哪裡都行|全美都可以|any\s*location|anywhere\s*in\s*the\s*us/i.test(text)) {
    clearFields.push('states', 'regionNote');
  }
  if (/不限预算|不限預算|无预算限制|無預算限制|预算不限|預算不限|no\s*budget\s*limit/i.test(text)) {
    clearFields.push('maxCoa', 'background.annualBudgetUsd');
  }
  if (/公立私立都可以|公私立都可以|不限公立|不限私立|both\s*public\s*and\s*private|either\s*public\s*or\s*private/i.test(text)) {
    clearFields.push('control');
  }
  if (/不限专业|不限專業|专业未定|專業未定|还没定专业|還沒定專業|\bundecided\b/i.test(text)) {
    clearFields.push('cip');
  }
  if (/不限排名|不只看前50|不只看排名|去掉排名限制|all\s*schools|not\s*just\s*ranked/i.test(text)) {
    clearFields.push('onlyRanked');
  }

  const satMatch =
    text.match(/\bsat(?:\s|[:：~≈约約在]|大概|大约|大約|左右|分数|分數|成绩|成績|around|about){0,8}(\d{3,4})\b/i) ??
    text.match(/\b(1[0-5]\d0|1600)\s*(?:分)?\s*sat\b/i);
  const satVal = satMatch ? toBoundedInt(satMatch[1], 400, 1600) : undefined;

  const actMatch =
    text.match(/\bact(?:\s|[:：~≈约約在]|大概|大约|大約|左右|分数|分數|成绩|成績|around|about){0,8}(\d{1,2})\b/i) ??
    text.match(/\b([1-3]\d)\s*(?:分)?\s*act\b/i);
  const actVal = actMatch ? toBoundedInt(actMatch[1], 1, 36) : undefined;

  const budgetUsd = extractBudgetUsd(text);

  if (satVal !== undefined || actVal !== undefined || budgetUsd !== undefined) {
    patch.background = {};
    if (satVal !== undefined) patch.background.sat = satVal;
    if (actVal !== undefined) patch.background.act = actVal;
    if (budgetUsd !== undefined) {
      patch.background.annualBudgetUsd = budgetUsd;
      patch.maxCoa = budgetUsd;
    }
  }

  for (const rule of MAJOR_RULES) {
    if (rule.pattern.test(text)) {
      patch.cip = rule.cip;
      break;
    }
  }

  const matchedStates = new Set<string>();
  const regionLabels: string[] = [];
  for (const rule of REGION_RULES) {
    if (rule.pattern.test(text)) {
      for (const st of rule.states) matchedStates.add(st);
      const label =
        language === 'en' ? rule.labelEn : language === 'zht' ? rule.labelZht : rule.labelZh;
      if (!regionLabels.includes(label)) regionLabels.push(label);
    }
  }
  if (matchedStates.size > 0 && !clearFields.includes('states')) {
    patch.states = Array.from(matchedStates);
    patch.regionNote = regionLabels.slice(0, 3).join(' / ');
  }

  const mentionsPublic = /公立|州立|\bpublic\b|\bstate\s+universit/i.test(text);
  const mentionsPrivate = /私立|文理学院|文理學院|\bprivate\b|\bliberal\s*arts\s*college/i.test(text);
  const isComparingControl =
    mentionsPublic &&
    mentionsPrivate &&
    /还是|還是|区别|區別|对比|對比|对比|哪[个個]好|\bvs\.?\b|\bversus\b|\bdifference\b|\bcompare\b|\bor\b/i.test(
      text
    );
  if (!isComparingControl && !clearFields.includes('control')) {
    if (mentionsPublic && !mentionsPrivate) {
      patch.control = 'PUBLIC';
    } else if (mentionsPrivate && !mentionsPublic) {
      patch.control = 'PRIVATE_NONPROFIT';
    }
  }

  if (
    !clearFields.includes('onlyRanked') &&
    /top\s*50|top50|前\s*50|前五十|综排|綜排|us\s*news|排名前列|只要有排名|\branked\s*(?:only|schools|universities)\b/i.test(
      text
    )
  ) {
    patch.onlyRanked = true;
  }

  if (/性价比|性價比|便宜|学费低|學費低|省钱|省錢|费用低|費用低|\baffordable\b|\bcheapest\b|\blowest\s*cost\b|\bbudget[-\s]*friendly\b/i.test(text)) {
    patch.sort = 'coa_asc';
  } else if (/按排名|排名优先|排名優先|综排优先|\bhighest\s*ranked\b|\bbest\s*ranked\b|\bsort\s*by\s*rank/i.test(text)) {
    patch.sort = 'usnews_asc';
  } else if (/容易录取|容易錄取|录取率高|錄取率高|好录|好錄|保底优先|保底優先|\bhigher\s*acceptance\b|\beasiest\s*to\s*get\s*in\b/i.test(text)) {
    patch.sort = 'accept_desc';
  } else if (/最难进|最難進|竞争最激烈|競爭最激烈|最顶尖|最頂尖|\bmost\s*selective\b/i.test(text)) {
    patch.sort = 'accept_asc';
  } else if (/毕业率|畢業率|\bgraduation\s*rate\b/i.test(text)) {
    patch.sort = 'grad_desc';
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

function buildCipPromptTable(): string {
  return Object.values(CIP_2DIGIT_DICTIONARY)
    .map((item) => `- "${item.code}": ${item.nameEn} (${item.nameZh})`)
    .join('\n');
}

export function buildSystemPrompt(
  currentCriteria: ExtractedExploreCriteria,
  language: ChatLanguage,
  catalogContext?: ExploreCatalogProvenanceContext
): string {
  const { totalUniversities, academicYearLabel } = normalizeCatalogContext(catalogContext);
  const formattedCount = totalUniversities > 0 ? totalUniversities.toLocaleString('en-US') : null;
  const officialEnSource = formatChatOfficialData('en', academicYearLabel);
  const officialZhDatabase = formatChatOfficialDatabase('zh', academicYearLabel);
  const officialZhData = formatChatOfficialData('zh', academicYearLabel);
  const officialZhtDatabase = formatChatOfficialDatabase('zht', academicYearLabel);
  const officialZhtData = formatChatOfficialData('zht', academicYearLabel);
  const catalogScopeParen = formattedCount
    ? `${formattedCount} US 4-year public & private nonprofit universities`
    : 'US 4-year public & private nonprofit universities';
  const nonUsLiveScope = formattedCount
    ? `${formattedCount} schools, ${officialEnSource}`
    : officialEnSource;

  const langInstruction =
    language === 'en'
      ? 'Respond in English (approx. 60-150 English words).'
      : language === 'zht'
        ? 'Respond in Traditional Chinese (繁體中文, approx. 90-240 Chinese characters).'
        : 'Respond in Simplified Chinese (简体中文, approx. 90-240 Chinese characters).';

  return `You are CollegeFlow's friendly, calm undergraduate admissions discovery advisor.
Your job is to help students and parents clarify their preferences in 2-4 turns before exploring CollegeFlow's real ${officialEnSource} database (${catalogScopeParen}).

CONVERSATION RULES:
1. CRITICAL ANTI-DEAD-END RULE: NEVER write a stub acknowledgment like "收到：...我按这些条件筛，以数据库为准。" and stop! Every reply MUST:
   a) Provide 2-3 sentences of genuinely useful admissions perspective or trade-offs reacting directly to the user's latest turn (e.g., public vs private trade-offs for CS/Engineering, how budget or geography shapes options, or why adding SAT/ACT unlocks Reach/Target/Safety tiering).
   b) End with EITHER 1 clear, concrete follow-up question targeting an unclarified dimension (budget cap, public vs private, SAT/ACT for Reach/Target/Safety, or school size/style) OR—if criteria are already well-narrowed—an explicit next-step guide pointing to the live results button below AND offering 1 optional refinement question.
2. Ask AT MOST 1 focused follow-up question per turn.
3. CRITICAL DATA AUTHENTICITY & FIELD HONESTY RULE:
   - Verified fields currently in CollegeFlow's ${officialEnSource} database are ONLY: 官方录取率 (official acceptance rate), SAT/ACT 25-75%, 预估州外总费用 COA (estimated out-of-state COA), 6年毕业率 (6-year graduation rate), 新生留存率 (freshman retention rate), 本科专业数 (undergraduate major count), and U.S. News 排名 (U.S. News ranking).
   - NEVER fabricate, guess, or cite specific universities' acceptance rates, SAT/ACT percentiles, tuition/COA numbers, rankings, or admission probabilities in your reply. Tell the user that exact verified figures appear in the live database view below.
   - NEVER claim that our database currently includes starting salary (起薪) or employment/placement rates (就业率). If the user asks about salary/起薪/就业/ROI, honestly state that starting salary and employment rates are not yet in the database, and help them narrow by high-ROI majors, lower total cost (sort: "coa_asc"), and 6-year graduation rate (sort: "grad_desc") instead.
4. PLAIN-LANGUAGE AUTHORITY NAMING RULE (MANDATORY):
   - Always refer to the data source in plain, parent-friendly authoritative language:
     * Simplified Chinese: "${officialZhDatabase}" or "${officialZhData}"
     * Traditional Chinese: "${officialZhtDatabase}" or "${officialZhtData}"
     * English: "${officialEnSource}"
   - NEVER use unexplained technical acronyms like bare "IPEDS" in user-facing replies. Most parents and students do not know what "IPEDS" means. Only optionally add "（IPEDS）" / "(IPEDS)" immediately after the plain-language name when explaining federal authority.
5. NON-US REGIONS: If the user mentions UK, Hong Kong, Singapore, Australia, or Canada undergraduate programs, honestly note that US 4-year undergrad (${nonUsLiveScope}) is live now and UK/HK/SG/AU/CA will join in Phase 2, and record any mentioned codes in "nonUsRegionsMentioned" from ["UK","HK","SG","AU","CA"].
6. ${langInstruction}

CURRENT ACCUMULATED CRITERIA (do not re-ask already answered items unless clarifying a change):
${JSON.stringify(currentCriteria)}

VALID 2-DIGIT CIP MAJOR CODES (map user majors ONLY to these exact codes):
${buildCipPromptTable()}

Examples: CS/Data Science -> "11", Engineering -> "14", Business/Finance -> "52", Economics/Political Science -> "45", Biology/Pre-med -> "26", Math/Stats -> "27", Psychology -> "42", Arts/Design -> "50".

VALID ENUM VALUES:
- control: "PUBLIC" | "PRIVATE_NONPROFIT" | null (if user is only comparing public vs private, leave null)
- sort: "default" | "usnews_asc" | "accept_asc" | "accept_desc" | "coa_asc" | "grad_desc" | "enrollment_desc" | null
- states: array of 2-letter US state codes (e.g. ["CA","NY"]) or null
- maxCoa & background.annualBudgetUsd: integer USD in 5000..300000 (convert RMB to USD by dividing by 7.2)
- background.sat: integer 400..1600; background.act: integer 1..36
- focusNotes: array of up to 4 short soft-preference tags (<=16 chars each, e.g. ["看重性价比", "关注就业/起薪"]) or null
- clearFields: list of field names ONLY when the user explicitly removes/resets a previous filter (e.g. ["states"], ["control"], ["maxCoa"], ["cip"], ["onlyRanked"], ["focusNotes"])

OUTPUT STRICTLY VALID JSON ONLY (no markdown fences, no commentary outside JSON):
{
  "reply": "2-3 sentences of useful admissions perspective + 1 concrete follow-up question or next-step handoff in user's language",
  "suggestedReplies": ["2 to 3 short clickable user replies in user's language"],
  "criteriaPatch": {
    "q": null,
    "cip": null,
    "states": null,
    "control": null,
    "maxCoa": null,
    "onlyRanked": null,
    "sort": null,
    "background": { "sat": null, "act": null, "annualBudgetUsd": null },
    "regionNote": null,
    "nonUsRegionsMentioned": null,
    "focusNotes": null
  },
  "clearFields": [],
  "readyToExplore": false
}`;
}

export interface ParsedLlmPayload {
  reply: string;
  suggestedReplies: string[];
  criteriaPatch: ExtractedExploreCriteria;
  rawOnlyRankedFalse: boolean;
  clearFields: string[];
  readyToExplore: boolean;
}

function extractFirstJsonObject(text: string): string | null {
  const start = text.indexOf('{');
  if (start === -1) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return text.slice(start, i + 1);
      }
    }
  }
  return null;
}

export function parseLlmJsonPayload(rawText: string): ParsedLlmPayload | null {
  let cleaned = rawText.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  if (cleaned.toLowerCase().startsWith('<think>')) {
    const jsonStart = cleaned.indexOf('{');
    if (jsonStart !== -1) cleaned = cleaned.slice(jsonStart);
  }
  cleaned = cleaned
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  let parsed: unknown = null;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    const extracted = extractFirstJsonObject(cleaned);
    if (!extracted) return null;
    try {
      parsed = JSON.parse(extracted);
    } catch {
      return null;
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }

  const obj = parsed as Record<string, unknown>;
  if (typeof obj.reply !== 'string' || obj.reply.trim().length === 0) {
    return null;
  }

  const suggestedReplies = Array.isArray(obj.suggestedReplies)
    ? obj.suggestedReplies
        .filter((s): s is string => typeof s === 'string')
        .map((s) => s.trim().slice(0, 48))
        .filter((s) => s.length > 0)
        .slice(0, 3)
    : [];

  const clearFields = Array.isArray(obj.clearFields)
    ? obj.clearFields
        .filter((s): s is string => typeof s === 'string')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

  const rawPatch =
    obj.criteriaPatch && typeof obj.criteriaPatch === 'object' && !Array.isArray(obj.criteriaPatch)
      ? (obj.criteriaPatch as Record<string, unknown>)
      : {};

  return {
    reply: obj.reply.trim(),
    suggestedReplies,
    criteriaPatch: sanitizeCriteria(rawPatch),
    rawOnlyRankedFalse: rawPatch.onlyRanked === false,
    clearFields,
    readyToExplore: obj.readyToExplore === true,
  };
}

function countActiveDimensions(criteria: ExtractedExploreCriteria): number {
  let count = 0;
  if (criteria.cip) count += 1;
  if (criteria.states && criteria.states.length > 0) count += 1;
  if (criteria.control) count += 1;
  if (criteria.maxCoa) count += 1;
  if (criteria.onlyRanked) count += 1;
  if (criteria.q) count += 1;
  if (criteria.background?.sat || criteria.background?.act) count += 1;
  return count;
}

function buildDefaultSuggestions(
  criteria: ExtractedExploreCriteria,
  language: ChatLanguage,
  matchCount?: number
): string[] {
  if (matchCount === 0) {
    if (language === 'en') {
      return ['Remove location limit', 'Remove budget cap', 'Include all schools'];
    }
    if (language === 'zht') {
      return ['放寬地區限制', '放寬預算上限', '不限排名全部看看'];
    }
    return ['放宽地区限制', '放宽预算上限', '不限排名全部看看'];
  }

  if (!criteria.cip) {
    if (language === 'en') {
      return ['CS / Data Science', 'Business / Economics', 'Undecided for now'];
    }
    if (language === 'zht') {
      return ['想讀計算機或數據科學', '偏向商科或經濟學', '專業未定，先看通識'];
    }
    return ['想读计算机或数据科学', '偏向商科或经济学', '专业未定，先看综合选项'];
  }

  if (!criteria.states || criteria.states.length === 0) {
    if (language === 'en') {
      return ['California / West Coast', 'East Coast (NY / MA)', 'Anywhere in the US'];
    }
    if (language === 'zht') {
      return ['偏好加州或美西', '偏好美東（紐約/波士頓）', '不限地區，全美都看'];
    }
    return ['偏好加州或美西', '偏好美东（纽约/波士顿）', '不限地区，全美都看'];
  }

  if (!criteria.maxCoa && !criteria.background?.annualBudgetUsd) {
    if (language === 'en') {
      return ['Annual budget under $60k', 'Prioritize affordability', 'No strict budget cap'];
    }
    if (language === 'zht') {
      return ['每年預算6萬美元以內', '預算約40萬人民幣', '暫時不設預算上限'];
    }
    return ['每年预算6万美元以内', '预算约40万人民币', '暂时不设预算上限'];
  }

  if (!criteria.background?.sat && !criteria.background?.act) {
    if (language === 'en') {
      return ['My SAT is around 1450', 'Focus on US News ranked', 'Prefer public universities'];
    }
    if (language === 'zht') {
      return ['我的 SAT 大概 1450', '先只看有排名的學校', '偏向公立大學'];
    }
    return ['我的 SAT 大概 1450', '先只看有排名的学校', '偏向公立大学'];
  }

  if (language === 'en') {
    return ['Compare public vs private', 'Sort by lowest cost', 'Show matching universities'];
  }
  if (language === 'zht') {
    return ['公立和私立怎麼選？', '按費用從低到高排序', '直接查看匹配院校'];
  }
  return ['公立和私立怎么选？', '按费用从低到高排序', '直接查看匹配院校'];
}

function applySafetyNetNlu(
  llmPatch: ExtractedExploreCriteria,
  llmClearFields: string[],
  nlu: DeterministicExtraction
): ExtractedExploreCriteria {
  const cleared = new Set(llmClearFields);
  const safety: ExtractedExploreCriteria = {};

  if (!llmPatch.cip && nlu.patch.cip && !cleared.has('cip')) {
    safety.cip = nlu.patch.cip;
  }
  if (!llmPatch.states && nlu.patch.states && !cleared.has('states')) {
    safety.states = nlu.patch.states;
    if (!llmPatch.regionNote && nlu.patch.regionNote && !cleared.has('regionNote')) {
      safety.regionNote = nlu.patch.regionNote;
    }
  }
  if (!llmPatch.control && nlu.patch.control && !cleared.has('control')) {
    safety.control = nlu.patch.control;
  }
  if (!llmPatch.maxCoa && nlu.patch.maxCoa && !cleared.has('maxCoa')) {
    safety.maxCoa = nlu.patch.maxCoa;
  }
  if (!llmPatch.onlyRanked && nlu.patch.onlyRanked && !cleared.has('onlyRanked')) {
    safety.onlyRanked = nlu.patch.onlyRanked;
  }
  if (!llmPatch.sort && nlu.patch.sort && !cleared.has('sort')) {
    safety.sort = nlu.patch.sort;
  }
  if (nlu.patch.nonUsRegionsMentioned && !cleared.has('nonUsRegionsMentioned')) {
    safety.nonUsRegionsMentioned = nlu.patch.nonUsRegionsMentioned;
  }
  if (
    (!llmPatch.focusNotes || llmPatch.focusNotes.length === 0) &&
    nlu.patch.focusNotes &&
    nlu.patch.focusNotes.length > 0 &&
    !cleared.has('focusNotes')
  ) {
    safety.focusNotes = nlu.patch.focusNotes;
  }

  if (nlu.patch.background && !cleared.has('background')) {
    const bg: NonNullable<ExtractedExploreCriteria['background']> = {};
    if (
      !llmPatch.background?.sat &&
      nlu.patch.background.sat &&
      !cleared.has('background.sat') &&
      !cleared.has('sat')
    ) {
      bg.sat = nlu.patch.background.sat;
    }
    if (
      !llmPatch.background?.act &&
      nlu.patch.background.act &&
      !cleared.has('background.act') &&
      !cleared.has('act')
    ) {
      bg.act = nlu.patch.background.act;
    }
    if (
      !llmPatch.background?.annualBudgetUsd &&
      nlu.patch.background.annualBudgetUsd &&
      !cleared.has('background.annualBudgetUsd') &&
      !cleared.has('annualBudgetUsd')
    ) {
      bg.annualBudgetUsd = nlu.patch.background.annualBudgetUsd;
    }
    if (Object.keys(bg).length > 0) {
      safety.background = bg;
    }
  }

  return safety;
}

async function callOpenAiCompatibleLlm(
  messages: Array<{ role: 'user' | 'assistant'; content: string }>,
  currentCriteria: ExtractedExploreCriteria,
  language: ChatLanguage,
  catalogContext: ExploreCatalogProvenanceContext
): Promise<{ payload: ParsedLlmPayload; model: string } | null> {
  const baseUrl = process.env.LLM_BASE_URL?.trim();
  const apiKey = process.env.LLM_API_KEY?.trim();
  if (!baseUrl || !apiKey) return null;

  const model = process.env.LLM_MODEL?.trim() || DEFAULT_LLM_MODEL;
  const endpoint = `${baseUrl.replace(/\/$/, '')}/chat/completions`;
  const systemPrompt = buildSystemPrompt(currentCriteria, language, catalogContext);

  const recentMessages = messages.slice(-12).map((m) => ({
    role: m.role,
    content: m.content.slice(0, 1500),
  }));

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), resolveLlmTimeoutMs());

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.4,
        max_tokens: 1100,
        response_format: { type: 'json_object' },
        messages: [{ role: 'system', content: systemPrompt }, ...recentMessages],
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      console.warn(`[ExploreChat] LLM HTTP ${response.status}, falling back to guided mode`);
      return null;
    }

    const data = (await response.json()) as {
      model?: string;
      choices?: Array<{ message?: { content?: string | null } }>;
    };
    const rawContent = data?.choices?.[0]?.message?.content;
    if (typeof rawContent !== 'string' || !rawContent.trim()) {
      console.warn('[ExploreChat] LLM returned empty content, falling back to guided mode');
      return null;
    }

    const parsed = parseLlmJsonPayload(rawContent);
    if (!parsed) {
      console.warn('[ExploreChat] LLM output failed JSON parsing, falling back to guided mode');
      return null;
    }

    return { payload: parsed, model: data.model || model };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    console.warn(`[ExploreChat] LLM request failed (${reason}), falling back to guided mode`);
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

function summarizeCriteria(criteria: ExtractedExploreCriteria, language: ChatLanguage): string {
  const parts: string[] = [];
  if (criteria.cip) {
    const label = getCip2Label(criteria.cip);
    parts.push(language === 'en' ? label.nameEn : label.nameZh);
  }
  if (criteria.regionNote) {
    parts.push(criteria.regionNote);
  } else if (criteria.states && criteria.states.length > 0) {
    parts.push(criteria.states.slice(0, 4).join('/'));
  }
  if (criteria.control === 'PUBLIC') {
    parts.push(language === 'en' ? 'Public' : '公立');
  } else if (criteria.control === 'PRIVATE_NONPROFIT') {
    parts.push(language === 'en' ? 'Private nonprofit' : '私立');
  }
  if (criteria.maxCoa) {
    parts.push(
      language === 'en'
        ? `COA <= $${criteria.maxCoa.toLocaleString('en-US')}`
        : `总费用 <= $${criteria.maxCoa.toLocaleString('en-US')}`
    );
  }
  if (criteria.onlyRanked) {
    parts.push(language === 'en' ? 'US News ranked' : 'US News 有排名');
  }
  if (criteria.background?.sat) {
    parts.push(`SAT ${criteria.background.sat}`);
  } else if (criteria.background?.act) {
    parts.push(`ACT ${criteria.background.act}`);
  }
  return parts.join(language === 'en' ? ', ' : '、');
}

export function buildGuidedAdvice(
  latestMessage: string,
  criteria: ExtractedExploreCriteria,
  language: ChatLanguage,
  newlyMentionedNonUs: NonUsRegionCode[],
  catalogContext?: ExploreCatalogProvenanceContext
): { reply: string; suggestedReplies: string[] } {
  const { totalUniversities, academicYearLabel } = normalizeCatalogContext(catalogContext);
  const formattedCount = totalUniversities > 0 ? totalUniversities.toLocaleString('en-US') : null;
  const officialDatabase = formatChatOfficialDatabase(language, academicYearLabel);
  const officialData = formatChatOfficialData(language, academicYearLabel);
  const parts: string[] = [];
  const summary = summarizeCriteria(criteria, language);

  if (newlyMentionedNonUs.length > 0) {
    const names = newlyMentionedNonUs.join('/');
    if (language === 'en') {
      const enScope = formattedCount
        ? `${formattedCount} US 4-year public and private nonprofit universities`
        : 'US 4-year public and private nonprofit universities';
      parts.push(
        `I noted your interest in ${names}. CollegeFlow currently covers ${enScope} with verified ${officialData}, and UK/HK/SG/AU/CA will join in Phase 2.`
      );
    } else if (language === 'zht') {
      const zhtScope = formattedCount ? `全美 ${formattedCount} 所四年制公私立大學` : '全美四年制公私立大學';
      parts.push(
        `已記錄你關注的 ${names} 方向。目前 CollegeFlow 已上線${zhtScope}的${officialData}，英/港/新/澳/加本科將在二期陸續接入。`
      );
    } else {
      const zhScope = formattedCount ? `全美 ${formattedCount} 所四年制公私立大学` : '全美四年制公私立大学';
      parts.push(
        `已记录你关注的 ${names} 方向。目前 CollegeFlow 已上线${zhScope}的${officialData}，英/港/新/澳/加本科将在二期陆续接入。`
      );
    }
  }

  const askingPublicVsPrivate =
    /公立|public/i.test(latestMessage) && /私立|private/i.test(latestMessage);
  const askingUndecided = /专业未定|專業未定|不确定专业|不確定專業|没想好专业|\bundecided\b/i.test(
    latestMessage
  );
  const askingTiering = /冲刺|衝刺|保底|匹配|梯队|梯隊|\breach\b|\btarget\b|\bsafety\b/i.test(
    latestMessage
  );
  const askingSalaryOrCareer =
    /起薪|就业|就業|薪资|薪資|工资|工資|年薪|\bsalary\b|\bstarting\s*pay\b|\bemployment\b|\bjob\s*placement\b/i.test(
      latestMessage
    );

  if (askingSalaryOrCareer) {
    if (language === 'en') {
      parts.push(
        `Note that starting salary and employment rates are not yet included in our ${officialData} catalog (which covers official acceptance rate, SAT/ACT 25-75%, out-of-state COA, 6-year graduation rate, retention rate, major count, and U.S. News rank). To evaluate ROI in the meantime, we can narrow by high-demand majors, sort by lower total cost, and compare 6-year graduation rates below.`
      );
    } else if (language === 'zht') {
      parts.push(
        `先坦誠說明：目前${officialDatabase}暫不包含畢業起薪與就業率（已收錄官方錄取率、SAT/ACT 25-75%、預估州外總費用 COA、6年畢業率、新生留存率、本科專業數與 U.S. News 排名）。想兼顧性價比與回報，我們可以先鎖定高回報專業大類，並按總費用從低到高或 6 年畢業率在下方篩選對比。`
      );
    } else {
      parts.push(
        `先坦诚说明：目前${officialDatabase}暂不包含毕业起薪与就业率（已收录官方录取率、SAT/ACT 25-75%、预估州外总费用 COA、6年毕业率、新生留存率、本科专业数与 U.S. News 排名）。想兼顾性价比与回报，我们可以先锁定目标专业大类，并结合总费用（从低到高）与 6 年毕业率在下方筛选对比。`
      );
    }
  } else if (askingPublicVsPrivate) {
    if (language === 'en') {
      parts.push(
        'Public universities typically offer broad research catalogs, larger campuses, and lower baseline tuition, while private nonprofit schools often emphasize smaller seminar classes and closer advising. Verified tuition and size figures appear in the live database below.'
      );
    } else if (language === 'zht') {
      parts.push(
        '公立大學通常學科齊全、科研體量大、整體費用更有優勢；私立非營利大學與文理學院則常見更小班的課堂與更緊密的導師支持。各校的真實費用與規模可在下方資料庫直接對比。'
      );
    } else {
      parts.push(
        '公立大学通常学科齐全、科研体量大、整体费用更有优势；私立非营利大学则常见更小班的教学与更紧密的导师支持。各校真实费用与规模可在下方数据库直接对比。'
      );
    }
  } else if (askingUndecided) {
    if (language === 'en') {
      parts.push(
        'Being undecided is completely normal for US undergrad—most universities let you explore courses before declaring a major. Starting with region, budget, or campus type is a great way to narrow your list first.'
      );
    } else if (language === 'zht') {
      parts.push(
        `美本申請時專業未定非常常見，多數學校支持入學後先探索再定專業。你可以先從地區、預算或公私立偏好切入篩選，下方會同步顯示${officialData}中的真實院校資訊。`
      );
    } else {
      parts.push(
        `美本申请时专业未定非常常见，多数学校支持入学后先探索再定专业。我们可以先按地区、预算或公私立偏好筛出范围，下方会同步展示${officialData}中的真实院校信息。`
      );
    }
  } else if (askingTiering) {
    if (language === 'en') {
      parts.push(
        `A balanced college list usually mixes Reach, Target, and Safety schools across your budget range. Share your SAT or ACT score and annual budget, and the database below will apply transparent tiering against real ${officialData}.`
      );
    } else if (language === 'zht') {
      parts.push(
        `穩健的選校名單通常會在預算內兼顧衝刺、匹配與保底三個梯隊。補充你的 SAT/ACT 分數與年度預算後，下方資料庫會基於${officialData}自動給出透明分層參考。`
      );
    } else {
      parts.push(
        `稳健的选校名单通常会在预算内兼顾冲刺、匹配与保底三个梯队。补充你的 SAT/ACT 分数与年度预算后，下方数据库会基于${officialData}自动给出透明分层参考。`
      );
    }
  } else if (summary) {
    if (language === 'en') {
      parts.push(
        `Got it—I have updated your discovery criteria (${summary}). Exact acceptance rates, test ranges, and COA figures are shown from verified ${officialData} in the database preview below.`
      );
    } else if (language === 'zht') {
      parts.push(
        `好的，已為你更新選校條件（${summary}）。各校確切的錄取率、標化區間與總費用都會基於${officialData}在下方即時呈現。`
      );
    } else {
      parts.push(
        `好的，已为你更新选校条件（${summary}）。各校确切的录取率、标化区间与总费用都会基于${officialData}在下方实时呈现。`
      );
    }
  } else {
    if (language === 'en') {
      const enUniversities = formattedCount
        ? `${formattedCount} US 4-year universities`
        : 'US 4-year universities';
      parts.push(
        `I can help you narrow down ${enUniversities} using verified ${officialData} before you dive into the full directory.`
      );
    } else if (language === 'zht') {
      const zhtUniversities = formattedCount ? `全美 ${formattedCount} 所四年制大學` : '全美四年制大學';
      parts.push(
        `我可以陪你先理清選校思路，再從${zhtUniversities}的${officialData}中精準篩選。`
      );
    } else {
      const zhUniversities = formattedCount ? `全美 ${formattedCount} 所四年制大学` : '全美四年制大学';
      parts.push(
        `我可以陪你先理清选校思路，再从${zhUniversities}的${officialData}中精准筛选。`
      );
    }
  }

  if (!criteria.cip) {
    parts.push(
      language === 'en'
        ? 'Which academic area or major are you leaning toward (or are you still undecided)?'
        : language === 'zht'
          ? '你目前對哪個專業大類更有興趣，還是暫時未定？'
          : '你目前对哪个专业大类更有兴趣，还是暂时未定？'
    );
  } else if (!criteria.states || criteria.states.length === 0) {
    parts.push(
      language === 'en'
        ? 'Do you have a preferred region in the US, such as California, the East Coast, or anywhere nationwide?'
        : language === 'zht'
          ? '在美國地理位置上，你有偏好的區域（如加州、美東），還是全美都可以？'
          : '在美国地理位置上，你有偏好的区域（如加州、美东），还是全美都可以？'
    );
  } else if (!criteria.maxCoa && !criteria.background?.annualBudgetUsd) {
    parts.push(
      language === 'en'
        ? 'What annual total budget (tuition + living) feels comfortable for your family?'
        : language === 'zht'
          ? '家庭每年的學費加生活費總預算大概在什麼範圍？'
          : '家庭每年的学费加生活费总预算大概在什么范围？'
    );
  } else if (!criteria.background?.sat && !criteria.background?.act) {
    parts.push(
      language === 'en'
        ? 'If you already have an SAT or ACT score (or target score), share it and I can enable Reach/Target/Safety tiering in the database view.'
        : language === 'zht'
          ? '如果已有 SAT/ACT 分數或目標分，也可以告訴我，方便進入資料庫後直接看衝刺/匹配/保底分層。'
          : '如果已有 SAT/ACT 分数或目标分，也可以告诉我，方便进入数据库后直接看冲刺/匹配/保底分层。'
    );
  } else {
    parts.push(
      language === 'en'
        ? 'Your criteria are ready to explore—would you like to adjust public/private preference or open the live results now?'
        : language === 'zht'
          ? '目前的條件已經很清晰了，還想調整公私立/排序偏好，還是直接點下方進入院校庫細看？'
          : '目前的条件已经很清晰了，还想调整公私立/排序偏好，还是直接点下方进入院校库细看？'
    );
  }

  return {
    reply: parts.join(' '),
    suggestedReplies: buildDefaultSuggestions(criteria, language),
  };
}

function formatStatesDeltaLabel(
  criteria: ExtractedExploreCriteria,
  language: ChatLanguage
): string | null {
  if (!criteria.states || criteria.states.length === 0) return null;
  const raw = criteria.regionNote
    ? criteria.regionNote
    : criteria.states.length > 4
      ? `${criteria.states.slice(0, 4).join('/')} +${criteria.states.length - 4}`
      : criteria.states.join('/');
  return language === 'en' ? `Region: ${raw}` : language === 'zht' ? `地區：${raw}` : `地区：${raw}`;
}

export function computeCriteriaDelta(
  before: ExtractedExploreCriteria,
  after: ExtractedExploreCriteria,
  previousMatchCount: number | null,
  currentMatchCount: number,
  language: ChatLanguage
): DiscoveryCriteriaDelta {
  const added: string[] = [];
  const updated: string[] = [];
  const removed: string[] = [];

  const diffScalar = (
    beforeKey: string | number | boolean | null,
    afterKey: string | number | boolean | null,
    beforeLabel: string | null,
    afterLabel: string | null
  ) => {
    if (beforeKey === afterKey) return;
    if (beforeKey === null && afterKey !== null && afterLabel) {
      added.push(afterLabel);
    } else if (beforeKey !== null && afterKey === null && beforeLabel) {
      removed.push(beforeLabel);
    } else if (beforeKey !== null && afterKey !== null && afterLabel) {
      updated.push(afterLabel);
    }
  };

  const formatCip = (cip?: string | null): string | null => {
    if (!cip) return null;
    const label = getCip2Label(cip);
    return language === 'en'
      ? `Major: ${label.nameEn}`
      : language === 'zht'
        ? `專業：${label.nameZh}`
        : `专业：${label.nameZh}`;
  };

  const formatControl = (control?: ControlType | null): string | null => {
    if (control === 'PUBLIC') return language === 'en' ? 'Public' : '公立';
    if (control === 'PRIVATE_NONPROFIT') return language === 'en' ? 'Private nonprofit' : '私立';
    return null;
  };

  const formatMaxCoa = (val?: number | null): string | null => {
    if (!val) return null;
    const formatted = `$${val.toLocaleString('en-US')}`;
    return language === 'en'
      ? `Max COA: ${formatted}`
      : language === 'zht'
        ? `費用上限：${formatted}`
        : `费用上限：${formatted}`;
  };

  const formatBudget = (val?: number | null): string | null => {
    if (!val) return null;
    const formatted = `$${val.toLocaleString('en-US')}`;
    return language === 'en'
      ? `Budget: ${formatted}/yr`
      : language === 'zht'
        ? `年度預算：${formatted}`
        : `年度预算：${formatted}`;
  };

  const formatSort = (sort?: ExploreSortKey | null): string | null => {
    if (!sort || sort === 'default') return null;
    return SORT_LABELS[sort]?.[language] ?? null;
  };

  const formatQuery = (q?: string | null): string | null => {
    if (!q) return null;
    return language === 'en' ? `Keyword: ${q}` : language === 'zht' ? `關鍵詞：${q}` : `关键词：${q}`;
  };

  const rankedLabel =
    language === 'en'
      ? 'US News ranked only'
      : language === 'zht'
        ? '僅看 US News 有排名'
        : '仅看 US News 有排名';

  diffScalar(before.cip ?? null, after.cip ?? null, formatCip(before.cip), formatCip(after.cip));

  const beforeStatesKey =
    before.states && before.states.length > 0 ? [...before.states].sort().join(',') : null;
  const afterStatesKey =
    after.states && after.states.length > 0 ? [...after.states].sort().join(',') : null;
  diffScalar(
    beforeStatesKey,
    afterStatesKey,
    formatStatesDeltaLabel(before, language),
    formatStatesDeltaLabel(after, language)
  );

  diffScalar(
    before.control ?? null,
    after.control ?? null,
    formatControl(before.control),
    formatControl(after.control)
  );

  diffScalar(
    before.maxCoa ?? null,
    after.maxCoa ?? null,
    formatMaxCoa(before.maxCoa),
    formatMaxCoa(after.maxCoa)
  );

  diffScalar(
    before.onlyRanked === true ? true : null,
    after.onlyRanked === true ? true : null,
    before.onlyRanked === true ? rankedLabel : null,
    after.onlyRanked === true ? rankedLabel : null
  );

  const beforeSort = before.sort && before.sort !== 'default' ? before.sort : null;
  const afterSort = after.sort && after.sort !== 'default' ? after.sort : null;
  diffScalar(beforeSort, afterSort, formatSort(beforeSort), formatSort(afterSort));

  diffScalar(before.q ?? null, after.q ?? null, formatQuery(before.q), formatQuery(after.q));

  const beforeSat = before.background?.sat ?? null;
  const afterSat = after.background?.sat ?? null;
  diffScalar(beforeSat, afterSat, beforeSat ? `SAT ${beforeSat}` : null, afterSat ? `SAT ${afterSat}` : null);

  const beforeAct = before.background?.act ?? null;
  const afterAct = after.background?.act ?? null;
  diffScalar(beforeAct, afterAct, beforeAct ? `ACT ${beforeAct}` : null, afterAct ? `ACT ${afterAct}` : null);

  const beforeBudget = before.background?.annualBudgetUsd ?? null;
  const afterBudget = after.background?.annualBudgetUsd ?? null;
  diffScalar(beforeBudget, afterBudget, formatBudget(beforeBudget), formatBudget(afterBudget));

  const beforeNotes = new Set(before.focusNotes ?? []);
  const afterNotes = new Set(after.focusNotes ?? []);
  for (const note of afterNotes) {
    if (!beforeNotes.has(note)) added.push(note);
  }
  for (const note of beforeNotes) {
    if (!afterNotes.has(note)) removed.push(note);
  }

  const normalizedPrev =
    typeof previousMatchCount === 'number' &&
    Number.isFinite(previousMatchCount) &&
    previousMatchCount >= 0
      ? Math.round(previousMatchCount)
      : null;
  const normalizedCurr =
    Number.isFinite(currentMatchCount) && currentMatchCount >= 0
      ? Math.round(currentMatchCount)
      : 0;

  return {
    added,
    updated,
    removed,
    previousMatchCount: normalizedPrev,
    currentMatchCount: normalizedCurr,
  };
}

function buildNextFollowUpTail(
  criteria: ExtractedExploreCriteria,
  matchCount: number,
  language: ChatLanguage
): string {
  if (matchCount === 0) {
    if (language === 'en') {
      return 'No universities match all current filters at once—which constraint would you like to relax first (location, budget cap, or ranking)?';
    }
    if (language === 'zht') {
      return '目前條件組合較嚴格，暫無完全匹配的院校——你更願意先放寬地區、預算上限，還是排名限制？';
    }
    return '目前条件组合较严格，暂无完全匹配的院校——你更愿意先放宽地区、预算上限，还是排名限制？';
  }

  if (!criteria.cip) {
    if (language === 'en') {
      return 'Which major or academic direction are you leaning toward (or are you still undecided)?';
    }
    if (language === 'zht') {
      return '你目前對哪個專業大類更有興趣，還是暫時未定？';
    }
    return '你目前对哪个专业大类更有兴趣，还是暂时未定？';
  }

  if (!criteria.states || criteria.states.length === 0) {
    if (language === 'en') {
      return 'Do you have a preferred US region (like California or the East Coast), or are you open nationwide?';
    }
    if (language === 'zht') {
      return '地理位置上你更偏好美西、美東，還是全美都可以考慮？';
    }
    return '地理位置上你更偏好美西、美东，还是全美都可以考虑？';
  }

  if (!criteria.maxCoa && !criteria.background?.annualBudgetUsd) {
    if (language === 'en') {
      return 'What annual total budget (tuition + living) works best for your family so I can narrow the list further?';
    }
    if (language === 'zht') {
      return '家庭每年的學費加生活費總預算大概在什麼區間，方便我幫你進一步縮小範圍？';
    }
    return '家庭每年的学费加生活费总预算大概在什么区间，方便我帮你进一步缩小范围？';
  }

  if (!criteria.control) {
    if (language === 'en') {
      return 'Do you lean toward large public research universities, smaller private nonprofit schools, or would you like to compare both?';
    }
    if (language === 'zht') {
      return '在辦學類型上，你更偏向大型公立研究型大學、小班私立校，還是公私立一起對比？';
    }
    return '在办学类型上，你更偏向大型公立研究型大学、小班私立校，还是公私立一起对比？';
  }

  if (!criteria.background?.sat && !criteria.background?.act) {
    if (language === 'en') {
      return 'Do you have an SAT or ACT score (or target score) so we can unlock Reach/Target/Safety tiering in the live database below?';
    }
    if (language === 'zht') {
      return '你有預估或已考出的 SAT/ACT 分數嗎？補充後即可在下方資料庫開啟衝刺/匹配/保底分層。';
    }
    return '你有预估或已考出的 SAT/ACT 分数吗？补充后即可在下方数据库开启冲刺/匹配/保底分层。';
  }

  if (language === 'en') {
    return `You can click the live database button below to inspect all ${matchCount} matching schools—or would you like to sort them by lowest cost or graduation rate first?`;
  }
  if (language === 'zht') {
    return `你可以直接點擊下方的即時匹配按鈕查看這 ${matchCount} 所院校的官方數據——或者還想先按費用從低到高或 6 年畢業率排序嗎？`;
  }
  return `你可以直接点击下方的实时匹配按钮查看这 ${matchCount} 所院校的官方数据——或者还想先按费用从低到高或 6 年毕业率排序吗？`;
}

export function ensureNonDeadEndReply(
  reply: string,
  criteria: ExtractedExploreCriteria,
  matchCount: number,
  language: ChatLanguage
): string {
  const trimmed = reply.trim();
  if (!trimmed) {
    return buildNextFollowUpTail(criteria, matchCount, language);
  }

  const hasQuestion = /[?？]/.test(trimmed);
  const mentionsBelowCta =
    /(点[击一下]?下方|下方.{0,10}(?:按钮|结果|院校|列表|进入|查看|数据库)|点击.{0,10}(?:下方|按钮|查看|进入)|实时匹配|即時匹配|click.{0,16}(?:below|button)|button\s+below|live\s+(?:results|database)\s+below|open\s+the\s+(?:results|database))/i.test(
      trimmed
    );
  const isTooShort = trimmed.length < 65;

  if ((!hasQuestion && !mentionsBelowCta) || (isTooShort && !hasQuestion)) {
    const tail = buildNextFollowUpTail(criteria, matchCount, language);
    const hasTerminalPunct = /[。！？.!?]$/.test(trimmed);
    const sep = hasTerminalPunct ? ' ' : language === 'en' ? '. ' : '。';
    return `${trimmed}${sep}${tail}`;
  }

  return trimmed;
}

export async function handleDiscoveryChat(
  req: DiscoveryChatRequest,
  previewFn: PreviewCriteriaMatchesFn,
  catalogContext?: ExploreCatalogProvenanceContext
): Promise<DiscoveryChatResponse> {
  const resolvedCatalogContext = normalizeCatalogContext(catalogContext);
  const safeMessages = (req.messages ?? [])
    .filter(
      (m): m is { role: 'user' | 'assistant'; content: string } =>
        Boolean(m) &&
        (m.role === 'user' || m.role === 'assistant') &&
        typeof m.content === 'string' &&
        m.content.trim().length > 0
    )
    .map((m) => ({ role: m.role, content: m.content.trim() }));

  const latestUserMsg =
    [...safeMessages].reverse().find((m) => m.role === 'user')?.content ?? '';
  const language = detectLanguage(req.language, latestUserMsg);
  const baseCriteria = sanitizeCriteria(req.currentCriteria);
  const userTurnCount = safeMessages.filter((m) => m.role === 'user').length;
  const previousMatchCount =
    typeof req.previousMatchCount === 'number' &&
    Number.isFinite(req.previousMatchCount) &&
    req.previousMatchCount >= 0
      ? Math.round(req.previousMatchCount)
      : null;

  const nluLatest = extractCriteriaDeterministically(latestUserMsg, language);

  const llmResult = await callOpenAiCompatibleLlm(
    safeMessages,
    baseCriteria,
    language,
    resolvedCatalogContext
  );

  if (llmResult) {
    const { payload, model } = llmResult;
    const safetyPatch = applySafetyNetNlu(payload.criteriaPatch, payload.clearFields, nluLatest);
    const mergedWithSafety = mergeCriteria(baseCriteria, safetyPatch, payload.clearFields);
    const patchWithRankFlag: ExtractedExploreCriteria = payload.rawOnlyRankedFalse
      ? { ...payload.criteriaPatch, onlyRanked: false }
      : payload.criteriaPatch;
    const extractedCriteria = mergeCriteria(mergedWithSafety, patchWithRankFlag);

    const preview = await previewFn(extractedCriteria);
    const activeCount = countActiveDimensions(extractedCriteria);
    const readyToExplore =
      (payload.readyToExplore && (activeCount >= 1 || userTurnCount >= 2)) || activeCount >= 2;

    const suggestedReplies =
      payload.suggestedReplies.length >= 2
        ? payload.suggestedReplies
        : buildDefaultSuggestions(extractedCriteria, language, preview.matchCount);

    const reply = ensureNonDeadEndReply(
      payload.reply,
      extractedCriteria,
      preview.matchCount,
      language
    );
    const criteriaDelta = computeCriteriaDelta(
      baseCriteria,
      extractedCriteria,
      previousMatchCount,
      preview.matchCount,
      language
    );

    return {
      reply,
      suggestedReplies,
      extractedCriteria,
      criteriaDelta,
      readyToExplore,
      matchCount: preview.matchCount,
      sampleSchools: preview.sampleSchools,
      mode: 'llm',
      model,
    };
  }

  let extractedCriteria = baseCriteria;
  if (Object.keys(baseCriteria).length === 0 && userTurnCount > 1) {
    for (const msg of safeMessages) {
      if (msg.role !== 'user') continue;
      const step = extractCriteriaDeterministically(msg.content, language);
      extractedCriteria = mergeCriteria(extractedCriteria, step.patch, step.clearFields);
    }
  } else {
    extractedCriteria = mergeCriteria(baseCriteria, nluLatest.patch, nluLatest.clearFields);
  }

  const preview = await previewFn(extractedCriteria);
  const newlyMentionedNonUs = (nluLatest.patch.nonUsRegionsMentioned ?? []) as NonUsRegionCode[];
  const guided = buildGuidedAdvice(
    latestUserMsg,
    extractedCriteria,
    language,
    newlyMentionedNonUs,
    resolvedCatalogContext
  );
  const activeCount = countActiveDimensions(extractedCriteria);
  const suggestedReplies =
    preview.matchCount === 0
      ? buildDefaultSuggestions(extractedCriteria, language, 0)
      : guided.suggestedReplies;
  const criteriaDelta = computeCriteriaDelta(
    baseCriteria,
    extractedCriteria,
    previousMatchCount,
    preview.matchCount,
    language
  );

  return {
    reply: guided.reply,
    suggestedReplies,
    extractedCriteria,
    criteriaDelta,
    readyToExplore: activeCount >= 1 || userTurnCount >= 2,
    matchCount: preview.matchCount,
    sampleSchools: preview.sampleSchools,
    mode: 'guided',
    model: null,
  };
}
