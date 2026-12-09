/**
 * @intent: Frontend client helpers for multi-channel Better Auth flows (OAuth, Email OTP, Phone OTP, Account Linking) per ADR-007.
 */
import { assertSafeUrl } from './safeUrl';

export type SocialProviderId = 'google' | 'apple' | 'facebook' | 'wechat';

export interface AuthProviderCapabilities {
  emailPassword: boolean;
  emailOtp: boolean;
  google: boolean;
  apple: boolean;
  facebook: boolean;
  wechat: {
    enabled: boolean;
    reserved: true;
  };
  phoneOtp: {
    enabled: boolean;
    reserved: true;
  };
}

export interface LinkedAccountRecord {
  id: string;
  providerId: string;
  accountId: string;
  createdAt: string;
}

export interface LinkedAccountsResponse {
  accounts: LinkedAccountRecord[];
  hasPassword: boolean;
  hasRealEmail: boolean;
  email: string | null;
  emailVerified: boolean;
  phoneNumber: string | null;
  phoneNumberVerified: boolean;
  capabilities: AuthProviderCapabilities;
}

export const DEFAULT_AUTH_CAPABILITIES: AuthProviderCapabilities = {
  emailPassword: true,
  emailOtp: true,
  google: false,
  apple: false,
  facebook: false,
  wechat: { enabled: false, reserved: true },
  phoneOtp: { enabled: false, reserved: true },
};

export async function fetchAuthProviders(): Promise<AuthProviderCapabilities> {
  try {
    const res = await fetch('/api/auth/providers', { credentials: 'include' });
    if (!res.ok) return DEFAULT_AUTH_CAPABILITIES;
    return (await res.json()) as AuthProviderCapabilities;
  } catch {
    return DEFAULT_AUTH_CAPABILITIES;
  }
}

export async function startSocialSignIn(
  provider: SocialProviderId,
  callbackURL: string = `${window.location.origin}/`,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const isGeneric = provider === 'wechat';
    const endpoint = isGeneric ? '/api/auth/sign-in/oauth2' : '/api/auth/sign-in/social';
    const body = isGeneric
      ? { providerId: provider, callbackURL }
      : { provider, callbackURL };

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(body),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, error: data.message || data.error || `Unable to start ${provider} sign-in.` };
    }

    const safeUrl = assertSafeUrl(data.url);
    if (safeUrl) {
      window.location.href = safeUrl;
      return { ok: true };
    }
    return { ok: false, error: 'Invalid or missing OAuth redirect URL from server.' };
  } catch {
    return { ok: false, error: 'Network error. Please try again.' };
  }
}

export async function startSocialAccountLink(
  provider: SocialProviderId,
  callbackURL: string = window.location.href,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const isGeneric = provider === 'wechat';
    const endpoint = isGeneric ? '/api/auth/oauth2/link' : '/api/auth/link-social';
    const body = isGeneric
      ? { providerId: provider, callbackURL }
      : { provider, callbackURL };

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(body),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, error: data.message || data.error || `Unable to link ${provider}.` };
    }

    const safeUrl = assertSafeUrl(data.url);
    if (typeof data.url === 'string' && data.url) {
      if (!safeUrl) {
        return { ok: false, error: 'Invalid redirect URL received from server.' };
      }
      window.location.href = safeUrl;
      return { ok: true };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Network error. Please try again.' };
  }
}

export async function sendEmailOtpCode(
  email: string,
  type: 'sign-in' | 'email-verification' | 'forget-password' = 'sign-in',
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch('/api/auth/email-otp/send-verification-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ email: email.trim().toLowerCase(), type }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, error: data.message || data.error || 'Failed to send verification code.' };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Network error. Please try again.' };
  }
}

export async function verifyEmailOtpSignIn(
  email: string,
  otp: string,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch('/api/auth/sign-in/email-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ email: email.trim().toLowerCase(), otp: otp.trim() }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, error: data.message || data.error || 'Invalid or expired verification code.' };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Network error. Please try again.' };
  }
}

export async function sendPhoneOtpCode(
  phoneNumber: string,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch('/api/auth/phone-number/send-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ phoneNumber: phoneNumber.trim() }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, error: data.message || data.error || 'Failed to send SMS code.' };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Network error. Please try again.' };
  }
}

export async function verifyPhoneOtpSignIn(
  phoneNumber: string,
  code: string,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch('/api/auth/phone-number/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        phoneNumber: phoneNumber.trim(),
        code: code.trim(),
        updatePhoneNumber: false,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, error: data.message || data.error || 'Invalid or expired SMS code.' };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Network error. Please try again.' };
  }
}

export async function fetchLinkedAccounts(): Promise<LinkedAccountsResponse | null> {
  try {
    const res = await fetch('/api/auth/linked-accounts', { credentials: 'include' });
    if (!res.ok) return null;
    return (await res.json()) as LinkedAccountsResponse;
  } catch {
    return null;
  }
}

export async function unlinkConnectedAccount(
  providerId: string,
  accountId?: string,
): Promise<{ ok: boolean; error?: string; code?: string }> {
  try {
    const res = await fetch('/api/auth/unlink-account', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ providerId, accountId }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        error: data.error || 'Failed to unlink account.',
        code: data.code,
      };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Network error. Please try again.' };
  }
}
