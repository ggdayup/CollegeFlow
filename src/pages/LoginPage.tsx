/**
 * @intent: Locale-aware multi-channel login page supporting Google/Apple/Facebook OAuth, Email OTP, Email+Password, and Phase 2 Phone/WeChat entries.
 * @adr-decision: [ADR-007] Dynamically order auth providers by active locale (`en` vs `zh`/`zht`) and runtime capabilities from `GET /api/auth/providers`.
 */
import { useState, useEffect, FormEvent } from 'react';
import { useNavigate, useSearchParams, Link } from 'react-router-dom';
import {
  Sparkles,
  Mail,
  Lock,
  ArrowRight,
  Eye,
  EyeOff,
  KeyRound,
  Smartphone,
  CheckCircle2,
} from 'lucide-react';
import { localize } from '../utils/exploreDisplay';
import { isSafeRelativeRedirect } from '../utils/safeUrl';
import {
  DEFAULT_AUTH_CAPABILITIES,
  fetchAuthProviders,
  sendEmailOtpCode,
  sendPhoneOtpCode,
  startSocialSignIn,
  verifyEmailOtpSignIn,
  verifyPhoneOtpSignIn,
  type AuthProviderCapabilities,
  type SocialProviderId,
} from '../utils/authClient';
import AuthProviderButtons from '../components/AuthProviderButtons';

type Language = 'zh' | 'zht' | 'en';
type AuthTab = 'otp' | 'password' | 'phone';

interface LoginPageProps {
  language?: Language;
  setLanguage?: React.Dispatch<React.SetStateAction<Language>>;
}

