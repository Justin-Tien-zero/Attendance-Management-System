import { ErrorCode, type Role } from '@ams/shared';
import type { RequestHandler } from 'express';
import type { Env } from '../config/env';
import { AppError } from '../lib/app-error';
import { ACCESS_TOKEN_COOKIE, verifyAccessToken } from '../lib/tokens';

/**
 * 認證與授權 middleware。
 *
 * 未認證與權限不足回傳不同的錯誤代碼：前端據此決定是導向登入頁，
 * 還是顯示「無權限」提示。
 */

export interface AuthContext {
  userId: string;
  role: Role;
  mustChangePassword: boolean;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

/** 驗證存取憑證並填入 req.auth。憑證缺漏或無效一律回傳未認證。 */
export function authenticate(env: Env): RequestHandler {
  return (req, _res, next) => {
    const token = req.cookies?.[ACCESS_TOKEN_COOKIE];
    if (typeof token !== 'string' || token.length === 0) {
      next(new AppError(ErrorCode.UNAUTHENTICATED));
      return;
    }

    const payload = verifyAccessToken(token, env);
    if (!payload) {
      next(new AppError(ErrorCode.UNAUTHENTICATED));
      return;
    }

    req.auth = {
      userId: payload.sub,
      role: payload.role,
      mustChangePassword: payload.mcp,
    };
    next();
  };
}

/** 限定角色。必須掛在 authenticate 之後。 */
export function requireRole(...roles: Role[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.auth) {
      next(new AppError(ErrorCode.UNAUTHENTICATED));
      return;
    }
    if (!roles.includes(req.auth.role)) {
      next(new AppError(ErrorCode.FORBIDDEN));
      return;
    }
    next();
  };
}

/**
 * 攔截尚未完成強制改密碼的使用者。
 *
 * 掛在所有業務路由之前；變更密碼與登出端點不掛此 middleware，
 * 否則使用者將無法脫離該狀態。
 */
export const requirePasswordChanged: RequestHandler = (req, _res, next) => {
  if (!req.auth) {
    next(new AppError(ErrorCode.UNAUTHENTICATED));
    return;
  }
  if (req.auth.mustChangePassword) {
    next(new AppError(ErrorCode.PASSWORD_CHANGE_REQUIRED));
    return;
  }
  next();
};

/** 取得已認證的使用者資訊。未認證時拋出，供路由處理函式安全使用。 */
export function requireAuth(req: Express.Request): AuthContext {
  if (!req.auth) throw new AppError(ErrorCode.UNAUTHENTICATED);
  return req.auth;
}
