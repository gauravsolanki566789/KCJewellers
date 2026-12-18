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
    'approvalHeldInStock',
    'approvalIssueFromCounter',
    'approvalCycles',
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

/** First issue: item→approval. After return-to-estimate: stock↔approval. */
function counterApprovalSource(session) {
    if (!session) return 'item';
    if (String(session.approvalIssueFromCounter || '').toLowerCase() === 'stock') return 'stock';
    if (session.approvalHeldInStock || session.approvalReturnedAt) return 'stock';
    return 'item';
}

function stampApprovalIssuedSession(session, lines) {
    const next = { ...(session || {}) };
    const issuedAt = new Date().toISOString();
    const gmTotal = (lines || []).reduce((s, l) => s + lineWeightGm(l), 0);
    const fromStock = !!(next.approvalHeldInStock || next.approvalReturnedAt);
    const fromCounter = fromStock ? 'stock' : 'item';
    if (!Array.isArray(next.approvalCycles)) next.approvalCycles = [];
    next.approvalCycles.push({
        issuedAt,
        fromCounter,
        gm: gmTotal,
    });
    next.approvalIssueFromCounter = fromCounter;
    next.approvalIssuedAt = issuedAt;
    next.approvalIssuedGm = gmTotal;
    delete next.approvalReturnedAt;
    delete next.approvalReturnedGm;
    delete next.approvalHeldInStock;
    return next;
}

function stampApprovalReturnedSession(session, lines) {
    const next = { ...(session || {}) };
    const returnedAt = new Date().toISOString();
    const gmTotal = (lines || []).reduce((s, l) => s + lineWeightGm(l), 0);
    next.approvalReturnedAt = returnedAt;
    next.approvalReturnedGm = gmTotal;
    next.approvalHeldInStock = true;
    if (Array.isArray(next.approvalCycles) && next.approvalCycles.length) {
        const last = next.approvalCycles[next.approvalCycles.length - 1];
        if (last && !last.returnedAt) {
            last.returnedAt = returnedAt;
            last.returnedGm = gmTotal;
        }
    }
    return next;
}

