import { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, RotateCcw, SlidersHorizontal, Sparkles } from 'lucide-react';
import type { TieringSensitivity } from '../types/explore';
import {
  formatUsdCompact,
  localize,
  type ExploreLanguage,
} from '../utils/exploreDisplay';
import { useExploreWorkspace } from '../utils/shortlistStore';

interface BackgroundBarProps {
  language: ExploreLanguage;
  defaultExpanded?: boolean;
  className?: string;
}

const BUDGET_PRESETS: ReadonlyArray<{ value: number | null; labelZh: string; labelEn: string }> = [
  { value: 50000, labelZh: '$50K', labelEn: '$50K' },
  { value: 70000, labelZh: '$70K', labelEn: '$70K' },
  { value: 90000, labelZh: '$90K', labelEn: '$90K' },
  { value: null, labelZh: '不限', labelEn: 'Any' },
];

const SENSITIVITY_OPTIONS: ReadonlyArray<{
  value: TieringSensitivity;
  labelZh: string;
  labelEn: string;
}> = [
  { value: 'CONSERVATIVE', labelZh: '保守', labelEn: 'Conservative' },
  { value: 'BALANCED', labelZh: '均衡', labelEn: 'Balanced' },
  { value: 'AGGRESSIVE', labelZh: '进取', labelEn: 'Aggressive' },
];

