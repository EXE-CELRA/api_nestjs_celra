export interface InitialCatalogGroupSeed {
  code: string;
  name: string;
  description: string;
  allowTenant: boolean;
  isSystem: boolean;
  sortOrder: number;
}

export interface InitialCatalogItemSeed {
  groupCode: string;
  code: string;
  name: string;
  description?: string;
  color?: string;
  icon?: string;
  metadata?: Record<string, unknown>;
  sortOrder: number;
  isSystem: boolean;
}

export const INITIAL_CATALOG_GROUPS: InitialCatalogGroupSeed[] = [];

export const INITIAL_CATALOG_ITEMS: InitialCatalogItemSeed[] = [];
