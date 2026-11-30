/**
 * @intent: Public bilingual legal compliance pages (/terms, /privacy, /refund) for payment processor underwriting (PRD-507).
 */
import { Link } from 'react-router-dom';
import { FileText, ShieldCheck, RotateCcw } from 'lucide-react';
import { localize } from '../utils/exploreDisplay';

type Language = 'zh' | 'zht' | 'en';
type LegalDoc = 'terms' | 'privacy' | 'refund';

interface LegalPageProps {
  doc: LegalDoc;
  language?: Language;
}

interface LegalSection {
  headingZh: string;
  headingEn: string;
  bodyZh: string;
  bodyEn: string;
}

const DOC_META: Record<
  LegalDoc,
  {
    titleZh: string;
    titleEn: string;
    subtitleZh: string;
    subtitleEn: string;
    sections: LegalSection[];
  }
> = {
  terms: {
    titleZh: '服务条款',
    titleEn: 'Terms of Service',
    subtitleZh: '生效日期：2026 年 11 月 · 适用于 CollegeFlow 网站与所有订阅服务',
    subtitleEn: 'Effective November 2026 · Applies to CollegeFlow web services and paid plans',
    sections: [
      {
        headingZh: '1. 服务范围与定位',
        headingEn: '1. Scope of Service',
        bodyZh:
          'CollegeFlow 是一款面向学生、家庭及升学顾问的大学与专业数据决策工具，整合公开统计数据（如 IPEDS、College Scorecard、Common Data Set 等）并提供选校对比、工作台与报告导出功能。平台数据仅供参考，不构成录取结果保证或法律/财务建议。',
        bodyEn:
          'CollegeFlow provides college and major decision-support software for students, families, and independent counselors, aggregating public higher-education datasets (including IPEDS, College Scorecard, and Common Data Set disclosures) with comparison workspaces and PDF reporting. All analytics are informational and do not guarantee admission outcomes.',
      },
      {
        headingZh: '2. 账户与合规使用',
        headingEn: '2. Accounts & Acceptable Use',
        bodyZh:
          '您需对账户凭据安全负责。禁止使用自动化脚本批量抓取、转售平台数据库或绕过访问频率限制。顾问版账户仅限持有人及其服务学生使用，不得对外共享登录凭据。',
        bodyEn:
          'You are responsible for safeguarding your account credentials. Automated scraping, bulk redistribution of curated datasets, or circumvention of rate limits is strictly prohibited. Counselor workspaces are licensed to the subscribing counselor and their invited students.',
      },
      {
        headingZh: '3. 计费、自动续费与一次性通行证',
        headingEn: '3. Billing, Renewals & Season Pass',
        bodyZh:
          '月付方案（Pro 月付 $19/月、顾问版 $49/月）按自然月自动续费，您可随时通过账单门户取消，取消后当前计费周期内仍保留完整权益。申请季通行证（$79 一次性买断）提供自购买日起 180 天 Pro 权益，到期自动恢复免费版且不自动续费。订单由第三方授权支付服务商（Merchant of Record 或 Stripe）安全处理。',
        bodyEn:
          'Monthly subscriptions (Pro Monthly $19/mo, Counselor $49/mo) renew automatically each billing cycle until canceled through the self-service billing portal; access continues through the end of the paid period. The Admissions Season Pass ($79 one-time) grants 180 days of Pro access and does not auto-renew. Payments are securely processed by our authorized payment partner.',
      },
      {
        headingZh: '4. 联系方式',
        headingEn: '4. Contact Information',
        bodyZh: '如对本条款或服务有疑问，请发送邮件至 support@collegeflow.app，我们将在 2 个工作日内回复。',
        bodyEn: 'For questions regarding these Terms, contact support@collegeflow.app. We respond within 2 business days.',
      },
    ],
  },
  privacy: {
    titleZh: '隐私政策',
    titleEn: 'Privacy Policy',
    subtitleZh: '保护学生升学档案与家庭隐私是 CollegeFlow 的核心承诺',
    subtitleEn: 'Protecting student admissions profiles and family data is core to CollegeFlow',
    sections: [
      {
        headingZh: '1. 我们收集的数据',
        headingEn: '1. Information We Collect',
        bodyZh:
          '我们仅收集提供服务所必需的信息：注册邮箱与姓名、您主动填写的学生学术背景（如 GPA、标化分数、预算区间、专业兴趣与选校清单），以及基本的安全访问日志。',
        bodyEn:
          'We collect only the information required to operate your workspace: account email and name, student admissions profile fields you voluntarily enter (GPA, test scores, budget range, academic interests, and school shortlists), and standard security logs.',
      },
      {
        headingZh: '2. 支付信息处理',
        headingEn: '2. Payment Data Handling',
        bodyZh:
          'CollegeFlow 服务器绝不存储您的完整银行卡号、CVV 或支付密码。所有支付均由符合 PCI-DSS 标准的第三方支付机构（Dodo Payments、Paddle 或 Stripe）加密处理，我们仅保存必要的客户标识与订阅状态以同步账户权益。',
        bodyEn:
          'CollegeFlow never stores full credit card numbers, CVV codes, or payment credentials. All transactions are processed directly by PCI-DSS compliant payment processors (Dodo Payments, Paddle, or Stripe); we store only customer references and subscription status to manage entitlements.',
      },
      {
        headingZh: '3. 学生档案隐私与零出售承诺',
        headingEn: '3. Student Profile Privacy & No Data Sale',
        bodyZh:
          '我们绝不向任何大学招生办、第三方广告商或数据经纪商出售或出租学生个人信息与选校偏好。您生成的公开分享链接仅包含您明确选择导出的院校对比快照。',
        bodyEn:
          'We never sell or rent student profiles, test scores, or college preferences to advertisers, data brokers, or third-party marketers. Public shortlist links contain only the snapshot items you explicitly choose to share.',
      },
      {
        headingZh: '4. 数据访问与删除权',
        headingEn: '4. Data Access & Deletion',
        bodyZh:
          '您可随时在账户设置中修改个人信息，或发送邮件至 support@collegeflow.app 申请完整导出或永久删除您的账户及关联学生档案。',
        bodyEn:
          'You may update your profile in account settings or email support@collegeflow.app at any time to request a copy or permanent deletion of your account and associated workspace data.',
      },
    ],
  },
  refund: {
    titleZh: '退款与取消政策',
    titleEn: 'Refund & Cancellation Policy',
    subtitleZh: '清晰透明的取消流程与退款保障',
    subtitleEn: 'Clear cancellation steps and fair refund coverage',
    sections: [
      {
        headingZh: '1. 随时取消月付订阅',
        headingEn: '1. Cancel Monthly Subscriptions Anytime',
        bodyZh:
          '您可以随时在「订阅与定价」页面点击「管理账单与发票」一键取消 Pro 月付或顾问版订阅。取消立即生效并停止下个周期扣费，您将继续享有当前已付费周期内的全部权益。',
        bodyEn:
          'You can cancel Pro Monthly or Counselor subscriptions at any time via the Billing Portal on the Pricing page. Cancellation stops future renewals immediately while preserving full access through the remainder of your paid billing period.',
      },
      {
        headingZh: '2. 7 天无忧退款保障',
        headingEn: '2. 7-Day Satisfaction Refund Window',
        bodyZh:
          '首次购买月付订阅或申请季通行证（$79）后 7 个自然日内，若您尚未大量导出定制报告或对服务不满意，可发送订单邮箱至 support@collegeflow.app 申请全额退款。',
        bodyEn:
          'Within 7 calendar days of your initial monthly subscription or Admissions Season Pass ($79) purchase, you may request a full refund by emailing support@collegeflow.app from your account email address.',
      },
      {
        headingZh: '3. 重复扣费与异常处理',
        headingEn: '3. Duplicate Charges & Billing Errors',
        bodyZh:
          '如遇网络波动导致的重复扣费或账单异常，一经核实我们将立即全额退还多收款项。退款将原路退回至您的原支付方式，通常在 5–10 个工作日内到账。',
        bodyEn:
          'Verified duplicate charges or billing errors are refunded promptly in full to your original payment method. Depending on your bank or card issuer, refunds typically appear within 5–10 business days.',
      },
      {
        headingZh: '4. 联系退款支持',
        headingEn: '4. How to Request a Refund',
        bodyZh: '请发送邮件至 support@collegeflow.app，附上您的注册邮箱与交易单号，我们将在 2 个工作日内完成处理并回复。',
        bodyEn: 'Email support@collegeflow.app with your account email and order reference. Our team processes refund requests within 2 business days.',
      },
    ],
  },
};

