/**
 * Reseller ERP package — gate + customers, bills, stock/ROL, settings APIs.
 */

const {
    ensureStockPiecesSchema,
    registerStockPieceRoutes,
    lookupStockPiece,
    normalizeErpStockMetalType,
    markPiecesSold,
    findSoldBarcodeConflicts,
    findOpenEstimateBarcodeConflicts,
    restorePiecesInStock,
    markReturnedPiecesSoldAgain,
    assertStockAvailableForBillLines,
} = require('./resellerErpStockPieces');
const { registerFloorRoutes } = require('./resellerErpFloors');
const { registerTagOpsRoutes } = require('./resellerErpTagOps');
const {
    loadErpSettings,
    validateGstSettings,
    resolveEinvoiceConfig,
    resolveEwayConfig,
    parseCompliance,
    generateEinvoiceForBill,
    generateEwayForBill,
    lookupGstinFromGstzen,
} = require('./resellerErpGstzen');
const { normalizeAddressField, resolveAddressFromBody } = require('./erpCustomerAddressFormat');
const { normalizeCustomerCapsField, normalizeCustomerAddressCaps } = require('./erpCustomerCaps');
const {
    attachResolvedCustomerToBillBody,
    resolveOrCreateErpCustomer,
    resolveCustomerForBulkUpsert,
    mapCustomerRow,
} = require('./erpCustomerResolve');
const {
    registerResellerErpLedgerRoutes,
    createBillAdvanceLedgerEntry,
    createCollectedCashLedgerEntry,
    deleteLedgerEntriesForOfficialBills,
} = require('./resellerErpLedger');
const { registerResellerErpLedgerCategoryRoutes } = require('./resellerErpLedgerCategories');
const {
    registerResellerErpCounterReportRoutes,
    seedEstimateCounterSession,
    mergeEstimateCounterSession,
    preserveCounterSessionFields,
    parseSession: parseCounterSession,
    parseLines: parseCounterLines,
} = require('./resellerErpCounterReport');
const {
    registerResellerErpSlabSettingsRoutes,
    loadSlabSettings,
    resolveCustomerRateSlab,
} = require('./resellerErpSlabSettings');
const {
    ensureCashBookCustomers,
    isInternalErpCustomerRow,
    sqlExcludeInternalErpCustomers,
} = require('./resellerErpCustomerAccount');
const { registerResellerErpPurchaseVoucherRoutes } = require('./resellerErpPurchaseVouchers');
const { registerResellerErpProfitRoutes } = require('./resellerErpProfits');
const {
    registerResellerErpRunningTagRoutes,
    recomputeRunningTagBalances,
} = require('./resellerErpRunningTags');
const { registerResellerErpBackupRoutes } = require('./resellerErpBackup');
const { registerResellerErpOfflineRoutes } = require('./resellerErpOffline');
const { registerResellerErpCustomerRoutingRoutes } = require('./resellerErpCustomerRouting');
const { registerResellerErpCrmRoutes } = require('./resellerErpCrm');
const { registerResellerErpMetalRoutingRoutes } = require('./resellerErpMetalRouting');
const { registerResellerWhatsAppRoutes, registerWhatsAppWebhookRoutes } = require('./resellerWhatsApp');
const { registerKarigarRoutes, ensureOrderJobForBill } = require('./resellerErpKarigar');
const { registerDesignMasterRoutes, lookupDesignDefaults } = require('./resellerErpDesignMaster');
const { registerStockCheckRoutes } = require('./resellerErpStockCheck');
const { registerRolRoutes, ensureRolSchema } = require('./resellerErpRol');
const { registerPoshRfidInboundRoutes } = require('./poshRfidInbound');
const { erpGateWithOperator, registerOperatorRoutes, getSessionOperator, requireJainavUnlockedAdmin, operatorCanSaveSalesBill, operatorCanAccessModule } = require('./resellerErpOperators');
const {
    registerEstimateNarrationRoutes,
    assertEstimateNarrationIfRequired,
} = require('./resellerErpEstimateNarrations');
const {
    registerNoteNarrationRoutes,
    assertNoteNarrationIfRequired,
} = require('./resellerErpNoteNarrations');
const { registerApprovalIssueRoutes } = require('./resellerErpApproval');
const { registerMetalIssueRoutes, enrichMetalIssueBillForClient } = require('./resellerErpMetalIssue');
const {
    registerShadowRoutes,
    createShadowBillFromBillingPayload,
    shouldRouteSaleToShadowLedger,
    shouldRouteReturnToShadowLedger,
    findShadowBillByOfflineOpId,
    isEstimateHiddenFromOfficialBooks,
    sqlExcludeEstimatesHiddenFromOfficialBooks,
    purgeAllLedgerLinkedEstimates,
} = require('./resellerErpShadow');
const { normalizeOrderLines, parseOrderMedia } = require('./resellerErpOrderMedia');
const labelPrinter = require('../scripts/label-printer');
const erpPrint = require('../scripts/erp-print-templates');
const {
    resolveErpBillTotalFromPayload,
    ensureSessionNetTotalInr,
} = require('./erpBillTotalResolve');
const { normalizeErpBillLines } = require('./erpBillLinesLimit');
const path = require('path');

async function ensureResellerErpSchema(pool) {
    await pool.query(`
        ALTER TABLE users
            ADD COLUMN IF NOT EXISTS reseller_erp_enabled BOOLEAN NOT NULL DEFAULT false;

        CREATE TABLE IF NOT EXISTS reseller_erp_customers (
            id SERIAL PRIMARY KEY,
            reseller_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            name VARCHAR(255) NOT NULL,
            mobile VARCHAR(32),
            email VARCHAR(255),
            gstin VARCHAR(20),
            address TEXT,
            birthdate DATE,
            anniversary_date DATE,
            notes TEXT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        ALTER TABLE reseller_erp_customers
            ADD COLUMN IF NOT EXISTS pan VARCHAR(20);
        ALTER TABLE reseller_erp_customers
            ADD COLUMN IF NOT EXISTS state VARCHAR(64);
        ALTER TABLE reseller_erp_customers
            ADD COLUMN IF NOT EXISTS rate_slab VARCHAR(1);
        ALTER TABLE reseller_erp_customers
            ALTER COLUMN rate_slab TYPE VARCHAR(8);
        ALTER TABLE reseller_erp_customers
            ADD COLUMN IF NOT EXISTS has_shipping_address BOOLEAN NOT NULL DEFAULT false;
        ALTER TABLE reseller_erp_customers
            ADD COLUMN IF NOT EXISTS shipping_address TEXT;
        UPDATE reseller_erp_customers
            SET rate_slab = 'R'
            WHERE rate_slab IS NULL OR TRIM(rate_slab) = '';
        CREATE INDEX IF NOT EXISTS idx_reseller_erp_customers_reseller
            ON reseller_erp_customers (reseller_user_id, created_at DESC);

        CREATE TABLE IF NOT EXISTS reseller_erp_settings (
            reseller_user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
            settings JSONB NOT NULL DEFAULT '{}'::jsonb,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS reseller_erp_bills (
            id SERIAL PRIMARY KEY,
            reseller_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            bill_number VARCHAR(64) NOT NULL,
            bill_type VARCHAR(32) NOT NULL DEFAULT 'sale',
            customer_id INTEGER REFERENCES reseller_erp_customers(id) ON DELETE SET NULL,
            customer_name VARCHAR(255),
            total_inr NUMERIC(14, 2) NOT NULL DEFAULT 0,
            status VARCHAR(32) NOT NULL DEFAULT 'draft',
            lines_json JSONB NOT NULL DEFAULT '[]'::jsonb,
            notes TEXT,
            bill_date DATE NOT NULL DEFAULT CURRENT_DATE,
            created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_reseller_erp_bills_reseller
            ON reseller_erp_bills (reseller_user_id, created_at DESC);

        ALTER TABLE reseller_erp_bills
            ADD COLUMN IF NOT EXISTS session_json JSONB DEFAULT NULL;

        ALTER TABLE reseller_erp_bills
            ADD COLUMN IF NOT EXISTS compliance_json JSONB DEFAULT NULL;

        CREATE TABLE IF NOT EXISTS reseller_erp_stock_alerts (
            id SERIAL PRIMARY KEY,
            reseller_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            product_barcode VARCHAR(128),
            product_sku VARCHAR(128),
            product_name VARCHAR(255),
            reorder_level NUMERIC(12, 3) NOT NULL DEFAULT 0,
            current_qty NUMERIC(12, 3) NOT NULL DEFAULT 0,
            notes TEXT,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS reseller_erp_karigars (
            id SERIAL PRIMARY KEY,
            reseller_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            name VARCHAR(255) NOT NULL,
            mobile VARCHAR(32),
            specialty VARCHAR(128),
            address TEXT,
            notes TEXT,
            is_active BOOLEAN NOT NULL DEFAULT true,
            created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_reseller_erp_karigars_reseller
            ON reseller_erp_karigars (reseller_user_id, is_active, name);

        CREATE TABLE IF NOT EXISTS reseller_erp_order_jobs (
            id SERIAL PRIMARY KEY,
            reseller_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            bill_id INTEGER NOT NULL REFERENCES reseller_erp_bills(id) ON DELETE CASCADE,
            current_karigar_id INTEGER REFERENCES reseller_erp_karigars(id) ON DELETE SET NULL,
            status VARCHAR(32) NOT NULL DEFAULT 'in_shop',
            work_description TEXT,
            due_date DATE,
            history_json JSONB NOT NULL DEFAULT '[]'::jsonb,
            created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
            UNIQUE (bill_id)
        );
        CREATE INDEX IF NOT EXISTS idx_reseller_erp_order_jobs_reseller
            ON reseller_erp_order_jobs (reseller_user_id, status, updated_at DESC);

        ALTER TABLE reseller_erp_bills
            ADD COLUMN IF NOT EXISTS order_media_json JSONB NOT NULL DEFAULT '{}'::jsonb;

        ALTER TABLE reseller_erp_bills
            ADD COLUMN IF NOT EXISTS gst_enabled BOOLEAN NOT NULL DEFAULT true;

        ALTER TABLE reseller_erp_bills
            ADD COLUMN IF NOT EXISTS created_by_user_id INTEGER;
        ALTER TABLE reseller_erp_bills
            ADD COLUMN IF NOT EXISTS created_by_operator_id INTEGER;
        ALTER TABLE reseller_erp_bills
            ADD COLUMN IF NOT EXISTS created_by_name VARCHAR(255);
    `);
    await ensureStockPiecesSchema(pool);
    await ensureRolSchema(pool);
}

async function resellerErpFlagOn(query, userId) {
    const id = parseInt(String(userId), 10);
    if (!Number.isFinite(id) || id <= 0) return false;
    try {
        const rows = await query(
            `SELECT COALESCE(reseller_erp_enabled, false) AS enabled,
                    UPPER(COALESCE(customer_tier, '')) AS tier
             FROM users WHERE id = $1`,
            [id],
        );
        if (!rows.length) return false;
        return rows[0].tier === 'RESELLER' && !!rows[0].enabled;
    } catch (e) {
        if (String(e.message || '').includes('reseller_erp_enabled')) return false;
        throw e;
    }
}

async function resellerErpEnabled(query, userId) {
    const flagged = await resellerErpFlagOn(query, userId);
    if (!flagged) return false;
    try {
        const { getErpModuleAccess } = require('./resellerSubscription');
        const access = await getErpModuleAccess(query, userId);
        return access.hasAccess;
    } catch {
        return true;
    }
}

function requireResellerErp(query) {
    return async (req, res, next) => {
        try {
            if (!req.user?.id) {
                return res.status(401).json({ error: 'Sign in required' });
            }
            const flagged = await resellerErpFlagOn(query, req.user.id);
            if (!flagged) {
                return res.status(403).json({
                    error: 'ERP is not enabled for your account. Ask KC admin to turn on ERP software.',
                });
            }
            try {
                const { getErpModuleAccess, denialError } = require('./resellerSubscription');
                const access = await getErpModuleAccess(query, req.user.id);
                if (!access.hasAccess) {
                    return res.status(403).json(denialError(access));
                }
            } catch (subErr) {
                console.warn('erp subscription gate:', subErr.message);
            }
            next();
        } catch (e) {
            console.error('reseller erp gate:', e);
            res.status(500).json({ error: e.message || 'ERP check failed' });
        }
    };
}

function trimStr(v, max = 255) {
    if (v == null) return null;
    const s = String(v).trim();
    if (!s) return null;
    return s.slice(0, max);
}

function trimStrLower(v, max = 255) {
    const s = trimStr(v, max);
    return s ? s.toLowerCase() : '';
}

function normalizePan(v) {
    const s = trimStr(v, 20);
    return s ? s.toUpperCase() : null;
}

function normalizeGstin(v) {
    const s = trimStr(v, 20);
    return s ? s.toUpperCase() : null;
}

function daysUntilAnnualEvent(isoDate) {
    if (!isoDate) return null;
    const s = String(isoDate).trim().slice(0, 10);
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (!m) return null;
    const month = parseInt(m[2], 10) - 1;
    const day = parseInt(m[3], 10);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    let next = new Date(today.getFullYear(), month, day);
    if (next.getTime() < today.getTime()) {
        next = new Date(today.getFullYear() + 1, month, day);
    }
    return Math.round((next.getTime() - today.getTime()) / 86400000);
}

async function enrichStockPieceFromCatalog(query, piece) {
    if (!piece?.barcode) return piece;
    try {
        const rows = await query(
            `SELECT wp.net_weight::float AS net_weight,
                    wp.gross_weight::float AS gross_weight,
                    wp.wastage_pct::float AS wastage_pct,
                    COALESCE(wp.metal_type, 'silver') AS metal_type,
                    wp.mc_rate::float AS mc_rate,
                    wp.mc_type
             FROM web_products wp
             WHERE trim(wp.barcode) = trim($1)
               AND (wp.is_active IS NULL OR wp.is_active = true)
             LIMIT 1`,
            [String(piece.barcode).trim()],
        );
        if (!rows.length) return piece;
        const cat = rows[0];
        const sku = String(piece.sku || '').toUpperCase();
        const style = String(piece.style_code || '').toUpperCase();
        const isGift = sku.includes('GIFT') || style.includes('GIFT');
        const next = { ...piece };
        if (cat.net_weight != null && Number(cat.net_weight) > 0) {
            next.avg_weight = Number(cat.net_weight);
        }
        if (cat.gross_weight != null && Number(cat.gross_weight) > 0) {
            next.gross_weight = Number(cat.gross_weight);
        }
        if (isGift) {
            next.wastage_pct = cat.wastage_pct != null ? Number(cat.wastage_pct) : 0;
        } else if (cat.wastage_pct != null && (piece.wastage_pct == null || piece.wastage_pct === '')) {
            next.wastage_pct = Number(cat.wastage_pct);
        }
        if (cat.metal_type) next.metal_type = cat.metal_type;
        if (piece.mc_rate == null && cat.mc_rate != null) next.mc_rate = cat.mc_rate;
        if (!piece.mc_type && cat.mc_type) next.mc_type = cat.mc_type;
        return next;
    } catch {
        return piece;
    }
}

async function lookupCatalogImageUrl(query, keys) {
    const barcode = trimStr(keys?.barcode, 128);
    const sku = trimStr(keys?.sku, 128);
    const styleCode = trimStr(keys?.style_code, 128);
    const itemCode = trimStr(keys?.item_code, 128);
    const metalType = trimStr(keys?.metal_type, 64);
    const productName = trimStr(keys?.product_name, 256);
    if (!barcode && !sku && !styleCode && !itemCode && !productName) return null;
    const rows = await query(
        `SELECT wp.image_url FROM web_products wp
         JOIN web_subcategories ws ON ws.id = wp.subcategory_id
         JOIN web_categories wc ON wc.id = ws.category_id
         WHERE (wp.is_active IS NULL OR wp.is_active = true)
           AND wp.image_url IS NOT NULL AND TRIM(wp.image_url) <> ''
           AND (
             ($1::text IS NOT NULL AND LOWER(TRIM(COALESCE(wp.barcode, ''))) = LOWER($1))
             OR ($1::text IS NOT NULL AND LOWER(TRIM(COALESCE(wp.sku, ''))) = LOWER($1))
             OR (
               $4::text IS NOT NULL
               AND LOWER(TRIM(COALESCE(wp.design_group, ''))) = LOWER($4)
               AND ($2::text IS NULL OR LOWER(TRIM(COALESCE(wp.sku, ''))) = LOWER($2)
                 OR LOWER(TRIM(COALESCE(ws.slug, ''))) = LOWER($2)
                 OR LOWER(TRIM(COALESCE(ws.name, ''))) = LOWER($2))
               AND ($3::text IS NULL OR LOWER(TRIM(COALESCE(ws.name, ''))) = LOWER($3)
                 OR LOWER(TRIM(COALESCE(ws.slug, ''))) = LOWER($3))
               AND ($5::text IS NULL OR LOWER(TRIM(COALESCE(wp.metal_type, wc.name, ''))) LIKE LOWER($5) || '%'
                 OR LOWER(TRIM(COALESCE(wc.slug, ''))) LIKE '%' || LOWER($5) || '%'
                 OR LOWER(TRIM(COALESCE(wc.name, ''))) LIKE '%' || LOWER($5) || '%')
             )
             OR ($4::text IS NOT NULL AND LOWER(TRIM(COALESCE(wp.design_group, ''))) = LOWER($4))
             OR (
               $2::text IS NOT NULL
               AND LOWER(TRIM(COALESCE(wp.sku, ''))) = LOWER($2)
               AND ($5::text IS NULL OR LOWER(TRIM(COALESCE(wp.metal_type, wc.name, ''))) LIKE LOWER($5) || '%'
                 OR LOWER(TRIM(COALESCE(wc.slug, ''))) LIKE '%' || LOWER($5) || '%')
             )
             OR (
               $2::text IS NOT NULL AND $3::text IS NOT NULL
               AND LOWER(TRIM(COALESCE(wp.sku, ''))) = LOWER($2)
               AND (
                 LOWER(TRIM(COALESCE(ws.name, ''))) = LOWER($3)
                 OR LOWER(TRIM(COALESCE(ws.slug, ''))) = LOWER(REPLACE($3, ' ', '-'))
                 OR LOWER(TRIM(COALESCE(ws.name, ''))) LIKE '%' || LOWER($3) || '%'
               )
               AND ($5::text IS NULL OR LOWER(TRIM(COALESCE(wp.metal_type, wc.name, ''))) LIKE LOWER($5) || '%'
                 OR LOWER(TRIM(COALESCE(wc.slug, ''))) LIKE '%' || LOWER($5) || '%')
             )
             OR (
               $6::text IS NOT NULL
               AND LOWER(TRIM(COALESCE(wp.name, ''))) = LOWER($6)
             )
           )
         ORDER BY
           CASE
             WHEN $1::text IS NOT NULL AND LOWER(TRIM(COALESCE(wp.barcode, ''))) = LOWER($1) THEN 0
             WHEN $1::text IS NOT NULL AND LOWER(TRIM(COALESCE(wp.sku, ''))) = LOWER($1) THEN 1
             WHEN $4::text IS NOT NULL AND $2::text IS NOT NULL AND $3::text IS NOT NULL THEN 2
             WHEN $2::text IS NOT NULL AND $3::text IS NOT NULL THEN 3
             WHEN $4::text IS NOT NULL AND $2::text IS NOT NULL THEN 4
             WHEN $4::text IS NOT NULL THEN 5
             WHEN $2::text IS NOT NULL THEN 6
             WHEN $6::text IS NOT NULL THEN 7
             ELSE 8
           END,
           wp.updated_at DESC NULLS LAST
         LIMIT 1`,
        [barcode, sku, styleCode, itemCode, metalType, productName],
    );
    return rows[0]?.image_url || null;
}

