/**
 * @intent: Account security settings tab managing connected multi-channel login methods (link/unlink OAuth, email/phone status) and password updates.
 * @adr-decision: [ADR-007] Surface anti-lockout unlink errors (`LAST_AUTH_METHOD`) and render Phase 2 WeChat/Phone entries as reserved until configured.
 */
import { useState, useEffect, useCallback } from 'react';
import {
  Lock,
  Check,
  AlertCircle,
  Link2,
  Unlink,
  Mail,
  Smartphone,
  ShieldCheck,
} from 'lucide-react';
import { localize } from '../../utils/exploreDisplay';
import {
  fetchLinkedAccounts,
  startSocialAccountLink,
  unlinkConnectedAccount,
  type LinkedAccountsResponse,
  type SocialProviderId,
} from '../../utils/authClient';
import { getProviderLabel, renderProviderIcon } from '../AuthProviderButtons';

interface SecurityTabProps {
  language: 'zh' | 'zht' | 'en';
}

export default function SecurityTab({ language }: SecurityTabProps) {
  const [linkedData, setLinkedData] = useState<LinkedAccountsResponse | null>(null);
  const [loadingAccounts, setLoadingAccounts] = useState(true);
  const [accountBusy, setAccountBusy] = useState<string | null>(null);
  const [accountError, setAccountError] = useState('');
  const [accountNotice, setAccountNotice] = useState('');

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState('');

  const t = (zh: string, en: string) => localize(language, zh, en);

  const loadLinkedAccounts = useCallback(async () => {
    setLoadingAccounts(true);
    const data = await fetchLinkedAccounts();
    setLinkedData(data);
    setLoadingAccounts(false);
  }, []);

  useEffect(() => {
    loadLinkedAccounts();
  }, [loadLinkedAccounts]);

  const handleLinkProvider = async (provider: SocialProviderId) => {
    setAccountError('');
    setAccountNotice('');
    setAccountBusy(provider);
    const res = await startSocialAccountLink(provider, window.location.href);
    if (!res.ok) {
      setAccountError(res.error || t('绑定失败，请稍后重试。', 'Failed to link account.'));
      setAccountBusy(null);
    }
  };

  const handleUnlinkProvider = async (providerId: string, accountId?: string) => {
    setAccountError('');
    setAccountNotice('');
    setAccountBusy(providerId);
    const res = await unlinkConnectedAccount(providerId, accountId);
    setAccountBusy(null);

    if (!res.ok) {
      if (res.code === 'LAST_AUTH_METHOD') {
        setAccountError(
          t(
            '无法解绑最后一种可用登录方式，请先绑定其他账号或验证邮箱。',
            'Cannot unlink your last remaining sign-in method. Link another provider or verify an email first.',
          ),
        );
      } else {
        setAccountError(res.error || t('解绑失败，请稍后重试。', 'Failed to unlink account.'));
      }
      return;
    }

    setAccountNotice(t('已成功解除绑定。', 'Account unlinked successfully.'));
    await loadLinkedAccounts();
  };

  const handleSave = async () => {
    setError('');
    setSuccess(false);

    if (newPassword.length < 8) {
      return setError(t('新密码至少需要8个字符', 'New password must be at least 8 characters'));
    }
    if (newPassword !== confirmPassword) {
      return setError(t('两次输入的新密码不一致', 'New passwords do not match'));
    }
    if (!currentPassword) {
      return setError(t('请输入当前密码', 'Please enter your current password'));
    }

    setSaving(true);

    try {
      const res = await fetch('/api/users/me/password', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ currentPassword, newPassword }),
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Failed to change password');
      }

      setSuccess(true);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setTimeout(() => setSuccess(false), 3000);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Unknown error');
    } finally {
      setSaving(false);
    }
  };

  const inputClass =
    'w-full px-3 py-2.5 bg-white border border-slate-200 rounded-xl text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 transition-all';
  const labelClass = 'block text-xs font-semibold text-slate-600 mb-1.5';

  const socialProvidersOrder: SocialProviderId[] =
    language === 'en'
      ? ['google', 'apple', 'facebook', 'wechat']
      : ['wechat', 'google', 'apple', 'facebook'];

  const isProviderEnabled = (provider: SocialProviderId): boolean => {
    if (!linkedData) return false;
    if (provider === 'wechat') return linkedData.capabilities.wechat.enabled;
    return linkedData.capabilities[provider];
  };

  return (
    <div className="space-y-7">
      {/* Connected Login Methods Section */}
      <div className="space-y-3">
        <div>
          <h3 className="text-sm font-bold text-slate-900 mb-1 flex items-center gap-1.5">
            <Link2 className="w-4 h-4 text-blue-600" />
            {t('已绑定登录方式', 'Connected Accounts')}
          </h3>
          <p className="text-xs text-slate-500">
            {t(
              '绑定多个登录方式后，可随时切换登录并保障账号安全（至少保留 1 种可用登录方式）',
              'Link multiple sign-in methods to access your account from any device (at least 1 active method is required).',
            )}
          </p>
        </div>

        {accountError && (
          <div className="flex items-center gap-2 p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{accountError}</span>
          </div>
        )}

        {accountNotice && (
          <div className="flex items-center gap-2 p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-700">
            <Check className="w-4 h-4 shrink-0" />
            <span>{accountNotice}</span>
          </div>
        )}

        {loadingAccounts ? (
          <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-500">
            {t('正在加载已绑定登录方式...', 'Loading connected accounts...')}
          </div>
        ) : linkedData ? (
          <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white overflow-hidden">
            {/* Email Row */}
            <div className="flex items-center justify-between px-4 py-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                  <Mail className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-800">{t('邮箱', 'Email')}</div>
                  <div className="text-[11px] text-slate-500 truncate">
                    {linkedData.hasRealEmail && linkedData.email
                      ? linkedData.email
                      : t('未绑定真实邮箱', 'No email linked')}
                  </div>
                </div>
              </div>
              {linkedData.hasRealEmail ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                  <ShieldCheck className="w-3 h-3" />
                  {linkedData.emailVerified ? t('已验证', 'Verified') : t('已绑定', 'Linked')}
                </span>
              ) : (
                <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 text-slate-500 shrink-0">
                  {t('未绑定', 'Not linked')}
                </span>
              )}
            </div>

            {/* Phone Row */}
            <div className="flex items-center justify-between px-4 py-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-slate-100 text-slate-600 flex items-center justify-center shrink-0">
                  <Smartphone className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-800">{t('手机号', 'Phone Number')}</div>
                  <div className="text-[11px] text-slate-500 truncate">
                    {linkedData.phoneNumber
                      ? linkedData.phoneNumber
                      : linkedData.capabilities.phoneOtp.enabled
                        ? t('未绑定手机号', 'No phone number linked')
                        : t('即将开放（短信通道配置中）', 'Coming soon (SMS channel reserved)')}
                  </div>
                </div>
              </div>
              {linkedData.phoneNumber ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                  <ShieldCheck className="w-3 h-3" />
                  {linkedData.phoneNumberVerified ? t('已验证', 'Verified') : t('已绑定', 'Linked')}
                </span>
              ) : (
                <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 text-slate-500 shrink-0">
                  {linkedData.capabilities.phoneOtp.enabled
                    ? t('未绑定', 'Not linked')
                    : t('即将开放', 'Reserved')}
                </span>
              )}
            </div>

            {/* Social OAuth Providers */}
            {socialProvidersOrder.map((provider) => {
              const connected = linkedData.accounts.find((a) => a.providerId === provider);
              const enabled = isProviderEnabled(provider);
              const busy = accountBusy === provider;

              return (
                <div key={provider} className="flex items-center justify-between px-4 py-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-center shrink-0">
                      {renderProviderIcon(provider, 'w-4 h-4')}
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-800">
                        {getProviderLabel(provider, language)}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {connected
                          ? t('已绑定第三方账号', 'Connected')
                          : enabled
                            ? t('未绑定', 'Not connected')
                            : provider === 'wechat'
                              ? t('即将开放（微信开放平台预留）', 'Coming soon (WeChat reserved)')
                              : t('暂未配置', 'Not configured')}
                      </div>
                    </div>
                  </div>

                  {connected ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleUnlinkProvider(provider, connected.accountId)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 text-xs font-semibold text-slate-600 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <Unlink className="w-3 h-3" />
                      {busy ? t('处理中...', 'Working...') : t('解绑', 'Unlink')}
                    </button>
                  ) : enabled ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleLinkProvider(provider)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <Link2 className="w-3 h-3" />
                      {busy ? t('跳转中...', 'Linking...') : t('绑定', 'Connect')}
                    </button>
                  ) : (
                    <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 text-slate-400">
                      {provider === 'wechat' ? t('即将开放', 'Reserved') : t('未启用', 'Disabled')}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        ) : null}
      </div>

      {/* Divider */}
      <div className="border-t border-slate-200" />

      {/* Change Password Section */}
      <div className="space-y-5">
        <div>
          <h3 className="text-sm font-bold text-slate-900 mb-1">{t('修改密码', 'Change Password')}</h3>
          <p className="text-xs text-slate-500">
            {t('为了账号安全，请定期更换密码', 'For security, change your password regularly')}
          </p>
        </div>

        {error && (
          <div className="flex items-center gap-2 p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700">
            <AlertCircle className="w-4 h-4 shrink-0" />
            {error}
          </div>
        )}

        {success && (
          <div className="flex items-center gap-2 p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-700">
            <Check className="w-4 h-4 shrink-0" />
            {t('密码修改成功', 'Password changed successfully')}
          </div>
        )}

        <div>
          <label className={labelClass}>{t('当前密码', 'Current Password')}</label>
          <input
            type="password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            className={inputClass}
            placeholder={t('输入当前密码', 'Enter current password')}
          />
        </div>

        <div>
          <label className={labelClass}>{t('新密码', 'New Password')}</label>
          <input
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            className={inputClass}
            placeholder={t('至少8个字符', 'At least 8 characters')}
          />
          <p className="text-[10px] text-slate-400 mt-1">
            {newPassword.length > 0 && newPassword.length < 8
              ? t(`还需要 ${8 - newPassword.length} 个字符`, `Need ${8 - newPassword.length} more characters`)
              : newPassword.length >= 8
                ? t('密码长度符合要求', 'Password length meets requirements')
                : ''}
          </p>
        </div>

        <div>
          <label className={labelClass}>{t('确认新密码', 'Confirm New Password')}</label>
          <input
            type="password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            className={inputClass}
            placeholder={t('再次输入新密码', 'Re-enter new password')}
          />
          {confirmPassword && newPassword !== confirmPassword && (
            <p className="text-[10px] text-rose-500 mt-1">{t('两次密码输入不一致', 'Passwords do not match')}</p>
          )}
        </div>

        <button
          onClick={handleSave}
          disabled={saving}
          className="w-full flex items-center justify-center gap-2 px-4 py-3 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-300 text-white rounded-xl text-sm font-bold transition-all cursor-pointer disabled:cursor-not-allowed"
        >
          {saving ? (
            <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
          ) : (
            <Lock className="w-4 h-4" />
          )}
          {saving ? t('修改中...', 'Updating...') : t('修改密码', 'Change Password')}
        </button>
      </div>
    </div>
  );
}
