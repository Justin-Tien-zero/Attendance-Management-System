import { describe, expect, it } from 'vitest';
import { cosineSimilarity, rankByCosine, toBuffer, toVector } from './retrieve';

/** 以人工構造的向量測試，不碰資料庫也不碰嵌入服務。 */
const v = (...values: number[]) => Float32Array.from(values);

describe('cosineSimilarity', () => {
  it('同向為 1、反向為 -1、正交為 0', () => {
    expect(cosineSimilarity(v(1, 0), v(1, 0))).toBeCloseTo(1);
    expect(cosineSimilarity(v(1, 0), v(-1, 0))).toBeCloseTo(-1);
    expect(cosineSimilarity(v(1, 0), v(0, 1))).toBeCloseTo(0);
  });

  it('不受長度影響，只看方向', () => {
    expect(cosineSimilarity(v(1, 1), v(5, 5))).toBeCloseTo(1);
  });

  it('零向量回傳 0 而非 NaN', () => {
    // 回傳 NaN 會讓排序變成未定義行為，整批結果順序無法重現
    expect(cosineSimilarity(v(0, 0), v(1, 1))).toBe(0);
  });

  it('維度不符時拋錯', () => {
    // 換了嵌入模型卻沒重建語料時，這是唯一會浮上來的徵兆
    expect(() => cosineSimilarity(v(1, 0), v(1, 0, 0))).toThrow(/維度/);
  });
});

describe('rankByCosine', () => {
  const query = v(1, 0, 0);
  const candidates = [
    { vector: v(0, 1, 0), value: 'orthogonal' },
    { vector: v(0.9, 0.1, 0), value: 'close' },
    { vector: v(1, 0, 0), value: 'exact' },
    { vector: v(-1, 0, 0), value: 'opposite' },
  ];

  it('依相似度由高至低排序', () => {
    const ranked = rankByCosine(query, candidates, 4);
    expect(ranked.map((r) => r.value)).toEqual(['exact', 'close', 'orthogonal', 'opposite']);
  });

  it('只取前 N 個', () => {
    expect(rankByCosine(query, candidates, 2).map((r) => r.value)).toEqual(['exact', 'close']);
  });

  it('topK 大於候選數時回傳全部', () => {
    expect(rankByCosine(query, candidates, 99)).toHaveLength(4);
  });

  it('topK 為 0 或負數時回傳空陣列', () => {
    expect(rankByCosine(query, candidates, 0)).toEqual([]);
    expect(rankByCosine(query, candidates, -1)).toEqual([]);
  });

  it('候選為空時回傳空陣列', () => {
    expect(rankByCosine(query, [], 5)).toEqual([]);
  });

  it('分數相同時維持原本順序', () => {
    // 結果可重現，排錯時才不會每次看到不同的來源章節
    const tied = [
      { vector: v(1, 0, 0), value: 'first' },
      { vector: v(2, 0, 0), value: 'second' },
    ];
    expect(rankByCosine(query, tied, 2).map((r) => r.value)).toEqual(['first', 'second']);
  });

  it('同時回傳分數', () => {
    expect(rankByCosine(query, candidates, 1)[0].score).toBeCloseTo(1);
  });
});

describe('向量與位元組的往返', () => {
  it('序列化後還原得到相同的值', () => {
    const original = v(0.5, -0.25, 1, 0);
    expect(Array.from(toVector(toBuffer(original)))).toEqual(Array.from(original));
  });

  it('從共用 ArrayBuffer 的切片還原時不讀到相鄰資料', () => {
    // Node 會把小的 Buffer 配置在共用的記憶體池上，直接包裝 buffer.buffer 會讀錯
    const pool = Buffer.alloc(64);
    pool.writeFloatLE(7, 0);
    const slice = pool.subarray(8, 16);
    slice.writeFloatLE(1.5, 0);
    slice.writeFloatLE(-2.5, 4);
    expect(Array.from(toVector(slice))).toEqual([1.5, -2.5]);
  });
});
