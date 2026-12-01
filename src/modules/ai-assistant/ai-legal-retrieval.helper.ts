import { Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { cleanDLPLUrl } from '../../common/constants/legal-docs.constant';
import { normalizeVietnameseText } from './ai-domain.helper';

export type LegalRetrievalStatus =
  | 'found_articles'
  | 'found_metadata_only'
  | 'not_found';

export interface RetrievedLegalSource {
  sourceId: string;
  title: string;
  docNumber: string;
  articleNumber?: string;
  clauseContent?: string;
  sourceUrl?: string;
  validityStatus: 'in_force' | 'partially_expired' | 'expired' | 'amended' | 'unverified';
  effectiveFrom?: string;
  effectiveTo?: string;
  amendsDocCodes?: string[];
  amendedByDocCodes?: string[];
  relevanceScore: number;
  hasFullContent: boolean;
}

export interface LegalRetrievalResult {
  retrievalStatus: LegalRetrievalStatus;
  hasVerifiedLegalBasis: boolean;
  hasVerifiedClauseContent: boolean;
  retrievedSources: RetrievedLegalSource[];
  groundingPromptSection: string;
}

interface RawLegalArticleRow {
  id: string;
  legalDocumentId: string;
  articleNumber: string;
  articleTitle: string | null;
  clauseNumber: string | null;
  pointNumber: string | null;
  content: string;
  normalizedContent: string | null;
  effectiveFrom: Date | null;
  effectiveTo: Date | null;
  docCode?: string;
  docName?: string;
  docStatus?: string;
  docValidityStatus?: string;
  docEffectiveDate?: string | null;
  docEffectiveFrom?: Date | null;
  docEffectiveTo?: Date | null;
  docSourceUrl?: string;
  docAmends?: unknown;
  docAmendedBy?: unknown;
}

const GENERIC_QUERY_STOPWORDS = new Set([
  'la', 'gi', 'nao', 'the', 'sao', 'co', 'khong', 'duoc', 'phai', 'can', 'lam',
  'cho', 'toi', 'minh', 'em', 'anh', 'chi', 'cua', 'voi', 'va', 'hoac', 'hay',
  'trong', 'ngoai', 've', 'theo', 'quy', 'dinh', 'phap', 'luat', 'hien', 'nay',
  'moi', 'nhat', 'bao', 'nhieu', 'khi', 'muc', 'nao', 'nhu', 'thue', 'doanh',
  'nghiep', 'cong', 'ty', 'tndn', 'gtgt', 'tncn', 'dn', 'nhung', 'cac', 'mot',
  'ap', 'dung', 'tinh', 'xu', 'ly', 'huong', 'dan', 'van', 'ban', 'nghi', 'thong',
]);

export function normalizeLegalSearchText(text?: string | null): string {
  return normalizeVietnameseText((text || '').toLowerCase());
}

export function extractSignificantLegalTokens(normalizedQuery: string): string[] {
  const rawTokens = normalizedQuery
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
  const meaningful = rawTokens.filter((t) => !GENERIC_QUERY_STOPWORDS.has(t));
  return Array.from(new Set(meaningful));
}

export function extractDocCodeCandidates(rawQuery: string): string[] {
  const matches = rawQuery.match(/\b\d+\/\d{4}(?:\/[A-ZĐđa-z0-9-]+)?\b/gi) || [];
  return Array.from(new Set(matches.map((m) => m.toLowerCase())));
}

export function resolveEffectiveValidityStatus(params: {
  validityStatus?: string | null;
  status?: string | null;
  effectiveFrom?: Date | null;
  effectiveTo?: Date | null;
  referenceDate: Date;
}): RetrievedLegalSource['validityStatus'] {
  const { validityStatus, status, effectiveFrom, effectiveTo, referenceDate } = params;
  const refMs = referenceDate.getTime();

  if (effectiveTo && refMs > effectiveTo.getTime()) {
    return 'expired';
  }
  if (effectiveFrom && refMs < effectiveFrom.getTime()) {
    return 'unverified';
  }

  const normalizedValidity = (validityStatus || '').trim().toLowerCase();
  if (
    normalizedValidity === 'in_force' ||
    normalizedValidity === 'partially_expired' ||
    normalizedValidity === 'expired' ||
    normalizedValidity === 'amended' ||
    normalizedValidity === 'unverified'
  ) {
    return normalizedValidity;
  }

  const normalizedStatus = normalizeLegalSearchText(status);
  if (normalizedStatus.includes('het hieu luc mot phan')) return 'partially_expired';
  if (normalizedStatus.includes('het hieu luc') || normalizedStatus.includes('bai bo')) return 'expired';
  if (normalizedStatus.includes('sua doi')) return 'amended';
  if (normalizedStatus.includes('con hieu luc')) return 'in_force';

  return 'unverified';
}

function parseDocCodeList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((x) => String(x || '').trim()).filter(Boolean);
}

