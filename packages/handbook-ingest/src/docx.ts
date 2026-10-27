import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';

/**
 * 從 .docx 取出 word/document.xml。
 *
 * .docx 是 zip。這裡不引入解壓縮套件：Node 內建的 zlib 能處理 deflate，
 * 而 zip 的中央目錄結構單純到足以自己讀——為了一個檔案多一個相依不划算，
 * 而且這個流程會處理公司內部文件，相依越少、供應鏈風險越小。
 */

/** zip 的「本地檔案標頭」簽章。 */
const LOCAL_HEADER = 0x04034b50;
const CENTRAL_HEADER = 0x02014b50;
const END_OF_CENTRAL = 0x06054b50;

interface Entry {
  name: string;
  offset: number;
}

/** 讀取中央目錄，取得每個檔案的名稱與其本地標頭位置。 */
function readCentralDirectory(buffer: Buffer): Entry[] {
  // 由檔案末端往回找中央目錄結束標記（可能帶有註解，故需搜尋）
  let eocd = -1;
  for (let i = buffer.length - 22; i >= 0 && i > buffer.length - 65558; i -= 1) {
    if (buffer.readUInt32LE(i) === END_OF_CENTRAL) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('不是合法的 zip：找不到中央目錄結束標記');

  const count = buffer.readUInt16LE(eocd + 10);
  let cursor = buffer.readUInt32LE(eocd + 16);
  const entries: Entry[] = [];

  for (let i = 0; i < count; i += 1) {
    if (buffer.readUInt32LE(cursor) !== CENTRAL_HEADER) break;
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    entries.push({
      name: buffer.toString('utf8', cursor + 46, cursor + 46 + nameLength),
      offset: buffer.readUInt32LE(cursor + 42),
    });
    cursor += 46 + nameLength + extraLength + commentLength;
  }

  return entries;
}

/** 解出單一檔案的內容。 */
function inflateEntry(buffer: Buffer, offset: number): Buffer {
  if (buffer.readUInt32LE(offset) !== LOCAL_HEADER) {
    throw new Error('zip 項目的本地標頭不正確');
  }
  const method = buffer.readUInt16LE(offset + 8);
  const compressedSize = buffer.readUInt32LE(offset + 18);
  const nameLength = buffer.readUInt16LE(offset + 26);
  const extraLength = buffer.readUInt16LE(offset + 28);
  const start = offset + 30 + nameLength + extraLength;
  const data = buffer.subarray(start, start + compressedSize);

  if (method === 0) return Buffer.from(data);
  if (method === 8) {
    return inflateRawSync(data);
  }
  throw new Error(`不支援的壓縮方式：${method}`);
}

/** 讀出 .docx 的主文件 XML。 */
export function readDocumentXml(path: string): string {
  const buffer = readFileSync(path);
  const entries = readCentralDirectory(buffer);
  const entry = entries.find((e) => e.name === 'word/document.xml');
  if (!entry) throw new Error('這個 .docx 不含 word/document.xml');
  return inflateEntry(buffer, entry.offset).toString('utf8');
}

/** 供診斷使用：列出 .docx 內的檔案。 */
export function listEntries(path: string): string[] {
  return readCentralDirectory(readFileSync(path)).map((e) => e.name);
}
