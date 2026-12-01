/**
 * @intent: Locale-aware registration page with runtime-discovered social OAuth sign-up and email+password registration.
 * @adr-decision: [ADR-007] Share provider discovery (`GET /api/auth/providers`) and locale-driven ordering (`en` vs `zh`/`zht`) with LoginPage.
 */
import { useState, useEffect, FormEvent } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { Sparkles, Mail, Lock, User as UserIcon, ArrowRight, Eye, EyeOff } from 'lucide-react';
import { localize } from '../utils/exploreDisplay';
import {
  DEFAULT_AUTH_CAPABILITIES,
  fetchAuthProviders,
  startSocialSignIn,
  type AuthProviderCapabilities,
  type SocialProviderId,
} from '../utils/authClient';
import AuthProviderButtons from '../components/AuthProviderButtons';

type Language = 'zh' | 'zht' | 'en';

interface RegisterPageProps {
  language?: Language;
  setLanguage?: React.Dispatch<React.SetStateAction<Language>>;
}

export default function RegisterPage({ language: propLanguage = 'zh', setLanguage }: RegisterPageProps) {
  const [localLanguage, setLocalLanguage] = useState<Language>(propLanguage);
  const language = setLanguage ? propLanguage : localLanguage;
  const updateLanguage = (next: Language) => {
    if (setLanguage) setLanguage(next);
    else setLocalLanguage(next);
  };

  const t = (zh: string, en: string) => localize(language, zh, en);

  const [capabilities, setCapabilities] = useState<AuthProviderCapabilities>(DEFAULT_AUTH_CAPABILITIES);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [loadingProvider, setLoadingProvider] = useState<SocialProviderId | null>(null);
  const navigate = useNavigate();

  useEffect(() => {
    let active = true;
    fetchAuthProviders().then((caps) => {
      if (active) setCapabilities(caps);
    });
    return () => {
      active = false;
    };
  }, []);

  const overseasProviders: SocialProviderId[] = [
    ...(capabilities.google ? (['google'] as const) : []),
    ...(capabilities.apple ? (['apple'] as const) : []),
    ...(capabilities.facebook ? (['facebook'] as const) : []),
  ];
  const chinaSocialProviders: SocialProviderId[] = capabilities.wechat.enabled ? ['wechat'] : [];
  const isEnglish = language === 'en';
  const topSocialProviders = isEnglish ? overseasProviders : chinaSocialProviders;
  const bottomSocialProviders = isEnglish ? [] : overseasProviders;

  const handleSocialSignUp = async (provider: SocialProviderId) => {
    setError('');
    setLoadingProvider(provider);
    const result = await startSocialSignIn(provider, `${window.location.origin}/`);
    if (!result.ok) {
      setError(result.error || t('第三方注册初始化失败，请重试。', 'Unable to start social sign-up.'));
      setLoadingProvider(null);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      const res = await fetch('/api/auth/sign-up/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ email, password, name }),
      });

      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        setError(data.message || data.error || t('注册失败，请重试。', 'Registration failed. Please try again.'));
        return;
      }

      navigate(`/verify-email?email=${encodeURIComponent(email.trim().toLowerCase())}`, {
        replace: true,
      });
    } catch {
      setError(t('网络异常，请稍后重试。', 'Network error. Please try again.'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center px-4 py-8">
      <div className="bg-white rounded-2xl p-8 max-w-md w-full border border-slate-200 shadow-xl">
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
            {t('创建账号', 'Create Account')}
          </h1>
          <p className="text-slate-500 text-sm mt-1">
            {t('免费开启 CollegeFlow 选校与专业规划', 'Create your free CollegeFlow account')}
          </p>
        </div>

        {error && (
          <div className="mb-4 px-4 py-3 bg-rose-50 border border-rose-200 rounded-xl text-sm text-rose-700">
            {error}
          </div>
        )}

        {topSocialProviders.length > 0 && (
          <>
            <AuthProviderButtons
              providers={topSocialProviders}
              language={language}
              loadingProvider={loadingProvider}
              onSelect={handleSocialSignUp}
              action="signup"
            />
            <div className="relative my-5">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-slate-200" />
              </div>
              <div className="relative flex justify-center text-xs">
                <span className="bg-white px-3 text-slate-400 font-medium">
                  {t('或使用邮箱注册', 'or sign up with email')}
                </span>
              </div>
            </div>
          </>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="full-name"
              className="block text-xs font-bold text-slate-500 uppercase mb-1.5 px-0.5"
            >
              {t('姓名 / 昵称', 'Name')}
            </label>
            <div className="relative">
              <UserIcon className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" aria-hidden="true" />
              <input
                id="full-name"
                name="name"
                type="text"
                autoComplete="name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full pl-10 pr-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                placeholder={t('您的称呼', 'Your name')}
              />
            </div>
          </div>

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
            <label
              htmlFor="new-password"
              className="block text-xs font-bold text-slate-500 uppercase mb-1.5 px-0.5"
            >
              {t('密码', 'Password')}
            </label>
            <div className="relative">
              <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" aria-hidden="true" />
              <input
                id="new-password"
                name="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                enterKeyHint="done"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full pl-10 pr-11 py-3 bg-slate-50 border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                placeholder={t('至少 8 位字符', 'At least 8 characters')}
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
                {t('创建账号', 'Create Account')}
                <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>
        </form>

        {bottomSocialProviders.length > 0 && (
          <div className="mt-6">
            <div className="relative mb-3">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-slate-200" />
              </div>
              <div className="relative flex justify-center text-[11px]">
                <span className="bg-white px-2.5 text-slate-400">
                  {t('海外账号快捷注册', 'International Accounts')}
                </span>
              </div>
            </div>
            <AuthProviderButtons
              providers={bottomSocialProviders}
              language={language}
              loadingProvider={loadingProvider}
              onSelect={handleSocialSignUp}
              compact
              action="signup"
            />
          </div>
        )}

        <div className="mt-6 text-center text-sm text-slate-500">
          {t('已有账号？', 'Already have an account?')}{' '}
          <Link to="/login" className="text-blue-600 hover:text-blue-700 font-semibold">
            {t('去登录（支持验证码免密）', 'Sign in (or use email code)')}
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
