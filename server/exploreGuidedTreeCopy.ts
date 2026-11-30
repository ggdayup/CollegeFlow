/**
 * @intent: Trilingual (zh/zht/en) copy tables, branch/proxy/relaxation pill labels, concept explanations, anxiety empathy leads, and deterministic fallback replies for PRD-313 (Adaptive Guided Discovery Tree).
 * @hard-gate: Keep every user-facing string free of bare `IPEDS`/`CIP`/`COA` acronyms and outbound links; keep concept explanations concise (<= 3 sentences) and plain-language; never fabricate school statistics.
 * @rejected: Never embed SQL/scoring logic in copy tables or emit dead-end replies without a clear next action.
 */
import type {
  AidPerspective,
  GuidedSplitAxis,
  QualitativeAnxietyTag,
} from '../src/types/explore.ts';
import { getCip2Label } from '../src/utils/cipDictionary.ts';
import { toTraditional } from '../src/utils/chineseLocalization.ts';
import type {
  BuildDeterministicReplyInput,
  GuidedChatLanguage,
} from './exploreGuidedTree.ts';

export type TrilingualCopy = Record<GuidedChatLanguage, string>;

export function pickGuidedCopy(
  language: GuidedChatLanguage,
  zh: string,
  zht: string,
  en: string
): string {
  if (language === 'en') return en;
  if (language === 'zht') return zht;
  return zh;
}

export const PLAIN_CIP_NAMES: Record<string, TrilingualCopy> = {
  '11': { zh: '计算机与数据科学方向', zht: '計算機與數據科學方向', en: 'Computer & Data Sciences' },
  '52': { zh: '商科、金融与管理方向', zht: '商科、金融與管理方向', en: 'Business & Management' },
  '14': { zh: '工程学与工科方向', zht: '工程學與工科方向', en: 'Engineering' },
  '45': { zh: '经济与社会科学方向', zht: '經濟與社會科學方向', en: 'Economics & Social Sciences' },
  '26': { zh: '生物与生命科学方向', zht: '生物與生命科學方向', en: 'Biology & Life Sciences' },
  '42': { zh: '心理学与认知方向', zht: '心理學與認知方向', en: 'Psychology' },
  '51': { zh: '健康科学、护理与医学预科', zht: '健康科學、護理與醫學預科', en: 'Health Sciences & Pre-Med' },
  '09': { zh: '传媒与新闻方向', zht: '傳媒與新聞方向', en: 'Communication & Media' },
  '27': { zh: '数学与统计学方向', zht: '數學與統計學方向', en: 'Math & Statistics' },
  '50': { zh: '艺术与设计方向', zht: '藝術與設計方向', en: 'Visual & Performing Arts' },
  '40': { zh: '物理与化学方向', zht: '物理與化學方向', en: 'Physical Sciences' },
};

export function formatCipPlainLabel(code: string, language: GuidedChatLanguage): string {
  const custom = PLAIN_CIP_NAMES[code];
  if (custom) return custom[language];
  const entry = getCip2Label(code);
  if (language === 'en') return entry.nameEn;
  if (language === 'zht') return toTraditional(entry.nameZh);
  return entry.nameZh;
}

