/**
 * 從 WordprocessingML 取出有序的區塊。
 *
 * **為什麼不能只用正規式抓 `<w:p>`**：表格的儲存格裡也裝著 `<w:p>`。
 * 直接全域比對段落，會把表格打散成一堆沒有列關係的碎片——本手冊最關鍵的
 * 請假規定表（假別／資格／條件）會因此變成無意義的片段，而那正是員工最常問的內容。
 *
 * 因此這裡逐層掃描 `<w:body>` 的直接子節點，段落與表格各自成為一個區塊，
 * 並保留它們在文件中的先後順序。
 */

export interface ParagraphBlock {
  kind: 'paragraph';
  /** Word 的樣式 ID。本手冊沒有語意化的 Heading 樣式，僅供觀察 */
  style: string;
  text: string;
}

export interface TableBlock {
  kind: 'table';
  /** 以列為單位，每列是該列各儲存格的純文字 */
  rows: string[][];
}

export type Block = ParagraphBlock | TableBlock;

function decode(text: string): string {
  return (
    text
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      // & 必須最後還原，否則 &amp;lt; 這類序列會被還原兩次
      .replace(/&amp;/g, '&')
  );
}

/**
 * 取出一段 XML 裡的純文字。
 *
 * **段落與換行必須保留為分隔符**。儲存格裡常是一格多行（例如資格欄的
 * 「Trainees／Technicians／Engineers」各佔一行），若把所有 `<w:t>` 直接相接，
 * 會得到 `TraineesTechniciansEngineers` 這種黏成一團的字串——它不是任何語言裡
 * 存在的詞，embedding 無從理解，檢索時等於廢字。句子之間同理（`service.For any`）。
 */
function textOf(xml: string): string {
  // 段落結束與強制換行都視為行邊界
  const withBreaks = xml.replace(/<w:br(?:\s[^>]*)?\/?>/g, '\u0000').replace(/<\/w:p>/g, '\u0000');

  return withBreaks
    .split('\u0000')
    .map((segment) => {
      const matches = segment.match(/<w:t(?:\s[^>]*)?>[\s\S]*?<\/w:t>/g) ?? [];
      return decode(
        matches.map((t) => t.replace(/^<w:t(?:\s[^>]*)?>/, '').replace(/<\/w:t>$/, '')).join(''),
      )
        .replace(/[ \t]+/g, ' ')
        .trim();
    })
    .filter(Boolean)
    .join('\n')
    .trim();
}

/**
 * 找出與 `start` 位置的開始標籤相對應的結束標籤。
 *
 * 需要計算巢狀深度：Word 允許表格裡再放表格，單純找第一個 `</w:tbl>`
 * 會在內層就收手，導致外層表格的其餘內容被當成 body 的直接子節點。
 */
function findMatchingEnd(xml: string, start: number, tag: string): number {
  const open = new RegExp(`<${tag}(?:\\s[^>]*)?>`, 'g');
  const close = new RegExp(`</${tag}>`, 'g');
  let depth = 0;
  let cursor = start;

  for (;;) {
    open.lastIndex = cursor;
    close.lastIndex = cursor;
    const nextOpen = open.exec(xml);
    const nextClose = close.exec(xml);
    if (!nextClose) return xml.length;

    if (nextOpen && nextOpen.index < nextClose.index) {
      depth += 1;
      cursor = nextOpen.index + nextOpen[0].length;
      continue;
    }
    depth -= 1;
    cursor = nextClose.index + nextClose[0].length;
    if (depth === 0) return cursor;
  }
}

/** 取出一個表格的列與儲存格。 */
function parseTable(xml: string): TableBlock {
  const rows: string[][] = [];
  const rowPattern = /<w:tr(?:\s[^>]*)?>/g;
  let match: RegExpExecArray | null;

  while ((match = rowPattern.exec(xml)) !== null) {
    const end = findMatchingEnd(xml, match.index, 'w:tr');
    const rowXml = xml.slice(match.index, end);
    const cells: string[] = [];

    const cellPattern = /<w:tc(?:\s[^>]*)?>/g;
    let cellMatch: RegExpExecArray | null;
    while ((cellMatch = cellPattern.exec(rowXml)) !== null) {
      const cellEnd = findMatchingEnd(rowXml, cellMatch.index, 'w:tc');
      cells.push(textOf(rowXml.slice(cellMatch.index, cellEnd)));
      cellPattern.lastIndex = cellEnd;
    }

    rows.push(cells);
    rowPattern.lastIndex = end;
  }

  return { kind: 'table', rows };
}

/**
 * 掃描 `<w:body>`，依序取出段落與表格。
 *
 * 空白段落（只有格式、沒有文字）直接略過，它們佔原始段落的三成以上。
 */
export function extractBlocks(documentXml: string): Block[] {
  const bodyStart = documentXml.indexOf('<w:body');
  const body =
    bodyStart < 0
      ? documentXml
      : documentXml.slice(
          documentXml.indexOf('>', bodyStart) + 1,
          documentXml.lastIndexOf('</w:body>'),
        );

  const blocks: Block[] = [];
  const element = /<(w:p|w:tbl)(?:\s[^>]*)?>/g;
  let match: RegExpExecArray | null;

  while ((match = element.exec(body)) !== null) {
    const tag = match[1];
    const end = findMatchingEnd(body, match.index, tag);
    const chunk = body.slice(match.index, end);

    if (tag === 'w:tbl') {
      blocks.push(parseTable(chunk));
    } else {
      const text = textOf(chunk);
      if (text) {
        const style = (chunk.match(/<w:pStyle w:val="([^"]+)"/) ?? [])[1] ?? 'Normal';
        blocks.push({ kind: 'paragraph', style, text });
      }
    }
    element.lastIndex = end;
  }

  return blocks;
}