export default function LegalPage({ doc, language = 'zh' }: LegalPageProps) {
  const t = (zh: string, en: string) => localize(language, zh, en);
  const meta = DOC_META[doc];

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
      <div className="mb-6 flex flex-wrap items-center gap-2">
        <Link
          to="/terms"
          className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors ${
            doc === 'terms'
              ? 'bg-blue-600 text-white'
              : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
          }`}
        >
          <FileText className="w-3.5 h-3.5" />
          {t('服务条款', 'Terms of Service')}
        </Link>
        <Link
          to="/privacy"
          className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors ${
            doc === 'privacy'
              ? 'bg-blue-600 text-white'
              : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
          }`}
        >
          <ShieldCheck className="w-3.5 h-3.5" />
          {t('隐私政策', 'Privacy Policy')}
        </Link>
        <Link
          to="/refund"
          className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors ${
            doc === 'refund'
              ? 'bg-blue-600 text-white'
              : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
          }`}
        >
          <RotateCcw className="w-3.5 h-3.5" />
          {t('退款与取消政策', 'Refund Policy')}
        </Link>
        <Link
          to="/subscription"
          className="ml-auto text-xs font-semibold text-blue-600 hover:text-blue-700"
        >
          {t('查看方案与定价 →', 'View Pricing →')}
        </Link>
      </div>

      <article className="bg-white rounded-2xl border border-slate-200 shadow-xs p-6 sm:p-10">
        <header className="border-b border-slate-100 pb-6 mb-6">
          <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900">
            {t(meta.titleZh, meta.titleEn)}
          </h1>
          <p className="mt-2 text-sm text-slate-500">{t(meta.subtitleZh, meta.subtitleEn)}</p>
        </header>

        <div className="space-y-6">
          {meta.sections.map((section, index) => (
            <section key={index}>
              <h2 className="text-base font-bold text-slate-900">
                {t(section.headingZh, section.headingEn)}
              </h2>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                {t(section.bodyZh, section.bodyEn)}
              </p>
            </section>
          ))}
        </div>
      </article>
    </div>
  );
}
