/**
 * @intent Client-side URL validation, open-redirect prevention, and storage cleanup helpers (PRD-603).
 */

const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]/;

export function assertSafeUrl(
  raw: unknown,
  opts?: {
    sameOriginOnly?: boolean;
    allowedProtocols?: string[];
  },
): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || CONTROL_CHARS_RE.test(trimmed)) return null;
  // Reject protocol-relative redirects to external hosts unless resolved intentionally against base origin
  if (trimmed.startsWith('//') || trimmed.startsWith('\\\\') || trimmed.includes('\\')) {
    return null;
  }

  const baseOrigin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://collegeflow.app';

  try {
    const parsed = new URL(trimmed, baseOrigin);
    const allowedProtocols = opts?.allowedProtocols ?? ['http:', 'https:'];
    if (!allowedProtocols.includes(parsed.protocol)) {
      return null;
    }
    if (opts?.sameOriginOnly && parsed.origin !== baseOrigin) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function isSafeRelativeRedirect(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || !trimmed.startsWith('/')) return null;
  if (trimmed.startsWith('//') || trimmed.startsWith('/\\') || trimmed.includes('\\') || CONTROL_CHARS_RE.test(trimmed)) {
    return null;
  }
  try {
    const dummyOrigin = 'https://collegeflow.local';
    const parsed = new URL(trimmed, dummyOrigin);
    if (parsed.origin !== dummyOrigin) return null;
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return null;
  }
}

const CLIENT_USER_STORAGE_KEYS = [
  'favorited_majors',
  'preferred_uni_id',
  'preferred_school_id',
  'collegeflow_discovery_chat_v1',
  'collegeflow_background_v1',
  'collegeflow_shortlist_v1',
];

export function clearClientUserStorage(): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      for (const key of CLIENT_USER_STORAGE_KEYS) {
        window.localStorage.removeItem(key);
      }
    }
  } catch {
    // Ignore storage quota / privacy mode failures
  }
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.clear();
    }
  } catch {
    // Ignore storage quota / privacy mode failures
  }
}