export const SPLIT_BRANCH_LABELS = {
  budgetNet25k: {
    zh: '平均净费用控在 $2.5 万以内',
    zht: '平均淨費用控在 $2.5 萬以內',
    en: 'Average net price ≤ $25k/yr',
  },
  budgetNetOver25k: {
    zh: '预算更宽裕（净费用 $2.5 万以上）',
    zht: '預算更寬裕（淨費用 $2.5 萬以上）',
    en: 'Flexible budget (net price > $25k)',
  },
  budgetNet35k: {
    zh: '平均净费用控在 $3.5 万以内',
    zht: '平均淨費用控在 $3.5 萬以內',
    en: 'Average net price ≤ $35k/yr',
  },
  budgetNetOver35k: {
    zh: '净费用 $3.5 万以上，放宽选择',
    zht: '淨費用 $3.5 萬以上，放寬選擇',
    en: 'Net price > $35k/yr for more options',
  },
  budgetCoa50k: {
    zh: '每年总费用控在 5 万美元内',
    zht: '每年總費用控在 5 萬美元內',
    en: 'Annual total cost ≤ $50k',
  },
  budgetCoaOver50k: {
    zh: '预算较宽裕（5 万美元以上）',
    zht: '預算較寬裕（5 萬美元以上）',
    en: 'Higher budget (> $50k/yr)',
  },
  budgetCoa60k: {
    zh: '每年总费用控在 6 万美元内',
    zht: '每年總費用控在 6 萬美元內',
    en: 'Annual total cost ≤ $60k',
  },
  budgetCoaOver60k: {
    zh: '预算更充裕（6 万美元以上）',
    zht: '預算更充裕（6 萬美元以上）',
    en: 'Flexible budget (> $60k/yr)',
  },
  schoolTypePublic: {
    zh: '公立大学（规模大、性价比高）',
    zht: '公立大學（規模大、性價比高）',
    en: 'Public universities (broader scale & value)',
  },
  schoolTypePrivate: {
    zh: '私立大学（含文理学院、小班关注）',
    zht: '私立大學（含文理學院、小班關注）',
    en: 'Private & liberal arts (closer faculty support)',
  },
  schoolTypeSmall: {
    zh: '小班精耕校园（本科 <5,000 人）',
    zht: '小班精耕校園（大學部 <5,000 人）',
    en: 'Small campus (<5,000 undergrads)',
  },
  schoolTypeLarge: {
    zh: '中大型综合校园（≥5,000 人）',
    zht: '中大型綜合校園（≥5,000 人）',
    en: 'Medium to large campus (5,000+ undergrads)',
  },
  selectivitySelective: {
    zh: '冲刺高精选名校（录取率 ≤ 30%）',
    zht: '衝刺高精選名校（錄取率 ≤ 30%）',
    en: 'Highly selective (≤ 30% acceptance)',
  },
  selectivityAccessibleHighGrad: {
    zh: '录取较友好且 6 年毕业率 ≥ 75%',
    zht: '錄取較友善且 6 年畢業率 ≥ 75%',
    en: 'More accessible (>30%) & ≥75% grad rate',
  },
  selectivityAccessible: {
    zh: '录取更稳妥友好（录取率 > 30%）',
    zht: '錄取更穩妥友善（錄取率 > 30%）',
    en: 'More accessible (> 30% acceptance)',
  },
  aidIntlNeed: {
    zh: '提供国际生需求型助学金',
    zht: '提供國際生需求型助學金',
    en: 'Offers international need-based aid',
  },
  aidIntlMerit: {
    zh: '提供国际生择优奖学金',
    zht: '提供國際生擇優獎學金',
    en: 'Offers international merit scholarships',
  },
  aidIntlAny: {
    zh: '对国际生有奖/助学金支持',
    zht: '對國際生有獎/助學金支持',
    en: 'Offers aid or scholarships to international students',
  },
  aidMeritGeneral: {
    zh: '设择优奖学金（按成绩评定）',
    zht: '設擇優獎學金（按成績評定）',
    en: 'Offers merit-based scholarships',
  },
  aidMeetsFullNeed: {
    zh: '满足 100% 家庭经济需求',
    zht: '滿足 100% 家庭經濟需求',
    en: 'Meets 100% of demonstrated need',
  },
  aidDomMerit: {
    zh: '提供择优奖学金（不限收入）',
    zht: '提供擇優獎學金（不限收入）',
    en: 'Offers merit scholarships',
  },
  aidDomNeedBlind: {
    zh: '本土生录取不看经济需求',
    zht: '本土生錄取不看經濟需求',
    en: 'Domestic Need-Blind admissions',
  },
  aidDomMeritAlt: {
    zh: '提供择优奖学金',
    zht: '提供擇優獎學金',
    en: 'Offers merit scholarships',
  },
  rankTop50: {
    zh: '优先看全美前 50 名校',
    zht: '優先看全美前 50 名校',
    en: 'Focus on Top 50 ranked schools',
  },
  rankPragmatic50: {
    zh: '不限排名，看重高毕业率（≥ 75%）',
    zht: '不限排名，看重高畢業率（≥ 75%）',
    en: 'Beyond Top 50: strong grad rate (≥ 75%)',
  },
  rankTop100: {
    zh: '优先看全美前 100 名校',
    zht: '優先看全美前 100 名校',
    en: 'Focus on Top 100 ranked schools',
  },
  rankPragmatic100: {
    zh: '不限排名，看重高毕业率（≥ 75%）',
    zht: '不限排名，看重高畢業率（≥ 75%）',
    en: 'Beyond Top 100: strong grad rate (≥ 75%)',
  },
  rankOnlyRanked: {
    zh: '只看有权威排名的主流高校',
    zht: '只看有權威排名的主流高校',
    en: 'Ranked universities only',
  },
  rankPragmaticRanked: {
    zh: '不限排名，看重高毕业率（≥ 75%）',
    zht: '不限排名，看重高畢業率（≥ 75%）',
    en: 'Unranked included: strong grad rate (≥ 75%)',
  },
  regionEastWest: {
    zh: '美东 / 美西沿海大区',
    zht: '美東 / 美西沿海大區',
    en: 'East & West Coast (Northeast / West)',
  },
  regionMidwestSouth: {
    zh: '中西部 / 南部大区',
    zht: '中西部 / 南部大區',
    en: 'Midwest & South',
  },
} as const satisfies Record<string, TrilingualCopy>;

