import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { toSimplified, toTraditional } from '../../src/utils/chineseLocalization.ts';
import { universities } from '../../src/data/universitiesData.ts';
import { majors, broadFields, detailedFields } from '../../src/data/majorsData.ts';
import { summarizeCriteria, computeCriteriaDelta } from '../../server/exploreChatCopy.ts';
import { handleDiscoveryChat } from '../../server/exploreChat.ts';
import type { DiscoveryPreviewResponse, ExtractedExploreCriteria } from '../../src/types/explore.ts';

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

function listTsFiles(relDir: string): string[] {
  const absDir = path.resolve(process.cwd(), relDir);
  if (!fs.existsSync(absDir)) return [];
  const acc: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name.startsWith('.')) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) acc.push(full);
    }
  };
  walk(absDir);
  return acc.sort();
}

test('data/rankings/university-zh-names.json contains zero Traditional chars or mixed-script typos', () => {
  const raw = readRepoFile('data/rankings/university-zh-names.json');
  const data = JSON.parse(raw) as Record<string, { nameEn: string; nameZh: string }>;
  const violations: string[] = [];

  for (const [key, entry] of Object.entries(data)) {
    if (!entry.nameZh) continue;
    if (/圣聖|聖圣/.test(entry.nameZh) || toSimplified(entry.nameZh) !== entry.nameZh) {
      violations.push(`${key}: ${entry.nameZh}`);
    }
  }

  assert.equal(violations.length, 0, `Dirty entries in university-zh-names.json:\n${violations.slice(0, 10).join('\n')}`);
});

test('static universitiesData.ts and majorsData.ts *Zh fields are 100% pure Simplified Chinese', () => {
  const violations: string[] = [];

  for (const u of universities) {
    for (const [k, v] of [
      ['nameZh', u.nameZh],
      ['descriptionZh', u.descriptionZh],
      ['keyFactZh', u.keyFactZh],
    ] as const) {
      if (v && toSimplified(v) !== v) violations.push(`uni:${u.id}.${k}=${v}`);
    }
    for (const s of u.schools) {
      if (s.nameZh && toSimplified(s.nameZh) !== s.nameZh) violations.push(`school:${u.id}/${s.id}.nameZh=${s.nameZh}`);
      if (s.descriptionZh && toSimplified(s.descriptionZh) !== s.descriptionZh) {
        violations.push(`school:${u.id}/${s.id}.descriptionZh`);
      }
      for (const m of s.majors) {
        if (m.nameZh && toSimplified(m.nameZh) !== m.nameZh) violations.push(`uniMajor:${u.id}/${s.id}/${m.id}=${m.nameZh}`);
      }
    }
  }

  for (const item of [...broadFields, ...detailedFields, ...majors]) {
    if (item.nameZh && toSimplified(item.nameZh) !== item.nameZh) {
      violations.push(`majorData:${item.id}=${item.nameZh}`);
    }
  }

  assert.equal(violations.length, 0, `Static *Zh violations:\n${violations.slice(0, 10).join('\n')}`);
});

