/**
 * @intent: Unified Better Auth configuration for multi-channel login (Google, Apple, Facebook, Email OTP, Email+Password) + Phase 2 stubs (WeChat, Phone OTP) and account linking (ADR-007).
 * @adr-decision: ADR-007 — Keep Better Auth as single identity core; use internal placeholder emails (`*@users.collegeflow.local`) for email-less logins and expose runtime capabilities via getAuthProviderCapabilities().
 * @hard-gate: Never auto-link unverified social providers (e.g. Facebook); never allow unlinking a user's last remaining login credential.
 */

import crypto from 'node:crypto';
import type pg from 'pg';
import { betterAuth } from 'better-auth';
import { emailOTP, phoneNumber, genericOAuth } from 'better-auth/plugins';
import type { BetterAuthPlugin } from 'better-auth';
import { createBetterAuthSecondaryStorage } from './security';
import {
  createTransporter,
  sendVerificationEmail,
  sendResetPasswordEmail,
  sendEmailOtp,
} from './email';
import { createSmsProvider, isPhoneOtpEnabled, isValidPhoneE164, normalizePhoneE164 } from './sms';
import { resolveAppleClientSecret } from './authProviders/apple';
import { createWeChatOAuthConfig, WECHAT_PROVIDER_ID } from './authProviders/wechat';

export const PLACEHOLDER_EMAIL_DOMAIN = 'users.collegeflow.local';

export function isPlaceholderEmail(email?: string | null): boolean {
  if (!email) return true;
  return email.trim().toLowerCase().endsWith(`@${PLACEHOLDER_EMAIL_DOMAIN}`);
}

export function buildPhonePlaceholderEmail(phoneE164: string): string {
  const hash = crypto.createHash('sha256').update(normalizePhoneE164(phoneE164)).digest('hex').slice(0, 16);
  return `phone_${hash}@${PLACEHOLDER_EMAIL_DOMAIN}`;
}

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

export function getAuthProviderCapabilities(env: NodeJS.ProcessEnv = process.env): AuthProviderCapabilities {
  const google = Boolean(env.GOOGLE_CLIENT_ID?.trim() && env.GOOGLE_CLIENT_SECRET?.trim());
  const facebook = Boolean(env.FACEBOOK_CLIENT_ID?.trim() && env.FACEBOOK_CLIENT_SECRET?.trim());
  const apple = Boolean(env.APPLE_CLIENT_ID?.trim() && resolveAppleClientSecret(env));
  const wechatEnabled = Boolean(env.WECHAT_OPEN_APP_ID?.trim() && env.WECHAT_OPEN_APP_SECRET?.trim());
  const phoneOtpEnabled = isPhoneOtpEnabled(env);

  return {
    emailPassword: true,
    emailOtp: true,
    google,
    apple,
    facebook,
    wechat: {
      enabled: wechatEnabled,
      reserved: true,
    },
    phoneOtp: {
      enabled: phoneOtpEnabled,
      reserved: true,
    },
  };
}

export interface CreateAuthDeps {
  pool: pg.Pool;
  env?: NodeJS.ProcessEnv;
  isProd?: boolean;
}

