import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiHeader } from '@nestjs/swagger';
import { MembershipService } from './membership.service';
import { InviteMemberDto, UpdateMemberDto, UpdateMemberStatusDto } from './dto/membership.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { OrganizationMembershipGuard } from '../../common/guards/organization-membership.guard';
import { CurrentUser, ValidatedOrgId } from '../../common/decorators/current-user.decorator';
import { PermissionGuard } from '../organization-role/permission.guard';
import { RequirePermission } from '../organization-role/require-permission.decorator';

@ApiTags('Memberships & Roles (Thành viên & Phân quyền)')
@Controller('memberships')
@UseGuards(JwtAuthGuard, OrganizationMembershipGuard, PermissionGuard)
@ApiBearerAuth()
export class MembershipController {
  constructor(private readonly membershipService: MembershipService) {}

  @Post('invite')
  @RequirePermission({
    code: 'organization.member.invite',
    moduleCode: 'organization',
    name: 'Mời thành viên vào doanh nghiệp',
    action: 'create',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID của Doanh nghiệp hiện tại' })
  @ApiOperation({ summary: 'Mời thành viên mới vào Doanh nghiệp và phân vai trò' })
  async invite(
    @ValidatedOrgId() orgId: string,
    @Body() dto: InviteMemberDto,
  ) {
    return this.membershipService.invite(orgId, dto);
  }

  @Get()
  @RequirePermission({
    code: 'organization.member.view',
    moduleCode: 'organization',
    name: 'Xem danh sách thành viên',
    action: 'view',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID của Doanh nghiệp hiện tại' })
  @ApiOperation({ summary: 'Lấy danh sách toàn bộ thành viên trong Doanh nghiệp' })
  async findAll(@ValidatedOrgId() orgId: string) {
    return this.membershipService.findAll(orgId);
  }

  @Get(':id')
  @RequirePermission({
    code: 'organization.member.view',
    moduleCode: 'organization',
    name: 'Xem danh sách thành viên',
    action: 'view',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID của Doanh nghiệp hiện tại' })
  @ApiOperation({ summary: 'Xem chi tiết thành viên và danh sách quyền hiệu lực' })
  async findOne(
    @Param('id') id: string,
    @ValidatedOrgId() orgId: string,
  ) {
    return this.membershipService.findOne(id, orgId);
  }

  @Patch(':id/status')
  @RequirePermission({
    code: 'organization.member.manage',
    moduleCode: 'organization',
    name: 'Quản lý thành viên (đổi vai trò, phòng ban, xóa)',
    action: 'manage',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID của Doanh nghiệp hiện tại' })
  @ApiOperation({ summary: 'Khóa hoặc mở khóa tài khoản thành viên trong doanh nghiệp' })
  async updateStatus(
    @Param('id') id: string,
    @Body() dto: UpdateMemberStatusDto,
    @ValidatedOrgId() orgId: string,
    @CurrentUser('sub') actorUserId: string,
  ) {
    return this.membershipService.updateStatus(id, orgId, dto.status, actorUserId);
  }

  @Patch(':id')
  @RequirePermission({
    code: 'organization.member.manage',
    moduleCode: 'organization',
    name: 'Quản lý thành viên (đổi vai trò, phòng ban, xóa)',
    action: 'manage',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID của Doanh nghiệp hiện tại' })
  @ApiOperation({ summary: 'Cập nhật vai trò hoặc phòng ban của thành viên' })
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateMemberDto,
    @ValidatedOrgId() orgId: string,
  ) {
    return this.membershipService.update(id, dto, orgId);
  }

  @Delete(':id')
  @RequirePermission({
    code: 'organization.member.manage',
    moduleCode: 'organization',
    name: 'Quản lý thành viên (đổi vai trò, phòng ban, xóa)',
    action: 'manage',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID của Doanh nghiệp hiện tại' })
  @ApiOperation({ summary: 'Xóa thành viên khỏi Doanh nghiệp' })
  async remove(
    @Param('id') id: string,
    @ValidatedOrgId() orgId: string,
  ) {
    return this.membershipService.remove(id, orgId);
  }
}
