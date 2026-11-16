import type { Env } from '../../config/env';
import { EmbeddingError, type EmbeddingKind, type EmbeddingPort } from './ports';

/**
 * 以 Voyage AI 產生向量。
 *
 * 選它有三個理由：Anthropic 自己沒有嵌入模型而官方文件就指向這一家；
 * 它的多語檢索品質是主打，而這份語料是中英對照；免費額度兩億 tokens，
 * 本專案全量索引約三萬五千 tokens，實務上不會產生費用。
 *
 * 金鑰由 MongoDB Atlas 發放（AI Model APIs → Create model API key），
 * 端點也在 Atlas 網域下——Voyage 已併入 MongoDB，舊的 api.voyageai.com 是另一套。
 */

const EMBEDDINGS_URL = 'https://ai.mongodb.com/v1/embeddings';

/** 預設用 voyage-4：中英對照的語料，多語檢索品質比每百萬 token 幾分錢重要。 */
const DEFAULT_MODEL = 'voyage-4';
const DEFAULT_DIMENSIONS = 1024;

interface Deps {
  env: Env;
  /** 供測試注入 */
  fetchImpl?: typeof fetch;
}

export class VoyageEmbedding implements EmbeddingPort {
  readonly model: string;
  readonly dimensions = DEFAULT_DIMENSIONS;
  private readonly env: Env;
  private readonly fetchImpl: typeof fetch;

  constructor({ env, fetchImpl }: Deps) {
    this.env = env;
    this.model = env.HANDBOOK_EMBEDDING_MODEL ?? DEFAULT_MODEL;
    this.fetchImpl = fetchImpl ?? fetch;
  }

  async embed(texts: string[], kind: EmbeddingKind): Promise<Float32Array[]> {
    if (texts.length === 0) return [];
    try {
      const response = await this.fetchImpl(EMBEDDINGS_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.env.VOYAGE_API_KEY ?? ''}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: this.model,
          input: texts,
          // 內容與問句分別加上不同的前綴向量化，官方文件要求不得省略
          input_type: kind,
          output_dimension: this.dimensions,
        }),
        // 使用者正在等結果，等待必須有上限
        signal: AbortSignal.timeout(this.env.HANDBOOK_TIMEOUT_MS),
      });

      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        throw new Error(`${response.status}${detail ? `：${detail.slice(0, 300)}` : ''}`);
      }

      const json = (await response.json()) as {
        data?: { embedding?: number[]; index?: number }[];
      };
      const rows = json.data ?? [];
      if (rows.length !== texts.length) {
        throw new Error(`回傳的向量數量 ${rows.length} 與輸入的 ${texts.length} 不符`);
      }

      // 回應不保證依輸入順序，依 index 歸位；錯位會讓整批語料的向量對到錯的內容
      const ordered = [...rows].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
      return ordered.map((row) => Float32Array.from(row.embedding ?? []));
    } catch (error) {
      throw new EmbeddingError(error instanceof Error ? error.message : String(error), {
        cause: error,
      });
    }
  }
}
