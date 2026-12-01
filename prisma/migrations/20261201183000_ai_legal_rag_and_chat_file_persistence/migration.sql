-- Safe additive migration for CELRA AI Legal Grounding, LegalArticle FTS, Rule traceability, and ChatAttachment persistence.
-- Preserves all existing data without truncation or destructive enum drops.

-- 1. Extend quy_tac_tuan_thu (Rule)
ALTER TABLE "quy_tac_tuan_thu"
  ADD COLUMN IF NOT EXISTS "id_van_ban_nguon" TEXT,
  ADD COLUMN IF NOT EXISTS "id_dieu_khoan_nguon" TEXT,
  ADD COLUMN IF NOT EXISTS "hieu_luc_tu_ngay" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "het_hieu_luc_tu_ngay" TIMESTAMP(3);

-- 2. Extend van_ban_phap_luat (LegalDocument)
-- Existing unverified records safely default to 'unverified' instead of assuming validity.
ALTER TABLE "van_ban_phap_luat"
  ADD COLUMN IF NOT EXISTS "loai_van_ban" TEXT,
  ADD COLUMN IF NOT EXISTS "trang_thai_xac_minh_hieu_luc" TEXT NOT NULL DEFAULT 'unverified',
  ADD COLUMN IF NOT EXISTS "hieu_luc_tu_ngay" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "het_hieu_luc_tu_ngay" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "toan_van" TEXT,
  ADD COLUMN IF NOT EXISTS "sua_doi_bo_sung_cho" JSONB DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS "bi_sua_doi_bo_sung_boi" JSONB DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS "thoi_gian_xac_minh_nguon" TIMESTAMP(3);

ALTER TABLE "van_ban_phap_luat"
  ALTER COLUMN "tinh_trang_hieu_luc" SET DEFAULT 'Chưa xác minh';

CREATE INDEX IF NOT EXISTS "van_ban_phap_luat_trang_thai_xac_minh_hieu_luc_idx"
  ON "van_ban_phap_luat"("trang_thai_xac_minh_hieu_luc");

-- 3. Create dieu_khoan_phap_luat (LegalArticle)
CREATE TABLE IF NOT EXISTS "dieu_khoan_phap_luat" (
  "id" TEXT NOT NULL,
  "id_van_ban" TEXT NOT NULL,
  "so_dieu" TEXT NOT NULL,
  "tieu_de_dieu" TEXT,
  "so_khoan" TEXT,
  "so_diem" TEXT,
  "noi_dung" TEXT NOT NULL,
  "noi_dung_chuan_hoa" TEXT,
  "hieu_luc_tu_ngay" TIMESTAMP(3),
  "het_hieu_luc_tu_ngay" TIMESTAMP(3),
  "ngay_tao" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "ngay_cap_nhat" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "dieu_khoan_phap_luat_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "dieu_khoan_phap_luat_id_van_ban_idx"
  ON "dieu_khoan_phap_luat"("id_van_ban");

CREATE INDEX IF NOT EXISTS "dieu_khoan_phap_luat_so_dieu_idx"
  ON "dieu_khoan_phap_luat"("so_dieu");

CREATE INDEX IF NOT EXISTS "dieu_khoan_phap_luat_fts_idx"
  ON "dieu_khoan_phap_luat"
  USING GIN (
    to_tsvector(
      'simple',
      coalesce("so_dieu", '') || ' ' || coalesce("tieu_de_dieu", '') || ' ' || coalesce("noi_dung_chuan_hoa", "noi_dung")
    )
  );

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'dieu_khoan_phap_luat_id_van_ban_fkey'
  ) THEN
    ALTER TABLE "dieu_khoan_phap_luat"
      ADD CONSTRAINT "dieu_khoan_phap_luat_id_van_ban_fkey"
      FOREIGN KEY ("id_van_ban") REFERENCES "van_ban_phap_luat"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- 4. Create tep_dinh_kem_tro_chuyen (ChatAttachment)
CREATE TABLE IF NOT EXISTS "tep_dinh_kem_tro_chuyen" (
  "id" TEXT NOT NULL,
  "id_doanh_nghiep" TEXT NOT NULL,
  "id_nguoi_dung" TEXT NOT NULL,
  "id_cuoc_tro_chuyen" TEXT,
  "ten_tep" TEXT NOT NULL,
  "ten_tep_goc" TEXT NOT NULL,
  "loai_mime" TEXT NOT NULL,
  "kich_thuoc" INTEGER NOT NULL,
  "kich_thuoc_hien_thi" TEXT NOT NULL,
  "dinh_dang" TEXT NOT NULL,
  "noi_dung_trich_xuat" TEXT NOT NULL,
  "tom_tat_cau_truc" TEXT NOT NULL,
  "duong_dan_luu_tru" TEXT,
  "ngay_tai_len" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "tep_dinh_kem_tro_chuyen_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "tep_dinh_kem_tro_chuyen_org_user_conv_idx"
  ON "tep_dinh_kem_tro_chuyen"("id_doanh_nghiep", "id_nguoi_dung", "id_cuoc_tro_chuyen");

CREATE INDEX IF NOT EXISTS "tep_dinh_kem_tro_chuyen_org_uploaded_idx"
  ON "tep_dinh_kem_tro_chuyen"("id_doanh_nghiep", "ngay_tai_len");