export default function LoginPage({ language: propLanguage = 'zh', setLanguage }: LoginPageProps) {
  const [localLanguage, setLocalLanguage] = useState<Language>(propLanguage);
  const language = setLanguage ? propLanguage : localLanguage;
  const updateLanguage = (next: Language) => {
    if (setLanguage) setLanguage(next);
    else setLocalLanguage(next);
  };

  const t = (zh: string, en: string) => localize(language, zh, en);

  const [capabilities, setCapabilities] = useState<AuthProviderCapabilities>(DEFAULT_AUTH_CAPABILITIES);
  const [activeTab, setActiveTab] = useState<AuthTab>('otp');

  // Password login state
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Email OTP state
  const [otpCode, setOtpCode] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otpCooldown, setOtpCooldown] = useState(0);
  const [sendingOtp, setSendingOtp] = useState(false);

  // Phone OTP state (Phase 2 ready)
  const [phoneNumber, setPhoneNumber] = useState('');
  const [phoneCode, setPhoneCode] = useState('');
  const [phoneOtpSent, setPhoneOtpSent] = useState(false);
  const [phoneCooldown, setPhoneCooldown] = useState(0);

  // Shared feedback state
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [verificationEmail, setVerificationEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [loadingProvider, setLoadingProvider] = useState<SocialProviderId | null>(null);
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const redirectTarget = isSafeRelativeRedirect(searchParams.get('redirect')) ?? '/';

  useEffect(() => {
    let active = true;
    fetchAuthProviders().then((caps) => {
      if (active) setCapabilities(caps);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (otpCooldown <= 0) return;
    const timer = window.setTimeout(() => setOtpCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [otpCooldown]);

  useEffect(() => {
    if (phoneCooldown <= 0) return;
    const timer = window.setTimeout(() => setPhoneCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [phoneCooldown]);

  const overseasProviders: SocialProviderId[] = [
    ...(capabilities.google ? (['google'] as const) : []),
    ...(capabilities.apple ? (['apple'] as const) : []),
    ...(capabilities.facebook ? (['facebook'] as const) : []),
  ];
  const chinaSocialProviders: SocialProviderId[] = capabilities.wechat.enabled ? ['wechat'] : [];

  const handleSocialLogin = async (provider: SocialProviderId) => {
    setError('');
    setNotice('');
    setLoadingProvider(provider);
    const result = await startSocialSignIn(provider, `${window.location.origin}${redirectTarget}`);
    if (!result.ok) {
      setError(result.error || t('第三方登录初始化失败，请重试。', 'Unable to start social sign-in.'));
      setLoadingProvider(null);
    }
  };

  const handleSendEmailOtp = async () => {
    setError('');
    setNotice('');
    const trimmed = email.trim().toLowerCase();
    if (!trimmed || !trimmed.includes('@')) {
      setError(t('请输入有效的邮箱地址。', 'Please enter a valid email address.'));
      return;
    }

    setSendingOtp(true);
    const res = await sendEmailOtpCode(trimmed, 'sign-in');
    setSendingOtp(false);

    if (!res.ok) {
      setError(res.error || t('验证码发送失败，请稍后重试。', 'Failed to send verification code.'));
      return;
    }
    setOtpSent(true);
    setOtpCooldown(60);
    setNotice(
      t(
        '6 位验证码已发送至您的邮箱，5 分钟内有效。',
        'A 6-digit verification code has been sent to your email (valid for 5 minutes).',
      ),
    );
  };

  const handleEmailOtpSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    if (!otpCode.trim()) {
      setError(t('请输入 6 位邮箱验证码。', 'Please enter the 6-digit verification code.'));
      return;
    }
    setLoading(true);
    const res = await verifyEmailOtpSignIn(email, otpCode);
    setLoading(false);

    if (!res.ok) {
      setError(res.error || t('验证码无效或已过期。', 'Invalid or expired verification code.'));
      return;
    }
    navigate(redirectTarget);
    window.location.reload();
  };

  const handleSendPhoneOtp = async () => {
    setError('');
    setNotice('');
    if (!phoneNumber.trim()) {
      setError(t('请输入手机号（如 +8613800138000）。', 'Please enter your phone number.'));
      return;
    }
    setSendingOtp(true);
    const res = await sendPhoneOtpCode(phoneNumber);
    setSendingOtp(false);
    if (!res.ok) {
      setError(res.error || t('短信验证码发送失败。', 'Failed to send SMS verification code.'));
      return;
    }
    setPhoneOtpSent(true);
    setPhoneCooldown(60);
    setNotice(t('短信验证码已发送，5 分钟内有效。', 'SMS verification code sent (valid for 5 minutes).'));
  };

  const handlePhoneOtpSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setLoading(true);
    const res = await verifyPhoneOtpSignIn(phoneNumber, phoneCode);
    setLoading(false);
    if (!res.ok) {
      setError(res.error || t('短信验证码无效或已过期。', 'Invalid or expired SMS code.'));
      return;
    }
    navigate(redirectTarget);
    window.location.reload();
  };

  const handlePasswordSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setVerificationEmail('');
    setLoading(true);

    try {
      const res = await fetch('/api/auth/sign-in/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ email, password }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        const message = data.message || data.error || t('登录失败，请检查账号或密码。', 'Login failed. Check your credentials.');
        if (String(message).toLowerCase().includes('email not verified')) {
          setVerificationEmail(email.trim().toLowerCase());
          setError(t('请先验证您的邮箱后再登录。', 'Please verify your email before signing in.'));
        } else {
          setError(message);
        }
        return;
      }

      navigate(redirectTarget);
      window.location.reload();
    } catch {
      setError(t('网络异常，请稍后重试。', 'Network error. Please try again.'));
    } finally {
      setLoading(false);
    }
  };

  const isEnglish = language === 'en';
  const topSocialProviders = isEnglish ? overseasProviders : chinaSocialProviders;
  const bottomSocialProviders = isEnglish ? [] : overseasProviders;

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center px-4 py-8">
      <div className="bg-white rounded-2xl p-8 max-w-md w-full border border-slate-200 shadow-xl relative">
        {/* Compact Language Switcher */}
        <div className="flex justify-end mb-2">
          <div className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px] font-semibold">
            {(['zh', 'zht', 'en'] as const).map((lang) => (
              <button
                key={lang}
                type="button"
                onClick={() => updateLanguage(lang)}
                className={`px-2 py-1 rounded-md transition-colors cursor-pointer ${
                  language === lang
                    ? 'bg-white text-blue-700 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                {lang === 'zh' ? '简' : lang === 'zht' ? '繁' : 'EN'}
              </button>
            ))}
          </div>
        </div>

        {/* Logo */}
        <div className="text-center mb-6">
          <div className="inline-flex items-center justify-center w-14 h-14 bg-blue-50 border border-blue-100 rounded-2xl shadow-xs mb-3">
            <Sparkles className="w-7 h-7 text-blue-600" />
          </div>
          <h1 className="text-2xl font-black text-slate-900 tracking-tight">
            {t('欢迎回来', 'Welcome Back')}
          </h1>
          <p className="text-slate-500 text-sm mt-1">
            {t('登录 CollegeFlow 账号', 'Sign in to your CollegeFlow account')}
          </p>
        </div>

        {error && (
          <div className="mb-4 px-4 py-3 bg-rose-50 border border-rose-200 rounded-xl text-sm text-rose-700">
            {error}
            {verificationEmail && (
              <div className="mt-2">
                <Link
                  to={`/verify-email?email=${encodeURIComponent(verificationEmail)}`}
                  className="font-semibold text-blue-700 hover:text-blue-800"
                >
                  {t('重新发送验证邮件', 'Resend verification email')}
                </Link>
              </div>
            )}
          </div>
        )}

        {notice && (
          <div className="mb-4 px-4 py-3 bg-emerald-50 border border-emerald-200 rounded-xl text-sm text-emerald-700 flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
            <span>{notice}</span>
          </div>
        )}

        {/* Primary Social Providers (EN: Google/Apple/Facebook; ZH: WeChat when enabled) */}
        {topSocialProviders.length > 0 && (
          <>
            <AuthProviderButtons
              providers={topSocialProviders}
              language={language}
              loadingProvider={loadingProvider}
              onSelect={handleSocialLogin}
              action="signin"
            />
            <div className="relative my-5">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-slate-200" />
              </div>
              <div className="relative flex justify-center text-xs">
                <span className="bg-white px-3 text-slate-400 font-medium">
                  {t('或使用邮箱登录', 'or continue with email')}
                </span>
              </div>
            </div>
          </>
        )}

        {/* Method Tabs: Email OTP / Password / Phone (when enabled) */}
        <div className="flex rounded-xl bg-slate-100 p-1 mb-5 text-xs font-semibold">
          <button
            type="button"
            onClick={() => {
              setActiveTab('otp');
              setError('');
              setNotice('');
            }}
            className={`flex-1 py-2 rounded-lg transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
              activeTab === 'otp'
                ? 'bg-white text-blue-700 shadow-2xs'
                : 'text-slate-500 hover:text-slate-700'
            }`}
          >
            <KeyRound className="w-3.5 h-3.5" />
            {t('邮箱验证码', 'Email Code')}
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('password');
              setError('');
              setNotice('');
            }}
            className={`flex-1 py-2 rounded-lg transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
              activeTab === 'password'
                ? 'bg-white text-blue-700 shadow-2xs'
                : 'text-slate-500 hover:text-slate-700'
            }`}
          >
            <Lock className="w-3.5 h-3.5" />
            {t('密码登录', 'Password')}
          </button>
          {capabilities.phoneOtp.enabled && (
            <button
              type="button"
              onClick={() => {
                setActiveTab('phone');
                setError('');
                setNotice('');
              }}
              className={`flex-1 py-2 rounded-lg transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                activeTab === 'phone'
                  ? 'bg-white text-blue-700 shadow-2xs'
                  : 'text-slate-500 hover:text-slate-700'
              }`}
            >
              <Smartphone className="w-3.5 h-3.5" />
              {t('手机号', 'Phone')}
            </button>
          )}
        </div>

        {/* Tab 1: Email OTP */}
        {activeTab === 'otp' && (
          <form onSubmit={handleEmailOtpSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="otp-email"
                className="block text-xs font-bold text-slate-500 uppercase mb-1.5 px-0.5"
              >
                {t('邮箱地址', 'Email')}
              </label>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" aria-hidden="true" />
                  <input
                    id="otp-email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    spellCheck={false}
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full pl-10 pr-3 py-3 bg-slate-50 border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                    placeholder="name@example.com"
                  />
                </div>
                <button
                  type="button"
                  disabled={sendingOtp || otpCooldown > 0}
                  onClick={handleSendEmailOtp}
                  className="px-3.5 py-3 bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 text-white rounded-xl text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer disabled:cursor-not-allowed"
                >
                  {sendingOtp
                    ? t('发送中...', 'Sending...')
                    : otpCooldown > 0
                      ? `${otpCooldown}s`
                      : otpSent
                        ? t('重新发送', 'Resend')
                        : t('获取验证码', 'Send Code')}
                </button>
              </div>
            </div>

            <div>
              <label
                htmlFor="otp-code"
                className="block text-xs font-bold text-slate-500 uppercase mb-1.5 px-0.5"
              >
                {t('6 位验证码', '6-Digit Code')}
              </label>
              <input
                id="otp-code"
                name="otp"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                required
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-sm tracking-[0.35em] font-mono text-center focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                placeholder="000000"
              />
              <p className="text-[11px] text-slate-400 mt-1.5 px-0.5">
                {t('未注册邮箱验证通过后将自动创建账号', 'New emails automatically create an account upon verification.')}
              </p>
            </div>

            <button
              type="submit"
              disabled={loading || otpCode.length < 6}
              className="w-full py-3 bg-blue-700 hover:bg-blue-600 disabled:opacity-50 text-white rounded-xl text-sm font-bold shadow-md hover:shadow-lg transition-all flex items-center justify-center gap-2 cursor-pointer"
            >
              {loading ? (
                <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
              ) : (
                <>
                  {t('验证并登录', 'Verify & Sign In')}
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>
        )}

        {/* Tab 2: Email + Password */}
        {activeTab === 'password' && (
          <form onSubmit={handlePasswordSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="email"
                className="block text-xs font-bold text-slate-500 uppercase mb-1.5 px-0.5"
              >
                {t('邮箱', 'Email')}
              </label>
              <div className="relative">
                <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" aria-hidden="true" />
                <input
                  id="email"
                  name="email"
                  type="email"
                  autoComplete="username"
                  spellCheck={false}
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full pl-10 pr-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                  placeholder="name@example.com"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5 px-0.5">
                <label
                  htmlFor="current-password"
                  className="text-xs font-bold text-slate-500 uppercase"
                >
                  {t('密码', 'Password')}
                </label>
                <Link to="/forgot-password" className="text-xs text-blue-600 hover:text-blue-700 font-semibold">
                  {t('忘记密码？', 'Forgot Password?')}
                </Link>
              </div>
              <div className="relative">
                <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" aria-hidden="true" />
                <input
                  id="current-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  enterKeyHint="done"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full pl-10 pr-11 py-3 bg-slate-50 border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                  placeholder={t('请输入密码', 'Your password')}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  aria-pressed={showPassword}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-slate-400 hover:text-slate-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 cursor-pointer"
                >
                  {showPassword ? (
                    <EyeOff className="w-4 h-4" aria-hidden="true" />
                  ) : (
                    <Eye className="w-4 h-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 bg-blue-700 hover:bg-blue-600 disabled:opacity-50 text-white rounded-xl text-sm font-bold shadow-md hover:shadow-lg transition-all flex items-center justify-center gap-2 cursor-pointer"
            >
              {loading ? (
                <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
              ) : (
                <>
                  {t('登录', 'Sign In')}
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>
        )}

        {/* Tab 3: Phone OTP (Phase 2 — shown automatically once SMS provider is enabled) */}
        {activeTab === 'phone' && capabilities.phoneOtp.enabled && (
          <form onSubmit={handlePhoneOtpSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="phone-number"
                className="block text-xs font-bold text-slate-500 uppercase mb-1.5 px-0.5"
              >
                {t('手机号', 'Phone Number')}
              </label>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Smartphone className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" aria-hidden="true" />
                  <input
                    id="phone-number"
                    name="phone"
                    type="tel"
                    autoComplete="tel"
                    required
                    value={phoneNumber}
                    onChange={(e) => setPhoneNumber(e.target.value)}
                    className="w-full pl-10 pr-3 py-3 bg-slate-50 border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                    placeholder="+8613800138000"
                  />
                </div>
                <button
                  type="button"
                  disabled={sendingOtp || phoneCooldown > 0}
                  onClick={handleSendPhoneOtp}
                  className="px-3.5 py-3 bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 text-white rounded-xl text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer"
                >
                  {phoneCooldown > 0
                    ? `${phoneCooldown}s`
                    : phoneOtpSent
                      ? t('重新发送', 'Resend')
                      : t('获取验证码', 'Send Code')}
                </button>
              </div>
            </div>

            <div>
              <label
                htmlFor="phone-otp"
                className="block text-xs font-bold text-slate-500 uppercase mb-1.5 px-0.5"
              >
                {t('短信验证码', 'SMS Code')}
              </label>
              <input
                id="phone-otp"
                name="phoneCode"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                required
                value={phoneCode}
                onChange={(e) => setPhoneCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-sm tracking-[0.35em] font-mono text-center focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                placeholder="000000"
              />
            </div>

            <button
              type="submit"
              disabled={loading || phoneCode.length < 6}
              className="w-full py-3 bg-blue-700 hover:bg-blue-600 disabled:opacity-50 text-white rounded-xl text-sm font-bold shadow-md hover:shadow-lg transition-all flex items-center justify-center gap-2 cursor-pointer"
            >
              {loading ? (
                <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
              ) : (
                <>
                  {t('验证并登录', 'Verify & Sign In')}
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>
        )}

        {/* Secondary Overseas Providers for Chinese Locale */}
        {bottomSocialProviders.length > 0 && (
          <div className="mt-6">
            <div className="relative mb-3">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-slate-200" />
              </div>
              <div className="relative flex justify-center text-[11px]">
                <span className="bg-white px-2.5 text-slate-400">
                  {t('海外账号快捷登录', 'International Accounts')}
                </span>
              </div>
            </div>
            <AuthProviderButtons
              providers={bottomSocialProviders}
              language={language}
              loadingProvider={loadingProvider}
              onSelect={handleSocialLogin}
              compact
              action="signin"
            />
          </div>
        )}

        <div className="mt-6 text-center text-sm text-slate-500">
          {t('还没有账号？', "Don't have an account?")}{' '}
          <Link to="/register" className="text-blue-600 hover:text-blue-700 font-semibold">
            {t('立即注册', 'Create one')}
          </Link>
        </div>

        <div className="mt-3 text-center">
          <Link to="/" className="text-xs text-slate-400 hover:text-slate-600">
            {t('以访客身份继续浏览', 'Continue as Guest')}
          </Link>
        </div>
      </div>
    </div>
  );
}
