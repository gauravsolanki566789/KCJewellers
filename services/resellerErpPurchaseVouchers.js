/**
 * Reseller ERP — purchase vouchers (PV0001…), weight tally with stock upload.
 */

const { randomUUID } = require('crypto');
const { requireJainavUnlockedAdmin, isErpShopAdmin, getSessionOperator } = require('./resellerErpOperators');
const { loadJewelleryLedgerMetalEnabled } = require('./erpJewelleryLedgerSettings');
const { roundMetalGm, normalizeJewelleryMetal } = require('./erpLedgerMetal');
const { istTodayIso } = require('./erpDateNormalize');
const { listCategories, slugify } = require('./resellerErpLedgerCategories');
const { lookupDesignDefaultsBySku } = require('./resellerErpDesignMaster');
const { healOrphanSoldPiecesInBatch } = require('./resellerErpStockPieces');

const PV_CATEGORY_VALUES = new Set(['metal', 'item', 'repair', 'return', 'sample', 'non_metal']);

function normalizePvCategory(raw) {
    const s = slugify(raw) || trimStr(raw, 64).toLowerCase().replace(/[\s-]+/g, '_');
    if (s === 'nonmetal') return 'non_metal';
    if (!s) return null;
    if (PV_CATEGORY_VALUES.has(s)) return s;
    return s;
}

async function resolvePvCategory(query, resellerUserId, raw) {
    const s = normalizePvCategory(raw);
    if (!s) return null;
    const cats = await listCategories(query, resellerUserId);
    const hit = cats.find((c) => c.slug === s);
    return hit ? hit.slug : PV_CATEGORY_VALUES.has(s) ? s : null;
}

function pvCategoryDisplayLabel(code) {
    if (!code) return '';
    const map = {
        metal: 'Metal',
        item: 'Item',
        repair: 'Repair',
        return: 'Return',
        sample: 'Sample',
        non_metal: 'Non metal',
    };
    return map[code] || String(code).replace(/_/g, ' ');
}

function trimStr(v, max = 500) {
    const s = String(v ?? '').trim();
    return s.length > max ? s.slice(0, max) : s;
}

