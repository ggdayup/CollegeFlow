/**
 * @intent: Nodemailer SMTP transactional email transport for verification links, password resets, and 6-digit login OTPs (Resend SMTP in prod, console log in EMAIL_DEV_MODE).
 * @adr-decision: [ADR-007] Use Resend via standard SMTP so nodemailer needs zero SDK lock-in; silently skip internal placeholder emails (`*@users.collegeflow.local`).
 */
import nodemailer from 'nodemailer';
import type { Transporter, SentMessageInfo } from 'nodemailer';

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Create a nodemailer transporter from environment variables.
 * Falls back to console transport in dev mode.
 */
export function createTransporter(): {
  transporter: Transporter<SentMessageInfo>;
  isDevMode: boolean;
} {
  const isDevMode = process.env.EMAIL_DEV_MODE === 'true'
    || (process.env.NODE_ENV !== 'production' && !process.env.EMAIL_HOST);

  if (isDevMode) {
    const transporter = nodemailer.createTransport({
      host: process.env.EMAIL_HOST || 'smtp.ethereal.email',
      port: parseInt(process.env.EMAIL_PORT || '587', 10),
      secure: process.env.EMAIL_SECURE === 'true',
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
      auth: {
        user: process.env.EMAIL_USER || '',
        pass: process.env.EMAIL_PASSWORD || '',
      },
    });

    return { transporter, isDevMode: true };
  }

  // Production mode: use configured SMTP with explicit timeouts & TLS 1.2+
  const secure = process.env.EMAIL_SECURE === 'true';
  const transporter = nodemailer.createTransport({
    host: process.env.EMAIL_HOST,
    port: parseInt(process.env.EMAIL_PORT || '587', 10),
    secure,
    requireTLS: !secure,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
    tls: {
      minVersion: 'TLSv1.2',
      rejectUnauthorized: true,
    },
    auth: {
      user: process.env.EMAIL_USER,
      pass: process.env.EMAIL_PASSWORD,
    },
  });

  return { transporter, isDevMode: false };
}

/**
 * Send a verification email with branded HTML template.
 */
