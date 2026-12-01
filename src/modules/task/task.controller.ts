import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiHeader, ApiQuery } from '@nestjs/swagger';
import { TaskService } from './task.service';
import { ComplianceNotificationService } from './compliance-notification.service';
import {
  CreateTaskDto,
  UpdateTaskStatusDto,
  UpdateTaskPriorityDto,
  AddTaskCommentDto,
  SelfCertifyTaskDto,
  CreateCalendarNoteDto,
  UpdateCalendarNoteDto,
} from './dto/task.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { OrganizationMembershipGuard } from '../../common/guards/organization-membership.guard';
import { AdminOnlyGuard } from '../../common/guards/admin-only.guard';
import { CurrentUser, ValidatedOrgId, SkipOrgMembership } from '../../common/decorators/current-user.decorator';
import { TaskStatus, UserRole, WaitingOnRole, StatutoryCycleType } from '@prisma/client';
import { PermissionGuard } from '../organization-role/permission.guard';
import { RequirePermission } from '../organization-role/require-permission.decorator';

@ApiTags('Tasks & Checklists (Quản lý Tác vụ, Quy trình & Nhắc hạn)')
@Controller('tasks')
@UseGuards(JwtAuthGuard, OrganizationMembershipGuard, PermissionGuard)
@ApiBearerAuth()
export class TaskController {
  constructor(
    private readonly taskService: TaskService,
    private readonly notificationService: ComplianceNotificationService,
  ) {}
  @Get('statutory-holidays')
  @SkipOrgMembership()
  @ApiOperation({ summary: 'Lấy danh mục ngày nghỉ lễ Nhà nước chuẩn theo Bộ luật Lao động và Thông báo CP' })
  @ApiQuery({ name: 'year', type: Number, required: false, description: 'Năm cần tra cứu (mặc định năm hiện tại)' })
  async getStatutoryHolidays(@Query('year') year?: string) {
    const y = year ? parseInt(year, 10) : new Date().getFullYear();
    return this.taskService.getStatutoryHolidays(isNaN(y) ? new Date().getFullYear() : y);
  }

