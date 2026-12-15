/**
 * Shadow-mode billing ledger (Hitesh / Jainav lanes) — separate from public GST bills.
 */

const { DEFAULT_SHADOW_SEQUENCE, getSessionOperator, requireErpOperatorAdmin } = require('./resellerErpOperators');
const {
    findSoldBarcodeConflicts,
    markPiecesShadowSold,
    restorePiecesFromShadowSold,
} = require('./resellerErpStockPieces');
const {
    createShadowCollectedCashLedgerEntry,
    deleteLedgerEntriesForShadowBills,
} = require('./resellerErpLedger');
const {
    linesNetFromPayload,
    resolveErpBillTotalFromPayload,
    ensureSessionNetTotalInr,
} = require('./erpBillTotalResolve');
const { normalizeErpBillLines } = require('./erpBillLinesLimit');
const { jainavMetalOwedGmFromLines, jainavMcOwedInrFromLines } = require('./erpJainavSettlement');
const {
    normalizeShadowSecretSequence,
    validateShadowSecretSequence,
    shadowSequencesEqual,
    checkShadowUnlockRateLimit,
    recordShadowUnlockFailure,
    clearShadowUnlockFailures,
} = require('./erpShadowSequence');

async function ensureShadowSchema(pool) {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS reseller_erp_shadow_bills (
            id SERIAL PRIMARY KEY,
            reseller_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            bill_number VARCHAR(64) NOT NULL,
            lane VARCHAR(16) NOT NULL,
            bill_type VARCHAR(32) NOT NULL DEFAULT 'sale',
            customer_id INTEGER REFERENCES reseller_erp_customers(id) ON DELETE SET NULL,
            customer_name VARCHAR(255),
            customer_gstin VARCHAR(20),
            payment_method VARCHAR(32),
            total_inr NUMERIC(14, 2) NOT NULL DEFAULT 0,
            status VARCHAR(32) NOT NULL DEFAULT 'completed',
            lines_json JSONB NOT NULL DEFAULT '[]'::jsonb,
            session_json JSONB DEFAULT NULL,
            notes TEXT,
            bill_date DATE NOT NULL DEFAULT CURRENT_DATE,
            created_by_operator_id INTEGER REFERENCES reseller_erp_operators(id) ON DELETE SET NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_reseller_erp_shadow_bills_reseller
            ON reseller_erp_shadow_bills (reseller_user_id, lane, bill_date DESC);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_reseller_erp_shadow_bills_number
            ON reseller_erp_shadow_bills (reseller_user_id, bill_number);
        CREATE TABLE IF NOT EXISTS reseller_erp_lane_estimate_archive (
            id SERIAL PRIMARY KEY,
            reseller_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            source_estimate_id INTEGER NOT NULL,
            bill_number VARCHAR(64) NOT NULL,
            customer_id INTEGER REFERENCES reseller_erp_customers(id) ON DELETE SET NULL,
            customer_name VARCHAR(255),
            total_inr NUMERIC(14, 2) NOT NULL DEFAULT 0,
            status VARCHAR(32) NOT NULL DEFAULT 'billed',
            lines_json JSONB NOT NULL DEFAULT '[]'::jsonb,
            session_json JSONB DEFAULT NULL,
            notes TEXT,
            bill_date DATE NOT NULL DEFAULT CURRENT_DATE,
            shadow_bill_id INTEGER REFERENCES reseller_erp_shadow_bills(id) ON DELETE SET NULL,
            shadow_bill_number VARCHAR(64),
            archived_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
            UNIQUE (reseller_user_id, source_estimate_id),
            UNIQUE (reseller_user_id, bill_number)
        );
        CREATE INDEX IF NOT EXISTS idx_lane_estimate_archive_reseller_date
            ON reseller_erp_lane_estimate_archive (reseller_user_id, bill_date DESC);
    `);
    await pool.query(`
        ALTER TABLE reseller_erp_ledger_entries
            ADD COLUMN IF NOT EXISTS metal_gm NUMERIC(14, 3);
    `).catch(() => {});
}

function trimStr(v, max = 255) {
    if (v == null) return null;
    const s = String(v).trim();
    return s ? s.slice(0, max) : null;
}

function parseDateOrNull(v) {
    if (!v) return null;
    const s = String(v).trim().slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

function mapShadowBill(row) {
    if (!row) return null;
    let lines = row.lines_json;
    if (typeof lines === 'string') {
        try { lines = JSON.parse(lines); } catch { lines = []; }
    }
    let session = row.session_json;
    if (typeof session === 'string') {
        try { session = JSON.parse(session); } catch { session = null; }
    }
    return {
        id: row.id,
        bill_number: row.bill_number,
        lane: row.lane,
        bill_type: row.bill_type,
        customer_id: row.customer_id,
        customer_name: row.customer_name,
        customer_gstin: row.customer_gstin,
        payment_method: row.payment_method,
        total_inr: Number(row.total_inr) || 0,
        status: row.status,
        lines,
        session,
        notes: row.notes,
        bill_date: row.bill_date,
        created_at: row.created_at,
        customer_gstin: row.customer_gstin,
        gst_enabled: false,
        shadow: true,
    };
}

async function findShadowBillByOfflineOpId(query, resellerUserId, opId) {
    const key = trimStr(opId, 80);
    if (!key) return null;
    const rows = await query(
        `SELECT * FROM reseller_erp_shadow_bills
         WHERE reseller_user_id = $1 AND session_json->>'offlineOpId' = $2
         LIMIT 1`,
        [resellerUserId, key],
    );
    return rows[0] ? mapShadowBill(rows[0]) : null;
}

function hasValidGstin(gst) {
    const s = String(gst || '').trim().toUpperCase();
    return /^[0-9]{2}[A-Z0-9]{13}$/.test(s);
}

function inferPaymentMethodFromSession(session, fallback) {
    const explicit = session?.paymentMethod || session?.payment_method || fallback;
    if (explicit) return String(explicit).trim().toLowerCase();
    const cash = Number(session?.cashAmountInr);
    const online = Number(session?.onlineAmountInr);
    const card = Number(session?.cardAmountInr);
    if (Number.isFinite(cash) && Number.isFinite(online) && cash > 0 && online > 0) return 'mixed';
    if (Number.isFinite(online) && online > 0) return 'upi';
    if (Number.isFinite(card) && card > 0) return 'card';
    if (Number.isFinite(cash) && cash > 0) return 'cash';
    /** Do not default to cash — that incorrectly routed Bank sales into Jainav. */
    return 'bank';
}

function classifyLane({ paymentMethod, laneOverride, session }) {
    const lane = String(laneOverride || '').trim().toLowerCase();
    if (lane === 'jainav' || lane === 'hitesh') return lane;
    const pay = String(paymentMethod || '').trim().toLowerCase();
    if (pay === 'cash') {
        const collected = session?.collectedAmountInr ?? session?.collected_amount_inr;
        if (collected != null && String(collected).trim() !== '' && Number.isFinite(Number(collected))) {
            return 'jainav';
        }
        return 'hitesh';
    }
    /** Bank / UPI / card / mixed without Jainav unlock stay on Hitesh lane when routed to shadow. */
    return 'hitesh';
}

async function createShadowBillFromBillingPayload(query, resellerUserId, body, operatorId, opts = {}) {
    const linesRaw = normalizeErpBillLines(body.lines);
    const sessionObj =
        body.session && typeof body.session === 'object'
            ? ensureSessionNetTotalInr(body, linesRaw)
            : ensureSessionNetTotalInr({ ...body, session: {} }, linesRaw);
    body.session = sessionObj;
    if (String(body.bill_type || 'sale').toLowerCase() === 'sale') {
        try {
            const { attachResolvedCustomerToBillBody } = require('./erpCustomerResolve');
            await attachResolvedCustomerToBillBody(query, resellerUserId, body);
        } catch (cre) {
            console.warn('shadow bill customer resolve:', cre.message);
        }
    }
    const billTypeEarly = trimStr(body.bill_type, 32) || 'sale';
    let total = resolveErpBillTotalFromPayload(body, linesRaw, billTypeEarly, {
        shadowSaleUsesCollected: false,
    });
    const offlineOpId = trimStr(sessionObj.offlineOpId || body.offline_op_id, 80);
    if (offlineOpId) {
        const existing = await query(
            `SELECT * FROM reseller_erp_shadow_bills
             WHERE reseller_user_id = $1 AND session_json->>'offlineOpId' = $2
             LIMIT 1`,
            [resellerUserId, offlineOpId],
        );
        if (existing.length) {
            return { bill: mapShadowBill(existing[0]), lane: existing[0].lane, replayed: true };
        }
    }
    const collectedRaw = sessionObj.collectedAmountInr ?? sessionObj.collected_amount_inr;
    const collectedN = collectedRaw != null && String(collectedRaw).trim() !== '' ? Number(collectedRaw) : NaN;
    if (Number.isFinite(collectedN) && collectedN > 0) {
        sessionObj.collectedAmountInr = collectedN;
    }
    const customerGstin = trimStr(sessionObj.customerGst || body.customer_gstin, 20);
    const paymentMethod = inferPaymentMethodFromSession(sessionObj, body.payment_method);
    const lane = classifyLane({
        paymentMethod,
        laneOverride: body.lane,
        session: sessionObj,
    });
    const statusRaw = trimStr(body.status, 32) || 'completed';
    const status = statusRaw.toLowerCase();
    const billType = trimStr(body.bill_type, 32) || 'sale';
    const barcodes = linesRaw.map((l) => (l.barcode || l.code || '').trim()).filter(Boolean);
    const skipStock = opts.skipStock === true;
    if (!skipStock && billType === 'sale' && ['completed', 'paid', 'final'].includes(status)) {
        const conflicts = await findSoldBarcodeConflicts(query, resellerUserId, barcodes);
        if (conflicts.length) {
            const err = new Error('One or more items are already sold');
            err.status = 409;
            err.conflicts = conflicts;
            throw err;
        }
    }
    const billNumber =
        billType === 'sale'
            ? await nextShadowBillNumber(query, resellerUserId)
            : await nextShadowReturnNumber(query, resellerUserId);
    sessionObj.ledgerScope = 'lane';
    sessionObj.gstEnabled = false;
    const sessionJson = JSON.stringify(sessionObj);
    const rows = await query(
        `INSERT INTO reseller_erp_shadow_bills (
            reseller_user_id, bill_number, lane, bill_type, customer_id, customer_name,
            customer_gstin, payment_method, total_inr, status, lines_json, session_json,
            notes, bill_date, created_by_operator_id
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12::jsonb,$13,$14,$15)
         RETURNING *`,
        [
            resellerUserId,
            billNumber,
            lane,
            billType,
            body.customer_id != null ? parseInt(String(body.customer_id), 10) || null : null,
            trimStr(body.customer_name, 255),
            customerGstin,
            paymentMethod,
            Math.round(total * 100) / 100,
            trimStr(body.status, 32) || 'completed',
            JSON.stringify(linesRaw),
            sessionJson,
            trimStr(body.notes, 2000),
            parseDateOrNull(body.bill_date) || new Date().toISOString().slice(0, 10),
            operatorId || null,
        ],
    );
    const bill = mapShadowBill(rows[0]);
    if (!skipStock && billType === 'sale' && ['completed', 'paid', 'final'].includes(status)) {
        await markPiecesShadowSold(query, resellerUserId, linesRaw, bill.id);
        if (saleIsCashCollected(sessionObj)) {
            try {
                await createShadowCollectedCashLedgerEntry(query, resellerUserId, bill);
            } catch (le) {
                console.warn('erp shadow cash received:', le.message);
            }
        }
        // Metal / MC settlement is recorded in Lane Ledger (Add payment), not at bill save.
        const sourceEstimateId =
            body.source_estimate_id != null ? parseInt(String(body.source_estimate_id), 10) : null;
        const sourceEstimateIdsRaw = Array.isArray(body.source_estimate_ids) ? body.source_estimate_ids : [];
        const sourceEstimateIds = [
            ...new Set(
                [
                    ...(Number.isFinite(sourceEstimateId) && sourceEstimateId > 0 ? [sourceEstimateId] : []),
                    ...sourceEstimateIdsRaw
                        .map((v) => parseInt(String(v), 10))
                        .filter((n) => Number.isFinite(n) && n > 0),
                ].map((n) => Number(n)),
            ),
        ];
        for (const estId of sourceEstimateIds) {
            await markEstimateBilledToShadow(query, resellerUserId, estId, bill);
        }
    }
    if (
        (billType === 'sales_return' || billType === 'credit') &&
        ['completed', 'paid', 'final', 'issued'].includes(status)
    ) {
        await restorePiecesFromShadowSold(query, resellerUserId, linesRaw);
    }
    return { bill, lane };
}

/** Estimates billed only via lane / Jainav — hidden from normal books (not GST sale bills). */
function isEstimateHiddenFromOfficialBooks(row) {
    if (!row || String(row.bill_type || '').toLowerCase() !== 'estimate') return false;
    const session = parseSessionJson(row.session_json);
    if (String(session.billedViaLedger || '').toLowerCase() === 'true') return true;
    const status = String(row.status || 'draft').toLowerCase();
    if (status !== 'billed') return false;
    const saleId = session.billedSaleBillId;
    const saleNo = session.billedSaleBillNumber;
    const hasGstSaleLink =
        (saleId != null && String(saleId).trim() !== '') ||
        (saleNo != null && String(saleNo).trim() !== '');
    return !hasGstSaleLink;
}

function sqlExcludeEstimatesHiddenFromOfficialBooks() {
    return ` AND NOT (
        bill_type = 'estimate' AND (
            COALESCE(session_json->>'billedViaLedger', '') = 'true'
            OR (
                LOWER(COALESCE(status, 'draft')) = 'billed'
                AND COALESCE(TRIM(session_json->>'billedSaleBillId'), '') = ''
                AND COALESCE(TRIM(session_json->>'billedSaleBillNumber'), '') = ''
            )
        )
    )`;
}

async function purgeAllLedgerLinkedEstimates(query, resellerUserId) {
    return query(
        `DELETE FROM reseller_erp_bills
         WHERE reseller_user_id = $1
           AND bill_type = 'estimate'
           AND (
             COALESCE(session_json->>'billedViaLedger', '') = 'true'
             OR (
               LOWER(COALESCE(status, 'draft')) = 'billed'
               AND COALESCE(TRIM(session_json->>'billedSaleBillId'), '') = ''
               AND COALESCE(TRIM(session_json->>'billedSaleBillNumber'), '') = ''
             )
           )
         RETURNING id`,
        [resellerUserId],
    );
}

function mapLaneEstimateArchiveRow(row) {
    if (!row) return null;
    let lines = row.lines_json;
    if (typeof lines === 'string') {
        try {
            lines = JSON.parse(lines);
        } catch {
            lines = [];
        }
    }
    let session = row.session_json;
    if (typeof session === 'string') {
        try {
            session = JSON.parse(session);
        } catch {
            session = null;
        }
    }
    return {
        id: row.id,
        archive_id: row.id,
        source_estimate_id: row.source_estimate_id,
        bill_number: row.bill_number,
        bill_type: 'estimate',
        customer_id: row.customer_id,
        customer_name: row.customer_name,
        total_inr: Number(row.total_inr) || 0,
        status: row.status || 'billed',
        lines: Array.isArray(lines) ? lines : [],
        session: session && typeof session === 'object' ? session : null,
        notes: row.notes,
        bill_date: row.bill_date,
        shadow_bill_id: row.shadow_bill_id,
        shadow_bill_number: row.shadow_bill_number,
        archived_at: row.archived_at,
        lane_archived: true,
    };
}

async function archiveLaneEstimateRow(query, resellerUserId, estRow, shadowBill) {
    const sourceId = parseInt(String(estRow.id), 10);
    if (!Number.isFinite(sourceId) || sourceId <= 0) return;
    const shadowId = shadowBill && shadowBill.id != null ? parseInt(String(shadowBill.id), 10) : null;
    const shadowNumber = shadowBill && shadowBill.bill_number ? trimStr(shadowBill.bill_number, 64) : null;
    let session = estRow.session_json;
    if (typeof session === 'string') {
        try {
            session = JSON.parse(session);
        } catch {
            session = {};
        }
    }
    const sessionObj = session && typeof session === 'object' ? { ...session } : {};
    delete sessionObj.billedShadowBillId;
    delete sessionObj.billedShadowBillNumber;
    delete sessionObj.billedViaLedger;
    await query(
        `INSERT INTO reseller_erp_lane_estimate_archive (
            reseller_user_id, source_estimate_id, bill_number, customer_id, customer_name,
            total_inr, status, lines_json, session_json, notes, bill_date,
            shadow_bill_id, shadow_bill_number
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10,$11,$12,$13)
         ON CONFLICT (reseller_user_id, source_estimate_id) DO UPDATE SET
            shadow_bill_id = COALESCE(EXCLUDED.shadow_bill_id, reseller_erp_lane_estimate_archive.shadow_bill_id),
            shadow_bill_number = COALESCE(EXCLUDED.shadow_bill_number, reseller_erp_lane_estimate_archive.shadow_bill_number),
            archived_at = NOW()`,
        [
            resellerUserId,
            sourceId,
            trimStr(estRow.bill_number, 64),
            estRow.customer_id,
            trimStr(estRow.customer_name, 255),
            Number(estRow.total_inr) || 0,
            trimStr(estRow.status, 32) || 'billed',
            typeof estRow.lines_json === 'string'
                ? estRow.lines_json
                : JSON.stringify(estRow.lines_json || []),
            JSON.stringify(sessionObj),
            trimStr(estRow.notes, 2000),
            estRow.bill_date,
            Number.isFinite(shadowId) && shadowId > 0 ? shadowId : null,
            shadowNumber,
        ],
    );
    if (Number.isFinite(shadowId) && shadowId > 0) {
        const patch = {
            sourceEstimateId: sourceId,
            sourceEstimateNumber: trimStr(estRow.bill_number, 64) || null,
            estimateArchivedToLaneAt: new Date().toISOString(),
            estimateBillDate: estRow.bill_date,
        };
        await query(
            `UPDATE reseller_erp_shadow_bills
             SET session_json = COALESCE(session_json, '{}'::jsonb) || $3::jsonb
             WHERE id = $1 AND reseller_user_id = $2`,
            [shadowId, resellerUserId, JSON.stringify(patch)],
        );
    }
}

async function backfillLaneEstimateArchivesFromShadow(query, resellerUserId) {
    const rows = await query(
        `SELECT sb.* FROM reseller_erp_shadow_bills sb
         WHERE sb.reseller_user_id = $1
           AND COALESCE(sb.session_json->>'sourceEstimateNumber', '') <> ''
           AND NOT EXISTS (
             SELECT 1 FROM reseller_erp_lane_estimate_archive a
             WHERE a.reseller_user_id = sb.reseller_user_id
               AND UPPER(a.bill_number) = UPPER(COALESCE(sb.session_json->>'sourceEstimateNumber', ''))
           )`,
        [resellerUserId],
    );
    for (const sb of rows) {
        const session = parseSessionJson(sb.session_json);
        const billNumber = trimStr(session.sourceEstimateNumber, 64);
        const sourceId = parseInt(String(session.sourceEstimateId || ''), 10);
        if (!billNumber) continue;
        const estDate =
            parseDateOrNull(session.estimateBillDate) ||
            parseDateOrNull(sb.bill_date) ||
            new Date().toISOString().slice(0, 10);
        await query(
            `INSERT INTO reseller_erp_lane_estimate_archive (
                reseller_user_id, source_estimate_id, bill_number, customer_id, customer_name,
                total_inr, status, lines_json, session_json, notes, bill_date,
                shadow_bill_id, shadow_bill_number
             ) VALUES ($1,$2,$3,$4,$5,$6,'billed',$7::jsonb,$8::jsonb,$9,$10,$11,$12)
             ON CONFLICT (reseller_user_id, bill_number) DO NOTHING`,
            [
                resellerUserId,
                Number.isFinite(sourceId) && sourceId > 0 ? sourceId : -sb.id,
                billNumber,
                sb.customer_id,
                trimStr(sb.customer_name, 255),
                Number(sb.total_inr) || 0,
                JSON.stringify(sb.lines_json || []),
                JSON.stringify({ backfilledFromShadowBill: true }),
                trimStr(sb.notes, 2000),
                estDate,
                sb.id,
                trimStr(sb.bill_number, 64),
            ],
        ).catch(() => {});
    }
}

async function markEstimateBilledToShadow(query, resellerUserId, sourceEstimateId, shadowBill) {
    const sourceId = parseInt(String(sourceEstimateId), 10);
    if (!Number.isFinite(sourceId) || sourceId <= 0) return;
    const estRows = await query(
        `SELECT * FROM reseller_erp_bills
         WHERE id = $1 AND reseller_user_id = $2 LIMIT 1`,
        [sourceId, resellerUserId],
    );
    if (!estRows.length || String(estRows[0].bill_type || '').toLowerCase() !== 'estimate') return;
    const est = estRows[0];
    await archiveLaneEstimateRow(query, resellerUserId, est, shadowBill);
    await query(
        `DELETE FROM reseller_erp_bills
         WHERE id = $1 AND reseller_user_id = $2 AND bill_type = 'estimate'`,
        [sourceId, resellerUserId],
    );
}

async function markEstimateBilledViaLedger(query, resellerUserId, sourceEstimateId) {
    await markEstimateBilledToShadow(query, resellerUserId, sourceEstimateId, {
        id: null,
        bill_number: null,
    });
}

function parseSessionJson(raw) {
    if (!raw) return {};
    if (typeof raw === 'object') return raw;
    try {
        return JSON.parse(raw);
    } catch {
        return {};
    }
}

function mapOfficialGstSaleToHiteshRow(row) {
    const session = parseSessionJson(row.session_json);
    let lines = row.lines_json;
    if (typeof lines === 'string') {
        try {
            lines = JSON.parse(lines);
        } catch {
            lines = [];
        }
    }
    return {
        id: `gst-${row.id}`,
        bill_number: row.bill_number,
        lane: 'hitesh',
        bill_type: 'sale',
        customer_id: row.customer_id,
        customer_name: row.customer_name,
        customer_gstin: trimStr(session.customerGst, 20),
        payment_method: 'gst',
        total_inr: Number(row.total_inr) || 0,
        status: row.status,
        lines: Array.isArray(lines) ? lines : [],
        session,
        notes: row.notes,
        bill_date: row.bill_date,
        created_at: row.created_at,
        source: 'official_gst',
    };
}

async function loadOfficialGstSalesAsHitesh(query, resellerUserId, from, to) {
    const rows = await query(
        `SELECT id, bill_number, bill_type, customer_id, customer_name, total_inr, status,
                lines_json, session_json, notes, bill_date, created_at
         FROM reseller_erp_bills
         WHERE reseller_user_id = $1
           AND bill_type = 'sale'
           AND LOWER(status) IN ('completed', 'paid', 'final')
           AND bill_date >= $2
           AND bill_date <= $3
         ORDER BY bill_date, id`,
        [resellerUserId, from, to || from],
    );
    return rows.map(mapOfficialGstSaleToHiteshRow);
}

async function loadUnifiedLaneBills(query, resellerUserId, { lane, from, to }) {
    const dateFrom = from || new Date().toISOString().slice(0, 10);
    const dateTo = to || dateFrom;
    const params = [resellerUserId, dateFrom, dateTo];
    let sql = `SELECT * FROM reseller_erp_shadow_bills
               WHERE reseller_user_id = $1 AND bill_date >= $2 AND bill_date <= $3`;
    if (lane === 'hitesh' || lane === 'jainav') {
        params.push(lane);
        sql += ` AND lane = $${params.length}`;
    }
    sql += ' ORDER BY bill_date, id';
    const shadowRows = await query(sql, params);
    const shadowBills = shadowRows.map(mapShadowBill);
    if (lane === 'jainav') return shadowBills;
    const gstBills = await loadOfficialGstSalesAsHitesh(query, resellerUserId, dateFrom, dateTo);
    if (lane === 'hitesh') return [...gstBills, ...shadowBills.filter((b) => b.lane === 'hitesh')];
    return [...gstBills, ...shadowBills];
}

async function loadUnifiedLaneSummary(query, resellerUserId, from) {
    const dateFrom = from || new Date().toISOString().slice(0, 10);
    const rows = await query(
        `SELECT lane, COUNT(*)::int AS count, COALESCE(SUM(total_inr),0)::float AS total
         FROM reseller_erp_shadow_bills
         WHERE reseller_user_id = $1 AND bill_date = $2
         GROUP BY lane`,
        [resellerUserId, dateFrom],
    );
    const summary = { hitesh: { count: 0, total: 0 }, jainav: { count: 0, total: 0 } };
    for (const r of rows) {
        if (r.lane === 'hitesh' || r.lane === 'jainav') {
            summary[r.lane] = { count: r.count, total: r.total };
        }
    }
    const gstBills = await loadOfficialGstSalesAsHitesh(query, resellerUserId, dateFrom, dateFrom);
    for (const b of gstBills) {
        summary.hitesh.count += 1;
        summary.hitesh.total += b.total_inr || 0;
    }
    return summary;
}

async function purgeLedgerLinkedEstimates(query, resellerUserId, from, to) {
    const params = [resellerUserId, from];
    let sql = `DELETE FROM reseller_erp_bills
               WHERE reseller_user_id = $1
                 AND bill_type = 'estimate'
                 AND (
                   COALESCE(session_json->>'billedViaLedger', '') = 'true'
                   OR (
                     LOWER(status) = 'billed'
                     AND session_json->>'billedSaleBillNumber' IS NULL
                     AND session_json->>'billedSaleBillId' IS NULL
                   )
                 )
                 AND bill_date >= $2`;
    if (to) {
        params.push(to);
        sql += ` AND bill_date <= $${params.length}`;
    }
    sql += ' RETURNING id';
    return query(sql, params);
}

async function loadShadowSettings(query, resellerUserId) {
    const rows = await query(
        `SELECT settings FROM reseller_erp_settings WHERE reseller_user_id = $1 LIMIT 1`,
        [resellerUserId],
    );
    let settings = rows[0]?.settings ?? {};
    if (typeof settings === 'string') {
        try { settings = JSON.parse(settings); } catch { settings = {}; }
    }
    const shadow = settings.shadow && typeof settings.shadow === 'object' ? settings.shadow : {};
    return {
        secretSequence: normalizeShadowSecretSequence(shadow.secretSequence || DEFAULT_SHADOW_SEQUENCE),
        companies: {
            hitesh: { label: shadow?.companies?.hitesh?.label || 'Hitesh', note: shadow?.companies?.hitesh?.note || 'GST & online payments' },
            jainav: { label: shadow?.companies?.jainav?.label || 'Jainav', note: shadow?.companies?.jainav?.note || 'Cash / no GST' },
        },
    };
}

async function nextShadowBillNumber(query, resellerUserId) {
    const now = new Date();
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const yy = String(now.getFullYear() % 100).padStart(2, '0');
    const billPrefix = `SCB${mm}${yy}-`;
    const rows = await query(
        `SELECT bill_number FROM reseller_erp_shadow_bills
         WHERE reseller_user_id = $1 AND bill_number LIKE $2
         ORDER BY id DESC LIMIT 1`,
        [resellerUserId, `${billPrefix}%`],
    );
    let seq = 1;
    if (rows.length) {
        const m = String(rows[0].bill_number).match(/-(\d+)$/);
        if (m) seq = parseInt(m[1], 10) + 1;
    }
    return `${billPrefix}${seq}`;
}

async function nextShadowReturnNumber(query, resellerUserId) {
    const now = new Date();
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const yy = String(now.getFullYear() % 100).padStart(2, '0');
    const billPrefix = `JSR${mm}${yy}-`;
    const rows = await query(
        `SELECT bill_number FROM reseller_erp_shadow_bills
         WHERE reseller_user_id = $1 AND bill_number LIKE $2
         ORDER BY id DESC LIMIT 1`,
        [resellerUserId, `${billPrefix}%`],
    );
    let seq = 1;
    if (rows.length) {
        const m = String(rows[0].bill_number).match(/-(\d+)$/);
        if (m) seq = parseInt(m[1], 10) + 1;
    }
    return `${billPrefix}${seq}`;
}

function shouldRouteReturnToShadowLedger(sessionObj, shadowUnlocked) {
    if (shadowUnlocked !== true) return false;
    const session = sessionObj && typeof sessionObj === 'object' ? sessionObj : {};
    return String(session.ledgerScope || '').toLowerCase() === 'lane';
}

async function listShadowDocuments(query, resellerUserId, opts = {}) {
    const billType = String(opts.billType || 'sale').trim().toLowerCase() || 'sale';
    const from = parseDateOrNull(opts.from);
    const to = parseDateOrNull(opts.to);
    const onDate = parseDateOrNull(opts.on);
    const q = String(opts.q || '').trim();
    const customerId = parseInt(String(opts.customerId || ''), 10);
    const params = [resellerUserId];
    let sql = `SELECT * FROM reseller_erp_shadow_bills WHERE reseller_user_id = $1 AND lane = 'jainav'`;
    if (billType === 'sales_return') {
        sql += ` AND LOWER(bill_type) IN ('sales_return', 'credit', 'debit')`;
    } else {
        params.push(billType);
        sql += ` AND LOWER(bill_type) = $${params.length}`;
    }
    if (Number.isFinite(customerId) && customerId > 0) {
        params.push(customerId);
        sql += ` AND customer_id = $${params.length}`;
    }
    if (onDate) {
        params.push(onDate);
        sql += ` AND bill_date = $${params.length}::date`;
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
        sql += ` AND (
            bill_number ILIKE $${params.length}
            OR COALESCE(customer_name,'') ILIKE $${params.length}
        )`;
    }
    sql += ' ORDER BY bill_date DESC, id DESC LIMIT 500';
    const rows = await query(sql, params);
    return rows.map(mapShadowBill);
}

async function deleteShadowBillCascade(query, resellerUserId, existingBill) {
    const t = String(existingBill.bill_type || '').toLowerCase();
    const st = String(existingBill.status || '').toLowerCase();
    try {
        if ((t === 'sales_return' || t === 'credit') && ['completed', 'paid', 'final', 'issued'].includes(st)) {
            const sourceId = (existingBill.lines || [])
                .map((l) => parseInt(String(l.source_bill_id || l.sourceBillId || ''), 10))
                .find((n) => Number.isFinite(n) && n > 0);
            await markPiecesShadowSold(
                query,
                resellerUserId,
                existingBill.lines,
                sourceId || existingBill.id,
            );
        } else if (t === 'sale' && ['completed', 'paid', 'final', 'issued'].includes(st)) {
            await restorePiecesFromShadowSold(query, resellerUserId, existingBill.lines);
        }
    } catch (re) {
        console.warn('erp shadow bill delete stock:', re.message);
    }
    try {
        await deleteLedgerEntriesForShadowBills(
            query,
            resellerUserId,
            [existingBill.id],
            [existingBill.bill_number],
        );
    } catch (le) {
        console.warn('erp shadow bill delete ledger:', le.message);
    }
    const rows = await query(
        `DELETE FROM reseller_erp_shadow_bills
         WHERE reseller_user_id = $1 AND id = $2
         RETURNING id`,
        [resellerUserId, existingBill.id],
    );
    try {
        const { recomputeRunningTagBalances } = require('./resellerErpRunningTags');
        await recomputeRunningTagBalances(query, resellerUserId, { includeAllSales: true });
    } catch (rt) {
        console.warn('erp running tags after shadow bill delete:', rt.message);
    }
    return rows.length;
}

function requireShadowUnlocked() {
    return (req, res, next) => {
        const op = getSessionOperator(req);
        if (!op || op.role !== 'admin' || !op.shadowAccess) {
            return res.status(403).json({ error: 'Access denied' });
        }
        if (!req.session?.shadowUnlocked) {
            return res.status(403).json({ error: 'Locked', code: 'INTERNAL_LOCKED' });
        }
        req.erpOperator = op;
        next();
    };
}

function csvEscape(v) {
    const s = v == null ? '' : String(v);
    if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
}

function billsToCsv(bills) {
    const headers = [
        'bill_number', 'lane', 'bill_date', 'customer_name', 'customer_gstin',
        'payment_method', 'total_inr', 'status', 'lines_count', 'notes',
    ];
    const rows = bills.map((b) => [
        b.bill_number,
        b.lane,
        b.bill_date,
        b.customer_name || '',
        b.customer_gstin || '',
        b.payment_method || '',
        b.total_inr,
        b.status,
        Array.isArray(b.lines) ? b.lines.length : 0,
        b.notes || '',
    ]);
    return [headers.join(','), ...rows.map((r) => r.map(csvEscape).join(','))].join('\r\n');
}

const WEIGHT_RANGE_BUCKETS = [
    { label: '0–50 g', min: 0, max: 50 },
    { label: '50–100 g', min: 50, max: 100 },
    { label: '100–200 g', min: 100, max: 200 },
    { label: '200–500 g', min: 200, max: 500 },
    { label: '500 g+', min: 500, max: Infinity },
];

function mapStockPieceRow(row) {
    const w = Number(row.avg_weight) || 0;
    return {
        id: row.id,
        barcode: row.barcode,
        sku: row.sku || '',
        style_code: row.style_code || '',
        product_name: row.product_name || '',
        size: row.size || '',
        avg_weight: w,
        gross_weight: row.gross_weight != null ? Number(row.gross_weight) : null,
        purity: row.purity != null ? Number(row.purity) : null,
        wastage_pct: row.wastage_pct != null ? Number(row.wastage_pct) : null,
        mc_rate: row.mc_rate != null ? Number(row.mc_rate) : null,
        mc_type: row.mc_type || '',
        pcs: row.pcs != null ? Number(row.pcs) : 1,
        metal_type: row.metal_type || '',
        item_code: row.item_code || '',
        status: row.status,
        floor_id: row.floor_id || null,
        box_id: row.box_id || null,
        rfid_tag: row.rfid_tag || '',
    };
}

function parseReportList(raw) {
    if (Array.isArray(raw)) return raw.map((s) => String(s || '').trim()).filter(Boolean);
    return String(raw || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
}

function applyStockReportFilters(sql, params, { styleCode, styleCodes, skus, metals }) {
    const styles = [
        ...parseReportList(styleCodes),
        ...(styleCode ? [String(styleCode).trim()] : []),
    ].filter(Boolean);
    if (styles.length) {
        params.push(styles.map((s) => s.toUpperCase()));
        sql += ` AND UPPER(TRIM(style_code)) = ANY($${params.length})`;
    }
    const skuList = parseReportList(skus);
    if (skuList.length) {
        const plain = [];
        const pairs = [];
        for (const raw of skuList) {
            const idx = raw.indexOf('::');
            if (idx > 0) {
                pairs.push({
                    style: raw.slice(0, idx).trim().toUpperCase(),
                    sku: raw.slice(idx + 2).trim().toUpperCase(),
                });
            } else {
                plain.push(raw.toUpperCase());
            }
        }
        const parts = [];
        if (plain.length) {
            params.push(plain);
            parts.push(`UPPER(TRIM(sku)) = ANY($${params.length})`);
        }
        for (const pair of pairs) {
            params.push(pair.style);
            params.push(pair.sku);
            parts.push(
                `(UPPER(TRIM(style_code)) = $${params.length - 1} AND UPPER(TRIM(sku)) = $${params.length})`,
            );
        }
        if (parts.length) sql += ` AND (${parts.join(' OR ')})`;
    }
    const metalList = parseReportList(metals);
    if (metalList.length) {
        params.push(metalList.map((m) => m.toUpperCase()));
        sql += ` AND UPPER(TRIM(COALESCE(metal_type, ''))) = ANY($${params.length})`;
    }
    return sql;
}

async function loadStockPiecesForReport(query, resellerUserId, { styleCode, styleCodes, skus, metals, status }) {
    const params = [resellerUserId];
    let sql = `SELECT id, barcode, sku, style_code, product_name, size, avg_weight, gross_weight,
                      purity, wastage_pct, mc_rate, mc_type, pcs, metal_type, item_code, status,
                      floor_id, box_id, rfid_tag
               FROM reseller_erp_stock_pieces
               WHERE reseller_user_id = $1`;
    const st = String(status || 'in_stock').trim().toLowerCase();
    if (st && st !== 'all') {
        if (st === 'in_stock' || st === 'available') {
            sql += ` AND status = 'in_stock'`;
        } else if (st === 'sold') {
            sql += ` AND status IN ('sold', 'shadow_sold', 'lane')`;
        } else {
            params.push(st);
            sql += ` AND LOWER(status) = $${params.length}`;
        }
    }
    sql = applyStockReportFilters(sql, params, { styleCode, styleCodes, skus, metals });
    sql += ` ORDER BY style_code NULLS LAST, sku NULLS LAST, barcode ASC`;
    const rows = await query(sql, params);
    return rows.map((r) => {
        const mapped = mapStockPieceRow(r);
        if (mapped.status === 'shadow_sold' || mapped.status === 'lane') {
            mapped.status = 'sold';
        }
        return mapped;
    });
}

async function countLaneReservedForReport(query, resellerUserId, { styleCode, styleCodes, skus, metals }) {
    const params = [resellerUserId];
    let sql = `SELECT COUNT(*)::int AS count,
                      COALESCE(SUM(COALESCE(avg_weight, 0)), 0)::float AS total_weight
               FROM reseller_erp_stock_pieces
               WHERE reseller_user_id = $1 AND status IN ('shadow_sold', 'lane')`;
    sql = applyStockReportFilters(sql, params, { styleCode, styleCodes, skus, metals });
    const rows = await query(sql, params);
    const count = rows[0]?.count ?? 0;
    const totalWeight = Number(rows[0]?.total_weight) || 0;
    return {
        count,
        total_weight_g: Math.round(totalWeight * 1000) / 1000,
    };
}

function buildStockSummary(pieces) {
    const weights = pieces.map((p) => p.avg_weight || 0).filter((w) => w > 0);
    const totalWeight = weights.reduce((s, w) => s + w, 0);
    const totalPcs = pieces.reduce((s, p) => s + (p.pcs || 1), 0);
    const byStyle = {};
    const bySku = {};
    const byMetal = {};
    for (const p of pieces) {
        const style = p.style_code || '(no style)';
        const sku = p.sku || '(no sku)';
        const metal = String(p.metal_type || '').trim() || '(no metal)';
        if (!byStyle[style]) byStyle[style] = { style_code: style, count: 0, total_weight: 0, skus: new Set() };
        byStyle[style].count += 1;
        byStyle[style].total_weight += p.avg_weight || 0;
        byStyle[style].skus.add(sku);
        const skuKey = `${style}::${sku}`;
        if (!bySku[skuKey]) bySku[skuKey] = { style_code: style, sku, count: 0, total_weight: 0 };
        bySku[skuKey].count += 1;
        bySku[skuKey].total_weight += p.avg_weight || 0;
        if (!byMetal[metal]) byMetal[metal] = { metal_type: metal, count: 0, total_weight: 0 };
        byMetal[metal].count += 1;
        byMetal[metal].total_weight += p.avg_weight || 0;
    }
    const weightRanges = WEIGHT_RANGE_BUCKETS.map((b) => ({
        label: b.label,
        count: pieces.filter((p) => {
            const w = p.avg_weight || 0;
            return w >= b.min && (b.max === Infinity ? true : w < b.max);
        }).length,
    }));
    return {
        total_pieces: pieces.length,
        total_pcs: totalPcs,
        total_weight_g: Math.round(totalWeight * 1000) / 1000,
        average_weight_g: pieces.length ? Math.round((totalWeight / pieces.length) * 1000) / 1000 : 0,
        min_weight_g: weights.length ? Math.min(...weights) : 0,
        max_weight_g: weights.length ? Math.max(...weights) : 0,
        weight_ranges: weightRanges,
        by_style: Object.values(byStyle).map((s) => ({
            style_code: s.style_code,
            count: s.count,
            total_weight_g: Math.round(s.total_weight * 1000) / 1000,
            avg_weight_g: s.count ? Math.round((s.total_weight / s.count) * 1000) / 1000 : 0,
            sku_count: s.skus.size,
        })).sort((a, b) => a.style_code.localeCompare(b.style_code)),
        by_sku: Object.values(bySku).map((s) => ({
            style_code: s.style_code,
            sku: s.sku,
            count: s.count,
            total_weight_g: Math.round(s.total_weight * 1000) / 1000,
            avg_weight_g: s.count ? Math.round((s.total_weight / s.count) * 1000) / 1000 : 0,
        })).sort((a, b) => `${a.style_code}/${a.sku}`.localeCompare(`${b.style_code}/${b.sku}`)),
        by_metal: Object.values(byMetal).map((s) => ({
            metal_type: s.metal_type,
            count: s.count,
            total_weight_g: Math.round(s.total_weight * 1000) / 1000,
            avg_weight_g: s.count ? Math.round((s.total_weight / s.count) * 1000) / 1000 : 0,
        })).sort((a, b) => a.metal_type.localeCompare(b.metal_type)),
    };
}

function stockReportHtml({ reportType, summary, pieces, filters, generatedAt }) {
    const title = reportType === 'summary' ? 'Stock Summary Report' : 'Stock Detailed Report';
    const filterLine = [
        filters.styleCode ? `Style: ${filters.styleCode}` : null,
        filters.skus?.length ? `SKU: ${filters.skus.join(', ')}` : null,
        `Status: ${filters.status || 'in_stock'}`,
    ].filter(Boolean).join(' · ');
    let body = '';
    if (reportType === 'summary' && summary) {
        body += `<h2>Totals</h2><table border="1" cellpadding="6" cellspacing="0" style="border-collapse:collapse;width:100%;font-size:12px">
<tr><td>Pieces</td><td>${summary.total_pieces}</td></tr>
<tr><td>Total weight (g)</td><td>${summary.total_weight_g}</td></tr>
<tr><td>Average weight (g)</td><td>${summary.average_weight_g}</td></tr>
<tr><td>Min / Max (g)</td><td>${summary.min_weight_g} / ${summary.max_weight_g}</td></tr>
</table>`;
        body += `<h2>Weight ranges</h2><table border="1" cellpadding="6" cellspacing="0" style="border-collapse:collapse;width:100%;font-size:12px"><tr><th>Range</th><th>Count</th></tr>`;
        for (const r of summary.weight_ranges) {
            body += `<tr><td>${r.label}</td><td>${r.count}</td></tr>`;
        }
        body += '</table>';
        body += `<h2>By style</h2><table border="1" cellpadding="6" cellspacing="0" style="border-collapse:collapse;width:100%;font-size:11px"><tr><th>Style</th><th>Count</th><th>Total g</th><th>Avg g</th><th>SKUs</th></tr>`;
        for (const s of summary.by_style) {
            body += `<tr><td>${s.style_code}</td><td>${s.count}</td><td>${s.total_weight_g}</td><td>${s.avg_weight_g}</td><td>${s.sku_count}</td></tr>`;
        }
        body += '</table>';
        body += `<h2>By SKU</h2><table border="1" cellpadding="6" cellspacing="0" style="border-collapse:collapse;width:100%;font-size:11px"><tr><th>Style</th><th>SKU</th><th>Count</th><th>Total g</th><th>Avg g</th></tr>`;
        for (const s of summary.by_sku) {
            body += `<tr><td>${s.style_code}</td><td>${s.sku}</td><td>${s.count}</td><td>${s.total_weight_g}</td><td>${s.avg_weight_g}</td></tr>`;
        }
        body += '</table>';
    } else {
        body += `<table border="1" cellpadding="4" cellspacing="0" style="border-collapse:collapse;width:100%;font-size:10px"><tr>
<th>Barcode</th><th>Style</th><th>SKU</th><th>Product</th><th>Size</th><th>Wt(g)</th><th>Purity</th><th>MC</th><th>Status</th></tr>`;
        for (const p of pieces) {
            body += `<tr><td>${p.barcode}</td><td>${p.style_code}</td><td>${p.sku}</td><td>${p.product_name}</td><td>${p.size}</td><td>${p.avg_weight}</td><td>${p.purity ?? ''}</td><td>${p.mc_rate ?? ''}</td><td>${p.status}</td></tr>`;
        }
        body += '</table>';
    }
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${title}</title>
<style>body{font-family:system-ui,sans-serif;padding:24px;color:#1a1814}h1{font-size:18px}h2{font-size:14px;margin-top:20px}table{margin-top:8px}</style></head>
<body><h1>${title}</h1><p style="font-size:12px;color:#666">${filterLine}<br>Generated: ${generatedAt}</p>${body}</body></html>`;
}

function stockDetailCsv(pieces) {
    const headers = ['barcode', 'style_code', 'sku', 'product_name', 'size', 'avg_weight_g', 'gross_weight_g', 'purity', 'wastage_pct', 'mc_rate', 'mc_type', 'pcs', 'metal_type', 'item_code', 'status', 'rfid_tag'];
    const rows = pieces.map((p) => headers.map((h) => {
        if (h === 'avg_weight_g') return p.avg_weight;
        if (h === 'gross_weight_g') return p.gross_weight ?? '';
        return p[h] ?? '';
    }));
    return [headers.join(','), ...rows.map((r) => r.map(csvEscape).join(','))].join('\r\n');
}

function stockSummaryCsv(summary, meta = {}) {
    const lines = [];
    const push = (row) => lines.push(row.map(csvEscape).join(','));
    const blank = () => lines.push('');

    push(['Stock Summary Report']);
    if (meta.generatedAt) push(['Generated', String(meta.generatedAt).slice(0, 10)]);
    if (meta.filters) {
        if (meta.filters.styleCode) push(['Style', meta.filters.styleCode]);
        if (meta.filters.skus?.length) push(['SKUs', meta.filters.skus.join('; ')]);
        if (meta.filters.status) push(['Status', meta.filters.status]);
    }
    blank();

    push(['By SKU']);
    push(['Style', 'SKU', 'Count', 'Total weight (g)', 'Average weight (g)']);
    for (const s of summary.by_sku) {
        push([s.style_code, s.sku, s.count, s.total_weight_g, s.avg_weight_g]);
    }
    blank();

    push(['By style']);
    push(['Style', 'Count', 'Total weight (g)', 'Average weight (g)', 'SKU count']);
    for (const s of summary.by_style) {
        push([s.style_code, s.count, s.total_weight_g, s.avg_weight_g, s.sku_count]);
    }
    blank();

    push(['Weight ranges']);
    push(['Range', 'Count']);
    for (const r of summary.weight_ranges) {
        push([r.label, r.count]);
    }
    blank();

    push(['Overview']);
    push(['Metric', 'Value']);
    push(['Available pcs (in stock)', summary.total_pieces]);
    push(['Total weight (g)', summary.total_weight_g]);
    push(['Average weight (g)', summary.average_weight_g]);
    push(['Min weight (g)', summary.min_weight_g]);
    push(['Max weight (g)', summary.max_weight_g]);

    return lines.join('\r\n');
}

function saleIsCashCollected(sessionObj) {
    const session = sessionObj && typeof sessionObj === 'object' ? sessionObj : {};
    const pay = inferPaymentMethodFromSession(session, session.paymentMethod);
    const raw = session.collectedAmountInr ?? session.collected_amount_inr;
    if (raw == null || String(raw).trim() === '') return false;
    const amount = Number(raw);
    return pay === 'cash' && Number.isFinite(amount) && amount > 0;
}

function shouldRouteSaleToShadowLedger(sessionObj, shadowUnlocked) {
    if (shadowUnlocked === true) return true;
    return saleIsCashCollected(sessionObj);
}

function registerShadowRoutes(app, deps) {
    const { query, pool, checkAuth, requireJson, erpGate } = deps;
    const shadowGate = requireShadowUnlocked();

    ensureShadowSchema(pool).catch((e) => console.warn('erp shadow schema:', e.message));

    app.post('/api/reseller/erp/shadow/unlock', checkAuth, erpGate, requireJson, async (req, res) => {
        try {
            const op = getSessionOperator(req);
            if (!op || op.role !== 'admin' || !op.shadowAccess) {
                return res.status(403).json({ error: 'Access denied' });
            }
            const rate = checkShadowUnlockRateLimit(req.user.id);
            if (!rate.allowed) {
                return res.status(429).json({
                    success: false,
                    error: 'Too many attempts. Try again later.',
                });
            }
            const sequence = normalizeShadowSecretSequence(req.body.sequence);
            const settings = await loadShadowSettings(query, req.user.id);
            if (!shadowSequencesEqual(settings.secretSequence, sequence)) {
                recordShadowUnlockFailure(req.user.id);
                return res.json({ success: false, error: 'Invalid sequence' });
            }
            clearShadowUnlockFailures(req.user.id);
            req.session.shadowUnlocked = true;
            res.json({ success: true, shadowUnlocked: true, companies: settings.companies });
        } catch (e) {
            console.error('shadow unlock:', e);
            res.status(500).json({ error: e.message || 'Unlock failed' });
        }
    });

    app.post('/api/reseller/erp/shadow/lock', checkAuth, erpGate, async (req, res) => {
        req.session.shadowUnlocked = false;
        res.json({ success: true });
    });

    app.get('/api/reseller/erp/shadow/settings', checkAuth, erpGate, shadowGate, async (req, res) => {
        try {
            const settings = await loadShadowSettings(query, req.user.id);
            res.json({ settings: { companies: settings.companies, secretSequenceSet: !!settings.secretSequence } });
        } catch (e) {
            res.status(500).json({ error: e.message || 'Failed to load shadow settings' });
        }
    });

    app.put('/api/reseller/erp/shadow/settings', checkAuth, erpGate, shadowGate, requireJson, async (req, res) => {
        try {
            const newSeqRaw = req.body.secretSequence != null ? String(req.body.secretSequence).trim() : null;
            const newSeq = newSeqRaw != null ? normalizeShadowSecretSequence(newSeqRaw) : null;
            if (newSeq != null) {
                const seqErr = validateShadowSecretSequence(newSeq);
                if (seqErr) return res.status(400).json({ error: seqErr });
            }
            const rows = await query(
                `SELECT settings FROM reseller_erp_settings WHERE reseller_user_id = $1 LIMIT 1`,
                [req.user.id],
            );
            let settings = rows[0]?.settings ?? {};
            if (typeof settings === 'string') {
                try { settings = JSON.parse(settings); } catch { settings = {}; }
            }
            if (!settings.shadow || typeof settings.shadow !== 'object') settings.shadow = {};
            if (newSeq != null) settings.shadow.secretSequence = newSeq;
            if (req.body.companies && typeof req.body.companies === 'object') {
                settings.shadow.companies = {
                    ...settings.shadow.companies,
                    ...req.body.companies,
                };
            }
            await query(
                `INSERT INTO reseller_erp_settings (reseller_user_id, settings, updated_at)
                 VALUES ($1, $2::jsonb, NOW())
                 ON CONFLICT (reseller_user_id) DO UPDATE SET settings = $2::jsonb, updated_at = NOW()`,
                [req.user.id, JSON.stringify(settings)],
            );
            res.json({ success: true });
        } catch (e) {
            console.error('shadow settings update:', e);
            res.status(500).json({ error: e.message || 'Failed to save shadow settings' });
        }
    });

    app.get('/api/reseller/erp/shadow/documents', checkAuth, erpGate, shadowGate, async (req, res) => {
        try {
            const bills = await listShadowDocuments(query, req.user.id, {
                billType: req.query.bill_type || 'sale',
                from: req.query.from,
                to: req.query.to,
                on: req.query.on,
                q: req.query.q,
                customerId: req.query.customer_id,
            });
            res.json({ bills });
        } catch (e) {
            console.error('shadow documents list:', e);
            res.status(500).json({ error: e.message || 'Failed to list documents' });
        }
    });

    app.get('/api/reseller/erp/shadow/documents/:id', checkAuth, erpGate, shadowGate, async (req, res) => {
        try {
            const id = parseInt(String(req.params.id), 10);
            if (!Number.isFinite(id) || id <= 0) return res.status(400).json({ error: 'Invalid id' });
            const rows = await query(
                `SELECT * FROM reseller_erp_shadow_bills WHERE id = $1 AND reseller_user_id = $2 LIMIT 1`,
                [id, req.user.id],
            );
            if (!rows.length) return res.status(404).json({ error: 'Not found' });
            res.json({ bill: mapShadowBill(rows[0]) });
        } catch (e) {
            console.error('shadow document get:', e);
            res.status(500).json({ error: e.message || 'Failed to load document' });
        }
    });

    app.post(
        '/api/reseller/erp/shadow/documents/:id/ledger-mode',
        checkAuth,
        erpGate,
        shadowGate,
        requireJson,
        async (req, res) => {
            try {
                const id = parseInt(String(req.params.id), 10);
                if (!Number.isFinite(id) || id <= 0) return res.status(400).json({ error: 'Invalid id' });
                const mode = String(req.body.mode || req.body.ledger_mode || 'metal')
                    .trim()
                    .toLowerCase();
                if (mode !== 'metal' && mode !== 'amount') {
                    return res.status(400).json({ error: 'mode must be metal or amount' });
                }
                const rows = await query(
                    `SELECT id, session_json, lines_json FROM reseller_erp_shadow_bills
                     WHERE id = $1 AND reseller_user_id = $2 LIMIT 1`,
                    [id, req.user.id],
                );
                if (!rows.length) return res.status(404).json({ error: 'Not found' });
                const row = rows[0];
                let session = row.session_json;
                if (typeof session === 'string') {
                    try {
                        session = JSON.parse(session);
                    } catch {
                        session = {};
                    }
                }
                session = session && typeof session === 'object' ? session : {};
                let lines = row.lines_json;
                if (typeof lines === 'string') {
                    try {
                        lines = JSON.parse(lines);
                    } catch {
                        lines = [];
                    }
                }
                if (!Array.isArray(lines)) lines = [];
                const slab = String(session.rateSlab || session.rate_slab || 'W').trim() || 'W';
                if (mode === 'metal') {
                    session.jainavMetalLedger = true;
                    session.metal_ledger_mode = 'metal';
                    const metalGm = jainavMetalOwedGmFromLines(lines, slab);
                    const mcInr = jainavMcOwedInrFromLines(lines);
                    if (metalGm > 0) session.jainavMetalOwedGm = metalGm;
                    if (mcInr > 0) {
                        const prevMc = Number(session.jainavMcOwedInr);
                        session.jainavMcOwedInr = Math.max(
                            Number.isFinite(prevMc) && prevMc > 0 ? prevMc : 0,
                            mcInr,
                        );
                    }
                } else {
                    session.jainavMetalLedger = false;
                    session.metal_ledger_mode = 'amount';
                }
                await query(
                    `UPDATE reseller_erp_shadow_bills
                     SET session_json = $3::jsonb, updated_at = NOW()
                     WHERE id = $1 AND reseller_user_id = $2`,
                    [id, req.user.id, JSON.stringify(session)],
                );
                res.json({
                    success: true,
                    bill_id: id,
                    metal_ledger_mode: mode === 'metal',
                    metal_owed_gm: session.jainavMetalOwedGm || 0,
                    mc_owed_inr: session.jainavMcOwedInr || 0,
                });
            } catch (e) {
                console.error('shadow ledger-mode:', e);
                res.status(500).json({ error: e.message || 'Failed to update ledger mode' });
            }
        },
    );

    app.delete('/api/reseller/erp/shadow/documents/:id', checkAuth, erpGate, shadowGate, async (req, res) => {
        try {
            const id = parseInt(String(req.params.id), 10);
            if (!Number.isFinite(id) || id <= 0) return res.status(400).json({ error: 'Invalid id' });
            const rows = await query(
                `SELECT * FROM reseller_erp_shadow_bills WHERE id = $1 AND reseller_user_id = $2 LIMIT 1`,
                [id, req.user.id],
            );
            if (!rows.length) return res.status(404).json({ error: 'Not found' });
            const n = await deleteShadowBillCascade(query, req.user.id, mapShadowBill(rows[0]));
            res.json({ success: true, deleted: n });
        } catch (e) {
            console.error('shadow document delete:', e);
            res.status(500).json({ error: e.message || 'Failed to delete' });
        }
    });

    app.post('/api/reseller/erp/shadow/documents/bulk-delete', checkAuth, erpGate, shadowGate, requireJson, async (req, res) => {
        try {
            const ids = (Array.isArray(req.body.ids) ? req.body.ids : [])
                .map((v) => parseInt(String(v), 10))
                .filter((n) => Number.isFinite(n) && n > 0)
                .slice(0, 200);
            if (!ids.length) return res.status(400).json({ error: 'ids required' });
            const rows = await query(
                `SELECT * FROM reseller_erp_shadow_bills WHERE reseller_user_id = $1 AND id = ANY($2::int[])`,
                [req.user.id, ids],
            );
            let deleted = 0;
            for (const row of rows) {
                deleted += await deleteShadowBillCascade(query, req.user.id, mapShadowBill(row));
            }
            res.json({ success: true, deleted });
        } catch (e) {
            console.error('shadow documents bulk delete:', e);
            res.status(500).json({ error: e.message || 'Bulk delete failed' });
        }
    });

    app.get('/api/reseller/erp/shadow/source-bills', checkAuth, erpGate, shadowGate, async (req, res) => {
        try {
            const raw = String(req.query.numbers || req.query.q || '').trim();
            const numbers = raw
                .split(/[,;\s]+/)
                .map((s) => s.trim().toUpperCase())
                .filter(Boolean)
                .slice(0, 40);
            if (!numbers.length) return res.json({ bills: [] });
            const rows = await query(
                `SELECT * FROM reseller_erp_shadow_bills
                 WHERE reseller_user_id = $1 AND LOWER(bill_type) = 'sale'
                   AND LOWER(status) IN ('completed', 'paid', 'final')
                   AND UPPER(bill_number) = ANY($2::text[])
                 ORDER BY bill_date DESC, id DESC`,
                [req.user.id, numbers],
            );
            res.json({ bills: rows.map(mapShadowBill) });
        } catch (e) {
            console.error('shadow source bills:', e);
            res.status(500).json({ error: e.message || 'Failed to load bills' });
        }
    });

    app.get('/api/reseller/erp/shadow/returned-keys', checkAuth, erpGate, shadowGate, async (req, res) => {
        try {
            const rows = await query(
                `SELECT lines_json FROM reseller_erp_shadow_bills
                 WHERE reseller_user_id = $1 AND LOWER(bill_type) IN ('sales_return', 'credit')
                   AND LOWER(status) IN ('completed', 'paid', 'final', 'issued')`,
                [req.user.id],
            );
            const keys = new Set();
            for (const row of rows) {
                let lines = row.lines_json;
                if (typeof lines === 'string') {
                    try { lines = JSON.parse(lines); } catch { lines = []; }
                }
                if (!Array.isArray(lines)) continue;
                for (const line of lines) {
                    const k = String(line.source_line_key || '').trim();
                    if (k) keys.add(k);
                }
            }
            res.json({ keys: [...keys] });
        } catch (e) {
            console.error('shadow returned keys:', e);
            res.status(500).json({ error: e.message || 'Failed to load returned items' });
        }
    });

    app.get('/api/reseller/erp/shadow/estimates', checkAuth, erpGate, shadowGate, async (req, res) => {
        try {
            await backfillLaneEstimateArchivesFromShadow(query, req.user.id);
            const q = trimStr(req.query.q, 200);
            const from = parseDateOrNull(req.query.from);
            const to = parseDateOrNull(req.query.to);
            const onDate = parseDateOrNull(req.query.on);
            const params = [req.user.id];
            let sql = `SELECT * FROM reseller_erp_lane_estimate_archive WHERE reseller_user_id = $1`;
            if (onDate) {
                params.push(onDate);
                sql += ` AND bill_date = $${params.length}::date`;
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
                sql += ` AND (bill_number ILIKE $${idx} OR customer_name ILIKE $${idx})`;
            }
            sql += ` ORDER BY CAST(NULLIF(regexp_replace(bill_number, '\\D', '', 'g'), '') AS INTEGER) DESC NULLS LAST, id DESC LIMIT 500`;
            const rows = await query(sql, params);
            res.json({ estimates: rows.map(mapLaneEstimateArchiveRow) });
        } catch (e) {
            console.error('shadow estimates list:', e);
            res.status(500).json({ error: e.message || 'Failed to list estimates' });
        }
    });

    app.get('/api/reseller/erp/shadow/estimates/:id', checkAuth, erpGate, shadowGate, async (req, res) => {
        try {
            const id = parseInt(String(req.params.id), 10);
            if (!Number.isFinite(id)) return res.status(400).json({ error: 'Invalid id' });
            const rows = await query(
                `SELECT * FROM reseller_erp_lane_estimate_archive
                 WHERE id = $1 AND reseller_user_id = $2 LIMIT 1`,
                [id, req.user.id],
            );
            if (!rows.length) return res.status(404).json({ error: 'Estimate not found' });
            res.json({ bill: mapLaneEstimateArchiveRow(rows[0]) });
        } catch (e) {
            console.error('shadow estimate get:', e);
            res.status(500).json({ error: e.message || 'Failed to load estimate' });
        }
    });

    app.get('/api/reseller/erp/shadow/bills', checkAuth, erpGate, shadowGate, async (req, res) => {
        try {
            const lane = String(req.query.lane || '').trim().toLowerCase();
            const from = parseDateOrNull(req.query.from);
            const to = parseDateOrNull(req.query.to);
            const bills = await loadUnifiedLaneBills(query, req.user.id, {
                lane: lane === 'hitesh' || lane === 'jainav' ? lane : '',
                from: from || new Date().toISOString().slice(0, 10),
                to: to || from || new Date().toISOString().slice(0, 10),
            });
            res.json({ bills: bills.slice(0, 500) });
        } catch (e) {
            console.error('shadow bills list:', e);
            res.status(500).json({ error: e.message || 'Failed to list shadow bills' });
        }
    });

    app.post('/api/reseller/erp/shadow/bills', checkAuth, erpGate, shadowGate, requireJson, async (req, res) => {
        try {
            const linesRaw = normalizeErpBillLines(req.body.lines);
            if (!req.body.session || typeof req.body.session !== 'object') req.body.session = {};
            req.body.session = ensureSessionNetTotalInr(req.body, linesRaw);
            const billTypeEarly = trimStr(req.body.bill_type, 32) || 'sale';
            const total = resolveErpBillTotalFromPayload(req.body, linesRaw, billTypeEarly, {
                shadowSaleUsesCollected: false,
            });
            const sessionObj = req.body.session;
            const customerGstin = trimStr(req.body.customer_gstin || req.body.customerGstin || sessionObj.customerGst, 20);
            const paymentMethod = inferPaymentMethodFromSession(
                sessionObj,
                trimStr(req.body.payment_method || req.body.paymentMethod, 32),
            );
            const lane = classifyLane({
                customerGstin,
                paymentMethod,
                laneOverride: req.body.lane,
                session: sessionObj,
            });
            const barcodes = linesRaw.map((l) => (l.barcode || l.code || '').trim()).filter(Boolean);
            const conflicts = await findSoldBarcodeConflicts(query, req.user.id, barcodes);
            if (conflicts.length) {
                return res.status(409).json({ error: 'One or more items are already sold', conflicts });
            }
            const billNumber = await nextShadowBillNumber(query, req.user.id);
            const op = getSessionOperator(req);
            const sessionJson = req.body.session && typeof req.body.session === 'object'
                ? JSON.stringify(req.body.session)
                : null;

            const rows = await query(
                `INSERT INTO reseller_erp_shadow_bills (
                    reseller_user_id, bill_number, lane, bill_type, customer_id, customer_name,
                    customer_gstin, payment_method, total_inr, status, lines_json, session_json,
                    notes, bill_date, created_by_operator_id
                 ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12::jsonb,$13,$14,$15)
                 RETURNING *`,
                [
                    req.user.id,
                    billNumber,
                    lane,
                    trimStr(req.body.bill_type, 32) || 'sale',
                    req.body.customer_id != null ? parseInt(String(req.body.customer_id), 10) || null : null,
                    trimStr(req.body.customer_name, 255),
                    customerGstin,
                    paymentMethod,
                    Math.round(total * 100) / 100,
                    trimStr(req.body.status, 32) || 'completed',
                    JSON.stringify(linesRaw),
                    sessionJson,
                    trimStr(req.body.notes, 2000),
                    parseDateOrNull(req.body.bill_date) || new Date().toISOString().slice(0, 10),
                    op?.id || null,
                ],
            );
            const bill = mapShadowBill(rows[0]);
            await markPiecesShadowSold(query, req.user.id, linesRaw, bill.id);
            if (saleIsCashCollected(sessionObj)) {
                try {
                    await createShadowCollectedCashLedgerEntry(query, req.user.id, bill);
                } catch (le) {
                    console.warn('erp shadow cash received:', le.message);
                }
            }
            res.json({ success: true, bill });
        } catch (e) {
            console.error('shadow bill create:', e);
            res.status(500).json({ error: e.message || 'Failed to create shadow bill' });
        }
    });

    app.get('/api/reseller/erp/shadow/export', checkAuth, erpGate, shadowGate, async (req, res) => {
        try {
            const lane = String(req.query.lane || 'both').trim().toLowerCase();
            const from = parseDateOrNull(req.query.from) || new Date().toISOString().slice(0, 10);
            const to = parseDateOrNull(req.query.to) || from;
            const bills = await loadUnifiedLaneBills(query, req.user.id, {
                lane: lane === 'hitesh' || lane === 'jainav' ? lane : '',
                from,
                to,
            });
            const csv = billsToCsv(bills);
            const filename = `ledger-${lane}-${from}${to !== from ? `_to_${to}` : ''}.csv`;
            res.setHeader('Content-Type', 'text/csv; charset=utf-8');
            res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
            res.send('\ufeff' + csv);
        } catch (e) {
            console.error('shadow export:', e);
            res.status(500).json({ error: e.message || 'Export failed' });
        }
    });

    app.get('/api/reseller/erp/shadow/export-detail', checkAuth, erpGate, shadowGate, async (req, res) => {
        try {
            const lane = String(req.query.lane || 'both').trim().toLowerCase();
            const from = parseDateOrNull(req.query.from) || new Date().toISOString().slice(0, 10);
            const to = parseDateOrNull(req.query.to) || from;
            const bills = await loadUnifiedLaneBills(query, req.user.id, {
                lane: lane === 'hitesh' || lane === 'jainav' ? lane : '',
                from,
                to,
            });
            res.setHeader('Content-Type', 'application/json');
            res.setHeader('Content-Disposition', `attachment; filename="ledger-detail-${lane}-${from}.json"`);
            res.json({
                exported_at: new Date().toISOString(),
                lane,
                from,
                to,
                count: bills.length,
                total_inr: bills.reduce((s, b) => s + (b.total_inr || 0), 0),
                bills,
            });
        } catch (e) {
            console.error('shadow export detail:', e);
            res.status(500).json({ error: e.message || 'Export failed' });
        }
    });

    app.post('/api/reseller/erp/shadow/purge', checkAuth, erpGate, shadowGate, requireJson, async (req, res) => {
        try {
            const lane = String(req.body.lane || 'jainav').trim().toLowerCase();
            if (lane !== 'jainav' && lane !== 'hitesh') {
                return res.status(400).json({ error: 'lane must be hitesh or jainav' });
            }
            const confirm = String(req.body.confirm || '').trim().toUpperCase();
            if (confirm !== 'PURGE') {
                return res.status(400).json({ error: 'Type PURGE to confirm permanent deletion' });
            }
            const from = parseDateOrNull(req.body.from);
            const to = parseDateOrNull(req.body.to) || from;
            if (!from) return res.status(400).json({ error: 'from date required' });

            const params = [req.user.id, lane, from];
            let sql = `DELETE FROM reseller_erp_shadow_bills
                       WHERE reseller_user_id = $1 AND lane = $2 AND bill_date >= $3`;
            if (to) {
                params.push(to);
                sql += ` AND bill_date <= $${params.length}`;
            }
            sql += ' RETURNING id';
            const deleted = await query(sql, params);
            let estimatesDeleted = 0;
            if (lane === 'jainav') {
                const estDeleted = await purgeLedgerLinkedEstimates(query, req.user.id, from, to);
                estimatesDeleted = estDeleted.length;
            }
            res.json({ success: true, deletedCount: deleted.length, estimatesDeleted });
        } catch (e) {
            console.error('shadow purge:', e);
            res.status(500).json({ error: e.message || 'Purge failed' });
        }
    });

    app.get('/api/reseller/erp/shadow/summary', checkAuth, erpGate, shadowGate, async (req, res) => {
        try {
            const from = parseDateOrNull(req.query.from) || new Date().toISOString().slice(0, 10);
            const summary = await loadUnifiedLaneSummary(query, req.user.id, from);
            res.json({ date: from, summary });
        } catch (e) {
            res.status(500).json({ error: e.message || 'Summary failed' });
        }
    });

    app.get('/api/reseller/erp/shadow/stock-report', checkAuth, erpGate, shadowGate, async (req, res) => {
        try {
            const reportType = String(req.query.type || 'detail').trim().toLowerCase() === 'summary' ? 'summary' : 'detail';
            const format = String(req.query.format || 'json').trim().toLowerCase();
            const styleCode = trimStr(req.query.style_code || req.query.style, 128);
            const styleCodes = String(req.query.style_codes || '')
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean);
            const skusRaw = req.query.skus || req.query.sku || '';
            const skus = String(skusRaw).split(',').map((s) => s.trim()).filter(Boolean);
            const metals = String(req.query.metals || req.query.metal || '')
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean);
            const status = trimStr(req.query.status, 32) || 'in_stock';
            const pieces = await loadStockPiecesForReport(query, req.user.id, {
                styleCode,
                styleCodes,
                skus,
                metals,
                status,
            });
            const summary = buildStockSummary(pieces);
            const laneReserved = await countLaneReservedForReport(query, req.user.id, {
                styleCode,
                styleCodes,
                skus,
                metals,
            });
            summary.lane_reserved_count = laneReserved.count;
            summary.lane_reserved_weight_g = laneReserved.total_weight_g;
            summary.available_count = summary.total_pieces;
            const filters = { styleCode: styleCode || null, skus, status };
            const generatedAt = new Date().toISOString();

            if (format === 'csv') {
                const csv = reportType === 'summary'
                    ? stockSummaryCsv(summary, { generatedAt, filters })
                    : stockDetailCsv(pieces);
                const fname = `stock-${reportType}-${new Date().toISOString().slice(0, 10)}.csv`;
                res.setHeader('Content-Type', 'text/csv; charset=utf-8');
                res.setHeader('Content-Disposition', `attachment; filename="${fname}"`);
                return res.send('\ufeff' + csv);
            }
            if (format === 'html' || format === 'pdf') {
                const html = stockReportHtml({ reportType, summary, pieces, filters, generatedAt });
                res.setHeader('Content-Type', 'text/html; charset=utf-8');
                if (format === 'pdf') {
                    res.setHeader('Content-Disposition', 'inline; filename="stock-report.html"');
                }
                return res.send(html);
            }
            res.json({
                reportType,
                generatedAt,
                filters,
                summary,
                pieces: reportType === 'summary' ? undefined : pieces,
                pieceCount: pieces.length,
            });
        } catch (e) {
            console.error('shadow stock report:', e);
            res.status(500).json({ error: e.message || 'Stock report failed' });
        }
    });

    app.get('/api/reseller/erp/shadow/daybook', checkAuth, erpGate, shadowGate, async (req, res) => {
        try {
            const { buildDaybook } = require('./resellerErpCustomerAccount');
            const date = parseDateOrNull(req.query.date);
            const unassignedOnly = String(req.query.unassigned_only || '') === '1';
            const daybook = await buildDaybook(query, req.user.id, {
                date,
                laneView: true,
                unassignedOnly,
            });
            res.json(daybook);
        } catch (e) {
            const status = e.status || 500;
            if (status !== 500) return res.status(status).json({ error: e.message });
            console.error('shadow daybook:', e);
            res.status(500).json({ error: e.message || 'Failed to load day book' });
        }
    });

    app.get('/api/reseller/erp/shadow/daybook/export', checkAuth, erpGate, shadowGate, async (req, res) => {
        try {
            const { buildDaybook, daybookToCsv } = require('./resellerErpCustomerAccount');
            const date = parseDateOrNull(req.query.date);
            const unassignedOnly = String(req.query.unassigned_only || '') === '1';
            const layout = String(req.query.layout || 'detail').toLowerCase();
            const daybook = await buildDaybook(query, req.user.id, {
                date,
                laneView: true,
                unassignedOnly,
                layout,
            });
            const csv = daybookToCsv(daybook);
            const fname = `daybook-lane-${daybook.date}-${layout === 'summary' || layout === 'consolidated' ? 'summary' : 'detail'}.csv`;
            res.setHeader('Content-Type', 'text/csv; charset=utf-8');
            res.setHeader('Content-Disposition', `attachment; filename="${fname}"`);
            res.send('\ufeff' + csv);
        } catch (e) {
            const status = e.status || 500;
            if (status !== 500) return res.status(status).json({ error: e.message });
            res.status(500).json({ error: e.message || 'Export failed' });
        }
    });

    app.get('/api/reseller/erp/shadow/customer-account', checkAuth, erpGate, shadowGate, async (req, res) => {
        try {
            const { buildCustomerAccount, customerAccountToCsv } = require('./resellerErpCustomerAccount');
            const customerId = parseInt(String(req.query.customer_id || ''), 10);
            const account = await buildCustomerAccount(query, req.user.id, {
                customerId,
                from: parseDateOrNull(req.query.from),
                to: parseDateOrNull(req.query.to),
                on: parseDateOrNull(req.query.on),
                includeShadow: true,
            });
            res.json(account);
        } catch (e) {
            const status = e.status || 500;
            if (status !== 500) return res.status(status).json({ error: e.message });
            console.error('shadow customer-account:', e);
            res.status(500).json({ error: e.message || 'Failed to load account' });
        }
    });

    app.get('/api/reseller/erp/shadow/customer-account/export', checkAuth, erpGate, shadowGate, async (req, res) => {
        try {
            const { buildCustomerAccount, customerAccountToCsv } = require('./resellerErpCustomerAccount');
            const customerId = parseInt(String(req.query.customer_id || ''), 10);
            const format = String(req.query.format || 'csv').toLowerCase();
            const account = await buildCustomerAccount(query, req.user.id, {
                customerId,
                from: parseDateOrNull(req.query.from),
                to: parseDateOrNull(req.query.to),
                on: parseDateOrNull(req.query.on),
                includeShadow: true,
            });
            if (format === 'html') {
                res.setHeader('Content-Type', 'text/html; charset=utf-8');
                const rows = account.transactions
                    .map(
                        (t) =>
                            `<tr><td>${t.date}</td><td>${t.kind}</td><td>${t.ref}</td><td>${t.description}</td><td>${t.debit || ''}</td><td>${t.credit || ''}</td><td>${t.balance_inr}</td></tr>`,
                    )
                    .join('');
                return res.send(
                    `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Lane ledger</title></head><body><h1>${account.customer.name}</h1><p>Balance due: ₹${account.summary.balance_due_inr}</p><table border="1" cellpadding="4"><tr><th>Date</th><th>Type</th><th>Ref</th><th>Description</th><th>Debit</th><th>Credit</th><th>Balance</th></tr>${rows}</table></body></html>`,
                );
            }
            const csv = customerAccountToCsv(account);
            const fname = `lane-ledger-${account.customer.name.replace(/\W+/g, '_')}-${new Date().toISOString().slice(0, 10)}.csv`;
            res.setHeader('Content-Type', 'text/csv; charset=utf-8');
            res.setHeader('Content-Disposition', `attachment; filename="${fname}"`);
            res.send('\ufeff' + csv);
        } catch (e) {
            const status = e.status || 500;
            if (status !== 500) return res.status(status).json({ error: e.message });
            res.status(500).json({ error: e.message || 'Export failed' });
        }
    });
}

module.exports = {
    ensureShadowSchema,
    registerShadowRoutes,
    classifyLane,
    hasValidGstin,
    inferPaymentMethodFromSession,
    createShadowBillFromBillingPayload,
    markEstimateBilledViaLedger,
    shouldRouteSaleToShadowLedger,
    shouldRouteReturnToShadowLedger,
    saleIsCashCollected,
    findShadowBillByOfflineOpId,
    isEstimateHiddenFromOfficialBooks,
    sqlExcludeEstimatesHiddenFromOfficialBooks,
    purgeAllLedgerLinkedEstimates,
};
