/**
 * @intent Open-access US undergraduate university profile with verified IPEDS admissions, cost, CDS highlights, and bilingual CIP programs.
 * @constraint Render strictly from /api/explore/universities/:id provenance and display human-readable bilingual major names via formatProgramDisplayName.
 */
import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  Award,
  Bookmark,
  BookmarkCheck,
  Columns3,
  Database,
  DollarSign,
  GraduationCap,
  Loader2,
  MapPin,
  Search,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react';
import BackgroundBar from '../components/BackgroundBar';
import DataSourceBadge from '../components/DataSourceBadge';
import RankingBadge, { formatDegreeScopeLabel } from '../components/RankingBadge';
import RankingDivergenceCallout from '../components/RankingDivergenceCallout';
import type { AdmissionTier, ExploreUniversityDetail, RankingSnapshot } from '../types/explore';
import { formatProgramDisplayName } from '../utils/cipDictionary';
import {
  detectRankingDivergences,
  formatRankDisplay,
  getPrincetonTopicLabel,
  RANKING_SOURCE_META,
  SUBJECT_RANKING_SOURCE_META,
} from '../utils/rankingEngine';
import {
  BUDGET_META,
  formatAcceptanceRate,
  formatCdsSourceLabel,
  formatControlLabel,
  formatCount,
  formatOfficialDataSource,
  formatPercent,
  formatRange,
  formatUniversityPrimaryName,
  formatUsd,
  getCdsAuthorityTooltip,
  getOfficialDataAuthorityDetails,
  getTierLabel,
  localize,
  localizeZhText,
  TIER_META,
  type ExploreLanguage,
} from '../utils/exploreDisplay';
import { useExploreWorkspace } from '../utils/shortlistStore';
import { evaluateBudgetFit, evaluateUniversityTier } from '../utils/tieringEngine';

interface UniversityDetailPageProps {
  language?: ExploreLanguage;
}

const MANUAL_TIER_OPTIONS: ReadonlyArray<{
  value: Exclude<AdmissionTier, 'UNRATED'> | null;
  labelZh: string;
  labelEn: string;
}> = [
  { value: null, labelZh: '自动', labelEn: 'Auto' },
  { value: 'REACH', labelZh: '冲刺', labelEn: 'Reach' },
  { value: 'TARGET', labelZh: '匹配', labelEn: 'Target' },
  { value: 'SAFETY', labelZh: '保底', labelEn: 'Safety' },
];

