/**
 * @intent: Multi-tier pricing, Admissions Season Pass checkout, past-due recovery banner, and post-checkout callback views (PRD-507).
 */
import { useState, useEffect, useCallback } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertTriangle, Check, CheckCircle2, CreditCard, Loader2, Sparkles, XCircle } from 'lucide-react';
import { localize } from '../utils/exploreDisplay';
import { assertSafeUrl } from '../utils/safeUrl';

type Language = 'zh' | 'zht' | 'en';
type PaidPlanId = 'pro_monthly' | 'pro_season_pass' | 'counselor_monthly';

interface SubscriptionStatusResponse {
  status: string;
  planType: string | null;
  provider?: string | null;
  billingMode?: string | null;
  currentPeriodEnd?: string | null;
  cancelAtPeriodEnd?: boolean;
  role?: string;
}

interface SubscriptionPageProps {
  language?: Language;
  view?: 'pricing' | 'success' | 'cancel';
}

interface PlanCard {
  id: 'free' | PaidPlanId;
  nameZh: string;
  nameEn: string;
  badgeZh?: string;
  badgeEn?: string;
  price: string;
  periodZh: string;
  periodEn: string;
  sublabelZh: string;
  sublabelEn: string;
  featuresZh: string[];
  featuresEn: string[];
  ctaZh: string | null;
  ctaEn: string | null;
  highlight?: boolean;
}

const PLANS: PlanCard[] = [
  {
    id: 'free',
    nameZh: '免费版',
    nameEn: 'Free',
    price: '$0',
    periodZh: '永久免费',
    periodEn: 'forever',
    sublabelZh: '零门槛探索美本院校与专业数据',
    sublabelEn: 'Explore US colleges & major outcomes',
    featuresZh: ['公开院校数据表与对话选校', '1 个学生工作台与 1 次选校对比', '基础录取率与费用参考'],
    featuresEn: ['Public schools explorer & discovery', '1 student workspace & 1 comparison', 'Baseline admissions & cost data'],
    ctaZh: null,
    ctaEn: null,
  },
  {
    id: 'pro_monthly',
    nameZh: 'Pro 月付版',
    nameEn: 'Pro Monthly',
    price: '$19',
    periodZh: '/月',
    periodEn: '/month',
    sublabelZh: '按月订阅，随时可在账单门户取消',
    sublabelEn: 'Recurring monthly, cancel anytime',
    featuresZh: ['无限选校对比与个人背景匹配', '完整财务资助与 ROI 深度数据', '品牌化 PDF 选校报告导出', '随时升级或取消订阅'],
    featuresEn: ['Unlimited comparisons & fit matching', 'Full financial aid & ROI datasets', 'Branded PDF shortlist reports', 'Upgrade or cancel anytime'],
    ctaZh: '订阅 Pro 月付',
    ctaEn: 'Subscribe Monthly',
  },
  {
    id: 'pro_season_pass',
    nameZh: '申请季通行证',
    nameEn: 'Admissions Season Pass',
    badgeZh: '家庭推荐 · 不自动续费',
    badgeEn: 'Best for Families · One-Time',
    price: '$79',
    periodZh: '一次性 / 6个月',
    periodEn: 'one-time / 6 months',
    sublabelZh: '覆盖完整申请季，180 天后自动到期不续费',
    sublabelEn: 'Full 180-day Pro access, non-renewing',
    featuresZh: ['包含全部 Pro 月付版权益', '一次性买断，无自动扣费担忧', '覆盖选校、早申到常规轮完整周期', '支持多种本地与国际支付方式'],
    featuresEn: ['Everything in Pro Monthly', 'Single payment, never auto-renews', 'Covers ED/EA through RD cycle', 'Flexible global & local checkout'],
    ctaZh: '购买申请季通行证',
    ctaEn: 'Get Season Pass',
    highlight: true,
  },
  {
    id: 'counselor_monthly',
    nameZh: '顾问专业版',
    nameEn: 'Counselor',
    price: '$49',
    periodZh: '/月',
    periodEn: '/month',
    sublabelZh: '面向独立升学顾问与小型工作室',
    sublabelEn: 'For independent counselors & teams',
    featuresZh: ['最多管理 50 名学生档案与工作台', '定制品牌选校报告与分享链接', '顾问 CRM 协作笔记与进度看板', '优先数据更新与邮件支持'],
    featuresEn: ['Manage up to 50 student workspaces', 'White-label reports & share links', 'Counselor CRM notes & dashboard', 'Priority support & data updates'],
    ctaZh: '升级顾问版',
    ctaEn: 'Upgrade to Counselor',
  },
];

