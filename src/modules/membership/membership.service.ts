import {
  Injectable,
  BadRequestException,
  NotFoundException,
  ForbiddenException,
  Optional,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import * as crypto from 'crypto';
import { PrismaService } from '../../database/prisma.service';
import { InviteMemberDto, UpdateMemberDto } from './dto/membership.dto';
import { MembershipStatus, UserRole } from '@prisma/client';
import { OrganizationMembershipGuard } from '../../common/guards/organization-membership.guard';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionGuard } from '../organization-role/permission.guard';
import { EmailService } from '../auth/email.service';

@Injectable()
export class MembershipService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly emailService?: EmailService,
  ) {}

  private generateTempPassword(length = 10): string {
    const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
    const lower = 'abcdefghijkmnopqrstuvwxyz';
    const digits = '23456789';
    const special = '@#$!';
    const all = upper + lower + digits + special;

    const chars: string[] = [
      upper[crypto.randomInt(upper.length)],
      lower[crypto.randomInt(lower.length)],
      digits[crypto.randomInt(digits.length)],
      special[crypto.randomInt(special.length)],
    ];

    for (let i = chars.length; i < length; i++) {
      chars.push(all[crypto.randomInt(all.length)]);
    }

    // Fisher-Yates shuffle bằng crypto.randomInt
    for (let i = chars.length - 1; i > 0; i--) {
      const j = crypto.randomInt(i + 1);
      [chars[i], chars[j]] = [chars[j], chars[i]];
    }

    return chars.join('');
  }

  async invite(orgId: string, dto: InviteMemberDto) {
    let resolvedRoleId: string | undefined = undefined;
    let resolvedBaseRole: UserRole =
      dto.role && dto.role !== UserRole.admin ? dto.role : UserRole.staff;
    let resolvedRoleTitle = dto.roleTitle;

    if (dto.organizationRoleId) {
      const targetOrgRole = await this.prisma.organizationRole.findUnique({
        where: { id: dto.organizationRoleId },
      });
      if (!targetOrgRole || targetOrgRole.organizationId !== orgId || !targetOrgRole.isActive) {
        throw new BadRequestException('Vai trò được chọn không tồn tại hoặc đang tạm ngưng.');
      }
      if (targetOrgRole.isProtected || targetOrgRole.code === 'OWNER') {
        throw new ForbiddenException('Không thể mời thành viên mới trực tiếp với vai trò Chủ doanh nghiệp.');
      }
      resolvedRoleId = targetOrgRole.id;
      resolvedBaseRole = targetOrgRole.baseSystemRole;
      resolvedRoleTitle = resolvedRoleTitle || targetOrgRole.name;
    }

    // Chặn leo thang đặc quyền: Không cho phép mời thành viên với vai trò admin hệ thống
    const safeRole = resolvedBaseRole === UserRole.admin ? UserRole.hr_staff : resolvedBaseRole;

    if (dto.departmentId) {
      const dept = await this.prisma.department.findFirst({
        where: { id: dto.departmentId, organizationId: orgId },
        select: { id: true },
      });
      if (!dept) {
        throw new ForbiddenException('Phòng ban được chọn không thuộc doanh nghiệp hiện tại.');
      }
    }

    const normalizedEmail = dto.email.toLowerCase().trim();
    let user = await this.prisma.user.findUnique({
      where: { email: normalizedEmail },
    });

    let isNewUser = false;
    let tempPassword: string | undefined;

    if (!user) {
      isNewUser = true;
      tempPassword = this.generateTempPassword(10);
      const randomPasswordHash = await bcrypt.hash(tempPassword, 10);
      user = await this.prisma.user.create({
        data: {
          email: normalizedEmail,
          passwordHash: randomPasswordHash,
          name: dto.name.trim(),
          role: safeRole,
          roleTitle: resolvedRoleTitle || 'Thành viên',
          phone: dto.phone,
          mustChangePassword: true,
        },
      });
    }

    const existingMembership = await this.prisma.membership.findUnique({
      where: {
        organizationId_userId: {
          organizationId: orgId,
          userId: user.id,
        },
      },
    });

    if (existingMembership) {
      throw new BadRequestException('Thành viên này đã tham gia doanh nghiệp');
    }

    const membership = await this.prisma.membership.create({
      data: {
        organizationId: orgId,
        userId: user.id,
        role: safeRole,
        roleTitle: resolvedRoleTitle || 'Thành viên',
        organizationRoleId: resolvedRoleId,
        departmentId: dto.departmentId,
        status: MembershipStatus.active,
      },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            name: true,
            avatar: true,
            phone: true,
          },
        },
        department: true,
        organizationRole: {
          select: { id: true, code: true, name: true, isProtected: true, isSystem: true, isActive: true },
        },
      },
    });

    // Cập nhật member count cho department nếu có
    if (dto.departmentId) {
      await this.prisma.department.update({
        where: { id: dto.departmentId },
        data: { memberCount: { increment: 1 } },
      });
    }

    OrganizationMembershipGuard.invalidateMembershipCache(orgId, user.id);

    const org = await this.prisma.organization.findUnique({
      where: { id: orgId },
      select: { name: true },
    });
    const frontendBase = (process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/+$/, '');
    const loginUrl = `${frontendBase}/login`;

    const emailSent = this.emailService
      ? await this.emailService.sendMemberInviteEmail({
          toEmail: user.email,
          toName: user.name,
          orgName: org?.name || 'Doanh nghiệp CELRA',
          roleName: resolvedRoleTitle || safeRole,
          loginUrl,
          tempPassword,
        })
      : false;

    return {
      ...membership,
      inviteInfo: {
        isNewUser,
        emailSent,
        loginUrl,
        ...(tempPassword ? { tempPassword } : {}),
      },
    };
  }

  async findAll(orgId: string) {
    return this.prisma.membership.findMany({
      where: { organizationId: orgId },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            avatar: true,
            phone: true,
            mustChangePassword: true,
            isTwoFactorEnabled: true,
            createdAt: true,
          },
        },
        department: true,
        organizationRole: {
          select: { id: true, code: true, name: true, isProtected: true, isSystem: true, isActive: true },
        },
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  async findOne(membershipId: string, orgId: string) {
    const member = await this.prisma.membership.findUnique({
      where: { id: membershipId },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            avatar: true,
            phone: true,
            roleTitle: true,
            mustChangePassword: true,
            isTwoFactorEnabled: true,
            createdAt: true,
          },
        },
        department: true,
        organizationRole: {
          include: {
            rolePermissions: {
              include: {
                permission: {
                  select: {
                    code: true,
                    name: true,
                    moduleCode: true,
                    moduleName: true,
                    action: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!member || member.organizationId !== orgId) {
      throw new NotFoundException('Không tìm thấy thành viên trong doanh nghiệp');
    }

    const isOwner =
      member.role === UserRole.owner ||
      member.organizationRole?.isProtected === true ||
      member.organizationRole?.code === 'OWNER';

    let permissions =
      member.organizationRole?.rolePermissions.map((rp) => rp.permission) || [];

    if (isOwner) {
      permissions = await this.prisma.permissionCatalog.findMany({
        where: { isActive: true, isDeprecated: false },
        select: {
          code: true,
          name: true,
          moduleCode: true,
          moduleName: true,
          action: true,
        },
        orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
      });
    }

    return {
      ...member,
      isOwner,
      permissions,
    };
  }

  async updateStatus(
    membershipId: string,
    orgId: string,
    status: MembershipStatus,
    actorUserId: string,
  ) {
    const member = await this.prisma.membership.findUnique({
      where: { id: membershipId },
      include: { organizationRole: true },
    });

    if (!member || member.organizationId !== orgId) {
      throw new NotFoundException('Không tìm thấy thành viên trong doanh nghiệp');
    }

    if (member.userId === actorUserId && status !== MembershipStatus.active) {
      throw new BadRequestException('Không thể tự khóa tài khoản của chính mình.');
    }

    const isTargetOwner =
      member.role === UserRole.owner ||
      member.organizationRole?.isProtected === true ||
      member.organizationRole?.code === 'OWNER';

    if (isTargetOwner && status !== MembershipStatus.active) {
      throw new ForbiddenException('Không thể khóa tài khoản Chủ doanh nghiệp (OWNER).');
    }

    const updated = await this.prisma.membership.update({
      where: { id: membershipId },
      data: { status },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            avatar: true,
            phone: true,
            mustChangePassword: true,
            isTwoFactorEnabled: true,
            createdAt: true,
          },
        },
        department: true,
        organizationRole: {
          select: { id: true, code: true, name: true, isProtected: true, isSystem: true, isActive: true },
        },
      },
    });

    OrganizationMembershipGuard.invalidateMembershipCache(orgId, member.userId);
    JwtAuthGuard.invalidateUserSessionCache(member.userId);

    return updated;
  }

  async update(membershipId: string, dto: UpdateMemberDto, orgId?: string) {
    const membership = await this.prisma.membership.findUnique({
      where: { id: membershipId },
    });

    if (!membership) {
      throw new NotFoundException('Không tìm thấy thành viên trong tổ chức');
    }

    if (orgId && membership.organizationId !== orgId) {
      throw new ForbiddenException('Bạn không có quyền chỉnh sửa thành viên của doanh nghiệp khác.');
    }

    if (dto.departmentId) {
      const dept = await this.prisma.department.findFirst({
        where: { id: dto.departmentId, organizationId: membership.organizationId },
        select: { id: true },
      });
      if (!dept) {
        throw new ForbiddenException('Phòng ban được chọn không thuộc doanh nghiệp hiện tại.');
      }
    }

    const sanitizedDto: UpdateMemberDto = {
      ...dto,
      ...(dto.role === UserRole.admin ? { role: UserRole.hr_staff } : {}),
    };

    if (dto.organizationRoleId) {
      const targetOrgRole = await this.prisma.organizationRole.findUnique({
        where: { id: dto.organizationRoleId },
      });
      if (!targetOrgRole || targetOrgRole.organizationId !== membership.organizationId || !targetOrgRole.isActive) {
        throw new BadRequestException('Vai trò được chọn không hợp lệ hoặc đang tạm ngưng.');
      }
      sanitizedDto.role = targetOrgRole.baseSystemRole;
      sanitizedDto.roleTitle = dto.roleTitle || targetOrgRole.name;
    }

    const updated = await this.prisma.membership.update({
      where: { id: membershipId },
      data: sanitizedDto,
      include: {
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            avatar: true,
          },
        },
        department: true,
        organizationRole: {
          select: { id: true, code: true, name: true, isProtected: true, isSystem: true, isActive: true },
        },
      },
    });

    OrganizationMembershipGuard.invalidateMembershipCache(membership.organizationId, membership.userId);
    if (updated.organizationRoleId) {
      PermissionGuard.invalidateRoleCache(updated.organizationRoleId);
    }
    return updated;
  }

  async remove(membershipId: string, orgId?: string) {
    const membership = await this.prisma.membership.findUnique({
      where: { id: membershipId },
    });

    if (!membership) {
      throw new NotFoundException('Không tìm thấy thành viên');
    }

    if (orgId && membership.organizationId !== orgId) {
      throw new ForbiddenException('Bạn không có quyền xóa thành viên của doanh nghiệp khác.');
    }

    if (membership.departmentId) {
      await this.prisma.department.update({
        where: { id: membership.departmentId },
        data: { memberCount: { decrement: 1 } },
      });
    }

    const deleted = await this.prisma.membership.delete({ where: { id: membershipId } });
    OrganizationMembershipGuard.invalidateMembershipCache(membership.organizationId, membership.userId);
    return deleted;
  }
}
