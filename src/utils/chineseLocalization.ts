/**
 * @intent: Full-dictionary OpenCC-powered bidirectional Simplified/Traditional Chinese localization with TW/HK/MO regional terminology for UI labels, university/major names, search normalization, and authoritative data provenance text.
 * @hard-gate: Keep pure (no DOM/browser imports) so frontend, Express BFF, and CLI scripts share one deterministic conversion pipeline; preserve proper nouns and avoid OpenCC variant false positives.
 */
import * as OpenCC from 'opencc-js';

const CJK_CHAR_REGEX = /[\u3400-\u9fff\uf900-\ufaff]/;
const CACHE_MAX_ENTRIES = 4096;

// Synchronous converters initialized once at module load
const t2cn = OpenCC.Converter({ from: 't', to: 'cn' });
const twp2cn = OpenCC.Converter({ from: 'twp', to: 'cn' });
const cn2twp = OpenCC.Converter({ from: 'cn', to: 'twp' });

const zhtCache = new Map<string, string>();
const zhsCache = new Map<string, string>();

function setBoundedCache(cache: Map<string, string>, key: string, value: string): void {
  if (cache.size >= CACHE_MAX_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) {
      cache.delete(oldestKey);
    }
  }
  cache.set(key, value);
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildPhraseReplacer(entries: ReadonlyArray<readonly [string, string]>): (input: string) => string {
  const sorted = [...entries].sort((a, b) => b[0].length - a[0].length);
  const map = new Map<string, string>(sorted);
  const pattern = new RegExp(sorted.map(([from]) => escapeRegExp(from)).join('|'), 'g');
  return (input: string): string => input.replace(pattern, (matched) => map.get(matched) ?? matched);
}

/**
 * Fix known mixed-script typos before conversion (e.g. "圣聖貝纳迪诺" -> "圣贝纳迪诺").
 */
function fixMixedTypoArtifacts(str: string): string {
  return str.replace(/圣聖|聖圣/g, '圣');
}

/**
 * Post-conversion overrides applied after `cn2twp` to guarantee natural TW/HK/MO
 * academic/tech terms, US university/state/city names, and to fix OpenCC false positives.
 */
const ZHT_POST_OVERRIDES: ReadonlyArray<readonly [string, string]> = [
  // Protect proper nouns & surnames against OpenCC variant over-conversion
  ['範德堡', '范德堡'],
  ['裡德學院', '里德學院'],
  ['塞裡圖斯', '塞里圖斯'],
  ['伍德伯裡', '伍德伯里'],
  ['什裡夫波特', '什里夫波特'],
  ['弗裡多尼亞', '弗里多尼亞'],
  ['馬裡塔', '馬里塔'],
  ['普雷裡維尤', '普雷里維尤'],
  ['馬裡蘭', '馬里蘭'],
  ['密蘇裡', '密蘇里'],
  ['舊金山', '舊金山'],
  ['價效比', '性價比'],
  ['稽核', '審核'],
  ['型別', '類型'],
  ['平臺', '平台'],
  ['公佈', '公布'],
  ['大學城社群', '大學城社區'],
  ['校園社群', '校園社區'],

  // US Universities, cities & states in TW/HK/MO convention
  ['斯坦福', '史丹佛'],
  ['康奈爾', '康乃爾'],
  ['約翰斯·霍普金斯', '約翰霍普金斯'],
  ['約翰斯霍普金斯', '約翰霍普金斯'],
  ['卡內基梅隆', '卡內基美隆'],
  ['埃默裡', '艾莫里'],
  ['埃默里', '艾莫里'],
  ['亞拉巴馬', '阿拉巴馬'],
  ['伊利諾伊', '伊利諾'],
  ['聖地亞哥', '聖地牙哥'],
  ['聖巴巴拉', '聖塔芭芭拉'],
  ['休斯頓', '休士頓'],
  ['薩克拉門托', '沙加緬度'],
  ['達特茅斯', '達特茅斯'],
  ['范德比爾特', '范德堡'],
  ['聖路易斯華盛頓', '聖路易華盛頓'],
  ['聖路易斯', '聖路易'],
  ['布朗克斯', '布朗克斯'],
  ['爾灣', '爾灣'],
  ['柏克萊', '柏克萊'],
  ['伯克利', '柏克萊'],

  // Higher-ed, CS & tech regional terminology across TW/HK/MO
  ['計算機與信息科學', '電腦與資訊科學'],
  ['計算機與資訊科學', '電腦與資訊科學'],
  ['計算機與數據科學', '電腦與資料科學'],
  ['計算機與資料科學', '電腦與資料科學'],
  ['計算機科學', '電腦科學'],
  ['計算機工程', '電腦工程'],
  ['計算機系統', '電腦系統'],
  ['計算機交叉學科', '電腦跨領域學科'],
  ['計算機', '電腦'],
  ['數據科學', '資料科學'],
  ['數據分析', '資料分析'],
  ['數據庫', '資料庫'],
  ['數据庫', '資料庫'],
  ['數据', '資料'],
  ['數據', '資料'],
  ['軟件工程', '軟體工程'],
  ['軟件', '軟體'],
  ['人工智能', '人工智慧'],
  ['網絡安全', '網路安全'],
  ['校友網絡', '校友網路'],
  ['網絡', '網路'],
  ['信息技術', '資訊科技'],
  ['信息科學', '資訊科學'],
  ['信息系統', '資訊系統'],
  ['信息管理', '資訊管理'],
  ['信息保障', '資訊安全保障'],
  ['信息', '資訊'],
  ['雲端計算', '雲端運算'],
  ['雲計算', '雲端運算'],
  ['互聯網', '網際網路'],
  ['在線', '線上'],
  ['默認', '預設'],
  ['搜索', '搜尋'],
  ['支持', '支援'],
  ['媒體制作', '媒體製作'],
  ['媒體製作', '媒體製作'],
  ['用戶', '使用者'],
  ['賬號', '帳號'],
  ['賬戶', '帳戶'],
  ['登錄', '登入'],
  ['注冊', '註冊'],
  ['程序設計', '程式設計'],
  ['編程語言', '程式語言'],
  ['編程', '程式設計'],
  ['代碼', '程式碼'],
  ['硬件', '硬體'],
  ['激光', '雷射'],
  ['芯片', '晶片'],
  ['博客', '部落格'],
  ['視頻', '影片'],
  ['音頻', '音訊'],
  ['文件夾', '資料夾'],
  ['鏈接', '連結'],
  ['鼠標', '滑鼠'],
  ['打印', '列印'],
  ['刷新', '重新整理'],
  ['彈窗', '彈跳視窗'],
  ['反饋', '回饋'],
  ['優化', '最佳化'],
  ['質量', '品質'],
  ['高水准', '高水準'],
  ['高水平', '高水準'],
  ['薪資水平', '薪資水準'],
  ['學術水平', '學術水準'],
  ['語言水平', '語言水準'],
  ['英語水平', '英語水準'],
  ['標杆', '標竿'],
  ['項目', '專案'],
  ['運營管理', '營運管理'],
  ['運營', '營運'],
  ['微觀經濟學', '個體經濟學'],
  ['宏觀經濟學', '總體經濟學'],
  ['本科生院', '大學部學院'],
  ['本科生', '大學部學生'],
  ['本科', '大學部'],
  ['升學顧問', '升學顧問'],
];

