import type { Locale } from '@ams/shared';

/**
 * 各語系的字型堆疊。
 *
 * 拉丁字與數字一律用 Archivo；漢字依語系選字型。中文與日文的漢字是同一組
 * Unicode 碼位，但標準字形不同（例如「直」「骨」「角」），日文介面若沿用繁中字型，
 * 日本讀者一眼就看得出不對。英文介面仍用繁中字型：英文介面中出現的漢字是
 * 使用者輸入的資料（姓名、部門），以繁中為主。
 *
 * 不把 JP 字型排在 TC 後面當備援：漢字在 TC 字型裡都找得到，JP 永遠用不到，
 * 只有假名會落到 JP，同一行就會混用兩種字形。
 *
 * 必須與 styles/ledger.css 中依 :lang() 選出的 --face 一致（Ant Design 的 token
 * 不讀 CSS 變數，兩邊各自宣告）。
 */
export const FONT_STACK: Record<Locale, string> = {
  'zh-TW': "'Archivo', 'Noto Sans TC', sans-serif",
  en: "'Archivo', 'Noto Sans TC', sans-serif",
  ja: "'Archivo', 'Noto Sans JP', sans-serif",
};
