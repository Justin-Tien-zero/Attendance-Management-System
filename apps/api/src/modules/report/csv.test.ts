import { describe, expect, it } from 'vitest';
import { CSV_HEADERS, buildCsv, escapeCell, headersFor } from './csv';

describe('CSV 輸出', () => {
  it('以 UTF-8 BOM 開頭', () => {
    expect(buildCsv(['a'], [[1]]).charCodeAt(0)).toBe(0xfeff);
  });

  it('含逗號、引號或換行的內容依 RFC 4180 轉義', () => {
    expect(escapeCell('a,b')).toBe('"a,b"');
    expect(escapeCell('say "hi"')).toBe('"say ""hi"""');
    expect(escapeCell('line1\nline2')).toBe('"line1\nline2"');
    expect(escapeCell('plain')).toBe('plain');
    expect(escapeCell(null)).toBe('');
  });

  it('使用 CRLF 換行', () => {
    const csv = buildCsv(['h'], [['x'], ['y']]);
    expect(csv.replace('\uFEFF', '')).toBe('h\r\nx\r\ny\r\n');
  });

  it('兩種語系的欄位標題鍵集合一致', () => {
    expect(Object.keys(CSV_HEADERS['zh-TW']).sort()).toEqual(Object.keys(CSV_HEADERS.en).sort());
  });

  it('依語系產生標題', () => {
    expect(headersFor('zh-TW', ['date', 'userName'])).toEqual(['日期', '姓名']);
    expect(headersFor('en', ['date', 'userName'])).toEqual(['Date', 'Name']);
  });
});