export const EXPLAIN_PILL_LABELS: Record<GuidedSplitAxis, TrilingualCopy> = {
  budget: {
    zh: '总费用和净费用区别大吗？',
    zht: '總費用和淨費用區別大嗎？',
    en: 'Sticker cost vs. net price?',
  },
  school_type: {
    zh: '公立和私立/文理区别大吗？',
    zht: '公立和私立/文理區別大嗎？',
    en: 'Public vs. private/LAC?',
  },
  financial_aid: {
    zh: '助学金和奖学金有啥区别？',
    zht: '助學金和獎學金有啥區別？',
    en: 'Need-based vs. merit aid?',
  },
  selectivity_outcomes: {
    zh: '录取率和毕业率怎么看？',
    zht: '錄取率和畢業率怎麼看？',
    en: 'How do acceptance & grad rates differ?',
  },
  major_cluster: {
    zh: '没定专业要先选方向吗？',
    zht: '沒定專業要先選方向嗎？',
    en: 'Do I need to pick a major now?',
  },
  ranking_tier: {
    zh: '排名和体验怎么权衡？',
    zht: '排名和體驗怎麼權衡？',
    en: 'Rankings vs. fit?',
  },
  region: {
    zh: '美国东西部和中南部差别大吗？',
    zht: '美國東西部和中南部差別大嗎？',
    en: 'How do U.S. regions compare?',
  },
};

export const PROXY_PILL_LABELS = {
  smallPrivate: {
    zh: '小班私立或文理学院（<5,000 人）',
    zht: '小班私立或文理學院（<5,000 人）',
    en: 'Small private / liberal arts (<5,000 students)',
  },
  highRetention: {
    zh: '大一留存率 ≥ 90% 的高支持度学校',
    zht: '大一留存率 ≥ 90% 的高支持度學校',
    en: 'High-support schools (≥90% freshman retention)',
  },
  gradBudget: {
    zh: '6 年毕业率 ≥ 85% 且控费用（≤$6万）',
    zht: '6 年畢業率 ≥ 85% 且控費用（≤$6萬）',
    en: '≥85% 6-yr grad rate & total cost ≤ $60k',
  },
  generousAid: {
    zh: '提供高额奖助学金减轻投入',
    zht: '提供高額獎助學金減輕投入',
    en: 'Strong financial aid / scholarships available',
  },
  accessibleHighGrad: {
    zh: '录取较友好（>30%）且毕业率高',
    zht: '錄取較友善（>30%）且畢業率高',
    en: 'More accessible (>30%) & strong grad rate',
  },
  selectiveTier: {
    zh: '保留冲刺名校（录取率 ≤ 30%）对照看',
    zht: '保留衝刺名校（錄取率 ≤ 30%）對照看',
    en: 'Compare selective schools (≤30% acceptance)',
  },
  nationalResearch: {
    zh: '学科门类齐全的综合性大学',
    zht: '學科門類齊全的綜合性大學',
    en: 'Comprehensive national universities',
  },
  liberalArts: {
    zh: '注重通识与晚定专业的文理学院',
    zht: '注重通識與晚定專業的文理學院',
    en: 'Liberal arts colleges (flexible major exploration)',
  },
  prestigeTop50: {
    zh: '优先看全美前 50 名校',
    zht: '優先看全美前 50 名校',
    en: 'Focus on Top 50 ranked schools',
  },
  fitRetention: {
    zh: '不唯排名，看高留存率体验校（≥90%）',
    zht: '不唯排名，看高留存率體驗校（≥90%）',
    en: 'Prioritize fit & ≥90% freshman retention',
  },
  regionCoastal: {
    zh: '美东 / 美西成熟都市与高校圈',
    zht: '美東 / 美西成熟都市與高校圈',
    en: 'East & West Coast metro hubs',
  },
  regionHeartland: {
    zh: '中西部 / 南部经典大学城',
    zht: '中西部 / 南部經典大學城',
    en: 'Midwest & South college towns',
  },
} as const satisfies Record<string, TrilingualCopy>;

