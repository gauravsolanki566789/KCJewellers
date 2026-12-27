/**
 * Reseller ERP — physical stock checking (floor/box or style/SKU scoped barcode scan).
 */

const { parseReportList, applyStockReportFilters } = require('./erpStockReportFilters');

function parseUuidList(raw) {
    if (!raw) return [];
    return String(raw)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
}

function mapStockCheckBarcodeRow(r) {
    return {
        barcode: String(r.barcode || '').trim(),
        sku: r.sku || null,
        style_code: r.style_code || null,
        product_name: r.product_name || null,
        size: r.size || null,
        avg_weight:
            r.avg_weight != null && Number.isFinite(Number(r.avg_weight)) ? Number(r.avg_weight) : null,
        gross_weight:
            r.gross_weight != null && Number.isFinite(Number(r.gross_weight))
                ? Number(r.gross_weight)
                : null,
        floor_id: r.floor_id || null,
        floor_name: r.floor_name || r.floor_code || null,
        box_id: r.box_id || null,
        box_code: r.box_code || r.box_label || null,
    };
}

function registerStockCheckRoutes(app, deps) {
    const { query, checkAuth, erpGate } = deps;

    app.get('/api/reseller/erp/stock-check/barcodes', checkAuth, erpGate, async (req, res) => {
        try {
            const floorIds = parseUuidList(req.query.floor_ids);
            const boxIds = parseUuidList(req.query.box_ids);
            const all = String(req.query.all || '').trim() === '1';
            const metals = parseReportList(req.query.metals || req.query.metal);
            const styleCodes = parseReportList(req.query.style_codes || req.query.style_code);
            const skus = parseReportList(req.query.skus || req.query.sku);
            const catalogScope =
                metals.length > 0 || styleCodes.length > 0 || skus.length > 0;

            let where = `p.reseller_user_id = $1 AND COALESCE(p.status, 'in_stock') = 'in_stock' AND p.barcode IS NOT NULL AND trim(p.barcode) <> ''`;
            const params = [req.user.id];

            if (catalogScope) {
                where = applyStockReportFilters(where, params, {
                    styleCodes,
                    skus,
                    metals,
                });
            } else if (boxIds.length) {
                params.push(boxIds);
                where += ` AND p.box_id = ANY($${params.length}::uuid[])`;
            } else if (floorIds.length) {
                params.push(floorIds);
                where += ` AND p.floor_id = ANY($${params.length}::uuid[])`;
            } else if (!all) {
                return res.status(400).json({
                    error: 'Select floor/box, entire stock, or metal/style/SKU filters',
                });
            }

            const rows = await query(
                `SELECT p.barcode, p.sku, p.style_code, p.product_name, p.size,
                        p.avg_weight, p.gross_weight,
                        p.floor_id, p.box_id,
                        f.name AS floor_name, f.code AS floor_code,
                        b.code AS box_code, b.label AS box_label
                 FROM reseller_erp_stock_pieces p
                 LEFT JOIN reseller_erp_floors f ON f.id = p.floor_id
                 LEFT JOIN reseller_erp_boxes b ON b.id = p.box_id
                 WHERE ${where}
                 ORDER BY p.barcode ASC`,
                params,
            );

            res.json({
                count: rows.length,
                barcodes: rows.map(mapStockCheckBarcodeRow),
            });
        } catch (e) {
            console.error('stock-check barcodes:', e);
            res.status(500).json({ error: e.message || 'Failed to load barcodes' });
        }
    });
}

module.exports = { registerStockCheckRoutes };