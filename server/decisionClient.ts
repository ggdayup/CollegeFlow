/**
 * @intent: Zero-dependency native-fetch REST boundary client for Google Gemini Decisions API (`gemini-decision-1`).
 * @hard-gate: Hard-bound to `https://generativelanguage.googleapis.com/v1beta/decisions` with `x-goog-api-key`; never reuse `LLM_BASE_URL` or local proxies; scrub API key from every error/telemetry string; fail open (`{ ok: false, answers: null, telemetry }`) on unset key, kill-switch, timeout, HTTP 429/5xx, or malformed payload.
 * @rejected: Never upgrade `@google/genai` or add third-party SDK dependencies in Phase 1; never throw unhandled network/API errors to callers; never retry interactive requests by default (`maxRetries = 0`).
 *
 * Standalone scripts importing this module outside `server/server.ts` should load `.env.local` then `.env` via `dotenv` so `GEMINI_API_KEY` is populated in non-login shells; this module reads `process.env` lazily so tests setting `GEMINI_API_KEY=""` stay deterministic.
 */

export const DECISIONS_API_ENDPOINT =
  'https://generativelanguage.googleapis.com/v1beta/decisions';
export const DEFAULT_DECISION_MODEL = 'gemini-decision-1';
export const DEFAULT_DECISION_TIMEOUT_MS = 4_000;

export interface NoulQuestion {
  type: 'noul';
  instructions: string;
}

export interface ChoiceQuestion {
  type: 'choice';
  instructions: string;
  criteria: Record<string, string>;
}

export interface ScoreQuestion {
  type: 'score';
  instructions: string;
  criteria: string[];
}

export type DecisionQuestion = NoulQuestion | ChoiceQuestion | ScoreQuestion;

export interface NoulAnswer {
  type: 'noul';
  noul: number;
  confidence: number;
}

export interface ChoiceAnswer {
  type: 'choice';
  choice: string;
  confidence: number;
  probabilities?: Record<string, number>;
}

export interface ScoreAnswer {
  type: 'score';
  score: number;
  confidence: number;
  probabilities?: Record<string, number>;
  legend?: Record<string, string>;
}

export type DecisionAnswer = NoulAnswer | ChoiceAnswer | ScoreAnswer;

export type DecisionInputPart =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mime_type: string }
  | { type: 'document'; data: string; mime_type: string }
  | Record<string, unknown>;

export interface DecisionUsage {
  total_tokens?: number;
  total_input_tokens?: number;
  total_output_tokens?: number;
  input_tokens_by_modality?: Array<{ modality: string; tokens: number }>;
}

export interface DecisionCreateRequest {
  input: string | DecisionInputPart[];
  questions: Record<string, DecisionQuestion>;
  model?: string;
  timeoutMs?: number;
  maxRetries?: number;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}

export type DecisionFallbackReason =
  | 'disabled'
  | 'missing_api_key'
  | 'empty_questions'
  | 'aborted'
  | 'timeout'
  | 'rate_limited'
  | 'http_error'
  | 'network_error'
  | 'parse_error'
  | 'invalid_response';

export interface DecisionTelemetry {
  ok: boolean;
  model: string;
  latencyMs: number;
  questionCount: number;
  attempts: number;
  httpStatus?: number;
  inputTokens?: number;
  fallbackReason?: DecisionFallbackReason;
  errorDetail?: string;
}

export interface DecisionCreateResult {
  ok: boolean;
  answers: Record<string, DecisionAnswer> | null;
  telemetry: DecisionTelemetry;
  usage?: DecisionUsage;
}

function readApiKey(): string {
  return (process.env.GEMINI_API_KEY ?? '').trim();
}

function isEnabledFlag(): boolean {
  const raw = (process.env.DECISION_API_ENABLED ?? 'true').trim().toLowerCase();
  return raw !== 'false' && raw !== '0' && raw !== 'off';
}

function resolveDefaultTimeoutMs(): number {
  const raw = Number(
    process.env.DECISION_API_TIMEOUT_MS ?? process.env.DECISION_TIMEOUT_MS
  );
  if (Number.isFinite(raw) && raw >= 200 && raw <= 60_000) {
    return Math.round(raw);
  }
  return DEFAULT_DECISION_TIMEOUT_MS;
}

function resolveModel(requested?: string): string {
  const candidate = (requested ?? process.env.DECISION_MODEL ?? '').trim();
  return candidate || DEFAULT_DECISION_MODEL;
}