export const RELAX_PILL_LABELS = {
  budget: { zh: '先放宽费用上限', zht: '先放寬費用上限', en: 'Relax budget limit' },
  aid: { zh: '先放宽奖助学金条件', zht: '先放寬獎助學金條件', en: 'Relax financial aid filters' },
  rank: { zh: '先去掉排名限制', zht: '先去掉排名限制', en: 'Remove ranking limit' },
  region: { zh: '先放宽地区范围（全美看）', zht: '先放寬地區範圍（全美看）', en: 'Broaden location nationwide' },
  selectivity: { zh: '先放宽录取率/毕业率门槛', zht: '先放寬錄取率/畢業率門檻', en: 'Relax selectivity & outcomes' },
  schoolType: { zh: '不限公私立或校园规模', zht: '不限公私立或校園規模', en: 'Include all campus types & sizes' },
  major: { zh: '先不限具体专业方向', zht: '先不限具體專業方向', en: 'Clear specific major filter' },
  all: { zh: '清空全部条件重新挑选', zht: '清空全部條件重新挑選', en: 'Reset all filters and start fresh' },
} as const satisfies Record<string, TrilingualCopy>;

export const GUIDED_ACTION_LABELS = {
  skip: {
    zh: '先不限这个，换个角度挑',
    zht: '先不限這個，換個角度挑',
    en: 'Skip this for now, try another angle',
  },
  compareTopVisible: {
    zh: '对比当前列表前几所学校',
    zht: '對比當前列表前幾所學校',
    en: 'Compare the top schools shown',
  },
  compareSortNetPrice: {
    zh: '按净费用从低到高排',
    zht: '按淨費用從低到高排',
    en: 'Sort by lowest net price',
  },
  compareSortCoa: {
    zh: '按年总费用从低到高排',
    zht: '按年總費用從低到高排',
    en: 'Sort by lowest total cost',
  },
  compareSortGrad: {
    zh: '按 6 年毕业率从高到低排',
    zht: '按 6 年畢業率從高到低排',
    en: 'Sort by highest grad rate',
  },
} as const satisfies Record<string, TrilingualCopy>;

export function formatConvergedExploreLabel(
  matchCount: number,
  language: GuidedChatLanguage
): string {
  return pickGuidedCopy(
    language,
    `直接查看这 ${matchCount} 所学校`,
    `直接查看這 ${matchCount} 所學校`,
    `Explore these ${matchCount} schools`
  );
}

export function formatFallbackExploreLabel(
  matchCount: number,
  language: GuidedChatLanguage
): string {
  return pickGuidedCopy(
    language,
    `查看当前 ${matchCount} 所学校`,
    `查看當前 ${matchCount} 所學校`,
    `View all ${matchCount} matching schools`
  );
}

