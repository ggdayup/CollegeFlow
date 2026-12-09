/**
 * @intent: Pure decision-insight helpers for comparison matrix winner badges and non-intrusive portfolio/filter diagnostic nudges (PRD-002, PRD-314).
 * @hard-gate: Never fabricate missing metrics; award winner badges only when at least 2 compared institutions report valid numeric values.
 */
import type {
  AdmissionTier,
  AidPerspective,
  ExploreCompareItem,
  ShortlistItem,
  StudentBackground,
} from '../types/explore.ts';
import { resolveShortlistTier } from './shortlistStore.ts';
import { evaluateBudgetFit } from './tieringEngine.ts';

export interface CompareWinnerMap {
  lowestCoaIds: Set<string>;
  lowestNetPriceIds: Set<string>;
  highestGradRateIds: Set<string>;
  mostAccessibleIds: Set<string>;
  highestIntlAidIds: Set<string>;
  highestGrantIds: Set<string>;
}

function findExtremeIds(
  entries: Array<{ id: string; value: number | null | undefined }>,
  mode: 'min' | 'max'
): Set<string> {
  const valid = entries.filter(
    (e): e is { id: string; value: number } =>
      typeof e.value === 'number' && Number.isFinite(e.value) && e.value > 0
  );
  if (valid.length < 2) return new Set<string>();

  let best = valid[0].value;
  for (const item of valid) {
    if (mode === 'min' && item.value < best) best = item.value;
    if (mode === 'max' && item.value > best) best = item.value;
  }

  const allEqual = valid.every((item) => Math.abs(item.value - best) < 1e-6);
  if (allEqual) return new Set<string>();

  const winners = new Set<string>();
  for (const item of valid) {
    if (Math.abs(item.value - best) < 1e-6) {
      winners.add(item.id);
    }
  }
  return winners;
}

export function computeCompareWinners(
  items: ReadonlyArray<ExploreCompareItem>,
  _aidPerspective: AidPerspective = 'international'
): CompareWinnerMap {
  return {
    lowestCoaIds: findExtremeIds(
      items.map((u) => ({ id: u.universityId, value: u.cost.estimatedOutOfStateCoa })),
      'min'
    ),
    lowestNetPriceIds: findExtremeIds(
      items.map((u) => ({ id: u.universityId, value: u.financialAid?.avgNetPrice })),
      'min'
    ),
    highestGradRateIds: findExtremeIds(
      items.map((u) => ({ id: u.universityId, value: u.outcomes.gradRate6yr })),
      'max'
    ),
    mostAccessibleIds: findExtremeIds(
      items.map((u) => ({ id: u.universityId, value: u.admissions.acceptanceRate })),
      'max'
    ),
    highestIntlAidIds: findExtremeIds(
      items.map((u) => ({ id: u.universityId, value: u.financialAid?.intlAvgAward })),
      'max'
    ),
    highestGrantIds: findExtremeIds(
      items.map((u) => ({
        id: u.universityId,
        value: u.financialAid?.avgNeedBasedGrant ?? u.financialAid?.avgInstitutionalGrant,
      })),
      'max'
    ),
  };
}

export interface PortfolioNudge {
  id: string;
  tone: 'warning' | 'info';
  titleZh: string;
  titleEn: string;
  bodyZh: string;
  bodyEn: string;
  actionKind: 'OPEN_DRAFT_SAFETY' | 'OPEN_DRAFT_FULL' | 'RESET_FILTERS';
  actionLabelZh: string;
  actionLabelEn: string;
}

