/**
 * Reseller ERP — tag split / merge on stock pieces (barcoded inventory).
 */

const { randomUUID } = require('crypto');
const poshRfid = require('./poshRfid');
const {
    lookupStockPiece,
    findStockPieceRowByScanCode,
    generateUniqueStockBarcode,
    loadStockBarcodeSettings,
    isKcSystemStockBarcode,
    registerBarcodeAliases,
    mapPiece,
    resolveScanBarcodesForStockLookup,
} = require('./resellerErpStockPieces');

function round3(n) {
    const x = Number(n);
    return Number.isFinite(x) ? Math.round(x * 1000) / 1000 : 0;
}

function parseBarcodeNumber(barcode) {
    const s = String(barcode || '').trim();
    if (!s) return { prefix: '', num: null, sep: '-' };
    const dashNum = s.match(/^(.+)-(\d+)$/);
    if (dashNum) {
        return { prefix: dashNum[1], num: parseInt(dashNum[2], 10), numStr: dashNum[2], sep: '-' };
    }
    const compact = s.match(/^(.+?)(\d+)$/);
    if (compact && compact[2].length >= 2) {
        return { prefix: compact[1], num: parseInt(compact[2], 10), numStr: compact[2], sep: '' };
    }
    return { prefix: s, num: null, numStr: null, sep: '-' };
}

function formatNextBarcode(parsed, nextNum) {
    if (parsed.num != null && parsed.numStr) {
        const pad = parsed.numStr.length;
        return `${parsed.prefix}${parsed.sep}${String(nextNum).padStart(pad, '0')}`;
    }
    if (parsed.num != null) {
        return `${parsed.prefix}${parsed.sep}${nextNum}`;
    }
    return `${parsed.prefix}${parsed.sep}${nextNum}`;
}

async function findMaxBarcodeNumber(query, resellerUserId, itemCode, refBarcode) {
    const parsed = parseBarcodeNumber(refBarcode);
    const like = parsed.prefix ? `${parsed.prefix}%` : `${refBarcode}%`;
    const rows = await query(
        `SELECT barcode FROM reseller_erp_stock_pieces
         WHERE reseller_user_id = $1 AND (item_code = $2 OR barcode ILIKE $3)`,
        [resellerUserId, itemCode || null, like],
    );
    let maxNum = parsed.num != null ? parsed.num : 0;
    for (const row of rows) {
        const p = parseBarcodeNumber(row.barcode);
        if (p.num != null && p.num > maxNum) maxNum = p.num;
    }
    return { parsed, maxNum };
}

async function allocateBarcodes(query, resellerUserId, itemCode, refBarcode, count) {
    const { parsed, maxNum } = await findMaxBarcodeNumber(query, resellerUserId, itemCode, refBarcode);
    const out = [];
    for (let i = 1; i <= count; i += 1) {
        let candidate = formatNextBarcode(parsed, maxNum + i);
        let tries = 0;
        while (tries < 50) {
            const exists = await query(
                `SELECT id FROM reseller_erp_stock_pieces
                 WHERE reseller_user_id = $1 AND lower(barcode) = lower($2) LIMIT 1`,
                [resellerUserId, candidate],
            );
            if (!exists.length) break;
            candidate = formatNextBarcode(parsed, maxNum + i + tries + 1);
            tries += 1;
        }
        out.push(candidate);
    }
    return out;
}

function splitBarcodeBase(barcode) {
    const s = String(barcode || '').trim();
    const letter = s.match(/^(.*)-([A-Z])$/);
    if (letter) return letter[1];
    const numeric = s.match(/^(.*)-(\d{2})$/);
    if (!numeric) return s;
    const prefix = numeric[1];
    const suffix = numeric[2];
    const hyphenCount = (s.match(/-/g) || []).length;
    const paddedSplit = suffix.startsWith('0');
    // VLK-36299 must stay intact; only strip real split suffixes (VLK-36299-01, FS001-01).
    if (hyphenCount >= 2 || paddedSplit || !prefix.includes('-')) return prefix;
    return s;
}

function numericSuffixBarcode(base, index) {
    return `${base}-${String(index + 1).padStart(2, '0')}`;
}

async function allocateNumericSuffixBarcodes(query, resellerUserId, sourceBarcode, count) {
    const base = splitBarcodeBase(sourceBarcode);
    const out = [];
    let n = 0;
    while (out.length < count && n < 500) {
        const candidate = numericSuffixBarcode(base, n);
        n += 1;
        if (candidate.toLowerCase() === String(sourceBarcode).trim().toLowerCase()) continue;
        const exists = await query(
            `SELECT id FROM reseller_erp_stock_pieces
             WHERE reseller_user_id = $1 AND lower(barcode) = lower($2) LIMIT 1`,
            [resellerUserId, candidate],
        );
        if (exists.length) continue;
        out.push(candidate);
    }
    return out;
}

function appendPartLabel(baseName, partLabel) {
    const base = String(baseName || '').trim();
    const suffix = String(partLabel || '').trim().toUpperCase();
    if (!suffix) return base || null;
    if (base.toUpperCase().endsWith(suffix)) return base;
    return `${base} ${suffix}`.trim();
}

