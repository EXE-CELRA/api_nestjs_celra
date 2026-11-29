import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { AIAssistantService } from './ai-assistant.service';
import { PrismaService } from '../../database/prisma.service';
import { ChatFileService } from './chat-file.service';
import { ForbiddenException, NotFoundException } from '@nestjs/common';

describe('AIAssistantService Conversation Management & Multi-Tenant Security', () => {
  let service: AIAssistantService;

  const mockOrgA = {
    id: 'org-A',
    name: 'Công ty Cổ phần A',
    taxCode: '0101010101',
    createdById: 'user-A',
    contextFacts: [],
  };

  const mockConversationsDb: any[] = [];
  const mockMessagesDb: any[] = [];

  const mockPrisma = {
    organization: {
      findUnique: jest.fn().mockImplementation(({ where }: { where: { id: string } }) => {
        if (where.id === 'org-A') return Promise.resolve(mockOrgA);
        if (where.id === 'org-B') return Promise.resolve({ id: 'org-B', name: 'Công ty B', taxCode: '0202020202', createdById: 'user-B', contextFacts: [] });
        return Promise.resolve(null);
      }),
    },
    conversation: {
      findMany: jest.fn().mockImplementation(({ where }: any) => {
        return Promise.resolve(
          mockConversationsDb
            .filter((c) => c.organizationId === where.organizationId && c.userId === where.userId && c.status !== 'deleted')
            .map((c) => ({
              ...c,
              messages: mockMessagesDb.filter((m) => m.conversationId === c.id).slice(-1),
              _count: { messages: mockMessagesDb.filter((m) => m.conversationId === c.id).length },
            }))
        );
      }),
      findUnique: jest.fn().mockImplementation(({ where }: { where: { id: string } }) => {
        const found = mockConversationsDb.find((c) => c.id === where.id);
        if (!found) return Promise.resolve(null);
        return Promise.resolve({
          ...found,
          messages: mockMessagesDb.filter((m) => m.conversationId === found.id),
        });
      }),
      create: jest.fn().mockImplementation(({ data }: any) => {
        const newConv = {
          id: data.id || `conv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          organizationId: data.organizationId,
          userId: data.userId,
          title: data.title,
          status: data.status || 'active',
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        mockConversationsDb.push(newConv);
        return Promise.resolve(newConv);
      }),
      update: jest.fn().mockImplementation(({ where, data }: any) => {
        const found = mockConversationsDb.find((c) => c.id === where.id);
        if (found) {
          Object.assign(found, data, { updatedAt: new Date() });
          return Promise.resolve(found);
        }
        return Promise.resolve(null);
      }),
      delete: jest.fn().mockImplementation(({ where }: any) => {
        const idx = mockConversationsDb.findIndex((c) => c.id === where.id);
        if (idx !== -1) mockConversationsDb.splice(idx, 1);
        return Promise.resolve({ id: where.id });
      }),
    },
    conversationMessage: {
      findMany: jest.fn().mockImplementation(({ where }: any) => {
        return Promise.resolve(
          mockMessagesDb.filter((m) => m.conversationId === where.conversationId)
        );
      }),
      create: jest.fn().mockImplementation(({ data }: any) => {
        const msg = {
          id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          conversationId: data.conversationId,
          role: data.role,
          content: data.content,
          metadata: data.metadata || {},
          status: data.status || 'completed',
          createdAt: new Date(),
        };
        mockMessagesDb.push(msg);
        return Promise.resolve(msg);
      }),
    },
    membership: {
      findFirst: jest.fn().mockResolvedValue({ userId: 'user-A' }),
    },
    user: {
      findFirst: jest.fn().mockResolvedValue({ id: 'user-A' }),
    },
    citRevenue: { findMany: jest.fn().mockResolvedValue([]) },
    citExpense: { findMany: jest.fn().mockResolvedValue([]) },
    task: { findMany: jest.fn().mockResolvedValue([]) },
    rule: { findMany: jest.fn().mockResolvedValue([]) },
    legalDocument: { findMany: jest.fn().mockResolvedValue([]) },
    systemConfig: { findUnique: jest.fn().mockResolvedValue(null) },
    aiSystem: {
      findFirst: jest.fn().mockResolvedValue({
        id: 'cfg-1',
        provider: 'GEMINI',
        apiKey: 'test-key',
        apiUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
        model: 'gemini-3.5-flash-lite',
      }),
      create: jest.fn().mockResolvedValue({}),
    },
  };

  const mockChatFileService = {
    processAndStoreFile: jest.fn(),
    getFilesByContext: jest.fn().mockReturnValue([]),
  };

  const mockConfig = {
    get: jest.fn((key: string, defaultValue?: string) => defaultValue),
  };

  beforeEach(async () => {
    mockConversationsDb.length = 0;
    mockMessagesDb.length = 0;
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AIAssistantService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: ConfigService, useValue: mockConfig },
        { provide: ChatFileService, useValue: mockChatFileService },
      ],
    }).compile();

    service = module.get<AIAssistantService>(AIAssistantService);
  });

  it('1. Tạo cuộc trò chuyện mới độc lập trong Database', async () => {
    const conv = await service.createConversation('org-A', 'user-A', 'Hỏi về thuế TNDN 2026');
    expect(conv.id).toBeDefined();
    expect(conv.title).toBe('Hỏi về thuế TNDN 2026');
    expect(conv.enterpriseId).toBe('org-A');
    expect(conv.userId).toBe('user-A');
    expect(conv.status).toBe('active');
    expect(mockConversationsDb.length).toBe(1);
  });

  it('2. Lấy danh sách lịch sử cuộc trò chuyện thuộc về đúng user và org', async () => {
    await service.createConversation('org-A', 'user-A', 'Phiên 1');
    await service.createConversation('org-A', 'user-A', 'Phiên 2');
    // Cuộc trò chuyện của user khác hoặc org khác
    await service.createConversation('org-B', 'user-B', 'Phiên Doanh nghiệp B');

    const listUserA = await service.getConversations('org-A', 'user-A');
    expect(listUserA.length).toBe(2);
    expect(listUserA.map((c) => c.title)).toContain('Phiên 1');
    expect(listUserA.map((c) => c.title)).toContain('Phiên 2');
    expect(listUserA.map((c) => c.title)).not.toContain('Phiên Doanh nghiệp B');
  });

  it('3. Mở lại chi tiết cuộc trò chuyện và trả về danh sách tin nhắn theo thứ tự', async () => {
    const conv = await service.createConversation('org-A', 'user-A', 'Hội thoại chi tiết');
    mockMessagesDb.push(
      {
        id: 'msg-1',
        conversationId: conv.id,
        role: 'user',
        content: 'Câu hỏi 1',
        metadata: {},
        status: 'completed',
        createdAt: new Date('2026-11-28T10:00:00Z'),
      },
      {
        id: 'msg-2',
        conversationId: conv.id,
        role: 'assistant',
        content: 'Câu trả lời 1',
        metadata: { citations: [] },
        status: 'completed',
        createdAt: new Date('2026-11-28T10:00:05Z'),
      },
    );

    const detail = await service.getConversationDetail('org-A', 'user-A', conv.id);
    expect(detail.id).toBe(conv.id);
    expect(detail.messages.length).toBe(2);
    expect(detail.messages[0].content).toBe('Câu hỏi 1');
    expect(detail.messages[0].sender).toBe('USER');
    expect(detail.messages[1].content).toBe('Câu trả lời 1');
    expect(detail.messages[1].sender).toBe('AI');
  });

  it('4. Bảo mật đa doanh nghiệp: Chặn truy cập cuộc trò chuyện của doanh nghiệp khác', async () => {
    const convB = await service.createConversation('org-B', 'user-B', 'Dữ liệu nội bộ B');

    // User A hoặc Doanh nghiệp A cố gắng truy cập convB -> Phải ném lỗi ForbiddenException
    await expect(
      service.getConversationDetail('org-A', 'user-A', convB.id),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      service.deleteConversation('org-A', 'user-A', convB.id),
    ).rejects.toThrow(ForbiddenException);
  });

  it('5. Bảo mật người dùng: Chặn người dùng khác cùng doanh nghiệp nếu không có quyền', async () => {
    const convUserA = await service.createConversation('org-A', 'user-A', 'Hội thoại User A');

    await expect(
      service.getConversationDetail('org-A', 'user-C', convUserA.id),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      service.deleteConversation('org-A', 'user-C', convUserA.id),
    ).rejects.toThrow(ForbiddenException);
  });

  it('6. Xóa cuộc trò chuyện thành công không ảnh hưởng đến các phiên khác', async () => {
    const conv1 = await service.createConversation('org-A', 'user-A', 'Phiên 1');
    const conv2 = await service.createConversation('org-A', 'user-A', 'Phiên 2');

    const res = await service.deleteConversation('org-A', 'user-A', conv1.id);
    expect(res.success).toBe(true);

    const remaining = await service.getConversations('org-A', 'user-A');
    expect(remaining.length).toBe(1);
    expect(remaining[0].id).toBe(conv2.id);
  });

  it('7. Tự động lưu câu hỏi USER và câu trả lời AI khi chat', async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('Network error')); // Kích hoạt fallback

    const chatRes = await service.chat('org-A', 'user-A', {
      message: 'Thời hạn nộp tờ khai thuế TNDN theo quý là khi nào?',
    });

    expect(chatRes.conversationId).toBeDefined();
    expect(mockConversationsDb.length).toBe(1);
    expect(mockConversationsDb[0].title).toBeDefined();

    // Phải lưu 2 tin nhắn trong DB: 1 USER, 1 ASSISTANT
    const messages = mockMessagesDb.filter((m) => m.conversationId === chatRes.conversationId);
    expect(messages.length).toBe(2);
    expect(messages[0].role).toBe('user');
    expect(messages[0].content).toContain('Thời hạn nộp tờ khai thuế TNDN');
    expect(messages[1].role).toBe('assistant');
    expect(messages[1].status).toBe('completed');
  });

  it('8. Tiếp tục cuộc trò chuyện cũ: tin nhắn mới lưu vào đúng phiên đang mở', async () => {
    const conv = await service.createConversation('org-A', 'user-A', 'Hội thoại ban đầu');
    global.fetch = jest.fn().mockRejectedValue(new Error('Network error'));

    // Gửi tin nhắn đầu tiên
    await service.chat('org-A', 'user-A', {
      conversationId: conv.id,
      message: 'Câu hỏi số 1?',
    });

    // Gửi tin nhắn thứ hai trong cùng phiên
    await service.chat('org-A', 'user-A', {
      conversationId: conv.id,
      message: 'Câu hỏi số 2 tiếp theo?',
    });

    // Vẫn chỉ có 1 cuộc trò chuyện
    expect(mockConversationsDb.length).toBe(1);
    // Có tổng cộng 4 tin nhắn trong phiên đó (2 user + 2 assistant)
    const messages = mockMessagesDb.filter((m) => m.conversationId === conv.id);
    expect(messages.length).toBe(4);
    expect(messages[0].content).toBe('Câu hỏi số 1?');
    expect(messages[2].content).toBe('Câu hỏi số 2 tiếp theo?');
  });
});
