/**
 * 向量檢索。
 *
 * 純函式，不碰資料庫：語料目前全量載入記憶體後逐一比對，但這個選擇只與
 * 「資料從哪來」有關。把相似度計算與排序獨立出來，日後語料成長到需要
 * pgvector 或外部向量庫時，換掉的是載入層，這裡一行都不必動。
 *
 * 規模依據：126 區塊 × 2 語言 × 1536 維 × 4 bytes ≈ 1.5 MB，
 * 逐一算餘弦相似度是微秒等級。為此引入向量資料庫是拿維運成本換用不到的能力。
 */

/**
 * 餘弦相似度。
 *
 * 不先做正規化快取：這個語料的規模下，每次重算的成本遠低於維護一份
 * 正規化副本的複雜度，而且 embedding 服務回傳的向量本來多半已接近單位長度。
 */
export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length) {
    throw new Error(`向量維度不符：${a.length} 與 ${b.length}`);
  }

  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }

  const denominator = Math.sqrt(normA) * Math.sqrt(normB);
  // 零向量沒有方向，相似度無從定義；回傳 0 而非 NaN，讓排序仍然成立
  return denominator === 0 ? 0 : dot / denominator;
}

export interface Candidate<T> {
  vector: Float32Array;
  value: T;
}

export interface Scored<T> {
  value: T;
  score: number;
}

/**
 * 取出與問句最相近的前 N 筆。
 *
 * 不設相似度門檻：門檻單獨使用會同時產生漏答與錯答——低分不代表答不出來，
 * 高分也不代表相關。相關性的判斷交給生成端（它看得到實際內容），
 * 這裡只負責把最有機會的幾筆交出去。分數仍然回傳，供排錯與日後調校。
 */
export function rankByCosine<T>(
  query: Float32Array,
  candidates: Candidate<T>[],
  topK: number,
): Scored<T>[] {
  if (topK <= 0) return [];

  const scored = candidates.map((candidate) => ({
    value: candidate.value,
    score: cosineSimilarity(query, candidate.vector),
  }));

  // 分數相同時維持原本順序，讓結果可重現
  return scored
    .map((item, index) => ({ item, index }))
    .sort((a, b) => b.item.score - a.item.score || a.index - b.index)
    .slice(0, topK)
    .map(({ item }) => item);
}

/**
 * 把資料庫的 bytea 還原成向量。
 *
 * 參數型別是 Uint8Array 而非 Buffer：Prisma 的 Bytes 欄位回傳的是前者。
 */
export function toVector(bytes: Uint8Array): Float32Array {
  /*
   * 以位元組複製而非直接包裝 bytes.buffer：Node 的 Buffer 可能是共用
   * ArrayBuffer 的一段切片，直接包裝會讀到相鄰資料。
   */
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  return new Float32Array(copy);
}

/** 把向量序列化成可寫入資料庫的位元組。 */
export function toBuffer(vector: Float32Array): Buffer {
  return Buffer.from(vector.buffer, vector.byteOffset, vector.byteLength);
}