export default function BackgroundBar({
  language,
  defaultExpanded = false,
  className = '',
}: BackgroundBarProps) {
  const { background, hasBackground, updateBackground, resetBackground } = useExploreWorkspace();
  const [expanded, setExpanded] = useState(defaultExpanded);

  const [satDraft, setSatDraft] = useState(background.sat != null ? String(background.sat) : '');
  const [actDraft, setActDraft] = useState(background.act != null ? String(background.act) : '');
  const [budgetDraft, setBudgetDraft] = useState(
    background.annualBudgetUsd != null ? String(background.annualBudgetUsd) : ''
  );

  useEffect(() => {
    setSatDraft(background.sat != null ? String(background.sat) : '');
  }, [background.sat]);

  useEffect(() => {
    setActDraft(background.act != null ? String(background.act) : '');
  }, [background.act]);

  useEffect(() => {
    setBudgetDraft(background.annualBudgetUsd != null ? String(background.annualBudgetUsd) : '');
  }, [background.annualBudgetUsd]);

  const t = (zh: string, en: string) => localize(language, zh, en);
  const sensitivity = background.sensitivity ?? 'BALANCED';

  const handleSatChange = (raw: string) => {
    const digits = raw.replace(/[^\d]/g, '').slice(0, 4);
    setSatDraft(digits);
    if (digits === '') {
      updateBackground({ sat: null });
      return;
    }
    const parsed = Number(digits);
    if (parsed >= 400 && parsed <= 1600) {
      updateBackground({ sat: parsed });
    }
  };

  const handleSatBlur = () => {
    if (satDraft === '') {
      updateBackground({ sat: null });
      return;
    }
    const parsed = Number(satDraft);
    if (!Number.isFinite(parsed) || parsed < 400 || parsed > 1600) {
      setSatDraft(background.sat != null ? String(background.sat) : '');
    }
  };

  const handleActChange = (raw: string) => {
    const digits = raw.replace(/[^\d]/g, '').slice(0, 2);
    setActDraft(digits);
    if (digits === '') {
      updateBackground({ act: null });
      return;
    }
    const parsed = Number(digits);
    if (parsed >= 1 && parsed <= 36) {
      updateBackground({ act: parsed });
    }
  };

  const handleActBlur = () => {
    if (actDraft === '') {
      updateBackground({ act: null });
      return;
    }
    const parsed = Number(actDraft);
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > 36) {
      setActDraft(background.act != null ? String(background.act) : '');
    }
  };

  const handleBudgetChange = (raw: string) => {
    const digits = raw.replace(/[^\d]/g, '').slice(0, 6);
    setBudgetDraft(digits);
    if (digits === '') {
      updateBackground({ annualBudgetUsd: null });
      return;
    }
    const parsed = Number(digits);
    if (parsed >= 1000 && parsed <= 500000) {
      updateBackground({ annualBudgetUsd: parsed });
    }
  };

  const handleBudgetBlur = () => {
    if (budgetDraft === '') {
      updateBackground({ annualBudgetUsd: null });
      return;
    }
    const parsed = Number(budgetDraft);
    if (!Number.isFinite(parsed) || parsed < 1000 || parsed > 500000) {
      setBudgetDraft(background.annualBudgetUsd != null ? String(background.annualBudgetUsd) : '');
    }
  };

  const handleReset = () => {
    resetBackground();
    setSatDraft('');
    setActDraft('');
    setBudgetDraft('');
  };

  const sensitivityMeta =
    SENSITIVITY_OPTIONS.find((opt) => opt.value === sensitivity) ?? SENSITIVITY_OPTIONS[1];

  return (
    <section
      aria-label={t('可选背景与分档条件', 'Optional Scores & Budget')}
      className={`rounded-2xl border border-slate-200/90 bg-white shadow-xs transition-all print:hidden ${className}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
            {hasBackground ? (
              <SlidersHorizontal className="h-4 w-4" />
            ) : (
              <Sparkles className="h-4 w-4" />
            )}
          </div>

          {!hasBackground ? (
            <p className="text-xs leading-relaxed text-slate-600 sm:text-sm">
              <span className="font-semibold text-slate-900">
                {t('零门槛自由探索', 'Free exploration, zero forms required')}
              </span>
              <span className="mx-1.5 text-slate-300">·</span>
              {t(
                '不填背景也能直接浏览全部院校；选填 SAT、ACT 或年度预算后，即时显示冲刺/匹配/保底与预算匹配。',
                'Browse all schools freely, or optionally enter SAT, ACT, or annual budget to unlock live Reach/Target/Safety and budget fit badges.'
              )}
            </p>
          ) : (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-semibold text-slate-700">
                {t('当前参考背景', 'Active profile')}:
              </span>
              {background.sat != null && (
                <span className="rounded-lg border border-blue-200 bg-blue-50 px-2 py-0.5 font-mono font-semibold text-blue-700 tabular-nums">
                  SAT {background.sat}
                </span>
              )}
              {background.act != null && (
                <span className="rounded-lg border border-blue-200 bg-blue-50 px-2 py-0.5 font-mono font-semibold text-blue-700 tabular-nums">
                  ACT {background.act}
                </span>
              )}
              {background.annualBudgetUsd != null && (
                <span className="rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono font-semibold text-emerald-700 tabular-nums">
                  {t('预算', 'Budget')} {formatUsdCompact(background.annualBudgetUsd)}/{t('年', 'yr')}
                </span>
              )}
              {(background.sat != null || background.act != null) && (
                <span className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-0.5 font-medium text-slate-600">
                  {t('档位偏好', 'Risk')}: {t(sensitivityMeta.labelZh, sensitivityMeta.labelEn)}
                </span>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center gap-2">
          {hasBackground && (
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800 cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              {t('清空', 'Reset')}
            </button>
          )}
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            aria-expanded={expanded}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:border-blue-300 hover:bg-blue-50/60 hover:text-blue-700 cursor-pointer"
          >
            <span>
              {expanded
                ? t('收起背景条', 'Hide')
                : hasBackground
                  ? t('调整条件', 'Edit')
                  : t('填写背景（可选）', 'Add Scores / Budget')}
            </span>
            {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="border-t border-slate-100 px-4 py-4 sm:px-5">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
            <div className="md:col-span-2">
              <label className="mb-1.5 block text-xs font-semibold text-slate-600">
                SAT <span className="font-normal text-slate-400">(400–1600)</span>
              </label>
              <input
                type="text"
                inputMode="numeric"
                value={satDraft}
                onChange={(e) => handleSatChange(e.target.value)}
                onBlur={handleSatBlur}
                placeholder={t('例如 1480', 'e.g. 1480')}
                className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-sm font-medium text-slate-900 tabular-nums placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/15"
              />
            </div>

            <div className="md:col-span-2">
              <label className="mb-1.5 block text-xs font-semibold text-slate-600">
                ACT <span className="font-normal text-slate-400">(1–36)</span>
              </label>
              <input
                type="text"
                inputMode="numeric"
                value={actDraft}
                onChange={(e) => handleActChange(e.target.value)}
                onBlur={handleActBlur}
                placeholder={t('例如 33', 'e.g. 33')}
                className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-sm font-medium text-slate-900 tabular-nums placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/15"
              />
            </div>

            <div className="md:col-span-5">
              <label className="mb-1.5 block text-xs font-semibold text-slate-600">
                {t('年度总预算（美元 / 含学费食宿）', 'Annual Budget (USD, incl. Room & Board)')}
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-[130px] flex-1">
                  <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm font-semibold text-slate-400">
                    $
                  </span>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={budgetDraft}
                    onChange={(e) => handleBudgetChange(e.target.value)}
                    onBlur={handleBudgetBlur}
                    placeholder={t('例如 75000', 'e.g. 75000')}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50/70 py-2 pl-7 pr-3 text-sm font-medium text-slate-900 tabular-nums placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/15"
                  />
                </div>
                <div className="flex items-center gap-1">
                  {BUDGET_PRESETS.map((preset) => {
                    const active = background.annualBudgetUsd === preset.value;
                    return (
                      <button
                        key={preset.labelEn}
                        type="button"
                        onClick={() => updateBackground({ annualBudgetUsd: preset.value })}
                        className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold tabular-nums transition-colors cursor-pointer ${
                          active
                            ? 'border-emerald-600 bg-emerald-600 text-white'
                            : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        {t(preset.labelZh, preset.labelEn)}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="md:col-span-3">
              <label className="mb-1.5 block text-xs font-semibold text-slate-600">
                {t('分档风险偏好', 'Tier Sensitivity')}
              </label>
              <div className="grid grid-cols-3 rounded-xl border border-slate-200 bg-slate-50 p-1">
                {SENSITIVITY_OPTIONS.map((opt) => {
                  const active = sensitivity === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => updateBackground({ sensitivity: opt.value })}
                      className={`rounded-lg py-1.5 text-xs font-semibold transition-all cursor-pointer ${
                        active
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      {t(opt.labelZh, opt.labelEn)}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
            <span>
              {t(
                '所有字段均保存在浏览器本地，即时重新计算冲刺/匹配/保底分档，不会强制登录。',
                'Saved locally in your browser. Tiers and budget fit recalculate instantly with no login required.'
              )}
            </span>
            {(hasBackground || sensitivity !== 'BALANCED') && (
              <button
                type="button"
                onClick={handleReset}
                className="inline-flex items-center gap-1 font-semibold text-slate-600 hover:text-rose-600 cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" />
                {t('重置全部背景条件', 'Reset all fields')}
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
