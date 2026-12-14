import { describe, expect, it } from 'vitest';
import { LOCALE_STORAGE_KEY, detectLocale, localeFromBrowserLanguage } from './detect';

const storageWith = (value: string | null) => ({
  getItem: (k: string) => (k === LOCALE_STORAGE_KEY ? value : null),
});

describe('語系偵測', () => {
  it('英文瀏覽器首次造訪為英文', () => {
    expect(
      detectLocale({ userPreference: null, storage: storageWith(null), browserLanguage: 'en-US' }),
    ).toBe('en');
  });

  it('中文瀏覽器（zh-TW 或 zh-CN）皆為繁體中文', () => {
    expect(
      detectLocale({ userPreference: null, storage: storageWith(null), browserLanguage: 'zh-TW' }),
    ).toBe('zh-TW');
    expect(
      detectLocale({ userPreference: null, storage: storageWith(null), browserLanguage: 'zh-CN' }),
    ).toBe('zh-TW');
    expect(localeFromBrowserLanguage('zh-Hant-TW')).toBe('zh-TW');
  });

  it('日文瀏覽器（ja 或 ja-JP）首次造訪為日文', () => {
    expect(
      detectLocale({ userPreference: null, storage: storageWith(null), browserLanguage: 'ja-JP' }),
    ).toBe('ja');
    expect(
      detectLocale({ userPreference: null, storage: storageWith(null), browserLanguage: 'ja' }),
    ).toBe('ja');
  });

  it('不支援的瀏覽器語言為英文', () => {
    expect(
      detectLocale({ userPreference: null, storage: storageWith(null), browserLanguage: 'ko-KR' }),
    ).toBe('en');
  });

  it('日文偏好的使用者在英文瀏覽器登入後為日文', () => {
    expect(
      detectLocale({ userPreference: 'ja', storage: storageWith(null), browserLanguage: 'en-US' }),
    ).toBe('ja');
  });

  it('本機儲存優先於瀏覽器語言', () => {
    expect(
      detectLocale({ userPreference: null, storage: storageWith('en'), browserLanguage: 'zh-TW' }),
    ).toBe('en');
  });

  it('使用者偏好優先於本機儲存', () => {
    expect(
      detectLocale({
        userPreference: 'zh-TW',
        storage: storageWith('en'),
        browserLanguage: 'en-US',
      }),
    ).toBe('zh-TW');
  });

  it('本機儲存的值不受支援時忽略', () => {
    expect(
      detectLocale({ userPreference: null, storage: storageWith('fr'), browserLanguage: 'en-US' }),
    ).toBe('en');
  });

  it('無任何線索時為預設語系', () => {
    expect(detectLocale({ userPreference: null, storage: null, browserLanguage: null })).toBe(
      'zh-TW',
    );
  });

  it('儲存體拋出例外時不影響偵測', () => {
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
    };
    expect(detectLocale({ userPreference: null, storage: broken, browserLanguage: 'en-GB' })).toBe(
      'en',
    );
  });
});
