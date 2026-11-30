/**
 * @intent: Cryptographic webhook signature verification for Standard Webhooks (Dodo) and Paddle Billing v2.
 * @hard-gate: Use timing-safe comparison and enforce replay timestamp window on all raw request bodies.
 */
import crypto from 'crypto';
import type { WebhookHeaders } from './types';

export function getHeaderValue(headers: WebhookHeaders, name: string): string | undefined {
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) {
      return Array.isArray(v) ? v[0] : v;
    }
  }
  return undefined;
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function isTimestampValid(tsRaw: string, toleranceSec: number, nowSec = Math.floor(Date.now() / 1000)): boolean {
  if (!/^\d+$/.test(tsRaw)) return false;
  const ts = Number.parseInt(tsRaw, 10);
  if (!Number.isSafeInteger(ts)) return false;
  return Math.abs(nowSec - ts) <= toleranceSec;
}

export function verifyStandardWebhookSignature(
  rawBody: Buffer | string,
  headers: WebhookHeaders,
  secret: string,
  toleranceSec = 300,
): boolean {
  if (!secret) return false;
  const webhookId = getHeaderValue(headers, 'webhook-id');
  const webhookTimestamp = getHeaderValue(headers, 'webhook-timestamp');
  const webhookSignature = getHeaderValue(headers, 'webhook-signature');

  if (!webhookId || !webhookTimestamp || !webhookSignature) return false;
  if (!isTimestampValid(webhookTimestamp, toleranceSec)) return false;

  const strippedSecret = secret.startsWith('whsec_') ? secret.slice('whsec_'.length) : secret;
  const secretBytes = Buffer.from(strippedSecret, 'base64');
  if (secretBytes.length === 0) return false;

  const bodyStr = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : rawBody;
  const signedPayload = `${webhookId}.${webhookTimestamp}.${bodyStr}`;
  const expectedSig = crypto.createHmac('sha256', secretBytes).update(signedPayload, 'utf8').digest('base64');

  const candidates = webhookSignature.trim().split(/\s+/);
  for (const token of candidates) {
    const commaIdx = token.indexOf(',');
    if (commaIdx <= 0) continue;
    const version = token.slice(0, commaIdx);
    const sig = token.slice(commaIdx + 1);
    if (version === 'v1' && timingSafeEqualStr(sig, expectedSig)) {
      return true;
    }
  }
  return false;
}

export function verifyPaddleSignature(
  rawBody: Buffer | string,
  signatureHeader: string | undefined,
  secret: string,
  toleranceSec = 300,
): boolean {
  if (!secret || !signatureHeader) return false;

  let ts: string | null = null;
  const h1Values: string[] = [];

  for (const part of signatureHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (key === 'ts') ts = val;
    else if (key === 'h1' && val) h1Values.push(val);
  }

  if (!ts || h1Values.length === 0) return false;
  if (!isTimestampValid(ts, toleranceSec)) return false;

  const bodyStr = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : rawBody;
  const expectedHex = crypto.createHmac('sha256', secret).update(`${ts}:${bodyStr}`, 'utf8').digest('hex');

  return h1Values.some((sig) => timingSafeEqualStr(sig, expectedHex));
}
