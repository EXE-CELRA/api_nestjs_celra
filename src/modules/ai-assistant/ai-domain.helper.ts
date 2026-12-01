export interface CitFinancialSnapshot {
  currentYear: number;
  priorYear?: number;
  priorYearRevenue?: number | null;
  citRevenues: Array<{ amount?: number }>;
  citExpenses: Array<{
    amount: number;
    category?: string;
    date?: string;
    paymentMethod?: string;
    hasInvoice?: string | boolean;
    isDisallowedB4?: boolean;
    disallowedReason?: string | null;
    legalBasis?: string | null;
  }>;
  totalRevenue: number;
  totalExpense: number;
  disallowedExpenses: Array<{
    amount: number;
    category?: string;
    date?: string;
    paymentMethod?: string;
    hasInvoice?: string | boolean;
    disallowedReason?: string | null;
    legalBasis?: string | null;
  }>;
  totalDisallowed: number;
  deductibleExpense: number;
  taxableIncome: number;
  appliedCitRate: number;
  citRateStatus: 'verified_15' | 'verified_17' | 'verified_20' | 'unverified_default_20';
  citRateReason: string;
  estimatedCit: number;
  prepayment80: number;
}

export interface CitRateDetermination {
  rate: number;
  status: CitFinancialSnapshot['citRateStatus'];
  reason: string;
  sourceRevenue: number | null;
}

/**
 * Xác định thuế suất TNDN theo Luật Thuế TNDN số 67/2025/QH15 (hiệu lực 01/10/2025,
 * áp dụng cho kỳ tính thuế từ năm 2025 trở đi):
 * - Tổng doanh thu năm trước liền kề <= 3 tỷ đồng: 15%
 * - Tổng doanh thu năm trước liền kề > 3 tỷ đến <= 50 tỷ đồng: 17%
 * - Tổng doanh thu năm trước liền kề > 50 tỷ đồng (hoặc kỳ trước năm 2025): 20%
 * - Nếu thiếu doanh thu năm trước liền kề: đánh dấu unverified, không khẳng định chắc chắn.
 */
export function evaluateCitTaxRate(params: {
  taxYear: number;
  priorYearRevenue?: number | null;
}): CitRateDetermination {
  const { taxYear, priorYearRevenue } = params;
  if (taxYear < 2025) {
    return {
      rate: 0.2,
      status: 'verified_20',
      reason: `Kỳ tính thuế năm ${taxYear} (trước khi Luật 67/2025/QH15 áp dụng): thuế suất phổ thông 20%.`,
      sourceRevenue: priorYearRevenue ?? null,
    };
  }

  if (typeof priorYearRevenue === 'number' && Number.isFinite(priorYearRevenue) && priorYearRevenue >= 0) {
    if (priorYearRevenue <= 3_000_000_000) {
      return {
        rate: 0.15,
        status: 'verified_15',
        reason: `Doanh thu năm trước liền kề (${priorYearRevenue.toLocaleString('vi-VN')} VNĐ) <= 3 tỷ đồng -> mức thuế suất 15% theo Luật Thuế TNDN 67/2025/QH15.`,
        sourceRevenue: priorYearRevenue,
      };
    }
    if (priorYearRevenue <= 50_000_000_000) {
      return {
        rate: 0.17,
        status: 'verified_17',
        reason: `Doanh thu năm trước liền kề (${priorYearRevenue.toLocaleString('vi-VN')} VNĐ) > 3 tỷ đến <= 50 tỷ đồng -> mức thuế suất 17% theo Luật Thuế TNDN 67/2025/QH15.`,
        sourceRevenue: priorYearRevenue,
      };
    }
    return {
      rate: 0.2,
      status: 'verified_20',
      reason: `Doanh thu năm trước liền kề (${priorYearRevenue.toLocaleString('vi-VN')} VNĐ) > 50 tỷ đồng -> mức thuế suất phổ thông 20% theo Luật Thuế TNDN 67/2025/QH15.`,
      sourceRevenue: priorYearRevenue,
    };
  }

  return {
    rate: 0.2,
    status: 'unverified_default_20',
    reason:
      'Chưa có dữ liệu tổng doanh thu kỳ tính thuế năm trước liền kề để xác định chính xác mức 15% (<=3 tỷ), 17% (>3-50 tỷ) hay 20% (>50 tỷ) theo Luật 67/2025/QH15; chỉ tạm minh họa mức phổ thông 20%.',
    sourceRevenue: null,
  };
}

