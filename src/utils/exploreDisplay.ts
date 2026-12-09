/**
 * @intent: Shared bilingual formatting helpers for explore metrics, tier/budget labels, and plain-language authoritative data source presentation (PRD-002, PRD-309).
 * @hard-gate: Keep formatting pure and consistent across HomeDiscoveryPage, ExploreSchoolsPage, ComparisonPage, UniversityDetailPage, SharedShortlistPage, and tieringEngine.
 */
import type { AdmissionTier, BudgetFit, ControlType } from '../types/explore.ts';
import { toSimplified, toTraditional } from './chineseLocalization.ts';

export type ExploreLanguage = 'zh' | 'zht' | 'en';

export function localize(language: ExploreLanguage, zh: string, en: string): string {
  if (language === 'en') return en;
  if (language === 'zht') return toTraditional(zh);
  return toSimplified(zh);
}

export function localizeZhText(language: ExploreLanguage, zh: string): string {
  if (language === 'en') return zh;
  return language === 'zht' ? toTraditional(zh) : toSimplified(zh);
}

export function formatAcceptanceRate(rate: number | null | undefined): string | null {
  if (rate == null || !Number.isFinite(rate)) return null;
  const pct = rate * 100;
  return pct < 10 ? `${pct.toFixed(1)}%` : `${Math.round(pct * 10) / 10}%`;
}

export function formatPercent(rate: number | null | undefined): string | null {
  if (rate == null || !Number.isFinite(rate)) return null;
  return `${Math.round(rate * 1000) / 10}%`;
}

export function formatUsd(amount: number | null | undefined): string | null {
  if (amount == null || !Number.isFinite(amount)) return null;
  return `$${Math.round(amount).toLocaleString('en-US')}`;
}

export function formatUsdCompact(amount: number | null | undefined): string | null {
  if (amount == null || !Number.isFinite(amount)) return null;
  if (amount >= 1000) {
    return `$${(amount / 1000).toFixed(1).replace(/\.0$/, '')}K`;
  }
  return `$${Math.round(amount)}`;
}

export function formatCount(value: number | null | undefined): string | null {
  if (value == null || !Number.isFinite(value)) return null;
  return Math.round(value).toLocaleString('en-US');
}

export function formatRange(p25: number | null | undefined, p75: number | null | undefined): string | null {
  if (p25 == null || p75 == null) return null;
  return `${p25}–${p75}`;
}

export function formatUniversityPrimaryName(
  uni: { nameEn: string; nameZh: string | null },
  language: ExploreLanguage
): string {
  if (language === 'en' || !uni.nameZh) return uni.nameEn;
  return localizeZhText(language, uni.nameZh);
}

export function formatControlLabel(controlType: ControlType, language: ExploreLanguage): string {
  if (controlType === 'PUBLIC') {
    return localize(language, '公立', 'Public');
  }
  return localize(language, '私立非营利', 'Private Nonprofit');
}

export interface TierMeta {
  tier: AdmissionTier;
  labelZh: string;
  labelEn: string;
  shortZh: string;
  shortEn: string;
  badgeClass: string;
  dotClass: string;
  sectionClass: string;
}

export const TIER_META: Record<AdmissionTier, TierMeta> = {
  REACH: {
    tier: 'REACH',
    labelZh: '冲刺 Reach',
    labelEn: 'Reach',
    shortZh: '冲刺',
    shortEn: 'Reach',
    badgeClass: 'bg-rose-50 text-rose-700 border-rose-200',
    dotClass: 'bg-rose-500',
    sectionClass: 'border-rose-200/80 bg-rose-50/40',
  },
  TARGET: {
    tier: 'TARGET',
    labelZh: '匹配 Target',
    labelEn: 'Target',
    shortZh: '匹配',
    shortEn: 'Target',
    badgeClass: 'bg-blue-50 text-blue-700 border-blue-200',
    dotClass: 'bg-blue-500',
    sectionClass: 'border-blue-200/80 bg-blue-50/40',
  },
  SAFETY: {
    tier: 'SAFETY',
    labelZh: '保底 Safety',
    labelEn: 'Safety',
    shortZh: '保底',
    shortEn: 'Safety',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    dotClass: 'bg-emerald-500',
    sectionClass: 'border-emerald-200/80 bg-emerald-50/40',
  },
  UNRATED: {
    tier: 'UNRATED',
    labelZh: '待评估',
    labelEn: 'Unrated',
    shortZh: '待评估',
    shortEn: 'Unrated',
    badgeClass: 'bg-slate-100 text-slate-600 border-slate-200',
    dotClass: 'bg-slate-400',
    sectionClass: 'border-slate-200 bg-slate-50/60',
  },
};

