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
        created_at: row.created_at,
    };
}

function billDateSqlFragment(params, { from, to, on }, alias = '') {
    const col = `${alias}bill_date`;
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

function isGoldLine(line) {
    return String(line?.metal_type || line?.metalType || '').toLowerCase().includes('gold');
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

module.exports = {
    buildGstSalesRegisterReport,
    buildLaneAllBillsDetailReport,
    gstSalesRegisterToCsv,
    laneBillsDetailToCsv,
};
