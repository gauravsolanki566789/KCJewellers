-- Old unique on (reseller, style, sku) — including case-insensitive *_ci — blocked multiple gold purities per SKU.
-- Do not scan pg_indexes with ILIKE '%sku%' (matches table name reseller_erp_design_skus and would drop the PK).

ALTER TABLE reseller_erp_design_skus
    DROP CONSTRAINT IF EXISTS reseller_erp_design_skus_reseller_user_id_style_id_sku_key;

DROP INDEX IF EXISTS idx_reseller_erp_design_skus_ci;
DROP INDEX IF EXISTS idx_reseller_erp_design_skus_style_sku_ci;

DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT indexname
    FROM pg_indexes
    WHERE schemaname = 'public'
      AND tablename = 'reseller_erp_design_skus'
      AND indexname NOT LIKE '%pkey'
      AND indexname <> 'idx_erp_design_skus_style_sku_purity'
      AND (
        indexname ILIKE '%\_ci' ESCAPE '\'
        OR indexname ILIKE '%\_ci\_%' ESCAPE '\'
        OR indexname LIKE 'reseller_erp_design_skus_reseller_user_id_style_id_sku%'
      )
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