export function scrubSecretFromMessage(message: string, secret?: string): string {
  let cleaned = message;
  const activeSecret = (secret ?? readApiKey()).trim();
  if (activeSecret.length >= 6) {
    cleaned = cleaned.split(activeSecret).join('[REDACTED_KEY]');
  }
  cleaned = cleaned.replace(/([?&]key=)[^&\s"']+/gi, '$1[REDACTED_KEY]');
  cleaned = cleaned.replace(/(x-goog-api-key["':\s]+)[^\s"',}]+/gi, '$1[REDACTED_KEY]');
  cleaned = cleaned.replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[REDACTED_KEY]');
  return cleaned;
}

export interface DecisionRuntimeConfig {
  configured: boolean;
  enabledFlag: boolean;
  apiKeyPresent: boolean;
  model: string;
  timeoutMs: number;
}

export function isDecisionApiConfigured(): boolean {
  return isEnabledFlag() && readApiKey().length > 0;
}

export function getDecisionRuntimeConfig(): DecisionRuntimeConfig {
  const enabledFlag = isEnabledFlag();
  const apiKeyPresent = readApiKey().length > 0;
  return {
    configured: enabledFlag && apiKeyPresent,
    enabledFlag,
    apiKeyPresent,
    model: resolveModel(),
    timeoutMs: resolveDefaultTimeoutMs(),
  };
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

function normalizeAnswer(raw: unknown): DecisionAnswer | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const confidence =
    typeof rec.confidence === 'number' && Number.isFinite(rec.confidence)
      ? rec.confidence
      : undefined;

  if (
    (rec.type === 'noul' || typeof rec.noul === 'number') &&
    typeof rec.noul === 'number' &&
    Number.isFinite(rec.noul)
  ) {
    return {
      type: 'noul',
      noul: rec.noul,
      confidence: confidence ?? Math.max(rec.noul, 1 - rec.noul),
    };
  }

  if (
    (rec.type === 'choice' || typeof rec.choice === 'string') &&
    typeof rec.choice === 'string'
  ) {
    const probabilities =
      rec.probabilities && typeof rec.probabilities === 'object' && !Array.isArray(rec.probabilities)
        ? (rec.probabilities as Record<string, number>)
        : undefined;
    return {
      type: 'choice',
      choice: rec.choice,
      confidence: confidence ?? probabilities?.[rec.choice] ?? 0,
      ...(probabilities ? { probabilities } : {}),
    };
  }

  if (
    (rec.type === 'score' || typeof rec.score === 'number') &&
    typeof rec.score === 'number' &&
    Number.isFinite(rec.score)
  ) {
    const probabilities =
      rec.probabilities && typeof rec.probabilities === 'object' && !Array.isArray(rec.probabilities)
        ? (rec.probabilities as Record<string, number>)
        : undefined;
    const legend =
      rec.legend && typeof rec.legend === 'object' && !Array.isArray(rec.legend)
        ? (rec.legend as Record<string, string>)
        : undefined;
    return {
      type: 'score',
      score: rec.score,
      confidence: confidence ?? 0,
      ...(probabilities ? { probabilities } : {}),
      ...(legend ? { legend } : {}),
    };
  }

  return null;
}

function parseAnswersMap(
  raw: unknown
): Record<string, DecisionAnswer> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const parsed: Record<string, DecisionAnswer> = {};
  let validCount = 0;
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    const normalized = normalizeAnswer(val);
    if (normalized) {
      parsed[key] = normalized;
      validCount += 1;
    }
  }
  return validCount > 0 ? parsed : null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function callDecisionsApi(
  req: DecisionCreateRequest
): Promise<DecisionCreateResult> {
  const startedAt = Date.now();
  const model = resolveModel(req.model);
  const questionKeys = Object.keys(req.questions ?? {});
  const questionCount = questionKeys.length;

  const failOpen = (
    fallbackReason: DecisionFallbackReason,
    attempts: number,
    extra?: { httpStatus?: number; errorDetail?: string }
  ): DecisionCreateResult => ({
    ok: false,
    answers: null,
    telemetry: {
      ok: false,
      model,
      latencyMs: Date.now() - startedAt,
      questionCount,
      attempts,
      fallbackReason,
      ...(extra?.httpStatus !== undefined ? { httpStatus: extra.httpStatus } : {}),
      ...(extra?.errorDetail
        ? { errorDetail: scrubSecretFromMessage(extra.errorDetail) }
        : {}),
    },
  });

  if (!isEnabledFlag()) {
    return failOpen('disabled', 0);
  }

  const apiKey = readApiKey();
  if (!apiKey) {
    return failOpen('missing_api_key', 0);
  }

  if (questionCount === 0) {
    return failOpen('empty_questions', 0);
  }

  const timeoutMs =
    typeof req.timeoutMs === 'number' && Number.isFinite(req.timeoutMs) && req.timeoutMs > 0
      ? Math.round(req.timeoutMs)
      : resolveDefaultTimeoutMs();
  const maxRetries =
    typeof req.maxRetries === 'number' && Number.isFinite(req.maxRetries) && req.maxRetries > 0
      ? Math.min(3, Math.floor(req.maxRetries))
      : 0;
  const fetchFn = req.fetchImpl ?? globalThis.fetch;

  const payload = JSON.stringify({
    model,
    input: req.input,
    questions: req.questions,
  });

  if (req.signal?.aborted) {
    return failOpen('aborted', 0);
  }

  let lastReason: DecisionFallbackReason = 'network_error';
  let lastHttpStatus: number | undefined;
  let lastErrorDetail: string | undefined;

  for (let attempt = 1; attempt <= maxRetries + 1; attempt += 1) {
    if (req.signal?.aborted) {
      return failOpen('aborted', attempt - 1);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onExternalAbort = () => controller.abort();
    req.signal?.addEventListener('abort', onExternalAbort, { once: true });

    try {
      const response = await fetchFn(DECISIONS_API_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: payload,
        signal: controller.signal,
      });

      clearTimeout(timer);
      lastHttpStatus = response.status;

      if (!response.ok) {
        let bodySnippet = '';
        try {
          bodySnippet = (await response.text()).slice(0, 240);
        } catch {
          bodySnippet = '';
        }
        lastReason = response.status === 429 ? 'rate_limited' : 'http_error';
        lastErrorDetail = scrubSecretFromMessage(
          `HTTP ${response.status}${bodySnippet ? `: ${bodySnippet}` : ''}`,
          apiKey
        );

        if (attempt <= maxRetries && isRetryableStatus(response.status) && !req.signal?.aborted) {
          const backoffMs = Math.min(2_000, 250 * 2 ** (attempt - 1)) + Math.floor(Math.random() * 150);
          await sleep(backoffMs);
          continue;
        }

        return failOpen(lastReason, attempt, {
          httpStatus: lastHttpStatus,
          errorDetail: lastErrorDetail,
        });
      }

      let rawBody: string;
      try {
        rawBody = await response.text();
      } catch (err) {
        lastReason = req.signal?.aborted ? 'aborted' : 'parse_error';
        lastErrorDetail = scrubSecretFromMessage(
          err instanceof Error ? err.message : String(err),
          apiKey
        );
        return failOpen(lastReason, attempt, {
          httpStatus: response.status,
          errorDetail: lastErrorDetail,
        });
      }

      let data: Record<string, unknown>;
      try {
        const parsed = JSON.parse(rawBody);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return failOpen('invalid_response', attempt, {
            httpStatus: response.status,
            errorDetail: 'Response JSON is not an object',
          });
        }
        data = parsed as Record<string, unknown>;
      } catch (err) {
        return failOpen('parse_error', attempt, {
          httpStatus: response.status,
          errorDetail: scrubSecretFromMessage(
            err instanceof Error ? err.message : 'Invalid JSON',
            apiKey
          ),
        });
      }

      const answers = parseAnswersMap(data.answers);
      if (!answers) {
        return failOpen('invalid_response', attempt, {
          httpStatus: response.status,
          errorDetail: 'Missing or invalid answers map',
        });
      }

      const usage =
        data.usage && typeof data.usage === 'object' && !Array.isArray(data.usage)
          ? (data.usage as DecisionUsage)
          : undefined;
      const inputTokens =
        typeof usage?.total_input_tokens === 'number'
          ? usage.total_input_tokens
          : typeof usage?.total_tokens === 'number'
            ? usage.total_tokens
            : undefined;

      return {
        ok: true,
        answers,
        usage,
        telemetry: {
          ok: true,
          model,
          latencyMs: Date.now() - startedAt,
          questionCount,
          attempts: attempt,
          httpStatus: response.status,
          ...(inputTokens !== undefined ? { inputTokens } : {}),
        },
      };
    } catch (err) {
      clearTimeout(timer);
      const externallyAborted = Boolean(req.signal?.aborted);
      const isAbort =
        controller.signal.aborted ||
        (err instanceof Error && err.name === 'AbortError');
      lastReason = externallyAborted ? 'aborted' : isAbort ? 'timeout' : 'network_error';
      lastErrorDetail = scrubSecretFromMessage(
        err instanceof Error ? err.message : String(err),
        apiKey
      );

      if (!externallyAborted && attempt <= maxRetries) {
        const backoffMs = Math.min(2_000, 250 * 2 ** (attempt - 1)) + Math.floor(Math.random() * 150);
        await sleep(backoffMs);
        continue;
      }

      return failOpen(lastReason, attempt, {
        errorDetail: lastErrorDetail,
      });
    } finally {
      clearTimeout(timer);
      req.signal?.removeEventListener('abort', onExternalAbort);
    }
  }

  return failOpen(lastReason, maxRetries + 1, {
    httpStatus: lastHttpStatus,
    errorDetail: lastErrorDetail,
  });
}
