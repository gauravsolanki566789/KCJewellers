/** Shared style / SKU / metal filters for stock reports and stock-check scope. */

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

module.exports = {
    parseReportList,
    applyStockReportFilters,
};