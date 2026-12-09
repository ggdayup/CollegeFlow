/**
 * @intent: Bilingual NCES CIP 2020 2-digit family, 4-digit sub-family, and 6-digit undergraduate major dictionaries with display formatting.
 * @hard-gate: Keep pure TypeScript with zero browser/DOM imports so both React pages and server routes share one source of truth.
 */
import { CIP_4DIGIT_ZH_DICTIONARY, CIP_6DIGIT_EXTENDED_ZH_DICTIONARY } from './cipCatalogZh.ts';
import { toSimplified, toTraditional } from './chineseLocalization.ts';
export interface CipFamilyLabel {
  code: string;
  nameEn: string;
  nameZh: string;
}

export interface ProgramDisplayInput {
  cipCode: string;
  displayTitle: string;
  standardMajorNameZh?: string | null;
  familyNameZh?: string;
}

export interface ProgramDisplayName {
  primary: string;
  secondary: string | null;
}

export const CIP_2DIGIT_DICTIONARY: Record<string, CipFamilyLabel> = {
  '01': { code: '01', nameEn: 'Agriculture & Related Sciences', nameZh: '农业与相关科学' },
  '03': { code: '03', nameEn: 'Natural Resources & Conservation', nameZh: '自然资源与环境保护' },
  '04': { code: '04', nameEn: 'Architecture & Related Services', nameZh: '建筑学与城市规划' },
  '05': { code: '05', nameEn: 'Area, Ethnic & Cultural Studies', nameZh: '区域、民族与文化研究' },
  '09': { code: '09', nameEn: 'Communication & Journalism', nameZh: '传播学与新闻学' },
  '10': { code: '10', nameEn: 'Communications Technologies', nameZh: '传播技术与媒体制作' },
  '11': { code: '11', nameEn: 'Computer & Information Sciences', nameZh: '计算机与信息科学' },
  '12': { code: '12', nameEn: 'Culinary & Personal Services', nameZh: '烹饪与个人服务' },
  '13': { code: '13', nameEn: 'Education', nameZh: '教育学' },
  '14': { code: '14', nameEn: 'Engineering', nameZh: '工程学' },
  '15': { code: '15', nameEn: 'Engineering Technologies', nameZh: '工程技术与应用工程' },
  '16': { code: '16', nameEn: 'Foreign Languages & Linguistics', nameZh: '外语、文学与语言学' },
  '19': { code: '19', nameEn: 'Family & Consumer Sciences', nameZh: '家庭与消费科学' },
  '22': { code: '22', nameEn: 'Legal Professions & Studies', nameZh: '法律研究与法学预科' },
  '23': { code: '23', nameEn: 'English Language & Literature', nameZh: '英语语言与文学' },
  '24': { code: '24', nameEn: 'Liberal Arts & Humanities', nameZh: '博雅教育与人文通识' },
  '25': { code: '25', nameEn: 'Library Science', nameZh: '图书馆学与信息管理' },
  '26': { code: '26', nameEn: 'Biological & Biomedical Sciences', nameZh: '生物与生物医学科学' },
  '27': { code: '27', nameEn: 'Mathematics & Statistics', nameZh: '数学与统计学' },
  '29': { code: '29', nameEn: 'Military Technologies & Applied Sciences', nameZh: '军事技术与应用科学' },
  '30': { code: '30', nameEn: 'Multi/Interdisciplinary Studies', nameZh: '跨学科与综合研究' },
  '31': { code: '31', nameEn: 'Parks, Recreation & Kinesiology', nameZh: '体育、运动科学及休闲管理' },
  '38': { code: '38', nameEn: 'Philosophy & Religious Studies', nameZh: '哲学与宗教学' },
  '39': { code: '39', nameEn: 'Theology & Religious Vocations', nameZh: '神学与宗教研究' },
  '40': { code: '40', nameEn: 'Physical Sciences', nameZh: '物理、化学与地球科学' },
  '41': { code: '41', nameEn: 'Science Technologies', nameZh: '科学实验技术' },
  '42': { code: '42', nameEn: 'Psychology', nameZh: '心理学' },
  '43': { code: '43', nameEn: 'Homeland Security & Criminal Justice', nameZh: '刑事司法与公共安全' },
  '44': { code: '44', nameEn: 'Public Administration & Social Service', nameZh: '公共管理与社会服务' },
  '45': { code: '45', nameEn: 'Social Sciences', nameZh: '社会科学（含经济学/政治学）' },
  '46': { code: '46', nameEn: 'Construction Trades', nameZh: '建筑施工工艺' },
  '47': { code: '47', nameEn: 'Mechanic & Repair Technologies', nameZh: '机械维修技术' },
  '48': { code: '48', nameEn: 'Precision Production', nameZh: '精密制造工艺' },
  '49': { code: '49', nameEn: 'Transportation & Materials Moving', nameZh: '交通运输与航空管理' },
  '50': { code: '50', nameEn: 'Visual & Performing Arts', nameZh: '视觉与表演艺术' },
  '51': { code: '51', nameEn: 'Health Professions & Nursing', nameZh: '健康科学、护理与医学预科' },
  '52': { code: '52', nameEn: 'Business, Management & Marketing', nameZh: '商科、管理与市场营销' },
  '54': { code: '54', nameEn: 'History', nameZh: '历史学' },
};