export async function sendVerificationEmail(
  transporter: Transporter<SentMessageInfo>,
  isDevMode: boolean,
  to: string,
  url: string,
  userName?: string,
): Promise<void> {
  const frontendUrl = (process.env.FRONTEND_URL || 'http://localhost:38030').split(',')[0].trim().replace(/\/$/, '');

  // Extract token from the Better Auth verification URL
  const urlObj = new URL(url);
  const token = urlObj.searchParams.get('token') || '';
  const verificationLink = `${frontendUrl}/verify-email?token=${encodeURIComponent(token)}`;

  const displayName = userName || 'User';
  const safeDisplayName = escapeHtml(displayName);
  const safeVerificationLink = escapeHtml(verificationLink);

  if (isDevMode) {
    console.log(`[Email] ===== DEV MODE: Verification email for ${to} =====`);
    console.log(`[Email] Verification link: ${verificationLink}`);
    console.log(`[Email] Original BA URL: ${url}`);
    console.log(`[Email] =====================================================`);
    return;
  }

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Verify Your Email - College Major Database</title>
</head>
<body style="margin: 0; padding: 0; background-color: #f8fafc; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color: #f8fafc; padding: 40px 0;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width: 600px; background-color: #ffffff; border-radius: 16px; overflow: hidden; box-shadow: 0 4px 6px rgba(0,0,0,0.05);">
          <!-- Header -->
          <tr>
            <td style="background: linear-gradient(135deg, #1e40af, #3b82f6); padding: 32px 24px; text-align: center;">
              <div style="display: inline-flex; align-items: center; justify-content: center; width: 56px; height: 56px; background-color: rgba(255,255,255,0.2); border-radius: 16px; margin-bottom: 16px;">
                <span style="font-size: 28px;">🎓</span>
              </div>
              <h1 style="margin: 0; color: #ffffff; font-size: 24px; font-weight: 800; letter-spacing: -0.02em;">
                College Major Database
              </h1>
              <p style="margin: 4px 0 0; color: rgba(255,255,255,0.85); font-size: 14px;">
                高校毕业生薪资与行业人才分析系统
              </p>
            </td>
          </tr>
          <!-- Body -->
          <tr>
            <td style="padding: 40px 32px;">
              <h2 style="margin: 0 0 16px; color: #0f172a; font-size: 20px; font-weight: 700;">
                Hi ${safeDisplayName},
              </h2>
              <p style="margin: 0 0 24px; color: #475569; font-size: 16px; line-height: 1.6;">
                Thanks for signing up! Please verify your email address to unlock full access to major comparisons, university maps, and career analytics.
              </p>
              <!-- CTA Button -->
              <table role="presentation" cellpadding="0" cellspacing="0" style="margin: 32px 0;">
                <tr>
                  <td style="border-radius: 12px; background: linear-gradient(135deg, #2563eb, #1d4ed8);">
                    <a href="${safeVerificationLink}"
                       style="display: inline-block; padding: 14px 32px; color: #ffffff; font-size: 16px; font-weight: 700; text-decoration: none; border-radius: 12px;">
                      Verify Email Address
                    </a>
                  </td>
                </tr>
              </table>
              <p style="margin: 0 0 8px; color: #94a3b8; font-size: 13px;">
                Or copy and paste this link into your browser:
              </p>
              <p style="margin: 0; color: #3b82f6; font-size: 13px; word-break: break-all;">
                ${safeVerificationLink}
              </p>
            </td>
          </tr>
          <!-- Footer -->
          <tr>
            <td style="padding: 24px 32px; background-color: #f1f5f9; text-align: center; border-top: 1px solid #e2e8f0;">
              <p style="margin: 0 0 8px; color: #64748b; font-size: 12px;">
                If you didn't create an account, you can safely ignore this email.
              </p>
              <p style="margin: 0; color: #94a3b8; font-size: 11px;">
                College Major Database &copy; 2026. All rights reserved.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>
  `.trim();

  const text = `
Verify Your Email - College Major Database
===========================================

Hi ${displayName},

Thanks for signing up! Please verify your email address by clicking the link below:

${verificationLink}

If you didn't create an account, you can safely ignore this email.

College Major Database - 2026
  `.trim();

  await transporter.sendMail({
    from: process.env.EMAIL_FROM || 'noreply@collegemajor.edu',
    to,
    subject: 'Verify your email - College Major Database',
    html,
    text,
  });
}

/**
 * Send a password reset email with branded HTML template.
 */
export async function sendResetPasswordEmail(
  transporter: Transporter<SentMessageInfo>,
  isDevMode: boolean,
  to: string,
  resetLink: string,
  _originalUrl?: string,
  userName?: string,
): Promise<void> {
  const displayName = userName || 'User';
  const safeDisplayName = escapeHtml(displayName);
  const safeResetLink = escapeHtml(resetLink);

  if (isDevMode) {
    console.log(`[Email] ===== DEV MODE: Password reset email for ${to} =====`);
    console.log(`[Email] Reset link: ${resetLink}`);
    console.log(`[Email] =====================================================`);
    return;
  }

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Reset Your Password - College Major Database</title>
</head>
<body style="margin: 0; padding: 0; background-color: #f8fafc; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color: #f8fafc; padding: 40px 0;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width: 600px; background-color: #ffffff; border-radius: 16px; overflow: hidden; box-shadow: 0 4px 6px rgba(0,0,0,0.05);">
          <!-- Header -->
          <tr>
            <td style="background: linear-gradient(135deg, #1e40af, #3b82f6); padding: 32px 24px; text-align: center;">
              <div style="display: inline-flex; align-items: center; justify-content: center; width: 56px; height: 56px; background-color: rgba(255,255,255,0.2); border-radius: 16px; margin-bottom: 16px;">
                <span style="font-size: 28px;">🔒</span>
              </div>
              <h1 style="margin: 0; color: #ffffff; font-size: 24px; font-weight: 800; letter-spacing: -0.02em;">
                College Major Database
              </h1>
              <p style="margin: 4px 0 0; color: rgba(255,255,255,0.85); font-size: 14px;">
                Password Reset Request
              </p>
            </td>
          </tr>
          <!-- Body -->
          <tr>
            <td style="padding: 40px 32px;">
              <h2 style="margin: 0 0 16px; color: #0f172a; font-size: 20px; font-weight: 700;">
                Hi ${safeDisplayName},
              </h2>
              <p style="margin: 0 0 24px; color: #475569; font-size: 16px; line-height: 1.6;">
                We received a request to reset your password. Click the button below to set a new password. This link expires in 1 hour.
              </p>
              <!-- CTA Button -->
              <table role="presentation" cellpadding="0" cellspacing="0" style="margin: 32px 0;">
                <tr>
                  <td style="border-radius: 12px; background: linear-gradient(135deg, #2563eb, #1d4ed8);">
                    <a href="${safeResetLink}"
                       style="display: inline-block; padding: 14px 32px; color: #ffffff; font-size: 16px; font-weight: 700; text-decoration: none; border-radius: 12px;">
                      Reset Password
                    </a>
                  </td>
                </tr>
              </table>
              <p style="margin: 0 0 8px; color: #94a3b8; font-size: 13px;">
                Or copy and paste this link into your browser:
              </p>
              <p style="margin: 0; color: #3b82f6; font-size: 13px; word-break: break-all;">
                ${safeResetLink}
              </p>
            </td>
          </tr>
          <!-- Footer -->
          <tr>
            <td style="padding: 24px 32px; background-color: #f1f5f9; text-align: center; border-top: 1px solid #e2e8f0;">
              <p style="margin: 0 0 8px; color: #64748b; font-size: 12px;">
                If you didn't request this, you can safely ignore this email.
              </p>
              <p style="margin: 0; color: #94a3b8; font-size: 11px;">
                College Major Database &copy; 2026. All rights reserved.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>
  `.trim();

  const text = `
Reset Your Password - College Major Database
==============================================

Hi ${displayName},

We received a request to reset your password. Click the link below to set a new password. This link expires in 1 hour:

${resetLink}

If you didn't request this, you can safely ignore this email.

College Major Database - 2026
  `.trim();

  await transporter.sendMail({
    from: process.env.EMAIL_FROM || 'noreply@collegemajor.edu',
    to,
    subject: 'Reset your password - College Major Database',
    html,
    text,
  });
}

