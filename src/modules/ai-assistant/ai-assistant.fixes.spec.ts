import 'reflect-metadata';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { AIAssistantService } from './ai-assistant.service';
import { AIAssistantController } from './ai-assistant.controller';
import { ChatFileService } from './chat-file.service';
import { PrismaService } from '../../database/prisma.service';
import { AdminOnlyGuard } from '../../common/guards/admin-only.guard';
import {
  cleanDLPLUrl,
  extractLegalCitationsFromText,
  findUnverifiedDocNumbersInText,
} from '../../common/constants/legal-docs.constant';
import { retrieveGroundedLegalSources } from './ai-legal-retrieval.helper';
import { evaluateCitTaxRate, classifyScopeAndFollowUp } from './ai-domain.helper';
import { buildEnterpriseDenseContext } from './ai-context-simulator.helper';
import { evaluateEnterpriseCompliance } from '../../common/utils/compliance-evaluation.util';
import { buildStructuredLegalFallback } from './ai-prompt-fallback.helper';

describe('CELRA Chat AI Fixes Verification (L1–L12)', () => {
  const createMockPrisma = () => ({
    organization: {
      findUnique: jest.fn(async ({ where }: any) => ({
        id: where.id,
        name: 'Công ty TNHH Test CELRA',
        taxCode: '0109998888',
        industry: 'Thương mại & Dịch vụ',
        employeeCount: 15,
        legalType: 'TNHH',
        businessModel: 'B2B',
        updatedAt: new Date('2026-06-01'),
        createdAt: new Date('2022-01-01'),
        contextFacts: [],
        evidenceDocuments: [],
      })),
    },
    citRevenue: { findMany: jest.fn(async () => []) },
    citExpense: { findMany: jest.fn(async () => []) },
    task: { findMany: jest.fn(async () => []) },
    rule: { findMany: jest.fn(async () => []) },
    legalDocument: { findMany: jest.fn(async () => []) },
    systemConfig: {
      findUnique: jest.fn(async ({ where }: any) =>
        where?.key === 'DLPL_CONFIG'
          ? {
              key: 'DLPL_CONFIG',
              value: JSON.stringify({
                apiKey: 'test-dlpl-key',
                apiUrl: 'https://fake-dlpl.invalid/v1',
              }),
            }
          : null,
      ),
    },
    aiSystem: {
      findFirst: jest.fn(async () => ({
        provider: 'GEMINI',
        apiKey: 'test-ai-key',
        model: 'gemini-3.5-flash',
        apiUrl: 'https://fake-ai.invalid/v1',
      })),
      create: jest.fn(async () => ({})),
    },
    conversation: {
      findUnique: jest.fn(async () => null),
      create: jest.fn(async ({ data }: any) => ({ id: 'conv-1', ...data })),
      update: jest.fn(async () => ({})),
    },
    conversationMessage: {
      findMany: jest.fn(async () => []),
      create: jest.fn(async ({ data }: any) => ({
        id: `msg-${Date.now()}`,
        createdAt: new Date(),
        ...data,
      })),
    },
    $queryRaw: jest.fn(async () => []),
  });

  it('L1/L2: chống bịa citation & phát hiện số hiệu văn bản chưa xác minh ngoài DB', () => {
    expect(cleanDLPLUrl('javascript:alert(1)')).toBe('');
    expect(cleanDLPLUrl('https://dulieuphapluat.vn/van-ban/luat-thue-tndn.html')).toContain(
      'https://dulieuphapluat.vn',
    );

    const aiText = 'Áp dụng Nghị định 999/2026/NĐ-CP và Nghị định 91/2022/NĐ-CP.';
    const verifiedOnly91 = [
      {
        title: 'Nghị định 91/2022/NĐ-CP',
        docNumber: '91/2022/NĐ-CP',
        sourceUrl: 'https://dulieuphapluat.vn/van-ban/91-2022.html',
      },
    ];

    const filtered = extractLegalCitationsFromText(aiText, verifiedOnly91);
    expect(filtered.some((c) => c.docNumber.includes('999/2026'))).toBe(false);
    expect(filtered.some((c) => c.docNumber.includes('91/2022'))).toBe(true);

    const unverified = findUnverifiedDocNumbersInText(aiText, verifiedOnly91);
    expect(unverified).toContain('999/2026/NĐ-CP');
    expect(unverified).not.toContain('91/2022/NĐ-CP');
  });

  it('L2/L3/L4: không dump văn bản không liên quan và lọc văn bản hết hiệu lực', async () => {
    const prisma: any = {
      $queryRaw: jest.fn(async () => []),
      legalDocument: {
        findMany: jest.fn(async () => [
          {
            id: 'd-old',
            code: '128/2004/TT-BTC',
            name: 'Thông tư hướng dẫn thuế cũ',
            status: 'Hết hiệu lực',
            validityStatus: 'expired',
            effectiveTo: new Date('2010-01-01'),
            sourceUrl: 'https://dulieuphapluat.vn/van-ban/128-2004.html',
          },
          {
            id: 'd-unrelated',
            code: '139/2016/NĐ-CP',
            name: 'Nghị định lệ phí môn bài',
            status: 'Còn hiệu lực',
            validityStatus: 'in_force',
            sourceUrl: 'https://dulieuphapluat.vn/van-ban/139-2016.html',
          },
        ]),
      },
    };

    const res = await retrieveGroundedLegalSources({
      prisma,
      logger: { debug: jest.fn() } as any,
      rawMessage: 'Giao dịch liên kết theo Nghị định 132/2020/NĐ-CP kê khai thế nào?',
      normalizedQuery: 'giao dich lien ket theo nghi dinh 132/2020/nd-cp ke khai the nao?',
      referenceDate: new Date('2026-06-01'),
      limit: 5,
    });

    expect(res.retrievalStatus).toBe('not_found');
    expect(res.hasVerifiedLegalBasis).toBe(false);
    expect(res.retrievedSources).toEqual([]);

    // Fallback khi AI sập trên chủ đề không có căn cứ cũng không được dump 38/2019 hay 126/2020
    const citedSources: any[] = [];
    const fallback = buildStructuredLegalFallback({
      org: { name: 'Công ty X', taxCode: '0101', employeeCount: 5 },
      normalized: 'giao dich lien ket nghi dinh 132/2020/nd-cp',
      isEnterpriseQuery: false,
      dlplDocs: [],
      dlplPenalties: [],
      citedSources,
    });
    expect(citedSources).toEqual([]);
    expect(fallback.replyContent).toContain('Chưa đủ dữ liệu điều khoản xác thực');
  });

  it('L6: chặn câu hỏi ngoài phạm vi ngay cả khi đã có lịch sử hội thoại thuế trước đó', () => {
    const history = [
      { role: 'user' as const, content: 'Thuế TNDN tạm nộp hạn chót khi nào?' },
      { role: 'assistant' as const, content: 'Hạn chốt 80% là 31/01 năm sau.' },
    ];
    const decision = classifyScopeAndFollowUp({
      rawMessage: 'Hôm nay thời tiết Hà Nội thế nào? Có mưa không?',
      normalized: 'hom nay thoi tiet ha noi the nao? co mua khong?',
      history,
      hasAttachedFiles: false,
    });
    expect(decision.inScope).toBe(false);
  });

  it('L7: câu hỏi luật TNDN chung ("Tôi muốn hỏi thuế TNDN 15%") không bị nhận nhầm là isEnterpriseQuery', () => {
    const fin = {
      currentYear: 2026,
      citRevenues: [],
      citExpenses: [],
      totalRevenue: 0,
      totalExpense: 0,
      disallowedExpenses: [],
      totalDisallowed: 0,
      deductibleExpense: 0,
      taxableIncome: 0,
      appliedCitRate: 0.2,
      citRateStatus: 'unverified_default_20' as const,
      citRateReason: 'Thiếu dữ liệu',
      estimatedCit: 0,
      prepayment80: 0,
    };

    const res1 = buildEnterpriseDenseContext(
      { name: 'Test', contextFacts: [], evidenceDocuments: [] },
      'thue suat tndn 15% ap dung cho doi tuong nao?',
      fin,
      [],
    );
    expect(res1.isEnterpriseQuery).toBe(false);

    const res2 = buildEnterpriseDenseContext(
      { name: 'Test', contextFacts: [], evidenceDocuments: [] },
      'toi muon hoi thue suat tndn 15% la gi?',
      fin,
      [],
    );
    expect(res2.isEnterpriseQuery).toBe(false);

    // Follow-up có lịch sử hỏi doanh nghiệp -> duy trì includeEnterpriseContext
    const resFollowUp = buildEnterpriseDenseContext(
      { name: 'Test', contextFacts: [], evidenceDocuments: [] },
      'the muc nao ap dung cho truong hop nay?',
      fin,
      [],
      {
        isFollowUp: true,
        history: [{ role: 'user', content: 'Công ty tôi có doanh thu năm ngoái 2 tỷ đồng' }],
      },
    );
    expect(resFollowUp.includeEnterpriseContext).toBe(true);
    expect(resFollowUp.conversationFactsSection).toContain('2 tỷ đồng');
  });

  it('L8/L12: Local Rule không short-circuit bỏ qua lịch sử DB và DB history được ưu tiên hơn dto.history', async () => {
    const mockPrisma = createMockPrisma();
    mockPrisma.rule.findMany.mockResolvedValue([
      {
        id: 'r1',
        code: 'RULE-TNDN-80',
        title: 'Tạm nộp TNDN 80%',
        legalReference: 'Nghị định 91/2022/NĐ-CP',
        conditionSummary: 'Tối thiểu 80%',
        effectiveFrom: null,
        effectiveTo: null,
        conditionsJson: {
          keywords: ['tndn', 'tam nop'],
          content: 'Nội dung rule tham khảo',
        },
      },
    ]);
    mockPrisma.conversation.findUnique.mockResolvedValue({
      id: 'conv-1',
      organizationId: 'org-1',
      userId: 'user-1',
      title: 'Tư vấn TNDN',
    });
    mockPrisma.conversationMessage.findMany.mockResolvedValue([
      {
        id: 'm1',
        role: 'user',
        content: 'Công ty tôi năm ngoái đạt doanh thu 2.2 tỷ đồng',
        createdAt: new Date(),
      },
    ]);

    const moduleRef = await Test.createTestingModule({
      providers: [
        AIAssistantService,
        { provide: PrismaService, useValue: mockPrisma },
        {
          provide: ConfigService,
          useValue: { get: jest.fn(() => undefined) },
        },
        {
          provide: ChatFileService,
          useValue: {
            getFilesByContext: jest.fn(async () => []),
            attachFilesToConversation: jest.fn(async () => undefined),
          },
        },
      ],
    }).compile();

    const service = moduleRef.get(AIAssistantService);
    const fetchMock = jest.fn(async (_url: string, init: any) => {
      const body = JSON.parse(init.body);
      return {
        ok: true,
        json: async () => ({
          choices: [
            {
              message: {
                content: `Đã nhận ngữ cảnh hội thoại gồm ${body.messages.length} lượt và rule tham khảo.`,
              },
            },
          ],
        }),
      } as any;
    });
    global.fetch = fetchMock;

    const result = await service.chat('org-1', 'user-1', {
      conversationId: 'conv-1',
      message: 'Vậy tạm nộp thuế TNDN của công ty tôi áp dụng thế nào?',
      history: [{ role: 'user', content: 'Lịch sử client bị làm giả' }],
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const sentPayload = JSON.parse(fetchMock.mock.calls[0][1].body);
    // L8: System prompt nhận localRulesContext thay vì bị early-return mất lịch sử
    expect(sentPayload.messages[0].content).toContain('RULE-TNDN-80');
    // L12: Lịch sử thực từ DB được dùng thay vì client history giả
    expect(JSON.stringify(sentPayload.messages)).toContain('2.2 tỷ đồng');
    expect(JSON.stringify(sentPayload.messages)).not.toContain('Lịch sử client bị làm giả');
    expect(result.content).toContain('Đã nhận ngữ cảnh hội thoại');
  });

  it('L10: tính đúng thuế suất TNDN 67/2025/QH15 (15%/17%/20%), ngưỡng tiền mặt 5 triệu từ 01/07/2025 và NQ 198 môn bài', () => {
    expect(evaluateCitTaxRate({ taxYear: 2025, priorYearRevenue: 2_800_000_000 }).status).toBe(
      'verified_15',
    );
    expect(evaluateCitTaxRate({ taxYear: 2026, priorYearRevenue: 15_000_000_000 }).status).toBe(
      'verified_17',
    );
    expect(evaluateCitTaxRate({ taxYear: 2026, priorYearRevenue: 80_000_000_000 }).status).toBe(
      'verified_20',
    );
    expect(evaluateCitTaxRate({ taxYear: 2026, priorYearRevenue: null }).status).toBe(
      'unverified_default_20',
    );

    const audit = evaluateEnterpriseCompliance(
      { name: 'DN Test', contextFacts: [], evidenceDocuments: [] },
      new Date('2026-06-15'),
    );
    const nonCash = audit.obligations.find((o) => o.code === 'TAX-OBL-03');
    const monBai = audit.obligations.find((o) => o.code === 'TAX-OBL-01');

    expect(nonCash?.legalDoc).toContain('Nghị định 181/2025/NĐ-CP');
    expect(nonCash?.statusReason).toContain('5 triệu đồng');
    expect(monBai?.legalDoc).toContain('Nghị quyết 198/2025/QH15');
  });

  it('L11: các endpoint quản trị tri thức luật bắt buộc có AdminOnlyGuard', () => {
    const adminMethods: Array<keyof AIAssistantController> = [
      'updateLegalRule',
      'syncLegalRules',
      'getDLPLQuota',
    ];
    for (const methodName of adminMethods) {
      const guards = Reflect.getMetadata(
        GUARDS_METADATA,
        AIAssistantController.prototype[methodName],
      ) as any[];
      expect(Array.isArray(guards)).toBe(true);
      expect(guards).toContain(AdminOnlyGuard);
    }
  });

  it('L3: syncLegalRulesFromExternalApi không tự gắn "Còn hiệu lực" khi API trả về status rỗng', async () => {
    const mockPrisma = createMockPrisma() as any;
    mockPrisma.systemSetting = { findUnique: jest.fn(async () => null) };
    mockPrisma.legalDocument = {
      findMany: jest.fn(async () => []),
      upsert: jest.fn(async ({ create }: any) => create),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        AIAssistantService,
        { provide: PrismaService, useValue: mockPrisma },
        {
          provide: ConfigService,
          useValue: { get: jest.fn((k: string) => (k === 'DLPL_API_KEY' ? 'test-dlpl' : undefined)) },
        },
        {
          provide: ChatFileService,
          useValue: {
            getFilesByContext: jest.fn(async () => []),
            attachFilesToConversation: jest.fn(async () => undefined),
          },
        },
      ],
    }).compile();

    const service = moduleRef.get(AIAssistantService);
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({
        data: [
          {
            code: 'TEST-DOC/2026',
            name: 'Văn bản chưa rõ trạng thái',
            status: null,
            effective_date: null,
            source_url: 'https://dulieuphapluat.vn/van-ban/test.html',
          },
        ],
        meta: { has_more: false },
      }),
    })) as any;

    await service.syncLegalRulesFromExternalApi(['thuế tndn']);
    expect(mockPrisma.legalDocument.upsert).toHaveBeenCalled();
    const callArg = mockPrisma.legalDocument.upsert.mock.calls[0][0];
    expect(callArg.create.status).toBe('Chưa xác minh');
    expect(callArg.create.validityStatus).toBe('unverified');
  });

  it('L9: không dùng lại cache cũ khi thay đổi dữ liệu CitExpense của doanh nghiệp', async () => {
    const mockPrisma = createMockPrisma();
    let expenseTs = new Date('2026-06-01T10:00:00Z');
    mockPrisma.citExpense.findMany.mockImplementation(async () => [
      { id: 'e1', amount: 10000000, isDisallowedB4: false, updatedAt: expenseTs },
    ]);

    const moduleRef = await Test.createTestingModule({
      providers: [
        AIAssistantService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: ConfigService, useValue: { get: jest.fn(() => undefined) } },
        {
          provide: ChatFileService,
          useValue: {
            getFilesByContext: jest.fn(async () => []),
            attachFilesToConversation: jest.fn(async () => undefined),
          },
        },
      ],
    }).compile();

    const service = moduleRef.get(AIAssistantService);
    let callCount = 0;
    global.fetch = jest.fn(async () => {
      callCount++;
      return {
        ok: true,
        json: async () => ({
          choices: [{ message: { content: `Phan hoi lan ${callCount}` } }],
        }),
      };
    }) as any;

    const r1 = await service.chat('org-1', {
      message: 'Rà soát rủi ro các khoản chi Mục B4 của công ty tôi năm nay?',
    });
    expenseTs = new Date('2026-06-02T10:00:00Z');
    const r2 = await service.chat('org-1', {
      message: 'Rà soát rủi ro các khoản chi Mục B4 của công ty tôi năm nay?',
    });

    expect(callCount).toBe(2);
    expect(r1.content).toContain('Phan hoi lan 1');
    expect(r2.content).toContain('Phan hoi lan 2');
  });
});