const CIP_6DIGIT_CORE_ZH_DICTIONARY: Record<string, string> = {
  '01.0000': '农学（通识）',
  '01.0901': '动物科学',
  '03.0104': '环境科学',
  '04.0201': '建筑学',
  '04.0902': '建筑与建造科学技术',
  '09.0100': '传播学',
  '09.0101': '言语传播与修辞学',
  '09.0401': '新闻学',
  '09.0701': '广播电视学',
  '09.0702': '数字传播与多媒体',
  '11.0101': '计算机与信息科学',
  '11.0103': '信息技术',
  '11.0401': '信息科学',
  '11.0701': '计算机科学',
  '11.1003': '网络安全与信息保障',
  '13.0101': '教育学',
  '13.1001': '特殊教育',
  '13.1202': '小学教育',
  '13.1210': '学前教育',
  '14.0101': '工程学（通识）',
  '14.0201': '航空航天工程',
  '14.0501': '生物医学工程',
  '14.0701': '化学工程',
  '14.0801': '土木工程',
  '14.0901': '计算机工程',
  '14.1001': '电子与电气工程',
  '14.1201': '工程物理与应用物理',
  '14.1301': '工程科学',
  '14.1901': '机械工程',
  '14.3501': '工业工程',
  '14.3701': '运筹学',
  '14.9999': '工程学（其他方向）',
  '19.0701': '人类发展与家庭研究',
  '23.0101': '英语语言文学',
  '24.0101': '博雅教育与文理通识',
  '24.0102': '通识研究',
  '26.0101': '生物学',
  '26.0102': '生物医学科学',
  '26.0202': '生物化学',
  '26.0204': '分子生物学',
  '26.0210': '生物化学与分子生物学',
  '26.1501': '神经科学',
  '26.9999': '生物与生物医学科学（其他方向）',
  '27.0101': '数学',
  '27.0301': '应用数学',
  '27.0304': '计算与应用数学',
  '27.0501': '统计学',
  '30.0000': '跨学科综合研究',
  '30.1801': '自然科学',
  '30.2001': '国际与全球化研究',
  '30.2701': '人类生物学',
  '30.7001': '数据科学',
  '30.7104': '金融分析',
  '30.9999': '跨学科研究（其他方向）',
  '31.0501': '体育与运动科学',
  '31.0504': '体育与健身管理',
  '31.0505': '运动科学与人体运动学',
  '38.0101': '哲学',
  '40.0501': '化学',
  '40.0801': '物理学',
  '42.0101': '心理学',
  '42.2704': '实验心理学',
  '42.2799': '研究与实验心理学（其他方向）',
  '43.0103': '刑事司法与执法管理',
  '43.0104': '刑事司法与安全研究',
  '44.0201': '社区组织与公益倡导',
  '44.0501': '公共政策分析',
  '44.0701': '社会工作',
  '45.0101': '社会科学（通识）',
  '45.0601': '经济学',
  '45.0603': '计量经济学与定量经济学',
  '45.0901': '国际关系与事务',
  '45.1001': '政治学与政府管理',
  '45.1101': '社会学',
  '50.0409': '平面设计',
  '50.0501': '戏剧与表演艺术',
  '50.0701': '艺术学',
  '50.0702': '纯艺术与工作室艺术',
  '50.0901': '音乐学',
  '50.0903': '音乐表演',
  '51.0000': '健康科学',
  '51.0701': '医疗卫生管理',
  '51.2201': '公共卫生',
  '51.2210': '国际公共卫生与全球健康',
  '51.3801': '护理学',
  '52.0101': '商科（通识）',
  '52.0201': '工商管理',
  '52.0301': '会计学',
  '52.0801': '金融学',
  '52.0904': '酒店管理',
  '52.1002': '劳动与产业关系',
  '52.1301': '管理科学',
  '52.1399': '管理科学与定量方法（其他方向）',
  '52.1401': '市场营销',
  '54.0101': '历史学',
};

