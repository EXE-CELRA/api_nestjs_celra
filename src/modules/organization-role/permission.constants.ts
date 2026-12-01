import { UserRole } from '@prisma/client';

export interface PermissionModuleDefinition {
  code: string;
  name: string;
  description: string;
  sortOrder: number;
}

export const PERMISSION_MODULES: Record<string, PermissionModuleDefinition> = {
  dashboard: {
    code: 'dashboard',
    name: 'Tổng quan & Báo cáo',
    description: 'Xem bảng điều khiển tuân thủ và chỉ số tổng hợp của doanh nghiệp',
    sortOrder: 10,
  },
  context_engine: {
    code: 'context_engine',
    name: 'Hồ sơ & Ngữ cảnh Doanh nghiệp',
    description: 'Quản lý dữ kiện pháp lý, rà soát tuân thủ và đối chiếu bối cảnh',
    sortOrder: 20,
  },
  cit_ledger: {
    code: 'cit_ledger',
    name: 'Sổ Thu Chi Thuế TNDN',
    description: 'Quản lý doanh thu, chi phí Mục B4, import Excel và đồng bộ kỳ thuế',
    sortOrder: 30,
  },
  task: {
    code: 'task',
    name: 'Nhiệm vụ & Lịch Tuân thủ',
    description: 'Tạo, cập nhật, phân công nhiệm vụ, lịch tuân thủ và ghi chú',
    sortOrder: 40,
  },
  evidence: {
    code: 'evidence',
    name: 'Kho Chứng từ & Minh chứng',
    description: 'Tải lên, tải xuống và thẩm tra chứng từ tuân thủ',
    sortOrder: 50,
  },
  ai_assistant: {
    code: 'ai_assistant',
    name: 'Trợ lý AI Thuế TNDN',
    description: 'Trao đổi với AI chuyên sâu thuế và quản lý lịch sử hội thoại',
    sortOrder: 60,
  },
  organization: {
    code: 'organization',
    name: 'Tổ chức, Nhân sự & Phân quyền',
    description: 'Quản lý thông tin doanh nghiệp, phòng ban, thành viên và vai trò',
    sortOrder: 70,
  },
  master_catalog: {
    code: 'master_catalog',
    name: 'Danh mục Dùng chung',
    description: 'Quản lý các nhóm và mục danh mục dùng chung của doanh nghiệp',
    sortOrder: 75,
  },
  subscription: {
    code: 'subscription',
    name: 'Gói dịch vụ & Ví tín dụng',
    description: 'Quản lý gói thuê bao, hóa đơn và giao dịch ví doanh nghiệp',
    sortOrder: 80,
  },
};

/**
 * Các mã vai trò hệ thống hoặc đặc quyền toàn sàn không cho phép chủ doanh nghiệp tự tạo trùng.
 */
export const RESERVED_ROLE_CODES = new Set<string>([
  'ADMIN',
  'SUPER_ADMIN',
  'SYSTEM',
  'ROOT',
  'EXPERT',
  'PLATFORM_ADMIN',
]);

export const ROLE_CODE_REGEX = /^[A-Z][A-Z0-9_]{1,49}$/;

/**
 * Chuẩn hóa chuỗi đầu vào (kể cả tiếng Việt có dấu) thành mã vai trò UPPER_SNAKE_CASE.
 */
export function normalizeRoleCode(raw: string): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/_+/g, '_');
}

export interface DefaultRoleSeedConfig {
  code: string;
  name: string;
  description: string;
  baseSystemRole: UserRole;
  isSystem: boolean;
  isProtected: boolean;
  grantAllCatalogPermissions?: boolean;
  defaultPermissionCodes: string[];
}

export const DEFAULT_ORG_ROLE_SEEDS: DefaultRoleSeedConfig[] = [
  {
    code: 'OWNER',
    name: 'Chủ doanh nghiệp',
    description: 'Toàn quyền quản trị doanh nghiệp, nhân sự, tài chính và cấu hình phân quyền',
    baseSystemRole: UserRole.owner,
    isSystem: true,
    isProtected: true,
    grantAllCatalogPermissions: true,
    defaultPermissionCodes: [],
  },
  {
    code: 'INTERNAL_ACCOUNTANT',
    name: 'Kế toán nội bộ',
    description: 'Quản lý sổ thu chi thuế TNDN, chứng từ, nhiệm vụ và rà soát bối cảnh thuế',
    baseSystemRole: UserRole.internal_accountant,
    isSystem: false,
    isProtected: false,
    defaultPermissionCodes: [
      'dashboard.view',
      'context_engine.view',
      'context_engine.update',
      'context_engine.audit',
      'cit_ledger.view',
      'cit_ledger.create',
      'cit_ledger.update',
      'cit_ledger.import',
      'cit_ledger.sync_checklist',
      'task.view',
      'task.create',
      'task.update',
      'task.calendar_manage',
      'evidence.view',
      'evidence.upload',
      'evidence.download',
      'ai_assistant.chat',
      'organization.view',
      'organization.member.view',
    ],
  },
  {
    code: 'SERVICE_ACCOUNTANT',
    name: 'Kế toán dịch vụ',
    description: 'Rà soát sổ sách, thẩm tra minh chứng và tư vấn quyết toán thuế TNDN',
    baseSystemRole: UserRole.service_accountant,
    isSystem: false,
    isProtected: false,
    defaultPermissionCodes: [
      'dashboard.view',
      'context_engine.view',
      'context_engine.audit',
      'cit_ledger.view',
      'cit_ledger.create',
      'cit_ledger.update',
      'cit_ledger.import',
      'cit_ledger.sync_checklist',
      'task.view',
      'task.update',
      'evidence.view',
      'evidence.upload',
      'evidence.download',
      'evidence.verify',
      'ai_assistant.chat',
      'organization.view',
    ],
  },
  {
    code: 'HR_STAFF',
    name: 'Nhân sự / Hành chính',
    description: 'Quản lý nhân sự, phòng ban, hồ sơ lao động và nhiệm vụ hành chính',
    baseSystemRole: UserRole.hr_staff,
    isSystem: false,
    isProtected: false,
    defaultPermissionCodes: [
      'dashboard.view',
      'context_engine.view',
      'context_engine.update',
      'task.view',
      'task.create',
      'task.update',
      'task.calendar_manage',
      'evidence.view',
      'evidence.upload',
      'evidence.download',
      'ai_assistant.chat',
      'organization.view',
      'organization.department.manage',
      'organization.member.view',
    ],
  },
  {
    code: 'STAFF',
    name: 'Nhân viên',
    description: 'Xem nhiệm vụ được giao, tải lên minh chứng và trao đổi trợ lý AI',
    baseSystemRole: UserRole.staff,
    isSystem: false,
    isProtected: false,
    defaultPermissionCodes: [
      'dashboard.view',
      'context_engine.view',
      'task.view',
      'task.update',
      'evidence.view',
      'evidence.upload',
      'evidence.download',
      'ai_assistant.chat',
      'organization.view',
    ],
  },
];
