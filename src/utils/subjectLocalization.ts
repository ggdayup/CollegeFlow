/**
 * @intent Pure bilingual localization helpers for subject/major rankings, institution ranking categories, and Princeton Review topical lists.
 * @hard-gate Zero DOM/browser imports; zero raw SCREAMING_SNAKE_CASE key leaks in UI copy (PRD-002).
 */
import type {
  InstitutionRankingSource,
  MajorRankingItem,
  SubjectRankingSource,
} from '../types/explore';
import { toSimplified, toTraditional } from './chineseLocalization';

export type SubjectLocalizationLanguage = 'zh' | 'zht' | 'en';

function localizeLocal(language: SubjectLocalizationLanguage, zh: string, en: string): string {
  if (language === 'en') return en;
  return language === 'zht' ? toTraditional(zh) : toSimplified(zh);
}

function localizeZhOnly(language: SubjectLocalizationLanguage, zh: string): string {
  return language === 'zht' ? toTraditional(zh) : toSimplified(zh);
}

export const PRINCETON_TOPIC_LABELS_ZH: Readonly<Record<string, string>> = {
  FRIENDLIEST_STUDENTS: '最友善的学生群体',
  THEIR_STUDENTS_LOVE_THESE_COLLEGES: '学生最喜爱的大学',
  BEST_CAMPUS_FOOD: '最佳校园美食',
  BEST_CAREER_SERVICES: '最佳职业发展服务',
  BEST_HEALTH_SERVICES: '最佳校园医疗服务',
  BEST_RUN_COLLEGES: '最佳行政与校园管理',
  BEST_STUDENT_SUPPORT_COUNSELING_SERVICES: '最佳学生支持与心理咨询',
  COLLEGE_CITY_GETS_HIGH_MARKS: '高分大学城体验',
  TOWN_GOWN_RELATIONS_ARE_GREAT: '最佳校城社区关系',
  BEST_ATHLETIC_FACILITIES: '最佳体育设施',
  BEST_COLLEGE_DORMS: '最佳大学宿舍',
  BEST_QUALITY_LIFE: '最佳校园生活质量',
  BEST_SCIENCE_LAB_FACILITIES: '最佳科学实验室设施',
  GREAT_FINANCIAL_AID: '最佳奖助学金支持',
  HAPPIEST_STUDENTS: '幸福感最高的学生',
  BEST_CLASSROOM_EXPERIENCE: '最佳课堂教学体验',
  BEST_COLLEGE_LIBRARY: '最佳大学图书馆',
  MOST_ACCESSIBLE_PROFESSORS: '最平易近人的教授',
  PROFESSORS_GET_HIGH_MARKS: '高评分教授团队',
  BEST_VALUE_COLLEGES: '最具性价比大学',
  BEST_SCHOOLS_FOR_INTERNSHIPS: '最佳实习机会',
  BEST_ALUMNI_NETWORK: '最佳校友网络',
  GREEN_COLLEGES: '绿色环保校园',
};

export function getPrincetonTopicLabel(
  listKey: string,
  fallbackEn: string,
  language: SubjectLocalizationLanguage = 'zh'
): string {
  if (language === 'en') {
    return fallbackEn;
  }
  const normalized = listKey
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
  const zh = Object.hasOwn(PRINCETON_TOPIC_LABELS_ZH, normalized)
    ? PRINCETON_TOPIC_LABELS_ZH[normalized]
    : undefined;
  return zh ? localizeZhOnly(language, zh) : fallbackEn;
}

/**
 * Exact (source, category) overrides covering source-specific terminology,
 * engineering specialties, and short labels where raw text lacks full context.
 */
