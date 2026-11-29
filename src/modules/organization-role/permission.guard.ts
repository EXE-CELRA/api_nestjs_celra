import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Membership, UserRole } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';
import {
  REQUIRE_PERMISSION_KEY,
  RequirePermissionMetadata,
} from './require-permission.decorator';

interface CachedRolePermissions {
  roleId: string;
  code: string;
  isProtected: boolean;
  isActive: boolean;
  permissionCodes: Set<string>;
  expiresAt: number;
}

@Injectable()
export class PermissionGuard implements CanActivate {
  private static readonly roleCache = new Map<string, CachedRolePermissions>();
  private static readonly ROLE_CACHE_TTL_MS = 30 * 1000;

  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  public static invalidateRoleCache(roleId?: string): void {
    if (roleId) {
      PermissionGuard.roleCache.delete(roleId);
      return;
    }
    PermissionGuard.roleCache.clear();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const requiredPermissions = this.reflector.getAllAndOverride<
      RequirePermissionMetadata[]
    >(REQUIRE_PERMISSION_KEY, [context.getHandler(), context.getClass()]);

    if (!requiredPermissions || requiredPermissions.length === 0) {
      return true;
    }

    const request = context.switchToHttp().getRequest();
    const user = request.user;
    if (!user) {
      throw new ForbiddenException('Yêu cầu xác thực tài khoản để kiểm tra quyền');
    }

    const activeMembership: Membership | undefined = request.activeMembership;
    if (!activeMembership) {
      throw new ForbiddenException(
        'Không xác định được tư cách thành viên trong doanh nghiệp hiện tại',
      );
    }

    // Legacy owner chưa backfill organizationRoleId vẫn luôn giữ toàn quyền owner
    if (
      activeMembership.role === UserRole.owner &&
      !activeMembership.organizationRoleId
    ) {
      return true;
    }

    const resolvedRole = await this.resolveRolePermissions(activeMembership);
    if (!resolvedRole) {
      // Fallback tương thích khi DB chưa kịp sync/seed vai trò động
      if (activeMembership.role === UserRole.owner) {
        return true;
      }
      throw new ForbiddenException(
        'Tài khoản chưa được gán vai trò hợp lệ trong doanh nghiệp. Vui lòng liên hệ Chủ doanh nghiệp.',
      );
    }

    if (!resolvedRole.isActive) {
      throw new ForbiddenException(
        'Vai trò của bạn hiện đang tạm ngưng hoạt động. Vui lòng liên hệ Chủ doanh nghiệp.',
      );
    }

    if (resolvedRole.isProtected || resolvedRole.code === 'OWNER') {
      return true;
    }

    const missing = requiredPermissions.filter(
      (reqPerm) => !resolvedRole.permissionCodes.has(reqPerm.code),
    );

    if (missing.length > 0) {
      const missingLabels = missing.map((m) => `${m.name} (${m.code})`).join(', ');
      throw new ForbiddenException(
        `Vai trò "${resolvedRole.code}" không có quyền thực hiện thao tác này. Quyền yêu cầu: ${missingLabels}.`,
      );
    }

    return true;
  }

  private async resolveRolePermissions(
    membership: Membership,
  ): Promise<CachedRolePermissions | null> {
    let targetRoleId = membership.organizationRoleId || null;

    if (!targetRoleId) {
      const fallbackRole = await this.prisma.organizationRole.findFirst({
        where: {
          organizationId: membership.organizationId,
          baseSystemRole: membership.role,
        },
        select: { id: true },
        orderBy: { createdAt: 'asc' },
      });
      targetRoleId = fallbackRole?.id || null;
    }

    if (!targetRoleId) {
      return null;
    }

    const now = Date.now();
    const cached = PermissionGuard.roleCache.get(targetRoleId);
    if (cached && cached.expiresAt > now) {
      return cached;
    }

    const role = await this.prisma.organizationRole.findUnique({
      where: { id: targetRoleId },
      include: {
        rolePermissions: {
          select: { permissionCode: true },
        },
      },
    });

    if (!role || role.organizationId !== membership.organizationId) {
      PermissionGuard.roleCache.delete(targetRoleId);
      return null;
    }

    const entry: CachedRolePermissions = {
      roleId: role.id,
      code: role.code,
      isProtected: role.isProtected,
      isActive: role.isActive,
      permissionCodes: new Set(role.rolePermissions.map((rp) => rp.permissionCode)),
      expiresAt: now + PermissionGuard.ROLE_CACHE_TTL_MS,
    };

    if (PermissionGuard.roleCache.size >= 1000) {
      const oldestKey = PermissionGuard.roleCache.keys().next().value;
      if (oldestKey) {
        PermissionGuard.roleCache.delete(oldestKey);
      }
    }
    PermissionGuard.roleCache.set(targetRoleId, entry);

    return entry;
  }
}
