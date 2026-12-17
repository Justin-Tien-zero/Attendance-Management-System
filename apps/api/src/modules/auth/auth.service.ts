import { ErrorCode, type AuthenticatedUser, type Locale, type Role } from '@ams/shared';
import type { PrismaClient, User } from '@prisma/client';
import type { Env } from '../../config/env';
import { AppError } from '../../lib/app-error';
import { assertPasswordStrength, hashPassword, verifyPassword } from '../../lib/password';
import { generateRefreshToken, hashToken, signAccessToken } from '../../lib/tokens';
import { coordinatorCountries } from '../mobility/permission';
import { canAssignAnyShift } from '../shift/permission';

/**
 * 認證邏輯。
 *
 * 與路由分離，讓登入、續期、改密碼這些規則能被獨立測試，也讓其他模組
 * （例如使用者管理在重設密碼後撤銷工作階段）能直接重用。
 */

export interface AuthDeps {
  prisma: PrismaClient;
  env: Env;
}

export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
}

/** 把使用者轉為可安全回傳給前端的形狀。絕不包含密碼相關欄位。 */
export async function toAuthenticatedUser(
  prisma: PrismaClient,
  user: User,
): Promise<AuthenticatedUser> {
  const actor = { userId: user.id, role: user.role as Role };
  const [department, subordinateCount, canAssignShifts, mobilityCountries] = await Promise.all([
    user.departmentId
      ? prisma.department.findUnique({
          where: { id: user.departmentId },
          select: { name: true },
        })
      : Promise.resolve(null),
    prisma.user.count({ where: { managerId: user.id, status: 'active' } }),
    canAssignAnyShift(prisma, actor),
    coordinatorCountries(prisma, actor),
  ]);

  return {
    id: user.id,
    email: user.email,
    name: user.name,
    employeeNo: user.employeeNo,
    role: user.role as Role,
    locale: user.locale as Locale,
    departmentId: user.departmentId,
    departmentName: department?.name ?? null,
    managerId: user.managerId,
    mustChangePassword: user.mustChangePassword,
    isManager: subordinateCount > 0,
    canAssignShifts,
    mobilityCoordinatorCountries: [...mobilityCountries].sort(),
  };
}

/** 簽發一組新憑證，並將續期憑證的雜湊寫入資料庫。 */
export async function issueTokens({ prisma, env }: AuthDeps, user: User): Promise<IssuedTokens> {
  const accessToken = signAccessToken(
    { sub: user.id, role: user.role as Role, mcp: user.mustChangePassword },
    env,
  );

  const { token, tokenHash } = generateRefreshToken();
  await prisma.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash,
      expiresAt: new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000),
    },
  });

  return { accessToken, refreshToken: token };
}

/**
 * 登入。
 *
 * 帳號不存在與密碼錯誤回傳完全相同的錯誤代碼，避免以回應差異列舉帳號。
 * 即使帳號不存在也執行一次雜湊比對，讓兩條路徑的耗時接近，不洩漏時序訊息。
 */
export async function login(
  deps: AuthDeps,
  email: string,
  password: string,
): Promise<{ user: User; tokens: IssuedTokens }> {
  const { prisma, env } = deps;
  const user = await prisma.user.findUnique({ where: { email: email.toLowerCase() } });

  if (!user) {
    // 對照用的假雜湊，使耗時與真實比對相當
    await verifyPassword(
      password,
      '$2a$12$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalid',
    );
    throw new AppError(ErrorCode.INVALID_CREDENTIALS);
  }

  // 鎖定期間一律拒絕，即使密碼正確
  if (user.lockedUntil && user.lockedUntil > new Date()) {
    throw new AppError(ErrorCode.TOO_MANY_LOGIN_ATTEMPTS, {
      params: {
        retryAfterSeconds: Math.ceil((user.lockedUntil.getTime() - Date.now()) / 1000),
      },
    });
  }

  const passwordMatches = await verifyPassword(password, user.passwordHash);
  if (!passwordMatches) {
    await recordFailedAttempt(deps, user);
    throw new AppError(ErrorCode.INVALID_CREDENTIALS);
  }

  // 密碼正確但帳號非在職：明確告知帳號狀態，且不發放任何憑證
  if (user.status !== 'active') {
    throw new AppError(ErrorCode.ACCOUNT_INACTIVE);
  }

  // 成功登入後重置失敗計數
  if (user.failedLoginAttempts > 0 || user.lockedUntil) {
    await prisma.user.update({
      where: { id: user.id },
      data: { failedLoginAttempts: 0, lockedUntil: null },
    });
  }

  const tokens = await issueTokens({ prisma, env }, user);
  return { user, tokens };
}

