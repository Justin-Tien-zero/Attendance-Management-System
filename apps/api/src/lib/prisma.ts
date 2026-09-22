import { PrismaClient } from '@prisma/client';

/**
 * 共用的資料庫連線。
 *
 * 整個行程共用單一 PrismaClient：每個實例都自帶連線池，重複建立會耗盡
 * PostgreSQL 的連線數上限。
 */
let client: PrismaClient | null = null;

export function getPrisma(): PrismaClient {
  if (!client) {
    client = new PrismaClient({
      log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
    });
  }
  return client;
}

/** 供測試注入替代連線（例如指向測試資料庫）。 */
export function setPrisma(instance: PrismaClient | null): void {
  client = instance;
}

export async function disconnectPrisma(): Promise<void> {
  if (client) {
    await client.$disconnect();
    client = null;
  }
}

/** 交易中使用的連線型別：不含 $transaction 等頂層方法。 */
export type PrismaTransaction = Omit<
  PrismaClient,
  '$connect' | '$disconnect' | '$on' | '$transaction' | '$use' | '$extends'
>;
