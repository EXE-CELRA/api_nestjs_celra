import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { Membership } from '@prisma/client';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { OrganizationMembershipGuard } from '../../common/guards/organization-membership.guard';
import { ValidatedOrgId } from '../../common/decorators/current-user.decorator';
import { OrganizationRoleService } from './organization-role.service';
import { PermissionGuard } from './permission.guard';
import { RequirePermission } from './require-permission.decorator';
import {
  AssignMemberRoleDto,
  CloneOrganizationRoleDto,
  CreateOrganizationRoleDto,
  DeleteOrganizationRoleDto,
  UpdateOrganizationRoleDto,
} from './dto/organization-role.dto';

interface AuthenticatedTenantRequest extends Request {
  activeMembership: Membership;
}

@ApiTags('Organization Roles & Permissions (Phân quyền động doanh nghiệp)')
@Controller('organization-roles')
@UseGuards(JwtAuthGuard, OrganizationMembershipGuard, PermissionGuard)
@ApiBearerAuth()
export class OrganizationRoleController {
  constructor(private readonly roleService: OrganizationRoleService) {}

  @Get('my-permissions')
  @ApiHeader({ name: 'x-organization-id', description: 'ID Doanh nghiệp' })
  @ApiOperation({ summary: 'Lấy danh sách mã quyền hiệu lực của tài khoản hiện tại trong doanh nghiệp' })
  async getMyPermissions(
    @ValidatedOrgId() orgId: string,
    @Req() req: AuthenticatedTenantRequest,
  ) {
    return this.roleService.getMyPermissions(orgId, req.activeMembership);
  }

  @Get('permission-catalog')
  @RequirePermission({
    code: 'organization.role.view',
    moduleCode: 'organization',
    name: 'Xem cấu hình vai trò & phân quyền',
    action: 'view',
    description: 'Xem danh sách vai trò và ma trận chức năng phân quyền của doanh nghiệp',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID Doanh nghiệp' })
  @ApiOperation({ summary: 'Lấy danh mục toàn bộ chức năng tự động đăng ký để hiển thị trên trang phân quyền' })
  async getPermissionCatalog() {
    return this.roleService.getPermissionCatalog();
  }

  @Get()
  @RequirePermission({
    code: 'organization.role.view',
    moduleCode: 'organization',
    name: 'Xem cấu hình vai trò & phân quyền',
    action: 'view',
    description: 'Xem danh sách vai trò và ma trận chức năng phân quyền của doanh nghiệp',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID Doanh nghiệp' })
  @ApiOperation({ summary: 'Lấy danh sách vai trò trong doanh nghiệp hiện tại' })
  async listRoles(@ValidatedOrgId() orgId: string) {
    return this.roleService.listRoles(orgId);
  }

  @Post()
  @RequirePermission({
    code: 'organization.role.manage',
    moduleCode: 'organization',
    name: 'Cấu hình vai trò & cấp phân quyền',
    action: 'manage',
    description: 'Tạo, sửa, nhân bản, xóa vai trò và gán vai trò cho thành viên',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID Doanh nghiệp' })
  @ApiOperation({ summary: 'Chủ doanh nghiệp tạo vai trò mới (Tên vai trò, Mã vai trò, danh sách quyền)' })
  async createRole(
    @ValidatedOrgId() orgId: string,
    @Body() dto: CreateOrganizationRoleDto,
    @Req() req: AuthenticatedTenantRequest,
  ) {
    return this.roleService.createRole(orgId, dto, req.activeMembership);
  }

  @Post(':id/clone')
  @RequirePermission({
    code: 'organization.role.manage',
    moduleCode: 'organization',
    name: 'Cấu hình vai trò & cấp phân quyền',
    action: 'manage',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID Doanh nghiệp' })
  @ApiOperation({ summary: 'Nhân bản nhanh từ một vai trò có sẵn' })
  async cloneRole(
    @ValidatedOrgId() orgId: string,
    @Param('id') roleId: string,
    @Body() dto: CloneOrganizationRoleDto,
    @Req() req: AuthenticatedTenantRequest,
  ) {
    return this.roleService.cloneRole(orgId, roleId, dto, req.activeMembership);
  }

  @Patch(':id')
  @RequirePermission({
    code: 'organization.role.manage',
    moduleCode: 'organization',
    name: 'Cấu hình vai trò & cấp phân quyền',
    action: 'manage',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID Doanh nghiệp' })
  @ApiOperation({ summary: 'Cập nhật tên, mã, trạng thái hoặc ma trận quyền của vai trò' })
  async updateRole(
    @ValidatedOrgId() orgId: string,
    @Param('id') roleId: string,
    @Body() dto: UpdateOrganizationRoleDto,
    @Req() req: AuthenticatedTenantRequest,
  ) {
    return this.roleService.updateRole(orgId, roleId, dto, req.activeMembership);
  }

  @Delete(':id')
  @RequirePermission({
    code: 'organization.role.manage',
    moduleCode: 'organization',
    name: 'Cấu hình vai trò & cấp phân quyền',
    action: 'manage',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID Doanh nghiệp' })
  @ApiOperation({ summary: 'Xóa vai trò (yêu cầu vai trò thay thế nếu đang có thành viên)' })
  async deleteRole(
    @ValidatedOrgId() orgId: string,
    @Param('id') roleId: string,
    @Query('fallbackRoleId') queryFallbackRoleId?: string,
    @Body() dto?: DeleteOrganizationRoleDto,
  ) {
    return this.roleService.deleteRole(
      orgId,
      roleId,
      dto?.fallbackRoleId || queryFallbackRoleId,
    );
  }

  @Patch('members/:membershipId/assign')
  @RequirePermission({
    code: 'organization.role.manage',
    moduleCode: 'organization',
    name: 'Cấu hình vai trò & cấp phân quyền',
    action: 'manage',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID Doanh nghiệp' })
  @ApiOperation({ summary: 'Gán vai trò động cho một thành viên trong doanh nghiệp' })
  async assignMemberRole(
    @ValidatedOrgId() orgId: string,
    @Param('membershipId') membershipId: string,
    @Body() dto: AssignMemberRoleDto,
    @Req() req: AuthenticatedTenantRequest,
  ) {
    return this.roleService.assignMemberRole(
      orgId,
      membershipId,
      dto.organizationRoleId,
      req.activeMembership,
    );
  }
}