const AXIS_CONCEPT_EXPLANATIONS: Record<GuidedSplitAxis, TrilingualCopy> = {
  budget: {
    zh: '「年总费用」是学校公布的标价，包含学费、住宿和基本生活费；「平均净费用」则是扣掉学校平均助学金后的家庭实付参考，主要针对美国本土获助学生。国际生家庭规划预算时，通常建议以年总费用为基准，再看目标校是否提供奖助学金。',
    zht: '「年總費用」是學校公布的標價，包含學費、住宿和基本生活費；「平均淨費用」則是扣掉學校平均助學金後的家庭實付參考，主要針對美國本土獲助學生。國際生家庭規劃預算時，通常建議以年總費用為基準，再看目標校是否提供獎助學金。',
    en: 'Annual total cost is the full sticker price covering tuition, housing, and basic living expenses. Average net price reflects typical out-of-pocket cost after institutional grants for aided U.S. domestic students. International families usually budget around the sticker total unless targeting schools with merit or international aid.',
  },
  school_type: {
    zh: '大型公立研究型大学学科齐全、校园热闹、整体标价相对亲民，但基础课往往人数较多；私立大学和文理学院规模更精巧，更强调小班讨论和教授近距离指导。两者在升学和深造上各有优势，核心区别在于孩子更适应大平台自主探索，还是高关注度的小班成长环境。',
    zht: '大型公立研究型大學學科齊全、校園熱鬧、整體標價相對親民，但基礎課往往人數較多；私立大學和文理學院規模更精巧，更強調小班討論和教授近距離指導。兩者在升學和深造上各有優勢，核心區別在於孩子更適應大平台自主探索，還是高關注度的小班成長環境。',
    en: 'Public research universities offer broad majors, energetic large campuses, and generally lower sticker tuition, though introductory classes can be large. Private universities and liberal arts colleges emphasize smaller classes, closer faculty mentorship, and flexible exploration. The real trade-off is whether your student thrives with big-campus independence or high-touch support.',
  },
  financial_aid: {
    zh: '美国大学的资助主要分两类：按家庭经济状况评定的「需求型助学金」，以及不看家庭收入、按学术或特长评定的「择优奖学金」。另外，只有极少数高校在审核国际生申请时完全不考虑资助需求，多数学校会综合评估，因此提前区分学校政策能帮家庭省下不少试错成本。',
    zht: '美國大學的資助主要分兩類：按家庭經濟狀況評定的「需求型助學金」，以及不看家庭收入、按學術或特長評定的「擇優獎學金」。另外，只有極少數高校在審核國際生申請時完全不考慮資助需求，多數學校會綜合評估，因此提前區分學校政策能幫家庭省下不少試錯成本。',
    en: 'U.S. college aid comes in two main forms: need-based grants awarded on family finances, and merit scholarships awarded for academic or talent strength regardless of income. Only a small handful of colleges are need-blind for international applicants, meaning aid requests do not affect admissions. Filtering by aid policy early helps focus on realistic financial fits.',
  },
  selectivity_outcomes: {
    zh: '录取率反映申请竞争激烈程度，但低录取率并不等同于唯一的好学校；6 年毕业率和大一留存率则能直观反映学生入校后的满意度和顺利毕业保障。把录取稳妥度与高毕业率结合起来看，更容易挑出既够得着、培养质量又扎实的学校。',
    zht: '錄取率反映申請競爭激烈程度，但低錄取率並不等同於唯一的好學校；6 年畢業率和大一留存率則能直觀反映學生入校後的滿意度和順利畢業保障。把錄取穩妥度與高畢業率結合起來看，更容易挑出既夠得著、培養品質又紮實的學校。',
    en: 'Acceptance rate shows how competitive admissions are, while 6-year graduation rate and freshman retention reflect student satisfaction and academic support. Pairing approachable acceptance rates with high graduation rates helps surface strong, reliable colleges without unnecessary stress.',
  },
  major_cluster: {
    zh: '美国本科大多允许大一、大二再正式定专业，这里按大类筛选只是帮你先看哪些学校在对应学科有完整的本科项目。如果孩子目前还没想好具体方向，完全可以先跳过这一步，从预算或校园风格切入。',
    zht: '美國大學部大多允許大一、大二再正式定專業，這裡按大類篩選只是幫你先看哪些學校在對應學科有完整的大學部項目。如果孩子目前還沒想好具體方向，完全可以先跳過這一步，從預算或校園風格切入。',
    en: 'Most U.S. colleges let students declare a major in sophomore year, so picking a broad academic cluster simply confirms the school offers strong bachelor programs in that area. If your student is still undecided, feel free to skip this angle and narrow by budget or campus fit first.',
  },
  ranking_tier: {
    zh: '综合排名能快速定位知名度较高的高校，但许多排名在 50 名以外的大学在特定学科、小班教学或高毕业率上同样非常出色。建议先决定是否把排名作为硬门槛，避免错过性价比更高的匹配校。',
    zht: '綜合排名能快速定位知名度較高的高校，但許多排名在 50 名以外的大學在特定學科、小班教學或高畢業率上同樣非常出色。建議先決定是否把排名作為硬門檻，避免錯過性價比更高的匹配校。',
    en: 'Overall rankings quickly highlight well-known names, yet many universities outside the Top 50 excel in teaching, specific majors, and graduation outcomes. Deciding early whether rankings are a firm preference helps balance name recognition with practical fit.',
  },
  region: {
    zh: '美东与美西高校密集、实习与国际航线集中，但生活和学费成本往往偏高；中西部与南部拥有大量经典大学城，校园社区凝聚力强且整体花费更友好。如果目前对地理位置没有执念，可以先跳过这一步。',
    zht: '美東與美西高校密集、實習與國際航線集中，但生活和學費成本往往偏高；中西部與南部擁有大量經典大學城，校園社區凝聚力強且整體花費更友好。如果目前對地理位置沒有執念，可以先跳過這一步。',
    en: 'The East and West Coasts offer dense university hubs and major metro access, though costs are often higher. The Midwest and South feature welcoming college towns, strong campus communities, and frequently lower living expenses. If location is flexible, you can skip this for now.',
  },
};

