import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { MembershipStatus, UserRole } from '@prisma/client';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { OrganizationMembershipGuard } from '../../common/guards/organization-membership.guard';
import { MembershipService } from './membership.service';

describe('MembershipService.invite (Random OTP + Email + Existing User)', () => {
  const orgId = 'org-invite-1';
  let mockPrisma: any;
  let mockEmailService: any;
  let service: MembershipService;

  beforeEach(() => {
    mockPrisma = {
      organizationRole: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'role-acc',
          organizationId: orgId,
          code: 'INTERNAL_ACCOUNTANT',
          name: 'Kế toán nội bộ',
          baseSystemRole: UserRole.internal_accountant,
          isProtected: false,
          isActive: true,
        }),
      },
      organization: {
        findUnique: jest.fn().mockResolvedValue({ name: 'Công ty TNHH CELRA Demo' }),
      },
      department: {
        findFirst: jest.fn(),
        update: jest.fn(),
      },
      user: {
        findUnique: jest.fn(),
        create: jest.fn(),
      },
      membership: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
      },
    };

    mockEmailService = {
      sendMemberInviteEmail: jest.fn().mockResolvedValue(true),
    };

    service = new MembershipService(mockPrisma, mockEmailService);
  });

  it('creates new user with random tempPassword, mustChangePassword=true, and sends invite email', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(null);
    mockPrisma.user.create.mockImplementation(async ({ data }: any) => ({
      id: 'user-new-1',
      ...data,
    }));
    mockPrisma.membership.create.mockImplementation(async ({ data }: any) => ({
      id: 'mem-new-1',
      ...data,
      user: {
        id: 'user-new-1',
        email: 'newstaff@celra.vn',
        name: 'Nhân viên mới',
      },
      organizationRole: {
        id: 'role-acc',
        code: 'INTERNAL_ACCOUNTANT',
        name: 'Kế toán nội bộ',
      },
    }));

    const result = await service.invite(orgId, {
      email: 'newstaff@celra.vn',
      name: 'Nhân viên mới',
      organizationRoleId: 'role-acc',
    });

    expect(mockPrisma.user.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          email: 'newstaff@celra.vn',
          mustChangePassword: true,
        }),
      }),
    );

    expect(result.inviteInfo.isNewUser).toBe(true);
    expect(result.inviteInfo.emailSent).toBe(true);
    expect(result.inviteInfo.tempPassword).toBeDefined();
    expect(result.inviteInfo.tempPassword).not.toBe('12345678');
    expect(result.inviteInfo.tempPassword!.length).toBe(10);
    expect(mockEmailService.sendMemberInviteEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        toEmail: 'newstaff@celra.vn',
        orgName: 'Công ty TNHH CELRA Demo',
        tempPassword: result.inviteInfo.tempPassword,
      }),
    );
  });

  it('adds existing user as active immediately and sends notification email without tempPassword', async () => {
    mockPrisma.user.findUnique.mockResolvedValue({
      id: 'user-existing-1',
      email: 'existing@celra.vn',
      name: 'Kế toán dịch vụ',
    });
    mockPrisma.membership.create.mockImplementation(async ({ data }: any) => ({
      id: 'mem-existing-1',
      ...data,
      user: {
        id: 'user-existing-1',
        email: 'existing@celra.vn',
        name: 'Kế toán dịch vụ',
      },
    }));

    const result = await service.invite(orgId, {
      email: 'existing@celra.vn',
      name: 'Kế toán dịch vụ',
      organizationRoleId: 'role-acc',
    });

    expect(mockPrisma.user.create).not.toHaveBeenCalled();
    expect(result.status).toBe(MembershipStatus.active);
    expect(result.inviteInfo.isNewUser).toBe(false);
    expect(result.inviteInfo.tempPassword).toBeUndefined();
    expect(mockEmailService.sendMemberInviteEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        toEmail: 'existing@celra.vn',
        tempPassword: undefined,
      }),
    );
  });
});

