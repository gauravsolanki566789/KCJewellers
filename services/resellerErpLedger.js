/**
 * Reseller ERP — customer payment ledger (receipts, suspense, bank import).
 */

const LEDGER_ENTRY_TYPES = new Set([
    'payment_in',
    'payment_out',
    'suspense_in',
    'bill_advance',
    'adjustment',
    'purchase',
    'expense',
    'salary',
    'opening',
    'opening_balance',
]);

const PAYMENT_MODES = new Set(['cash', 'upi', 'neft', 'imps', 'cheque', 'card', 'other', 'bank', 'gpay', 'mixed', 'metal']);

const LEDGER_SCOPES = new Set(['official', 'lane']);

const {
    buildCustomerAccount,
    buildDaybook,
    buildCustomerBalancesReport,
    buildMetalBalancesByTypeReport,
    customerAccountToCsv,
    ledgerPaymentEntriesToCsv,
    customerBalancesReportToCsv,
    daybookToCsv,
} = require('./resellerErpCustomerAccount');
const {
    buildGstSalesRegisterReport,
    buildLaneAllBillsDetailReport,
    buildGstFilingSummaryReport,
    gstSalesRegisterToCsv,
    gstFilingSummaryToCsv,
    laneBillsDetailToCsv,
} = require('./resellerErpLedgerSalesReports');
const { normDateIso, istTodayIso } = require('./erpDateNormalize');
const { deletePurchaseVoucherById, syncPurchaseVoucherWeightFromLedger } = require('./resellerErpPurchaseVouchers');
const {
    requireJainavUnlockedAdmin,
    isErpShopAdmin,
    getSessionOperator,
} = require('./resellerErpOperators');
const {
    parseMetalGm,
    metalGmFromLedgerRow,
    roundMetalGm,
    virtualMetalReceiptSettlement,
    isFixedAssetMetalRow,
    normalizeJewelleryMetal,
} = require('./erpLedgerMetal');
const {
    getCustomerBalancesBeforeLedgerEntry,
    loadShopDaybookOpening,
    setOfficialBillLedgerMode,
} = require('./resellerErpCustomerAccount');
const {
    createMetalIssueFromLedgerEntry,
    deleteLinkedMetalIssueBill,
    assertMetalIssueNarrationIfRequired,
} = require('./resellerErpMetalIssue');

const { loadJewelleryLedgerMetalEnabled } = require('./erpJewelleryLedgerSettings');

function trimStr(v, max = 500) {
    const s = String(v ?? '').trim();
    return s.length > max ? s.slice(0, max) : s;
}