const SOURCE_CATEGORY_ZH: Readonly<Partial<Record<SubjectRankingSource, Readonly<Record<string, string>>>>> = {
  CSRANKINGS: {
    AI: '人工智能',
    OVERALL: '计算机科学',
    INTERDISCIPLINARY: '计算机交叉学科',
    SYSTEMS: '计算机系统',
    THEORY: '计算理论',
  },
  USN_UNDERGRAD: {
    ACCOUNTING: '会计学',
    AEROSPACE_AERONAUTICAL_ASTRONAUTICAL: '航空航天工程',
    NODOC_AEROSPACE_AERONAUTICAL_ASTRONAUTICAL: '航空航天工程',
    ANALYTICS: '商业分析',
    ARTIFICIAL_INTELLIGENCE: '人工智能',
    BIOCOMPUTING_BIOINFORMATICS_BIOTECHNOLOGY: '生物计算与生物信息学',
    BIOLOGICAL_AGRICULTURAL: '生物与农业工程',
    BIOLOGICAL_BIOMEDICAL: '生物医学工程',
    CHEMICAL: '化学工程',
    CIVIL: '土木工程',
    NODOC_CIVIL: '土木工程',
    COMPUTER: '计算机工程',
    NODOC_COMPUTER: '计算机工程',
    COMPUTER_SYSTEMS: '计算机系统',
    CYBERSECURITY: '网络安全',
    DATA_ANALYTICS_SCIENCE: '数据科学与分析',
    DEVELOPMENT_ECONOMICS: '发展经济学',
    ECONOMETRICS: '计量经济学',
    ELECTRICAL_ELECTRONIC_COMMUNICATIONS: '电子与通信工程',
    NODOC_ELECTRICAL_ELECTRONIC_COMMUNICATIONS: '电子与通信工程',
    ENTREPRENEURSHIP: '创业学',
    ENVIRONMENTAL_HEALTH: '环境与环境健康工程',
    FINANCE: '金融学',
    INDUSTRIAL_MANUFACTURING: '工业与制造工程',
    INDUSTRIAL_ORGANIZATION: '产业组织学',
    INSURANCE_RISK: '保险与风险管理',
    INTERNATIONAL: '国际商务',
    INTERNATIONAL_ECONOMICS: '国际经济学',
    LABOR_ECONOMICS: '劳动经济学',
    MACROECONOMICS: '宏观经济学',
    MANAGEMENT: '管理学',
    MANAGEMENT_INFORMATION_SYSTEMS: '管理信息系统',
    MARKETING: '市场营销',
    MATERIALS: '材料工程',
    MECHANICAL: '机械工程',
    NODOC_MECHANICAL: '机械工程',
    MICROECONOMICS: '微观经济学',
    NO_DOCTORATE: '工程学（无博士点院校）',
    PETROLEUM: '石油工程',
    PRODUCTION_OPERATIONS_MANAGEMENT: '生产与运营管理',
    PROGRAMMING_LANGUAGES: '编程语言',
    PUBLIC_FINANCE: '公共财政学',
    QUANTITATIVE_ANALYSIS: '定量分析',
    REAL_ESTATE: '房地产',
    SOFTWARE_ENGINEERING: '软件工程',
    SUPPLY_CHAIN_MANAGEMENT_LOGISTICS: '供应链管理与物流',
    THEORY: '计算理论',
  },
  QS_SUBJECT: {
    ACCOUNTING_FINANCE: '会计与金融',
    ANATOMY_PHYSIOLOGY: '解剖学与生理学',
    ANTHROPOLOGY: '人类学',
    ARCHAEOLOGY: '考古学',
    CHEMICAL_ENGINEERING: '化学工程',
    CHEMISTRY: '化学',
    CIVIL_ENGINEERING: '土木与结构工程',
    CLASSICS: '古典学与古代史',
    DATA_SCIENCE_AI: '数据科学与人工智能',
    DENTISTRY: '牙科学',
    DEVELOPMENT_STUDIES: '发展研究',
    EARTH_MARINE_SCIENCES: '地球与海洋科学',
    ELECTRICAL_ENGINEERING: '电子与电气工程',
    GEOGRAPHY: '地理学',
    GEOLOGY: '地质学',
    GEOPHYSICS: '地球物理学',
    HISTORY_OF_ART: '艺术史',
    HOSPITALITY_LEISURE: '酒店与休闲管理',
    LIFE_SCIENCES_MEDICINE: '生命科学与医学',
    MARKETING: '市场营销',
    MATERIALS_SCIENCE: '材料科学',
    MECHANICAL_ENGINEERING: '机械、航空与制造工程',
    MEDICINE: '医学',
    MINERAL_MINING_ENGINEERING: '矿物与采矿工程',
    MODERN_LANGUAGES: '现代语言学',
    MUSIC: '音乐学',
    NATURAL_SCIENCES: '自然科学',
    PERFORMING_ARTS: '表演艺术',
    PETROLEUM_ENGINEERING: '石油工程',
    PHARMACY: '药学与药理学',
    POLITICS: '政治学与国际研究',
    SOCIAL_SCIENCES_MANAGEMENT: '社会科学与管理',
    SOCIOLOGY: '社会学',
    STATISTICS_OR: '统计学与运筹学',
    THEOLOGY: '神学与宗教研究',
    VETERINARY: '兽医学',
  },
  NICHE_MAJOR: {
    AGRICULTURAL_SCIENCES: '农业科学',
    ANTHROPOLOGY_ARCHAEOLOGY: '人类学与考古学',
    BUILDING_AND_CONSTRUCTION: '建筑与施工技术',
    BUSINESS_MANAGEMENT: '商业管理',
    CHEMISTRY: '化学',
    COMMUNICATIONS_JOURNALISM: '传播学与新闻学',
    COSMETOLOGY: '美容与形象设计',
    CRIMINAL_JUSTICE: '刑事司法',
    CULINARY_ARTS_AND_FOOD_SERVICE: '烹饪艺术与餐饮管理',
    DENTAL: '口腔与牙科健康',
    EARTH_AND_ENVIRONMENTAL_SCIENCES: '地球与环境科学',
    EDUCATION: '教育学',
    ENGLISH: '英语语言与文学',
    FILM_VIDEO_AND_PHOTOGRAPHY: '电影、视频与摄影',
    FINANCE_ACCOUNTING: '金融与会计学',
    FOOD_AND_NUTRITION: '食品与营养学',
    FOREIGN_LANGUAGES: '外国语言文学',
    GLOBAL_STUDIES: '全球研究',
    HEALTH_CARE_MANAGEMENT: '医疗健康管理',
    HEALTH_PROFESSIONS: '健康与医学职业预科',
    HISTORY: '历史学',
    HUMANITIES: '人文学科',
    INFORMATION_TECHNOLOGY: '信息技术',
    INTERNATIONAL_RELATIONS: '国际关系',
    LEGAL_STUDIES: '法律研究',
    MECHANICS_REPAIR: '机械维护与修理技术',
    MUSIC: '音乐学',
    PERFORMING_ARTS: '表演艺术',
    PHARMACY: '药学',
    PHILOSOPHY: '哲学',
    POLITICAL_SCIENCE: '政治学',
    PUBLIC_HEALTH: '公共卫生',
    PUBLIC_POLICY: '公共政策',
    REHABILITATION_AND_THERAPY: '康复与治疗学',
    RELIGIOUS_STUDIES_THEOLOGY: '宗教研究与神学',
    SPORTS_MANAGEMENT: '体育管理',
    VETERINARY_STUDIES: '兽医学',
    VISUAL_ARTS: '视觉艺术',
  },
};

