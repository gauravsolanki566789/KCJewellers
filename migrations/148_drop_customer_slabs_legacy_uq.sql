-- Legacy UNIQUE (customer, metal, style, sku) without purity — PG may truncate the constraint name to *_me_key.

ALTER TABLE reseller_erp_customer_slabs
    DROP CONSTRAINT IF EXISTS reseller_erp_customer_slabs_reseller_user_id_customer_id_metal_type_style_code_sku_key;
ALTER TABLE reseller_erp_customer_slabs
    DROP CONSTRAINT IF EXISTS reseller_erp_customer_slabs_reseller_user_id_customer_id_me_key;

DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'reseller_erp_customer_slabs'
      AND c.contype = 'u'
      AND pg_get_constraintdef(c.oid) NOT ILIKE '%purity%'
      AND (
        c.conname LIKE 'reseller_erp_customer_slabs_reseller_user_id_customer_id%'
        OR pg_get_constraintdef(c.oid) ~* 'unique\s*\([^)]*sku[^)]*\)'
      )
      AND c.conname <> 'idx_erp_customer_slabs_unique_purity'
  LOOP
    EXECUTE format('ALTER TABLE reseller_erp_customer_slabs DROP CONSTRAINT IF EXISTS %I', r.conname);
  END LOOP;

  FOR r IN
    SELECT indexname
    FROM pg_indexes
    WHERE schemaname = 'public'
      AND tablename = 'reseller_erp_customer_slabs'
      AND indexname NOT LIKE '%pkey'
      AND indexname <> 'idx_erp_customer_slabs_unique_purity'
      AND indexdef ILIKE '%UNIQUE%'
      AND indexdef NOT ILIKE '%purity%'
      AND indexdef ILIKE '%sku%'
      AND indexdef NOT ILIKE '%upper(trim(sku))%'
  LOOP
    EXECUTE format('DROP INDEX IF EXISTS %I', r.indexname);
  END LOOP;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_erp_customer_slabs_unique_purity
    ON reseller_erp_customer_slabs (
        reseller_user_id,
        customer_id,
        upper(trim(metal_type)),
        upper(trim(style_code)),
        upper(trim(sku)),
        coalesce(purity, -1::numeric)
    );