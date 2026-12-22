const { isErpShopAdmin } = require('./resellerErpOperators');

const SLAB_KEYS = ['R', 'R1', 'W', 'F', 'Q'];
const DEFAULT_LABELS = { R: 'R', R1: 'R1', W: 'W', F: 'F', Q: 'RQUOTE' };

function normalizeKey(raw) {
    const s = String(raw || '').trim().toUpperCase().replace(/^SLAB\s*/, '');
    if (s === 'Q' || s === 'RQUOTE' || s === 'RQ') return 'Q';
    if (s === 'R1') return 'R1';
    if (s === 'W' || s === 'WHOLESALE') return 'W';
    if (s === 'F') return 'F';
    if (s === 'R') return 'R';
    return null;
}

function parseEnabled(raw) {
    const arr = Array.isArray(raw) ? raw : [];
    const out = [];
    for (const k of arr) {
        const n = normalizeKey(k);
        if (n && SLAB_KEYS.includes(n) && !out.includes(n)) out.push(n);
    }
    return out.length ? out : [...SLAB_KEYS];
}

function parseLabels(raw) {
    const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const out = { ...DEFAULT_LABELS };
    for (const key of SLAB_KEYS) {
        const v = String(obj[key] || '').trim().slice(0, 40);
        if (v) out[key] = v;
    }
    return out;
}

function mapSettings(row) {
    return {
        enabled_keys: parseEnabled(row?.enabled_keys),
        labels: parseLabels(row?.labels),
    };
}

/** Map CRM / Excel slab cell (R1, SPOT, ADV, …) to internal slab key for this shop. */
function resolveCustomerRateSlab(raw, settings) {
    const mapped = settings && typeof settings === 'object' ? mapSettings(settings) : mapSettings({});
    const key = normalizeKey(raw);
    if (key) return key;
    const token = String(raw || '').trim();
    if (!token) return mapped.enabled_keys[0] || 'R';
    const upper = token.toUpperCase();
    for (const k of mapped.enabled_keys) {
        const lab = String(mapped.labels[k] || DEFAULT_LABELS[k])
            .trim()
            .toUpperCase();
        if (lab && lab === upper) return k;
    }
    return mapped.enabled_keys[0] || 'R';
}

