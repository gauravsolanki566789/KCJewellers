-- Old unique on (reseller, style, sku) — including case-insensitive *_ci — blocked multiple gold purities per SKU.
ALTER TABLE reseller_erp_design_skus
    DROP CONSTRAINT IF EXISTS reseller_erp_design_skus_reseller_user_id_style_id_sku_key;

DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT indexname
    FROM pg_indexes
    WHERE tablename = 'reseller_erp_design_skus'
      AND indexdef ILIKE '%UNIQUE%'
      AND indexdef ILIKE '%sku%'
      AND indexdef NOT ILIKE '%purity%'
  LOOP
    EXECUTE format('DROP INDEX IF EXISTS %I', r.indexname);
  END LOOP;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_erp_design_skus_style_sku_purity
    ON reseller_erp_design_skus (
        reseller_user_id,
        style_id,
        upper(trim(sku)),
        coalesce(purity, -1::numeric)
    );
