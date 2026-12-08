-- Design master: allow same style code for gold vs silver, and same SKU under multiple purities.
-- Customer slabs: optional purity + per-slab wastage + mc_type.

ALTER TABLE reseller_erp_design_styles
    DROP CONSTRAINT IF EXISTS reseller_erp_design_styles_reseller_user_id_style_code_key;

CREATE UNIQUE INDEX IF NOT EXISTS idx_erp_design_styles_reseller_code_metal
    ON reseller_erp_design_styles (
        reseller_user_id,
        upper(trim(style_code)),
        (
            CASE
                WHEN lower(coalesce(metal_type, '')) LIKE '%gold%' THEN 'gold'
                WHEN lower(coalesce(metal_type, '')) LIKE '%silver%' THEN 'silver'
                ELSE lower(trim(coalesce(metal_type, '')))
            END
        )
    );

ALTER TABLE reseller_erp_design_skus
    DROP CONSTRAINT IF EXISTS reseller_erp_design_skus_reseller_user_id_style_id_sku_key;

CREATE UNIQUE INDEX IF NOT EXISTS idx_erp_design_skus_style_sku_purity
    ON reseller_erp_design_skus (
        reseller_user_id,
        style_id,
        upper(trim(sku)),
        coalesce(purity, -1::numeric)
    );

ALTER TABLE reseller_erp_customer_slabs
    ADD COLUMN IF NOT EXISTS purity NUMERIC(8, 2),
    ADD COLUMN IF NOT EXISTS mc_type VARCHAR(32),
    ADD COLUMN IF NOT EXISTS wastage_pct_slab_r NUMERIC(12, 4),
    ADD COLUMN IF NOT EXISTS wastage_pct_slab_r1 NUMERIC(12, 4),
    ADD COLUMN IF NOT EXISTS wastage_pct_slab_w NUMERIC(12, 4),
    ADD COLUMN IF NOT EXISTS wastage_pct_slab_f NUMERIC(12, 4);

ALTER TABLE reseller_erp_customer_slabs
    DROP CONSTRAINT IF EXISTS reseller_erp_customer_slabs_reseller_user_id_customer_id_metal_type_style_code_sku_key;

CREATE UNIQUE INDEX IF NOT EXISTS idx_erp_customer_slabs_unique_purity
    ON reseller_erp_customer_slabs (
        reseller_user_id,
        customer_id,
        upper(trim(metal_type)),
        upper(trim(style_code)),
        upper(trim(sku)),
        coalesce(purity, -1::numeric)
    );
