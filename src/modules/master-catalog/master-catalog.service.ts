import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { MasterCatalogItem, Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import {
  INITIAL_CATALOG_GROUPS,
  INITIAL_CATALOG_ITEMS,
} from './master-catalog.constants';
import {
  CreateCatalogGroupDto,
  CreateCatalogItemDto,
  UpdateCatalogItemDto,
} from './dto/master-catalog.dto';

export interface ResolvedCatalogItem {
  id: string;
  groupCode: string;
  code: string;
  name: string;
  description: string | null;
  color: string | null;
  icon: string | null;
  metadata: Record<string, unknown>;
  sortOrder: number;
  isSystem: boolean;
  isActive: boolean;
  scope: 'GLOBAL' | 'TENANT';
}

interface CachedResolvedGroup {
  items: ResolvedCatalogItem[];
  expiresAt: number;
}

const GLOBAL_SCOPE = 'GLOBAL';

@Injectable()
export class MasterCatalogService implements OnModuleInit {
  private readonly logger = new Logger(MasterCatalogService.name);
  private readonly resolveCache = new Map<string, CachedResolvedGroup>();
  private readonly CACHE_TTL_MS = 60 * 1000;
  private bootstrapPromise: Promise<void> | null = null;

  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit(): Promise<void> {
    await this.ensureBootstrappedIfEmpty();
  }

  public invalidateCache(groupCode?: string, organizationScope?: string): void {
    if (!groupCode && !organizationScope) {
      this.resolveCache.clear();
      return;
    }
    for (const key of this.resolveCache.keys()) {
      const [keyOrg, keyGroup] = key.split('::');
      const matchOrg = !organizationScope || organizationScope === GLOBAL_SCOPE || keyOrg === organizationScope;
      const matchGroup = !groupCode || keyGroup === groupCode;
      if (matchOrg && matchGroup) {
        this.resolveCache.delete(key);
      }
    }
  }

  async ensureBootstrappedIfEmpty(): Promise<void> {
    if (this.bootstrapPromise) {
      await this.bootstrapPromise;
      return;
    }

    this.bootstrapPromise = this.doBootstrapIfEmpty()
      .catch((err: unknown) => {
        this.logger.warn(
          `Chưa thể khởi tạo MasterCatalog trong DB (kiểm tra đã push schema chưa): ${(err as Error)?.message}`,
        );
      })
      .finally(() => {
        this.bootstrapPromise = null;
      });

    await this.bootstrapPromise;
  }

  private async doBootstrapIfEmpty(): Promise<void> {
    const groupCount = await this.prisma.masterCatalogGroup.count();
    if (groupCount > 0) {
      return;
    }

    await this.bootstrapMissingDefaults();
  }

  /**
   * Nạp bổ sung các nhóm/mục chuẩn còn thiếu (không ghi đè dữ liệu đã chỉnh sửa trong DB).
   */
  async bootstrapMissingDefaults(): Promise<{ groupsAdded: number; itemsAdded: number }> {
    const groupRes = await this.prisma.masterCatalogGroup.createMany({
      data: INITIAL_CATALOG_GROUPS.map((g) => ({
        code: g.code,
        name: g.name,
        description: g.description,
        allowTenant: g.allowTenant,
        isSystem: g.isSystem,
        sortOrder: g.sortOrder,
        isActive: true,
      })),
      skipDuplicates: true,
    });

    const itemRes = await this.prisma.masterCatalogItem.createMany({
      data: INITIAL_CATALOG_ITEMS.map((item) => ({
        groupCode: item.groupCode,
        organizationScope: GLOBAL_SCOPE,
        code: item.code,
        name: item.name,
        description: item.description || null,
        color: item.color || null,
        icon: item.icon || null,
        metadata: (item.metadata || {}) as Prisma.InputJsonValue,
        sortOrder: item.sortOrder,
        isSystem: item.isSystem,
        isActive: true,
      })),
      skipDuplicates: true,
    });

    this.invalidateCache();
    this.logger.log(
      `MasterCatalog bootstrap: +${groupRes.count} nhóm, +${itemRes.count} mục mặc định.`,
    );

    return {
      groupsAdded: groupRes.count,
      itemsAdded: itemRes.count,
    };
  }

  async listGroups() {
    await this.ensureBootstrappedIfEmpty();
    const groups = await this.prisma.masterCatalogGroup.findMany({
      where: { isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
    return groups;
  }

  async createGroup(dto: CreateCatalogGroupDto) {
    const cleanCode = dto.code
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_]+/g, '_');

    const existing = await this.prisma.masterCatalogGroup.findUnique({
      where: { code: cleanCode },
    });
    if (existing) {
      throw new ConflictException(`Mã nhóm danh mục "${cleanCode}" đã tồn tại.`);
    }

    const created = await this.prisma.masterCatalogGroup.create({
      data: {
        code: cleanCode,
        name: dto.name.trim(),
        description: dto.description?.trim() || null,
        allowTenant: dto.allowTenant ?? true,
        isSystem: false,
        sortOrder: dto.sortOrder ?? 100,
        isActive: true,
      },
    });
    this.invalidateCache(cleanCode);
    return created;
  }

  /**
   * Trả về danh sách danh mục hiệu lực (GLOBAL + override/riêng của doanh nghiệp) cho các màn hình sử dụng.
   */
  async resolveCatalogs(
    orgId: string | null | undefined,
    groupCodes?: string[],
  ): Promise<Record<string, ResolvedCatalogItem[]>> {
    await this.ensureBootstrappedIfEmpty();

    const targetGroups =
      groupCodes && groupCodes.length > 0
        ? Array.from(new Set(groupCodes.map((g) => g.trim()).filter(Boolean)))
        : (
            await this.prisma.masterCatalogGroup.findMany({
              where: { isActive: true },
              select: { code: true },
              orderBy: { sortOrder: 'asc' },
            })
          ).map((g) => g.code);

    const result: Record<string, ResolvedCatalogItem[]> = {};
    const scopeKey = orgId || GLOBAL_SCOPE;
    const now = Date.now();
    const uncachedGroups: string[] = [];

    for (const gCode of targetGroups) {
      const cached = this.resolveCache.get(`${scopeKey}::${gCode}`);
      if (cached && cached.expiresAt > now) {
        result[gCode] = cached.items;
      } else {
        uncachedGroups.push(gCode);
      }
    }

    if (uncachedGroups.length > 0) {
      const scopes = orgId ? [GLOBAL_SCOPE, orgId] : [GLOBAL_SCOPE];
      const rawItems = await this.prisma.masterCatalogItem.findMany({
        where: {
          groupCode: { in: uncachedGroups },
          organizationScope: { in: scopes },
        },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      });

      for (const gCode of uncachedGroups) {
        const groupItems = rawItems.filter((item) => item.groupCode === gCode);
        const mergedMap = new Map<string, MasterCatalogItem>();

        // Nạp GLOBAL trước, sau đó để TENANT ghi đè theo cùng code (kể cả khi tenant set isActive=false để ẩn)
        for (const item of groupItems) {
          if (item.organizationScope === GLOBAL_SCOPE) {
            mergedMap.set(item.code, item);
          }
        }
        if (orgId) {
          for (const item of groupItems) {
            if (item.organizationScope === orgId) {
              mergedMap.set(item.code, item);
            }
          }
        }

        const resolved = Array.from(mergedMap.values())
          .filter((item) => item.isActive)
          .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'vi'))
          .map((item) => this.formatResolvedItem(item));

        this.resolveCache.set(`${scopeKey}::${gCode}`, {
          items: resolved,
          expiresAt: now + this.CACHE_TTL_MS,
        });
        result[gCode] = resolved;
      }
    }

    return result;
  }

  async getEffectiveGroupItems(
    groupCode: string,
    orgId?: string | null,
  ): Promise<ResolvedCatalogItem[]> {
    try {
      const resolved = await this.resolveCatalogs(orgId, [groupCode]);
      return resolved[groupCode] || [];
    } catch (err: unknown) {
      this.logger.warn(
        `Không thể đọc danh mục ${groupCode} từ DB: ${(err as Error)?.message}`,
      );
      return [];
    }
  }

  /**
   * Danh sách phục vụ màn hình quản trị Danh mục (bao gồm cả mục đang tạm ngưng).
   */
  async listItemsForManagement(groupCode: string, orgId: string | null) {
    await this.ensureBootstrappedIfEmpty();

    const group = await this.prisma.masterCatalogGroup.findUnique({
      where: { code: groupCode },
    });
    if (!group) {
      throw new NotFoundException(`Không tìm thấy nhóm danh mục "${groupCode}".`);
    }

    const scopes = orgId ? [GLOBAL_SCOPE, orgId] : [GLOBAL_SCOPE];
    const items = await this.prisma.masterCatalogItem.findMany({
      where: {
        groupCode,
        organizationScope: { in: scopes },
      },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });

    const mergedMap = new Map<string, MasterCatalogItem>();
    for (const item of items) {
      if (item.organizationScope === GLOBAL_SCOPE) {
        mergedMap.set(item.code, item);
      }
    }
    if (orgId) {
      for (const item of items) {
        if (item.organizationScope === orgId) {
          mergedMap.set(item.code, item);
        }
      }
    }

    const sorted = Array.from(mergedMap.values()).sort(
      (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'vi'),
    );

    return {
      group,
      items: sorted.map((item) => this.formatResolvedItem(item)),
    };
  }

  async createItem(scope: string, dto: CreateCatalogItemDto) {
    const group = await this.prisma.masterCatalogGroup.findUnique({
      where: { code: dto.groupCode },
    });
    if (!group) {
      throw new NotFoundException(`Không tìm thấy nhóm danh mục "${dto.groupCode}".`);
    }

    if (scope !== GLOBAL_SCOPE && !group.allowTenant) {
      throw new ForbiddenException(
        `Nhóm "${group.name}" là danh mục chuẩn toàn hệ thống, doanh nghiệp không thể tự thêm mục mới.`,
      );
    }

    const cleanCode = dto.code.trim();
    const existing = await this.prisma.masterCatalogItem.findUnique({
      where: {
        groupCode_organizationScope_code: {
          groupCode: dto.groupCode,
          organizationScope: scope,
          code: cleanCode,
        },
      },
    });
    if (existing) {
      throw new ConflictException(`Mã "${cleanCode}" đã tồn tại trong nhóm "${group.name}".`);
    }

    const created = await this.prisma.masterCatalogItem.create({
      data: {
        groupCode: dto.groupCode,
        organizationScope: scope,
        code: cleanCode,
        name: dto.name.trim(),
        description: dto.description?.trim() || null,
        color: dto.color?.trim() || null,
        icon: dto.icon?.trim() || null,
        metadata: (dto.metadata || {}) as Prisma.InputJsonValue,
        sortOrder: dto.sortOrder ?? 100,
        isSystem: false,
        isActive: dto.isActive ?? true,
      },
    });

    this.invalidateCache(dto.groupCode, scope);
    return this.formatResolvedItem(created);
  }

  async updateItem(actorScope: string, itemId: string, dto: UpdateCatalogItemDto) {
    const existing = await this.prisma.masterCatalogItem.findUnique({
      where: { id: itemId },
      include: { group: true },
    });
    if (!existing) {
      throw new NotFoundException('Không tìm thấy mục danh mục.');
    }

    const isTenantActor = actorScope !== GLOBAL_SCOPE;
    if (isTenantActor && !existing.group.allowTenant) {
      throw new ForbiddenException(
        `Nhóm "${existing.group.name}" là danh mục chuẩn toàn hệ thống, doanh nghiệp không thể chỉnh sửa.`,
      );
    }

    if (
      isTenantActor &&
      existing.organizationScope !== GLOBAL_SCOPE &&
      existing.organizationScope !== actorScope
    ) {
      throw new ForbiddenException('Bạn không có quyền chỉnh sửa danh mục của doanh nghiệp khác.');
    }

    const nextCode = dto.code !== undefined ? dto.code.trim() : existing.code;
    if (nextCode !== existing.code && existing.isSystem) {
      throw new BadRequestException('Không thể thay đổi mã (code) của mục hệ thống.');
    }

    // Nếu doanh nghiệp sửa một mục GLOBAL trong nhóm allowTenant=true -> tạo bản ghi override riêng cho doanh nghiệp
    if (isTenantActor && existing.organizationScope === GLOBAL_SCOPE) {
      const overridden = await this.prisma.masterCatalogItem.upsert({
        where: {
          groupCode_organizationScope_code: {
            groupCode: existing.groupCode,
            organizationScope: actorScope,
            code: existing.code,
          },
        },
        create: {
          groupCode: existing.groupCode,
          organizationScope: actorScope,
          code: existing.code,
          name: dto.name?.trim() ?? existing.name,
          description:
            dto.description !== undefined
              ? dto.description?.trim() || null
              : existing.description,
          color: dto.color !== undefined ? dto.color?.trim() || null : existing.color,
          icon: dto.icon !== undefined ? dto.icon?.trim() || null : existing.icon,
          metadata: (dto.metadata !== undefined
            ? dto.metadata
            : existing.metadata || {}) as Prisma.InputJsonValue,
          sortOrder: dto.sortOrder ?? existing.sortOrder,
          isSystem: existing.isSystem,
          isActive: dto.isActive ?? existing.isActive,
        },
        update: {
          name: dto.name?.trim() ?? existing.name,
          description:
            dto.description !== undefined
              ? dto.description?.trim() || null
              : existing.description,
          color: dto.color !== undefined ? dto.color?.trim() || null : existing.color,
          icon: dto.icon !== undefined ? dto.icon?.trim() || null : existing.icon,
          metadata: (dto.metadata !== undefined
            ? dto.metadata
            : existing.metadata || {}) as Prisma.InputJsonValue,
          sortOrder: dto.sortOrder ?? existing.sortOrder,
          isActive: dto.isActive ?? existing.isActive,
        },
      });

      this.invalidateCache(existing.groupCode, actorScope);
      return this.formatResolvedItem(overridden);
    }

    if (nextCode !== existing.code) {
      const conflict = await this.prisma.masterCatalogItem.findUnique({
        where: {
          groupCode_organizationScope_code: {
            groupCode: existing.groupCode,
            organizationScope: existing.organizationScope,
            code: nextCode,
          },
        },
      });
      if (conflict && conflict.id !== itemId) {
        throw new ConflictException(`Mã "${nextCode}" đã tồn tại trong nhóm này.`);
      }
    }

    const updated = await this.prisma.masterCatalogItem.update({
      where: { id: itemId },
      data: {
        code: nextCode,
        name: dto.name !== undefined ? dto.name.trim() : existing.name,
        description:
          dto.description !== undefined
            ? dto.description?.trim() || null
            : existing.description,
        color: dto.color !== undefined ? dto.color?.trim() || null : existing.color,
        icon: dto.icon !== undefined ? dto.icon?.trim() || null : existing.icon,
        metadata: (dto.metadata !== undefined
          ? dto.metadata
          : existing.metadata || {}) as Prisma.InputJsonValue,
        sortOrder: dto.sortOrder ?? existing.sortOrder,
        isActive: dto.isActive ?? existing.isActive,
      },
    });

    this.invalidateCache(existing.groupCode, existing.organizationScope);
    return this.formatResolvedItem(updated);
  }

  async deleteOrDisableItem(actorScope: string, itemId: string) {
    const existing = await this.prisma.masterCatalogItem.findUnique({
      where: { id: itemId },
      include: { group: true },
    });
    if (!existing) {
      throw new NotFoundException('Không tìm thấy mục danh mục.');
    }

    const isTenantActor = actorScope !== GLOBAL_SCOPE;
    if (isTenantActor && !existing.group.allowTenant) {
      throw new ForbiddenException(
        `Nhóm "${existing.group.name}" là danh mục chuẩn toàn hệ thống, không thể xóa hoặc ẩn.`,
      );
    }

    if (
      isTenantActor &&
      existing.organizationScope !== GLOBAL_SCOPE &&
      existing.organizationScope !== actorScope
    ) {
      throw new ForbiddenException('Bạn không có quyền thao tác mục của doanh nghiệp khác.');
    }

    // Nếu tenant xóa mục GLOBAL -> tạo override isActive=false cho riêng tenant đó
    if (isTenantActor && existing.organizationScope === GLOBAL_SCOPE) {
      await this.prisma.masterCatalogItem.upsert({
        where: {
          groupCode_organizationScope_code: {
            groupCode: existing.groupCode,
            organizationScope: actorScope,
            code: existing.code,
          },
        },
        create: {
          groupCode: existing.groupCode,
          organizationScope: actorScope,
          code: existing.code,
          name: existing.name,
          description: existing.description,
          color: existing.color,
          icon: existing.icon,
          metadata: (existing.metadata || {}) as Prisma.InputJsonValue,
          sortOrder: existing.sortOrder,
          isSystem: existing.isSystem,
          isActive: false,
        },
        update: { isActive: false },
      });

      this.invalidateCache(existing.groupCode, actorScope);
      return { success: true, mode: 'hidden_for_tenant' };
    }

    if (existing.isSystem) {
      await this.prisma.masterCatalogItem.update({
        where: { id: itemId },
        data: { isActive: false },
      });
      this.invalidateCache(existing.groupCode, existing.organizationScope);
      return { success: true, mode: 'disabled' };
    }

    await this.prisma.masterCatalogItem.delete({ where: { id: itemId } });
    this.invalidateCache(existing.groupCode, existing.organizationScope);
    return { success: true, mode: 'deleted' };
  }

  private formatResolvedItem(item: MasterCatalogItem): ResolvedCatalogItem {
    return {
      id: item.id,
      groupCode: item.groupCode,
      code: item.code,
      name: item.name,
      description: item.description,
      color: item.color,
      icon: item.icon,
      metadata:
        item.metadata && typeof item.metadata === 'object' && !Array.isArray(item.metadata)
          ? (item.metadata as Record<string, unknown>)
          : {},
      sortOrder: item.sortOrder,
      isSystem: item.isSystem,
      isActive: item.isActive,
      scope: item.organizationScope === GLOBAL_SCOPE ? 'GLOBAL' : 'TENANT',
    };
  }
}
