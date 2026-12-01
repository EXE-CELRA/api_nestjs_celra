import { Injectable, Logger, BadRequestException, Inject, forwardRef } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../database/prisma.service';
import { AIAssistantService } from '../ai-assistant/ai-assistant.service';
import {
  cleanDLPLUrl,
  APPROVED_LEGAL_UPDATES_CONFIG_KEY,
  DEFAULT_LEGAL_UPDATE_OPTIONS,
  parseApprovedLegalUpdates,
  type ApprovedLegalUpdateRecord,
} from '../../common/constants/legal-docs.constant';
import { ApproveLegalUpdateDto } from './dto/admin.dto';
import { AdminConfigStore } from './admin-config.store';

/**
 * Quản trị kho dữ liệu văn bản pháp luật & kết nối cổng Dữ Liệu Pháp Luật (DLPL).
 */
@Injectable()
export class AdminDlplService {
  private readonly logger = new Logger(AdminDlplService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly configStore: AdminConfigStore,
    @Inject(forwardRef(() => AIAssistantService))
    private readonly aiAssistantService: AIAssistantService,
  ) {}

  async getDLPLQuota() {
    const [totalRules, dlplRes] = await Promise.all([
      this.prisma.rule.count(),
      this.aiAssistantService.getDLPLQuota(),
    ]);

    let totalLimit = 1000;
    let remainingCalls = 1000;
    let usedCalls = 0;

    // Phân tích đúng cấu trúc trả về từ API DLPL: dlplRes.data.quota
    const dlplPayload = dlplRes as {
      data?: { quota?: Record<string, number> };
      quota?: Record<string, number>;
    };
    const quotaObj = dlplPayload?.data?.quota || dlplPayload?.quota;
    if (quotaObj) {
      totalLimit = quotaObj.monthly_limit ?? totalLimit;
      usedCalls = quotaObj.monthly_used ?? (quotaObj.used ?? usedCalls);
      remainingCalls = quotaObj.monthly_remaining ?? (quotaObj.remaining ?? (totalLimit - usedCalls));
    }

    const configRecord = await this.prisma.systemConfig.findUnique({
      where: { key: 'DLPL_CONFIG' },
    });
    const parsedConfig = configRecord ? JSON.parse(configRecord.value) : null;
    const customKey = parsedConfig?.apiKey || '';

    return {
      success: true,
      provider: 'Dữ Liệu Pháp Luật (dulieuphapluat.vn)',
      apiUrl: parsedConfig?.apiUrl || this.config.get<string>('DLPL_API_URL', 'https://api.dulieuphapluat.vn/v1'),
      customApiKey: customKey ? `${customKey.slice(0, 8)}...${customKey.slice(-4)}` : '',
      hasCustomKey: Boolean(customKey),
      totalMonthlyLimit: totalLimit,
      remainingCalls,
      usedCalls,
      usagePercent: Math.round((usedCalls / totalLimit) * 100),
      totalRulesInDb: totalRules,
      lastSyncAt: this.configStore.getConfig().lastSyncAt,
      nextScheduledSync: 'Chu kỳ tự động 15 ngày/lần (Ngày 1 & Ngày 15 hàng tháng)',
    };
  }

