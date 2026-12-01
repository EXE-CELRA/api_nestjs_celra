import {
  Controller,
  Post,
  Body,
  Get,
  Patch,
  Param,
  UseGuards,
  ForbiddenException,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { OrganizationService } from './organization.service';
import {
  CreateOrganizationDto,
  UpdateOrganizationDto,
  UpdateBusinessProfileDto,
} from './dto/organization.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { OrganizationMembershipGuard } from '../../common/guards/organization-membership.guard';
import { CurrentUser, ValidatedOrgId } from '../../common/decorators/current-user.decorator';
import { UserRole } from '@prisma/client';
import { PermissionGuard } from '../organization-role/permission.guard';
import { RequirePermission } from '../organization-role/require-permission.decorator';

@ApiTags('Organizations / Workspaces')
@Controller('organizations')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class OrganizationController {
  constructor(private readonly orgService: OrganizationService) {}

  @Post('onboarding')
  @ApiOperation({ summary: 'Khởi tạo Doanh nghiệp mới (Onboarding Wizard)' })
  async create(
    @CurrentUser('sub') userId: string,
    @CurrentUser('role') userRole: string,
    @Body() dto: CreateOrganizationDto,
  ) {
    if (userRole === UserRole.admin) {
      throw new ForbiddenException('Tài khoản Quản trị viên hệ thống không thể khởi tạo doanh nghiệp khách hàng.');
    }
    return this.orgService.create(userId, dto);
  }

  @Get('my-workspaces')
  @ApiOperation({ summary: 'Lấy danh sách các Doanh nghiệp/Workspace mà người dùng tham gia' })
  async getMyOrganizations(@CurrentUser('sub') userId: string) {
    return this.orgService.getMyOrganizations(userId);
  }

  @Get('my')
  @ApiOperation({ summary: 'Alias lấy danh sách Doanh nghiệp của người dùng' })
  async getMyOrganizationsAlias(@CurrentUser('sub') userId: string) {
    return this.orgService.getMyOrganizations(userId);
  }

  @Get(':orgId/business-profile')
  @UseGuards(OrganizationMembershipGuard)
  @ApiOperation({
    summary: 'Lấy Hồ sơ doanh nghiệp hợp nhất (Organization + 5 dữ kiện bối cảnh nền tảng)',
  })
  async getBusinessProfile(
    @Param('orgId') _orgIdParam: string,
    @ValidatedOrgId() orgId: string,
  ) {
    return this.orgService.getBusinessProfile(orgId);
  }

  @Patch(':orgId/business-profile')
  @UseGuards(OrganizationMembershipGuard, PermissionGuard)
  @RequirePermission({
    code: 'organization.update',
    moduleCode: 'organization',
    name: 'Cập nhật hồ sơ doanh nghiệp',
    action: 'update',
  })
  @ApiOperation({
    summary: 'Cập nhật đồng bộ atomic Hồ sơ doanh nghiệp (Organization + 5 ContextFact nền tảng)',
  })
  async updateBusinessProfile(
    @Param('orgId') _orgIdParam: string,
    @ValidatedOrgId() orgId: string,
    @CurrentUser('sub') userId: string,
    @Body() dto: UpdateBusinessProfileDto,
  ) {
    return this.orgService.updateBusinessProfile(orgId, userId, dto);
  }

  @Get(':orgId')
  @UseGuards(OrganizationMembershipGuard, PermissionGuard)
  @RequirePermission({
    code: 'organization.view',
    moduleCode: 'organization',
    name: 'Xem thông tin doanh nghiệp & phòng ban',
    action: 'view',
  })
  @ApiOperation({ summary: 'Lấy chi tiết thông tin Doanh nghiệp theo ID (Chỉ thành viên hợp lệ)' })
  async getOne(
    @Param('orgId') _orgIdParam: string,
    @ValidatedOrgId() orgId: string,
  ) {
    return this.orgService.getOne(orgId);
  }

  @Patch(':orgId')
  @UseGuards(OrganizationMembershipGuard, PermissionGuard)
  @RequirePermission({
    code: 'organization.update',
    moduleCode: 'organization',
    name: 'Cập nhật hồ sơ doanh nghiệp',
    action: 'update',
  })
  @ApiOperation({ summary: 'Cập nhật thông tin Doanh nghiệp (Chỉ Chủ doanh nghiệp)' })
  async update(
    @Param('orgId') _orgIdParam: string,
    @ValidatedOrgId() orgId: string,
    @CurrentUser('sub') userId: string,
    @Body() dto: UpdateOrganizationDto,
  ) {
    return this.orgService.update(orgId, dto, userId);
  }
}