function parseAmount(v) {
    if (v == null || v === '') return null;
    const n = Number(String(v).replace(/[,₹\s]/g, ''));
    return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

function parseWeightKg(v) {
    if (v == null || v === '') return null;
    const n = Number(String(v).replace(/[,₹\s]/g, ''));
    return Number.isFinite(n) ? Math.round(n * 1000) / 1000 : null;
}

/** Staff enter grams; legacy clients may still send kg in weight_kg. */
function resolvePurchaseWeightKg(body) {
    if (body.weight_gm != null && body.weight_gm !== '') {
        const gm = Number(String(body.weight_gm).replace(/[,₹\s]/g, ''));
        if (Number.isFinite(gm) && gm > 0) {
            return Math.round((gm / 1000) * 1000000) / 1000000;
        }
    }
    if (body.weight_unit === 'gm' || body.weight_unit === 'g') {
        const gm = Number(String(body.weight_kg || '').replace(/[,₹\s]/g, ''));
        if (Number.isFinite(gm) && gm > 0) {
            return Math.round((gm / 1000) * 1000000) / 1000000;
        }
    }
    return parseWeightKg(body.weight_kg);
}

function parseDateOrNull(v) {
    if (v == null || v === '') return null;
    const s = String(v).trim();
    if (!s) return null;
    const dmY = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
    if (dmY) {
        return `${dmY[3]}-${dmY[2].padStart(2, '0')}-${dmY[1].padStart(2, '0')}`;
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    const dt = new Date(s);
    if (!Number.isNaN(dt.getTime())) return dt.toISOString().slice(0, 10);
    return null;
}

async function coercePvEntryDate(req, query, requested, existingDate) {
    const today = istTodayIso();
    const parsed = parseDateOrNull(requested);
    const kept = parseDateOrNull(existingDate);
    if (isErpShopAdmin(req)) return parsed || kept || today;
    const metalOn = await loadJewelleryLedgerMetalEnabled(query, req.user.id);
    if (metalOn) return kept || today;
    return parsed || kept || today;
}

async function ensurePurchaseSchema(pool) {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS reseller_erp_purchase_vouchers (
            id SERIAL PRIMARY KEY,
            reseller_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            pv_number VARCHAR(32) NOT NULL,
            entry_date DATE NOT NULL DEFAULT CURRENT_DATE,
            vendor_name VARCHAR(255),
            vendor_bill_ref VARCHAR(120),
            amount_inr NUMERIC(14, 2) NOT NULL DEFAULT 0,
            weight_kg NUMERIC(12, 3) NOT NULL DEFAULT 0,
            received_weight_kg NUMERIC(12, 3) NOT NULL DEFAULT 0,
            metal_type VARCHAR(32),
            narration TEXT,
            ledger_entry_id INTEGER,
            status VARCHAR(32) NOT NULL DEFAULT 'open',
            stock_batch_id UUID,
            created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
            UNIQUE (reseller_user_id, pv_number)
        );
        CREATE TABLE IF NOT EXISTS reseller_erp_employees (
            id SERIAL PRIMARY KEY,
            reseller_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            name VARCHAR(255) NOT NULL,
            mobile VARCHAR(20),
            role_label VARCHAR(120),
            active BOOLEAN NOT NULL DEFAULT true,
            created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        ALTER TABLE reseller_erp_ledger_entries
            ADD COLUMN IF NOT EXISTS pv_id INTEGER,
            ADD COLUMN IF NOT EXISTS employee_id INTEGER,
            ADD COLUMN IF NOT EXISTS weight_kg NUMERIC(12, 3);
        ALTER TABLE reseller_erp_stock_batches
            ADD COLUMN IF NOT EXISTS purchase_voucher_id INTEGER;
        ALTER TABLE reseller_erp_purchase_vouchers
            ADD COLUMN IF NOT EXISTS customer_id INTEGER REFERENCES reseller_erp_customers(id) ON DELETE SET NULL;
        ALTER TABLE reseller_erp_purchase_vouchers
            ALTER COLUMN weight_kg TYPE NUMERIC(14, 6),
            ALTER COLUMN received_weight_kg TYPE NUMERIC(14, 6);
        ALTER TABLE reseller_erp_ledger_entries
            ALTER COLUMN weight_kg TYPE NUMERIC(14, 6);
        ALTER TABLE reseller_erp_ledger_entries
            ADD COLUMN IF NOT EXISTS jewellery_metal VARCHAR(16);
        ALTER TABLE reseller_erp_purchase_vouchers
            ADD COLUMN IF NOT EXISTS pv_category VARCHAR(32);
        ALTER TABLE reseller_erp_purchase_vouchers
            ADD COLUMN IF NOT EXISTS metal_rate_per_gm NUMERIC(14, 4);
        ALTER TABLE reseller_erp_purchase_vouchers
            ADD COLUMN IF NOT EXISTS style_code VARCHAR(128);
        ALTER TABLE reseller_erp_purchase_vouchers
            ADD COLUMN IF NOT EXISTS sku VARCHAR(128);
        ALTER TABLE reseller_erp_purchase_vouchers
            ADD COLUMN IF NOT EXISTS receipt_no VARCHAR(120);
        ALTER TABLE reseller_erp_ledger_entries
            ADD COLUMN IF NOT EXISTS ledger_category VARCHAR(64);
        ALTER TABLE reseller_erp_purchase_vouchers
            ADD COLUMN IF NOT EXISTS pv_lines_json JSONB NOT NULL DEFAULT '[]'::jsonb;
        ALTER TABLE reseller_erp_purchase_vouchers
            ADD COLUMN IF NOT EXISTS purchased_as_job_work BOOLEAN NOT NULL DEFAULT false;
        ALTER TABLE reseller_erp_ledger_entries
            ADD COLUMN IF NOT EXISTS purchased_as_job_work BOOLEAN NOT NULL DEFAULT false;
    `);
}

function parseBoolFlag(v) {
    return v === true || v === 'true' || v === 1 || v === '1' || v === 'on';
}

function pvCategoryUsesSkuLines(cat) {
    const s = String(cat || '').toLowerCase();
    return s === 'item' || s === 'repair' || s === 'return';
}

function parsePvItemLines(body) {
    const out = [];
    const push = (sku, weightGm, styleCode, grossGm, metalPct) => {
        const sk = trimStr(sku, 128).toUpperCase();
        const gm = Number(weightGm);
        if (!sk || !Number.isFinite(gm) || gm <= 0) return;
        out.push({
            sku: sk,
            style_code: trimStr(styleCode, 128).toUpperCase() || null,
            weight_gm: roundMetalGm(gm),
            gross_wt_gm: grossGm != null && Number.isFinite(Number(grossGm)) ? roundMetalGm(Number(grossGm)) : null,
            metal_pct: metalPct != null && Number.isFinite(Number(metalPct)) ? Number(metalPct) : null,
        });
    };
    const rawLines = Array.isArray(body.pv_lines) ? body.pv_lines : [];
    for (const row of rawLines) {
        if (!row || typeof row !== 'object') continue;
        push(row.sku, row.weight_gm ?? row.weightGm, row.style_code ?? row.style, row.gross_wt_gm, row.metal_pct);
    }
    if (body.sku && (body.weight_gm != null || body.weight_kg != null)) {
        const primaryGm =
            body.weight_gm != null
                ? Number(String(body.weight_gm).replace(/[,₹\s]/g, ''))
                : resolvePurchaseWeightKg(body) != null
                  ? resolvePurchaseWeightKg(body) * 1000
                  : null;
        push(body.sku, primaryGm, body.style_code || body.style, body.gross_wt_gm, body.metal_pct);
    }
    const seen = new Set();
    return out.filter((l) => {
        const k = `${l.sku}|${l.weight_gm}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
    });
}

function computePvMetalRatePerGm(amountInr, weightGm) {
    const amt = Number(amountInr);
    const gm = Number(weightGm);
    if (!Number.isFinite(amt) || amt <= 0 || !Number.isFinite(gm) || gm <= 0) return null;
    return Math.round((amt / gm) * 10000) / 10000;
}

/** Keep PV holds / pending in sync when the linked ledger metal weight is edited. */
async function syncPurchaseVoucherWeightFromLedger(query, resellerUserId, pvId, metalGm, amountInr) {
    if (!pvId) return null;
    const gm = roundMetalGm(Math.abs(Number(metalGm) || 0));
    if (!(gm >= 0.0005)) return null;
    const kg = gm / 1000;
    const pvRows = await query(
        `SELECT id, amount_inr FROM reseller_erp_purchase_vouchers WHERE id = $1 AND reseller_user_id = $2`,
        [pvId, resellerUserId],
    );
    if (!pvRows.length) return null;
    const amt =
        amountInr != null && Number.isFinite(Number(amountInr))
            ? Number(amountInr)
            : Number(pvRows[0].amount_inr) || 0;
    const rate = computePvMetalRatePerGm(amt, gm);
    const updated = await query(
        `UPDATE reseller_erp_purchase_vouchers
         SET weight_kg = $1, metal_rate_per_gm = $2, updated_at = NOW()
         WHERE id = $3 AND reseller_user_id = $4
         RETURNING *`,
        [kg, rate, pvId, resellerUserId],
    );
    return updated[0] || null;
}

function mapPv(row) {
    if (!row) return row;
    const weightKg = Number(row.weight_kg) || 0;
    const receivedKg = Number(row.received_weight_kg) || 0;
    const weightGm = roundPvGm(weightKg * 1000);
    const receivedGm = roundPvGm(receivedKg * 1000);
    const pendingGm = roundPvGm(Math.max(0, weightGm - receivedGm));
    const pendingKg = pendingGm / 1000;
    return {
        id: row.id,
        pv_number: row.pv_number,
        entry_date: row.entry_date,
        vendor_name: row.vendor_name,
        vendor_bill_ref: row.vendor_bill_ref,
        amount_inr: Number(row.amount_inr) || 0,
        weight_kg: weightKg,
        received_weight_kg: receivedKg,
        pending_weight_kg: pendingKg,
        weight_gm: weightGm,
        received_weight_gm: receivedGm,
        pending_weight_gm: pendingGm,
        metal_type: row.metal_type,
        pv_category: row.pv_category || null,
        style_code: row.style_code || null,
        sku: row.sku || null,
        narration: row.narration,
        ledger_entry_id: row.ledger_entry_id,
        status: row.status,
        stock_batch_id: row.stock_batch_id,
        customer_id: row.customer_id,
        customer_name: row.customer_name || null,
        customer_mobile: row.customer_mobile || null,
        customer_gstin: row.customer_gstin || null,
        customer_address: row.customer_address || null,
        metal_rate_per_gm: row.metal_rate_per_gm != null ? Number(row.metal_rate_per_gm) : null,
        receipt_no: row.receipt_no || null,
        purchased_as_job_work: !!row.purchased_as_job_work,
        pv_lines: parseJsonPvLines(row.pv_lines_json),
        created_at: row.created_at,
        updated_at: row.updated_at,
    };
}

function parseJsonPvLines(raw) {
    if (raw == null) return [];
    let v = raw;
    if (typeof v === 'string') {
        try {
            v = JSON.parse(v);
        } catch {
            return [];
        }
    }
    return Array.isArray(v) ? v : [];
}

async function nextPvNumber(query, resellerUserId) {
    const rows = await query(
        `SELECT pv_number FROM reseller_erp_purchase_vouchers
         WHERE reseller_user_id = $1 AND pv_number ~ '^PV[0-9]+$'`,
        [resellerUserId],
    );
    const used = new Set();
    const re = /^PV(\d+)$/i;
    for (const row of rows) {
        const m = re.exec(String(row.pv_number || '').trim().toUpperCase());
        if (m) used.add(parseInt(m[1], 10));
    }
    let n = 1;
    while (used.has(n)) n += 1;
    return `PV${String(n).padStart(4, '0')}`;
}

function roundPvGm(n) {
    const v = Number(n);
    if (!Number.isFinite(v)) return 0;
    return Math.round(v * 1000) / 1000;
}

function formatPvGm(n) {
    return `${roundPvGm(n).toLocaleString('en-IN', {
        maximumFractionDigits: 3,
        minimumFractionDigits: 0,
    })} g`;
}

async function assertPvAcceptsAddedWeight(query, resellerUserId, pvId, addedWeightGm) {
    const addGm = roundPvGm(addedWeightGm);
    if (!pvId || addGm <= 0) return null;
    const rows = await query(
        `SELECT * FROM reseller_erp_purchase_vouchers WHERE id = $1 AND reseller_user_id = $2`,
        [pvId, resellerUserId],
    );
    if (!rows.length) return null;
    const pv = mapPv(rows[0]);
    const pvGm = roundPvGm(pv.weight_gm);
    const receivedGm = roundPvGm(pv.received_weight_gm);
    const pendingGm = roundPvGm(pv.pending_weight_gm);
    if (addGm > pendingGm + 0.05) {
        const excessGm = roundPvGm(addGm - pendingGm);
        const err = new Error(
            `This Excel is ${formatPvGm(addGm)}. ${pv.pv_number} holds ${formatPvGm(pvGm)}. ` +
                `Already uploaded ${formatPvGm(receivedGm)}. Pending ${formatPvGm(pendingGm)}. ` +
                `Excel exceeds the voucher by ${formatPvGm(excessGm)}. Reduce the Excel weight and try again.`,
        );
        err.status = 400;
        err.code = 'PV_WEIGHT_EXCEEDED';
        err.purchase_voucher = pv;
        err.excel_weight_gm = addGm;
        err.excess_weight_gm = excessGm;
        throw err;
    }
    return pv;
}

async function applyReceivedWeight(query, resellerUserId, pvId, addedWeightKg) {
    if (!pvId || !Number.isFinite(addedWeightKg) || addedWeightKg <= 0) return null;
    const rows = await query(
        `UPDATE reseller_erp_purchase_vouchers SET
            received_weight_kg = LEAST(weight_kg, received_weight_kg + $1),
            status = CASE
                WHEN (received_weight_kg + $1) >= weight_kg - 0.00005 THEN 'tallied'
                WHEN (received_weight_kg + $1) > 0 THEN 'partial'
                ELSE status
            END,
            updated_at = NOW()
         WHERE id = $2 AND reseller_user_id = $3
         RETURNING *`,
        [addedWeightKg, pvId, resellerUserId],
    );
    return rows[0] ? mapPv(rows[0]) : null;
}

async function sumBatchPieceWeightKg(query, resellerUserId, batchId) {
    if (!batchId) return 0;
    const rows = await query(
        `SELECT COALESCE(SUM(COALESCE(avg_weight, 0)), 0)::numeric AS total_gm
         FROM reseller_erp_stock_pieces
         WHERE batch_id = $1::uuid AND reseller_user_id = $2
           AND status NOT IN ('split', 'merged')`,
        [batchId, resellerUserId],
    );
    const gm = Number(rows[0]?.total_gm) || 0;
    return Math.round((gm / 1000) * 1000000) / 1000000;
}

function pvStatusFromReceived(weightKg, receivedKg) {
    const holdGm = roundPvGm((Number(weightKg) || 0) * 1000);
    const receivedGm = roundPvGm((Number(receivedKg) || 0) * 1000);
    if (receivedGm <= 0.0005) return 'open';
    if (receivedGm >= holdGm - 0.05) return 'tallied';
    return 'partial';
}

/** Reconcile PV uploaded weight from live pieces in its stock batch (e.g. after deletes). */
async function syncPvReceivedWeightFromStock(query, resellerUserId, pvId) {
    if (!pvId) return null;
    const pvRows = await query(
        `SELECT * FROM reseller_erp_purchase_vouchers WHERE id = $1 AND reseller_user_id = $2`,
        [pvId, resellerUserId],
    );
    if (!pvRows.length) return null;
    const pv = pvRows[0];
    const batchId = pv.stock_batch_id;
    const receivedKg = batchId ? await sumBatchPieceWeightKg(query, resellerUserId, batchId) : 0;
    const weightKg = Number(pv.weight_kg) || 0;
    const status = pvStatusFromReceived(weightKg, receivedKg);
    const updated = await query(
        `UPDATE reseller_erp_purchase_vouchers SET
            received_weight_kg = $1,
            status = $2,
            updated_at = NOW()
         WHERE id = $3 AND reseller_user_id = $4
         RETURNING *`,
        [receivedKg, status, pvId, resellerUserId],
    );
    return updated[0] ? mapPv(updated[0]) : null;
}

async function syncPvReceivedWeightForBatch(query, resellerUserId, batchId) {
    if (!batchId) return null;
    const rows = await query(
        `SELECT purchase_voucher_id FROM reseller_erp_stock_batches
         WHERE id = $1::uuid AND reseller_user_id = $2`,
        [batchId, resellerUserId],
    );
    const pvId = rows[0]?.purchase_voucher_id;
    if (!pvId) return null;
    return syncPvReceivedWeightFromStock(query, resellerUserId, pvId);
}

async function deletePurchaseVoucherById(query, resellerUserId, pvId) {
    const pvRows = await query(
        `SELECT * FROM reseller_erp_purchase_vouchers WHERE id = $1 AND reseller_user_id = $2`,
        [pvId, resellerUserId],
    );
    if (!pvRows.length) return null;
    const pv = pvRows[0];

    if (pv.stock_batch_id) {
        try {
            await healOrphanSoldPiecesInBatch(query, resellerUserId, pv.stock_batch_id);
            await query(
                `UPDATE reseller_erp_stock_pieces p SET
                    status = 'in_stock',
                    sold_bill_id = NULL,
                    shadow_bill_id = NULL,
                    updated_at = NOW()
                 WHERE p.batch_id = $1::uuid AND p.reseller_user_id = $2
                   AND p.status IN ('sold', 'shadow_sold', 'lane')
                   AND (
                        (p.sold_bill_id IS NOT NULL AND NOT EXISTS (
                            SELECT 1 FROM reseller_erp_bills b
                            WHERE b.id = p.sold_bill_id AND b.reseller_user_id = $2
                        ))
                        OR (p.shadow_bill_id IS NOT NULL AND NOT EXISTS (
                            SELECT 1 FROM reseller_erp_shadow_bills b
                            WHERE b.id = p.shadow_bill_id AND b.reseller_user_id = $2
                        ))
                   )`,
                [pv.stock_batch_id, resellerUserId],
            );
        } catch (healErr) {
            console.warn('pv delete heal sold:', healErr.message);
        }
        let sold = await query(
            `SELECT 1 FROM reseller_erp_stock_pieces
             WHERE batch_id = $1::uuid AND reseller_user_id = $2 AND status IN ('sold', 'shadow_sold', 'lane') LIMIT 1`,
            [pv.stock_batch_id, resellerUserId],
        );
        if (sold.length) {
            try {
                await query(
                    `UPDATE reseller_erp_stock_pieces SET
                        status = 'in_stock',
                        sold_bill_id = NULL,
                        shadow_bill_id = NULL,
                        updated_at = NOW()
                     WHERE batch_id = $1::uuid AND reseller_user_id = $2
                       AND status IN ('sold', 'shadow_sold', 'lane')`,
                    [pv.stock_batch_id, resellerUserId],
                );
            } catch (forceErr) {
                console.warn('pv delete force restore sold:', forceErr.message);
            }
            sold = await query(
                `SELECT 1 FROM reseller_erp_stock_pieces
                 WHERE batch_id = $1::uuid AND reseller_user_id = $2 AND status IN ('sold', 'shadow_sold', 'lane') LIMIT 1`,
                [pv.stock_batch_id, resellerUserId],
            );
            if (sold.length) {
                throw Object.assign(
                    new Error('Cannot delete — some stock from this PV was sold. Remove sold items first.'),
                    { status: 400 },
                );
            }
        }
        await query(
            `DELETE FROM reseller_erp_stock_pieces
             WHERE batch_id = $1::uuid AND reseller_user_id = $2 AND status = 'in_stock'`,
            [pv.stock_batch_id, resellerUserId],
        );
        await query(
            `DELETE FROM reseller_erp_stock_import_batches
             WHERE stock_batch_id = $1::uuid AND reseller_user_id = $2`,
            [pv.stock_batch_id, resellerUserId],
        );
        await query(
            `DELETE FROM reseller_erp_stock_batches WHERE id = $1::uuid AND reseller_user_id = $2`,
            [pv.stock_batch_id, resellerUserId],
        );
    }

    if (pv.ledger_entry_id) {
        await query(
            `DELETE FROM reseller_erp_ledger_entries WHERE id = $1 AND reseller_user_id = $2`,
            [pv.ledger_entry_id, resellerUserId],
        );
    } else {
        await query(
            `DELETE FROM reseller_erp_ledger_entries WHERE pv_id = $1 AND reseller_user_id = $2`,
            [pv.id, resellerUserId],
        );
    }

    await query(
        `DELETE FROM reseller_erp_purchase_vouchers WHERE id = $1 AND reseller_user_id = $2`,
        [pv.id, resellerUserId],
    );

    return pv.pv_number;
}

function registerResellerErpPurchaseVoucherRoutes(app, deps) {
    const { query, pool, checkAuth, requireJson, erpGate } = deps;

    ensurePurchaseSchema(pool).catch((e) => console.warn('erp purchase schema:', e.message));

    app.get('/api/reseller/erp/purchase-vouchers/next-number', checkAuth, erpGate, async (req, res) => {
        try {
            const pv_number = await nextPvNumber(query, req.user.id);
            res.json({ pv_number });
        } catch (e) {
            res.status(500).json({ error: e.message || 'Failed' });
        }
    });

    app.get('/api/reseller/erp/purchase-vouchers', checkAuth, erpGate, async (req, res) => {
        try {
            const status = trimStr(req.query.status, 32);
            const params = [req.user.id];
            let sql = `SELECT pv.*,
                              c.name AS customer_name,
                              c.mobile AS customer_mobile,
                              c.gstin AS customer_gstin,
                              c.address AS customer_address
                       FROM reseller_erp_purchase_vouchers pv
                       LEFT JOIN reseller_erp_customers c ON c.id = pv.customer_id
                       WHERE pv.reseller_user_id = $1`;
            if (status) {
                params.push(status);
                sql += ` AND status = $${params.length}`;
            }
            sql += ` ORDER BY entry_date DESC, id DESC LIMIT 500`;
            const rows = await query(sql, params);
            res.json({ purchase_vouchers: rows.map(mapPv) });
        } catch (e) {
            res.status(500).json({ error: e.message || 'Failed to list PVs' });
        }
    });

    app.get('/api/reseller/erp/purchase-vouchers/lookup', checkAuth, erpGate, async (req, res) => {
        try {
            const pvRaw = trimStr(req.query.pv || req.query.pv_number, 32).toUpperCase();
            if (!pvRaw) return res.status(400).json({ error: 'pv required' });
            const rows = await query(
                `SELECT * FROM reseller_erp_purchase_vouchers
                 WHERE reseller_user_id = $1 AND UPPER(pv_number) = $2 LIMIT 1`,
                [req.user.id, pvRaw],
            );
            if (!rows.length) return res.status(404).json({ error: 'Purchase voucher not found' });
            const pv = mapPv(rows[0]);
            let batch = null;
            if (pv.stock_batch_id) {
                const b = await query(
                    `SELECT id, batch_label, row_count, purchase_voucher_id FROM reseller_erp_stock_batches
                     WHERE id = $1::uuid AND reseller_user_id = $2`,
                    [pv.stock_batch_id, req.user.id],
                );
                batch = b[0] || null;
            }
            res.json({ purchase_voucher: pv, batch });
        } catch (e) {
            res.status(500).json({ error: e.message || 'Lookup failed' });
        }
    });

    app.post('/api/reseller/erp/purchase-vouchers/open-batch', checkAuth, erpGate, requireJson, async (req, res) => {
        try {
            const pvRaw = trimStr(req.body.pv_number, 32).toUpperCase();
            if (!pvRaw) return res.status(400).json({ error: 'pv_number required' });
            const pvRows = await query(
                `SELECT * FROM reseller_erp_purchase_vouchers
                 WHERE reseller_user_id = $1 AND UPPER(pv_number) = $2 LIMIT 1`,
                [req.user.id, pvRaw],
            );
            if (!pvRows.length) return res.status(404).json({ error: 'Purchase voucher not found' });
            const pv = pvRows[0];
            if (pv.status === 'tallied') {
                return res.status(400).json({ error: 'This PV is already tallied — stock taken in.' });
            }
            let batchId = pv.stock_batch_id;
            if (!batchId) {
                batchId = randomUUID();
                await query(
                    `INSERT INTO reseller_erp_stock_batches (id, reseller_user_id, batch_label, row_count, purchase_voucher_id)
                     VALUES ($1::uuid, $2, $3, 0, $4)`,
                    [batchId, req.user.id, pv.pv_number, pv.id],
                );
                await query(
                    `UPDATE reseller_erp_purchase_vouchers SET stock_batch_id = $1, updated_at = NOW()
                     WHERE id = $2`,
                    [batchId, pv.id],
                );
            }
            const batch = (
                await query(`SELECT * FROM reseller_erp_stock_batches WHERE id = $1::uuid`, [batchId])
            )[0];
            res.json({
                success: true,
                purchase_voucher: mapPv({ ...pv, stock_batch_id: batchId }),
                batch,
            });
        } catch (e) {
            res.status(500).json({ error: e.message || 'Failed to open batch' });
        }
    });

    app.post('/api/reseller/erp/purchase-vouchers', checkAuth, erpGate, requireJson, async (req, res) => {
        try {
            const metalTypeRaw = trimStr(req.body.metal_type, 32).toUpperCase();
            const isGeneralPurchase =
                metalTypeRaw === 'GENERAL' ||
                metalTypeRaw === 'OTHER' ||
                !!req.body.general_purchase;

            if (isGeneralPurchase) {
                const amount = parseAmount(req.body.amount_inr);
                if (amount == null || amount <= 0) {
                    return res.status(400).json({ error: 'Valid amount required' });
                }
                const entryDate = await coercePvEntryDate(req, query, req.body.entry_date);
                const vendorName = trimStr(req.body.vendor_name, 255);
                const vendorBillRef = trimStr(req.body.vendor_bill_ref, 120);
                const paymentMode = trimStr(req.body.payment_mode, 32).toLowerCase() || 'neft';
                const narrationRaw = trimStr(req.body.narration, 2000);
                const customerIdRaw = parseInt(String(req.body.customer_id || ''), 10);
                const customerId =
                    Number.isFinite(customerIdRaw) && customerIdRaw > 0 ? customerIdRaw : null;
                let generalCustomerName = null;
                if (customerId) {
                    const cust = await query(
                        `SELECT id, name FROM reseller_erp_customers WHERE id = $1 AND reseller_user_id = $2 LIMIT 1`,
                        [customerId, req.user.id],
                    );
                    if (!cust.length) return res.status(400).json({ error: 'Customer not found' });
                    generalCustomerName = trimStr(cust[0].name, 255);
                }
                const ref = vendorBillRef || trimStr(req.body.reference_no, 120);
                const receiptNo = trimStr(req.body.receipt_no, 120);
                const generalCat = await resolvePvCategory(
                    query,
                    req.user.id,
                    req.body.pv_category || req.body.category,
                );
                const purchasedAsJobWork = parseBoolFlag(req.body.purchased_as_job_work);
                const partyName = generalCustomerName || vendorName || null;
                const ledgerNarration =
                    narrationRaw ||
                    (partyName
                        ? `Purchase from ${partyName}${ref ? ` · ${ref}` : ''}`
                        : ref
                          ? `Purchase · ${ref}`
                          : 'Purchase');
                const ledgerRows = await query(
                    `INSERT INTO reseller_erp_ledger_entries (
                        reseller_user_id, entry_date, entry_type, amount_inr, payment_mode,
                        reference_no, counterparty_name, narration, is_suspense, ledger_scope,
                        customer_id, ledger_category, purchased_as_job_work
                     ) VALUES ($1,$2,'purchase',$3,$4,$5,$6,$7,false,'official',$8,$9,$10)
                     RETURNING id`,
                    [
                        req.user.id,
                        entryDate,
                        amount,
                        paymentMode,
                        ref || receiptNo,
                        partyName,
                        ledgerNarration,
                        customerId,
                        generalCat,
                        purchasedAsJobWork,
                    ],
                );
                return res.json({
                    success: true,
                    general_purchase: true,
                    ledger_entry_id: ledgerRows[0].id,
                });
            }

            const metalLedgerOn = await loadJewelleryLedgerMetalEnabled(query, req.user.id);
            let amount = parseAmount(req.body.amount_inr);
            const pvItemLines = parsePvItemLines(req.body);
            let weightKg = resolvePurchaseWeightKg(req.body);
            if (pvItemLines.length) {
                const sumGm = pvItemLines.reduce((s, l) => s + (Number(l.weight_gm) || 0), 0);
                weightKg = Math.round((sumGm / 1000) * 1000000) / 1000000;
            }
            if (weightKg == null || weightKg <= 0) return res.status(400).json({ error: 'Valid weight (grams) required' });
            const paymentMode =
                trimStr(req.body.payment_mode, 32).toLowerCase() || (metalLedgerOn ? 'metal' : 'neft');
            const weightGm = roundMetalGm(weightKg * 1000);
            if (metalLedgerOn && (paymentMode === 'metal' || amount == null || amount <= 0)) {
                amount = amount != null && amount > 0 ? amount : 0;
            } else if (amount == null || amount <= 0) {
                return res.status(400).json({ error: 'Valid amount required' });
            }

            const pvNumber =
                trimStr(req.body.pv_number, 32).toUpperCase() ||
                (await nextPvNumber(query, req.user.id));
            const entryDate = await coercePvEntryDate(req, query, req.body.entry_date);
            const vendorName = trimStr(req.body.vendor_name, 255);
            const vendorBillRef = trimStr(req.body.vendor_bill_ref, 120);
            const receiptNo = trimStr(req.body.receipt_no, 120);
            const metalType = trimStr(req.body.metal_type, 32);
            const narration = trimStr(req.body.narration, 2000);
            let pvCategory = await resolvePvCategory(
                query,
                req.user.id,
                req.body.pv_category || req.body.category,
            );
            if (metalLedgerOn) {
                if (!pvCategory) {
                    return res.status(400).json({
                        error: 'Select a category',
                    });
                }
            } else {
                pvCategory = pvCategory || null;
            }
            let styleCode = trimStr(req.body.style_code || req.body.style, 128).toUpperCase();
            let skuCode = trimStr(req.body.sku, 128).toUpperCase();
            let pvLinesJson = [];
            if (!pvCategoryUsesSkuLines(pvCategory)) {
                styleCode = '';
                skuCode = '';
            } else if (metalLedgerOn) {
                const lines =
                    pvItemLines.length > 0
                        ? pvItemLines
                        : skuCode && weightGm > 0
                          ? [
                                {
                                    sku: skuCode,
                                    style_code: styleCode || null,
                                    weight_gm: weightGm,
                                },
                            ]
                          : [];
                if (!lines.length) {
                    return res.status(400).json({
                        error: `Choose at least one SKU and weight for ${pvCategoryDisplayLabel(pvCategory) || 'this'} purchases`,
                    });
                }
                for (const line of lines) {
                    if (!line.sku) {
                        return res.status(400).json({ error: 'Each item line needs a SKU' });
                    }
                    if (!(Number(line.weight_gm) > 0)) {
                        return res.status(400).json({ error: 'Each item line needs weight in grams' });
                    }
                    try {
                        const def = await lookupDesignDefaultsBySku(
                            query,
                            req.user.id,
                            line.sku,
                            metalType,
                            line.metal_pct,
                        );
                        if (def?.style_code) line.style_code = def.style_code;
                        if (def?.metal_type && !line.metal_type) line.metal_type = def.metal_type;
                    } catch {
                        /* optional */
                    }
                }
                pvLinesJson = lines;
                styleCode = lines.length === 1 ? lines[0].style_code || '' : '';
                skuCode = lines.length === 1 ? lines[0].sku : '';
            } else if (!styleCode || !skuCode) {
                return res.status(400).json({
                    error: `Choose a style and SKU from design master when category is ${pvCategoryDisplayLabel(pvCategory) || 'Item'}`,
                });
            }
            const customerIdRaw = parseInt(String(req.body.customer_id || ''), 10);
            const customerId =
                Number.isFinite(customerIdRaw) && customerIdRaw > 0 ? customerIdRaw : null;
            let customerName = null;
            if (customerId) {
                const cust = await query(
                    `SELECT id, name FROM reseller_erp_customers WHERE id = $1 AND reseller_user_id = $2 LIMIT 1`,
                    [customerId, req.user.id],
                );
                if (!cust.length) return res.status(400).json({ error: 'Customer not found' });
                customerName = trimStr(cust[0].name, 255);
            }
            if (customerName && !vendorName) vendorName = customerName;

            const purchasedAsJobWork = parseBoolFlag(req.body.purchased_as_job_work);
            const metalRatePerGm = computePvMetalRatePerGm(amount, weightGm);
            const insertPvSql = `INSERT INTO reseller_erp_purchase_vouchers (
                    reseller_user_id, pv_number, entry_date, vendor_name, vendor_bill_ref,
                    amount_inr, weight_kg, metal_type, pv_category, narration, status, customer_id,
                    metal_rate_per_gm, style_code, sku, receipt_no, pv_lines_json, purchased_as_job_work
                 ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'open',$11,$12,$13,$14,$15,$16::jsonb,$17)
                 RETURNING *`;
            const insertPvParams = [
                req.user.id,
                pvNumber,
                entryDate,
                vendorName,
                vendorBillRef,
                amount,
                weightKg,
                metalType,
                pvCategory,
                narration,
                customerId,
                metalRatePerGm,
                styleCode || null,
                skuCode || null,
                receiptNo || null,
                JSON.stringify(pvLinesJson || []),
                purchasedAsJobWork,
            ];
            let pvRows;
            try {
                pvRows = await query(insertPvSql, insertPvParams);
            } catch (e) {
                const msg = String(e.message || '');
                if (msg.includes('style_code') || msg.includes('sku') || msg.includes('receipt_no')) {
                    await query(
                        `ALTER TABLE reseller_erp_purchase_vouchers
                         ADD COLUMN IF NOT EXISTS style_code VARCHAR(128)`,
                    );
                    await query(
                        `ALTER TABLE reseller_erp_purchase_vouchers
                         ADD COLUMN IF NOT EXISTS sku VARCHAR(128)`,
                    );
                    await query(
                        `ALTER TABLE reseller_erp_purchase_vouchers
                         ADD COLUMN IF NOT EXISTS receipt_no VARCHAR(120)`,
                    );
                    pvRows = await query(insertPvSql, insertPvParams);
                } else {
                    throw e;
                }
            }
            const pv = pvRows[0];

            const ledgerAmount =
                metalLedgerOn && paymentMode === 'metal' ? 0 : amount;
            const ledgerMetalGm =
                metalLedgerOn && weightGm > 0 ? roundMetalGm(weightGm) : null;
            const jewelleryMetal = normalizeJewelleryMetal(metalType) || 'silver';
            const catBit = pvCategory ? `${pvCategoryDisplayLabel(pvCategory)} · ` : '';
            const counterpartyName = customerName || vendorName || null;
            const ledgerNarration =
                narration ||
                `${catBit}${jewelleryMetal === 'gold' ? 'Gold ' : ''}Stock purchase ${pvNumber} · ${weightGm.toFixed(3)} g`;
            const op = getSessionOperator(req);
            const staffName =
                String(op?.displayName || op?.username || req.user?.name || req.user?.email || '')
                    .trim()
                    .slice(0, 255) || null;
            const ledgerRows = await query(
                `INSERT INTO reseller_erp_ledger_entries (
                    reseller_user_id, entry_date, entry_type, amount_inr, payment_mode,
                    reference_no, counterparty_name, narration, is_suspense, ledger_scope,
                    pv_id, weight_kg, metal_gm, customer_id, jewellery_metal, ledger_category,
                    purchased_as_job_work,
                    created_by_user_id, created_by_operator_id, created_by_name
                 ) VALUES ($1,$2,'purchase',$3,$4,$5,$6,$7,false,'official',$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
                 RETURNING id`,
                [
                    req.user.id,
                    entryDate,
                    ledgerAmount,
                    paymentMode,
                    pvNumber,
                    counterpartyName,
                    ledgerNarration,
                    pv.id,
                    weightKg,
                    ledgerMetalGm,
                    customerId,
                    jewelleryMetal,
                    pvCategory,
                    purchasedAsJobWork,
                    req.user.id,
                    op?.id || null,
                    staffName,
                ],
            );

            await query(
                `UPDATE reseller_erp_purchase_vouchers SET ledger_entry_id = $1 WHERE id = $2`,
                [ledgerRows[0].id, pv.id],
            );

            res.json({ success: true, purchase_voucher: mapPv({ ...pv, ledger_entry_id: ledgerRows[0].id }) });
        } catch (e) {
            if (e.code === '23505') {
                return res.status(409).json({ error: 'PV number already exists' });
            }
            console.error('erp purchase create:', e);
            res.status(500).json({ error: e.message || 'Failed to create purchase' });
        }
    });

    app.get('/api/reseller/erp/employees', checkAuth, erpGate, async (req, res) => {
        try {
            const rows = await query(
                `SELECT * FROM reseller_erp_employees
                 WHERE reseller_user_id = $1 AND active = true
                 ORDER BY name ASC`,
                [req.user.id],
            );
            res.json({ employees: rows });
        } catch (e) {
            res.status(500).json({ error: e.message || 'Failed to list employees' });
        }
    });

    app.post('/api/reseller/erp/employees', checkAuth, erpGate, requireJson, async (req, res) => {
        try {
            const name = trimStr(req.body.name, 255);
            if (!name) return res.status(400).json({ error: 'Name required' });
            const rows = await query(
                `INSERT INTO reseller_erp_employees (reseller_user_id, name, mobile, role_label)
                 VALUES ($1,$2,$3,$4) RETURNING *`,
                [
                    req.user.id,
                    name,
                    trimStr(req.body.mobile, 20),
                    trimStr(req.body.role_label, 120),
                ],
            );
            res.json({ success: true, employee: rows[0] });
        } catch (e) {
            res.status(500).json({ error: e.message || 'Failed to add employee' });
        }
    });

    app.delete('/api/reseller/erp/purchase-vouchers/:id', checkAuth, erpGate, requireJainavUnlockedAdmin(), async (req, res) => {
        try {
            const id = parseInt(String(req.params.id), 10);
            if (!Number.isFinite(id)) return res.status(400).json({ error: 'Invalid id' });
            const deleted = await deletePurchaseVoucherById(query, req.user.id, id);
            if (!deleted) return res.status(404).json({ error: 'Purchase voucher not found' });
            res.json({ success: true, deleted_pv_number: deleted });
        } catch (e) {
            if (e.status === 400) return res.status(400).json({ error: e.message });
            console.error('erp purchase delete:', e);
            res.status(500).json({ error: e.message || 'Failed to delete purchase voucher' });
        }
    });
}

module.exports = {
    ensurePurchaseSchema,
    registerResellerErpPurchaseVoucherRoutes,
    applyReceivedWeight,
    assertPvAcceptsAddedWeight,
    mapPv,
    deletePurchaseVoucherById,
    syncPurchaseVoucherWeightFromLedger,
    syncPvReceivedWeightFromStock,
    syncPvReceivedWeightForBatch,
};
