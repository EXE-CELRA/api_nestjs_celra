import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Body,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { AdminService } from './admin.service';
import {
  UpdateEnterpriseStatusDto,
  AdjustCreditDto,
  UpdatePlatformSettingsDto,
  UpdatePackageDto,
  TestAIKeyDto,
  UpdateAIConfigDto,
  SyncDLPLCategoryDto,
  UpdateDLPLConfigDto,
  ApproveLegalUpdateDto,
} from './dto/admin.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { AdminOnlyGuard } from '../../common/guards/admin-only.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';

@ApiTags('Admin Portal (Super Administrator Only)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, AdminOnlyGuard)
@Controller('admin')
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  // 1. DASHBOARD OVERVIEW
  @Get('stats')
  @ApiOperation({ summary: 'Lấy các chỉ số KPI tổng quan toàn nền tảng' })
  async getDashboardStats() {
    return this.adminService.getDashboardStats();
  }

  // 2. DOANH NGHIỆP
  @Get('enterprises')
  @ApiOperation({ summary: 'Danh sách doanh nghiệp toàn sàn (có lọc & tìm kiếm)' })
  async getEnterprises(
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Query('industry') industry?: string,
  ) {
    return this.adminService.getEnterprises({ search, status, industry });
  }

  @Patch('enterprises/:id/status')
  @ApiOperation({ summary: 'Khóa / Mở khóa trạng thái hoạt động của doanh nghiệp' })
  async updateEnterpriseStatus(
    @Param('id') orgId: string,
    @Body() dto: UpdateEnterpriseStatusDto,
  ) {
    return this.adminService.updateEnterpriseStatus(orgId, dto);
  }

  // 3. KHO LUẬT DLPL & QUOTA AI
  @Get('dlpl/quota')
  @ApiOperation({ summary: 'Lấy hạn mức API Quota Dữ Liệu Pháp Luật (dulieuphapluat.vn)' })
  async getDLPLQuota() {
    return this.adminService.getDLPLQuota();
  }

  @Get('dlpl/documents')
  @ApiOperation({ summary: 'Lấy danh sách văn bản pháp luật từ DLPL theo phân trang Server-side' })
  async getDLPLDocuments(
    @Query('page') page = '1',
    @Query('limit') limit = '10',
    @Query('query') query = 'thuế thu nhập doanh nghiệp',
  ) {
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(20, Math.max(1, parseInt(limit, 10) || 10));
    const res = await this.adminService.getDLPLDocumentsPaginated(pageNum, limitNum, query);
    return {
      items: res.data,
      total: res.total,
      page: res.page,
      limit: res.limit,
      hasMore: res.hasMore,
    };
  }

  @Post('dlpl/sync-now')
  @ApiOperation({ summary: 'Kích hoạt đồng bộ luật mới tức thì từ DLPL (Không cần chờ 15 ngày)' })
  async triggerInstantSync(@Body() dto?: SyncDLPLCategoryDto) {
    return this.adminService.triggerInstantSync(dto?.categories);
  }

  @Post('dlpl/config')
  @ApiOperation({ summary: 'Cập nhật API Key Dữ Liệu Pháp Luật tùy chỉnh trực tiếp qua Admin UI' })
  async updateDLPLConfig(@Body() dto: UpdateDLPLConfigDto) {
    return this.adminService.updateDLPLConfig(dto.apiKey, dto.apiUrl);
  }

  @Delete('dlpl/config')
  @ApiOperation({ summary: 'Xóa API Key Dữ Liệu Pháp Luật tùy chỉnh' })
  async deleteDLPLConfig() {
    return this.adminService.deleteDLPLConfig();
  }

  @Get('dlpl/approved-updates')
  @ApiOperation({ summary: 'Lấy danh sách thông báo cập nhật luật đã được Admin phê duyệt phát hành' })
  async getApprovedLegalUpdates() {
    return this.adminService.getApprovedLegalUpdates();
  }

  @Post('dlpl/approve-update')
  @ApiOperation({ summary: 'Admin phê duyệt và phát hành thông báo cập nhật pháp luật ra Dashboard doanh nghiệp' })
  async approveLegalUpdate(
    @Body() dto: ApproveLegalUpdateDto,
    @CurrentUser('name') adminName?: string,
  ) {
    return this.adminService.approveLegalUpdate(dto, adminName);
  }

  @Delete('dlpl/approved-updates/:id')
  @ApiOperation({ summary: 'Admin thu hồi thông báo cập nhật pháp luật khỏi Dashboard doanh nghiệp' })
  async revokeApprovedLegalUpdate(@Param('id') id: string) {
    return this.adminService.revokeApprovedLegalUpdate(id);
  }

  @Get('ai/status')
  @ApiOperation({ summary: 'Giám sát sức khỏe & thống kê sử dụng AI Copilot (OpenCode Go / Gemini)' })
  async getAIServiceStatus() {
    return this.adminService.getAIServiceStatus();
  }

  @Get('ai/analytics')
  @ApiOperation({ summary: 'Lấy dữ liệu thống kê biểu đồ theo tháng và phân bổ theo từng doanh nghiệp' })
  async getAIAnalytics() {
    return this.adminService.getAIAnalytics();
  }

  @Get('ai/config')
  @ApiOperation({ summary: 'Lấy cấu hình hiện tại của nhà cung cấp AI (Provider, Model, Endpoint)' })
  async getAIConfig() {
    return this.adminService.getActiveAIConfig();
  }

  @Post('ai/test-key')
  @ApiOperation({ summary: 'Kiểm tra kết nối API Key và lấy danh sách Models hỗ trợ' })
  async testAIKey(@Body() dto: TestAIKeyDto) {
    return this.adminService.testAIKeyAndFetchModels(dto);
  }

  @Patch('ai/config')
  @ApiOperation({ summary: 'Cập nhật nhà cung cấp, API Key và Model AI đang sử dụng' })
  async updateAIConfig(@Body() dto: UpdateAIConfigDto) {
    return this.adminService.updateAIConfig(dto);
  }

  @Delete('ai/config')
  @ApiOperation({ summary: 'Ngắt kết nối và xóa toàn bộ API Key AI đã lưu (đưa về trạng thái DISCONNECTED)' })
  async resetAIConfig() {
    return this.adminService.resetAIKeyConfig();
  }

  // 4. TÀI CHÍNH & SỔ CÁI
  @Get('finance/overview')
  @ApiOperation({ summary: 'Tổng quan dòng tiền, doanh thu & các gói nạp' })
  async getFinanceOverview() {
    return this.adminService.getFinanceOverview();
  }

  @Post('finance/adjust-credit')
  @ApiOperation({ summary: 'Admin can thiệp cộng Credit đền bù cho doanh nghiệp' })
  async adjustCredit(@Body() dto: AdjustCreditDto) {
    return this.adminService.adjustCredit(dto);
  }

  @Patch('finance/packages')
  @ApiOperation({ summary: 'Cập nhật giá bán và ưu đãi của gói Credit' })
  async updatePackage(@Body() dto: UpdatePackageDto) {
    return this.adminService.updatePackage(dto);
  }

  // 5. BÁO CÁO TUÂN THỦ VĨ MÔ
  @Get('compliance/macro-analytics')
  @ApiOperation({ summary: 'Báo cáo bức tranh tuân thủ pháp lý vĩ mô toàn sàn' })
  async getComplianceMacroAnalytics() {
    return this.adminService.getComplianceMacroAnalytics();
  }

  // 6. CẤU HÌNH HỆ THỐNG
  @Get('settings')
  @ApiOperation({ summary: 'Lấy cấu hình tham số nền tảng' })
  getSettings() {
    return this.adminService.getSettings();
  }

  @Patch('settings')
  @ApiOperation({ summary: 'Cập nhật tham số nền tảng (STK ngân hàng, tỷ giá Credit, chi phí rà soát)' })
  updateSettings(@Body() dto: UpdatePlatformSettingsDto) {
    return this.adminService.updateSettings(dto);
  }
}
