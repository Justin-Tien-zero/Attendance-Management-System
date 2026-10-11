import { dispatch } from '../mail/dispatch';
import {
  ErrorCode,
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  resetPasswordSchema,
  type ChangePasswordInput,
  type ForgotPasswordInput,
  type Locale,
  type LoginInput,
  type ResetPasswordInput,
  type Role,
} from '@ams/shared';
import type { PrismaClient } from '@prisma/client';
import { Router, type Response } from 'express';
import type { Env } from '../../config/env';
import { AppError } from '../../lib/app-error';
import { assertPasswordStrength, hashPassword, verifyPassword } from '../../lib/password';
import {
  ACCESS_TOKEN_COOKIE,
  REFRESH_TOKEN_COOKIE,
  accessCookieOptions,
  clearCookieOptions,
  generateOneTimeToken,
  hashToken,
  refreshCookieOptions,
  signAccessToken,
} from '../../lib/tokens';
import { authenticate, requireAuth } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/error';
import { body, validate } from '../../middleware/validate';
import type { MailPort } from '../mail/mail-port';
import {
  changePassword,
  login,
  logout,
  refresh,
  revokeAllSessions,
  toAuthenticatedUser,
  type IssuedTokens,
} from './auth.service';

export interface AuthRouterDeps {
  prisma: PrismaClient;
  env: Env;
  mailer: MailPort;
}

/** 密碼重設權杖的用途標記。與帳號邀請共用同一張表，以此欄位區分。 */
const RESET_PURPOSE = 'password_reset';

