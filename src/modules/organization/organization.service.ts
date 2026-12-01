import {
  Injectable,
  BadRequestException,
  NotFoundException,
  ConflictException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import {
  CreateOrganizationDto,
  UpdateOrganizationDto,
  UpdateBusinessProfileDto,
} from './dto/organization.dto';
import { UserRole, ContextStatus, ContextGroup, MembershipStatus } from '@prisma/client';
import { OrganizationRoleService } from '../organization-role/organization-role.service';
import { MasterCatalogService } from '../master-catalog/master-catalog.service';

export const BASE_BUSINESS_FACT_KEYS = [
  'tax_code',
  'company_type_tag',
  'charter_capital',
  'employee_scale',
  'industry_tags',
] as const;

export const SUPPORTED_COMPANY_TYPE_TAGS = [
  'TAG_TNHH_1TV',
  'TAG_TNHH_2TV',
] as const;

export const SUPPORTED_INDUSTRY_TAGS = [
  'TAG_FNB',
  'TAG_ECOMMERCE',
] as const;

export const COMPANY_TYPE_LABEL_MAP: Record<string, string> = {
  TAG_TNHH_1TV: 'Công ty TNHH Một thành viên',
  TAG_TNHH_2TV: 'Công ty TNHH Hai thành viên trở lên',
};

export interface ResolvedCompanyType {
  companyTypeTag: string;
  legalType: string;
}

export function resolveCompanyType(
  companyTypeTag?: string | null,
  legalType?: string | null,
): ResolvedCompanyType {
  const cleanTag = (companyTypeTag || '').trim();
  if (cleanTag && COMPANY_TYPE_LABEL_MAP[cleanTag]) {
    return {
      companyTypeTag: cleanTag,
      legalType: COMPANY_TYPE_LABEL_MAP[cleanTag],
    };
  }

  const candidate = (legalType || cleanTag || '').trim();
  if (!candidate) {
    return { companyTypeTag: 'TAG_TNHH_2TV', legalType: COMPANY_TYPE_LABEL_MAP.TAG_TNHH_2TV };
  }

  if (COMPANY_TYPE_LABEL_MAP[candidate]) {
    return { companyTypeTag: candidate, legalType: COMPANY_TYPE_LABEL_MAP[candidate] };
  }

  const lower = candidate.toLowerCase();
  if (
    lower.includes('một thành viên') ||
    lower.includes('1 thành viên') ||
    lower.includes('1tv') ||
    lower.includes('mtv')
  ) {
    return { companyTypeTag: 'TAG_TNHH_1TV', legalType: COMPANY_TYPE_LABEL_MAP.TAG_TNHH_1TV };
  }
  if (
    lower.includes('hai thành viên') ||
    lower.includes('2 thành viên') ||
    lower.includes('2tv') ||
    lower.includes('tnhh')
  ) {
    return { companyTypeTag: 'TAG_TNHH_2TV', legalType: COMPANY_TYPE_LABEL_MAP.TAG_TNHH_2TV };
  }

  return { companyTypeTag: cleanTag || '', legalType: candidate };
}

export function parseCharterCapital(rawValue?: string | null): number {
  if (!rawValue) return 0;
  const trimmed = rawValue.trim();
  if (!trimmed) return 0;

  const billionMatch = trimmed.match(/([\d]+(?:[.,][\d]+)?)\s*(tỷ|ty)(?=$|[\s.,;)/-])/iu);
  if (billionMatch) {
    const val = parseFloat(billionMatch[1].replace(',', '.'));
    return Number.isFinite(val) ? Math.max(0, Math.round(val * 1_000_000_000)) : 0;
  }

  const millionMatch = trimmed.match(/([\d]+(?:[.,][\d]+)?)\s*(triệu|trieu|tr)(?=$|[\s.,;)/-])/iu);
  if (millionMatch) {
    const val = parseFloat(millionMatch[1].replace(',', '.'));
    return Number.isFinite(val) ? Math.max(0, Math.round(val * 1_000_000)) : 0;
  }

  const digitsOnly = trimmed.replace(/[^\d]/g, '');
  if (!digitsOnly) return 0;
  const parsed = Number(digitsOnly);
  return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
}

