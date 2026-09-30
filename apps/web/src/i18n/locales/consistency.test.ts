import { ALL_EMAIL_TEMPLATES, ALL_ERROR_CODES } from '@ams/shared';
import { describe, expect, it } from 'vitest';
import { NAMESPACES, resources } from './index';

/** 展開巢狀物件為 a.b.c 形式的鍵集合。 */
function flatKeys(obj: unknown, prefix = ''): string[] {
  if (typeof obj !== 'object' || obj === null) return [prefix];
  return Object.entries(obj).flatMap(([k, v]) => flatKeys(v, prefix ? prefix + '.' + k : k));
}

describe('語系字典一致性', () => {
  it.each(NAMESPACES)('%s 的中英文鍵集合完全相同', (ns) => {
    const zh = flatKeys(resources['zh-TW'][ns]).sort();
    const en = flatKeys(resources.en[ns]).sort();
    const missingInEn = zh.filter((k) => !en.includes(k));
    const missingInZh = en.filter((k) => !zh.includes(k));
    expect(missingInEn, '英文字典缺少: ' + missingInEn.join(', ')).toEqual([]);
    expect(missingInZh, '中文字典缺少: ' + missingInZh.join(', ')).toEqual([]);
  });

  it('每個錯誤代碼在兩種語系都有對應訊息', () => {
    for (const code of ALL_ERROR_CODES) {
      expect(resources['zh-TW'].errors, 'zh-TW 缺少錯誤代碼 ' + code).toHaveProperty(code);
      expect(resources.en.errors, 'en 缺少錯誤代碼 ' + code).toHaveProperty(code);
    }
  });

  // 上面那條只比對兩份字典彼此，抓不到「兩邊都漏掉同一個模板」。
  // 新增第八種郵件模板時，這條才是攔得住漏加顯示名稱的守門員
  it('每個郵件模板在兩種語系都有顯示名稱', () => {
    for (const template of ALL_EMAIL_TEMPLATES) {
      expect(
        resources['zh-TW'].admin.emailLogs.templateName,
        'zh-TW 缺少模板名稱 ' + template,
      ).toHaveProperty(template);
      expect(
        resources.en.admin.emailLogs.templateName,
        'en 缺少模板名稱 ' + template,
      ).toHaveProperty(template);
    }
  });

  it('沒有任何值為空字串', () => {
    const walk = (o: unknown, path: string) => {
      if (typeof o === 'string') expect(o.trim(), path).not.toBe('');
      else if (o && typeof o === 'object')
        for (const [k, v] of Object.entries(o)) walk(v, path + '.' + k);
    };
    for (const locale of ['zh-TW', 'en'] as const) {
      for (const ns of NAMESPACES) walk(resources[locale][ns], locale + ':' + ns);
    }
  });
});