export function createAuthInstance({ pool, env = process.env, isProd = env.NODE_ENV === 'production' }: CreateAuthDeps) {
  const { transporter: emailTransporter, isDevMode: emailIsDevMode } = createTransporter();
  const smsProvider = createSmsProvider(env);
  const capabilities = getAuthProviderCapabilities(env);

  const frontendUrl = env.FRONTEND_URL || 'http://localhost:38030';
  const trustedOrigins = Array.from(
    new Set([
      frontendUrl,
      'http://localhost:38030',
      'http://127.0.0.1:38030',
      // Required for Sign in with Apple `response_mode=form_post` callback
      'https://appleid.apple.com',
    ]),
  );

  // Build socialProviders dynamically based on configured credentials
  const socialProviders: Record<string, Record<string, unknown>> = {};

  if (capabilities.google) {
    socialProviders.google = {
      clientId: env.GOOGLE_CLIENT_ID!.trim(),
      clientSecret: env.GOOGLE_CLIENT_SECRET!.trim(),
      prompt: 'select_account',
    };
  }

  if (capabilities.facebook) {
    socialProviders.facebook = {
      clientId: env.FACEBOOK_CLIENT_ID!.trim(),
      clientSecret: env.FACEBOOK_CLIENT_SECRET!.trim(),
      scope: ['email', 'public_profile'],
    };
  }

  if (capabilities.apple) {
    const appleSecret = resolveAppleClientSecret(env);
    if (appleSecret) {
      socialProviders.apple = {
        clientId: env.APPLE_CLIENT_ID!.trim(),
        clientSecret: appleSecret,
        ...(env.APPLE_APP_BUNDLE_IDENTIFIER?.trim()
          ? { appBundleIdentifier: env.APPLE_APP_BUNDLE_IDENTIFIER.trim() }
          : {}),
      };
    }
  }

  const plugins: BetterAuthPlugin[] = [
    emailOTP({
      otpLength: 6,
      expiresIn: 300, // 5 minutes
      allowedAttempts: 5,
      rateLimit: {
        window: 60,
        max: 3,
      },
      async sendVerificationOTP({ email, otp, type }) {
        await sendEmailOtp(emailTransporter, emailIsDevMode, email, otp, type);
      },
    }),
    phoneNumber({
      otpLength: 6,
      expiresIn: 300,
      allowedAttempts: 5,
      phoneNumberValidator(phone) {
        return isValidPhoneE164(phone);
      },
      async sendOTP({ phoneNumber: rawPhone, code }) {
        if (!isPhoneOtpEnabled(env)) {
          throw new Error('Phone SMS login is not enabled in this environment yet.');
        }
        const normalized = normalizePhoneE164(rawPhone);
        const locale = normalized.startsWith('+86') ? 'zh' : 'en';
        await smsProvider.sendOtp(normalized, code, locale);
      },
      signUpOnVerification: {
        getTempEmail(phone) {
          return buildPhonePlaceholderEmail(phone);
        },
        getTempName(phone) {
          const digits = phone.replace(/\D/g, '');
          const tail = digits.slice(-4) || 'user';
          return `User ${tail}`;
        },
      },
    }),
  ];

  const wechatConfig = createWeChatOAuthConfig(PLACEHOLDER_EMAIL_DOMAIN, env);
  if (wechatConfig) {
    plugins.push(
      genericOAuth({
        config: [wechatConfig],
      }),
    );
  }

  const auth = betterAuth({
    database: pool,
    secret: env.BETTER_AUTH_SECRET || 'dev-secret-change-in-production',
    baseURL: env.BETTER_AUTH_URL || 'http://localhost:38090',
    trustedOrigins,
    rateLimit: {
      enabled: true,
      window: 60,
      max: 30,
      customRules: {
        '/sign-in/email': { window: 60, max: 5 },
        '/sign-up/email': { window: 300, max: 5 },
        '/request-password-reset': { window: 300, max: 3 },
        '/email-otp/send-verification-otp': { window: 60, max: 3 },
        '/sign-in/email-otp': { window: 60, max: 6 },
        '/phone-number/send-otp': { window: 60, max: 3 },
        '/phone-number/verify': { window: 60, max: 6 },
      },
    },
    secondaryStorage: createBetterAuthSecondaryStorage(),
    advanced: {
      useSecureCookies: isProd,
    },
    // Unified: use Prisma's User model directly (no separate better-auth "user" table)
    user: {
      modelName: 'User',
      fields: {
        emailVerified: 'emailVerified',
      },
    },
    account: {
      accountLinking: {
        enabled: true,
        // Only auto-merge providers that guarantee verified email ownership
        trustedProviders: ['google', 'apple', 'email-otp'],
        allowDifferentEmails: true,
        allowUnlinkingAll: false,
      },
    },
    socialProviders,
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: env.EMAIL_DEV_MODE === 'true' ? false : true,
      minPasswordLength: 8,
      resetPasswordTokenExpiresIn: 3600,
      revokeSessionsOnPasswordReset: true,
      async sendResetPassword({ user, url, token }) {
        const resetLink = `${frontendUrl}/reset-password?token=${token}`;
        await sendResetPasswordEmail(
          emailTransporter,
          emailIsDevMode,
          user.email,
          resetLink,
          url,
          user.name || undefined,
        );
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      autoSignInAfterVerification: true,
      expiresIn: 60 * 60 * 24,
      async sendVerificationEmail({ user, url }) {
        if (isPlaceholderEmail(user.email)) return;
        await sendVerificationEmail(
          emailTransporter,
          emailIsDevMode,
          user.email,
          url,
          user.name || undefined,
        );
      },
      async afterEmailVerification() {
        // User model unified — better-auth writes directly to Prisma User
      },
    },
    session: {
      cookieCache: {
        enabled: true,
        maxAge: 5 * 60, // 5 minutes
      },
    },
    plugins,
  });

  return {
    auth,
    emailTransporter,
    emailIsDevMode,
    capabilities,
    wechatProviderId: WECHAT_PROVIDER_ID,
  };
}
