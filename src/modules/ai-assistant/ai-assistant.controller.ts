import {
  Controller,
  Post,
  Get,
  Put,
  Delete,
  Param,
  Body,
  UseGuards,
  Headers,
  Req,
  UseInterceptors,
  UploadedFile,
} from '@nestjs/common';
import type { Request } from 'express';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiHeader, ApiParam, ApiConsumes } from '@nestjs/swagger';
import { AIAssistantService } from './ai-assistant.service';
import {
  AIChatMessageDto,
  AcceptProposalDto,
  UpdateLegalRuleDto,
  CreateConversationDto,
  UpdateConversationTitleDto,
} from './dto/ai-chat.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { OrganizationMembershipGuard } from '../../common/guards/organization-membership.guard';
import { AdminOnlyGuard } from '../../common/guards/admin-only.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { PermissionGuard } from '../organization-role/permission.guard';
import { RequirePermission } from '../organization-role/require-permission.decorator';

interface AuthenticatedOrgRequest extends Request {
  validatedOrgId?: string;
}
@ApiTags('AI Compliance Assistant (Trợ lý AI Tuân thủ OpenCode)')
@Controller('ai-assistant')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class AIAssistantController {
  constructor(private readonly aiService: AIAssistantService) {}

  @Post('upload-file')
  @UseGuards(OrganizationMembershipGuard, PermissionGuard)
  @RequirePermission({
    code: 'ai_assistant.chat',
    moduleCode: 'ai_assistant',
    name: 'Sử dụng Trợ lý AI Thuế & quản lý hội thoại',
    action: 'manage',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID Doanh nghiệp' })
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Tải lên tệp tài liệu trong khung chat AI để đọc, trích xuất và hỏi đáp' })
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 25 * 1024 * 1024 },
    }),
  )
  async uploadChatFile(
    @Req() req: AuthenticatedOrgRequest,
    @Headers('x-organization-id') orgId: string,
    @CurrentUser('sub') userId: string,
    @UploadedFile() file: Express.Multer.File,
    @Body('conversationId') conversationId?: string,
  ) {
    const targetOrgId = req.validatedOrgId || orgId;
    return this.aiService.uploadChatFile(targetOrgId, userId, file, conversationId);
  }

  @Post('chat')
  @UseGuards(OrganizationMembershipGuard, PermissionGuard)
  @RequirePermission({
    code: 'ai_assistant.chat',
    moduleCode: 'ai_assistant',
    name: 'Sử dụng Trợ lý AI Thuế & quản lý hội thoại',
    action: 'manage',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID Doanh nghiệp' })
  @ApiOperation({ summary: 'Gửi câu hỏi tuân thủ đến Trợ lý AI (kèm nạp bối cảnh Context Facts và tự động lưu Database)' })
  async chat(
    @Req() req: AuthenticatedOrgRequest,
    @Headers('x-organization-id') orgId: string,
    @CurrentUser('sub') userId: string,
    @Body() dto: AIChatMessageDto,
  ) {
    const targetOrgId = req.validatedOrgId || orgId;
    return this.aiService.chat(targetOrgId, userId, dto);
  }

  @Get('conversations')
  @UseGuards(OrganizationMembershipGuard, PermissionGuard)
  @RequirePermission({
    code: 'ai_assistant.chat',
    moduleCode: 'ai_assistant',
    name: 'Sử dụng Trợ lý AI Thuế & quản lý hội thoại',
    action: 'manage',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID Doanh nghiệp' })
  @ApiOperation({ summary: 'Lấy danh sách các cuộc trò chuyện đã lưu của người dùng theo doanh nghiệp' })
  async getConversations(
    @Req() req: AuthenticatedOrgRequest,
    @Headers('x-organization-id') orgId: string,
    @CurrentUser('sub') userId: string,
  ) {
    const targetOrgId = req.validatedOrgId || orgId;
    return this.aiService.getConversations(targetOrgId, userId);
  }

  @Post('conversations')
  @UseGuards(OrganizationMembershipGuard, PermissionGuard)
  @RequirePermission({
    code: 'ai_assistant.chat',
    moduleCode: 'ai_assistant',
    name: 'Sử dụng Trợ lý AI Thuế & quản lý hội thoại',
    action: 'manage',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID Doanh nghiệp' })
  @ApiOperation({ summary: 'Tạo một phiên trò chuyện mới trong Database' })
  async createConversation(
    @Req() req: AuthenticatedOrgRequest,
    @Headers('x-organization-id') orgId: string,
    @CurrentUser('sub') userId: string,
    @Body() dto: CreateConversationDto,
  ) {
    const targetOrgId = req.validatedOrgId || orgId;
    return this.aiService.createConversation(targetOrgId, userId, dto?.title);
  }

  @Get('conversations/:id')
  @UseGuards(OrganizationMembershipGuard, PermissionGuard)
  @RequirePermission({
    code: 'ai_assistant.chat',
    moduleCode: 'ai_assistant',
    name: 'Sử dụng Trợ lý AI Thuế & quản lý hội thoại',
    action: 'manage',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID Doanh nghiệp' })
  @ApiOperation({ summary: 'Lấy chi tiết một cuộc trò chuyện và toàn bộ tin nhắn đã lưu' })
  async getConversationDetail(
    @Req() req: AuthenticatedOrgRequest,
    @Headers('x-organization-id') orgId: string,
    @CurrentUser('sub') userId: string,
    @Param('id') conversationId: string,
  ) {
    const targetOrgId = req.validatedOrgId || orgId;
    return this.aiService.getConversationDetail(targetOrgId, userId, conversationId);
  }

  @Put('conversations/:id/title')
  @UseGuards(OrganizationMembershipGuard, PermissionGuard)
  @RequirePermission({
    code: 'ai_assistant.chat',
    moduleCode: 'ai_assistant',
    name: 'Sử dụng Trợ lý AI Thuế & quản lý hội thoại',
    action: 'manage',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID Doanh nghiệp' })
  @ApiOperation({ summary: 'Đổi tiêu đề một cuộc trò chuyện' })
  async updateConversationTitle(
    @Req() req: AuthenticatedOrgRequest,
    @Headers('x-organization-id') orgId: string,
    @CurrentUser('sub') userId: string,
    @Param('id') conversationId: string,
    @Body() dto: UpdateConversationTitleDto,
  ) {
    const targetOrgId = req.validatedOrgId || orgId;
    return this.aiService.updateConversationTitle(targetOrgId, userId, conversationId, dto.title);
  }

  @Delete('conversations/:id')
  @UseGuards(OrganizationMembershipGuard, PermissionGuard)
  @RequirePermission({
    code: 'ai_assistant.chat',
    moduleCode: 'ai_assistant',
    name: 'Sử dụng Trợ lý AI Thuế & quản lý hội thoại',
    action: 'manage',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID Doanh nghiệp' })
  @ApiOperation({ summary: 'Xóa một cuộc trò chuyện và toàn bộ tin nhắn của nó' })
  async deleteConversation(
    @Req() req: AuthenticatedOrgRequest,
    @Headers('x-organization-id') orgId: string,
    @CurrentUser('sub') userId: string,
    @Param('id') conversationId: string,
  ) {
    const targetOrgId = req.validatedOrgId || orgId;
    return this.aiService.deleteConversation(targetOrgId, userId, conversationId);
  }

  @Post('accept-proposal')
  @UseGuards(OrganizationMembershipGuard, PermissionGuard)
  @RequirePermission({
    code: 'ai_assistant.chat',
    moduleCode: 'ai_assistant',
    name: 'Sử dụng Trợ lý AI Thuế & quản lý hội thoại',
    action: 'manage',
  })
  @ApiHeader({ name: 'x-organization-id', description: 'ID Doanh nghiệp' })
  @ApiOperation({ summary: 'Chấp nhận đề xuất của AI để tự động tạo Checklist và Task vào DB' })
  async acceptProposal(
    @Req() req: AuthenticatedOrgRequest,
    @Headers('x-organization-id') orgId: string,
    @CurrentUser('sub') userId: string,
    @Body() dto: AcceptProposalDto,
  ) {
    const targetOrgId = req.validatedOrgId || orgId;
    return this.aiService.acceptProposal(targetOrgId, userId, dto);
  }

  @Public()
  @Get('legal-rules')
  @ApiOperation({ summary: 'Lấy danh sách các Quy định pháp luật cốt lõi đang lưu trong Database' })
  async getLegalRules() {
    return this.aiService.getLegalRules();
  }

  @UseGuards(AdminOnlyGuard)
  @Put('legal-rules/:code')
  @ApiParam({ name: 'code', description: 'Mã quy định pháp luật (ví dụ: RULE-TAX-TNDN-80)' })
  @ApiOperation({ summary: 'Admin cập nhật Nghị định/Thông tư mới hoặc nội dung hướng dẫn cho 1 điều luật' })
  async updateLegalRule(
    @Param('code') code: string,
    @Body() dto: UpdateLegalRuleDto,
  ) {
    return this.aiService.updateLegalRule(code, dto);
  }

  @UseGuards(AdminOnlyGuard)
  @Post('sync-legal-rules')
  @ApiOperation({ summary: 'Kích hoạt đồng bộ cập nhật luật mới và làm mới chu kỳ Cache 30 ngày' })
  async syncLegalRules() {
    return this.aiService.syncLegalRulesFromExternalApi();
  }

  @UseGuards(AdminOnlyGuard)
  @Get('dlpl-quota')
  @ApiOperation({ summary: 'Kiểm tra hạn ngạch và số lượt còn lại của API Dữ Liệu Pháp Luật (0 tốn lượt)' })
  async getDLPLQuota() {
    return this.aiService.getDLPLQuota();
  }
}
