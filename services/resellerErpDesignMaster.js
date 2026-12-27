/**
 * ERP Design Master — style / SKU default calculation fields for stock autofill & bulk updates.
 */

function normKey(v) {
    return String(v || '')
        .trim()
        .toUpperCase();
}

function normStyleCodeKey(v) {
    return String(v || '')
        .trim()
        .toUpperCase()
        .replace(/\s+/g, ' ')
        .replace(/\s*>\s*/g, ' > ');
}

function normProductNameKey(v) {
    return String(v || '')
        .trim()
        .toUpperCase()
        .replace(/\s+/g, ' ');
}

function csvEscapeCell(v) {
    const s = v == null ? '' : String(v);
    if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
}

/** Drop style+SKU uniques that omit purity (incl. uq_reseller_erp_design_skus_style_upper on prod). */
async function dropLegacyDesignSkuUniqueRules(query) {
    await query(`
        ALTER TABLE reseller_erp_design_skus
            DROP CONSTRAINT IF EXISTS reseller_erp_design_skus_reseller_user_id_style_id_sku_key;
        ALTER TABLE reseller_erp_design_skus
            DROP CONSTRAINT IF EXISTS uq_reseller_erp_design_skus_style_upper;
        DROP INDEX IF EXISTS uq_reseller_erp_design_skus_style_upper;
        DROP INDEX IF EXISTS idx_reseller_erp_design_skus_ci;
        DROP INDEX IF EXISTS idx_reseller_erp_design_skus_style_sku_ci;
    `);
    await query(`
        DO $drop$
        DECLARE r record;
        BEGIN
          FOR r IN
            SELECT indexname
            FROM pg_indexes
            WHERE schemaname = ANY (current_schemas(false))
              AND tablename = 'reseller_erp_design_skus'
              AND indexname NOT LIKE '%pkey'
              AND indexname <> 'idx_erp_design_skus_style_sku_purity'
              AND (
                indexname = 'uq_reseller_erp_design_skus_style_upper'
                OR indexname ILIKE '%style%upper%'
                OR indexname ILIKE '%\\_ci' ESCAPE '\\'
                OR indexname ILIKE '%\\_ci\\_%' ESCAPE '\\'
                OR indexname LIKE 'reseller_erp_design_skus_reseller_user_id_style_id_sku%'
              )
          LOOP
            EXECUTE format('DROP INDEX IF EXISTS %I', r.indexname);
          END LOOP;

          FOR r IN
            SELECT c.conname
            FROM pg_constraint c
            JOIN pg_class t ON t.oid = c.conrelid
            WHERE t.relname = 'reseller_erp_design_skus'
              AND c.contype = 'u'
              AND pg_get_constraintdef(c.oid) NOT ILIKE '%purity%'
              AND (
                c.conname = 'uq_reseller_erp_design_skus_style_upper'
                OR c.conname ILIKE '%style%upper%'
                OR pg_get_constraintdef(c.oid) ILIKE '%upper(trim(sku))%'
                OR pg_get_constraintdef(c.oid) ~* 'unique\\s*\\([^)]*style_id[^)]*sku[^)]*\\)'
              )
          LOOP
            EXECUTE format(
              'ALTER TABLE reseller_erp_design_skus DROP CONSTRAINT IF EXISTS %I',
              r.conname
            );
          END LOOP;
        END
        $drop$;
    `);
}

async function ensureDesignSkuPurityUniqueIndex(query) {
    await dropLegacyDesignSkuUniqueRules(query);
    await query(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_erp_design_skus_style_sku_purity
            ON reseller_erp_design_skus (
                reseller_user_id,
                style_id,
                upper(trim(sku)),
                coalesce(purity, -1::numeric)
            );
    `);
}

async function ensureDesignMasterSchema(pool) {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS reseller_erp_design_styles (
            id SERIAL PRIMARY KEY,
            reseller_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            style_code VARCHAR(128) NOT NULL,
            style_name VARCHAR(255),
            metal_type VARCHAR(64),
            created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
            UNIQUE (reseller_user_id, style_code)
        );
        CREATE TABLE IF NOT EXISTS reseller_erp_design_skus (
            id SERIAL PRIMARY KEY,
            reseller_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            style_id INTEGER NOT NULL REFERENCES reseller_erp_design_styles(id) ON DELETE CASCADE,
            sku VARCHAR(128) NOT NULL,
            product_name VARCHAR(255),
            purity NUMERIC(8, 2),
            metal_type VARCHAR(64),
            wastage_pct NUMERIC(8, 2),
            mc_rate NUMERIC(12, 2),
            mc_rate_slab_r NUMERIC(12, 2),
            mc_rate_slab_w NUMERIC(12, 2),
            mc_rate_slab_f NUMERIC(12, 2),
            metal_slab_r_pct NUMERIC(8, 4),
            metal_slab_w_pct NUMERIC(8, 4),
            metal_slab_f_pct NUMERIC(8, 4),
            mc_type VARCHAR(32),
            invoice_item_name VARCHAR(255),
            hsn_code VARCHAR(32),
            created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
            UNIQUE (reseller_user_id, style_id, sku)
        );
    `);
    await pool.query(`
        ALTER TABLE reseller_erp_design_styles ADD COLUMN IF NOT EXISTS metal_type VARCHAR(64);
        ALTER TABLE reseller_erp_design_skus ADD COLUMN IF NOT EXISTS invoice_item_name VARCHAR(255);
        ALTER TABLE reseller_erp_design_skus ADD COLUMN IF NOT EXISTS hsn_code VARCHAR(32);
        ALTER TABLE reseller_erp_design_skus ADD COLUMN IF NOT EXISTS mc_rate_slab_r1 NUMERIC(12, 2);
        ALTER TABLE reseller_erp_design_skus ADD COLUMN IF NOT EXISTS metal_slab_r1_pct NUMERIC(8, 4);
        ALTER TABLE reseller_erp_design_skus ADD COLUMN IF NOT EXISTS fixed_price NUMERIC(12, 2);
        ALTER TABLE reseller_erp_design_skus ADD COLUMN IF NOT EXISTS product_names JSONB;
        ALTER TABLE reseller_erp_design_skus ADD COLUMN IF NOT EXISTS mrp_cost NUMERIC(14, 2);
        ALTER TABLE reseller_erp_design_skus ADD COLUMN IF NOT EXISTS metal_cost_pct NUMERIC(8, 4);
        ALTER TABLE reseller_erp_design_skus ADD COLUMN IF NOT EXISTS mc_cost NUMERIC(14, 2);
        ALTER TABLE reseller_erp_design_skus ADD COLUMN IF NOT EXISTS wastage_cost_pct NUMERIC(8, 4);
        CREATE TABLE IF NOT EXISTS reseller_erp_design_sku_sizes (
            id SERIAL PRIMARY KEY,
            reseller_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            sku_id INTEGER NOT NULL REFERENCES reseller_erp_design_skus(id) ON DELETE CASCADE,
            size_label VARCHAR(128) NOT NULL,
            fixed_price_mrp NUMERIC(12, 2),
            sort_order INTEGER NOT NULL DEFAULT 0,
            created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
            UNIQUE (sku_id, size_label)
        );
        CREATE INDEX IF NOT EXISTS idx_reseller_erp_design_sku_sizes_sku
            ON reseller_erp_design_sku_sizes (sku_id);
    `);
    try {
        await pool.query(`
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
        `);
        await ensureDesignSkuPurityUniqueIndex((sql, params) => pool.query(sql, params));
    } catch (e) {
        console.warn('design master purity uniqueness:', e.message);
    }
}

function metalBucketKey(raw) {
    const m = String(raw || '').trim().toLowerCase();
    if (m.includes('gold')) return 'gold';
    if (m.includes('silver')) return 'silver';
    return m;
}

function parseProductNames(raw) {
    if (!raw) return [];
    let list = raw;
    if (typeof raw === 'string') {
        try {
            list = JSON.parse(raw);
        } catch {
            return [];
        }
    }
    if (!Array.isArray(list)) return [];
    const seen = new Set();
    const out = [];
    for (const item of list) {
        const name = String(item?.name || item?.product_name || item || '').trim();
        if (!name) continue;
        const key = name.toUpperCase();
        if (seen.has(key)) continue;
        seen.add(key);
        const entry = {
            name,
            image_url: item?.image_url || item?.imageUrl || null,
        };
        const num = (k) => {
            const v = item?.[k];
            if (v == null || v === '') return null;
            const n = Number(v);
            return Number.isFinite(n) ? n : null;
        };
        if (item?.mc_rate != null) entry.mc_rate = num('mc_rate');
        if (item?.mc_type) entry.mc_type = String(item.mc_type);
        if (item?.wastage_pct != null) entry.wastage_pct = num('wastage_pct');
        if (item?.purity != null) entry.purity = num('purity');
        if (item?.metal_type) entry.metal_type = String(item.metal_type);
        if (item?.fixed_price != null) entry.fixed_price = num('fixed_price');
        if (Array.isArray(item?.sizes) && item.sizes.length) entry.sizes = item.sizes;
        if (Array.isArray(item?.box_options) && item.box_options.length) entry.box_options = item.box_options;
        if (Array.isArray(item?.finish_options) && item.finish_options.length) {
            entry.finish_options = item.finish_options;
        }
        out.push(entry);
    }
    return out;
}

