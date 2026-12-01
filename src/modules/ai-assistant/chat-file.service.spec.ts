import { ForbiddenException } from '@nestjs/common';
import { ChatFileService } from './chat-file.service';

describe('ChatFileService Security & Persistence (L5)', () => {
  const orgId = 'org-1';
  const userA = 'user-a';
  const userB = 'user-b';
  const convA = 'conv-a';
  const convB = 'conv-b';

  const makeTxtFile = (name: string, content: string): Express.Multer.File =>
    ({
      originalname: name,
      mimetype: 'text/plain',
      size: Buffer.byteLength(content),
      buffer: Buffer.from(content, 'utf8'),
    }) as Express.Multer.File;

  it('cô lập chéo giữa User A và User B trong cùng doanh nghiệp (chống rò rỉ context & hijacking fileIds)', async () => {
    const dbRows = new Map<string, any>();
    const mockPrisma: any = {
      chatAttachment: {
        create: jest.fn(async ({ data }: any) => {
          dbRows.set(data.id, data);
          return data;
        }),
        findUnique: jest.fn(async ({ where }: any) => dbRows.get(where.id) || null),
        findMany: jest.fn(async ({ where }: any) =>
          Array.from(dbRows.values()).filter(
            (r) =>
              r.organizationId === where.organizationId &&
              (!where.userId || r.userId === where.userId) &&
              (!where.conversationId || r.conversationId === where.conversationId),
          ),
        ),
      },
    };

    const service = new ChatFileService(mockPrisma);
    const uploaded = await service.processAndStoreFile(
      orgId,
      userA,
      makeTxtFile('luong-noi-bo.txt', 'Bang luong bi mat User A'),
      convA,
    );

    // User B cùng tổ chức mở hội thoại B không truyền fileIds -> KHÔNG được fallback lấy file của User A
    const ctxForB = await service.getFilesByContext(orgId, userB, undefined, convB);
    expect(ctxForB).toEqual([]);

    // User B cố tình truyền fileId của User A -> phải bị chặn ForbiddenException
    await expect(
      service.getFilesByContext(orgId, userB, [uploaded.fileId], convB),
    ).rejects.toThrow(ForbiddenException);

    await expect(service.getFile(uploaded.fileId, orgId, userB, convB)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('cô lập giữa Conversation A và Conversation B của cùng một User (không tự gắn file cũ)', async () => {
    const mockPrisma: any = {
      chatAttachment: {
        create: jest.fn(async ({ data }: any) => data),
        findUnique: jest.fn(async () => null),
        findMany: jest.fn(async () => []),
      },
    };

    const service = new ChatFileService(mockPrisma);
    const uploaded = await service.processAndStoreFile(
      orgId,
      userA,
      makeTxtFile('hop-dong-a.txt', 'Hop dong hoi thoai A'),
      convA,
    );

    // User A mở Conversation B mới -> không tự nhận file của Conversation A
    const ctxForConvB = await service.getFilesByContext(orgId, userA, undefined, convB);
    expect(ctxForConvB).toEqual([]);

    // Truy xuất đúng Conversation A -> hợp lệ
    const ctxForConvA = await service.getFilesByContext(orgId, userA, undefined, convA);
    expect(ctxForConvA).toHaveLength(1);
    expect(ctxForConvA[0].id).toBe(uploaded.fileId);

    // Cố truy xuất file của Conv A dưới ngữ cảnh Conv B -> chặn
    await expect(service.getFile(uploaded.fileId, orgId, userA, convB)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('khôi phục tệp đính kèm từ DB sau khi khởi động lại server (RAM trống) và gắn conversationId mới', async () => {
    const dbRows = new Map<string, any>();
    const makePrisma = (): any => ({
      chatAttachment: {
        create: jest.fn(async ({ data }: any) => {
          dbRows.set(data.id, data);
          return data;
        }),
        findUnique: jest.fn(async ({ where }: any) => dbRows.get(where.id) || null),
        findMany: jest.fn(async ({ where }: any) =>
          Array.from(dbRows.values()).filter(
            (r) =>
              r.organizationId === where.organizationId &&
              (!where.userId || r.userId === where.userId) &&
              (!where.conversationId || r.conversationId === where.conversationId),
          ),
        ),
        updateMany: jest.fn(async ({ where, data }: any) => {
          for (const row of dbRows.values()) {
            if (
              where.id.in.includes(row.id) &&
              row.organizationId === where.organizationId &&
              row.userId === where.userId
            ) {
              row.conversationId = data.conversationId;
            }
          }
          return { count: 1 };
        }),
      },
    });

    const serviceBeforeRestart = new ChatFileService(makePrisma());
    const uploaded = await serviceBeforeRestart.processAndStoreFile(
      orgId,
      userA,
      makeTxtFile('to-khai.txt', 'Doanh thu 5 ty dong'),
    );
    await serviceBeforeRestart.attachFilesToConversation(orgId, userA, [uploaded.fileId], convA);

    // Instance mới đại diện cho server sau restart (filesStore RAM rỗng)
    const serviceAfterRestart = new ChatFileService(makePrisma());
    const restored = await serviceAfterRestart.getFilesByContext(orgId, userA, undefined, convA);
    expect(restored).toHaveLength(1);
    expect(restored[0].extractedText).toContain('Doanh thu 5 ty dong');
  });
});