export function extractTargetTaxYear(raw: string, fallbackYear: number): number {
  const m = raw.match(/\b(?:nam|năm|ky|kỳ)\s*(202[0-9])\b/i) || raw.match(/\b(202[0-9])\b/);
  if (m && m[1]) {
    const parsed = Number(m[1]);
    if (parsed >= 2020 && parsed <= 2030) return parsed;
  }
  return fallbackYear;
}

export function normalizeVietnameseText(text: string): string {
  return (text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .replace(/[?.,!;:()\-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isTaxOrEnterpriseDomain(raw: string): boolean {
  const normalized = (raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .replace(/[?.,!;:()\-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!normalized || normalized.length === 0) return false;

  const keywordGroups = [
    // 1. Chào hỏi, cảm ơn và hỏi về năng lực của trợ lý
    [
      'chao', 'xin chao', 'hello', 'hi', 'alo', 'ban la ai', 'celra', 'tro ly', 'copilot',
      'gioi thieu', 'huong dan', 'cam on', 'thank', 'ho tro gi', 'lam duoc gi', 'chuc nang',
      'hoi dap', 'tu van gi',
    ],
    // 2. Thuế & Nghĩa vụ thuế
    [
      'thue', 'mon bai', 'tndn', 'gtgt', 'vat', 'tncn', 'fct', 'nha thau', 'tieu thu dac biet',
      'xuat nhap khau', 'ke khai', 'to khai', 'quyet toan', 'khau tru', 'nop thue', 'hoan thue',
      'mien thue', 'giam thue', 'tien cham nop', 'cham nop', 'nghia vu thue', 'quan ly thue',
      'co quan thue', 'tong cuc thue', 'chi cuc thue', 'thuedientu', 'gdt', 'ma so thue', 'mst',
      'ma so doanh nghiep', 'msdn', 'thue dien tu', 'lich thue', 'bac thue', 'thue suat',
      'uu dai thue', 'giao dich lien ket', 'chuyen gia', 'thu nhap chiu thue', 'thu nhap tinh thue',
      'chuyen lo', 'lo ket chuyen', 'tam nop', '03/tndn', 'nghi quyet 198',
    ],
    // 3. Hóa đơn, chứng từ, thanh toán, chi phí, kế toán
    [
      'hoa don', 'hddt', 'may tinh tien', 'pos', 'chung tu', 'tien mat', 'chuyen khoan',
      'uy nhiem chi', 'sao ke', 'ngan hang', 'khong dung tien mat', '20 trieu', '5 trieu',
      'chi phi', 'chi phi hop ly', 'chi phi duoc tru', 'chi phi khong duoc tru', 'xuat toan',
      'bctc', 'bao cao tai chinh', 'doanh thu', 'loi nhuan', 'gia von', 'so sach', 'ke toan',
      'kiem toan', 'khau hao', 'lai vay', 'trich lap du phong', 'muc b4', 'chi tieu b4',
    ],
    // 4. Doanh nghiệp, tổ chức, pháp lý doanh nghiệp
    [
      'doanh nghiep', 'cong ty', 'dn', 'phap nhan', 'to chuc', 'dkkd', 'dang ky kinh doanh',
      'giay phep', 'giay chung nhan', 'von dieu le', 'gop von', 'thanh lap', 'giai the',
      'tam ngung', 'nganh nghe', 'kinh doanh', 'chi nhanh', 'van phong dai dien', 'tnhh',
      'co phan', 'f&b', 'sme', 'ban le', 'thuong mai dien tu', 'shopee', 'tiktok', 'cod',
      'dai dien phap luat', 'chu so huu', 'ho kinh doanh',
    ],
    // 5. Chi phí tiền lương, thù lao phục vụ xác định chi phí hợp lý được trừ khi tính Thuế TNDN
    [
      'luong', 'tien luong', 'nhan su', 'nhan vien', 'nguoi lao dong', 'hop dong lao dong',
      'hdld', 'nguoi phu thuoc', 'giam tru gia canh',
    ],
    // 6. Tuân thủ, rà soát, rủi ro, pháp luật
    [
      'phap luat', 'luat', 'nghi dinh', 'thong tu', 'nghi quyet', 'quyet dinh', 'dieu khoan',
      'tuan thu', 'ra soat', 'kiem tra', 'ho so', 'nghia vu', 'rui ro', 'xu phat', 'vi pham',
      'han chot', 'thoi han', 'ky han', 'con thieu', 'chua lam', 'chua nop', 'xac minh',
    ],
    // 7. Đọc, phân tích, tóm tắt, hỏi đáp tệp tin/tài liệu đính kèm
    [
      'file', 'tai lieu', 'tep', 'tep tin', 'dinh kem', 'tom tat', 'doc file',
      'phan tich file', 'so sanh', 'noi dung file', 'trong file', 'tai len',
      'bang luong', 'hop dong', 'to khai', 'bien ban', 'bang tinh', 'sheet',
      'docx', 'pdf', 'xlsx', 'excel', 'file nay', 'tep nay',
    ],
  ];

  return keywordGroups.some((group) => group.some((kw) => normalized.includes(kw)));
}

const EXPLICIT_OUT_OF_SCOPE_REGEX =
  /\b(thoi tiet|du bao thoi tiet|nhiet do|troi mua|nang nong|lap trinh|python|javascript|java|c\+\+|fibonacci|thuat toan|code|bong da|world cup|the thao|am thuc|nau an|mon an|canh chua|du lich|khach san|xem phim|ca nhac|bai hat|tinh yeu|tu vi|boi toan)\b/i;

const FOLLOW_UP_REFERENCE_REGEX =
  /\b(dieu do|truong hop nay|truong hop do|van de nay|van de do|neu khong co|khong co thi sao|thi sao|con truong hop|vay can|vay thi|bo sung gi|giay to gi|chung tu gi|muc nao|ap dung khong|co duoc khong|bao nhieu|nhu vay|tiep theo|chi tiet hon|giai thich them)\b/i;

/**
 * Phân loại phạm vi và quan hệ tiếp nối hội thoại cho câu hỏi hiện tại.
 * Không bỏ qua Domain Scope Guard chỉ vì cuộc hội thoại đã có lịch sử.
 */
export function classifyScopeAndFollowUp(params: {
  rawMessage: string;
  normalized: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  hasAttachedFiles: boolean;
}): {
  inScope: boolean;
  isFollowUp: boolean;
  topicChanged: boolean;
  effectiveQueryForRetrieval: string;
} {
  const { rawMessage, normalized, history, hasAttachedFiles } = params;
  const lowerNormalized = normalized.toLowerCase();
  const hasHistory = Array.isArray(history) && history.length > 0;

  if (EXPLICIT_OUT_OF_SCOPE_REGEX.test(lowerNormalized) && !isTaxOrEnterpriseDomain(rawMessage)) {
    return {
      inScope: false,
      isFollowUp: false,
      topicChanged: true,
      effectiveQueryForRetrieval: rawMessage,
    };
  }

  const directInScope = isTaxOrEnterpriseDomain(rawMessage);
  const isAnaphoricFollowUp = hasHistory && FOLLOW_UP_REFERENCE_REGEX.test(lowerNormalized);

  if (!directInScope && !hasAttachedFiles && !isAnaphoricFollowUp) {
    return {
      inScope: false,
      isFollowUp: false,
      topicChanged: true,
      effectiveQueryForRetrieval: rawMessage,
    };
  }

  // Phát hiện chuyển chủ đề trong hội thoại dài
  let topicChanged = false;
  let effectiveQueryForRetrieval = rawMessage;
  if (hasHistory) {
    const lastUserTurn = [...history].reverse().find((h) => h.role === 'user');
    if (lastUserTurn) {
      if (isAnaphoricFollowUp && !directInScope) {
        effectiveQueryForRetrieval = `${lastUserTurn.content} — ${rawMessage}`;
      } else if (directInScope && !isAnaphoricFollowUp && lastUserTurn.content) {
        const prevNorm = normalizeVietnameseText(lastUserTurn.content.toLowerCase());
        const prevTopics = ['mon bai', 'tndn', 'gtgt', 'tncn', 'may tinh tien', 'luong', 'hoa don', 'chuyen gia'];
        const prevHit = prevTopics.find((t) => prevNorm.includes(t));
        const currHit = prevTopics.find((t) => lowerNormalized.includes(t));
        if (prevHit && currHit && prevHit !== currHit) {
          topicChanged = true;
        }
      }
    }
  }

  return {
    inScope: true,
    isFollowUp: isAnaphoricFollowUp || (!topicChanged && hasHistory && /\b(vay|the|con|neu|doanh nghiep toi|cong ty toi)\b/i.test(lowerNormalized)),
    topicChanged,
    effectiveQueryForRetrieval,
  };
}

export function buildOutOfScopeRejectionResponse() {
  const rejectionReply =
    `**TỪ CHỐI TRẢ LỜI — CÂU HỎI NGOÀI PHẠM VI CHUYÊN MÔN:**\n\n` +
    `Rất tiếc, tôi là **CELRA AI — Trợ lý Rà soát Tuân thủ Thuế Doanh nghiệp** (chuyên sâu Thuế TNDN) tại Việt Nam. Tôi chỉ hỗ trợ giải đáp các câu hỏi chuyên sâu về **Thuế Thu nhập doanh nghiệp (TNDN) và Chứng từ chi phí hợp lệ**.\n\n` +
    `Câu hỏi của bạn hiện nằm ngoài phạm vi hỗ trợ của hệ thống. Bạn vui lòng đặt câu hỏi liên quan đến:\n` +
    `- **Nghĩa vụ Thuế TNDN**: Thuế suất TNDN (15%/17%/20%), tạm nộp 4 quý tối thiểu 80%, quyết toán năm Mẫu 03/TNDN.\n` +
    `- **Chi phí được trừ & Mục B4**: Hóa đơn hợp pháp, điều kiện chuyển khoản từ 5 triệu đồng, chi phí lương và khấu trừ FCT.\n` +
    `- **Kỳ kê khai & Thời hạn tuân thủ**: Lịch tạm nộp thuế TNDN hàng quý và quyết toán năm của doanh nghiệp.\n` +
    `- **Rà soát & Đánh giá rủi ro tuân thủ**: Rà soát nghĩa vụ và kiểm tra hồ sơ thuế TNDN thực tế của công ty bạn.`;

  return {
    messageId: `msg-${Date.now()}`,
    sender: 'assistant',
    content: rejectionReply,
    answer: rejectionReply,
    actionType: 'info' as const,
    isEnterpriseQuery: false,
    citations: [],
    proposedChecklists: [],
    verificationChecklist: [],
    confidenceLevel: 'high',
    confidenceReason: 'Từ chối câu hỏi ngoài phạm vi nghiệp vụ thuế và doanh nghiệp',
    createdAt: new Date().toISOString(),
  };
}

/**
 * Trả lời trực tiếp từ DB (0 API, 0 LLM) cho các câu hỏi tra cứu số liệu thu chi / hồ sơ định danh doanh nghiệp.
 */
export function tryBuildDirectDbResponse(
  org: any,
  normalized: string,
  isSelfOrgSubject: boolean,
  fin: CitFinancialSnapshot,
) {
  const isComplianceOrTaxAsk =
    /(thue|tuan thu|can lam gi|lam gi|ra soat|nghia vu|chung tu|phat sinh|huong dan|can nop|hoa don|may tinh tien|xuat toan|tien mat|chuyen khoan|ngan hang|bhxh|bao hiem|luong|nop phat|vi pham|co can|co phai|can khong|phai khong|nhu the nao|the nao|ra sao|luat|nghi dinh|thong tu|quy dinh|dieu kien|muc b4|chuyen nhuong|khau tru|tai lieu|ho so thieu|con thieu)/i.test(
      normalized,
    );

  const isNameQuery =
    !isComplianceOrTaxAsk &&
    ((isSelfOrgSubject &&
      /(ten phap ly|ten cong ty cua toi|ten doanh nghiep cua toi|cong ty toi ten gi)/i.test(normalized)) ||
      /^(ten|ten gi|ten cong ty|ten doanh nghiep|ten phap ly)$/i.test(normalized));

  const isTaxCodeQuery =
    !isComplianceOrTaxAsk &&
    ((isSelfOrgSubject && /(mst cua (toi|dn|cong ty)|ma so thue cua (toi|dn|cong ty))/i.test(normalized)) ||
      /^(mst|ma so thue|tax code|so thue)$/i.test(normalized) ||
      /^(tra cuu mst|xin mst|cho xin mst|cho toi mst|xem mst|xem ma so thue)$/i.test(normalized));

  const isStaffQuery =
    !isComplianceOrTaxAsk &&
    ((isSelfOrgSubject &&
      /(quy mo nhan su cua (toi|dn|cong ty)|cong ty toi co bao nhieu (nguoi|nhan vien|nhan su))/i.test(
        normalized,
      )) ||
      /^(nhan su|nhan vien|quy mo|quy mo nhan su|so luong nhan vien|bao nhieu nguoi)$/i.test(
        normalized,
      ));

  const isAddressQuery =
    !isComplianceOrTaxAsk &&
    ((isSelfOrgSubject && /(dia chi cua (toi|dn|cong ty)|tru so cua (toi|dn|cong ty)|cong ty toi o dau)/i.test(normalized)) ||
      /^(dia chi|tru so|dia chi tru so|o dau)$/i.test(normalized));

  const isIndustryQuery =
    !isComplianceOrTaxAsk &&
    ((isSelfOrgSubject && /(nganh nghe cua (toi|dn|cong ty)|linh vuc cua (toi|dn|cong ty)|cong ty toi kinh doanh gi|nganh nghe dang ky cua toi)/i.test(normalized)) ||
      /^(nganh nghe|linh vuc|kinh doanh gi|mo hinh kinh doanh)$/i.test(normalized));

  const isGeneralProfileQuery =
    !isComplianceOrTaxAsk &&
    ((isSelfOrgSubject && /(thong tin doanh nghiep cua toi|ho so doanh nghiep cua toi|thong tin cong ty toi|ho so phap ly cua toi)/i.test(normalized)) ||
      /^(thong tin|ho so|thong tin dn|ho so dn|thong tin cong ty|thong tin doanh nghiep)$/i.test(
        normalized,
      ));

  const isRevenueQuery =
    !isComplianceOrTaxAsk &&
    ((isSelfOrgSubject && /(doanh thu (cua )?(toi|dn|cong ty)|tong thu (cua )?(toi|dn|cong ty)|doanh thu nam nay|doanh thu cong ty)/i.test(normalized)) ||
      /^(doanh thu|tong doanh thu)$/i.test(normalized));
  const isExpenseQuery =
    (isSelfOrgSubject &&
      /(tong chi phi (cua )?(toi|dn|cong ty)|chi phi (cua )?(toi|dn|cong ty)|chi phi nam nay|chi phi doanh nghiep|cac khoan muc b4)/i.test(
        normalized,
      )) ||
    /^(chi phi|tong chi phi)$/i.test(normalized);
  const isTaxEstimateQuery =
    !isComplianceOrTaxAsk &&
    ((isSelfOrgSubject && /(tam tinh thue tndn cua (toi|dn|cong ty)|uoc tinh thue tndn cua (toi|dn|cong ty))/i.test(normalized)) ||
      /^(uoc tinh thue|tam tinh thue)$/i.test(normalized));

  if (isRevenueQuery) {
    const content = `Doanh thu năm ${fin.currentYear} của **${org.name}** ghi nhận trên hệ thống CELRA hiện tại là: **${fin.totalRevenue.toLocaleString('vi-VN')} VNĐ** (Tổng cộng ${fin.citRevenues.length} khoản thu đã kê khai trong Sổ Doanh thu).`;
    return {
      messageId: `msg-${Date.now()}`,
      sender: 'assistant',
      content,
      answer: content,
      actionType: 'info' as const,
      citations: [],
      confidenceLevel: 'high',
      confidenceReason: 'Trích xuất trực tiếp từ Sổ Kê khai Doanh thu Thuế TNDN trong hệ thống (0 API, 0 LLM)',
      proposedChecklists: [],
      createdAt: new Date().toISOString(),
    };
  }

  if (isExpenseQuery) {
    const content =
      `Tổng chi phí năm ${fin.currentYear} của **${org.name}** ghi nhận là: **${fin.totalExpense.toLocaleString('vi-VN')} VNĐ** (${fin.citExpenses.length} khoản chi).\n\n` +
      `- **Chi phí hợp lệ được trừ**: ${fin.deductibleExpense.toLocaleString('vi-VN')} VNĐ\n` +
      `- **Chi phí loại trừ Mục B4 (rủi ro thuế)**: **${fin.totalDisallowed.toLocaleString('vi-VN')} VNĐ** (${fin.disallowedExpenses.length} khoản)` +
      (fin.disallowedExpenses.length > 0
        ? `:\n` +
          fin.disallowedExpenses
            .slice(0, 3)
            .map(
              (e, idx) =>
                `  ${idx + 1}. ${e.category}: ${e.amount.toLocaleString('vi-VN')} VNĐ (${e.disallowedReason || 'Chưa đủ điều kiện khấu trừ'})`,
            )
            .join('\n')
        : '.');
    return {
      messageId: `msg-${Date.now()}`,
      sender: 'assistant',
      content,
      answer: content,
      actionType: 'info' as const,
      citations: [],
      confidenceLevel: 'high',
      confidenceReason: 'Trích xuất trực tiếp từ Sổ Kê khai Chi phí & Rà soát Mục B4 trong hệ thống (0 API, 0 LLM)',
      proposedChecklists: [],
      createdAt: new Date().toISOString(),
    };
  }

  if (isTaxEstimateQuery) {
    const rateLine =
      fin.citRateStatus === 'unverified_default_20'
        ? `- **Thuế suất TNDN áp dụng**: Chưa xác định chắc chắn (15%, 17% hay 20%) do chưa có số liệu doanh thu năm trước liền kề theo Luật 67/2025/QH15; **tạm minh họa mức phổ thông 20%**: **${fin.estimatedCit.toLocaleString('vi-VN')} VNĐ**`
        : `- **Thuế suất TNDN áp dụng (${Math.round(fin.appliedCitRate * 100)}%)**: **${fin.estimatedCit.toLocaleString('vi-VN')} VNĐ** (${fin.citRateReason})`;
    const content =
      `Nghĩa vụ Thuế TNDN năm ${fin.currentYear} của **${org.name}** ước tính từ số liệu sổ sách:\n\n` +
      `- **Doanh thu ghi nhận**: ${fin.totalRevenue.toLocaleString('vi-VN')} VNĐ\n` +
      `- **Chi phí được trừ**: ${fin.deductibleExpense.toLocaleString('vi-VN')} VNĐ\n` +
      `- **Thu nhập tính thuế**: ${fin.taxableIncome.toLocaleString('vi-VN')} VNĐ\n` +
      `${rateLine}\n` +
      `- **Nghĩa vụ tạm nộp 4 quý tối thiểu 80% (NĐ 91/2022/NĐ-CP)**: **${fin.prepayment80.toLocaleString('vi-VN')} VNĐ** (Hạn chốt 31/01 năm sau).`;
    return {
      messageId: `msg-${Date.now()}`,
      sender: 'assistant',
      content,
      answer: content,
      actionType: 'info' as const,
      citations: [],
      confidenceLevel: fin.citRateStatus === 'unverified_default_20' ? 'medium' : 'high',
      confidenceReason:
        fin.citRateStatus === 'unverified_default_20'
          ? 'Tính toán tạm từ Sổ thu chi TNDN; cần bổ sung doanh thu năm trước để xác định thuế suất 15%/17%/20% theo Luật 67/2025/QH15'
          : 'Tính toán từ Sổ thu chi TNDN theo Luật 67/2025/QH15 và Nghị định 91/2022/NĐ-CP (0 API, 0 LLM)',
      proposedChecklists: [],
      createdAt: new Date().toISOString(),
    };
  }

  if (isNameQuery || isTaxCodeQuery || isStaffQuery || isAddressQuery || isIndustryQuery || isGeneralProfileQuery) {
    let directAnswer = '';
    if (isNameQuery && !isGeneralProfileQuery) {
      directAnswer = `Doanh nghiệp của bạn trên hệ thống CELRA có tên pháp lý là: **${org.name}** (Hình thức: ${org.legalType || 'Doanh nghiệp'}).`;
    } else if (isTaxCodeQuery && !isGeneralProfileQuery) {
      directAnswer = `Mã số thuế của doanh nghiệp **${org.name}** là: **${org.taxCode}**.`;
    } else if (isStaffQuery && !isGeneralProfileQuery) {
      directAnswer = `Quy mô nhân sự đăng ký của doanh nghiệp **${org.name}** hiện tại là: **${org.employeeCount || 0} nhân sự**.`;
    } else if (isAddressQuery && !isGeneralProfileQuery) {
      directAnswer = `Địa chỉ trụ sở của doanh nghiệp **${org.name}** là: **${org.address || org.locations || 'Chưa cập nhật chi tiết'}**.`;
    } else if (isIndustryQuery && !isGeneralProfileQuery) {
      directAnswer = `Ngành nghề hoạt động của **${org.name}** là: **${org.industry || 'Chung'}** (Mô hình: ${org.businessModel || 'Vận hành tiêu chuẩn'}).`;
    } else {
      directAnswer =
        `**Hồ sơ thông tin Doanh nghiệp của bạn trên hệ thống CELRA:**\n\n` +
        `- **Tên doanh nghiệp**: ${org.name}\n` +
        `- **Mã số thuế (MST)**: ${org.taxCode}\n` +
        `- **Hình thức pháp lý**: ${org.legalType || 'Công ty TNHH'}\n` +
        `- **Ngành nghề kinh doanh**: ${org.industry || 'Chung'}\n` +
        `- **Quy mô nhân sự**: ${org.employeeCount || 0} người\n` +
        `- **Địa bàn hoạt động**: ${org.locations || org.address || 'TP. Hồ Chí Minh'}\n` +
        `- **Mô hình**: ${org.businessModel || 'Trực tiếp và trực tuyến'}`;
    }

    return {
      messageId: `msg-${Date.now()}`,
      sender: 'assistant',
      content: directAnswer,
      answer: directAnswer,
      actionType: 'info' as const,
      citations: [],
      confidenceLevel: 'high',
      confidenceReason: 'Trích xuất trực tiếp từ Cơ sở dữ liệu Doanh nghiệp trong hệ thống (0 API, 0 LLM)',
      proposedChecklists: [],
      createdAt: new Date().toISOString(),
    };
  }

  return null;
}