function numOrNull(v) {
    if (v == null || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
}

function normalizeCatalogProductName(name) {
    return String(name || '')
        .trim()
        .replace(/\s+GP\s*$/i, '')
        .replace(/\s+STANDARD\s*$/i, '')
        .trim();
}

function detectFinishLabel(row) {
    const name = String(row.name || row.product_name || '').trim();
    const dg = String(row.design_group || '').trim();
    if (/\bGP\b/i.test(name) || /\bGP\b/i.test(dg)) return 'GP';
    if (/\bSTANDARD\b/i.test(name) || /\bSTANDARD\b/i.test(dg)) return 'Standard';
    return null;
}

/** Normalize catalogue labels for exact Style/SKU matching (spaces/underscores/hyphens). */
function normCatalogLabel(s) {
    return String(s || '')
        .toUpperCase()
        .replace(/[_-]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

/** Exact category (style) match — avoids SILVER GIFT matching SILVER GIFT ITEMS via LIKE. */
function styleCatalogExactSql(paramRef) {
    return `(
             ${paramRef} = ''
             OR UPPER(REPLACE(REPLACE(TRIM(wc.name), '_', ' '), '-', ' ')) = ${paramRef}
             OR UPPER(REPLACE(COALESCE(wc.slug, ''), '-', ' ')) = ${paramRef}
             OR UPPER(REPLACE(COALESCE(wc.slug, ''), '-', '_')) = REPLACE(${paramRef}, ' ', '_')
           )`;
}

/** Exact subcategory (SKU) match. */
function skuCatalogExactSql(paramRef) {
    return `(
             UPPER(REPLACE(REPLACE(TRIM(ws.name), ' ', '_'), '-', '_')) = ${paramRef}
             OR UPPER(REPLACE(REPLACE(TRIM(ws.name), '_', ' '), '-', ' ')) = REPLACE(${paramRef}, '_', ' ')
             OR UPPER(REPLACE(COALESCE(ws.slug, ''), '-', '_')) = ${paramRef}
             OR UPPER(REPLACE(COALESCE(ws.slug, ''), '-', ' ')) = REPLACE(${paramRef}, '_', ' ')
           )`;
}

function buildCatalogProductDetails(rows) {
    const groups = new Map();
    for (const row of rows) {
        const dg = String(row.design_group || '').trim();
        const baseName = dg || normalizeCatalogProductName(row.name || row.product_name) || 'ITEM';
        const groupKey = `${row.subcategory_id || ''}::${baseName.toUpperCase()}`;
        const bucket = groups.get(groupKey) || { name: baseName, rows: [] };
        bucket.rows.push(row);
        groups.set(groupKey, bucket);
    }

    const products = [];
    for (const { name, rows: groupRows } of groups.values()) {
        const image_url =
            groupRows.find((r) => r.image_url && String(r.image_url).trim())?.image_url || null;
        const lead = groupRows[0];
        const sizes = [];
        const sizeSeen = new Set();
        const boxOptions = [];
        const boxSeen = new Set();
        const finishOptions = [];
        const finishSeen = new Set();

        for (const r of groupRows) {
            const sizeLabel = String(r.size || r.weight_display || '').trim();
            if (sizeLabel) {
                const sk = sizeLabel.toUpperCase();
                if (!sizeSeen.has(sk)) {
                    sizeSeen.add(sk);
                    sizes.push({
                        size_label: sizeLabel,
                        net_weight: numOrNull(r.net_weight),
                        gross_weight: numOrNull(r.gross_weight),
                        mc_rate: numOrNull(r.mc_rate),
                        mc_type: r.mc_type || null,
                        wastage_pct: numOrNull(r.wastage_pct),
                        purity: numOrNull(r.purity),
                        fixed_price: numOrNull(r.fixed_price),
                        box_charges: numOrNull(r.box_charges),
                        stone_charges: numOrNull(r.stone_charges),
                    });
                }
            }

            const boxCharge = numOrNull(r.box_charges);
            const nameHint = `${r.name || ''} ${r.design_group || ''}`.toUpperCase();
            const looksLikeBoxVariant =
                (boxCharge != null && boxCharge > 0) ||
                /\bWITH\s*BOX\b/.test(nameHint) ||
                /\bWITHOUT\s*BOX\b/.test(nameHint);
            if (looksLikeBoxVariant) {
                const withoutKey = 'WITHOUT BOX';
                const withKey = 'WITH BOX';
                if (!boxSeen.has(withoutKey)) {
                    boxSeen.add(withoutKey);
                    const baseRow =
                        groupRows.find((x) => !numOrNull(x.box_charges) || numOrNull(x.box_charges) === 0) ||
                        r;
                    boxOptions.push({
                        label: 'Without box',
                        box_charges: 0,
                        fixed_price: numOrNull(baseRow.fixed_price),
                    });
                }
                if (!boxSeen.has(withKey) && boxCharge != null && boxCharge > 0) {
                    boxSeen.add(withKey);
                    boxOptions.push({
                        label: 'With box',
                        box_charges: boxCharge,
                        fixed_price: numOrNull(r.fixed_price),
                    });
                }
            }

            const finish = detectFinishLabel(r);
            if (finish) {
                const fk = finish.toUpperCase();
                if (!finishSeen.has(fk)) {
                    finishSeen.add(fk);
                    finishOptions.push({
                        label: finish,
                        stone_charges: numOrNull(r.stone_charges) || 0,
                        fixed_price: numOrNull(r.fixed_price),
                    });
                }
            }
        }

        const distinctBoxCharges = [
            ...new Set(groupRows.map((r) => numOrNull(r.box_charges) || 0)),
        ].sort((a, b) => a - b);
        const maxBoxCharge = Math.max(...distinctBoxCharges, 0);
        if (maxBoxCharge > 0 || distinctBoxCharges.length > 1) {
            const withoutKey = 'WITHOUT BOX';
            const withKey = 'WITH BOX';
            if (!boxSeen.has(withoutKey)) {
                const baseRow =
                    groupRows.find((x) => !numOrNull(x.box_charges) || numOrNull(x.box_charges) === 0) ||
                    groupRows[0];
                boxSeen.add(withoutKey);
                boxOptions.push({
                    label: 'Without box',
                    box_charges: 0,
                    fixed_price: numOrNull(baseRow.fixed_price),
                });
            }
            if (!boxSeen.has(withKey) && maxBoxCharge > 0) {
                const withRow =
                    groupRows.find((x) => (numOrNull(x.box_charges) || 0) === maxBoxCharge) ||
                    groupRows[0];
                boxSeen.add(withKey);
                boxOptions.push({
                    label: 'With box',
                    box_charges: maxBoxCharge,
                    fixed_price: numOrNull(withRow.fixed_price),
                });
            }
        }

        const distinctFixed = [
            ...new Map(
                groupRows
                    .map((r) => numOrNull(r.fixed_price))
                    .filter((p) => p != null && p > 0)
                    .map((p) => [p, p]),
            ).values(),
        ].sort((a, b) => a - b);
        if (finishOptions.length < 2 && distinctFixed.length >= 2) {
            const lower = distinctFixed[0];
            const upper = distinctFixed[distinctFixed.length - 1];
            const lowerRow =
                groupRows.find((r) => numOrNull(r.fixed_price) === lower) || groupRows[0];
            const upperRow =
                groupRows.find((r) => numOrNull(r.fixed_price) === upper) || groupRows[0];
            finishOptions.length = 0;
            finishSeen.clear();
            finishOptions.push({
                label: 'Standard',
                stone_charges: numOrNull(lowerRow.stone_charges) || 0,
                fixed_price: lower,
            });
            finishOptions.push({
                label: 'GP',
                stone_charges: numOrNull(upperRow.stone_charges) || 0,
                fixed_price: upper,
            });
            finishSeen.add('STANDARD');
            finishSeen.add('GP');
        }

        const product = {
            name,
            image_url,
            mc_rate: numOrNull(lead.mc_rate),
            mc_type: lead.mc_type || null,
            wastage_pct: numOrNull(lead.wastage_pct),
            purity: numOrNull(lead.purity),
            metal_type: lead.metal_type || 'silver',
            fixed_price: numOrNull(lead.fixed_price),
            net_weight: numOrNull(lead.net_weight),
        };
        if (sizes.length) product.sizes = sizes;
        if (boxOptions.length >= 2) product.box_options = boxOptions;
        if (finishOptions.length >= 2) product.finish_options = finishOptions;
        else if (finishOptions.length === 1 && sizes.length <= 1) {
            product.default_finish = finishOptions[0].label;
            product.stone_charges = finishOptions[0].stone_charges;
        }
        products.push(product);
    }

    products.sort((a, b) => a.name.localeCompare(b.name));
    return products;
}

/** Product-level slugs (e.g. god-frames-balaji-padmavathi-8.5) are not design SKUs. */
function isLikelyProductSlugSku(sku) {
    const s = String(sku || '').trim();
    if (!s) return true;
    const letters = s.replace(/[^A-Za-z]/g, '');
    // Jewellery catalogue SKUs are usually uppercase (GOLD FINGER-0.90, FOXTAIL -180).
    if (letters.length > 0 && letters === letters.toUpperCase()) return false;
    if (/[a-z]/.test(s) && s.includes('-')) return true;
    if (/\d+\.\d+/.test(s) && s.includes('-') && /[a-z]/.test(s)) return true;
    if ((s.match(/-/g) || []).length >= 3) return true;
    return false;
}

async function queryCatalogSkusForStyle(query, styleCode) {
    const styleNorm = normCatalogLabel(styleCode);
    const rows = await query(
        `SELECT DISTINCT TRIM(ws.name) AS sku
         FROM web_subcategories ws
         JOIN web_categories wc ON wc.id = ws.category_id
         WHERE EXISTS (
             SELECT 1 FROM web_products wp
             WHERE wp.subcategory_id = ws.id
               AND (wp.is_active IS NULL OR wp.is_active = true)
         )
           AND ${styleCatalogExactSql('$1')}
         ORDER BY TRIM(ws.name)`,
        [styleNorm],
    );
    return (rows || [])
        .map((r) => String(r.sku || '').trim())
        .filter((sku) => sku && !isLikelyProductSlugSku(sku));
}

async function queryCatalogRows(query, styleCode, sku) {
    const skuNorm = String(sku || '').toUpperCase().replace(/[\s-]+/g, '_');
    const styleNorm = normCatalogLabel(styleCode);
    return query(
        `SELECT
            wp.id, wp.subcategory_id, wp.sku, wp.barcode, wp.name, wp.size, wp.image_url,
            wp.design_group,
            wp.gross_weight::float AS gross_weight,
            wp.net_weight::float AS net_weight,
            wp.weight_display,
            wp.wastage_pct::float AS wastage_pct,
            wp.purity::float AS purity,
            wp.mc_rate::float AS mc_rate,
            wp.mc_type,
            COALESCE(wp.fixed_price, 0)::float AS fixed_price,
            COALESCE(wp.stone_charges, 0)::float AS stone_charges,
            COALESCE(wp.box_charges, 0)::float AS box_charges,
            COALESCE(wp.metal_type, 'silver') AS metal_type
         FROM web_products wp
         JOIN web_subcategories ws ON ws.id = wp.subcategory_id
         JOIN web_categories wc ON wc.id = ws.category_id
         WHERE (wp.is_active IS NULL OR wp.is_active = true)
           AND ${skuCatalogExactSql('$1')}
           AND ${styleCatalogExactSql('$2')}
         ORDER BY wp.design_group, wp.size, wp.name`,
        [skuNorm, styleNorm],
    );
}

function mapDesignSku(row) {
    if (!row) return null;
    return {
        id: row.id,
        style_id: row.style_id,
        style_code: row.style_code,
        style_name: row.style_name,
        sku: row.sku,
        product_name: row.product_name,
        product_names: parseProductNames(row.product_names),
        purity: row.purity != null ? Number(row.purity) : null,
        metal_type: row.metal_type,
        wastage_pct: row.wastage_pct != null ? Number(row.wastage_pct) : null,
        mc_rate: row.mc_rate != null ? Number(row.mc_rate) : null,
        mc_rate_slab_r: row.mc_rate_slab_r != null ? Number(row.mc_rate_slab_r) : null,
        mc_rate_slab_r1: row.mc_rate_slab_r1 != null ? Number(row.mc_rate_slab_r1) : null,
        mc_rate_slab_w: row.mc_rate_slab_w != null ? Number(row.mc_rate_slab_w) : null,
        mc_rate_slab_f: row.mc_rate_slab_f != null ? Number(row.mc_rate_slab_f) : null,
        metal_slab_r_pct: row.metal_slab_r_pct != null ? Number(row.metal_slab_r_pct) : null,
        metal_slab_r1_pct: row.metal_slab_r1_pct != null ? Number(row.metal_slab_r1_pct) : null,
        metal_slab_w_pct: row.metal_slab_w_pct != null ? Number(row.metal_slab_w_pct) : null,
        metal_slab_f_pct: row.metal_slab_f_pct != null ? Number(row.metal_slab_f_pct) : null,
        mc_type: row.mc_type,
        invoice_item_name: row.invoice_item_name,
        hsn_code: row.hsn_code,
        fixed_price: row.fixed_price != null ? Number(row.fixed_price) : null,
        mrp_cost: row.mrp_cost != null ? Number(row.mrp_cost) : null,
        metal_cost_pct: row.metal_cost_pct != null ? Number(row.metal_cost_pct) : null,
        mc_cost: row.mc_cost != null ? Number(row.mc_cost) : null,
        wastage_cost_pct: row.wastage_cost_pct != null ? Number(row.wastage_cost_pct) : null,
        size_variants: row.size_variants || undefined,
    };
}

async function loadSkuSizes(query, skuId, resellerUserId) {
    const rows = await query(
        `SELECT id, size_label, fixed_price_mrp, sort_order
         FROM reseller_erp_design_sku_sizes
         WHERE sku_id = $1 AND reseller_user_id = $2
         ORDER BY sort_order, id`,
        [skuId, resellerUserId],
    );
    return rows.map((r) => ({
        id: r.id,
        size_label: r.size_label,
        fixed_price_mrp: r.fixed_price_mrp != null ? Number(r.fixed_price_mrp) : null,
        sort_order: r.sort_order,
    }));
}

async function importStyleCatalogFromWeb(query, resellerUserId, styleId) {
    const styleRows = await query(
        `SELECT id, style_code FROM reseller_erp_design_styles
         WHERE id = $1 AND reseller_user_id = $2 LIMIT 1`,
        [styleId, resellerUserId],
    );
    if (!styleRows.length) throw new Error('Style not found');
    const styleCode = String(styleRows[0].style_code || '').trim();
    const skus = await queryCatalogSkusForStyle(query, styleCode);
    let skusCreated = 0;
    let skusUpdated = 0;
    for (const sku of skus) {
        const skuNorm = normKey(sku);
        if (!skuNorm) continue;
        let skuRows = await query(
            `SELECT id FROM reseller_erp_design_skus
             WHERE style_id = $1 AND reseller_user_id = $2 AND upper(trim(sku)) = $3
             LIMIT 1`,
            [styleId, resellerUserId, skuNorm],
        );
        let skuId;
        if (!skuRows.length) {
            const ins = await query(
                `INSERT INTO reseller_erp_design_skus (reseller_user_id, style_id, sku)
                 VALUES ($1, $2, $3) RETURNING id`,
                [resellerUserId, styleId, sku.trim()],
            );
            skuId = ins[0].id;
            skusCreated += 1;
        } else {
            skuId = skuRows[0].id;
        }
        const catalogRows = await queryCatalogRows(query, styleCode, sku);
        const products = buildCatalogProductDetails(catalogRows);
        if (!products.length) continue;
        const lead = products[0];
        await query(
            `UPDATE reseller_erp_design_skus SET
                product_names = $1::jsonb,
                mc_rate = COALESCE($2::float, mc_rate),
                mc_type = COALESCE(NULLIF($3::text, ''), mc_type),
                wastage_pct = COALESCE($4::float, wastage_pct),
                purity = COALESCE($5::float, purity),
                metal_type = COALESCE(NULLIF($6::text, ''), metal_type),
                updated_at = CURRENT_TIMESTAMP
             WHERE id = $7 AND reseller_user_id = $8`,
            [
                JSON.stringify(products),
                lead.mc_rate,
                lead.mc_type || null,
                lead.wastage_pct,
                lead.purity,
                lead.metal_type || 'silver',
                skuId,
                resellerUserId,
            ],
        );
        skusUpdated += 1;
    }
    return {
        style_code: styleCode,
        skuCount: skus.length,
        skusCreated,
        skusUpdated,
    };
}

async function loadDesignMasterTreeForOffline(query, resellerUserId) {
    const styles = await query(
        `SELECT id, style_code, style_name
         FROM reseller_erp_design_styles
         WHERE reseller_user_id = $1
         ORDER BY style_code`,
        [resellerUserId],
    );
    const skus = await query(
        `SELECT sk.id, sk.style_id, sk.sku, sk.product_name, sk.product_names,
                sk.purity, sk.metal_type, sk.wastage_pct, sk.mc_rate,
                sk.mc_rate_slab_r, sk.mc_rate_slab_r1, sk.mc_rate_slab_w, sk.mc_rate_slab_f,
                sk.metal_slab_r_pct, sk.metal_slab_r1_pct, sk.metal_slab_w_pct, sk.metal_slab_f_pct,
                sk.mc_type, sk.invoice_item_name, sk.hsn_code, sk.fixed_price,
                sk.mrp_cost, sk.metal_cost_pct, sk.mc_cost, sk.wastage_cost_pct,
                ds.style_code
         FROM reseller_erp_design_skus sk
         JOIN reseller_erp_design_styles ds ON ds.id = sk.style_id
         WHERE sk.reseller_user_id = $1
         ORDER BY ds.style_code, sk.sku`,
        [resellerUserId],
    );
    const byStyle = Object.create(null);
    for (const s of styles) {
        byStyle[s.id] = {
            id: s.id,
            style_code: s.style_code,
            style_name: s.style_name,
            skus: [],
        };
    }
    for (const row of skus) {
        const style = byStyle[row.style_id];
        if (!style) continue;
        style.skus.push(mapDesignSku(row));
    }
    return Object.values(byStyle);
}

async function loadBillingCatalogForInvoiceItem(query, resellerUserId, invoiceItem) {
    const norm = String(invoiceItem || '').trim().toUpperCase();
    if (!norm) return [];
    const rows = await query(
        `SELECT ds.style_code, sk.sku, sk.product_name, sk.product_names, sk.invoice_item_name
         FROM reseller_erp_design_styles ds
         JOIN reseller_erp_design_skus sk
           ON sk.style_id = ds.id AND sk.reseller_user_id = ds.reseller_user_id
         WHERE ds.reseller_user_id = $1
           AND upper(trim(coalesce(sk.invoice_item_name, ''))) = $2
         ORDER BY ds.style_code, sk.sku`,
        [resellerUserId, norm],
    );
    const byStyle = Object.create(null);
    for (const r of rows) {
        const code = r.style_code;
        if (!byStyle[code]) byStyle[code] = { style_code: code, skus: [] };
        const skuKey = String(r.sku || '').trim().toUpperCase();
        if (byStyle[code].skus.some((s) => String(s.sku).trim().toUpperCase() === skuKey)) continue;
        byStyle[code].skus.push({
            sku: r.sku,
            product_name: r.product_name,
            product_names: parseProductNames(r.product_names),
        });
    }
    return Object.values(byStyle);
}

async function loadAllBillingCatalogsForOffline(query, resellerUserId, invoiceItems) {
    const names = new Set();
    for (const it of invoiceItems || []) {
        const n = String(it?.name || '').trim();
        if (n) names.add(n.toUpperCase());
    }
    const fromDb = await query(
        `SELECT DISTINCT upper(trim(invoice_item_name)) AS name
         FROM reseller_erp_design_skus
         WHERE reseller_user_id = $1 AND trim(coalesce(invoice_item_name, '')) <> ''`,
        [resellerUserId],
    );
    for (const row of fromDb || []) {
        if (row.name) names.add(String(row.name).trim().toUpperCase());
    }
    const out = Object.create(null);
    for (const upper of names) {
        const catalog = await loadBillingCatalogForInvoiceItem(query, resellerUserId, upper);
        const displayName =
            (invoiceItems || []).find((it) => it.name.trim().toUpperCase() === upper)?.name || upper;
        out[displayName] = catalog;
    }
    return out;
}

function metalHintMatches(mt, styleMt, hintRaw) {
    const hint = String(hintRaw || '')
        .toLowerCase()
        .replace(/[^a-z]/g, '');
    if (!hint) return true;
    const m = `${mt || ''} ${styleMt || ''}`.toLowerCase();
    if (hint.startsWith('gold')) return m.includes('gold');
    if (hint.startsWith('silver')) return m.includes('silver');
    return true;
}

function purityHintMatches(rowPurity, purityHint) {
    if (purityHint == null || purityHint === '') return true;
    const want = Number(purityHint);
    if (!Number.isFinite(want)) return true;
    const have = rowPurity != null ? Number(rowPurity) : null;
    if (have == null || !Number.isFinite(have)) return false;
    if (Math.abs(have - want) < 0.0001) return true;
    const scale = (p) => (p >= 100 && p <= 999 && Number.isInteger(p) ? p / 10 : p);
    const hs = scale(have);
    const ws = scale(want);
    if (hs !== have || ws !== want) return Math.abs(hs - ws) < 0.05;
    return false;
}

function pickDesignSkuRow(rows, jewelleryMetalHint, purityHint) {
    if (!rows.length) return null;
    const hint = String(jewelleryMetalHint || '').trim();
    const metalRows = rows.filter((r) => metalHintMatches(r.metal_type, r.style_metal_type, hint));
    // A silver scan must not fall through to the gold SKU of the same name.
    if (hint && !metalRows.length) return null;
    const pool = hint ? metalRows : rows;
    const wantPurity =
        purityHint != null && purityHint !== '' && Number.isFinite(Number(purityHint))
            ? Number(purityHint)
            : null;
    if (wantPurity != null) {
        const purityRows = pool.filter((r) => purityHintMatches(r.purity, wantPurity));
        if (purityRows.length) return purityRows[0];
        return null;
    }
    const purityRows = pool.filter((r) => purityHintMatches(r.purity, purityHint));
    return (purityRows.length ? purityRows : pool)[0];
}

async function lookupDesignDefaultsBySku(query, resellerUserId, sku, jewelleryMetalHint, purityHint) {
    const sk = normKey(sku);
    if (!sk) return null;
    const rows = await query(
        `SELECT ds.id AS style_id, ds.style_code, ds.style_name, ds.metal_type AS style_metal_type,
                sk.id, sk.sku, sk.product_name, sk.product_names, sk.purity, sk.metal_type,
                sk.wastage_pct, sk.mc_rate, sk.mc_rate_slab_r, sk.mc_rate_slab_r1, sk.mc_rate_slab_w, sk.mc_rate_slab_f,
                sk.metal_slab_r_pct, sk.metal_slab_r1_pct, sk.metal_slab_w_pct, sk.metal_slab_f_pct, sk.mc_type,
                sk.invoice_item_name, sk.hsn_code, sk.fixed_price,
                sk.mrp_cost, sk.metal_cost_pct, sk.mc_cost, sk.wastage_cost_pct
         FROM reseller_erp_design_styles ds
         JOIN reseller_erp_design_skus sk ON sk.style_id = ds.id AND sk.reseller_user_id = ds.reseller_user_id
         WHERE ds.reseller_user_id = $1 AND upper(trim(sk.sku)) = $2
         ORDER BY ds.style_code ASC, sk.purity NULLS LAST, sk.id ASC`,
        [resellerUserId, sk],
    );
    if (!rows.length) return null;
    const pick = pickDesignSkuRow(rows, jewelleryMetalHint, purityHint);
    if (!pick) return null;
    const mapped = mapDesignSku(pick);
    mapped.style_code = pick.style_code;
    mapped.size_variants = await loadSkuSizes(query, mapped.id, resellerUserId);
    return mapped;
}

/**
 * When stock/PV Excel has style + product name but no SKU, resolve SKU from design master.
 * Returns trimmed SKU string or null.
 */
async function lookupSkuByStyleAndProductName(
    query,
    resellerUserId,
    styleCode,
    productName,
    jewelleryMetalHint,
    purityHint,
) {
    const sc = normStyleCodeKey(styleCode);
    const pn = normProductNameKey(productName);
    if (!sc || !pn) return null;
    const rows = await query(
        `SELECT ds.style_code, ds.metal_type AS style_metal_type,
                sk.id, sk.sku, sk.product_name, sk.product_names, sk.purity, sk.metal_type
         FROM reseller_erp_design_styles ds
         JOIN reseller_erp_design_skus sk ON sk.style_id = ds.id AND sk.reseller_user_id = ds.reseller_user_id
         WHERE ds.reseller_user_id = $1`,
        [resellerUserId],
    );
    const styleRows = rows.filter((r) => normStyleCodeKey(r.style_code) === sc);
    if (!styleRows.length) return null;
    const matches = [];
    for (const r of styleRows) {
        if (isLikelyProductSlugSku(r.sku)) continue;
        if (normProductNameKey(r.product_name) === pn) {
            matches.push(r);
            continue;
        }
        const names = parseProductNames(r.product_names);
        for (const item of names) {
            if (normProductNameKey(item?.name) === pn) {
                matches.push(r);
                break;
            }
        }
    }
    if (!matches.length) return null;
    if (matches.length === 1) return String(matches[0].sku || '').trim() || null;
    const pick = pickDesignSkuRow(matches, jewelleryMetalHint, purityHint);
    const row = pick || matches[0];
    return String(row?.sku || '').trim() || null;
}

async function lookupDesignDefaults(query, resellerUserId, styleCode, sku, jewelleryMetalHint, purityHint) {
    const sc = normKey(styleCode);
    const sk = normKey(sku);
    if (!sc || !sk) return null;
    const rows = await query(
        `SELECT ds.id AS style_id, ds.style_code, ds.style_name, ds.metal_type AS style_metal_type,
                sk.id, sk.sku, sk.product_name, sk.product_names, sk.purity, sk.metal_type,
                sk.wastage_pct, sk.mc_rate, sk.mc_rate_slab_r, sk.mc_rate_slab_r1, sk.mc_rate_slab_w, sk.mc_rate_slab_f,
                sk.metal_slab_r_pct, sk.metal_slab_r1_pct, sk.metal_slab_w_pct, sk.metal_slab_f_pct, sk.mc_type,
                sk.invoice_item_name, sk.hsn_code, sk.fixed_price,
                sk.mrp_cost, sk.metal_cost_pct, sk.mc_cost, sk.wastage_cost_pct
         FROM reseller_erp_design_styles ds
         JOIN reseller_erp_design_skus sk ON sk.style_id = ds.id AND sk.reseller_user_id = ds.reseller_user_id
         WHERE ds.reseller_user_id = $1
           AND upper(trim(ds.style_code)) = $2
           AND upper(trim(sk.sku)) = $3
         ORDER BY sk.purity NULLS LAST, sk.id ASC`,
        [resellerUserId, sc, sk],
    );
    if (!rows.length) return null;
    const pick = pickDesignSkuRow(rows, jewelleryMetalHint, purityHint);
    if (!pick) return null;
    const mapped = mapDesignSku(pick);
    mapped.size_variants = await loadSkuSizes(query, mapped.id, resellerUserId);
    return mapped;
}

function resolveDesignSkuProductName(defaults) {
    if (!defaults) return null;
    const direct = String(defaults.product_name || '').trim();
    if (direct) return direct.slice(0, 255);
    const names = parseProductNames(defaults.product_names);
    if (names.length === 1) {
        const n = String(names[0]?.name || '').trim();
        if (n) return n.slice(0, 255);
    }
    return null;
}

function applyDesignDefaultsToPiece(piece, defaults) {
    if (!piece || !defaults) return piece;
    const fill = (key, val) => {
        if (val == null || val === '') return;
        if (piece[key] == null || piece[key] === '') piece[key] = val;
    };
    const productName = resolveDesignSkuProductName(defaults);
    if (productName) fill('product_name', productName);
    else fill('product_name', defaults.product_name);
    fill('purity', defaults.purity);
    fill('metal_type', defaults.metal_type);
    fill('wastage_pct', defaults.wastage_pct);
    fill('mc_rate', defaults.mc_rate);
    fill('mc_rate_slab_r', defaults.mc_rate_slab_r);
    fill('mc_rate_slab_r1', defaults.mc_rate_slab_r1);
    fill('mc_rate_slab_w', defaults.mc_rate_slab_w);
    fill('mc_rate_slab_f', defaults.mc_rate_slab_f);
    fill('metal_slab_r_pct', defaults.metal_slab_r_pct);
    fill('metal_slab_r1_pct', defaults.metal_slab_r1_pct);
    fill('metal_slab_w_pct', defaults.metal_slab_w_pct);
    fill('metal_slab_f_pct', defaults.metal_slab_f_pct);
    fill('mc_type', defaults.mc_type);
    fill('invoice_item_name', defaults.invoice_item_name);
    fill('hsn_code', defaults.hsn_code);
    return piece;
}

function parseCostFraction(raw) {
    if (raw == null || raw === '') return null;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) return null;
    if (n > 1) return Math.min(1, n / 100);
    return n;
}

function parseCostAmount(raw) {
    if (raw == null || raw === '') return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
}

/** Persist optional Excel cost columns onto the matching design-master SKU (source of truth). */
async function upsertDesignSkuCostsFromExcel(query, resellerUserId, piece) {
    if (!piece) return null;
    const styleCode = String(piece.style_code || '').trim();
    const sku = String(piece.sku || '').trim();
    if (!styleCode || !sku) return null;
    const mrpCost = parseCostAmount(piece.mrp_cost);
    const metalCostPct = parseCostFraction(piece.metal_cost_pct);
    const mcCost = parseCostAmount(piece.mc_cost);
    const wastageCostPct = parseCostFraction(piece.wastage_cost_pct);
    if (mrpCost == null && metalCostPct == null && mcCost == null && wastageCostPct == null) {
        return null;
    }
    let styleRows = await query(
        `SELECT id FROM reseller_erp_design_styles
         WHERE reseller_user_id = $1 AND upper(trim(style_code)) = upper(trim($2))
         LIMIT 1`,
        [resellerUserId, styleCode],
    );
    let styleId = styleRows[0]?.id;
    if (!styleId) {
        const ins = await query(
            `INSERT INTO reseller_erp_design_styles (reseller_user_id, style_code, style_name, metal_type)
             VALUES ($1, $2, $2, $3) RETURNING id`,
            [resellerUserId, styleCode.slice(0, 128), piece.metal_type ? String(piece.metal_type).slice(0, 64) : null],
        );
        styleId = ins[0].id;
    }
    const rows = await query(
        `INSERT INTO reseller_erp_design_skus (
            reseller_user_id, style_id, sku, product_name, metal_type,
            mrp_cost, metal_cost_pct, mc_cost, wastage_cost_pct
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (reseller_user_id, style_id, sku) DO UPDATE SET
            mrp_cost = COALESCE(EXCLUDED.mrp_cost, reseller_erp_design_skus.mrp_cost),
            metal_cost_pct = COALESCE(EXCLUDED.metal_cost_pct, reseller_erp_design_skus.metal_cost_pct),
            mc_cost = COALESCE(EXCLUDED.mc_cost, reseller_erp_design_skus.mc_cost),
            wastage_cost_pct = COALESCE(EXCLUDED.wastage_cost_pct, reseller_erp_design_skus.wastage_cost_pct),
            updated_at = CURRENT_TIMESTAMP
         RETURNING id`,
        [
            resellerUserId,
            styleId,
            sku.slice(0, 128),
            piece.product_name ? String(piece.product_name).slice(0, 255) : null,
            piece.metal_type ? String(piece.metal_type).slice(0, 64) : null,
            mrpCost,
            metalCostPct,
            mcCost,
            wastageCostPct,
        ],
    );
    return rows[0]?.id || null;
}

async function propagateDesignSkuToStock(query, resellerUserId, designSkuId) {
    const rows = await query(
        `SELECT sk.*, ds.style_code
         FROM reseller_erp_design_skus sk
         JOIN reseller_erp_design_styles ds ON ds.id = sk.style_id
         WHERE sk.id = $1 AND sk.reseller_user_id = $2`,
        [designSkuId, resellerUserId],
    );
    if (!rows.length) return 0;
    const d = rows[0];
    const canonicalProductName = resolveDesignSkuProductName(mapDesignSku(d));
    const res = await query(
        `UPDATE reseller_erp_stock_pieces SET
            product_name = CASE
                WHEN $17::text IS NOT NULL AND trim($17::text) <> '' THEN $17::text
                ELSE product_name
            END,
            wastage_pct = COALESCE($1, wastage_pct),
            mc_rate = COALESCE($2, mc_rate),
            mc_rate_slab_r = COALESCE($3, mc_rate_slab_r),
            mc_rate_slab_r1 = COALESCE($4, mc_rate_slab_r1),
            mc_rate_slab_w = COALESCE($5, mc_rate_slab_w),
            mc_rate_slab_f = COALESCE($6, mc_rate_slab_f),
            metal_slab_r_pct = COALESCE($7, metal_slab_r_pct),
            metal_slab_r1_pct = COALESCE($8, metal_slab_r1_pct),
            metal_slab_w_pct = COALESCE($9, metal_slab_w_pct),
            metal_slab_f_pct = COALESCE($10, metal_slab_f_pct),
            mc_type = COALESCE($11, mc_type),
            purity = COALESCE($12, purity),
            metal_type = COALESCE($13, metal_type),
            updated_at = NOW()
         WHERE reseller_user_id = $14
           AND upper(trim(style_code)) = upper(trim($15))
           AND upper(trim(sku)) = upper(trim($16))`,
        [
            d.wastage_pct,
            d.mc_rate,
            d.mc_rate_slab_r,
            d.mc_rate_slab_r1,
            d.mc_rate_slab_w,
            d.mc_rate_slab_f,
            d.metal_slab_r_pct,
            d.metal_slab_r1_pct,
            d.metal_slab_w_pct,
            d.metal_slab_f_pct,
            d.mc_type,
            d.purity,
            d.metal_type,
            resellerUserId,
            d.style_code,
            d.sku,
            canonicalProductName,
        ],
    );
    return res.length || res.rowCount || 0;
}

async function seedDesignMasterFromStock(query, resellerUserId, opts = {}) {
    const overwrite = !!opts.overwrite;
    const batchId = opts.batch_id ? String(opts.batch_id).trim() : null;
    const params = [resellerUserId];
    let batchFilter = '';
    if (batchId) {
        params.push(batchId);
        batchFilter = ' AND batch_id = $2::uuid';
    }
    const rows = await query(
        `SELECT DISTINCT ON (upper(trim(style_code)), upper(trim(sku)))
            style_code, sku, product_name, purity, metal_type,
            wastage_pct, mc_rate, mc_rate_slab_r, mc_rate_slab_r1, mc_rate_slab_w, mc_rate_slab_f,
            metal_slab_r_pct, metal_slab_r1_pct, metal_slab_w_pct, metal_slab_f_pct, mc_type
         FROM reseller_erp_stock_pieces
         WHERE reseller_user_id = $1
           AND style_code IS NOT NULL AND trim(style_code) <> ''
           AND sku IS NOT NULL AND trim(sku) <> ''
           ${batchFilter}
         ORDER BY upper(trim(style_code)), upper(trim(sku)), updated_at DESC`,
        params,
    );

    let stylesCreated = 0;
    let skusCreated = 0;
    let skusUpdated = 0;
    let skipped = 0;

    for (const row of rows) {
        const styleCode = String(row.style_code).trim().slice(0, 128);
        const sku = String(row.sku).trim().slice(0, 128);
        if (!styleCode || !sku || isLikelyProductSlugSku(sku)) {
            skipped += 1;
            continue;
        }

        let styleRows = await query(
            `SELECT id FROM reseller_erp_design_styles
             WHERE reseller_user_id = $1 AND upper(trim(style_code)) = upper(trim($2))`,
            [resellerUserId, styleCode],
        );
        let styleId = styleRows[0]?.id;
        if (!styleId) {
            const ins = await query(
                `INSERT INTO reseller_erp_design_styles (reseller_user_id, style_code, style_name)
                 VALUES ($1, $2, $2) RETURNING id`,
                [resellerUserId, styleCode],
            );
            styleId = ins[0].id;
            stylesCreated += 1;
        }

        const existingSku = await query(
            `SELECT id FROM reseller_erp_design_skus
             WHERE reseller_user_id = $1 AND style_id = $2 AND upper(trim(sku)) = upper(trim($3))`,
            [resellerUserId, styleId, sku],
        );

        const vals = [
            row.product_name ? String(row.product_name).slice(0, 255) : null,
            row.purity != null ? Number(row.purity) : null,
            row.metal_type ? String(row.metal_type).slice(0, 64) : null,
            row.wastage_pct != null ? Number(row.wastage_pct) : null,
            row.mc_rate != null ? Number(row.mc_rate) : null,
            row.mc_rate_slab_r != null ? Number(row.mc_rate_slab_r) : null,
            row.mc_rate_slab_r1 != null ? Number(row.mc_rate_slab_r1) : null,
            row.mc_rate_slab_w != null ? Number(row.mc_rate_slab_w) : null,
            row.mc_rate_slab_f != null ? Number(row.mc_rate_slab_f) : null,
            row.metal_slab_r_pct != null ? Number(row.metal_slab_r_pct) : null,
            row.metal_slab_r1_pct != null ? Number(row.metal_slab_r1_pct) : null,
            row.metal_slab_w_pct != null ? Number(row.metal_slab_w_pct) : null,
            row.metal_slab_f_pct != null ? Number(row.metal_slab_f_pct) : null,
            row.mc_type ? String(row.mc_type).slice(0, 32) : null,
        ];

        if (!existingSku.length) {
            await query(
                `INSERT INTO reseller_erp_design_skus (
                    reseller_user_id, style_id, sku, product_name, purity, metal_type,
                    wastage_pct, mc_rate, mc_rate_slab_r, mc_rate_slab_r1, mc_rate_slab_w, mc_rate_slab_f,
                    metal_slab_r_pct, metal_slab_r1_pct, metal_slab_w_pct, metal_slab_f_pct, mc_type
                 ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
                [resellerUserId, styleId, sku, ...vals],
            );
            skusCreated += 1;
        } else if (overwrite) {
            await query(
                `UPDATE reseller_erp_design_skus SET
                    product_name = $1, purity = $2, metal_type = $3, wastage_pct = $4,
                    mc_rate = $5, mc_rate_slab_r = $6, mc_rate_slab_r1 = $7, mc_rate_slab_w = $8, mc_rate_slab_f = $9,
                    metal_slab_r_pct = $10, metal_slab_r1_pct = $11, metal_slab_w_pct = $12, metal_slab_f_pct = $13,
                    mc_type = $14, updated_at = CURRENT_TIMESTAMP
                 WHERE id = $15`,
                [...vals, existingSku[0].id],
            );
            skusUpdated += 1;
        } else {
            await query(
                `UPDATE reseller_erp_design_skus SET
                    product_name = COALESCE(product_name, $1),
                    purity = COALESCE(purity, $2),
                    metal_type = COALESCE(metal_type, $3),
                    wastage_pct = COALESCE(wastage_pct, $4),
                    mc_rate = COALESCE(mc_rate, $5),
                    mc_rate_slab_r = COALESCE(mc_rate_slab_r, $6),
                    mc_rate_slab_r1 = COALESCE(mc_rate_slab_r1, $7),
                    mc_rate_slab_w = COALESCE(mc_rate_slab_w, $8),
                    mc_rate_slab_f = COALESCE(mc_rate_slab_f, $9),
                    metal_slab_r_pct = COALESCE(metal_slab_r_pct, $10),
                    metal_slab_r1_pct = COALESCE(metal_slab_r1_pct, $11),
                    metal_slab_w_pct = COALESCE(metal_slab_w_pct, $12),
                    metal_slab_f_pct = COALESCE(metal_slab_f_pct, $13),
                    mc_type = COALESCE(mc_type, $14),
                    updated_at = CURRENT_TIMESTAMP
                 WHERE id = $15`,
                [...vals, existingSku[0].id],
            );
            skusUpdated += 1;
        }
    }

    return {
        totalStockPairs: rows.length,
        stylesCreated,
        skusCreated,
        skusUpdated,
        skipped,
    };
}

function numOrNullImport(v) {
    if (v == null || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
}

function collapseDesignStyleCode(raw) {
    return String(raw || '')
        .replace(/\s+/g, ' ')
        .trim();
}

function numOrNullImportField(raw, key) {
    if (!raw || typeof raw !== 'object') return null;
    if (raw[key] == null || raw[key] === '') return null;
    return numOrNullImport(raw[key]);
}

function normalizeImportRow(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const style_code = collapseDesignStyleCode(raw.style_code || raw.style).slice(0, 128);
    const sku = String(raw.sku || '').trim().slice(0, 128);
    const product_name = String(raw.product_name || raw.product || raw.name || '').trim().slice(0, 255);
    const metal_type = String(raw.metal_type || raw.metal || '').trim().slice(0, 64) || null;
    const mc_type = raw.mc_type != null && String(raw.mc_type).trim() !== ''
        ? String(raw.mc_type).trim().slice(0, 32)
        : null;
    const purity = numOrNullImport(raw.purity);
    if (!style_code || !sku) return null;
    return {
        style_code,
        sku,
        product_name,
        metal_type,
        mc_type,
        purity,
        wastage_pct: numOrNullImportField(raw, 'wastage_pct'),
        mc_rate: numOrNullImportField(raw, 'mc_rate'),
        mc_rate_slab_r: numOrNullImportField(raw, 'mc_rate_slab_r'),
        mc_rate_slab_r1: numOrNullImportField(raw, 'mc_rate_slab_r1'),
        mc_rate_slab_w: numOrNullImportField(raw, 'mc_rate_slab_w'),
        mc_rate_slab_f: numOrNullImportField(raw, 'mc_rate_slab_f'),
        metal_slab_r_pct: numOrNullImportField(raw, 'metal_slab_r_pct'),
        metal_slab_r1_pct: numOrNullImportField(raw, 'metal_slab_r1_pct'),
        metal_slab_w_pct: numOrNullImportField(raw, 'metal_slab_w_pct'),
        metal_slab_f_pct: numOrNullImportField(raw, 'metal_slab_f_pct'),
        wastage_pct_slab_r: numOrNullImportField(raw, 'wastage_pct_slab_r'),
        wastage_pct_slab_r1: numOrNullImportField(raw, 'wastage_pct_slab_r1'),
        wastage_pct_slab_w: numOrNullImportField(raw, 'wastage_pct_slab_w'),
        wastage_pct_slab_f: numOrNullImportField(raw, 'wastage_pct_slab_f'),
    };
}

async function applyDesignSkuMapFields(query, designSkuId, row, opts = {}) {
    const {
        productName,
        productNamesJson,
        overwriteProductName,
        styleMetal,
        rowMcType,
        rowPurity,
    } = opts;
    await query(
        `UPDATE reseller_erp_design_skus SET
            product_name = CASE
                WHEN $4::boolean AND $1::text IS NOT NULL AND trim($1::text) <> '' THEN $1::text
                WHEN NOT $4::boolean AND $1::text IS NOT NULL AND trim($1::text) <> '' THEN
                    COALESCE(NULLIF(trim(product_name), ''), $1::text)
                ELSE product_name
            END,
            product_names = CASE
                WHEN $4::boolean AND $2::jsonb IS NOT NULL THEN $2::jsonb
                WHEN NOT $4::boolean AND $2::jsonb IS NOT NULL THEN COALESCE(product_names, $2::jsonb)
                ELSE product_names
            END,
            metal_type = COALESCE($7, metal_type),
            mc_type = COALESCE($5, mc_type),
            purity = COALESCE($6, purity),
            wastage_pct = COALESCE($8, wastage_pct),
            mc_rate = COALESCE($9, mc_rate),
            mc_rate_slab_r = COALESCE($10, mc_rate_slab_r),
            mc_rate_slab_r1 = COALESCE($11, mc_rate_slab_r1),
            mc_rate_slab_w = COALESCE($12, mc_rate_slab_w),
            mc_rate_slab_f = COALESCE($13, mc_rate_slab_f),
            metal_slab_r_pct = COALESCE($14, metal_slab_r_pct),
            metal_slab_r1_pct = COALESCE($15, metal_slab_r1_pct),
            metal_slab_w_pct = COALESCE($16, metal_slab_w_pct),
            metal_slab_f_pct = COALESCE($17, metal_slab_f_pct),
            updated_at = CURRENT_TIMESTAMP
         WHERE id = $3`,
        [
            productName || null,
            productNamesJson,
            designSkuId,
            overwriteProductName,
            rowMcType,
            rowPurity,
            styleMetal,
            row.wastage_pct,
            row.mc_rate,
            row.mc_rate_slab_r,
            row.mc_rate_slab_r1,
            row.mc_rate_slab_w,
            row.mc_rate_slab_f,
            row.metal_slab_r_pct,
            row.metal_slab_r1_pct,
            row.metal_slab_w_pct,
            row.metal_slab_f_pct,
        ],
    );
}

/**
 * Bulk upsert style + SKU + product name from Excel (metal-ledger shops).
 * Sets product_names to a single catalogue entry when product_name is provided.
 */
async function importDesignMasterSkuMap(query, resellerUserId, rawRows, opts = {}) {
    try {
        await ensureDesignSkuPurityUniqueIndex(query);
    } catch (e) {
        console.warn('design master import uniqueness prep:', e.message);
    }
    const overwriteProductName = !!opts.overwrite_product_name;
    const defaultMetalType = opts.default_metal_type
        ? String(opts.default_metal_type).trim().slice(0, 64)
        : null;
    const normalizeMetal = (raw, styleMetal) => {
        const m = String(raw || styleMetal || defaultMetalType || '').trim().slice(0, 64);
        if (!m) return null;
        const low = m.toLowerCase();
        if (low.includes('gold')) return 'Gold';
        if (low.includes('silver')) return 'Silver';
        return m.charAt(0).toUpperCase() + m.slice(1);
    };
    let stylesCreated = 0;
    let skusCreated = 0;
    let skusUpdated = 0;
    let stockPiecesUpdated = 0;
    let skipped = 0;

    for (const raw of rawRows || []) {
        const row = normalizeImportRow(raw);
        if (!row) {
            skipped += 1;
            continue;
        }
        const {
            style_code: styleCode,
            sku,
            product_name: productName,
            metal_type: rowMetal,
            mc_type: rowMcType,
            purity: rowPurity,
        } = row;
        let styleMetal = normalizeMetal(rowMetal, null);

        const metalKey = metalBucketKey(styleMetal);
        let styleRows = await query(
            `SELECT id, metal_type FROM reseller_erp_design_styles
             WHERE reseller_user_id = $1 AND upper(trim(style_code)) = upper(trim($2))`,
            [resellerUserId, styleCode],
        );
        let styleId = null;
        if (metalKey) {
            const hit = styleRows.find((r) => metalBucketKey(r.metal_type) === metalKey);
            if (hit) styleId = hit.id;
        } else if (styleRows[0]) {
            styleId = styleRows[0].id;
        }
        if (!styleId) {
            const ins = await query(
                `INSERT INTO reseller_erp_design_styles (reseller_user_id, style_code, style_name, metal_type)
                 VALUES ($1, $2, $2, $3) RETURNING id`,
                [resellerUserId, styleCode, styleMetal],
            );
            styleId = ins[0].id;
            stylesCreated += 1;
        } else if (styleMetal) {
            await query(
                `UPDATE reseller_erp_design_styles SET
                    metal_type = COALESCE(metal_type, $1),
                    updated_at = CURRENT_TIMESTAMP
                 WHERE id = $2 AND reseller_user_id = $3`,
                [styleMetal, styleId, resellerUserId],
            );
        }

        const productNamesJson = productName ? JSON.stringify([{ name: productName }]) : null;

        const existingSku = await query(
            `SELECT id, product_name FROM reseller_erp_design_skus
             WHERE reseller_user_id = $1 AND style_id = $2 AND upper(trim(sku)) = upper(trim($3))
               AND coalesce(purity, -1) = coalesce($4::numeric, -1)`,
            [resellerUserId, styleId, sku, rowPurity],
        );

        const mapOpts = {
            productName,
            productNamesJson,
            overwriteProductName,
            styleMetal,
            rowMcType,
            rowPurity,
        };

        let designSkuId;
        if (!existingSku.length) {
            try {
                const ins = await query(
                    `INSERT INTO reseller_erp_design_skus (
                        reseller_user_id, style_id, sku, product_name, product_names, metal_type, mc_type, purity,
                        wastage_pct, mc_rate, mc_rate_slab_r, mc_rate_slab_r1, mc_rate_slab_w, mc_rate_slab_f,
                        metal_slab_r_pct, metal_slab_r1_pct, metal_slab_w_pct, metal_slab_f_pct
                     ) VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING id`,
                    [
                        resellerUserId,
                        styleId,
                        sku,
                        productName || null,
                        productNamesJson,
                        styleMetal,
                        rowMcType,
                        rowPurity,
                        row.wastage_pct,
                        row.mc_rate,
                        row.mc_rate_slab_r,
                        row.mc_rate_slab_r1,
                        row.mc_rate_slab_w,
                        row.mc_rate_slab_f,
                        row.metal_slab_r_pct,
                        row.metal_slab_r1_pct,
                        row.metal_slab_w_pct,
                        row.metal_slab_f_pct,
                    ],
                );
                designSkuId = ins[0].id;
                skusCreated += 1;
            } catch (insErr) {
                const msg = String(insErr.message || '');
                if (insErr.code !== '23505' && !msg.includes('unique')) throw insErr;
                try {
                    await ensureDesignSkuPurityUniqueIndex(query);
                } catch {
                    /* continue to retry */
                }
                const dup = await query(
                    `SELECT id FROM reseller_erp_design_skus
                     WHERE reseller_user_id = $1 AND style_id = $2 AND upper(trim(sku)) = upper(trim($3))
                       AND coalesce(purity, -1) = coalesce($4::numeric, -1)`,
                    [resellerUserId, styleId, sku, rowPurity],
                );
                if (dup.length) {
                    designSkuId = dup[0].id;
                    await applyDesignSkuMapFields(query, designSkuId, row, mapOpts);
                    skusUpdated += 1;
                    stockPiecesUpdated += await propagateDesignSkuToStock(query, resellerUserId, designSkuId);
                    continue;
                }
                const retry = await query(
                    `INSERT INTO reseller_erp_design_skus (
                        reseller_user_id, style_id, sku, product_name, product_names, metal_type, mc_type, purity,
                        wastage_pct, mc_rate, mc_rate_slab_r, mc_rate_slab_r1, mc_rate_slab_w, mc_rate_slab_f,
                        metal_slab_r_pct, metal_slab_r1_pct, metal_slab_w_pct, metal_slab_f_pct
                     ) VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING id`,
                    [
                        resellerUserId,
                        styleId,
                        sku,
                        productName || null,
                        productNamesJson,
                        styleMetal,
                        rowMcType,
                        rowPurity,
                        row.wastage_pct,
                        row.mc_rate,
                        row.mc_rate_slab_r,
                        row.mc_rate_slab_r1,
                        row.mc_rate_slab_w,
                        row.mc_rate_slab_f,
                        row.metal_slab_r_pct,
                        row.metal_slab_r1_pct,
                        row.metal_slab_w_pct,
                        row.metal_slab_f_pct,
                    ],
                );
                designSkuId = retry[0].id;
                skusCreated += 1;
            }
        } else {
            designSkuId = existingSku[0].id;
            await applyDesignSkuMapFields(query, designSkuId, row, mapOpts);
            skusUpdated += 1;
        }
        stockPiecesUpdated += await propagateDesignSkuToStock(query, resellerUserId, designSkuId);
    }

    return {
        stylesCreated,
        skusCreated,
        skusUpdated,
        stockPiecesUpdated,
        skipped,
        rowCount: (rawRows || []).length,
    };
}

function fmtPctExport(n) {
    if (n == null || n === '') return '';
    const x = Number(n);
    if (!Number.isFinite(x)) return '';
    return String(x);
}

function resolveExportMetalLabel(raw) {
    const t = String(raw || '')
        .trim()
        .toUpperCase();
    if (t.includes('GOLD')) return 'GOLD';
    if (t.includes('SILVER')) return 'SILVER';
    if (t) return t;
    return 'SILVER';
}

function exportMetalFilterMatches(sk, metalFilter) {
    const f = String(metalFilter || '')
        .trim()
        .toLowerCase();
    if (!f || f === 'all') return true;
    const metal = resolveExportMetalLabel(sk.metal_type || sk.style_metal_type);
    if (f === 'gold') return metal === 'GOLD';
    if (f === 'silver') return metal === 'SILVER';
    return metal.toLowerCase().includes(f);
}

function sizeLabelsFromCatalogEntry(item) {
    if (!item || !Array.isArray(item.sizes)) return [];
    return item.sizes
        .map((s) => String(s?.size_label ?? s ?? '').trim())
        .filter(Boolean);
}

/** SJ-style: one row per product name × size (sizes from catalogue entry or SKU defaults). */
function expandSkuToExportRows(sk, skuSizeVariants) {
    const base = {
        style_code: sk.style_code,
        sku: sk.sku,
        metal_type: resolveExportMetalLabel(sk.metal_type || sk.style_metal_type),
        purity: sk.purity != null ? Number(sk.purity) : null,
        wastage_pct: sk.wastage_pct,
        mc_rate: sk.mc_rate,
        mc_rate_slab_r: sk.mc_rate_slab_r,
        mc_rate_slab_r1: sk.mc_rate_slab_r1,
        mc_rate_slab_w: sk.mc_rate_slab_w,
        mc_rate_slab_f: sk.mc_rate_slab_f,
        metal_slab_r_pct: sk.metal_slab_r_pct,
        metal_slab_r1_pct: sk.metal_slab_r1_pct,
        metal_slab_w_pct: sk.metal_slab_w_pct,
        metal_slab_f_pct: sk.metal_slab_f_pct,
        mc_type: sk.mc_type || '',
    };
    const globalSizes = (skuSizeVariants || [])
        .map((sv) => String(sv.size_label || '').trim())
        .filter(Boolean);
    const catalogue = parseProductNames(sk.product_names);
    const productEntries = [];
    const seenNames = new Set();

    const pushProduct = (name, sizesFromEntry) => {
        const n = String(name || '').trim();
        if (!n) return;
        const key = normProductNameKey(n);
        if (seenNames.has(key)) return;
        seenNames.add(key);
        productEntries.push({
            product_name: n,
            sizes: sizesFromEntry?.length ? sizesFromEntry : [],
        });
    };

    pushProduct(sk.product_name, null);
    for (const item of catalogue) {
        pushProduct(item?.name, sizeLabelsFromCatalogEntry(item));
    }
    if (!productEntries.length) {
        productEntries.push({ product_name: '', sizes: [] });
    }

    const out = [];
    for (const prod of productEntries) {
        const sizes = prod.sizes.length ? prod.sizes : globalSizes;
        if (sizes.length) {
            for (const size of sizes) {
                out.push({ ...base, product_name: prod.product_name, size });
            }
        } else {
            out.push({ ...base, product_name: prod.product_name, size: '' });
        }
    }
    return out;
}

async function buildDesignMasterExportBundle(query, resellerUserId, opts = {}) {
    const { loadSlabSettings } = require('./resellerErpSlabSettings');
    const slabSettings = await loadSlabSettings(query, resellerUserId);
    const styles = await query(
        `SELECT id, style_code, style_name, metal_type
         FROM reseller_erp_design_styles
         WHERE reseller_user_id = $1
         ORDER BY style_code`,
        [resellerUserId],
    );
    const skus = await query(
        `SELECT sk.id, sk.style_id, sk.sku, sk.product_name, sk.product_names, sk.purity, sk.metal_type,
                sk.wastage_pct, sk.mc_rate, sk.mc_rate_slab_r, sk.mc_rate_slab_r1, sk.mc_rate_slab_w, sk.mc_rate_slab_f,
                sk.metal_slab_r_pct, sk.metal_slab_r1_pct, sk.metal_slab_w_pct, sk.metal_slab_f_pct, sk.mc_type,
                sk.invoice_item_name, sk.hsn_code, sk.fixed_price,
                sk.mrp_cost, sk.metal_cost_pct, sk.mc_cost, sk.wastage_cost_pct,
                ds.style_code, ds.style_name, ds.metal_type AS style_metal_type
         FROM reseller_erp_design_skus sk
         JOIN reseller_erp_design_styles ds ON ds.id = sk.style_id AND ds.reseller_user_id = sk.reseller_user_id
         WHERE sk.reseller_user_id = $1
         ORDER BY ds.style_code, sk.sku, sk.purity NULLS LAST, sk.id`,
        [resellerUserId],
    );
    const sizeRows = await query(
        `SELECT sku_id, size_label, fixed_price_mrp
         FROM reseller_erp_design_sku_sizes
         WHERE reseller_user_id = $1
         ORDER BY sku_id, sort_order, id`,
        [resellerUserId],
    );
    const sizesBySku = Object.create(null);
    for (const r of sizeRows) {
        if (!sizesBySku[r.sku_id]) sizesBySku[r.sku_id] = [];
        sizesBySku[r.sku_id].push({
            size_label: r.size_label,
            fixed_price_mrp: r.fixed_price_mrp != null ? Number(r.fixed_price_mrp) : null,
        });
    }
    const metalFilter = opts.metal_type || opts.metal || null;
    const rows = [];
    for (const sk of skus) {
        if (isLikelyProductSlugSku(sk.sku)) continue;
        if (!exportMetalFilterMatches(sk, metalFilter)) continue;
        const variants = sizesBySku[sk.id] || [];
        rows.push(...expandSkuToExportRows(sk, variants));
    }
    return {
        slab_settings: slabSettings,
        metal_filter: metalFilter || 'all',
        rows,
    };
}

function designMasterExportToCsv(bundle) {
    const lines = [];
    const push = (row) => lines.push(row.map(csvEscapeCell).join(','));
    const slab = bundle.slab_settings || { enabled_keys: ['R', 'R1', 'W', 'F', 'Q'], labels: {} };
    const enabled = new Set(slab.enabled_keys || []);
    const header = [
        'Style Code',
        'SKU',
        'Product_name',
        'Size',
        'Metal',
        'PURITY',
        'Wastage%',
        'MC',
    ];
    if (enabled.has('R')) header.push('MC R');
    if (enabled.has('R1')) header.push('MC R1');
    if (enabled.has('W')) header.push('MC W');
    if (enabled.has('F')) header.push('MC F');
    header.push('MC TYPE');
    if (enabled.has('R')) header.push('MET R%');
    if (enabled.has('R1')) header.push('MET R1%');
    if (enabled.has('W')) header.push('MET W%');
    if (enabled.has('F')) header.push('MET F%');
    push(header);
    for (const r of bundle.rows || []) {
        const row = [
            r.style_code,
            r.sku,
            r.product_name,
            r.size ?? '',
            r.metal_type,
            fmtPctExport(r.purity),
            fmtPctExport(r.wastage_pct),
            fmtPctExport(r.mc_rate),
        ];
        if (enabled.has('R')) row.push(fmtPctExport(r.mc_rate_slab_r));
        if (enabled.has('R1')) row.push(fmtPctExport(r.mc_rate_slab_r1));
        if (enabled.has('W')) row.push(fmtPctExport(r.mc_rate_slab_w));
        if (enabled.has('F')) row.push(fmtPctExport(r.mc_rate_slab_f));
        row.push(r.mc_type || '');
        if (enabled.has('R')) row.push(fmtPctExport(r.metal_slab_r_pct));
        if (enabled.has('R1')) row.push(fmtPctExport(r.metal_slab_r1_pct));
        if (enabled.has('W')) row.push(fmtPctExport(r.metal_slab_w_pct));
        if (enabled.has('F')) row.push(fmtPctExport(r.metal_slab_f_pct));
        push(row);
    }
    return lines.join('\r\n');
}

function registerDesignMasterRoutes(app, deps) {
    const { query, checkAuth, erpGate, requireJson, pool } = deps;

    ensureDesignMasterSchema(pool).catch((e) => console.warn('design master schema:', e.message));

    app.get('/api/reseller/erp/design-master/export', checkAuth, erpGate, async (req, res) => {
        try {
            const metalType = req.query.metal_type || req.query.metal || '';
            const bundle = await buildDesignMasterExportBundle(query, req.user.id, {
                metal_type: metalType,
            });
            const format = String(req.query.format || 'csv').toLowerCase();
            if (format === 'json') {
                return res.json(bundle);
            }
            const csv = designMasterExportToCsv(bundle);
            const metalBit =
                bundle.metal_filter && bundle.metal_filter !== 'all'
                    ? `-${String(bundle.metal_filter).toLowerCase()}`
                    : '';
            const fname = `design-master${metalBit}-${new Date().toISOString().slice(0, 10)}.csv`;
            res.setHeader('Content-Type', 'text/csv; charset=utf-8');
            res.setHeader('Content-Disposition', `attachment; filename="${fname}"`);
            res.send('\ufeff' + csv);
        } catch (e) {
            console.error('design master export:', e);
            res.status(500).json({ error: e.message || 'Export failed' });
        }
    });

    app.get('/api/reseller/erp/design-master/tree', checkAuth, erpGate, async (req, res) => {
        try {
            const styles = await query(
                `SELECT id, style_code, style_name, metal_type, created_at, updated_at
                 FROM reseller_erp_design_styles
                 WHERE reseller_user_id = $1
                 ORDER BY style_code`,
                [req.user.id],
            );
            const skus = await query(
                `SELECT sk.id, sk.style_id, sk.sku, sk.product_name, sk.product_names, sk.purity, sk.metal_type,
                        sk.wastage_pct, sk.mc_rate, sk.mc_rate_slab_r, sk.mc_rate_slab_r1, sk.mc_rate_slab_w, sk.mc_rate_slab_f,
                        sk.metal_slab_r_pct, sk.metal_slab_r1_pct, sk.metal_slab_w_pct, sk.metal_slab_f_pct, sk.mc_type,
                        sk.invoice_item_name, sk.hsn_code, sk.fixed_price,
                        sk.mrp_cost, sk.metal_cost_pct, sk.mc_cost, sk.wastage_cost_pct
                 FROM reseller_erp_design_skus sk
                 WHERE sk.reseller_user_id = $1
                 ORDER BY sk.sku, sk.purity NULLS LAST, sk.id`,
                [req.user.id],
            );
            const sizeRows = await query(
                `SELECT sku_id, size_label, fixed_price_mrp, sort_order
                 FROM reseller_erp_design_sku_sizes
                 WHERE reseller_user_id = $1
                 ORDER BY sku_id, sort_order`,
                [req.user.id],
            );
            const sizesBySku = Object.create(null);
            for (const r of sizeRows) {
                if (!sizesBySku[r.sku_id]) sizesBySku[r.sku_id] = [];
                sizesBySku[r.sku_id].push({
                    size_label: r.size_label,
                    fixed_price_mrp: r.fixed_price_mrp != null ? Number(r.fixed_price_mrp) : null,
                });
            }
            const byStyle = Object.create(null);
            for (const s of styles) {
                byStyle[s.id] = { ...s, skus: [] };
            }
            for (const sk of skus) {
                if (!byStyle[sk.style_id]) continue;
                if (isLikelyProductSlugSku(sk.sku)) continue;
                const mapped = mapDesignSku(sk);
                mapped.size_variants = sizesBySku[sk.id] || [];
                byStyle[sk.style_id].skus.push(mapped);
            }
            res.json({ tree: styles.map((s) => byStyle[s.id]) });
        } catch (e) {
            console.error('design master tree:', e);
            res.status(500).json({ error: e.message || 'Failed to load design master' });
        }
    });

    app.get('/api/reseller/erp/design-master/lookup', checkAuth, erpGate, async (req, res) => {
        try {
            const style = req.query.style_code || req.query.style;
            const sku = req.query.sku;
            const metalHint = String(
                req.query.jewellery_metal || req.query.metal || req.query.metal_type || '',
            ).trim();
            const purityRaw =
                req.query.purity != null && req.query.purity !== '' ? Number(req.query.purity) : null;
            const purityHint = Number.isFinite(purityRaw) ? purityRaw : undefined;
            const defaults = await lookupDesignDefaults(
                query,
                req.user.id,
                style,
                sku,
                metalHint || undefined,
                purityHint,
            );
            res.json({ defaults });
        } catch (e) {
            res.status(500).json({ error: e.message || 'Lookup failed' });
        }
    });

    /** Styles + SKUs filtered by invoice item name (billing A/S/B shortcuts). */
    app.get('/api/reseller/erp/design-master/billing-catalog', checkAuth, erpGate, async (req, res) => {
        try {
            const invoiceItem = String(req.query.invoice_item || req.query.invoiceItem || '').trim();
            if (!invoiceItem) return res.status(400).json({ error: 'invoice_item required' });
            const norm = invoiceItem.toUpperCase();
            const isGiftInvoice = /^GIFT\s*ITEMS?$/.test(invoiceItem.trim());
            const metalHint = String(
                req.query.jewellery_metal || req.query.metal || req.query.metal_type || '',
            )
                .trim()
                .toLowerCase();
            const metalFilterSql =
                metalHint.includes('gold')
                    ? ` AND (
                         lower(coalesce(sk.metal_type, ds.metal_type, '')) LIKE '%gold%'
                         OR (
                           coalesce(nullif(trim(sk.metal_type), ''), nullif(trim(ds.metal_type), '')) IS NULL
                           AND upper(trim(coalesce(sk.invoice_item_name, ''))) LIKE '%GOLD%'
                         )
                       )`
                    : metalHint.includes('silver')
                      ? ` AND (
                           lower(coalesce(sk.metal_type, ds.metal_type, '')) LIKE '%silver%'
                           OR (
                             coalesce(nullif(trim(sk.metal_type), ''), nullif(trim(ds.metal_type), '')) IS NULL
                             AND upper(trim(coalesce(sk.invoice_item_name, ''))) NOT LIKE '%GOLD%'
                           )
                         )`
                      : '';
            let rows;
            if (isGiftInvoice) {
                rows = await query(
                    `SELECT ds.style_code, sk.sku, sk.product_name, sk.product_names, sk.invoice_item_name,
                            coalesce(sk.metal_type, ds.metal_type) AS metal_type
                     FROM reseller_erp_design_styles ds
                     JOIN reseller_erp_design_skus sk
                       ON sk.style_id = ds.id AND sk.reseller_user_id = ds.reseller_user_id
                     WHERE ds.reseller_user_id = $1
                       AND (
                         upper(trim(coalesce(sk.invoice_item_name, ''))) IN ($2, 'GIFT ITEM', 'GIFT ITEMS')
                         OR (
                           upper(ds.style_code) LIKE '%SILVER GIFT%'
                           AND upper(trim(sk.sku)) LIKE '%GIFT%'
                         )
                       )
                       ${metalFilterSql}
                     ORDER BY ds.style_code, sk.sku`,
                    [req.user.id, norm],
                );
            } else {
                rows = await query(
                    `SELECT ds.style_code, sk.sku, sk.product_name, sk.product_names, sk.invoice_item_name,
                            coalesce(sk.metal_type, ds.metal_type) AS metal_type
                     FROM reseller_erp_design_styles ds
                     JOIN reseller_erp_design_skus sk
                       ON sk.style_id = ds.id AND sk.reseller_user_id = ds.reseller_user_id
                     WHERE ds.reseller_user_id = $1
                       AND upper(trim(coalesce(sk.invoice_item_name, ''))) = $2
                       ${metalFilterSql}
                     ORDER BY ds.style_code, sk.sku`,
                    [req.user.id, norm],
                );
            }
            const byStyle = Object.create(null);
            for (const r of rows) {
                const code = r.style_code;
                if (!byStyle[code]) byStyle[code] = { style_code: code, skus: [] };
                const skuKey = String(r.sku || '').trim().toUpperCase();
                if (byStyle[code].skus.some((s) => String(s.sku).trim().toUpperCase() === skuKey)) continue;
                byStyle[code].skus.push({
                    sku: r.sku,
                    product_name: r.product_name,
                    product_names: parseProductNames(r.product_names),
                    metal_type: r.metal_type || null,
                });
            }
            res.json({ styles: Object.values(byStyle) });
        } catch (e) {
            console.error('design master billing-catalog:', e);
            res.status(500).json({ error: e.message || 'Failed to load billing catalog' });
        }
    });

    /** All catalogue SKUs + products under a design style (web shop). */
    app.get('/api/reseller/erp/design-master/catalog-by-style', checkAuth, erpGate, async (req, res) => {
        try {
            const styleCode = String(req.query.style_code || req.query.style || '').trim();
            if (!styleCode) return res.status(400).json({ error: 'style_code required' });
            const detailed = String(req.query.detailed || req.query.import || '') === '1';
            const skus = await queryCatalogSkusForStyle(query, styleCode);
            const payload = [];
            for (const sku of skus) {
                const rows = await queryCatalogRows(query, styleCode, sku);
                const products = buildCatalogProductDetails(rows);
                payload.push({
                    sku,
                    products: detailed
                        ? products
                        : products.map((p) => ({ name: p.name, image_url: p.image_url })),
                });
            }
            res.json({ style_code: styleCode, skus: payload });
        } catch (e) {
            console.error('design master catalog-by-style:', e);
            res.status(500).json({ error: e.message || 'Failed to load style catalogue' });
        }
    });

    /** Import all web catalogue SKUs + product names into design master for one style. */
    app.post('/api/reseller/erp/design-master/import-style-catalog', checkAuth, erpGate, requireJson, async (req, res) => {
        try {
            const styleId = parseInt(String(req.body.style_id || req.params?.id || ''), 10);
            if (!Number.isFinite(styleId)) return res.status(400).json({ error: 'style_id required' });
            const result = await importStyleCatalogFromWeb(query, req.user.id, styleId);
            res.json({ success: true, ...result });
        } catch (e) {
            console.error('design master import-style-catalog:', e);
            res.status(500).json({ error: e.message || 'Failed to import style catalogue' });
        }
    });

    /** Catalogue products for a design style + SKU (names only, or detailed import). */
    app.get('/api/reseller/erp/design-master/catalog-products', checkAuth, erpGate, async (req, res) => {
        try {
            const styleCode = String(req.query.style_code || req.query.style || '').trim();
            const sku = String(req.query.sku || '').trim();
            if (!sku) return res.status(400).json({ error: 'sku required' });
            const detailed = String(req.query.detailed || req.query.import || '') === '1';
            const rows = await queryCatalogRows(query, styleCode, sku);
            if (detailed) {
                return res.json({ products: buildCatalogProductDetails(rows) });
            }
            const products = buildCatalogProductDetails(rows).map((p) => ({
                name: p.name,
                image_url: p.image_url,
            }));
            res.json({ products });
        } catch (e) {
            console.error('design master catalog-products:', e);
            res.status(500).json({ error: e.message || 'Failed to load catalogue products' });
        }
    });

    /** Apply invoice item + HSN to every SKU under a style. */
    app.put('/api/reseller/erp/design-master/styles/:id/invoice-item', checkAuth, erpGate, requireJson, async (req, res) => {
        try {
            const styleId = parseInt(String(req.params.id), 10);
            if (!Number.isFinite(styleId)) return res.status(400).json({ error: 'Invalid style id' });
            const invoiceItemName = req.body.invoice_item_name != null
                ? String(req.body.invoice_item_name).trim().slice(0, 255)
                : '';
            const hsnCode = req.body.hsn_code != null ? String(req.body.hsn_code).trim().slice(0, 32) : '';
            if (!invoiceItemName) return res.status(400).json({ error: 'invoice_item_name required' });
            const styleRows = await query(
                `SELECT id FROM reseller_erp_design_styles WHERE id = $1 AND reseller_user_id = $2`,
                [styleId, req.user.id],
            );
            if (!styleRows.length) return res.status(404).json({ error: 'Style not found' });
            const updated = await query(
                `UPDATE reseller_erp_design_skus SET
                    invoice_item_name = $1,
                    hsn_code = COALESCE(NULLIF($2, ''), hsn_code),
                    updated_at = CURRENT_TIMESTAMP
                 WHERE style_id = $3 AND reseller_user_id = $4
                 RETURNING id`,
                [invoiceItemName, hsnCode, styleId, req.user.id],
            );
            res.json({ updated: updated.length });
        } catch (e) {
            console.error('design master style invoice-item:', e);
            res.status(500).json({ error: e.message || 'Failed to update style invoice item' });
        }
    });

    app.post('/api/reseller/erp/design-master/styles', checkAuth, erpGate, requireJson, async (req, res) => {
        try {
            const code = String(req.body.style_code || '').trim().slice(0, 128);
            if (!code) return res.status(400).json({ error: 'style_code required' });
            const name = String(req.body.style_name || code).trim().slice(0, 255);
            const metalType = String(req.body.metal_type || '').trim().slice(0, 64) || null;
            const rows = await query(
                `INSERT INTO reseller_erp_design_styles (reseller_user_id, style_code, style_name, metal_type)
                 VALUES ($1, $2, $3, $4)
                 ON CONFLICT (reseller_user_id, style_code) DO UPDATE SET
                    style_name = EXCLUDED.style_name,
                    metal_type = COALESCE(EXCLUDED.metal_type, reseller_erp_design_styles.metal_type),
                    updated_at = CURRENT_TIMESTAMP
                 RETURNING *`,
                [req.user.id, code, name, metalType],
            );
            res.json({ style: rows[0] });
        } catch (e) {
            res.status(500).json({ error: e.message || 'Failed to save style' });
        }
    });

    app.put('/api/reseller/erp/design-master/skus/:id', checkAuth, erpGate, requireJson, async (req, res) => {
        try {
            const id = parseInt(String(req.params.id), 10);
            if (!Number.isFinite(id)) return res.status(400).json({ error: 'Invalid id' });
            const body = req.body || {};
            const num = (k) => (body[k] != null && body[k] !== '' ? Number(body[k]) : null);
            const newSku = body.sku != null ? String(body.sku).trim().slice(0, 128) : null;
            const productNames = body.product_names != null
                ? JSON.stringify(parseProductNames(body.product_names))
                : null;
            const rows = await query(
                `UPDATE reseller_erp_design_skus SET
                    sku = COALESCE($1, sku),
                    product_name = COALESCE($2, product_name),
                    purity = $3, metal_type = $4, wastage_pct = $5,
                    mc_rate = $6, mc_rate_slab_r = $7, mc_rate_slab_r1 = $8, mc_rate_slab_w = $9, mc_rate_slab_f = $10,
                    metal_slab_r_pct = $11, metal_slab_r1_pct = $12, metal_slab_w_pct = $13, metal_slab_f_pct = $14,
                    mc_type = $15,
                    invoice_item_name = COALESCE($16, invoice_item_name),
                    hsn_code = COALESCE($17, hsn_code),
                    fixed_price = $18,
                    product_names = COALESCE($19::jsonb, product_names),
                    mrp_cost = $20,
                    metal_cost_pct = $21,
                    mc_cost = $22,
                    wastage_cost_pct = $23,
                    updated_at = CURRENT_TIMESTAMP
                 WHERE id = $24 AND reseller_user_id = $25
                 RETURNING *`,
                [
                    newSku,
                    body.product_name != null ? String(body.product_name).slice(0, 255) : null,
                    num('purity'),
                    body.metal_type != null ? String(body.metal_type).slice(0, 64) : null,
                    num('wastage_pct'),
                    num('mc_rate'),
                    num('mc_rate_slab_r'),
                    num('mc_rate_slab_r1'),
                    num('mc_rate_slab_w'),
                    num('mc_rate_slab_f'),
                    num('metal_slab_r_pct'),
                    num('metal_slab_r1_pct'),
                    num('metal_slab_w_pct'),
                    num('metal_slab_f_pct'),
                    body.mc_type != null ? String(body.mc_type).slice(0, 32) : null,
                    body.invoice_item_name != null ? String(body.invoice_item_name).slice(0, 255) : null,
                    body.hsn_code != null ? String(body.hsn_code).slice(0, 32) : null,
                    num('fixed_price'),
                    productNames,
                    num('mrp_cost'),
                    parseCostFraction(body.metal_cost_pct),
                    num('mc_cost'),
                    parseCostFraction(body.wastage_cost_pct),
                    id,
                    req.user.id,
                ],
            );
            if (!rows.length) return res.status(404).json({ error: 'SKU not found' });
            if (Array.isArray(body.size_variants)) {
                await query(
                    `DELETE FROM reseller_erp_design_sku_sizes WHERE sku_id = $1 AND reseller_user_id = $2`,
                    [id, req.user.id],
                );
                let sort = 0;
                for (const sv of body.size_variants.slice(0, 50)) {
                    const label = String(sv.size_label || sv.label || '').trim().slice(0, 128);
                    if (!label) continue;
                    const mrp = sv.fixed_price_mrp != null && sv.fixed_price_mrp !== ''
                        ? Number(sv.fixed_price_mrp)
                        : null;
                    await query(
                        `INSERT INTO reseller_erp_design_sku_sizes
                            (reseller_user_id, sku_id, size_label, fixed_price_mrp, sort_order)
                         VALUES ($1,$2,$3,$4,$5)`,
                        [req.user.id, id, label, Number.isFinite(mrp) ? mrp : null, sort++],
                    );
                }
            }
            const updatedStock = await propagateDesignSkuToStock(query, req.user.id, id);
            const skuOut = mapDesignSku({ ...rows[0], style_code: body.style_code });
            skuOut.size_variants = await loadSkuSizes(query, id, req.user.id);
            res.json({ sku: skuOut, stockPiecesUpdated: updatedStock });
        } catch (e) {
            res.status(500).json({ error: e.message || 'Failed to update SKU' });
        }
    });

    app.post('/api/reseller/erp/design-master/skus', checkAuth, erpGate, requireJson, async (req, res) => {
        try {
            const styleCode = String(req.body.style_code || '').trim();
            const sku = String(req.body.sku || '').trim();
            if (!styleCode || !sku) return res.status(400).json({ error: 'style_code and sku required' });
            let styleRows = await query(
                `SELECT id FROM reseller_erp_design_styles
                 WHERE reseller_user_id = $1 AND upper(trim(style_code)) = upper(trim($2))`,
                [req.user.id, styleCode],
            );
            let styleId = styleRows[0]?.id;
            if (!styleId) {
                const ins = await query(
                    `INSERT INTO reseller_erp_design_styles (reseller_user_id, style_code, style_name)
                     VALUES ($1, $2, $2) RETURNING id`,
                    [req.user.id, styleCode.slice(0, 128)],
                );
                styleId = ins[0].id;
            }
            const num = (k) => (req.body[k] != null && req.body[k] !== '' ? Number(req.body[k]) : null);
            const rows = await query(
                `INSERT INTO reseller_erp_design_skus (
                    reseller_user_id, style_id, sku, product_name, purity, metal_type,
                    wastage_pct, mc_rate, mc_rate_slab_r, mc_rate_slab_r1, mc_rate_slab_w, mc_rate_slab_f,
                    metal_slab_r_pct, metal_slab_r1_pct, metal_slab_w_pct, metal_slab_f_pct, mc_type,
                    mrp_cost, metal_cost_pct, mc_cost, wastage_cost_pct
                 ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)
                 ON CONFLICT (reseller_user_id, style_id, sku) DO UPDATE SET
                    product_name = EXCLUDED.product_name,
                    purity = EXCLUDED.purity,
                    metal_type = EXCLUDED.metal_type,
                    wastage_pct = EXCLUDED.wastage_pct,
                    mc_rate = EXCLUDED.mc_rate,
                    mc_rate_slab_r = EXCLUDED.mc_rate_slab_r,
                    mc_rate_slab_r1 = EXCLUDED.mc_rate_slab_r1,
                    mc_rate_slab_w = EXCLUDED.mc_rate_slab_w,
                    mc_rate_slab_f = EXCLUDED.mc_rate_slab_f,
                    metal_slab_r_pct = EXCLUDED.metal_slab_r_pct,
                    metal_slab_r1_pct = EXCLUDED.metal_slab_r1_pct,
                    metal_slab_w_pct = EXCLUDED.metal_slab_w_pct,
                    metal_slab_f_pct = EXCLUDED.metal_slab_f_pct,
                    mc_type = EXCLUDED.mc_type,
                    mrp_cost = COALESCE(EXCLUDED.mrp_cost, reseller_erp_design_skus.mrp_cost),
                    metal_cost_pct = COALESCE(EXCLUDED.metal_cost_pct, reseller_erp_design_skus.metal_cost_pct),
                    mc_cost = COALESCE(EXCLUDED.mc_cost, reseller_erp_design_skus.mc_cost),
                    wastage_cost_pct = COALESCE(EXCLUDED.wastage_cost_pct, reseller_erp_design_skus.wastage_cost_pct),
                    updated_at = CURRENT_TIMESTAMP
                 RETURNING *`,
                [
                    req.user.id,
                    styleId,
                    sku.slice(0, 128),
                    req.body.product_name ? String(req.body.product_name).slice(0, 255) : null,
                    num('purity'),
                    req.body.metal_type ? String(req.body.metal_type).slice(0, 64) : null,
                    num('wastage_pct'),
                    num('mc_rate'),
                    num('mc_rate_slab_r'),
                    num('mc_rate_slab_r1'),
                    num('mc_rate_slab_w'),
                    num('mc_rate_slab_f'),
                    num('metal_slab_r_pct'),
                    num('metal_slab_r1_pct'),
                    num('metal_slab_w_pct'),
                    num('metal_slab_f_pct'),
                    req.body.mc_type ? String(req.body.mc_type).slice(0, 32) : null,
                    num('mrp_cost'),
                    parseCostFraction(req.body.metal_cost_pct),
                    num('mc_cost'),
                    parseCostFraction(req.body.wastage_cost_pct),
                ],
            );
            const updatedStock = await propagateDesignSkuToStock(query, req.user.id, rows[0].id);
            res.json({ sku: mapDesignSku(rows[0]), stockPiecesUpdated: updatedStock });
        } catch (e) {
            res.status(500).json({ error: e.message || 'Failed to create SKU' });
        }
    });

    app.delete('/api/reseller/erp/design-master/skus/:id', checkAuth, erpGate, async (req, res) => {
        try {
            const id = parseInt(String(req.params.id), 10);
            await query(
                `DELETE FROM reseller_erp_design_sku_sizes WHERE sku_id = $1 AND reseller_user_id = $2`,
                [id, req.user.id],
            );
            await query(
                `DELETE FROM reseller_erp_design_skus WHERE id = $1 AND reseller_user_id = $2`,
                [id, req.user.id],
            );
            res.json({ success: true });
        } catch (e) {
            res.status(500).json({ error: e.message || 'Failed to delete SKU' });
        }
    });

    app.put('/api/reseller/erp/design-master/styles/:id', checkAuth, erpGate, requireJson, async (req, res) => {
        try {
            const id = parseInt(String(req.params.id), 10);
            const code = String(req.body.style_code || '').trim().slice(0, 128);
            const name = String(req.body.style_name || code).trim().slice(0, 255);
            if (!code) return res.status(400).json({ error: 'style_code required' });
            const rows = await query(
                `UPDATE reseller_erp_design_styles SET style_code = $1, style_name = $2, updated_at = CURRENT_TIMESTAMP
                 WHERE id = $3 AND reseller_user_id = $4 RETURNING *`,
                [code, name, id, req.user.id],
            );
            if (!rows.length) return res.status(404).json({ error: 'Style not found' });
            res.json({ style: rows[0] });
        } catch (e) {
            res.status(500).json({ error: e.message || 'Failed to update style' });
        }
    });

    app.delete('/api/reseller/erp/design-master/styles/:id', checkAuth, erpGate, async (req, res) => {
        try {
            const id = parseInt(String(req.params.id), 10);
            const skus = await query(
                `SELECT id FROM reseller_erp_design_skus WHERE style_id = $1 AND reseller_user_id = $2`,
                [id, req.user.id],
            );
            for (const sk of skus) {
                await query(
                    `DELETE FROM reseller_erp_design_sku_sizes WHERE sku_id = $1 AND reseller_user_id = $2`,
                    [sk.id, req.user.id],
                );
            }
            await query(
                `DELETE FROM reseller_erp_design_skus WHERE style_id = $1 AND reseller_user_id = $2`,
                [id, req.user.id],
            );
            await query(
                `DELETE FROM reseller_erp_design_styles WHERE id = $1 AND reseller_user_id = $2`,
                [id, req.user.id],
            );
            res.json({ success: true });
        } catch (e) {
            res.status(500).json({ error: e.message || 'Failed to delete style' });
        }
    });

    app.post('/api/reseller/erp/design-master/seed-from-stock', checkAuth, erpGate, requireJson, async (req, res) => {
        try {
            const batchId = req.body.batch_id ? String(req.body.batch_id).trim() : null;
            const overwrite = !!req.body.overwrite;
            const result = await seedDesignMasterFromStock(query, req.user.id, {
                batch_id: batchId,
                overwrite,
            });
            res.json({ success: true, ...result });
        } catch (e) {
            console.error('design master seed:', e);
            res.status(500).json({ error: e.message || 'Failed to import from stock' });
        }
    });

    app.post('/api/reseller/erp/design-master/bulk-lookup', checkAuth, erpGate, requireJson, async (req, res) => {
        try {
            const pairs = Array.isArray(req.body.pairs) ? req.body.pairs : [];
            const out = {};
            for (const p of pairs.slice(0, 200)) {
                const style = String(p.style_code || p.style || '').trim();
                const sku = String(p.sku || '').trim();
                if (!style || !sku) continue;
                const metal = String(p.metal_type || p.jewellery_metal || p.metal || '').trim();
                const purityRaw = p.purity != null && p.purity !== '' ? Number(p.purity) : null;
                const purity = Number.isFinite(purityRaw) ? purityRaw : null;
                const d = await lookupDesignDefaults(
                    query,
                    req.user.id,
                    style,
                    sku,
                    metal || undefined,
                    purity,
                );
                if (!d) continue;
                const metalKey = metal ? normKey(metal).replace(/[^A-Z]/g, '') : '';
                const gold = metalKey.startsWith('GOLD');
                const silver = metalKey.startsWith('SILVER');
                let key = metalKey
                    ? `${normKey(style)}|${normKey(sku)}|${gold ? 'GOLD' : silver ? 'SILVER' : metalKey}`
                    : `${normKey(style)}|${normKey(sku)}`;
                if (gold && purity != null && Number.isFinite(purity)) {
                    key = `${key}|${purity}`;
                }
                out[key] = d;
            }
            res.json({ defaults: out });
        } catch (e) {
            console.error('design master bulk-lookup:', e);
            res.status(500).json({ error: e.message || 'Failed to bulk lookup design defaults' });
        }
    });

    app.post('/api/reseller/erp/design-master/import-sku-map', checkAuth, erpGate, requireJson, async (req, res) => {
        try {
            const rows = Array.isArray(req.body.rows) ? req.body.rows : [];
            if (!rows.length) {
                return res.status(400).json({ error: 'No rows to import. Upload an Excel with Style, SKU, and Product name columns.' });
            }
            if (rows.length > 5000) {
                return res.status(400).json({ error: 'Too many rows (max 5000 per upload).' });
            }
            const result = await importDesignMasterSkuMap(query, req.user.id, rows, {
                overwrite_product_name: !!req.body.overwrite_product_name,
                default_metal_type: req.body.default_metal_type,
            });
            res.json({ success: true, ...result });
        } catch (e) {
            console.error('design master import-sku-map:', e);
            res.status(500).json({ error: e.message || 'Failed to import Excel map' });
        }
    });
}

module.exports = {
    ensureDesignMasterSchema,
    lookupDesignDefaults,
    lookupDesignDefaultsBySku,
    lookupSkuByStyleAndProductName,
    buildDesignMasterExportBundle,
    designMasterExportToCsv,
    applyDesignDefaultsToPiece,
    upsertDesignSkuCostsFromExcel,
    propagateDesignSkuToStock,
    seedDesignMasterFromStock,
    importDesignMasterSkuMap,
    registerDesignMasterRoutes,
    loadDesignMasterTreeForOffline,
    loadAllBillingCatalogsForOffline,
    importStyleCatalogFromWeb,
    queryCatalogSkusForStyle,
    isLikelyProductSlugSku,
};
