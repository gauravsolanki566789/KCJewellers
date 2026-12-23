/**
 * Metal Issue (SIV) — ledger "metal issued to customer" documents (like GAI approvals).
 */
const { normDateIso } = require('./erpDateNormalize');

function round2(n) {
    return Math.round(Number(n) * 100) / 100;
}

function round3(n) {
    return Math.round(Number(n) * 1000) / 1000;
}

function trimStr(v, max) {
    const s = String(v ?? '').trim();
    return max ? s.slice(0, max) : s;
}

const DEFAULT_METAL_ISSUE_NAME = 'Waste and Scrap of precious metals';
const DEFAULT_METAL_ISSUE_HSN = '711299';

function parseSettingsGst(raw) {
    let settings = raw;
    if (typeof settings === 'string') {
        try {
            settings = JSON.parse(settings);
        } catch {
            settings = {};
        }
    }
    if (!settings || typeof settings !== 'object') return {};
    const gst = settings.gst;
    return gst && typeof gst === 'object' ? gst : {};
}

async function resolveMetalIssueLine(query, resellerUserId, opts = {}) {
    let name = trimStr(opts.metal_issue_item_name || opts.item_name, 255);
    let hsn = trimStr(opts.metal_issue_hsn || opts.hsn, 20);
    if (name && hsn) return { name, hsn };

    const rows = await query(
        `SELECT settings FROM reseller_erp_settings WHERE reseller_user_id = $1 LIMIT 1`,
        [resellerUserId],
    );
    const gst = parseSettingsGst(rows[0]?.settings);
    const saved = gst.metalIssue && typeof gst.metalIssue === 'object' ? gst.metalIssue : {};
    name = trimStr(saved.name, 255);
    hsn = trimStr(saved.hsn, 20);
    if (name && hsn) return { name, hsn };

    const items = Array.isArray(gst.invoiceItems) ? gst.invoiceItems : [];
    for (const it of items) {
        const label = String(it?.name || '').toLowerCase();
        if (label.includes('waste') && label.includes('scrap')) {
            const n = trimStr(it.name, 255);
            const h = trimStr(it.hsn, 20);
            if (n && h) return { name: n, hsn: h };
        }
    }
    return { name: DEFAULT_METAL_ISSUE_NAME, hsn: DEFAULT_METAL_ISSUE_HSN };
}

async function nextSivNumber(query, userId) {
    const rows = await query(
        `SELECT bill_number FROM reseller_erp_bills
         WHERE reseller_user_id = $1 AND bill_type = 'metal_issue'
           AND UPPER(bill_number) ~ '^SIV[0-9]+$'`,
        [userId],
    );
    const used = new Set();
    const re = /^SIV(\d+)$/i;
    for (const row of rows) {
        const m = re.exec(String(row.bill_number || '').trim().toUpperCase());
        if (m) used.add(parseInt(m[1], 10));
    }
    let n = 1;
    while (used.has(n)) n += 1;
    const maxUsed = used.size ? Math.max(...used) : 0;
    const width = Math.max(3, String(maxUsed + 1).length);
    return `SIV${String(n).padStart(width, '0')}`;
}

/**
 * After a ledger metal-issued entry is saved, create a SIV sales-doc style bill for history / PDF.
 */