async function ensureTagOpsSchema(pool) {
    await pool.query(`
        ALTER TABLE reseller_erp_stock_pieces
            ADD COLUMN IF NOT EXISTS gross_weight NUMERIC(12, 3);
        ALTER TABLE reseller_erp_stock_pieces
            ADD COLUMN IF NOT EXISTS bags TEXT;
        ALTER TABLE reseller_erp_stock_pieces
            ADD COLUMN IF NOT EXISTS bag_wt NUMERIC(12, 3);
        ALTER TABLE reseller_erp_stock_pieces
            ADD COLUMN IF NOT EXISTS split_from_barcode VARCHAR(128);
        ALTER TABLE reseller_erp_stock_pieces
            ADD COLUMN IF NOT EXISTS merged_into_barcode VARCHAR(128);
        ALTER TABLE reseller_erp_stock_pieces
            ADD COLUMN IF NOT EXISTS chain_wt_only NUMERIC(12, 3);
        ALTER TABLE reseller_erp_stock_pieces
            ADD COLUMN IF NOT EXISTS pendant_wt_only NUMERIC(12, 3);
        ALTER TABLE reseller_erp_stock_pieces
            ADD COLUMN IF NOT EXISTS earring_wt_only NUMERIC(12, 3);

        CREATE TABLE IF NOT EXISTS reseller_erp_tag_operations (
            id SERIAL PRIMARY KEY,
            reseller_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            operation_type VARCHAR(16) NOT NULL,
            source_barcodes TEXT[] NOT NULL DEFAULT '{}',
            result_barcodes TEXT[] NOT NULL DEFAULT '{}',
            source_total_pcs INTEGER,
            source_total_weight NUMERIC(12, 3),
            result_total_pcs INTEGER,
            result_total_weight NUMERIC(12, 3),
            notes TEXT,
            performed_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_reseller_erp_tag_ops_user
            ON reseller_erp_tag_operations (reseller_user_id, created_at DESC);
    `);
}

function mapPieceRow(row) {
    if (!row) return null;
    return {
        id: row.id,
        barcode: row.barcode,
        sku: row.sku,
        style_code: row.style_code,
        product_name: row.product_name,
        size: row.size,
        avg_weight: row.avg_weight != null ? Number(row.avg_weight) : null,
        gross_weight: row.gross_weight != null ? Number(row.gross_weight) : null,
        purity: row.purity != null ? Number(row.purity) : null,
        wastage_pct: row.wastage_pct != null ? Number(row.wastage_pct) : null,
        mc_rate: row.mc_rate != null ? Number(row.mc_rate) : null,
        mc_type: row.mc_type,
        pcs: row.pcs != null ? Number(row.pcs) : 1,
        box_charges: row.box_charges != null ? Number(row.box_charges) : 0,
        stone_charges: row.stone_charges != null ? Number(row.stone_charges) : 0,
        metal_type: row.metal_type,
        item_code: row.item_code,
        bags: row.bags,
        bag_wt: row.bag_wt != null ? Number(row.bag_wt) : null,
        chain_wt_only: row.chain_wt_only != null ? Number(row.chain_wt_only) : null,
        pendant_wt_only: row.pendant_wt_only != null ? Number(row.pendant_wt_only) : null,
        earring_wt_only: row.earring_wt_only != null ? Number(row.earring_wt_only) : null,
        rfid_tag: row.rfid_tag ? String(row.rfid_tag).trim() : null,
        status: row.status,
        split_from_barcode: row.split_from_barcode,
        merged_into_barcode: row.merged_into_barcode,
    };
}

async function allocateSequentialStockBarcodes(queryFn, resellerUserId, count) {
    const settings = await loadStockBarcodeSettings(queryFn, resellerUserId);
    const used = new Set();
    const out = [];
    for (let i = 0; i < count; i += 1) {
        const bc = await generateUniqueStockBarcode(queryFn, resellerUserId, {}, used, settings);
        used.add(bc);
        out.push(bc);
    }
    return out;
}

async function getActivePiece(query, resellerUserId, barcode) {
    const hit = await lookupStockPiece(query, resellerUserId, barcode, {});
    if (!hit?.piece) return null;
    if (hit.piece.status !== 'in_stock') {
        return { piece: hit.piece, error: `Tag is ${hit.piece.status}, not available for split/merge` };
    }
    return { piece: hit.piece };
}

