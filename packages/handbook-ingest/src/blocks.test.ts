import { describe, expect, it } from 'vitest';
import { extractBlocks } from './blocks';

const wrap = (inner: string): string =>
  `<?xml version="1.0"?><w:document><w:body>${inner}</w:body></w:document>`;

const para = (text: string, style?: string): string =>
  `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}<w:r><w:t>${text}</w:t></w:r></w:p>`;

const cell = (...paras: string[]): string => `<w:tc>${paras.join('')}</w:tc>`;
const row = (...cells: string[]): string => `<w:tr>${cells.join('')}</w:tr>`;
const table = (...rows: string[]): string => `<w:tbl>${rows.join('')}</w:tbl>`;

describe('extractBlocks', () => {
  it('保留段落與表格在文件中的先後順序', () => {
    const blocks = extractBlocks(
      wrap(para('before') + table(row(cell(para('A')), cell(para('B')))) + para('after')),
    );
    expect(blocks.map((b) => b.kind)).toEqual(['paragraph', 'table', 'paragraph']);
  });

  it('表格儲存格裡的段落不得外洩成獨立段落', () => {
    /*
     * 這是本解析器最關鍵的一條。以全域正規式抓 <w:p> 會連同儲存格內的段落一起抓到，
     * 使表格被打散成失去列關係的碎片——請假規定表正是如此，拆開後每一格都不成意義。
     */
    const blocks = extractBlocks(
      wrap(table(row(cell(para('Casual leave')), cell(para('12 days'))))),
    );
    expect(blocks).toHaveLength(1);
    expect(blocks[0].kind).toBe('table');
    if (blocks[0].kind === 'table') {
      expect(blocks[0].rows).toEqual([['Casual leave', '12 days']]);
    }
  });

  it('處理巢狀表格而不提早收尾', () => {
    const inner = table(row(cell(para('inner'))));
    const blocks = extractBlocks(wrap(table(row(cell(inner), cell(para('outer')))) + para('tail')));
    expect(blocks.map((b) => b.kind)).toEqual(['table', 'paragraph']);
    expect((blocks[1] as { text: string }).text).toBe('tail');
  });

  it('把儲存格內的換行保留為分隔符', () => {
    // 多行的儲存格若直接相接會變成 TraineesTechniciansEngineers 這種無意義字串
    const blocks = extractBlocks(
      wrap(table(row(cell(para('Trainees'), para('Technicians'), para('Engineers'))))),
    );
    if (blocks[0].kind !== 'table') throw new Error('應為表格');
    expect(blocks[0].rows[0][0]).toBe('Trainees\nTechnicians\nEngineers');
  });

  it('略過沒有文字的段落並保留樣式 ID', () => {
    const blocks = extractBlocks(wrap('<w:p><w:pPr/></w:p>' + para('有字', 'ae')));
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({ kind: 'paragraph', style: 'ae', text: '有字' });
  });

  it('還原 XML 實體', () => {
    const blocks = extractBlocks(wrap(para('Services &amp; Products')));
    expect((blocks[0] as { text: string }).text).toBe('Services & Products');
  });
});
