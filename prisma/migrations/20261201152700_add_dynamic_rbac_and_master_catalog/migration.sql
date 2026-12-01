-- Migration: Bổ sung bảng phân quyền động (Dynamic RBAC), danh mục dùng chung (Master Catalog),
-- cột bat_buoc_doi_mat_khau trên nguoi_dung, id_vai_tro_doanh_nghiep trên thanh_vien_doanh_nghiep
-- và trạng thái suspended cho enum MembershipStatus.

-- 1. AlterEnum: MembershipStatus
ALTER TYPE "MembershipStatus" ADD VALUE IF NOT EXISTS 'suspended';

-- 2. AlterTable: nguoi_dung & thanh_vien_doanh_nghiep
ALTER TABLE "nguoi_dung"
ADD COLUMN IF NOT EXISTS "bat_buoc_doi_mat_khau" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "thanh_vien_doanh_nghiep"
ADD COLUMN IF NOT EXISTS "id_vai_tro_doanh_nghiep" TEXT;

-- 3. CreateTable: danh_muc_quyen_he_thong (PermissionCatalog)
CREATE TABLE IF NOT EXISTS "danh_muc_quyen_he_thong" (
    "id" TEXT NOT NULL,
    "ma_quyen" TEXT NOT NULL,
    "ma_nhom_chuc_nang" TEXT NOT NULL,
    "ten_nhom_chuc_nang" TEXT NOT NULL,
    "hanh_dong" TEXT NOT NULL,
    "ten_chuc_nang" TEXT NOT NULL,
    "mo_ta" TEXT,
    "thu_tu" INTEGER NOT NULL DEFAULT 100,
    "dang_hoat_dong" BOOLEAN NOT NULL DEFAULT true,
    "ngung_su_dung" BOOLEAN NOT NULL DEFAULT false,
    "ngay_tao" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ngay_cap_nhat" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "danh_muc_quyen_he_thong_pkey" PRIMARY KEY ("id")
);

-- 4. CreateTable: vai_tro_doanh_nghiep (OrganizationRole)
CREATE TABLE IF NOT EXISTS "vai_tro_doanh_nghiep" (
    "id" TEXT NOT NULL,
    "id_doanh_nghiep" TEXT NOT NULL,
    "ma_vai_tro" TEXT NOT NULL,
    "ten_vai_tro" TEXT NOT NULL,
    "mo_ta" TEXT,
    "vai_tro_nen_enum" "UserRole" NOT NULL DEFAULT 'staff',
    "vai_tro_mac_dinh" BOOLEAN NOT NULL DEFAULT false,
    "khoa_chinh_sua" BOOLEAN NOT NULL DEFAULT false,
    "dang_hoat_dong" BOOLEAN NOT NULL DEFAULT true,
    "phien_ban_quyen" INTEGER NOT NULL DEFAULT 1,
    "ngay_tao" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ngay_cap_nhat" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vai_tro_doanh_nghiep_pkey" PRIMARY KEY ("id")
);

-- 5. CreateTable: phan_quyen_vai_tro (OrganizationRolePermission)
CREATE TABLE IF NOT EXISTS "phan_quyen_vai_tro" (
    "id" TEXT NOT NULL,
    "id_vai_tro" TEXT NOT NULL,
    "ma_quyen" TEXT NOT NULL,
    "ngay_tao" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "phan_quyen_vai_tro_pkey" PRIMARY KEY ("id")
);

-- 6. CreateTable: nhom_danh_muc_dung_chung (MasterCatalogGroup)
CREATE TABLE IF NOT EXISTS "nhom_danh_muc_dung_chung" (
    "id" TEXT NOT NULL,
    "ma_nhom_danh_muc" TEXT NOT NULL,
    "ten_nhom_danh_muc" TEXT NOT NULL,
    "mo_ta" TEXT,
    "cho_phep_dn_tao" BOOLEAN NOT NULL DEFAULT true,
    "nhom_he_thong" BOOLEAN NOT NULL DEFAULT true,
    "thu_tu" INTEGER NOT NULL DEFAULT 100,
    "dang_hoat_dong" BOOLEAN NOT NULL DEFAULT true,
    "ngay_tao" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ngay_cap_nhat" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "nhom_danh_muc_dung_chung_pkey" PRIMARY KEY ("id")
);

-- 7. CreateTable: chi_tiet_danh_muc_dung_chung (MasterCatalogItem)
CREATE TABLE IF NOT EXISTS "chi_tiet_danh_muc_dung_chung" (
    "id" TEXT NOT NULL,
    "ma_nhom_danh_muc" TEXT NOT NULL,
    "pham_vi_doanh_nghiep" TEXT NOT NULL DEFAULT 'GLOBAL',
    "ma_muc" TEXT NOT NULL,
    "ten_muc" TEXT NOT NULL,
    "mo_ta" TEXT,
    "mau_sac" TEXT,
    "bieu_tuong" TEXT,
    "du_lieu_mo_rong" JSONB DEFAULT '{}',
    "thu_tu" INTEGER NOT NULL DEFAULT 100,
    "muc_he_thong" BOOLEAN NOT NULL DEFAULT false,
    "dang_hoat_dong" BOOLEAN NOT NULL DEFAULT true,
    "ngay_tao" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ngay_cap_nhat" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "chi_tiet_danh_muc_dung_chung_pkey" PRIMARY KEY ("id")
);

