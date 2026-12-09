/**
 * @intent: Unified Better Auth configuration for multi-channel login (Google, Apple, Facebook, Email OTP, Email+Password) + Phase 2 stubs (WeChat, Phone OTP) and account linking (ADR-007).
 * @adr-decision: ADR-007 — Keep Better Auth as single identity core; use internal placeholder emails (`*@users.collegeflow.local`) for email-less logins and expose runtime capabilities via getAuthProviderCapabilities().
 * @hard-gate: Never auto-link unverified social providers (e.g. Facebook); never allow unlinking a user's last remaining login credential; never allow disabled users to create sessions; never trust localhost origins in production.
 */

import crypto from 'node:crypto';
import type pg from 'pg';
import { betterAuth } from 'better-auth';
import { APIError } from 'better-auth/api';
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
import {
  createAppleClientSecretManager,
  isAppleAuthConfigured,
} from './authProviders/apple';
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
  const apple = isAppleAuthConfigured(env);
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
  appleSecretNowMs?: () => number;
}

export function createAuthInstance({
  pool,
  env = process.env,
  isProd = env.NODE_ENV === 'production',
  appleSecretNowMs,
}: CreateAuthDeps) {
  const { transporter: emailTransporter, isDevMode: emailIsDevMode } = createTransporter();
  const smsProvider = createSmsProvider(env);
  const capabilities = getAuthProviderCapabilities(env);

  const authSecret = env.BETTER_AUTH_SECRET?.trim();
  if (isProd && (!authSecret || authSecret === 'dev-secret-change-in-production')) {
    throw new Error('[Auth] BETTER_AUTH_SECRET must be set to a strong secret in production.');
  }

  const rawFrontendList = (env.FRONTEND_URL || '')
    .split(',')
    .map((u) => u.trim().replace(/\/$/, ''))
    .filter(Boolean);
  const primaryFrontendUrl = rawFrontendList[0] || (isProd ? '' : 'http://localhost:38030');

  const trustedOriginList = [
    ...rawFrontendList,
    ...(!isProd ? ['http://localhost:38030', 'http://127.0.0.1:38030'] : []),
    // Required for Sign in with Apple `response_mode=form_post` callback
    'https://appleid.apple.com',
  ].filter(Boolean);

  const trustedOrigins = Array.from(new Set(trustedOriginList));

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
    const appleManager = createAppleClientSecretManager(env, {
      ...(appleSecretNowMs ? { nowMs: appleSecretNowMs } : {}),
    });
    const initialAppleSecret = appleManager.getSecret();
    if (initialAppleSecret) {
      const appleConfig: Record<string, unknown> = {
        clientId: env.APPLE_CLIENT_ID!.trim(),
        clientSecret: initialAppleSecret,
        ...(env.APPLE_APP_BUNDLE_IDENTIFIER?.trim()
          ? { appBundleIdentifier: env.APPLE_APP_BUNDLE_IDENTIFIER.trim() }
          : {}),
      };
      // Dynamically refresh ES256 client secret JWT before 30-day expiration
      Object.defineProperty(appleConfig, 'clientSecret', {
        enumerable: true,
        configurable: true,
        get() {
          return appleManager.getSecret() ?? initialAppleSecret;
        },
      });
      socialProviders.apple = appleConfig;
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
  ];

  // Phase 2 Phone OTP plugin: register only when explicitly enabled
  if (capabilities.phoneOtp.enabled) {
    plugins.push(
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
    );
  }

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
    secret: authSecret || 'dev-secret-change-in-production',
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
      ipAddress: {
        ipAddressHeaders: ['cf-connecting-ip', 'x-real-ip', 'x-forwarded-for'],
      },
    },
    databaseHooks: {
      session: {
        create: {
          async before(session) {
            if (!session?.userId) return;
            const res = await pool.query<{ disabled: boolean }>(
              'SELECT disabled FROM "User" WHERE id = $1 LIMIT 1',
              [session.userId],
            );
            if (res.rows[0]?.disabled) {
              throw new APIError('FORBIDDEN', {
                message: 'Account has been disabled. Please contact support.',
              });
            }
          },
        },
      },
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
      requireEmailVerification: isProd ? true : env.EMAIL_DEV_MODE === 'true' ? false : true,
      minPasswordLength: 8,
      resetPasswordTokenExpiresIn: 3600,
      revokeSessionsOnPasswordReset: true,
      async sendResetPassword({ user, url, token }) {
        if (isPlaceholderEmail(user.email)) return;
        const resetBase = primaryFrontendUrl || 'https://collegeflow.app';
        const resetLink = `${resetBase}/reset-password?token=${encodeURIComponent(token)}`;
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
        maxAge: 60, // 1 minute short cache window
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
