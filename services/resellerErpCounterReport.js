const { isErpShopAdmin } = require('./resellerErpOperators');
const { loadJewelleryLedgerMetalEnabled } = require('./erpJewelleryLedgerSettings');
const { normalizeJewelleryMetal } = require('./erpLedgerMetal');

const COUNTERS = ['metal', 'item', 'approval', 'stock'];
const JEWELLERY_METALS = new Set(['gold', 'silver']);
const COUNTER_SESSION_KEYS = [
    'erpCounterAdds',
    'erpCounterRemoves',
    'estimateOpenedAt',
    'approvalIssuedAt',
    'approvalIssuedGm',
    'approvalReturnedAt',
    'approvalReturnedGm',
    'approvalClosedAt',
    'approvalNarration',
    'approvalSourceEstimateNumber',
    'approvalSourceEstimateStatus',
    'approvalLineAdds',
    'approvalLineRemoves',
];

function gm(n) {
    const v = Number(n);
    if (!Number.isFinite(v)) return 0;
    return v;
}

function isoDate(raw, fallback) {
    const s = String(raw || '').trim().slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    return fallback;
}

function pad2(n) {
    return String(n).padStart(2, '0');
}

function localIsoDay(d) {
    if (!(d instanceof Date) || !Number.isFinite(d.getTime())) return '';
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function isoDay(raw) {
    if (raw == null || raw === '') return '';
    if (raw instanceof Date) return localIsoDay(raw);
    const s = String(raw).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s.slice(0, 10)) && (s.length === 10 || s[10] === ' ')) {
        return s.slice(0, 10);
    }
    if (/^\d{4}-\d{2}-\d{2}T/.test(s)) {
        const d = new Date(s);
        return localIsoDay(d) || s.slice(0, 10);
    }
    const d = new Date(s);
    return localIsoDay(d);
}

