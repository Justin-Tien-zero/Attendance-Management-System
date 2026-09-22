import type { PrismaClient, SystemSettings } from '@prisma/client';
import type { PrismaTransaction } from './prisma';

/**
 * 系統設定的讀取。單列資料表，不存在時以資料庫預設值建立。
 */
export async function getSettings(db: PrismaClient | PrismaTransaction): Promise<SystemSettings> {
  const existing = await db.systemSettings.findUnique({ where: { id: 'singleton' } });
  if (existing) return existing;
  return db.systemSettings.create({ data: { id: 'singleton' } });
}