async function createMetalIssueFromLedgerEntry(query, resellerUserId, opts = {}) {
    const entry = opts.entry || {};
    const metalGm = Math.abs(Number(opts.metal_gm ?? entry.metal_gm) || 0);
    if (!(metalGm >= 0.0005)) return null;

    const grossGm = Math.abs(Number(opts.gross_wt_gm ?? entry.gross_wt_gm) || metalGm);
    const metalPct = Number(opts.metal_pct ?? entry.metal_pct);
    const purity = Number.isFinite(metalPct) && metalPct > 0 ? metalPct : 100;
    const rate = Number(opts.metal_rate_per_g) || 0;
    const jewelleryMetal = String(opts.jewellery_metal || entry.jewellery_metal || 'silver')
        .trim()
        .toLowerCase()
        .startsWith('gold')
        ? 'gold'
        : 'silver';

    const taxable = rate > 0 ? round2(metalGm * rate) : 0;
    const gstAmt = taxable > 0 ? round2(taxable * 0.03) : 0;
    const half = round2(gstAmt / 2);
    const total = round2(taxable + gstAmt);

    let customerName = trimStr(opts.customer_name || entry.counterparty_name, 255);
    const customerId =
        opts.customer_id != null
            ? Number(opts.customer_id)
            : entry.customer_id != null
              ? Number(entry.customer_id)
              : null;
    const customerRow =
        customerId != null ? await loadCustomerSnapshot(query, resellerUserId, customerId) : null;
    if ((!customerName || !customerName.trim()) && customerRow?.name) {
        customerName = String(customerRow.name).trim();
    }
    if (!customerName) customerName = 'Customer';

    const billNumber = await nextSivNumber(query, resellerUserId);
    const billDate = normDateIso(opts.entry_date || entry.entry_date) || new Date().toISOString().slice(0, 10);
    const issueLine = await resolveMetalIssueLine(query, resellerUserId, opts);
    const metalIssueNarration = trimStr(opts.metal_issue_narration || opts.metalIssueNarration, 255);
    const ledgerRef = trimStr(opts.reference_no || entry.reference_no, 120);
    const line = {
        name: issueLine.name,
        hsn: issueLine.hsn,
        hsn_code: issueLine.hsn,
        invoice_item_name: issueLine.name,
        qty: 1,
        weightGm: round3(metalGm),
        originalWeightGm: round3(grossGm),
        gross_weight: round3(grossGm),
        purity,
        ratePerGram: rate > 0 ? rate : null,
        rateLocked: rate > 0,
        unitInr: taxable > 0 ? taxable : null,
        lineTotalInr: total > 0 ? total : null,
        metal_type: jewelleryMetal,
        cgst: half,
        sgst: half,
        taxable_inr: taxable,
        gst_inr: gstAmt,
        manualCategory: 'metal_scrap',
    };
    const session = {
        metal_issue: true,
        metal_issue_ledger_entry_id: entry.id || opts.ledger_entry_id || null,
        jewellery_metal: jewelleryMetal,
        metal_rate_per_g: rate > 0 ? rate : null,
        gross_wt_gm: round3(grossGm),
        metal_pct: purity,
        metal_gm: round3(metalGm),
        gstEnabled: rate > 0,
        taxable_inr: taxable,
        cgst_inr: half,
        sgst_inr: half,
        igst_inr: 0,
        gst_total_inr: gstAmt,
        estimateNarration: metalIssueNarration || undefined,
        metalIssueNarration: metalIssueNarration || undefined,
        metal_issue_narration: metalIssueNarration || undefined,
        metal_issue_item_name: issueLine.name,
        metal_issue_hsn: issueLine.hsn,
        customerAddress: customerRow?.address ? String(customerRow.address).trim() : undefined,
        customerMobile: customerRow?.mobile ? String(customerRow.mobile).trim() : undefined,
        customerGst: customerRow?.gstin ? String(customerRow.gstin).trim() : undefined,
        pan: customerRow?.pan ? String(customerRow.pan).trim() : undefined,
        customerPan:
            (customerRow?.pan ? String(customerRow.pan).trim() : '') ||
            panFromGstin(customerRow?.gstin) ||
            undefined,
        pan:
            (customerRow?.pan ? String(customerRow.pan).trim() : '') ||
            panFromGstin(customerRow?.gstin) ||
            undefined,
        ledger_reference_no: ledgerRef || undefined,
    };

    const rows = await query(
        `INSERT INTO reseller_erp_bills (
            reseller_user_id, bill_number, bill_type, customer_id, customer_name,
            total_inr, status, lines_json, notes, bill_date, session_json, gst_enabled
         ) VALUES ($1,$2,'metal_issue',$3,$4,$5,'completed',$6::jsonb,$7,$8::date,$9::jsonb,$10)
         RETURNING id, bill_number`,
        [
            resellerUserId,
            billNumber,
            customerId,
            customerName,
            total,
            JSON.stringify([line]),
            trimStr(opts.narration || entry.narration, 2000) || null,
            billDate,
            JSON.stringify(session),
            rate > 0,
        ],
    );
    return rows[0] || null;
}

/** Remove SIV bill when its ledger metal-issue payment is deleted. */
async function deleteLinkedMetalIssueBill(query, resellerUserId, ledgerEntryId, billId) {
    const entryId = ledgerEntryId != null ? String(ledgerEntryId) : '';
    if (!entryId) return null;

    let deletedNumber = null;

    if (billId != null && Number.isFinite(Number(billId))) {
        const byId = await query(
            `DELETE FROM reseller_erp_bills
             WHERE id = $1 AND reseller_user_id = $2 AND bill_type = 'metal_issue'
             RETURNING bill_number`,
            [Number(billId), resellerUserId],
        );
        if (byId.length) deletedNumber = byId[0].bill_number;
    }

    if (!deletedNumber) {
        const bySession = await query(
            `DELETE FROM reseller_erp_bills
             WHERE reseller_user_id = $1
               AND bill_type = 'metal_issue'
               AND COALESCE(session_json->>'metal_issue_ledger_entry_id', '') = $2
             RETURNING bill_number`,
            [resellerUserId, entryId],
        );
        if (bySession.length) deletedNumber = bySession[0].bill_number;
    }

    return deletedNumber;
}