  async getDLPLDocumentsPaginated(page: number, limit: number, _query = 'thuế thu nhập doanh nghiệp') {
    const skip = (page - 1) * limit;

    // ĐỌC TRỰC TIẾP TỪ DATABASE POSTGRESQL (Bảng van_ban_phap_luat)
    const [totalInDb, docsInDb, approvedConfig] = await Promise.all([
      this.prisma.legalDocument.count({ where: { category: 'TAX_CIT' } }),
      this.prisma.legalDocument.findMany({
        where: { category: 'TAX_CIT' },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.systemConfig.findUnique({
        where: { key: APPROVED_LEGAL_UPDATES_CONFIG_KEY },
      }),
    ]);

    const approvedList = parseApprovedLegalUpdates(approvedConfig?.value);
    const approvedByCode = new Map(
      approvedList.filter((item) => item.isActive !== false).map((item) => [item.sourceCode, item]),
    );

    if (docsInDb.length > 0) {
      return {
        data: docsInDb.map((d) => {
          const approved = approvedByCode.get(d.code);
          return {
            id: d.id,
            code: d.code,
            name: d.name,
            category: d.category,
            issuedBy: d.issuedBy || 'Cơ quan nhà nước',
            status: d.status,
            effectiveDate: d.effectiveDate || 'Đang áp dụng',
            sourceUrl: cleanDLPLUrl(d.sourceUrl),
            isApproved: Boolean(approved),
            approvedUpdateId: approved?.id || null,
            approvedAt: approved?.approvedAt || null,
          };
        }),
        total: totalInDb,
        page,
        limit,
        hasMore: skip + docsInDb.length < totalInDb,
      };
    }

    return { data: [], total: 0, page, limit };
  }

  async triggerInstantSync(categories?: string[]) {
    this.logger.log(
      `[ADMIN ACTION] Kích hoạt đồng bộ tức thời từ API Dữ Liệu Pháp Luật (Danh mục: ${categories?.join(', ') || 'Tất cả'})...`,
    );
    const syncResult = await this.aiAssistantService.syncLegalRulesFromExternalApi(categories);

    const platformConfig = this.configStore.getConfig();
    platformConfig.lastSyncAt = new Date().toISOString();
    this.configStore.save();

    return {
      success: true,
      message: `Đã kích hoạt và hoàn tất đồng bộ thành công cho các danh mục: ${categories?.join(', ') || 'Tất cả'}!`,
      details: syncResult,
      syncedAt: platformConfig.lastSyncAt,
    };
  }

  async updateDLPLConfig(apiKey: string, apiUrl?: string) {
    const targetKey = apiKey.trim();
    const targetUrl = (apiUrl || this.config.get<string>('DLPL_API_URL', 'https://api.dulieuphapluat.vn/v1')).trim();

    if (!targetKey) {
      throw new BadRequestException('API Key không được để trống.');
    }

    // BƯỚC BẮT BUỘC: Gửi request test trực tiếp lên DLPL để xác minh key hợp lệ
    let testData: {
      data?: { quota?: Record<string, number> };
      quota?: Record<string, number>;
    } | null = null;
    try {
      const testRes = await fetch(`${targetUrl.replace(/\/+$/, '')}/me`, {
        headers: { Authorization: `Bearer ${targetKey}` },
      });

      if (!testRes.ok) {
        const errBody = await testRes.text();
        throw new BadRequestException(
          `Kết nối thất bại (Mã lỗi ${testRes.status}): API Key không hợp lệ hoặc đã hết hạn trên Cổng Dữ Liệu Pháp Luật! Chi tiết: ${errBody.slice(0, 100)}`,
        );
      }

      testData = await testRes.json();
    } catch (err: unknown) {
      if (err instanceof BadRequestException) throw err;
      const msg = err instanceof Error ? err.message : 'Lỗi mạng';
      throw new BadRequestException(`Không thể kết nối đến máy chủ Dữ Liệu Pháp Luật: ${msg}`);
    }

    // Lưu trực tiếp vào Database PostgreSQL (Bảng cau_hinh_he_thong)
    await this.prisma.systemConfig.upsert({
      where: { key: 'DLPL_CONFIG' },
      update: {
        value: JSON.stringify({ apiKey: targetKey, apiUrl: targetUrl }),
      },
      create: {
        key: 'DLPL_CONFIG',
        value: JSON.stringify({ apiKey: targetKey, apiUrl: targetUrl }),
        note: 'API Key Cổng Dữ Liệu Pháp Luật do Admin cấu hình qua Web UI',
      },
    });

    const quota = testData?.data?.quota || testData?.quota;
    const remaining = quota?.monthly_remaining ?? 1000;
    const limit = quota?.monthly_limit ?? 1000;
    const used = quota?.monthly_used ?? 0;

    this.logger.log(
      `[DLPL CONFIG] ✅ Đã xác minh và kết nối thành công API Key DLPL! Còn lại: ${remaining}/${limit} lượt.`,
    );
    return {
      success: true,
      message: `Xác thực thành công! Key hợp lệ, còn lại ${remaining.toLocaleString('vi-VN')} / ${limit.toLocaleString('vi-VN')} lượt gọi trong tháng.`,
      quota: {
        remainingCalls: remaining,
        usedCalls: used,
        totalMonthlyLimit: limit,
      },
    };
  }

  async deleteDLPLConfig() {
    await this.prisma.systemConfig.deleteMany({
      where: { key: 'DLPL_CONFIG' },
    });
    return {
      success: true,
      message: 'Đã xóa API Key Dữ Liệu Pháp Luật tùy chỉnh trong Database, quay về cấu hình .env mặc định',
    };
  }

  async getEffectiveDLPLKeyAsync(): Promise<{ apiKey: string; apiUrl: string }> {
    try {
      const rec = await this.prisma.systemConfig.findUnique({ where: { key: 'DLPL_CONFIG' } });
      if (rec && rec.value) {
        const parsed = JSON.parse(rec.value);
        if (parsed.apiKey) {
          return {
            apiKey: parsed.apiKey.trim(),
            apiUrl: parsed.apiUrl || this.config.get<string>('DLPL_API_URL', 'https://api.dulieuphapluat.vn/v1'),
          };
        }
      }
    } catch {
      // ignore
    }
    return {
      apiKey: '',
      apiUrl: 'https://api.dulieuphapluat.vn/v1',
    };
  }

  /**
   * Lấy danh sách thông báo cập nhật luật đã được Admin phê duyệt & phát hành lên Dashboard doanh nghiệp
   */
  async getApprovedLegalUpdates() {
    const [approvedConfig, acks] = await Promise.all([
      this.prisma.systemConfig.findUnique({
        where: { key: APPROVED_LEGAL_UPDATES_CONFIG_KEY },
      }),
      this.prisma.orgLegalUpdateAck.findMany({
        select: { sourceCode: true, sourceVersion: true, status: true },
      }),
    ]);

    const items = parseApprovedLegalUpdates(approvedConfig?.value)
      .filter((item) => item.isActive !== false)
      .sort((a, b) => new Date(b.approvedAt).getTime() - new Date(a.approvedAt).getTime())
      .map((item) => {
        const matchedAcks = acks.filter(
          (a) => a.sourceCode === item.sourceCode && a.sourceVersion === item.sourceVersion,
        );
        return {
          ...item,
          confirmedCount: matchedAcks.filter((a) => a.status === 'CONFIRMED').length,
          dismissedCount: matchedAcks.filter((a) => a.status === 'DISMISSED').length,
        };
      });

    return {
      items,
      total: items.length,
    };
  }

  /**
   * Admin phê duyệt & phát hành một bản cập nhật luật mới ra Dashboard các doanh nghiệp
   */
  async approveLegalUpdate(dto: ApproveLegalUpdateDto, approvedBy?: string) {
    const sourceCode = dto.sourceCode.trim();
    const title = dto.title.trim();
    if (!sourceCode || !title) {
      throw new BadRequestException('Mã văn bản/quy tắc và tiêu đề không được để trống.');
    }

    const existingConfig = await this.prisma.systemConfig.findUnique({
      where: { key: APPROVED_LEGAL_UPDATES_CONFIG_KEY },
    });
    const currentList = parseApprovedLegalUpdates(existingConfig?.value);

    const nowIso = new Date().toISOString();
    const sourceVersion = dto.sourceVersion?.trim() || nowIso;
    const newRecord: ApprovedLegalUpdateRecord = {
      id: `approved_${dto.sourceType.toLowerCase()}_${sourceCode.replace(/[^a-zA-Z0-9_-]/g, '_')}_${Date.now()}`,
      sourceType: dto.sourceType,
      sourceCode,
      sourceVersion,
      title,
      legalReference: dto.legalReference?.trim() || `${sourceCode} — ${title}`,
      issuedBy: dto.issuedBy?.trim() || 'Cổng Dữ Liệu Pháp Luật',
      effectiveDate: dto.effectiveDate?.trim() || 'Đang có hiệu lực',
      sourceUrl: dto.sourceUrl?.trim() ? cleanDLPLUrl(dto.sourceUrl.trim()) : undefined,
      question:
        dto.question?.trim() ||
        `Doanh nghiệp đã rà soát và áp dụng các yêu cầu của "${sourceCode} — ${title}" vào hồ sơ tuân thủ kỳ hiện tại chưa?`,
      options:
        Array.isArray(dto.options) && dto.options.length > 0
          ? dto.options.map((o) => o.trim()).filter(Boolean)
          : DEFAULT_LEGAL_UPDATE_OPTIONS,
      approvedAt: nowIso,
      approvedBy: approvedBy || 'Quản trị viên CELRA',
      isActive: true,
    };

    // Loại bỏ bản cũ cùng sourceCode để tránh phát hành trùng lặp
    const nextList = [
      newRecord,
      ...currentList.filter((item) => item.sourceCode !== sourceCode),
    ];

    await this.prisma.systemConfig.upsert({
      where: { key: APPROVED_LEGAL_UPDATES_CONFIG_KEY },
      update: { value: JSON.stringify(nextList) },
      create: {
        key: APPROVED_LEGAL_UPDATES_CONFIG_KEY,
        value: JSON.stringify(nextList),
        note: 'Danh sách thông báo cập nhật pháp luật mới đã được Admin phê duyệt phát hành ra Dashboard doanh nghiệp',
      },
    });

    this.logger.log(
      `[LEGAL BROADCAST] Admin (${newRecord.approvedBy}) đã phê duyệt & phát hành cập nhật luật: ${sourceCode}`,
    );

    return {
      success: true,
      item: newRecord,
      totalApproved: nextList.length,
      message: `Đã phê duyệt và phát hành thông báo cập nhật "${sourceCode}" tới Dashboard các doanh nghiệp!`,
    };
  }

  /**
   * Admin thu hồi (ẩn) một thông báo cập nhật pháp luật đã phát hành
   */
  async revokeApprovedLegalUpdate(idOrCode: string) {
    const existingConfig = await this.prisma.systemConfig.findUnique({
      where: { key: APPROVED_LEGAL_UPDATES_CONFIG_KEY },
    });
    const currentList = parseApprovedLegalUpdates(existingConfig?.value);
    const nextList = currentList.filter(
      (item) => item.id !== idOrCode && item.sourceCode !== idOrCode,
    );

    await this.prisma.systemConfig.upsert({
      where: { key: APPROVED_LEGAL_UPDATES_CONFIG_KEY },
      update: { value: JSON.stringify(nextList) },
      create: {
        key: APPROVED_LEGAL_UPDATES_CONFIG_KEY,
        value: JSON.stringify(nextList),
        note: 'Danh sách thông báo cập nhật pháp luật mới đã được Admin phê duyệt phát hành ra Dashboard doanh nghiệp',
      },
    });

    return {
      success: true,
      totalApproved: nextList.length,
      message: 'Đã thu hồi thông báo cập nhật pháp luật khỏi Dashboard doanh nghiệp.',
    };
  }
}
