import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { OrganizationMembershipGuard } from '../../common/guards/organization-membership.guard';
import { AdminOnlyGuard } from '../../common/guards/admin-only.guard';
import { ValidatedOrgId } from '../../common/decorators/current-user.decorator';
import { PermissionGuard } from '../organization-role/permission.guard';
import { RequirePermission } from '../organization-role/require-permission.decorator';
import { MasterCatalogService } from './master-catalog.service';
import {
  CreateCatalogGroupDto,
  CreateCatalogItemDto,
  UpdateCatalogItemDto,
} from './dto/master-catalog.dto';

@ApiTags('Master Catalog (Danh mục dùng chung doanh nghiệp)')
@Controller('catalogs')
@UseGuards(JwtAuthGuard, OrganizationMembershipGuard, PermissionGuard)
@ApiBearerAuth()
export class MasterCatalogController {
  constructor(private readonly catalogService: MasterCatalogService) {}

  @Get('resolve')
  @ApiHeader({ name: 'x-organization-id', description: 'ID Doanh nghiệp' })
  @ApiQuery({ name: 'groups', required: false, description: 'Danh sách mã nhóm cách nhau bởi dấu phẩy' })
  @ApiOperation({ summary: 'Lấy toàn bộ danh mục hiệu lực dùng chung cho các dropdown & màn hình nghiệp vụ' })
  async resolve(
    @ValidatedOrgId() orgId: string,
    @Query('groups') groups?: string,
  ) {
    const groupCodes = groups
      ? groups.split(',').map((g) => g.trim()).filter(Boolean)
      : undefined;
    return this.catalogService.resolveCatalogs(orgId, groupCodes);
  }

  @Get('groups')
  @RequirePermission({
    code: 'master_catalog.view',
    moduleCode: 'master_catalog',
    name: 'Xem danh mục dùng chung',
    action: 'view',
    description: 'Xem các nhóm và chi tiết mục danh mục dùng chung',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID Doanh nghiệp' })
  @ApiOperation({ summary: 'Lấy danh sách các nhóm danh mục dùng chung' })
  async listGroups() {
    return this.catalogService.listGroups();
  }

  @Get('items')
  @RequirePermission({
    code: 'master_catalog.view',
    moduleCode: 'master_catalog',
    name: 'Xem danh mục dùng chung',
    action: 'view',
    description: 'Xem các nhóm và chi tiết mục danh mục dùng chung',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID Doanh nghiệp' })
  @ApiQuery({ name: 'groupCode', required: true })
  @ApiOperation({ summary: 'Lấy danh sách chi tiết các mục trong một nhóm danh mục' })
  async listItems(
    @ValidatedOrgId() orgId: string,
    @Query('groupCode') groupCode: string,
  ) {
    return this.catalogService.listItemsForManagement(groupCode, orgId);
  }

  @Post('items')
  @RequirePermission({
    code: 'master_catalog.create',
    moduleCode: 'master_catalog',
    name: 'Thêm mới mục danh mục dùng chung',
    action: 'create',
    description: 'Thêm mới mục danh mục hoặc nạp dữ liệu danh mục chuẩn còn thiếu',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID Doanh nghiệp' })
  @ApiOperation({ summary: 'Thêm mới một mục vào danh mục của doanh nghiệp' })
  async createItem(
    @ValidatedOrgId() orgId: string,
    @Body() dto: CreateCatalogItemDto,
  ) {
    return this.catalogService.createItem(orgId, dto);
  }

  @Patch('items/:id')
  @RequirePermission({
    code: 'master_catalog.update',
    moduleCode: 'master_catalog',
    name: 'Chỉnh sửa mục danh mục dùng chung',
    action: 'update',
    description: 'Cập nhật hoặc tùy biến mục danh mục trong phạm vi doanh nghiệp',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID Doanh nghiệp' })
  @ApiOperation({ summary: 'Cập nhật mục danh mục (tạo bản ghi tùy biến riêng nếu sửa mục hệ thống)' })
  async updateItem(
    @ValidatedOrgId() orgId: string,
    @Param('id') id: string,
    @Body() dto: UpdateCatalogItemDto,
  ) {
    return this.catalogService.updateItem(orgId, id, dto);
  }

  @Delete('items/:id')
  @RequirePermission({
    code: 'master_catalog.delete',
    moduleCode: 'master_catalog',
    name: 'Xóa hoặc ẩn mục danh mục dùng chung',
    action: 'delete',
    description: 'Xóa hoặc ẩn mục danh mục trong phạm vi doanh nghiệp',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID Doanh nghiệp' })
  @ApiOperation({ summary: 'Xóa hoặc ẩn một mục danh mục trong phạm vi doanh nghiệp' })
  async deleteItem(
    @ValidatedOrgId() orgId: string,
    @Param('id') id: string,
  ) {
    return this.catalogService.deleteOrDisableItem(orgId, id);
  }

  @Post('bootstrap')
  @RequirePermission({
    code: 'master_catalog.create',
    moduleCode: 'master_catalog',
    name: 'Thêm mới mục danh mục dùng chung',
    action: 'create',
    description: 'Thêm mới mục danh mục hoặc nạp dữ liệu danh mục chuẩn còn thiếu',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID Doanh nghiệp' })
  @ApiOperation({ summary: 'Nạp bổ sung các mục danh mục chuẩn còn thiếu từ hệ thống' })
  async bootstrap() {
    return this.catalogService.bootstrapMissingDefaults();
  }
}

@ApiTags('Admin Master Catalog (Quản lý danh mục chuẩn toàn sàn)')
@Controller('admin/catalogs')
@UseGuards(JwtAuthGuard, AdminOnlyGuard)
@ApiBearerAuth()
export class AdminMasterCatalogController {
  constructor(private readonly catalogService: MasterCatalogService) {}

  @Get('groups')
  @ApiOperation({ summary: 'Admin lấy danh sách nhóm danh mục toàn sàn' })
  async listGroups() {
    return this.catalogService.listGroups();
  }

  @Post('groups')
  @ApiOperation({ summary: 'Admin tạo nhóm danh mục mới toàn sàn' })
  async createGroup(@Body() dto: CreateCatalogGroupDto) {
    return this.catalogService.createGroup(dto);
  }

  @Get('items')
  @ApiOperation({ summary: 'Admin lấy danh sách mục GLOBAL theo nhóm' })
  async listItems(@Query('groupCode') groupCode: string) {
    return this.catalogService.listItemsForManagement(groupCode, null);
  }

  @Post('items')
  @ApiOperation({ summary: 'Admin thêm mục danh mục chuẩn GLOBAL' })
  async createGlobalItem(@Body() dto: CreateCatalogItemDto) {
    return this.catalogService.createItem('GLOBAL', dto);
  }

  @Patch('items/:id')
  @ApiOperation({ summary: 'Admin chỉnh sửa mục danh mục GLOBAL' })
  async updateGlobalItem(
    @Param('id') id: string,
    @Body() dto: UpdateCatalogItemDto,
  ) {
    return this.catalogService.updateItem('GLOBAL', id, dto);
  }

  @Delete('items/:id')
  @ApiOperation({ summary: 'Admin xóa hoặc vô hiệu hóa mục GLOBAL' })
  async deleteGlobalItem(@Param('id') id: string) {
    return this.catalogService.deleteOrDisableItem('GLOBAL', id);
  }

  @Post('bootstrap')
  @ApiOperation({ summary: 'Admin nạp bổ sung bộ danh mục chuẩn toàn sàn' })
  async bootstrap() {
    return this.catalogService.bootstrapMissingDefaults();
  }
}
