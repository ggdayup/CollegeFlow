/**
 * @intent: Phase 2 reserved SMS OTP provider abstraction for China domestic (+86) and international phone auth (ADR-007).
 * @adr-decision: ADR-007 — Ship DevConsoleSmsProvider in Phase 1; activate Aliyun/Tencent via SMS_PROVIDER env once enterprise SMS signatures are approved.
 */

export type SmsProviderKind = 'console' | 'aliyun' | 'tencent';

export interface SmsProvider {
  readonly name: SmsProviderKind;
  sendOtp(phoneE164: string, code: string, locale?: 'zh' | 'en'): Promise<void>;
}

/** Normalize phone input to E.164-like format (defaults 11-digit Mainland numbers to +86). */
export function normalizePhoneE164(raw: string): string {
  const cleaned = raw.trim().replace(/[\s()-]/g, '');
  if (/^1[3-9]\d{9}$/.test(cleaned)) {
    return `+86${cleaned}`;
  }
  if (/^\+[1-9]\d{6,14}$/.test(cleaned)) {
    return cleaned;
  }
  return cleaned;
}

/** Validate normalized E.164 phone number. */
export function isValidPhoneE164(phone: string): boolean {
  return /^\+[1-9]\d{6,14}$/.test(normalizePhoneE164(phone));
}

export class DevConsoleSmsProvider implements SmsProvider {
  readonly name: SmsProviderKind = 'console';

  async sendOtp(phoneE164: string, code: string, locale: 'zh' | 'en' = 'zh'): Promise<void> {
    console.log(`[SMS] ===== DEV CONSOLE OTP (${locale}) =====`);
    console.log(`[SMS] To: ${phoneE164}`);
    console.log(`[SMS] Code: ${code} (valid 5 minutes)`);
    console.log(`[SMS] ======================================`);
  }
}

export class AliyunSmsProvider implements SmsProvider {
  readonly name: SmsProviderKind = 'aliyun';

  constructor(
    private readonly config: {
      accessKeyId: string;
      accessKeySecret: string;
      signName: string;
      templateCode: string;
    },
  ) {}

  async sendOtp(phoneE164: string, code: string): Promise<void> {
    if (!this.config.accessKeyId || !this.config.accessKeySecret || !this.config.signName || !this.config.templateCode) {
      throw new Error(
        'Aliyun SMS provider is not fully configured (requires ALIYUN_SMS_ACCESS_KEY_ID, ALIYUN_SMS_ACCESS_KEY_SECRET, ALIYUN_SMS_SIGN_NAME, ALIYUN_SMS_TEMPLATE_CODE).',
      );
    }
    // Reserved Phase 2 hook: invoke Aliyun Dysmsapi SendSms once Mainland signature is approved.
    throw new Error(`Aliyun SMS dispatch stub reached for ${phoneE164} (code length ${code.length}). Install @alicloud/dysmsapi20170525 when activating Phase 2.`);
  }
}

export class TencentSmsProvider implements SmsProvider {
  readonly name: SmsProviderKind = 'tencent';

  constructor(
    private readonly config: {
      secretId: string;
      secretKey: string;
      sdkAppId: string;
      signName: string;
      templateId: string;
    },
  ) {}

  async sendOtp(phoneE164: string, code: string): Promise<void> {
    if (!this.config.secretId || !this.config.secretKey || !this.config.sdkAppId || !this.config.signName || !this.config.templateId) {
      throw new Error(
        'Tencent SMS provider is not fully configured (requires TENCENT_SMS_SECRET_ID, TENCENT_SMS_SECRET_KEY, TENCENT_SMS_APP_ID, TENCENT_SMS_SIGN_NAME, TENCENT_SMS_TEMPLATE_ID).',
      );
    }
    // Reserved Phase 2 hook: invoke Tencent Cloud SMS SendSms once Mainland signature is approved.
    throw new Error(`Tencent SMS dispatch stub reached for ${phoneE164} (code length ${code.length}). Install tencentcloud-sdk-nodejs-sms when activating Phase 2.`);
  }
}

export function isPhoneOtpEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const provider = (env.SMS_PROVIDER || '').trim().toLowerCase();
  if (provider === 'aliyun') {
    return Boolean(
      env.ALIYUN_SMS_ACCESS_KEY_ID &&
      env.ALIYUN_SMS_ACCESS_KEY_SECRET &&
      env.ALIYUN_SMS_SIGN_NAME &&
      env.ALIYUN_SMS_TEMPLATE_CODE,
    );
  }
  if (provider === 'tencent') {
    return Boolean(
      env.TENCENT_SMS_SECRET_ID &&
      env.TENCENT_SMS_SECRET_KEY &&
      env.TENCENT_SMS_APP_ID &&
      env.TENCENT_SMS_SIGN_NAME &&
      env.TENCENT_SMS_TEMPLATE_ID,
    );
  }
  // Explicitly allow dev console phone OTP testing when SMS_DEV_ENABLE=true
  return env.SMS_DEV_ENABLE === 'true';
}

export function createSmsProvider(env: NodeJS.ProcessEnv = process.env): SmsProvider {
  const provider = (env.SMS_PROVIDER || 'console').trim().toLowerCase();
  if (provider === 'aliyun') {
    return new AliyunSmsProvider({
      accessKeyId: env.ALIYUN_SMS_ACCESS_KEY_ID || '',
      accessKeySecret: env.ALIYUN_SMS_ACCESS_KEY_SECRET || '',
      signName: env.ALIYUN_SMS_SIGN_NAME || '',
      templateCode: env.ALIYUN_SMS_TEMPLATE_CODE || '',
    });
  }
  if (provider === 'tencent') {
    return new TencentSmsProvider({
      secretId: env.TENCENT_SMS_SECRET_ID || '',
      secretKey: env.TENCENT_SMS_SECRET_KEY || '',
      sdkAppId: env.TENCENT_SMS_APP_ID || '',
      signName: env.TENCENT_SMS_SIGN_NAME || '',
      templateId: env.TENCENT_SMS_TEMPLATE_ID || '',
    });
  }
  return new DevConsoleSmsProvider();
}
