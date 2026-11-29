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
import { DepartmentService } from './department.service';
import { CreateDepartmentDto, UpdateDepartmentDto } from './dto/department.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { OrganizationMembershipGuard } from '../../common/guards/organization-membership.guard';
import { ValidatedOrgId } from '../../common/decorators/current-user.decorator';
import { PermissionGuard } from '../organization-role/permission.guard';
import { RequirePermission } from '../organization-role/require-permission.decorator';

@ApiTags('Departments (Phòng ban)')
@Controller('departments')
@UseGuards(JwtAuthGuard, OrganizationMembershipGuard, PermissionGuard)
@ApiBearerAuth()
export class DepartmentController {
  constructor(private readonly deptService: DepartmentService) {}

  @Post()
  @RequirePermission({
    code: 'organization.department.manage',
    moduleCode: 'organization',
    name: 'Quản lý phòng ban',
    action: 'manage',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID của Doanh nghiệp hiện tại' })
  @ApiOperation({ summary: 'Tạo phòng ban mới trong doanh nghiệp' })
  async create(
    @ValidatedOrgId() orgId: string,
    @Body() dto: CreateDepartmentDto,
  ) {
    return this.deptService.create(orgId, dto);
  }

  @Get()
  @RequirePermission({
    code: 'organization.view',
    moduleCode: 'organization',
    name: 'Xem thông tin doanh nghiệp & phòng ban',
    action: 'view',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID của Doanh nghiệp hiện tại' })
  @ApiOperation({ summary: 'Lấy danh sách các phòng ban kèm số lượng nhân sự' })
  async findAll(@ValidatedOrgId() orgId: string) {
    return this.deptService.findAll(orgId);
  }

  @Patch(':id')
  @RequirePermission({
    code: 'organization.department.manage',
    moduleCode: 'organization',
    name: 'Quản lý phòng ban',
    action: 'manage',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID của Doanh nghiệp hiện tại' })
  @ApiOperation({ summary: 'Cập nhật thông tin phòng ban' })
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateDepartmentDto,
    @ValidatedOrgId() orgId: string,
  ) {
    return this.deptService.update(id, dto, orgId);
  }

  @Delete(':id')
  @RequirePermission({
    code: 'organization.department.manage',
    moduleCode: 'organization',
    name: 'Quản lý phòng ban',
    action: 'manage',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID của Doanh nghiệp hiện tại' })
  @ApiOperation({ summary: 'Xóa phòng ban' })
  async remove(
    @Param('id') id: string,
    @ValidatedOrgId() orgId: string,
  ) {
    return this.deptService.remove(id, orgId);
  }
}