/**
 * Normalized lowercase subject name mapping covering all OVERALL category entries
 * across USN_UNDERGRAD, QS_SUBJECT, NICHE_MAJOR, and CSRANKINGS plus shared names.
 */
const SUBJECT_NAME_EN_LOWER_ZH: Readonly<Record<string, string>> = {
  'accounting': '会计学',
  'accounting & finance': '会计与金融',
  'aerospace /aeronautical / astronautical': '航空航天工程',
  'agricultural sciences': '农业科学',
  'agriculture & forestry': '农学与林学',
  'analytics': '商业分析',
  'anatomy & physiology': '解剖学与生理学',
  'anthropology': '人类学',
  'anthropology archaeology': '人类学与考古学',
  'archaeology': '考古学',
  'architecture': '建筑学',
  'architecture / built environment': '建筑学与建成环境',
  'art & design': '艺术与设计',
  'artificial intelligence': '人工智能',
  'arts & humanities': '艺术与人文',
  'biocomputing/bioinformatics/biotechnology': '生物计算与生物信息学',
  'biological / agricultural': '生物与农业工程',
  'biological sciences': '生物科学',
  'biology': '生物学',
  'biomedical': '生物医学工程',
  'building and construction': '建筑与施工技术',
  'business & management studies': '商业与管理研究',
  'business management': '商业管理',
  'business programs': '商科',
  'chemical': '化学工程',
  'chemistry': '化学',
  'civil': '土木工程',
  'classics & ancient history': '古典学与古代史',
  'communication & media studies': '传媒与媒体研究',
  'communications journalism': '传播学与新闻学',
  'computer': '计算机工程',
  'computer science': '计算机科学',
  'computer science & information systems': '计算机科学与信息系统',
  'computer systems': '计算机系统',
  'cosmetology': '美容与形象设计',
  'criminal justice': '刑事司法',
  'culinary arts and food service': '烹饪艺术与餐饮管理',
  'cybersecurity': '网络安全',
  'data analytics/science': '数据科学与分析',
  'data science and artificial intelligence': '数据科学与人工智能',
  'dental': '口腔与牙科健康',
  'dentistry': '牙科学',
  'design': '设计学',
  'development economics': '发展经济学',
  'development studies': '发展研究',
  'earth & marine sciences': '地球与海洋科学',
  'earth and environmental sciences': '地球与环境科学',
  'econometrics': '计量经济学',
  'economics': '经济学',
  'economics & econometrics': '经济学与计量经济学',
  'education': '教育学',
  'electrical / electronic / communications': '电子与通信工程',
  'engineering': '工程学',
  'engineering & technology': '工程与技术',
  'engineering - chemical': '化学工程',
  'engineering - civil & structural': '土木与结构工程',
  'engineering - electrical & electronic': '电子与电气工程',
  'engineering - mechanical, aeronautical & manufacturing': '机械、航空与制造工程',
  'engineering - mineral & mining': '矿物与采矿工程',
  'engineering programs (doctorate)': '工程学（含博士点院校）',
  'engineering programs (no doctorate)': '工程学（无博士点院校）',
  'english': '英语语言与文学',
  'english language & literature': '英语语言与文学',
  'entrepreneurship': '创业学',
  'environmental / environmental health': '环境与环境健康工程',
  'environmental sciences': '环境科学',
  'film video and photography': '电影、视频与摄影',
  'finance': '金融学',
  'finance accounting': '金融与会计学',
  'food and nutrition': '食品与营养学',
  'foreign languages': '外国语言文学',
  'geography': '地理学',
  'geology': '地质学',
  'geophysics': '地球物理学',
  'global studies': '全球研究',
  'health care management': '医疗健康管理',
  'health professions': '健康与医学职业预科',
  'history': '历史学',
  'history of art': '艺术史',
  'hospitality & leisure management': '酒店与休闲管理',
  'humanities': '人文学科',
  'industrial / manufacturing': '工业与制造工程',
  'industrial organization': '产业组织学',
  'information technology': '信息技术',
  'insurance': '保险与风险管理',
  'interdisciplinary areas': '计算机交叉学科',
  'international business': '国际商务',
  'international economics': '国际经济学',
  'international relations': '国际关系',
  'labor economics': '劳动经济学',
  'law': '法学',
  'legal studies': '法律研究',
  'library & information management': '图书馆与信息管理',
  'life sciences & medicine': '生命科学与医学',
  'linguistics': '语言学',
  'macroeconomics': '宏观经济学',
  'management': '管理学',
  'management information systems': '管理信息系统',
  'marketing': '市场营销',
  'materials': '材料工程',
  'materials science': '材料科学',
  'mathematics': '数学',
  'mechanical': '机械工程',
  'mechanics repair': '机械维护与修理技术',
  'medicine': '医学',
  'microeconomics': '微观经济学',
  'modern languages': '现代语言学',
  'music': '音乐学',
  'natural sciences': '自然科学',
  'nursing': '护理学',
  'performing arts': '表演艺术',
  'petroleum': '石油工程',
  'petroleum engineering': '石油工程',
  'pharmacy': '药学',
  'pharmacy & pharmacology': '药学与药理学',
  'philosophy': '哲学',
  'physics': '物理学',
  'physics & astronomy': '物理学与天文学',
  'political science': '政治学',
  'politics & international studies': '政治学与国际研究',
  'production / operation management': '生产与运营管理',
  'programming languages': '编程语言',
  'psychology': '心理学',
  'psychology programs': '心理学',
  'public finance': '公共财政学',
  'public health': '公共卫生',
  'public policy': '公共政策',
  'quantitative analysis': '定量分析',
  'real estate': '房地产',
  'rehabilitation and therapy': '康复与治疗学',
  'religious studies theology': '宗教研究与神学',
  'social policy & administration': '社会政策与行政管理',
  'social sciences & management': '社会科学与管理',
  'sociology': '社会学',
  'software engineering': '软件工程',
  'sports management': '体育管理',
  'sports-related subjects': '体育相关学科',
  'statistics & operational research': '统计学与运筹学',
  'supply chain management / logistics': '供应链管理与物流',
  'systems': '计算机系统',
  'theology, divinity & religious studies': '神学与宗教研究',
  'theory': '计算理论',
  'veterinary science': '兽医学',
  'veterinary studies': '兽医学',
  'visual arts': '视觉艺术',
};

