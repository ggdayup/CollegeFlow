import assert from 'node:assert/strict';
import test from 'node:test';
import {
  callDecisionsApi,
  DECISIONS_API_ENDPOINT,
  isDecisionApiConfigured,
  scrubSecretFromMessage,
} from '../../server/decisionClient.ts';

function withEnv(
  overrides: Record<string, string | undefined>,
  fn: () => Promise<void> | void
): Promise<void> {
  const previous: Record<string, string | undefined> = {};
  for (const key of Object.keys(overrides)) {
    previous[key] = process.env[key];
    const nextVal = overrides[key];
    if (nextVal === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = nextVal;
    }
  }
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      for (const [key, val] of Object.entries(previous)) {
        if (val === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = val;
        }
      }
    });
}

test('isDecisionApiConfigured respects GEMINI_API_KEY and DECISION_API_ENABLED', async () => {
  await withEnv({ GEMINI_API_KEY: undefined, DECISION_API_ENABLED: 'true' }, () => {
    assert.equal(isDecisionApiConfigured(), false);
  });

  await withEnv({ GEMINI_API_KEY: '   ', DECISION_API_ENABLED: 'true' }, () => {
    assert.equal(isDecisionApiConfigured(), false);
  });

  await withEnv({ GEMINI_API_KEY: 'test-key-123456', DECISION_API_ENABLED: 'false' }, () => {
    assert.equal(isDecisionApiConfigured(), false);
  });

  await withEnv({ GEMINI_API_KEY: 'test-key-123456', DECISION_API_ENABLED: 'true' }, () => {
    assert.equal(isDecisionApiConfigured(), true);
  });
});

test('fail-open when GEMINI_API_KEY is unset or empty without calling fetch', async () => {
  let fetchCalled = false;
  const mockFetch: typeof fetch = async () => {
    fetchCalled = true;
    throw new Error('should not be called');
  };

  await withEnv({ GEMINI_API_KEY: '', DECISION_API_ENABLED: 'true' }, async () => {
    const res = await callDecisionsApi({
      input: 'test prompt',
      questions: { q1: { type: 'noul', instructions: 'Is this a test?' } },
      fetchImpl: mockFetch,
    });
    assert.equal(fetchCalled, false);
    assert.equal(res.ok, false);
    assert.equal(res.answers, null);
    assert.equal(res.telemetry.fallbackReason, 'missing_api_key');
    assert.equal(res.telemetry.attempts, 0);
  });
});

test('fail-open when DECISION_API_ENABLED is false', async () => {
  await withEnv({ GEMINI_API_KEY: 'AIzaFakeTestKeyForUnitTests12345', DECISION_API_ENABLED: 'false' }, async () => {
    const res = await callDecisionsApi({
      input: 'test prompt',
      questions: { q1: { type: 'noul', instructions: 'Is this a test?' } },
    });
    assert.equal(res.ok, false);
    assert.equal(res.answers, null);
    assert.equal(res.telemetry.fallbackReason, 'disabled');
  });
});

test('happy path parses noul/choice/score answers and calls Google AI Studio directly', async () => {
  let seenUrl = '';
  let seenKeyHeader = '';
  let seenBody: Record<string, unknown> = {};

  const mockFetch: typeof fetch = async (url, init) => {
    seenUrl = String(url);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    seenKeyHeader = headers['x-goog-api-key'] ?? '';
    seenBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    return new Response(
      JSON.stringify({
        answers: {
          q_noul: { type: 'noul', noul: 0.94, confidence: 0.94 },
          q_choice: {
            type: 'choice',
            choice: 'west',
            confidence: 0.97,
            probabilities: { west: 0.97, east: 0.03 },
          },
          q_score: {
            type: 'score',
            score: 2.8,
            confidence: 0.85,
            probabilities: { '0': 0.01, '1': 0.04, '2': 0.1, '3': 0.85 },
          },
        },
        usage: { total_tokens: 312, total_input_tokens: 312, total_output_tokens: 0 },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  await withEnv(
    {
      GEMINI_API_KEY: 'AIzaFakeUnitTestKey000000000001',
      LLM_BASE_URL: 'http://127.0.0.1:9999/should-never-be-used',
      DECISION_API_ENABLED: 'true',
    },
    async () => {
      const res = await callDecisionsApi({
        input: 'CS schools in California',
        questions: {
          q_noul: { type: 'noul', instructions: 'CS?' },
          q_choice: { type: 'choice', instructions: 'Region?', criteria: { west: 'West', east: 'East' } },
          q_score: { type: 'score', instructions: 'Clarity?', criteria: ['0', '1', '2', '3'] },
        },
        fetchImpl: mockFetch,
      });

      assert.equal(seenUrl, DECISIONS_API_ENDPOINT);
      assert.equal(seenKeyHeader, 'AIzaFakeUnitTestKey000000000001');
      assert.equal(seenBody.model, 'gemini-decision-1');
      assert.equal(res.ok, true);
      assert.ok(res.answers);
      assert.equal(res.answers.q_noul.type, 'noul');
      assert.equal(res.answers.q_noul.noul, 0.94);
      assert.equal(res.answers.q_choice.type, 'choice');
      assert.equal(res.answers.q_choice.choice, 'west');
      assert.equal(res.answers.q_score.type, 'score');
      assert.equal(res.answers.q_score.score, 2.8);
      assert.equal(res.telemetry.inputTokens, 312);
      assert.equal(res.telemetry.httpStatus, 200);
      assert.equal(res.telemetry.attempts, 1);
    }
  );
});

test('fail-open on AbortController timeout', async () => {
  const hangingFetch: typeof fetch = (_url, init) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        const err = new Error('The operation was aborted');
        err.name = 'AbortError';
        reject(err);
      });
    });

  await withEnv({ GEMINI_API_KEY: 'AIzaFakeUnitTestKey000000000002', DECISION_API_ENABLED: 'true' }, async () => {
    const res = await callDecisionsApi({
      input: 'slow query',
      questions: { q1: { type: 'noul', instructions: 'test?' } },
      timeoutMs: 40,
      fetchImpl: hangingFetch,
    });
    assert.equal(res.ok, false);
    assert.equal(res.answers, null);
    assert.equal(res.telemetry.fallbackReason, 'timeout');
    assert.equal(res.telemetry.attempts, 1);
  });
});