const { parseDateOrNull: parseErpDateOrNull, normDateIso } = require('./erpDateNormalize');

function parseDateOrNull(v) {
    const normalized = parseErpDateOrNull(v);
    if (normalized) return normalized;
    if (v == null || v === '') return null;
    const raw = String(v).trim();
    const dmy = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(raw);
    if (dmy) {
        const dd = parseInt(dmy[1], 10);
        const mm = parseInt(dmy[2], 10);
        const yyyy = parseInt(dmy[3], 10);
        if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31 && yyyy >= 1900 && yyyy <= 2100) {
            const d = new Date(yyyy, mm - 1, dd);
            if (d.getFullYear() === yyyy && d.getMonth() === mm - 1 && d.getDate() === dd) {
                return `${yyyy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
            }
        }
    }
    const s = raw.slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    const n = Number(v);
    if (Number.isFinite(n) && n > 25569 && n < 60000) {
        const epoch = new Date(Date.UTC(1899, 11, 30));
        epoch.setUTCDate(epoch.getUTCDate() + Math.floor(n));
        return epoch.toISOString().slice(0, 10);
    }
    return null;
}

function billTypePrefix(billType) {
    if (billType === 'estimate') return 'ESTIMATE';
    if (billType === 'order') return 'ORDER';
    if (billType === 'sales_return' || billType === 'credit' || billType === 'debit') return 'SSR';
    if (billType === 'approval') return 'GAI';
    if (billType === 'metal_issue') return 'SIV';
    return 'SCB';
}

function isSsrNumberedType(billType) {
    return billType === 'sales_return' || billType === 'credit' || billType === 'debit';
}

function nextGapNumber(usedSet, padLen = 3) {
    let n = 1;
    while (usedSet.has(n)) n += 1;
    const maxUsed = usedSet.size ? Math.max(...usedSet) : 0;
    const width = Math.max(padLen, String(maxUsed + 1).length);
    return { n, width };
}

async function nextBillNumber(query, userId, billType) {
    if (isSsrNumberedType(billType)) {
        const rows = await query(
            `SELECT bill_number FROM reseller_erp_bills
             WHERE reseller_user_id = $1 AND bill_type IN ('sales_return', 'credit', 'debit')
               AND UPPER(bill_number) ~ '^SSR[0-9]+$'`,
            [userId],
        );
        const used = new Set();
        const re = /^SSR(\d+)$/i;
        for (const row of rows) {
            const m = re.exec(String(row.bill_number || '').trim().toUpperCase());
            if (m) used.add(parseInt(m[1], 10));
        }
        const { n, width } = nextGapNumber(used, 3);
        return `SSR${String(n).padStart(width, '0')}`;
    }
    const prefix = billTypePrefix(billType);
    if (billType === 'sale' || billType === 'approval' || billType === 'metal_issue') {
        const rows = await query(
            `SELECT bill_number FROM reseller_erp_bills
             WHERE reseller_user_id = $1 AND bill_type = $2
               AND UPPER(bill_number) ~ $3`,
            [userId, billType, `^${prefix}[0-9]+$`],
        );
        const used = new Set();
        const re = new RegExp(`^${prefix}(\\d+)$`, 'i');
        for (const row of rows) {
            const m = re.exec(String(row.bill_number || '').trim().toUpperCase());
            if (m) used.add(parseInt(m[1], 10));
        }
        const { n, width } = nextGapNumber(used, 3);
        return `${prefix}${String(n).padStart(width, '0')}`;
    }
    const used = new Set();
    const re = new RegExp(`^${prefix}-(\\d+)$`, 'i');
    const ingestEstimateNumber = (billNumber) => {
        const m = re.exec(String(billNumber || '').trim().toUpperCase());
        if (!m) return;
        const digits = m[1];
        const n = parseInt(digits, 10);
        if (!Number.isFinite(n) || n <= 0) return;
        if (billType === 'estimate' && digits.length > 3 && n < 1000) return;
        used.add(n);
    };
    if (billType === 'estimate') {
        const live = await query(
            `SELECT bill_number FROM reseller_erp_bills
             WHERE reseller_user_id = $1 AND UPPER(bill_number) ~ '^ESTIMATE-[0-9]+$'`,
            [userId],
        );
        for (const row of live) ingestEstimateNumber(row.bill_number);
        const reserved = await query(
            `SELECT NULLIF(TRIM(session_json->>'approvalSourceEstimateNumber'), '') AS bill_number
             FROM reseller_erp_bills
             WHERE reseller_user_id = $1
               AND session_json ? 'approvalSourceEstimateNumber'
               AND COALESCE(NULLIF(TRIM(session_json->>'approvalSourceEstimateNumber'), ''), '') <> ''`,
            [userId],
        );
        for (const row of reserved) ingestEstimateNumber(row.bill_number);
        try {
            const archived = await query(
                `SELECT bill_number FROM reseller_erp_lane_estimate_archive WHERE reseller_user_id = $1`,
                [userId],
            );
            for (const row of archived) ingestEstimateNumber(row.bill_number);
        } catch {
            /* archive table may not exist until shadow schema migrates */
        }
    } else {
        const rows = await query(
            `SELECT bill_number FROM reseller_erp_bills
             WHERE reseller_user_id = $1 AND bill_type = $2 AND UPPER(bill_number) ~ $3`,
            [userId, billType, `^${prefix}-[0-9]+$`],
        );
        for (const row of rows) ingestEstimateNumber(row.bill_number);
    }
    const pad = billType === 'estimate' ? 3 : 4;
    const { n, width } = nextGapNumber(used, pad);
    return `${prefix}-${String(n).padStart(width, '0')}`;
}

function formatOpenDocumentConflictError(conflicts) {
    const lines = (conflicts || []).map((c) => {
        const bits = [
            c.barcode ? `Barcode ${c.barcode}` : null,
            c.name ? `Name ${c.name}` : null,
            c.sku ? `SKU ${c.sku}` : null,
            c.style_code ? `Style ${c.style_code}` : null,
        ].filter(Boolean);
        const kind = c.bill_type === 'approval' ? 'approval' : 'estimate';
        const no = c.bill_number || c.estimate_number || c.approval_number || '';
        const who = c.customer_name ? ` (${c.customer_name})` : '';
        return `${bits.join(' · ')} is already in ${kind} ${no}${who}`.trim();
    });
    return {
        error: lines.length
            ? `Remove the product from the existing document first:\n${lines.join('\n')}`
            : 'One or more products are already on another estimate',
        conflicts,
    };
}

async function rejectIfBarcodesOnOtherDocuments(query, userId, lines, excludeBillIds) {
    const barcodes = (lines || []).map((l) => (l.barcode || l.code || '').trim()).filter(Boolean);
    if (!barcodes.length) return null;
    const conflicts = await findOpenEstimateBarcodeConflicts(query, userId, barcodes, excludeBillIds);
    if (!conflicts.length) return null;
    return formatOpenDocumentConflictError(conflicts);
}

const AUTO_BILL_PREFIXES = new Set(['SCB', 'ESTIMATE', 'CREDIT', 'ORDER', 'SSR', 'DN', 'GAI', 'SIV']);

async function suggestManualBillNumber(query, userId, preferredPrefix) {
    const rows = await query(
        `SELECT bill_number FROM reseller_erp_bills WHERE reseller_user_id = $1`,
        [userId],
    );
    const prefixMap = new Map();
    for (const row of rows) {
        const bn = String(row.bill_number || '').trim().toUpperCase();
        const m = /^([A-Z]+)(\d+)$/.exec(bn);
        if (!m || AUTO_BILL_PREFIXES.has(m[1])) continue;
        const p = m[1];
        const num = parseInt(m[2], 10);
        if (!Number.isFinite(num)) continue;
        if (!prefixMap.has(p)) prefixMap.set(p, new Set());
        prefixMap.get(p).add(num);
    }
    let prefix = String(preferredPrefix || '').trim().toUpperCase();
    if (!prefix) {
        const settingsRows = await query(
            `SELECT settings FROM reseller_erp_settings WHERE reseller_user_id = $1`,
            [userId],
        );
        let settings = settingsRows[0]?.settings ?? {};
        if (typeof settings === 'string') {
            try {
                settings = JSON.parse(settings);
            } catch {
                settings = {};
            }
        }
        prefix = String(settings?.billing?.lastManualBillPrefix || '').trim().toUpperCase();
    }
    if (!prefix || !prefixMap.has(prefix)) {
        const prefixes = [...prefixMap.keys()].sort();
        if (prefixes.length) prefix = prefixes[prefixes.length - 1];
    }
    if (!prefix) return null;
    const used = prefixMap.get(prefix) || new Set();
    const { n, width } = nextGapNumber(used, Math.max(3, String([...used].sort((a, b) => b - a)[0] || 0).length));
    return `${prefix}${String(n).padStart(width, '0')}`;
}

async function loadResellerErpSettingsRow(query, userId) {
    const existing = await query(`SELECT settings FROM reseller_erp_settings WHERE reseller_user_id = $1`, [
        userId,
    ]);
    let prev = existing[0]?.settings ?? {};
    if (typeof prev === 'string') {
        try {
            prev = JSON.parse(prev);
        } catch {
            prev = {};
        }
    }
    return prev && typeof prev === 'object' ? prev : {};
}

async function patchResellerErpSettings(query, userId, patch) {
    const prev = await loadResellerErpSettingsRow(query, userId);
    const merged = { ...(prev && typeof prev === 'object' ? prev : {}), ...(patch && typeof patch === 'object' ? patch : {}) };
    await query(
        `INSERT INTO reseller_erp_settings (reseller_user_id, settings, updated_at)
         VALUES ($1, $2::jsonb, NOW())
         ON CONFLICT (reseller_user_id) DO UPDATE
         SET settings = $2::jsonb, updated_at = NOW()`,
        [userId, JSON.stringify(merged)],
    );
    return merged;
}

async function rememberManualBillPrefix(query, userId, billNumber) {
    const bn = String(billNumber || '').trim().toUpperCase();
    const m = /^([A-Z]+)(\d+)$/.exec(bn);
    if (!m || AUTO_BILL_PREFIXES.has(m[1])) return;
    const prefix = m[1];
    const existing = await query(
        `SELECT settings FROM reseller_erp_settings WHERE reseller_user_id = $1`,
        [userId],
    );
    let prev = existing[0]?.settings ?? {};
    if (typeof prev === 'string') {
        try {
            prev = JSON.parse(prev);
        } catch {
            prev = {};
        }
    }
    const merged = {
        ...(prev && typeof prev === 'object' ? prev : {}),
        billing: {
            ...(prev?.billing && typeof prev.billing === 'object' ? prev.billing : {}),
            lastManualBillPrefix: prefix,
            lastManualBillNumber: bn,
        },
    };
    await query(
        `INSERT INTO reseller_erp_settings (reseller_user_id, settings, updated_at)
         VALUES ($1, $2::jsonb, NOW())
         ON CONFLICT (reseller_user_id) DO UPDATE
         SET settings = $2::jsonb, updated_at = NOW()`,
        [userId, JSON.stringify(merged)],
    );
}

function normalizeCustomerRateSlab(raw) {
    const s = String(raw || '').trim().toUpperCase().replace(/^SLAB\s*/, '');
    if (s === 'Q' || s === 'RQUOTE' || s === 'RQ') return 'Q';
    if (s === 'R1') return 'R1';
    if (s === 'W' || s === 'WHOLESALE') return 'W';
    if (s === 'F') return 'F';
    return 'R';
}

function mapCustomer(row) {
    if (!row) return row;
    return {
        id: row.id,
        name: row.name,
        mobile: row.mobile,
        email: row.email,
        gstin: row.gstin,
        pan: row.pan || null,
        address: row.address ? normalizeAddressField(row.address) || row.address : null,
        state: row.state || null,
        birthdate: row.birthdate,
        anniversary_date: row.anniversary_date,
        notes: row.notes,
        rate_slab: normalizeCustomerRateSlab(row.rate_slab),
        has_shipping_address: row.has_shipping_address === true,
        shipping_address: row.shipping_address
            ? normalizeAddressField(row.shipping_address) || row.shipping_address
            : null,
        created_at: row.created_at,
        updated_at: row.updated_at,
    };
}

function parseCustomerShippingFields(body) {
    const hasShipping =
        body?.has_shipping_address === true ||
        body?.hasShippingAddress === true ||
        body?.has_shipping_address === 'true' ||
        body?.hasShippingAddress === 'true';
    const shippingRaw = resolveAddressFromBody(
        {
            shipping_address: body?.shipping_address || body?.shippingAddress,
            shipping_address_lines: body?.shipping_address_lines || body?.shippingAddressLines,
        },
        'shipping_address',
        'shipping_address_lines',
    );
    if (!hasShipping) {
        return { has_shipping_address: false, shipping_address: null };
    }
    return {
        has_shipping_address: true,
        shipping_address: shippingRaw || null,
    };
}

function metalBillSaleAllowsUnfixedRates(session, body) {
    const s = session && typeof session === 'object' ? session : {};
    if (s.metal_bill === true || s.metalBill === true || s.metal_ledger_mode === 'metal') return true;
    const b = body && typeof body === 'object' ? body : {};
    if (b.metal_bill === true || b.metalBill === true) return true;
    const nested = b.session && typeof b.session === 'object' ? b.session : {};
    if (nested.metal_bill === true || nested.metalBill === true || nested.metal_ledger_mode === 'metal') {
        return true;
    }
    return false;
}

function billRatesUnfixedFromPayload(session, lines, body) {
    if (metalBillSaleAllowsUnfixedRates(session, body)) return false;
    const list = Array.isArray(lines) ? lines : [];
    /** Match client: unfixed = locked empty rate. Typing ₹/g sets rateLocked + ratePerGram — that is FIXED. */
    const lineUnfixed = (l) =>
        !!(l && l.rateLocked === true && !(Number(l.ratePerGram ?? l.rate_per_gram) > 0));
    if (list.length > 0) {
        return list.every(lineUnfixed);
    }
    if (session && session.ratesUnfixed === true) return true;
    return false;
}

function lineNeedsMcCatalogForPrint(line) {
    return (
        line &&
        !line.mc_rate_catalog &&
        !line.mc_rate_standard &&
        !line.catalog_mc_rate
    );
}

/** Load catalog mc_rate from stock / design master for thermal print (display mapping only). */
async function enrichEstimateLinesMcFromStock(query, resellerUserId, bill) {
    if (!bill || !Array.isArray(bill.lines) || !bill.lines.length) return bill;
    let next = bill;

    const designPairs = [
        ...new Set(
            bill.lines
                .filter((l) => lineNeedsMcCatalogForPrint(l) && l.style_code && l.sku)
                .map((l) => `${String(l.style_code).trim().toUpperCase()}\0${String(l.sku).trim().toUpperCase()}`),
        ),
    ];
    if (designPairs.length) {
        const designMcByKey = new Map();
        for (const pair of designPairs) {
            const [styleCode, sku] = pair.split('\0');
            const rows = await query(
                `SELECT sk.mc_rate::float AS mc_rate
                 FROM reseller_erp_design_skus sk
                 JOIN reseller_erp_design_styles ds ON ds.id = sk.style_id AND ds.reseller_user_id = sk.reseller_user_id
                 WHERE sk.reseller_user_id = $1
                   AND upper(trim(ds.style_code)) = upper(trim($2))
                   AND upper(trim(sk.sku)) = upper(trim($3))
                 LIMIT 1`,
                [resellerUserId, styleCode, sku],
            );
            if (rows[0]?.mc_rate != null) {
                designMcByKey.set(pair, Number(rows[0].mc_rate));
            }
        }
        if (designMcByKey.size) {
            next = {
                ...next,
                lines: next.lines.map((l) => {
                    if (!lineNeedsMcCatalogForPrint(l) || !l.style_code || !l.sku) return l;
                    const key = `${String(l.style_code).trim().toUpperCase()}\0${String(l.sku).trim().toUpperCase()}`;
                    const mc = designMcByKey.get(key);
                    return mc != null && mc > 0 ? { ...l, mc_rate_catalog: mc } : l;
                }),
            };
        }
    }

    const missingStock = next.lines.some(
        (l) => lineNeedsMcCatalogForPrint(l) && (l.stock_piece_id || l.barcode || l.code),
    );
    if (!missingStock) return next;

    const ids = [
        ...new Set(
            next.lines
                .map((l) => Number(l?.stock_piece_id))
                .filter((n) => Number.isFinite(n) && n > 0),
        ),
    ];
    const codes = [
        ...new Set(
            next.lines
                .map((l) => String(l?.barcode || l?.code || '').trim())
                .filter(Boolean),
        ),
    ];
    if (!ids.length && !codes.length) return next;

    const parts = [];
    const params = [resellerUserId];
    if (ids.length) {
        params.push(ids);
        parts.push(`id = ANY($${params.length}::int[])`);
    }
    if (codes.length) {
        params.push(codes);
        parts.push(`barcode = ANY($${params.length}::text[])`);
    }
    const rows = await query(
        `SELECT id, barcode, mc_rate::float AS mc_rate
         FROM reseller_erp_stock_pieces
         WHERE reseller_user_id = $1 AND (${parts.join(' OR ')})`,
        params,
    );
    const byId = new Map();
    const byBarcode = new Map();
    for (const r of rows) {
        if (r.id != null && r.mc_rate != null) byId.set(Number(r.id), Number(r.mc_rate));
        if (r.barcode && r.mc_rate != null) byBarcode.set(String(r.barcode), Number(r.mc_rate));
    }
    return erpPrint.enrichBillLinesMcCatalogForPrint(next, { byStockId: byId, byBarcode });
}

function billGstEnabledFromPayload(body) {
    const session =
        body && body.session && typeof body.session === 'object' ? body.session : {};
    if (body && body.gst_enabled === false) return false;
    if (session.gstEnabled === false) return false;
    return true;
}

function denyUnlessApprovalModule(req, res) {
    const op = getSessionOperator(req);
    if (!op || !operatorCanAccessModule(op, 'approval-issue')) {
        res.status(403).json({
            error: 'You do not have access to this module',
            module: 'approval-issue',
        });
        return true;
    }
    return false;
}

async function loadResellerBusinessName(query, userId) {
    try {
        const rows = await query(
            `SELECT business_name FROM users WHERE id = $1 LIMIT 1`,
            [userId],
        );
        return String(rows[0]?.business_name || '').trim();
    } catch {
        return '';
    }
}

function mapBill(row, options = {}) {
    const forClient = options.forClient !== false;
    if (!row) return row;
    let lines = row.lines_json;
    if (typeof lines === 'string') {
        try {
            lines = JSON.parse(lines);
        } catch {
            lines = [];
        }
    }
    if (!Array.isArray(lines)) lines = [];
    if (String(row.bill_type || '').toLowerCase() === 'order') {
        lines = normalizeOrderLines(lines);
    }
    let orderMedia = null;
    if (row.order_media_json != null) {
        orderMedia = parseOrderMedia(row.order_media_json);
    }
    let session = row.session_json;
    if (typeof session === 'string') {
        try {
            session = JSON.parse(session);
        } catch {
            session = null;
        }
    }
    let compliance = row.compliance_json;
    if (typeof compliance === 'string') {
        try {
            compliance = JSON.parse(compliance);
        } catch {
            compliance = null;
        }
    }
    let bill = {
        id: row.id,
        bill_number: row.bill_number,
        bill_type: row.bill_type,
        customer_id: row.customer_id,
        customer_name: row.customer_name,
        total_inr: row.total_inr != null ? Number(row.total_inr) : 0,
        gst_enabled: row.gst_enabled === false ? false : true,
        status: row.status,
        lines,
        order_media: orderMedia,
        notes: row.notes,
        bill_date: normDateIso(row.bill_date) || row.bill_date,
        session: session && typeof session === 'object' ? session : null,
        compliance: compliance && typeof compliance === 'object' ? compliance : null,
        created_by_user_id: row.created_by_user_id != null ? Number(row.created_by_user_id) : null,
        created_by_operator_id:
            row.created_by_operator_id != null ? Number(row.created_by_operator_id) : null,
        created_by_name: row.created_by_name || null,
        created_at: row.created_at,
        updated_at: row.updated_at,
    };
    if (forClient) bill = redactEstimateSessionForClient(bill);
    return bill;
}

/** Hide GST vs lane billing linkage on estimate records (API + UI parity). */
function redactEstimateSessionForClient(bill) {
    if (!bill || String(bill.bill_type || '').toLowerCase() !== 'estimate') return bill;
    if (!bill.session || typeof bill.session !== 'object') return bill;
    const session = { ...bill.session };
    delete session.billedSaleBillId;
    delete session.billedSaleBillNumber;
    delete session.billedShadowBillId;
    delete session.billedShadowBillNumber;
    delete session.billedViaLedger;
    return { ...bill, session };
}

function billSessionObj(bill) {
    return bill && bill.session && typeof bill.session === 'object' ? bill.session : {};
}

async function markSourceBillsRateAdjusted(query, userId, sessionObj, adjustmentBillId) {
    const ids = [];
    if (sessionObj && Array.isArray(sessionObj.sourceBillIds)) {
        for (const raw of sessionObj.sourceBillIds) {
            const n = parseInt(String(raw), 10);
            if (Number.isFinite(n) && n > 0) ids.push(n);
        }
    }
    if (!ids.length) return;
    const patch = JSON.stringify({
        rateDifferenceAdjusted: true,
        partialReturnAdjustment: true,
        lastRateAdjustmentBillId: adjustmentBillId,
        lastRateAdjustmentAt: new Date().toISOString(),
    });
    await query(
        `UPDATE reseller_erp_bills
         SET session_json = COALESCE(session_json, '{}'::jsonb) || $3::jsonb
         WHERE reseller_user_id = $1 AND id = ANY($2::int[])`,
        [userId, [...new Set(ids)], patch],
    );
}

async function reverseSalesReturnStock(query, userId, bill) {
    const session = billSessionObj(bill);
    const sourceIds = [];
    if (Array.isArray(session.sourceBillIds)) {
        for (const raw of session.sourceBillIds) {
            const n = Number(raw);
            if (Number.isFinite(n) && n > 0) sourceIds.push(n);
        }
    }
    for (const line of bill.lines || []) {
        const n = Number(line.source_bill_id);
        if (Number.isFinite(n) && n > 0) sourceIds.push(n);
    }
    let saleExists = false;
    if (sourceIds.length) {
        const rows = await query(
            `SELECT id FROM reseller_erp_bills
             WHERE reseller_user_id = $1 AND bill_type = 'sale' AND id = ANY($2::int[])
             LIMIT 1`,
            [userId, [...new Set(sourceIds)]],
        );
        saleExists = rows.length > 0;
    }
    if (saleExists) {
        await markReturnedPiecesSoldAgain(query, userId, bill.lines);
    } else {
        await restorePiecesInStock(query, userId, bill.lines);
    }
}

async function findLinkedNoteBills(query, userId, bill) {
    const session = billSessionObj(bill);
    const sourceReturnId = Number(session.sourceReturnId) || null;
    const params = [userId, bill.id];
    let sql = `SELECT * FROM reseller_erp_bills
               WHERE reseller_user_id = $1 AND id <> $2 AND (
                    (
                        session_json->>'sourceReturnId' IS NOT NULL
                        AND NULLIF(session_json->>'sourceReturnId', '') ~ '^[0-9]+$'
                        AND (session_json->>'sourceReturnId')::int = $2
                    )`;
    if (bill.bill_number) {
        params.push(String(bill.bill_number).trim());
        sql += ` OR UPPER(TRIM(COALESCE(session_json->>'sourceReturnNumber', ''))) = UPPER(TRIM($${params.length}))`;
    }
    if (sourceReturnId) {
        params.push(sourceReturnId);
        sql += ` OR id = $${params.length}`;
    }
    sql += ')';
    const rows = await query(sql, params);
    return rows.map(mapBill);
}

async function deleteErpBillCascade(query, userId, existingBill) {
    const linked = await findLinkedNoteBills(query, userId, existingBill);
    const all = [existingBill, ...linked];
    const seen = new Set();
    const ids = [];
    for (const b of all) {
        if (!b || seen.has(b.id)) continue;
        seen.add(b.id);
        ids.push(b.id);
        const t = String(b.bill_type || '').toLowerCase();
        const st = String(b.status || '').toLowerCase();
        try {
            if (t === 'sales_return') {
                await reverseSalesReturnStock(query, userId, b);
            } else if (
                (t === 'sale' &&
                    ['completed', 'paid', 'final', 'issued', 'billed'].includes(st)) ||
                t === 'approval'
            ) {
                await restorePiecesInStock(query, userId, b.lines);
            }
        } catch (re) {
            console.warn('erp bill delete stock reverse:', re.message);
        }
    }
    if (!ids.length) return 0;
    const numbers = all.map((b) => String(b.bill_number || '').trim()).filter(Boolean);
    try {
        await deleteLedgerEntriesForOfficialBills(query, userId, ids, numbers);
    } catch (le) {
        console.warn('erp bill delete ledger:', le.message);
    }
    const rows = await query(
        `DELETE FROM reseller_erp_bills
         WHERE reseller_user_id = $1 AND id = ANY($2::int[])
         RETURNING id`,
        [userId, ids],
    );
    try {
        await recomputeRunningTagBalances(query, userId);
    } catch (rt) {
        console.warn('erp running tags after bill delete:', rt.message);
    }
    return rows.length;
}

function mapStock(row) {
    if (!row) return row;
    return {
        id: row.id,
        product_barcode: row.product_barcode,
        product_sku: row.product_sku,
        product_name: row.product_name,
        reorder_level: Number(row.reorder_level) || 0,
        current_qty: Number(row.current_qty) || 0,
        notes: row.notes,
        updated_at: row.updated_at,
        below_rol: Number(row.current_qty) <= Number(row.reorder_level),
    };
}

function registerResellerErpRoutes(app, deps) {
    const { query, pool, checkAuth, requireJson } = deps;
    const getPublicApiBaseUrl =
        deps.getPublicApiBaseUrl ||
        (() => process.env.PUBLIC_API_BASE_URL || process.env.BASE_URL || '');
    const uploadsRoot = deps.uploadsRoot || path.join(__dirname, '..', 'public', 'uploads');
    const erpTierGate = requireResellerErp(query);
    const erpGate = erpGateWithOperator(erpTierGate);

    ensureResellerErpSchema(pool).catch((e) => console.warn('reseller erp schema:', e.message));

    registerOperatorRoutes(app, { query, pool, checkAuth, requireJson, erpGate, requireResellerErp });
    registerShadowRoutes(app, { query, pool, checkAuth, requireJson, erpGate });

    registerStockPieceRoutes(app, { query, pool, checkAuth, requireJson, erpGate });
    registerDesignMasterRoutes(app, { query, pool, checkAuth, requireJson, erpGate });
    registerRolRoutes(app, { query, pool, checkAuth, requireJson, erpGate });
    registerPoshRfidInboundRoutes(app, { query });
    registerFloorRoutes(app, { query, pool, checkAuth, requireJson, erpGate });
    registerStockCheckRoutes(app, { query, checkAuth, erpGate });
    registerTagOpsRoutes(app, { query, pool, checkAuth, requireJson, erpGate });
    const { registerTagEditingRoutes } = require('./resellerErpTagEditing');
    registerTagEditingRoutes(app, { query, checkAuth, requireJson, erpGate });

    registerResellerErpLedgerRoutes(app, { query, pool, checkAuth, requireJson, erpGate });
    registerResellerErpLedgerCategoryRoutes(app, { query, pool, checkAuth, requireJson, erpGate });
    registerResellerErpCounterReportRoutes(app, { query, pool, checkAuth, requireJson, erpGate });
    registerResellerErpSlabSettingsRoutes(app, { query, pool, checkAuth, requireJson, erpGate });
    registerResellerErpPurchaseVoucherRoutes(app, { query, pool, checkAuth, requireJson, erpGate });
    registerResellerErpProfitRoutes(app, { query, pool, checkAuth, requireJson, erpGate });
    registerResellerErpRunningTagRoutes(app, { query, pool, checkAuth, requireJson, erpGate });
    registerResellerErpBackupRoutes(app, { query, checkAuth, erpGate });
    registerResellerErpOfflineRoutes(app, { query, checkAuth, requireJson, erpGate });
    registerResellerErpCustomerRoutingRoutes(app, { query, pool, checkAuth, requireJson, erpGate });
    registerResellerErpCrmRoutes(app, { query, pool, checkAuth, requireJson, erpGate, getPublicApiBaseUrl });
    registerResellerErpMetalRoutingRoutes(app, { query, pool, checkAuth, requireJson, erpGate });
    registerWhatsAppWebhookRoutes(app, { getPublicApiBaseUrl });
    registerResellerWhatsAppRoutes(app, { query, checkAuth, erpGate, getPublicApiBaseUrl });
    registerKarigarRoutes(app, {
        query,
        pool,
        checkAuth,
        requireJson,
        erpGate,
        getPublicApiBaseUrl,
        uploadsRoot,
    });
    registerEstimateNarrationRoutes(app, { query, pool, checkAuth, requireJson, erpGate });
    registerNoteNarrationRoutes(app, { query, pool, checkAuth, requireJson, erpGate });
    registerApprovalIssueRoutes(app, { query, pool, checkAuth, requireJson, erpGate, nextBillNumber, mapBill });
    registerMetalIssueRoutes(app, { query, pool, checkAuth, requireJson, erpGate });

    app.get('/api/reseller/erp/status', checkAuth, async (req, res) => {
        try {
            await ensureResellerErpSchema(pool);
            const enabled = await resellerErpEnabled(query, req.user.id);
            if (!enabled) {
                return res.json({ enabled: false, summary: null });
            }
            const today = new Date();
            const fromDefault = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 2);
            const fromIso = `${fromDefault.getFullYear()}-${String(fromDefault.getMonth() + 1).padStart(2, '0')}-${String(fromDefault.getDate()).padStart(2, '0')}`;
            const [cust, bills, stock, below, pieces] = await Promise.all([
                query(
                    `SELECT COUNT(*)::int AS n FROM reseller_erp_customers WHERE reseller_user_id = $1`,
                    [req.user.id],
                ),
                query(
                    `SELECT COUNT(*) FILTER (
                            WHERE bill_type IN ('sale', 'estimate')
                              AND LOWER(COALESCE(status, 'draft')) <> 'cancelled'
                              AND bill_date >= $2::date
                        )::int AS n,
                        COALESCE(SUM(total_inr) FILTER (
                            WHERE bill_type = 'sale'
                              AND LOWER(COALESCE(status, 'draft')) IN ('completed', 'paid', 'final')
                              AND bill_date >= $2::date
                        ), 0)::float AS total
                     FROM reseller_erp_bills WHERE reseller_user_id = $1`,
                    [req.user.id, fromIso],
                ),
                query(
                    `SELECT COUNT(*)::int AS n FROM reseller_erp_stock_alerts WHERE reseller_user_id = $1`,
                    [req.user.id],
                ),
                query(
                    `SELECT COUNT(*)::int AS n FROM reseller_erp_stock_alerts
                     WHERE reseller_user_id = $1 AND current_qty <= reorder_level`,
                    [req.user.id],
                ),
                query(
                    `SELECT COUNT(*)::int AS n FROM reseller_erp_stock_pieces
                     WHERE reseller_user_id = $1 AND status = 'in_stock'`,
                    [req.user.id],
                ),
            ]);
            res.json({
                enabled: true,
                summary: {
                    customers: cust[0]?.n ?? 0,
                    bills: bills[0]?.n ?? 0,
                    billTotalInr: bills[0]?.total ?? 0,
                    stockItems: pieces[0]?.n ?? stock[0]?.n ?? 0,
                    belowRol: below[0]?.n ?? 0,
                },
            });
        } catch (e) {
            console.error('erp status:', e);
            res.status(500).json({ error: e.message || 'Failed to load ERP status' });
        }
    });

    // ——— Customers ———
    app.get('/api/reseller/erp/customers', checkAuth, erpGate, async (req, res) => {
        try {
            await ensureCashBookCustomers(query, req.user.id);
            const q = String(req.query.q || '').trim();
            const jainavList = req.session?.shadowUnlocked === true;
            const limitCap = jainavList ? 5000 : 500;
            const limitRaw = parseInt(String(req.query.limit || '500'), 10);
            const limit = Number.isFinite(limitRaw)
                ? Math.min(limitCap, Math.max(1, limitRaw))
                : Math.min(500, limitCap);
            const sortByName = String(req.query.sort || '').toLowerCase() === 'name';
            const laneBooks = String(req.query.lane_books || '') === '1' && jainavList;
            const cashBookSearch = String(req.query.cash_book || '') === '1';
            const idRaw = parseInt(String(req.query.id || ''), 10);
            const customerId = Number.isFinite(idRaw) && idRaw > 0 ? idRaw : null;
            const params = [req.user.id];
            let sql = `SELECT * FROM reseller_erp_customers WHERE reseller_user_id = $1`;
            if (!laneBooks) {
                sql += sqlExcludeInternalErpCustomers('name', 'notes', {
                    allowCashBook: cashBookSearch,
                });
            }
            if (customerId) {
                params.push(customerId);
                sql += ` AND id = $${params.length}`;
            }
            if (q) {
                params.push(q);
                const exactIdx = params.length;
                params.push(`%${q}%`);
                const likeIdx = params.length;
                const digitsOnly = q.replace(/\D/g, '');
                if (digitsOnly.length >= 4) {
                    params.push(`%${digitsOnly}%`);
                    const mobileLikeIdx = params.length;
                    sql += ` AND (
                    name ILIKE $${likeIdx} OR COALESCE(mobile,'') ILIKE $${likeIdx}
                    OR COALESCE(email,'') ILIKE $${likeIdx} OR COALESCE(gstin,'') ILIKE $${likeIdx}
                    OR COALESCE(pan,'') ILIKE $${likeIdx}
                    OR COALESCE(address,'') ILIKE $${likeIdx}
                    OR COALESCE(notes,'') ILIKE $${likeIdx}
                    OR COALESCE(state,'') ILIKE $${likeIdx}
                    OR regexp_replace(COALESCE(mobile,''), '[^0-9]', '', 'g') LIKE $${mobileLikeIdx}
                )`;
                } else {
                    sql += ` AND (
                    name ILIKE $${likeIdx} OR COALESCE(mobile,'') ILIKE $${likeIdx}
                    OR COALESCE(email,'') ILIKE $${likeIdx} OR COALESCE(gstin,'') ILIKE $${likeIdx}
                    OR COALESCE(pan,'') ILIKE $${likeIdx}
                    OR COALESCE(address,'') ILIKE $${likeIdx}
                    OR COALESCE(notes,'') ILIKE $${likeIdx}
                    OR COALESCE(state,'') ILIKE $${likeIdx}
                )`;
                }
                sql += ` ORDER BY
                    CASE
                        WHEN lower(trim(name)) = lower(trim($${exactIdx})) THEN 0
                        WHEN regexp_replace(lower(name), '[\\s._-]+', '', 'g')
                            = regexp_replace(lower($${exactIdx}), '[\\s._-]+', '', 'g') THEN 1
                        WHEN lower(name) LIKE lower($${exactIdx}) || '%' THEN 2
                        ELSE 3
                    END,
                    updated_at DESC, id DESC LIMIT ${limit}`;
            } else if (sortByName) {
                sql += ` ORDER BY name ASC, id ASC LIMIT ${limit}`;
            } else {
                sql += ` ORDER BY updated_at DESC, id DESC LIMIT ${limit}`;
            }
            const rows = await query(sql, params);
            res.json({ customers: rows.map(mapCustomer) });
        } catch (e) {
            console.error('erp customers list:', e);
            res.status(500).json({ error: e.message || 'Failed to list customers' });
        }
    });

    app.post('/api/reseller/erp/gstin-lookup', checkAuth, erpGate, requireJson, async (req, res) => {
        try {
            const result = await lookupGstinFromGstzen(query, req.user.id, req.body.gstin);
            if (!result.ok) {
                return res.status(result.error?.includes('does not exist') ? 404 : 400).json({
                    error: result.error || 'GST lookup failed',
                });
            }
            res.json({ success: true, details: result });
        } catch (e) {
            console.error('erp gstin lookup:', e);
            res.status(500).json({ error: e.message || 'GST lookup failed' });
        }
    });

    app.post('/api/reseller/erp/customers', checkAuth, erpGate, requireJson, async (req, res) => {
        try {
            const name = normalizeCustomerCapsField(trimStr(req.body.name, 255), 255);
            if (!name) return res.status(400).json({ error: 'Customer name is required' });
            const shipping = parseCustomerShippingFields(req.body);
            const billingAddress = normalizeCustomerAddressCaps(resolveAddressFromBody(req.body));
            const slabSettings = await loadSlabSettings(query, req.user.id);
            const rows = await query(
                `INSERT INTO reseller_erp_customers (
                    reseller_user_id, name, mobile, email, gstin, pan, address, state,
                    birthdate, anniversary_date, notes, rate_slab,
                    has_shipping_address, shipping_address
                 ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
                 RETURNING *`,
                [
                    req.user.id,
                    name,
                    trimStr(req.body.mobile, 32),
                    trimStr(req.body.email, 255),
                    normalizeGstin(req.body.gstin),
                    normalizePan(req.body.pan),
                    billingAddress,
                    normalizeCustomerCapsField(trimStr(req.body.state, 64), 64),
                    parseDateOrNull(req.body.birthdate),
                    parseDateOrNull(req.body.anniversary_date),
                    trimStr(req.body.notes, 2000),
                    resolveCustomerRateSlab(req.body.rate_slab || req.body.slab, slabSettings),
                    shipping.has_shipping_address,
                    normalizeCustomerAddressCaps(shipping.shipping_address),
                ],
            );
            res.json({ success: true, customer: mapCustomer(rows[0]) });
        } catch (e) {
            console.error('erp customer create:', e);
            res.status(500).json({ error: e.message || 'Failed to create customer' });
        }
    });

    app.post('/api/reseller/erp/customers/resolve', checkAuth, erpGate, requireJson, async (req, res) => {
        try {
            const resolved = await resolveOrCreateErpCustomer(query, req.user.id, req.body);
            if (!resolved) {
                return res.status(400).json({
                    error: 'Customer name and a valid 10-digit mobile are required to save a new customer.',
                });
            }
            res.json({
                success: true,
                customer: mapCustomer(resolved.customer),
                created: resolved.created,
                matched: resolved.matched,
            });
        } catch (e) {
            console.error('erp customer resolve:', e);
            res.status(500).json({ error: e.message || 'Failed to resolve customer' });
        }
    });

    app.put('/api/reseller/erp/customers/:id', checkAuth, erpGate, requireJson, async (req, res) => {
        try {
            const id = parseInt(String(req.params.id), 10);
            if (!Number.isFinite(id) || id <= 0) {
                return res.status(400).json({ error: 'Invalid customer id' });
            }
            const name = normalizeCustomerCapsField(trimStr(req.body.name, 255), 255);
            if (!name) return res.status(400).json({ error: 'Customer name is required' });
            const shipping = parseCustomerShippingFields(req.body);
            const billingAddress = normalizeCustomerAddressCaps(resolveAddressFromBody(req.body));
            const slabSettings = await loadSlabSettings(query, req.user.id);
            const rows = await query(
                `UPDATE reseller_erp_customers SET
                    name = $1, mobile = $2, email = $3, gstin = $4, pan = $5, address = $6, state = $7,
                    birthdate = $8, anniversary_date = $9, notes = $10, rate_slab = $11,
                    has_shipping_address = $12, shipping_address = $13, updated_at = NOW()
                 WHERE id = $14 AND reseller_user_id = $15
                 RETURNING *`,
                [
                    name,
                    trimStr(req.body.mobile, 32),
                    trimStr(req.body.email, 255),
                    normalizeGstin(req.body.gstin),
                    normalizePan(req.body.pan),
                    billingAddress,
                    normalizeCustomerCapsField(trimStr(req.body.state, 64), 64),
                    parseDateOrNull(req.body.birthdate),
                    parseDateOrNull(req.body.anniversary_date),
                    trimStr(req.body.notes, 2000),
                    resolveCustomerRateSlab(req.body.rate_slab || req.body.slab, slabSettings),
                    shipping.has_shipping_address,
                    normalizeCustomerAddressCaps(shipping.shipping_address),
                    id,
                    req.user.id,
                ],
            );
            if (!rows.length) return res.status(404).json({ error: 'Customer not found' });
            res.json({ success: true, customer: mapCustomer(rows[0]) });
        } catch (e) {
            console.error('erp customer update:', e);
            res.status(500).json({ error: e.message || 'Failed to update customer' });
        }
    });

    app.delete('/api/reseller/erp/customers/:id', checkAuth, erpGate, async (req, res) => {
        try {
            const id = parseInt(String(req.params.id), 10);
            const rows = await query(
                `DELETE FROM reseller_erp_customers WHERE id = $1 AND reseller_user_id = $2 RETURNING id`,
                [id, req.user.id],
            );
            if (!rows.length) return res.status(404).json({ error: 'Customer not found' });
            res.json({ success: true });
        } catch (e) {
            console.error('erp customer delete:', e);
            res.status(500).json({ error: e.message || 'Failed to delete customer' });
        }
    });

    app.post(
        '/api/reseller/erp/customers/bulk-delete',
        checkAuth,
        erpGate,
        requireJson,
        requireJainavUnlockedAdmin(),
        async (req, res) => {
            try {
                const rawIds = Array.isArray(req.body.ids) ? req.body.ids : [];
                const ids = [...new Set(rawIds.map((x) => parseInt(String(x), 10)).filter((n) => n > 0))];
                if (!ids.length) {
                    return res.status(400).json({ error: 'Select at least one customer to delete.' });
                }
                const found = await query(
                    `SELECT id, name, notes FROM reseller_erp_customers
                     WHERE reseller_user_id = $1 AND id = ANY($2::int[])`,
                    [req.user.id, ids],
                );
                const deletable = found.filter((r) => !isInternalErpCustomerRow(r));
                const blocked = found.filter((r) => isInternalErpCustomerRow(r)).map((r) => r.name);
                if (!deletable.length) {
                    return res.status(400).json({
                        error: blocked.length
                            ? 'System customers (Cash, Jainav-2) cannot be deleted.'
                            : 'No matching customers found.',
                        blocked,
                    });
                }
                const delIds = deletable.map((r) => r.id);
                await query(
                    `DELETE FROM reseller_erp_customers WHERE reseller_user_id = $1 AND id = ANY($2::int[])`,
                    [req.user.id, delIds],
                );
                res.json({
                    success: true,
                    deleted: delIds.length,
                    skipped: ids.length - delIds.length,
                    blocked,
                });
            } catch (e) {
                console.error('erp customers bulk-delete:', e);
                res.status(500).json({ error: e.message || 'Failed to delete customers' });
            }
        },
    );

    app.get('/api/reseller/erp/customers/export', checkAuth, erpGate, async (req, res) => {
        try {
            const rows = await query(
                `SELECT name, mobile, email, gstin, pan, address, birthdate, anniversary_date, notes, rate_slab
                 FROM reseller_erp_customers WHERE reseller_user_id = $1
                 ${sqlExcludeInternalErpCustomers('name', 'notes')}
                 ORDER BY name ASC LIMIT 5000`,
                [req.user.id],
            );
            res.json({ customers: rows });
        } catch (e) {
            console.error('erp customers export:', e);
            res.status(500).json({ error: e.message || 'Export failed' });
        }
    });

    app.post('/api/reseller/erp/customers/bulk', checkAuth, erpGate, requireJson, async (req, res) => {
        try {
            const rawRows = Array.isArray(req.body.rows) ? req.body.rows : [];
            if (!rawRows.length) return res.status(400).json({ error: 'rows required' });
            if (rawRows.length > 5000) return res.status(400).json({ error: 'Max 5000 rows' });

            const slabSettings = await loadSlabSettings(query, req.user.id);
            let inserted = 0;
            let updated = 0;
            let skipped = 0;
            const insertedIds = [];
            for (const row of rawRows) {
                const name = normalizeCustomerCapsField(trimStr(row.name || row.Name, 255), 255);
                if (!name) {
                    skipped++;
                    continue;
                }
                const slab = resolveCustomerRateSlab(
                    row.rate_slab || row.slab || row.Slab || row.SLAB,
                    slabSettings,
                );
                const payload = {
                    mobile: trimStr(row.mobile || row.Mobile, 32),
                    email: trimStr(row.email || row.Email, 255),
                    gstin: normalizeGstin(row.gstin || row.GSTIN),
                    pan: normalizePan(row.pan || row.PAN),
                    address: normalizeCustomerAddressCaps(trimStr(row.address || row.Address, 2000)),
                    birthdate: parseDateOrNull(row.birthdate || row.Birthday),
                    anniversary_date: parseDateOrNull(row.anniversary_date || row.Anniversary),
                    notes: trimStr(row.notes || row.Notes, 2000),
                    rate_slab: slab,
                };
                const resolved = await resolveCustomerForBulkUpsert(query, req.user.id, row);
                if (resolved.action === 'update' && resolved.existing?.id) {
                    await query(
                        `UPDATE reseller_erp_customers SET
                            name = $1, mobile = COALESCE(NULLIF($2,''), mobile),
                            email = COALESCE(NULLIF($3,''), email),
                            gstin = COALESCE(NULLIF($4,''), gstin),
                            pan = COALESCE(NULLIF($5,''), pan),
                            address = COALESCE(NULLIF($6,''), address),
                            birthdate = COALESCE($7, birthdate),
                            anniversary_date = COALESCE($8, anniversary_date),
                            notes = COALESCE(NULLIF($9,''), notes),
                            rate_slab = $10,
                            updated_at = NOW()
                         WHERE id = $11 AND reseller_user_id = $12`,
                        [
                            name,
                            payload.mobile,
                            payload.email,
                            payload.gstin,
                            payload.pan,
                            payload.address,
                            payload.birthdate,
                            payload.anniversary_date,
                            payload.notes,
                            payload.rate_slab,
                            resolved.existing.id,
                            req.user.id,
                        ],
                    );
                    updated++;
                    continue;
                }
                if (resolved.action === 'skip') {
                    skipped++;
                    continue;
                }
                const ins = await query(
                    `INSERT INTO reseller_erp_customers (
                        reseller_user_id, name, mobile, email, gstin, pan, address,
                        birthdate, anniversary_date, notes, rate_slab
                     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
                     RETURNING id`,
                    [
                        req.user.id,
                        name,
                        payload.mobile,
                        payload.email,
                        payload.gstin,
                        payload.pan,
                        payload.address,
                        payload.birthdate,
                        payload.anniversary_date,
                        payload.notes,
                        payload.rate_slab,
                    ],
                );
                if (ins[0]?.id) insertedIds.push(ins[0].id);
                inserted++;
            }
            if (insertedIds.length) {
                await patchResellerErpSettings(query, req.user.id, {
                    lastCustomerBulkImport: {
                        at: new Date().toISOString(),
                        ids: insertedIds,
                        count: insertedIds.length,
                    },
                });
            }
            res.json({ success: true, inserted, updated, skipped, trackedIds: insertedIds.length });
        } catch (e) {
            console.error('erp customers bulk:', e);
            res.status(500).json({ error: e.message || 'Bulk upload failed' });
        }
    });

    app.post('/api/reseller/erp/customers/bulk-undo', checkAuth, erpGate, requireJson, async (req, res) => {
        try {
            const confirm = String(req.body?.confirm || '').trim();
            if (confirm !== 'UNDO BULK') {
                return res.status(400).json({ error: 'Type confirm: UNDO BULK' });
            }
            const settings = await loadResellerErpSettingsRow(query, req.user.id);
            const batch = settings.lastCustomerBulkImport;
            const ids = Array.isArray(batch?.ids)
                ? batch.ids.map((id) => parseInt(String(id), 10)).filter((id) => Number.isFinite(id) && id > 0)
                : [];

            let deletedRows = [];
            if (ids.length) {
                deletedRows = await query(
                    `DELETE FROM reseller_erp_customers
                     WHERE reseller_user_id = $1 AND id = ANY($2::int[])
                     AND regexp_replace(lower(trim(name)), '[\\s._-]+', '', 'g') <> 'jainav2'
                     RETURNING id`,
                    [req.user.id, ids],
                );
            }
            if (!deletedRows.length && req.body.fallbackRecentImport === true) {
                deletedRows = await query(
                    `DELETE FROM reseller_erp_customers
                     WHERE reseller_user_id = $1
                     AND created_at >= NOW() - INTERVAL '72 hours'
                     AND regexp_replace(lower(trim(name)), '[\\s._-]+', '', 'g') <> 'jainav2'
                     RETURNING id`,
                    [req.user.id],
                );
            }
            if (!deletedRows.length) {
                return res.status(400).json({
                    error: 'No customers found to remove. Re-upload Excel to track imports, or try again within 72 hours of import.',
                });
            }

            await patchResellerErpSettings(query, req.user.id, { lastCustomerBulkImport: null });
            res.json({ success: true, deleted: deletedRows.length });
        } catch (e) {
            console.error('erp customers bulk-undo:', e);
            res.status(500).json({ error: e.message || 'Bulk undo failed' });
        }
    });

    // ——— Bills ———
    app.get('/api/reseller/erp/bills', checkAuth, erpGate, async (req, res) => {
        try {
            const billType = trimStrLower(req.query.bill_type, 32);
            const billTypes = String(req.query.bill_types || '')
                .split(',')
                .map((s) => trimStrLower(s, 32))
                .filter(Boolean)
                .slice(0, 8);
            const wantsApproval = billType === 'approval' || billTypes.includes('approval');
            if (wantsApproval && denyUnlessApprovalModule(req, res)) return;
            const status = trimStrLower(req.query.status, 32);
            const q = trimStr(req.query.q, 200);
            const customerIdRaw = parseInt(String(req.query.customer_id || ''), 10);
            const customerId = Number.isFinite(customerIdRaw) && customerIdRaw > 0 ? customerIdRaw : null;
            const onDate = parseDateOrNull(req.query.on);
            const from = parseDateOrNull(req.query.from);
            const to = parseDateOrNull(req.query.to);
            const hasExplicitRange = !!(onDate || from || to || q || customerId);
            const params = [req.user.id];
            let sql = `SELECT * FROM reseller_erp_bills WHERE reseller_user_id = $1`;
            if (billTypes.length > 1) {
                params.push(billTypes);
                sql += ` AND bill_type = ANY($${params.length}::text[])`;
            } else if (billTypes.length === 1 || billType) {
                params.push(billTypes[0] || billType);
                sql += ` AND bill_type = $${params.length}`;
            } else {
                sql += ` AND bill_type <> 'approval' AND bill_type <> 'metal_issue'`;
            }
            if (customerId) {
                params.push(customerId);
                sql += ` AND customer_id = $${params.length}`;
            }
            if (status) {
                const st = status.toLowerCase();
                if (st === 'rate_unfix') {
                    sql += ` AND (
                        LOWER(COALESCE(status, 'draft')) = 'rate_unfix'
                        OR (
                            LOWER(COALESCE(status, 'draft')) = 'draft'
                            AND COALESCE(session_json->>'ratesUnfixed', 'false') = 'true'
                        )
                    )`;
                } else if (st === 'advance_paid') {
                    sql += ` AND (
                        LOWER(COALESCE(status, 'draft')) = 'advance_paid'
                        OR (
                            LOWER(COALESCE(status, 'draft')) NOT IN ('cancelled', 'rate_unfix')
                            AND COALESCE((session_json->>'advancePaidInr')::numeric, 0) > 0
                        )
                    )`;
                } else if (st === 'draft') {
                    sql += ` AND LOWER(COALESCE(status, 'draft')) = 'draft'
                        AND COALESCE(session_json->>'ratesUnfixed', 'false') != 'true'
                        AND COALESCE((session_json->>'advancePaidInr')::numeric, 0) <= 0`;
                } else if (st === 'billed') {
                    sql += ` AND LOWER(COALESCE(status, 'draft')) = 'billed'`;
                } else if (st === 'unbilled') {
                    sql += ` AND LOWER(COALESCE(status, 'draft')) != 'billed'`;
                } else {
                    params.push(st);
                    sql += ` AND LOWER(status) = $${params.length}`;
                }
            }
            if (onDate) {
                params.push(onDate);
                sql += ` AND bill_date = $${params.length}::date`;
            } else if (!hasExplicitRange) {
                const today = new Date();
                const fromDefault = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 2);
                const fromIso = `${fromDefault.getFullYear()}-${String(fromDefault.getMonth() + 1).padStart(2, '0')}-${String(fromDefault.getDate()).padStart(2, '0')}`;
                params.push(fromIso);
                sql += ` AND bill_date >= $${params.length}::date`;
            } else {
                if (from) {
                    params.push(from);
                    sql += ` AND bill_date >= $${params.length}::date`;
                }
                if (to) {
                    params.push(to);
                    sql += ` AND bill_date <= $${params.length}::date`;
                }
            }
            if (q) {
                params.push(`%${q}%`);
                const idx = params.length;
                let searchSql = ` AND (bill_number ILIKE $${idx} OR customer_name ILIKE $${idx} OR COALESCE(session_json->>'mobile', '') ILIKE $${idx}`;
                const qDigits = q.replace(/\D/g, '');
                if (qDigits.length >= 4) {
                    params.push(`%${qDigits}%`);
                    searchSql += ` OR regexp_replace(COALESCE(session_json->>'mobile', ''), '[^0-9]', '', 'g') LIKE $${params.length}`;
                }
                searchSql += ')';
                sql += searchSql;
            }
            const shadowUnlocked = req.session?.shadowUnlocked === true;
            const wantsEstimates =
                billType === 'estimate' || billTypes.includes('estimate');
            if (!shadowUnlocked) {
                sql += sqlExcludeEstimatesHiddenFromOfficialBooks();
                if (wantsEstimates) {
                    try {
                        await purgeAllLedgerLinkedEstimates(query, req.user.id);
                    } catch (purgeErr) {
                        console.warn('erp purge lane-linked estimates:', purgeErr.message);
                    }
                }
            }
            if (
                billType === 'estimate' ||
                billType === 'sale' ||
                billType === 'sales_return' ||
                billType === 'debit' ||
                billType === 'credit' ||
                billTypes.some((t) => ['estimate', 'sale', 'sales_return', 'debit', 'credit'].includes(t))
            ) {
                sql += ` ORDER BY CAST(NULLIF(regexp_replace(bill_number, '\\D', '', 'g'), '') AS INTEGER) DESC NULLS LAST, id DESC`;
            } else {
                sql += ` ORDER BY created_at DESC, id DESC`;
            }
            sql += ' LIMIT 500';
            const rows = await query(sql, params);
            res.json({ bills: rows.map(mapBill) });
        } catch (e) {
            console.error('erp bills list:', e);
            res.status(500).json({ error: e.message || 'Failed to list bills' });
        }
    });

    app.get('/api/reseller/erp/bills/next-number', checkAuth, erpGate, async (req, res) => {
        try {
            const billType = trimStrLower(req.query.bill_type, 32) || 'sale';
            let billNumber = '';
            let manualSuggestion = null;
            try {
                billNumber = await nextBillNumber(query, req.user.id, billType);
            } catch (inner) {
                console.error('erp next bill number (auto):', inner);
                billNumber = billType === 'sale'
                    ? 'SCB001'
                    : billType === 'approval'
                      ? 'GAI001'
                    : isSsrNumberedType(billType)
                      ? 'SSR001'
                      : `${billTypePrefix(billType)}-${billType === 'estimate' ? '001' : '0001'}`;
            }
            try {
                manualSuggestion = await suggestManualBillNumber(
                    query,
                    req.user.id,
                    trimStr(req.query.manual_prefix, 16),
                );
            } catch (inner) {
                console.error('erp next bill number (manual suggest):', inner);
            }
            res.json({
                bill_type: billType,
                bill_number: billNumber,
                manual_suggestion: manualSuggestion,
            });
        } catch (e) {
            console.error('erp next bill number:', e);
            res.status(500).json({ error: e.message || 'Failed to suggest bill number' });
        }
    });

    app.get('/api/reseller/erp/bills/:id', checkAuth, erpGate, async (req, res) => {
        try {
            const id = parseInt(String(req.params.id), 10);
            if (!Number.isFinite(id)) return res.status(400).json({ error: 'Invalid id' });
            const rows = await query(
                `SELECT * FROM reseller_erp_bills WHERE id = $1 AND reseller_user_id = $2 LIMIT 1`,
                [id, req.user.id],
            );
            if (!rows.length) return res.status(404).json({ error: 'Bill not found' });
            if (
                req.session?.shadowUnlocked !== true &&
                isEstimateHiddenFromOfficialBooks(rows[0])
            ) {
                return res.status(404).json({ error: 'Bill not found' });
            }
            if (String(rows[0].bill_type || '').toLowerCase() === 'approval') {
                if (denyUnlessApprovalModule(req, res)) return;
            }
            let bill = mapBill(rows[0]);
            bill = await enrichMetalIssueBillForClient(query, req.user.id, bill);
            res.json({ bill });
        } catch (e) {
            console.error('erp bill get:', e);
            res.status(500).json({ error: e.message || 'Failed to load bill' });
        }
    });

    app.post('/api/reseller/erp/bills', checkAuth, erpGate, requireJson, async (req, res) => {
        try {
            const billType = String(req.body.bill_type || 'sale').trim().toLowerCase();
            const allowed = [
                'sale',
                'credit',
                'debit',
                'sales_return',
                'estimate',
                'order',
                'job_work_issue',
                'job_work_receipt',
                'mfg_issue',
                'mfg_receipt',
            ];
            if (!allowed.includes(billType)) {
                return res.status(400).json({ error: 'Invalid bill type' });
            }
            const linesRaw = normalizeErpBillLines(req.body.lines);
            const lines = billType === 'order' ? normalizeOrderLines(linesRaw) : linesRaw;
            if (!req.body.session || typeof req.body.session !== 'object') req.body.session = {};
            req.body.session = ensureSessionNetTotalInr(req.body, lines);
            const gstEnabled = billGstEnabledFromPayload(req.body);
            if (!gstEnabled) req.body.session.gstEnabled = false;
            const total = resolveErpBillTotalFromPayload(req.body, lines, billType, {
                shadowSaleUsesCollected: false,
            });
            const statusRaw = trimStr(req.body.status, 32) || 'draft';
            const status = statusRaw.toLowerCase();
            const sessionObj = req.body.session;
            const narrErr = await assertEstimateNarrationIfRequired(
                query,
                req.user.id,
                billType,
                sessionObj,
            );
            if (narrErr) return res.status(400).json({ error: narrErr });
            const noteNarrErr = await assertNoteNarrationIfRequired(
                query,
                req.user.id,
                billType,
                sessionObj,
            );
            if (noteNarrErr) return res.status(400).json({ error: noteNarrErr });
            if (['sale', 'estimate'].includes(billType)) {
                try {
                    await attachResolvedCustomerToBillBody(query, req.user.id, req.body);
                } catch (cre) {
                    console.warn('erp bill customer resolve:', cre.message);
                }
            }
            const offlineOpId = trimStr(sessionObj.offlineOpId || req.body.offline_op_id, 80);
            if (offlineOpId) {
                const officialHit = await query(
                    `SELECT * FROM reseller_erp_bills
                     WHERE reseller_user_id = $1 AND session_json->>'offlineOpId' = $2
                     LIMIT 1`,
                    [req.user.id, offlineOpId],
                );
                if (officialHit.length) {
                    return res.json({ success: true, bill: mapBill(officialHit[0]), replayed: true });
                }
                const shadowHit = await findShadowBillByOfflineOpId(query, req.user.id, offlineOpId);
                if (shadowHit) {
                    return res.json({
                        success: true,
                        shadow: true,
                        lane: shadowHit.lane,
                        bill: shadowHit,
                        replayed: true,
                    });
                }
            }
    if (
                ['sales_return', 'credit', 'debit'].includes(billType) &&
                ['completed', 'paid', 'final', 'issued'].includes(status) &&
                shouldRouteReturnToShadowLedger(sessionObj, req.session?.shadowUnlocked === true)
            ) {
                try {
                    const op = getSessionOperator(req);
                    const { bill: shadowBill, lane } = await createShadowBillFromBillingPayload(
                        query,
                        req.user.id,
                        req.body,
                        op?.id || null,
                    );
                    return res.json({
                        success: true,
                        shadow: true,
                        lane,
                        bill: shadowBill,
                    });
                } catch (se) {
                    if (se.status === 409) {
                        return res.status(409).json({
                            error: se.message || 'Could not save return',
                            conflicts: se.conflicts,
                        });
                    }
                    throw se;
                }
            }
    if (
                billType === 'sale' &&
                ['completed', 'paid', 'final'].includes(status) &&
                shouldRouteSaleToShadowLedger(sessionObj, req.session?.shadowUnlocked === true)
            ) {
                if (billRatesUnfixedFromPayload(sessionObj, lines, req.body)) {
                    return res.status(400).json({
                        error: 'Cannot save a completed sales bill while rates are unfixed. Fix rates first, or save as an estimate.',
                    });
                }
                try {
                    const op = getSessionOperator(req);
                    const { bill: shadowBill, lane } = await createShadowBillFromBillingPayload(
                        query,
                        req.user.id,
                        req.body,
                        op?.id || null,
                    );
                    return res.json({
                        success: true,
                        shadow: true,
                        lane,
                        bill: {
                            id: shadowBill.id,
                            bill_number: shadowBill.bill_number,
                            bill_type: shadowBill.bill_type || 'sale',
                            customer_id: shadowBill.customer_id,
                            customer_name: shadowBill.customer_name,
                            total_inr: shadowBill.total_inr,
                            status: shadowBill.status,
                            lines: shadowBill.lines,
                            session: shadowBill.session,
                            bill_date: shadowBill.bill_date,
                            lane: shadowBill.lane,
                        },
                    });
                } catch (se) {
                    if (se.status === 409) {
                        return res.status(409).json({
                            error: se.message || 'One or more items are already sold',
                            conflicts: se.conflicts,
                        });
                    }
                    throw se;
                }
            }
            if (
                billType === 'sale' &&
                ['completed', 'paid', 'final'].includes(status) &&
                billRatesUnfixedFromPayload(sessionObj, lines, req.body)
            ) {
                return res.status(400).json({
                    error: 'Cannot save a completed sales bill while rates are unfixed. Fix rates first, or save as an estimate.',
                });
            }
            if (
                billType === 'sale' &&
                ['completed', 'paid', 'final'].includes(status) &&
                !operatorCanSaveSalesBill(req)
            ) {
                return res.status(403).json({
                    error: 'Your ERP login is not allowed to save sales bills. You can still create estimates.',
                    code: 'ERP_SAVE_BILL_DENIED',
                });
            }
            if (['completed', 'paid', 'final'].includes(status) && billType === 'sale') {
                const barcodes = lines.map((l) => (l.barcode || l.code || '').trim()).filter(Boolean);
                const conflicts = await findSoldBarcodeConflicts(query, req.user.id, barcodes);
                if (conflicts.length) {
                    return res.status(409).json({
                        error: 'One or more items are already sold',
                        conflicts,
                    });
                }
                try {
                    await assertStockAvailableForBillLines(query, req.user.id, lines);
                } catch (stockErr) {
                    return res.status(409).json({ error: stockErr.message || 'Insufficient stock' });
                }
            }
            if (billType === 'estimate' || billType === 'sale') {
                const sourceEstimateIdsRaw = Array.isArray(req.body.source_estimate_ids)
                    ? req.body.source_estimate_ids
                    : [];
                const sourceEstimateId =
                    req.body.source_estimate_id != null
                        ? parseInt(String(req.body.source_estimate_id), 10)
                        : null;
                const excludeIds = [
                    ...(Number.isFinite(sourceEstimateId) && sourceEstimateId > 0 ? [sourceEstimateId] : []),
                    ...sourceEstimateIdsRaw
                        .map((v) => parseInt(String(v), 10))
                        .filter((n) => Number.isFinite(n) && n > 0),
                ];
                const openDoc = await rejectIfBarcodesOnOtherDocuments(
                    query,
                    req.user.id,
                    lines,
                    excludeIds,
                );
                if (openDoc) return res.status(409).json(openDoc);
            }
            const typePrefix = billTypePrefix(billType);
            const explicitBillNumber = trimStr(req.body.bill_number, 64);
            let billNumber = explicitBillNumber || (await nextBillNumber(query, req.user.id, billType));
            if (explicitBillNumber) {
                const dup = await query(
                    `SELECT id FROM reseller_erp_bills
                     WHERE reseller_user_id = $1 AND bill_number = $2 LIMIT 1`,
                    [req.user.id, billNumber],
                );
                if (dup.length) {
                    return res.status(409).json({
                        error: `Bill number ${billNumber} already exists. Choose another number.`,
                    });
                }
            }
            if (billType === 'estimate' && req.body.session && typeof req.body.session === 'object') {
                req.body.session = seedEstimateCounterSession(req.body.session, lines);
            }
            const sessionJson =
                req.body.session && typeof req.body.session === 'object'
                    ? JSON.stringify(req.body.session)
                    : null;

            const sessionOp = getSessionOperator(req);
            const createdByName = String(
                sessionOp?.displayName || sessionOp?.username || req.user?.name || req.user?.email || '',
            )
                .trim()
                .slice(0, 255) || null;
            const insertBillArgs = () => [
                req.user.id,
                billNumber,
                billType,
                req.body.customer_id != null ? parseInt(String(req.body.customer_id), 10) || null : null,
                normalizeCustomerCapsField(trimStr(req.body.customer_name, 255), 255),
                Math.round(total * 100) / 100,
                trimStr(req.body.status, 32) || 'draft',
                JSON.stringify(lines),
                trimStr(req.body.notes, 2000),
                parseDateOrNull(req.body.bill_date) || new Date().toISOString().slice(0, 10),
                sessionJson,
                gstEnabled,
                req.user.id,
                sessionOp?.id != null ? Number(sessionOp.id) || null : null,
                createdByName,
            ];
            const insertSql = `INSERT INTO reseller_erp_bills (
                    reseller_user_id, bill_number, bill_type, customer_id, customer_name,
                    total_inr, status, lines_json, notes, bill_date, session_json, gst_enabled,
                    created_by_user_id, created_by_operator_id, created_by_name
                 ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11::jsonb,$12,$13,$14,$15)
                 RETURNING *`;
            let rows;
            try {
                rows = await query(insertSql, insertBillArgs());
            } catch (ie) {
                if (ie && ie.code === '23505' && !explicitBillNumber) {
                    billNumber = await nextBillNumber(query, req.user.id, billType);
                    rows = await query(insertSql, insertBillArgs());
                } else {
                    throw ie;
                }
            }
            const bill = mapBill(rows[0]);
            if (trimStr(req.body.bill_number, 64) && billType === 'sale' && !/^SCB\d+$/i.test(billNumber)) {
                await rememberManualBillPrefix(query, req.user.id, billNumber);
            }
            if (['completed', 'paid', 'final', 'issued'].includes(status) && billType === 'sale') {
                await markPiecesSold(query, req.user.id, lines, bill.id);
                try {
                    await recomputeRunningTagBalances(query, req.user.id);
                } catch (rt) {
                    console.warn('erp running tags after sale:', rt.message);
                }
            }
            if (['completed', 'paid', 'final', 'issued'].includes(status) && billType === 'sales_return') {
                const skipStock =
                    sessionObj.skipStockRestore === true ||
                    sessionObj.rateMode === 'difference_adjustment';
                if (!skipStock) {
                    try {
                        await restorePiecesInStock(query, req.user.id, lines);
                    } catch (re) {
                        console.warn('erp sales return restore stock:', re.message);
                    }
                }
            }
            if (
                sessionObj.differenceAdjustment === true &&
                (billType === 'credit' || billType === 'debit')
            ) {
                try {
                    await markSourceBillsRateAdjusted(query, req.user.id, sessionObj, bill.id);
                } catch (me) {
                    console.warn('erp rate adjustment mark source bills:', me.message);
                }
            }
            if (billType === 'sale' && ['completed', 'paid', 'final'].includes(status)) {
                try {
                    await createBillAdvanceLedgerEntry(query, req.user.id, bill);
                } catch (le) {
                    console.warn('erp ledger bill advance:', le.message);
                }
                try {
                    await createCollectedCashLedgerEntry(query, req.user.id, bill);
                } catch (le) {
                    console.warn('erp ledger cash received:', le.message);
                }
            }
            const sourceEstimateId =
                req.body.source_estimate_id != null
                    ? parseInt(String(req.body.source_estimate_id), 10)
                    : null;
            const sourceEstimateIdsRaw = Array.isArray(req.body.source_estimate_ids)
                ? req.body.source_estimate_ids
                : [];
            const sourceEstimateIds = [
                ...new Set(
                    [
                        ...(Number.isFinite(sourceEstimateId) && sourceEstimateId > 0
                            ? [sourceEstimateId]
                            : []),
                        ...sourceEstimateIdsRaw
                            .map((v) => parseInt(String(v), 10))
                            .filter((n) => Number.isFinite(n) && n > 0),
                    ].map((n) => Number(n)),
                ),
            ];
            if (
                billType === 'sale' &&
                sourceEstimateIds.length > 0 &&
                ['completed', 'paid', 'final'].includes(status)
            ) {
                for (const estId of sourceEstimateIds) {
                    const estRows = await query(
                        `SELECT id, bill_type, status, session_json FROM reseller_erp_bills
                         WHERE id = $1 AND reseller_user_id = $2 LIMIT 1`,
                        [estId, req.user.id],
                    );
                    if (
                        estRows.length &&
                        String(estRows[0].bill_type || '').toLowerCase() === 'estimate' &&
                        String(estRows[0].status || '').toLowerCase() !== 'billed'
                    ) {
                        let prevSession = estRows[0].session_json;
                        if (typeof prevSession === 'string') {
                            try {
                                prevSession = JSON.parse(prevSession);
                            } catch {
                                prevSession = {};
                            }
                        }
                        if (!prevSession || typeof prevSession !== 'object') prevSession = {};
                        const mergedSession = {
                            ...prevSession,
                            billedSaleBillId: bill.id,
                            billedSaleBillNumber: bill.bill_number,
                            billedAt: new Date().toISOString(),
                            combinedBilledWith:
                                sourceEstimateIds.length > 1 ? sourceEstimateIds : undefined,
                        };
                        await query(
                            `UPDATE reseller_erp_bills SET
                                status = 'billed',
                                session_json = $1::jsonb,
                                updated_at = NOW()
                             WHERE id = $2 AND reseller_user_id = $3`,
                            [JSON.stringify(mergedSession), estId, req.user.id],
                        );
                    }
                }
            }
            if (billType === 'order') {
                try {
                    await ensureOrderJobForBill(query, req.user.id, bill.id);
                } catch (je) {
                    console.warn('erp order job create:', je.message);
                }
            }
            res.json({ success: true, bill });
        } catch (e) {
            console.error('erp bill create:', e);
            res.status(500).json({ error: e.message || 'Failed to create bill' });
        }
    });

    app.put('/api/reseller/erp/bills/:id', checkAuth, erpGate, requireJson, async (req, res) => {
        try {
            const id = parseInt(String(req.params.id), 10);
            if (!Number.isFinite(id)) return res.status(400).json({ error: 'Invalid id' });
            const existingRows = await query(
                `SELECT bill_type, status, lines_json, session_json FROM reseller_erp_bills
                 WHERE id = $1 AND reseller_user_id = $2 LIMIT 1`,
                [id, req.user.id],
            );
            if (!existingRows.length) return res.status(404).json({ error: 'Bill not found' });
            const existingType = String(existingRows[0].bill_type || '').toLowerCase();
            const existingStatus = String(existingRows[0].status || '').toLowerCase();
            if (existingType === 'estimate' && existingStatus === 'billed') {
                return res.status(400).json({ error: 'This estimation is already billed and cannot be edited.' });
            }
            if (existingType === 'approval') {
                return res.status(400).json({
                    error: 'Approval issues cannot be edited here. Return to estimate or convert to bill from Approval Issue.',
                });
            }
            const lines = normalizeErpBillLines(req.body.lines);
            if (!req.body.session || typeof req.body.session !== 'object') req.body.session = {};
            req.body.session = ensureSessionNetTotalInr(req.body, lines);
            if (existingType === 'estimate') {
                const prevSession = parseCounterSession(existingRows[0].session_json);
                const prevLines = parseCounterLines(existingRows[0].lines_json);
                const merged = preserveCounterSessionFields(prevSession, req.body.session);
                req.body.session = mergeEstimateCounterSession(merged, prevLines, lines);
            }
            const gstEnabled = billGstEnabledFromPayload(req.body);
            if (!gstEnabled) req.body.session.gstEnabled = false;
            const billTypeForTotal = String(
                req.body.bill_type || existingRows[0]?.bill_type || 'sale',
            ).toLowerCase();
            const total = resolveErpBillTotalFromPayload(req.body, lines, billTypeForTotal, {
                shadowSaleUsesCollected: false,
            });
            const sessionJson = JSON.stringify(req.body.session);
            const sessionObj = req.body.session;
            const narrErr = await assertEstimateNarrationIfRequired(
                query,
                req.user.id,
                billTypeForTotal,
                sessionObj,
            );
            if (narrErr) return res.status(400).json({ error: narrErr });
            const noteNarrErr = await assertNoteNarrationIfRequired(
                query,
                req.user.id,
                billTypeForTotal,
                sessionObj,
            );
            if (noteNarrErr) return res.status(400).json({ error: noteNarrErr });
            if (['sale', 'estimate'].includes(billTypeForTotal)) {
                try {
                    await attachResolvedCustomerToBillBody(query, req.user.id, req.body);
                } catch (cre) {
                    console.warn('erp bill update customer resolve:', cre.message);
                }
            }
            const status = trimStr(req.body.status, 32);
            const stLower = String(status || '').toLowerCase();
            if (
                stLower &&
                ['completed', 'paid', 'final'].includes(stLower) &&
                billRatesUnfixedFromPayload(sessionObj, lines, req.body)
            ) {
                const billTypeRow = await query(
                    `SELECT bill_type FROM reseller_erp_bills WHERE id = $1 AND reseller_user_id = $2 LIMIT 1`,
                    [id, req.user.id],
                );
                const bt = String(billTypeRow[0]?.bill_type || req.body.bill_type || 'sale').toLowerCase();
                if (bt === 'sale') {
                    return res.status(400).json({
                        error: 'Cannot save a completed sales bill while rates are unfixed. Fix rates first, or save as an estimate.',
                    });
                }
            }
            if (['completed', 'paid', 'final'].includes(stLower)) {
                const billTypeRow = await query(
                    `SELECT bill_type FROM reseller_erp_bills WHERE id = $1 AND reseller_user_id = $2 LIMIT 1`,
                    [id, req.user.id],
                );
                const bt = String(billTypeRow[0]?.bill_type || req.body.bill_type || 'sale').toLowerCase();
                if (bt === 'sale' && !operatorCanSaveSalesBill(req)) {
                    return res.status(403).json({
                        error: 'Your ERP login is not allowed to save sales bills. You can still create estimates.',
                        code: 'ERP_SAVE_BILL_DENIED',
                    });
                }
                if (bt === 'sale') {
                    const barcodes = lines.map((l) => (l.barcode || l.code || '').trim()).filter(Boolean);
                    const conflicts = await findSoldBarcodeConflicts(query, req.user.id, barcodes, id);
                    if (conflicts.length) {
                        return res.status(409).json({
                            error: 'One or more items are already sold',
                            conflicts,
                        });
                    }
                    try {
                        await assertStockAvailableForBillLines(query, req.user.id, lines);
                    } catch (stockErr) {
                        return res.status(409).json({ error: stockErr.message || 'Insufficient stock' });
                    }
                }
            }
            if (existingType === 'estimate' || billTypeForTotal === 'estimate' || billTypeForTotal === 'sale') {
                const openDoc = await rejectIfBarcodesOnOtherDocuments(query, req.user.id, lines, [id]);
                if (openDoc) return res.status(409).json(openDoc);
            }
            const rows = await query(
                `UPDATE reseller_erp_bills SET
                    customer_id = COALESCE($1, customer_id),
                    customer_name = COALESCE($2, customer_name),
                    total_inr = $3,
                    status = COALESCE($4, status),
                    lines_json = $5::jsonb,
                    notes = COALESCE($6, notes),
                    session_json = COALESCE($7::jsonb, session_json),
                    gst_enabled = $8,
                    updated_at = NOW()
                 WHERE id = $9 AND reseller_user_id = $10
                 RETURNING *`,
                [
                    req.body.customer_id != null ? parseInt(String(req.body.customer_id), 10) || null : null,
                    req.body.customer_name != null && String(req.body.customer_name).trim()
                        ? normalizeCustomerCapsField(trimStr(req.body.customer_name, 255), 255)
                        : null,
                    Math.round(total * 100) / 100,
                    status || null,
                    JSON.stringify(lines),
                    trimStr(req.body.notes, 2000) || null,
                    sessionJson,
                    gstEnabled,
                    id,
                    req.user.id,
                ],
            );
            if (!rows.length) return res.status(404).json({ error: 'Bill not found' });
            const bill = mapBill(rows[0]);
            const st = String(bill.status || '').toLowerCase();
            const bt = String(bill.bill_type || '').toLowerCase();
            if (['completed', 'paid', 'final', 'issued'].includes(st) && bt === 'sale') {
                await markPiecesSold(query, req.user.id, bill.lines, bill.id);
                try {
                    await recomputeRunningTagBalances(query, req.user.id);
                } catch (rt) {
                    console.warn('erp running tags after sale put:', rt.message);
                }
            }
            if (['completed', 'paid', 'final', 'issued'].includes(st) && bt === 'sales_return') {
                try {
                    await restorePiecesInStock(query, req.user.id, bill.lines);
                } catch (re) {
                    console.warn('erp sales return restore stock:', re.message);
                }
                try {
                    await recomputeRunningTagBalances(query, req.user.id);
                } catch (rt) {
                    console.warn('erp running tags after return put:', rt.message);
                }
            }
            res.json({ success: true, bill });
        } catch (e) {
            console.error('erp bill put:', e);
            res.status(500).json({ error: e.message || 'Failed to update bill' });
        }
    });

    app.patch('/api/reseller/erp/bills/:id', checkAuth, erpGate, requireJson, async (req, res) => {
        try {
            const id = parseInt(String(req.params.id), 10);
            const status = trimStr(req.body.status, 32);
            if (!status) return res.status(400).json({ error: 'status required' });
            const existingRows = await query(
                `SELECT bill_type, status FROM reseller_erp_bills
                 WHERE id = $1 AND reseller_user_id = $2 LIMIT 1`,
                [id, req.user.id],
            );
            if (!existingRows.length) return res.status(404).json({ error: 'Bill not found' });
            const existingType = String(existingRows[0].bill_type || '').toLowerCase();
            const existingStatus = String(existingRows[0].status || '').toLowerCase();
            const nextStatus = String(status).toLowerCase();
            if (existingType === 'approval') {
                return res.status(400).json({
                    error: 'Approval issues cannot be status-changed here. Use Return or Convert to bill.',
                });
            }
            if (existingType === 'estimate') {
                if (existingStatus === 'billed') {
                    return res.status(400).json({
                        error: 'This estimation is already billed — status cannot be changed.',
                    });
                }
                if (nextStatus === 'billed') {
                    return res.status(400).json({
                        error: 'Billed status is set automatically when you save a sales bill from this estimate.',
                    });
                }
            }
            const rows = await query(
                `UPDATE reseller_erp_bills SET status = $1, updated_at = NOW()
                 WHERE id = $2 AND reseller_user_id = $3
                 RETURNING *`,
                [status, id, req.user.id],
            );
            if (!rows.length) return res.status(404).json({ error: 'Bill not found' });
            const bill = mapBill(rows[0]);
            const st = String(status).toLowerCase();
            const bt = String(bill.bill_type || '').toLowerCase();
            if (['completed', 'paid', 'final', 'issued'].includes(st) && bt === 'sale') {
                await markPiecesSold(query, req.user.id, bill.lines, bill.id);
                try {
                    await recomputeRunningTagBalances(query, req.user.id);
                } catch (rt) {
                    console.warn('erp running tags after sale patch:', rt.message);
                }
            }
            if (['completed', 'paid', 'final', 'issued'].includes(st) && bt === 'sales_return') {
                try {
                    await restorePiecesInStock(query, req.user.id, bill.lines);
                } catch (re) {
                    console.warn('erp sales return restore stock:', re.message);
                }
                try {
                    await recomputeRunningTagBalances(query, req.user.id);
                } catch (rt) {
                    console.warn('erp running tags after return patch:', rt.message);
                }
            }
            res.json({ success: true, bill });
        } catch (e) {
            console.error('erp bill patch:', e);
            res.status(500).json({ error: e.message || 'Failed to update bill' });
        }
    });

    app.delete('/api/reseller/erp/bills/:id', checkAuth, erpGate, requireJainavUnlockedAdmin(), async (req, res) => {
        try {
            const id = parseInt(String(req.params.id), 10);
            if (!Number.isFinite(id)) return res.status(400).json({ error: 'Invalid id' });
            const existing = await query(
                `SELECT * FROM reseller_erp_bills WHERE id = $1 AND reseller_user_id = $2 LIMIT 1`,
                [id, req.user.id],
            );
            if (!existing.length) return res.status(404).json({ error: 'Bill not found' });
            await deleteErpBillCascade(query, req.user.id, mapBill(existing[0], { forClient: false }));
            res.json({ success: true });
        } catch (e) {
            console.error('erp bill delete:', e);
            res.status(500).json({ error: e.message || 'Failed to delete bill' });
        }
    });

    app.post('/api/reseller/erp/bills/bulk-delete', checkAuth, erpGate, requireJson, requireJainavUnlockedAdmin(), async (req, res) => {
        try {
            const ids = Array.isArray(req.body.ids)
                ? req.body.ids.map((x) => parseInt(String(x), 10)).filter((n) => Number.isFinite(n))
                : [];
            if (!ids.length) return res.status(400).json({ error: 'ids required' });
            if (ids.length > 200) return res.status(400).json({ error: 'Max 200 ids' });
            const existing = await query(
                `SELECT * FROM reseller_erp_bills
                 WHERE reseller_user_id = $1 AND id = ANY($2::int[])`,
                [req.user.id, ids],
            );
            let deleted = 0;
            const seen = new Set();
            for (const row of existing) {
                const b = mapBill(row);
                if (seen.has(b.id)) continue;
                const n = await deleteErpBillCascade(query, req.user.id, b);
                deleted += n;
                seen.add(b.id);
            }
            res.json({ success: true, deleted });
        } catch (e) {
            console.error('erp bills bulk delete:', e);
            res.status(500).json({ error: e.message || 'Bulk delete failed' });
        }
    });

    app.get('/api/reseller/erp/sales-returns/source-bills', checkAuth, erpGate, async (req, res) => {
        try {
            const raw = String(req.query.numbers || req.query.q || '').trim();
            const numbers = raw
                .split(/[,;\s]+/)
                .map((s) => s.trim().toUpperCase())
                .filter(Boolean)
                .slice(0, 40);
            if (!numbers.length) return res.json({ bills: [] });
            const rows = await query(
                `SELECT * FROM reseller_erp_bills
                 WHERE reseller_user_id = $1 AND bill_type = 'sale'
                   AND LOWER(status) IN ('completed', 'paid', 'final')
                   AND UPPER(bill_number) = ANY($2::text[])
                 ORDER BY bill_date DESC, id DESC`,
                [req.user.id, numbers],
            );
            res.json({ bills: rows.map(mapBill) });
        } catch (e) {
            console.error('erp sales return source bills:', e);
            res.status(500).json({ error: e.message || 'Failed to load bills' });
        }
    });

    app.get('/api/reseller/erp/sales-returns/returned-keys', checkAuth, erpGate, async (req, res) => {
        try {
            const rows = await query(
                `SELECT lines_json FROM reseller_erp_bills
                 WHERE reseller_user_id = $1 AND bill_type = 'sales_return'
                   AND LOWER(status) IN ('completed', 'paid', 'final', 'issued')`,
                [req.user.id],
            );
            const keys = new Set();
            for (const row of rows) {
                let lines = row.lines_json;
                if (typeof lines === 'string') {
                    try {
                        lines = JSON.parse(lines);
                    } catch {
                        lines = [];
                    }
                }
                if (!Array.isArray(lines)) continue;
                for (const line of lines) {
                    const k = String(line.source_line_key || '').trim();
                    if (k) keys.add(k);
                }
            }
            res.json({ keys: [...keys] });
        } catch (e) {
            console.error('erp sales return returned keys:', e);
            res.status(500).json({ error: e.message || 'Failed to load returned items' });
        }
    });

    // ——— Stock / ROL ———
    app.get('/api/reseller/erp/stock', checkAuth, erpGate, async (req, res) => {
        try {
            const rows = await query(
                `SELECT * FROM reseller_erp_stock_alerts
                 WHERE reseller_user_id = $1
                 ORDER BY
                   CASE WHEN current_qty <= reorder_level THEN 0 ELSE 1 END,
                   product_name ASC NULLS LAST,
                   id DESC
                 LIMIT 500`,
                [req.user.id],
            );
            res.json({ items: rows.map(mapStock) });
        } catch (e) {
            console.error('erp stock list:', e);
            res.status(500).json({ error: e.message || 'Failed to list stock' });
        }
    });

    app.post('/api/reseller/erp/stock', checkAuth, erpGate, requireJson, async (req, res) => {
        try {
            const barcode = trimStr(req.body.product_barcode, 128);
            const name = trimStr(req.body.product_name, 255);
            if (!barcode && !name) {
                return res.status(400).json({ error: 'Barcode or product name is required' });
            }
            const reorder = Number(req.body.reorder_level);
            const qty = Number(req.body.current_qty);
            const rows = await query(
                `INSERT INTO reseller_erp_stock_alerts (
                    reseller_user_id, product_barcode, product_sku, product_name,
                    reorder_level, current_qty, notes, updated_at
                 ) VALUES ($1,$2,$3,$4,$5,$6,$7,NOW())
                 ON CONFLICT DO NOTHING
                 RETURNING *`,
                [
                    req.user.id,
                    barcode,
                    trimStr(req.body.product_sku, 128),
                    name || barcode,
                    Number.isFinite(reorder) ? reorder : 0,
                    Number.isFinite(qty) ? qty : 0,
                    trimStr(req.body.notes, 1000),
                ],
            );
            if (!rows.length && barcode) {
                const updated = await query(
                    `UPDATE reseller_erp_stock_alerts SET
                        product_sku = COALESCE($1, product_sku),
                        product_name = COALESCE($2, product_name),
                        reorder_level = $3,
                        current_qty = $4,
                        notes = COALESCE($5, notes),
                        updated_at = NOW()
                     WHERE reseller_user_id = $6 AND product_barcode = $7
                     RETURNING *`,
                    [
                        trimStr(req.body.product_sku, 128),
                        name,
                        Number.isFinite(reorder) ? reorder : 0,
                        Number.isFinite(qty) ? qty : 0,
                        trimStr(req.body.notes, 1000),
                        req.user.id,
                        barcode,
                    ],
                );
                if (updated.length) {
                    return res.json({ success: true, item: mapStock(updated[0]) });
                }
            }
            if (!rows.length) {
                const inserted = await query(
                    `INSERT INTO reseller_erp_stock_alerts (
                        reseller_user_id, product_barcode, product_sku, product_name,
                        reorder_level, current_qty, notes, updated_at
                     ) VALUES ($1,$2,$3,$4,$5,$6,$7,NOW())
                     RETURNING *`,
                    [
                        req.user.id,
                        barcode,
                        trimStr(req.body.product_sku, 128),
                        name || barcode || 'Item',
                        Number.isFinite(reorder) ? reorder : 0,
                        Number.isFinite(qty) ? qty : 0,
                        trimStr(req.body.notes, 1000),
                    ],
                );
                return res.json({ success: true, item: mapStock(inserted[0]) });
            }
            res.json({ success: true, item: mapStock(rows[0]) });
        } catch (e) {
            console.error('erp stock upsert:', e);
            res.status(500).json({ error: e.message || 'Failed to save stock item' });
        }
    });

    app.delete('/api/reseller/erp/stock/:id', checkAuth, erpGate, async (req, res) => {
        try {
            const id = parseInt(String(req.params.id), 10);
            const rows = await query(
                `DELETE FROM reseller_erp_stock_alerts WHERE id = $1 AND reseller_user_id = $2 RETURNING id`,
                [id, req.user.id],
            );
            if (!rows.length) return res.status(404).json({ error: 'Stock item not found' });
            res.json({ success: true });
        } catch (e) {
            console.error('erp stock delete:', e);
            res.status(500).json({ error: e.message || 'Failed to delete stock item' });
        }
    });

    // ——— Settings (GST, e-invoice, e-way, tally, digi, scanner prefs) ———
    app.get('/api/reseller/erp/settings', checkAuth, erpGate, async (req, res) => {
        try {
            const rows = await query(
                `SELECT settings FROM reseller_erp_settings WHERE reseller_user_id = $1`,
                [req.user.id],
            );
            let settings = rows[0]?.settings ?? {};
            if (typeof settings === 'string') {
                try {
                    settings = JSON.parse(settings);
                } catch {
                    settings = {};
                }
            }
            res.json({ settings: settings && typeof settings === 'object' ? settings : {} });
        } catch (e) {
            console.error('erp settings get:', e);
            res.status(500).json({ error: e.message || 'Failed to load settings' });
        }
    });

    app.put('/api/reseller/erp/settings', checkAuth, erpGate, requireJson, async (req, res) => {
        try {
            const incoming = req.body?.settings;
            if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
                return res.status(400).json({ error: 'settings object required' });
            }
            const existing = await query(
                `SELECT settings FROM reseller_erp_settings WHERE reseller_user_id = $1`,
                [req.user.id],
            );
            let prev = existing[0]?.settings ?? {};
            if (typeof prev === 'string') {
                try {
                    prev = JSON.parse(prev);
                } catch {
                    prev = {};
                }
            }
            const merged = { ...(prev && typeof prev === 'object' ? prev : {}), ...incoming };
            // Never store raw secrets longer than needed — keep keys as strings max 512
            for (const key of Object.keys(merged)) {
                if (typeof merged[key] === 'string') {
                    merged[key] = merged[key].slice(0, 512);
                }
            }
            await query(
                `INSERT INTO reseller_erp_settings (reseller_user_id, settings, updated_at)
                 VALUES ($1, $2::jsonb, NOW())
                 ON CONFLICT (reseller_user_id) DO UPDATE
                 SET settings = $2::jsonb, updated_at = NOW()`,
                [req.user.id, JSON.stringify(merged)],
            );
            res.json({ success: true, settings: merged });
        } catch (e) {
            console.error('erp settings put:', e);
            res.status(500).json({ error: e.message || 'Failed to save settings' });
        }
    });

    // ——— Product lookup (barcode / SKU from live catalogue) ———
    app.get('/api/reseller/erp/products/lookup', checkAuth, erpGate, async (req, res) => {
        try {
            const code = String(req.query.code || req.query.barcode || '').trim();
            if (!code) return res.status(400).json({ error: 'code required' });

            const forOrder = String(req.query.for_order || '') === '1';
            const unlocked = req.session?.shadowUnlocked === true;
            const stockHit = await lookupStockPiece(query, req.user.id, code, {
                includeHiddenSold: unlocked,
            });
            if (stockHit?.piece) {
                const p = await enrichStockPieceFromCatalog(query, stockHit.piece);
                if (p.status === 'lane') {
                    p.status = unlocked ? 'sold' : 'in_stock';
                }
                if (!forOrder && (p.status === 'shadow_sold' || p.status === 'sold')) {
                    if (p.status === 'shadow_sold') {
                        return res.status(404).json({ error: 'Product not found' });
                    }
                    const conflicts = await findSoldBarcodeConflicts(query, req.user.id, [code]);
                    const soldBill = conflicts[0]?.sold_bill || null;
                    return res.status(409).json({
                        error: soldBill
                            ? `This piece is already sold in bill ${soldBill.bill_number}`
                            : 'This piece is already sold',
                        availability: stockHit.availability,
                        sold_bill: soldBill,
                        conflicts,
                    });
                }
                if (!forOrder && p.status !== 'in_stock') {
                    return res.status(404).json({ error: 'Product not found' });
                }
                let imageUrl = p.image_url;
                if (!imageUrl) {
                    imageUrl = await lookupCatalogImageUrl(query, {
                        barcode: p.barcode,
                        sku: p.sku,
                        style_code: p.style_code,
                        item_code: p.item_code,
                        metal_type: p.metal_type,
                        product_name: p.product_name,
                    });
                }
                const designDefaults = await lookupDesignDefaults(
                    query,
                    req.user.id,
                    p.style_code,
                    p.sku,
                );
                return res.json({
                    source: 'stock_piece',
                    product: {
                        id: p.id,
                        barcode: p.barcode,
                        sku: p.sku,
                        style_code: p.style_code,
                        name: p.product_name,
                        product_name: p.product_name,
                        invoice_item_name: designDefaults?.invoice_item_name || null,
                        hsn_code: designDefaults?.hsn_code || null,
                        size: p.size,
                        net_weight: p.avg_weight,
                        gross_weight: p.gross_weight != null ? Number(p.gross_weight) : p.avg_weight,
                        bag_wt: p.bag_wt != null ? Number(p.bag_wt) : null,
                        bags: p.bags ?? null,
                        purity: p.purity,
                        wastage_pct: p.wastage_pct,
                        mc_rate: p.mc_rate,
                        mc_type: p.mc_type,
                        mc_rate_slab_r: p.mc_rate_slab_r != null ? Number(p.mc_rate_slab_r) : null,
                        mc_rate_slab_r1: p.mc_rate_slab_r1 != null ? Number(p.mc_rate_slab_r1) : null,
                        mc_rate_slab_w: p.mc_rate_slab_w != null ? Number(p.mc_rate_slab_w) : null,
                        mc_rate_slab_f: p.mc_rate_slab_f != null ? Number(p.mc_rate_slab_f) : null,
                        metal_slab_r_pct: p.metal_slab_r_pct != null ? Number(p.metal_slab_r_pct) : null,
                        metal_slab_r1_pct: p.metal_slab_r1_pct != null ? Number(p.metal_slab_r1_pct) : null,
                        metal_slab_w_pct: p.metal_slab_w_pct != null ? Number(p.metal_slab_w_pct) : null,
                        metal_slab_f_pct: p.metal_slab_f_pct != null ? Number(p.metal_slab_f_pct) : null,
                        floor_id: p.floor_id || null,
                        box_id: p.box_id || null,
                        pcs: p.pcs,
                        box_charges: p.box_charges,
                        stone_charges: p.stone_charges,
                        stone_wt: p.stone_wt,
                        metal_type: normalizeErpStockMetalType(
                            p.metal_type,
                            designDefaults?.invoice_item_name,
                        ),
                        item_code: p.item_code,
                        image_url: imageUrl,
                        attr_color: p.attr_color,
                        attr_stone: p.attr_stone,
                        fixed_price: p.fixed_price,
                    },
                    availability: stockHit.availability,
                });
            }

            const priorSold = await findSoldBarcodeConflicts(query, req.user.id, [code]);
            if (priorSold.length) {
                const soldBill = priorSold[0]?.sold_bill || null;
                return res.status(409).json({
                    error: soldBill
                        ? `This piece is already sold in bill ${soldBill.bill_number}`
                        : 'This piece is already sold',
                    sold_bill: soldBill,
                    conflicts: priorSold,
                });
            }

            const rows = await query(
                `SELECT wp.barcode, wp.sku, wp.name, wp.image_url, wp.size,
                        wp.net_weight::float AS net_weight,
                        wp.gross_weight::float AS gross_weight,
                        wp.purity::float AS purity,
                        COALESCE(wp.wastage_pct, 0)::float AS wastage_pct,
                        COALESCE(wp.metal_type, 'silver') AS metal_type,
                        wp.mc_rate::float AS mc_rate, wp.mc_type,
                        COALESCE(wp.fixed_price, 0)::float AS fixed_price,
                        COALESCE(wp.box_charges, 0)::float AS box_charges,
                        COALESCE(wp.stone_charges, 0)::float AS stone_charges
                 FROM web_products wp
                 WHERE (lower(trim(wp.barcode)) = lower(trim($1)) OR lower(trim(wp.sku)) = lower(trim($1)))
                   AND (wp.is_active IS NULL OR wp.is_active = true)
                 LIMIT 1`,
                [code],
            );
            if (!rows.length) return res.status(404).json({ error: 'Product not found' });
            const p = rows[0];
            res.json({
                source: 'catalogue',
                product: {
                    barcode: p.barcode,
                    sku: p.sku,
                    name: p.name,
                    product_name: p.name,
                    size: p.size,
                    image_url: p.image_url,
                    net_weight: p.net_weight,
                    gross_weight: p.gross_weight,
                    purity: p.purity,
                    wastage_pct: p.wastage_pct,
                    metal_type: p.metal_type,
                    mc_rate: p.mc_rate,
                    mc_type: p.mc_type,
                    fixed_price: p.fixed_price,
                    box_charges: p.box_charges,
                    stone_charges: p.stone_charges,
                },
            });
        } catch (e) {
            console.error('erp product lookup:', e);
            res.status(500).json({ error: e.message || 'Lookup failed' });
        }
    });

    // ——— DigiGold / DigiSilver rates ———
    app.get('/api/reseller/erp/rates/digi', checkAuth, erpGate, async (req, res) => {
        try {
            const rows = await query(
                `SELECT silver_per_gram, gold_24k_per_gram, gold_22k_per_gram, gold_18k_per_gram,
                        digi_silver_per_gram, digi_gold_24k_per_gram,
                        digi_gold_22k_per_gram, digi_gold_18k_per_gram, updated_at
                 FROM reseller_metal_rates WHERE user_id = $1`,
                [req.user.id],
            );
            res.json({ rates: rows[0] ?? null });
        } catch (e) {
            if (String(e.message || '').includes('digi_')) {
                return res.json({ rates: null });
            }
            console.error('erp digi rates:', e);
            res.status(500).json({ error: e.message || 'Failed to load digi rates' });
        }
    });

    // ——— Resolve catalogue images for ERP lines (SKU / style / product name) ———
    app.post('/api/reseller/erp/products/resolve-images', checkAuth, erpGate, requireJson, async (req, res) => {
        try {
            const keys = Array.isArray(req.body.keys) ? req.body.keys : [];
            if (keys.length > 200) return res.status(400).json({ error: 'Max 200 keys per request' });
            const images = [];
            for (const k of keys) {
                const url = await lookupCatalogImageUrl(query, k);
                images.push(url);
            }
            res.json({ images });
        } catch (e) {
            console.error('erp resolve images:', e);
            res.status(500).json({ error: e.message || 'Failed to resolve images' });
        }
    });

    // ——— Upcoming birthdays / anniversaries (today or 1 day before only) ———
    app.get('/api/reseller/erp/customers/upcoming', checkAuth, erpGate, async (req, res) => {
        try {
            const rows = await query(
                `SELECT id, name, mobile, birthdate, anniversary_date
                 FROM reseller_erp_customers
                 WHERE reseller_user_id = $1
                 ORDER BY name ASC`,
                [req.user.id],
            );
            const events = [];
            for (const c of rows) {
                if (isInternalErpCustomerRow(c)) continue;
                if (c.birthdate) {
                    const d = daysUntilAnnualEvent(c.birthdate);
                    if (d === 0 || d === 1) {
                        events.push({
                            customer_id: c.id,
                            name: c.name,
                            mobile: c.mobile,
                            kind: 'birthday',
                            event_date: c.birthdate,
                            when: d === 0 ? 'today' : 'tomorrow',
                        });
                    }
                }
                if (c.anniversary_date) {
                    const d = daysUntilAnnualEvent(c.anniversary_date);
                    if (d === 0 || d === 1) {
                        events.push({
                            customer_id: c.id,
                            name: c.name,
                            mobile: c.mobile,
                            kind: 'anniversary',
                            event_date: c.anniversary_date,
                            when: d === 0 ? 'today' : 'tomorrow',
                        });
                    }
                }
            }
            events.sort((a, b) => {
                if (a.when !== b.when) return a.when === 'today' ? -1 : 1;
                return String(a.name).localeCompare(String(b.name));
            });
            res.json({ events, customers: rows.filter((c) =>
                events.some((e) => e.customer_id === c.id),
            ) });
        } catch (e) {
            console.error('erp customers upcoming:', e);
            res.status(500).json({ error: e.message || 'Failed to load upcoming dates' });
        }
    });

    // ——— Sales summary ———
    app.get('/api/reseller/erp/reports/sales', checkAuth, erpGate, async (req, res) => {
        try {
            const rows = await query(
                `SELECT
                    COUNT(*) FILTER (
                        WHERE bill_type <> 'order'
                          AND bill_type <> 'approval'
                          AND NOT (
                            bill_type = 'estimate'
                            AND LOWER(COALESCE(status, 'draft')) IN ('cancelled', 'billed')
                          )
                    )::int AS bill_count,
                    COALESCE(SUM(total_inr) FILTER (
                        WHERE status IN ('completed','paid','final') AND bill_type = 'sale'
                    ), 0)::float AS completed_inr,
                    COALESCE(SUM(total_inr) FILTER (WHERE bill_type = 'credit'), 0)::float AS credit_inr,
                    COALESCE(SUM(total_inr) FILTER (
                        WHERE bill_type = 'estimate'
                          AND LOWER(COALESCE(status, 'draft')) NOT IN ('cancelled', 'billed')
                    ), 0)::float AS estimate_inr,
                    COALESCE(SUM(total_inr) FILTER (WHERE bill_type = 'order'), 0)::float AS order_inr,
                    COALESCE(SUM(total_inr) FILTER (
                        WHERE bill_type <> 'order'
                          AND bill_type <> 'approval'
                          AND NOT (
                            bill_type = 'estimate'
                            AND LOWER(COALESCE(status, 'draft')) IN ('cancelled', 'billed')
                          )
                    ), 0)::float AS total_inr
                 FROM reseller_erp_bills
                 WHERE reseller_user_id = $1
                   AND COALESCE(bill_date, created_at::date) >= CURRENT_DATE - INTERVAL '30 days'`,
                [req.user.id],
            );
            const byType = await query(
                `SELECT bill_type, COUNT(*)::int AS n, COALESCE(SUM(total_inr),0)::float AS total
                 FROM reseller_erp_bills
                 WHERE reseller_user_id = $1
                   AND COALESCE(bill_date, created_at::date) >= CURRENT_DATE - INTERVAL '30 days'
                   AND bill_type <> 'order'
                   AND bill_type <> 'approval'
                   AND NOT (
                     bill_type = 'estimate'
                     AND LOWER(COALESCE(status, 'draft')) IN ('cancelled', 'billed')
                   )
                 GROUP BY bill_type
                 ORDER BY total DESC`,
                [req.user.id],
            );
            const summary = rows[0] || {};
            const completed = Number(summary.completed_inr) || 0;
            const total = Number(summary.total_inr) || 0;
            res.json({
                period: '30d',
                summary: {
                    billCount: summary.bill_count ?? 0,
                    completedInr: completed,
                    creditInr: Number(summary.credit_inr) || 0,
                    estimateInr: Number(summary.estimate_inr) || 0,
                    orderInr: Number(summary.order_inr) || 0,
                    totalInr: total,
                    completionPct: total > 0 ? Math.round((completed / total) * 1000) / 10 : 0,
                },
                byType,
            });
        } catch (e) {
            console.error('erp sales report:', e);
            res.status(500).json({ error: e.message || 'Failed to load sales report' });
        }
    });

    // ——— GST compliance (GSTZen e-invoice / e-way) ———
    app.get('/api/reseller/erp/compliance/status', checkAuth, erpGate, async (req, res) => {
        try {
            const settings = await loadErpSettings(query, req.user.id);
            const gstCheck = validateGstSettings(settings.gst || {});
            const einvoiceCfg = resolveEinvoiceConfig(settings);
            const ewayCfg = resolveEwayConfig(settings);
            res.json({
                gst: gstCheck,
                einvoice: {
                    configured: !!(einvoiceCfg.url && einvoiceCfg.token),
                    sandbox: einvoiceCfg.sandbox,
                    url: einvoiceCfg.url,
                },
                eway: {
                    configured: !!(ewayCfg.url && ewayCfg.token),
                    sandbox: ewayCfg.sandbox,
                    url: ewayCfg.url,
                },
            });
        } catch (e) {
            console.error('erp compliance status:', e);
            res.status(500).json({ error: e.message || 'Failed to load compliance status' });
        }
    });

    app.post('/api/reseller/erp/bills/:id/e-invoice', checkAuth, erpGate, async (req, res) => {
        try {
            const id = parseInt(String(req.params.id), 10);
            if (!id) return res.status(400).json({ error: 'Bill id required' });

            const rows = await query(
                `SELECT * FROM reseller_erp_bills WHERE id = $1 AND reseller_user_id = $2 LIMIT 1`,
                [id, req.user.id],
            );
            if (!rows.length) return res.status(404).json({ error: 'Bill not found' });
            const billRow = rows[0];
            if (String(billRow.bill_type || '').toLowerCase() !== 'sale') {
                return res.status(400).json({ error: 'E-invoice can only be generated for sales bills.' });
            }

            const withEway =
                req.body?.withEway === true ||
                req.body?.with_eway === true ||
                String(req.body?.withEway || '').toLowerCase() === 'yes';

            const existing = parseCompliance(billRow);
            if (existing?.einvoice?.irn) {
                if (withEway && !existing?.eway?.ewb_no) {
                    let customer = null;
                    if (billRow.customer_id) {
                        const custRows = await query(
                            `SELECT * FROM reseller_erp_customers WHERE id = $1 AND reseller_user_id = $2 LIMIT 1`,
                            [billRow.customer_id, req.user.id],
                        );
                        customer = custRows[0] || null;
                    }
                    const ewayResult = await generateEwayForBill({
                        query,
                        bill: mapBill(billRow),
                        resellerUserId: req.user.id,
                        customer,
                    });
                    return res.json({
                        success: true,
                        already_generated: true,
                        irn: existing.einvoice.irn,
                        ewb_no: ewayResult.ewbNo,
                        sandbox: ewayResult.sandbox,
                        bill: mapBill(ewayResult.bill),
                        message: ewayResult.ewbNo
                            ? `E-invoice already exists. E-way bill generated: ${ewayResult.ewbNo}`
                            : 'E-invoice already exists. E-way bill submitted.',
                    });
                }
                return res.json({
                    success: true,
                    already_generated: true,
                    irn: existing.einvoice.irn,
                    bill: mapBill(billRow),
                });
            }

            let customer = null;
            if (billRow.customer_id) {
                const custRows = await query(
                    `SELECT * FROM reseller_erp_customers WHERE id = $1 AND reseller_user_id = $2 LIMIT 1`,
                    [billRow.customer_id, req.user.id],
                );
                customer = custRows[0] || null;
            }

            const bill = mapBill(billRow);
            const result = await generateEinvoiceForBill({
                query,
                bill,
                resellerUserId: req.user.id,
                customer,
                withEway,
            });

            const irnMsg = result.irn
                ? `E-invoice generated. IRN: ${result.irn}`
                : 'E-invoice submitted to GSTZen. Check response for details.';
            const ewayMsg = result.ewbNo
                ? ` E-way bill: ${result.ewbNo}`
                : result.ewayError
                  ? ` E-way: ${result.ewayError}`
                  : '';

            res.json({
                success: true,
                irn: result.irn,
                ack_no: result.ackNo,
                ack_date: result.ackDt,
                ewb_no: result.ewbNo || null,
                sandbox: result.sandbox,
                bill: mapBill(result.bill),
                message: `${irnMsg}${ewayMsg}`.trim(),
            });
        } catch (e) {
            console.error('erp e-invoice:', e);
            res.status(e.status || 500).json({
                error: e.message || 'E-invoice generation failed',
                details: e.response || undefined,
            });
        }
    });

    app.post('/api/reseller/erp/bills/:id/e-way', checkAuth, erpGate, async (req, res) => {
        try {
            const id = parseInt(String(req.params.id), 10);
            if (!id) return res.status(400).json({ error: 'Bill id required' });

            const rows = await query(
                `SELECT * FROM reseller_erp_bills WHERE id = $1 AND reseller_user_id = $2 LIMIT 1`,
                [id, req.user.id],
            );
            if (!rows.length) return res.status(404).json({ error: 'Bill not found' });
            const billRow = rows[0];
            if (String(billRow.bill_type || '').toLowerCase() !== 'sale') {
                return res.status(400).json({ error: 'E-way bill can only be generated for sales bills.' });
            }

            const existing = parseCompliance(billRow);
            if (existing?.eway?.ewb_no) {
                return res.json({
                    success: true,
                    already_generated: true,
                    ewb_no: existing.eway.ewb_no,
                    bill: mapBill(billRow),
                });
            }

            let customer = null;
            if (billRow.customer_id) {
                const custRows = await query(
                    `SELECT * FROM reseller_erp_customers WHERE id = $1 AND reseller_user_id = $2 LIMIT 1`,
                    [billRow.customer_id, req.user.id],
                );
                customer = custRows[0] || null;
            }

            const bill = mapBill(billRow);
            const result = await generateEwayForBill({
                query,
                bill,
                resellerUserId: req.user.id,
                customer,
            });

            res.json({
                success: true,
                ewb_no: result.ewbNo,
                sandbox: result.sandbox,
                bill: mapBill(result.bill),
                message: result.ewbNo
                    ? `E-way bill generated. Number: ${result.ewbNo}`
                    : 'E-way bill submitted to GSTZen. Check response for details.',
            });
        } catch (e) {
            console.error('erp e-way:', e);
            res.status(e.status || 500).json({
                error: e.message || 'E-way bill generation failed',
                details: e.response || undefined,
            });
        }
    });

    app.post('/api/reseller/erp/print/test-receipt', checkAuth, erpGate, async (req, res) => {
        try {
            const settingsRows = await query(
                `SELECT settings FROM reseller_erp_settings WHERE reseller_user_id = $1`,
                [req.user.id],
            );
            let settings = settingsRows[0]?.settings ?? {};
            if (typeof settings === 'string') {
                try {
                    settings = JSON.parse(settings);
                } catch {
                    settings = {};
                }
            }
            const hw = settings.hardware || {};
            const printFormats = settings.printFormats || {};
            const printerKind = String(req.body?.printer || req.query?.printer || 'epson').toLowerCase();
            const sheetKind =
                printerKind === 'epson_sheet' ||
                printerKind === 'sheet' ||
                printerKind === 'l3310' ||
                printerKind === 'epson_l3310';
            if (sheetKind) {
                const sampleBill = erpPrint.buildSampleBillForPreview('estimate_silver');
                const rates = { gold: 13200, silver: 270 };
                const shopName = await loadResellerBusinessName(query, req.user.id);
                const sheet = erpPrint.renderEstimateSheet(
                    sampleBill,
                    printFormats,
                    rates,
                    hw,
                    shopName,
                );
                const paperOverride = String(req.body.paper_size || '').trim().toUpperCase();
                const tmpl = String(printFormats.estimateSheetTemplate || '');
                if (
                    ['A4', 'A5', 'A6', 'LETTER', 'HALFLETTER'].includes(paperOverride) &&
                    !/\bPAPER\b/i.test(tmpl)
                ) {
                    sheet.paper = paperOverride;
                }
                return res.json({
                    printed: false,
                    requiresClientPrint: true,
                    clientPrint: true,
                    printKind: 'sheet',
                    sheetText: `KC ERP — L3310 sheet test\n\n${sheet.text}`,
                    paper: sheet.paper,
                    marginMm: sheet.marginMm,
                    fontPt: sheet.fontPt,
                    fontName: sheet.fontName,
                    windowsPrinterName: sheet.windowsPrinterName,
                    message: `Sheet test ready for ${sheet.windowsPrinterName} on this PC.`,
                });
            }
            const windowsPrinterName =
                printerKind === 'bills_banao' || printerKind === 'billsbanao'
                    ? erpPrint.resolveBillsBanaoWindowsPrinterName(hw)
                    : erpPrint.resolveBillingWindowsPrinterName(hw);
            const escPos = erpPrint.buildSampleReceiptEscPos();
            return res.json({
                escPosBase64: erpPrint.escPosToBase64(escPos),
                windowsPrinterName,
                clientPrint: true,
                requiresClientPrint: true,
                printed: false,
                message: `Test receipt ready for ${windowsPrinterName} on this PC.`,
            });
        } catch (e) {
            console.error('erp print test-receipt:', e);
            res.status(500).json({ error: e.message || 'Test receipt failed' });
        }
    });

    app.post('/api/reseller/erp/print/preview-template', checkAuth, erpGate, requireJson, async (req, res) => {
        try {
            const template = String(req.body.template || '');
            const kind = String(req.body.kind || 'bill').toLowerCase();
            if (!template.trim()) return res.status(400).json({ error: 'template required' });

            const settingsRows = await query(
                `SELECT settings FROM reseller_erp_settings WHERE reseller_user_id = $1`,
                [req.user.id],
            );
            let settings = settingsRows[0]?.settings ?? {};
            if (typeof settings === 'string') {
                try {
                    settings = JSON.parse(settings);
                } catch {
                    settings = {};
                }
            }
            const printFormats = settings.printFormats || {};
            const sampleBill = erpPrint.buildSampleBillForPreview(kind);
            const rates = { gold: 13200, silver: 270 };
            const shopName = await loadResellerBusinessName(query, req.user.id);
            if (kind === 'estimate_sheet' || kind === 'sheet') {
                const sheet = erpPrint.renderEstimateSheet(
                    sampleBill,
                    { ...printFormats, estimateSheetTemplate: template },
                    rates,
                    settings.hardware || {},
                    shopName,
                );
                return res.json({ preview: sheet.text });
            }
            const preview = erpPrint.previewTemplateText(template, sampleBill, printFormats, rates);
            res.json({ preview });
        } catch (e) {
            console.error('erp print preview-template:', e);
            res.status(500).json({ error: e.message || 'Preview failed' });
        }
    });

    app.post('/api/reseller/erp/print/bill', checkAuth, erpGate, requireJson, async (req, res) => {
        try {
            const billId = parseInt(String(req.body.bill_id), 10);
            if (!Number.isFinite(billId)) return res.status(400).json({ error: 'bill_id required' });

            const rows = await query(
                `SELECT * FROM reseller_erp_bills WHERE id = $1 AND reseller_user_id = $2 LIMIT 1`,
                [billId, req.user.id],
            );
            if (!rows.length) return res.status(404).json({ error: 'Bill not found' });
            const bill = mapBill(rows[0]);

            const settingsRows = await query(
                `SELECT settings FROM reseller_erp_settings WHERE reseller_user_id = $1`,
                [req.user.id],
            );
            let settings = settingsRows[0]?.settings ?? {};
            if (typeof settings === 'string') {
                try {
                    settings = JSON.parse(settings);
                } catch {
                    settings = {};
                }
            }
            const hw = settings.hardware || {};
            const printFormats = settings.printFormats || {};
            const printerConfig = erpPrint.resolveBillingPrinterConfig(hw);
            const session = bill.session && typeof bill.session === 'object' ? bill.session : {};
            const rates = {
                gold: session.goldPerG ?? session.gold_per_g ?? null,
                silver: session.silverPerG ?? session.silver_per_g ?? null,
            };
            const template = printFormats.billTemplate || erpPrint.DEFAULT_BILL_TEMPLATE;
            const escPos = erpPrint.renderBillEscPos(template, bill, printFormats, rates);
            const mode = String(req.body.mode || req.body.delivery || 'client').toLowerCase();
            const windowsPrinterName = erpPrint.resolveBillingWindowsPrinterName(hw);
            const clientPayload = {
                escPosBase64: erpPrint.escPosToBase64(escPos),
                windowsPrinterName,
                clientPrint: true,
                requiresClientPrint: true,
            };

            if (mode !== 'network' && mode !== 'server') {
                return res.json({
                    ...clientPayload,
                    printed: false,
                    message: `Receipt ready for ${windowsPrinterName} on this PC.`,
                });
            }

            if (!printerConfig?.address) {
                return res.status(400).json({
                    error: 'Configure Epson billing printer in Hardware → Epson billing printer.',
                    ...clientPayload,
                });
            }

            if (printerConfig.type === 'network') {
                await labelPrinter.sendToNetworkPrinter(
                    escPos,
                    printerConfig.address,
                    printerConfig.port || 9100,
                );
                return res.json({
                    printed: true,
                    message: `Receipt sent to Epson at ${printerConfig.address}:${printerConfig.port || 9100}`,
                });
            }

            return res.status(400).json({
                error: 'Billing printer must be network (Epson TM) for server-side print, or use Windows printer on this PC.',
                ...clientPayload,
            });
        } catch (e) {
            console.error('erp print bill:', e);
            res.status(500).json({ error: e.message || 'Bill print failed' });
        }
    });

    app.post('/api/reseller/erp/print/estimate', checkAuth, erpGate, requireJson, async (req, res) => {
        try {
            const billId = parseInt(String(req.body.bill_id), 10);
            if (!Number.isFinite(billId)) return res.status(400).json({ error: 'bill_id required' });

            const rows = await query(
                `SELECT * FROM reseller_erp_bills WHERE id = $1 AND reseller_user_id = $2 LIMIT 1`,
                [billId, req.user.id],
            );
            if (!rows.length) return res.status(404).json({ error: 'Estimate not found' });
            const bill = mapBill(rows[0]);
            if (bill.bill_type !== 'estimate') {
                return res.status(400).json({ error: 'Only estimate bills can be printed with this action.' });
            }

            await enrichEstimateLinesMcFromStock(query, req.user.id, bill);

            const settingsRows = await query(
                `SELECT settings FROM reseller_erp_settings WHERE reseller_user_id = $1`,
                [req.user.id],
            );
            let settings = settingsRows[0]?.settings ?? {};
            if (typeof settings === 'string') {
                try {
                    settings = JSON.parse(settings);
                } catch {
                    settings = {};
                }
            }
            const hw = settings.hardware || {};
            const printFormats = settings.printFormats || {};
            const printerConfig = erpPrint.resolveBillingPrinterConfig(hw);
            const session = bill.session && typeof bill.session === 'object' ? bill.session : {};
            const rates = {
                gold: session.goldPerG ?? session.gold_per_g ?? null,
                silver: session.silverPerG ?? session.silver_per_g ?? null,
            };
            const mode = String(req.body.mode || req.body.delivery || 'client').toLowerCase();
            const printerKind = String(req.body.printer || 'epson').toLowerCase();
            const sheetKind =
                printerKind === 'epson_sheet' ||
                printerKind === 'sheet' ||
                printerKind === 'l3310' ||
                printerKind === 'epson_l3310';

            const shopName = await loadResellerBusinessName(query, req.user.id);

            if (sheetKind) {
                const sheet = erpPrint.renderEstimateSheet(bill, printFormats, rates, hw, shopName);
                const paperOverride = String(req.body.paper_size || '').trim().toUpperCase();
                const tmpl = String(printFormats.estimateSheetTemplate || '');
                if (
                    ['A4', 'A5', 'A6', 'LETTER', 'HALFLETTER'].includes(paperOverride) &&
                    !/\bPAPER\b/i.test(tmpl)
                ) {
                    sheet.paper = paperOverride;
                }
                return res.json({
                    printed: false,
                    requiresClientPrint: true,
                    clientPrint: true,
                    printKind: 'sheet',
                    sheetText: sheet.text,
                    paper: sheet.paper,
                    marginMm: sheet.marginMm,
                    fontPt: sheet.fontPt,
                    fontName: sheet.fontName,
                    windowsPrinterName: sheet.windowsPrinterName,
                    message: `Sheet estimate ready for ${sheet.windowsPrinterName} on this PC.`,
                });
            }

            const escPos = erpPrint.renderEstimateEscPos(bill, printFormats, rates, shopName);
            const windowsPrinterName =
                printerKind === 'bills_banao' || printerKind === 'billsbanao'
                    ? erpPrint.resolveBillsBanaoWindowsPrinterName(hw)
                    : erpPrint.resolveBillingWindowsPrinterName(hw);
            const clientPayload = {
                escPosBase64: erpPrint.escPosToBase64(escPos),
                windowsPrinterName,
                clientPrint: true,
                requiresClientPrint: true,
            };

            if (mode !== 'network' && mode !== 'server') {
                return res.json({
                    ...clientPayload,
                    printed: false,
                    message: `Estimate ready for ${windowsPrinterName} on this PC.`,
                });
            }

            if (!printerConfig?.address) {
                return res.status(400).json({
                    error: 'Configure Epson billing printer in Hardware → Epson billing printer.',
                    ...clientPayload,
                });
            }

            if (printerConfig.type === 'network') {
                await labelPrinter.sendToNetworkPrinter(
                    escPos,
                    printerConfig.address,
                    printerConfig.port || 9100,
                );
                return res.json({
                    printed: true,
                    message: `Estimate sent to Epson at ${printerConfig.address}:${printerConfig.port || 9100}`,
                });
            }

            return res.status(400).json({
                error: 'Billing printer must be network (Epson TM) for server-side print, or use Windows printer on this PC.',
                ...clientPayload,
            });
        } catch (e) {
            console.error('erp print estimate:', e);
            res.status(500).json({ error: e.message || 'Estimate print failed' });
        }
    });
}

module.exports = {
    ensureResellerErpSchema,
    resellerErpEnabled,
    requireResellerErp,
    registerResellerErpRoutes,
};