export interface SubjectRankingDisplay {
  primary: string;
  secondary: string | null;
  qualifierBadge: string | null;
}

/**
 * Resolve a clean, non-mixed primary/secondary display pair for a subject/major ranking entry.
 * Suppresses internal SCREAMING_SNAKE_CASE category tokens and only emits a readable
 * qualifier badge for U.S. News no-doctorate engineering programs (`NODOC_*`).
 */
export function resolveSubjectRankingZhName(
  item: Pick<MajorRankingItem, 'source' | 'category' | 'sourceSubjectName'>
): string | null {
  const categoryKey = item.category?.trim().toUpperCase();
  if (categoryKey && categoryKey !== 'OVERALL') {
    const bySource = SOURCE_CATEGORY_ZH[item.source]?.[categoryKey];
    if (bySource) return bySource;
  }

  const normalizedName = item.sourceSubjectName?.trim().toLowerCase();
  if (normalizedName) {
    const byName = SUBJECT_NAME_EN_LOWER_ZH[normalizedName];
    if (byName) return byName;
  }

  return null;
}

export function formatSubjectRankingDisplay(
  item: Pick<MajorRankingItem, 'source' | 'category' | 'sourceSubjectName'>,
  language: SubjectLocalizationLanguage
): SubjectRankingDisplay {
  const englishName = item.sourceSubjectName?.trim() || item.category;
  const isNoDoctorateTrack = item.category?.trim().toUpperCase().startsWith('NODOC_');
  const qualifierBadge = isNoDoctorateTrack
    ? localizeLocal(language, '无博士点院校', 'No Doctorate')
    : null;

  if (language === 'en') {
    return {
      primary: englishName,
      secondary: null,
      qualifierBadge,
    };
  }

  const zhName = resolveSubjectRankingZhName(item);
  if (zhName) {
    const localizedPrimary = localizeZhOnly(language, zhName);
    return {
      primary: localizedPrimary,
      secondary: englishName && englishName !== localizedPrimary ? englishName : null,
      qualifierBadge,
    };
  }

  return {
    primary: englishName,
    secondary: null,
    qualifierBadge,
  };
}

const INSTITUTION_CATEGORY_LABELS: Readonly<
  Record<string, { zh: string; en: string }>
> = {
  NATIONAL: { zh: '全美综合大学', en: 'National Universities' },
  LIBERAL_ARTS: { zh: '全美文理学院', en: 'Liberal Arts Colleges' },
  WORLD: { zh: '全球综合榜', en: 'World' },
  US_COMBINED: { zh: '全美本科综合', en: 'U.S. Combined' },
  BEST_COLLEGES: { zh: '全美综合大学', en: 'Best Colleges' },
  OVERALL: { zh: '综合榜', en: 'Overall' },
};

export function formatInstitutionRankingCategory(
  source: InstitutionRankingSource,
  category: string,
  language: SubjectLocalizationLanguage
): string {
  const trimmed = category.trim();
  if (!trimmed) return '';

  if (source === 'PRINCETON_REVIEW') {
    return getPrincetonTopicLabel(trimmed, trimmed, language);
  }

  const mapped = INSTITUTION_CATEGORY_LABELS[trimmed.toUpperCase()];
  if (mapped) {
    return localizeLocal(language, mapped.zh, mapped.en);
  }

  return trimmed;
}