test('server/exploreChatCopy.ts and server/exploreGuidedTreeCopy.ts keep zh/zht literals script-pure', () => {
  const files = ['server/exploreChatCopy.ts', 'server/exploreGuidedTreeCopy.ts'];
  const violations: string[] = [];

  for (const file of files) {
    const lines = readRepoFile(file).split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const zhMatch = line.match(/\bzh:\s*(['"])((?:\\.|(?!\1).)*)\1/);
      if (zhMatch) {
        const val = zhMatch[2];
        if (toSimplified(val) !== val) {
          violations.push(`${file}:${i + 1} zh literal has Traditional chars: "${val}"`);
        }
      }
      const zhtMatch = line.match(/\bzht:\s*(['"])((?:\\.|(?!\1).)*)\1/);
      if (zhtMatch) {
        const val = zhtMatch[2];
        if (toTraditional(val) !== val) {
          violations.push(`${file}:${i + 1} zht literal mismatches TW/HK/MO Traditional: "${val}" -> "${toTraditional(val)}"`);
        }
      }
    }
  }

  assert.equal(violations.length, 0, `Server copy script violations:\n${violations.slice(0, 15).join('\n')}`);
});

test('summarizeCriteria, computeCriteriaDelta, and handleDiscoveryChat normalize all outputs by locale', async () => {
  const criteria: ExtractedExploreCriteria = {
    cip: '11',
    control: 'PRIVATE_NONPROFIT',
    maxCoa: 60000,
    aidPolicies: ['intl_need_aid'],
  };

  const summaryZh = summarizeCriteria(criteria, 'zh');
  const summaryZht = summarizeCriteria(criteria, 'zht');
  assert.equal(toSimplified(summaryZh), summaryZh);
  assert.equal(toTraditional(summaryZht), summaryZht);
  assert.match(summaryZht, /電腦與資訊科學/);

  const deltaZht = computeCriteriaDelta({}, criteria, null, 42, 'zht');
  for (const item of [...deltaZht.added, ...deltaZht.updated, ...deltaZht.removed]) {
    if (item) assert.equal(toTraditional(item), item, `Delta item not Traditional: ${item}`);
  }

  const mockPreview = async (): Promise<DiscoveryPreviewResponse> => ({
    matchCount: 3,
    sampleSchools: [
      {
        universityId: 'u-stanford',
        nameEn: 'Stanford University',
        nameZh: '亚拉巴马大學伯明翰校區', // Deliberately dirty mixed-script fixture
        city: 'Stanford',
        state: 'CA',
        controlType: 'PRIVATE_NONPROFIT',
        rankingUsNews: 4,
        rankingQs: 6,
        acceptanceRate: 0.039,
        estimatedOutOfStateCoa: 87000,
        intlNeedAidAvailable: true,
        intlMeritAidAvailable: false,
      },
    ],
  });

  // Mock LLM returning deliberate mixed Simplified/Traditional text
  const mockLlm = async () => ({
    payload: {
      reply: '为您推荐斯坦福大学计算机科学与数据科学方向，目前支持国际生助学金。',
      suggestedReplies: ['查看详情', '只看公立大学'],
      criteriaPatch: { cip: '11' },
      rawOnlyRankedFalse: false,
      rawMeritAidFalse: false,
      rawSortDefault: false,
      clearFields: [],
      readyToExplore: true,
    },
    model: 'mock-llm',
  });

  const baseTelemetry = {
    ok: true,
    model: 'gemini-decision-1',
    latencyMs: 1,
    questionCount: 57,
    attempts: 1,
    httpStatus: 200,
    inputTokens: 100,
  };

  const schoolDecision = async () => ({
    ok: true,
    turnIntent: 'filter_mutate' as const,
    turnIntentConfidence: 0.95,
    isPromptInjection: false,
    promptInjectionProb: 0.01,
    asksUnavailableOutcomes: false,
    asksUnavailableOutcomesProb: 0.01,
    hasOpenEndedQuestion: false,
    hasOpenEndedQuestionProb: 0.1,
    mentionsSpecificSchoolName: true,
    mentionsSpecificSchoolNameProb: 0.96,
    patch: { cip: '11' },
    clearFields: [],
    terminologyTopics: [],
    telemetry: baseTelemetry,
    rawAnswers: null,
  });

  const fastDecision = async () => ({
    ...(await schoolDecision()),
    mentionsSpecificSchoolName: false,
    mentionsSpecificSchoolNameProb: 0.02,
  });

  // 1) Deterministic / fast-sync path
  const fastZht = await handleDiscoveryChat(
    {
      messages: [{ role: 'user', content: '想找電腦科學專業' }],
      language: 'zht',
    },
    mockPreview,
    undefined,
    [],
    { llmCallFn: async () => null, decisionNluFn: fastDecision }
  );
  assert.equal(toTraditional(fastZht.reply), fastZht.reply);
  assert.match(fastZht.reply, /電腦與資訊科學/);
  assert.equal(fastZht.sampleSchools[0]?.nameZh, '阿拉巴馬大學伯明翰校區');
  for (const sr of fastZht.suggestedReplies) {
    assert.equal(toTraditional(sr), sr);
  }

  const fastZh = await handleDiscoveryChat(
    {
      messages: [{ role: 'user', content: '想找计算机科学专业' }],
      language: 'zh',
    },
    mockPreview,
    undefined,
    [],
    { llmCallFn: async () => null, decisionNluFn: fastDecision }
  );
  assert.equal(toSimplified(fastZh.reply), fastZh.reply);
  assert.equal(fastZh.sampleSchools[0]?.nameZh, '亚拉巴马大学伯明翰校区');

  // 2) Mocked LLM path (mentions specific university so fast-sync delegates to LLM)
  const llmZht = await handleDiscoveryChat(
    {
      messages: [{ role: 'user', content: '帮我找斯坦福大学计算机科学专业' }],
      language: 'zht',
    },
    mockPreview,
    undefined,
    [],
    { llmCallFn: mockLlm, decisionNluFn: schoolDecision }
  );
  assert.equal(llmZht.mode, 'llm');
  assert.equal(toTraditional(llmZht.reply), llmZht.reply);
  assert.match(llmZht.reply, /史丹佛大學/);
  assert.match(llmZht.reply, /電腦科學/);
  for (const sr of llmZht.suggestedReplies) {
    assert.equal(toTraditional(sr), sr);
  }

  const llmZh = await handleDiscoveryChat(
    {
      messages: [{ role: 'user', content: '帮我找斯坦福大学计算机科学专业' }],
      language: 'zh',
    },
    mockPreview,
    undefined,
    [],
    { llmCallFn: mockLlm, decisionNluFn: schoolDecision }
  );
  assert.equal(llmZh.mode, 'llm');
  assert.equal(toSimplified(llmZh.reply), llmZh.reply);
});

test('frontend src/pages and src/components do not contain zh-only ternary leaks or broken t() helpers', () => {
  const files = [...listTsFiles('src/pages'), ...listTsFiles('src/components')];
  const violations: string[] = [];

  for (const fullPath of files) {
    const rel = path.relative(process.cwd(), fullPath);
    const lines = fs.readFileSync(fullPath, 'utf8').split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (/const\s+t\s*=.*lang(?:uage)?\s*===\s*['"]en['"]\s*\?\s*en\s*:\s*zh\b/.test(line)) {
        violations.push(`${rel}:${i + 1} broken t() ignores zht: ${line.trim()}`);
      }
      if (/language\s*===\s*['"]zh['"]\s*\?/.test(line) && !line.includes('zht') && !line.includes('localize')) {
        const ctx = lines.slice(i, Math.min(lines.length, i + 4)).join(' ');
        if (!ctx.includes('zht') && !ctx.includes('localize')) {
          violations.push(`${rel}:${i + 1} zh-only ternary omits zht: ${line.trim()}`);
        }
      }
    }
  }

  assert.equal(violations.length, 0, `Frontend localization guard violations:\n${violations.join('\n')}`);
});