const applyZhtPostOverrides = buildPhraseReplacer(ZHT_POST_OVERRIDES);

/**
 * Normalize Taiwanese/HK university, city, and state transliterations back into
 * Mainland Simplified Chinese for canonical DB/JSON storage (`nameZh`).
 */
const ZHS_CANONICAL_OVERRIDES: ReadonlyArray<readonly [string, string]> = [
  ['史丹佛', '斯坦福'],
  ['柏克莱', '伯克利'],
  ['密西根', '密歇根'],
  ['康乃尔', '康奈尔'],
  ['卡内基美隆', '卡内基梅隆'],
  ['约翰霍普金斯', '约翰斯·霍普金斯'],
  ['艾莫里', '埃默里'],
  ['乔治亚', '佐治亚'],
  ['维吉尼亚', '弗吉尼亚'],
  ['麻萨诸塞', '马萨诸塞'],
  ['纽泽西', '新泽西'],
  ['伊利诺伊', '伊利诺伊'],
  ['伊利诺', '伊利诺伊'],
  ['威斯康辛', '威斯康星'],
  ['圣地牙哥', '圣地亚哥'],
  ['圣塔芭芭拉', '圣巴巴拉'],
  ['休士顿', '休斯顿'],
  ['沙加缅度', '萨克拉门托'],
  ['坎萨斯', '堪萨斯'],
  ['德拉瓦', '特拉华'],
  ['奥克拉荷马', '俄克拉荷马'],
  ['奥勒冈', '俄勒冈'],
  ['新罕布夏', '新罕布什尔'],
  ['罗彻斯特', '罗切斯特'],
  ['圣路易华盛顿', '圣路易斯华盛顿'],
];

const applyZhsCanonicalOverrides = buildPhraseReplacer(ZHS_CANONICAL_OVERRIDES);

/**
 * Reverse TW/HK/MO regional & university terms into Simplified Chinese for search matching
 * against canonical PostgreSQL / static records.
 */