export function parseIndustryTags(rawValue?: string | null): string[] {
  if (!rawValue) return [];
  const tokens = rawValue
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);

  const normalized = tokens
    .map((token) => {
      if (token === 'TAG_FNB' || token === 'TAG_ECOMMERCE') return token;
      const lower = token.toLowerCase();
      if (lower.includes('ăn uống') || lower.includes('f&b') || lower.includes('nhà hàng')) {
        return 'TAG_FNB';
      }
      if (
        lower.includes('thương mại điện tử') ||
        lower.includes('tmđt') ||
        lower.includes('online') ||
        lower.includes('bán lẻ')
      ) {
        return 'TAG_ECOMMERCE';
      }
      return '';
    })
    .filter(Boolean);

  return Array.from(new Set(normalized));
}

export function parseEmployeeCount(
  orgEmployeeCount?: number | null,
  rawFactValue?: string | null,
  preferFact = false,
): number {
  const digits = (rawFactValue || '').replace(/[^\d]/g, '');
  const factCount = digits ? Number(digits) : 0;

  if (preferFact && factCount > 0) {
    return factCount;
  }
  if (typeof orgEmployeeCount === 'number' && orgEmployeeCount > 0) {
    return orgEmployeeCount;
  }
  if (factCount > 0) {
    return factCount;
  }
  return 1;
}

