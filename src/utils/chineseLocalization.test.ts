import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getUniversityNameZh,
  getUniversityNameZht,
  normalizeSearchQueryToSimplified,
  normalizeUniversityNameZh,
  toSimplified,
  toTraditional,
} from './chineseLocalization.ts';
import { formatProgramDisplayName, CIP_2DIGIT_DICTIONARY } from './cipDictionary.ts';
import { localize, localizeZhText } from './exploreDisplay.ts';
import { US_STATE_LABELS, formatStateLabel } from './exploreFacets.ts';

test('toTraditional converts mixed/Simplified strings to pure Traditional Chinese with TW/HK/MO vocabulary', () => {
  // Mixed-script dirty inputs
  assert.equal(toTraditional('亚拉巴马大學伯明翰校區'), '阿拉巴馬大學伯明翰校區');
  assert.equal(toTraditional('加州州立大学，圣聖貝纳迪诺'), '加州州立大學，聖貝納迪諾');

  // TW/HK/MO US university & state names
  assert.equal(toTraditional('斯坦福大学'), '史丹佛大學');
  assert.equal(toTraditional('加州大学伯克利分校'), '加州大學柏克萊分校');
  assert.equal(toTraditional('密歇根大学安娜堡分校'), '密西根大學安娜堡分校');
  assert.equal(toTraditional('康奈尔大学'), '康乃爾大學');
  assert.equal(toTraditional('卡内基梅隆大学'), '卡內基美隆大學');
  assert.equal(toTraditional('佐治亚理工学院'), '喬治亞理工學院');
  assert.equal(toTraditional('弗吉尼亚大学'), '維吉尼亞大學');

  // TW/HK/MO CS & higher-ed terms
  assert.equal(toTraditional('计算机科学与工程'), '電腦科學與工程');
  assert.equal(toTraditional('计算机与信息科学'), '電腦與資訊科學');
  assert.equal(toTraditional('计算机与数据科学'), '電腦與資料科學');
  assert.equal(toTraditional('软件工程与人工智能'), '軟體工程與人工智慧');
  assert.equal(toTraditional('网络安全与云计算'), '網路安全與雲端運算');
  assert.equal(toTraditional('默认搜索在线支持'), '預設搜尋線上支援');
  assert.equal(toTraditional('本科生统一进入哈佛学院'), '大學部學生統一進入哈佛學院');

  // OpenCC proper-noun & surname protections
  assert.equal(toTraditional('范德堡大学'), '范德堡大學');
  assert.equal(toTraditional('旧金山大学'), '舊金山大學');
  assert.equal(toTraditional('马里兰大学'), '馬里蘭大學');
  assert.equal(toTraditional('密苏里大学'), '密蘇里大學');
  assert.equal(toTraditional('埃默里大学'), '艾莫里大學');
  assert.equal(toTraditional('里德学院'), '里德學院');
  assert.equal(toTraditional('阿默斯特学院'), '阿默斯特學院');
  assert.equal(toTraditional('硅谷'), '矽谷');
  assert.equal(toTraditional('冲刺 / 匹配 / 保底'), '衝刺 / 匹配 / 保底');
});

test('toTraditional and toSimplified are idempotent and preserve Mainland Simplified wording in toSimplified', () => {
  const mixedSamples = [
    '亚拉巴马大學伯明翰校區',
    '加州州立大学，圣聖貝纳迪诺',
    '计算机与数据科学',
    '麻省理工学院',
    '范德堡大学',
    '沙加緬度加州州立大學',
    '美国教育部官方高校库',
  ];

  for (const s of mixedSamples) {
    const trad = toTraditional(s);
    assert.equal(toTraditional(trad), trad, `toTraditional not idempotent for "${s}"`);
    const simp = toSimplified(trad);
    assert.equal(toSimplified(simp), simp, `toSimplified not idempotent for "${s}"`);
  }

  // toSimplified must NOT alter valid Mainland Simplified prose
  const mainland = '计算机科学与技术专业在加州伯克利大学非常热门，默认按综合排名排序。';
  assert.equal(toSimplified(mainland), mainland);
});

test('normalizeUniversityNameZh and getUniversityNameZh/Zht produce canonical names', () => {
  assert.equal(normalizeUniversityNameZh('加州州立大学，圣聖貝纳迪诺'), '加州州立大学，圣贝纳迪诺');
  assert.equal(normalizeUniversityNameZh('沙加緬度加州州立大學'), '萨克拉门托加州州立大学');
  assert.equal(normalizeUniversityNameZh('加州大学圣塔芭芭拉分校'), '加州大学圣巴巴拉分校');
  assert.equal(normalizeUniversityNameZh('北伊利诺伊大学'), '北伊利诺伊大学');

  assert.equal(getUniversityNameZh('upenn', 'University of Pennsylvania'), '宾夕法尼亚大学');
  assert.equal(getUniversityNameZht('upenn', 'University of Pennsylvania'), '賓夕法尼亞大學');
  assert.equal(getUniversityNameZh('stanford', 'Stanford University'), '斯坦福大学');
  assert.equal(getUniversityNameZht('stanford', 'Stanford University'), '史丹佛大學');
});

test('normalizeSearchQueryToSimplified maps TW/HK/MO terms back to Simplified DB terms', () => {
  assert.equal(normalizeSearchQueryToSimplified('史丹佛大學'), '斯坦福大学');
  assert.equal(normalizeSearchQueryToSimplified('柏克萊分校'), '伯克利分校');
  assert.equal(normalizeSearchQueryToSimplified('電腦科學'), '计算机科学');
  assert.equal(normalizeSearchQueryToSimplified('資料科學'), '数据科学');
  assert.equal(normalizeSearchQueryToSimplified('軟體工程'), '软件工程');
  assert.equal(normalizeSearchQueryToSimplified('密西根大學'), '密歇根大学');
});

test('all 50 US states and all 38 CIP 2-digit families convert cleanly without Simplified leaks in zht', () => {
  for (const code of Object.keys(US_STATE_LABELS)) {
    const zhLabel = formatStateLabel(code, 'zh');
    const zhtLabel = formatStateLabel(code, 'zht');
    assert.equal(toSimplified(zhLabel), zhLabel, `State ${code} zh has non-simplified chars`);
    assert.equal(toTraditional(zhtLabel), zhtLabel, `State ${code} zht not fully Traditional`);
  }

  for (const [code, entry] of Object.entries(CIP_2DIGIT_DICTIONARY)) {
    const zhDisp = formatProgramDisplayName({ cipCode: `${code}.0101`, displayTitle: entry.nameEn }, 'zh');
    const zhtDisp = formatProgramDisplayName({ cipCode: `${code}.0101`, displayTitle: entry.nameEn }, 'zht');
    assert.equal(toSimplified(zhDisp.primary), zhDisp.primary, `CIP ${code} zh not pure Simplified`);
    assert.equal(toTraditional(zhtDisp.primary), zhtDisp.primary, `CIP ${code} zht not pure Traditional`);
  }

  assert.equal(localize('zh', '亞拉巴馬大學', 'Alabama'), '亚拉巴马大学');
  assert.equal(localize('zht', '计算机科学', 'CS'), '電腦科學');
  assert.equal(localize('en', '计算机科学', 'CS'), 'CS');
  assert.equal(localizeZhText('zh', '大學部'), '大学部');
  assert.equal(localizeZhText('zht', '数据科学'), '資料科學');
});
