/**
 * @intent: Reusable brand icons and social OAuth sign-in button stack for Google, Apple, Facebook, and WeChat (ADR-007).
 */

import type { SocialProviderId } from '../utils/authClient';
import { localize } from '../utils/exploreDisplay';

export function GoogleBrandIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z"
      />
    </svg>
  );
}

export function AppleBrandIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M17.05 20.28c-.98.95-2.05.88-3.08.4-1.09-.5-2.08-.48-3.24 0-1.44.62-2.2.44-3.06-.4C2.79 15.25 3.51 7.59 9.05 7.31c1.35.07 2.29.74 3.08.8 1.18-.24 2.31-.93 3.57-.84 1.51.12 2.65.72 3.4 1.8-3.12 1.87-2.38 5.98.48 7.13-.57 1.5-1.31 2.99-2.54 4.09zM12.03 7.25c-.15-2.23 1.66-4.07 3.74-4.25.29 2.58-2.34 4.5-3.74 4.25z" />
    </svg>
  );
}

export function FacebookBrandIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="#1877F2" aria-hidden="true">
      <path d="M24 12.073C24 5.405 18.627 0 12 0S0 5.405 0 12.073C0 18.1 4.388 23.094 10.125 24v-8.437H7.078v-3.49h3.047V9.41c0-3.025 1.792-4.697 4.533-4.697 1.312 0 2.686.236 2.686.236v2.971H15.83c-1.491 0-1.956.93-1.956 1.886v2.267h3.328l-.532 3.49h-2.796V24C19.612 23.094 24 18.1 24 12.073z" />
    </svg>
  );
}

export function WeChatBrandIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="#07C160" aria-hidden="true">
      <path d="M8.691 2.188C3.891 2.188 0 5.476 0 9.53c0 2.212 1.17 4.203 3.002 5.55a.59.59 0 0 1 .213.665l-.39 1.48c-.019.07-.048.141-.048.213 0 .163.13.295.29.295a.326.326 0 0 0 .167-.054l1.903-1.114a.864.864 0 0 1 .717-.098 10.16 10.16 0 0 0 2.837.403c.276 0 .543-.027.811-.05-.857-2.578.157-4.972 1.932-6.446 1.703-1.415 3.882-1.98 5.853-1.838-.576-3.583-4.196-6.348-8.596-6.348zM5.785 5.991c.642 0 1.162.529 1.162 1.18a1.17 1.17 0 0 1-1.162 1.178A1.17 1.17 0 0 1 4.623 7.17c0-.651.52-1.18 1.162-1.18zm5.813 0c.642 0 1.162.529 1.162 1.18a1.17 1.17 0 0 1-1.162 1.178 1.17 1.17 0 0 1-1.162-1.178c0-.651.52-1.18 1.162-1.18zm5.34 2.867c-1.797-.052-3.746.512-5.28 1.786-1.72 1.428-2.687 3.72-1.78 6.22.942 2.453 3.666 4.229 6.884 4.229.826 0 1.622-.12 2.361-.336a.722.722 0 0 1 .598.082l1.584.926a.272.272 0 0 0 .14.047c.134 0 .24-.111.24-.247 0-.06-.023-.12-.038-.177l-.327-1.233a.582.582 0 0 1-.023-.156.49.49 0 0 1 .201-.398C23.024 18.48 24 16.82 24 14.98c0-3.21-2.931-5.837-6.656-6.088V8.89c-.135-.01-.269-.027-.407-.032zm-2.53 3.274c.535 0 .969.44.969.982a.976.976 0 0 1-.969.983.976.976 0 0 1-.969-.983c0-.542.434-.982.97-.982zm4.844 0c.535 0 .969.44.969.982a.976.976 0 0 1-.969.983.976.976 0 0 1-.969-.983c0-.542.434-.982.969-.982z" />
    </svg>
  );
}

export function renderProviderIcon(provider: SocialProviderId, className = 'w-4 h-4') {
  switch (provider) {
    case 'google':
      return <GoogleBrandIcon className={className} />;
    case 'apple':
      return <AppleBrandIcon className={className} />;
    case 'facebook':
      return <FacebookBrandIcon className={className} />;
    case 'wechat':
      return <WeChatBrandIcon className={className} />;
  }
}

export function getProviderLabel(provider: SocialProviderId, language: 'zh' | 'zht' | 'en'): string {
  switch (provider) {
    case 'google':
      return 'Google';
    case 'apple':
      return 'Apple';
    case 'facebook':
      return 'Facebook';
    case 'wechat':
      return localize(language, '微信', 'WeChat');
  }
}

interface AuthProviderButtonsProps {
  providers: SocialProviderId[];
  language: 'zh' | 'zht' | 'en';
  loadingProvider: SocialProviderId | null;
  onSelect: (provider: SocialProviderId) => void;
  compact?: boolean;
  action?: 'signin' | 'signup';
}

export default function AuthProviderButtons({
  providers,
  language,
  loadingProvider,
  onSelect,
  compact = false,
  action = 'signin',
}: AuthProviderButtonsProps) {
  if (providers.length === 0) return null;

  const t = (zh: string, en: string) => localize(language, zh, en);

  if (compact) {
    return (
      <div className="grid grid-cols-3 gap-2">
        {providers.map((provider) => {
          const isBusy = loadingProvider === provider;
          return (
            <button
              key={provider}
              type="button"
              disabled={loadingProvider !== null}
              onClick={() => onSelect(provider)}
              className="flex items-center justify-center gap-1.5 py-2.5 px-3 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 transition-all cursor-pointer disabled:opacity-50"
            >
              {isBusy ? (
                <div className="w-4 h-4 border-2 border-slate-400 border-t-transparent rounded-full animate-spin" />
              ) : (
                renderProviderIcon(provider, 'w-4 h-4 shrink-0')
              )}
              <span>{getProviderLabel(provider, language)}</span>
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      {providers.map((provider) => {
        const isBusy = loadingProvider === provider;
        const label = getProviderLabel(provider, language);
        const buttonText =
          action === 'signup'
            ? t(`使用 ${label} 注册`, `Continue with ${label}`)
            : t(`使用 ${label} 登录`, `Continue with ${label}`);

        const providerStyle =
          provider === 'apple'
            ? 'bg-slate-900 hover:bg-slate-800 text-white border-slate-900'
            : provider === 'wechat'
              ? 'bg-[#07C160]/10 hover:bg-[#07C160]/15 text-slate-900 border-[#07C160]/30'
              : 'bg-white hover:bg-slate-50 text-slate-800 border-slate-200';

        return (
          <button
            key={provider}
            type="button"
            disabled={loadingProvider !== null}
            onClick={() => onSelect(provider)}
            className={`w-full py-2.5 px-4 border rounded-xl text-sm font-semibold transition-all flex items-center justify-center gap-2.5 shadow-2xs cursor-pointer disabled:opacity-50 ${providerStyle}`}
          >
            {isBusy ? (
              <div className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" />
            ) : (
              renderProviderIcon(provider, 'w-4 h-4 shrink-0')
            )}
            <span>{buttonText}</span>
          </button>
        );
      })}
    </div>
  );
}