describe('MembershipService.findOne & updateStatus (Member Detail + Lock/Unlock)', () => {
  const orgId = 'org-1';
  const actorId = 'user-actor';
  let mockPrisma: any;
  let service: MembershipService;

  beforeEach(() => {
    mockPrisma = {
      membership: {
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      permissionCatalog: {
        findMany: jest.fn(),
      },
    };
    service = new MembershipService(mockPrisma);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('findOne returns member detail with mapped role permissions for non-owner', async () => {
    mockPrisma.membership.findUnique.mockResolvedValue({
      id: 'mem-1',
      organizationId: orgId,
      userId: 'user-staff',
      role: UserRole.staff,
      status: MembershipStatus.active,
      user: {
        id: 'user-staff',
        name: 'Phong',
        email: 'phong@celra.vn',
        mustChangePassword: false,
        isTwoFactorEnabled: false,
      },
      department: { id: 'dept-1', name: 'Kinh doanh', code: 'KD' },
      organizationRole: {
        id: 'role-ql',
        code: 'QUAN_LY',
        name: 'Quản lý',
        isProtected: false,
        isSystem: false,
        rolePermissions: [
          {
            permission: {
              code: 'task.view',
              name: 'Xem nhiệm vụ',
              moduleCode: 'COMPLIANCE',
              moduleName: 'Nhiệm vụ & Tuân thủ',
              action: 'view',
            },
          },
        ],
      },
    });

    const detail = await service.findOne('mem-1', orgId);

    expect(detail.isOwner).toBe(false);
    expect(detail.permissions).toHaveLength(1);
    expect(detail.permissions[0].code).toBe('task.view');
    expect(mockPrisma.permissionCatalog.findMany).not.toHaveBeenCalled();
  });

  it('findOne returns all active catalog permissions for OWNER and throws NotFoundException on wrong org', async () => {
    mockPrisma.membership.findUnique.mockResolvedValueOnce({
      id: 'mem-owner',
      organizationId: orgId,
      userId: 'user-owner',
      role: UserRole.owner,
      status: MembershipStatus.active,
      organizationRole: {
        id: 'role-owner',
        code: 'OWNER',
        name: 'Chủ doanh nghiệp',
        isProtected: true,
        isSystem: true,
        rolePermissions: [],
      },
    });
    mockPrisma.permissionCatalog.findMany.mockResolvedValue([
      {
        code: 'organization.member.manage',
        name: 'Quản lý thành viên',
        moduleCode: 'ORG',
        moduleName: 'Tổ chức',
        action: 'manage',
      },
    ]);

    const ownerDetail = await service.findOne('mem-owner', orgId);
    expect(ownerDetail.isOwner).toBe(true);
    expect(ownerDetail.permissions).toHaveLength(1);

    mockPrisma.membership.findUnique.mockResolvedValueOnce({
      id: 'mem-other',
      organizationId: 'org-other',
      userId: 'user-2',
    });
    await expect(service.findOne('mem-other', orgId)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('updateStatus blocks self-lock and OWNER lock', async () => {
    mockPrisma.membership.findUnique.mockResolvedValueOnce({
      id: 'mem-self',
      organizationId: orgId,
      userId: actorId,
      role: UserRole.staff,
      organizationRole: { code: 'QUAN_LY', isProtected: false },
    });

    await expect(
      service.updateStatus('mem-self', orgId, MembershipStatus.suspended, actorId),
    ).rejects.toThrow(BadRequestException);

    mockPrisma.membership.findUnique.mockResolvedValueOnce({
      id: 'mem-owner',
      organizationId: orgId,
      userId: 'user-owner',
      role: UserRole.owner,
      organizationRole: { code: 'OWNER', isProtected: true },
    });

    await expect(
      service.updateStatus('mem-owner', orgId, MembershipStatus.suspended, actorId),
    ).rejects.toThrow(ForbiddenException);
  });

  it('updateStatus suspends/activates member and invalidates membership + jwt caches', async () => {
    const invalidateMembershipSpy = jest.spyOn(
      OrganizationMembershipGuard,
      'invalidateMembershipCache',
    );
    const invalidateSessionSpy = jest.spyOn(
      JwtAuthGuard,
      'invalidateUserSessionCache',
    );

    mockPrisma.membership.findUnique.mockResolvedValue({
      id: 'mem-target',
      organizationId: orgId,
      userId: 'user-target',
      role: UserRole.staff,
      organizationRole: { code: 'QUAN_LY', isProtected: false },
    });
    mockPrisma.membership.update.mockResolvedValue({
      id: 'mem-target',
      organizationId: orgId,
      userId: 'user-target',
      status: MembershipStatus.suspended,
    });

    const updated = await service.updateStatus(
      'mem-target',
      orgId,
      MembershipStatus.suspended,
      actorId,
    );

    expect(updated.status).toBe(MembershipStatus.suspended);
    expect(mockPrisma.membership.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'mem-target' },
        data: { status: MembershipStatus.suspended },
      }),
    );
    expect(invalidateMembershipSpy).toHaveBeenCalledWith(orgId, 'user-target');
    expect(invalidateSessionSpy).toHaveBeenCalledWith('user-target');
  });
});
