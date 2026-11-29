import { Award, Globe, ShieldCheck, Sparkles } from 'lucide-react';
import type { AidPerspective, ExploreUniversityFinancialAid } from '../types/explore';
import { formatUsdCompact, localize, type ExploreLanguage } from '../utils/exploreDisplay';

export function formatAidPercent(value: number | null | undefined): string | null {
  if (value == null || !Number.isFinite(value)) return null;
  const pct = value > 0 && value <= 1 ? value * 100 : value;
  const rounded = Math.round(pct * 10) / 10;
  return `${rounded}%`;
}

interface FinancialAidBadgesProps {
  financialAid?: ExploreUniversityFinancialAid | null;
  perspective: AidPerspective;
  language: ExploreLanguage;
}

export default function FinancialAidBadges({
  financialAid,
  perspective,
  language,
}: FinancialAidBadgesProps) {
  if (!financialAid) return null;

  const t = (zh: string, en: string) => localize(language, zh, en);
  const policyTitle = financialAid.aidDataSources?.policyAuditId
    ? `${t('核验编号', 'Verification ID')}: ${financialAid.aidDataSources.policyAuditId}`
    : undefined;
  const cdsTitle = financialAid.aidDataSources?.cdsH
    ? `${t('数据来源', 'Source')}: ${financialAid.aidDataSources.cdsH}`
    : undefined;
  const sfaTitle = financialAid.aidDataSources?.ipedsSfa
    ? `${t('数据来源', 'Source')}: ${financialAid.aidDataSources.ipedsSfa}`
    : undefined;

  const badges: Array<{ key: string; label: string; className: string; title?: string; icon: 'shield' | 'globe' | 'award' | 'sparkles' }> = [];
  const metrics: Array<{ key: string; label: string; title?: string }> = [];

  if (perspective === 'international') {
    if (financialAid.intlNeedBlind === true) {
      badges.push({
        key: 'intl-need-blind',
        label: t('国际生 Need-Blind', 'Intl Need-Blind'),
        className: 'border-emerald-200 bg-emerald-50 text-emerald-800',
        title: policyTitle,
        icon: 'shield',
      });
    } else if (financialAid.intlNeedAidAvailable === true) {
      badges.push({
        key: 'intl-need-aid',
        label: t('提供国际生助学金', 'Intl Need Aid'),
        className: 'border-teal-200 bg-teal-50 text-teal-800',
        title: cdsTitle,
        icon: 'globe',
      });
    }

    if (financialAid.intlMeritAidAvailable === true) {
      badges.push({
        key: 'intl-merit-aid',
        label: t('国际生奖学金', 'Intl Merit'),
        className: 'border-amber-200 bg-amber-50 text-amber-800',
        title: cdsTitle,
        icon: 'award',
      });
    } else if (financialAid.offersMeritAid === true) {
      badges.push({
        key: 'merit-aid',
        label: t('Merit 奖学金', 'Merit Aid'),
        className: 'border-amber-200 bg-amber-50 text-amber-800',
        title: cdsTitle,
        icon: 'award',
      });
    }

    const intlAvg = formatUsdCompact(financialAid.intlAvgAward);
    if (intlAvg) {
      metrics.push({
        key: 'intl-avg',
        label: t(`国际生均助 ${intlAvg}`, `Avg Intl Aid ${intlAvg}`),
        title: cdsTitle,
      });
    }

    const meritAvg = formatUsdCompact(financialAid.avgMeritAward);
    if (meritAvg) {
      metrics.push({
        key: 'merit-avg',
        label: t(`Merit 均奖 ${meritAvg}`, `Avg Merit ${meritAvg}`),
        title: cdsTitle,
      });
    }

    if (metrics.length < 2) {
      const netPrice = formatUsdCompact(financialAid.avgNetPrice);
      if (netPrice) {
        metrics.push({
          key: 'dom-net-price',
          label: t(`本土净费用 ${netPrice}`, `Dom. Net Price ${netPrice}`),
          title: sfaTitle,
        });
      }
    }
  } else {
    if (financialAid.domesticNeedBlind === true) {
      badges.push({
        key: 'dom-need-blind',
        label: t('本土生 Need-Blind', 'Domestic Need-Blind'),
        className: 'border-emerald-200 bg-emerald-50 text-emerald-800',
        title: policyTitle,
        icon: 'shield',
      });
    }
    if (financialAid.meetsFullNeed === true) {
      badges.push({
        key: 'meets-full-need',
        label: t('100% 需求满足', 'Meets 100% Need'),
        className: 'border-indigo-200 bg-indigo-50 text-indigo-800',
        title: policyTitle ?? cdsTitle,
        icon: 'sparkles',
      });
    }
    if (financialAid.noLoanPolicy === true) {
      badges.push({
        key: 'no-loan',
        label: t('无贷款政策', 'No-Loan'),
        className: 'border-teal-200 bg-teal-50 text-teal-800',
        title: policyTitle,
        icon: 'shield',
      });
    }
    if (financialAid.offersMeritAid === true && badges.length < 3) {
      badges.push({
        key: 'merit-aid',
        label: t('Merit 奖学金', 'Merit Aid'),
        className: 'border-amber-200 bg-amber-50 text-amber-800',
        title: cdsTitle,
        icon: 'award',
      });
    }

    const netPrice = formatUsdCompact(financialAid.avgNetPrice);
    if (netPrice) {
      metrics.push({
        key: 'net-price',
        label: t(`净费用 ${netPrice}`, `Net Price ${netPrice}`),
        title: sfaTitle,
      });
    }

    const avgGrantVal = financialAid.avgNeedBasedGrant ?? financialAid.avgInstitutionalGrant;
    const avgGrant = formatUsdCompact(avgGrantVal);
    if (avgGrant) {
      metrics.push({
        key: 'avg-grant',
        label: t(`均助学金 ${avgGrant}`, `Avg Grant ${avgGrant}`),
        title: financialAid.avgNeedBasedGrant != null ? cdsTitle : sfaTitle,
      });
    }

    const needMetStr = formatAidPercent(financialAid.pctNeedMet);
    if (needMetStr && metrics.length < 3) {
      metrics.push({
        key: 'pct-need-met',
        label: t(`满足 ${needMetStr} 需求`, `${needMetStr} Need Met`),
        title: cdsTitle,
      });
    }
  }

  if (badges.length === 0 && metrics.length === 0) return null;

  return (
    <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px]">
      {badges.map((b) => (
        <span
          key={b.key}
          title={b.title}
          className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-semibold ${b.className}`}
        >
          {b.icon === 'shield' && <ShieldCheck className="h-3 w-3 shrink-0" />}
          {b.icon === 'globe' && <Globe className="h-3 w-3 shrink-0" />}
          {b.icon === 'award' && <Award className="h-3 w-3 shrink-0" />}
          {b.icon === 'sparkles' && <Sparkles className="h-3 w-3 shrink-0" />}
          <span>{b.label}</span>
        </span>
      ))}
      {metrics.map((m) => (
        <span
          key={m.key}
          title={m.title}
          className="inline-flex items-center rounded-md border border-slate-200/80 bg-slate-50 px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-slate-700 tabular-nums"
        >
          {m.label}
        </span>
      ))}
    </div>
  );
}