async function buildTagTrace(query, resellerUserId, code) {
    const q = String(code || '').trim();
    if (!q) return null;
    const keys = await resolveScanBarcodesForStockLookup(query, resellerUserId, [q]);
    const bcKeys = keys.length ? keys : [q.toLowerCase()];
    const row = await findStockPieceRowByScanCode(query, resellerUserId, q);
    const piece = row ? mapPiece(row) : null;
    const stockBc = piece?.stock_barcode || piece?.barcode || q;

    let batch = null;
    let purchaseVoucher = null;
    let importBatch = null;
    if (row?.batch_id) {
        const batchRows = await query(
            `SELECT b.id, b.batch_label, b.created_at, b.purchase_voucher_id,
                    pv.pv_number, pv.metal_type AS pv_metal_type, pv.status AS pv_status
             FROM reseller_erp_stock_batches b
             LEFT JOIN reseller_erp_purchase_vouchers pv ON pv.id = b.purchase_voucher_id
             WHERE b.id = $1::uuid AND b.reseller_user_id = $2 LIMIT 1`,
            [row.batch_id, resellerUserId],
        );
        if (batchRows[0]) {
            batch = {
                id: batchRows[0].id,
                batch_label: batchRows[0].batch_label,
                created_at: batchRows[0].created_at,
            };
            if (batchRows[0].pv_number) {
                purchaseVoucher = {
                    id: batchRows[0].purchase_voucher_id,
                    pv_number: batchRows[0].pv_number,
                    metal_type: batchRows[0].pv_metal_type,
                    status: batchRows[0].pv_status,
                };
            }
        }
    }
    if (row?.import_batch_id) {
        const ib = await query(
            `SELECT id, source_filename, created_at, piece_count
             FROM reseller_erp_stock_import_batches
             WHERE id = $1::uuid AND reseller_user_id = $2 LIMIT 1`,
            [row.import_batch_id, resellerUserId],
        );
        importBatch = ib[0] || null;
    }

    const splitParentRow = row?.split_from_barcode
        ? await findStockPieceRowByScanCode(query, resellerUserId, row.split_from_barcode)
        : null;
    const splitChildren = await query(
        `SELECT barcode, status, avg_weight, created_at, updated_at
         FROM reseller_erp_stock_pieces
         WHERE reseller_user_id = $1
           AND lower(trim(COALESCE(split_from_barcode, ''))) = lower(trim($2))
         ORDER BY barcode ASC`,
        [resellerUserId, stockBc],
    );

    const billRows = await query(
        `SELECT b.id, b.bill_number, b.bill_type, b.customer_name, b.status, b.bill_date,
                b.created_at, b.created_by_name,
                COALESCE(NULLIF(trim(line->>'barcode'), ''), NULLIF(trim(line->>'code'), '')) AS line_barcode
         FROM reseller_erp_bills b,
              jsonb_array_elements(COALESCE(b.lines_json, '[]'::jsonb)) AS line
         WHERE b.reseller_user_id = $1
           AND (
             lower(trim(COALESCE(line->>'barcode', ''))) = ANY($2::text[])
             OR lower(trim(COALESCE(line->>'code', ''))) = ANY($2::text[])
           )
         ORDER BY b.created_at DESC, b.id DESC
         LIMIT 80`,
        [resellerUserId, bcKeys],
    );

    let shadowRows = [];
    try {
        shadowRows = await query(
            `SELECT sb.id, sb.bill_number, sb.customer_name, sb.bill_date, sb.created_at, sb.lane, sb.status,
                    COALESCE(NULLIF(trim(line->>'barcode'), ''), NULLIF(trim(line->>'code'), '')) AS line_barcode
             FROM reseller_erp_shadow_bills sb,
                  jsonb_array_elements(COALESCE(sb.lines_json, '[]'::jsonb)) AS line
             WHERE sb.reseller_user_id = $1
               AND (
                 lower(trim(COALESCE(line->>'barcode', ''))) = ANY($2::text[])
                 OR lower(trim(COALESCE(line->>'code', ''))) = ANY($2::text[])
               )
             ORDER BY sb.created_at DESC
             LIMIT 40`,
            [resellerUserId, bcKeys],
        );
    } catch {
        shadowRows = [];
    }

    const tagOps = await query(
        `SELECT t.*, u.name AS performed_by_name
         FROM reseller_erp_tag_operations t
         LEFT JOIN users u ON u.id = t.performed_by_user_id
         WHERE t.reseller_user_id = $1
           AND (
             EXISTS (
               SELECT 1 FROM unnest(t.source_barcodes) sb
               WHERE lower(trim(sb)) = ANY($2::text[])
             )
             OR EXISTS (
               SELECT 1 FROM unnest(t.result_barcodes) rb
               WHERE lower(trim(rb)) = ANY($2::text[])
             )
           )
         ORDER BY t.created_at DESC
         LIMIT 40`,
        [resellerUserId, bcKeys],
    );

    let soldBill = null;
    if (piece?.sold_bill_id) {
        const sb = await query(
            `SELECT id, bill_number, customer_name, bill_date, created_at, status, created_by_name
             FROM reseller_erp_bills WHERE id = $1 AND reseller_user_id = $2 LIMIT 1`,
            [piece.sold_bill_id, resellerUserId],
        );
        soldBill = sb[0] || null;
    }

    const documents = billRows.map((b) => ({
        source: 'bill',
        bill_id: b.id,
        bill_number: b.bill_number,
        bill_type: b.bill_type,
        customer_name: b.customer_name,
        status: b.status,
        bill_date: b.bill_date,
        created_at: b.created_at,
        created_by_name: b.created_by_name,
        line_barcode: b.line_barcode,
    }));

    const shadow_documents = shadowRows.map((b) => ({
        source: 'shadow',
        bill_id: b.id,
        bill_number: b.bill_number,
        customer_name: b.customer_name,
        lane: b.lane,
        status: b.status,
        bill_date: b.bill_date,
        created_at: b.created_at,
        line_barcode: b.line_barcode,
    }));

    const timeline = [];
    if (batch?.created_at) {
        timeline.push({
            at: batch.created_at,
            kind: 'stock_batch',
            title: batch.batch_label || 'Stock batch',
            detail: purchaseVoucher ? `PV ${purchaseVoucher.pv_number}` : 'Stock upload batch',
        });
    }
    if (importBatch?.created_at) {
        timeline.push({
            at: importBatch.created_at,
            kind: 'import',
            title: 'Stock import',
            detail: importBatch.source_filename || 'Import file',
        });
    }
    for (const op of tagOps) {
        timeline.push({
            at: op.created_at,
            kind: 'tag_op',
            title: `${op.operation_type} tag`,
            detail: [
                (op.source_barcodes || []).join(', '),
                '→',
                (op.result_barcodes || []).join(', '),
            ]
                .filter(Boolean)
                .join(' '),
            by: op.performed_by_name || null,
        });
    }
    for (const d of documents) {
        timeline.push({
            at: d.created_at || d.bill_date,
            kind: d.bill_type || 'bill',
            title: `${String(d.bill_type || 'bill').replace(/_/g, ' ')} ${d.bill_number}`,
            detail: d.customer_name || '',
            by: d.created_by_name || null,
        });
    }
    for (const d of shadow_documents) {
        timeline.push({
            at: d.created_at || d.bill_date,
            kind: 'shadow_bill',
            title: `Lane bill ${d.bill_number}`,
            detail: [d.lane, d.customer_name].filter(Boolean).join(' · '),
        });
    }
    if (soldBill) {
        timeline.push({
            at: soldBill.created_at || soldBill.bill_date,
            kind: 'sold',
            title: `Sold · ${soldBill.bill_number}`,
            detail: soldBill.customer_name || '',
            by: soldBill.created_by_name || null,
        });
    }
    if (piece?.updated_at && piece?.created_at && piece.updated_at !== piece.created_at) {
        timeline.push({
            at: piece.updated_at,
            kind: 'piece_update',
            title: 'Tag record updated',
            detail: `Status: ${piece.status}`,
        });
    }
    timeline.sort((a, b) => {
        const ta = Date.parse(a.at) || 0;
        const tb = Date.parse(b.at) || 0;
        return tb - ta;
    });

    return {
        query: q,
        barcode_keys: bcKeys,
        piece,
        split_parent: splitParentRow
            ? { barcode: splitParentRow.barcode, status: splitParentRow.status }
            : null,
        split_children: splitChildren.map((c) => ({
            barcode: c.barcode,
            status: c.status,
            avg_weight: c.avg_weight != null ? Number(c.avg_weight) : null,
        })),
        batch,
        purchase_voucher: purchaseVoucher,
        import_batch: importBatch,
        sold_bill: soldBill,
        documents,
        shadow_documents,
        tag_operations: tagOps,
        timeline,
    };
}