function parseAmount(v) {
    if (v == null || v === '') return null;
    const n = Number(String(v).replace(/[,₹\s]/g, ''));
    return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

function parseGrossWtGm(v) {
    if (v == null || v === '') return null;
    const n = Number(String(v).replace(/[,gG\s]/g, ''));
    if (!Number.isFinite(n) || n <= 0) return null;
    return roundMetalGm(n);
}

function parseMetalPct(v) {
    if (v == null || v === '') return null;
    const n = Number(String(v).replace(/[,%\s]/g, ''));
    if (!Number.isFinite(n) || n <= 0 || n > 100.5) return null;
    return Math.round(n * 10000) / 10000;
}

function excelSerialToIso(n) {
    if (!Number.isFinite(n) || n < 20000 || n > 80000) return null;
    const epoch = Date.UTC(1899, 11, 30);
    const dt = new Date(epoch + Math.round(n) * 86400000);
    if (Number.isNaN(dt.getTime())) return null;
    return dt.toISOString().slice(0, 10);
}

function parseDateOrNull(v) {
    if (v == null || v === '') return null;
    if (v instanceof Date && !Number.isNaN(v.getTime())) {
        const y = v.getFullYear();
        const m = String(v.getMonth() + 1).padStart(2, '0');
        const d = String(v.getDate()).padStart(2, '0');
        return `${y}-${m}-${d}`;
    }
    if (typeof v === 'number') return excelSerialToIso(v);
    const s = String(v).trim();
    if (!s) return null;
    const asNum = Number(s);
    if (/^\d+(\.\d+)?$/.test(s) && asNum > 20000 && asNum < 80000) return excelSerialToIso(asNum);
    const dmY = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
    if (dmY) {
        return `${dmY[3]}-${dmY[2].padStart(2, '0')}-${dmY[1].padStart(2, '0')}`;
    }
    const dMonY = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(s);
    if (dMonY) {
        const months = {
            jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06',
            jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12',
        };
        const m = months[dMonY[2].toLowerCase()];
        if (m) return `${dMonY[3]}-${m}-${dMonY[1].padStart(2, '0')}`;
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    const dt = new Date(s);
    if (!Number.isNaN(dt.getTime())) return dt.toISOString().slice(0, 10);
    return null;
}

async function coerceLedgerEntryDate(req, requested, query, existingDate) {
    const today = istTodayIso();
    const parsed = parseDateOrNull(requested);
    const kept = parseDateOrNull(existingDate);
    if (isErpShopAdmin(req)) return parsed || kept || today;
    let metalOn = false;
    try {
        metalOn = query ? await loadJewelleryLedgerMetalEnabled(query, req.user.id) : false;
    } catch {
        metalOn = false;
    }
    if (metalOn) return kept || today;
    return parsed || kept || today;
}

function parseDrCrHint(v) {
    const s = String(v ?? '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z]/g, '');
    if (!s) return null;
    if (s === 'cr' || s === 'c' || s === 'credit' || s === 'deposit' || s === 'received') return 'in';
    if (s === 'dr' || s === 'd' || s === 'debit' || s === 'withdrawal' || s === 'paid' || s === 'payout') return 'out';
    if (s.includes('credit') && !s.includes('debit')) return 'in';
    if (s.includes('debit') && !s.includes('credit')) return 'out';
    return null;
}

/** Credit / deposit = received. Debit / withdrawal = paid out. */
function resolveBankCreditDebit(credit, debit, amountRaw, drCr) {
    const cr = credit != null && credit > 0 ? credit : null;
    const dr = debit != null && debit > 0 ? debit : null;
    if (cr && !dr) return { amount: cr, entryType: 'payment_in' };
    if (dr && !cr) return { amount: dr, entryType: 'payment_out' };
    if (cr && dr) {
        if (cr >= dr) return { amount: cr, entryType: 'payment_in' };
        return { amount: dr, entryType: 'payment_out' };
    }
    if (amountRaw != null && amountRaw !== 0) {
        const abs = Math.abs(amountRaw);
        const hint = parseDrCrHint(drCr);
        if (hint === 'in') return { amount: abs, entryType: 'payment_in' };
        if (hint === 'out') return { amount: abs, entryType: 'payment_out' };
        return { amount: abs, entryType: amountRaw < 0 ? 'payment_out' : 'payment_in' };
    }
    return null;
}

function normalizeKey(k) {
    return String(k || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ');
}

function pickField(row, aliases) {
    const keys = Object.keys(row || {});
    const norms = keys.map((k) => ({ k, n: normalizeKey(k).trim() }));
    for (const alias of aliases) {
        const a = normalizeKey(alias).trim();
        if (!a) continue;
        const exact = norms.find((x) => x.n === a);
        if (exact && String(row[exact.k] ?? '').trim() !== '') return row[exact.k];
    }
    for (const alias of aliases) {
        const a = normalizeKey(alias).trim();
        if (!a || a.length <= 2) continue;
        const hit = norms.find((x) => x.n === a || x.n.startsWith(`${a} `) || x.n.includes(` ${a}`));
        if (hit && String(row[hit.k] ?? '').trim() !== '') return row[hit.k];
    }
    return null;
}

function mapLedgerEntry(row, extras = {}) {
    if (!row) return row;
    return {
        id: row.id,
        entry_date: normDateIso(row.entry_date) || row.entry_date,
        entry_type: row.entry_type,
        amount_inr: row.amount_inr != null ? Number(row.amount_inr) : 0,
        customer_id: row.customer_id,
        customer_name: row.customer_name || extras.customer_name || null,
        bill_id: row.bill_id,
        bill_number: row.bill_number || extras.bill_number || null,
        payment_mode: row.payment_mode,
        reference_no: row.reference_no,
        bank_name: row.bank_name,
        counterparty_name: row.counterparty_name,
        narration: row.narration,
        is_suspense: !!row.is_suspense,
        resolved_at: row.resolved_at,
        import_batch_id: row.import_batch_id,
        ledger_scope: row.ledger_scope || 'official',
        pv_id: row.pv_id,
        pv_number: row.pv_number || extras.pv_number || null,
        employee_id: row.employee_id,
        weight_kg: row.weight_kg != null ? Number(row.weight_kg) : null,
        metal_gm: metalGmFromLedgerRow(row) || null,
        jewellery_metal: normalizeJewelleryMetal(row.jewellery_metal) || null,
        ledger_category: row.ledger_category || null,
        gross_wt_gm: row.gross_wt_gm != null ? Number(row.gross_wt_gm) : null,
        metal_pct: row.metal_pct != null ? Number(row.metal_pct) : null,
        source_ledger_entry_id:
            row.source_ledger_entry_id != null ? Number(row.source_ledger_entry_id) : null,
        created_by_user_id: row.created_by_user_id != null ? Number(row.created_by_user_id) : null,
        created_by_operator_id:
            row.created_by_operator_id != null ? Number(row.created_by_operator_id) : null,
        created_by_name: row.created_by_name || null,
        created_at: row.created_at,
        updated_at: row.updated_at,
    };
}

async function issuedNetGmAgainstReceipt(query, resellerUserId, receiptId, excludeEntryId = null) {
    const params = [resellerUserId, receiptId];
    let sql = `
        SELECT COALESCE(SUM(ABS(metal_gm)), 0)::numeric AS issued
        FROM reseller_erp_ledger_entries
        WHERE reseller_user_id = $1
          AND source_ledger_entry_id = $2
          AND is_suspense = false`;
    if (excludeEntryId != null) {
        params.push(excludeEntryId);
        sql += ` AND id <> $${params.length}`;
    }
    const rows = await query(sql, params);
    return Number(rows[0]?.issued) || 0;
}

async function listAvailableMetalReceipts(query, resellerUserId, opts) {
    const jewelleryMetal = normalizeJewelleryMetal(opts.jewelleryMetal);
    const ledgerScope = LEDGER_SCOPES.has(opts.ledgerScope) ? opts.ledgerScope : 'official';
    const rows = await query(
        `SELECT e.id, e.entry_date, e.reference_no, e.metal_gm, e.gross_wt_gm, e.metal_pct,
                e.jewellery_metal, e.ledger_category, e.created_at, e.customer_id,
                c.name AS customer_name,
                COALESCE(iss.issued_gm, 0)::numeric AS issued_gm
         FROM reseller_erp_ledger_entries e
         LEFT JOIN reseller_erp_customers c ON c.id = e.customer_id AND c.reseller_user_id = e.reseller_user_id
         LEFT JOIN (
             SELECT source_ledger_entry_id, SUM(ABS(metal_gm)) AS issued_gm
             FROM reseller_erp_ledger_entries
             WHERE reseller_user_id = $1
               AND source_ledger_entry_id IS NOT NULL
               AND is_suspense = false
             GROUP BY source_ledger_entry_id
         ) iss ON iss.source_ledger_entry_id = e.id
         WHERE e.reseller_user_id = $1
           AND e.ledger_scope = $2
           AND e.entry_type = 'payment_in'
           AND e.fixed_asset_metal = false
           AND e.is_suspense = false
           AND e.metal_gm IS NOT NULL
           AND ABS(e.metal_gm) >= 0.0005
         ORDER BY e.entry_date DESC, e.id DESC
         LIMIT 200`,
        [resellerUserId, ledgerScope],
    );
    const out = [];
    for (const r of rows) {
        const jm = normalizeJewelleryMetal(r.jewellery_metal) || 'silver';
        if (jewelleryMetal && jm !== jewelleryMetal) continue;
        const receivedNet = Math.abs(parseMetalGm(r.metal_gm) || 0);
        const issued = Number(r.issued_gm) || 0;
        const remaining = roundMetalGm(receivedNet - issued);
        if (remaining < 0.001) continue;
        let gross = parseGrossWtGm(r.gross_wt_gm);
        let pct = parseMetalPct(r.metal_pct);
        if (gross == null && receivedNet > 0) gross = receivedNet;
        if (pct == null) pct = 100;
        const fineFromGross = gross != null && pct != null ? roundMetalGm(gross * (pct / 100)) : null;
        out.push({
            id: r.id,
            entry_date: normDateIso(r.entry_date) || r.entry_date,
            reference_no: r.reference_no || null,
            gross_wt_gm: gross,
            metal_pct: pct,
            received_metal_gm: receivedNet,
            remaining_metal_gm: remaining,
            metal_gm: remaining,
            fine_metal_gm: fineFromGross,
            jewellery_metal: jm,
            ledger_category: r.ledger_category || null,
            customer_id: r.customer_id != null ? Number(r.customer_id) : null,
            customer_name: trimStr(r.customer_name, 255) || null,
            created_at: r.created_at,
        });
    }
    return out;
}

function grossGmForLedgerMetalRow(row) {
    let gross = parseGrossWtGm(row.gross_wt_gm);
    const pct = parseMetalPct(row.metal_pct) ?? 100;
    const net = Math.abs(parseMetalGm(row.metal_gm) || 0);
    if (gross != null && gross > 0) return gross;
    if (net > 0 && pct > 0) return roundMetalGm(net / (pct / 100));
    return net > 0 ? net : 0;
}

/** Shop stock by jewellery metal + purity % (gross grams in − gross grams out). */
async function listMetalPurityPools(query, resellerUserId, opts) {
    const jewelleryMetal = normalizeJewelleryMetal(opts.jewelleryMetal);
    const ledgerScope = LEDGER_SCOPES.has(opts.ledgerScope) ? opts.ledgerScope : 'official';
    const rows = await query(
        `SELECT entry_type, metal_gm, gross_wt_gm, metal_pct, jewellery_metal, ledger_category, payment_mode
         FROM reseller_erp_ledger_entries
         WHERE reseller_user_id = $1
           AND ledger_scope = $2
           AND fixed_asset_metal = false
           AND is_suspense = false
           AND metal_gm IS NOT NULL
           AND ABS(metal_gm) >= 0.0005
           AND entry_type IN ('payment_in', 'payment_out')`,
        [resellerUserId, ledgerScope],
    );
    const buckets = new Map();
    for (const row of rows) {
        if (row.entry_type === 'payment_in') {
            const mode = String(row.payment_mode || '').toLowerCase();
            const cat = String(row.ledger_category || '').toLowerCase().replace(/[\s-]+/g, '_');
            if (mode !== 'metal' && cat !== 'metal' && row.gross_wt_gm == null) continue;
        }
        const jm = normalizeJewelleryMetal(row.jewellery_metal) || 'silver';
        if (jewelleryMetal && jm !== jewelleryMetal) continue;
        const pct = parseMetalPct(row.metal_pct) ?? 100;
        const key = `${jm}:${pct}`;
        const gross = grossGmForLedgerMetalRow(row);
        if (!(gross >= 0.0005)) continue;
        const b = buckets.get(key) || {
            jewellery_metal: jm,
            metal_pct: pct,
            remaining_gross_gm: 0,
        };
        if (row.entry_type === 'payment_in') b.remaining_gross_gm += gross;
        else b.remaining_gross_gm -= gross;
        buckets.set(key, b);
    }
    return [...buckets.values()]
        .filter((b) => b.remaining_gross_gm > 0.0005)
        .map((b) => {
            const gross = roundMetalGm(b.remaining_gross_gm);
            const pct = Number(b.metal_pct) || 100;
            return {
                ...b,
                remaining_gross_gm: gross,
                remaining_net_gm: roundMetalGm(gross * (pct / 100)),
            };
        })
        .sort((a, b) => b.metal_pct - a.metal_pct);
}

function pctKeysMatch(a, b) {
    if (a == null || b == null) return false;
    return Math.abs(Number(a) - Number(b)) < 0.00015;
}

async function ensureLedgerSchema(pool) {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS reseller_erp_ledger_import_batches (
            id SERIAL PRIMARY KEY,
            reseller_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            file_name VARCHAR(255),
            row_count INTEGER NOT NULL DEFAULT 0,
            created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_reseller_erp_ledger_import_batches_reseller
            ON reseller_erp_ledger_import_batches (reseller_user_id, created_at DESC);

        CREATE TABLE IF NOT EXISTS reseller_erp_ledger_entries (
            id SERIAL PRIMARY KEY,
            reseller_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            entry_date DATE NOT NULL DEFAULT CURRENT_DATE,
            entry_type VARCHAR(32) NOT NULL DEFAULT 'payment_in',
            amount_inr NUMERIC(14, 2) NOT NULL DEFAULT 0,
            customer_id INTEGER REFERENCES reseller_erp_customers(id) ON DELETE SET NULL,
            bill_id INTEGER REFERENCES reseller_erp_bills(id) ON DELETE SET NULL,
            payment_mode VARCHAR(32) NOT NULL DEFAULT 'other',
            reference_no VARCHAR(120),
            bank_name VARCHAR(120),
            counterparty_name VARCHAR(255),
            narration TEXT,
            is_suspense BOOLEAN NOT NULL DEFAULT false,
            resolved_at TIMESTAMPTZ,
            import_batch_id INTEGER REFERENCES reseller_erp_ledger_import_batches(id) ON DELETE SET NULL,
            ledger_scope VARCHAR(16) NOT NULL DEFAULT 'official',
            created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        ALTER TABLE reseller_erp_ledger_entries
            ADD COLUMN IF NOT EXISTS ledger_scope VARCHAR(16) NOT NULL DEFAULT 'official';
        ALTER TABLE reseller_erp_ledger_entries
            ADD COLUMN IF NOT EXISTS shadow_bill_id INTEGER;
        ALTER TABLE reseller_erp_ledger_entries
            ADD COLUMN IF NOT EXISTS weight_kg NUMERIC(12, 3);
        ALTER TABLE reseller_erp_ledger_entries
            ADD COLUMN IF NOT EXISTS metal_gm NUMERIC(14, 3);
        ALTER TABLE reseller_erp_ledger_entries
            ADD COLUMN IF NOT EXISTS metal_cleared_gm NUMERIC(14, 3);
        ALTER TABLE reseller_erp_ledger_entries
            ADD COLUMN IF NOT EXISTS virtual_metal_inr BOOLEAN NOT NULL DEFAULT false;
        ALTER TABLE reseller_erp_ledger_entries
            ADD COLUMN IF NOT EXISTS fixed_asset_metal BOOLEAN NOT NULL DEFAULT false;
        ALTER TABLE reseller_erp_ledger_entries
            ADD COLUMN IF NOT EXISTS jewellery_metal VARCHAR(16);
        ALTER TABLE reseller_erp_ledger_entries
            ADD COLUMN IF NOT EXISTS ledger_category VARCHAR(64);
        ALTER TABLE reseller_erp_ledger_entries
            ADD COLUMN IF NOT EXISTS gross_wt_gm NUMERIC(14, 3);
        ALTER TABLE reseller_erp_ledger_entries
            ADD COLUMN IF NOT EXISTS metal_pct NUMERIC(8, 4);
        ALTER TABLE reseller_erp_ledger_entries
            ADD COLUMN IF NOT EXISTS source_ledger_entry_id INTEGER
            REFERENCES reseller_erp_ledger_entries(id) ON DELETE SET NULL;
        ALTER TABLE reseller_erp_ledger_entries
            ADD COLUMN IF NOT EXISTS created_by_user_id INTEGER;
        ALTER TABLE reseller_erp_ledger_entries
            ADD COLUMN IF NOT EXISTS created_by_operator_id INTEGER;
        ALTER TABLE reseller_erp_ledger_entries
            ADD COLUMN IF NOT EXISTS created_by_name VARCHAR(255);
        CREATE INDEX IF NOT EXISTS idx_reseller_erp_ledger_source_receipt
            ON reseller_erp_ledger_entries (reseller_user_id, source_ledger_entry_id)
            WHERE source_ledger_entry_id IS NOT NULL;
        CREATE TABLE IF NOT EXISTS reseller_erp_daybook_openings (
            id SERIAL PRIMARY KEY,
            reseller_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            ledger_scope VARCHAR(16) NOT NULL DEFAULT 'official',
            opening_date DATE NOT NULL,
            opening_inr NUMERIC(14, 2) NOT NULL DEFAULT 0,
            opening_metal_gm NUMERIC(16, 6) NOT NULL DEFAULT 0,
            jewellery_metal VARCHAR(16),
            created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
            UNIQUE (reseller_user_id, ledger_scope)
        );
        CREATE INDEX IF NOT EXISTS idx_reseller_erp_ledger_entries_reseller_date
            ON reseller_erp_ledger_entries (reseller_user_id, entry_date DESC, id DESC);
        CREATE INDEX IF NOT EXISTS idx_reseller_erp_ledger_entries_customer
            ON reseller_erp_ledger_entries (reseller_user_id, customer_id, entry_date DESC);
        CREATE INDEX IF NOT EXISTS idx_reseller_erp_ledger_entries_suspense
            ON reseller_erp_ledger_entries (reseller_user_id, is_suspense)
            WHERE is_suspense = true;
    `);
}

async function findDuplicateEntry(query, resellerUserId, row) {
    const ref = trimStr(row.reference_no, 120);
    if (!ref) return null;
    const hits = await query(
        `SELECT id FROM reseller_erp_ledger_entries
         WHERE reseller_user_id = $1
           AND reference_no = $2
           AND entry_date = $3::date
           AND amount_inr = $4
           AND entry_type = $5
         LIMIT 1`,
        [resellerUserId, ref, row.entry_date, row.amount_inr, row.entry_type],
    );
    return hits[0] || null;
}

async function matchCustomerByHint(query, resellerUserId, hint) {
    const s = trimStr(hint, 255);
    if (!s) return null;
    const digits = s.replace(/\D/g, '');
    if (digits.length >= 10) {
        const mobile = digits.slice(-10);
        const byMobile = await query(
            `SELECT id, name FROM reseller_erp_customers
             WHERE reseller_user_id = $1 AND RIGHT(REGEXP_REPLACE(COALESCE(mobile,''), '[^0-9]', '', 'g'), 10) = $2
             LIMIT 1`,
            [resellerUserId, mobile],
        );
        if (byMobile[0]) return byMobile[0];
    }
    const byName = await query(
        `SELECT id, name FROM reseller_erp_customers
         WHERE reseller_user_id = $1 AND name ILIKE $2
         ORDER BY LENGTH(name) ASC
         LIMIT 1`,
        [resellerUserId, s],
    );
    if (byName[0]) return byName[0];
    const fuzzy = await query(
        `SELECT id, name FROM reseller_erp_customers
         WHERE reseller_user_id = $1 AND $2 ILIKE '%' || name || '%'
         ORDER BY LENGTH(name) DESC
         LIMIT 1`,
        [resellerUserId, s],
    );
    return fuzzy[0] || null;
}

function normalizeImportRow(row, extras = {}) {
    let entryType = trimStr(row.entry_type, 32);
    let amount = parseAmount(row.amount_inr);
    const credit = parseAmount(
        row.credit ?? pickField(row, ['credit', 'deposit', 'cr amount', 'credit amount', 'deposit amt', 'cr']),
    );
    const debit = parseAmount(
        row.debit ?? pickField(row, ['debit', 'withdrawal', 'dr amount', 'debit amount', 'withdrawal amt', 'dr']),
    );
    const amountRaw = parseAmount(row.amount ?? pickField(row, ['amount', 'transaction amount', 'amt']));
    const drCr = row.dr_cr ?? pickField(row, ['dr cr', 'cr dr', 'debit credit']);
    const inferred = resolveBankCreditDebit(credit, debit, amountRaw, drCr);

    if (amount == null || amount <= 0) {
        if (!inferred) return null;
        amount = inferred.amount;
        entryType = inferred.entryType;
    } else if (entryType !== 'payment_in' && entryType !== 'payment_out') {
        if (inferred) entryType = inferred.entryType;
    }

    if (amount == null || amount <= 0) return null;
    if (!LEDGER_ENTRY_TYPES.has(entryType)) {
        entryType = entryType === 'payment_out' ? 'payment_out' : 'payment_in';
    }

    const entryDate =
        parseDateOrNull(row.entry_date) ||
        parseDateOrNull(
            pickField(row, ['txn date', 'transaction date', 'value date', 'posting date', 'date']) || row.date,
        ) ||
        new Date().toISOString().slice(0, 10);
    const paymentMode = trimStr(row.payment_mode, 32).toLowerCase() || 'neft';
    const narration =
        trimStr(row.narration, 2000) ||
        trimStr(pickField(row, ['narration', 'description', 'particulars', 'remarks', 'details']), 2000);
    const reference =
        trimStr(row.reference_no, 120) ||
        trimStr(pickField(row, ['reference', 'ref no', 'utr', 'cheque', 'txn id', 'transaction id']), 120);
    const counterparty =
        trimStr(row.counterparty_name, 255) ||
        trimStr(pickField(row, ['beneficiary', 'party name', 'customer', 'payee', 'name']), 255);

    return {
        entry_date: entryDate,
        entry_type: entryType,
        amount_inr: amount,
        customer_id: row.customer_id != null ? parseInt(String(row.customer_id), 10) || null : null,
        payment_mode: PAYMENT_MODES.has(paymentMode) ? paymentMode : 'other',
        reference_no: reference,
        bank_name: trimStr(row.bank_name, 120) || trimStr(extras.bank_name, 120),
        counterparty_name: counterparty,
        narration,
        is_suspense: !!row.is_suspense,
    };
}

function sessionAllowsLane(req) {
    return req.session?.shadowUnlocked === true;
}

function resolveRequestedLedgerScope(req, raw) {
    const requested = String(raw || 'official').trim().toLowerCase();
    if (requested === 'lane' && sessionAllowsLane(req)) return 'lane';
    return 'official';
}

function fmtReceiptDate(iso) {
    if (!iso) return '';
    const s = String(iso).slice(0, 10);
    const [y, m, d] = s.split('-');
    if (!y || !m || !d) return '';
    return `${d}-${m}-${y.slice(2)}`;
}

async function nextReceiptNumber(query, resellerUserId, scope) {
    const now = new Date();
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const yy = String(now.getFullYear() % 100).padStart(2, '0');
    if (scope === 'lane') {
        const prefix = `REC${mm}${yy}-`;
        const rows = await query(
            `SELECT reference_no FROM reseller_erp_ledger_entries
             WHERE reseller_user_id = $1 AND ledger_scope = 'lane'
               AND UPPER(COALESCE(reference_no, '')) LIKE $2
             ORDER BY id DESC LIMIT 100`,
            [resellerUserId, `${prefix.toUpperCase()}%`],
        );
        let seq = 1;
        for (const row of rows) {
            const m = String(row.reference_no || '').match(/-(\d+)$/i);
            if (m) {
                seq = Math.max(seq, parseInt(m[1], 10) + 1);
                break;
            }
        }
        return `${prefix}${seq}`;
    }
    const rows = await query(
        `SELECT reference_no FROM reseller_erp_ledger_entries
         WHERE reseller_user_id = $1 AND ledger_scope = 'official'
           AND UPPER(COALESCE(reference_no, '')) ~ '^REC[0-9]+$'
         ORDER BY id DESC LIMIT 100`,
        [resellerUserId],
    );
    let seq = 1;
    for (const row of rows) {
        const m = String(row.reference_no || '').match(/^REC(\d+)$/i);
        if (m) {
            seq = Math.max(seq, parseInt(m[1], 10) + 1);
            break;
        }
    }
    return `REC${seq}`;
}

async function nextMetalRef(query, resellerUserId, prefix, _ledgerScope = 'official') {
    const p = String(prefix || 'MT').toUpperCase();
    /** Unique index is per reseller (not scope) — scan all scopes for the next free number. */
    const rows = await query(
        `SELECT reference_no FROM reseller_erp_ledger_entries
         WHERE reseller_user_id = $1 AND reference_no ILIKE $2
         ORDER BY id DESC LIMIT 200`,
        [resellerUserId, `${p}%`],
    );
    let n = 1;
    for (const row of rows) {
        const m = new RegExp(`^${p}(\\d+)$`, 'i').exec(String(row.reference_no || ''));
        if (m) n = Math.max(n, parseInt(m[1], 10) + 1);
    }
    return `${p}${String(n).padStart(4, '0')}`;
}

function buildCashReceivedNarration({ recNumber, customerName, billNumber, entryDate }) {
    const name = String(customerName || '').trim().toUpperCase();
    const dt = fmtReceiptDate(entryDate);
    if (billNumber) {
        return `CASH ${recNumber} - ${name}${dt ? ` ${dt}` : ''} - ${billNumber}`;
    }
    return 'CASH - CASH RECEIVED';
}

/** Official GST bills: auto cash receipt only for physical cash (full collected or mixed cash slice). */
function resolveOfficialBillCashReceiptInr(session) {
    const s = session && typeof session === 'object' ? session : {};
    const pay = String(s.paymentMethod ?? s.payment_method ?? '')
        .trim()
        .toLowerCase();
    if (pay === 'upi' || pay === 'gpay' || pay === 'card') {
        return null;
    }
    if (pay === 'mixed') {
        const cashRaw = s.cashAmountInr ?? s.cash_amount_inr;
        if (cashRaw == null || String(cashRaw).trim() === '') return null;
        const cash = Number(cashRaw);
        if (!Number.isFinite(cash) || cash <= 0) return null;
        return Math.round(cash * 100) / 100;
    }
    const raw = s.collectedAmountInr ?? s.collected_amount_inr;
    if (raw == null || String(raw).trim() === '') return null;
    const amount = Number(raw);
    if (!Number.isFinite(amount) || amount <= 0) return null;
    return Math.round(amount * 100) / 100;
}

async function createCollectedCashLedgerEntry(query, resellerUserId, bill) {
    const session = bill.session || {};
    const amount = resolveOfficialBillCashReceiptInr(session);
    if (amount == null || amount <= 0 || !bill.id) return null;
    const existing = await query(
        `SELECT id FROM reseller_erp_ledger_entries
         WHERE reseller_user_id = $1 AND bill_id = $2 AND entry_type = 'payment_in'
         LIMIT 1`,
        [resellerUserId, bill.id],
    );
    if (existing.length) return existing[0];
    let customerId = bill.customer_id || null;
    let customerName = bill.customer_name || '';
    if (!customerId) {
        const cash = await query(
            `SELECT id FROM reseller_erp_customers
             WHERE reseller_user_id = $1
               AND regexp_replace(lower(trim(name)), '[\\s._-]+', '', 'g') = 'cash'
             LIMIT 1`,
            [resellerUserId],
        );
        customerId = cash[0]?.id || null;
    } else if (!customerName) {
        const crow = await query(
            `SELECT name FROM reseller_erp_customers WHERE id = $1 AND reseller_user_id = $2 LIMIT 1`,
            [customerId, resellerUserId],
        );
        customerName = crow[0]?.name || '';
    }
    const entryDate = bill.bill_date || new Date().toISOString().slice(0, 10);
    const recNumber = await nextReceiptNumber(query, resellerUserId, 'official');
    const billNumber = bill.bill_number || null;
    const narration = buildCashReceivedNarration({
        recNumber,
        customerName,
        billNumber,
        entryDate,
    });
    const rows = await query(
        `INSERT INTO reseller_erp_ledger_entries (
            reseller_user_id, entry_date, entry_type, amount_inr, customer_id, bill_id,
            payment_mode, reference_no, narration, is_suspense, ledger_scope,
            created_by_user_id, created_by_operator_id, created_by_name
         ) VALUES ($1, $2, 'payment_in', $3, $4, $5, 'cash', $6, $7, false, 'official', $8, $9, $10)
         RETURNING *`,
        [
            resellerUserId,
            entryDate,
            Math.round(amount * 100) / 100,
            customerId,
            bill.id,
            recNumber,
            narration,
            bill.created_by_user_id != null ? Number(bill.created_by_user_id) : null,
            bill.created_by_operator_id != null ? Number(bill.created_by_operator_id) : null,
            bill.created_by_name || null,
        ],
    );
    return rows[0] || null;
}

async function createShadowCollectedCashLedgerEntry(query, resellerUserId, bill) {
    const session = bill.session || {};
    const raw = session.collectedAmountInr ?? session.collected_amount_inr;
    if (raw == null || String(raw).trim() === '') return null;
    const amount = Number(raw);
    if (!Number.isFinite(amount) || amount <= 0 || !bill.id) return null;
    const existing = await query(
        `SELECT id FROM reseller_erp_ledger_entries
         WHERE reseller_user_id = $1 AND shadow_bill_id = $2 AND entry_type = 'payment_in'
         LIMIT 1`,
        [resellerUserId, bill.id],
    );
    if (existing.length) return existing[0];
    let customerId = bill.customer_id || null;
    const customerName = bill.customer_name || '';
    if (!customerId) {
        const cash = await query(
            `SELECT id FROM reseller_erp_customers
             WHERE reseller_user_id = $1
               AND regexp_replace(lower(trim(name)), '[\\s._-]+', '', 'g') = 'jainav2'
             LIMIT 1`,
            [resellerUserId],
        );
        customerId = cash[0]?.id || null;
    }
    const entryDate = bill.bill_date || new Date().toISOString().slice(0, 10);
    const recNumber = await nextReceiptNumber(query, resellerUserId, 'lane');
    const billNumber = bill.bill_number || null;
    const narration = buildCashReceivedNarration({
        recNumber,
        customerName,
        billNumber,
        entryDate,
    });
    const rows = await query(
        `INSERT INTO reseller_erp_ledger_entries (
            reseller_user_id, entry_date, entry_type, amount_inr, customer_id, bill_id,
            shadow_bill_id, payment_mode, reference_no, narration, is_suspense, ledger_scope
         ) VALUES ($1, $2, 'payment_in', $3, $4, NULL, $5, 'cash', $6, $7, false, 'lane')
         RETURNING *`,
        [
            resellerUserId,
            entryDate,
            Math.round(amount * 100) / 100,
            customerId,
            bill.id,
            recNumber,
            narration,
        ],
    );
    return rows[0] || null;
}

async function deleteLedgerEntriesForOfficialBills(query, resellerUserId, billIds, billNumbers) {
    const ids = (billIds || []).map((n) => parseInt(String(n), 10)).filter((n) => Number.isFinite(n) && n > 0);
    const numbers = [...new Set((billNumbers || []).map((n) => String(n || '').trim()).filter(Boolean))];
    if (!ids.length && !numbers.length) return 0;
    const params = [resellerUserId];
    const parts = [];
    if (ids.length) {
        params.push(ids);
        parts.push(`bill_id = ANY($${params.length}::int[])`);
    }
    if (numbers.length) {
        params.push(numbers);
        parts.push(`(
            entry_type = 'payment_in'
            AND lower(regexp_replace(coalesce(narration, ''), '\\s+', ' ', 'g')) LIKE '%cash receiv%'
            AND UPPER(TRIM(COALESCE(reference_no, ''))) = ANY(
                SELECT UPPER(TRIM(x)) FROM unnest($${params.length}::text[]) AS x
            )
        )`);
    }
    const rows = await query(
        `DELETE FROM reseller_erp_ledger_entries
         WHERE reseller_user_id = $1 AND (${parts.join(' OR ')})
         RETURNING id`,
        params,
    );
    return rows.length;
}

async function deleteLedgerEntriesForShadowBills(query, resellerUserId, shadowBillIds, billNumbers) {
    const ids = (shadowBillIds || []).map((n) => parseInt(String(n), 10)).filter((n) => Number.isFinite(n) && n > 0);
    const numbers = [...new Set((billNumbers || []).map((n) => String(n || '').trim()).filter(Boolean))];
    if (!ids.length && !numbers.length) return 0;
    const params = [resellerUserId];
    const parts = [];
    if (ids.length) {
        params.push(ids);
        parts.push(`shadow_bill_id = ANY($${params.length}::int[])`);
    }
    if (numbers.length) {
        params.push(numbers);
        parts.push(`(
            entry_type = 'payment_in'
            AND lower(regexp_replace(coalesce(narration, ''), '\\s+', ' ', 'g')) LIKE '%cash receiv%'
            AND UPPER(TRIM(COALESCE(reference_no, ''))) = ANY(
                SELECT UPPER(TRIM(x)) FROM unnest($${params.length}::text[]) AS x
            )
        )`);
    }
    const rows = await query(
        `DELETE FROM reseller_erp_ledger_entries
         WHERE reseller_user_id = $1 AND (${parts.join(' OR ')})
         RETURNING id`,
        params,
    );
    return rows.length;
}

async function createBillAdvanceLedgerEntry(query, resellerUserId, bill) {
    const session = bill.session || {};
    const advance = Math.max(0, Number(session.advancePaidInr) || 0);
    if (advance <= 0 || !bill.id) return null;
    const existing = await query(
        `SELECT id FROM reseller_erp_ledger_entries
         WHERE reseller_user_id = $1 AND bill_id = $2 AND entry_type = 'bill_advance'
         LIMIT 1`,
        [resellerUserId, bill.id],
    );
    if (existing.length) return existing[0];
    const rows = await query(
        `INSERT INTO reseller_erp_ledger_entries (
            reseller_user_id, entry_date, entry_type, amount_inr, customer_id, bill_id,
            payment_mode, narration, is_suspense,
            created_by_user_id, created_by_operator_id, created_by_name
         ) VALUES ($1, $2, 'bill_advance', $3, $4, $5, 'cash', $6, false, $7, $8, $9)
         RETURNING *`,
        [
            resellerUserId,
            bill.bill_date || new Date().toISOString().slice(0, 10),
            advance,
            bill.customer_id || null,
            bill.id,
            `Advance on bill ${bill.bill_number}`,
            bill.created_by_user_id != null ? Number(bill.created_by_user_id) : null,
            bill.created_by_operator_id != null ? Number(bill.created_by_operator_id) : null,
            bill.created_by_name || null,
        ],
    );
    return rows[0] || null;
}

/** Shared list query for GET /ledger/entries and CSV export. */
async function queryResellerLedgerEntries(query, userId, opts = {}) {
    const from = parseDateOrNull(opts.from);
    const to = parseDateOrNull(opts.to);
    const customerId = parseInt(String(opts.customer_id || ''), 10);
    const suspenseOnly = !!opts.suspense_only;
    const importBatchId = parseInt(String(opts.import_batch_id || ''), 10);
    const laneView = !!opts.lane_view;
    const daybook = !!opts.daybook;
    const unassignedOnly = !!opts.unassigned_only;
    const q = trimStr(opts.q, 120);
    const exportAll = !!opts.export_all;
    const params = [userId];
    let cashBook = null;
    if (Number.isFinite(customerId) && customerId > 0) {
        const named = await query(
            `SELECT name FROM reseller_erp_customers WHERE id = $1 AND reseller_user_id = $2 LIMIT 1`,
            [customerId, userId],
        );
        const n = String(named[0]?.name || '')
            .trim()
            .toLowerCase()
            .replace(/[\s._-]+/g, '');
        if (n === 'cash' || n === 'cashbook') cashBook = 'cash';
        if (n === 'jainav2') cashBook = 'jainav2';
    }
    let sql = `
        SELECT e.*, c.name AS customer_name, b.bill_number,
               pv.pv_number, emp.name AS employee_name
        FROM reseller_erp_ledger_entries e
        LEFT JOIN reseller_erp_customers c ON c.id = e.customer_id
        LEFT JOIN reseller_erp_bills b ON b.id = e.bill_id
        LEFT JOIN reseller_erp_purchase_vouchers pv ON pv.id = e.pv_id
        LEFT JOIN reseller_erp_employees emp ON emp.id = e.employee_id
        WHERE e.reseller_user_id = $1`;
    if (cashBook === 'cash') {
        sql += ` AND e.ledger_scope = 'official' AND LOWER(COALESCE(e.payment_mode, '')) = 'cash'`;
    } else if (cashBook === 'jainav2') {
        if (laneView) {
            sql += ` AND (
                e.ledger_scope = 'lane'
                OR e.entry_type = 'purchase'
                OR (e.ledger_scope = 'official' AND LOWER(COALESCE(e.payment_mode, '')) = 'cash')
            )`;
        } else {
            sql += ` AND e.ledger_scope = 'official' AND LOWER(COALESCE(e.payment_mode, '')) = 'cash'`;
        }
    } else if (laneView) {
        sql += ` AND (
            e.ledger_scope = 'lane'
            OR e.entry_type = 'purchase'
            OR (e.ledger_scope = 'official' AND LOWER(COALESCE(e.payment_mode, '')) = 'cash')
        )`;
    } else {
        sql += ` AND e.ledger_scope = 'official'`;
    }
    if (from) {
        params.push(from);
        sql += ` AND e.entry_date >= $${params.length}::date`;
    }
    if (to) {
        params.push(to);
        sql += ` AND e.entry_date <= $${params.length}::date`;
    }
    if (unassignedOnly) {
        sql += ` AND e.customer_id IS NULL`;
    } else if (Number.isFinite(customerId) && customerId > 0 && !cashBook) {
        params.push(customerId);
        sql += ` AND e.customer_id = $${params.length}`;
    }
    if (suspenseOnly) sql += ` AND e.is_suspense = true AND e.resolved_at IS NULL`;
    if (Number.isFinite(importBatchId) && importBatchId > 0) {
        params.push(importBatchId);
        sql += ` AND e.import_batch_id = $${params.length}`;
    }
    if (q) {
        params.push(`%${q}%`);
        const idx = params.length;
        sql += ` AND (
            e.narration ILIKE $${idx}
            OR e.counterparty_name ILIKE $${idx}
            OR e.reference_no ILIKE $${idx}
            OR e.payment_mode ILIKE $${idx}
            OR c.name ILIKE $${idx}
            OR b.bill_number ILIKE $${idx}
            OR pv.pv_number ILIKE $${idx}
            OR emp.name ILIKE $${idx}
        )`;
    }
    const limit = exportAll || daybook ? 5000 : 2000;
    sql += daybook
        ? ` ORDER BY e.created_at ASC NULLS LAST, e.id ASC LIMIT ${limit}`
        : ` ORDER BY e.entry_date DESC, e.id DESC LIMIT ${limit}`;
    const rows = await query(sql, params);
    return rows.map((r) => mapLedgerEntry(r));
}

function registerResellerErpLedgerRoutes(app, deps) {
    const { query, pool, checkAuth, requireJson, erpGate } = deps;

    ensureLedgerSchema(pool).catch((e) => console.warn('erp ledger schema:', e.message));

    app.get('/api/reseller/erp/ledger/metal-purity-pools', checkAuth, erpGate, async (req, res) => {
        try {
            const jewelleryMetal = normalizeJewelleryMetal(
                req.query.jewellery_metal || req.query.jewelleryMetal || req.query.metal,
            );
            const ledgerScope = resolveRequestedLedgerScope(req, req.query.ledger_scope);
            const pools = await listMetalPurityPools(query, req.user.id, {
                jewelleryMetal,
                ledgerScope,
            });
            res.json({ pools });
        } catch (e) {
            console.error('erp ledger metal-purity-pools:', e);
            res.status(500).json({ error: e.message || 'Failed to load metal stock by purity' });
        }
    });

    app.get('/api/reseller/erp/ledger/reports/metal-purity-stock', checkAuth, erpGate, async (req, res) => {
        try {
            if (!(await loadJewelleryLedgerMetalEnabled(query, req.user.id))) {
                return res.status(403).json({
                    error: 'Turn on Ledger in metal under Print formats → Templates',
                });
            }
            const jewelleryMetal = normalizeJewelleryMetal(
                req.query.jewellery_metal || req.query.jewelleryMetal || req.query.metal,
            );
            const ledgerScope = resolveRequestedLedgerScope(req, req.query.ledger_scope);
            const pools = await listMetalPurityPools(query, req.user.id, {
                jewelleryMetal,
                ledgerScope,
            });
            const total_gross_gm = roundMetalGm(
                pools.reduce((s, p) => s + (Number(p.remaining_gross_gm) || 0), 0),
            );
            const total_net_gm = roundMetalGm(
                pools.reduce((s, p) => s + (Number(p.remaining_net_gm) || 0), 0),
            );
            res.json({
                jewellery_metal: jewelleryMetal || null,
                pools,
                total_gross_gm,
                total_net_gm,
            });
        } catch (e) {
            console.error('erp metal-purity-stock report:', e);
            res.status(500).json({ error: e.message || 'Failed to load metal purity stock' });
        }
    });

    app.get('/api/reseller/erp/ledger/metal-receipts', checkAuth, erpGate, async (req, res) => {
        try {
            const jewelleryMetal = normalizeJewelleryMetal(
                req.query.jewellery_metal || req.query.jewelleryMetal || req.query.metal,
            );
            const ledgerScope = resolveRequestedLedgerScope(req, req.query.ledger_scope);
            const receipts = await listAvailableMetalReceipts(query, req.user.id, {
                jewelleryMetal,
                ledgerScope,
            });
            res.json({ receipts });
        } catch (e) {
            console.error('erp ledger metal-receipts:', e);
            res.status(500).json({ error: e.message || 'Failed to load metal receipts' });
        }
    });

    app.get('/api/reseller/erp/ledger/entries', checkAuth, erpGate, async (req, res) => {
        try {
            const entries = await queryResellerLedgerEntries(query, req.user.id, {
                from: req.query.from,
                to: req.query.to,
                customer_id: req.query.customer_id,
                suspense_only: String(req.query.suspense_only || '') === '1',
                import_batch_id: req.query.import_batch_id,
                lane_view: String(req.query.lane_view || '') === '1',
                daybook: String(req.query.daybook || '') === '1',
                unassigned_only: String(req.query.unassigned_only || '') === '1',
                q: req.query.q,
            });
            res.json({ entries });
        } catch (e) {
            console.error('erp ledger list:', e);
            res.status(500).json({ error: e.message || 'Failed to list ledger entries' });
        }
    });

    app.get('/api/reseller/erp/ledger/entries/export', checkAuth, erpGate, async (req, res) => {
        try {
            const metalColumns = String(req.query.metal_columns || '') === '1';
            const entries = await queryResellerLedgerEntries(query, req.user.id, {
                from: req.query.from,
                to: req.query.to,
                customer_id: req.query.customer_id,
                suspense_only: String(req.query.suspense_only || '') === '1',
                import_batch_id: req.query.import_batch_id,
                lane_view: String(req.query.lane_view || '') === '1',
                unassigned_only: String(req.query.unassigned_only || '') === '1',
                q: req.query.q,
                export_all: true,
            });
            let received_inr = null;
            let paid_out_inr = null;
            if (req.query.include_summary === '1') {
                const from = parseDateOrNull(req.query.from);
                const to = parseDateOrNull(req.query.to);
                const laneView = String(req.query.lane_view || '') === '1';
                const params = [req.user.id];
                const scopeSql = laneView
                    ? ` AND (
                    ledger_scope = 'lane'
                    OR entry_type = 'purchase'
                    OR (ledger_scope = 'official' AND LOWER(COALESCE(payment_mode, '')) = 'cash')
                )`
                    : ` AND ledger_scope = 'official'`;
                let dateSql = '';
                if (from) {
                    params.push(from);
                    dateSql += ` AND entry_date >= $${params.length}::date`;
                }
                if (to) {
                    params.push(to);
                    dateSql += ` AND entry_date <= $${params.length}::date`;
                }
                const sumRows = await query(
                    `SELECT
                        COALESCE(SUM(CASE WHEN amount_inr > 0 THEN amount_inr ELSE 0 END), 0) AS received,
                        COALESCE(SUM(CASE WHEN amount_inr < 0 THEN ABS(amount_inr) ELSE 0 END), 0) AS paid_out
                     FROM reseller_erp_ledger_entries
                     WHERE reseller_user_id = $1 AND is_suspense = false ${scopeSql} ${dateSql}`,
                    params,
                );
                received_inr = Number(sumRows[0]?.received) || 0;
                paid_out_inr = Number(sumRows[0]?.paid_out) || 0;
            }
            const csv = ledgerPaymentEntriesToCsv(entries, {
                from: req.query.from || '',
                to: req.query.to || '',
                received_inr,
                paid_out_inr,
                metal_columns: metalColumns,
            });
            const fname = `payment-entries-${new Date().toISOString().slice(0, 10)}.csv`;
            res.setHeader('Content-Type', 'text/csv; charset=utf-8');
            res.setHeader('Content-Disposition', `attachment; filename="${fname}"`);
            res.send('\ufeff' + csv);
        } catch (e) {
            console.error('erp ledger entries export:', e);
            res.status(500).json({ error: e.message || 'Export failed' });
        }
    });

    app.get('/api/reseller/erp/ledger/summary', checkAuth, erpGate, async (req, res) => {
        try {
            const from = parseDateOrNull(req.query.from);
            const to = parseDateOrNull(req.query.to);
            const laneView = String(req.query.lane_view || '') === '1';
            const params = [req.user.id];
            let dateSql = '';
            let scopeSql = laneView
                ? ` AND (
                    ledger_scope = 'lane'
                    OR entry_type = 'purchase'
                    OR (ledger_scope = 'official' AND LOWER(COALESCE(payment_mode, '')) = 'cash')
                )`
                : ` AND ledger_scope = 'official'`;
            if (from) {
                params.push(from);
                dateSql += ` AND entry_date >= $${params.length}::date`;
            }
            if (to) {
                params.push(to);
                dateSql += ` AND entry_date <= $${params.length}::date`;
            }
            const [totals, suspense, byCustomer] = await Promise.all([
                query(
                    `SELECT
                        COALESCE(SUM(amount_inr) FILTER (WHERE entry_type IN ('payment_in', 'bill_advance', 'suspense_in') AND NOT is_suspense), 0)::float AS received,
                        COALESCE(SUM(amount_inr) FILTER (WHERE entry_type IN ('payment_out', 'purchase', 'expense', 'salary')), 0)::float AS paid_out,
                        COUNT(*)::int AS entry_count
                     FROM reseller_erp_ledger_entries
                     WHERE reseller_user_id = $1 ${scopeSql} ${dateSql}`,
                    params,
                ),
                query(
                    `SELECT COALESCE(SUM(amount_inr), 0)::float AS suspense_total,
                            COUNT(*)::int AS suspense_count
                     FROM reseller_erp_ledger_entries
                     WHERE reseller_user_id = $1 AND is_suspense = true AND resolved_at IS NULL ${scopeSql} ${dateSql}`,
                    params,
                ),
                query(
                    `SELECT e.customer_id, c.name AS customer_name,
                            COALESCE(SUM(e.amount_inr) FILTER (WHERE e.entry_type IN ('payment_in', 'bill_advance')), 0)::float AS received,
                            COALESCE(SUM(e.amount_inr) FILTER (WHERE e.entry_type IN ('payment_out', 'purchase', 'expense', 'salary')), 0)::float AS paid_out
                     FROM reseller_erp_ledger_entries e
                     LEFT JOIN reseller_erp_customers c ON c.id = e.customer_id
                     WHERE e.reseller_user_id = $1 AND e.is_suspense = false ${scopeSql.replace(/ledger_scope/g, 'e.ledger_scope')} ${dateSql.replace(/entry_date/g, 'e.entry_date')}
                     GROUP BY e.customer_id, c.name
                     ORDER BY received DESC NULLS LAST
                     LIMIT 500`,
                    params,
                ),
            ]);
            res.json({
                received_inr: totals[0]?.received || 0,
                paid_out_inr: totals[0]?.paid_out || 0,
                entry_count: totals[0]?.entry_count || 0,
                suspense_total_inr: suspense[0]?.suspense_total || 0,
                suspense_count: suspense[0]?.suspense_count || 0,
                by_customer: byCustomer,
            });
        } catch (e) {
            console.error('erp ledger summary:', e);
            res.status(500).json({ error: e.message || 'Failed to load summary' });
        }
    });

    app.post('/api/reseller/erp/ledger/entries', checkAuth, erpGate, requireJson, async (req, res) => {
        try {
            const metalKind = trimStr(req.body.metal_kind || req.body.metalKind, 32).toLowerCase();
            let entryType = trimStr(req.body.entry_type, 32) || 'payment_in';
            if (metalKind === 'apply' || metalKind === 'redeem' || metalKind === 'mc_adjust') {
                entryType = 'adjustment';
            } else if (metalKind === 'to_cash' || metalKind === 'convert_cash') {
                entryType = 'adjustment';
            } else if (metalKind === 'issued' || metalKind === 'issue') {
                entryType = 'payment_out';
            } else if (metalKind === 'received' || metalKind === 'receipt') {
                entryType = 'payment_in';
            } else if (metalKind === 'fixed_asset_receive' || metalKind === 'fixed_asset') {
                entryType = 'payment_in';
            } else if (metalKind === 'fixed_asset_issue') {
                entryType = 'payment_out';
            } else if (
                metalKind === 'opening' ||
                metalKind === 'opening_credit' ||
                metalKind === 'opening_debit' ||
                metalKind === 'opening_balance'
            ) {
                entryType = 'opening';
            }
            const fixedAssetMetal =
                metalKind === 'fixed_asset_receive' ||
                metalKind === 'fixed_asset' ||
                metalKind === 'fixed_asset_issue';
            if (!LEDGER_ENTRY_TYPES.has(entryType)) {
                return res.status(400).json({ error: 'Invalid entry type' });
            }
            const metalGm = parseMetalGm(req.body.metal_gm ?? req.body.metalWeight ?? req.body.weight_gm);
            const metalRate = parseAmount(req.body.metal_rate_per_g ?? req.body.metalRatePerG);
            let jewelleryMetal =
                normalizeJewelleryMetal(
                    req.body.jewellery_metal || req.body.jewelleryMetal || req.body.metal_type,
                ) || null;
            let amount = parseAmount(req.body.amount_inr) ?? 0;
            const virtualMetalValueInr = !!(
                req.body.virtual_metal_value_inr ||
                req.body.metal_value_offset_inr ||
                req.body.book_metal_value_against_inr
            );
            const mayBookMetalAsInr =
                metalKind === 'to_cash' ||
                metalKind === 'convert_cash' ||
                metalKind === 'apply' ||
                metalKind === 'redeem';
            if (
                mayBookMetalAsInr &&
                !virtualMetalValueInr &&
                (!amount || amount <= 0) &&
                metalGm != null &&
                Math.abs(metalGm) >= 0.0005 &&
                metalRate != null &&
                metalRate > 0
            ) {
                amount = Math.round(Math.abs(metalGm) * metalRate * 100) / 100;
            }
            if (
                !fixedAssetMetal &&
                (amount == null || amount <= 0) &&
                !(metalGm != null && Math.abs(metalGm) >= 0.0005)
            ) {
                return res.status(400).json({ error: 'Enter an amount (₹) or metal weight (g)' });
            }
            if (fixedAssetMetal) {
                amount = 0;
            }
            let paymentMode = trimStr(req.body.payment_mode, 32).toLowerCase() || 'other';
            const ledgerScopeRaw = trimStr(req.body.ledger_scope, 16).toLowerCase() || 'official';
            const ledgerScope = LEDGER_SCOPES.has(ledgerScopeRaw) ? ledgerScopeRaw : 'official';
            const isSuspense = !!req.body.is_suspense;
            const employeeId =
                req.body.employee_id != null ? parseInt(String(req.body.employee_id), 10) || null : null;
            const pvId = req.body.pv_id != null ? parseInt(String(req.body.pv_id), 10) || null : null;
            const weightKg =
                req.body.weight_kg != null ? parseFloat(String(req.body.weight_kg).replace(/[,₹\s]/g, '')) : null;
            let resolvedMetalGm =
                metalGm != null
                    ? metalGm
                    : Number.isFinite(weightKg) && weightKg > 0 && paymentMode === 'metal'
                      ? roundMetalGm(weightKg * 1000)
                      : null;
            if (
                metalKind === 'mc_adjust' &&
                (resolvedMetalGm == null || Math.abs(resolvedMetalGm) < 0.0005) &&
                amount > 0 &&
                metalRate != null &&
                metalRate > 0
            ) {
                resolvedMetalGm = roundMetalGm(amount / metalRate);
            }
            const convertSide = trimStr(req.body.convert_side || req.body.convertSide, 24).toLowerCase();
            const shopOwesMetal =
                convertSide === 'shop_owes' ||
                convertSide === 'payable' ||
                (resolvedMetalGm != null && resolvedMetalGm < 0);
            if (
                (metalKind === 'to_cash' || metalKind === 'convert_cash') &&
                amount > 0
            ) {
                if (!shopOwesMetal) amount = -Math.abs(amount);
            }
            if (resolvedMetalGm != null && Math.abs(resolvedMetalGm) >= 0.0005 && paymentMode === 'other') {
                paymentMode = 'metal';
            }
            const customerId =
                req.body.customer_id != null ? parseInt(String(req.body.customer_id), 10) || null : null;
            const noCustomerOk = new Set(['payment_out', 'purchase', 'expense', 'salary']);
            if (!isSuspense && !customerId && !noCustomerOk.has(entryType)) {
                return res.status(400).json({ error: 'Select a customer or mark as suspense' });
            }
            if (fixedAssetMetal && metalKind === 'fixed_asset_issue' && customerId) {
                const faRows = await query(
                    `SELECT id, entry_type, metal_gm, narration, fixed_asset_metal
                     FROM reseller_erp_ledger_entries
                     WHERE reseller_user_id = $1 AND customer_id = $2 AND is_suspense = false
                     ORDER BY entry_date, id`,
                    [req.user.id, customerId],
                );
                let faBal = 0;
                for (const r of faRows) {
                    if (!isFixedAssetMetalRow(r)) continue;
                    const g = Math.abs(parseMetalGm(r.metal_gm) || 0);
                    if (String(r.entry_type) === 'payment_in') faBal += g;
                    else if (String(r.entry_type) === 'payment_out') faBal -= g;
                }
                const issueGm = Math.abs(parseMetalGm(metalGm) || 0);
                if (issueGm > faBal + 0.0005) {
                    return res.status(400).json({
                        error: `Fixed asset on hand is ${faBal.toFixed(3)} g — cannot issue ${issueGm.toFixed(3)} g`,
                    });
                }
            }
            let grossWtGm = parseGrossWtGm(req.body.gross_wt_gm ?? req.body.grossWtGm);
            let metalPct = parseMetalPct(req.body.metal_pct ?? req.body.metalPct);
            let sourceLedgerEntryId =
                req.body.source_ledger_entry_id != null
                    ? parseInt(String(req.body.source_ledger_entry_id), 10) || null
                    : req.body.sourceLedgerEntryId != null
                      ? parseInt(String(req.body.sourceLedgerEntryId), 10) || null
                      : null;
            if (
                entryType === 'payment_in' &&
                paymentMode === 'metal' &&
                !fixedAssetMetal &&
                resolvedMetalGm != null &&
                Math.abs(resolvedMetalGm) >= 0.0005
            ) {
                if (grossWtGm == null && metalPct != null && metalPct > 0) {
                    grossWtGm = roundMetalGm(Math.abs(resolvedMetalGm) / (metalPct / 100));
                } else if (metalPct == null && grossWtGm != null && grossWtGm > 0) {
                    metalPct =
                        Math.round((Math.abs(resolvedMetalGm) / grossWtGm) * 100 * 10000) / 10000;
                }
            }
            if (metalKind === 'issued' && !fixedAssetMetal) {
                const narrErr = await assertMetalIssueNarrationIfRequired(
                    query,
                    req.user.id,
                    metalKind,
                    req.body.metal_issue_narration,
                );
                if (narrErr) return res.status(400).json({ error: narrErr });
            }
            if (metalKind === 'issued' && !fixedAssetMetal && customerId) {
                const pools = await listMetalPurityPools(query, req.user.id, {
                    jewelleryMetal,
                    ledgerScope,
                });
                const shopAdmin = isErpShopAdmin(req);
                if (metalPct == null || metalPct <= 0) {
                    if (!shopAdmin && pools.length > 0) {
                        return res.status(400).json({ error: 'Select metal % from shop stock' });
                    }
                }
                let issueGross =
                    grossWtGm != null && grossWtGm > 0
                        ? grossWtGm
                        : resolvedMetalGm != null && metalPct != null && metalPct > 0
                          ? roundMetalGm(Math.abs(resolvedMetalGm) / (metalPct / 100))
                          : null;
                if (!(issueGross != null && issueGross >= 0.0005)) {
                    return res.status(400).json({ error: 'Enter gross weight (g) to issue' });
                }
                if (metalPct != null && pools.length > 0) {
                    const pool = pools.find((p) => pctKeysMatch(p.metal_pct, metalPct));
                    if (!pool) {
                        return res.status(400).json({ error: 'No shop stock for this metal %' });
                    }
                    if (issueGross > pool.remaining_gross_gm + 0.0005) {
                        return res.status(400).json({
                            error: `Only ${pool.remaining_gross_gm.toFixed(3)} g gross available at ${pool.metal_pct}%`,
                        });
                    }
                }
                grossWtGm = issueGross;
                if (metalPct != null && metalPct > 0) {
                    resolvedMetalGm = roundMetalGm(issueGross * (metalPct / 100));
                }
                sourceLedgerEntryId = null;
            } else if (metalKind !== 'issued') {
                sourceLedgerEntryId = null;
            }
            let referenceNo = trimStr(req.body.reference_no, 120);
            let narration = trimStr(req.body.narration, 2000);
            if (
                !(resolvedMetalGm != null && Math.abs(resolvedMetalGm) >= 0.0005) &&
                paymentMode !== 'metal'
            ) {
                jewelleryMetal = null;
            }
            const entryDate = await coerceLedgerEntryDate(req, req.body.entry_date, query);
            if (entryType === 'opening') {
                if (!customerId) {
                    return res.status(400).json({ error: 'Select a customer for opening balance' });
                }
                const openingDebit =
                    metalKind === 'opening_debit' ||
                    String(req.body.opening_side || req.body.openingSide || '').toLowerCase() === 'debit' ||
                    String(req.body.opening_side || '').toLowerCase() === 'customer_owes';
                if (openingDebit) {
                    if (resolvedMetalGm != null && Math.abs(resolvedMetalGm) >= 0.0005) {
                        resolvedMetalGm = -Math.abs(resolvedMetalGm);
                    }
                    if (amount > 0) amount = -Math.abs(amount);
                } else if (resolvedMetalGm != null) {
                    resolvedMetalGm = Math.abs(resolvedMetalGm);
                }
            }
            let metalClearedGm = null;
            let virtualMetalFlag = false;
            if (
                virtualMetalValueInr &&
                resolvedMetalGm != null &&
                Math.abs(resolvedMetalGm) >= 0.0005 &&
                customerId
            ) {
                if (!metalRate || metalRate <= 0) {
                    return res.status(400).json({ error: 'Enter metal rate (₹/g) for ₹ balance offset' });
                }
                const account = await buildCustomerAccount(query, req.user.id, {
                    customerId,
                    includeShadow: ledgerScope === 'lane',
                });
                const settled = virtualMetalReceiptSettlement(
                    Number(account.summary.metal_balance_gm) || 0,
                    resolvedMetalGm,
                    metalRate,
                );
                metalClearedGm = settled.metal_cleared_gm;
                amount = settled.inr_offset_inr;
                virtualMetalFlag = true;
            }
            if (resolvedMetalGm != null && Math.abs(resolvedMetalGm) >= 0.0005 && !referenceNo) {
                const metalPrefix =
                    metalKind === 'apply' || metalKind === 'redeem' || entryType === 'adjustment'
                        ? 'MB'
                        : entryType === 'opening' || entryType === 'opening_balance'
                          ? 'MO'
                        : entryType === 'payment_out'
                          ? 'MI'
                          : 'MT';
                referenceNo = await nextMetalRef(query, req.user.id, metalPrefix, ledgerScope);
            }
            if (
                resolvedMetalGm != null &&
                Math.abs(resolvedMetalGm) >= 0.0005 &&
                !jewelleryMetal
            ) {
                jewelleryMetal = 'silver';
            }
            if (
                resolvedMetalGm != null &&
                Math.abs(resolvedMetalGm) >= 0.0005 &&
                !narration
            ) {
                const absGm = Math.abs(resolvedMetalGm).toFixed(3);
                const rateBit =
                    metalRate != null && metalRate > 0 ? ` @ ₹${metalRate}/g` : '';
                const metalWord = jewelleryMetal === 'gold' ? 'Gold metal' : 'Metal';
                if (metalKind === 'to_cash' || metalKind === 'convert_cash') {
                    narration = shopOwesMetal
                        ? `${metalWord} converted to cash (payable) ${absGm} g${rateBit}`
                        : `${metalWord} converted to cash (receivable) ${absGm} g${rateBit}`;
                } else if (metalKind === 'mc_adjust') {
                    narration = `MC against metal ${absGm} g${rateBit}`;
                } else if (metalKind === 'apply' || metalKind === 'redeem' || entryType === 'adjustment') {
                    narration = `${metalWord} applied ${absGm} g against bill${rateBit}`;
                } else if (metalKind === 'fixed_asset_issue') {
                    narration = `Fixed asset ${metalWord.toLowerCase()} issued to customer ${absGm} g${rateBit}`;
                } else if (metalKind === 'fixed_asset_receive' || metalKind === 'fixed_asset') {
                    narration = `${metalWord} received as fixed asset ${absGm} g${rateBit}`;
                } else if (entryType === 'payment_out') {
                    narration = `${metalWord} issued ${absGm} g${rateBit}`;
                } else if (entryType === 'opening' || entryType === 'opening_balance') {
                    narration =
                        resolvedMetalGm < 0
                            ? `Opening balance — customer owes shop ${absGm} g${rateBit}`
                            : `Opening balance — shop holds customer metal ${absGm} g${rateBit}`;
                } else {
                    narration = `${metalWord} received ${absGm} g${rateBit}`;
                }
            }
            if (fixedAssetMetal) {
                virtualMetalFlag = false;
                metalClearedGm = null;
            }
            if (
                entryType === 'payment_in' &&
                !narration &&
                amount > 0 &&
                paymentMode !== 'metal' &&
                !(resolvedMetalGm != null && Math.abs(resolvedMetalGm) >= 0.0005)
            ) {
                const modeUp = paymentMode.toUpperCase();
                if (['NEFT', 'IMPS', 'RTGS', 'UPI', 'GPAY', 'CHEQUE', 'CARD', 'BANK'].includes(modeUp)) {
                    narration = `${modeUp} - PAYMENT RECEIVED`;
                }
            }
            if (
                entryType === 'payment_in' &&
                paymentMode === 'cash' &&
                !referenceNo &&
                !isSuspense
            ) {
                const scope = entryType === 'purchase' ? 'official' : ledgerScope;
                referenceNo = await nextReceiptNumber(query, req.user.id, scope);
                if (!narration) {
                    let customerName = trimStr(req.body.counterparty_name, 255);
                    if (!customerName && customerId) {
                        const crow = await query(
                            `SELECT name FROM reseller_erp_customers WHERE id = $1 AND reseller_user_id = $2 LIMIT 1`,
                            [customerId, req.user.id],
                        );
                        customerName = crow[0]?.name || '';
                    }
                    narration = buildCashReceivedNarration({
                        recNumber: referenceNo,
                        customerName,
                        billNumber: null,
                        entryDate,
                    });
                }
            }
            const metalKgStore =
                resolvedMetalGm != null && Math.abs(resolvedMetalGm) >= 0.0005
                    ? roundMetalGm(Math.abs(resolvedMetalGm) / 1000)
                    : Number.isFinite(weightKg)
                      ? weightKg
                      : null;
            let ledgerCategory = trimStr(
                req.body.ledger_category || req.body.pv_category || req.body.category,
                64,
            )
                .toLowerCase()
                .replace(/[\s-]+/g, '_') || null;
            if (entryType === 'opening' || entryType === 'opening_balance') {
                ledgerCategory = null;
            }
            const sessionOp = getSessionOperator(req);
            const createdByName = String(
                sessionOp?.displayName || sessionOp?.username || req.user?.name || req.user?.email || '',
            )
                .trim()
                .slice(0, 255) || null;
            const rows = await query(
                `INSERT INTO reseller_erp_ledger_entries (
                    reseller_user_id, entry_date, entry_type, amount_inr, customer_id, bill_id,
                    payment_mode, reference_no, bank_name, counterparty_name, narration, is_suspense,
                    ledger_scope, employee_id, pv_id, weight_kg, metal_gm, metal_cleared_gm, virtual_metal_inr,
                    fixed_asset_metal, jewellery_metal, ledger_category,
                    gross_wt_gm, metal_pct, source_ledger_entry_id,
                    created_by_user_id, created_by_operator_id, created_by_name
                 ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28)
                 RETURNING *`,
                [
                    req.user.id,
                    entryDate,
                    entryType,
                    amount,
                    customerId,
                    req.body.bill_id != null ? parseInt(String(req.body.bill_id), 10) || null : null,
                    PAYMENT_MODES.has(paymentMode) ? paymentMode : 'other',
                    referenceNo,
                    trimStr(req.body.bank_name, 120),
                    trimStr(req.body.counterparty_name, 255),
                    narration,
                    isSuspense,
                    entryType === 'purchase' ? 'official' : ledgerScope,
                    employeeId,
                    pvId,
                    metalKgStore,
                    resolvedMetalGm,
                    metalClearedGm,
                    virtualMetalFlag,
                    fixedAssetMetal,
                    jewelleryMetal,
                    ledgerCategory,
                    grossWtGm,
                    metalPct,
                    sourceLedgerEntryId,
                    req.user.id,
                    sessionOp?.id != null ? Number(sessionOp.id) || null : null,
                    createdByName,
                ],
            );
            let metalIssue = null;
            if (
                metalKind === 'issued' &&
                resolvedMetalGm != null &&
                Math.abs(resolvedMetalGm) >= 0.0005
            ) {
                try {
                    metalIssue = await createMetalIssueFromLedgerEntry(query, req.user.id, {
                        entry: rows[0],
                        metal_gm: Math.abs(resolvedMetalGm),
                        gross_wt_gm: grossWtGm,
                        metal_pct: metalPct,
                        metal_rate_per_g: metalRate,
                        jewellery_metal: jewelleryMetal,
                        customer_id: customerId,
                        narration,
                        entry_date: entryDate,
                        metal_issue_item_name: trimStr(req.body.metal_issue_item_name, 255),
                        metal_issue_hsn: trimStr(req.body.metal_issue_hsn, 20),
                        metal_issue_narration: trimStr(req.body.metal_issue_narration, 255),
                        reference_no: referenceNo,
                    });
                } catch (me) {
                    console.warn('metal issue SIV create:', me.message);
                }
                if (metalIssue?.id && rows[0]?.id) {
                    await query(
                        `UPDATE reseller_erp_ledger_entries
                         SET bill_id = $1, updated_at = NOW()
                         WHERE id = $2 AND reseller_user_id = $3`,
                        [metalIssue.id, rows[0].id, req.user.id],
                    );
                    rows[0].bill_id = metalIssue.id;
                }
            }
            res.json({
                success: true,
                entry: mapLedgerEntry(rows[0]),
                metal_issue: metalIssue,
            });
        } catch (e) {
            console.error('erp ledger create:', e);
            res.status(500).json({ error: e.message || 'Failed to add entry' });
        }
    });

    app.post(
        '/api/reseller/erp/ledger/entries/:id/convert-inr-to-metal',
        checkAuth,
        erpGate,
        requireJson,
        async (req, res) => {
            try {
                const id = parseInt(String(req.params.id), 10);
                if (!Number.isFinite(id)) return res.status(400).json({ error: 'Invalid id' });
                const rate = parseAmount(req.body.metal_rate_per_g ?? req.body.metalRatePerG);
                if (!rate || rate <= 0) return res.status(400).json({ error: 'Enter metal rate (₹/g)' });
                const existing = await query(
                    `SELECT * FROM reseller_erp_ledger_entries WHERE id = $1 AND reseller_user_id = $2 LIMIT 1`,
                    [id, req.user.id],
                );
                if (!existing.length) return res.status(404).json({ error: 'Entry not found' });
                const row = existing[0];
                const inr = Math.abs(Number(row.amount_inr) || 0);
                if (inr < 0.01) return res.status(400).json({ error: 'This entry has no ₹ amount to convert' });
                const existingGm = parseMetalGm(row.metal_gm);
                if (existingGm != null && Math.abs(existingGm) >= 0.0005) {
                    return res.status(400).json({ error: 'Entry already has metal weight' });
                }
                const gm = roundMetalGm(inr / rate);
                const et = String(row.entry_type || '');
                let signedGm = gm;
                if (['payment_out', 'purchase', 'expense', 'salary'].includes(et)) signedGm = -gm;
                else if (et === 'adjustment' && Number(row.amount_inr) < 0) signedGm = -gm;
                let narration = trimStr(row.narration, 2000);
                // Drop prior metal→₹ revert markers so grams are active again.
                narration = narration
                    .replace(/\s*·\s*Reverted\s+[\d.,]+\s*g\s*@[^·]*/gi, '')
                    .trim();
                const bit = `Converted ₹${inr.toFixed(2)} @ ₹${rate}/g → ${Math.abs(gm).toFixed(3)} g`;
                narration = narration ? `${narration} · ${bit}` : bit;
                const weightKg = Math.abs(gm) / 1000;
                const jewelleryMetal =
                    normalizeJewelleryMetal(req.body.jewellery_metal || req.body.jewelleryMetal) ||
                    normalizeJewelleryMetal(row.jewellery_metal) ||
                    'silver';
                const updated = await query(
                    `UPDATE reseller_erp_ledger_entries SET
                        amount_inr = 0,
                        metal_gm = $1,
                        weight_kg = $2,
                        metal_cleared_gm = NULL,
                        virtual_metal_inr = false,
                        jewellery_metal = COALESCE(jewellery_metal, $3),
                        payment_mode = 'metal',
                        narration = $4,
                        updated_at = NOW()
                     WHERE id = $5 AND reseller_user_id = $6
                     RETURNING *`,
                    [signedGm, weightKg, jewelleryMetal, narration, id, req.user.id],
                );
                res.json({ success: true, entry: mapLedgerEntry(updated[0]), metal_gm: Math.abs(gm), rate_per_g: rate });
            } catch (e) {
                console.error('convert-inr-to-metal:', e);
                res.status(500).json({ error: e.message || 'Failed to convert to metal' });
            }
        },
    );

    app.post(
        '/api/reseller/erp/bills/:id/convert-inr-to-metal',
        checkAuth,
        erpGate,
        requireJson,
        async (req, res) => {
            try {
                const billId = parseInt(String(req.params.id), 10);
                if (!Number.isFinite(billId)) return res.status(400).json({ error: 'Invalid bill id' });
                const rate = parseAmount(req.body.metal_rate_per_g ?? req.body.metalRatePerG);
                if (!rate || rate <= 0) return res.status(400).json({ error: 'Enter metal rate (₹/g)' });
                const bills = await query(
                    `SELECT id, bill_number, total_inr, customer_id, bill_type, session_json
                     FROM reseller_erp_bills
                     WHERE id = $1 AND reseller_user_id = $2 LIMIT 1`,
                    [billId, req.user.id],
                );
                if (!bills.length) return res.status(404).json({ error: 'Bill not found' });
                const bill = bills[0];
                const inr = Math.abs(Number(bill.total_inr) || 0);
                if (inr < 0.01) return res.status(400).json({ error: 'Bill has no amount' });
                const gm = roundMetalGm(inr / rate);
                let session = bill.session_json;
                if (typeof session === 'string') {
                    try {
                        session = JSON.parse(session);
                    } catch {
                        session = {};
                    }
                }
                session = session && typeof session === 'object' ? session : {};
                session.metalLedgerConverted = true;
                session.metalLedgerRatePerG = rate;
                session.metalLedgerWeightGm = gm;
                session.rupee_only_debit = false;
                await query(
                    `UPDATE reseller_erp_bills SET session_json = $1::jsonb, updated_at = NOW()
                     WHERE id = $2 AND reseller_user_id = $3`,
                    [JSON.stringify(session), billId, req.user.id],
                );
                res.json({
                    success: true,
                    bill_id: billId,
                    metal_gm: gm,
                    rate_per_g: rate,
                    bill_number: bill.bill_number,
                });
            } catch (e) {
                console.error('bill convert-inr-to-metal:', e);
                res.status(500).json({ error: e.message || 'Failed to convert sale to metal' });
            }
        },
    );

    app.post(
        '/api/reseller/erp/bills/:id/convert-metal-to-inr',
        checkAuth,
        erpGate,
        requireJson,
        async (req, res) => {
            try {
                const billId = parseInt(String(req.params.id), 10);
                if (!Number.isFinite(billId)) return res.status(400).json({ error: 'Invalid bill id' });
                const bills = await query(
                    `SELECT id, bill_number, total_inr, session_json
                     FROM reseller_erp_bills
                     WHERE id = $1 AND reseller_user_id = $2 LIMIT 1`,
                    [billId, req.user.id],
                );
                if (!bills.length) return res.status(404).json({ error: 'Bill not found' });
                const bill = bills[0];
                let session = bill.session_json;
                if (typeof session === 'string') {
                    try {
                        session = JSON.parse(session);
                    } catch {
                        session = {};
                    }
                }
                session = session && typeof session === 'object' ? session : {};
                if (session.metal_bill === true || session.metalBill === true) {
                    const result = await setOfficialBillLedgerMode(query, req.user.id, billId, 'amount');
                    return res.json({
                        success: true,
                        bill_id: billId,
                        bill_number: bill.bill_number,
                        amount_inr: result.amount_inr,
                    });
                }
                if (session.metalLedgerConverted !== true) {
                    return res.status(400).json({ error: 'This sale is not converted to metal on the ledger' });
                }
                delete session.metalLedgerConverted;
                delete session.metalLedgerWeightGm;
                delete session.metalLedgerRatePerG;
                session.rupee_only_debit = true;
                await query(
                    `UPDATE reseller_erp_bills SET session_json = $1::jsonb, updated_at = NOW()
                     WHERE id = $2 AND reseller_user_id = $3`,
                    [JSON.stringify(session), billId, req.user.id],
                );
                res.json({
                    success: true,
                    bill_id: billId,
                    bill_number: bill.bill_number,
                    amount_inr: Number(bill.total_inr) || 0,
                });
            } catch (e) {
                console.error('bill convert-metal-to-inr:', e);
                res.status(500).json({ error: e.message || 'Failed to revert sale to ₹' });
            }
        },
    );

    app.post(
        '/api/reseller/erp/bills/:id/ledger-mode',
        checkAuth,
        erpGate,
        requireJson,
        async (req, res) => {
            try {
                const billId = parseInt(String(req.params.id), 10);
                if (!Number.isFinite(billId)) return res.status(400).json({ error: 'Invalid bill id' });
                const mode = req.body.mode || req.body.ledger_mode || 'metal';
                const result = await setOfficialBillLedgerMode(query, req.user.id, billId, mode);
                res.json(result);
            } catch (e) {
                const status = e.status || 500;
                if (status >= 500) console.error('bill ledger-mode:', e);
                res.status(status).json({ error: e.message || 'Failed to update bill ledger mode' });
            }
        },
    );

    app.post(
        '/api/reseller/erp/ledger/entries/:id/convert-metal-to-inr',
        checkAuth,
        erpGate,
        requireJson,
        async (req, res) => {
            try {
                const id = parseInt(String(req.params.id), 10);
                if (!Number.isFinite(id)) return res.status(400).json({ error: 'Invalid id' });
                const existing = await query(
                    `SELECT * FROM reseller_erp_ledger_entries WHERE id = $1 AND reseller_user_id = $2 LIMIT 1`,
                    [id, req.user.id],
                );
                if (!existing.length) return res.status(404).json({ error: 'Entry not found' });
                const row = existing[0];
                const gmAbs = Math.abs(parseMetalGm(row.metal_gm) || 0);
                if (gmAbs < 0.0005) {
                    return res.status(400).json({ error: 'Entry has no metal weight to convert' });
                }
                const inrStored = Math.abs(Number(row.amount_inr) || 0);
                if (inrStored >= 0.01) {
                    return res.status(400).json({ error: 'Entry still has a ₹ amount — use Convert ₹→metal first or edit manually' });
                }
                let rate = parseAmount(req.body.metal_rate_per_g ?? req.body.metalRatePerG);
                if (!rate || rate <= 0) {
                    const m = String(row.narration || '').match(/@\s*₹?\s*([\d,.]+)\s*\/?\s*g/i);
                    if (m) rate = parseAmount(m[1]);
                }
                if (!rate || rate <= 0) {
                    return res.status(400).json({ error: 'Enter metal rate (₹/g) used for this entry' });
                }
                const inr = Math.round(gmAbs * rate * 100) / 100;
                let narration = String(row.narration || '').trim();
                const bit = `Reverted ${gmAbs.toFixed(3)} g @ ₹${rate}/g → ₹${inr.toFixed(2)}`;
                narration = narration ? `${narration} · ${bit}` : bit;
                const updated = await query(
                    `UPDATE reseller_erp_ledger_entries SET
                        amount_inr = $1,
                        metal_gm = NULL,
                        weight_kg = NULL,
                        metal_cleared_gm = NULL,
                        virtual_metal_inr = false,
                        payment_mode = CASE WHEN LOWER(COALESCE(payment_mode, '')) = 'metal' THEN 'cash' ELSE payment_mode END,
                        narration = $2,
                        updated_at = NOW()
                     WHERE id = $3 AND reseller_user_id = $4
                     RETURNING *`,
                    [inr, narration, id, req.user.id],
                );
                res.json({ success: true, entry: mapLedgerEntry(updated[0]), amount_inr: inr, rate_per_g: rate });
            } catch (e) {
                console.error('convert-metal-to-inr:', e);
                res.status(500).json({ error: e.message || 'Failed to convert metal back to ₹' });
            }
        },
    );

    app.post(
        '/api/reseller/erp/ledger/entries/:id/apply-metal-rate',
        checkAuth,
        erpGate,
        requireJson,
        async (req, res) => {
            try {
                const id = parseInt(String(req.params.id), 10);
                if (!Number.isFinite(id)) return res.status(400).json({ error: 'Invalid id' });
                const rate = parseAmount(req.body.metal_rate_per_g ?? req.body.metalRatePerG);
                if (!rate || rate <= 0) return res.status(400).json({ error: 'Enter metal rate (₹/g)' });
                const existing = await query(
                    `SELECT * FROM reseller_erp_ledger_entries WHERE id = $1 AND reseller_user_id = $2 LIMIT 1`,
                    [id, req.user.id],
                );
                if (!existing.length) return res.status(404).json({ error: 'Entry not found' });
                const row = existing[0];
                const gm = parseMetalGm(row.metal_gm);
                if (gm == null || Math.abs(gm) < 0.0005) {
                    return res.status(400).json({ error: 'Entry has no metal weight' });
                }
                if (!row.customer_id) return res.status(400).json({ error: 'Customer required' });
                const bal = await getCustomerBalancesBeforeLedgerEntry(
                    query,
                    req.user.id,
                    row.customer_id,
                    id,
                );
                let settled;
                if (bal.balance_metal_gm > 0.0005) {
                    settled = virtualMetalReceiptSettlement(bal.balance_metal_gm, gm, rate);
                } else {
                    const inrVal = Math.round(Math.abs(gm) * rate * 100) / 100;
                    const capped = Math.min(Math.max(0, bal.balance_inr), inrVal);
                    settled = { metal_cleared_gm: 0, inr_offset_inr: capped };
                }
                let narration = String(row.narration || '').trim();
                const rateBit = ` @ ₹${rate}/g`;
                if (!narration) narration = `Metal received ${Math.abs(gm).toFixed(3)} g${rateBit}`;
                else if (!/@\s*₹/.test(narration)) narration += rateBit;
                const updated = await query(
                    `UPDATE reseller_erp_ledger_entries SET
                        amount_inr = $1,
                        metal_cleared_gm = $2,
                        virtual_metal_inr = true,
                        narration = $3,
                        updated_at = NOW()
                     WHERE id = $4 AND reseller_user_id = $5
                     RETURNING *`,
                    [settled.inr_offset_inr, settled.metal_cleared_gm, narration, id, req.user.id],
                );
                res.json({ success: true, entry: mapLedgerEntry(updated[0]) });
            } catch (e) {
                console.error('apply-metal-rate:', e);
                res.status(500).json({ error: e.message || 'Failed to apply rate' });
            }
        },
    );

    app.post(
        '/api/reseller/erp/ledger/convert-metal-credit',
        checkAuth,
        erpGate,
        requireJson,
        async (req, res) => {
            try {
                const customerId =
                    req.body.customer_id != null ? parseInt(String(req.body.customer_id), 10) || null : null;
                const rate = parseAmount(req.body.metal_rate_per_g ?? req.body.metalRatePerG);
                const ledgerScopeRaw = trimStr(req.body.ledger_scope, 16).toLowerCase() || 'lane';
                const ledgerScope = LEDGER_SCOPES.has(ledgerScopeRaw) ? ledgerScopeRaw : 'lane';
                if (!customerId) return res.status(400).json({ error: 'customer_id required' });
                if (!rate || rate <= 0) return res.status(400).json({ error: 'Enter metal rate (₹/g)' });
                const account = await buildCustomerAccount(query, req.user.id, {
                    customerId,
                    includeShadow: ledgerScope === 'lane',
                });
                const metalBal = Number(account.summary.metal_balance_gm) || 0;
                if (metalBal >= -0.0005) {
                    return res.status(400).json({ error: 'No metal credit to convert (metal balance is not negative)' });
                }
                const goldBal = Number(account.summary.gold_metal_balance_gm) || 0;
                const silverBal = Number(account.summary.silver_metal_balance_gm) || 0;
                const wantKind = normalizeJewelleryMetal(
                    req.body.jewellery_metal || req.body.jewelleryMetal,
                );
                const convertParts = [];
                if (wantKind === 'gold') {
                    if (goldBal >= -0.0005) {
                        return res.status(400).json({ error: 'No gold metal credit to convert' });
                    }
                    convertParts.push({ kind: 'gold', gm: roundMetalGm(Math.abs(goldBal)) });
                } else if (wantKind === 'silver') {
                    if (silverBal >= -0.0005) {
                        return res.status(400).json({ error: 'No silver metal credit to convert' });
                    }
                    convertParts.push({ kind: 'silver', gm: roundMetalGm(Math.abs(silverBal)) });
                } else {
                    if (goldBal < -0.0005) {
                        convertParts.push({ kind: 'gold', gm: roundMetalGm(Math.abs(goldBal)) });
                    }
                    if (silverBal < -0.0005) {
                        convertParts.push({ kind: 'silver', gm: roundMetalGm(Math.abs(silverBal)) });
                    }
                    if (!convertParts.length) {
                        convertParts.push({
                            kind: 'silver',
                            gm: roundMetalGm(Math.abs(metalBal)),
                        });
                    }
                }
                const entryDate = parseDateOrNull(req.body.entry_date) || new Date().toISOString().slice(0, 10);
                const created = [];
                for (const part of convertParts) {
                    const inrOffset = Math.round(part.gm * rate * 100) / 100;
                    const referenceNo = await nextMetalRef(query, req.user.id, 'MB', ledgerScope);
                    const metalWord = part.kind === 'gold' ? 'Gold metal' : 'Metal';
                    const narration = `${metalWord} credit converted to ₹ balance ${part.gm.toFixed(3)} g @ ₹${rate}/g`;
                    const rows = await query(
                        `INSERT INTO reseller_erp_ledger_entries (
                            reseller_user_id, entry_date, entry_type, amount_inr, customer_id,
                            payment_mode, reference_no, narration, is_suspense, ledger_scope,
                            metal_gm, metal_cleared_gm, virtual_metal_inr, jewellery_metal, weight_kg
                         ) VALUES ($1,$2,'adjustment',$3,$4,'metal',$5,$6,false,$7,$8,NULL,false,$9,$10)
                         RETURNING *`,
                        [
                            req.user.id,
                            entryDate,
                            inrOffset,
                            customerId,
                            referenceNo,
                            narration,
                            ledgerScope,
                            part.gm,
                            part.kind,
                            part.gm / 1000,
                        ],
                    );
                    created.push(mapLedgerEntry(rows[0]));
                }
                res.json({
                    success: true,
                    entry: created[0] || null,
                    entries: created,
                });
            } catch (e) {
                console.error('convert-metal-credit:', e);
                res.status(500).json({ error: e.message || 'Failed to convert metal credit' });
            }
        },
    );

    app.put('/api/reseller/erp/ledger/entries/:id', checkAuth, erpGate, requireJson, async (req, res) => {
        try {
            const id = parseInt(String(req.params.id), 10);
            if (!Number.isFinite(id)) return res.status(400).json({ error: 'Invalid id' });
            const existing = await query(
                `SELECT * FROM reseller_erp_ledger_entries WHERE id = $1 AND reseller_user_id = $2`,
                [id, req.user.id],
            );
            if (!existing.length) return res.status(404).json({ error: 'Entry not found' });
            const prev = existing[0];
            const amount = parseAmount(req.body.amount_inr);
            let metalGm = parseMetalGm(req.body.metal_gm ?? req.body.metalWeight ?? req.body.weight_gm);
            if (metalGm == null && req.body.weight_gm != null) {
                metalGm = parseMetalGm(req.body.weight_gm);
            }
            const nextAmount = amount != null ? amount : Number(prev.amount_inr) || 0;
            let nextMetal = metalGm != null ? metalGm : parseMetalGm(prev.metal_gm);
            if (nextMetal == null) nextMetal = metalGmFromLedgerRow(prev) || null;
            const nextWeightKg =
                nextMetal != null && Math.abs(nextMetal) >= 0.0005
                    ? roundMetalGm(Math.abs(nextMetal) / 1000)
                    : req.body.weight_kg != null
                      ? parseFloat(String(req.body.weight_kg).replace(/[,₹\s]/g, ''))
                      : prev.weight_kg;
            const entryDate = await coerceLedgerEntryDate(
                req,
                req.body.entry_date,
                query,
                prev.entry_date,
            );
            let narration = trimStr(req.body.narration, 2000) || prev.narration || '';
            if (
                prev.pv_id &&
                nextMetal != null &&
                Math.abs(nextMetal) >= 0.0005 &&
                Math.abs(roundMetalGm(nextMetal) - roundMetalGm(metalGmFromLedgerRow(prev))) >= 0.0005
            ) {
                const gmTxt = Math.abs(nextMetal).toFixed(3);
                narration = String(narration || '').replace(/\d+(?:\.\d+)?\s*g\b/i, `${gmTxt} g`);
            }
            const nextLedgerCategoryRaw = trimStr(
                req.body.ledger_category || req.body.pv_category || req.body.category,
                64,
            )
                .toLowerCase()
                .replace(/[\s-]+/g, '_');
            const nextJewelleryMetal =
                normalizeJewelleryMetal(req.body.jewellery_metal || req.body.jewelleryMetal) ||
                normalizeJewelleryMetal(prev.jewellery_metal) ||
                null;
            const rows = await query(
                `UPDATE reseller_erp_ledger_entries SET
                    entry_date = COALESCE($1::date, entry_date),
                    entry_type = COALESCE($2, entry_type),
                    amount_inr = COALESCE($3, amount_inr),
                    customer_id = $4,
                    bill_id = $5,
                    payment_mode = COALESCE($6, payment_mode),
                    reference_no = COALESCE($7, reference_no),
                    bank_name = COALESCE($8, bank_name),
                    counterparty_name = COALESCE($9, counterparty_name),
                    narration = COALESCE($10, narration),
                    is_suspense = COALESCE($11, is_suspense),
                    employee_id = $12,
                    weight_kg = $13,
                    metal_gm = $14,
                    ledger_category = COALESCE($15, ledger_category),
                    jewellery_metal = COALESCE($16, jewellery_metal),
                    updated_at = NOW()
                 WHERE id = $17 AND reseller_user_id = $18
                 RETURNING *`,
                [
                    entryDate,
                    trimStr(req.body.entry_type, 32) || null,
                    amount,
                    req.body.customer_id != null ? parseInt(String(req.body.customer_id), 10) || null : null,
                    req.body.bill_id != null ? parseInt(String(req.body.bill_id), 10) || null : null,
                    trimStr(req.body.payment_mode, 32).toLowerCase() || null,
                    trimStr(req.body.reference_no, 120) || null,
                    trimStr(req.body.bank_name, 120) || null,
                    trimStr(req.body.counterparty_name, 255) || null,
                    narration,
                    req.body.is_suspense != null ? !!req.body.is_suspense : null,
                    req.body.employee_id != null ? parseInt(String(req.body.employee_id), 10) || null : null,
                    nextWeightKg,
                    nextMetal,
                    nextLedgerCategoryRaw || null,
                    nextJewelleryMetal,
                    id,
                    req.user.id,
                ],
            );
            if (!rows.length) return res.status(404).json({ error: 'Entry not found' });
            if (rows[0].pv_id && entryDate) {
                await query(
                    `UPDATE reseller_erp_purchase_vouchers
                     SET entry_date = $1::date, updated_at = NOW()
                     WHERE id = $2 AND reseller_user_id = $3`,
                    [entryDate, rows[0].pv_id, req.user.id],
                );
            }
            if (rows[0].pv_id && nextMetal != null && Math.abs(nextMetal) >= 0.0005) {
                await syncPurchaseVoucherWeightFromLedger(
                    query,
                    req.user.id,
                    rows[0].pv_id,
                    nextMetal,
                    nextAmount,
                );
            }
            res.json({ success: true, entry: mapLedgerEntry(rows[0]) });
        } catch (e) {
            console.error('erp ledger update:', e);
            res.status(500).json({ error: e.message || 'Failed to update entry' });
        }
    });

    app.post('/api/reseller/erp/ledger/entries/:id/resolve', checkAuth, erpGate, requireJson, async (req, res) => {
        try {
            const id = parseInt(String(req.params.id), 10);
            const customerId = parseInt(String(req.body.customer_id || ''), 10);
            if (!Number.isFinite(id) || !Number.isFinite(customerId)) {
                return res.status(400).json({ error: 'Entry id and customer id required' });
            }
            const rows = await query(
                `UPDATE reseller_erp_ledger_entries SET
                    customer_id = $1,
                    is_suspense = false,
                    entry_type = CASE
                        WHEN entry_type = 'suspense_in' THEN 'payment_in'
                        ELSE entry_type
                    END,
                    resolved_at = NOW(),
                    updated_at = NOW()
                 WHERE id = $2 AND reseller_user_id = $3 AND is_suspense = true
                 RETURNING *`,
                [customerId, id, req.user.id],
            );
            if (!rows.length) return res.status(404).json({ error: 'Suspense entry not found' });
            res.json({ success: true, entry: mapLedgerEntry(rows[0]) });
        } catch (e) {
            console.error('erp ledger resolve:', e);
            res.status(500).json({ error: e.message || 'Failed to resolve suspense' });
        }
    });

    app.delete('/api/reseller/erp/ledger/entries/:id', checkAuth, erpGate, requireJainavUnlockedAdmin(), async (req, res) => {
        try {
            const id = parseInt(String(req.params.id), 10);
            const entryRows = await query(
                `SELECT id, pv_id, bill_id FROM reseller_erp_ledger_entries WHERE id = $1 AND reseller_user_id = $2`,
                [id, req.user.id],
            );
            if (!entryRows.length) return res.status(404).json({ error: 'Entry not found' });
            const entry = entryRows[0];

            let deletedSiv = null;
            try {
                deletedSiv = await deleteLinkedMetalIssueBill(
                    query,
                    req.user.id,
                    id,
                    entry.bill_id,
                );
            } catch (me) {
                console.warn('metal issue SIV delete:', me.message);
            }

            if (entry.pv_id) {
                try {
                    const deletedPv = await deletePurchaseVoucherById(query, req.user.id, entry.pv_id);
                    if (!deletedPv) {
                        return res.status(404).json({ error: 'Linked purchase voucher not found' });
                    }
                    return res.json({
                        success: true,
                        deleted_pv_number: deletedPv,
                        deleted_siv_number: deletedSiv || undefined,
                    });
                } catch (e) {
                    if (e.status === 400) return res.status(400).json({ error: e.message });
                    throw e;
                }
            }

            const rows = await query(
                `DELETE FROM reseller_erp_ledger_entries WHERE id = $1 AND reseller_user_id = $2 RETURNING id`,
                [id, req.user.id],
            );
            if (!rows.length) return res.status(404).json({ error: 'Entry not found' });
            res.json({
                success: true,
                deleted_siv_number: deletedSiv || undefined,
            });
        } catch (e) {
            console.error('erp ledger delete:', e);
            res.status(500).json({ error: e.message || 'Failed to delete entry' });
        }
    });

    app.get('/api/reseller/erp/ledger/import-batches', checkAuth, erpGate, async (req, res) => {
        try {
            const rows = await query(
                `SELECT b.id, b.file_name, b.row_count, b.created_at,
                        (SELECT COUNT(*)::int FROM reseller_erp_ledger_entries e
                         WHERE e.import_batch_id = b.id AND e.reseller_user_id = b.reseller_user_id) AS live_count
                 FROM reseller_erp_ledger_import_batches b
                 WHERE b.reseller_user_id = $1
                 ORDER BY b.created_at DESC
                 LIMIT 200`,
                [req.user.id],
            );
            res.json({ batches: rows });
        } catch (e) {
            res.status(500).json({ error: e.message || 'Failed to list import batches' });
        }
    });

    app.delete('/api/reseller/erp/ledger/import-batches/:id', checkAuth, erpGate, requireJainavUnlockedAdmin(), async (req, res) => {
        try {
            const id = parseInt(String(req.params.id), 10);
            if (!Number.isFinite(id)) return res.status(400).json({ error: 'Invalid batch id' });
            const batchRows = await query(
                `SELECT id FROM reseller_erp_ledger_import_batches WHERE id = $1 AND reseller_user_id = $2`,
                [id, req.user.id],
            );
            if (!batchRows.length) return res.status(404).json({ error: 'Import batch not found' });
            const deleted = await query(
                `DELETE FROM reseller_erp_ledger_entries
                 WHERE import_batch_id = $1 AND reseller_user_id = $2
                 RETURNING id`,
                [id, req.user.id],
            );
            await query(`DELETE FROM reseller_erp_ledger_import_batches WHERE id = $1 AND reseller_user_id = $2`, [
                id,
                req.user.id,
            ]);
            res.json({ success: true, deleted_entries: deleted.length });
        } catch (e) {
            console.error('erp ledger import batch delete:', e);
            res.status(500).json({ error: e.message || 'Failed to delete import batch' });
        }
    });

    app.post('/api/reseller/erp/ledger/import/preview', checkAuth, erpGate, requireJson, async (req, res) => {
        try {
            const rawRows = Array.isArray(req.body.rows) ? req.body.rows : [];
            if (!rawRows.length) return res.status(400).json({ error: 'rows required' });
            const ledgerScopeRaw = trimStr(req.body.ledger_scope, 16).toLowerCase() || 'official';
            const ledgerScope = LEDGER_SCOPES.has(ledgerScopeRaw) ? ledgerScopeRaw : 'official';
            const markSuspense = !!req.body.mark_unmatched_suspense;
            const previewRows = [];
            let duplicates = 0;
            let skipped = 0;

            for (let i = 0; i < rawRows.length; i++) {
                const raw = rawRows[i];
                const normalized = normalizeImportRow(raw, { bank_name: req.body.bank_name });
                if (!normalized) {
                    skipped++;
                    continue;
                }
                let customerId = normalized.customer_id;
                let customerName = null;
                if (!customerId && normalized.counterparty_name) {
                    const match = await matchCustomerByHint(query, req.user.id, normalized.counterparty_name);
                    if (match) {
                        customerId = match.id;
                        customerName = match.name;
                    }
                }
                const dup = await findDuplicateEntry(query, req.user.id, {
                    ...normalized,
                    reference_no: normalized.reference_no,
                });
                if (dup) duplicates++;
                const isSuspense = markSuspense && !customerId;
                previewRows.push({
                    row_index: i,
                    ...normalized,
                    customer_id: customerId,
                    customer_name: customerName,
                    entry_type: normalized.entry_type,
                    is_suspense: isSuspense,
                    duplicate: !!dup,
                    ledger_scope: ledgerScope,
                });
            }

            res.json({
                success: true,
                preview: previewRows,
                duplicate_count: duplicates,
                skipped,
                total: previewRows.length,
            });
        } catch (e) {
            console.error('erp ledger import preview:', e);
            res.status(500).json({ error: e.message || 'Preview failed' });
        }
    });

    app.post('/api/reseller/erp/ledger/import', checkAuth, erpGate, requireJson, async (req, res) => {
        try {
            const rawRows = Array.isArray(req.body.rows) ? req.body.rows : [];
            if (!rawRows.length) return res.status(400).json({ error: 'rows required' });
            if (rawRows.length > 5000) return res.status(400).json({ error: 'Max 5000 rows per import' });

            const ledgerScopeRaw = trimStr(req.body.ledger_scope, 16).toLowerCase() || 'official';
            const ledgerScope = LEDGER_SCOPES.has(ledgerScopeRaw) ? ledgerScopeRaw : 'official';
            const skipDuplicates = req.body.skip_duplicates !== false;
            const markSuspense = !!req.body.mark_unmatched_suspense;

            const batchRows = await query(
                `INSERT INTO reseller_erp_ledger_import_batches (reseller_user_id, file_name, row_count)
                 VALUES ($1, $2, 0) RETURNING id`,
                [req.user.id, trimStr(req.body.file_name, 255)],
            );
            const batchId = batchRows[0].id;

            let inserted = 0;
            let skipped = 0;
            let suspense = 0;
            let duplicates = 0;
            const duplicateRows = [];

            for (const row of rawRows) {
                const normalized = normalizeImportRow(row, { bank_name: req.body.bank_name });
                if (!normalized) {
                    skipped++;
                    continue;
                }

                if (normalized.reference_no) {
                    const dup = await findDuplicateEntry(query, req.user.id, normalized);
                    if (dup) {
                        duplicates++;
                        duplicateRows.push({
                            reference_no: normalized.reference_no,
                            entry_date: normalized.entry_date,
                            amount_inr: normalized.amount_inr,
                        });
                        if (skipDuplicates) continue;
                    }
                }

                let customerId = normalized.customer_id;
                if (!customerId && normalized.counterparty_name) {
                    const match = await matchCustomerByHint(query, req.user.id, normalized.counterparty_name);
                    if (match) customerId = match.id;
                }

                const markRowSuspense = (row.is_suspense != null ? !!row.is_suspense : markSuspense) && !customerId;
                const requestedType = trimStr(row.entry_type, 32);
                let entryType =
                    requestedType && LEDGER_ENTRY_TYPES.has(requestedType) ? requestedType : normalized.entry_type;
                if (entryType === 'suspense_in') {
                    entryType = normalized.entry_type === 'payment_out' ? 'payment_out' : 'payment_in';
                }

                await query(
                    `INSERT INTO reseller_erp_ledger_entries (
                        reseller_user_id, entry_date, entry_type, amount_inr, customer_id,
                        payment_mode, reference_no, bank_name, counterparty_name, narration,
                        is_suspense, import_batch_id, ledger_scope
                     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
                    [
                        req.user.id,
                        normalized.entry_date,
                        entryType,
                        normalized.amount_inr,
                        customerId,
                        normalized.payment_mode,
                        normalized.reference_no,
                        normalized.bank_name || trimStr(req.body.bank_name, 120),
                        normalized.counterparty_name,
                        normalized.narration,
                        markRowSuspense,
                        batchId,
                        row.ledger_scope && LEDGER_SCOPES.has(String(row.ledger_scope))
                            ? String(row.ledger_scope)
                            : ledgerScope,
                    ],
                );
                inserted++;
                if (markRowSuspense) suspense++;
            }

            await query(
                `UPDATE reseller_erp_ledger_import_batches SET row_count = $1 WHERE id = $2`,
                [inserted, batchId],
            );

            res.json({
                success: true,
                inserted,
                skipped,
                suspense,
                duplicates,
                duplicate_rows: duplicateRows.slice(0, 50),
                batch_id: batchId,
            });
        } catch (e) {
            console.error('erp ledger import:', e);
            res.status(500).json({ error: e.message || 'Import failed' });
        }
    });

    app.get('/api/reseller/erp/ledger/daybook', checkAuth, erpGate, async (req, res) => {
        try {
            const date = parseDateOrNull(req.query.date);
            const laneView = String(req.query.lane_view || '') === '1';
            const unassignedOnly = String(req.query.unassigned_only || '') === '1';
            const daybook = await buildDaybook(query, req.user.id, {
                date,
                laneView,
                unassignedOnly,
            });
            res.json(daybook);
        } catch (e) {
            const status = e.status || 500;
            if (status !== 500) return res.status(status).json({ error: e.message });
            console.error('erp ledger daybook:', e);
            res.status(500).json({ error: e.message || 'Failed to load day book' });
        }
    });

    app.get('/api/reseller/erp/ledger/daybook/opening', checkAuth, erpGate, async (req, res) => {
        try {
            const scope = String(req.query.lane_view || '') === '1' ? 'lane' : 'official';
            const row = await loadShopDaybookOpening(query, req.user.id, scope);
            res.json({ shop_opening: row });
        } catch (e) {
            res.status(500).json({ error: e.message || 'Failed to load shop opening' });
        }
    });

    app.put('/api/reseller/erp/ledger/daybook/opening', checkAuth, erpGate, requireJson, async (req, res) => {
        try {
            if (!isErpShopAdmin(req)) {
                return res.status(403).json({ error: 'Only an ERP admin can set the day book opening.' });
            }
            const scope = String(req.body.ledger_scope || (req.body.lane_view ? 'lane' : 'official')).toLowerCase();
            const ledgerScope = LEDGER_SCOPES.has(scope) ? scope : 'official';
            const openingDate = parseDateOrNull(req.body.opening_date || req.body.entry_date);
            if (!openingDate) return res.status(400).json({ error: 'Opening date required' });
            const openingInr = parseAmount(req.body.opening_inr) ?? 0;
            let openingMetal = parseMetalGm(req.body.opening_metal_gm ?? req.body.opening_metal) ?? 0;
            const side = String(req.body.opening_side || req.body.metal_side || 'hold').toLowerCase();
            if (side === 'hold' || side === 'shop_holds' || side === 'credit') {
                openingMetal = -Math.abs(openingMetal);
            } else if (side === 'owe' || side === 'customer_owes' || side === 'debit') {
                openingMetal = Math.abs(openingMetal);
            }
            const existing = await query(
                `SELECT id FROM reseller_erp_daybook_openings
                 WHERE reseller_user_id = $1 AND ledger_scope = $2 LIMIT 1`,
                [req.user.id, ledgerScope],
            );
            let row;
            if (existing.length) {
                row = (
                    await query(
                        `UPDATE reseller_erp_daybook_openings
                         SET opening_date = $1, opening_inr = $2, opening_metal_gm = $3,
                             jewellery_metal = $4, updated_at = NOW()
                         WHERE id = $5 AND reseller_user_id = $6
                         RETURNING *`,
                        [
                            openingDate,
                            openingInr,
                            openingMetal,
                            normalizeJewelleryMetal(req.body.jewellery_metal) || null,
                            existing[0].id,
                            req.user.id,
                        ],
                    )
                )[0];
            } else {
                row = (
                    await query(
                        `INSERT INTO reseller_erp_daybook_openings
                            (reseller_user_id, ledger_scope, opening_date, opening_inr, opening_metal_gm, jewellery_metal)
                         VALUES ($1,$2,$3,$4,$5,$6)
                         RETURNING *`,
                        [
                            req.user.id,
                            ledgerScope,
                            openingDate,
                            openingInr,
                            openingMetal,
                            normalizeJewelleryMetal(req.body.jewellery_metal) || null,
                        ],
                    )
                )[0];
            }
            res.json({
                success: true,
                shop_opening: await loadShopDaybookOpening(query, req.user.id, ledgerScope),
                id: row?.id,
            });
        } catch (e) {
            console.error('erp daybook opening save:', e);
            res.status(500).json({ error: e.message || 'Failed to save shop opening' });
        }
    });

    app.delete('/api/reseller/erp/ledger/daybook/opening', checkAuth, erpGate, requireJainavUnlockedAdmin(), async (req, res) => {
        try {
            const scope = String(req.query.lane_view || req.body?.ledger_scope || 'official').toLowerCase();
            const ledgerScope = LEDGER_SCOPES.has(scope) ? scope : 'official';
            const rows = await query(
                `DELETE FROM reseller_erp_daybook_openings
                 WHERE reseller_user_id = $1 AND ledger_scope = $2
                 RETURNING id`,
                [req.user.id, ledgerScope],
            );
            if (!rows.length) return res.status(404).json({ error: 'No shop opening to delete' });
            res.json({ success: true });
        } catch (e) {
            console.error('erp daybook opening delete:', e);
            res.status(500).json({ error: e.message || 'Failed to delete shop opening' });
        }
    });

    const { exportDaybookToTally, testResellerTallyConnection } = require('./resellerErpTallyDaybook');

    app.post('/api/reseller/erp/ledger/daybook/export-tally', checkAuth, erpGate, async (req, res) => {
        try {
            const date = parseDateOrNull(req.body?.date || req.query?.date);
            if (!date) {
                return res.status(400).json({ error: 'date required (YYYY-MM-DD)' });
            }
            const result = await exportDaybookToTally(query, req.user.id, { date });
            res.json(result);
        } catch (e) {
            const status = e.status || 500;
            if (status !== 500) return res.status(status).json({ error: e.message });
            console.error('erp ledger daybook export-tally:', e);
            res.status(500).json({ error: e.message || 'Tally export failed' });
        }
    });

    app.post('/api/reseller/erp/ledger/tally/test', checkAuth, erpGate, async (req, res) => {
        try {
            const result = await testResellerTallyConnection(query, req.user.id);
            res.json(result);
        } catch (e) {
            const status = e.status || 500;
            if (status !== 500) return res.status(status).json({ error: e.message });
            res.status(500).json({ error: e.message || 'Tally test failed' });
        }
    });

    app.get('/api/reseller/erp/ledger/daybook/export', checkAuth, erpGate, async (req, res) => {
        try {
            const date = parseDateOrNull(req.query.date);
            const laneView = String(req.query.lane_view || '') === '1';
            const unassignedOnly = String(req.query.unassigned_only || '') === '1';
            const layout = String(req.query.layout || 'detail').toLowerCase();
            const daybook = await buildDaybook(query, req.user.id, {
                date,
                laneView,
                unassignedOnly,
                layout,
            });
            const csv = daybookToCsv(daybook);
            const fname = `daybook-${daybook.date}${laneView ? '-lane' : ''}-${layout === 'summary' || layout === 'consolidated' ? 'summary' : 'detail'}.csv`;
            res.setHeader('Content-Type', 'text/csv; charset=utf-8');
            res.setHeader('Content-Disposition', `attachment; filename="${fname}"`);
            res.send('\ufeff' + csv);
        } catch (e) {
            const status = e.status || 500;
            if (status !== 500) return res.status(status).json({ error: e.message });
            res.status(500).json({ error: e.message || 'Export failed' });
        }
    });

    app.get('/api/reseller/erp/ledger/reports/fixed-asset-metals', checkAuth, erpGate, async (req, res) => {
        try {
            const from = parseDateOrNull(req.query.from);
            const to = parseDateOrNull(req.query.to);
            const params = [req.user.id];
            let sql = `SELECT e.id, e.entry_date, e.entry_type, e.reference_no, e.narration, e.metal_gm,
                              c.id AS customer_id, c.name AS customer_name, c.mobile
                       FROM reseller_erp_ledger_entries e
                       LEFT JOIN reseller_erp_customers c ON c.id = e.customer_id
                       WHERE e.reseller_user_id = $1 AND e.is_suspense = false
                         AND (e.fixed_asset_metal = true OR e.narration ILIKE '%fixed asset%')`;
            if (from) {
                params.push(from);
                sql += ` AND e.entry_date >= $${params.length}::date`;
            }
            if (to) {
                params.push(to);
                sql += ` AND e.entry_date <= $${params.length}::date`;
            }
            sql += ' ORDER BY e.entry_date DESC, e.id DESC LIMIT 5000';
            const rows = await query(sql, params);
            const byCustomer = new Map();
            for (const r of rows) {
                const cid = r.customer_id || 0;
                const gm = Math.abs(parseMetalGm(r.metal_gm) || 0);
                if (gm < 0.0005) continue;
                const cur = byCustomer.get(cid) || {
                    customer_id: r.customer_id,
                    customer_name: r.customer_name || '—',
                    mobile: r.mobile || '',
                    on_hand_gm: 0,
                    entries: [],
                };
                if (String(r.entry_type) === 'payment_in') cur.on_hand_gm += gm;
                else if (String(r.entry_type) === 'payment_out') cur.on_hand_gm -= gm;
                cur.entries.push({
                    id: r.id,
                    entry_date: r.entry_date,
                    entry_type: r.entry_type,
                    reference_no: r.reference_no,
                    narration: r.narration,
                    metal_gm: gm,
                });
                byCustomer.set(cid, cur);
            }
            const customers = [...byCustomer.values()].map((c) => ({
                ...c,
                on_hand_gm: roundMetalGm(c.on_hand_gm),
            }));
            res.json({ customers, entry_count: rows.length });
        } catch (e) {
            console.error('erp fixed asset metals report:', e);
            res.status(500).json({ error: e.message || 'Failed to load fixed asset report' });
        }
    });

    app.get('/api/reseller/erp/ledger/reports/metal-balances-by-type', checkAuth, erpGate, async (req, res) => {
        try {
            const includeShadow = req.session?.shadowUnlocked === true;
            const report = await buildMetalBalancesByTypeReport(query, req.user.id, {
                from: parseDateOrNull(req.query.from),
                to: parseDateOrNull(req.query.to),
                on: parseDateOrNull(req.query.on),
                includeShadow,
                nonZeroOnly: String(req.query.all || '') !== '1',
            });
            res.json(report);
        } catch (e) {
            console.error('erp ledger report metal-balances-by-type:', e);
            res.status(500).json({ error: e.message || 'Failed to load metal balance report' });
        }
    });

    app.get('/api/reseller/erp/ledger/reports/customer-balances', checkAuth, erpGate, async (req, res) => {
        try {
            const includeShadow = req.session?.shadowUnlocked === true;
            const report = await buildCustomerBalancesReport(query, req.user.id, {
                from: parseDateOrNull(req.query.from),
                to: parseDateOrNull(req.query.to),
                on: parseDateOrNull(req.query.on),
                includeShadow,
                nonZeroOnly: String(req.query.all || '') !== '1',
            });
            res.json(report);
        } catch (e) {
            console.error('erp ledger report customer-balances:', e);
            res.status(500).json({ error: e.message || 'Failed to load report' });
        }
    });

    app.get('/api/reseller/erp/ledger/reports/customer-balances/export', checkAuth, erpGate, async (req, res) => {
        try {
            const includeShadow = req.session?.shadowUnlocked === true;
            const format = String(req.query.format || 'csv').toLowerCase();
            const report = await buildCustomerBalancesReport(query, req.user.id, {
                from: parseDateOrNull(req.query.from),
                to: parseDateOrNull(req.query.to),
                on: parseDateOrNull(req.query.on),
                includeShadow,
                nonZeroOnly: String(req.query.all || '') !== '1',
            });
            const csv = customerBalancesReportToCsv(report);
            const fname = `customer-balances-${new Date().toISOString().slice(0, 10)}.csv`;
            if (format === 'html') {
                const anyGold = (report.rows || []).some((r) => r.has_gold_metal);
                const anySilver = (report.rows || []).some((r) => r.has_silver_metal);
                const anyMetal = (report.rows || []).some(
                    (r) => Math.abs(Number(r.metal_balance_gm) || 0) >= 0.0005,
                );
                const head = [
                    '<th>Customer</th>',
                    '<th>Mobile</th>',
                    '<th>GSTIN</th>',
                    '<th style="text-align:right">Balance ₹</th>',
                    ...(anyMetal ? ['<th style="text-align:right">Metal (g)</th>'] : []),
                    ...(anyGold ? ['<th style="text-align:right">Gold (g)</th>'] : []),
                    ...(anySilver ? ['<th style="text-align:right">Silver (g)</th>'] : []),
                    '<th>Bills</th>',
                ].join('');
                const bodyRows = (report.rows || [])
                    .map((r) => {
                        const cells = [
                            `<td>${r.name}</td>`,
                            `<td>${r.mobile || ''}</td>`,
                            `<td>${r.gstin || ''}</td>`,
                            `<td style="text-align:right">${Number(r.balance_due_inr).toFixed(2)}</td>`,
                        ];
                        if (anyMetal) {
                            cells.push(
                                `<td style="text-align:right">${Math.abs(Number(r.metal_balance_gm) || 0) >= 0.0005 ? Number(r.metal_balance_gm).toFixed(3) : ''}</td>`,
                            );
                        }
                        if (anyGold) {
                            cells.push(
                                `<td style="text-align:right">${r.has_gold_metal ? Number(r.gold_metal_balance_gm || 0).toFixed(3) : ''}</td>`,
                            );
                        }
                        if (anySilver) {
                            cells.push(
                                `<td style="text-align:right">${r.has_silver_metal ? Number(r.silver_metal_balance_gm || 0).toFixed(3) : ''}</td>`,
                            );
                        }
                        cells.push(`<td>${(r.bill_numbers || []).join(', ')}</td>`);
                        return `<tr>${cells.join('')}</tr>`;
                    })
                    .join('');
                res.setHeader('Content-Type', 'text/html; charset=utf-8');
                return res.send(
                    `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Customer balances</title></head><body><h1>Customer balances</h1><p>Receivable: ₹${report.summary.total_receivable_inr} · Payable: ₹${report.summary.total_payable_inr}</p><table border="1" cellpadding="4"><tr>${head}</tr>${bodyRows}</table></body></html>`,
                );
            }
            res.setHeader('Content-Type', 'text/csv; charset=utf-8');
            res.setHeader('Content-Disposition', `attachment; filename="${fname}"`);
            res.send('\ufeff' + csv);
        } catch (e) {
            res.status(500).json({ error: e.message || 'Export failed' });
        }
    });

    app.get('/api/reseller/erp/ledger/reports/gst-sales-register', checkAuth, erpGate, async (req, res) => {
        try {
            const scope = String(req.query.ledger_scope || 'official').toLowerCase();
            if (scope === 'lane') {
                return res.status(403).json({
                    error: 'Run this report from the official Payment ledger (Reports tab), not lane ledger.',
                });
            }
            const report = await buildGstSalesRegisterReport(query, req.user.id, {
                from: parseDateOrNull(req.query.from),
                to: parseDateOrNull(req.query.to),
                on: parseDateOrNull(req.query.on),
            });
            res.json(report);
        } catch (e) {
            console.error('erp ledger gst-sales-register:', e);
            res.status(500).json({ error: e.message || 'Failed to load GST sales register' });
        }
    });

    app.get('/api/reseller/erp/ledger/reports/gst-filing-summary', checkAuth, erpGate, async (req, res) => {
        try {
            const scope = String(req.query.ledger_scope || 'official').toLowerCase();
            if (scope === 'lane') {
                return res.status(403).json({
                    error: 'Run this report from the official Payment ledger (Reports tab), not lane ledger.',
                });
            }
            const report = await buildGstFilingSummaryReport(query, req.user.id, {
                from: parseDateOrNull(req.query.from),
                to: parseDateOrNull(req.query.to),
                on: parseDateOrNull(req.query.on),
            });
            res.json(report);
        } catch (e) {
            console.error('erp ledger gst-filing-summary:', e);
            res.status(500).json({ error: e.message || 'Failed to load GST filing summary' });
        }
    });

    app.get('/api/reseller/erp/ledger/reports/gst-filing-summary/export', checkAuth, erpGate, async (req, res) => {
        try {
            const scope = String(req.query.ledger_scope || 'official').toLowerCase();
            if (scope === 'lane') {
                return res.status(403).json({ error: 'Use official ledger for this export.' });
            }
            const report = await buildGstFilingSummaryReport(query, req.user.id, {
                from: parseDateOrNull(req.query.from),
                to: parseDateOrNull(req.query.to),
                on: parseDateOrNull(req.query.on),
            });
            const csv = gstFilingSummaryToCsv(report);
            const fname = `gst-filing-summary-${new Date().toISOString().slice(0, 10)}.csv`;
            res.setHeader('Content-Type', 'text/csv; charset=utf-8');
            res.setHeader('Content-Disposition', `attachment; filename="${fname}"`);
            res.send('\ufeff' + csv);
        } catch (e) {
            res.status(500).json({ error: e.message || 'Export failed' });
        }
    });

    app.get('/api/reseller/erp/ledger/reports/gst-sales-register/export', checkAuth, erpGate, async (req, res) => {
        try {
            const scope = String(req.query.ledger_scope || 'official').toLowerCase();
            if (scope === 'lane') {
                return res.status(403).json({ error: 'Use official ledger for this export.' });
            }
            const report = await buildGstSalesRegisterReport(query, req.user.id, {
                from: parseDateOrNull(req.query.from),
                to: parseDateOrNull(req.query.to),
                on: parseDateOrNull(req.query.on),
            });
            const csv = gstSalesRegisterToCsv(report);
            const fname = `gst-sales-register-${new Date().toISOString().slice(0, 10)}.csv`;
            res.setHeader('Content-Type', 'text/csv; charset=utf-8');
            res.setHeader('Content-Disposition', `attachment; filename="${fname}"`);
            res.send('\ufeff' + csv);
        } catch (e) {
            res.status(500).json({ error: e.message || 'Export failed' });
        }
    });

    app.get('/api/reseller/erp/ledger/reports/lane-all-bills', checkAuth, erpGate, async (req, res) => {
        try {
            const scope = String(req.query.ledger_scope || '').toLowerCase();
            if (scope !== 'lane') {
                return res.status(403).json({
                    error: 'Open Jainav lane Payment ledger → Reports to run all-bills report.',
                });
            }
            if (req.session?.shadowUnlocked !== true) {
                return res.status(403).json({ error: 'Unlock Jainav mode first.' });
            }
            const report = await buildLaneAllBillsDetailReport(query, req.user.id, {
                from: parseDateOrNull(req.query.from),
                to: parseDateOrNull(req.query.to),
                on: parseDateOrNull(req.query.on),
            });
            res.json(report);
        } catch (e) {
            console.error('erp ledger lane-all-bills:', e);
            res.status(500).json({ error: e.message || 'Failed to load lane bills report' });
        }
    });

    app.get('/api/reseller/erp/ledger/reports/lane-all-bills/export', checkAuth, erpGate, async (req, res) => {
        try {
            const scope = String(req.query.ledger_scope || '').toLowerCase();
            if (scope !== 'lane') {
                return res.status(403).json({ error: 'Use lane ledger for this export.' });
            }
            if (req.session?.shadowUnlocked !== true) {
                return res.status(403).json({ error: 'Jainav lane ledger required for this export.' });
            }
            const report = await buildLaneAllBillsDetailReport(query, req.user.id, {
                from: parseDateOrNull(req.query.from),
                to: parseDateOrNull(req.query.to),
                on: parseDateOrNull(req.query.on),
            });
            const csv = laneBillsDetailToCsv(report);
            const fname = `sales-bills-register-${new Date().toISOString().slice(0, 10)}.csv`;
            res.setHeader('Content-Type', 'text/csv; charset=utf-8');
            res.setHeader('Content-Disposition', `attachment; filename="${fname}"`);
            res.send('\ufeff' + csv);
        } catch (e) {
            res.status(500).json({ error: e.message || 'Export failed' });
        }
    });

    app.get('/api/reseller/erp/ledger/customer-account', checkAuth, erpGate, async (req, res) => {
        try {
            const customerId = parseInt(String(req.query.customer_id || ''), 10);
            const account = await buildCustomerAccount(query, req.user.id, {
                customerId,
                from: parseDateOrNull(req.query.from),
                to: parseDateOrNull(req.query.to),
                on: parseDateOrNull(req.query.on),
                includeShadow: false,
            });
            res.json(account);
        } catch (e) {
            const status = e.status || 500;
            if (status !== 500) return res.status(status).json({ error: e.message });
            console.error('erp ledger customer-account:', e);
            res.status(500).json({ error: e.message || 'Failed to load account' });
        }
    });

    app.get('/api/reseller/erp/ledger/customer-account/export', checkAuth, erpGate, async (req, res) => {
        try {
            const customerId = parseInt(String(req.query.customer_id || ''), 10);
            const format = String(req.query.format || 'csv').toLowerCase();
            const account = await buildCustomerAccount(query, req.user.id, {
                customerId,
                from: parseDateOrNull(req.query.from),
                to: parseDateOrNull(req.query.to),
                on: parseDateOrNull(req.query.on),
                includeShadow: false,
            });
            const csv = customerAccountToCsv(account);
            const fname = `ledger-${account.customer.name.replace(/\W+/g, '_')}-${new Date().toISOString().slice(0, 10)}.csv`;
            res.setHeader('Content-Type', 'text/csv; charset=utf-8');
            res.setHeader('Content-Disposition', `attachment; filename="${fname}"`);
            if (format === 'html') {
                res.setHeader('Content-Type', 'text/html; charset=utf-8');
                const rows = account.transactions
                    .map(
                        (t) =>
                            `<tr><td>${t.date}</td><td>${t.kind}</td><td>${t.ref}</td><td>${t.description}</td><td>${t.debit || ''}</td><td>${t.credit || ''}</td><td>${t.balance_inr}</td></tr>`,
                    )
                    .join('');
                return res.send(
                    `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Ledger</title></head><body><h1>${account.customer.name}</h1><p>Balance due: ₹${account.summary.balance_due_inr}</p><table border="1" cellpadding="4"><tr><th>Date</th><th>Type</th><th>Ref</th><th>Description</th><th>Debit</th><th>Credit</th><th>Balance</th></tr>${rows}</table></body></html>`,
                );
            }
            res.send('\ufeff' + csv);
        } catch (e) {
            const status = e.status || 500;
            if (status !== 500) return res.status(status).json({ error: e.message });
            res.status(500).json({ error: e.message || 'Export failed' });
        }
    });

    const { buildStaffDaybook } = require('./resellerErpStaffDaybook');
    const nonMetal = require('./resellerErpNonMetal');
    const { getSessionOperator } = require('./resellerErpOperators');

    app.get('/api/reseller/erp/ledger/reports/staff-daybook', checkAuth, erpGate, async (req, res) => {
        try {
            const report = await buildStaffDaybook(query, req.user.id, {
                from: parseDateOrNull(req.query.from) || new Date().toISOString().slice(0, 10),
                to: parseDateOrNull(req.query.to) || new Date().toISOString().slice(0, 10),
                staff: req.query.staff,
            });
            res.json(report);
        } catch (e) {
            console.error('erp staff daybook:', e);
            res.status(500).json({ error: e.message || 'Failed to load staff daybook' });
        }
    });

    app.get('/api/reseller/erp/non-metal', checkAuth, erpGate, async (req, res) => {
        try {
            const kinds = await nonMetal.listNonMetalStock(query, req.user.id);
            res.json({ kinds, can_edit: req.session?.shadowUnlocked === true });
        } catch (e) {
            res.status(500).json({ error: e.message || 'Failed to load non-metal stock' });
        }
    });

    app.post('/api/reseller/erp/non-metal', checkAuth, erpGate, async (req, res) => {
        try {
            if (req.session?.shadowUnlocked !== true) {
                return res.status(403).json({ error: 'Add or edit non-metals in Jainav mode' });
            }
            await nonMetal.saveNonMetalKind(query, req.user.id, req.body || {});
            res.json({ success: true, kinds: await nonMetal.listNonMetalStock(query, req.user.id) });
        } catch (e) {
            res.status(e.status || 500).json({ error: e.message || 'Save failed' });
        }
    });

    app.delete('/api/reseller/erp/non-metal/:id', checkAuth, erpGate, async (req, res) => {
        try {
            if (req.session?.shadowUnlocked !== true) {
                return res.status(403).json({ error: 'Delete non-metals in Jainav mode' });
            }
            await nonMetal.deleteNonMetalKind(query, req.user.id, req.params.id);
            res.json({ success: true, kinds: await nonMetal.listNonMetalStock(query, req.user.id) });
        } catch (e) {
            res.status(500).json({ error: e.message || 'Delete failed' });
        }
    });

    app.post('/api/reseller/erp/non-metal/move', checkAuth, erpGate, async (req, res) => {
        try {
            const op = getSessionOperator(req);
            const lines = Array.isArray(req.body?.lines) ? req.body.lines : [req.body];
            for (const line of lines) {
                if (!line || !line.name) continue;
                await nonMetal.recordNonMetalMove(query, req.user.id, {
                    ...line,
                    entry_date: line.entry_date || req.body.entry_date,
                    narration: line.narration || req.body.narration,
                }, op?.displayName || op?.username || null);
            }
            res.json({ success: true, kinds: await nonMetal.listNonMetalStock(query, req.user.id) });
        } catch (e) {
            res.status(e.status || 500).json({ error: e.message || 'Could not update non-metal stock' });
        }
    });
}

module.exports = {
    loadJewelleryLedgerMetalEnabled,
    ensureLedgerSchema,
    registerResellerErpLedgerRoutes,
    createBillAdvanceLedgerEntry,
    createCollectedCashLedgerEntry,
    createShadowCollectedCashLedgerEntry,
    nextReceiptNumber,
    buildCashReceivedNarration,
    fmtReceiptDate,
    deleteLedgerEntriesForOfficialBills,
    deleteLedgerEntriesForShadowBills,
};
