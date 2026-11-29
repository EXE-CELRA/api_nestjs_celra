import {
  Injectable,
  CanActivate,
  ExecutionContext,
  UnauthorizedException,
  ServiceUnavailableException,
  Logger,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import * as crypto from 'crypto';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { PrismaService } from '../../database/prisma.service';

export interface JwtPayloadShape {
  sub: string;
  email?: string;
  role?: string;
  name?: string;
  organizationId?: string;
  isSuperAdmin?: boolean;
  jti?: string;
  pwdVer?: string;
  exp?: number;
}

export function computePasswordVersion(passwordHash: string): string {
  return crypto
    .createHash('sha256')
    .update(`celra-pwd-ver:${passwordHash}`)
    .digest('hex')
    .slice(0, 16);
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  private readonly logger = new Logger(JwtAuthGuard.name);

  // Cache ngắn hạn 60s kèm dấu vân tay mật khẩu (pwdVer) để thu hồi tức thì mọi JWT cũ khi đổi/reset mật khẩu
  private static readonly activeUserCache = new Map<
    string,
    { expiresAt: number; pwdVer: string }
  >();
  // Danh sách thu hồi tức thì theo JTI khi người dùng bấm Đăng xuất chủ động
  private static readonly revokedTokenJtis = new Map<string, number>();
  private readonly USER_CACHE_TTL_MS = 60 * 1000;

  constructor(
    private readonly jwtService: JwtService,
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  public static invalidateUserSessionCache(userId: string): void {
    JwtAuthGuard.activeUserCache.delete(userId);
  }

  public static revokeTokenJti(jti?: string, expUnixSeconds?: number): void {
    if (!jti) return;
    const now = Date.now();
    // Dọn các JTI đã hết hạn tự nhiên trước khi lưu mới
    if (JwtAuthGuard.revokedTokenJtis.size >= 2000) {
      for (const [k, expMs] of JwtAuthGuard.revokedTokenJtis.entries()) {
        if (expMs <= now) {
          JwtAuthGuard.revokedTokenJtis.delete(k);
        }
      }
      if (JwtAuthGuard.revokedTokenJtis.size >= 2000) {
        const oldest = JwtAuthGuard.revokedTokenJtis.keys().next().value;
        if (oldest) JwtAuthGuard.revokedTokenJtis.delete(oldest);
      }
    }
    const expiresAtMs = expUnixSeconds ? expUnixSeconds * 1000 : now + 7 * 24 * 60 * 60 * 1000;
    JwtAuthGuard.revokedTokenJtis.set(jti, expiresAtMs);
  }

  public static isTokenRevoked(jti?: string): boolean {
    if (!jti) return false;
    const expMs = JwtAuthGuard.revokedTokenJtis.get(jti);
    if (!expMs) return false;
    if (expMs <= Date.now()) {
      JwtAuthGuard.revokedTokenJtis.delete(jti);
      return false;
    }
    return true;
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest();
    const authHeader = request.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new UnauthorizedException('Yêu cầu cung cấp Access Token hợp lệ');
    }

    const token = authHeader.split(' ')[1];

    // Bước 1: Xác thực chữ ký & hạn JWT
    let payload: JwtPayloadShape;
    try {
      payload = await this.jwtService.verifyAsync<JwtPayloadShape>(token);
    } catch {
      throw new UnauthorizedException('Token không hợp lệ hoặc đã hết hạn');
    }

    // Bước 2: Kiểm tra danh sách thu hồi khi người dùng đã bấm Đăng xuất
    if (payload.jti && JwtAuthGuard.isTokenRevoked(payload.jti)) {
      throw new UnauthorizedException('Phiên đăng nhập này đã kết thúc. Vui lòng đăng nhập lại.');
    }

    // Bước 3: Kiểm tra tài khoản tồn tại & đối chiếu dấu vân tay mật khẩu (pwdVer)
    // Khi người dùng đổi hoặc đặt lại mật khẩu, passwordHash thay đổi -> pwdVer đổi ngay -> toàn bộ token cũ chết tức thì!
    if (payload.sub !== 'admin-virtual-system-id') {
      const now = Date.now();
      let cached = JwtAuthGuard.activeUserCache.get(payload.sub);

      if (!cached || cached.expiresAt <= now) {
        let dbUser: { id: string; passwordHash: string } | null = null;
        try {
          dbUser = await this.prisma.user.findUnique({
            where: { id: payload.sub },
            select: { id: true, passwordHash: true },
          });
        } catch (dbErr: unknown) {
          const msg = dbErr instanceof Error ? dbErr.message : String(dbErr);
          this.logger.error(`Lỗi kết nối DB khi kiểm tra phiên người dùng (${payload.sub}): ${msg}`);
          throw new ServiceUnavailableException(
            'Hệ thống cơ sở dữ liệu đang bận xử lý, vui lòng thử lại sau giây lát',
          );
        }

        if (!dbUser) {
          JwtAuthGuard.activeUserCache.delete(payload.sub);
          throw new UnauthorizedException('Tài khoản đã bị xóa hoặc không còn tồn tại trên hệ thống');
        }

        const currentPwdVer = computePasswordVersion(dbUser.passwordHash);
        if (JwtAuthGuard.activeUserCache.size >= 1000) {
          const oldestKey = JwtAuthGuard.activeUserCache.keys().next().value;
          if (oldestKey) {
            JwtAuthGuard.activeUserCache.delete(oldestKey);
          }
        }
        cached = {
          expiresAt: now + this.USER_CACHE_TTL_MS,
          pwdVer: currentPwdVer,
        };
        JwtAuthGuard.activeUserCache.set(payload.sub, cached);
      }

      if (!payload.pwdVer || payload.pwdVer !== cached.pwdVer) {
        throw new UnauthorizedException(
          'Phiên đăng nhập cũ đã hết hiệu lực do mật khẩu đã được thay đổi. Vui lòng đăng nhập lại.',
        );
      }
    }

    request.user = payload;
    request.organizationId = request.headers['x-organization-id'] || payload.organizationId;
    return true;
  }
}
