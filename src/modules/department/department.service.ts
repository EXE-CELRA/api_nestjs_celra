import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  ConflictException,
} from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { OrganizationMembershipGuard } from '../../common/guards/organization-membership.guard';
import { CreateDepartmentDto, UpdateDepartmentDto } from './dto/department.dto';

@Injectable()
export class DepartmentService {
  constructor(private readonly prisma: PrismaService) {}

  async create(orgId: string, dto: CreateDepartmentDto) {
    const cleanCode = dto.code.trim().toUpperCase();
    const cleanName = dto.name.trim();

    const existing = await this.prisma.department.findFirst({
      where: {
        organizationId: orgId,
        code: cleanCode,
      },
    });
    if (existing) {
      throw new ConflictException(`Mã phòng ban "${cleanCode}" đã tồn tại trong doanh nghiệp.`);
    }

    return this.prisma.department.create({
      data: {
        organizationId: orgId,
        name: cleanName,
        code: cleanCode,
        leadName: dto.leadName?.trim() || null,
        description: dto.description?.trim() || null,
      },
    });
  }

  async findAll(orgId: string) {
    return this.prisma.department.findMany({
      where: { organizationId: orgId },
      include: {
        memberships: {
          include: {
            user: {
              select: {
                id: true,
                name: true,
                email: true,
                avatar: true,
                roleTitle: true,
              },
            },
          },
        },
        _count: {
          select: {
            tasks: true,
          },
        },
      },
    });
  }

  async update(deptId: string, dto: UpdateDepartmentDto, orgId?: string) {
    const dept = await this.prisma.department.findUnique({ where: { id: deptId } });
    if (!dept) {
      throw new NotFoundException('Không tìm thấy phòng ban');
    }

    if (orgId && dept.organizationId !== orgId) {
      throw new ForbiddenException('Bạn không có quyền chỉnh sửa phòng ban của doanh nghiệp khác.');
    }

    const nextCode = dto.code !== undefined ? dto.code.trim().toUpperCase() : dept.code;
    if (nextCode !== dept.code) {
      const conflict = await this.prisma.department.findFirst({
        where: {
          organizationId: dept.organizationId,
          code: nextCode,
          id: { not: deptId },
        },
      });
      if (conflict) {
        throw new ConflictException(`Mã phòng ban "${nextCode}" đã tồn tại trong doanh nghiệp.`);
      }
    }

    return this.prisma.department.update({
      where: { id: deptId },
      data: {
        ...(dto.code !== undefined && { code: nextCode }),
        ...(dto.name !== undefined && { name: dto.name.trim() }),
        ...(dto.leadName !== undefined && { leadName: dto.leadName?.trim() || null }),
        ...(dto.description !== undefined && { description: dto.description?.trim() || null }),
      },
    });
  }

  async remove(deptId: string, orgId?: string) {
    const dept = await this.prisma.department.findUnique({ where: { id: deptId } });
    if (!dept) {
      throw new NotFoundException('Không tìm thấy phòng ban');
    }

    if (orgId && dept.organizationId !== orgId) {
      throw new ForbiddenException('Bạn không có quyền xóa phòng ban của doanh nghiệp khác.');
    }

    const deleted = await this.prisma.$transaction(async (tx) => {
      await tx.membership.updateMany({
        where: { organizationId: dept.organizationId, departmentId: deptId },
        data: { departmentId: null },
      });
      await tx.task.updateMany({
        where: { organizationId: dept.organizationId, departmentId: deptId },
        data: { departmentId: null },
      });
      return tx.department.delete({ where: { id: deptId } });
    });

    OrganizationMembershipGuard.invalidateMembershipCache(dept.organizationId);
    return deleted;
  }
}
