import { SetMetadata } from '@nestjs/common';

export const REQUIRE_PERMISSION_KEY = 'celra_require_permission';

export type PermissionAction =
  | 'view'
  | 'create'
  | 'update'
  | 'delete'
  | 'approve'
  | 'export'
  | 'import'
  | 'manage';

export interface RequirePermissionMetadata {
  /** Mã quyền duy nhất, chuẩn <module>.<action> hoặc <module>.<sub_feature>.<action> */
  code: string;
  /** Mã nhóm module tương ứng trong PERMISSION_MODULES */
  moduleCode: string;
  /** Tên hiển thị thân thiện trên trang phân quyền */
  name: string;
  /** Nhóm hành động để UI gom nhóm / lọc nhanh */
  action: PermissionAction;
  /** Mô tả ngắn giải thích phạm vi quyền */
  description?: string;
  /** Mặc định TENANT (chủ DN cấu hình). SYSTEM_ADMIN sẽ bị bỏ qua khỏi trang cấu hình DN */
  scope?: 'TENANT' | 'SYSTEM_ADMIN';
  /** Thứ tự hiển thị ưu tiên trong nhóm */
  sortOrder?: number;
}

/**
 * Decorator gắn tại handler hoặc controller để:
 * 1) Tự động đồng bộ chức năng vào PermissionCatalog khi server khởi động.
 * 2) Bảo vệ endpoint bằng PermissionGuard theo vai trò doanh nghiệp.
 */
export const RequirePermission = (
  ...permissions: RequirePermissionMetadata[]
) => SetMetadata(REQUIRE_PERMISSION_KEY, permissions);