export const CIP_6DIGIT_ZH_DICTIONARY: Record<string, string> = {
  ...CIP_6DIGIT_CORE_ZH_DICTIONARY,
  ...CIP_6DIGIT_EXTENDED_ZH_DICTIONARY,
};

const LEGACY_CIP_TITLE_RE = /^CIP\s+\d{2}(?:\.\d{4})?(?:\s*\/\s*Level\s*\d+)?$/i;

function normalizeCip6Code(cipCode: string): string {
  const trimmed = cipCode.trim();
  const compactMatch = /^(\d{2})(\d{4})$/.exec(trimmed);
  if (compactMatch) return `${compactMatch[1]}.${compactMatch[2]}`;
  return trimmed;
}

export function getCip2Label(cipCode: string): CipFamilyLabel {
  const cip2 = cipCode.trim().slice(0, 2);
  if (Object.hasOwn(CIP_2DIGIT_DICTIONARY, cip2)) {
    return CIP_2DIGIT_DICTIONARY[cip2];
  }
  return {
    code: cip2,
    nameEn: `CIP ${cip2}`,
    nameZh: `专业大类 ${cip2}`,
  };
}

export function getCip6ZhLabel(cipCode: string): string | null {
  const normalized = normalizeCip6Code(cipCode);
  return Object.hasOwn(CIP_6DIGIT_ZH_DICTIONARY, normalized)
    ? CIP_6DIGIT_ZH_DICTIONARY[normalized]
    : null;
}

export function getCip4ZhLabel(cipCode: string): string | null {
  const normalized = normalizeCip6Code(cipCode);
  const dotIdx = normalized.indexOf('.');
  const cip4 = dotIdx === 2 && normalized.length >= 5 ? normalized.slice(0, 5) : normalized.slice(0, 5);
  return Object.hasOwn(CIP_4DIGIT_ZH_DICTIONARY, cip4) ? CIP_4DIGIT_ZH_DICTIONARY[cip4] : null;
}

export function resolveProgramZhName(
  cipCode: string,
  standardMajorNameZh?: string | null
): string | null {
  const customZh = standardMajorNameZh?.trim();
  if (customZh) return customZh;

  const normalized = normalizeCip6Code(cipCode);
  const exact6 = Object.hasOwn(CIP_6DIGIT_ZH_DICTIONARY, normalized)
    ? CIP_6DIGIT_ZH_DICTIONARY[normalized]
    : undefined;
  if (exact6) return exact6;

  const cip4Zh = getCip4ZhLabel(normalized);
  if (cip4Zh) {
    if (normalized.endsWith('99')) {
      return `${cip4Zh}（其他方向）`;
    }
    if (normalized.endsWith('00') || normalized.endsWith('01')) {
      return cip4Zh.includes('通识') ? cip4Zh : `${cip4Zh}（通识）`;
    }
    return cip4Zh;
  }

  const cip2 = normalized.slice(0, 2);
  return Object.hasOwn(CIP_2DIGIT_DICTIONARY, cip2) ? CIP_2DIGIT_DICTIONARY[cip2].nameZh : null;
}

export function formatProgramDisplayName(
  prog: ProgramDisplayInput,
  language: 'zh' | 'zht' | 'en'
): ProgramDisplayName {
  const cleanedRaw = prog.displayTitle.trim().replace(/\.+$/, '').trim();
  const cleanEnglishTitle =
    cleanedRaw && !LEGACY_CIP_TITLE_RE.test(cleanedRaw) ? cleanedRaw : null;
  const family = getCip2Label(prog.cipCode);

  if (language === 'en') {
    return {
      primary: cleanEnglishTitle ?? family.nameEn,
      secondary: null,
    };
  }

  const zhText = (text: string) => (language === 'zht' ? toTraditional(text) : toSimplified(text));
  const zhName = resolveProgramZhName(prog.cipCode, prog.standardMajorNameZh);
  if (zhName) {
    return {
      primary: zhText(zhName),
      secondary: cleanEnglishTitle,
    };
  }

  const fallbackFamilyZh = zhText(prog.familyNameZh?.trim() || family.nameZh);
  if (cleanEnglishTitle) {
    return {
      primary: cleanEnglishTitle,
      secondary: prog.familyNameZh?.trim() ? zhText(prog.familyNameZh.trim()) : null,
    };
  }

  return {
    primary: fallbackFamilyZh,
    secondary: null,
  };
}
