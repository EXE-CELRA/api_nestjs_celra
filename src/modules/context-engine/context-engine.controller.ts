import {
  Controller,
  Get,
  Post,
  Patch,
  Body,
  Param,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiHeader } from '@nestjs/swagger';
import { ContextEngineService } from './context-engine.service';
import { ComplianceFlowService } from './compliance-flow.service';
import { CreateContextFactDto, UpdateContextFactDto, GenerateChecklistFromFactDto, AcknowledgeLegalUpdateDto } from './dto/context-fact.dto';
import { BatchAuditContextDto, ConfirmChecklistsDto } from './dto/compliance-flow.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { OrganizationMembershipGuard } from '../../common/guards/organization-membership.guard';
import { CurrentUser, ValidatedOrgId } from '../../common/decorators/current-user.decorator';
import { PermissionGuard } from '../organization-role/permission.guard';
import { RequirePermission } from '../organization-role/require-permission.decorator';

@ApiTags('Context Engine (9 Nhóm Dữ kiện Bối cảnh & Rà soát Pháp luật)')
@Controller('context-facts')
@UseGuards(JwtAuthGuard, OrganizationMembershipGuard, PermissionGuard)
@ApiBearerAuth()
export class ContextEngineController {
  constructor(
    private readonly contextService: ContextEngineService,
    private readonly complianceFlowService: ComplianceFlowService,
  ) {}

