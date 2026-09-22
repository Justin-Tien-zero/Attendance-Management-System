import { createHash, randomBytes } from 'node:crypto';
import type { Role } from '@ams/shared';
import jwt from 'jsonwebtoken';
import type { Env } from '../config/env';

/**
 * 憑證的簽發與驗證。
 *
 * access token 為短期且無狀態，避免每個請求都查資料庫；
 * refresh token 則在資料庫保存其雜湊，使登出與變更密碼能即時撤銷所有工作階段。
 */

/** access token 的內容。只放授權判斷必需的欄位，不放個資。 */
export interface AccessTokenPayload {
  sub: string;
  role: Role;
  /** 強制改密碼狀態也放進 token，讓攔截 middleware 不必查庫 */
  mcp: boolean;
}

const ISSUER = 'ams';

export function signAccessToken(payload: AccessTokenPayload, env: Env): string {
  return jwt.sign(payload, env.JWT_ACCESS_SECRET, {
    expiresIn: env.ACCESS_TOKEN_TTL_MINUTES * 60,
    issuer: ISSUER,
  });
}

/** 驗證 access token。無效或過期一律回傳 null，由呼叫端決定回應哪個錯誤代碼。 */
export function verifyAccessToken(token: string, env: Env): AccessTokenPayload | null {
  try {
    const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET, { issuer: ISSUER });
    if (typeof decoded === 'string') return null;

    const { sub, role, mcp } = decoded as jwt.JwtPayload & Partial<AccessTokenPayload>;
    if (typeof sub !== 'string' || typeof role !== 'string' || typeof mcp !== 'boolean') {
      return null;
    }
    return { sub, role: role as Role, mcp };
  } catch {
    return null;
  }
}

/**
 * 產生續期憑證。
 *
 * 回傳明文（寫入 cookie）與雜湊（存資料庫）。資料庫只保存雜湊，
 * 資料庫外洩時無法直接拿來冒用工作階段。
 */
export function generateRefreshToken(): { token: string; tokenHash: string } {
  const token = randomBytes(48).toString('base64url');
  return { token, tokenHash: hashToken(token) };
}

/**
 * 對一次性權杖取雜湊。
 *
 * 使用 SHA-256 而非 bcrypt：這些權杖本身就是 48 位元組的高熵隨機值，
 * 不存在字典攻擊的空間，而查表時需要能以雜湊值直接建立索引查詢。
 */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** 產生一次性權杖（帳號邀請、密碼重設）。 */
export function generateOneTimeToken(): { token: string; tokenHash: string } {
  return generateRefreshToken();
}

/** cookie 名稱。 */
export const ACCESS_TOKEN_COOKIE = 'ams_access_token';
export const REFRESH_TOKEN_COOKIE = 'ams_refresh_token';

/** cookie 設定。憑證一律不可由前端指令碼讀取。 */
export function accessCookieOptions(env: Env) {
  return {
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    path: '/',
    maxAge: env.ACCESS_TOKEN_TTL_MINUTES * 60 * 1000,
  };
}

export function refreshCookieOptions(env: Env) {
  return {
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    // 只在續期與登出端點會用到，縮小傳送範圍
    path: '/api/auth',
    maxAge: env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
  };
}

/** 清除 cookie 時必須帶上與設定時相同的屬性，否則瀏覽器不會移除。 */
export function clearCookieOptions(env: Env, path: string) {
  return {
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    path,
  };
}