export type EmailOtpPurpose = 'sign-in' | 'email-verification' | 'forget-password' | 'change-email';

/**
 * Send a 6-digit verification / sign-in OTP email.
 * Silently skips internal placeholder emails (`*@users.collegeflow.local`).
 */
export async function sendEmailOtp(
  transporter: Transporter<SentMessageInfo>,
  isDevMode: boolean,
  to: string,
  otp: string,
  type: EmailOtpPurpose = 'sign-in',
): Promise<void> {
  if (to.toLowerCase().endsWith('@users.collegeflow.local')) {
    console.warn(`[Email] Skipped sending OTP to internal placeholder email: ${to}`);
    return;
  }

  const purposeLabels: Record<EmailOtpPurpose, { en: string; zh: string }> = {
    'sign-in': { en: 'Sign-In Verification Code', zh: '登录验证码' },
    'email-verification': { en: 'Email Verification Code', zh: '邮箱验证码' },
    'forget-password': { en: 'Password Reset Code', zh: '重置密码验证码' },
    'change-email': { en: 'Change Email Verification Code', zh: '更换邮箱验证码' },
  };
  const label = purposeLabels[type] || purposeLabels['sign-in'];
  const safeOtp = escapeHtml(otp);

  if (isDevMode) {
    console.log(`[Email] ===== DEV MODE: Email OTP (${type}) for ${to} =====`);
    console.log(`[Email] OTP Code: ${otp} (expires in 5 minutes)`);
    console.log(`[Email] =====================================================`);
    return;
  }

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(label.en)} - CollegeFlow</title>
</head>
<body style="margin: 0; padding: 0; background-color: #f8fafc; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color: #f8fafc; padding: 40px 0;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width: 560px; background-color: #ffffff; border-radius: 16px; overflow: hidden; box-shadow: 0 4px 6px rgba(0,0,0,0.05);">
          <tr>
            <td style="background: linear-gradient(135deg, #1e40af, #3b82f6); padding: 28px 24px; text-align: center;">
              <h1 style="margin: 0; color: #ffffff; font-size: 22px; font-weight: 800;">CollegeFlow</h1>
              <p style="margin: 6px 0 0; color: rgba(255,255,255,0.88); font-size: 13px;">${escapeHtml(label.zh)} · ${escapeHtml(label.en)}</p>
            </td>
          </tr>
          <tr>
            <td style="padding: 32px 28px; text-align: center;">
              <p style="margin: 0 0 12px; color: #334155; font-size: 14px; line-height: 1.6;">
                您的验证码如下（5 分钟内有效）：<br/>
                Use the verification code below (valid for 5 minutes):
              </p>
              <div style="display: inline-block; margin: 16px 0 20px; padding: 16px 28px; background-color: #f1f5f9; border: 1px solid #cbd5e1; border-radius: 12px; font-size: 30px; font-weight: 800; letter-spacing: 8px; color: #0f172a; font-family: ui-monospace, SFMono-Regular, Menlo, monospace;">
                ${safeOtp}
              </div>
              <p style="margin: 0; color: #64748b; font-size: 12px; line-height: 1.5;">
                如果这不是您的操作，请忽略此邮件。<br/>
                If you didn't request this code, you can safely ignore this email.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>
  `.trim();

  const text = [
    `CollegeFlow - ${label.zh} / ${label.en}`,
    '',
    `Your verification code: ${otp}`,
    'This code expires in 5 minutes.',
    '',
    "If you didn't request this code, you can safely ignore this email.",
  ].join('\n');

  await transporter.sendMail({
    from: process.env.EMAIL_FROM || 'CollegeFlow <noreply@collegeflow.local>',
    to,
    subject: `${otp} — ${label.zh} | ${label.en} (CollegeFlow)`,
    html,
    text,
  });
}
