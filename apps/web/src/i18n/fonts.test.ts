/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FONT_STACK } from './fonts';

// 不用 ?raw 匯入：vitest 關閉 CSS 處理時 ?raw 取得的是空字串；
// 也不用 import.meta.url：jsdom 環境下它不是 file: 網址
const ledgerCss = readFileSync(resolve(__dirname, '../styles/ledger.css'), 'utf8');

/** 取出某個選擇器區塊內宣告的 --face。 */
function faceIn(selector: string): string | undefined {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const block = new RegExp(`^${escaped}\\s*\\{([^}]*)\\}`, 'm').exec(ledgerCss)?.[1];
  return block?.match(/--face:\s*([^;]+);/)?.[1].trim();
}

// Ant Design 的 token 不讀 CSS 變數，字型堆疊在 CSS 與 TS 各宣告一次，靠這裡防止兩邊走樣
describe('字型堆疊', () => {
  it('繁中與英文介面的堆疊與 :root 的 --face 一致', () => {
    expect(faceIn(':root')).toBe(FONT_STACK['zh-TW']);
    expect(faceIn(':root')).toBe(FONT_STACK.en);
  });

  it('日文介面的堆疊與 :root:lang(ja) 的 --face 一致', () => {
    expect(faceIn(':root:lang(ja)')).toBe(FONT_STACK.ja);
  });
});
