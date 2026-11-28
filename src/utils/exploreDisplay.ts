/**
 * @intent Shared bilingual formatting helpers for explore metrics, tier/budget labels, and dynamic IPEDS release labels.
 * @constraint Keep formatting pure and consistent across HomeDiscoveryPage, ExploreSchoolsPage, ComparisonPage, UniversityDetailPage, and SharedShortlistPage.
 */
import type { AdmissionTier, BudgetFit, ControlType } from '../types/explore';
import { toTraditional } from './chineseLocalization';

export type ExploreLanguage = 'zh' | 'zht' | 'en';

export function localize(language: ExploreLanguage, zh: string, en: string): string {
  if (language === 'en') return en;
  if (language === 'zht') return toTraditional(zh);
  return zh;
}

export function localizeZhText(language: ExploreLanguage, zh: string): string {
  return language === 'zht' ? toTraditional(zh) : zh;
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

export function formatIpedsLabel(academicYear?: string | null): string {
  const cleaned = academicYear?.trim();
  return cleaned ? `IPEDS ${cleaned}` : 'IPEDS';
}

export function deriveItemsIpedsLabel(
  items: ReadonlyArray<{ provenance?: { academicYear?: string | null } }>
): string {
  const years = new Set<string>();
  for (const item of items) {
    const raw = item.provenance?.academicYear;
    if (!raw) continue;
    for (const part of raw.split('/')) {
      const trimmed = part.trim();
      if (trimmed) years.add(trimmed);
    }
  }
  if (years.size === 0) return 'IPEDS';
  return `IPEDS ${Array.from(years).sort((a, b) => a.localeCompare(b)).join(' / ')}`;
}
