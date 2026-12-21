/**
 * Ledger reports — GST sales register (official) and lane all-bills detail (Jainav).
 */
const { normDateIso } = require('./erpDateNormalize');

function parseDateOrNull(v) {
    const s = String(v ?? '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
    return s;
}

function parseLines(raw) {
    let lines = raw;
    if (typeof lines === 'string') {
        try {
            lines = JSON.parse(lines);
        } catch {
            lines = [];
        }
    }
    return Array.isArray(lines) ? lines : [];
}

function parseSession(raw) {
    let session = raw;
    if (typeof session === 'string') {
        try {
            session = JSON.parse(session);
        } catch {
            session = {};
        }
    }
    return session && typeof session === 'object' && !Array.isArray(session) ? session : {};
}

function round2(n) {
    return Math.round(Number(n) * 100) / 100;
}

function gstStateCode(gstin) {
    return String(gstin || '').slice(0, 2);
}

function parsePlaceOfSupplyStateCode(place) {
    const m = String(place || '').trim().match(/^(\d{2})\b/);
    return m ? m[1] : '';
}

function isInterstateSupply(session, sellerGstin) {
    const seller = gstStateCode(sellerGstin);
    if (!seller) return false;
    const buyerGstin = String(session.customerGst || session.customer_gst || '').trim().toUpperCase();
    const buyer = gstStateCode(buyerGstin);
    if (buyer) return buyer !== seller;
    const pos = parsePlaceOfSupplyStateCode(session.placeOfSupply || session.place_of_supply);
    if (pos) return pos !== seller;
    return false;
}

async function loadResellerErpSettings(query, resellerUserId) {
    const rows = await query(
        `SELECT settings FROM reseller_erp_settings WHERE reseller_user_id = $1 LIMIT 1`,
        [resellerUserId],
    );
    const settings = rows[0]?.settings;
    if (typeof settings === 'string') {
        try {
            return JSON.parse(settings);
        } catch {
            return {};
        }
    }
    return settings && typeof settings === 'object' ? settings : {};
}

function linePhysicalNetWeightGm(line) {
    if (!line || typeof line !== 'object') return 0;
    const qty = Number(line.qty) || 1;
    const perPc =
        Number(line.originalWeightGm ?? line.original_weight_gm ?? line.net_weight ?? line.net_weight_gm) ||
        Number(line.weightGm ?? line.weight_gm) ||
        0;
    return perPc > 0 ? perPc * qty : 0;
}

function computeGstBreakdownForBill(bill, sellerGstin) {
    const session = bill.session || {};
    const net = Number(bill.total_inr) || 0;
    const metalBill = session.metal_bill === true || session.metalBill === true;
    let taxable = 0;
    let gstAmt = 0;

    if (metalBill) {
        taxable = round2(Number(session.metalBillMcInr) || net / 1.05);
        gstAmt = round2(Number(session.metalBillGstInr) || taxable * 0.05);
    } else {
        const lines = bill.lines || [];
        for (const line of lines) {
            const total = Number(line.lineTotalInr ?? line.line_total_inr) || 0;
            if (total <= 0) continue;
            const lineTaxable = Math.round(total / 1.03);
            taxable += lineTaxable;
            gstAmt += total - lineTaxable;
        }
        taxable = round2(taxable);
        gstAmt = round2(gstAmt);
        if (!lines.length) {
            taxable = round2(net / 1.03);
            gstAmt = round2(net - taxable);
        }
    }

    const interstate = isInterstateSupply(session, sellerGstin);
    let cgst_inr = 0;
    let sgst_inr = 0;
    let igst_inr = 0;
    if (interstate) {
        igst_inr = gstAmt;
    } else {
        cgst_inr = round2(gstAmt / 2);
        sgst_inr = round2(gstAmt - cgst_inr);
    }

    return {
        taxable_inr: taxable,
        cgst_inr,
        sgst_inr,
        igst_inr,
        gst_total_inr: gstAmt,
    };
}

function mapOfficialBillRow(row) {
    const lines = parseLines(row.lines_json);
    const session = parseSession(row.session_json);
    return {
        source: 'official',
        lane: null,
        id: row.id,
        bill_number: row.bill_number,
        bill_date: normDateIso(row.bill_date) || row.bill_date,
        customer_name: row.customer_name,
        status: row.status,
        gst_enabled: row.gst_enabled !== false,
        total_inr: row.total_inr != null ? Number(row.total_inr) : 0,
        item_count: lines.length,
        lines,
        session,
        staff_name: row.created_by_name || null,
        created_by_name: row.created_by_name || null,
        created_at: row.created_at,
    };
}

function mapShadowBillRow(row) {
    const lines = parseLines(row.lines_json);
    return {
        source: 'shadow',
        lane: row.lane,
        id: row.id,
        bill_number: row.bill_number,
        bill_date: normDateIso(row.bill_date) || row.bill_date,
        customer_name: row.customer_name,
        status: row.status,
        gst_enabled: false,
        total_inr: Number(row.total_inr) || 0,
        item_count: lines.length,
        lines,
        staff_name: row.created_by_name || null,
        created_by_name: row.created_by_name || null,
        created_at: row.created_at,
    };
}

function dateSqlFragment(params, { from, to, on }, alias = '', column = 'bill_date') {
    const col = `${alias}${column}`;
    if (on) {
        params.push(on);
        return ` AND ${col} = $${params.length}::date`;
    }
    let frag = '';
    if (from) {
        params.push(from);
        frag += ` AND ${col} >= $${params.length}::date`;
    }
    if (to) {
        params.push(to);
        frag += ` AND ${col} <= $${params.length}::date`;
    }
    return frag;
}

function billDateSqlFragment(params, opts, alias = '') {
    return dateSqlFragment(params, opts, alias, 'bill_date');
}

function isGoldLine(line) {
    return String(line?.metal_type || line?.metalType || '').toLowerCase().includes('gold');
}

function isSilverLine(line) {
    const m = String(line?.metal_type || line?.metalType || '').toLowerCase();
    return m.includes('silver');
}

function billMetalLabelFromLines(lines) {
    let goldGm = 0;
    let silverGm = 0;
    for (const line of lines || []) {
        const wt = linePhysicalNetWeightGm(line);
        if (wt <= 0) continue;
        if (isGoldLine(line)) goldGm += wt;
        else if (isSilverLine(line)) silverGm += wt;
        else silverGm += wt;
    }
    const labels = [];
    if (goldGm > 0.0005) labels.push('Gold');
    if (silverGm > 0.0005) labels.push('Silver');
    return {
        metal_type: labels.length ? labels.join(' / ') : '',
        gold_weight_gm: Math.round(goldGm * 1000) / 1000,
        silver_weight_gm: Math.round(silverGm * 1000) / 1000,
    };
}

function lineValueInr(line) {
    const direct = Number(line?.lineTotalInr ?? line?.line_total_inr);
    if (Number.isFinite(direct) && direct > 0) return direct;
    const unit = Number(line?.unitInr ?? line?.rate) || 0;
    const qty = Number(line?.qty) || 1;
    return unit * qty;
}

function summarizeMetalFromBills(bills) {
    let goldWeightGm = 0;
    let silverWeightGm = 0;
    let goldValueInr = 0;
    let silverValueInr = 0;
    for (const bill of bills) {
        if (String(bill.status || '').toLowerCase() === 'cancelled') continue;
        for (const line of bill.lines || []) {
            const wt = linePhysicalNetWeightGm(line);
            const val = lineValueInr(line);
            if (isGoldLine(line)) {
                goldWeightGm += wt;
                goldValueInr += val;
            } else {
                silverWeightGm += wt;
                silverValueInr += val;
            }
        }
    }
    return {
        goldWeightGm: Math.round(goldWeightGm * 1000) / 1000,
        silverWeightGm: Math.round(silverWeightGm * 1000) / 1000,
        goldValueInr: Math.round(goldValueInr * 100) / 100,
        silverValueInr: Math.round(silverValueInr * 100) / 100,
    };
}

function computeBillStats(bills) {
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    let totalValue = 0;
    let monthCount = 0;
    let todayCount = 0;
    for (const b of bills) {
        if (String(b.status || '').toLowerCase() === 'cancelled') continue;
        totalValue += Number(b.total_inr) || 0;
        const created = b.created_at ? new Date(b.created_at) : null;
        if (created && !Number.isNaN(created.getTime())) {
            if (created >= monthStart) monthCount++;
            if (created >= dayStart) todayCount++;
        }
    }
    return {
        total: bills.filter((b) => String(b.status || '').toLowerCase() !== 'cancelled').length,
        totalValue: Math.round(totalValue * 100) / 100,
        monthCount,
        todayCount,
    };
}

async function buildGstSalesRegisterReport(query, userId, opts = {}) {
    const from = parseDateOrNull(opts.from);
    const to = parseDateOrNull(opts.to);
    const on = parseDateOrNull(opts.on);
    const params = [userId];
    let sql = `SELECT * FROM reseller_erp_bills
               WHERE reseller_user_id = $1
                 AND bill_type = 'sale'
                 AND COALESCE(gst_enabled, true) = true
                 AND LOWER(COALESCE(status, '')) NOT IN ('cancelled')`;
    sql += billDateSqlFragment(params, { from, to, on });
    sql += ` ORDER BY bill_date ASC, id ASC LIMIT 2000`;
    const rows = await query(sql, params);
    const settings = await loadResellerErpSettings(query, userId);
    const sellerGstin = String(settings?.gst?.gstin || '')
        .trim()
        .toUpperCase();
    const mapped = rows.map(mapOfficialBillRow);
    const bills = mapped.map((b) => {
        const gst = computeGstBreakdownForBill(b, sellerGstin);
        const metal = billMetalLabelFromLines(b.lines);
        return {
            bill_number: b.bill_number,
            bill_date: b.bill_date,
            customer_name: b.customer_name,
            item_count: b.item_count,
            total_inr: b.total_inr,
            status: b.status,
            gst_enabled: b.gst_enabled,
            taxable_inr: gst.taxable_inr,
            cgst_inr: gst.cgst_inr,
            sgst_inr: gst.sgst_inr,
            igst_inr: gst.igst_inr,
            gst_total_inr: gst.gst_total_inr,
            metal_type: metal.metal_type,
            gold_weight_gm: metal.gold_weight_gm,
            silver_weight_gm: metal.silver_weight_gm,
        };
    });
    const gst_totals = bills.reduce(
        (acc, b) => {
            acc.taxable_inr = round2(acc.taxable_inr + (Number(b.taxable_inr) || 0));
            acc.cgst_inr = round2(acc.cgst_inr + (Number(b.cgst_inr) || 0));
            acc.sgst_inr = round2(acc.sgst_inr + (Number(b.sgst_inr) || 0));
            acc.igst_inr = round2(acc.igst_inr + (Number(b.igst_inr) || 0));
            acc.gst_total_inr = round2(acc.gst_total_inr + (Number(b.gst_total_inr) || 0));
            acc.net_total_inr = round2(acc.net_total_inr + (Number(b.total_inr) || 0));
            return acc;
        },
        {
            taxable_inr: 0,
            cgst_inr: 0,
            sgst_inr: 0,
            igst_inr: 0,
            gst_total_inr: 0,
            net_total_inr: 0,
        },
    );
    return {
        bills,
        summary: computeBillStats(mapped),
        metal: summarizeMetalFromBills(mapped),
        gst_totals,
        period: { from, to, on },
    };
}

async function buildLaneAllBillsDetailReport(query, userId, opts = {}) {
    const from = parseDateOrNull(opts.from);
    const to = parseDateOrNull(opts.to);
    const on = parseDateOrNull(opts.on);

    const paramsOff = [userId];
    let sqlOff = `SELECT * FROM reseller_erp_bills
                  WHERE reseller_user_id = $1
                    AND bill_type = 'sale'
                    AND LOWER(COALESCE(status, '')) NOT IN ('cancelled')`;
    sqlOff += billDateSqlFragment(paramsOff, { from, to, on });
    sqlOff += ` ORDER BY bill_date ASC, id ASC LIMIT 1500`;

    const paramsSh = [userId];
    let sqlSh = `SELECT * FROM reseller_erp_shadow_bills
                 WHERE reseller_user_id = $1
                   AND LOWER(COALESCE(status, '')) NOT IN ('cancelled', 'void')`;
    sqlSh += billDateSqlFragment(paramsSh, { from, to, on }, '');
    sqlSh += ` ORDER BY bill_date ASC, id ASC LIMIT 1500`;

    const [offRows, shRows] = await Promise.all([query(sqlOff, paramsOff), query(sqlSh, paramsSh)]);
    const bills = [
        ...offRows.map(mapOfficialBillRow),
        ...shRows.map(mapShadowBillRow),
    ].sort((a, b) => {
        const da = String(a.bill_date || '');
        const db = String(b.bill_date || '');
        if (da !== db) return da.localeCompare(db);
        return String(a.bill_number || '').localeCompare(String(b.bill_number || ''), undefined, {
            numeric: true,
            sensitivity: 'base',
        });
    });

    return {
        bills,
        summary: computeBillStats(bills),
        metal: summarizeMetalFromBills(bills),
        period: { from, to, on },
    };
}

function salesRegisterToCsv(report) {
    const header = ['Bill no', 'Date', 'Customer', 'Items', 'Net total'];
    const lines = [header.join(',')];
    for (const b of report.bills || []) {
        const row = [
            b.bill_number,
            b.bill_date,
            `"${String(b.customer_name || '').replace(/"/g, '""')}"`,
            b.item_count,
            Number(b.total_inr).toFixed(2),
        ];
        lines.push(row.join(','));
    }
    return lines.join('\n');
}

function gstSalesRegisterToCsv(report) {
    const header = [
        'Bill no',
        'Date',
        'Customer',
        'Items',
        'Metal',
        'Gold weight (g)',
        'Silver weight (g)',
        'Taxable value',
        'CGST',
        'SGST',
        'IGST',
        'GST total',
        'Net total',
    ];
    const lines = [header.join(',')];
    for (const b of report.bills || []) {
        const row = [
            b.bill_number,
            b.bill_date,
            `"${String(b.customer_name || '').replace(/"/g, '""')}"`,
            b.item_count,
            `"${String(b.metal_type || '').replace(/"/g, '""')}"`,
            Number(b.gold_weight_gm || 0).toFixed(3),
            Number(b.silver_weight_gm || 0).toFixed(3),
            Number(b.taxable_inr || 0).toFixed(2),
            Number(b.cgst_inr || 0).toFixed(2),
            Number(b.sgst_inr || 0).toFixed(2),
            Number(b.igst_inr || 0).toFixed(2),
            Number(b.gst_total_inr || 0).toFixed(2),
            Number(b.total_inr).toFixed(2),
        ];
        lines.push(row.join(','));
    }
    const t = report.gst_totals || {};
    lines.push(
        [
            'TOTAL',
            '',
            '',
            '',
            '',
            '',
            '',
            Number(t.taxable_inr || 0).toFixed(2),
            Number(t.cgst_inr || 0).toFixed(2),
            Number(t.sgst_inr || 0).toFixed(2),
            Number(t.igst_inr || 0).toFixed(2),
            Number(t.gst_total_inr || 0).toFixed(2),
            Number(t.net_total_inr || 0).toFixed(2),
        ].join(','),
    );
    return lines.join('\n');
}

function laneBillsDetailToCsv(report) {
    return salesRegisterToCsv(report);
}

function sumGstRows(rows, key) {
    return round2(rows.reduce((s, r) => s + (Number(r[key]) || 0), 0));
}

function rollupGstTotals(rows) {
    return {
        taxable_inr: sumGstRows(rows, 'taxable_inr'),
        cgst_inr: sumGstRows(rows, 'cgst_inr'),
        sgst_inr: sumGstRows(rows, 'sgst_inr'),
        igst_inr: sumGstRows(rows, 'igst_inr'),
        gst_total_inr: sumGstRows(rows, 'gst_total_inr'),
        net_total_inr: sumGstRows(rows, 'total_inr'),
    };
}

const PURCHASE_JEWELLERY_INCLUSIVE_GST_PCT = 3;
const PURCHASE_JOB_WORK_INCLUSIVE_GST_PCT = 5;

function purchaseInclusiveGstRatePct(row) {
    if (row && (row.purchased_as_job_work === true || row.purchased_as_job_work === 't')) {
        return PURCHASE_JOB_WORK_INCLUSIVE_GST_PCT;
    }
    return PURCHASE_JEWELLERY_INCLUSIVE_GST_PCT;
}

/** Inclusive GST split for purchase / expense totals (default 3% jewellery). */
function computeInclusiveGstSplit(netInr, sellerGstin, buyerGstin, gstRatePct = 3) {
    const net = Number(netInr) || 0;
    if (net <= 0) {
        return {
            taxable_inr: 0,
            cgst_inr: 0,
            sgst_inr: 0,
            igst_inr: 0,
            gst_total_inr: 0,
        };
    }
    const divisor = 1 + gstRatePct / 100;
    const taxable = round2(net / divisor);
    const gstAmt = round2(net - taxable);
    const interstate = isInterstateSupply({ customerGst: buyerGstin }, sellerGstin);
    let cgst_inr = 0;
    let sgst_inr = 0;
    let igst_inr = 0;
    if (interstate) {
        igst_inr = gstAmt;
    } else {
        cgst_inr = round2(gstAmt / 2);
        sgst_inr = round2(gstAmt - cgst_inr);
    }
    return { taxable_inr: taxable, cgst_inr, sgst_inr, igst_inr, gst_total_inr: gstAmt };
}

async function buildGstPurchaseRegisterReport(query, userId, opts = {}) {
    const from = parseDateOrNull(opts.from);
    const to = parseDateOrNull(opts.to);
    const on = parseDateOrNull(opts.on);
    const settings = await loadResellerErpSettings(query, userId);
    const sellerGstin = String(settings?.gst?.gstin || '')
        .trim()
        .toUpperCase();

    const paramsPv = [userId];
    let sqlPv = `SELECT pv.pv_number,
                        pv.entry_date,
                        pv.vendor_name,
                        pv.vendor_bill_ref,
                        pv.amount_inr,
                        pv.metal_type,
                        pv.receipt_no,
                        pv.purchased_as_job_work,
                        c.gstin AS customer_gstin,
                        c.name AS customer_name
                 FROM reseller_erp_purchase_vouchers pv
                 LEFT JOIN reseller_erp_customers c ON c.id = pv.customer_id
                 WHERE pv.reseller_user_id = $1
                   AND COALESCE(pv.amount_inr, 0) > 0`;
    sqlPv += dateSqlFragment(paramsPv, { from, to, on }, 'pv.', 'entry_date');
    sqlPv += ` ORDER BY pv.entry_date ASC, pv.id ASC LIMIT 2000`;

    const paramsLed = [userId];
    let sqlLed = `SELECT e.id,
                         e.entry_date,
                         e.amount_inr,
                         e.narration,
                         e.reference_no,
                         e.purchased_as_job_work,
                         c.gstin AS customer_gstin,
                         c.name AS customer_name
                  FROM reseller_erp_ledger_entries e
                  LEFT JOIN reseller_erp_customers c ON c.id = e.customer_id
                  WHERE e.reseller_user_id = $1
                    AND e.entry_type = 'purchase'
                    AND e.pv_id IS NULL
                    AND COALESCE(e.amount_inr, 0) > 0`;
    sqlLed += dateSqlFragment(paramsLed, { from, to, on }, 'e.', 'entry_date');
    sqlLed += ` ORDER BY e.entry_date ASC, e.id ASC LIMIT 2000`;

    const [pvRows, ledRows] = await Promise.all([
        query(sqlPv, paramsPv),
        query(sqlLed, paramsLed),
    ]);

    const purchases = [];
    for (const row of pvRows) {
        const total = Number(row.amount_inr) || 0;
        const vendorGstin = String(row.customer_gstin || '').trim().toUpperCase();
        const gstRate = purchaseInclusiveGstRatePct(row);
        const gst = computeInclusiveGstSplit(total, sellerGstin, vendorGstin, gstRate);
        purchases.push({
            source: 'pv',
            doc_number: row.pv_number,
            doc_date: normDateIso(row.entry_date) || row.entry_date,
            party_name: row.customer_name || row.vendor_name || 'Supplier',
            reference: row.vendor_bill_ref || row.receipt_no || '',
            metal_type: row.metal_type || null,
            purchased_as_job_work: !!row.purchased_as_job_work,
            gst_rate_pct: gstRate,
            total_inr: total,
            ...gst,
        });
    }
    for (const row of ledRows) {
        const total = Number(row.amount_inr) || 0;
        const vendorGstin = String(row.customer_gstin || '').trim().toUpperCase();
        const gstRate = purchaseInclusiveGstRatePct(row);
        const gst = computeInclusiveGstSplit(total, sellerGstin, vendorGstin, gstRate);
        purchases.push({
            source: 'ledger',
            doc_number: row.reference_no ? String(row.reference_no) : `PUR-${row.id}`,
            doc_date: normDateIso(row.entry_date) || row.entry_date,
            party_name: row.customer_name || row.narration || 'Purchase',
            reference: row.narration || '',
            metal_type: null,
            purchased_as_job_work: !!row.purchased_as_job_work,
            gst_rate_pct: gstRate,
            total_inr: total,
            ...gst,
        });
    }
    purchases.sort((a, b) => {
        const da = String(a.doc_date || '');
        const db = String(b.doc_date || '');
        if (da !== db) return da.localeCompare(db);
        return String(a.doc_number || '').localeCompare(String(b.doc_number || ''), undefined, {
            numeric: true,
            sensitivity: 'base',
        });
    });

    const summary = {
        total: purchases.length,
        totalValue: sumGstRows(purchases, 'total_inr'),
    };
    return {
        purchases,
        summary,
        gst_totals: rollupGstTotals(purchases),
        period: { from, to, on },
    };
}

async function buildGstFilingSummaryReport(query, userId, opts = {}) {
    const [sales, purchases] = await Promise.all([
        buildGstSalesRegisterReport(query, userId, opts),
        buildGstPurchaseRegisterReport(query, userId, opts),
    ]);
    const out = sales.gst_totals || rollupGstTotals([]);
    const inp = purchases.gst_totals || rollupGstTotals([]);
    const net_gst = {
        output_cgst_inr: out.cgst_inr || 0,
        output_sgst_inr: out.sgst_inr || 0,
        output_igst_inr: out.igst_inr || 0,
        output_gst_total_inr: out.gst_total_inr || 0,
        input_cgst_inr: inp.cgst_inr || 0,
        input_sgst_inr: inp.sgst_inr || 0,
        input_igst_inr: inp.igst_inr || 0,
        input_gst_total_inr: inp.gst_total_inr || 0,
        net_cgst_inr: round2((out.cgst_inr || 0) - (inp.cgst_inr || 0)),
        net_sgst_inr: round2((out.sgst_inr || 0) - (inp.sgst_inr || 0)),
        net_igst_inr: round2((out.igst_inr || 0) - (inp.igst_inr || 0)),
        net_gst_payable_inr: round2((out.gst_total_inr || 0) - (inp.gst_total_inr || 0)),
    };
    return {
        sales,
        purchases,
        net_gst,
        period: sales.period,
    };
}

function gstPurchaseRegisterToCsv(report) {
    const header = [
        'Type',
        'Doc no',
        'Date',
        'Party',
        'Reference',
        'Taxable value',
        'CGST',
        'SGST',
        'IGST',
        'GST total',
        'Net total',
    ];
    const lines = [header.join(',')];
    for (const p of report.purchases || []) {
        lines.push(
            [
                p.source === 'pv' ? 'PV' : 'Purchase',
                p.doc_number,
                p.doc_date,
                `"${String(p.party_name || '').replace(/"/g, '""')}"`,
                `"${String(p.reference || '').replace(/"/g, '""')}"`,
                Number(p.taxable_inr || 0).toFixed(2),
                Number(p.cgst_inr || 0).toFixed(2),
                Number(p.sgst_inr || 0).toFixed(2),
                Number(p.igst_inr || 0).toFixed(2),
                Number(p.gst_total_inr || 0).toFixed(2),
                Number(p.total_inr || 0).toFixed(2),
            ].join(','),
        );
    }
    const t = report.gst_totals || {};
    lines.push(
        [
            'TOTAL',
            '',
            '',
            '',
            '',
            Number(t.taxable_inr || 0).toFixed(2),
            Number(t.cgst_inr || 0).toFixed(2),
            Number(t.sgst_inr || 0).toFixed(2),
            Number(t.igst_inr || 0).toFixed(2),
            Number(t.gst_total_inr || 0).toFixed(2),
            Number(t.net_total_inr || 0).toFixed(2),
        ].join(','),
    );
    return lines.join('\n');
}

function gstFilingSummaryToCsv(report) {
    const lines = ['GST FILING SUMMARY', ''];
    lines.push('=== OUTPUT TAX (GST SALES) ===');
    lines.push(gstSalesRegisterToCsv(report.sales));
    lines.push('');
    lines.push('=== INPUT TAX (PURCHASES & PV) ===');
    lines.push(gstPurchaseRegisterToCsv(report.purchases));
    lines.push('');
    const n = report.net_gst || {};
    lines.push('=== NET GST PAYABLE (OUTPUT - INPUT) ===');
    lines.push(
        [
            'Net CGST',
            'Net SGST',
            'Net IGST',
            'Net GST payable',
        ].join(','),
    );
    lines.push(
        [
            Number(n.net_cgst_inr || 0).toFixed(2),
            Number(n.net_sgst_inr || 0).toFixed(2),
            Number(n.net_igst_inr || 0).toFixed(2),
            Number(n.net_gst_payable_inr || 0).toFixed(2),
        ].join(','),
    );
    return lines.join('\n');
}

module.exports = {
    buildGstSalesRegisterReport,
    buildLaneAllBillsDetailReport,
    buildGstPurchaseRegisterReport,
    buildGstFilingSummaryReport,
    gstSalesRegisterToCsv,
    gstPurchaseRegisterToCsv,
    gstFilingSummaryToCsv,
    laneBillsDetailToCsv,
};