const {
    registerMetalIssueNarrationRoutes,
    assertMetalIssueNarrationIfRequired,
} = require('./resellerErpMetalIssueNarrations');

function panFromGstin(gstin) {
    const g = String(gstin || '')
        .trim()
        .toUpperCase();
    if (g.length !== 15) return '';
    return g.slice(2, 12);
}

async function loadCustomerSnapshot(query, resellerUserId, customerId) {
    const id = Number(customerId);
    if (!Number.isFinite(id) || id <= 0) return null;
    const rows = await query(
        `SELECT name, address, mobile, gstin, pan FROM reseller_erp_customers
         WHERE id = $1 AND reseller_user_id = $2 LIMIT 1`,
        [id, resellerUserId],
    );
    return rows[0] || null;
}

/** Fill TO-block fields on metal_issue bills from CRM when session snapshot is missing (older SIVs). */
async function enrichMetalIssueBillForClient(query, resellerUserId, bill) {
    if (!bill || String(bill.bill_type || '').toLowerCase() !== 'metal_issue') return bill;
    const session =
        bill.session && typeof bill.session === 'object' ? { ...bill.session } : {};
    const hasAddress = trimStr(session.customerAddress, 4000);
    const hasGst = trimStr(session.customerGst, 20);
    const hasMobile = trimStr(session.customerMobile, 32);
    const hasPan = trimStr(session.customerPan || session.pan, 20);
    if (hasAddress && hasGst && hasMobile && hasPan) {
        return bill;
    }
    const customerId = bill.customer_id != null ? Number(bill.customer_id) : null;
    if (!Number.isFinite(customerId) || customerId <= 0) return bill;
    const row = await loadCustomerSnapshot(query, resellerUserId, customerId);
    if (!row) return bill;
    if (!hasAddress && row.address) session.customerAddress = String(row.address).trim();
    if (!hasMobile && row.mobile) session.customerMobile = String(row.mobile).trim();
    if (!hasGst && row.gstin) session.customerGst = String(row.gstin).trim();
    const pan = trimStr(row.pan, 20) || panFromGstin(row.gstin);
    if (!hasPan && pan) {
        session.customerPan = pan;
        session.pan = pan;
    }
    return { ...bill, session };
}

function registerMetalIssueRoutes(app, deps) {
    const { query, pool, checkAuth, requireJson, erpGate } = deps;
    registerMetalIssueNarrationRoutes(app, { query, pool, checkAuth, requireJson, erpGate });

    app.get('/api/reseller/erp/metal-issues/summary', checkAuth, erpGate, async (req, res) => {
        try {
            const rows = await query(
                `SELECT
                    COUNT(*)::int AS total,
                    COALESCE(SUM(
                      CASE WHEN jsonb_typeof(lines_json) = 'array'
                        THEN (
                          SELECT COALESCE(SUM(
                            COALESCE(NULLIF(line->>'originalWeightGm','')::numeric,
                                     NULLIF(line->>'weightGm','')::numeric, 0)
                          ), 0)
                          FROM jsonb_array_elements(lines_json) AS line
                        )
                        ELSE 0 END
                    ), 0)::float AS issued_weight_gm
                 FROM reseller_erp_bills
                 WHERE reseller_user_id = $1
                   AND bill_type = 'metal_issue'
                   AND LOWER(COALESCE(status,'')) NOT IN ('cancelled','void')`,
                [req.user.id],
            );
            const r = rows[0] || {};
            res.json({
                total: Number(r.total) || 0,
                issued_weight_gm: round3(Number(r.issued_weight_gm) || 0),
            });
        } catch (e) {
            console.error('metal-issues summary:', e);
            res.status(500).json({ error: e.message || 'Failed' });
        }
    });
}

module.exports = {
    nextSivNumber,
    createMetalIssueFromLedgerEntry,
    deleteLinkedMetalIssueBill,
    registerMetalIssueRoutes,
    assertMetalIssueNarrationIfRequired,
    enrichMetalIssueBillForClient,
};
