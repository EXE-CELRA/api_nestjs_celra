import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Membership, MembershipStatus, UserRole } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { OrganizationMembershipGuard } from '../../common/guards/organization-membership.guard';
import { MasterCatalogService } from '../master-catalog/master-catalog.service';
import {
  DEFAULT_ORG_ROLE_SEEDS,
  DefaultRoleSeedConfig,
  PERMISSION_MODULES,
  RESERVED_ROLE_CODES,
  ROLE_CODE_REGEX,
  normalizeRoleCode,
} from './permission.constants';
import {
  CloneOrganizationRoleDto,
  CreateOrganizationRoleDto,
  UpdateOrganizationRoleDto,
} from './dto/organization-role.dto';
import { PermissionGuard } from './permission.guard';
import { PermissionScannerService } from './permission-scanner.service';

@Injectable()
export class OrganizationRoleService {
  private readonly logger = new Logger(OrganizationRoleService.name);
  private readonly seedInFlight = new Map<string, Promise<void>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly scannerService: PermissionScannerService,
    @Optional() private readonly masterCatalogService?: MasterCatalogService,
  ) {}

  /**
   * Đảm bảo doanh nghiệp đã có bộ vai trò khởi tạo và các thành viên cũ được gắn organizationRoleId.
   * An toàn khi gọi lặp (idempotent) và chống race condition theo từng organizationId.
   */
  async ensureOrgRolesSeeded(orgId: string): Promise<void> {
    if (!orgId) return;

    const existingPromise = this.seedInFlight.get(orgId);
    if (existingPromise) {
      await existingPromise;
      return;
    }

    const job = this.doSeedOrgRoles(orgId).finally(() => {
      this.seedInFlight.delete(orgId);
    });
    this.seedInFlight.set(orgId, job);
    await job;
  }

  private async doSeedOrgRoles(orgId: string): Promise<void> {
    const existingCount = await this.prisma.organizationRole.count({
      where: { organizationId: orgId },
    });

    if (existingCount === 0) {
      // Bảo đảm PermissionCatalog đã có dữ liệu trước khi seed quyền mặc định
      const catalogCount = await this.prisma.permissionCatalog.count();
      if (catalogCount === 0) {
        const scanned = this.scannerService.getScannedPermissions();
        await this.scannerService.syncToDatabase(scanned);
      }

      const validCatalogCodes = new Set(
        (
          await this.prisma.permissionCatalog.findMany({
            where: { isActive: true, isDeprecated: false },
            select: { code: true },
          })
        ).map((c) => c.code),
      );

      // Lấy danh sách mẫu vai trò từ Danh mục dùng chung (ROLE_TEMPLATE) thay vì seed cứng
      const catalogRoleTemplates = this.masterCatalogService
        ? await this.masterCatalogService.getEffectiveGroupItems('ROLE_TEMPLATE', orgId)
        : [];

      const roleSeeds: DefaultRoleSeedConfig[] =
        catalogRoleTemplates.length > 0
          ? catalogRoleTemplates.map((tpl) => {
              const meta = tpl.metadata || {};
              return {
                code: tpl.code,
                name: tpl.name,
                description: tpl.description || '',
                baseSystemRole:
                  (meta.baseSystemRole as UserRole) ||
                  (tpl.code === 'OWNER' ? UserRole.owner : UserRole.staff),
                isSystem: Boolean(meta.isSystem) || tpl.code === 'OWNER',
                isProtected: Boolean(meta.isProtected) || tpl.code === 'OWNER',
                grantAllCatalogPermissions:
                  Boolean(meta.grantAllCatalogPermissions) || tpl.code === 'OWNER',
                defaultPermissionCodes: Array.isArray(meta.defaultPermissionCodes)
                  ? (meta.defaultPermissionCodes as string[])
                  : [],
              };
            })
          : DEFAULT_ORG_ROLE_SEEDS;

      for (const seed of roleSeeds) {
        const createdRole = await this.prisma.organizationRole.upsert({
          where: {
            organizationId_code: {
              organizationId: orgId,
              code: seed.code,
            },
          },
          create: {
            organizationId: orgId,
            code: seed.code,
            name: seed.name,
            description: seed.description,
            baseSystemRole: seed.baseSystemRole,
            isSystem: seed.isSystem,
            isProtected: seed.isProtected,
            isActive: true,
          },
          update: {},
        });

        const targetCodes = seed.grantAllCatalogPermissions
          ? Array.from(validCatalogCodes)
          : seed.defaultPermissionCodes.filter((c) => validCatalogCodes.has(c));

        if (targetCodes.length > 0) {
          await this.prisma.organizationRolePermission.createMany({
            data: targetCodes.map((permissionCode) => ({
              roleId: createdRole.id,
              permissionCode,
            })),
            skipDuplicates: true,
          });
        }
      }
    }

    // Backfill các membership cũ trong DN chưa có organizationRoleId
    const legacyMemberships = await this.prisma.membership.findMany({
      where: { organizationId: orgId, organizationRoleId: null },
      select: { id: true, role: true },
    });

    if (legacyMemberships.length > 0) {
      const roles = await this.prisma.organizationRole.findMany({
        where: { organizationId: orgId },
        select: { id: true, code: true, baseSystemRole: true },
      });

      for (const member of legacyMemberships) {
        const matched =
          roles.find((r) => r.baseSystemRole === member.role) ||
          roles.find((r) => r.code === 'STAFF');
        if (matched) {
          await this.prisma.membership.update({
            where: { id: member.id },
            data: { organizationRoleId: matched.id },
          });
        }
      }
      OrganizationMembershipGuard.invalidateMembershipCache(orgId);
    }
  }

  /**
   * Lấy danh mục toàn bộ chức năng đã được hệ thống tự động đăng ký, gom theo từng nhóm Module.
   */
  async getPermissionCatalog() {
    let items = await this.prisma.permissionCatalog.findMany({
      where: { isActive: true, isDeprecated: false },
      orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
    });

    if (items.length === 0) {
      const scanned = this.scannerService.getScannedPermissions();
      await this.scannerService.syncToDatabase(scanned);
      items = await this.prisma.permissionCatalog.findMany({
        where: { isActive: true, isDeprecated: false },
        orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
      });
    }

    const now = Date.now();
    const fourteenDaysMs = 14 * 24 * 60 * 60 * 1000;
    const groupedMap = new Map<
      string,
      {
        moduleCode: string;
        moduleName: string;
        moduleDescription: string;
        sortOrder: number;
        permissions: Array<{
          code: string;
          name: string;
          action: string;
          description: string | null;
          isNew: boolean;
          createdAt: Date;
        }>;
      }
    >();

    const catalogModules = this.masterCatalogService
      ? await this.masterCatalogService.getEffectiveGroupItems('PERMISSION_MODULE')
      : [];
    const dynamicModuleMap = new Map(catalogModules.map((m) => [m.code, m]));

    for (const item of items) {
      const dynamicMod = dynamicModuleMap.get(item.moduleCode);
      const modMeta = PERMISSION_MODULES[item.moduleCode];
      const existingGroup = groupedMap.get(item.moduleCode);
      const isNew = now - new Date(item.createdAt).getTime() <= fourteenDaysMs;

      const permEntry = {
        code: item.code,
        name: item.name,
        action: item.action,
        description: item.description,
        isNew,
        createdAt: item.createdAt,
      };

      if (existingGroup) {
        existingGroup.permissions.push(permEntry);
      } else {
        groupedMap.set(item.moduleCode, {
          moduleCode: item.moduleCode,
          moduleName: dynamicMod?.name || modMeta?.name || item.moduleName,
          moduleDescription: dynamicMod?.description || modMeta?.description || '',
          sortOrder: dynamicMod?.sortOrder ?? modMeta?.sortOrder ?? item.sortOrder,
          permissions: [permEntry],
        });
      }
    }

    const modules = Array.from(groupedMap.values()).sort(
      (a, b) => a.sortOrder - b.sortOrder,
    );

    return {
      totalPermissions: items.length,
      modules,
    };
  }

  async listRoles(orgId: string) {
    await this.ensureOrgRolesSeeded(orgId);

    const allCatalogCodes = await this.prisma.permissionCatalog.findMany({
      where: { isActive: true, isDeprecated: false },
      select: { code: true },
    });
    const fullCodes = allCatalogCodes.map((c) => c.code);

    const roles = await this.prisma.organizationRole.findMany({
      where: { organizationId: orgId },
      include: {
        rolePermissions: {
          select: { permissionCode: true },
        },
        _count: {
          select: { memberships: true },
        },
      },
      orderBy: [{ isProtected: 'desc' }, { isSystem: 'desc' }, { createdAt: 'asc' }],
    });

    return roles.map((role) => ({
      id: role.id,
      organizationId: role.organizationId,
      code: role.code,
      name: role.name,
      description: role.description,
      baseSystemRole: role.baseSystemRole,
      isSystem: role.isSystem,
      isProtected: role.isProtected,
      isActive: role.isActive,
      permissionVersion: role.permissionVersion,
      memberCount: role._count.memberships,
      permissionCodes:
        role.isProtected || role.code === 'OWNER'
          ? fullCodes
          : role.rolePermissions.map((rp) => rp.permissionCode),
      createdAt: role.createdAt,
      updatedAt: role.updatedAt,
    }));
  }

  async createRole(
    orgId: string,
    dto: CreateOrganizationRoleDto,
    actorMembership: Membership,
  ) {
    await this.ensureOrgRolesSeeded(orgId);

    const cleanName = dto.name.trim();
    const cleanCode = normalizeRoleCode(dto.code);

    if (!ROLE_CODE_REGEX.test(cleanCode)) {
      throw new BadRequestException(
        'Mã vai trò không hợp lệ. Chỉ chấp nhận chữ in hoa, số, dấu gạch dưới (_) và bắt đầu bằng chữ cái (2-50 ký tự).',
      );
    }

    if (RESERVED_ROLE_CODES.has(cleanCode) || cleanCode === 'OWNER') {
      throw new BadRequestException(
        `Mã vai trò "${cleanCode}" thuộc danh sách mã bảo vệ của hệ thống, vui lòng chọn mã khác.`,
      );
    }

    const existingByCode = await this.prisma.organizationRole.findUnique({
      where: {
        organizationId_code: {
          organizationId: orgId,
          code: cleanCode,
        },
      },
    });
    if (existingByCode) {
      throw new ConflictException(`Mã vai trò "${cleanCode}" đã tồn tại trong doanh nghiệp.`);
    }

    const existingByName = await this.prisma.organizationRole.findFirst({
      where: {
        organizationId: orgId,
        name: { equals: cleanName, mode: 'insensitive' },
      },
    });
    if (existingByName) {
      throw new ConflictException(`Tên vai trò "${cleanName}" đã tồn tại trong doanh nghiệp.`);
    }

    const validCodes = await this.validateAndFilterPermissions(
      dto.permissionCodes || [],
      actorMembership,
    );

    const safeBaseRole =
      dto.baseSystemRole &&
      dto.baseSystemRole !== UserRole.admin &&
      dto.baseSystemRole !== UserRole.owner &&
      dto.baseSystemRole !== UserRole.expert
        ? dto.baseSystemRole
        : UserRole.staff;

    const created = await this.prisma.$transaction(async (tx) => {
      const role = await tx.organizationRole.create({
        data: {
          organizationId: orgId,
          code: cleanCode,
          name: cleanName,
          description: dto.description?.trim() || null,
          baseSystemRole: safeBaseRole,
          isSystem: false,
          isProtected: false,
          isActive: dto.isActive ?? true,
        },
      });

      if (validCodes.length > 0) {
        await tx.organizationRolePermission.createMany({
          data: validCodes.map((permissionCode) => ({
            roleId: role.id,
            permissionCode,
          })),
          skipDuplicates: true,
        });
      }

      return role;
    });

    this.logger.log(`Tạo vai trò mới "${cleanName}" (${cleanCode}) cho DN ${orgId}`);

    return {
      ...created,
      memberCount: 0,
      permissionCodes: validCodes,
    };
  }

  async updateRole(
    orgId: string,
    roleId: string,
    dto: UpdateOrganizationRoleDto,
    actorMembership: Membership,
  ) {
    await this.ensureOrgRolesSeeded(orgId);

    const existing = await this.prisma.organizationRole.findUnique({
      where: { id: roleId },
      include: {
        _count: { select: { memberships: true } },
        rolePermissions: { select: { permissionCode: true } },
      },
    });

    if (!existing || existing.organizationId !== orgId) {
      throw new NotFoundException('Không tìm thấy vai trò trong doanh nghiệp');
    }

    if (existing.isProtected || existing.code === 'OWNER') {
      if (dto.isActive === false) {
        throw new ForbiddenException('Không thể tạm ngưng vai trò Chủ doanh nghiệp (OWNER).');
      }
      if (dto.code && normalizeRoleCode(dto.code) !== existing.code) {
        throw new ForbiddenException('Không thể đổi mã vai trò Chủ doanh nghiệp (OWNER).');
      }
      // Cho phép chỉnh mô tả hoặc tên hiển thị nếu muốn, nhưng không cho gỡ quyền
      if (dto.permissionCodes) {
        throw new ForbiddenException(
          'Vai trò Chủ doanh nghiệp (OWNER) luôn mặc định sở hữu toàn bộ quyền hệ thống và không thể bị thu hẹp.',
        );
      }
    }

    let nextCode = existing.code;
    if (dto.code !== undefined) {
      const normalized = normalizeRoleCode(dto.code);
      if (normalized !== existing.code) {
        if (existing.isSystem) {
          throw new ForbiddenException('Không thể thay đổi mã của vai trò hệ thống.');
        }
        if (existing._count.memberships > 0) {
          throw new BadRequestException(
            `Vai trò đang có ${existing._count.memberships} thành viên sử dụng, không thể thay đổi mã vai trò.`,
          );
        }
        if (!ROLE_CODE_REGEX.test(normalized)) {
          throw new BadRequestException('Mã vai trò mới không đúng định dạng UPPER_SNAKE_CASE.');
        }
        if (RESERVED_ROLE_CODES.has(normalized) || normalized === 'OWNER') {
          throw new BadRequestException(`Mã vai trò "${normalized}" bị hệ thống bảo lưu.`);
        }
        const conflictCode = await this.prisma.organizationRole.findUnique({
          where: {
            organizationId_code: { organizationId: orgId, code: normalized },
          },
        });
        if (conflictCode && conflictCode.id !== roleId) {
          throw new ConflictException(`Mã vai trò "${normalized}" đã tồn tại.`);
        }
        nextCode = normalized;
      }
    }

    let nextName = existing.name;
    if (dto.name !== undefined) {
      const trimmed = dto.name.trim();
      if (trimmed.toLowerCase() !== existing.name.toLowerCase()) {
        const conflictName = await this.prisma.organizationRole.findFirst({
          where: {
            organizationId: orgId,
            name: { equals: trimmed, mode: 'insensitive' },
            id: { not: roleId },
          },
        });
        if (conflictName) {
          throw new ConflictException(`Tên vai trò "${trimmed}" đã tồn tại.`);
        }
      }
      nextName = trimmed;
    }

    // Kiểm tra quyền trần nếu người chỉnh không phải OWNER
    let nextPermissionCodes: string[] | null = null;
    if (dto.permissionCodes !== undefined) {
      nextPermissionCodes = await this.validateAndFilterPermissions(
        dto.permissionCodes,
        actorMembership,
      );
    }

    const safeBaseRole =
      dto.baseSystemRole &&
      dto.baseSystemRole !== UserRole.admin &&
      dto.baseSystemRole !== UserRole.owner &&
      dto.baseSystemRole !== UserRole.expert
        ? dto.baseSystemRole
        : existing.baseSystemRole;

    const updated = await this.prisma.$transaction(async (tx) => {
      const role = await tx.organizationRole.update({
        where: { id: roleId },
        data: {
          code: nextCode,
          name: nextName,
          description:
            dto.description !== undefined
              ? dto.description?.trim() || null
              : existing.description,
          baseSystemRole: existing.isProtected ? existing.baseSystemRole : safeBaseRole,
          isActive: existing.isProtected
            ? true
            : dto.isActive !== undefined
              ? dto.isActive
              : existing.isActive,
          permissionVersion: { increment: 1 },
        },
      });

      if (nextPermissionCodes !== null) {
        await tx.organizationRolePermission.deleteMany({
          where: { roleId },
        });
        if (nextPermissionCodes.length > 0) {
          await tx.organizationRolePermission.createMany({
            data: nextPermissionCodes.map((permissionCode) => ({
              roleId,
              permissionCode,
            })),
            skipDuplicates: true,
          });
        }
      }

      return role;
    });

    PermissionGuard.invalidateRoleCache(roleId);
    OrganizationMembershipGuard.invalidateMembershipCache(orgId);

    return {
      ...updated,
      memberCount: existing._count.memberships,
      permissionCodes:
        nextPermissionCodes ??
        existing.rolePermissions.map((rp) => rp.permissionCode),
    };
  }

  async cloneRole(
    orgId: string,
    sourceRoleId: string,
    dto: CloneOrganizationRoleDto,
    actorMembership: Membership,
  ) {
    await this.ensureOrgRolesSeeded(orgId);

    const source = await this.prisma.organizationRole.findUnique({
      where: { id: sourceRoleId },
      include: {
        rolePermissions: { select: { permissionCode: true } },
      },
    });

    if (!source || source.organizationId !== orgId) {
      throw new NotFoundException('Không tìm thấy vai trò nguồn để nhân bản');
    }

    let permissionCodes = source.rolePermissions.map((rp) => rp.permissionCode);
    if (source.isProtected || source.code === 'OWNER') {
      const allActive = await this.prisma.permissionCatalog.findMany({
        where: { isActive: true, isDeprecated: false },
        select: { code: true },
      });
      permissionCodes = allActive.map((a) => a.code);
    }

    return this.createRole(
      orgId,
      {
        name: dto.name,
        code: dto.code,
        description: dto.description || `Nhân bản từ vai trò ${source.name}`,
        baseSystemRole:
          source.baseSystemRole === UserRole.owner
            ? UserRole.internal_accountant
            : source.baseSystemRole,
        isActive: true,
        permissionCodes,
      },
      actorMembership,
    );
  }

  async deleteRole(orgId: string, roleId: string, fallbackRoleId?: string) {
    await this.ensureOrgRolesSeeded(orgId);

    const existing = await this.prisma.organizationRole.findUnique({
      where: { id: roleId },
      include: {
        _count: { select: { memberships: true } },
      },
    });

    if (!existing || existing.organizationId !== orgId) {
      throw new NotFoundException('Không tìm thấy vai trò cần xóa');
    }

    if (existing.isProtected || existing.isSystem || existing.code === 'OWNER') {
      throw new ForbiddenException('Không thể xóa vai trò hệ thống được bảo vệ.');
    }

    if (existing._count.memberships > 0) {
      if (!fallbackRoleId) {
        throw new ConflictException(
          `Vai trò "${existing.name}" hiện đang có ${existing._count.memberships} thành viên sử dụng. Vui lòng chọn vai trò thay thế trước khi xóa.`,
        );
      }

      if (fallbackRoleId === roleId) {
        throw new BadRequestException('Vai trò thay thế không được trùng với vai trò đang xóa.');
      }

      const fallbackRole = await this.prisma.organizationRole.findUnique({
        where: { id: fallbackRoleId },
      });
      if (
        !fallbackRole ||
        fallbackRole.organizationId !== orgId ||
        !fallbackRole.isActive
      ) {
        throw new BadRequestException('Vai trò thay thế không hợp lệ hoặc đang tạm ngưng.');
      }

      await this.prisma.$transaction(async (tx) => {
        await tx.membership.updateMany({
          where: { organizationId: orgId, organizationRoleId: roleId },
          data: {
            organizationRoleId: fallbackRole.id,
            role: fallbackRole.baseSystemRole,
            roleTitle: fallbackRole.name,
          },
        });

        await tx.organizationRole.delete({ where: { id: roleId } });
      });
    } else {
      await this.prisma.organizationRole.delete({ where: { id: roleId } });
    }

    PermissionGuard.invalidateRoleCache(roleId);
    if (fallbackRoleId) {
      PermissionGuard.invalidateRoleCache(fallbackRoleId);
    }
    OrganizationMembershipGuard.invalidateMembershipCache(orgId);

    return {
      success: true,
      deletedRoleId: roleId,
      reassignedMembers: existing._count.memberships,
    };
  }

  async assignMemberRole(
    orgId: string,
    membershipId: string,
    organizationRoleId: string,
    actorMembership: Membership,
  ) {
    await this.ensureOrgRolesSeeded(orgId);

    const [targetMember, targetRole] = await Promise.all([
      this.prisma.membership.findUnique({
        where: { id: membershipId },
        include: { organizationRole: true },
      }),
      this.prisma.organizationRole.findUnique({
        where: { id: organizationRoleId },
      }),
    ]);

    if (!targetMember || targetMember.organizationId !== orgId) {
      throw new NotFoundException('Không tìm thấy thành viên trong doanh nghiệp');
    }

    if (!targetRole || targetRole.organizationId !== orgId) {
      throw new NotFoundException('Vai trò được chọn không thuộc doanh nghiệp hiện tại');
    }

    if (!targetRole.isActive) {
      throw new BadRequestException('Không thể gán thành viên vào vai trò đang tạm ngưng');
    }

    const actorIsOwner = actorMembership.role === UserRole.owner;
    if (
      !actorIsOwner &&
      (targetRole.isProtected ||
        targetRole.code === 'OWNER' ||
        targetMember.role === UserRole.owner)
    ) {
      throw new ForbiddenException(
        'Chỉ Chủ doanh nghiệp (OWNER) mới được thay đổi hoặc gán vai trò Chủ doanh nghiệp.',
      );
    }

    // Chống tự khóa: không cho hạ quyền nếu đây là Owner đang active cuối cùng của DN
    const targetWasOwner =
      targetMember.role === UserRole.owner ||
      targetMember.organizationRole?.code === 'OWNER';
    const nextIsOwner = targetRole.code === 'OWNER' || targetRole.isProtected;

    if (targetWasOwner && !nextIsOwner) {
      const otherActiveOwners = await this.prisma.membership.count({
        where: {
          organizationId: orgId,
          status: MembershipStatus.active,
          id: { not: membershipId },
          OR: [
            { role: UserRole.owner },
            { organizationRole: { code: 'OWNER' } },
          ],
        },
      });

      if (otherActiveOwners === 0) {
        throw new BadRequestException(
          'Không thể hạ quyền Chủ doanh nghiệp duy nhất đang hoạt động. Hãy bổ nhiệm Chủ doanh nghiệp khác trước.',
        );
      }
    }

    const updated = await this.prisma.membership.update({
      where: { id: membershipId },
      data: {
        organizationRoleId: targetRole.id,
        role: targetRole.baseSystemRole,
        roleTitle: targetRole.name,
      },
      include: {
        user: {
          select: { id: true, name: true, email: true, avatar: true, phone: true },
        },
        department: true,
        organizationRole: {
          select: { id: true, code: true, name: true, isProtected: true },
        },
      },
    });

    OrganizationMembershipGuard.invalidateMembershipCache(orgId, targetMember.userId);
    PermissionGuard.invalidateRoleCache(targetRole.id);
    if (targetMember.organizationRoleId) {
      PermissionGuard.invalidateRoleCache(targetMember.organizationRoleId);
    }

    return updated;
  }

  async getMyPermissions(orgId: string, membership: Membership) {
    await this.ensureOrgRolesSeeded(orgId);

    const freshMember = await this.prisma.membership.findUnique({
      where: { id: membership.id },
      include: {
        organizationRole: {
          include: {
            rolePermissions: { select: { permissionCode: true } },
          },
        },
      },
    });

    const isOwner =
      freshMember?.role === UserRole.owner ||
      freshMember?.organizationRole?.isProtected === true ||
      freshMember?.organizationRole?.code === 'OWNER';

    if (isOwner) {
      const allActive = await this.prisma.permissionCatalog.findMany({
        where: { isActive: true, isDeprecated: false },
        select: { code: true },
      });
      return {
        isOwner: true,
        role: freshMember?.organizationRole
          ? {
              id: freshMember.organizationRole.id,
              code: freshMember.organizationRole.code,
              name: freshMember.organizationRole.name,
              isProtected: freshMember.organizationRole.isProtected,
              isActive: freshMember.organizationRole.isActive,
              permissionVersion: freshMember.organizationRole.permissionVersion,
            }
          : {
              id: null,
              code: 'OWNER',
              name: 'Chủ doanh nghiệp',
              isProtected: true,
              isActive: true,
              permissionVersion: 1,
            },
        permissions: allActive.map((p) => p.code),
      };
    }

    const role = freshMember?.organizationRole;
    return {
      isOwner: false,
      role: role
        ? {
            id: role.id,
            code: role.code,
            name: role.name,
            isProtected: role.isProtected,
            isActive: role.isActive,
            permissionVersion: role.permissionVersion,
          }
        : null,
      permissions:
        role && role.isActive
          ? role.rolePermissions.map((rp) => rp.permissionCode)
          : [],
    };
  }

  private async validateAndFilterPermissions(
    requestedCodes: string[],
    actorMembership: Membership,
  ): Promise<string[]> {
    const uniqueRequested = Array.from(
      new Set(requestedCodes.map((c) => String(c || '').trim()).filter(Boolean)),
    );

    if (uniqueRequested.length === 0) {
      return [];
    }

    const activeCatalog = await this.prisma.permissionCatalog.findMany({
      where: {
        code: { in: uniqueRequested },
        isActive: true,
        isDeprecated: false,
      },
      select: { code: true },
    });
    const validSet = new Set(activeCatalog.map((c) => c.code));
    const invalidCodes = uniqueRequested.filter((c) => !validSet.has(c));

    if (invalidCodes.length > 0) {
      throw new BadRequestException(
        `Danh sách chứa mã quyền không hợp lệ hoặc đã ngừng sử dụng: ${invalidCodes.join(', ')}`,
      );
    }

    // Ceiling Rule: nếu người thao tác không phải OWNER, không được cấp quyền mà chính họ không sở hữu
    if (actorMembership.role !== UserRole.owner) {
      const actorRole = actorMembership.organizationRoleId
        ? await this.prisma.organizationRole.findUnique({
            where: { id: actorMembership.organizationRoleId },
            include: { rolePermissions: { select: { permissionCode: true } } },
          })
        : null;

      if (!actorRole?.isProtected) {
        const actorPermissions = new Set(
          actorRole?.rolePermissions.map((rp) => rp.permissionCode) || [],
        );
        const exceeding = uniqueRequested.filter((c) => !actorPermissions.has(c));
        if (exceeding.length > 0) {
          throw new ForbiddenException(
            `Bạn không thể cấp quyền vượt quá quyền hiện tại của bản thân: ${exceeding.join(', ')}`,
          );
        }
      }
    }

    return uniqueRequested;
  }
}
