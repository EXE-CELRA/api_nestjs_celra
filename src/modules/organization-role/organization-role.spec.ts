import {
  BadRequestException,
  ConflictException,
  ExecutionContext,
  ForbiddenException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { MembershipStatus, UserRole } from '@prisma/client';
import { OrganizationRoleService } from './organization-role.service';
import { PermissionGuard } from './permission.guard';
import { normalizeRoleCode } from './permission.constants';
import { REQUIRE_PERMISSION_KEY } from './require-permission.decorator';

describe('Dynamic RBAC (OrganizationRoleService & PermissionGuard)', () => {
  const orgId = 'org-rbac-1';
  const ownerMembership = {
    id: 'mem-owner',
    organizationId: orgId,
    userId: 'user-owner',
    departmentId: null,
    organizationRoleId: 'role-owner',
    role: UserRole.owner,
    roleTitle: 'Chủ doanh nghiệp',
    permissions: [],
    status: MembershipStatus.active,
    invitedAt: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  let mockPrisma: any;
  let mockScanner: any;
  let service: OrganizationRoleService;

  beforeEach(() => {
    PermissionGuard.invalidateRoleCache();

    mockPrisma = {
      organizationRole: {
        count: jest.fn().mockResolvedValue(5),
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
        upsert: jest.fn(),
      },
      organizationRolePermission: {
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      permissionCatalog: {
        count: jest.fn().mockResolvedValue(2),
        findMany: jest.fn().mockResolvedValue([
          { code: 'cit_ledger.view' },
          { code: 'cit_ledger.create' },
        ]),
      },
      membership: {
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        count: jest.fn().mockResolvedValue(1),
      },
      $transaction: jest.fn(async (cb: (tx: any) => Promise<any>) => cb(mockPrisma)),
    };

    mockScanner = {
      getScannedPermissions: jest.fn().mockReturnValue([]),
      syncToDatabase: jest.fn().mockResolvedValue({ syncedCount: 0, deprecatedCount: 0 }),
    };

    service = new OrganizationRoleService(mockPrisma, mockScanner);
  });

  it('normalizes Vietnamese role names into UPPER_SNAKE_CASE codes', () => {
    expect(normalizeRoleCode('Kế toán thuế tổng hợp')).toBe('KE_TOAN_THUE_TONG_HOP');
    expect(normalizeRoleCode('Trưởng phòng ĐK-KD 01')).toBe('TRUONG_PHONG_DK_KD_01');
  });

  it('blocks creating a role with reserved system codes like ADMIN or OWNER', async () => {
    await expect(
      service.createRole(
        orgId,
        { name: 'Quản trị giả', code: 'admin', permissionCodes: [] },
        ownerMembership,
      ),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.createRole(
        orgId,
        { name: 'Owner phụ', code: 'OWNER', permissionCodes: [] },
        ownerMembership,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('creates a custom role with normalized code and validated permissions', async () => {
    mockPrisma.organizationRole.findUnique.mockResolvedValue(null);
    mockPrisma.organizationRole.findFirst.mockResolvedValue(null);
    mockPrisma.organizationRole.create.mockResolvedValue({
      id: 'role-custom-1',
      organizationId: orgId,
      code: 'KE_TOAN_THUE',
      name: 'Kế toán thuế',
      description: 'Quản lý sổ TNDN',
      baseSystemRole: UserRole.internal_accountant,
      isSystem: false,
      isProtected: false,
      isActive: true,
      permissionVersion: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const created = await service.createRole(
      orgId,
      {
        name: 'Kế toán thuế',
        code: 'Kế toán thuế',
        baseSystemRole: UserRole.internal_accountant,
        permissionCodes: ['cit_ledger.view'],
      },
      ownerMembership,
    );

    expect(created.code).toBe('KE_TOAN_THUE');
    expect(created.permissionCodes).toEqual(['cit_ledger.view']);
    expect(mockPrisma.organizationRolePermission.createMany).toHaveBeenCalled();
  });

  it('blocks deleting a role with active members unless fallbackRoleId is provided', async () => {
    mockPrisma.organizationRole.findUnique.mockResolvedValueOnce({
      id: 'role-custom-1',
      organizationId: orgId,
      code: 'KE_TOAN_THUE',
      name: 'Kế toán thuế',
      isSystem: false,
      isProtected: false,
      _count: { memberships: 2 },
    });

    await expect(service.deleteRole(orgId, 'role-custom-1')).rejects.toThrow(
      ConflictException,
    );

    mockPrisma.organizationRole.findUnique
      .mockResolvedValueOnce({
        id: 'role-custom-1',
        organizationId: orgId,
        code: 'KE_TOAN_THUE',
        name: 'Kế toán thuế',
        isSystem: false,
        isProtected: false,
        _count: { memberships: 2 },
      })
      .mockResolvedValueOnce({
        id: 'role-staff',
        organizationId: orgId,
        code: 'STAFF',
        name: 'Nhân viên',
        baseSystemRole: UserRole.staff,
        isActive: true,
      });

    const result = await service.deleteRole(orgId, 'role-custom-1', 'role-staff');
    expect(result.success).toBe(true);
    expect(result.reassignedMembers).toBe(2);
    expect(mockPrisma.membership.updateMany).toHaveBeenCalled();
  });

  it('enforces deny-by-default on PermissionGuard and respects instant cache invalidation', async () => {
    const reflector = new Reflector();
    const guard = new PermissionGuard(reflector, mockPrisma);

    const handler = () => {};
    class TestCtrl {}
    Reflect.defineMetadata(
      REQUIRE_PERMISSION_KEY,
      [
        {
          code: 'cit_ledger.export',
          moduleCode: 'cit_ledger',
          name: 'Xuất hồ sơ TNDN',
          action: 'export',
        },
      ],
      handler,
    );

    const staffMembership = {
      ...ownerMembership,
      id: 'mem-staff',
      userId: 'user-staff',
      role: UserRole.staff,
      organizationRoleId: 'role-custom-1',
    };

    const mockContext = {
      getHandler: () => handler,
      getClass: () => TestCtrl,
      switchToHttp: () => ({
        getRequest: () => ({
          user: { sub: 'user-staff' },
          activeMembership: staffMembership,
        }),
      }),
    } as unknown as ExecutionContext;

    mockPrisma.organizationRole.findUnique.mockResolvedValueOnce({
      id: 'role-custom-1',
      organizationId: orgId,
      code: 'KE_TOAN_THUE',
      isProtected: false,
      isActive: true,
      rolePermissions: [{ permissionCode: 'cit_ledger.view' }],
    });

    await expect(guard.canActivate(mockContext)).rejects.toThrow(ForbiddenException);

    // Sau khi Chủ DN cấp quyền mới và invalidate cache, request tiếp theo phải pass ngay lập tức
    PermissionGuard.invalidateRoleCache('role-custom-1');
    mockPrisma.organizationRole.findUnique.mockResolvedValueOnce({
      id: 'role-custom-1',
      organizationId: orgId,
      code: 'KE_TOAN_THUE',
      isProtected: false,
      isActive: true,
      rolePermissions: [
        { permissionCode: 'cit_ledger.view' },
        { permissionCode: 'cit_ledger.export' },
      ],
    });

    await expect(guard.canActivate(mockContext)).resolves.toBe(true);
  });
});