const AXIS_PROMPT_QUESTIONS: Record<Exclude<GuidedSplitAxis, 'budget'>, TrilingualCopy> = {
  school_type: {
    zh: '校园氛围上，孩子更适合资源丰富的大平台公立大学，还是小班关注度更高的私立大学/文理学院？',
    zht: '校園氛圍上，孩子更適合資源豐富的大平台公立大學，還是小班關注度更高的私立大學/文理學院？',
    en: 'For campus experience, would your student thrive more at a larger public university or a private / liberal arts college with closer faculty attention?',
  },
  selectivity_outcomes: {
    zh: '申请策略上，您这次更想先看冲刺型的高精选名校，还是录取更友好、同时 6 年毕业率有保障的稳妥学校？',
    zht: '申請策略上，您這次更想先看衝刺型的高精選名校，還是錄取更友善、同時 6 年畢業率有保障的穩妥學校？',
    en: 'On admissions balance, would you rather focus on highly selective reaches or more accessible schools with strong graduation rates?',
  },
  major_cluster: {
    zh: '学业方向上，下面这两个当前匹配池里最主流的大类，有没有更贴近孩子兴趣的？如果还没定也可以直接跳过。',
    zht: '學業方向上，下面這兩個當前匹配池裡最主流的大類，有沒有更貼近孩子興趣的？如果還沒定也可以直接跳過。',
    en: 'Academically, does either of these top major areas fit your student’s interests? You can skip this if they are still undecided.',
  },
  financial_aid: {
    zh: '奖助学金方面，您更关注按家庭情况评定的助学金，还是看重按学术表现发放的择优奖学金？',
    zht: '獎助學金方面，您更關注按家庭情況評定的助學金，還是看重按學術表現發放的擇優獎學金？',
    en: 'For financial aid, are you mainly looking for need-based grants or merit-based scholarships?',
  },
  ranking_tier: {
    zh: '看校思路上，您更倾向先锁定综合排名前列的名校，还是不限排名、优先挑高毕业率的务实好校？',
    zht: '看校思路上，您更傾向先鎖定綜合排名前列的名校，還是不限排名、優先挑高畢業率的務實好校？',
    en: 'Would you like to focus on top-ranked national names first, or look beyond rankings at schools with strong graduation outcomes?',
  },
  region: {
    zh: '地理位置上，您更偏好高校和都市资源集中的美东/美西沿海，还是氛围友好、花费相对亲民的中西部/南部？',
    zht: '地理位置上，您更偏好高校和都市資源集中的美東/美西沿海，還是氛圍友善、花費相對親民的中西部/南部？',
    en: 'Geographically, do you lean toward the East & West Coasts or the Midwest & South?',
  },
};

const BUDGET_PROMPT_QUESTIONS: Record<AidPerspective, TrilingualCopy> = {
  domestic: {
    zh: '接下来我们先从预算切一刀：您更希望把家庭平均净费用控制在 2.5 万美元以内，还是预算空间更宽裕一些？',
    zht: '接下來我們先從預算切一刀：您更希望把家庭平均淨費用控制在 2.5 萬美元以內，還是預算空間更寬裕一些？',
    en: 'Let’s narrow by budget next: would you prefer keeping average net price under $25k/yr, or do you have more flexibility?',
  },
  international: {
    zh: '我们先看最直接拉开差距的年度预算：您更倾向把每年总费用控在 5 万美元以内，还是预算更宽裕、优先看更多选择？',
    zht: '我們先看最直接拉開差距的年度預算：您更傾向把每年總費用控在 5 萬美元以內，還是預算更寬裕、優先看更多選擇？',
    en: 'Let’s start with a clear budget split: would you prefer keeping annual total cost under $50k, or staying flexible above $50k?',
  },
};

