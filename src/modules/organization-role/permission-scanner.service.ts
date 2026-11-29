import { Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core';
import { PrismaService } from '../../database/prisma.service';
import { MasterCatalogService } from '../master-catalog/master-catalog.service';
import { PERMISSION_MODULES } from './permission.constants';
import {
  REQUIRE_PERMISSION_KEY,
  RequirePermissionMetadata,
} from './require-permission.decorator';

@Injectable()
export class PermissionScannerService implements OnModuleInit {
  private readonly logger = new Logger(PermissionScannerService.name);
  private scannedPermissions: RequirePermissionMetadata[] = [];

  constructor(
    private readonly discoveryService: DiscoveryService,
    private readonly metadataScanner: MetadataScanner,
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
    @Optional() private readonly masterCatalogService?: MasterCatalogService,
  ) {}

  async onModuleInit(): Promise<void> {
    this.scannedPermissions = this.collectFromControllers();
    await this.syncToDatabase(this.scannedPermissions);
  }

  public getScannedPermissions(): RequirePermissionMetadata[] {
    if (this.scannedPermissions.length === 0) {
      this.scannedPermissions = this.collectFromControllers();
    }
    return this.scannedPermissions;
  }

  public collectFromControllers(): RequirePermissionMetadata[] {
    const collected = new Map<string, RequirePermissionMetadata>();
    const controllers = this.discoveryService.getControllers();

    for (const wrapper of controllers) {
      const instance = wrapper.instance;
      if (!instance || typeof instance !== 'object') {
        continue;
      }

      const prototype = Object.getPrototypeOf(instance);
      if (!prototype) {
        continue;
      }

      const classPermissions =
        this.reflector.get<RequirePermissionMetadata[]>(
          REQUIRE_PERMISSION_KEY,
          instance.constructor,
        ) || [];

      const methodNames = this.metadataScanner.getAllMethodNames(prototype);
      for (const methodName of methodNames) {
        const methodHandler = prototype[methodName];
        if (typeof methodHandler !== 'function') {
          continue;
        }
        const methodPermissions =
          this.reflector.get<RequirePermissionMetadata[]>(
            REQUIRE_PERMISSION_KEY,
            methodHandler,
          ) || [];

        const combined = [...classPermissions, ...methodPermissions];
        for (const item of combined) {
          if (!item?.code || item.scope === 'SYSTEM_ADMIN') {
            continue;
          }
          if (!collected.has(item.code)) {
            collected.set(item.code, item);
          }
        }
      }
    }

    return Array.from(collected.values());
  }

  public async syncToDatabase(
    permissions: RequirePermissionMetadata[],
  ): Promise<{ syncedCount: number; deprecatedCount: number }> {
    if (!permissions.length) {
      return { syncedCount: 0, deprecatedCount: 0 };
    }

    try {
      const catalogModules = this.masterCatalogService
        ? await this.masterCatalogService.getEffectiveGroupItems('PERMISSION_MODULE')
        : [];
      const dynamicModuleMap = new Map(
        catalogModules.map((m) => [m.code, m]),
      );

      const activeCodes: string[] = [];

      for (const item of permissions) {
        const dynamicMod = dynamicModuleMap.get(item.moduleCode);
        const modDef = PERMISSION_MODULES[item.moduleCode];
        if (!dynamicMod && !modDef) {
          this.logger.warn(
            `Module quyền "${item.moduleCode}" của "${item.code}" chưa được khai báo trong Danh mục PERMISSION_MODULE; tạm dùng mã thô làm tên nhóm.`,
          );
        }

        const moduleName = dynamicMod?.name || modDef?.name || item.moduleCode;
        const sortOrder = item.sortOrder ?? dynamicMod?.sortOrder ?? modDef?.sortOrder ?? 100;

        await this.prisma.permissionCatalog.upsert({
          where: { code: item.code },
          create: {
            code: item.code,
            moduleCode: item.moduleCode,
            moduleName,
            action: item.action,
            name: item.name,
            description: item.description || null,
            sortOrder,
            isActive: true,
            isDeprecated: false,
          },
          update: {
            moduleCode: item.moduleCode,
            moduleName,
            action: item.action,
            name: item.name,
            description: item.description || null,
            sortOrder,
            isActive: true,
            isDeprecated: false,
          },
        });

        activeCodes.push(item.code);
      }

      const deprecatedResult = await this.prisma.permissionCatalog.updateMany({
        where: {
          code: { notIn: activeCodes },
          isDeprecated: false,
        },
        data: { isDeprecated: true },
      });

      this.logger.log(
        `Đã tự động đồng bộ ${activeCodes.length} quyền chức năng vào PermissionCatalog (deprecated: ${deprecatedResult.count}).`,
      );

      return {
        syncedCount: activeCodes.length,
        deprecatedCount: deprecatedResult.count,
      };
    } catch (err: unknown) {
      this.logger.warn(
        `Chưa thể đồng bộ PermissionCatalog vào DB lúc khởi động (kiểm tra đã push schema chưa): ${(err as Error)?.message}`,
      );
      return { syncedCount: 0, deprecatedCount: 0 };
    }
  }
}