function listApprovalCycles(session, type) {
    const cycles = Array.isArray(session?.approvalCycles) ? session.approvalCycles.filter(Boolean) : [];
    if (cycles.length) return cycles;
    const issuedAt = session?.approvalIssuedAt;
    const wasApproval = !!(
        issuedAt ||
        session?.approvalNarration ||
        session?.approvalClosedAt ||
        String(type || '').toLowerCase() === 'approval'
    );
    if (!wasApproval) return [];
    return [
        {
            issuedAt,
            returnedAt: session?.approvalReturnedAt,
            fromCounter: counterApprovalSource(session),
            gm: session?.approvalIssuedGm,
        },
    ];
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

/** Net estimate weight by metal from add/remove history, capped to current lines when present. */
function estimateStockWeightByMetal(groups, adds, removes, opts = {}) {
    const preferCurrent = opts.preferCurrent !== false;
    const net = { gold: 0, silver: 0 };
    for (const row of adds || []) {
        const m = row.metal === 'gold' ? 'gold' : 'silver';
        net[m] += gm(row.gm);
    }
    for (const row of removes || []) {
        const m = row.metal === 'gold' ? 'gold' : 'silver';
        net[m] -= gm(row.gm);
    }
    const out = { gold: 0, silver: 0 };
    for (const metal of ['gold', 'silver']) {
        const current = gm(groups?.[metal]);
        let w = Math.max(0, net[metal]);
        // Prefer live lines so stale erpCounterAdds cannot invent phantom stock.
        if (preferCurrent && current >= 0.0005) w = current;
        else if (preferCurrent && current < 0.0005 && !(opts.allowHistoryWhenEmpty)) w = 0;
        else w = Math.max(0, w);
        out[metal] = w;
    }
    return out;
}

async function documentMovements(query, resellerUserId, from, to, jewelleryMetalFilter) {
    const jm = normalizeJewelleryMetal(jewelleryMetalFilter);
    const acc = emptyMoves();
    const bills = await query(
        `SELECT id, bill_number, bill_type, status, bill_date, created_at, updated_at, lines_json, session_json
         FROM reseller_erp_bills
         WHERE reseller_user_id = $1
           AND LOWER(TRIM(bill_type)) IN ('estimate', 'approval', 'sale')
           AND LOWER(TRIM(COALESCE(status, ''))) NOT IN ('cancelled', 'canceled', 'void', 'deleted')`,
        [resellerUserId],
    );
    const pieceMetalByBarcode = await loadPieceMetalMap(query, resellerUserId);
    const billedSaleIds = new Set();
    const billedSaleNumbers = new Set();
    for (const b of bills) {
        const session = parseSession(b.session_json);
        const saleId = Number(session.billedSaleBillId);
        if (Number.isFinite(saleId) && saleId > 0) billedSaleIds.add(saleId);
        const saleNo = String(session.billedSaleBillNumber || '').trim().toUpperCase();
        if (saleNo) billedSaleNumbers.add(saleNo);
        const fromEstId = Number(session.fromEstimateId || session.sourceEstimateId);
        if (Number.isFinite(fromEstId) && fromEstId > 0) billedSaleIds.add(fromEstId);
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
        const lineTotal = gm(groups.gold) + gm(groups.silver);
        const adds = historyRows(session, 'erpCounterAdds');
        const removes = historyRows(session, 'erpCounterRemoves');
        if (type === 'sale' && wasApproval) {
            for (const metal of ['gold', 'silver']) {
                const w = groups[metal] || 0;
                applyFiltered(acc, 'approval', null, w, billedAt, from, to, metal, jm);
            }
            continue;
        }

        if (type === 'sale' && !wasApproval) {
            if (billedSaleIds.has(Number(b.id))) continue;
            const no = String(b.bill_number || '').trim().toUpperCase();
            if (no && billedSaleNumbers.has(no)) continue;
            // Sale linked from an estimate — weight already left via stock when estimate was billed.
            if (session.fromEstimateId || session.sourceEstimateId || session.estimateBillId) continue;
            for (const metal of ['gold', 'silver']) {
                const w = groups[metal] || 0;
                applyFiltered(acc, 'item', null, w, isoDay(b.bill_date) || created, from, to, metal, jm);
            }
            continue;
        }

        const cycles = listApprovalCycles(session, type);
        if (type === 'approval' || (type === 'estimate' && cycles.length)) {
            for (const cycle of cycles) {
                const dayIssued = isoDay(cycle.issuedAt) || issuedAt || isoDay(b.bill_date) || created;
                const fromCounter =
                    String(cycle.fromCounter || '').toLowerCase() === 'stock' ? 'stock' : 'item';
                for (const metal of ['gold', 'silver']) {
                    const w = groups[metal] || 0;
                    applyFiltered(acc, fromCounter, 'approval', w, dayIssued, from, to, metal, jm);
                }
                const cycleReturned = isoDay(cycle.returnedAt);
                if (cycleReturned) {
                    for (const metal of ['gold', 'silver']) {
                        const returnedW = groups[metal] || 0;
                        applyFiltered(acc, 'approval', 'stock', returnedW, cycleReturned, from, to, metal, jm);
                    }
                }
            }
            // Open approval still out — no stock sit.
            if (type === 'approval') continue;
            // Estimate after approval return (or billed after return): stock issue only when billed.
            if (type === 'estimate' && status === 'billed') {
                for (const metal of ['gold', 'silver']) {
                    applyFiltered(acc, 'stock', null, groups[metal] || 0, billedAt, from, to, metal, jm);
                }
            }
            continue;
        }

        if (type !== 'estimate') continue;

        const billed = status === 'billed';

        // Empty abandoned drafts must not invent stock from stale session history.
        if (!billed && lineTotal < 0.0005) continue;

        if (billed) {
            for (const metal of ['gold', 'silver']) {
                applyFiltered(acc, 'stock', null, groups[metal] || 0, billedAt, from, to, metal, jm);
            }
            continue;
        }

        // Open estimate: item → stock until billed.
        const sit = estimateStockWeightByMetal(groups, adds, removes, {
            preferCurrent: true,
            allowHistoryWhenEmpty: false,
        });
        for (const metal of ['gold', 'silver']) {
            const w = sit[metal];
            if (w >= 0.0005) {
                applyFiltered(acc, 'item', 'stock', w, created, from, to, metal, jm);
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
                WHERE entry_type IN ('payment_in', 'purchase', 'suspense_in')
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

function pushDaybookEvent(events, row) {
    const receipt = gm(row.receipt_gm);
    const issue = gm(row.issue_gm);
    if (receipt < 0.0005 && issue < 0.0005) return;
    events.push({
        sno: 0,
        party: row.party || '',
        department: row.department || '',
        description: row.description || '',
        datetime: row.datetime || '',
        employee: row.employee || '-',
        order_no: row.order_no || '',
        tree: row.tree || '-',
        purity: row.purity != null ? row.purity : '',
        qty: row.qty != null ? row.qty : '',
        receipt_gm: receipt,
        issue_gm: issue,
        remaining_gm: receipt - issue,
        pure_gm: row.pure_gm != null ? gm(row.pure_gm) : receipt - issue,
        counter: row.counter || row.department || '',
        jewellery_metal: row.jewellery_metal || null,
        source: row.source || '',
        ref: row.ref || '',
    });
}

async function buildCounterDaybook(query, resellerUserId, from, to, opts = {}) {
    const jm = normalizeJewelleryMetal(opts.jewelleryMetal);
    const counterFilter = String(opts.counter || 'all')
        .trim()
        .toLowerCase();
    const events = [];

    const ledParams = [resellerUserId, from, to];
    let ledMetalSql = '';
    if (jm && JEWELLERY_METALS.has(jm)) {
        ledParams.push(jm);
        ledMetalSql = ` AND LOWER(TRIM(COALESCE(e.jewellery_metal, 'silver'))) = $${ledParams.length}`;
    }
    const ledgerRows = await query(
        `SELECT e.id, e.entry_date, e.entry_type, e.ledger_category, e.jewellery_metal,
                e.metal_gm, e.gross_wt_gm, e.metal_pct, e.reference_no, e.narration,
                e.counterparty_name, c.name AS customer_name
         FROM reseller_erp_ledger_entries e
         LEFT JOIN reseller_erp_customers c ON c.id = e.customer_id
         WHERE e.reseller_user_id = $1
           AND COALESCE(e.ledger_scope, 'official') = 'official'
           AND e.entry_date >= $2::date
           AND e.entry_date <= $3::date
           AND LOWER(TRIM(COALESCE(e.ledger_category, ''))) IN ('metal', 'item')
           AND COALESCE(e.fixed_asset_metal, false) = false
           AND LOWER(TRIM(COALESCE(e.entry_type, ''))) NOT IN ('opening', 'opening_balance')
           ${ledMetalSql}
         ORDER BY e.entry_date ASC, e.id ASC
         LIMIT 5000`,
        ledParams,
    );
    for (const r of ledgerRows) {
        const cat = String(r.ledger_category || '').toLowerCase() === 'item' ? 'item' : 'metal';
        const metal = normalizeJewelleryMetal(r.jewellery_metal) || 'silver';
        if (jm && metal !== jm) continue;
        let weight = Math.abs(Number(r.metal_gm) || 0);
        if (cat === 'metal') {
            const gross = Math.abs(Number(r.gross_wt_gm) || 0);
            if (gross > 0) weight = gross;
        }
        if (weight < 0.0005) continue;
        const isIn = ['payment_in', 'purchase', 'suspense_in'].includes(String(r.entry_type || ''));
        const isOut = ['payment_out', 'expense'].includes(String(r.entry_type || ''));
        if (!isIn && !isOut) continue;
        pushDaybookEvent(events, {
            party: r.customer_name || r.counterparty_name || '',
            department: cat === 'metal' ? `metal ${metal}` : cat,
            counter: cat,
            description: r.narration || String(r.entry_type || '').replace(/_/g, ' '),
            datetime: isoDay(r.entry_date),
            order_no: r.reference_no || `LED-${r.id}`,
            purity: r.metal_pct != null ? Number(r.metal_pct) : '',
            receipt_gm: isIn ? weight : 0,
            issue_gm: isOut ? weight : 0,
            jewellery_metal: metal,
            source: 'ledger',
            ref: r.reference_no || '',
        });
    }

    const bills = await query(
        `SELECT id, bill_number, bill_type, status, bill_date, created_at, updated_at,
                customer_name, lines_json, session_json
         FROM reseller_erp_bills
         WHERE reseller_user_id = $1
           AND LOWER(TRIM(bill_type)) IN ('estimate', 'approval', 'sale')
           AND LOWER(TRIM(COALESCE(status, ''))) NOT IN ('cancelled', 'canceled', 'void', 'deleted')
         ORDER BY COALESCE(bill_date, created_at::date) ASC, id ASC
         LIMIT 5000`,
        [resellerUserId],
    );
    const pieceMetalByBarcode = await loadPieceMetalMap(query, resellerUserId);

    for (const b of bills) {
        const type = String(b.bill_type || '').toLowerCase();
        const status = String(b.status || '').toLowerCase();
        const session = parseSession(b.session_json);
        const created = isoDay(b.created_at) || isoDay(b.bill_date);
        const issuedAt = isoDay(session.approvalIssuedAt) || isoDay(b.bill_date) || created;
        const returnedAt = isoDay(session.approvalReturnedAt);
        const billedAt =
            isoDay(session.approvalClosedAt) || isoDay(session.billedAt) || isoDay(b.updated_at) || isoDay(b.bill_date);
        const party = b.customer_name || '';
        const groups = lineGroups(parseLines(b.lines_json), pieceMetalByBarcode);
        const lineTotal = gm(groups.gold) + gm(groups.silver);
        const adds = historyRows(session, 'erpCounterAdds');
        const removes = historyRows(session, 'erpCounterRemoves');
        const wasApproval = !!(
            issuedAt &&
            (session.approvalIssuedAt || session.approvalNarration || type === 'approval')
        );

        const emitMetal = (metal, fn) => {
            if (jm && metal !== jm) return;
            fn();
        };

        if (type === 'sale' && !wasApproval && !session.fromEstimateId && !session.billedFromEstimate) {
            for (const metal of ['gold', 'silver']) {
                const w = groups[metal] || 0;
                emitMetal(metal, () =>
                    pushDaybookEvent(events, {
                        party,
                        department: 'item',
                        counter: 'item',
                        description: `Sale ${b.bill_number}`,
                        datetime: isoDay(b.bill_date) || created,
                        order_no: b.bill_number,
                        receipt_gm: 0,
                        issue_gm: w,
                        jewellery_metal: metal,
                        source: 'sale',
                        ref: b.bill_number,
                    }),
                );
            }
            continue;
        }

        const cycles = listApprovalCycles(session, type);
        if (type === 'approval' || (type === 'estimate' && cycles.length)) {
            for (const cycle of cycles) {
                const dayIssued = isoDay(cycle.issuedAt) || issuedAt;
                const fromDept =
                    String(cycle.fromCounter || '').toLowerCase() === 'stock' ? 'stock' : 'item';
                for (const metal of ['gold', 'silver']) {
                    const w = groups[metal] || 0;
                    emitMetal(metal, () => {
                        pushDaybookEvent(events, {
                            party,
                            department: fromDept,
                            counter: fromDept,
                            description: `Approval issue ${b.bill_number}`,
                            datetime: dayIssued,
                            order_no: b.bill_number,
                            receipt_gm: 0,
                            issue_gm: w,
                            jewellery_metal: metal,
                            source: 'approval',
                            ref: b.bill_number,
                        });
                        pushDaybookEvent(events, {
                            party,
                            department: 'approval',
                            counter: 'approval',
                            description: `Approval received ${b.bill_number}`,
                            datetime: dayIssued,
                            order_no: b.bill_number,
                            receipt_gm: w,
                            issue_gm: 0,
                            jewellery_metal: metal,
                            source: 'approval',
                            ref: b.bill_number,
                        });
                    });
                }
                const cycleReturned = isoDay(cycle.returnedAt);
                if (cycleReturned) {
                    for (const metal of ['gold', 'silver']) {
                        const w = groups[metal] || 0;
                        emitMetal(metal, () => {
                            pushDaybookEvent(events, {
                                party,
                                department: 'approval',
                                counter: 'approval',
                                description: `Approval return ${b.bill_number}`,
                                datetime: cycleReturned,
                                order_no: b.bill_number,
                                receipt_gm: 0,
                                issue_gm: w,
                                jewellery_metal: metal,
                                source: 'approval',
                                ref: b.bill_number,
                            });
                            pushDaybookEvent(events, {
                                party,
                                department: 'stock',
                                counter: 'stock',
                                description: `Return to stock ${b.bill_number}`,
                                datetime: cycleReturned,
                                order_no: b.bill_number,
                                receipt_gm: w,
                                issue_gm: 0,
                                jewellery_metal: metal,
                                source: 'approval',
                                ref: b.bill_number,
                            });
                        });
                    }
                }
            }
            if (type === 'estimate' && status === 'billed') {
                for (const metal of ['gold', 'silver']) {
                    const w = groups[metal] || 0;
                    emitMetal(metal, () =>
                        pushDaybookEvent(events, {
                            party,
                            department: 'stock',
                            counter: 'stock',
                            description: `Estimate billed ${b.bill_number}`,
                            datetime: billedAt,
                            order_no: b.bill_number,
                            receipt_gm: 0,
                            issue_gm: w,
                            jewellery_metal: metal,
                            source: 'estimate',
                            ref: b.bill_number,
                        }),
                    );
                }
            }
            continue;
        }

        if (type !== 'estimate') continue;
        const billed = status === 'billed';
        if (!billed && lineTotal < 0.0005) continue;

        if (billed) {
            for (const metal of ['gold', 'silver']) {
                const w = groups[metal] || 0;
                emitMetal(metal, () =>
                    pushDaybookEvent(events, {
                        party,
                        department: 'stock',
                        counter: 'stock',
                        description: `Estimate billed ${b.bill_number}`,
                        datetime: billedAt,
                        order_no: b.bill_number,
                        receipt_gm: 0,
                        issue_gm: w,
                        jewellery_metal: metal,
                        source: 'estimate',
                        ref: b.bill_number,
                    }),
                );
            }
            continue;
        }

        const sit = estimateStockWeightByMetal(groups, adds, removes, {
            preferCurrent: true,
            allowHistoryWhenEmpty: false,
        });
        for (const metal of ['gold', 'silver']) {
            const w = sit[metal];
            if (w < 0.0005) continue;
            emitMetal(metal, () => {
                pushDaybookEvent(events, {
                    party,
                    department: 'item',
                    counter: 'item',
                    description: `Estimate ${b.bill_number}`,
                    datetime: created,
                    order_no: b.bill_number,
                    receipt_gm: 0,
                    issue_gm: w,
                    jewellery_metal: metal,
                    source: 'estimate',
                    ref: b.bill_number,
                });
                pushDaybookEvent(events, {
                    party,
                    department: 'stock',
                    counter: 'stock',
                    description: `Estimate to stock ${b.bill_number}`,
                    datetime: created,
                    order_no: b.bill_number,
                    receipt_gm: w,
                    issue_gm: 0,
                    jewellery_metal: metal,
                    source: 'estimate',
                    ref: b.bill_number,
                });
            });
        }
    }

    let filtered = events;
    if (counterFilter && counterFilter !== 'all') {
        filtered = events.filter((e) => {
            const c = String(e.counter || '').toLowerCase();
            const d = String(e.department || '').toLowerCase();
            if (counterFilter === 'metal') return c === 'metal' || d.startsWith('metal');
            return c === counterFilter || d === counterFilter;
        });
    }
    filtered.sort((a, b) => {
        const da = String(a.datetime || '');
        const db = String(b.datetime || '');
        if (da !== db) return da.localeCompare(db);
        return String(a.order_no || '').localeCompare(String(b.order_no || ''), undefined, {
            numeric: true,
        });
    });
    filtered.forEach((e, i) => {
        e.sno = i + 1;
    });

    const totals = filtered.reduce(
        (acc, e) => ({
            receipt_gm: acc.receipt_gm + gm(e.receipt_gm),
            issue_gm: acc.issue_gm + gm(e.issue_gm),
        }),
        { receipt_gm: 0, issue_gm: 0 },
    );
    totals.remaining_gm = totals.receipt_gm - totals.issue_gm;

    return {
        from,
        to,
        counter: counterFilter || 'all',
        jewellery_metal: jm || null,
        events: filtered,
        totals,
    };
}

function counterDaybookToCsv(report) {
    const lines = [
        [
            'Sno',
            'Party',
            'Department',
            'Description',
            'Datetime',
            'Employee',
            'Order No / Item',
            'Tree',
            'Purity',
            'Qty',
            'Receipt Weight',
            'Issue Weight',
            'Remaining Weight',
            'Pure',
        ].join(','),
    ];
    const esc = (v) => {
        const s = String(v ?? '');
        if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
        return s;
    };
    for (const e of report.events || []) {
        lines.push(
            [
                e.sno,
                e.party,
                e.department,
                e.description,
                e.datetime,
                e.employee || '-',
                e.order_no,
                e.tree || '-',
                e.purity,
                e.qty,
                gm(e.receipt_gm).toFixed(3),
                gm(e.issue_gm).toFixed(3),
                gm(e.remaining_gm).toFixed(3),
                gm(e.pure_gm).toFixed(3),
            ]
                .map(esc)
                .join(','),
        );
    }
    const t = report.totals || {};
    lines.push(
        [
            'Total Weight',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            gm(t.issue_gm).toFixed(3),
            gm(t.remaining_gm).toFixed(3),
            '',
        ].join(','),
    );
    // Match Excel footer shape: receipt total in receipt col if needed
    lines[lines.length - 1] = [
        'Total Weight',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        gm(t.receipt_gm).toFixed(3),
        gm(t.issue_gm).toFixed(3),
        gm(t.remaining_gm).toFixed(3),
        '',
    ].join(',');
    return lines.join('\n');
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

    app.get('/api/reseller/erp/ledger/reports/counter-wise-daybook', checkAuth, erpGate, async (req, res) => {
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
            const counter = String(req.query.counter || 'all').trim().toLowerCase() || 'all';
            const report = await buildCounterDaybook(query, req.user.id, from, to, {
                jewelleryMetal,
                counter,
            });
            if (String(req.query.format || '').toLowerCase() === 'csv') {
                res.setHeader('Content-Type', 'text/csv; charset=utf-8');
                res.setHeader(
                    'Content-Disposition',
                    `attachment; filename="counter-wise-daybook-${jewelleryMetal || 'all'}-${from}-${to}.csv"`,
                );
                return res.send(counterDaybookToCsv(report));
            }
            res.json(report);
        } catch (e) {
            console.error('counter-wise daybook:', e);
            res.status(500).json({ error: e.message || 'Failed to load counter daybook' });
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
    buildCounterDaybook,
    counterDaybookToCsv,
};