const SEARCH_QUERY_ZHS_OVERRIDES: ReadonlyArray<readonly [string, string]> = [
  ...ZHS_CANONICAL_OVERRIDES,
  ['矽谷', '硅谷'],
  ['电脑与资讯科学', '计算机与信息科学'],
  ['电脑与资料科学', '计算机与数据科学'],
  ['电脑科学', '计算机科学'],
  ['电脑工程', '计算机工程'],
  ['电脑', '计算机'],
  ['资讯工程', '计算机科学'],
  ['资讯科技', '信息技术'],
  ['资讯科学', '信息科学'],
  ['资料科学', '数据科学'],
  ['资料分析', '数据分析'],
  ['软体工程', '软件工程'],
  ['人工智慧', '人工智能'],
  ['网路安全', '网络安全'],
  ['网路', '网络'],
  ['云端运算', '云计算'],
  ['个体经济学', '微观经济学'],
  ['总体经济学', '宏观经济学'],
  ['营运管理', '运营管理'],
  ['生物医学', '生物医学'],
];

const applySearchQueryOverrides = buildPhraseReplacer(SEARCH_QUERY_ZHS_OVERRIDES);

// Specific English -> Chinese localization dictionary overrides for canonical consistency
const universityOverrideZh: Record<string, string> = {
  harvard: '哈佛大学',
  mit: '麻省理工学院',
  stanford: '斯坦福大学',
  berkeley: '加州大学伯克利分校',
  princeton: '普林斯顿大学',
  yale: '耶鲁大学',
  upenn: '宾夕法尼亚大学',
  caltech: '加州理工学院',
  columbia: '哥伦比亚大学',
  chicago: '芝加哥大学',
  umich: '密歇根大学安娜堡分校',
  rice: '莱斯大学',
  tsinghua: '清华大学',
  peking: '北京大学',
  oxford: '牛津大学',
  nus: '新加坡国立大学',
};

const universityOverrideZht: Record<string, string> = {
  harvard: '哈佛大學',
  mit: '麻省理工學院',
  stanford: '史丹佛大學',
  berkeley: '加州大學柏克萊分校',
  princeton: '普林斯頓大學',
  yale: '耶魯大學',
  upenn: '賓夕法尼亞大學',
  caltech: '加州理工學院',
  columbia: '哥倫比亞大學',
  chicago: '芝加哥大學',
  umich: '密西根大學安娜堡分校',
  rice: '萊斯大學',
  tsinghua: '清華大學',
  peking: '北京大學',
  oxford: '牛津大學',
  nus: '新加坡國立大學',
};

/**
 * Converts any Chinese string (Simplified, Traditional, or mixed) into pure
 * Traditional Chinese using TW/HK/MO regional vocabulary.
 */
export function toTraditional(str: string): string {
  if (!str || !CJK_CHAR_REGEX.test(str)) return str ?? '';
  const cached = zhtCache.get(str);
  if (cached !== undefined) return cached;

  // Normalize mixed/Traditional glyphs to Simplified first so OpenCC cn->twp handles every phrase
  const cleanedSimplified = t2cn(fixMixedTypoArtifacts(str));
  // Protect "大学本科" / "本科" carefully: avoid rewriting "本科生院" twice
  const converted = applyZhtPostOverrides(cn2twp(cleanedSimplified));

  setBoundedCache(zhtCache, str, converted);
  return converted;
}

/**
 * Converts any Chinese string from Traditional (or mixed Simplified/Traditional)
 * into pure Simplified Chinese without distorting Mainland Simplified wording.
 */
export function toSimplified(str: string): string {
  if (!str || !CJK_CHAR_REGEX.test(str)) return str ?? '';
  const cached = zhsCache.get(str);
  if (cached !== undefined) return cached;

  const converted = t2cn(fixMixedTypoArtifacts(str));
  setBoundedCache(zhsCache, str, converted);
  return converted;
}

/**
 * Normalizes a university name (from Wikidata/Wikipedia/cache) into canonical Mainland Simplified Chinese.
 */
export function normalizeUniversityNameZh(str: string): string {
  if (!str || !CJK_CHAR_REGEX.test(str)) return str ?? '';
  const simplified = toSimplified(str);
  return applyZhsCanonicalOverrides(simplified).trim();
}

/**
 * Normalizes user search queries (which may use Traditional script or TW/HK/MO regional names)
 * into Simplified Chinese for matching canonical PostgreSQL and static records.
 */
export function normalizeSearchQueryToSimplified(str: string): string {
  if (!str || !CJK_CHAR_REGEX.test(str)) return str ?? '';
  const cleaned = fixMixedTypoArtifacts(str);
  const fromTwp = twp2cn(cleaned);
  const canonical = applySearchQueryOverrides(t2cn(fromTwp));
  return canonical.trim();
}

/**
 * Resolves a canonical Simplified Chinese name for a university.
 */
export function getUniversityNameZh(id: string, fallbackName: string): string {
  const override = universityOverrideZh[id.toLowerCase()];
  if (override) return override;
  return normalizeUniversityNameZh(fallbackName);
}

/**
 * Resolves a canonical Traditional Chinese (TW/HK/MO) name for a university.
 */
export function getUniversityNameZht(id: string, fallbackName: string): string {
  const override = universityOverrideZht[id.toLowerCase()];
  if (override) return override;
  return toTraditional(fallbackName);
}
