import test from 'node:test';
import assert from 'node:assert/strict';
import { formatProgramDisplayName, getCip4ZhLabel, resolveProgramZhName } from './cipDictionary';

test('formatProgramDisplayName resolves exact Harvard 6-digit CIPs to Chinese primary with quiet English secondary', () => {
  const evolutionary = formatProgramDisplayName(
    { cipCode: '26.1303', displayTitle: 'Evolutionary Biology' },
    'zh'
  );
  assert.equal(evolutionary.primary, '演化生物学');
  assert.equal(evolutionary.secondary, 'Evolutionary Biology');

  const hps = formatProgramDisplayName(
    { cipCode: '54.0104', displayTitle: 'History and Philosophy of Science and Technology' },
    'zh'
  );
  assert.equal(hps.primary, '科学技术史与科学哲学');
  assert.equal(hps.secondary, 'History and Philosophy of Science and Technology');

  const devBio = formatProgramDisplayName(
    { cipCode: '26.0404', displayTitle: 'Developmental Biology and Embryology' },
    'zh'
  );
  assert.equal(devBio.primary, '发育生物学与胚胎学');
  assert.equal(devBio.secondary, 'Developmental Biology and Embryology');

  const methods = formatProgramDisplayName(
    { cipCode: '45.0102', displayTitle: 'Research Methodology and Quantitative Methods' },
    'zh'
  );
  assert.equal(methods.primary, '社会科学研究方法与定量分析');
  assert.equal(methods.secondary, 'Research Methodology and Quantitative Methods');
});

test('resolveProgramZhName falls back to 4-digit CIP taxonomy cleanly for rare 6-digit codes', () => {
  assert.equal(getCip4ZhLabel('14.2301'), '核工程');
  assert.equal(resolveProgramZhName('14.2301'), '核工程（通识）');
  assert.equal(resolveProgramZhName('14.2399'), '核工程（其他方向）');
  assert.equal(resolveProgramZhName('14.2305'), '核工程');

  const fallbackEn = formatProgramDisplayName(
    { cipCode: '14.2301', displayTitle: 'Nuclear Engineering' },
    'en'
  );
  assert.equal(fallbackEn.primary, 'Nuclear Engineering');
  assert.equal(fallbackEn.secondary, null);
});