function isMatchingPlan(currentPlanType: string | null, cardId: PlanCard['id']): boolean {
  if (!currentPlanType) return false;
  if (currentPlanType === cardId) return true;
  if (currentPlanType === 'pro' && cardId === 'pro_monthly') return true;
  if (currentPlanType === 'counselor' && cardId === 'counselor_monthly') return true;
  return false;
}

export default function SubscriptionPage({ language = 'zh', view = 'pricing' }: SubscriptionPageProps) {
  const navigate = useNavigate();
  const t = useCallback((zh: string, en: string) => localize(language, zh, en), [language]);

  const [status, setStatus] = useState<SubscriptionStatusResponse>({ status: 'none', planType: null });
  const [loading, setLoading] = useState(true);
  const [pollingAttempts, setPollingAttempts] = useState(0);
  const [checkoutLoading, setCheckoutLoading] = useState<PaidPlanId | null>(null);
  const [manageLoading, setManageLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const fetchStatus = useCallback(async (): Promise<SubscriptionStatusResponse | null> => {
    try {
      const res = await fetch('/api/subscription/status', { credentials: 'include' });
      if (!res.ok) return null;
      const data = (await res.json()) as SubscriptionStatusResponse;
      setStatus(data);
      return data;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    let active = true;
    const timers: number[] = [];

    const run = async () => {
      const initial = await fetchStatus();
      if (!active) return;
      setLoading(false);

      if (view === 'success' && initial?.status !== 'active') {
        let attempts = 0;
        const poll = async () => {
          if (!active || attempts >= 5) return;
          attempts += 1;
          setPollingAttempts(attempts);
          const next = await fetchStatus();
          if (active && next?.status !== 'active' && attempts < 5) {
            timers.push(window.setTimeout(poll, 2000));
          }
        };
        timers.push(window.setTimeout(poll, 1500));
      }
    };

    run();
    return () => {
      active = false;
      timers.forEach((id) => window.clearTimeout(id));
    };
  }, [fetchStatus, view]);

  const handleCheckout = async (planType: PaidPlanId) => {
    setErrorMessage(null);
    setCheckoutLoading(planType);
    try {
      const res = await fetch('/api/subscription/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ planType }),
      });
      if (res.status === 401) {
        navigate('/login');
        return;
      }
      const data = (await res.json()) as { checkoutUrl?: string; error?: string };
      const safeCheckoutUrl = assertSafeUrl(data.checkoutUrl);
      if (!res.ok || !safeCheckoutUrl) {
        setErrorMessage(
          t('支付通道暂未就绪，请稍后再试或联系支持邮箱。', 'Checkout is currently unavailable. Please try again or contact support.'),
        );
        setCheckoutLoading(null);
        return;
      }
      window.location.href = safeCheckoutUrl;
    } catch {
      setErrorMessage(t('网络请求失败，请检查网络连接后重试。', 'Network error while starting checkout. Please try again.'));
      setCheckoutLoading(null);
    }
  };

  const handleManage = async () => {
    setErrorMessage(null);
    setManageLoading(true);
    try {
      const res = await fetch('/api/subscription/manage', {
        method: 'POST',
        credentials: 'include',
      });
      const data = (await res.json()) as { manageUrl?: string };
      const safeManageUrl = assertSafeUrl(data.manageUrl);
      if (res.ok && safeManageUrl) {
        window.location.href = safeManageUrl;
        return;
      }
      setErrorMessage(t('无法打开账单管理门户，请稍后再试。', 'Unable to open billing portal. Please try again later.'));
    } catch {
      setErrorMessage(t('无法连接到账单服务。', 'Unable to connect to billing service.'));
    } finally {
      setManageLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
      </div>
    );
  }

  if (view === 'success') {
    const isActive = status.status === 'active';
    const isPolling = !isActive && pollingAttempts < 5;

    return (
      <div className="max-w-xl mx-auto px-4 py-16">
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-8 text-center">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600">
            {isPolling ? <Loader2 className="w-7 h-7 animate-spin" /> : <CheckCircle2 className="w-7 h-7" />}
          </div>
          <h1 className="text-2xl font-extrabold text-slate-900">
            {isActive
              ? t('支付成功，权益已激活', 'Payment Confirmed — Plan Active')
              : t('支付已收到，正在同步账户权益', 'Payment Received — Activating Account')}
          </h1>
          <p className="mt-3 text-sm text-slate-600 leading-relaxed">
            {isActive
              ? t(
                  '感谢选择 CollegeFlow！您的完整选校工作台、财务资助数据与报告功能现已解锁。',
                  'Thank you for choosing CollegeFlow. Your upgraded workspace, financial aid datasets, and PDF reports are ready.',
                )
              : t(
                  '我们正在等待支付服务商回传最终确认，通常只需几秒钟。若页面未自动更新，请稍后刷新。',
                  'We are waiting for final webhook confirmation from the payment provider. This usually takes a few seconds.',
                )}
          </p>
          {status.currentPeriodEnd && (
            <p className="mt-3 text-xs text-slate-500">
              {t('当前有效期至：', 'Valid through: ')}{' '}
              {new Date(status.currentPeriodEnd).toLocaleDateString()}
            </p>
          )}
          <div className="mt-8 flex flex-col sm:flex-row items-center justify-center gap-3">
            <Link
              to="/explore"
              className="w-full sm:w-auto px-6 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold transition-colors"
            >
              {t('前往选校工作台', 'Open Explorer')}
            </Link>
            <Link
              to="/subscription"
              className="w-full sm:w-auto px-6 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-sm font-semibold transition-colors"
            >
              {t('查看订阅详情', 'View Plan Details')}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (view === 'cancel') {
    return (
      <div className="max-w-xl mx-auto px-4 py-16">
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-8 text-center">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-100 text-slate-500">
            <XCircle className="w-7 h-7" />
          </div>
          <h1 className="text-2xl font-extrabold text-slate-900">
            {t('结账已取消', 'Checkout Canceled')}
          </h1>
          <p className="mt-3 text-sm text-slate-600 leading-relaxed">
            {t(
              '您未完成本次支付，账户不会产生任何扣费。您可以随时返回方案页重新选择。',
              'No charge was made to your payment method. You can return to the pricing page whenever you are ready.',
            )}
          </p>
          <div className="mt-8 flex flex-col sm:flex-row items-center justify-center gap-3">
            <Link
              to="/subscription"
              className="w-full sm:w-auto px-6 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold transition-colors"
            >
              {t('返回方案与定价', 'Back to Pricing')}
            </Link>
            <Link
              to="/explore"
              className="w-full sm:w-auto px-6 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-sm font-semibold transition-colors"
            >
              {t('继续免费探索', 'Continue Exploring')}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
      <div className="text-center max-w-2xl mx-auto mb-10">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 border border-blue-100 px-3 py-1 text-xs font-semibold text-blue-700 mb-3">
          <Sparkles className="w-3.5 h-3.5" />
          {t('透明定价 · 无隐藏费用', 'Transparent Pricing · No Hidden Fees')}
        </span>
        <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900">
          {t('选择适合您申请节奏的方案', 'Choose the Plan for Your Admissions Cycle')}
        </h1>
        <p className="mt-3 text-sm sm:text-base text-slate-600">
          {t(
            '支持灵活月付、申请季一次性买断（不自动续费）以及顾问团队方案。',
            'Start free, subscribe monthly, or unlock 6 months of Pro access with a single non-renewing Season Pass.',
          )}
        </p>
      </div>

      {status.status === 'past_due' && (
        <div className="mb-8 rounded-2xl border border-amber-300 bg-amber-50 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-bold text-amber-900">
                {t('订阅续费扣款失败，请更新支付方式', 'Payment Past Due — Action Required')}
              </h2>
              <p className="text-xs sm:text-sm text-amber-800 mt-0.5">
                {t(
                  '为避免您的 Pro/顾问权益中断，请点击右侧按钮前往安全账单门户更新银行卡或支付方式。',
                  'Your recent renewal payment failed. Update your payment method to avoid interruption to your workspace.',
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleManage}
            disabled={manageLoading}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-50 px-4 py-2.5 text-xs sm:text-sm font-bold text-white shrink-0 cursor-pointer transition-colors"
          >
            {manageLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <CreditCard className="w-4 h-4" />}
            {t('更新支付方式', 'Update Payment Method')}
          </button>
        </div>
      )}

      {errorMessage && (
        <div className="mb-6 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {errorMessage}
        </div>
      )}

      {status.status !== 'none' && (
        <div className="mb-8 rounded-2xl border border-slate-200 bg-white px-5 py-4 flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm text-slate-600">
            {t('当前方案：', 'Current plan: ')}{' '}
            <span className="font-bold text-slate-900">{status.planType || status.role || status.status}</span>
            <span className="ml-2 inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700 capitalize">
              {status.status}
            </span>
            {status.currentPeriodEnd && (
              <span className="ml-3 text-xs text-slate-500">
                {t('有效期至', 'Valid until')} {new Date(status.currentPeriodEnd).toLocaleDateString()}
              </span>
            )}
          </div>
          {status.billingMode !== 'one_time' && (
            <button
              type="button"
              onClick={handleManage}
              disabled={manageLoading}
              className="rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 px-4 py-2 text-xs font-bold text-slate-700 cursor-pointer transition-colors"
            >
              {manageLoading ? <Loader2 className="w-4 h-4 animate-spin inline" /> : t('管理账单与发票', 'Manage Billing')}
            </button>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
        {PLANS.map((plan) => {
          const isCurrent = isMatchingPlan(status.planType, plan.id) && status.status === 'active';
          const features = language === 'en' ? plan.featuresEn : plan.featuresZh;

          return (
            <div
              key={plan.id}
              className={`relative flex flex-col justify-between bg-white rounded-2xl border p-6 transition-shadow ${
                plan.highlight
                  ? 'border-blue-500 ring-2 ring-blue-100 shadow-md'
                  : isCurrent
                    ? 'border-emerald-500 ring-2 ring-emerald-100'
                    : 'border-slate-200 shadow-xs'
              }`}
            >
              <div>
                {plan.badgeEn && (
                  <span className="inline-block mb-3 rounded-full bg-blue-600 px-2.5 py-0.5 text-[11px] font-bold text-white">
                    {t(plan.badgeZh || '', plan.badgeEn)}
                  </span>
                )}
                <h2 className="text-lg font-extrabold text-slate-900">{t(plan.nameZh, plan.nameEn)}</h2>
                <p className="mt-1 text-xs text-slate-500 min-h-[2rem]">{t(plan.sublabelZh, plan.sublabelEn)}</p>
                <div className="mt-4 mb-5 flex items-baseline gap-1">
                  <span className="text-3xl font-black text-slate-900">{plan.price}</span>
                  <span className="text-xs font-medium text-slate-500">{t(plan.periodZh, plan.periodEn)}</span>
                </div>
                <ul className="space-y-2.5 mb-6">
                  {features.map((feature, idx) => (
                    <li key={idx} className="flex items-start gap-2 text-xs sm:text-sm text-slate-600">
                      <Check className="w-4 h-4 text-emerald-600 mt-0.5 shrink-0" />
                      <span>{feature}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div>
                {plan.id === 'free' ? (
                  <div className="w-full py-2.5 rounded-xl bg-slate-100 text-slate-500 text-center text-xs font-semibold">
                    {status.status === 'none' ? t('当前默认方案', 'Included Free') : t('免费基础版', 'Free Tier')}
                  </div>
                ) : isCurrent ? (
                  <button
                    type="button"
                    onClick={handleManage}
                    disabled={manageLoading || plan.id === 'pro_season_pass'}
                    className="w-full py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-sm font-bold cursor-pointer disabled:cursor-default"
                  >
                    {plan.id === 'pro_season_pass'
                      ? t('通行证生效中', 'Pass Active')
                      : t('当前方案 · 管理订阅', 'Current Plan · Manage')}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleCheckout(plan.id as PaidPlanId)}
                    disabled={checkoutLoading !== null}
                    className={`w-full py-2.5 rounded-xl text-sm font-bold transition-colors cursor-pointer disabled:opacity-50 ${
                      plan.highlight
                        ? 'bg-blue-600 hover:bg-blue-700 text-white'
                        : 'bg-slate-900 hover:bg-slate-800 text-white'
                    }`}
                  >
                    {checkoutLoading === plan.id ? (
                      <Loader2 className="w-4 h-4 animate-spin inline" />
                    ) : (
                      t(plan.ctaZh || '', plan.ctaEn || '')
                    )}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <div className="mt-10 rounded-2xl border border-slate-200 bg-white/80 p-5 text-xs text-slate-500 leading-relaxed">
        <p>
          {t(
            '计费说明：所有价格均以美元 (USD) 标示，结账时可能根据您所在地区的税法计算并加收适用税费（VAT/销售税）。月付方案将按月自动续费，您可随时在账单门户一键取消；申请季通行证为一次性买断服务，6 个月（180 天）后自动到期，不会自动扣款。',
            'Billing Disclosure: All prices are listed in USD. Applicable sales tax or VAT may be calculated at checkout based on your billing jurisdiction. Monthly plans renew automatically until canceled in the billing portal. The Admissions Season Pass is a one-time purchase valid for 180 days and never auto-renews.',
          )}
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-4 font-semibold text-slate-600">
          <Link to="/terms" className="hover:text-blue-600 underline underline-offset-2">
            {t('服务条款', 'Terms of Service')}
          </Link>
          <Link to="/privacy" className="hover:text-blue-600 underline underline-offset-2">
            {t('隐私政策', 'Privacy Policy')}
          </Link>
          <Link to="/refund" className="hover:text-blue-600 underline underline-offset-2">
            {t('退款与取消政策', 'Refund & Cancellation Policy')}
          </Link>
        </div>
      </div>
    </div>
  );
}