const ANXIETY_EMPATHY_LEADS: Record<QualitativeAnxietyTag, TrilingualCopy> = {
  cost_roi: {
    zh: '非常理解家长对投入产出比的担心。需要坦诚说明的是，目前官方数据库暂未收录各校毕业起薪或就业率数据，所以我们绝不编造数字；不过我们可以先用库内真实可查的「高毕业率 + 控费用」或「奖助学金支持」来帮您缩小范围，您点选下面哪一个方向我都立刻为您筛选：',
    zht: '非常理解家長對投入產出比的擔心。需要坦誠說明的是，目前官方資料庫暫未收錄各校畢業起薪或就業率數據，所以我們絕不編造數字；不過我們可以先用庫內真實可查的「高畢業率 + 控費用」或「獎助學金支持」來幫您縮小範圍，您點選下面哪一個方向我都立刻為您篩選：',
    en: 'It makes total sense to weigh value carefully. To be transparent, our official catalog does not yet include post-graduation salaries or job placement rates, so we never invent estimates; instead, we can filter by verified proxies like high graduation rate within budget or strong financial aid—just tap whichever angle you prefer below:',
  },
  nurturing_small_env: {
    zh: '很理解您的顾虑，内向或需要更多老师关注的孩子确实容易在超大班课堂里觉得孤单。我不会擅自替您加筛选条件，下面把这种需求翻译成两个库内可验证的指标供您确认：',
    zht: '很理解您的顧慮，內向或需要更多老師關注的孩子確實容易在超大班課堂裡覺得孤單。我不會擅自替您加篩選條件，下面把這種需求翻譯成兩個庫內可驗證的指標供您確認：',
    en: 'That is a very real concern—students who thrive on closer mentorship can feel lost in massive lecture halls. I have not added any filters on my own; here are two verified ways to look for supportive environments so you can choose:',
  },
  undecided_major: {
    zh: '孩子还没定专业在美国本科其实非常常见，大一大二通常都有充足的探索和转专业空间。您可以先从下面两种办学类型里挑一个更心仪的起点，或者直接跳过这一步：',
    zht: '孩子還沒定專業在美國大學部其實非常常見，大一大二通常都有充足的探索和轉專業空間。您可以先從下面兩種辦學類型裡挑一個更心儀的起點，或者直接跳過這一步：',
    en: 'Being undecided is completely normal in U.S. undergraduate admissions, where most students have time to explore before declaring. You can pick between these two school formats below—or skip this angle for now:',
  },
  admission_pressure: {
    zh: '不想盲目内卷、想求稳是很务实的想法。需要说明我们不做黑盒个人录取概率预测，但可以用官方公开的录取率区间和 6 年毕业率帮您找「进得去、读得好」的学校，您看先从哪个方向看起？',
    zht: '不想盲目內捲、想求穩是很務實的想法。需要說明我們不做黑盒個人錄取機率預測，但可以用官方公開的錄取率區間和 6 年畢業率幫您找「進得去、讀得好」的學校，您看先從哪個方向看起？',
    en: 'Avoiding unnecessary admissions stress is a smart approach. We do not fabricate personal admission odds, but we can use official acceptance ranges and 6-year graduation rates to find strong, approachable schools—which direction would you like to try?',
  },
  prestige_vs_fit: {
    zh: '在排名名气和孩子真实就读体验之间纠结，几乎是所有家庭都会遇到的取舍。下面两个可验证方向您可以直接点选对比，我不会未经您确认就锁定排名门槛：',
    zht: '在排名名氣和孩子真實就讀體驗之間糾結，幾乎是所有家庭都會遇到的取捨。下面兩個可驗證方向您可以直接點選對比，我不會未經您確認就鎖定排名門檻：',
    en: 'Balancing name recognition with real day-to-day fit is one of the toughest trade-offs in college planning. I have kept your filters untouched—tap either verified direction below to see how the pool shifts:',
  },
  safety_location: {
    zh: '理解您对生活便利与环境氛围的在意。目前官方数据库暂未收录细粒度治安评分，但您可以先按美国东西海岸都市圈与中西部/南部经典大学城来做初步区分：',
    zht: '理解您對生活便利與環境氛圍的在意。目前官方資料庫暫未收錄細粒度治安評分，但您可以先按美國東西海岸都市圈與中西部/南部經典大學城來做初步區分：',
    en: 'Caring about the living environment is completely natural. Our official catalog does not include granular crime scores, so we never invent safety ratings—you can start by comparing coastal metro regions against classic Midwest/South college towns below:',
  },
};

export function buildAxisConceptExplanation(
  axis: GuidedSplitAxis,
  language: GuidedChatLanguage
): string {
  return AXIS_CONCEPT_EXPLANATIONS[axis][language];
}

export function axisPromptQuestion(
  axis: GuidedSplitAxis,
  effectiveAidPerspective: AidPerspective,
  language: GuidedChatLanguage
): string {
  if (axis === 'budget') {
    return BUDGET_PROMPT_QUESTIONS[effectiveAidPerspective][language];
  }
  return AXIS_PROMPT_QUESTIONS[axis][language];
}