@Injectable()
export class OrganizationService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly organizationRoleService?: OrganizationRoleService,
    @Optional() private readonly masterCatalogService?: MasterCatalogService,
  ) {}

  async create(userId: string, dto: CreateOrganizationDto) {
    const taxCode = dto.taxCode;
    if (!taxCode) {
      throw new BadRequestException('Mã số thuế không được để trống');
    }

    const existingOrg = await this.prisma.organization.findUnique({
      where: { taxCode },
    });

    if (existingOrg) {
      throw new ConflictException(
        `Mã số thuế "${taxCode}" đã được đăng ký trên hệ thống CELRA bởi doanh nghiệp "${existingOrg.name}". Mỗi doanh nghiệp chỉ được sử dụng một mã số thuế duy nhất.`,
      );
    }

    const companyName = dto.name || dto.legalName || 'Doanh nghiệp mới';
    const city = dto.city || 'TP. Hồ Chí Minh';
    const legalType = dto.legalType || 'Công ty TNHH';
    const industry = dto.industry || 'Dịch vụ ăn uống';
    const businessModel = dto.businessModel || 'Trực tiếp tại cơ sở và trực tuyến';
    const operatingYears = dto.operatingYears || '1 - 3 năm';
    const revenueStatus = dto.revenueStatus || 'Đã phát sinh doanh thu';
    const employeeCount = dto.employeeCount || 5;
    const locations = dto.locations || city;
    const hasOnlineSales = dto.hasOnlineSales || false;
    const address = dto.address || city;
    const representativeName = dto.representativeName || companyName;
    const registrantRole = dto.registrantRole || 'Chủ doanh nghiệp';

    const deptTemplates = this.masterCatalogService
      ? await this.masterCatalogService.getEffectiveGroupItems('DEPARTMENT_TEMPLATE')
      : [];

    const createdOrg = await this.prisma.$transaction(async (tx) => {
      // 1. Tạo Doanh nghiệp
      const org = await tx.organization.create({
        data: {
          name: companyName,
          taxCode,
          legalType,
          industry,
          businessModel,
          operatingYears,
          revenueStatus,
          employeeCount,
          locations,
          hasOnlineSales,
          address,
          representativeName,
          createdById: userId,
        },
      });

      // 2. Tạo phòng ban khởi tạo dựa theo Danh mục dùng chung (DEPARTMENT_TEMPLATE) hoặc 3 phòng ban mặc định
      const effectiveDeptTemplates =
        deptTemplates.length > 0
          ? deptTemplates
          : [
              {
                name: 'Ban Giám đốc & Quản trị',
                code: 'ADM',
                description: 'Phê duyệt hồ sơ pháp nhân, ký số tờ khai và quyết toán thuế TNDN',
                metadata: { isOwnerDefaultDept: true },
              },
              {
                name: 'Phòng Kế toán & Thuế TNDN',
                code: 'ACC',
                description: 'Phụ trách sổ thu chi, bóc tách chi phí Mục B4 và kê khai thuế TNDN',
                metadata: {},
              },
              {
                name: 'Bộ phận Chứng từ & Thanh toán',
                code: 'OPS',
                description: 'Tập hợp hóa đơn đầu vào, ủy nhiệm chi ngân hàng và bảng kê chi phí',
                metadata: {},
              },
            ];

      let ownerDeptId: string | null = null;
      for (const tpl of effectiveDeptTemplates) {
        const createdDept = await tx.department.create({
          data: {
            organizationId: org.id,
            name: tpl.name,
            code: tpl.code,
            description: tpl.description || undefined,
          },
        });
        if (!ownerDeptId || tpl.metadata?.isOwnerDefaultDept === true) {
          ownerDeptId = createdDept.id;
        }
      }

      // 3. Gán quyền Owner cho người tạo
      await tx.membership.create({
        data: {
          organizationId: org.id,
          userId,
          role: UserRole.owner,
          roleTitle: registrantRole,
          departmentId: ownerDeptId,
          permissions: ['all'],
        },
      });

      // 4. Khởi tạo Ví CELRA cho doanh nghiệp
      await tx.wallet.create({
        data: {
          organizationId: org.id,
          balance: 0,
          heldAmount: 0,
          currency: 'VND',
        },
      });

      // 5. Tự động sinh các Dữ Kiện Ngữ Cảnh (Context Facts) cốt lõi cho Hồ sơ cơ sở & Thuế TNDN
      const user = await tx.user.findUnique({ where: { id: userId } });
      const providedBy = user ? user.name : 'Hệ thống';

      const accountingRegime = dto.accountingRegime || 'TT133';
      const vatMethod = dto.vatMethod || 'KHAU_TRU';
      const taxCycle = dto.taxCycle || 'QUY';
      const hasElectronicInvoice = dto.hasElectronicInvoice ?? true;

      const initialFacts: Array<{
        key: string;
        label: string;
        group: ContextGroup;
        currentValue: string;
        source: string;
      }> = [
        {
          key: 'tax.accounting_regime',
          label: 'Chế độ kế toán áp dụng (Xác định chi phí TNDN)',
          group: ContextGroup.thue_ke_toan,
          currentValue: accountingRegime,
          source: 'Khai báo Onboarding',
        },
        {
          key: 'tax.vat_method',
          label: 'Phương pháp hạch toán thuế & hóa đơn đầu vào',
          group: ContextGroup.thue_ke_toan,
          currentValue: vatMethod,
          source: 'Khai báo Onboarding',
        },
        {
          key: 'tax.tax_cycle',
          label: 'Kỳ tạm nộp & đối soát thuế TNDN',
          group: ContextGroup.thue_ke_toan,
          currentValue: taxCycle,
          source: 'Khai báo Onboarding',
        },
        {
          key: 'invoice.electronic_invoice',
          label: 'Hóa đơn điện tử hợp pháp phục vụ chi phí được trừ TNDN',
          group: ContextGroup.thue_ke_toan,
          currentValue: hasElectronicInvoice ? 'Đã kích hoạt sử dụng' : 'Chưa đăng ký',
          source: 'Khai báo Onboarding',
        },
        {
          key: 'legal.entity_profile',
          label: 'Pháp nhân & Địa bàn xét ưu đãi thuế TNDN',
          group: ContextGroup.boi_canh_co_so,
          currentValue: `${legalType} - ${city}`,
          source: 'Khai báo Onboarding',
        },
      ];

      for (const f of initialFacts) {
        await tx.contextFact.create({
          data: {
            organizationId: org.id,
            key: f.key,
            label: f.label,
            group: f.group,
            currentValue: f.currentValue,
            source: f.source,
            providedBy,
            status: ContextStatus.confirmed,
            history: {
              create: {
                value: f.currentValue,
                changedBy: providedBy,
                note: 'Khởi tạo từ Wizard Onboarding',
              },
            },
          },
        });
      }

      // 6. Theo chuẩn Prototype: Không tự ý sinh task/checklist khi chưa qua Rà soát tuân thủ
      // Danh mục Tác vụ (Tasks) ban đầu luôn luôn rỗng (tasks = [])

      return org;
    });

    if (this.organizationRoleService) {
      await this.organizationRoleService.ensureOrgRolesSeeded(createdOrg.id);
    }

    return createdOrg;
  }

  async getMyOrganizations(userId: string) {
    const memberships = await this.prisma.membership.findMany({
      where: { userId, status: MembershipStatus.active },
      include: {
        organization: {
          include: {
            wallet: true,
            departments: true,
          },
        },
        department: true,
      },
    });

    return memberships.map((m) => ({
      ...m.organization,
      legalName: m.organization.name,
      myRole: m.role,
      myRoleTitle: m.roleTitle,
      myDepartment: m.department,
    }));
  }

  async getOne(orgId: string) {
    const org = await this.prisma.organization.findUnique({
      where: { id: orgId },
      include: {
        departments: true,
        wallet: true,
        memberships: {
          include: {
            user: {
              select: {
                id: true,
                name: true,
                email: true,
                avatar: true,
                phone: true,
              },
            },
            department: true,
          },
        },
      },
    });

    if (!org) {
      throw new NotFoundException('Không tìm thấy thông tin doanh nghiệp');
    }

    return org;
  }

  async getBusinessProfile(orgId: string) {
    const org = await this.prisma.organization.findUnique({
      where: { id: orgId },
    });
    if (!org) {
      throw new NotFoundException('Không tìm thấy thông tin doanh nghiệp');
    }

    const baseFacts = await this.prisma.contextFact.findMany({
      where: {
        organizationId: orgId,
        key: { in: [...BASE_BUSINESS_FACT_KEYS] },
      },
    });
    const factMap = new Map(baseFacts.map((f) => [f.key, f]));

    const companyTypeFact = factMap.get('company_type_tag');
    const charterCapitalFact = factMap.get('charter_capital');
    const employeeScaleFact = factMap.get('employee_scale');
    const industryFact = factMap.get('industry_tags');

    const preferCompanyTypeFact = Boolean(
      companyTypeFact?.currentValue &&
        (!org.legalType ||
          (companyTypeFact.updatedAt &&
            org.updatedAt &&
            companyTypeFact.updatedAt.getTime() > org.updatedAt.getTime())),
    );
    const resolvedType = resolveCompanyType(
      undefined,
      preferCompanyTypeFact ? companyTypeFact?.currentValue : org.legalType || companyTypeFact?.currentValue,
    );

    const preferEmployeeFact = Boolean(
      employeeScaleFact?.updatedAt &&
        org.updatedAt &&
        employeeScaleFact.updatedAt.getTime() > org.updatedAt.getTime(),
    );
    const employeeCount = parseEmployeeCount(
      org.employeeCount,
      employeeScaleFact?.currentValue,
      preferEmployeeFact,
    );

    const rawIndustrySource = industryFact?.currentValue?.trim() || org.industry || '';
    const industryTags = parseIndustryTags(rawIndustrySource);
    const charterCapital = parseCharterCapital(charterCapitalFact?.currentValue);

    return {
      organizationId: org.id,
      name: org.name,
      taxCode: org.taxCode,
      companyTypeTag: resolvedType.companyTypeTag,
      legalType: resolvedType.legalType || org.legalType,
      charterCapital,
      employeeCount,
      industryTags,
      address: org.address || '',
      representativeName: org.representativeName || '',
      hasOnlineSales: org.hasOnlineSales,
      updatedAt: org.updatedAt,
    };
  }

  async updateBusinessProfile(
    orgId: string,
    userId: string,
    dto: UpdateBusinessProfileDto & {
      name?: string;
      taxCode?: string;
      companyTypeTag?: string;
      legalType?: string;
      charterCapital?: number;
    },
    options?: { allowImmutableIdentityFields?: boolean },
  ) {
    const allowImmutable = options?.allowImmutableIdentityFields === true;
    try {
      return await this.prisma.$transaction(async (tx) => {
        const org = await tx.organization.findUnique({
          where: { id: orgId },
        });
        if (!org) {
          throw new NotFoundException('Không tìm thấy thông tin doanh nghiệp');
        }

        const existingFacts = await tx.contextFact.findMany({
          where: {
            organizationId: orgId,
            key: { in: [...BASE_BUSINESS_FACT_KEYS] },
          },
        });
        const factMap = new Map(existingFacts.map((f) => [f.key, f]));

        if (!allowImmutable) {
          if (dto.taxCode !== undefined && dto.taxCode.trim() !== org.taxCode) {
            throw new BadRequestException('Mã số thuế là thông tin pháp lý cố định, không thể thay đổi.');
          }
          if (dto.name !== undefined && dto.name.trim() !== org.name) {
            throw new BadRequestException('Tên doanh nghiệp là thông tin pháp lý cố định, không thể thay đổi.');
          }
          if (dto.companyTypeTag !== undefined || dto.legalType !== undefined) {
            const currentResolved = resolveCompanyType(undefined, org.legalType);
            const incomingResolved = resolveCompanyType(dto.companyTypeTag, dto.legalType);
            if (incomingResolved.companyTypeTag !== currentResolved.companyTypeTag) {
              throw new BadRequestException('Loại hình doanh nghiệp là thông tin pháp lý cố định, không thể thay đổi.');
            }
          }
          if (dto.charterCapital !== undefined) {
            const currentCapital = parseCharterCapital(factMap.get('charter_capital')?.currentValue);
            const incomingCapital = Math.max(0, Math.round(dto.charterCapital));
            if (incomingCapital !== currentCapital) {
              throw new BadRequestException('Vốn điều lệ đăng ký trên ĐKKD là thông tin pháp lý cố định, không thể thay đổi.');
            }
          }
        }

        const user = userId
          ? await tx.user.findUnique({
              where: { id: userId },
              select: { name: true, email: true },
            })
          : null;
        const changedBy = user?.name || user?.email || 'Chủ doanh nghiệp';

        let nextName = org.name;
        if (dto.name !== undefined) {
          const trimmedName = dto.name.trim();
          if (!trimmedName) {
            throw new BadRequestException('Tên doanh nghiệp không được để trống');
          }
          nextName = trimmedName;
        }

        let nextTaxCode = org.taxCode;
        if (dto.taxCode !== undefined) {
          const trimmedTaxCode = dto.taxCode.trim();
          if (!trimmedTaxCode) {
            throw new BadRequestException('Mã số thuế không được để trống');
          }
          if (trimmedTaxCode !== org.taxCode) {
            const conflictOrg = await tx.organization.findUnique({
              where: { taxCode: trimmedTaxCode },
              select: { id: true, name: true },
            });
            if (conflictOrg && conflictOrg.id !== orgId) {
              throw new ConflictException(
                `Mã số thuế "${trimmedTaxCode}" đã được đăng ký bởi doanh nghiệp "${conflictOrg.name}" trên hệ thống CELRA. Mỗi doanh nghiệp chỉ được sử dụng một mã số thuế duy nhất.`,
              );
            }
          }
          nextTaxCode = trimmedTaxCode;
        }

        const resolvedType =
          dto.companyTypeTag !== undefined || dto.legalType !== undefined
            ? resolveCompanyType(dto.companyTypeTag, dto.legalType)
            : resolveCompanyType(
                undefined,
                org.legalType || factMap.get('company_type_tag')?.currentValue,
              );

        if (
          (dto.companyTypeTag !== undefined || dto.legalType !== undefined) &&
          !SUPPORTED_COMPANY_TYPE_TAGS.includes(
            resolvedType.companyTypeTag as (typeof SUPPORTED_COMPANY_TYPE_TAGS)[number],
          )
        ) {
          throw new BadRequestException(
            'Hệ thống hiện chỉ hỗ trợ 2 loại hình doanh nghiệp: Công ty TNHH Một thành viên và Công ty TNHH Hai thành viên trở lên.',
          );
        }

        const nextCharterCapital =
          dto.charterCapital !== undefined
            ? Math.max(0, Math.round(dto.charterCapital))
            : parseCharterCapital(factMap.get('charter_capital')?.currentValue);

        const nextEmployeeCount =
          dto.employeeCount !== undefined
            ? Math.max(1, Math.round(dto.employeeCount))
            : parseEmployeeCount(org.employeeCount, factMap.get('employee_scale')?.currentValue);

        let nextIndustryTags: string[];
        if (dto.industryTags !== undefined) {
          const cleaned = Array.from(
            new Set(dto.industryTags.map((t) => t.trim()).filter(Boolean)),
          );
          const invalidTags = cleaned.filter(
            (t) =>
              !SUPPORTED_INDUSTRY_TAGS.includes(
                t as (typeof SUPPORTED_INDUSTRY_TAGS)[number],
              ),
          );
          if (invalidTags.length > 0) {
            throw new BadRequestException(
              'Hệ thống hiện chỉ hỗ trợ 2 nhóm ngành nghề: Dịch vụ ăn uống (F&B) và Bán lẻ / Thương mại điện tử.',
            );
          }
          nextIndustryTags = cleaned;
        } else {
          nextIndustryTags = parseIndustryTags(
            factMap.get('industry_tags')?.currentValue || org.industry,
          );
        }

        const nextIndustryString = nextIndustryTags.join(', ');
        const nextLegalType = resolvedType.legalType || org.legalType;

        const updatedOrg = await tx.organization.update({
          where: { id: orgId },
          data: {
            name: nextName,
            taxCode: nextTaxCode,
            legalType: nextLegalType,
            employeeCount: nextEmployeeCount,
            industry: nextIndustryString || org.industry,
            ...(dto.address !== undefined && { address: dto.address.trim() }),
            ...(dto.representativeName !== undefined && {
              representativeName: dto.representativeName.trim(),
            }),
            ...(dto.hasOnlineSales !== undefined && { hasOnlineSales: dto.hasOnlineSales }),
          },
        });

        const historyNote = dto.note?.trim() || 'Cập nhật từ Hồ sơ doanh nghiệp';
        const canonicalFacts: Array<{
          key: (typeof BASE_BUSINESS_FACT_KEYS)[number];
          label: string;
          currentValue: string;
          affectedRules: string[];
        }> = [
          {
            key: 'tax_code',
            label: 'Mã số thuế & Định danh pháp lý',
            currentValue: nextTaxCode && nextName ? `${nextTaxCode} - ${nextName}` : nextTaxCode || nextName,
            affectedRules: ['RULE_TAX_REGISTRATION'],
          },
          {
            key: 'company_type_tag',
            label: 'Hình thức kinh doanh & Loại hình doanh nghiệp',
            currentValue: nextLegalType,
            affectedRules: ['RULE_CIT_LEGAL_TYPE'],
          },
          {
            key: 'charter_capital',
            label: 'Vốn điều lệ đăng ký trên ĐKKD',
            currentValue: `${nextCharterCapital.toLocaleString('vi-VN')} VNĐ`,
            affectedRules: ['RULE_CIT_CAPITAL_INTEREST'],
          },
          {
            key: 'employee_scale',
            label: 'Quy mô nhân sự & Tiêu chí SME (Thuế TNDN)',
            currentValue: `${nextEmployeeCount} nhân sự`,
            affectedRules: ['RULE_CIT_SME_SCALE'],
          },
          {
            key: 'industry_tags',
            label: 'Ngành nghề & Hoạt động kinh doanh thực tế',
            currentValue: nextIndustryString,
            affectedRules:
              nextIndustryTags.length > 0
                ? nextIndustryTags.map((t) => `RULE_${t}`)
                : ['RULE_CIT_INDUSTRY'],
          },
        ];

        let syncedFactsCount = 0;
        for (const factDef of canonicalFacts) {
          const existing = factMap.get(factDef.key);
          if (existing) {
            const hasValueChanged = existing.currentValue !== factDef.currentValue;
            await tx.contextFact.update({
              where: { id: existing.id },
              data: {
                label: factDef.label,
                group: ContextGroup.boi_canh_co_so,
                currentValue: factDef.currentValue,
                source: 'Cập nhật từ Hồ sơ doanh nghiệp',
                status: ContextStatus.confirmed,
                confirmedBy: changedBy,
                conflictDetails: null,
                affectedRules: factDef.affectedRules,
                ...(hasValueChanged && {
                  history: {
                    create: {
                      value: factDef.currentValue,
                      changedBy,
                      note: historyNote,
                    },
                  },
                }),
              },
            });
            syncedFactsCount += 1;
          } else {
            await tx.contextFact.create({
              data: {
                organizationId: orgId,
                key: factDef.key,
                label: factDef.label,
                group: ContextGroup.boi_canh_co_so,
                currentValue: factDef.currentValue,
                source: 'Cập nhật từ Hồ sơ doanh nghiệp',
                providedBy: changedBy,
                confirmedBy: changedBy,
                status: ContextStatus.confirmed,
                affectedRules: factDef.affectedRules,
                history: {
                  create: {
                    value: factDef.currentValue,
                    changedBy,
                    note: historyNote,
                  },
                },
              },
            });
            syncedFactsCount += 1;
          }
        }

        return {
          organization: {
            ...updatedOrg,
            legalName: updatedOrg.name,
          },
          businessProfile: {
            organizationId: updatedOrg.id,
            name: updatedOrg.name,
            taxCode: updatedOrg.taxCode,
            companyTypeTag: resolvedType.companyTypeTag,
            legalType: updatedOrg.legalType,
            charterCapital: nextCharterCapital,
            employeeCount: updatedOrg.employeeCount,
            industryTags: nextIndustryTags,
            address: updatedOrg.address || '',
            representativeName: updatedOrg.representativeName || '',
            hasOnlineSales: updatedOrg.hasOnlineSales,
            updatedAt: updatedOrg.updatedAt,
          },
          syncedFactsCount,
        };
      });
    } catch (err: unknown) {
      if (
        typeof err === 'object' &&
        err !== null &&
        'code' in err &&
        (err as { code?: string }).code === 'P2002' &&
        dto.taxCode
      ) {
        throw new ConflictException(
          `Mã số thuế "${dto.taxCode.trim()}" đã được sử dụng bởi một doanh nghiệp khác trên hệ thống CELRA.`,
        );
      }
      throw err;
    }
  }

  async update(orgId: string, dto: UpdateOrganizationDto, userId?: string) {
    const result = await this.updateBusinessProfile(
      orgId,
      userId || '',
      {
        ...(dto.name !== undefined && { name: dto.name }),
        ...(dto.employeeCount !== undefined && { employeeCount: dto.employeeCount }),
        ...(dto.address !== undefined && { address: dto.address }),
        ...(dto.representativeName !== undefined && {
          representativeName: dto.representativeName,
        }),
        ...(dto.hasOnlineSales !== undefined && { hasOnlineSales: dto.hasOnlineSales }),
      },
      { allowImmutableIdentityFields: true },
    );
    return result.organization;
  }
}
