import { ALL_EMAIL_TEMPLATES, ALL_ERROR_CODES, SUPPORTED_LOCALES } from '@ams/shared';
import { describe, expect, it } from 'vitest';
import { NAMESPACES, REFERENCE_LOCALE, resources } from './index';

/** 展開巢狀物件為 a.b.c 形式的鍵集合。 */
function flatKeys(obj: unknown, prefix = ''): string[] {
  if (typeof obj !== 'object' || obj === null) return [prefix];
  return Object.entries(obj).flatMap(([k, v]) => flatKeys(v, prefix ? prefix + '.' + k : k));
}

/**
 * 以參考語系（繁中）為基準，逐一與其餘每種語系雙向比對。
 *
 * 不寫死語系配對：語系清單來自 shared 的 SUPPORTED_LOCALES，新增第四種語系時
 * 它自動納入檢查。鍵集合相等具遞移性，每種都與參考語系相等就代表全部相等。
 */
const OTHER_LOCALES = SUPPORTED_LOCALES.filter((l) => l !== REFERENCE_LOCALE);

describe('語系字典一致性', () => {
  it('每種支援語系都有字典，且命名空間與參考語系相同', () => {
    for (const locale of SUPPORTED_LOCALES) {
      expect(resources, '缺少語系 ' + locale).toHaveProperty(locale);
      expect(Object.keys(resources[locale]).sort(), locale + ' 的命名空間').toEqual(
        [...NAMESPACES].sort(),
      );
    }
  });

  describe.each(OTHER_LOCALES)('%s 與參考語系', (locale) => {
    it.each(NAMESPACES)('%s 的鍵集合完全相同', (ns) => {
      const reference = flatKeys(resources[REFERENCE_LOCALE][ns]).sort();
      const target = flatKeys(resources[locale][ns]).sort();
      const missingInTarget = reference.filter((k) => !target.includes(k));
      const missingInReference = target.filter((k) => !reference.includes(k));
      expect(missingInTarget, `${locale} 字典缺少: ` + missingInTarget.join(', ')).toEqual([]);
      expect(
        missingInReference,
        `${REFERENCE_LOCALE} 字典缺少（${locale} 多出）: ` + missingInReference.join(', '),
      ).toEqual([]);
    });
  });

  it.each(SUPPORTED_LOCALES)('每個錯誤代碼在 %s 都有對應訊息', (locale) => {
    for (const code of ALL_ERROR_CODES) {
      expect(resources[locale].errors, `${locale} 缺少錯誤代碼 ` + code).toHaveProperty(code);
    }
  });

  // 鍵集合比對只看字典彼此，抓不到「所有語系都漏掉同一個模板」。
  // 新增郵件模板時，這條才是攔得住漏加顯示名稱的守門員
  it.each(SUPPORTED_LOCALES)('每個郵件模板在 %s 都有顯示名稱', (locale) => {
    for (const template of ALL_EMAIL_TEMPLATES) {
      expect(
        resources[locale].admin.emailLogs.templateName,
        `${locale} 缺少模板名稱 ` + template,
      ).toHaveProperty(template);
    }
  });

  it('語系切換選單中，每種語系在每份字典裡都有顯示名稱', () => {
    for (const locale of SUPPORTED_LOCALES) {
      for (const target of SUPPORTED_LOCALES) {
        expect(resources[locale].common.locale, `${locale} 缺少 ${target} 的名稱`).toHaveProperty(
          target,
        );
      }
    }
  });

  it('沒有任何值為空字串', () => {
    const walk = (o: unknown, path: string) => {
      if (typeof o === 'string') expect(o.trim(), path).not.toBe('');
      else if (o && typeof o === 'object')
        for (const [k, v] of Object.entries(o)) walk(v, path + '.' + k);
    };
    for (const locale of SUPPORTED_LOCALES) {
      for (const ns of NAMESPACES) walk(resources[locale][ns], locale + ':' + ns);
    }
  });
});