export default function UniversityDetailPage({ language = 'zh' }: UniversityDetailPageProps) {
  const { universityId } = useParams<{ universityId: string }>();
  const { background, shortlist, toggleShortlist, getShortlistItem, setManualTier } = useExploreWorkspace();

  const [detail, setDetail] = useState<ExploreUniversityDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [programSearch, setProgramSearch] = useState('');
  const [selectedFamily, setSelectedFamily] = useState('');
  const [showAllPrograms, setShowAllPrograms] = useState(false);

  const t = (zh: string, en: string) => localize(language, zh, en);
  const missingLabel = t('暂无官方数据', 'Not reported');

  useEffect(() => {
    if (!universityId) return;
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    fetch(`/api/explore/universities/${encodeURIComponent(universityId)}`, {
      signal: controller.signal,
    })
      .then((res) => {
        if (res.status === 404) throw new Error('NOT_FOUND');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<ExploreUniversityDetail>;
      })
      .then((data) => {
        setDetail(data);
        setLoading(false);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : 'LOAD_ERROR');
        setLoading(false);
      });

    return () => controller.abort();
  }, [universityId]);

  const tierAssessment = useMemo(
    () => (detail ? evaluateUniversityTier(detail, background) : null),
    [detail, background]
  );

  const budgetAssessment = useMemo(
    () => (detail ? evaluateBudgetFit(detail, background) : null),
    [detail, background]
  );

  const rankingLineages = detail?.rankingLineages ?? [];
  const majorRankings = detail?.majorRankings ?? [];
  const princetonReviewBadges = detail?.princetonReviewBadges ?? [];

  const detailDivergences = useMemo(() => {
    if (!detail) return [];
    const overallSnapshots: RankingSnapshot[] =
      rankingLineages.length > 0
        ? rankingLineages
        : detail.rankingsSummary
          ? (Object.values(detail.rankingsSummary).filter(Boolean) as RankingSnapshot[])
          : [];
    return detectRankingDivergences({
      overallSnapshots,
      majorRankings,
      targetCip: background.intendedCip ?? null,
    });
  }, [detail, rankingLineages, majorRankings, background.intendedCip]);

  const topMajorHighlight = useMemo(() => {
    if (majorRankings.length === 0) return null;
    const overallMatch = majorRankings.find((m) => m.category === 'OVERALL');
    return overallMatch ?? majorRankings[0];
  }, [majorRankings]);

  const programFamilies = useMemo(() => {
    if (!detail) return [];
    const map = new Map<string, { code: string; nameEn: string; nameZh: string; count: number }>();
    for (const prog of detail.programs) {
      const existing = map.get(prog.cip2);
      if (existing) {
        existing.count += 1;
      } else {
        map.set(prog.cip2, {
          code: prog.cip2,
          nameEn: prog.familyNameEn,
          nameZh: prog.familyNameZh,
          count: 1,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => b.count - a.count || a.code.localeCompare(b.code));
  }, [detail]);

  const filteredPrograms = useMemo(() => {
    if (!detail) return [];
    const q = programSearch.trim().toLowerCase();
    return detail.programs.filter((prog) => {
      if (selectedFamily && prog.cip2 !== selectedFamily) return false;
      if (!q) return true;
      const zhDisplay = formatProgramDisplayName(prog, 'zh');
      const localizedPrimary = localizeZhText(language, zhDisplay.primary);
      const localizedFamily = localizeZhText(language, prog.familyNameZh);
      return (
        prog.cipCode.toLowerCase().includes(q) ||
        prog.displayTitle.toLowerCase().includes(q) ||
        zhDisplay.primary.toLowerCase().includes(q) ||
        localizedPrimary.toLowerCase().includes(q) ||
        (zhDisplay.secondary?.toLowerCase().includes(q) ?? false) ||
        prog.familyNameEn.toLowerCase().includes(q) ||
        prog.familyNameZh.toLowerCase().includes(q) ||
        localizedFamily.toLowerCase().includes(q) ||
        (prog.standardMajorNameZh?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [detail, programSearch, selectedFamily, language]);

  if (loading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <div className="flex items-center gap-3 text-sm text-slate-500">
          <Loader2 className="h-6 w-6 animate-spin text-blue-600" />
          <span>{t('正在加载院校权威档案...', 'Loading institution profile...')}</span>
        </div>
      </div>
    );
  }

  if (error || !detail || !tierAssessment || !budgetAssessment) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16 text-center">
        <p className="text-lg font-bold text-slate-900">
          {error === 'NOT_FOUND'
            ? t('未找到该院校档案', 'Institution not found')
            : t('加载院校数据失败', 'Could not load institution data')}
        </p>
        <p className="mt-2 text-sm text-slate-500">
          {t(
            '该院校可能不在美国教育部官方高校库（IPEDS）四年制本科收录范围内，或后端服务暂时不可用。',
            'This institution may not be in the 4-year U.S. undergraduate U.S. Dept. of Education official dataset (IPEDS).'
          )}
        </p>
        <Link
          to="/"
          className="mt-6 inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
        >
          <ArrowLeft className="h-4 w-4" />
          {t('返回美国本科探索', 'Back to Explore')}
        </Link>
      </div>
    );
  }

  const shortlistedItem = getShortlistItem(detail.universityId);
  const manualTier = shortlistedItem?.manualTier ?? null;
  const effectiveTier = manualTier ?? tierAssessment.tier;
  const hasScores = background.sat != null || background.act != null;
  const hasBudget = background.annualBudgetUsd != null;

  const primaryName = formatUniversityPrimaryName(detail, language);
  const profileFullSourceLabel = formatOfficialDataSource(
    language,
    detail.provenance.academicYear,
    'full'
  );
  const resolvedProgramAcademicYear =
    detail.provenance.programAcademicYear ?? detail.provenance.academicYear;
  const programCompactSourceLabel = formatOfficialDataSource(
    language,
    resolvedProgramAcademicYear,
    'compact'
  );
  const cdsYear = detail.cdsHighlights[0]?.academicYear ?? '2024–25';
  const locationText = [detail.city, detail.state].filter(Boolean).join(', ');
  const compareIds = Array.from(
    new Set([detail.universityId, ...shortlist.map((s) => s.universityId)])
  ).slice(0, 12);

  const visiblePrograms = showAllPrograms ? filteredPrograms : filteredPrograms.slice(0, 40);

  const reasons =
    language === 'en'
      ? tierAssessment.reasonsEn
      : tierAssessment.reasonsZh.map((r) => localizeZhText(language, r));
  const advisory =
    language === 'en'
      ? tierAssessment.lowSelectivityAdvisoryEn
      : tierAssessment.lowSelectivityAdvisoryZh
        ? localizeZhText(language, tierAssessment.lowSelectivityAdvisoryZh)
        : null;
  const budgetLabel =
    language === 'en' ? budgetAssessment.labelEn : localizeZhText(language, budgetAssessment.labelZh);
  const budgetReason =
    language === 'en'
      ? budgetAssessment.reasonEn
      : localizeZhText(language, budgetAssessment.reasonZh);

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-600 transition-colors hover:text-slate-900"
        >
          <ArrowLeft className="h-4 w-4" />
          {t('返回美国本科院校列表', 'Back to U.S. Undergrad Explorer')}
        </Link>

        <Link
          to={`/compare?ids=${encodeURIComponent(compareIds.join(','))}`}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-xs transition-colors hover:border-blue-300 hover:bg-blue-50/50 hover:text-blue-700"
        >
          <Columns3 className="h-4 w-4" />
          {t('加入横向对比', 'Compare This School')}
        </Link>
      </div>

      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-start">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              {detail.rankingUsNews != null && (
                <RankingBadge
                  source="US_NEWS"
                  snapshot={detail.rankingsSummary?.US_NEWS ?? { rankInteger: detail.rankingUsNews }}
                  year={detail.rankingsSummary?.US_NEWS?.year}
                  category={detail.rankingsSummary?.US_NEWS?.category ?? detail.rankingUsNewsCategory}
                  verificationId={detail.rankingsSummary?.US_NEWS?.verificationId}
                  language={language}
                  size="md"
                  prominent
                />
              )}
              {detail.rankingQs != null && (
                <RankingBadge
                  source="QS"
                  snapshot={detail.rankingsSummary?.QS ?? { rankInteger: detail.rankingQs }}
                  year={detail.rankingsSummary?.QS?.year}
                  verificationId={detail.rankingsSummary?.QS?.verificationId}
                  language={language}
                  size="md"
                />
              )}
              {detail.rankingThe != null && (
                <RankingBadge
                  source="THE"
                  snapshot={detail.rankingsSummary?.THE ?? { rankInteger: detail.rankingThe }}
                  year={detail.rankingsSummary?.THE?.year}
                  verificationId={detail.rankingsSummary?.THE?.verificationId}
                  language={language}
                  size="md"
                />
              )}
              {detail.rankingWsj != null && (
                <RankingBadge
                  source="WSJ"
                  snapshot={detail.rankingsSummary?.WSJ ?? { rankInteger: detail.rankingWsj }}
                  year={detail.rankingsSummary?.WSJ?.year}
                  verificationId={detail.rankingsSummary?.WSJ?.verificationId}
                  language={language}
                  size="md"
                />
              )}
              {(detail.rankingNiche != null || detail.nicheGrade) && (
                <RankingBadge
                  source="NICHE"
                  snapshot={
                    detail.rankingsSummary?.NICHE ?? {
                      rankInteger: detail.rankingNiche,
                      letterGrade: detail.nicheGrade,
                    }
                  }
                  year={detail.rankingsSummary?.NICHE?.year}
                  verificationId={detail.rankingsSummary?.NICHE?.verificationId}
                  language={language}
                  size="md"
                />
              )}
              {topMajorHighlight && (
                <RankingBadge
                  source={topMajorHighlight.source}
                  snapshot={topMajorHighlight}
                  year={topMajorHighlight.year}
                  category={topMajorHighlight.category}
                  sourceSubjectName={topMajorHighlight.sourceSubjectName}
                  degreeScope={topMajorHighlight.degreeScope}
                  verificationId={topMajorHighlight.verificationId}
                  language={language}
                  size="md"
                  showScopeTag
                />
              )}
              <span className="rounded-lg bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
                {formatControlLabel(detail.controlType, language)}
              </span>
              <DataSourceBadge
                variant="pill"
                align="left"
                language={language}
                academicYear={detail.provenance.academicYear}
              />
              {detail.provenance.hasCdsData && (
                <span
                  title={getCdsAuthorityTooltip(language, cdsYear)}
                  className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700"
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  {formatCdsSourceLabel(language, cdsYear, true)}
                </span>
              )}
            </div>

            <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">
              {primaryName}
            </h1>
            {language !== 'en' && detail.nameZh && (
              <p className="text-sm font-medium text-slate-500">{detail.nameEn}</p>
            )}

            {locationText && (
              <p className="flex items-center gap-1.5 text-sm text-slate-600">
                <MapPin className="h-4 w-4 text-slate-400" />
                <span>
                  {locationText}, {detail.countryCode}
                </span>
              </p>
            )}
          </div>

          <div className="flex flex-col items-stretch gap-2.5 sm:items-end">
            <button
              type="button"
              onClick={() => toggleShortlist(detail)}
              className={`inline-flex items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold shadow-xs transition-colors cursor-pointer ${
                shortlistedItem
                  ? 'border border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100'
                  : 'bg-slate-900 text-white hover:bg-slate-800'
              }`}
            >
              {shortlistedItem ? (
                <>
                  <BookmarkCheck className="h-4 w-4" />
                  <span>{t('已在选校单中', 'In Shortlist')}</span>
                </>
              ) : (
                <>
                  <Bookmark className="h-4 w-4" />
                  <span>{t('+ 加入选校单', '+ Add to Shortlist')}</span>
                </>
              )}
            </button>

            {shortlistedItem && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-slate-500">{t('手动分档：', 'Tier override:')}</span>
                <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
                  {MANUAL_TIER_OPTIONS.map((opt) => (
                    <button
                      key={opt.labelEn}
                      type="button"
                      onClick={() => setManualTier(detail.universityId, opt.value)}
                      className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                        manualTier === opt.value
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-600 hover:bg-white'
                      }`}
                    >
                      {t(opt.labelZh, opt.labelEn)}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      <BackgroundBar language={language} />

      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-bold text-slate-900">
            {t('实时分档与预算匹配评估', 'Live Tier & Budget Fit Assessment')}
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            {(hasScores || manualTier !== null) && (
              <span
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-bold ${TIER_META[effectiveTier].badgeClass}`}
              >
                {getTierLabel(effectiveTier, language)}
                {manualTier !== null && ` (${t('手动调整', 'Manual')})`}
              </span>
            )}
            <span
              className={`inline-flex items-center rounded-lg border px-2.5 py-1 text-xs font-semibold ${BUDGET_META[budgetAssessment.fit].badgeClass}`}
            >
              {budgetLabel}
            </span>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-4">
            <div className="text-xs font-bold uppercase tracking-wide text-slate-500">
              {t('学术匹配依据', 'Academic Tier Basis')}
            </div>
            <p className="mt-1.5 text-sm font-semibold text-slate-800 tabular-nums">
              {language === 'en'
                ? tierAssessment.rawSummaryEn
                : localizeZhText(language, tierAssessment.rawSummaryZh)}
            </p>
            <ul className="mt-2 space-y-1 text-xs leading-relaxed text-slate-600">
              {reasons.map((reason, idx) => (
                <li key={idx}>• {reason}</li>
              ))}
            </ul>
            {advisory && (
              <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                <span>{advisory}</span>
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-4">
            <div className="text-xs font-bold uppercase tracking-wide text-slate-500">
              {t('预算匹配说明', 'Budget Assessment')}
            </div>
            <p className="mt-1.5 text-sm font-semibold text-slate-800">
              {hasBudget ? budgetLabel : t('未设置年度预算', 'No annual budget set')}
            </p>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-600">{budgetReason}</p>
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <h2 className="mb-4 flex items-center gap-2 text-base font-bold text-slate-900">
            <GraduationCap className="h-5 w-5 text-blue-600" />
            {t('录取与标化成绩', 'Admissions & Test Scores')}
          </h2>
          <dl className="divide-y divide-slate-100 text-sm">
            <MetricRow
              label={t('官方录取率', 'Acceptance Rate')}
              value={formatAcceptanceRate(detail.admissions.acceptanceRate)}
              missingLabel={missingLabel}
              highlight
            />
            <MetricRow
              label={t('申请人数', 'Applicants')}
              value={formatCount(detail.admissions.applicants)}
              missingLabel={missingLabel}
            />
            <MetricRow
              label={t('录取人数', 'Admitted')}
              value={formatCount(detail.admissions.admitted)}
              missingLabel={missingLabel}
            />
            <MetricRow
              label={t('实际入学人数', 'Enrolled')}
              value={formatCount(detail.admissions.enrolled)}
              missingLabel={missingLabel}
            />
            <MetricRow
              label={t('SAT 总分 25–75%（两科之和）', 'SAT Total 25–75% (Section Sum)')}
              value={formatRange(detail.admissions.satTotal25, detail.admissions.satTotal75)}
              missingLabel={missingLabel}
            />
            <MetricRow
              label={t('SAT 阅读 25–75%', 'SAT Reading 25–75%')}
              value={formatRange(detail.admissions.satReading25, detail.admissions.satReading75)}
              missingLabel={missingLabel}
            />
            <MetricRow
              label={t('SAT 数学 25–75%', 'SAT Math 25–75%')}
              value={formatRange(detail.admissions.satMath25, detail.admissions.satMath75)}
              missingLabel={missingLabel}
            />
            <MetricRow
              label={t('ACT 综合 25–75%', 'ACT Composite 25–75%')}
              value={formatRange(detail.admissions.actComposite25, detail.admissions.actComposite75)}
              missingLabel={missingLabel}
            />
          </dl>
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <h2 className="mb-4 flex items-center gap-2 text-base font-bold text-slate-900">
            <DollarSign className="h-5 w-5 text-emerald-600" />
            {t('年度费用构成（美元）', 'Annual Cost Breakdown (USD)')}
          </h2>
          <dl className="divide-y divide-slate-100 text-sm">
            <MetricRow
              label={t('预估州外年度总费用 (COA)', 'Est. Out-of-State COA')}
              value={formatUsd(detail.cost.estimatedOutOfStateCoa)}
              missingLabel={missingLabel}
              highlight
            />
            <MetricRow
              label={t('州外 / 国际生学费与杂费', 'Out-of-State Tuition & Fees')}
              value={formatUsd(detail.cost.tuitionOutOfState)}
              missingLabel={missingLabel}
            />
            <MetricRow
              label={t('州内学费与杂费', 'In-State Tuition & Fees')}
              value={formatUsd(detail.cost.tuitionInState)}
              missingLabel={missingLabel}
            />
            <MetricRow
              label={t('校内食宿费用', 'On-Campus Room & Board')}
              value={formatUsd(detail.cost.roomAndBoard)}
              missingLabel={missingLabel}
            />
            <MetricRow
              label={t('书本与日常杂费', 'Other Expenses')}
              value={formatUsd(detail.cost.otherExpenses)}
              missingLabel={missingLabel}
            />
          </dl>
          <p className="mt-3 text-[11px] leading-relaxed text-slate-400">
            {t(
              '预估总费用仅在美国教育部官方高校库（IPEDS）同时报送学费与食宿时计算；未报送食宿的院校诚实留空，不做猜测估算。',
              'Estimated COA is calculated only when the U.S. Dept. of Education official dataset (IPEDS) reports both tuition and room & board.'
            )}
          </p>
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <h2 className="mb-4 flex items-center gap-2 text-base font-bold text-slate-900">
            <TrendingUp className="h-5 w-5 text-indigo-600" />
            {t('培养成果与学校规模', 'Outcomes & Scale')}
          </h2>
          <dl className="divide-y divide-slate-100 text-sm">
            <MetricRow
              label={t('6 年毕业率', '6-Year Graduation Rate')}
              value={formatPercent(detail.outcomes.gradRate6yr)}
              missingLabel={missingLabel}
              highlight
            />
            <MetricRow
              label={t('大一升大二留存率', '1st-Year Retention Rate')}
              value={formatPercent(detail.outcomes.retentionRate)}
              missingLabel={missingLabel}
            />
            <MetricRow
              label={t('本科在校总人数', 'Undergraduate Enrollment')}
              value={formatCount(detail.outcomes.undergradEnrollment)}
              missingLabel={missingLabel}
            />
            <MetricRow
              label={t('开设本科专业方向数', 'Bachelor Programs Reported')}
              value={formatCount(detail.academics.bachelorMajorCount)}
              missingLabel={missingLabel}
            />
          </dl>
        </section>
      </div>

      {(rankingLineages.length > 0 || princetonReviewBadges.length > 0) && (
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
                <Award className="h-5 w-5 text-amber-600" />
                {t('多维榜单与声誉矩阵', 'Multi-Source Rankings Matrix')}
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                {t(
                  '各权威榜单独立展示方法论与核验编号，不做跨榜单平均名次计算',
                  'Authoritative institution rankings displayed independently with methodology context and audit IDs'
                )}
              </p>
            </div>
          </div>

          {detailDivergences.length > 0 && (
            <RankingDivergenceCallout divergences={detailDivergences} language={language} />
          )}

          {rankingLineages.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs sm:text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                    <th className="py-2.5 pr-4">{t('权威榜单来源', 'Ranking Source')}</th>
                    <th className="py-2.5 pr-4">{t('排名 / 评级', 'Rank / Grade')}</th>
                    <th className="py-2.5 pr-4">{t('年份与类别', 'Year & Category')}</th>
                    <th className="py-2.5 pr-4">{t('评估侧重点', 'Methodology Focus')}</th>
                    <th className="py-2.5 text-right">{t('核验编号', 'Audit ID')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rankingLineages.map((snap, idx) => {
                    const meta = RANKING_SOURCE_META[snap.source];
                    return (
                      <tr key={`${snap.source}-${snap.category}-${snap.year}-${idx}`} className="hover:bg-slate-50/70">
                        <td className="py-2.5 pr-4 font-semibold text-slate-900">
                          {language === 'en' ? meta.labelEn : localizeZhText(language, meta.labelZh)}
                        </td>
                        <td className="py-2.5 pr-4 font-mono font-bold text-slate-900 tabular-nums">
                          {formatRankDisplay(snap, language)}
                        </td>
                        <td className="py-2.5 pr-4 text-xs text-slate-600 tabular-nums">
                          {snap.year} ·{' '}
                          {snap.source === 'PRINCETON_REVIEW'
                            ? language === 'en'
                              ? snap.category
                              : localizeZhText(
                                  language,
                                  getPrincetonTopicLabel(snap.category, snap.category, language)
                                )
                            : snap.category}
                        </td>
                        <td className="py-2.5 pr-4 text-xs text-slate-600 max-w-md">
                          {language === 'en'
                            ? meta.methodologySummaryEn
                            : localizeZhText(language, meta.methodologySummaryZh)}
                        </td>
                        <td className="py-2.5 text-right font-mono text-[11px] text-slate-400">
                          {snap.verificationId ?? '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {princetonReviewBadges.length > 0 && (
            <div className="border-t border-slate-100 pt-3">
              <div className="mb-2 text-xs font-semibold text-slate-600">
                {t('普林斯顿评论 Top-20 校园体验特色榜', 'The Princeton Review Top-20 Topical Lists')}
              </div>
              <div className="flex flex-wrap gap-2">
                {princetonReviewBadges.map((b) => (
                  <RankingBadge
                    key={`${b.listKey}-${b.year}`}
                    source="PRINCETON_REVIEW"
                    snapshot={{ rankInteger: b.rank }}
                    year={b.year}
                    category={
                      language === 'en'
                        ? b.listLabelEn
                        : localizeZhText(
                            language,
                            getPrincetonTopicLabel(b.listKey, b.listLabelEn, language)
                          )
                    }
                    verificationId={b.verificationId}
                    language={language}
                  />
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {majorRankings.length > 0 && (
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
          <div>
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
              <GraduationCap className="h-5 w-5 text-indigo-600" />
              {t('专业与学科排名', 'Subject & Major Rankings')}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              {t(
                '明确区分本科专业评价、全球综合学科与院系顶会科研产出口径',
                'Explicitly distinguishes undergraduate program peer ratings, global subject scores, and faculty research output'
              )}
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                  <th className="py-2.5 pr-4">{t('榜单来源', 'Source')}</th>
                  <th className="py-2.5 pr-4">{t('学科 / 方向', 'Subject / Area')}</th>
                  <th className="py-2.5 pr-4">{t('口径范围', 'Degree Scope')}</th>
                  <th className="py-2.5 pr-4">{t('名次', 'Rank')}</th>
                  <th className="py-2.5 pr-4">{t('年份', 'Year')}</th>
                  <th className="py-2.5 text-right">{t('核验编号', 'Audit ID')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {majorRankings.map((mr, idx) => {
                  const meta = SUBJECT_RANKING_SOURCE_META[mr.source];
                  return (
                    <tr
                      key={`${mr.source}-${mr.category}-${mr.sourceSubjectName}-${mr.year}-${idx}`}
                      className="hover:bg-slate-50/70"
                    >
                      <td className="py-2.5 pr-4 font-semibold text-slate-900">
                        {language === 'en'
                          ? meta.shortLabelEn
                          : localizeZhText(language, meta.shortLabelZh)}
                      </td>
                      <td className="py-2.5 pr-4 text-slate-800">
                        {mr.sourceSubjectName}
                        {mr.category && mr.category !== 'OVERALL' && (
                          <span className="ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-500">
                            {mr.category}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 pr-4">
                        <span className="inline-flex rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700">
                          {formatDegreeScopeLabel(mr.degreeScope, language)}
                        </span>
                      </td>
                      <td className="py-2.5 pr-4 font-mono font-bold text-slate-900 tabular-nums">
                        {formatRankDisplay(mr, language)}
                        {mr.totalRanked != null && (
                          <span className="ml-1 text-[10px] font-normal text-slate-400">
                            / {mr.totalRanked}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 pr-4 font-mono text-xs text-slate-600 tabular-nums">
                        {mr.year}
                      </td>
                      <td className="py-2.5 text-right font-mono text-[11px] text-slate-400">
                        {mr.verificationId}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {detail.cdsHighlights.length > 0 && (
        <section className="rounded-2xl border border-indigo-200/80 bg-white p-6 shadow-xs">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
              <ShieldCheck className="h-5 w-5 text-indigo-600" />
              {t('高校官方招生年报（CDS）补充指标', 'Official College Report (CDS) Highlights')}
            </h2>
            <span
              title={getCdsAuthorityTooltip(language, detail.cdsHighlights[0]?.academicYear ?? null)}
              className="rounded-lg bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-700"
            >
              {formatCdsSourceLabel(language, detail.cdsHighlights[0]?.academicYear ?? null, true)}
            </span>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {detail.cdsHighlights.map((item) => (
              <div
                key={item.path}
                className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-4 py-3"
              >
                <div className="text-xs font-medium text-slate-500">
                  {language === 'en' ? item.labelEn : localizeZhText(language, item.labelZh)}
                </div>
                <div className="mt-1 text-base font-bold text-slate-900 tabular-nums">
                  {item.value}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
        <div className="mb-4 flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-bold text-slate-900">
                {t('本科专业设置与年度授予人数', 'Bachelor Programs & Annual Completions')}
              </h2>
              {detail.provenance.programAcademicYear && (
                <span
                  title={getOfficialDataAuthorityDetails(language, detail.provenance.programAcademicYear).tooltip}
                  className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-700"
                >
                  <Database className="h-3 w-3" />
                  {formatOfficialDataSource(language, detail.provenance.programAcademicYear, 'compact')}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              {t(
                `共收录 ${detail.programs.length} 个美国教育部标准本科专业（CIP 专业分类），按最近一年毕业人数降序排列`,
                `${detail.programs.length} U.S. Dept. of Education standard bachelor programs (CIP taxonomy), sorted by annual completions`
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={programSearch}
                onChange={(e) => {
                  setProgramSearch(e.target.value);
                  setShowAllPrograms(false);
                }}
                placeholder={t('筛选专业名称或 CIP...', 'Filter by program or CIP...')}
                className="w-56 rounded-xl border border-slate-200 bg-slate-50/80 py-1.5 pl-8 pr-3 text-xs text-slate-800 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
              />
            </div>

            {programFamilies.length > 1 && (
              <select
                value={selectedFamily}
                onChange={(e) => {
                  setSelectedFamily(e.target.value);
                  setShowAllPrograms(false);
                }}
                aria-label={t('按专业大类筛选', 'Filter by CIP family')}
                className="rounded-xl border border-slate-200 bg-slate-50/80 px-2.5 py-1.5 text-xs text-slate-700 focus:border-blue-500 focus:bg-white focus:outline-none"
              >
                <option value="">{t('全部大类', 'All Families')}</option>
                {programFamilies.map((fam) => (
                  <option key={fam.code} value={fam.code}>
                    {fam.code} · {language === 'en' ? fam.nameEn : localizeZhText(language, fam.nameZh)} ({fam.count})
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>

        {filteredPrograms.length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-500">
            {detail.programs.length === 0
              ? t(
                  `该校在${programCompactSourceLabel}中暂未报送本科专业明细。`,
                  `No bachelor program records reported in ${programCompactSourceLabel}.`
                )
              : t('没有匹配的本科专业。', 'No programs match your filter.')}
          </p>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                    <th className="py-2.5 pr-4">{t('本科专业名称', 'Bachelor Program')}</th>
                    <th className="py-2.5 pr-4">{t('所属专业大类', 'Major Family')}</th>
                    <th className="py-2.5 text-right">{t('年度授予人数', 'Completions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visiblePrograms.map((prog) => {
                    const formatted = formatProgramDisplayName(prog, language);
                    const primary = localizeZhText(language, formatted.primary);
                    const familyLabel =
                      language === 'en'
                        ? prog.familyNameEn
                        : localizeZhText(language, prog.familyNameZh);
                    const rawSecondary = formatted.secondary
                      ? localizeZhText(language, formatted.secondary)
                      : null;
                    const secondary =
                      rawSecondary && rawSecondary !== familyLabel ? rawSecondary : null;

                    return (
                      <tr key={`${prog.cipCode}-${prog.displayTitle}`} className="hover:bg-slate-50/70">
                        <td className="py-2.5 pr-4">
                          <div className="font-medium text-slate-900">{primary}</div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                            {secondary && (
                              <span className="text-xs text-slate-500">{secondary}</span>
                            )}
                            <span className="inline-flex items-center rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] text-slate-500 tabular-nums">
                              CIP {prog.cipCode}
                            </span>
                          </div>
                        </td>
                        <td className="py-2.5 pr-4 text-xs text-slate-600">
                          {familyLabel}
                        </td>
                        <td className="py-2.5 text-right font-mono text-xs font-semibold text-slate-800 tabular-nums">
                          {prog.completionsTotal != null ? formatCount(prog.completionsTotal) : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {filteredPrograms.length > 40 && !showAllPrograms && (
              <div className="mt-4 text-center">
                <button
                  type="button"
                  onClick={() => setShowAllPrograms(true)}
                  className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  {t(
                    `展开全部 ${filteredPrograms.length} 个本科专业`,
                    `Show all ${filteredPrograms.length} bachelor programs`
                  )}
                </button>
              </div>
            )}
          </>
        )}
      </section>

      <section className="rounded-2xl border border-slate-200 bg-slate-50/80 p-5 text-xs text-slate-600">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-semibold text-slate-700">
            <Database className="h-4 w-4 text-slate-400" />
            <span>
              {t('站内权威数据溯源记录', 'In-Platform Data Provenance')} · {profileFullSourceLabel}
            </span>
          </div>
          <span className="font-mono text-[11px] text-slate-500">
            Release: {detail.provenance.releaseKey}
            {detail.provenance.programReleaseKey &&
            detail.provenance.programReleaseKey !== detail.provenance.releaseKey
              ? ` · Programs: ${detail.provenance.programReleaseKey}`
              : ''}
            {detail.unitId ? ` · UNITID ${detail.unitId}` : ''}
          </span>
        </div>
        {Object.keys(detail.provenance.verificationIds).length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2 font-mono text-[11px]">
            {Object.entries(detail.provenance.verificationIds).map(([field, auditId]) => (
              <span
                key={field}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-slate-600"
              >
                {field}: {auditId}
              </span>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function MetricRow({
  label,
  value,
  missingLabel,
  highlight = false,
}: {
  label: string;
  value: string | null;
  missingLabel: string;
  highlight?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-2.5">
      <dt className="text-xs text-slate-600">{label}</dt>
      <dd
        className={`text-right font-mono tabular-nums ${
          value
            ? highlight
              ? 'text-base font-bold text-slate-900'
              : 'text-sm font-semibold text-slate-800'
            : 'font-sans text-xs font-normal text-slate-400'
        }`}
      >
        {value ?? missingLabel}
      </dd>
    </div>
  );
}