function addDaysIso(iso, n) {
    const parts = String(iso || '').split('-').map(Number);
    if (parts.length !== 3 || parts.some((x) => !Number.isFinite(x))) return iso;
    const dt = new Date(parts[0], parts[1] - 1, parts[2] + n);
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const d = String(dt.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

function inRange(day, from, to) {
    if (!day) return false;
    return day >= from && day <= to;
}

function parseJson(raw, fallback) {
    if (raw == null) return fallback;
    if (typeof raw === 'object') return raw;
    if (typeof raw === 'string') {
        try {
            return JSON.parse(raw);
        } catch {
            return fallback;
        }
    }
    return fallback;
}

function parseLines(raw) {
    const v = parseJson(raw, []);
    return Array.isArray(v) ? v : [];
}

function parseSession(raw) {
    const v = parseJson(raw, {});
    return v && typeof v === 'object' && !Array.isArray(v) ? { ...v } : {};
}

function lineWeightGm(line) {
    if (!line || typeof line !== 'object') return 0;
    return gm(
        line.originalWeightGm ??
            line.weightGm ??
            line.weight_gm ??
            line.net_weight ??
            line.net_weight_gm ??
            line.avg_weight ??
            line.avgWeight,
    );
}

function lineBarcode(line) {
    return String(line?.barcode || line?.code || line?.item_code || line?.itemCode || '')
        .trim()
        .toUpperCase();
}

function lineJewelleryMetal(line, pieceMetal) {
    const fromLine = normalizeJewelleryMetal(
        line?.metal_type || line?.metal || line?.metalType || line?.jewellery_metal,
    );
    if (fromLine) return fromLine;
    const fromPiece = normalizeJewelleryMetal(pieceMetal);
    if (fromPiece) return fromPiece;
    return 'silver';
}

function emptyMoves() {
    return {
        metal: { receipt: 0, issue: 0 },
        item: { receipt: 0, issue: 0 },
        approval: { receipt: 0, issue: 0 },
        stock: { receipt: 0, issue: 0 },
    };
}

function applyMove(acc, fromCounter, toCounter, weight, day, from, to) {
    const w = gm(weight);
    if (!(w >= 0.0005) || !inRange(day, from, to)) return;
    if (fromCounter && acc[fromCounter]) acc[fromCounter].issue += w;
    if (toCounter && acc[toCounter]) acc[toCounter].receipt += w;
}

function seedEstimateCounterAdds(lines, atIso, pieceMetalByBarcode) {
    const at = atIso || new Date().toISOString();
    const adds = [];
    for (const line of lines || []) {
        const barcode = lineBarcode(line);
        const weight = lineWeightGm(line);
        if (!(weight >= 0.0005)) continue;
        adds.push({
            at,
            gm: weight,
            metal: lineJewelleryMetal(line, barcode ? pieceMetalByBarcode?.[barcode] : null),
            barcode: barcode || null,
        });
    }
    return adds;
}

function seedEstimateCounterSession(session, lines) {
    const next = { ...(session || {}) };
    if (!next.estimateOpenedAt) next.estimateOpenedAt = new Date().toISOString();
    if (!Array.isArray(next.erpCounterAdds) || !next.erpCounterAdds.length) {
        next.erpCounterAdds = seedEstimateCounterAdds(lines, next.estimateOpenedAt);
    }
    if (!Array.isArray(next.erpCounterRemoves)) next.erpCounterRemoves = [];
    return next;
}

function mergeEstimateCounterSession(prevSession, prevLines, nextLines) {
    const session = seedEstimateCounterSession(prevSession || {}, prevLines || []);
    const at = new Date().toISOString();
    const prevMap = new Map();
    for (const line of prevLines || []) {
        const key = lineBarcode(line) || `anon:${lineWeightGm(line)}:${JSON.stringify(line.sku || '')}`;
        prevMap.set(key, line);
    }
    const nextMap = new Map();
    for (const line of nextLines || []) {
        const key = lineBarcode(line) || `anon:${lineWeightGm(line)}:${JSON.stringify(line.sku || '')}`;
        nextMap.set(key, line);
    }
    for (const [key, line] of nextMap) {
        if (prevMap.has(key)) continue;
        const weight = lineWeightGm(line);
        if (!(weight >= 0.0005)) continue;
        session.erpCounterAdds.push({
            at,
            gm: weight,
            metal: lineJewelleryMetal(line),
            barcode: lineBarcode(line) || key,
        });
    }
    for (const [key, line] of prevMap) {
        if (nextMap.has(key)) continue;
        const weight = lineWeightGm(line);
        if (!(weight >= 0.0005)) continue;
        session.erpCounterRemoves.push({
            at,
            gm: weight,
            metal: lineJewelleryMetal(line),
            barcode: lineBarcode(line) || key,
        });
    }
    return session;
}

function preserveCounterSessionFields(prevSession, incoming) {
    const next = { ...(prevSession || {}), ...(incoming || {}) };
    for (const key of COUNTER_SESSION_KEYS) {
        if (prevSession && prevSession[key] != null) next[key] = prevSession[key];
    }
    return next;
}

function stampApprovalIssuedSession(session, lines) {
    const next = { ...(session || {}) };
    const issuedAt = new Date().toISOString();
    next.approvalIssuedAt = issuedAt;
    next.approvalIssuedGm = (lines || []).reduce((s, l) => s + lineWeightGm(l), 0);
    next.approvalReturnedAt = undefined;
    next.approvalReturnedGm = undefined;
    delete next.approvalReturnedAt;
    delete next.approvalReturnedGm;
    return next;
}

function stampApprovalReturnedSession(session, lines) {
    const next = { ...(session || {}) };
    next.approvalReturnedAt = new Date().toISOString();
    next.approvalReturnedGm = (lines || []).reduce((s, l) => s + lineWeightGm(l), 0);
    return next;
}

function stampApprovalLineDiff(session, prevLines, nextLines) {
    const next = { ...(session || {}) };
    if (!Array.isArray(next.approvalLineAdds)) next.approvalLineAdds = [];
    if (!Array.isArray(next.approvalLineRemoves)) next.approvalLineRemoves = [];
    const at = new Date().toISOString();
    const prevMap = new Map();
    for (const line of prevLines || []) {
        const key = lineBarcode(line);
        if (key) prevMap.set(key, line);
    }
    const nextMap = new Map();
    for (const line of nextLines || []) {
        const key = lineBarcode(line);
        if (key) nextMap.set(key, line);
    }
    for (const [key, line] of nextMap) {
        if (prevMap.has(key)) continue;
        const weight = lineWeightGm(line);
        if (!(weight >= 0.0005)) continue;
        next.approvalLineAdds.push({
            at,
            gm: weight,
            metal: lineJewelleryMetal(line),
            barcode: key,
        });
    }
    for (const [key, line] of prevMap) {
        if (nextMap.has(key)) continue;
        const weight = lineWeightGm(line);
        if (!(weight >= 0.0005)) continue;
        next.approvalLineRemoves.push({
            at,
            gm: weight,
            metal: lineJewelleryMetal(line),
            barcode: key,
        });
    }
    return next;
}

function historyRows(session, field) {
    const rows = session && Array.isArray(session[field]) ? session[field] : [];
    return rows
        .map((r) => ({
            at: isoDay(r.at || r.date || r.when),
            gm: gm(r.gm ?? r.weight_gm ?? r.weightGm),
            metal: normalizeJewelleryMetal(r.metal || r.jewellery_metal) || 'silver',
            barcode: String(r.barcode || '').trim().toUpperCase() || null,
        }))
        .filter((r) => r.gm >= 0.0005);
}

function lineGroups(lines, pieceMetalByBarcode) {
    const groups = { gold: 0, silver: 0 };
    for (const line of lines || []) {
        const w = lineWeightGm(line);
        if (!(w >= 0.0005)) continue;
        const metal = lineJewelleryMetal(
            line,
            pieceMetalByBarcode ? pieceMetalByBarcode.get(lineBarcode(line)) : null,
        );
        groups[metal] = (groups[metal] || 0) + w;
    }
    return groups;
}

function matchesMetalFilter(metal, filter) {
    if (!filter || !JEWELLERY_METALS.has(filter)) return true;
    return metal === filter;
}

function applyFiltered(acc, fromCounter, toCounter, weight, day, from, to, metal, filter) {
    if (!matchesMetalFilter(metal, filter)) return;
    applyMove(acc, fromCounter, toCounter, weight, day, from, to);
}

async function loadPieceMetalMap(query, resellerUserId) {
    const rows = await query(
        `SELECT barcode, metal_type
         FROM reseller_erp_stock_pieces
         WHERE reseller_user_id = $1`,
        [resellerUserId],
    );
    const map = new Map();
    for (const r of rows) {
        const bc = String(r.barcode || '').trim().toUpperCase();
        if (!bc) continue;
        map.set(bc, r.metal_type || null);
    }
    return map;
}

async function documentMovements(query, resellerUserId, from, to, jewelleryMetalFilter) {
    const jm = normalizeJewelleryMetal(jewelleryMetalFilter);
    const acc = emptyMoves();
    const bills = await query(
        `SELECT id, bill_number, bill_type, status, bill_date, created_at, updated_at, lines_json, session_json
         FROM reseller_erp_bills
         WHERE reseller_user_id = $1
           AND LOWER(TRIM(bill_type)) IN ('estimate', 'approval', 'sale')
           AND LOWER(TRIM(COALESCE(status, ''))) NOT IN ('cancelled', 'canceled')`,
        [resellerUserId],
    );
    const pieceMetalByBarcode = await loadPieceMetalMap(query, resellerUserId);
    const billedSaleIds = new Set();
    const billedSaleNumbers = new Set();
    const stockFromApprovalRemoves = new Set();
    for (const b of bills) {
        const session = parseSession(b.session_json);
        const saleId = Number(session.billedSaleBillId);
        if (Number.isFinite(saleId) && saleId > 0) billedSaleIds.add(saleId);
        const saleNo = String(session.billedSaleBillNumber || '').trim().toUpperCase();
        if (saleNo) billedSaleNumbers.add(saleNo);
        for (const row of historyRows(session, 'approvalLineRemoves')) {
            if (row.barcode) stockFromApprovalRemoves.add(String(row.barcode).toUpperCase());
        }
    }

    for (const b of bills) {
        const type = String(b.bill_type || '').toLowerCase();
        const status = String(b.status || '').toLowerCase();
        const session = parseSession(b.session_json);
        const created = isoDay(b.created_at) || isoDay(b.bill_date);
        const issuedAt = isoDay(session.approvalIssuedAt);
        const returnedAt = isoDay(session.approvalReturnedAt);
        const billedAt =
            isoDay(session.approvalClosedAt) || isoDay(session.billedAt) || isoDay(b.updated_at) || isoDay(b.bill_date);
        const wasApproval = !!(
            issuedAt ||
            session.approvalNarration ||
            session.approvalClosedAt ||
            type === 'approval'
        );
        const groups = lineGroups(parseLines(b.lines_json), pieceMetalByBarcode);
        const issuedGmByMetal = {};
        if (session.approvalIssuedGm != null && Number(session.approvalIssuedGm) > 0 && Object.keys(groups).length) {
            const totalNow = groups.gold + groups.silver;
            const issued = gm(session.approvalIssuedGm);
            if (totalNow >= 0.0005) {
                issuedGmByMetal.gold = groups.gold;
                issuedGmByMetal.silver = groups.silver;
                if (Math.abs(issued - totalNow) >= 0.0005) {
                    issuedGmByMetal.gold = groups.gold;
                    issuedGmByMetal.silver = groups.silver;
                }
            }
        }

        if (type === 'sale' && wasApproval) {
            for (const metal of ['gold', 'silver']) {
                const w = groups[metal] || 0;
                applyFiltered(acc, 'item', 'approval', w, issuedAt || created, from, to, metal, jm);
                applyFiltered(acc, 'approval', null, w, billedAt, from, to, metal, jm);
            }
            for (const row of historyRows(session, 'approvalLineRemoves')) {
                applyFiltered(acc, 'item', 'approval', row.gm, issuedAt || created, from, to, row.metal, jm);
                applyFiltered(acc, 'approval', 'stock', row.gm, row.at || billedAt, from, to, row.metal, jm);
            }
            continue;
        }

        if (type === 'sale' && !wasApproval) {
            if (billedSaleIds.has(Number(b.id))) continue;
            const no = String(b.bill_number || '').trim().toUpperCase();
            if (no && billedSaleNumbers.has(no)) continue;
            for (const metal of ['gold', 'silver']) {
                const w = groups[metal] || 0;
                applyFiltered(acc, 'item', null, w, isoDay(b.bill_date) || created, from, to, metal, jm);
            }
            continue;
        }

        if (type === 'approval') {
            const dayIssued = issuedAt || isoDay(b.bill_date) || created;
            for (const line of parseLines(b.lines_json)) {
                const w = lineWeightGm(line);
                const metal = lineJewelleryMetal(
                    line,
                    pieceMetalByBarcode.get(lineBarcode(line)),
                );
                const bc = lineBarcode(line);
                const fromStock = bc && stockFromApprovalRemoves.has(bc);
                applyFiltered(
                    acc,
                    fromStock ? 'stock' : 'item',
                    'approval',
                    w,
                    dayIssued,
                    from, to, metal, jm,
                );
            }
            for (const row of historyRows(session, 'approvalLineRemoves')) {
                applyFiltered(acc, 'item', 'approval', row.gm, dayIssued, from, to, row.metal, jm);
                applyFiltered(acc, 'approval', 'stock', row.gm, row.at || dayIssued, from, to, row.metal, jm);
            }
            continue;
        }

        if (type !== 'estimate') continue;

        const adds = historyRows(session, 'erpCounterAdds');
        const removes = historyRows(session, 'erpCounterRemoves');
        const billed = status === 'billed';

        if (wasApproval && !returnedAt) {
            for (const metal of ['gold', 'silver']) {
                const w = groups[metal] || 0;
                applyFiltered(acc, 'item', 'approval', w, issuedAt || created, from, to, metal, jm);
            }
            continue;
        }

        if (wasApproval && returnedAt) {
            for (const metal of ['gold', 'silver']) {
                const issuedW = issuedGmByMetal[metal] || groups[metal] || 0;
                const returnedW = groups[metal] || 0;
                applyFiltered(acc, 'item', 'approval', issuedW, issuedAt || created, from, to, metal, jm);
                applyFiltered(
                    acc,
                    'approval',
                    'stock',
                    gm(session.approvalReturnedGm) > 0 ? returnedW : returnedW,
                    returnedAt,
                    from,
                    to,
                    metal,
                    jm,
                );
            }
            for (const row of adds) {
                if (isoDay(row.at) > returnedAt) {
                    applyFiltered(acc, 'item', 'stock', row.gm, row.at, from, to, row.metal, jm);
                }
            }
            for (const row of removes) {
                if (isoDay(row.at) >= returnedAt) {
                    applyFiltered(acc, 'stock', 'item', row.gm, row.at, from, to, row.metal, jm);
                }
            }
            if (billed) {
                for (const metal of ['gold', 'silver']) {
                    applyFiltered(acc, 'stock', null, groups[metal] || 0, billedAt, from, to, metal, jm);
                }
            }
            continue;
        }

        if (adds.length) {
            for (const row of adds) {
                if (row.barcode && stockFromApprovalRemoves.has(String(row.barcode).toUpperCase())) continue;
                applyFiltered(acc, 'item', 'stock', row.gm, row.at || created, from, to, row.metal, jm);
            }
            for (const row of removes) applyFiltered(acc, 'stock', 'item', row.gm, row.at, from, to, row.metal, jm);
        } else {
            for (const metal of ['gold', 'silver']) {
                applyFiltered(acc, 'item', 'stock', groups[metal] || 0, created, from, to, metal, jm);
            }
        }
        if (billed) {
            for (const metal of ['gold', 'silver']) {
                applyFiltered(acc, 'stock', null, groups[metal] || 0, billedAt, from, to, metal, jm);
            }
        }
    }

    return acc;
}

async function ensureCounterOpeningSchema(pool) {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS reseller_erp_counter_openings (
            id SERIAL PRIMARY KEY,
            reseller_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            counter_key VARCHAR(32) NOT NULL,
            opening_gm NUMERIC(18, 6) NOT NULL DEFAULT 0,
            opening_date DATE NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
            UNIQUE (reseller_user_id, counter_key)
        );
    `);
    await pool.query(`
        ALTER TABLE reseller_erp_counter_openings
            ALTER COLUMN counter_key TYPE VARCHAR(64);
    `).catch(() => {});
}

async function counterMovements(query, resellerUserId, from, to, jewelleryMetalFilter) {
    const jm = normalizeJewelleryMetal(jewelleryMetalFilter);
    const params = [resellerUserId, from, to];
    let catSql = `LOWER(TRIM(COALESCE(ledger_category, ''))) IN ('metal', 'item')`;
    if (jm && JEWELLERY_METALS.has(jm)) {
        params.push(jm);
        catSql = `LOWER(TRIM(COALESCE(ledger_category, ''))) IN ('metal', 'item')
            AND LOWER(TRIM(COALESCE(jewellery_metal, 'silver'))) = $${params.length}`;
    }
    const ledgerGramsSql = `
        CASE
            WHEN LOWER(TRIM(COALESCE(ledger_category, ''))) = 'metal' THEN
                CASE
                    WHEN COALESCE(gross_wt_gm, 0) > 0 THEN ABS(gross_wt_gm)
                    WHEN COALESCE(metal_pct, 0) > 0 AND ABS(COALESCE(metal_gm, 0)) > 0
                        THEN ABS(metal_gm) / (metal_pct / 100.0)
                    ELSE ABS(COALESCE(metal_gm, 0))
                END
            ELSE ABS(COALESCE(metal_gm, 0))
        END`;
    const metalItem = await query(
        `
        SELECT
            LOWER(TRIM(COALESCE(ledger_category, ''))) AS cat,
            COALESCE(SUM(${ledgerGramsSql}) FILTER (
                WHERE entry_type IN ('payment_in', 'purchase', 'opening', 'suspense_in')
                  AND COALESCE(fixed_asset_metal, false) = false
            ), 0)::float AS receipt_gm,
            COALESCE(SUM(${ledgerGramsSql}) FILTER (
                WHERE entry_type IN ('payment_out', 'expense')
                  AND COALESCE(fixed_asset_metal, false) = false
            ), 0)::float AS issue_gm
        FROM reseller_erp_ledger_entries
        WHERE reseller_user_id = $1
          AND COALESCE(ledger_scope, 'official') = 'official'
          AND entry_date >= $2::date
          AND entry_date <= $3::date
          AND ${catSql}
        GROUP BY 1
        `,
        params,
    );

    const acc = emptyMoves();
    for (const r of metalItem) {
        const k = r.cat === 'item' ? 'item' : 'metal';
        acc[k].receipt += gm(r.receipt_gm);
        acc[k].issue += gm(r.issue_gm);
    }

    const docs = await documentMovements(query, resellerUserId, from, to, jm);
    acc.item.receipt += docs.item.receipt;
    acc.item.issue += docs.item.issue;
    acc.approval.receipt += docs.approval.receipt;
    acc.approval.issue += docs.approval.issue;
    acc.stock.receipt += docs.stock.receipt;
    acc.stock.issue += docs.stock.issue;
    return acc;
}

async function loadOpenings(query, resellerUserId) {
    const rows = await query(
        `SELECT counter_key, opening_gm, opening_date
         FROM reseller_erp_counter_openings WHERE reseller_user_id = $1`,
        [resellerUserId],
    );
    const map = {};
    for (const r of rows) {
        map[String(r.counter_key)] = {
            opening_gm: gm(r.opening_gm),
            opening_date: String(r.opening_date).slice(0, 10),
        };
    }
    return map;
}

function metalCounterLabel(baseKey, jewelleryMetal) {
    const jm = normalizeJewelleryMetal(jewelleryMetal);
    if (baseKey === 'metal' && jm && JEWELLERY_METALS.has(jm)) {
        return `metal ${jm}`;
    }
    return baseKey;
}

function openingKeyForCounter(baseKey, jewelleryMetal) {
    const jm = normalizeJewelleryMetal(jewelleryMetal);
    if (jm && JEWELLERY_METALS.has(jm)) return `${baseKey}_${jm}`;
    return baseKey;
}

async function buildCounterReport(query, resellerUserId, from, to, opts = {}) {
    const jewelleryMetal = normalizeJewelleryMetal(opts.jewelleryMetal);
    const openings = await loadOpenings(query, resellerUserId);
    const moveCache = new Map();
    const moves = async (a, b) => {
        const k = `${a}|${b}`;
        if (!moveCache.has(k)) {
            moveCache.set(k, await counterMovements(query, resellerUserId, a, b, jewelleryMetal));
        }
        return moveCache.get(k);
    };
    const rows = [];
    for (const key of COUNTERS) {
        const openKey = openingKeyForCounter(key, jewelleryMetal);
        const open =
            openings[openKey] ||
            openings[key] ||
            { opening_gm: 0, opening_date: from };
        const start = open.opening_date && open.opening_date < from ? open.opening_date : from;
        const beforeTo = from > start
            ? await moves(start, addDaysIso(from, -1))
            : null;
        const period = await moves(from, to);
        const mvBefore = beforeTo && from > start ? beforeTo[key] : { receipt: 0, issue: 0 };
        const mv = period[key];
        const opening = gm(open.opening_gm) + gm(mvBefore.receipt) - gm(mvBefore.issue);
        const receipt = gm(mv.receipt);
        const issue = gm(mv.issue);
        rows.push({
            counter: metalCounterLabel(key, jewelleryMetal),
            opening,
            receipt,
            issue,
            closing: opening + receipt - issue,
            opening_date: open.opening_date || null,
            counter_key: key,
            opening_store_key: openKey,
        });
    }
    const total = rows.reduce(
        (acc, r) => ({
            opening: acc.opening + r.opening,
            receipt: acc.receipt + r.receipt,
            issue: acc.issue + r.issue,
            closing: acc.closing + r.closing,
        }),
        { opening: 0, receipt: 0, issue: 0, closing: 0 },
    );
    return { from, to, rows, total, openings, jewellery_metal: jewelleryMetal || null };
}

function registerResellerErpCounterReportRoutes(app, { query, pool, checkAuth, requireJson, erpGate }) {
    ensureCounterOpeningSchema(pool).catch((e) => console.warn('counter openings schema:', e.message));

    app.get('/api/reseller/erp/ledger/reports/counter-wise', checkAuth, erpGate, async (req, res) => {
        try {
            if (!(await loadJewelleryLedgerMetalEnabled(query, req.user.id))) {
                return res.status(403).json({ error: 'Turn on Ledger in metal under Print formats → Templates' });
            }
            const today = new Date().toISOString().slice(0, 10);
            const from = isoDate(req.query.from, today);
            const to = isoDate(req.query.to, today);
            const jewelleryMetal = normalizeJewelleryMetal(
                req.query.jewellery_metal || req.query.jewelleryMetal || req.query.metal,
            );
            const report = await buildCounterReport(query, req.user.id, from, to, {
                jewelleryMetal,
            });
            res.json(report);
        } catch (e) {
            console.error('counter-wise report:', e);
            res.status(500).json({ error: e.message || 'Failed to load counter report' });
        }
    });

    app.get('/api/reseller/erp/ledger/counter-openings', checkAuth, erpGate, async (req, res) => {
        try {
            const openings = await loadOpenings(query, req.user.id);
            res.json({ openings });
        } catch (e) {
            res.status(500).json({ error: e.message || 'Failed to load openings' });
        }
    });

    app.put('/api/reseller/erp/ledger/counter-openings', checkAuth, erpGate, requireJson, async (req, res) => {
        try {
            if (!isErpShopAdmin(req)) {
                return res.status(403).json({ error: 'Only an ERP admin can set counter openings.' });
            }
            const key = String(req.body.counter_key || '').trim().toLowerCase();
            const allowed = [
                ...COUNTERS,
                'metal_silver',
                'metal_gold',
                'item_silver',
                'item_gold',
                'approval_silver',
                'approval_gold',
                'stock_silver',
                'stock_gold',
            ];
            if (!allowed.includes(key)) return res.status(400).json({ error: 'Invalid counter' });
            const openingGm = gm(req.body.opening_gm);
            const openingDate = isoDate(req.body.opening_date, new Date().toISOString().slice(0, 10));
            const rows = await query(
                `INSERT INTO reseller_erp_counter_openings
                    (reseller_user_id, counter_key, opening_gm, opening_date, updated_at)
                 VALUES ($1, $2, $3, $4::date, NOW())
                 ON CONFLICT (reseller_user_id, counter_key)
                 DO UPDATE SET opening_gm = EXCLUDED.opening_gm, opening_date = EXCLUDED.opening_date, updated_at = NOW()
                 RETURNING counter_key, opening_gm, opening_date`,
                [req.user.id, key, openingGm, openingDate],
            );
            res.json({ opening: rows[0] });
        } catch (e) {
            res.status(500).json({ error: e.message || 'Failed to save opening' });
        }
    });

    app.delete('/api/reseller/erp/ledger/counter-openings/:key', checkAuth, erpGate, async (req, res) => {
        try {
            if (!isErpShopAdmin(req) || !req.session?.shadowUnlocked) {
                return res.status(403).json({ error: 'Delete is only available in Jainav mode.' });
            }
            const key = String(req.params.key || '').trim().toLowerCase();
            await query(
                `DELETE FROM reseller_erp_counter_openings WHERE reseller_user_id = $1 AND counter_key = $2`,
                [req.user.id, key],
            );
            res.json({ success: true });
        } catch (e) {
            res.status(500).json({ error: e.message || 'Failed to delete opening' });
        }
    });
}

module.exports = {
    COUNTERS,
    registerResellerErpCounterReportRoutes,
    seedEstimateCounterSession,
    mergeEstimateCounterSession,
    preserveCounterSessionFields,
    stampApprovalIssuedSession,
    stampApprovalReturnedSession,
    stampApprovalLineDiff,
    parseSession,
    parseLines,
};