export function evaluateExploreNudge(params: {
  matchTotal: number | null;
  activeFilterCount: number;
  shortlist: ReadonlyArray<ShortlistItem>;
  background: StudentBackground;
}): PortfolioNudge | null {
  const { matchTotal, activeFilterCount, shortlist, background } = params;

  if (matchTotal === 0 && activeFilterCount > 0) {
    return {
      id: 'zero-match-conflict',
      tone: 'warning',
      titleZh: '当前多维条件叠加后暂无完全匹配的美国本科院校',
      titleEn: 'No U.S. undergraduate institutions match all active filters combined',
      bodyZh: '常见原因是「低总费用上限 + 顶尖综合排名」同时锁定；可一键清除过严限制或让 AI 副驾驶在放宽条件下为你配平候选。',
      bodyEn: 'Combining a tight COA cap with top-tier rank limits often narrows the pool to zero. Reset filters or let the AI Copilot draft balanced alternatives.',
      actionKind: 'RESET_FILTERS',
      actionLabelZh: '清除过严筛选',
      actionLabelEn: 'Reset Filters',
    };
  }

  if (matchTotal != null && matchTotal > 0 && matchTotal <= 4 && activeFilterCount >= 3) {
    return {
      id: 'narrow-pool-nudge',
      tone: 'info',
      titleZh: `当前筛选池仅剩 ${matchTotal} 所院校，梯队可能不够完整`,
      titleEn: `Only ${matchTotal} schools match your current filters—portfolio tiers may be narrow`,
      bodyZh: 'AI 选校副驾驶可保留你的核心偏好，同时自动补齐冲刺 / 匹配 / 保底三档候选草案供对比。',
      bodyEn: 'The AI Copilot can draft a balanced Reach / Target / Safety list around your core preferences.',
      actionKind: 'OPEN_DRAFT_FULL',
      actionLabelZh: '生成 AI 选校草案',
      actionLabelEn: 'Generate AI Draft',
    };
  }

  if (shortlist.length >= 3) {
    const counts: Record<AdmissionTier, number> = { REACH: 0, TARGET: 0, SAFETY: 0, UNRATED: 0 };
    let overBudgetCount = 0;
    for (const item of shortlist) {
      const { effectiveTier } = resolveShortlistTier(item, background);
      counts[effectiveTier] += 1;
      if (background.annualBudgetUsd != null) {
        const fit = evaluateBudgetFit(
          {
            admissions: {
              acceptanceRate: item.acceptanceRate,
              applicants: null,
              admitted: null,
              enrolled: null,
              satTotal25: item.satTotal25,
              satTotal75: item.satTotal75,
              satReading25: null,
              satReading75: null,
              satMath25: null,
              satMath75: null,
              actComposite25: item.actComposite25 ?? null,
              actComposite75: item.actComposite75 ?? null,
            },
            cost: {
              tuitionInState: null,
              tuitionOutOfState: null,
              roomAndBoard: null,
              otherExpenses: null,
              estimatedOutOfStateCoa: item.estimatedOutOfStateCoa,
            },
          },
          background
        );
        if (fit.fit === 'OVER') overBudgetCount += 1;
      }
    }

    if (counts.SAFETY === 0 && (counts.REACH > 0 || counts.TARGET > 0)) {
      return {
        id: 'shortlist-missing-safety',
        tone: 'warning',
        titleZh: `你的选校单已有 ${shortlist.length} 所院校，但目前缺少保底校（Safety）`,
        titleEn: `Your shortlist has ${shortlist.length} schools with 0 Safety anchors`,
        bodyZh: '建议补充 1–2 所录取把握较高、6 年毕业率稳健的保底校托底，AI 副驾驶可直接为你筛选候选。',
        bodyEn: 'Adding 1–2 high-graduation-rate Safety anchors protects your list. Let the AI Copilot suggest candidates.',
        actionKind: 'OPEN_DRAFT_SAFETY',
        actionLabelZh: '一键补充保底候选',
        actionLabelEn: 'Suggest Safety Schools',
      };
    }

    if (background.annualBudgetUsd != null && overBudgetCount >= 2) {
      return {
        id: 'shortlist-over-budget',
        tone: 'warning',
        titleZh: `选校单中有 ${overBudgetCount} 所学校标价总费用超出你的年度预算`,
        titleEn: `${overBudgetCount} shortlisted schools exceed your annual budget on sticker COA`,
        bodyZh: '可打开 AI 选校草案自动匹配预算内高性价比院校，或在对比表中核查各校奖助学金政策。',
        bodyEn: 'Open the AI Copilot to draft within-budget alternatives or check financial aid policies in Compare.',
        actionKind: 'OPEN_DRAFT_FULL',
        actionLabelZh: '智能匹配预算内候选',
        actionLabelEn: 'Draft Within-Budget List',
      };
    }
  }

  return null;
}
