import { useState } from 'react';
import { ChevronDown, ChevronUp, Compass, Scale } from 'lucide-react';
import type { RankingDivergenceInsight } from '../types/explore';
import { localize, localizeZhText, type ExploreLanguage } from '../utils/exploreDisplay';

export interface SchoolDivergenceGroup {
  schoolName: string;
  divergences: RankingDivergenceInsight[];
}

interface RankingDivergenceCalloutProps {
  divergences?: RankingDivergenceInsight[];
  schoolGroups?: SchoolDivergenceGroup[];
  language: ExploreLanguage;
}

export default function RankingDivergenceCallout({
  divergences,
  schoolGroups,
  language,
}: RankingDivergenceCalloutProps) {
  const [expandedMap, setExpandedMap] = useState<Record<string, boolean>>({});
  const t = (zh: string, en: string) => localize(language, zh, en);

  const flattened: Array<{ key: string; schoolName?: string; insight: RankingDivergenceInsight }> =
    [];

  if (schoolGroups && schoolGroups.length > 0) {
    for (const group of schoolGroups) {
      group.divergences.forEach((insight, idx) => {
        flattened.push({
          key: `${group.schoolName}-${insight.type}-${idx}`,
          schoolName: group.schoolName,
          insight,
        });
      });
    }
  } else if (divergences && divergences.length > 0) {
    divergences.forEach((insight, idx) => {
      flattened.push({
        key: `single-${insight.type}-${idx}`,
        insight,
      });
    });
  }

  if (flattened.length === 0) {
    return null;
  }

  return (
    <div className="space-y-2.5">
      {flattened.map(({ key, schoolName, insight }) => {
        const isMajorGap = insight.type === 'OVERALL_VS_MAJOR';
        const expanded = Boolean(expandedMap[key]);
        const headline =
          language === 'en'
            ? insight.headlineEn
            : localizeZhText(language, insight.headlineZh);
        const explanation =
          language === 'en'
            ? insight.explanationEn
            : localizeZhText(language, insight.explanationZh);
        const methodologyCue =
          language === 'en'
            ? insight.methodologyCueEn
            : localizeZhText(language, insight.methodologyCueZh);

        const wrapperTone = isMajorGap
          ? 'border-indigo-200/90 bg-indigo-50/60 text-indigo-950'
          : 'border-amber-200/90 bg-amber-50/70 text-amber-950';
        const pillTone = isMajorGap
          ? 'bg-indigo-100 text-indigo-800 border-indigo-200'
          : 'bg-amber-100 text-amber-800 border-amber-200';
        const Icon = isMajorGap ? Compass : Scale;

        return (
          <div key={key} className={`rounded-2xl border p-4 ${wrapperTone}`}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-bold ${pillTone}`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {isMajorGap
                    ? t('综排 vs 专排分歧', 'Overall vs. Subject Gap')
                    : t('跨榜单分歧', 'Cross-Source Divergence')}
                </span>
                {schoolName && (
                  <span className="text-xs font-bold text-slate-900">{schoolName}</span>
                )}
                <span className="text-xs font-semibold">{headline}</span>
              </div>

              <button
                type="button"
                onClick={() =>
                  setExpandedMap((prev) => ({ ...prev, [key]: !prev[key] }))
                }
                aria-expanded={expanded}
                className="inline-flex items-center gap-1 rounded-lg border border-current/15 bg-white/80 px-2.5 py-1 text-[11px] font-semibold text-slate-700 transition-colors hover:bg-white cursor-pointer"
              >
                <span>
                  {t('为什么这些榜单排名不同？', 'Why do these rankings differ?')}
                </span>
                {expanded ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
              </button>
            </div>

            <p className="mt-2 text-xs leading-relaxed text-slate-700">{explanation}</p>

            {insight.citations.length > 0 && (
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {insight.citations.map((cite, idx) => (
                  <span
                    key={`${cite.source}-${idx}`}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200/80 bg-white/90 px-2 py-0.5 text-[11px] text-slate-700"
                  >
                    <span className="font-semibold">
                      {language === 'en'
                        ? cite.labelEn
                        : localizeZhText(language, cite.labelZh)}
                    </span>
                    <span className="font-mono font-bold text-slate-900 tabular-nums">
                      {cite.rankDisplay}
                    </span>
                    <span className="text-[10px] text-slate-400">({cite.year})</span>
                    {cite.verificationId && (
                      <span className="font-mono text-[10px] text-slate-400">
                        {cite.verificationId}
                      </span>
                    )}
                  </span>
                ))}
              </div>
            )}

            {expanded && (
              <div className="mt-3 rounded-xl border border-slate-200/80 bg-white/90 p-3 text-xs leading-relaxed text-slate-600">
                <div className="font-semibold text-slate-800">
                  {t('榜单方法论口径差异', 'Methodology Context')}
                </div>
                <p className="mt-1">{methodologyCue}</p>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