  @Post()
  @RequirePermission({
    code: 'context_engine.update',
    moduleCode: 'context_engine',
    name: 'Cập nhật & xác nhận dữ kiện bối cảnh',
    action: 'update',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID Doanh nghiệp' })
  @ApiOperation({ summary: 'Tạo dữ kiện bối cảnh mới' })
  async create(
    @ValidatedOrgId() orgId: string,
    @CurrentUser('sub') userId: string,
    @Body() dto: CreateContextFactDto,
  ) {
    return this.contextService.create(orgId, userId, dto);
  }

  @Get()
  @RequirePermission({
    code: 'context_engine.view',
    moduleCode: 'context_engine',
    name: 'Xem hồ sơ & ma trận bối cảnh doanh nghiệp',
    action: 'view',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID Doanh nghiệp' })
  @ApiOperation({ summary: 'Lấy toàn bộ ma trận dữ kiện 9 nhóm bối cảnh của Doanh nghiệp' })
  async findAll(
    @ValidatedOrgId() orgId: string,
    @CurrentUser('sub') userId: string,
  ) {
    return this.contextService.findAll(orgId, userId);
  }

  @Post('batch-audit')
  @RequirePermission({
    code: 'context_engine.audit',
    moduleCode: 'context_engine',
    name: 'Chạy rà soát tuân thủ & sinh checklist',
    action: 'manage',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID Doanh nghiệp' })
  @ApiOperation({ summary: 'Rà soát tuân thủ toàn diện theo ma trận bối cảnh (Tích hợp Cache Fingerprint 0 token/0 phí)' })
  async batchAudit(
    @ValidatedOrgId() orgId: string,
    @CurrentUser('sub') userId: string,
    @Body() dto: BatchAuditContextDto,
  ) {
    return this.complianceFlowService.runAudit(orgId, userId, dto);
  }

  @Post('confirm-checklists')
  @RequirePermission({
    code: 'context_engine.audit',
    moduleCode: 'context_engine',
    name: 'Chạy rà soát tuân thủ & sinh checklist',
    action: 'manage',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID Doanh nghiệp' })
  @ApiOperation({ summary: 'Xác nhận tạo Checklist và Tác vụ chính thức (Chống trùng lặp tuyệt đối)' })
  async confirmChecklists(
    @ValidatedOrgId() orgId: string,
    @CurrentUser('sub') userId: string,
    @Body() dto: ConfirmChecklistsDto,
  ) {
    return this.complianceFlowService.confirmChecklists(orgId, userId, dto);
  }

  @Get('legal-updates/pending')
  @RequirePermission({
    code: 'context_engine.view',
    moduleCode: 'context_engine',
    name: 'Xem hồ sơ & ma trận bối cảnh doanh nghiệp',
    action: 'view',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID Doanh nghiệp' })
  @ApiOperation({ summary: 'Lấy danh sách văn bản/quy định pháp luật mới cập nhật chờ doanh nghiệp xác nhận' })
  async getPendingLegalUpdates(@ValidatedOrgId() orgId: string) {
    return this.contextService.getPendingLegalUpdates(orgId);
  }

  @Post('legal-updates/acknowledge')
  @RequirePermission({
    code: 'context_engine.update',
    moduleCode: 'context_engine',
    name: 'Cập nhật & xác nhận dữ kiện bối cảnh',
    action: 'update',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID Doanh nghiệp' })
  @ApiOperation({ summary: 'Lưu xác nhận hoặc tạm hoãn cập nhật pháp luật mới vào DB' })
  async acknowledgeLegalUpdate(
    @ValidatedOrgId() orgId: string,
    @CurrentUser('sub') userId: string,
    @Body() dto: AcknowledgeLegalUpdateDto,
  ) {
    return this.contextService.acknowledgeLegalUpdate(orgId, userId, dto);
  }

  @Get(':id')
  @RequirePermission({
    code: 'context_engine.view',
    moduleCode: 'context_engine',
    name: 'Xem hồ sơ & ma trận bối cảnh doanh nghiệp',
    action: 'view',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID Doanh nghiệp' })
  @ApiOperation({ summary: 'Lấy chi tiết dữ kiện kèm toàn bộ lịch sử thay đổi' })
  async findOne(
    @Param('id') id: string,
    @ValidatedOrgId() orgId: string,
  ) {
    return this.contextService.findOne(id, orgId);
  }

  @Patch(':id')
  @RequirePermission({
    code: 'context_engine.update',
    moduleCode: 'context_engine',
    name: 'Cập nhật & xác nhận dữ kiện bối cảnh',
    action: 'update',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID Doanh nghiệp' })
  @ApiOperation({ summary: 'Cập nhật giá trị dữ kiện (tự động ghi log lịch sử thay đổi)' })
  async update(
    @Param('id') id: string,
    @CurrentUser('sub') userId: string,
    @Body() dto: UpdateContextFactDto,
    @ValidatedOrgId() orgId: string,
  ) {
    return this.contextService.update(id, userId, dto, orgId);
  }

  @Post(':id/confirm')
  @RequirePermission({
    code: 'context_engine.update',
    moduleCode: 'context_engine',
    name: 'Cập nhật & xác nhận dữ kiện bối cảnh',
    action: 'update',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID Doanh nghiệp' })
  @ApiOperation({ summary: 'Xác nhận đối soát dữ kiện (Confirmed)' })
  async confirm(
    @Param('id') id: string,
    @CurrentUser('sub') userId: string,
    @ValidatedOrgId() orgId: string,
  ) {
    return this.contextService.confirm(id, userId, orgId);
  }

  @Post(':id/compliance-audit')
  @RequirePermission({
    code: 'context_engine.audit',
    moduleCode: 'context_engine',
    name: 'Chạy rà soát tuân thủ & sinh checklist',
    action: 'manage',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID Doanh nghiệp' })
  @ApiOperation({ summary: 'Rà soát tuân thủ đơn lẻ thẻ bối cảnh' })
  async auditCompliance(
    @ValidatedOrgId() orgId: string,
    @Param('id') factId: string,
    @CurrentUser('sub') userId: string,
  ) {
    return this.contextService.auditCompliance(orgId, factId, userId);
  }

  @Post(':id/generate-checklists')
  @RequirePermission({
    code: 'context_engine.audit',
    moduleCode: 'context_engine',
    name: 'Chạy rà soát tuân thủ & sinh checklist',
    action: 'manage',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID Doanh nghiệp' })
  @ApiOperation({ summary: 'Tạo Checklist & Tasks chính thức sau khi rà soát tuân thủ' })
  async generateChecklists(
    @ValidatedOrgId() orgId: string,
    @Param('id') factId: string,
    @CurrentUser('sub') userId: string,
    @Body() dto: GenerateChecklistFromFactDto,
  ) {
    return this.contextService.generateChecklists(orgId, factId, userId, dto);
  }
}
