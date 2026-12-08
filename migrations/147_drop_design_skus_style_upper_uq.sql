-- Production had uq_reseller_erp_design_skus_style_upper (style + upper(sku) without purity), blocking 91.7/75/37.5 rows.

ALTER TABLE reseller_erp_design_skus
    DROP CONSTRAINT IF EXISTS uq_reseller_erp_design_skus_style_upper;
ALTER TABLE reseller_erp_design_skus
    DROP CONSTRAINT IF EXISTS reseller_erp_design_skus_reseller_user_id_style_id_sku_key;

DROP INDEX IF EXISTS uq_reseller_erp_design_skus_style_upper;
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
        indexname = 'uq_reseller_erp_design_skus_style_upper'
        OR indexname ILIKE '%style%upper%'
        OR indexname ILIKE '%\_ci' ESCAPE '\'
        OR indexname ILIKE '%\_ci\_%' ESCAPE '\'
        OR indexname LIKE 'reseller_erp_design_skus_reseller_user_id_style_id_sku%'
      )
  LOOP
    EXECUTE format('DROP INDEX IF EXISTS %I', r.indexname);
  END LOOP;

  FOR r IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'reseller_erp_design_skus'
      AND c.contype = 'u'
      AND pg_get_constraintdef(c.oid) NOT ILIKE '%purity%'
      AND (
        c.conname = 'uq_reseller_erp_design_skus_style_upper'
        OR c.conname ILIKE '%style%upper%'
        OR pg_get_constraintdef(c.oid) ILIKE '%upper(trim(sku))%'
        OR pg_get_constraintdef(c.oid) ~* 'unique\s*\([^)]*style_id[^)]*sku[^)]*\)'
      )
  LOOP
    EXECUTE format(
      'ALTER TABLE reseller_erp_design_skus DROP CONSTRAINT IF EXISTS %I',
      r.conname
    );
  END LOOP;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_erp_design_skus_style_sku_purity
    ON reseller_erp_design_skus (
        reseller_user_id,
        style_id,
        upper(trim(sku)),
        coalesce(purity, -1::numeric)
    );