function registerTagOpsRoutes(app, deps) {
    const { query, pool, checkAuth, requireJson, erpGate } = deps;

    ensureTagOpsSchema(pool).catch((e) => console.warn('erp tag ops schema:', e.message));

    app.get('/api/reseller/erp/tags/trace', checkAuth, erpGate, async (req, res) => {
        try {
            const q = String(req.query.q || req.query.barcode || req.query.code || '').trim();
            if (!q) return res.status(400).json({ error: 'Scan or type a barcode / tag' });
            const trace = await buildTagTrace(query, req.user.id, q);
            if (!trace) return res.status(400).json({ error: 'Invalid code' });
            res.json(trace);
        } catch (e) {
            console.error('erp tag trace:', e);
            res.status(500).json({ error: e.message || 'Tag trace failed' });
        }
    });

    app.get('/api/reseller/erp/tags/lookup', checkAuth, erpGate, async (req, res) => {
        try {
            const barcode = String(req.query.barcode || req.query.q || '').trim();
            if (!barcode) return res.status(400).json({ error: 'barcode required' });
            const found = await getActivePiece(query, req.user.id, barcode);
            if (!found) return res.json({ found: false, piece: null });
            if (found.error) return res.json({ found: false, piece: found.piece, error: found.error });
            res.json({ found: true, piece: found.piece });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.get('/api/reseller/erp/tags/operations', checkAuth, erpGate, async (req, res) => {
        try {
            const limit = Math.min(Math.max(parseInt(String(req.query.limit || '30'), 10) || 30, 1), 100);
            const rows = await query(
                `SELECT * FROM reseller_erp_tag_operations
                 WHERE reseller_user_id = $1
                 ORDER BY created_at DESC
                 LIMIT $2`,
                [req.user.id, limit],
            );
            res.json({ operations: rows });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    app.post('/api/reseller/erp/tags/split', checkAuth, erpGate, requireJson, async (req, res) => {
        const client = await pool.connect();
        try {
            const sourceBarcode = String(req.body.source_barcode || '').trim();
            const splits = Array.isArray(req.body.splits) ? req.body.splits : [];
            const notes = String(req.body.notes || '').trim().slice(0, 500);
            const useSuffix = req.body.use_suffix === true;
            if (!sourceBarcode) return res.status(400).json({ error: 'source_barcode required' });
            if (splits.length < 1) return res.status(400).json({ error: 'At least one split chunk required' });

            await client.query('BEGIN');
            const queryFn = (sql, params) => client.query(sql, params).then((r) => r.rows);
            const sourceHit = await findStockPieceRowByScanCode(queryFn, req.user.id, sourceBarcode);
            if (!sourceHit?.id) {
                await client.query('ROLLBACK');
                return res.status(404).json({ error: 'Source barcode not found' });
            }
            const srcRows = await client.query(
                `SELECT * FROM reseller_erp_stock_pieces
                 WHERE reseller_user_id = $1 AND id = $2
                 FOR UPDATE`,
                [req.user.id, sourceHit.id],
            );
            if (!srcRows.rows.length) {
                await client.query('ROLLBACK');
                return res.status(404).json({ error: 'Source barcode not found' });
            }
            const source = srcRows.rows[0];
            if (source.status !== 'in_stock') {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: `Source tag is ${source.status}, not in stock` });
            }

            const sourcePcs = Number(source.pcs) || 1;
            const sourceWt = round3(source.avg_weight || 0);
            const sourceGross = source.gross_weight != null ? round3(source.gross_weight) : null;

            let totalSplitPcs = 0;
            let totalSplitWt = 0;
            const normalizedSplits = splits.map((s) => ({
                pcs: Math.max(1, parseInt(String(s.pcs || 1), 10) || 1),
                weight: round3(s.weight),
                bags: s.bags != null ? String(s.bags).trim().slice(0, 200) : null,
                bag_wt: s.bag_wt != null ? round3(s.bag_wt) : null,
                part_label: s.part_label ? String(s.part_label).trim().toUpperCase() : null,
                product_name: s.product_name ? String(s.product_name).trim().slice(0, 255) : null,
                rfid_tag: s.rfid_tag ? poshRfid.normalizeRfidTag(s.rfid_tag) : null,
            }));

            for (const s of normalizedSplits) {
                totalSplitPcs += s.pcs;
                totalSplitWt += s.weight;
            }
            totalSplitWt = round3(totalSplitWt);

            const isComponentSplit = normalizedSplits.some((s) => s.part_label);

            if (!isComponentSplit && totalSplitPcs > sourcePcs) {
                await client.query('ROLLBACK');
                return res.status(400).json({
                    error: `Split PCS (${totalSplitPcs}) exceeds source PCS (${sourcePcs})`,
                });
            }
            if (sourceWt > 0 && totalSplitWt > sourceWt + 0.05) {
                await client.query('ROLLBACK');
                return res.status(400).json({
                    error: `Split weight (${totalSplitWt}g) exceeds source weight (${sourceWt}g)`,
                });
            }

            for (const s of normalizedSplits) {
                if (!s.rfid_tag) continue;
                const taken = await client.query(
                    `SELECT id, barcode FROM reseller_erp_stock_pieces
                     WHERE reseller_user_id = $1 AND lower(rfid_tag) = lower($2)
                       AND status = 'in_stock' AND id <> $3 LIMIT 1`,
                    [req.user.id, s.rfid_tag, source.id],
                );
                if (taken.rows.length) {
                    await client.query('ROLLBACK');
                    return res.status(409).json({
                        error: `RFID ${s.rfid_tag} is already linked to ${taken.rows[0].barcode}`,
                    });
                }
            }

            const created = [];
            let remainderOnSource = null;
            let updatedSource = null;
            const barcodeSettings = await loadStockBarcodeSettings(queryFn, req.user.id);
            const systemBarcode = isKcSystemStockBarcode(source, barcodeSettings);
            const vendorPrimaryBarcode = String(source.barcode || '').trim();

            const remainPcs = sourcePcs - totalSplitPcs;
            const remainWt = round3(Math.max(0, sourceWt - totalSplitWt));
            const remainGross =
                sourceGross != null && sourceWt > 0
                    ? round3(Math.max(0, sourceGross - (sourceGross * totalSplitWt) / sourceWt))
                    : sourceGross != null
                      ? round3(Math.max(0, sourceGross - totalSplitWt))
                      : null;
            // Leftover grams with no leftover pcs must land on a chunk (not silently dropped).
            if (!isComponentSplit && remainPcs <= 0 && remainWt > 0.05) {
                const last = normalizedSplits[normalizedSplits.length - 1];
                last.weight = round3(last.weight + remainWt);
                totalSplitWt = round3(totalSplitWt + remainWt);
            }
            const isPartial = remainPcs > 0;

            if (normalizedSplits.length >= 1) {
                const allocateSplitBarcodes = useSuffix
                    ? (n) => allocateNumericSuffixBarcodes(queryFn, req.user.id, source.barcode, n)
                    : (n) => allocateSequentialStockBarcodes(queryFn, req.user.id, n);
                const linkVendorAlias = async (pieceId, alias) => {
                    if (!alias || systemBarcode) return;
                    const sp = `sp_alias_${Number(pieceId) || 0}`;
                    await client.query(`SAVEPOINT ${sp}`);
                    try {
                        await client.query(
                            `INSERT INTO reseller_erp_stock_barcode_aliases (reseller_user_id, piece_id, alias)
                             SELECT $1, $2, $3
                             WHERE NOT EXISTS (
                               SELECT 1 FROM reseller_erp_stock_barcode_aliases
                               WHERE reseller_user_id = $1 AND lower(trim(alias)) = lower(trim($3))
                             )`,
                            [req.user.id, pieceId, String(alias).trim().slice(0, 128)],
                        );
                        await client.query(`RELEASE SAVEPOINT ${sp}`);
                    } catch (aliasErr) {
                        await client.query(`ROLLBACK TO SAVEPOINT ${sp}`);
                        await client.query(`RELEASE SAVEPOINT ${sp}`);
                        console.warn('erp split vendor alias:', aliasErr.message);
                    }
                };
                const markSystemBarcode = async (pieceId) => {
                    await client.query(
                        `UPDATE reseller_erp_stock_pieces SET
                            payload_json = COALESCE(payload_json, '{}'::jsonb) || '{"kc_system_barcode":true}'::jsonb
                         WHERE id = $1`,
                        [pieceId],
                    );
                };
                const insertSplitRow = async (s, newBc, splitIndex) => {
                    const pieceName =
                        s.product_name ||
                        appendPartLabel(source.product_name, s.part_label) ||
                        source.product_name;
                    const grossShare =
                        sourceGross != null && sourceWt > 0
                            ? round3((sourceGross * s.weight) / sourceWt)
                            : s.weight;
                    const ins = await client.query(
                        `INSERT INTO reseller_erp_stock_pieces (
                            reseller_user_id, batch_id, barcode, sku, style_code, product_name, size,
                            avg_weight, gross_weight, purity, wastage_pct, mc_rate, mc_type, pcs,
                            box_charges, stone_charges, stone_wt, metal_type, item_code, image_url,
                            attr_color, attr_stone, fixed_price, bags, bag_wt, rfid_tag,
                            split_from_barcode, status, payload_json,
                            mc_rate_slab_r, mc_rate_slab_r1, mc_rate_slab_w, mc_rate_slab_f,
                            metal_slab_r_pct, metal_slab_r1_pct, metal_slab_w_pct, metal_slab_f_pct
                         ) VALUES (
                            $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,'in_stock',$28::jsonb,
                            $29,$30,$31,$32,$33,$34,$35,$36
                         ) RETURNING *`,
                        [
                            req.user.id,
                            source.batch_id,
                            newBc,
                            source.sku,
                            source.style_code,
                            pieceName,
                            source.size,
                            s.weight,
                            grossShare,
                            source.purity,
                            source.wastage_pct,
                            source.mc_rate,
                            source.mc_type,
                            s.pcs,
                            source.box_charges,
                            source.stone_charges,
                            source.stone_wt,
                            source.metal_type,
                            source.item_code,
                            source.image_url,
                            source.attr_color,
                            source.attr_stone,
                            source.fixed_price,
                            s.bags || source.bags,
                            s.bag_wt != null ? s.bag_wt : source.bag_wt,
                            s.rfid_tag,
                            vendorPrimaryBarcode,
                            JSON.stringify({
                                split_from: vendorPrimaryBarcode,
                                split_index: splitIndex,
                                part_label: s.part_label,
                                kc_system_barcode: true,
                            }),
                            source.mc_rate_slab_r,
                            source.mc_rate_slab_r1,
                            source.mc_rate_slab_w,
                            source.mc_rate_slab_f,
                            source.metal_slab_r_pct,
                            source.metal_slab_r1_pct,
                            source.metal_slab_w_pct,
                            source.metal_slab_f_pct,
                        ],
                    );
                    const mapped = mapPieceRow(ins.rows[0]);
                    created.push(mapped);
                    if (s.rfid_tag) {
                        try {
                            await poshRfid.syncPieceLinked(queryFn, req.user.id, mapped);
                        } catch (e) {
                            console.warn('posh rfid link after split:', e.message);
                        }
                    }
                    return mapped;
                };

                /**
                 * Vendor / non-system barcodes (CCP26-…): never leave the "kept" remainder on the
                 * vendor code. Move remainder onto the first new shop barcode (00001), put split
                 * chunks on 00002…, and keep the vendor code as an alias for scan lookup.
                 * System barcodes (00001 style): keep the original on remainder / first piece.
                 */
                if (!systemBarcode && !isComponentSplit) {
                    if (isPartial) {
                        const allBarcodes = await allocateSequentialStockBarcodes(
                            queryFn,
                            req.user.id,
                            normalizedSplits.length + 1,
                        );
                        const keepBc = allBarcodes[0];
                        const upd = await client.query(
                            `UPDATE reseller_erp_stock_pieces SET
                                barcode = $1,
                                pcs = $2, avg_weight = $3, gross_weight = $4,
                                split_from_barcode = COALESCE(split_from_barcode, $5),
                                chain_wt_only = NULL, pendant_wt_only = NULL, earring_wt_only = NULL,
                                updated_at = NOW(), status = 'in_stock'
                             WHERE id = $6 AND reseller_user_id = $7
                             RETURNING *`,
                            [
                                keepBc,
                                remainPcs,
                                remainWt,
                                remainGross,
                                vendorPrimaryBarcode,
                                source.id,
                                req.user.id,
                            ],
                        );
                        if (!upd.rows.length) {
                            await client.query('ROLLBACK');
                            return res.status(409).json({ error: 'Failed to update source tag after split' });
                        }
                        await linkVendorAlias(source.id, vendorPrimaryBarcode);
                        await markSystemBarcode(source.id);
                        updatedSource = mapPieceRow(upd.rows[0]);
                        remainderOnSource = {
                            pcs: remainPcs,
                            weight: remainWt,
                            gross_weight: remainGross,
                            barcode: keepBc,
                            vendor_barcode: vendorPrimaryBarcode,
                        };
                        for (let i = 0; i < normalizedSplits.length; i += 1) {
                            await insertSplitRow(normalizedSplits[i], allBarcodes[i + 1], i + 1);
                        }
                    } else {
                        const allBarcodes = await allocateSequentialStockBarcodes(
                            queryFn,
                            req.user.id,
                            normalizedSplits.length,
                        );
                        const first = normalizedSplits[0];
                        const firstName =
                            first.product_name ||
                            appendPartLabel(source.product_name, first.part_label) ||
                            source.product_name;
                        const firstGross =
                            sourceGross != null && sourceWt > 0
                                ? round3((sourceGross * first.weight) / sourceWt)
                                : first.weight;
                        const firstBc = allBarcodes[0];

                        const upd = await client.query(
                            `UPDATE reseller_erp_stock_pieces SET
                                barcode = $1,
                                pcs = $2, avg_weight = $3, gross_weight = $4, product_name = $5,
                                bags = COALESCE($6, bags), bag_wt = COALESCE($7, bag_wt),
                                rfid_tag = COALESCE($8, rfid_tag),
                                split_from_barcode = COALESCE(split_from_barcode, $9),
                                chain_wt_only = NULL, pendant_wt_only = NULL, earring_wt_only = NULL,
                                updated_at = NOW(), status = 'in_stock'
                             WHERE id = $10 AND reseller_user_id = $11
                             RETURNING *`,
                            [
                                firstBc,
                                first.pcs,
                                first.weight,
                                firstGross,
                                firstName,
                                first.bags,
                                first.bag_wt,
                                first.rfid_tag,
                                vendorPrimaryBarcode,
                                source.id,
                                req.user.id,
                            ],
                        );
                        if (!upd.rows.length) {
                            await client.query('ROLLBACK');
                            return res.status(409).json({ error: 'Failed to update source tag after split' });
                        }
                        await linkVendorAlias(source.id, vendorPrimaryBarcode);
                        await markSystemBarcode(source.id);
                        updatedSource = mapPieceRow(upd.rows[0]);

                        for (let i = 1; i < normalizedSplits.length; i += 1) {
                            await insertSplitRow(normalizedSplits[i], allBarcodes[i], i + 1);
                        }
                    }
                } else if (isPartial && !isComponentSplit) {
                    const suffixBarcodes = await allocateSplitBarcodes(normalizedSplits.length);
                    for (let i = 0; i < normalizedSplits.length; i += 1) {
                        await insertSplitRow(normalizedSplits[i], suffixBarcodes[i], i + 1);
                    }
                    const upd = await client.query(
                        `UPDATE reseller_erp_stock_pieces SET
                            pcs = $1, avg_weight = $2, gross_weight = $3,
                            chain_wt_only = NULL, pendant_wt_only = NULL, earring_wt_only = NULL,
                            updated_at = NOW(), status = 'in_stock'
                         WHERE id = $4 AND reseller_user_id = $5
                         RETURNING *`,
                        [remainPcs, remainWt, remainGross, source.id, req.user.id],
                    );
                    if (!upd.rows.length) {
                        await client.query('ROLLBACK');
                        return res.status(409).json({ error: 'Failed to update source tag after split' });
                    }
                    updatedSource = mapPieceRow(upd.rows[0]);
                    remainderOnSource = {
                        pcs: remainPcs,
                        weight: remainWt,
                        gross_weight: remainGross,
                        barcode: updatedSource.barcode,
                    };
                } else {
                    const first = normalizedSplits[0];
                    const rest = normalizedSplits.slice(1);
                    const firstName =
                        first.product_name ||
                        appendPartLabel(source.product_name, first.part_label) ||
                        source.product_name;
                    const firstGross =
                        sourceGross != null && sourceWt > 0
                            ? round3((sourceGross * first.weight) / sourceWt)
                            : first.weight;

                    const upd = await client.query(
                        `UPDATE reseller_erp_stock_pieces SET
                            pcs = $1, avg_weight = $2, gross_weight = $3, product_name = $4,
                            bags = COALESCE($5, bags), bag_wt = COALESCE($6, bag_wt),
                            rfid_tag = COALESCE($7, rfid_tag),
                            chain_wt_only = NULL, pendant_wt_only = NULL, earring_wt_only = NULL,
                            updated_at = NOW(), status = 'in_stock'
                         WHERE id = $8 AND reseller_user_id = $9
                         RETURNING *`,
                        [
                            first.pcs,
                            first.weight,
                            firstGross,
                            firstName,
                            first.bags,
                            first.bag_wt,
                            first.rfid_tag,
                            source.id,
                            req.user.id,
                        ],
                    );
                    if (!upd.rows.length) {
                        await client.query('ROLLBACK');
                        return res.status(409).json({ error: 'Failed to update source tag after split' });
                    }
                    updatedSource = mapPieceRow(upd.rows[0]);

                    const suffixBarcodes = await allocateSplitBarcodes(rest.length);
                    for (let i = 0; i < rest.length; i += 1) {
                        await insertSplitRow(rest[i], suffixBarcodes[i], i + 2);
                    }
                }
            }

            const keptBarcode = updatedSource?.barcode || source.barcode;
            const resultBarcodes = [
                keptBarcode,
                ...created.map((p) => p.barcode),
            ].filter(Boolean);

            await client.query(
                `INSERT INTO reseller_erp_tag_operations (
                    reseller_user_id, operation_type, source_barcodes, result_barcodes,
                    source_total_pcs, source_total_weight, result_total_pcs, result_total_weight,
                    notes, performed_by_user_id
                 ) VALUES ($1,'SPLIT',$2,$3,$4,$5,$6,$7,$8,$9)`,
                [
                    req.user.id,
                    [vendorPrimaryBarcode],
                    resultBarcodes,
                    sourcePcs,
                    sourceWt,
                    totalSplitPcs + (remainderOnSource ? remainderOnSource.pcs : 0),
                    round3(totalSplitWt + (remainderOnSource ? remainderOnSource.weight : 0)),
                    notes || null,
                    req.user.id,
                ],
            );

            await client.query('COMMIT');
            res.json({
                success: true,
                source_barcode: keptBarcode,
                vendor_barcode: systemBarcode ? null : vendorPrimaryBarcode,
                updated_source: updatedSource,
                remainder_on_source: remainderOnSource,
                removed_from_stock: false,
                pieces: created,
                result_barcodes: resultBarcodes,
            });
        } catch (e) {
            await client.query('ROLLBACK').catch(() => {});
            console.error('erp tag split:', e);
            res.status(500).json({ error: e.message || 'Split failed' });
        } finally {
            client.release();
        }
    });

    app.post('/api/reseller/erp/tags/merge', checkAuth, erpGate, requireJson, async (req, res) => {
        const client = await pool.connect();
        try {
            const sourceBarcodes = [...new Set((req.body.source_barcodes || []).map((b) => String(b).trim()).filter(Boolean))];
            const notes = String(req.body.notes || '').trim().slice(0, 500);
            if (sourceBarcodes.length < 2) {
                return res.status(400).json({ error: 'At least 2 source barcodes required' });
            }

            await client.query('BEGIN');
            const queryFn = (sql, params) => client.query(sql, params).then((r) => r.rows);
            const pieceIds = [];
            for (const b of sourceBarcodes) {
                const hit = await findStockPieceRowByScanCode(queryFn, req.user.id, b);
                if (!hit?.id) {
                    await client.query('ROLLBACK');
                    return res.status(400).json({ error: `Barcode not found: ${b}` });
                }
                pieceIds.push(hit.id);
            }
            const uniqueIds = [...new Set(pieceIds)];
            if (uniqueIds.length !== sourceBarcodes.length) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Duplicate barcodes in merge list' });
            }
            const srcRows = await client.query(
                `SELECT * FROM reseller_erp_stock_pieces
                 WHERE reseller_user_id = $1 AND id = ANY($2::int[])
                 FOR UPDATE`,
                [req.user.id, uniqueIds],
            );
            if (srcRows.rows.length !== uniqueIds.length) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'One or more barcodes could not be locked for merge' });
            }
            const sources = srcRows.rows;
            for (const s of sources) {
                if (s.status !== 'in_stock') {
                    await client.query('ROLLBACK');
                    return res.status(400).json({ error: `${s.barcode} is ${s.status}, not in stock` });
                }
            }

            const metalTypes = [...new Set(sources.map((s) => s.metal_type || ''))];
            if (metalTypes.length > 1) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Cannot merge different metal types' });
            }

            const totalPcs = sources.reduce((a, s) => a + (Number(s.pcs) || 1), 0);
            const totalWt = round3(sources.reduce((a, s) => a + Number(s.avg_weight || 0), 0));
            const totalGross = round3(sources.reduce((a, s) => a + Number(s.gross_weight || s.avg_weight || 0), 0));
            const first = sources[0];

            const mergePcs = req.body.pcs != null ? parseInt(String(req.body.pcs), 10) : totalPcs;
            const mergeWt = req.body.weight != null ? round3(req.body.weight) : totalWt;
            const mergeGross = req.body.gross_weight != null ? round3(req.body.gross_weight) : totalGross;
            const mergeBags = req.body.bags != null ? String(req.body.bags).trim().slice(0, 200) : null;
            const mergeBagWt = req.body.bag_wt != null ? round3(req.body.bag_wt) : null;

            const [newBarcode] = await allocateBarcodes(
                (sql, params) => client.query(sql, params).then((r) => r.rows),
                req.user.id,
                first.item_code,
                first.barcode,
                1,
            );

            const ins = await client.query(
                `INSERT INTO reseller_erp_stock_pieces (
                    reseller_user_id, batch_id, barcode, sku, style_code, product_name, size,
                    avg_weight, gross_weight, purity, wastage_pct, mc_rate, mc_type, pcs,
                    box_charges, stone_charges, metal_type, item_code, image_url,
                    attr_color, attr_stone, fixed_price, bags, bag_wt, status, payload_json
                 ) VALUES (
                    $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,'in_stock',$25::jsonb
                 ) RETURNING *`,
                [
                    req.user.id,
                    first.batch_id,
                    newBarcode,
                    first.sku,
                    first.style_code,
                    first.product_name,
                    first.size,
                    mergeWt,
                    mergeGross,
                    first.purity,
                    first.wastage_pct,
                    first.mc_rate,
                    first.mc_type,
                    mergePcs,
                    first.box_charges,
                    first.stone_charges,
                    first.metal_type,
                    first.item_code,
                    first.image_url,
                    first.attr_color,
                    first.attr_stone,
                    first.fixed_price,
                    mergeBags || sources.map((s) => s.bags).filter(Boolean).join('; ') || null,
                    mergeBagWt,
                    JSON.stringify({ merged_from: sourceBarcodes }),
                ],
            );

            for (const s of sources) {
                await client.query(
                    `UPDATE reseller_erp_stock_pieces SET
                        status = 'merged', merged_into_barcode = $1, updated_at = NOW()
                     WHERE id = $2`,
                    [newBarcode, s.id],
                );
            }

            await client.query(
                `INSERT INTO reseller_erp_tag_operations (
                    reseller_user_id, operation_type, source_barcodes, result_barcodes,
                    source_total_pcs, source_total_weight, result_total_pcs, result_total_weight,
                    notes, performed_by_user_id
                 ) VALUES ($1,'MERGE',$2,$3,$4,$5,$6,$7,$8,$9)`,
                [
                    req.user.id,
                    sourceBarcodes,
                    [newBarcode],
                    totalPcs,
                    totalWt,
                    mergePcs,
                    mergeWt,
                    notes || null,
                    req.user.id,
                ],
            );

            await client.query('COMMIT');
            res.json({
                success: true,
                source_barcodes: sourceBarcodes,
                new_barcode: newBarcode,
                piece: mapPieceRow(ins.rows[0]),
                removed_from_stock: sourceBarcodes,
            });
        } catch (e) {
            await client.query('ROLLBACK').catch(() => {});
            console.error('erp tag merge:', e);
            res.status(500).json({ error: e.message || 'Merge failed' });
        } finally {
            client.release();
        }
    });
}

module.exports = {
    registerTagOpsRoutes,
    ensureTagOpsSchema,
    parseBarcodeNumber,
    allocateBarcodes,
};