export function buildAnxietyEmpathyLead(
  anxiety: QualitativeAnxietyTag,
  language: GuidedChatLanguage
): string {
  return ANXIETY_EMPATHY_LEADS[anxiety][language];
}

export function buildDeterministicGuidedSplitReply(input: BuildDeterministicReplyInput): string {
  const {
    language,
    matchCount,
    guidanceStage,
    selectedAxis,
    explainAxis,
    skippedAxisJustNow,
    primaryAnxiety,
    effectiveAidPerspective = language === 'en' ? 'domestic' : 'international',
  } = input;

  if (explainAxis) {
    const explanation = buildAxisConceptExplanation(explainAxis, language);
    const followUp = pickGuidedCopy(
      language,
      '看懂之后，您可以直接点下面的选项继续筛选，或者先跳过这个维度。',
      '看懂之後，您可以直接點下面的選項繼續篩選，或者先跳過這個維度。',
      'Whenever you’re ready, tap one of the options below to filter—or skip this angle for now.'
    );
    return `${explanation} ${followUp}`;
  }

  if (guidanceStage === 'zero_match') {
    return pickGuidedCopy(
      language,
      '当前组合条件比较严格，全美官方高校库中暂时没有同时满足全部条件的学校。您可以点击下方任意一个胶囊放宽一项限制，马上就能看到真实匹配的院校。',
      '當前組合條件比較嚴格，全美官方高校庫中暫時沒有同時滿足全部條件的學校。您可以點擊下方任意一個膠囊放寬一項限制，馬上就能看到真實匹配的院校。',
      'Your current combination is quite narrow, so 0 universities match every filter right now. Tap any option below to relax one constraint and immediately recover real matches.'
    );
  }

  if (primaryAnxiety) {
    return buildAnxietyEmpathyLead(primaryAnxiety, language);
  }

  if (guidanceStage === 'converged') {
    return pickGuidedCopy(
      language,
      `太好了，当前全美官方高校库里已经帮您收敛到 ${matchCount} 所真实匹配的学校，规模非常适合逐校对比。您可以直接点下面按钮进入院校列表查看详情，或者再做一次小幅精修。`,
      `太好了，當前全美官方高校庫裡已經幫您收斂到 ${matchCount} 所真實匹配的學校，規模非常適合逐校對比。您可以直接點下面按鈕進入院校列表查看詳情，或者再做一次小幅精修。`,
      `Great progress—we have narrowed the official U.S. catalog down to ${matchCount} real matching universities, which is an ideal size to compare. Open the list below to explore them, or refine one more step.`
    );
  }

  if (guidanceStage === 'compare') {
    return pickGuidedCopy(
      language,
      `当前列表已经缩小到 ${matchCount} 所真实匹配高校，不用再大幅切分了。您可以直接点下面的按钮对比前几所学校、按费用或毕业率排序，或者让我解释它们的资助政策差异。`,
      `當前列表已經縮小到 ${matchCount} 所真實匹配高校，不用再大幅切分了。您可以直接點下面的按鈕對比前幾所學校、按費用或畢業率排序，或者讓我解釋它們的資助政策差異。`,
      `Your list is down to ${matchCount} real matching schools—a great size for side-by-side comparison. Use the options below to compare top matches, sort by cost or graduation rate, or clarify financial aid policies.`
    );
  }

  const skipAck = skippedAxisJustNow
    ? pickGuidedCopy(
        language,
        '没问题，我们先不限这个维度，换个更容易做决定的角度。',
        '沒問題，我們先不限這個維度，換個更容易做決定的角度。',
        'No problem—we’ll skip that for now and try another angle. '
      )
    : '';

  const countLead = pickGuidedCopy(
    language,
    `当前全美官方高校库中共有 ${matchCount} 所符合条件的学校。`,
    `當前全美官方高校庫中共有 ${matchCount} 所符合條件的學校。`,
    `There are currently ${matchCount} matching universities in our official U.S. catalog. `
  );

  if (selectedAxis) {
    const question = axisPromptQuestion(selectedAxis.axis, effectiveAidPerspective, language);
    return `${skipAck}${countLead}${question}`;
  }

  return `${skipAck}${countLead}${pickGuidedCopy(
    language,
    '您可以直接点击下方按钮查看完整院校列表，或继续告诉我您最在意的点。',
    '您可以直接點擊下方按鈕查看完整院校列表，或繼續告訴我您最在意的點。',
    'You can explore the full matching list below or tell me what matters most to your family.'
  )}`;
}