/** 記錄一次失敗登入，達到上限時設定冷卻截止時間。 */
async function recordFailedAttempt({ prisma, env }: AuthDeps, user: User): Promise<void> {
  const attempts = user.failedLoginAttempts + 1;
  const reachedLimit = attempts >= env.LOGIN_MAX_ATTEMPTS;

  await prisma.user.update({
    where: { id: user.id },
    data: {
      failedLoginAttempts: reachedLimit ? 0 : attempts,
      lockedUntil: reachedLimit
        ? new Date(Date.now() + env.LOGIN_LOCKOUT_MINUTES * 60 * 1000)
        : null,
    },
  });
}

/**
 * 以續期憑證換發新的存取憑證。
 *
 * 採用輪替（rotation）：舊的續期憑證立即撤銷並發放新的，
 * 使被竊取的憑證只能使用一次。
 */
export async function refresh(
  deps: AuthDeps,
  refreshTokenValue: string,
): Promise<{ user: User; tokens: IssuedTokens }> {
  const { prisma, env } = deps;
  const stored = await prisma.refreshToken.findUnique({
    where: { tokenHash: hashToken(refreshTokenValue) },
    include: { user: true },
  });

  if (!stored || stored.revokedAt) {
    throw new AppError(ErrorCode.REFRESH_TOKEN_INVALID);
  }
  if (stored.expiresAt <= new Date()) {
    throw new AppError(ErrorCode.REFRESH_TOKEN_EXPIRED);
  }
  if (stored.user.status !== 'active') {
    throw new AppError(ErrorCode.ACCOUNT_INACTIVE);
  }

  await prisma.refreshToken.update({
    where: { id: stored.id },
    data: { revokedAt: new Date() },
  });

  const tokens = await issueTokens({ prisma, env }, stored.user);
  return { user: stored.user, tokens };
}

/** 登出：撤銷該工作階段的續期憑證。找不到憑證時靜默成功，避免洩漏其有效性。 */
export async function logout(
  prisma: PrismaClient,
  refreshTokenValue: string | undefined,
): Promise<void> {
  if (!refreshTokenValue) return;

  await prisma.refreshToken.updateMany({
    where: { tokenHash: hashToken(refreshTokenValue), revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

/** 撤銷某使用者的所有續期憑證。變更密碼與停用帳號時使用。 */
export async function revokeAllSessions(
  prisma: PrismaClient,
  userId: string,
  options: { exceptTokenHash?: string } = {},
): Promise<number> {
  const result = await prisma.refreshToken.updateMany({
    where: {
      userId,
      revokedAt: null,
      ...(options.exceptTokenHash ? { tokenHash: { not: options.exceptTokenHash } } : {}),
    },
    data: { revokedAt: new Date() },
  });
  return result.count;
}

/**
 * 變更密碼。
 *
 * 需驗證目前密碼；成功後撤銷其他所有工作階段，但保留目前這一個，
 * 讓使用者不會在改密碼後立刻被自己登出。
 */
export async function changePassword(
  deps: AuthDeps,
  userId: string,
  currentPassword: string,
  newPassword: string,
  options: { keepRefreshToken?: string } = {},
): Promise<void> {
  const { prisma, env } = deps;
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });

  if (!(await verifyPassword(currentPassword, user.passwordHash))) {
    throw new AppError(ErrorCode.CURRENT_PASSWORD_INCORRECT);
  }
  if (await verifyPassword(newPassword, user.passwordHash)) {
    throw new AppError(ErrorCode.PASSWORD_SAME_AS_OLD);
  }
  assertPasswordStrength(newPassword, env.PASSWORD_MIN_LENGTH);

  await prisma.user.update({
    where: { id: userId },
    data: {
      passwordHash: await hashPassword(newPassword),
      mustChangePassword: false,
    },
  });

  await revokeAllSessions(prisma, userId, {
    ...(options.keepRefreshToken ? { exceptTokenHash: hashToken(options.keepRefreshToken) } : {}),
  });
}