test('fail-open on HTTP 429 with 0 retries by default and retries when configured', async () => {
  let calls = 0;
  const rateLimitedFetch: typeof fetch = async () => {
    calls += 1;
    return new Response('Resource exhausted for key AIzaFakeUnitTestKey000000000003', {
      status: 429,
    });
  };

  await withEnv({ GEMINI_API_KEY: 'AIzaFakeUnitTestKey000000000003', DECISION_API_ENABLED: 'true' }, async () => {
    const res = await callDecisionsApi({
      input: 'rate limit test',
      questions: { q1: { type: 'noul', instructions: 'test?' } },
      fetchImpl: rateLimitedFetch,
    });
    assert.equal(calls, 1);
    assert.equal(res.ok, false);
    assert.equal(res.answers, null);
    assert.equal(res.telemetry.httpStatus, 429);
    assert.equal(res.telemetry.fallbackReason, 'rate_limited');
    assert.ok(!res.telemetry.errorDetail?.includes('AIzaFakeUnitTestKey000000000003'));
    assert.ok(res.telemetry.errorDetail?.includes('[REDACTED_KEY]'));
  });

  let retryCalls = 0;
  const recoverFetch: typeof fetch = async () => {
    retryCalls += 1;
    if (retryCalls === 1) {
      return new Response('Too many requests', { status: 429 });
    }
    return new Response(
      JSON.stringify({ answers: { q1: { type: 'noul', noul: 0.9, confidence: 0.9 } } }),
      { status: 200 }
    );
  };

  await withEnv({ GEMINI_API_KEY: 'AIzaFakeUnitTestKey000000000003', DECISION_API_ENABLED: 'true' }, async () => {
    const res = await callDecisionsApi({
      input: 'retry test',
      questions: { q1: { type: 'noul', instructions: 'test?' } },
      maxRetries: 1,
      fetchImpl: recoverFetch,
    });
    assert.equal(retryCalls, 2);
    assert.equal(res.ok, true);
    assert.equal(res.telemetry.attempts, 2);
  });
});

test('never retries HTTP 400/401/403 even when maxRetries > 0', async () => {
  let calls = 0;
  const badRequestFetch: typeof fetch = async () => {
    calls += 1;
    return new Response('Invalid argument', { status: 400 });
  };

  await withEnv({ GEMINI_API_KEY: 'AIzaFakeUnitTestKey000000000004', DECISION_API_ENABLED: 'true' }, async () => {
    const res = await callDecisionsApi({
      input: 'bad req',
      questions: { q1: { type: 'noul', instructions: 'test?' } },
      maxRetries: 2,
      fetchImpl: badRequestFetch,
    });
    assert.equal(calls, 1);
    assert.equal(res.ok, false);
    assert.equal(res.telemetry.httpStatus, 400);
    assert.equal(res.telemetry.fallbackReason, 'http_error');
  });
});

test('fail-open on malformed JSON or missing answers map', async () => {
  const brokenJsonFetch: typeof fetch = async () =>
    new Response('{not-valid-json', { status: 200 });

  await withEnv({ GEMINI_API_KEY: 'AIzaFakeUnitTestKey000000000005', DECISION_API_ENABLED: 'true' }, async () => {
    const res = await callDecisionsApi({
      input: 'parse test',
      questions: { q1: { type: 'noul', instructions: 'test?' } },
      fetchImpl: brokenJsonFetch,
    });
    assert.equal(res.ok, false);
    assert.equal(res.answers, null);
    assert.equal(res.telemetry.fallbackReason, 'parse_error');
  });

  const missingAnswersFetch: typeof fetch = async () =>
    new Response(JSON.stringify({ usage: { total_tokens: 10 } }), { status: 200 });

  await withEnv({ GEMINI_API_KEY: 'AIzaFakeUnitTestKey000000000005', DECISION_API_ENABLED: 'true' }, async () => {
    const res = await callDecisionsApi({
      input: 'invalid payload test',
      questions: { q1: { type: 'noul', instructions: 'test?' } },
      fetchImpl: missingAnswersFetch,
    });
    assert.equal(res.ok, false);
    assert.equal(res.answers, null);
    assert.equal(res.telemetry.fallbackReason, 'invalid_response');
  });
});

test('scrubSecretFromMessage redacts API keys across formats', () => {
  const fakeKey = 'AIzaSyTestSecretKeyValue1234567890';
  const msg = `Failed https://example.com?key=${fakeKey} header x-goog-api-key: ${fakeKey}`;
  const scrubbed = scrubSecretFromMessage(msg, fakeKey);
  assert.ok(!scrubbed.includes(fakeKey));
  assert.ok(scrubbed.includes('[REDACTED_KEY]'));
});
