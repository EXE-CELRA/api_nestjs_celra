import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { MasterCatalogService } from './master-catalog.service';

describe('MasterCatalogService (Dynamic 2-tier Catalog)', () => {
  const orgId = 'org-cat-1';
  let mockPrisma: any;
  let service: MasterCatalogService;

  beforeEach(() => {
    mockPrisma = {
      masterCatalogGroup: {
        count: jest.fn().mockResolvedValue(8),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        create: jest.fn(),
        createMany: jest.fn().mockResolvedValue({ count: 8 }),
      },
      masterCatalogItem: {
        findMany: jest.fn(),
        findUnique: jest.fn(),
        create: jest.fn(),
        createMany: jest.fn().mockResolvedValue({ count: 30 }),
        update: jest.fn(),
        upsert: jest.fn(),
        delete: jest.fn(),
      },
    };
    service = new MasterCatalogService(mockPrisma);
  });

  it('merges GLOBAL items with tenant overrides and filters disabled items', async () => {
    mockPrisma.masterCatalogItem.findMany.mockResolvedValue([
      {
        id: 'g-1',
        groupCode: 'CALENDAR_NOTE_CATEGORY',
        organizationScope: 'GLOBAL',
        code: 'tax',
        name: 'Thuế TNDN',
        description: null,
        color: 'blue',
        icon: null,
        metadata: {},
        sortOrder: 10,
        isSystem: false,
        isActive: true,
      },
      {
        id: 'g-2',
        groupCode: 'CALENDAR_NOTE_CATEGORY',
        organizationScope: 'GLOBAL',
        code: 'general',
        name: 'Ghi chú chung',
        description: null,
        color: 'default',
        icon: null,
        metadata: {},
        sortOrder: 50,
        isSystem: false,
        isActive: true,
      },
      {
        id: 't-1',
        groupCode: 'CALENDAR_NOTE_CATEGORY',
        organizationScope: orgId,
        code: 'tax',
        name: 'Thuế TNDN (Tùy biến DN)',
        description: null,
        color: 'cyan',
        icon: null,
        metadata: {},
        sortOrder: 5,
        isSystem: false,
        isActive: true,
      },
      {
        id: 't-2',
        groupCode: 'CALENDAR_NOTE_CATEGORY',
        organizationScope: orgId,
        code: 'general',
        name: 'Ghi chú chung',
        description: null,
        color: 'default',
        icon: null,
        metadata: {},
        sortOrder: 50,
        isSystem: false,
        isActive: false, // tenant ẩn mục general
      },
    ]);

    const resolved = await service.resolveCatalogs(orgId, ['CALENDAR_NOTE_CATEGORY']);
    const list = resolved['CALENDAR_NOTE_CATEGORY'];

    expect(list).toHaveLength(1);
    expect(list[0].code).toBe('tax');
    expect(list[0].name).toBe('Thuế TNDN (Tùy biến DN)');
    expect(list[0].scope).toBe('TENANT');
  });

  it('forbids tenant from creating items in system-locked groups (allowTenant=false)', async () => {
    mockPrisma.masterCatalogGroup.findUnique.mockResolvedValue({
      code: 'PERMISSION_MODULE',
      name: 'Nhóm chức năng phân quyền',
      allowTenant: false,
    });

    await expect(
      service.createItem(orgId, {
        groupCode: 'PERMISSION_MODULE',
        code: 'custom_mod',
        name: 'Custom Module',
      }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('creates tenant override instead of mutating GLOBAL item when tenant edits a GLOBAL record', async () => {
    mockPrisma.masterCatalogItem.findUnique.mockResolvedValue({
      id: 'g-1',
      groupCode: 'CALENDAR_NOTE_CATEGORY',
      organizationScope: 'GLOBAL',
      code: 'tax',
      name: 'Thuế TNDN',
      description: null,
      color: 'blue',
      icon: null,
      metadata: {},
      sortOrder: 10,
      isSystem: false,
      isActive: true,
      group: {
        code: 'CALENDAR_NOTE_CATEGORY',
        name: 'Loại ghi chú lịch',
        allowTenant: true,
      },
    });

    mockPrisma.masterCatalogItem.upsert.mockResolvedValue({
      id: 't-override-1',
      groupCode: 'CALENDAR_NOTE_CATEGORY',
      organizationScope: orgId,
      code: 'tax',
      name: 'Thuế TNDN Công ty A',
      description: null,
      color: 'purple',
      icon: null,
      metadata: {},
      sortOrder: 10,
      isSystem: false,
      isActive: true,
    });

    const updated = await service.updateItem(orgId, 'g-1', {
      name: 'Thuế TNDN Công ty A',
      color: 'purple',
    });

    expect(mockPrisma.masterCatalogItem.upsert).toHaveBeenCalled();
    expect(mockPrisma.masterCatalogItem.update).not.toHaveBeenCalled();
    expect(updated.scope).toBe('TENANT');
    expect(updated.name).toBe('Thuế TNDN Công ty A');
  });

  it('blocks renaming code of system items and catches duplicate codes', async () => {
    mockPrisma.masterCatalogItem.findUnique.mockResolvedValueOnce({
      id: 'sys-1',
      groupCode: 'ROLE_TEMPLATE',
      organizationScope: 'GLOBAL',
      code: 'OWNER',
      name: 'Chủ doanh nghiệp',
      isSystem: true,
      group: { allowTenant: true },
    });

    await expect(
      service.updateItem('GLOBAL', 'sys-1', { code: 'NEW_CODE' }),
    ).rejects.toThrow(BadRequestException);

    mockPrisma.masterCatalogGroup.findUnique.mockResolvedValueOnce({
      code: 'EVIDENCE_TYPE',
      name: 'Loại chứng từ',
      allowTenant: true,
    });
    mockPrisma.masterCatalogItem.findUnique.mockResolvedValueOnce({ id: 'existing' });

    await expect(
      service.createItem(orgId, {
        groupCode: 'EVIDENCE_TYPE',
        code: 'INVOICE_VOUCHER',
        name: 'Trùng mã',
      }),
    ).rejects.toThrow(ConflictException);
  });
});