/**
 * Truy xuất quy định pháp luật từ PostgreSQL (LegalArticle FTS + LegalDocument metadata)
 * có kiểm tra hiệu lực theo ngày giao dịch và tuyệt đối KHÔNG nhồi văn bản không liên quan.
 */
export async function retrieveGroundedLegalSources(params: {
  prisma: PrismaService;
  logger: Logger;
  rawMessage: string;
  normalizedQuery: string;
  referenceDate?: Date;
  limit?: number;
}): Promise<LegalRetrievalResult> {
  const { prisma, logger, rawMessage, normalizedQuery } = params;
  const referenceDate = params.referenceDate || new Date();
  const limit = params.limit || 5;

  const docCodeCandidates = extractDocCodeCandidates(rawMessage);
  const significantTokens = extractSignificantLegalTokens(normalizedQuery);
  const queryHasSpecificTokens = significantTokens.length > 0 || docCodeCandidates.length > 0;

  if (!queryHasSpecificTokens) {
    return {
      retrievalStatus: 'not_found',
      hasVerifiedLegalBasis: false,
      hasVerifiedClauseContent: false,
      retrievedSources: [],
      groundingPromptSection: '',
    };
  }

  const scoredArticles: Array<{ row: RawLegalArticleRow; score: number }> = [];

  // 1. PostgreSQL Full-Text Search trên bảng dieu_khoan_phap_luat (LegalArticle) nếu khả dụng
  if (typeof prisma.$queryRaw === 'function' && significantTokens.length > 0) {
    try {
      const tsQueryText = significantTokens.slice(0, 8).join(' ');
      const ftsRows = await prisma.$queryRaw<RawLegalArticleRow[]>(Prisma.sql`
        SELECT
          a."id",
          a."id_van_ban" AS "legalDocumentId",
          a."so_dieu" AS "articleNumber",
          a."tieu_de_dieu" AS "articleTitle",
          a."so_khoan" AS "clauseNumber",
          a."so_diem" AS "pointNumber",
          a."noi_dung" AS "content",
          a."noi_dung_chuan_hoa" AS "normalizedContent",
          a."hieu_luc_tu_ngay" AS "effectiveFrom",
          a."het_hieu_luc_tu_ngay" AS "effectiveTo",
          d."so_hieu_van_ban" AS "docCode",
          d."ten_van_ban" AS "docName",
          d."tinh_trang_hieu_luc" AS "docStatus",
          d."trang_thai_xac_minh_hieu_luc" AS "docValidityStatus",
          d."ngay_hieu_luc" AS "docEffectiveDate",
          d."hieu_luc_tu_ngay" AS "docEffectiveFrom",
          d."het_hieu_luc_tu_ngay" AS "docEffectiveTo",
          d."duong_dan_nguon_dlpl" AS "docSourceUrl",
          d."sua_doi_bo_sung_cho" AS "docAmends",
          d."bi_sua_doi_bo_sung_boi" AS "docAmendedBy"
        FROM "dieu_khoan_phap_luat" a
        JOIN "van_ban_phap_luat" d ON d."id" = a."id_van_ban"
        WHERE to_tsvector(
          'simple',
          coalesce(a."so_dieu", '') || ' ' || coalesce(a."tieu_de_dieu", '') || ' ' || coalesce(a."noi_dung_chuan_hoa", a."noi_dung")
        ) @@ plainto_tsquery('simple', ${tsQueryText})
        LIMIT 15
      `);

      if (Array.isArray(ftsRows)) {
        for (const row of ftsRows) {
          const hay = normalizeLegalSearchText(
            `${row.docCode || ''} ${row.docName || ''} ${row.articleNumber} ${row.articleTitle || ''} ${row.normalizedContent || row.content}`,
          );
          let tokenHits = 0;
          for (const tk of significantTokens) {
            if (hay.includes(tk)) tokenHits += 1;
          }
          const codeHit = docCodeCandidates.some((c) => (row.docCode || '').toLowerCase().includes(c));
          if (codeHit || tokenHits >= 2 || (significantTokens.length === 1 && tokenHits === 1 && hay.includes(significantTokens[0]))) {
            scoredArticles.push({ row, score: tokenHits * 2 + (codeHit ? 8 : 0) });
          }
        }
      }
    } catch (ftsErr: unknown) {
      logger.debug?.(`FTS LegalArticle skipped/unavailable: ${(ftsErr as Error)?.message}`);
    }
  }

  // 2. Fallback keyword-normalized matching trên LegalDocument (+ articles nếu có) khi FTS chưa có kết quả
  const retrievedSources: RetrievedLegalSource[] = [];
  if (scoredArticles.length > 0) {
    scoredArticles.sort((a, b) => b.score - a.score);
    for (const item of scoredArticles.slice(0, limit)) {
      const r = item.row;
      const validity = resolveEffectiveValidityStatus({
        validityStatus: r.docValidityStatus,
        status: r.docStatus,
        effectiveFrom: r.effectiveFrom || r.docEffectiveFrom,
        effectiveTo: r.effectiveTo || r.docEffectiveTo,
        referenceDate,
      });
      if (validity === 'expired') continue;

      const clauseRef = [r.articleNumber, r.clauseNumber ? `Khoản ${r.clauseNumber}` : '', r.pointNumber ? `Điểm ${r.pointNumber}` : '']
        .filter(Boolean)
        .join(', ');

      retrievedSources.push({
        sourceId: `DOC-${retrievedSources.length + 1}`,
        title: r.docName || r.docCode || 'Văn bản pháp luật',
        docNumber: r.docCode || '',
        articleNumber: clauseRef || r.articleTitle || undefined,
        clauseContent: r.content,
        sourceUrl: cleanDLPLUrl(r.docSourceUrl) || undefined,
        validityStatus: validity,
        effectiveFrom: (r.effectiveFrom || r.docEffectiveFrom)?.toISOString().slice(0, 10) || r.docEffectiveDate || undefined,
        effectiveTo: (r.effectiveTo || r.docEffectiveTo)?.toISOString().slice(0, 10),
        amendsDocCodes: parseDocCodeList(r.docAmends),
        amendedByDocCodes: parseDocCodeList(r.docAmendedBy),
        relevanceScore: item.score,
        hasFullContent: Boolean(r.content && r.content.trim().length > 0),
      });
    }
  }

  if (retrievedSources.length === 0 && prisma.legalDocument?.findMany) {
    try {
      const allDocs = await prisma.legalDocument.findMany({
        take: 100,
      });

      const docMatches: Array<{ doc: (typeof allDocs)[number]; score: number; validity: RetrievedLegalSource['validityStatus'] }> = [];
      for (const doc of allDocs) {
        const docRecord = doc as unknown as {
          code: string;
          name: string;
          status?: string | null;
          validityStatus?: string | null;
          effectiveDate?: string | null;
          effectiveFrom?: Date | null;
          effectiveTo?: Date | null;
          fullText?: string | null;
          sourceUrl?: string;
          amendsDocCodes?: unknown;
          amendedByDocCodes?: unknown;
        };

        const validity = resolveEffectiveValidityStatus({
          validityStatus: docRecord.validityStatus,
          status: docRecord.status,
          effectiveFrom: docRecord.effectiveFrom,
          effectiveTo: docRecord.effectiveTo,
          referenceDate,
        });

        // Không lấy văn bản đã hết hiệu lực tại thời điểm đánh giá
        if (validity === 'expired') continue;

        const docCodeLower = (docRecord.code || '').toLowerCase();
        const docSearchText = normalizeLegalSearchText(
          `${docRecord.code} ${docRecord.name} ${docRecord.fullText || ''}`,
        );

        const codeMatched = docCodeCandidates.some(
          (cand) => docCodeLower === cand || docCodeLower.includes(cand) || cand.includes(docCodeLower),
        );

        let tokenHits = 0;
        for (const tk of significantTokens) {
          // So khớp theo ranh giới từ hoặc chuỗi đầy đủ >= 3 ký tự
          if (tk.length >= 3 && docSearchText.includes(tk)) {
            tokenHits += 1;
          }
        }

        // Yêu cầu: khớp mã số hiệu văn bản HOẶC ít nhất 2 từ khóa chuyên ngành có nghĩa trong tên/nội dung văn bản
        const isRelevant = codeMatched || tokenHits >= 2;
        if (isRelevant) {
          docMatches.push({
            doc,
            score: (codeMatched ? 10 : 0) + tokenHits * 2,
            validity,
          });
        }
      }

      docMatches.sort((a, b) => b.score - a.score);
      for (const m of docMatches.slice(0, limit)) {
        const d = m.doc as unknown as {
          code: string;
          name: string;
          effectiveDate?: string | null;
          effectiveFrom?: Date | null;
          effectiveTo?: Date | null;
          fullText?: string | null;
          sourceUrl?: string;
          amendsDocCodes?: unknown;
          amendedByDocCodes?: unknown;
        };

        retrievedSources.push({
          sourceId: `DOC-${retrievedSources.length + 1}`,
          title: d.name,
          docNumber: d.code,
          articleNumber: d.effectiveDate || undefined,
          clauseContent: d.fullText ? d.fullText.slice(0, 2000) : undefined,
          sourceUrl: cleanDLPLUrl(d.sourceUrl) || undefined,
          validityStatus: m.validity,
          effectiveFrom: d.effectiveFrom?.toISOString().slice(0, 10) || d.effectiveDate || undefined,
          effectiveTo: d.effectiveTo?.toISOString().slice(0, 10),
          amendsDocCodes: parseDocCodeList(d.amendsDocCodes),
          amendedByDocCodes: parseDocCodeList(d.amendedByDocCodes),
          relevanceScore: m.score,
          hasFullContent: Boolean(d.fullText && d.fullText.trim().length > 0),
        });
      }
    } catch (err: unknown) {
      logger.warn(`Lỗi truy xuất bảng van_ban_phap_luat: ${(err as Error)?.message}`);
    }
  }

  if (retrievedSources.length === 0) {
    return {
      retrievalStatus: 'not_found',
      hasVerifiedLegalBasis: false,
      hasVerifiedClauseContent: false,
      retrievedSources: [],
      groundingPromptSection: '',
    };
  }

  const hasVerifiedClauseContent = retrievedSources.some((s) => s.hasFullContent);
  const retrievalStatus: LegalRetrievalStatus = hasVerifiedClauseContent
    ? 'found_articles'
    : 'found_metadata_only';

  const validityLabels: Record<RetrievedLegalSource['validityStatus'], string> = {
    in_force: 'Còn hiệu lực',
    partially_expired: 'Hết hiệu lực một phần',
    expired: 'Hết hiệu lực',
    amended: 'Đã được sửa đổi/bổ sung',
    unverified: 'Chưa xác minh hiệu lực',
  };

  let groundingPromptSection =
    retrievalStatus === 'found_articles'
      ? '\nNỘI DUNG ĐIỀU KHOẢN PHÁP LUẬT ĐÃ TRUY XUẤT TỪ DATABASE CELRA:\n'
      : '\nDANH MỤC VĂN BẢN PHÁP LUẬT PHÙ HỢP TỪ DATABASE CELRA (LƯU Ý: CHỈ CÓ METADATA, CHƯA CÓ TOÀN VĂN ĐIỀU KHOẢN):\n';

  for (const s of retrievedSources) {
    groundingPromptSection += `- [${s.sourceId}] Số hiệu: ${s.docNumber} | Tên: ${s.title} | Trạng thái hiệu lực: ${validityLabels[s.validityStatus]}`;
    if (s.effectiveFrom) groundingPromptSection += ` | Hiệu lực từ: ${s.effectiveFrom}`;
    if (s.amendedByDocCodes && s.amendedByDocCodes.length > 0) {
      groundingPromptSection += ` | Bị sửa đổi/thay thế bởi: ${s.amendedByDocCodes.join(', ')}`;
    }
    if (s.articleNumber) groundingPromptSection += ` | Vị trí: ${s.articleNumber}`;
    groundingPromptSection += '\n';
    if (s.clauseContent) {
      groundingPromptSection += `  Nội dung trích xuất: ${s.clauseContent}\n`;
    }
  }

  if (!hasVerifiedClauseContent) {
    groundingPromptSection +=
      'CẢNH BÁO BẮT BUỘC: Database hiện chỉ lưu metadata văn bản và chưa có toàn văn Điều/Khoản/Điểm. KHÔNG tự suy diễn hoặc bịa nội dung Điều/Khoản cụ thể từ trí nhớ; hãy nêu rõ phần nào đã có căn cứ và phần nào cần đối chiếu văn bản gốc.\n';
  }

  return {
    retrievalStatus,
    hasVerifiedLegalBasis: true,
    hasVerifiedClauseContent,
    retrievedSources,
    groundingPromptSection,
  };
}
