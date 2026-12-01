import {
  Injectable,
  Logger,
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { extname } from 'path';
import { existsSync, mkdirSync, writeFileSync } from 'fs';
import * as crypto from 'crypto';
import { PrismaService } from '../../database/prisma.service';

export interface ChatFileRecord {
  id: string;
  fileName: string;
  originalName: string;
  mimeType: string;
  size: number;
  sizeFormatted: string;
  fileType: 'pdf' | 'docx' | 'doc' | 'xlsx' | 'xls' | 'csv' | 'txt' | 'other';
  extractedText: string;
  structureSummary: string;
  orgId: string;
  userId: string;
  conversationId?: string;
  diskPath?: string;
  uploadedAt: Date;
}

@Injectable()
export class ChatFileService {
  private readonly logger = new Logger(ChatFileService.name);
  private readonly filesStore = new Map<string, ChatFileRecord>();
  private readonly uploadDir = './uploads/chat-files';

  constructor(@Optional() private readonly prisma?: PrismaService) {
    if (!existsSync(this.uploadDir)) {
      mkdirSync(this.uploadDir, { recursive: true });
    }
  }

  /**
   * Tiếp nhận, xác thực, trích xuất cấu trúc và lưu trữ tệp tài liệu trong khung chat.
   */
  async processAndStoreFile(
    orgId: string,
    userId: string,
    file: Express.Multer.File,
    conversationId?: string,
  ): Promise<{
    fileId: string;
    fileName: string;
    fileType: string;
    fileSize: string;
    extractedChars: number;
    summary: string;
  }> {
    if (!file || !file.buffer || file.size === 0) {
      throw new BadRequestException(
        'Tệp tin tải lên bị rỗng (0 bytes) hoặc không có dữ liệu. Vui lòng chọn tệp tin hợp lệ.',
      );
    }

    const MAX_SIZE = 25 * 1024 * 1024; // 25MB
    if (file.size > MAX_SIZE) {
      throw new BadRequestException(
        'Dung lượng tệp tin vượt quá giới hạn 25MB. Vui lòng nén hoặc giảm dung lượng trước khi tải lên.',
      );
    }

    const ext = extname(file.originalname).toLowerCase();
    const allowedExts = ['.pdf', '.docx', '.doc', '.xlsx', '.xls', '.csv', '.txt'];
    if (!allowedExts.includes(ext)) {
      throw new BadRequestException(
        `Định dạng tệp "${ext}" hiện chưa được hỗ trợ. Hệ thống hỗ trợ các định dạng: PDF (.pdf), Word (.docx, .doc), Excel (.xlsx, .xls), CSV (.csv) và Văn bản (.txt).`,
      );
    }

    let fileType: ChatFileRecord['fileType'] = 'other';
    if (ext === '.pdf') fileType = 'pdf';
    else if (ext === '.docx' || ext === '.doc') fileType = ext === '.docx' ? 'docx' : 'doc';
    else if (ext === '.xlsx' || ext === '.xls') fileType = ext === '.xlsx' ? 'xlsx' : 'xls';
    else if (ext === '.csv') fileType = 'csv';
    else if (ext === '.txt') fileType = 'txt';

    let extractedText = '';
    let structureSummary = '';

    try {
      if (fileType === 'pdf') {
        const { PDFParse } = require('pdf-parse');
        const parser = new PDFParse({ data: file.buffer });
        try {
          const res = await parser.getText();
          extractedText = (res.text || '').trim();
          structureSummary = `Tệp PDF "${file.originalname}" gồm ${res.pages?.length || 1} trang`;
        } finally {
          await parser.destroy();
        }
      } else if (fileType === 'docx' || fileType === 'doc') {
        const mammoth = require('mammoth');
        const docResult = await mammoth.extractRawText({ buffer: file.buffer });
        extractedText = (docResult.value || '').trim();
        structureSummary = `Tệp Word "${file.originalname}"`;
      } else if (fileType === 'xlsx' || fileType === 'xls') {
        const XLSX = require('xlsx');
        const wb = XLSX.read(file.buffer, { type: 'buffer' });
        const sheetSummaries: string[] = [];
        let combinedText = '';

        for (const sheetName of wb.SheetNames) {
          const sheet = wb.Sheets[sheetName];
          const csv = XLSX.utils.sheet_to_csv(sheet);
          if (csv && csv.trim()) {
            sheetSummaries.push(`Sheet "${sheetName}"`);
            combinedText += `\n--- [BẢNG TÍNH / SHEET: ${sheetName}] ---\n${csv}\n`;
          }
        }
        extractedText = combinedText.trim();
        structureSummary = `Tệp Excel "${file.originalname}" (${sheetSummaries.join(', ') || '0 sheet có dữ liệu'})`;
      } else if (fileType === 'csv' || fileType === 'txt') {
        extractedText = file.buffer.toString('utf-8').trim();
        structureSummary = `Tệp văn bản "${file.originalname}" (${fileType.toUpperCase()})`;
      }
    } catch (parseErr: unknown) {
      const msg = parseErr instanceof Error ? parseErr.message : String(parseErr);
      this.logger.error(`Lỗi khi trích xuất tệp ${file.originalname}: ${msg}`);
      throw new BadRequestException(
        `Không thể trích xuất nội dung từ tệp "${file.originalname}". Tệp có thể bị hỏng, cài đặt mật khẩu hoặc sai cấu trúc: ${msg}`,
      );
    }

    if (!extractedText) {
      extractedText = `[Tài liệu "${file.originalname}" không chứa nội dung văn bản có thể trích xuất trực tiếp hoặc là tệp quét dạng ảnh chưa qua OCR]`;
    }

    const MAX_CHARS = 45000;
    if (extractedText.length > MAX_CHARS) {
      extractedText =
        extractedText.slice(0, MAX_CHARS) +
        `\n\n[...Đã trích xuất ${MAX_CHARS.toLocaleString('vi-VN')} ký tự đầu tiên của tệp tin trên tổng số ${extractedText.length.toLocaleString('vi-VN')} ký tự để tối ưu hóa ngữ cảnh AI...]`;
    }

    const fileId = `file-${crypto.randomUUID()}`;
    const sizeFormatted =
      file.size > 1024 * 1024
        ? `${(file.size / (1024 * 1024)).toFixed(2)} MB`
        : `${Math.round(file.size / 1024)} KB`;

    let diskPath: string | undefined;
    try {
      const diskFilename = `${fileId}-${file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
      diskPath = `${this.uploadDir}/${diskFilename}`;
      writeFileSync(diskPath, file.buffer);
    } catch (diskErr) {
      this.logger.warn(`Không thể ghi tệp lên đĩa: ${(diskErr as Error)?.message}`);
    }

    const record: ChatFileRecord = {
      id: fileId,
      fileName: file.originalname,
      originalName: file.originalname,
      mimeType: file.mimetype,
      size: file.size,
      sizeFormatted,
      fileType,
      extractedText,
      structureSummary,
      orgId,
      userId,
      conversationId,
      diskPath,
      uploadedAt: new Date(),
    };

    this.filesStore.set(fileId, record);

    if (this.prisma?.chatAttachment?.create) {
      try {
        await this.prisma.chatAttachment.create({
          data: {
            id: fileId,
            organizationId: orgId,
            userId,
            conversationId: conversationId || null,
            fileName: file.originalname,
            originalName: file.originalname,
            mimeType: file.mimetype || 'application/octet-stream',
            size: file.size,
            sizeFormatted,
            fileType,
            extractedText,
            structureSummary,
            diskPath: diskPath || null,
            uploadedAt: record.uploadedAt,
          },
        });
      } catch (dbErr: unknown) {
        this.logger.warn(`Không thể lưu metadata tệp chat vào DB: ${(dbErr as Error)?.message}`);
      }
    }

    this.logger.log(
      `[CHAT FILE] Đã lưu tệp ${file.originalname} (${fileId}) cho Org ${orgId}, User ${userId}. Trích xuất ${extractedText.length} ký tự.`,
    );

    return {
      fileId,
      fileName: file.originalname,
      fileType,
      fileSize: sizeFormatted,
      extractedChars: extractedText.length,
      summary: `${structureSummary} — Kích thước: ${sizeFormatted}`,
    };
  }

  private mapDbRowToRecord(row: {
    id: string;
    fileName: string;
    originalName: string;
    mimeType: string;
    size: number;
    sizeFormatted: string;
    fileType: string;
    extractedText: string;
    structureSummary: string;
    organizationId: string;
    userId: string;
    conversationId: string | null;
    diskPath: string | null;
    uploadedAt: Date;
  }): ChatFileRecord {
    const allowedTypes: Array<ChatFileRecord['fileType']> = [
      'pdf',
      'docx',
      'doc',
      'xlsx',
      'xls',
      'csv',
      'txt',
      'other',
    ];
    const safeType = allowedTypes.includes(row.fileType as ChatFileRecord['fileType'])
      ? (row.fileType as ChatFileRecord['fileType'])
      : 'other';

    return {
      id: row.id,
      fileName: row.fileName,
      originalName: row.originalName,
      mimeType: row.mimeType,
      size: row.size,
      sizeFormatted: row.sizeFormatted,
      fileType: safeType,
      extractedText: row.extractedText,
      structureSummary: row.structureSummary,
      orgId: row.organizationId,
      userId: row.userId,
      conversationId: row.conversationId || undefined,
      diskPath: row.diskPath || undefined,
      uploadedAt: row.uploadedAt,
    };
  }

  /**
   * Gắn conversationId cho file vừa tải lên ngay trước khi tạo phiên trò chuyện.
   */
  async attachFilesToConversation(
    orgId: string,
    userId: string,
    fileIds: string[],
    conversationId: string,
  ): Promise<void> {
    if (!orgId || !userId || !conversationId || !Array.isArray(fileIds) || fileIds.length === 0) {
      return;
    }
    for (const fileId of fileIds) {
      const cached = this.filesStore.get(fileId);
      if (cached && cached.orgId === orgId && cached.userId === userId && !cached.conversationId) {
        cached.conversationId = conversationId;
      }
    }
    if (this.prisma?.chatAttachment?.updateMany) {
      await this.prisma.chatAttachment
        .updateMany({
          where: {
            id: { in: fileIds },
            organizationId: orgId,
            userId,
            conversationId: null,
          },
          data: { conversationId },
        })
        .catch(() => {});
    }
  }

  /**
   * Lấy bản ghi tệp kèm bảo mật cách ly doanh nghiệp + người dùng + cuộc hội thoại.
   */
  async getFile(
    fileId: string,
    orgId: string,
    userId: string,
    conversationId?: string,
  ): Promise<ChatFileRecord> {
    let record = this.filesStore.get(fileId);

    if (!record && this.prisma?.chatAttachment?.findUnique) {
      const dbRow = await this.prisma.chatAttachment
        .findUnique({ where: { id: fileId } })
        .catch(() => null);
      if (dbRow) {
        record = this.mapDbRowToRecord(dbRow);
        this.filesStore.set(fileId, record);
      }
    }

    if (!record) {
      throw new NotFoundException(`Không tìm thấy tệp tài liệu trong phiên làm việc (ID: ${fileId})`);
    }

    if (record.orgId !== orgId) {
      this.logger.warn(
        `[SECURITY] Cố tình truy cập chéo tệp ${fileId} từ Org ${orgId} (chủ sở hữu: Org ${record.orgId})`,
      );
      throw new ForbiddenException(
        'Bạn không có quyền truy cập vào tệp tài liệu của doanh nghiệp khác.',
      );
    }

    if (userId && userId !== 'system' && record.userId !== userId) {
      this.logger.warn(
        `[SECURITY] User ${userId} cố tình truy cập tệp ${fileId} của User ${record.userId} trong Org ${orgId}`,
      );
      throw new ForbiddenException(
        'Bạn không có quyền truy cập vào tệp tài liệu của người dùng khác.',
      );
    }

    if (conversationId && record.conversationId && record.conversationId !== conversationId) {
      this.logger.warn(
        `[SECURITY] Cố tình truy cập tệp ${fileId} thuộc hội thoại ${record.conversationId} từ hội thoại ${conversationId}`,
      );
      throw new ForbiddenException(
        'Tệp tài liệu này thuộc một cuộc trò chuyện khác.',
      );
    }

    return record;
  }

  /**
   * Lấy danh sách các tệp gắn chặt với (organizationId, userId, conversationId) hoặc fileIds đã xác minh sở hữu.
   * Tuyệt đối KHÔNG fallback lấy file gần nhất của tổ chức từ người dùng/hội thoại khác.
   */
  async getFilesByContext(
    orgId: string,
    userId: string,
    fileIds?: string[],
    conversationId?: string,
  ): Promise<ChatFileRecord[]> {
    const results: ChatFileRecord[] = [];
    if (!orgId || !userId) {
      return results;
    }

    if (Array.isArray(fileIds) && fileIds.length > 0) {
      for (const id of fileIds) {
        try {
          const f = await this.getFile(id, orgId, userId, conversationId);
          if (f && !results.some((r) => r.id === f.id)) {
            results.push(f);
          }
        } catch (err: unknown) {
          if (err instanceof ForbiddenException) {
            throw err;
          }
          // Skip missing fileId
        }
      }
      return results;
    }

    // Chỉ lấy các file gắn trực tiếp với đúng (orgId, userId, conversationId)
    if (conversationId) {
      for (const record of this.filesStore.values()) {
        if (
          record.orgId === orgId &&
          (userId === 'system' || record.userId === userId) &&
          record.conversationId === conversationId &&
          !results.some((r) => r.id === record.id)
        ) {
          results.push(record);
        }
      }

      if (this.prisma?.chatAttachment?.findMany) {
        const dbFiles = await this.prisma.chatAttachment
          .findMany({
            where: {
              organizationId: orgId,
              ...(userId !== 'system' ? { userId } : {}),
              conversationId,
            },
            orderBy: { uploadedAt: 'asc' },
          })
          .catch(() => []);

        for (const row of dbFiles) {
          const mapped = this.mapDbRowToRecord(row);
          this.filesStore.set(mapped.id, mapped);
          if (!results.some((r) => r.id === mapped.id)) {
            results.push(mapped);
          }
        }
      }
    }

    return results;
  }
}
