/**
 * @intent: Phase 2 reserved WeChat Open Platform Website QR Login (snsapi_login) adapter for Better Auth genericOAuth (ADR-007).
 * @adr-decision: ADR-007 — Normalize WeChat non-standard appid/secret token exchange and map unionid (fallback openid) into unified Better Auth accounts.
 */

import type { GenericOAuthConfig } from 'better-auth/plugins';

export const WECHAT_PROVIDER_ID = 'wechat';

interface WeChatTokenResponse {
  access_token?: string;
  expires_in?: number;
  refresh_token?: string;
  openid?: string;
  scope?: string;
  unionid?: string;
  errcode?: number;
  errmsg?: string;
}

interface WeChatUserInfoResponse {
  openid?: string;
  nickname?: string;
  headimgurl?: string;
  unionid?: string;
  errcode?: number;
  errmsg?: string;
}

/**
 * Build a Better Auth GenericOAuthConfig for WeChat Open Platform QR login
 * when WECHAT_OPEN_APP_ID and WECHAT_OPEN_APP_SECRET are configured.
 */
export function createWeChatOAuthConfig(
  placeholderEmailDomain: string,
  env: NodeJS.ProcessEnv = process.env,
): GenericOAuthConfig | null {
  const appId = env.WECHAT_OPEN_APP_ID?.trim();
  const appSecret = env.WECHAT_OPEN_APP_SECRET?.trim();
  if (!appId || !appSecret) return null;

  return {
    providerId: WECHAT_PROVIDER_ID,
    clientId: appId,
    clientSecret: appSecret,
    authorizationUrl: 'https://open.weixin.qq.com/connect/qrconnect',
    tokenUrl: 'https://api.weixin.qq.com/sns/oauth2/access_token',
    userInfoUrl: 'https://api.weixin.qq.com/sns/userinfo',
    scopes: ['snsapi_login'],
    authorizationUrlParams: {
      appid: appId,
    },
    async getToken({ code }) {
      const tokenUrl = new URL('https://api.weixin.qq.com/sns/oauth2/access_token');
      tokenUrl.searchParams.set('appid', appId);
      tokenUrl.searchParams.set('secret', appSecret);
      tokenUrl.searchParams.set('code', code);
      tokenUrl.searchParams.set('grant_type', 'authorization_code');

      const res = await fetch(tokenUrl.toString());
      const text = await res.text();
      const data = JSON.parse(text) as WeChatTokenResponse;

      if (!res.ok || data.errcode || !data.access_token || !data.openid) {
        throw new Error(`WeChat OAuth token exchange failed: ${data.errmsg || res.statusText}`);
      }

      return {
        accessToken: data.access_token,
        refreshToken: data.refresh_token,
        accessTokenExpiresAt: data.expires_in
          ? new Date(Date.now() + data.expires_in * 1000)
          : undefined,
        scopes: data.scope ? data.scope.split(',') : ['snsapi_login'],
        raw: data as unknown as Record<string, unknown>,
      };
    },
    async getUserInfo(tokens) {
      const raw = (tokens.raw || {}) as WeChatTokenResponse;
      const openid = raw.openid;
      const accessToken = tokens.accessToken;
      if (!openid || !accessToken) return null;

      const userInfoUrl = new URL('https://api.weixin.qq.com/sns/userinfo');
      userInfoUrl.searchParams.set('access_token', accessToken);
      userInfoUrl.searchParams.set('openid', openid);
      userInfoUrl.searchParams.set('lang', 'zh_CN');

      const res = await fetch(userInfoUrl.toString());
      const text = await res.text();
      const profile = JSON.parse(text) as WeChatUserInfoResponse;

      if (!res.ok || profile.errcode) {
        throw new Error(`WeChat userinfo fetch failed: ${profile.errmsg || res.statusText}`);
      }

      // Prefer UnionID so future H5 / Mini Program logins unify to the same user.
      const stableId = profile.unionid || raw.unionid || profile.openid || openid;
      const safeId = stableId.replace(/[^a-zA-Z0-9_-]/g, '');

      return {
        id: stableId,
        name: profile.nickname || '微信用户',
        email: `wx_${safeId}@${placeholderEmailDomain}`,
        emailVerified: false,
        image: profile.headimgurl || undefined,
      };
    },
  };
}
