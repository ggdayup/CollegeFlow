export interface CipFamilyLabel {
  code: string;
  nameEn: string;
  nameZh: string;
}

export const CIP_2DIGIT_DICTIONARY: Record<string, CipFamilyLabel> = {
  '01': { code: '01', nameEn: 'Agriculture & Related Sciences', nameZh: '农业与相关科学' },
  '03': { code: '03', nameEn: 'Natural Resources & Conservation', nameZh: '自然资源与环境保护' },
  '04': { code: '04', nameEn: 'Architecture & Related Services', nameZh: '建筑学与城市规划' },
  '05': { code: '05', nameEn: 'Area, Ethnic & Cultural Studies', nameZh: '区域、民族与文化研究' },
  '09': { code: '09', nameEn: 'Communication & Journalism', nameZh: '传播学与新闻学' },
  '10': { code: '10', nameEn: 'Communications Technologies', nameZh: '传播技术与媒体制作' },
  '11': { code: '11', nameEn: 'Computer & Information Sciences', nameZh: '计算机与信息科学' },
  '12': { code: '12', nameEn: 'Culinary & Personal Services', nameZh: '烹饪与个人服务' },
  '13': { code: '13', nameEn: 'Education', nameZh: '教育学' },
  '14': { code: '14', nameEn: 'Engineering', nameZh: '工程学' },
  '15': { code: '15', nameEn: 'Engineering Technologies', nameZh: '工程技术与应用工程' },
  '16': { code: '16', nameEn: 'Foreign Languages & Linguistics', nameZh: '外语、文学与语言学' },
  '19': { code: '19', nameEn: 'Family & Consumer Sciences', nameZh: '家庭与消费科学' },
  '22': { code: '22', nameEn: 'Legal Professions & Studies', nameZh: '法律研究与法学预科' },
  '23': { code: '23', nameEn: 'English Language & Literature', nameZh: '英语语言与文学' },
  '24': { code: '24', nameEn: 'Liberal Arts & Humanities', nameZh: '博雅教育与人文通识' },
  '25': { code: '25', nameEn: 'Library Science', nameZh: '图书馆学与信息管理' },
  '26': { code: '26', nameEn: 'Biological & Biomedical Sciences', nameZh: '生物与生物医学科学' },
  '27': { code: '27', nameEn: 'Mathematics & Statistics', nameZh: '数学与统计学' },
  '29': { code: '29', nameEn: 'Military Technologies & Applied Sciences', nameZh: '军事技术与应用科学' },
  '30': { code: '30', nameEn: 'Multi/Interdisciplinary Studies', nameZh: '跨学科与综合研究' },
  '31': { code: '31', nameEn: 'Parks, Recreation & Kinesiology', nameZh: '体育、运动科学及休闲管理' },
  '38': { code: '38', nameEn: 'Philosophy & Religious Studies', nameZh: '哲学与宗教学' },
  '39': { code: '39', nameEn: 'Theology & Religious Vocations', nameZh: '神学与宗教研究' },
  '40': { code: '40', nameEn: 'Physical Sciences', nameZh: '物理、化学与地球科学' },
  '41': { code: '41', nameEn: 'Science Technologies', nameZh: '科学实验技术' },
  '42': { code: '42', nameEn: 'Psychology', nameZh: '心理学' },
  '43': { code: '43', nameEn: 'Homeland Security & Criminal Justice', nameZh: '刑事司法与公共安全' },
  '44': { code: '44', nameEn: 'Public Administration & Social Service', nameZh: '公共管理与社会服务' },
  '45': { code: '45', nameEn: 'Social Sciences', nameZh: '社会科学（含经济学/政治学）' },
  '46': { code: '46', nameEn: 'Construction Trades', nameZh: '建筑施工工艺' },
  '47': { code: '47', nameEn: 'Mechanic & Repair Technologies', nameZh: '机械维修技术' },
  '48': { code: '48', nameEn: 'Precision Production', nameZh: '精密制造工艺' },
  '49': { code: '49', nameEn: 'Transportation & Materials Moving', nameZh: '交通运输与航空管理' },
  '50': { code: '50', nameEn: 'Visual & Performing Arts', nameZh: '视觉与表演艺术' },
  '51': { code: '51', nameEn: 'Health Professions & Nursing', nameZh: '健康科学、护理与医学预科' },
  '52': { code: '52', nameEn: 'Business, Management & Marketing', nameZh: '商科、管理与市场营销' },
  '54': { code: '54', nameEn: 'History', nameZh: '历史学' },
};

export function getCip2Label(cipCode: string): CipFamilyLabel {
  const cip2 = cipCode.slice(0, 2);
  return (
    CIP_2DIGIT_DICTIONARY[cip2] ?? {
      code: cip2,
      nameEn: `CIP ${cip2}`,
      nameZh: `专业大类 ${cip2}`,
    }
  );
}