export function createAuthRouter({ prisma, env, mailer }: AuthRouterDeps): Router {
  const router = Router();

  /** 將憑證寫入 httpOnly cookie。回應主體絕不包含 token 本身。 */
  const setAuthCookies = (res: Response, tokens: IssuedTokens): void => {
    res.cookie(ACCESS_TOKEN_COOKIE, tokens.accessToken, accessCookieOptions(env));
    res.cookie(REFRESH_TOKEN_COOKIE, tokens.refreshToken, refreshCookieOptions(env));
  };

  const clearAuthCookies = (res: Response): void => {
    res.clearCookie(ACCESS_TOKEN_COOKIE, clearCookieOptions(env, '/'));
    res.clearCookie(REFRESH_TOKEN_COOKIE, clearCookieOptions(env, '/api/auth'));
  };

  router.post(
    '/login',
    validate({ body: loginSchema }),
    asyncHandler(async (req, res) => {
      const input = body<LoginInput>(req);
      const { user, tokens } = await login({ prisma, env }, input.email, input.password);

      setAuthCookies(res, tokens);
      res.json({ user: await toAuthenticatedUser(prisma, user) });
    }),
  );

  router.post(
    '/refresh',
    asyncHandler(async (req, res) => {
      const token = req.cookies?.[REFRESH_TOKEN_COOKIE];
      if (typeof token !== 'string' || token.length === 0) {
        throw new AppError(ErrorCode.REFRESH_TOKEN_INVALID);
      }

      const { user, tokens } = await refresh({ prisma, env }, token);
      setAuthCookies(res, tokens);
      res.json({ user: await toAuthenticatedUser(prisma, user) });
    }),
  );

  router.post(
    '/logout',
    asyncHandler(async (req, res) => {
      await logout(prisma, req.cookies?.[REFRESH_TOKEN_COOKIE]);
      clearAuthCookies(res);
      res.status(204).end();
    }),
  );

  // 目前登入者。強制改密碼狀態下仍可讀取，前端需要據此導向
  router.get(
    '/me',
    authenticate(env),
    asyncHandler(async (req, res) => {
      const { userId } = requireAuth(req);
      const user = await prisma.user.findUnique({ where: { id: userId } });
      if (!user) throw new AppError(ErrorCode.UNAUTHENTICATED);

      res.json({ user: await toAuthenticatedUser(prisma, user) });
    }),
  );

  /**
   * 變更密碼。
   *
   * 刻意不掛 requirePasswordChanged：強制改密碼狀態的使用者正是要靠這個
   * 端點脫離該狀態。
   */
  router.post(
    '/change-password',
    authenticate(env),
    validate({ body: changePasswordSchema }),
    asyncHandler(async (req, res) => {
      const { userId } = requireAuth(req);
      const input = body<ChangePasswordInput>(req);
      const currentRefreshToken = req.cookies?.[REFRESH_TOKEN_COOKIE];

      await changePassword(
        { prisma, env },
        userId,
        input.currentPassword,
        input.newPassword,
        typeof currentRefreshToken === 'string' ? { keepRefreshToken: currentRefreshToken } : {},
      );

      // 重新簽發存取憑證，讓 token 內的強制改密碼標記即時反映為 false
      const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
      res.cookie(
        ACCESS_TOKEN_COOKIE,
        signAccessToken({ sub: user.id, role: user.role as Role, mcp: false }, env),
        accessCookieOptions(env),
      );

      res.json({ user: await toAuthenticatedUser(prisma, user) });
    }),
  );

  /**
   * 忘記密碼。
   *
   * 無論信箱是否存在，回應內容與狀態碼完全相同，避免以回應差異列舉帳號。
   */
  router.post(
    '/forgot-password',
    validate({ body: forgotPasswordSchema }),
    asyncHandler(async (req, res) => {
      const { email } = body<ForgotPasswordInput>(req);
      const user = await prisma.user.findUnique({ where: { email } });

      if (user && user.status === 'active') {
        const { token, tokenHash } = generateOneTimeToken();
        await prisma.passwordToken.create({
          data: {
            userId: user.id,
            tokenHash,
            purpose: RESET_PURPOSE,
            expiresAt: new Date(Date.now() + env.PASSWORD_RESET_TTL_HOURS * 60 * 60 * 1000),
          },
        });

        dispatch(mailer, {
          to: user.email,
          locale: user.locale as Locale,
          template: 'password_reset',
          data: {
            name: user.name,
            resetUrl: env.APP_BASE_URL + '/reset-password?token=' + token,
            expiresInHours: env.PASSWORD_RESET_TTL_HOURS,
          },
        });
      }

      res.status(202).json({ accepted: true });
    }),
  );

  /** 以重設權杖設定新密碼。權杖僅能使用一次，成功後撤銷所有既有工作階段。 */
  router.post(
    '/reset-password',
    validate({ body: resetPasswordSchema }),
    asyncHandler(async (req, res) => {
      const input = body<ResetPasswordInput>(req);
      const stored = await prisma.passwordToken.findUnique({
        where: { tokenHash: hashToken(input.token) },
        include: { user: true },
      });

      if (!stored || stored.usedAt || stored.purpose !== RESET_PURPOSE) {
        throw new AppError(ErrorCode.RESET_TOKEN_INVALID);
      }
      if (stored.expiresAt <= new Date()) {
        throw new AppError(ErrorCode.RESET_TOKEN_EXPIRED);
      }
      if (stored.user.status !== 'active') {
        throw new AppError(ErrorCode.ACCOUNT_INACTIVE);
      }
      if (await verifyPassword(input.newPassword, stored.user.passwordHash)) {
        throw new AppError(ErrorCode.PASSWORD_SAME_AS_OLD);
      }
      assertPasswordStrength(input.newPassword, env.PASSWORD_MIN_LENGTH);

      const newHash = await hashPassword(input.newPassword);
      await prisma.$transaction([
        prisma.passwordToken.update({
          where: { id: stored.id },
          data: { usedAt: new Date() },
        }),
        prisma.user.update({
          where: { id: stored.userId },
          data: {
            passwordHash: newHash,
            mustChangePassword: false,
            // 重設密碼同時解除登入失敗鎖定
            failedLoginAttempts: 0,
            lockedUntil: null,
          },
        }),
      ]);

      await revokeAllSessions(prisma, stored.userId);
      res.status(204).end();
    }),
  );

  return router;
}