export const BUDGET_META: Record<BudgetFit, { badgeClass: string }> = {
  WITHIN: { badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  STRETCH: { badgeClass: 'bg-amber-50 text-amber-800 border-amber-200' },
  OVER: { badgeClass: 'bg-rose-50 text-rose-700 border-rose-200' },
  UNKNOWN: { badgeClass: 'bg-slate-100 text-slate-600 border-slate-200' },
};

export function getTierLabel(tier: AdmissionTier, language: ExploreLanguage, compact = false): string {
  const meta = TIER_META[tier];
  if (language === 'en') return compact ? meta.shortEn : meta.labelEn;
  const zh = compact ? meta.shortZh : meta.labelZh;
  return localizeZhText(language, zh);
}

export type OfficialDataSourceVariant = 'compact' | 'standard' | 'full';

export interface OfficialDataAuthorityDetails {
  title: string;
  agency: string;
  dataset: string;
  description: string;
  tooltip: string;
}

export function extractAcademicYearFromProvenance(label?: string | null): string | null {
  const cleaned = label?.trim();
  if (!cleaned) return null;
  const withoutIpeds = cleaned.replace(/^IPEDS\b[:\s-]*/i, '').trim();
  return withoutIpeds || null;
}

export function deriveItemsAcademicYear(
  items: ReadonlyArray<{ provenance?: { academicYear?: string | null } }>
): string | null {
  const years = new Set<string>();
  for (const item of items) {
    const raw = item.provenance?.academicYear;
    if (!raw) continue;
    for (const part of raw.split('/')) {
      const trimmed = part.trim();
      if (trimmed) years.add(trimmed);
    }
  }
  if (years.size === 0) return null;
  return Array.from(years)
    .sort((a, b) => a.localeCompare(b))
    .join(' / ');
}

export function formatOfficialDataSource(
  language: ExploreLanguage,
  academicYear?: string | null,
  variant: OfficialDataSourceVariant = 'standard'
): string {
  const year = extractAcademicYearFromProvenance(academicYear);
  if (variant === 'compact') {
    return localize(
      language,
      year ? `美国教育部官方数据 ${year}` : '美国教育部官方数据',
      year ? `U.S. Dept. of Ed. Official Data ${year}` : 'U.S. Dept. of Ed. Official Data'
    );
  }
  if (variant === 'full') {
    return localize(
      language,
      year ? `美国教育部官方高校库（IPEDS ${year}）` : '美国教育部官方高校库（IPEDS）',
      year
        ? `U.S. Dept. of Education Official Database (IPEDS ${year})`
        : 'U.S. Dept. of Education Official Database (IPEDS)'
    );
  }
  return localize(
    language,
    year ? `美国教育部官方高校库 ${year}` : '美国教育部官方高校库',
    year ? `U.S. Dept. of Education Official Data ${year}` : 'U.S. Dept. of Education Official Data'
  );
}

export function getOfficialDataAuthorityDetails(
  language: ExploreLanguage,
  academicYear?: string | null
): OfficialDataAuthorityDetails {
  const year = extractAcademicYearFromProvenance(academicYear);
  return {
    title: localize(language, '美国教育部官方高校库', 'U.S. Dept. of Education Official Data'),
    agency: localize(
      language,
      '美国教育部 · 国家教育统计中心（NCES）',
      'U.S. Dept. of Education · National Center for Education Statistics (NCES)'
    ),
    dataset: localize(
      language,
      year ? `联邦高校年度统计库（IPEDS ${year}）` : '联邦高校年度统计库（IPEDS）',
      year ? `Federal Higher-Ed Database (IPEDS ${year})` : 'Federal Higher-Ed Database (IPEDS)'
    ),
    description: localize(
      language,
      '全美四年制高校依法每年向美国联邦政府申报的官方公开统计，覆盖录取率、标化分数区间、学费食宿、毕业率与专业人数，非机构估算。',
      'Mandatory annual federal filings submitted by U.S. 4-year colleges covering admissions, SAT/ACT ranges, tuition & housing costs, graduation rates, and degrees awarded.'
    ),
    tooltip: localize(
      language,
      `数据来源：美国教育部国家教育统计中心（NCES）联邦高校年度统计库 IPEDS${year ? ` (${year})` : ''}，全美高校依法年度申报的官方公开数据。`,
      `Source: U.S. Dept. of Education (NCES) federal IPEDS${year ? ` ${year}` : ''} database — mandatory annual official filings by U.S. colleges.`
    ),
  };
}

export function formatCdsSourceLabel(
  language: ExploreLanguage,
  academicYear?: string | null,
  compact = true
): string {
  const year = academicYear?.trim() || null;
  if (compact) {
    return localize(
      language,
      year ? `高校官方年报 ${year}` : '高校官方年报',
      year ? `Official College Report ${year}` : 'Official College Report'
    );
  }
  return localize(
    language,
    year ? `高校官方招生年报（CDS ${year}）` : '高校官方招生年报（CDS）',
    year ? `Official College Report (CDS ${year})` : 'Official College Report (CDS)'
  );
}

export function getCdsAuthorityTooltip(
  language: ExploreLanguage,
  academicYear?: string | null
): string {
  const year = academicYear?.trim() || null;
  return localize(
    language,
    `高校官方招生年报（Common Data Set / CDS${year ? ` ${year}` : ''}）：由各美国大学招生办按统一标准公开发布的年度招生报告，包含早申录取、候补名单等权威补充指标。`,
    `Common Data Set (CDS${year ? ` ${year}` : ''}): standardized annual official report published directly by university admissions offices covering early decision, waitlist, and admissions details.`
  );
}

export function formatIpedsLabel(academicYear?: string | null): string {
  const cleaned = academicYear?.trim();
  return cleaned ? `IPEDS ${cleaned}` : 'IPEDS';
}

export function deriveItemsIpedsLabel(
  items: ReadonlyArray<{ provenance?: { academicYear?: string | null } }>
): string {
  return formatIpedsLabel(deriveItemsAcademicYear(items));
}