  @Post()
  @RequirePermission({
    code: 'task.create',
    moduleCode: 'task',
    name: 'Tạo nhiệm vụ tuân thủ mới',
    action: 'create',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID Doanh nghiệp' })
  @ApiOperation({ summary: 'Tạo tác vụ tuân thủ mới' })
  async create(
    @ValidatedOrgId() orgId: string,
    @Body() dto: CreateTaskDto,
  ) {
    return this.taskService.create(orgId, dto);
  }

  @Get()
  @RequirePermission({
    code: 'task.view',
    moduleCode: 'task',
    name: 'Xem nhiệm vụ, checklist, thông báo & lịch tuân thủ',
    action: 'view',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID Doanh nghiệp' })
  @ApiQuery({ name: 'status', enum: TaskStatus, required: false })
  @ApiQuery({ name: 'assigneeRole', enum: UserRole, required: false })
  @ApiQuery({ name: 'waitingOnRole', enum: WaitingOnRole, required: false })
  @ApiQuery({ name: 'periodCycle', enum: StatutoryCycleType, required: false })
  @ApiQuery({ name: 'checklistId', type: String, required: false })
  @ApiOperation({ summary: 'Lấy danh sách các tác vụ có bộ lọc (Table, Kanban, Đợt Luật Định)' })
  async findAll(
    @ValidatedOrgId() orgId: string,
    @Query('status') status?: TaskStatus,
    @Query('assigneeRole') assigneeRole?: UserRole,
    @Query('waitingOnRole') waitingOnRole?: WaitingOnRole,
    @Query('departmentId') departmentId?: string,
    @Query('periodCycle') periodCycle?: StatutoryCycleType,
    @Query('checklistId') checklistId?: string,
  ) {
    return this.taskService.findAll(orgId, {
      status,
      assigneeRole,
      waitingOnRole,
      departmentId,
      periodCycle,
      checklistId,
    });
  }

  @Get('dashboard-summary')
  @RequirePermission({
    code: 'task.view',
    moduleCode: 'task',
    name: 'Xem nhiệm vụ, checklist, thông báo & lịch tuân thủ',
    action: 'view',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID Doanh nghiệp' })
  @ApiOperation({
    summary: 'Tổng hợp toàn bộ chỉ số Dashboard tuân thủ (Điểm, Tổng nghĩa vụ, Ưu tiên cao/Quá hạn nguy hiểm, Phân bổ biểu đồ)',
  })
  async getDashboardSummary(@ValidatedOrgId() orgId: string) {
    return this.taskService.getDashboardSummary(orgId);
  }

  @Get('checklists')
  @RequirePermission({
    code: 'task.view',
    moduleCode: 'task',
    name: 'Xem nhiệm vụ, checklist, thông báo & lịch tuân thủ',
    action: 'view',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID Doanh nghiệp' })
  @ApiOperation({ summary: 'Lấy danh mục Checklists tuân thủ và tiến độ hoàn thành' })
  async getChecklists(@ValidatedOrgId() orgId: string) {
    return this.taskService.findAllChecklists(orgId);
  }

  @Get('notifications')
  @RequirePermission({
    code: 'task.view',
    moduleCode: 'task',
    name: 'Xem nhiệm vụ, checklist, thông báo & lịch tuân thủ',
    action: 'view',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID Doanh nghiệp' })
  @ApiQuery({ name: 'unreadOnly', type: Boolean, required: false })
  @ApiOperation({ summary: 'Lấy danh sách thông báo nhắc hạn tuân thủ trong ứng dụng' })
  async getNotifications(
    @ValidatedOrgId() orgId: string,
    @CurrentUser('sub') userId: string,
    @Query('unreadOnly') unreadOnly?: boolean,
  ) {
    return this.notificationService.getUserNotifications(orgId, userId, unreadOnly);
  }

  @Patch('notifications/:id/read')
  @RequirePermission({
    code: 'task.update',
    moduleCode: 'task',
    name: 'Thực hiện nhiệm vụ (đổi trạng thái, bình luận, tự xác nhận)',
    action: 'update',
  })
  @ApiOperation({ summary: 'Đánh dấu thông báo nhắc hạn đã đọc' })
  async markNotificationRead(
    @Param('id') notificationId: string,
    @CurrentUser('sub') userId: string,
  ) {
    return this.notificationService.markNotificationRead(notificationId, userId);
  }

  @Post('notifications/read-all')
  @RequirePermission({
    code: 'task.update',
    moduleCode: 'task',
    name: 'Thực hiện nhiệm vụ (đổi trạng thái, bình luận, tự xác nhận)',
    action: 'update',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID Doanh nghiệp' })
  @ApiOperation({ summary: 'Đánh dấu tất cả thông báo nhắc hạn đã đọc' })
  async markAllNotificationsRead(
    @ValidatedOrgId() orgId: string,
    @CurrentUser('sub') userId: string,
  ) {
    return this.notificationService.markAllNotificationsRead(orgId, userId);
  }

  @Post('trigger-reminders')
  @SkipOrgMembership()
  @UseGuards(AdminOnlyGuard)
  @ApiOperation({ summary: 'Thực thi quét nhắc hạn và bù kỳ định kỳ ngay lập tức (Chỉ Super Admin)' })
  async triggerReminders() {
    await this.notificationService.runPeriodicComplianceChecks();
    return { success: true, message: 'Đã hoàn tất tiến trình quét nhắc hạn và tự động sinh kỳ mới.' };
  }

  @Get('calendar-notes')
  @RequirePermission({
    code: 'task.view',
    moduleCode: 'task',
    name: 'Xem nhiệm vụ, checklist, thông báo & lịch tuân thủ',
    action: 'view',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID Doanh nghiệp' })
  @ApiQuery({ name: 'month', required: false, description: 'Lọc theo tháng dạng YYYY-MM' })
  @ApiOperation({ summary: 'Lấy danh sách ghi chú lịch tuân thủ của doanh nghiệp' })
  async getCalendarNotes(
    @ValidatedOrgId() orgId: string,
    @Query('month') month?: string,
  ) {
    return this.taskService.getCalendarNotes(orgId, month);
  }

  @Post('calendar-notes')
  @RequirePermission({
    code: 'task.calendar_manage',
    moduleCode: 'task',
    name: 'Tạo, sửa, xóa ghi chú lịch tuân thủ',
    action: 'manage',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID Doanh nghiệp' })
  @ApiOperation({ summary: 'Tạo ghi chú lịch tuân thủ mới' })
  async createCalendarNote(
    @ValidatedOrgId() orgId: string,
    @CurrentUser('sub') userId: string,
    @CurrentUser('name') userName: string,
    @Body() dto: CreateCalendarNoteDto,
  ) {
    return this.taskService.createCalendarNote(orgId, userId, userName || 'Người dùng', dto);
  }

  @Patch('calendar-notes/:id')
  @RequirePermission({
    code: 'task.calendar_manage',
    moduleCode: 'task',
    name: 'Tạo, sửa, xóa ghi chú lịch tuân thủ',
    action: 'manage',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID Doanh nghiệp' })
  @ApiOperation({ summary: 'Cập nhật ghi chú lịch' })
  async updateCalendarNote(
    @ValidatedOrgId() orgId: string,
    @Param('id') id: string,
    @Body() dto: UpdateCalendarNoteDto,
  ) {
    return this.taskService.updateCalendarNote(id, orgId, dto);
  }

  @Delete('calendar-notes/:id')
  @RequirePermission({
    code: 'task.calendar_manage',
    moduleCode: 'task',
    name: 'Tạo, sửa, xóa ghi chú lịch tuân thủ',
    action: 'manage',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID Doanh nghiệp' })
  @ApiOperation({ summary: 'Xóa ghi chú lịch' })
  async deleteCalendarNote(
    @ValidatedOrgId() orgId: string,
    @Param('id') id: string,
  ) {
    return this.taskService.deleteCalendarNote(id, orgId);
  }

  @Get(':id')
  @RequirePermission({
    code: 'task.view',
    moduleCode: 'task',
    name: 'Xem nhiệm vụ, checklist, thông báo & lịch tuân thủ',
    action: 'view',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID Doanh nghiệp' })
  @ApiOperation({ summary: 'Lấy chi tiết tác vụ (Bằng chứng, Bình luận, Timeline)' })
  async findOne(
    @Param('id') id: string,
    @ValidatedOrgId() orgId: string,
  ) {
    return this.taskService.findOne(id, orgId);
  }

  @Patch(':id/status')
  @RequirePermission({
    code: 'task.update',
    moduleCode: 'task',
    name: 'Thực hiện nhiệm vụ (đổi trạng thái, bình luận, tự xác nhận)',
    action: 'update',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID Doanh nghiệp' })
  @ApiOperation({ summary: 'Cập nhật trạng thái tác vụ & Ai đang chờ ai' })
  async updateStatus(
    @Param('id') id: string,
    @CurrentUser('sub') userId: string,
    @Body() dto: UpdateTaskStatusDto,
    @ValidatedOrgId() orgId: string,
  ) {
    return this.taskService.updateStatus(id, userId, dto, orgId);
  }

  @Patch(':id/priority')
  @RequirePermission({
    code: 'task.update',
    moduleCode: 'task',
    name: 'Thực hiện nhiệm vụ (đổi trạng thái, bình luận, tự xác nhận)',
    action: 'update',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID Doanh nghiệp' })
  @ApiOperation({ summary: 'Chủ DN tùy biến mức độ ưu tiên vận hành (Tách bạch rủi ro luật định)' })
  async updatePriority(
    @Param('id') id: string,
    @CurrentUser('sub') userId: string,
    @Body() dto: UpdateTaskPriorityDto,
    @ValidatedOrgId() orgId: string,
  ) {
    return this.taskService.updatePriority(id, userId, dto, orgId);
  }

  @Post(':id/comments')
  @RequirePermission({
    code: 'task.update',
    moduleCode: 'task',
    name: 'Thực hiện nhiệm vụ (đổi trạng thái, bình luận, tự xác nhận)',
    action: 'update',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID Doanh nghiệp' })
  @ApiOperation({ summary: 'Thêm bình luận trao đổi vào tác vụ' })
  async addComment(
    @Param('id') id: string,
    @CurrentUser('sub') userId: string,
    @Body() dto: AddTaskCommentDto,
    @ValidatedOrgId() orgId: string,
  ) {
    return this.taskService.addComment(id, userId, dto, orgId);
  }

  @Post(':id/self-certify')
  @RequirePermission({
    code: 'task.update',
    moduleCode: 'task',
    name: 'Thực hiện nhiệm vụ (đổi trạng thái, bình luận, tự xác nhận)',
    action: 'update',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID Doanh nghiệp' })
  @ApiOperation({ summary: 'Xác nhận tự chịu trách nhiệm (Không tải bằng chứng)' })
  async selfCertify(
    @Param('id') id: string,
    @CurrentUser('sub') userId: string,
    @Body() dto: SelfCertifyTaskDto,
    @ValidatedOrgId() orgId: string,
  ) {
    return this.taskService.selfCertify(id, userId, dto, orgId);
  }
}