-- 8. CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "danh_muc_quyen_he_thong_ma_quyen_key"
ON "danh_muc_quyen_he_thong"("ma_quyen");

CREATE INDEX IF NOT EXISTS "danh_muc_quyen_he_thong_ma_nhom_chuc_nang_thu_tu_idx"
ON "danh_muc_quyen_he_thong"("ma_nhom_chuc_nang", "thu_tu");

CREATE INDEX IF NOT EXISTS "vai_tro_doanh_nghiep_id_doanh_nghiep_dang_hoat_dong_idx"
ON "vai_tro_doanh_nghiep"("id_doanh_nghiep", "dang_hoat_dong");

CREATE UNIQUE INDEX IF NOT EXISTS "vai_tro_doanh_nghiep_id_doanh_nghiep_ma_vai_tro_key"
ON "vai_tro_doanh_nghiep"("id_doanh_nghiep", "ma_vai_tro");

CREATE INDEX IF NOT EXISTS "phan_quyen_vai_tro_ma_quyen_idx"
ON "phan_quyen_vai_tro"("ma_quyen");

CREATE UNIQUE INDEX IF NOT EXISTS "phan_quyen_vai_tro_id_vai_tro_ma_quyen_key"
ON "phan_quyen_vai_tro"("id_vai_tro", "ma_quyen");

CREATE UNIQUE INDEX IF NOT EXISTS "nhom_danh_muc_dung_chung_ma_nhom_danh_muc_key"
ON "nhom_danh_muc_dung_chung"("ma_nhom_danh_muc");

CREATE INDEX IF NOT EXISTS "chi_tiet_danh_muc_dung_chung_ma_nhom_danh_muc_pham_vi_doanh_idx"
ON "chi_tiet_danh_muc_dung_chung"("ma_nhom_danh_muc", "pham_vi_doanh_nghiep", "dang_hoat_dong", "thu_tu");

CREATE UNIQUE INDEX IF NOT EXISTS "chi_tiet_danh_muc_dung_chung_ma_nhom_danh_muc_pham_vi_doanh_key"
ON "chi_tiet_danh_muc_dung_chung"("ma_nhom_danh_muc", "pham_vi_doanh_nghiep", "ma_muc");

CREATE INDEX IF NOT EXISTS "thanh_vien_doanh_nghiep_id_vai_tro_doanh_nghiep_idx"
ON "thanh_vien_doanh_nghiep"("id_vai_tro_doanh_nghiep");

-- 9. AddForeignKey
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'vai_tro_doanh_nghiep_id_doanh_nghiep_fkey'
    ) THEN
        ALTER TABLE "vai_tro_doanh_nghiep"
        ADD CONSTRAINT "vai_tro_doanh_nghiep_id_doanh_nghiep_fkey"
        FOREIGN KEY ("id_doanh_nghiep") REFERENCES "doanh_nghiep"("id")
        ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'thanh_vien_doanh_nghiep_id_vai_tro_doanh_nghiep_fkey'
    ) THEN
        ALTER TABLE "thanh_vien_doanh_nghiep"
        ADD CONSTRAINT "thanh_vien_doanh_nghiep_id_vai_tro_doanh_nghiep_fkey"
        FOREIGN KEY ("id_vai_tro_doanh_nghiep") REFERENCES "vai_tro_doanh_nghiep"("id")
        ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'phan_quyen_vai_tro_id_vai_tro_fkey'
    ) THEN
        ALTER TABLE "phan_quyen_vai_tro"
        ADD CONSTRAINT "phan_quyen_vai_tro_id_vai_tro_fkey"
        FOREIGN KEY ("id_vai_tro") REFERENCES "vai_tro_doanh_nghiep"("id")
        ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'phan_quyen_vai_tro_ma_quyen_fkey'
    ) THEN
        ALTER TABLE "phan_quyen_vai_tro"
        ADD CONSTRAINT "phan_quyen_vai_tro_ma_quyen_fkey"
        FOREIGN KEY ("ma_quyen") REFERENCES "danh_muc_quyen_he_thong"("ma_quyen")
        ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'chi_tiet_danh_muc_dung_chung_ma_nhom_danh_muc_fkey'
    ) THEN
        ALTER TABLE "chi_tiet_danh_muc_dung_chung"
        ADD CONSTRAINT "chi_tiet_danh_muc_dung_chung_ma_nhom_danh_muc_fkey"
        FOREIGN KEY ("ma_nhom_danh_muc") REFERENCES "nhom_danh_muc_dung_chung"("ma_nhom_danh_muc")
        ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;
