/**
 * Staff daybook — every ledger entry and bill saved by one operator,
 * with running cash and metal (gold / silver) balances for the period.
 */

function round2(n) {
    return Math.round(Number(n || 0) * 100) / 100;
}
function round3(n) {
    return Math.round(Number(n || 0) * 1000) / 1000;
}

function cashSign(entryType) {
    const t = String(entryType || '').toLowerCase();
    if (/out|expense|salary|debit|purchase|issue/.test(t) && !/payment_in|received/.test(t)) return -1;
    if (t === 'payment_out' || t === 'expense' || t === 'salary') return -1;
    return 1;
}

function metalSign(entryType) {
    const t = String(entryType || '').toLowerCase();
    if (/issue|out|sale/.test(t)) return -1;
    return 1;
}

async function buildStaffDaybook(query, resellerUserId, opts) {
    const from = opts.from || '2000-01-01';
    const to = opts.to || '2100-01-01';
    const staff = String(opts.staff || '').trim();
    const staffSql = staff ? `AND lower(trim(COALESCE(created_by_name, ''))) = lower(trim($4))` : '';
    const params = staff ? [resellerUserId, from, to, staff] : [resellerUserId, from, to];

    const ledger = await query(
        `SELECT id, entry_date, created_at, entry_type, amount_inr, metal_gm, jewellery_metal,
                narration, payment_mode, ledger_category, created_by_name, reference_no
         FROM reseller_erp_ledger_entries
         WHERE reseller_user_id = $1
           AND entry_date >= $2::date AND entry_date <= $3::date
           ${staffSql}
         ORDER BY entry_date, created_at, id`,
        params,
    );
    const bills = await query(
        `SELECT id, bill_date AS entry_date, created_at, bill_type AS entry_type, total_inr AS amount_inr,
                bill_number AS reference_no, created_by_name, status, notes AS narration
         FROM reseller_erp_bills
         WHERE reseller_user_id = $1
           AND COALESCE(bill_date, created_at::date) >= $2::date
           AND COALESCE(bill_date, created_at::date) <= $3::date
           ${staffSql}
         ORDER BY COALESCE(bill_date, created_at::date), created_at, id`,
        params,
    );

    const beforeParams = staff ? [resellerUserId, from, staff] : [resellerUserId, from];
    const beforeStaff = staff ? `AND lower(trim(COALESCE(created_by_name, ''))) = lower(trim($3))` : '';
    const priorLedger = await query(
        `SELECT entry_type, amount_inr, metal_gm, jewellery_metal
         FROM reseller_erp_ledger_entries
         WHERE reseller_user_id = $1 AND entry_date < $2::date ${beforeStaff}`,
        beforeParams,
    );
    const priorBills = await query(
        `SELECT bill_type AS entry_type, total_inr AS amount_inr
         FROM reseller_erp_bills
         WHERE reseller_user_id = $1 AND COALESCE(bill_date, created_at::date) < $2::date ${beforeStaff}`,
        beforeParams,
    );

    let openCash = 0;
    let openGold = 0;
    let openSilver = 0;
    for (const r of priorLedger) {
        openCash += cashSign(r.entry_type) * Number(r.amount_inr || 0);
        const g = metalSign(r.entry_type) * Number(r.metal_gm || 0);
        const metal = String(r.jewellery_metal || '').toLowerCase();
        if (metal.startsWith('gold')) openGold += g;
        else if (metal.startsWith('silver')) openSilver += g;
    }
    for (const r of priorBills) {
        openCash += cashSign(r.entry_type) * Number(r.amount_inr || 0);
    }

    const rows = [
        ...ledger.map((r) => ({
            source: 'ledger',
            id: r.id,
            at: r.created_at,
            date: r.entry_date,
            entry_type: r.entry_type,
            staff: r.created_by_name || '',
            ref: r.reference_no || '',
            narration: r.narration || '',
            category: r.ledger_category || r.payment_mode || '',
            metal: r.jewellery_metal || '',
            amount_inr: round2(r.amount_inr),
            metal_gm: round3(r.metal_gm),
        })),
        ...bills.map((r) => ({
            source: 'bill',
            id: r.id,
            at: r.created_at,
            date: r.entry_date,
            entry_type: r.entry_type,
            staff: r.created_by_name || '',
            ref: r.reference_no || '',
            narration: r.narration || r.status || '',
            category: 'bill',
            metal: '',
            amount_inr: round2(r.amount_inr),
            metal_gm: 0,
        })),
    ].sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.at).localeCompare(String(b.at)));

    let cash = openCash;
    let gold = openGold;
    let silver = openSilver;
    const lined = rows.map((r) => {
        cash += cashSign(r.entry_type) * Number(r.amount_inr || 0);
        const g = metalSign(r.entry_type) * Number(r.metal_gm || 0);
        const metal = String(r.metal || '').toLowerCase();
        if (metal.startsWith('gold')) gold += g;
        else if (metal.startsWith('silver')) silver += g;
        return {
            ...r,
            cash_balance_inr: round2(cash),
            gold_balance_gm: round3(gold),
            silver_balance_gm: round3(silver),
        };
    });

    const staffRows = await query(
        `SELECT DISTINCT created_by_name AS name
         FROM reseller_erp_ledger_entries
         WHERE reseller_user_id = $1 AND COALESCE(created_by_name, '') <> ''
         UNION
         SELECT DISTINCT created_by_name
         FROM reseller_erp_bills
         WHERE reseller_user_id = $1 AND COALESCE(created_by_name, '') <> ''
         ORDER BY 1`,
        [resellerUserId],
    );

    return {
        staff: staff || 'All staff',
        from,
        to,
        staff_options: staffRows.map((r) => r.name).filter(Boolean),
        opening: {
            cash_inr: round2(openCash),
            gold_gm: round3(openGold),
            silver_gm: round3(openSilver),
        },
        closing: {
            cash_inr: round2(cash),
            gold_gm: round3(gold),
            silver_gm: round3(silver),
        },
        rows: lined,
    };
}

module.exports = { buildStaffDaybook };