function numOrNull(v) {
    if (v == null || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
}

function metalBucket(raw) {
    const s = String(raw || '').trim().toLowerCase();
    if (s.includes('gold')) return 'gold';
    if (s.includes('silver')) return 'silver';
    return s;
}

function metalMatches(stockMetal, wantMetal) {
    const want = metalBucket(wantMetal);
    const have = metalBucket(stockMetal);
    if (!want) return true;
    if (!have) return true;
    return have === want;
}

function normalizeMetalLabel(raw) {
    const m = String(raw || '').trim().slice(0, 32);
    if (!m) return 'Silver';
    const low = m.toLowerCase();
    if (low.includes('gold')) return 'Gold';
    if (low.includes('silver')) return 'Silver';
    return m.charAt(0).toUpperCase() + m.slice(1);
}

function compactCustomerName(name) {
    return String(name || '')
        .trim()
        .toLowerCase()
        .replace(/&/g, ' and ')
        .replace(/[^a-z0-9]+/g, '');
}

async function loadResellerCustomers(query, resellerUserId) {
    return query(
        `SELECT id, name FROM reseller_erp_customers WHERE reseller_user_id = $1 ORDER BY id`,
        [resellerUserId],
    );
}

function resolveCustomerIdFromRows(customers, rawName) {
    const name = String(rawName || '').trim();
    if (!name) return null;
    const base = name.split(/\s*[-–]\s*/)[0].trim();
    const upperName = name.toUpperCase();
    const upperBase = base.toUpperCase();
    for (const row of customers || []) {
        const n = String(row.name || '').trim();
        if (!n) continue;
        const u = n.toUpperCase();
        if (u === upperName || u === upperBase) return row.id;
    }
    const baseLow = base.toLowerCase();
    for (const row of customers || []) {
        const n = String(row.name || '').trim().toLowerCase();
        if (n && n === baseLow) return row.id;
    }
    const compact = compactCustomerName(name);
    if (compact.length >= 4) {
        for (const row of customers || []) {
            const c = compactCustomerName(row.name);
            if (!c) continue;
            if (c === compact || c.includes(compact) || compact.includes(c)) return row.id;
        }
    }
    return null;
}

async function resolveCustomerId(query, resellerUserId, rawName, customersCache) {
    const customers = customersCache || (await loadResellerCustomers(query, resellerUserId));
    return resolveCustomerIdFromRows(customers, rawName);
}

async function loadDesignSkuIndex(query, resellerUserId) {
    const styleRows = await query(
        `SELECT id, style_code, metal_type FROM reseller_erp_design_styles
         WHERE reseller_user_id = $1`,
        [resellerUserId],
    );
    const skuRows = await query(
        `SELECT style_id, sku, metal_type, purity FROM reseller_erp_design_skus
         WHERE reseller_user_id = $1
         ORDER BY sku, purity NULLS LAST`,
        [resellerUserId],
    );
    const stylesByCode = new Map();
    for (const row of styleRows || []) {
        const key = String(row.style_code || '').trim().toUpperCase();
        if (!key) continue;
        if (!stylesByCode.has(key)) stylesByCode.set(key, []);
        stylesByCode.get(key).push(row);
    }
    const skusByStyleId = new Map();
    for (const row of skuRows || []) {
        const sid = row.style_id;
        if (!skusByStyleId.has(sid)) skusByStyleId.set(sid, []);
        skusByStyleId.get(sid).push(row);
    }
    return { stylesByCode, skusByStyleId };
}

function listDesignSkusFromIndex(index, styleCode, metalType, purity) {
    const key = String(styleCode || '').trim().toUpperCase();
    const styleRows = index?.stylesByCode?.get(key) || [];
    const style =
        styleRows.find((r) => metalMatches(r.metal_type, metalType)) ||
        (styleRows.length === 1 ? styleRows[0] : null);
    if (!style?.id) return [];
    const skuRows = index.skusByStyleId.get(style.id) || [];
    const wantPurity = numOrNull(purity);
    return skuRows
        .filter((sk) => metalMatches(sk.metal_type || style.metal_type, metalType))
        .filter((sk) => {
            if (wantPurity == null) return true;
            const p = numOrNull(sk.purity);
            return p != null && Math.abs(p - wantPurity) < 0.0001;
        })
        .map((sk) => ({
            sku: String(sk.sku).trim(),
            purity: numOrNull(sk.purity),
        }))
        .filter((sk) => sk.sku);
}

async function listDesignSkusForStyle(query, resellerUserId, styleCode, metalType, purity, skuIndex) {
    const index = skuIndex || (await loadDesignSkuIndex(query, resellerUserId));
    return listDesignSkusFromIndex(index, styleCode, metalType, purity);
}

async function dropLegacyCustomerSlabUniqueRules(query) {
    await query(`
        ALTER TABLE reseller_erp_customer_slabs
            DROP CONSTRAINT IF EXISTS reseller_erp_customer_slabs_reseller_user_id_customer_id_metal_type_style_code_sku_key;
        ALTER TABLE reseller_erp_customer_slabs
            DROP CONSTRAINT IF EXISTS reseller_erp_customer_slabs_reseller_user_id_customer_id_me_key;
    `);
    await query(`
        DO $drop$
        DECLARE r record;
        BEGIN
          FOR r IN
            SELECT c.conname
            FROM pg_constraint c
            JOIN pg_class t ON t.oid = c.conrelid
            WHERE t.relname = 'reseller_erp_customer_slabs'
              AND c.contype = 'u'
              AND pg_get_constraintdef(c.oid) NOT ILIKE '%purity%'
              AND (
                c.conname LIKE 'reseller_erp_customer_slabs_reseller_user_id_customer_id%'
                OR pg_get_constraintdef(c.oid) ~* 'unique\\s*\\([^)]*sku[^)]*\\)'
              )
          LOOP
            EXECUTE format(
              'ALTER TABLE reseller_erp_customer_slabs DROP CONSTRAINT IF EXISTS %I',
              r.conname
            );
          END LOOP;
        END
        $drop$;
    `);
}

async function ensureCustomerSlabPurityUniqueIndex(query) {
    await dropLegacyCustomerSlabUniqueRules(query);
    await query(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_erp_customer_slabs_unique_purity
            ON reseller_erp_customer_slabs (
                reseller_user_id,
                customer_id,
                upper(trim(metal_type)),
                upper(trim(style_code)),
                upper(trim(sku)),
                coalesce(purity, -1::numeric)
            );
    `);
}

async function upsertCustomerSlabPartial(query, resellerUserId, payload) {
    const {
        customerId,
        metal,
        style,
        sku,
        purity,
        rates,
    } = payload;
    const purityVal = numOrNull(purity);
    const existing = await query(
        `SELECT id FROM reseller_erp_customer_slabs
         WHERE reseller_user_id = $1 AND customer_id = $2
           AND upper(trim(metal_type)) = upper(trim($3))
           AND upper(trim(style_code)) = upper(trim($4))
           AND upper(trim(sku)) = upper(trim($5))
           AND coalesce(purity, -1) = coalesce($6::numeric, -1)
         LIMIT 1`,
        [resellerUserId, customerId, metal, style, sku, purityVal],
    );
    const fields = [
        numOrNull(rates.wastage_pct),
        numOrNull(rates.mc_rate),
        numOrNull(rates.mc_rate_slab_r),
        numOrNull(rates.mc_rate_slab_r1),
        numOrNull(rates.mc_rate_slab_w),
        numOrNull(rates.mc_rate_slab_f),
        numOrNull(rates.metal_slab_r_pct),
        numOrNull(rates.metal_slab_r1_pct),
        numOrNull(rates.metal_slab_w_pct),
        numOrNull(rates.metal_slab_f_pct),
        numOrNull(rates.wastage_pct_slab_r),
        numOrNull(rates.wastage_pct_slab_r1),
        numOrNull(rates.wastage_pct_slab_w),
        numOrNull(rates.wastage_pct_slab_f),
        rates.mc_type != null && String(rates.mc_type).trim() !== ''
            ? String(rates.mc_type).trim().slice(0, 32)
            : null,
    ];
    if (existing[0]?.id) {
        const rows = await query(
            `UPDATE reseller_erp_customer_slabs SET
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
                wastage_pct_slab_r = COALESCE($11, wastage_pct_slab_r),
                wastage_pct_slab_r1 = COALESCE($12, wastage_pct_slab_r1),
                wastage_pct_slab_w = COALESCE($13, wastage_pct_slab_w),
                wastage_pct_slab_f = COALESCE($14, wastage_pct_slab_f),
                mc_type = COALESCE($15, mc_type),
                updated_at = NOW()
             WHERE id = $16
             RETURNING id`,
            [...fields, existing[0].id],
        );
        return rows[0]?.id;
    }
    try {
        const rows = await query(
            `INSERT INTO reseller_erp_customer_slabs (
                reseller_user_id, customer_id, metal_type, style_code, sku, purity,
                wastage_pct, mc_rate, mc_rate_slab_r, mc_rate_slab_r1, mc_rate_slab_w, mc_rate_slab_f,
                metal_slab_r_pct, metal_slab_r1_pct, metal_slab_w_pct, metal_slab_f_pct,
                wastage_pct_slab_r, wastage_pct_slab_r1, wastage_pct_slab_w, wastage_pct_slab_f, mc_type, updated_at
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,NOW())
             RETURNING id`,
            [resellerUserId, customerId, metal, style, sku, purityVal, ...fields],
        );
        return rows[0]?.id;
    } catch (e) {
        if (e.code !== '23505' && !String(e.message || '').includes('unique')) throw e;
        await ensureCustomerSlabPurityUniqueIndex(query);
        const rows = await query(
            `INSERT INTO reseller_erp_customer_slabs (
                reseller_user_id, customer_id, metal_type, style_code, sku, purity,
                wastage_pct, mc_rate, mc_rate_slab_r, mc_rate_slab_r1, mc_rate_slab_w, mc_rate_slab_f,
                metal_slab_r_pct, metal_slab_r1_pct, metal_slab_w_pct, metal_slab_f_pct,
                wastage_pct_slab_r, wastage_pct_slab_r1, wastage_pct_slab_w, wastage_pct_slab_f, mc_type, updated_at
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,NOW())
             RETURNING id`,
            [resellerUserId, customerId, metal, style, sku, purityVal, ...fields],
        );
        return rows[0]?.id;
    }
}

/**
 * Bulk import customer slab rates from parsed Excel rows.
 * Style-only rows apply to every SKU under that style (same as manual “select all SKUs”).
 */
function collapseStyleCode(raw) {
    return String(raw || '')
        .replace(/\s+/g, ' ')
        .trim();
}

async function collectMissingSlabImportCustomers(
    query,
    resellerUserId,
    rawRows,
    defaultCustomerId,
    extraNames,
    customersCache,
) {
    const customers = customersCache || (await loadResellerCustomers(query, resellerUserId));
    const missing = new Set();
    const checked = new Map();
    const names = [];
    for (const raw of rawRows || []) {
        if (!raw || typeof raw !== 'object') continue;
        let customerId = parseInt(String(raw.customer_id || ''), 10);
        if (Number.isFinite(customerId) && customerId > 0) continue;
        names.push(String(raw.customer_name || '').trim());
    }
    for (const extra of extraNames || []) {
        names.push(String(extra || '').trim());
    }
    for (const name of names) {
        if (!name) {
            if (!(Number.isFinite(defaultCustomerId) && defaultCustomerId > 0)) {
                missing.add('(row without CUSTOMER — pick a customer on screen or add CUSTOMER column)');
            }
            continue;
        }
        const key = name.toLowerCase();
        if (checked.has(key)) {
            if (!checked.get(key)) missing.add(name);
            continue;
        }
        const id = resolveCustomerIdFromRows(customers, name);
        checked.set(key, id);
        if (!id) missing.add(name);
    }
    return [...missing];
}

function slabRateFields(rates) {
    return [
        numOrNull(rates.wastage_pct),
        numOrNull(rates.mc_rate),
        numOrNull(rates.mc_rate_slab_r),
        numOrNull(rates.mc_rate_slab_r1),
        numOrNull(rates.mc_rate_slab_w),
        numOrNull(rates.mc_rate_slab_f),
        numOrNull(rates.metal_slab_r_pct),
        numOrNull(rates.metal_slab_r1_pct),
        numOrNull(rates.metal_slab_w_pct),
        numOrNull(rates.metal_slab_f_pct),
        numOrNull(rates.wastage_pct_slab_r),
        numOrNull(rates.wastage_pct_slab_r1),
        numOrNull(rates.wastage_pct_slab_w),
        numOrNull(rates.wastage_pct_slab_f),
        rates.mc_type != null && String(rates.mc_type).trim() !== ''
            ? String(rates.mc_type).trim().slice(0, 32)
            : null,
    ];
}

async function upsertCustomerSlabsBatch(query, resellerUserId, targets) {
    if (!targets.length) return 0;
    const CHUNK = 80;
    let written = 0;
    for (let i = 0; i < targets.length; i += CHUNK) {
        const chunk = targets.slice(i, i + CHUNK);
        const values = [];
        const params = [];
        let p = 1;
        for (const t of chunk) {
            const fields = slabRateFields(t.rates || {});
            values.push(
                `($${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},NOW())`,
            );
            params.push(
                resellerUserId,
                t.customerId,
                t.metal,
                t.style,
                t.sku,
                t.purity,
                ...fields,
            );
        }
        try {
            await query(
                `INSERT INTO reseller_erp_customer_slabs (
                    reseller_user_id, customer_id, metal_type, style_code, sku, purity,
                    wastage_pct, mc_rate, mc_rate_slab_r, mc_rate_slab_r1, mc_rate_slab_w, mc_rate_slab_f,
                    metal_slab_r_pct, metal_slab_r1_pct, metal_slab_w_pct, metal_slab_f_pct,
                    wastage_pct_slab_r, wastage_pct_slab_r1, wastage_pct_slab_w, wastage_pct_slab_f, mc_type, updated_at
                 ) VALUES ${values.join(',')}
                 ON CONFLICT (
                    reseller_user_id,
                    customer_id,
                    (upper(trim(metal_type))),
                    (upper(trim(style_code))),
                    (upper(trim(sku))),
                    (coalesce(purity, (-1)::numeric))
                 ) DO UPDATE SET
                    wastage_pct = COALESCE(EXCLUDED.wastage_pct, reseller_erp_customer_slabs.wastage_pct),
                    mc_rate = COALESCE(EXCLUDED.mc_rate, reseller_erp_customer_slabs.mc_rate),
                    mc_rate_slab_r = COALESCE(EXCLUDED.mc_rate_slab_r, reseller_erp_customer_slabs.mc_rate_slab_r),
                    mc_rate_slab_r1 = COALESCE(EXCLUDED.mc_rate_slab_r1, reseller_erp_customer_slabs.mc_rate_slab_r1),
                    mc_rate_slab_w = COALESCE(EXCLUDED.mc_rate_slab_w, reseller_erp_customer_slabs.mc_rate_slab_w),
                    mc_rate_slab_f = COALESCE(EXCLUDED.mc_rate_slab_f, reseller_erp_customer_slabs.mc_rate_slab_f),
                    metal_slab_r_pct = COALESCE(EXCLUDED.metal_slab_r_pct, reseller_erp_customer_slabs.metal_slab_r_pct),
                    metal_slab_r1_pct = COALESCE(EXCLUDED.metal_slab_r1_pct, reseller_erp_customer_slabs.metal_slab_r1_pct),
                    metal_slab_w_pct = COALESCE(EXCLUDED.metal_slab_w_pct, reseller_erp_customer_slabs.metal_slab_w_pct),
                    metal_slab_f_pct = COALESCE(EXCLUDED.metal_slab_f_pct, reseller_erp_customer_slabs.metal_slab_f_pct),
                    wastage_pct_slab_r = COALESCE(EXCLUDED.wastage_pct_slab_r, reseller_erp_customer_slabs.wastage_pct_slab_r),
                    wastage_pct_slab_r1 = COALESCE(EXCLUDED.wastage_pct_slab_r1, reseller_erp_customer_slabs.wastage_pct_slab_r1),
                    wastage_pct_slab_w = COALESCE(EXCLUDED.wastage_pct_slab_w, reseller_erp_customer_slabs.wastage_pct_slab_w),
                    wastage_pct_slab_f = COALESCE(EXCLUDED.wastage_pct_slab_f, reseller_erp_customer_slabs.wastage_pct_slab_f),
                    mc_type = COALESCE(EXCLUDED.mc_type, reseller_erp_customer_slabs.mc_type),
                    updated_at = NOW()`,
                params,
            );
            written += chunk.length;
        } catch (e) {
            console.warn('customer slabs batch upsert fallback:', e.message);
            for (const t of chunk) {
                await upsertCustomerSlabPartial(query, resellerUserId, t);
                written += 1;
            }
        }
    }
    return written;
}

async function importCustomerSlabsFromRows(query, resellerUserId, rawRows, opts = {}) {
    await ensureCustomerSlabPurityUniqueIndex(query);
    const defaultCustomerId = parseInt(String(opts.default_customer_id || ''), 10);
    let excelRowsApplied = 0;
    let skipped = 0;
    const customersMissing = new Set();
    const customers = await loadResellerCustomers(query, resellerUserId);
    const skuIndex = await loadDesignSkuIndex(query, resellerUserId);
    const pending = [];
    const pendingKeys = new Set();

    for (const raw of rawRows || []) {
        if (!raw || typeof raw !== 'object') {
            skipped += 1;
            continue;
        }
        const style = collapseStyleCode(raw.style_code).slice(0, 128);
        const metal = normalizeMetalLabel(raw.metal_type);
        const rates = raw.rates && typeof raw.rates === 'object' ? { ...raw.rates } : { ...raw };
        const purity = numOrNull(raw.purity ?? rates.purity);
        if (rates.mc_type == null && raw.mc_type != null) rates.mc_type = raw.mc_type;
        const skuSingle = String(raw.sku || '').trim().slice(0, 128);
        let customerId = parseInt(String(raw.customer_id || ''), 10);
        if (!Number.isFinite(customerId) || customerId <= 0) {
            customerId = resolveCustomerIdFromRows(customers, raw.customer_name);
        }
        if (!Number.isFinite(customerId) || customerId <= 0) {
            if (Number.isFinite(defaultCustomerId) && defaultCustomerId > 0) customerId = defaultCustomerId;
        }
        if (!style) {
            skipped += 1;
            continue;
        }
        if (!Number.isFinite(customerId) || customerId <= 0) {
            skipped += 1;
            if (raw.customer_name) customersMissing.add(String(raw.customer_name).trim());
            continue;
        }

        let targets = [];
        if (skuSingle) {
            targets = [{ sku: skuSingle, purity }];
        } else {
            targets = listDesignSkusFromIndex(skuIndex, style, metal, purity);
        }
        if (!targets.length) {
            skipped += 1;
            continue;
        }

        for (const t of targets) {
            const purityVal = t.purity != null ? t.purity : purity;
            const dedupeKey = [
                customerId,
                String(metal).toUpperCase(),
                String(style).toUpperCase(),
                String(t.sku).toUpperCase(),
                purityVal == null ? -1 : purityVal,
            ].join('|');
            const row = {
                customerId,
                metal,
                style,
                sku: t.sku,
                purity: purityVal,
                rates,
            };
            if (pendingKeys.has(dedupeKey)) {
                const idx = pending.findIndex(
                    (p) =>
                        p.customerId === customerId &&
                        String(p.metal).toUpperCase() === String(metal).toUpperCase() &&
                        String(p.style).toUpperCase() === String(style).toUpperCase() &&
                        String(p.sku).toUpperCase() === String(t.sku).toUpperCase() &&
                        (p.purity == null ? -1 : p.purity) === (purityVal == null ? -1 : purityVal),
                );
                if (idx >= 0) pending[idx] = row;
            } else {
                pendingKeys.add(dedupeKey);
                pending.push(row);
            }
        }
        excelRowsApplied += 1;
    }

    const slabRowsUpserted = await upsertCustomerSlabsBatch(query, resellerUserId, pending);

    return {
        slabRowsUpserted,
        excelRowsApplied,
        skipped,
        customersMissing: [...customersMissing],
        rowCount: (rawRows || []).length,
    };
}

function mapCustomerSlab(row) {
    if (!row) return null;
    return {
        id: row.id,
        customer_id: row.customer_id,
        customer_name: row.customer_name || null,
        customer_mobile: row.customer_mobile || null,
        metal_type: row.metal_type,
        style_code: row.style_code,
        sku: row.sku,
        purity: row.purity != null ? Number(row.purity) : null,
        mc_type: row.mc_type || null,
        wastage_pct: row.wastage_pct != null ? Number(row.wastage_pct) : null,
        wastage_pct_slab_r: row.wastage_pct_slab_r != null ? Number(row.wastage_pct_slab_r) : null,
        wastage_pct_slab_r1: row.wastage_pct_slab_r1 != null ? Number(row.wastage_pct_slab_r1) : null,
        wastage_pct_slab_w: row.wastage_pct_slab_w != null ? Number(row.wastage_pct_slab_w) : null,
        wastage_pct_slab_f: row.wastage_pct_slab_f != null ? Number(row.wastage_pct_slab_f) : null,
        mc_rate: row.mc_rate != null ? Number(row.mc_rate) : null,
        mc_rate_slab_r: row.mc_rate_slab_r != null ? Number(row.mc_rate_slab_r) : null,
        mc_rate_slab_r1: row.mc_rate_slab_r1 != null ? Number(row.mc_rate_slab_r1) : null,
        mc_rate_slab_w: row.mc_rate_slab_w != null ? Number(row.mc_rate_slab_w) : null,
        mc_rate_slab_f: row.mc_rate_slab_f != null ? Number(row.mc_rate_slab_f) : null,
        metal_slab_r_pct: row.metal_slab_r_pct != null ? Number(row.metal_slab_r_pct) : null,
        metal_slab_r1_pct: row.metal_slab_r1_pct != null ? Number(row.metal_slab_r1_pct) : null,
        metal_slab_w_pct: row.metal_slab_w_pct != null ? Number(row.metal_slab_w_pct) : null,
        metal_slab_f_pct: row.metal_slab_f_pct != null ? Number(row.metal_slab_f_pct) : null,
        updated_at: row.updated_at,
    };
}

async function ensureSlabSettingsSchema(pool) {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS reseller_erp_slab_settings (
            reseller_user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
            enabled_keys JSONB NOT NULL DEFAULT '["R","R1","W","F","Q"]'::jsonb,
            labels JSONB NOT NULL DEFAULT '{}'::jsonb,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS reseller_erp_customer_slabs (
            id SERIAL PRIMARY KEY,
            reseller_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            customer_id INTEGER NOT NULL REFERENCES reseller_erp_customers(id) ON DELETE CASCADE,
            metal_type VARCHAR(32) NOT NULL DEFAULT 'Silver',
            style_code VARCHAR(128) NOT NULL,
            sku VARCHAR(128) NOT NULL,
            wastage_pct NUMERIC(12, 4),
            mc_rate NUMERIC(14, 4),
            mc_rate_slab_r NUMERIC(14, 4),
            mc_rate_slab_r1 NUMERIC(14, 4),
            mc_rate_slab_w NUMERIC(14, 4),
            mc_rate_slab_f NUMERIC(14, 4),
            metal_slab_r_pct NUMERIC(12, 6),
            metal_slab_r1_pct NUMERIC(12, 6),
            metal_slab_w_pct NUMERIC(12, 6),
            metal_slab_f_pct NUMERIC(12, 6),
            created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
            UNIQUE (reseller_user_id, customer_id, metal_type, style_code, sku)
        );
        ALTER TABLE reseller_erp_customer_slabs ADD COLUMN IF NOT EXISTS purity NUMERIC(8, 2);
        ALTER TABLE reseller_erp_customer_slabs ADD COLUMN IF NOT EXISTS mc_type VARCHAR(32);
        ALTER TABLE reseller_erp_customer_slabs ADD COLUMN IF NOT EXISTS wastage_pct_slab_r NUMERIC(12, 4);
        ALTER TABLE reseller_erp_customer_slabs ADD COLUMN IF NOT EXISTS wastage_pct_slab_r1 NUMERIC(12, 4);
        ALTER TABLE reseller_erp_customer_slabs ADD COLUMN IF NOT EXISTS wastage_pct_slab_w NUMERIC(12, 4);
        ALTER TABLE reseller_erp_customer_slabs ADD COLUMN IF NOT EXISTS wastage_pct_slab_f NUMERIC(12, 4);
    `);
    try {
        await ensureCustomerSlabPurityUniqueIndex((sql, params) => pool.query(sql, params));
    } catch (e) {
        console.warn('customer slabs purity uniqueness:', e.message);
    }
}

async function loadSlabSettings(query, resellerUserId) {
    const rows = await query(
        `SELECT enabled_keys, labels FROM reseller_erp_slab_settings WHERE reseller_user_id = $1`,
        [resellerUserId],
    );
    return mapSettings(rows[0]);
}

function registerResellerErpSlabSettingsRoutes(app, { query, pool, checkAuth, requireJson, erpGate }) {
    ensureSlabSettingsSchema(pool).catch((e) => console.warn('slab settings schema:', e.message));

    app.get('/api/reseller/erp/slab-settings', checkAuth, erpGate, async (req, res) => {
        try {
            res.json(await loadSlabSettings(query, req.user.id));
        } catch (e) {
            res.status(500).json({ error: e.message || 'Failed to load slabs' });
        }
    });

    app.put('/api/reseller/erp/slab-settings', checkAuth, erpGate, requireJson, async (req, res) => {
        try {
            const enabled = parseEnabled(req.body.enabled_keys);
            const labels = parseLabels(req.body.labels);
            const rows = await query(
                `INSERT INTO reseller_erp_slab_settings (reseller_user_id, enabled_keys, labels, updated_at)
                 VALUES ($1, $2::jsonb, $3::jsonb, NOW())
                 ON CONFLICT (reseller_user_id)
                 DO UPDATE SET enabled_keys = EXCLUDED.enabled_keys, labels = EXCLUDED.labels, updated_at = NOW()
                 RETURNING enabled_keys, labels`,
                [req.user.id, JSON.stringify(enabled), JSON.stringify(labels)],
            );
            res.json(mapSettings(rows[0]));
        } catch (e) {
            res.status(500).json({ error: e.message || 'Failed to save slabs' });
        }
    });

    app.get('/api/reseller/erp/customer-slabs', checkAuth, erpGate, async (req, res) => {
        try {
            const customerId = parseInt(String(req.query.customer_id || ''), 10);
            const metalFilter = String(req.query.metal_type || '').trim();
            const params = [req.user.id];
            let sql = `
                SELECT cs.*, c.name AS customer_name, c.mobile AS customer_mobile
                FROM reseller_erp_customer_slabs cs
                LEFT JOIN reseller_erp_customers c ON c.id = cs.customer_id
                WHERE cs.reseller_user_id = $1`;
            if (Number.isFinite(customerId) && customerId > 0) {
                params.push(customerId);
                sql += ` AND cs.customer_id = $${params.length}`;
            }
            if (metalFilter) {
                const bucket = metalBucket(metalFilter);
                if (bucket === 'gold') {
                    params.push('gold');
                    sql += ` AND lower(trim(cs.metal_type)) LIKE '%' || $${params.length} || '%'`;
                } else if (bucket === 'silver') {
                    params.push('silver');
                    sql += ` AND lower(trim(cs.metal_type)) LIKE '%' || $${params.length} || '%'`;
                } else {
                    params.push(metalFilter);
                    sql += ` AND upper(trim(cs.metal_type)) = upper(trim($${params.length}))`;
                }
            }
            sql += ` ORDER BY c.name, cs.metal_type, cs.style_code, cs.sku, cs.purity NULLS LAST`;
            const rows = await query(sql, params);
            res.json({ rows: rows.map(mapCustomerSlab) });
        } catch (e) {
            res.status(500).json({ error: e.message || 'Failed to load customer slabs' });
        }
    });

    app.get('/api/reseller/erp/customer-slabs/lookup', checkAuth, erpGate, async (req, res) => {
        try {
            const customerId = parseInt(String(req.query.customer_id || ''), 10);
            const style = String(req.query.style_code || '').trim();
            const sku = String(req.query.sku || '').trim();
            const metal = String(req.query.metal_type || '').trim() || 'Silver';
            if (!Number.isFinite(customerId) || !style || !sku) {
                return res.json({ row: null });
            }
            const rows = await query(
                `SELECT cs.*, c.name AS customer_name, c.mobile AS customer_mobile
                 FROM reseller_erp_customer_slabs cs
                 LEFT JOIN reseller_erp_customers c ON c.id = cs.customer_id
                 WHERE cs.reseller_user_id = $1 AND cs.customer_id = $2
                   AND LOWER(TRIM(cs.style_code)) = LOWER(TRIM($3))
                   AND LOWER(TRIM(cs.sku)) = LOWER(TRIM($4))
                   AND LOWER(TRIM(cs.metal_type)) = LOWER(TRIM($5))
                 LIMIT 1`,
                [req.user.id, customerId, style, sku, metal],
            );
            res.json({ row: mapCustomerSlab(rows[0]) });
        } catch (e) {
            res.status(500).json({ error: e.message || 'Lookup failed' });
        }
    });

    app.put('/api/reseller/erp/customer-slabs', checkAuth, erpGate, requireJson, async (req, res) => {
        try {
            const customerId = parseInt(String(req.body.customer_id || ''), 10);
            const style = String(req.body.style_code || '').trim().slice(0, 128);
            const sku = String(req.body.sku || '').trim().slice(0, 128);
            const metal = String(req.body.metal_type || 'Silver').trim().slice(0, 32) || 'Silver';
            if (!Number.isFinite(customerId) || customerId <= 0) {
                return res.status(400).json({ error: 'Select a customer' });
            }
            if (!style || !sku) return res.status(400).json({ error: 'Select style and SKU' });
            await ensureCustomerSlabPurityUniqueIndex(query);
            const slabId = await upsertCustomerSlabPartial(query, req.user.id, {
                customerId,
                metal,
                style,
                sku,
                purity: req.body.purity,
                rates: {
                    wastage_pct: req.body.wastage_pct,
                    mc_rate: req.body.mc_rate,
                    mc_rate_slab_r: req.body.mc_rate_slab_r,
                    mc_rate_slab_r1: req.body.mc_rate_slab_r1,
                    mc_rate_slab_w: req.body.mc_rate_slab_w,
                    mc_rate_slab_f: req.body.mc_rate_slab_f,
                    metal_slab_r_pct: req.body.metal_slab_r_pct,
                    metal_slab_r1_pct: req.body.metal_slab_r1_pct,
                    metal_slab_w_pct: req.body.metal_slab_w_pct,
                    metal_slab_f_pct: req.body.metal_slab_f_pct,
                    wastage_pct_slab_r: req.body.wastage_pct_slab_r,
                    wastage_pct_slab_r1: req.body.wastage_pct_slab_r1,
                    wastage_pct_slab_w: req.body.wastage_pct_slab_w,
                    wastage_pct_slab_f: req.body.wastage_pct_slab_f,
                    mc_type: req.body.mc_type,
                },
            });
            const rows = await query(
                `SELECT cs.*, c.name AS customer_name, c.mobile AS customer_mobile
                 FROM reseller_erp_customer_slabs cs
                 LEFT JOIN reseller_erp_customers c ON c.id = cs.customer_id
                 WHERE cs.id = $1 AND cs.reseller_user_id = $2`,
                [slabId, req.user.id],
            );
            res.json({ row: mapCustomerSlab(rows[0]) });
        } catch (e) {
            res.status(500).json({ error: e.message || 'Failed to save customer slab' });
        }
    });

    app.post('/api/reseller/erp/customer-slabs/import', checkAuth, erpGate, requireJson, async (req, res) => {
        try {
            const rows = Array.isArray(req.body.rows) ? req.body.rows : [];
            if (!rows.length) {
                return res.status(400).json({
                    error: 'No rows to import. Use METAL, STYLE, and your slab column names (MC, MC SPOT, etc.).',
                });
            }
            if (rows.length > 5000) {
                return res.status(400).json({ error: 'Too many rows (max 5000 per upload).' });
            }
            const defaultCustomerId = parseInt(String(req.body.default_customer_id || ''), 10);
            const defaultId = Number.isFinite(defaultCustomerId) && defaultCustomerId > 0 ? defaultCustomerId : null;
            const extraNames = Array.isArray(req.body.customer_names) ? req.body.customer_names : [];
            const customersMissing = await collectMissingSlabImportCustomers(
                query,
                req.user.id,
                rows,
                defaultId,
                extraNames,
            );
            if (customersMissing.length) {
                return res.status(400).json({
                    error: `Customer not found in CRM: ${customersMissing.slice(0, 6).join(', ')}${
                        customersMissing.length > 6 ? ` (+${customersMissing.length - 6} more)` : ''
                    }. Add them under Customers, or pick one customer on screen before upload to import only their rows.`,
                    customersMissing,
                });
            }
            const result = await importCustomerSlabsFromRows(query, req.user.id, rows, {
                default_customer_id: defaultId,
            });
            res.json(result);
        } catch (e) {
            console.error('customer slabs import:', e);
            res.status(500).json({ error: e.message || 'Failed to import customer slabs' });
        }
    });

    app.delete('/api/reseller/erp/customer-slabs/:id', checkAuth, erpGate, async (req, res) => {
        try {
            if (!isErpShopAdmin(req) || !req.session?.shadowUnlocked) {
                return res.status(403).json({ error: 'Delete is only available in Jainav mode.' });
            }
            const id = parseInt(String(req.params.id), 10);
            const rows = await query(
                `DELETE FROM reseller_erp_customer_slabs WHERE id = $1 AND reseller_user_id = $2 RETURNING id`,
                [id, req.user.id],
            );
            if (!rows.length) return res.status(404).json({ error: 'Not found' });
            res.json({ success: true });
        } catch (e) {
            res.status(500).json({ error: e.message || 'Failed to delete' });
        }
    });
}

module.exports = {
    SLAB_KEYS,
    DEFAULT_LABELS,
    loadSlabSettings,
    resolveCustomerRateSlab,
    importCustomerSlabsFromRows,
    registerResellerErpSlabSettingsRoutes,
};