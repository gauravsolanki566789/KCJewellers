/**
 * Reseller ERP — individual barcoded stock pieces (Excel upload, billing link, print).
 */

const { randomUUID } = require('crypto');
const labelPrinter = require('../scripts/label-printer');
const erpPrint = require('../scripts/erp-print-templates');
const poshRfid = require('./poshRfid');
const {
    lookupDesignDefaults,
    lookupDesignDefaultsBySku,
    lookupSkuByStyleAndProductName,
    applyDesignDefaultsToPiece,
    upsertDesignSkuCostsFromExcel,
} = require('./resellerErpDesignMaster');
const {
    assertPvAcceptsAddedWeight,
    mapPv,
    syncPvReceivedWeightForBatch,
    syncPvReceivedWeightFromStock,
} = require('./resellerErpPurchaseVouchers');
const { requireJainavUnlockedAdmin } = require('./resellerErpOperators');

function parsePvLinesJson(pv) {
    if (!pv) return [];
    let raw = pv.pv_lines_json;
    if (raw == null) return [];
    if (typeof raw === 'string') {
        try {
            raw = JSON.parse(raw);
        } catch {
            return [];
        }
    }
    return Array.isArray(raw) ? raw : [];
}

function pickProductNameFromDesignDefaults(defaults) {
    if (!defaults) return null;
    const direct = String(defaults.product_name || '').trim();
    if (direct) return direct;
    const names = defaults.product_names;
    if (Array.isArray(names) && names.length === 1) {
        const one = names[0];
        const label =
            typeof one === 'object' && one
                ? String(one.name || one.product_name || '').trim()
                : String(one || '').trim();
        if (label) return label;
    }
    return null;
}

function normalizePvMetalLabel(raw) {
    const m = String(raw || '').trim();
    if (!m) return '';
    const low = m.toLowerCase();
    if (low.includes('gold')) return 'GOLD';
    if (low.includes('silver')) return 'SILVER';
    return m.toUpperCase().slice(0, 64);
}

/** Excel sometimes stores purity (92.5 / 925) in MetalType — billing must treat as silver/gold. */
function normalizeErpStockMetalType(raw, invoiceItemName) {
    const m = String(raw || '').trim();
    const low = m.toLowerCase();
    if (low.includes('gold')) return 'gold';
    if (low.includes('silver')) return 'silver';
    const inv = String(invoiceItemName || '').toUpperCase();
    if (inv.includes('SILVER')) return 'silver';
    if (inv.includes('GOLD')) return 'gold';
    const n = Number(m.replace(/,/g, ''));
    if (Number.isFinite(n) && n > 0) {
        if (n >= 37 && n <= 100) return inv.includes('GOLD') ? 'gold' : 'silver';
        if (n >= 370 && n <= 999) return inv.includes('GOLD') ? 'gold' : 'silver';
    }
    return m ? m.slice(0, 64) : 'silver';
}

function pvAllowedSkuSet(pv) {
    const set = new Set();
    if (!pv) return set;
    for (const l of parsePvLinesJson(pv)) {
        const s = String(l.sku || '').trim().toUpperCase();
        if (s) set.add(s);
    }
    const top = String(pv.sku || '').trim().toUpperCase();
    if (top) set.add(top);
    return set;
}

const PV_SKU_WEIGHT_EPSILON_GM = 0.0001;

function roundStockGm(n) {
    if (!Number.isFinite(n)) return 0;
    return Math.round(n * 10000) / 10000;
}

function isPvGoldMetal(pv) {
    const m = normalizePvMetalLabel(pv?.metal_type || pv?.pv_metal_type || '');
    return m.toLowerCase().includes('gold');
}

function pvSkuPurityBucketKey(sku, metalPct, isGoldPv) {
    const k = String(sku || '').trim().toUpperCase();
    if (!k) return '';
    if (!isGoldPv) return k;
    const p = Number(metalPct);
    if (Number.isFinite(p) && p > 0) return `${k}@${p}`;
    return k;
}

function parsePiecePurityPct(piece) {
    const n = Number(piece?.purity);
    return Number.isFinite(n) && n > 0 ? n : null;
}

function purityMatchesPvLine(a, b) {
    return Math.abs(Number(a) - Number(b)) < 0.02;
}

function inferPvBucketPurityPct(pv, skuKey, piecePurity) {
    if (piecePurity != null && Number.isFinite(piecePurity) && piecePurity > 0) return piecePurity;
    if (!pv || !skuKey) return null;
    const lines = parsePvLinesJson(pv).filter(
        (l) => String(l.sku || '').trim().toUpperCase() === skuKey,
    );
    const purities = lines
        .map((l) => Number(l.metal_pct))
        .filter((p) => Number.isFinite(p) && p > 0);
    if (purities.length === 1) return purities[0];
    return null;
}

function pvSkuHasMultiplePurities(pv, skuKey) {
    const pcts = new Set();
    for (const l of parsePvLinesJson(pv)) {
        if (String(l.sku || '').trim().toUpperCase() !== skuKey) continue;
        const p = Number(l.metal_pct);
        if (Number.isFinite(p) && p > 0) pcts.add(p);
    }
    return pcts.size > 1;
}

function findPvLineForPiece(pv, pieceSku, piecePurity) {
    if (!pv || !pieceSku) return null;
    const isGold = isPvGoldMetal(pv);
    const matches = parsePvLinesJson(pv).filter(
        (l) => String(l.sku || '').trim().toUpperCase() === pieceSku,
    );
    if (!matches.length) return null;
    if (matches.length === 1) return matches[0];
    if (isGold && piecePurity != null) {
        const hit = matches.find((l) => {
            const p = Number(l.metal_pct);
            return Number.isFinite(p) && purityMatchesPvLine(p, piecePurity);
        });
        if (hit) return hit;
    }
    return matches[0];
}

function validatePieceAgainstPvPurity(pv, pieceSku, piecePurity) {
    if (!pv || !pieceSku || !isPvGoldMetal(pv)) return null;
    const skuKey = String(pieceSku).trim().toUpperCase();
    const pvLines = parsePvLinesJson(pv).filter(
        (l) => String(l.sku || '').trim().toUpperCase() === skuKey,
    );
    if (!pvLines.length) return null;
    const pvPurities = pvLines
        .map((l) => Number(l.metal_pct))
        .filter((p) => Number.isFinite(p) && p > 0);
    if (pvSkuHasMultiplePurities(pv, skuKey) && piecePurity == null) {
        return `${skuKey}: fill Purity in Excel — PV has multiple purities for this SKU`;
    }
    if (piecePurity != null && pvPurities.length > 0) {
        const ok = pvPurities.some((p) => purityMatchesPvLine(p, piecePurity));
        if (!ok) {
            return `${skuKey}: purity ${piecePurity}% not on this PV (expected ${pvPurities.join('%, ')}%)`;
        }
    } else if (pvLines.length === 1 && pvLines[0].metal_pct != null) {
        const expect = Number(pvLines[0].metal_pct);
        if (
            Number.isFinite(expect) &&
            expect > 0 &&
            piecePurity != null &&
            !purityMatchesPvLine(expect, piecePurity)
        ) {
            return `${skuKey}: purity ${piecePurity}% not on PV (expected ${expect}%)`;
        }
    }
    return null;
}

function pvSkuWeightLimitGmMap(pv) {
    const m = new Map();
    if (!pv) return m;
    const isGoldPv = isPvGoldMetal(pv);
    for (const l of parsePvLinesJson(pv)) {
        const k = pvSkuPurityBucketKey(l.sku, l.metal_pct, isGoldPv);
        const w = roundStockGm(Number(l.weight_gm));
        if (k && w > 0) m.set(k, w);
    }
    const topSku = String(pv.sku || '').trim().toUpperCase();
    const topWt = roundStockGm(Number(pv.weight_gm || 0));
    const topKey = pvSkuPurityBucketKey(topSku, null, isGoldPv);
    if (topKey && topWt > 0 && !m.has(topKey)) m.set(topKey, topWt);
    return m;
}

async function sumBatchSkuWeightsGm(query, resellerUserId, batchId, pvDesign) {
    const rows = await query(
        `SELECT UPPER(TRIM(sku)) AS sku_key,
                purity,
                COALESCE(SUM(avg_weight), 0)::float8 AS sum_gm
         FROM reseller_erp_stock_pieces
         WHERE reseller_user_id = $1 AND batch_id = $2::uuid
           AND sku IS NOT NULL AND TRIM(sku) <> ''
         GROUP BY UPPER(TRIM(sku)), purity`,
        [resellerUserId, batchId],
    );
    const isGoldPv = isPvGoldMetal(pvDesign);
    const m = new Map();
    for (const r of rows) {
        const key = pvSkuPurityBucketKey(r.sku_key, r.purity, isGoldPv);
        if (key) m.set(key, roundStockGm(Number(r.sum_gm)));
    }
    return m;
}

function fillPieceFromPvDesign(piece, pv) {
    if (!piece || !pv) return piece;
    const pieceSku = String(piece.sku || '').trim().toUpperCase();
    const piecePurity = parsePiecePurityPct(piece);
    const lineHit = findPvLineForPiece(pv, pieceSku, piecePurity);
    const style = String(lineHit?.style_code || (!pieceSku ? pv.style_code : '') || '').trim();
    const metal = normalizePvMetalLabel(pv.metal_type);
    if (!String(piece.style_code || '').trim() && style) piece.style_code = style;
    // PV metal always wins — stock under a gold PV must not become silver from Excel/design defaults.
    if (metal) piece.metal_type = metal;
    // Line purity from PV (gold % chosen on purchase) wins over empty Excel purity.
    const pct = lineHit?.metal_pct != null ? Number(lineHit.metal_pct) : null;
    if (Number.isFinite(pct) && pct > 0) piece.purity = pct;
    return piece;
}

async function applyDesignMasterToPiece(query, resellerUserId, piece) {
    if (!piece) return piece;
    const lockedMetal = String(piece.metal_type || '').trim();
    const lockedPurity =
        piece.purity != null && Number.isFinite(Number(piece.purity)) ? Number(piece.purity) : null;
    if (!String(piece.sku || '').trim() && String(piece.style_code || '').trim() && String(piece.product_name || '').trim()) {
        try {
            const inferred = await lookupSkuByStyleAndProductName(
                query,
                resellerUserId,
                piece.style_code,
                piece.product_name,
                lockedMetal || piece.metal_type,
                lockedPurity,
            );
            if (inferred) piece.sku = inferred;
        } catch {
            /* optional */
        }
    }
    if (!String(piece.style_code || '').trim() && piece.sku) {
        try {
            const bySku = await lookupDesignDefaultsBySku(
                query,
                resellerUserId,
                piece.sku,
                lockedMetal || piece.metal_type,
                lockedPurity,
            );
            if (bySku) {
                if (bySku.style_code) piece.style_code = bySku.style_code;
                applyDesignDefaultsToPiece(piece, bySku);
                const name = pickProductNameFromDesignDefaults(bySku);
                if (name && !String(piece.product_name || '').trim()) piece.product_name = name;
            }
        } catch {
            /* optional */
        }
        try {
            await upsertDesignSkuCostsFromExcel(query, resellerUserId, piece);
        } catch {
            /* optional */
        }
    }
    if (!piece.style_code || !piece.sku) {
        if (lockedMetal) piece.metal_type = lockedMetal;
        if (lockedPurity != null) piece.purity = lockedPurity;
        return piece;
    }
    try {
        await upsertDesignSkuCostsFromExcel(query, resellerUserId, piece);
    } catch {
        /* cost columns are optional */
    }
    try {
        const defaults = await lookupDesignDefaults(
            query,
            resellerUserId,
            piece.style_code,
            piece.sku,
            lockedMetal || piece.metal_type,
            lockedPurity,
        );
        applyDesignDefaultsToPiece(piece, defaults);
    } catch {
        /* design master lookup is best-effort */
    }
    // Re-assert PV metal/purity after design-master fill.
    if (lockedMetal) piece.metal_type = lockedMetal;
    if (lockedPurity != null) piece.purity = lockedPurity;
    return piece;
}

async function loadPvDesignForBatch(query, resellerUserId, batchId) {
    if (!batchId) return { pvId: null, pv: null };
    const batchRows = await query(
        `SELECT purchase_voucher_id FROM reseller_erp_stock_batches
         WHERE id = $1::uuid AND reseller_user_id = $2 LIMIT 1`,
        [batchId, resellerUserId],
    );
    const pvId = batchRows[0]?.purchase_voucher_id || null;
    if (!pvId) return { pvId: null, pv: null };
    try {
        const pvRows = await query(
            `SELECT style_code, sku, metal_type, pv_lines_json FROM reseller_erp_purchase_vouchers
             WHERE id = $1 AND reseller_user_id = $2 LIMIT 1`,
            [pvId, resellerUserId],
        );
        return { pvId, pv: pvRows[0] || null };
    } catch (e) {
        const msg = String(e.message || '');
        if (msg.includes('style_code') || msg.includes('sku')) {
            const pvRows = await query(
                `SELECT metal_type FROM reseller_erp_purchase_vouchers
                 WHERE id = $1 AND reseller_user_id = $2 LIMIT 1`,
                [pvId, resellerUserId],
            );
            return { pvId, pv: pvRows[0] || null };
        }
        throw e;
    }
}

const {
    loadRunningTagBarcodeSet,
    lineBarcodeLooksLikeRunningTag,
    findAnySaleForBarcode,
    findSaleForRunningTagUpload,
    recomputeRunningTagBalances,
    roundGm,
} = require('./resellerErpRunningTags');

/** Excel often stores 9-digit tags as numbers — avoid scientific notation / duplicates. */
function normalizeStockBarcodeFromExcel(raw) {
    if (raw == null || raw === '') return null;
    if (typeof raw === 'number' && Number.isFinite(raw)) {
        return String(Math.trunc(raw));
    }
    const s = String(raw).trim();
    if (/^\d+(?:\.0+)?$/.test(s)) return String(Math.trunc(Number(s)));
    return s.slice(0, 128);
}

/** Unique DB barcode per running-tag + weight line; UI shows the tag via payload / mapPiece. */
function runningTagIntakeBarcode(runningTagBarcode, weightGm) {
    const rt = String(runningTagBarcode || '').trim();
    if (!rt) return rt;
    const wt = roundGm(weightGm);
    if (wt > 0) return `${rt}~${wt.toFixed(3)}`;
    return rt;
}

function runningTagDedupeKey(runningTagBarcode, weightGm) {
    return `${String(runningTagBarcode || '').trim().toLowerCase()}~${roundGm(weightGm)}`;
}

function normalizeComPort(raw) {
    const t = String(raw || '').trim().toUpperCase();
    if (!t) return 'COM3';
    if (/^COM\d+$/.test(t)) return t;
    if (/^\d+$/.test(t)) return `COM${t}`;
    return t;
}

function profileToPrinterConfig(profile) {
    if (!profile) return null;
    if (profile.connection === 'network' && profile.network?.host) {
        return {
            type: 'network',
            address: String(profile.network.host).trim(),
            port: Number(profile.network.port) || 9100,
        };
    }
    if (profile.connection === 'serial' && profile.serial) {
        return {
            type: 'serial',
            address: normalizeComPort(profile.serial.port),
            serial: profile.serial,
        };
    }
    if (profile.connection === 'usb') {
        return {
            type: 'usb',
            address: String(profile.windowsPrinter?.name || 'TSC TTP-244 Pro').trim(),
            windowsPrinter: profile.windowsPrinter || { name: 'TSC TTP-244 Pro', portHint: 'USB001' },
        };
    }
    return null;
}

function resolvePrinterProfile(hw, profileId) {
    const profiles = Array.isArray(hw?.printerProfiles) ? hw.printerProfiles : [];
    if (profileId) {
        const hit = profiles.find((p) => p.id === profileId);
        if (hit) return hit;
    }
    if (profiles.length) {
        return profiles.find((p) => p.isDefault) || profiles[0];
    }
    const legacy = hw?.labelPrinter;
    if (legacy?.address) {
        const isNetwork = legacy.type === 'network' || /^\d+\.\d+\.\d+\.\d+/.test(String(legacy.address));
        return {
            id: 'legacy',
            name: 'Legacy printer',
            connection: isNetwork ? 'network' : 'serial',
            network: isNetwork ? { host: legacy.address, port: legacy.port || 9100 } : undefined,
            serial: !isNetwork
                ? {
                      port: normalizeComPort(legacy.address),
                      baudRate: 9600,
                      dataBits: 8,
                      parity: 'none',
                      stopBits: 1,
                      ...(legacy.serial || {}),
                  }
                : undefined,
        };
    }
    return null;
}

function buildLabelItemData(p, hw, profile) {
    const net = p.avg_weight != null ? Number(p.avg_weight).toFixed(3) : '0.000';
    const gross =
        p.gross_weight != null ? Number(p.gross_weight).toFixed(3) : net;
    return {
        barcodeNumber: p.barcode,
        styleCode: p.product_name || p.item_code || '',
        weight: net,
        grossWeight: gross,
        bags: p.bags || '',
        pcs: p.pcs || 1,
        companyCode: profile?.companyCode || hw.companyCode || 'KC925',
        material: (p.metal_type || 'SILVER').toUpperCase(),
    };
}

function buildTestLabelItemData(hw, profile) {
    return {
        barcodeNumber: 'TEST0001',
        styleCode: 'TEST LABEL',
        weight: '2.366',
        grossWeight: '2.500',
        bags: '',
        pcs: 1,
        companyCode: profile?.companyCode || hw.companyCode || 'KC925',
        material: 'STERLING SILVER',
    };
}

const EXCEL_ALIASES = {
    barcode: ['Barcode', 'barcode', 'BARCODE'],
    sku: ['SKU', 'sku'],
    style_code: ['StyleCode', 'style_code', 'Style'],
    product_name: ['ProductName', 'product_name', 'Name'],
    size: ['Size', 'size'],
    avg_weight: ['AvgWeight', 'avg_weight', 'Weight', 'NetWeight', 'Wt (g)', 'Wt(g)'],
    purity: ['Purity', 'purity'],
    wastage_pct: ['Wastage(%)', 'Wastage', 'wastage_pct'],
    mc_rate: ['MCRate', 'mc_rate', 'MC'],
    mc_type: ['MCType', 'mc_type'],
    pcs: ['PCS', 'pcs', 'Pcs'],
    box_charges: ['BoxCharges', 'box_charges'],
    stone_charges: ['StoneCharges', 'stone_charges'],
    stone_wt: ['StoneWt', 'stone_wt', 'Stone Wt', 'StoneWeight'],
    metal_type: ['MetalType', 'metal_type', 'Metal'],
    item_code: ['ItemCode', 'item_code'],
    image_url: ['Image', 'ImageUrl', 'image_url'],
    attr_color: ['Attr:Color', 'attr_color', 'Color'],
    attr_stone: ['Attr:Stone', 'attr_stone', 'Stone'],
    fixed_price: ['FixedPrice', 'fixed_price', 'Price'],
    gross_weight: ['Gross', 'GrossWeight', 'gross_weight', 'Gross Wt'],
    bags: ['Bags', 'bags'],
    bag_wt: ['BagWt', 'bag_wt', 'Bag Wt', 'BagWeight'],
    chain_wt_only: ['ChainWtOnly', 'chain_wt_only', 'Chain Wt'],
    pendant_wt_only: ['PendantWtOnly', 'pendant_wt_only', 'Pendant Wt'],
    earring_wt_only: ['EarringWtOnly', 'earring_wt_only', 'Earring Wt'],
    mc_rate_slab_r: ['MCRateSlabR', 'mc_rate_slab_r', 'MC Rate Slab R'],
    mc_rate_slab_r1: ['MCRateSlabR1', 'mc_rate_slab_r1', 'MC Rate Slab R1'],
    mc_rate_slab_w: ['MCRateSlabW', 'mc_rate_slab_w', 'MC Rate Slab W'],
    mc_rate_slab_f: ['MCRateSlabF', 'mc_rate_slab_f', 'MC Rate Slab F'],
    metal_slab_r_pct: ['MetalSlabR%', 'MetalSlabR', 'metal_slab_r_pct', 'Metal Slab R %'],
    metal_slab_r1_pct: ['MetalSlabR1%', 'MetalSlabR1', 'metal_slab_r1_pct', 'Metal Slab R1 %', 'Met R1%'],
    metal_slab_w_pct: ['MetalSlabW%', 'MetalSlabW', 'metal_slab_w_pct', 'Metal Slab W %'],
    metal_slab_f_pct: ['MetalSlabF%', 'MetalSlabF', 'metal_slab_f_pct', 'Metal Slab F %'],
    rfid_tag: ['RFID', 'RFIDTag', 'rfid_tag', 'Rfid Tag', 'RfidTag', 'RFID Tag'],
    mrp_cost: ['MrpCost', 'MRPCost', 'mrp_cost', 'Mrp Cost', 'Cost MRP'],
    metal_cost_pct: ['Metal%Cost', 'MetalCost%', 'metal_cost_pct', 'MetalPctCost', 'Metal % Cost', 'Cost Metal%'],
    mc_cost: ['McCost', 'MCCost', 'mc_cost', 'MC Cost', 'Cost MC'],
    wastage_cost_pct: ['WastageCost%', 'WastageCost', 'wastage_cost_pct', 'Wastage Cost %', 'Cost Wastage%'],
};

const COST_PAYLOAD_KEYS = [
    ...EXCEL_ALIASES.mrp_cost,
    ...EXCEL_ALIASES.metal_cost_pct,
    ...EXCEL_ALIASES.mc_cost,
    ...EXCEL_ALIASES.wastage_cost_pct,
];

function stripCostKeysFromPayload(row) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return row || {};
    const out = { ...row };
    for (const k of COST_PAYLOAD_KEYS) delete out[k];
    return out;
}

function pickRowVal(row, keys) {
    for (const k of keys) {
        if (row[k] != null && String(row[k]).trim() !== '') return row[k];
    }
    return null;
}

function componentWeightsFromPayload(payload) {
    const p = payload && typeof payload === 'object' ? payload : {};
    const num = (keys) => {
        for (const k of keys) {
            const v = p[k];
            if (v != null && v !== '') {
                const n = Number(v);
                if (Number.isFinite(n)) return n;
            }
        }
        return null;
    };
    return {
        chain_wt_only: num(['chain_wt_only', 'ChainWtOnly']),
        pendant_wt_only: num(['pendant_wt_only', 'PendantWtOnly']),
        earring_wt_only: num(['earring_wt_only', 'EarringWtOnly']),
    };
}

function trimCatalogKey(v, max = 255) {
    if (v == null || v === '') return null;
    const s = String(v).trim().slice(0, max);
    return s || null;
}

const STOCK_BARCODE_PREFIX_SOURCES = new Set(['product_name', 'sku', 'style_code', 'none']);
/** Legacy: used only for dedupe keys on old data — uploads no longer shorten long vendor barcodes. */
const STOCK_BARCODE_MAX_TAG_LEN = 14;

function piecePayloadJson(pieceOrPayload) {
    if (!pieceOrPayload) return {};
    if (typeof pieceOrPayload === 'object' && pieceOrPayload.payload_json != null) {
        const pj = pieceOrPayload.payload_json;
        if (typeof pj === 'string') {
            try {
                return JSON.parse(pj);
            } catch {
                return {};
            }
        }
        return pj && typeof pj === 'object' ? pj : {};
    }
    return {};
}

/** Sequential numeric barcodes issued by generateUniqueStockBarcode (not vendor Excel codes). */
function isKcSystemStockBarcode(piece, barcodeSettings) {
    const pj = piecePayloadJson(piece);
    if (pj.kc_system_barcode === true) return true;
    if (pj.excel_barcode || (Array.isArray(pj.barcode_aliases) && pj.barcode_aliases.length)) return false;
    const bc = String(piece?.barcode || '').trim();
    if (!bc || !/^\d+$/.test(bc)) return false;
    const digitCount =
        barcodeSettings?.digitCount != null
            ? normalizeStockBarcodeDigitCount(barcodeSettings.digitCount)
            : 5;
    if (bc.length > 12) return false;
    return bc.length === digitCount || bc === bc.padStart(digitCount, '0');
}

function markPieceSystemBarcode(p) {
    const prev = piecePayloadJson(p);
    p.payload_json = { ...prev, kc_system_barcode: true };
}

function normalizeItemCodeBase(itemCode, productName) {
    const raw = String(productName || itemCode || 'ITEM')
        .replace(/\s+/g, '')
        .toUpperCase();
    return raw.slice(0, 32) || 'ITEM';
}

function normalizeStockBarcodePrefixSetting(raw) {
    const v = String(raw || '').trim().toLowerCase();
    if (v === 'sku') return 'sku';
    if (v === 'style_code' || v === 'style' || v === 'stylecode') return 'style_code';
    if (v === 'none' || v === 'digits' || v === 'numeric') return 'none';
    return 'product_name';
}

function normalizeStockBarcodeDigitCount(raw) {
    const n = parseInt(String(raw ?? ''), 10);
    if (!Number.isFinite(n)) return 5;
    return Math.min(12, Math.max(4, n));
}

function normalizeStockBarcodeRandom(raw) {
    if (raw === false || raw === 0 || raw === '0' || String(raw).toLowerCase() === 'false') return false;
    return true;
}

async function loadStockBarcodeSettings(query, resellerUserId) {
    try {
        const rows = await query(`SELECT settings FROM reseller_erp_settings WHERE reseller_user_id = $1`, [
            resellerUserId,
        ]);
        let settings = rows[0]?.settings ?? {};
        if (typeof settings === 'string') {
            try {
                settings = JSON.parse(settings);
            } catch {
                settings = {};
            }
        }
        const prefixSource = STOCK_BARCODE_PREFIX_SOURCES.has(settings?.stockBarcodePrefix)
            ? settings.stockBarcodePrefix
            : 'product_name';
        return {
            prefixSource,
            randomEnabled: normalizeStockBarcodeRandom(settings?.stockBarcodeRandomEnabled),
            digitCount: normalizeStockBarcodeDigitCount(settings?.stockBarcodeDigitCount),
        };
    } catch {
        return { prefixSource: 'product_name', randomEnabled: true, digitCount: 5 };
    }
}

async function loadStockBarcodePrefixSource(query, resellerUserId) {
    const s = await loadStockBarcodeSettings(query, resellerUserId);
    return s.prefixSource;
}

function resolveStockBarcodeBase(piece, prefixSource) {
    const mode = STOCK_BARCODE_PREFIX_SOURCES.has(prefixSource) ? prefixSource : 'product_name';
    let raw = '';
    if (mode === 'sku') {
        raw = piece?.sku || piece?.item_code || piece?.product_name || 'SKU';
    } else if (mode === 'style_code') {
        raw = piece?.style_code || piece?.sku || piece?.product_name || 'STYLE';
    } else {
        raw = piece?.product_name || piece?.item_code || piece?.sku || 'ITEM';
    }
    return normalizeItemCodeBase(null, raw);
}

function randomDigitSuffix(digits) {
    const d = Math.min(12, Math.max(4, digits || 5));
    let out = '';
    for (let i = 0; i < d; i++) out += String(Math.floor(Math.random() * 10));
    return out;
}

function padSeq(n, digits) {
    const d = Math.min(12, Math.max(4, digits || 5));
    return String(n).padStart(d, '0').slice(-d);
}

async function loadExistingBarcodeSet(query, resellerUserId) {
    const rows = await query(
        `SELECT barcode FROM reseller_erp_stock_pieces WHERE reseller_user_id = $1`,
        [resellerUserId],
    );
    return new Set(rows.map((r) => String(r.barcode || '').trim()).filter(Boolean));
}

function maxSeqFromBarcodes(barcodes, { prefixSource, base, digitCount }) {
    let max = 0;
    const d = digitCount;
    if (prefixSource === 'none') {
        const re = new RegExp(`^\\d{${d}}$`);
        for (const bc of barcodes) {
            if (!re.test(bc)) continue;
            const n = parseInt(bc, 10);
            if (Number.isFinite(n)) max = Math.max(max, n);
        }
        return max;
    }
    const esc = base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`^${esc}-(\\d+)$`, 'i');
    for (const bc of barcodes) {
        const m = re.exec(bc);
        if (!m) continue;
        const n = parseInt(m[1], 10);
        if (Number.isFinite(n)) max = Math.max(max, n);
    }
    return max;
}

async function registerBarcodeAliases(query, resellerUserId, pieceId, aliases) {
    const list = [...new Set((aliases || []).map((a) => String(a || '').trim()).filter(Boolean))];
    for (const alias of list) {
        const a = alias.slice(0, 128);
        await query(
            `INSERT INTO reseller_erp_stock_barcode_aliases (reseller_user_id, piece_id, alias)
             SELECT $1, $2, $3
             WHERE NOT EXISTS (
               SELECT 1 FROM reseller_erp_stock_barcode_aliases
               WHERE reseller_user_id = $1 AND lower(trim(alias)) = lower(trim($3))
             )`,
            [resellerUserId, pieceId, a],
        ).catch(() => {});
    }
}

function normalizeScanBarcode(raw) {
    return String(raw || '')
        .trim()
        .replace(/[\u2010-\u2015\u2212\u00ad]/g, '-')
        .slice(0, 128);
}

async function findPieceIdByBarcodeAlias(query, resellerUserId, scanned) {
    const code = normalizeScanBarcode(scanned);
    if (!code) return null;
    try {
        const rows = await query(
            `SELECT piece_id FROM reseller_erp_stock_barcode_aliases
             WHERE reseller_user_id = $1 AND lower(trim(alias)) = lower(trim($2))
             LIMIT 1`,
            [resellerUserId, code],
        );
        return rows[0]?.piece_id ?? null;
    } catch {
        return null;
    }
}

/**
 * Resolve scan/paste (internal barcode, vendor Excel code, or alias) to a stock row.
 */
async function findStockPieceRowByScanCode(query, resellerUserId, scanned) {
    const trimmed = normalizeScanBarcode(scanned);
    if (!trimmed) return null;

    let rows = await query(
        `SELECT * FROM reseller_erp_stock_pieces
         WHERE reseller_user_id = $1 AND lower(trim(barcode)) = lower(trim($2))
         ORDER BY CASE WHEN status = 'in_stock' THEN 0 ELSE 1 END, updated_at DESC
         LIMIT 1`,
        [resellerUserId, trimmed],
    );
    if (rows.length) return rows[0];

    const pieceId = await findPieceIdByBarcodeAlias(query, resellerUserId, trimmed);
    if (pieceId) {
        rows = await query(`SELECT * FROM reseller_erp_stock_pieces WHERE id = $1 AND reseller_user_id = $2`, [
            pieceId,
            resellerUserId,
        ]);
        if (rows.length) return rows[0];
    }

    rows = await query(
        `SELECT * FROM reseller_erp_stock_pieces
         WHERE reseller_user_id = $1
           AND (
             lower(trim(COALESCE(payload_json->>'excel_barcode', ''))) = lower(trim($2))
             OR EXISTS (
               SELECT 1
               FROM jsonb_array_elements_text(
                 CASE
                   WHEN jsonb_typeof(payload_json->'barcode_aliases') = 'array'
                   THEN payload_json->'barcode_aliases'
                   ELSE '[]'::jsonb
                 END
               ) AS alias_txt(val)
               WHERE lower(trim(alias_txt.val)) = lower(trim($2))
             )
           )
         ORDER BY CASE WHEN status = 'in_stock' THEN 0 ELSE 1 END, updated_at DESC
         LIMIT 1`,
        [resellerUserId, trimmed],
    );
    if (rows.length) {
        let payload = rows[0].payload_json;
        if (typeof payload === 'string') {
            try {
                payload = JSON.parse(payload);
            } catch {
                payload = {};
            }
        }
        const healAliases = pendingAliasesFromPiece({
            payload_json: payload && typeof payload === 'object' ? payload : {},
            barcode: rows[0].barcode,
        });
        if (healAliases.length) {
            await registerBarcodeAliases(query, resellerUserId, rows[0].id, healAliases).catch(() => {});
        }
        return rows[0];
    }
    return null;
}

async function resolveScanBarcodesForStockLookup(query, resellerUserId, barcodes) {
    const out = new Set();
    for (const bc of barcodes || []) {
        const n = normalizeScanBarcode(bc);
        if (!n) continue;
        out.add(n.toLowerCase());
        const row = await findStockPieceRowByScanCode(query, resellerUserId, n);
        if (row?.barcode) out.add(String(row.barcode).trim().toLowerCase());
    }
    return [...out];
}

function pendingAliasesFromPiece(p) {
    if (Array.isArray(p._pendingBarcodeAliases) && p._pendingBarcodeAliases.length) {
        return p._pendingBarcodeAliases;
    }
    const pj = p.payload_json && typeof p.payload_json === 'object' ? p.payload_json : {};
    const fromPayload = [];
    if (pj.excel_barcode) fromPayload.push(String(pj.excel_barcode).trim());
    if (Array.isArray(pj.barcode_aliases)) {
        for (const a of pj.barcode_aliases) {
            const s = String(a || '').trim();
            if (s) fromPayload.push(s);
        }
    }
    return [...new Set(fromPayload.filter(Boolean))];
}

/**
 * Assign in_stock barcode: keep Excel/vendor codes as uploaded; empty → next system barcode.
 */
async function assignIncomingStockBarcode(p, barcodeSettings, usedInBatch, query, resellerUserId, runningTagSet) {
    const raw = p.barcode ? String(p.barcode).trim() : '';
    if (!raw) {
        p.barcode = await generateUniqueStockBarcode(
            query,
            resellerUserId,
            p,
            usedInBatch,
            barcodeSettings,
        );
        markPieceSystemBarcode(p);
        usedInBatch.add(String(p.barcode).trim());
        p._pendingBarcodeAliases = [];
        return;
    }
    if (runningTagSet.has(raw.toLowerCase())) {
        p.payload_json = {
            ...(p.payload_json && typeof p.payload_json === 'object' ? p.payload_json : {}),
            running_tag_barcode: raw,
        };
        p.barcode = runningTagIntakeBarcode(raw, p.avg_weight);
        usedInBatch.add(p.barcode);
        p._pendingBarcodeAliases = [];
        return;
    }
    p._pendingBarcodeAliases = [];
}

async function generateUniqueStockBarcode(query, resellerUserId, piece, usedInBatch, barcodeSettings) {
    const settings =
        typeof barcodeSettings === 'string'
            ? { prefixSource: barcodeSettings, randomEnabled: true, digitCount: 5 }
            : barcodeSettings || { prefixSource: 'product_name', randomEnabled: true, digitCount: 5 };
    const { prefixSource, randomEnabled, digitCount } = settings;
    const base = prefixSource === 'none' ? null : resolveStockBarcodeBase(piece, prefixSource);
    const dbSet = await loadExistingBarcodeSet(query, resellerUserId);
    const taken = (bc) => usedInBatch.has(bc) || dbSet.has(bc);

    if (randomEnabled) {
        for (let attempt = 0; attempt < 150; attempt++) {
            const suffix = randomDigitSuffix(prefixSource === 'none' ? digitCount : 5);
            const bc = prefixSource === 'none' ? suffix : `${base}-${suffix}`;
            if (taken(bc)) continue;
            usedInBatch.add(bc);
            return bc;
        }
        throw new Error(`Could not generate unique random barcode`);
    }

    const allKnown = [...dbSet, ...usedInBatch];
    let seq = maxSeqFromBarcodes(allKnown, { prefixSource, base, digitCount }) + 1;
    for (let attempt = 0; attempt < 5000; attempt++) {
        const suffix = padSeq(seq, prefixSource === 'none' ? digitCount : 5);
        const bc = prefixSource === 'none' ? suffix : `${base}-${suffix}`;
        if (!taken(bc)) {
            usedInBatch.add(bc);
            return bc;
        }
        seq += 1;
    }
    throw new Error(`Could not generate unique sequential barcode for ${base || 'digits'}`);
}

function parseMetalSlabFraction(raw) {
    if (raw == null || raw === '') return null;
    const n = Number(raw);
    if (!Number.isFinite(n)) return null;
    if (n > 1) return Math.min(1, Math.max(0, n / 100));
    if (n > 0 && n <= 1) return n;
    return null;
}

function applyNetWeightToPiece(p) {
    if (!p || p.avg_weight != null) return p;
    const gross = p.gross_weight;
    if (gross == null || !Number.isFinite(Number(gross))) return p;
    const stone = Number(p.stone_wt) || 0;
    const bag = Number(p.bag_wt) || 0;
    const net = Number(gross) - bag - stone;
    if (Number.isFinite(net) && net >= 0) {
        p.avg_weight = Math.round(net * 1000) / 1000;
    }
    return p;
}

/** Match catalogue photos by barcode, then metal → SKU → style → item code (design_group). */
async function lookupCatalogImageUrl(query, keys) {
    const barcode = trimCatalogKey(keys?.barcode, 128);
    const sku = trimCatalogKey(keys?.sku, 128);
    const styleCode = trimCatalogKey(keys?.style_code, 128);
    const itemCode = trimCatalogKey(keys?.item_code, 128);
    const metalType = trimCatalogKey(keys?.metal_type, 64);
    const productName = trimCatalogKey(keys?.product_name, 256);
    if (!barcode && !sku && !styleCode && !itemCode && !productName) return null;

    const rows = await query(
        `SELECT wp.image_url FROM web_products wp
         JOIN web_subcategories ws ON ws.id = wp.subcategory_id
         JOIN web_categories wc ON wc.id = ws.category_id
         WHERE (wp.is_active IS NULL OR wp.is_active = true)
           AND wp.image_url IS NOT NULL AND TRIM(wp.image_url) <> ''
           AND (
             ($1::text IS NOT NULL AND LOWER(TRIM(COALESCE(wp.barcode, ''))) = LOWER($1))
             OR ($1::text IS NOT NULL AND LOWER(TRIM(COALESCE(wp.sku, ''))) = LOWER($1))
             OR (
               $4::text IS NOT NULL
               AND LOWER(TRIM(COALESCE(wp.design_group, ''))) = LOWER($4)
               AND ($2::text IS NULL OR LOWER(TRIM(COALESCE(wp.sku, ''))) = LOWER($2)
                 OR LOWER(TRIM(COALESCE(ws.slug, ''))) = LOWER($2)
                 OR LOWER(TRIM(COALESCE(ws.name, ''))) = LOWER($2))
               AND ($3::text IS NULL OR LOWER(TRIM(COALESCE(ws.name, ''))) = LOWER($3)
                 OR LOWER(TRIM(COALESCE(ws.slug, ''))) = LOWER($3))
               AND ($5::text IS NULL OR LOWER(TRIM(COALESCE(wp.metal_type, wc.name, ''))) LIKE LOWER($5) || '%'
                 OR LOWER(TRIM(COALESCE(wc.slug, ''))) LIKE '%' || LOWER($5) || '%'
                 OR LOWER(TRIM(COALESCE(wc.name, ''))) LIKE '%' || LOWER($5) || '%')
             )
             OR ($4::text IS NOT NULL AND LOWER(TRIM(COALESCE(wp.design_group, ''))) = LOWER($4))
             OR (
               $2::text IS NOT NULL
               AND LOWER(TRIM(COALESCE(wp.sku, ''))) = LOWER($2)
               AND ($5::text IS NULL OR LOWER(TRIM(COALESCE(wp.metal_type, wc.name, ''))) LIKE LOWER($5) || '%'
                 OR LOWER(TRIM(COALESCE(wc.slug, ''))) LIKE '%' || LOWER($5) || '%')
             )
             OR (
               $2::text IS NOT NULL AND $3::text IS NOT NULL
               AND LOWER(TRIM(COALESCE(wp.sku, ''))) = LOWER($2)
               AND (
                 LOWER(TRIM(COALESCE(ws.name, ''))) = LOWER($3)
                 OR LOWER(TRIM(COALESCE(ws.slug, ''))) = LOWER(REPLACE($3, ' ', '-'))
                 OR LOWER(TRIM(COALESCE(ws.name, ''))) LIKE '%' || LOWER($3) || '%'
               )
               AND ($5::text IS NULL OR LOWER(TRIM(COALESCE(wp.metal_type, wc.name, ''))) LIKE LOWER($5) || '%'
                 OR LOWER(TRIM(COALESCE(wc.slug, ''))) LIKE '%' || LOWER($5) || '%')
             )
             OR (
               $6::text IS NOT NULL
               AND LOWER(TRIM(COALESCE(wp.name, ''))) = LOWER($6)
             )
           )
         ORDER BY
           CASE
             WHEN $1::text IS NOT NULL AND LOWER(TRIM(COALESCE(wp.barcode, ''))) = LOWER($1) THEN 0
             WHEN $1::text IS NOT NULL AND LOWER(TRIM(COALESCE(wp.sku, ''))) = LOWER($1) THEN 1
             WHEN $4::text IS NOT NULL AND $2::text IS NOT NULL AND $3::text IS NOT NULL THEN 2
             WHEN $2::text IS NOT NULL AND $3::text IS NOT NULL THEN 3
             WHEN $4::text IS NOT NULL AND $2::text IS NOT NULL THEN 4
             WHEN $4::text IS NOT NULL THEN 5
             WHEN $2::text IS NOT NULL THEN 6
             WHEN $6::text IS NOT NULL THEN 7
             ELSE 8
           END,
           wp.updated_at DESC NULLS LAST
         LIMIT 1`,
        [barcode, sku, styleCode, itemCode, metalType, productName],
    );
    return rows[0]?.image_url || null;
}

function parseExcelRowToPiece(row) {
    const barcode = pickRowVal(row, EXCEL_ALIASES.barcode);
    const productName = pickRowVal(row, EXCEL_ALIASES.product_name);
    const itemCode = pickRowVal(row, EXCEL_ALIASES.item_code);
    const num = (keys) => {
        const v = pickRowVal(row, keys);
        if (v == null || v === '') return null;
        const n = Number(v);
        return Number.isFinite(n) ? n : null;
    };
    const skuRaw = pickRowVal(row, EXCEL_ALIASES.sku);
    const skuStr = skuRaw ? String(skuRaw).trim().slice(0, 128) : '';
    const avgFromExcel = num(EXCEL_ALIASES.avg_weight);
    const hasSkuWeight = !!skuStr && avgFromExcel != null && avgFromExcel > 0;
    if (!barcode && !productName && !itemCode && !hasSkuWeight) return null;

    return {
        barcode: normalizeStockBarcodeFromExcel(barcode),
        sku: skuStr || null,
        style_code: pickRowVal(row, EXCEL_ALIASES.style_code)
            ? String(pickRowVal(row, EXCEL_ALIASES.style_code)).trim().slice(0, 128)
            : null,
        product_name: productName ? String(productName).trim().slice(0, 255) : null,
        size: pickRowVal(row, EXCEL_ALIASES.size) ? String(pickRowVal(row, EXCEL_ALIASES.size)).trim().slice(0, 64) : null,
        avg_weight: num(EXCEL_ALIASES.avg_weight),
        purity: num(EXCEL_ALIASES.purity),
        wastage_pct: num(EXCEL_ALIASES.wastage_pct),
        mc_rate: num(EXCEL_ALIASES.mc_rate),
        mc_type: pickRowVal(row, EXCEL_ALIASES.mc_type)
            ? String(pickRowVal(row, EXCEL_ALIASES.mc_type)).trim().slice(0, 32)
            : null,
        pcs: num(EXCEL_ALIASES.pcs) ?? 1,
        box_charges: num(EXCEL_ALIASES.box_charges) ?? 0,
        stone_charges: num(EXCEL_ALIASES.stone_charges) ?? 0,
        stone_wt: num(EXCEL_ALIASES.stone_wt),
        metal_type: pickRowVal(row, EXCEL_ALIASES.metal_type)
            ? String(pickRowVal(row, EXCEL_ALIASES.metal_type)).trim().toUpperCase().slice(0, 64)
            : null,
        item_code: itemCode ? String(itemCode).trim().slice(0, 128) : null,
        image_url: pickRowVal(row, EXCEL_ALIASES.image_url)
            ? String(pickRowVal(row, EXCEL_ALIASES.image_url)).trim().slice(0, 2000)
            : null,
        attr_color: pickRowVal(row, EXCEL_ALIASES.attr_color)
            ? String(pickRowVal(row, EXCEL_ALIASES.attr_color)).trim().slice(0, 128)
            : null,
        attr_stone: pickRowVal(row, EXCEL_ALIASES.attr_stone)
            ? String(pickRowVal(row, EXCEL_ALIASES.attr_stone)).trim().slice(0, 128)
            : null,
        fixed_price: num(EXCEL_ALIASES.fixed_price),
        gross_weight: num(EXCEL_ALIASES.gross_weight),
        bags: pickRowVal(row, EXCEL_ALIASES.bags)
            ? String(pickRowVal(row, EXCEL_ALIASES.bags)).trim().slice(0, 200)
            : null,
        bag_wt: num(EXCEL_ALIASES.bag_wt),
        chain_wt_only: num(EXCEL_ALIASES.chain_wt_only),
        pendant_wt_only: num(EXCEL_ALIASES.pendant_wt_only),
        earring_wt_only: num(EXCEL_ALIASES.earring_wt_only),
        mc_rate_slab_r: num(EXCEL_ALIASES.mc_rate_slab_r),
        mc_rate_slab_r1: num(EXCEL_ALIASES.mc_rate_slab_r1),
        mc_rate_slab_w: num(EXCEL_ALIASES.mc_rate_slab_w),
        mc_rate_slab_f: num(EXCEL_ALIASES.mc_rate_slab_f),
        metal_slab_r_pct: parseMetalSlabFraction(pickRowVal(row, EXCEL_ALIASES.metal_slab_r_pct)),
        metal_slab_r1_pct: parseMetalSlabFraction(pickRowVal(row, EXCEL_ALIASES.metal_slab_r1_pct)),
        metal_slab_w_pct: parseMetalSlabFraction(pickRowVal(row, EXCEL_ALIASES.metal_slab_w_pct)),
        metal_slab_f_pct: parseMetalSlabFraction(pickRowVal(row, EXCEL_ALIASES.metal_slab_f_pct)),
        rfid_tag: (() => {
            const raw = pickRowVal(row, EXCEL_ALIASES.rfid_tag);
            return raw ? poshRfid.normalizeRfidTag(raw) : null;
        })(),
        mrp_cost: num(EXCEL_ALIASES.mrp_cost),
        metal_cost_pct: num(EXCEL_ALIASES.metal_cost_pct),
        mc_cost: num(EXCEL_ALIASES.mc_cost),
        wastage_cost_pct: num(EXCEL_ALIASES.wastage_cost_pct),
        payload_json: stripCostKeysFromPayload(row),
    };
}

function mapPiece(row) {
    if (!row) return row;
    let payload = row.payload_json;
    if (typeof payload === 'string') {
        try {
            payload = JSON.parse(payload);
        } catch {
            payload = {};
        }
    }
    const comp = componentWeightsFromPayload(payload);
    const runningTagBarcode =
        payload && typeof payload === 'object' && payload.running_tag_barcode
            ? String(payload.running_tag_barcode).trim()
            : null;
    const displayBarcode = runningTagBarcode || row.barcode;
    return {
        id: row.id,
        batch_id: row.batch_id,
        import_batch_id: row.import_batch_id || null,
        barcode: displayBarcode,
        stock_barcode: row.barcode,
        running_tag_barcode: runningTagBarcode,
        sku: row.sku,
        style_code: row.style_code,
        product_name: row.product_name,
        size: row.size,
        avg_weight: row.avg_weight != null ? Number(row.avg_weight) : null,
        purity: row.purity != null ? Number(row.purity) : null,
        wastage_pct: row.wastage_pct != null ? Number(row.wastage_pct) : null,
        mc_rate: row.mc_rate != null ? Number(row.mc_rate) : null,
        mc_type: row.mc_type,
        pcs: row.pcs != null ? Number(row.pcs) : 1,
        box_charges: row.box_charges != null ? Number(row.box_charges) : 0,
        stone_charges: row.stone_charges != null ? Number(row.stone_charges) : 0,
        stone_wt: row.stone_wt != null ? Number(row.stone_wt) : null,
        metal_type: row.metal_type,
        item_code: row.item_code,
        image_url: row.image_url,
        attr_color: row.attr_color,
        attr_stone: row.attr_stone,
        fixed_price: row.fixed_price != null ? Number(row.fixed_price) : null,
        gross_weight: row.gross_weight != null ? Number(row.gross_weight) : null,
        chain_wt_only:
            row.chain_wt_only != null
                ? Number(row.chain_wt_only)
                : comp.chain_wt_only,
        pendant_wt_only:
            row.pendant_wt_only != null
                ? Number(row.pendant_wt_only)
                : comp.pendant_wt_only,
        earring_wt_only:
            row.earring_wt_only != null
                ? Number(row.earring_wt_only)
                : comp.earring_wt_only,
        bags: row.bags,
        bag_wt: row.bag_wt != null ? Number(row.bag_wt) : null,
        mc_rate_slab_r: row.mc_rate_slab_r != null ? Number(row.mc_rate_slab_r) : null,
        mc_rate_slab_r1: row.mc_rate_slab_r1 != null ? Number(row.mc_rate_slab_r1) : null,
        mc_rate_slab_w: row.mc_rate_slab_w != null ? Number(row.mc_rate_slab_w) : null,
        mc_rate_slab_f: row.mc_rate_slab_f != null ? Number(row.mc_rate_slab_f) : null,
        metal_slab_r_pct: row.metal_slab_r_pct != null ? Number(row.metal_slab_r_pct) : null,
        metal_slab_r1_pct: row.metal_slab_r1_pct != null ? Number(row.metal_slab_r1_pct) : null,
        metal_slab_w_pct: row.metal_slab_w_pct != null ? Number(row.metal_slab_w_pct) : null,
        metal_slab_f_pct: row.metal_slab_f_pct != null ? Number(row.metal_slab_f_pct) : null,
        floor_id: row.floor_id || null,
        box_id: row.box_id || null,
        floor_name: row.floor_name || null,
        floor_code: row.floor_code || null,
        box_code: row.box_code || null,
        box_label: row.box_label || null,
        box_name: row.box_name || row.box_label || row.box_code || null,
        rfid_tag: row.rfid_tag ? String(row.rfid_tag).trim() : null,
        status: row.status,
        sold_bill_id: row.sold_bill_id,
        created_at: row.created_at,
        updated_at: row.updated_at,
    };
}

async function enrichPiecesWithLocation(query, resellerUserId, pieces) {
    const ids = (pieces || []).map((p) => p.id).filter(Boolean);
    if (!ids.length) return pieces || [];
    const locs = await query(
        `SELECT p.id,
                f.name AS floor_name,
                f.code AS floor_code,
                b.code AS box_code,
                b.label AS box_label
         FROM reseller_erp_stock_pieces p
         LEFT JOIN reseller_erp_floors f ON f.id = p.floor_id
         LEFT JOIN reseller_erp_boxes b ON b.id = p.box_id
         WHERE p.reseller_user_id = $1 AND p.id = ANY($2::int[])`,
        [resellerUserId, ids],
    );
    const byId = new Map(locs.map((r) => [r.id, r]));
    return pieces.map((p) => {
        const loc = byId.get(p.id) || {};
        const boxLabel = loc.box_label || loc.box_code || '';
        return {
            ...p,
            floor_name: loc.floor_name || p.floor_name || null,
            floor_code: loc.floor_code || p.floor_code || null,
            box_code: loc.box_code || p.box_code || null,
            box_label: boxLabel || p.box_label || null,
            box_name: boxLabel || p.box_name || null,
        };
    });
}

async function ensureStockPiecesSchema(pool) {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS reseller_erp_stock_batches (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            reseller_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            batch_label VARCHAR(255) NOT NULL,
            row_count INTEGER NOT NULL DEFAULT 0,
            created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_reseller_erp_stock_batches_reseller
            ON reseller_erp_stock_batches (reseller_user_id, created_at DESC);

        CREATE TABLE IF NOT EXISTS reseller_erp_stock_pieces (
            id SERIAL PRIMARY KEY,
            reseller_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            batch_id UUID REFERENCES reseller_erp_stock_batches(id) ON DELETE SET NULL,
            barcode VARCHAR(128) NOT NULL,
            sku VARCHAR(128),
            style_code VARCHAR(128),
            product_name VARCHAR(255),
            size VARCHAR(64),
            avg_weight NUMERIC(12, 3),
            purity NUMERIC(8, 2),
            wastage_pct NUMERIC(8, 2),
            mc_rate NUMERIC(12, 2),
            mc_type VARCHAR(32),
            pcs INTEGER NOT NULL DEFAULT 1,
            box_charges NUMERIC(12, 2) DEFAULT 0,
            stone_charges NUMERIC(12, 2) DEFAULT 0,
            metal_type VARCHAR(64),
            item_code VARCHAR(128),
            image_url TEXT,
            attr_color VARCHAR(128),
            attr_stone VARCHAR(128),
            fixed_price NUMERIC(14, 2),
            status VARCHAR(32) NOT NULL DEFAULT 'in_stock',
            sold_bill_id INTEGER,
            payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
            created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_reseller_erp_stock_pieces_barcode
            ON reseller_erp_stock_pieces (reseller_user_id, barcode);
        CREATE INDEX IF NOT EXISTS idx_reseller_erp_stock_pieces_item_code
            ON reseller_erp_stock_pieces (reseller_user_id, item_code, status);
    `);
    await pool.query(`
        ALTER TABLE reseller_erp_stock_pieces ADD COLUMN IF NOT EXISTS gross_weight NUMERIC(12, 3);
        ALTER TABLE reseller_erp_stock_pieces ADD COLUMN IF NOT EXISTS bags TEXT;
        ALTER TABLE reseller_erp_stock_pieces ADD COLUMN IF NOT EXISTS bag_wt NUMERIC(12, 3);
        ALTER TABLE reseller_erp_stock_pieces ADD COLUMN IF NOT EXISTS split_from_barcode VARCHAR(128);
        ALTER TABLE reseller_erp_stock_pieces ADD COLUMN IF NOT EXISTS merged_into_barcode VARCHAR(128);
        ALTER TABLE reseller_erp_stock_pieces ADD COLUMN IF NOT EXISTS stone_wt NUMERIC(12, 3);
        ALTER TABLE reseller_erp_stock_pieces ADD COLUMN IF NOT EXISTS rfid_tag VARCHAR(64);
        ALTER TABLE reseller_erp_stock_pieces ADD COLUMN IF NOT EXISTS mc_rate_slab_r NUMERIC(12, 2);
        ALTER TABLE reseller_erp_stock_pieces ADD COLUMN IF NOT EXISTS mc_rate_slab_r1 NUMERIC(12, 2);
        ALTER TABLE reseller_erp_stock_pieces ADD COLUMN IF NOT EXISTS mc_rate_slab_w NUMERIC(12, 2);
        ALTER TABLE reseller_erp_stock_pieces ADD COLUMN IF NOT EXISTS mc_rate_slab_f NUMERIC(12, 2);
        ALTER TABLE reseller_erp_stock_pieces ADD COLUMN IF NOT EXISTS metal_slab_r_pct NUMERIC(8, 4);
        ALTER TABLE reseller_erp_stock_pieces ADD COLUMN IF NOT EXISTS metal_slab_r1_pct NUMERIC(8, 4);
        ALTER TABLE reseller_erp_stock_pieces ADD COLUMN IF NOT EXISTS metal_slab_w_pct NUMERIC(8, 4);
        ALTER TABLE reseller_erp_stock_pieces ADD COLUMN IF NOT EXISTS metal_slab_f_pct NUMERIC(8, 4);
        ALTER TABLE reseller_erp_stock_pieces ADD COLUMN IF NOT EXISTS floor_id UUID;
        ALTER TABLE reseller_erp_stock_pieces ADD COLUMN IF NOT EXISTS box_id UUID;
        ALTER TABLE reseller_erp_stock_pieces ADD COLUMN IF NOT EXISTS chain_wt_only NUMERIC(12, 3);
        ALTER TABLE reseller_erp_stock_pieces ADD COLUMN IF NOT EXISTS pendant_wt_only NUMERIC(12, 3);
        ALTER TABLE reseller_erp_stock_pieces ADD COLUMN IF NOT EXISTS earring_wt_only NUMERIC(12, 3);
    `);
    await pool.query(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_reseller_erp_stock_pieces_rfid_active
            ON reseller_erp_stock_pieces (reseller_user_id, lower(rfid_tag))
            WHERE rfid_tag IS NOT NULL AND status = 'in_stock';

        CREATE TABLE IF NOT EXISTS reseller_erp_stock_import_batches (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            stock_batch_id UUID NOT NULL REFERENCES reseller_erp_stock_batches(id) ON DELETE CASCADE,
            reseller_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            source_filename VARCHAR(512) NOT NULL DEFAULT 'Excel import',
            piece_count INTEGER NOT NULL DEFAULT 0,
            created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_reseller_erp_stock_import_batches_batch
            ON reseller_erp_stock_import_batches (stock_batch_id, created_at DESC);
        ALTER TABLE reseller_erp_stock_pieces
            ADD COLUMN IF NOT EXISTS import_batch_id UUID REFERENCES reseller_erp_stock_import_batches(id) ON DELETE SET NULL;

        CREATE TABLE IF NOT EXISTS reseller_erp_stock_barcode_aliases (
            id SERIAL PRIMARY KEY,
            reseller_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            piece_id INTEGER NOT NULL REFERENCES reseller_erp_stock_pieces(id) ON DELETE CASCADE,
            alias VARCHAR(128) NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_reseller_erp_stock_barcode_aliases_uq
            ON reseller_erp_stock_barcode_aliases (reseller_user_id, lower(trim(alias)));
        CREATE INDEX IF NOT EXISTS idx_reseller_erp_stock_barcode_aliases_piece
            ON reseller_erp_stock_barcode_aliases (piece_id);
    `);
    await pool.query(`
        INSERT INTO reseller_erp_stock_barcode_aliases (reseller_user_id, piece_id, alias)
        SELECT p.reseller_user_id, p.id, left(trim(p.payload_json->>'excel_barcode'), 128)
        FROM reseller_erp_stock_pieces p
        WHERE coalesce(trim(p.payload_json->>'excel_barcode'), '') <> ''
          AND NOT EXISTS (
            SELECT 1 FROM reseller_erp_stock_barcode_aliases a
            WHERE a.reseller_user_id = p.reseller_user_id
              AND lower(trim(a.alias)) = lower(trim(p.payload_json->>'excel_barcode'))
          )
    `).catch(() => {});
    await pool.query(`
        UPDATE reseller_erp_stock_pieces
        SET status = 'in_stock', sold_bill_id = NULL, updated_at = NOW()
        WHERE status = 'lane'
    `).catch(() => {});
    await pool.query(`
        ALTER TABLE reseller_erp_stock_pieces
            DROP CONSTRAINT IF EXISTS reseller_erp_stock_pieces_status_chk;
        ALTER TABLE reseller_erp_stock_pieces
            ADD CONSTRAINT reseller_erp_stock_pieces_status_chk
            CHECK (status IN ('in_stock', 'sold', 'reserved', 'cancelled', 'lane', 'shadow_sold'));
    `).catch(() => {});
    await pool.query(`
        ALTER TABLE reseller_erp_stock_pieces
            ADD COLUMN IF NOT EXISTS shadow_bill_id INTEGER;
    `).catch(() => {});
}

async function syncStockAlertCounts(query, resellerUserId, itemCode) {
    if (!itemCode) return;
    const counts = await query(
        `SELECT COUNT(*)::int AS n FROM reseller_erp_stock_pieces
         WHERE reseller_user_id = $1 AND item_code = $2 AND status = 'in_stock'`,
        [resellerUserId, itemCode],
    );
    const qty = counts[0]?.n ?? 0;
    const existing = await query(
        `SELECT id FROM reseller_erp_stock_alerts
         WHERE reseller_user_id = $1 AND (product_barcode = $2 OR product_name = $2)
         LIMIT 1`,
        [resellerUserId, itemCode],
    );
    if (existing.length) {
        await query(
            `UPDATE reseller_erp_stock_alerts SET current_qty = $1, product_name = $2, updated_at = NOW()
             WHERE id = $3`,
            [qty, itemCode, existing[0].id],
        );
    } else {
        await query(
            `INSERT INTO reseller_erp_stock_alerts (
                reseller_user_id, product_barcode, product_name, current_qty, reorder_level, updated_at
             ) VALUES ($1, $2, $3, $4, 0, NOW())`,
            [resellerUserId, itemCode, itemCode, qty],
        );
    }
}

async function unlinkRfidRows(query, resellerUserId, rows) {
    for (const row of rows || []) {
        const tag = row?.rfid_tag ? String(row.rfid_tag).trim() : '';
        if (!tag) continue;
        try {
            await poshRfid.syncPieceUnlinked(query, resellerUserId, tag, row.barcode);
        } catch (e) {
            console.error('posh rfid unlink:', e.message);
        }
    }
}

function lineBillQty(line) {
    const q = Number(line && line.qty);
    return Number.isFinite(q) && q > 0 ? Math.floor(q) : 1;
}

/** Fixed MRP / gift rows: one barcode, pcs > 0, no weight-based billing. */
function isQtyTrackedFixedPricePiece(piece) {
    if (!piece) return false;
    const fp = Number(piece.fixed_price);
    if (!Number.isFinite(fp) || fp <= 0) return false;
    const wt = Number(piece.avg_weight ?? piece.gross_weight ?? 0);
    if (Number.isFinite(wt) && wt > 0) return false;
    const mt = String(piece.metal_type || '').toLowerCase();
    return (
        mt.startsWith('gift') ||
        mt.includes('gifting') ||
        mt === 'gift items' ||
        mt === 'gift item'
    );
}

async function fetchStockPieceRowForLine(query, resellerUserId, line, inStockOnly = false) {
    const pieceId = lineStockPieceId(line);
    if (pieceId) {
        const rows = await query(
            `SELECT * FROM reseller_erp_stock_pieces
             WHERE reseller_user_id = $1 AND id = $2
             ${inStockOnly ? "AND status = 'in_stock'" : ''}
             LIMIT 1`,
            [resellerUserId, pieceId],
        );
        if (rows[0]) return rows[0];
    }
    const barcode = lineStockBarcode(line);
    if (!barcode) return null;
    const rows = await query(
        `SELECT * FROM reseller_erp_stock_pieces
         WHERE reseller_user_id = $1 AND lower(trim(barcode)) = lower($2)
         ${inStockOnly ? "AND status = 'in_stock'" : ''}
         ORDER BY id DESC
         LIMIT 1`,
        [resellerUserId, barcode],
    );
    return rows[0] || null;
}

async function decrementQtyTrackedPiece(query, resellerUserId, pieceId, qty, billId, shadowMode) {
    const q = Math.max(1, Math.floor(Number(qty) || 1));
    const soldStatus = shadowMode ? 'shadow_sold' : 'sold';
    const rows = await query(
        `UPDATE reseller_erp_stock_pieces SET
            pcs = GREATEST(0, pcs - $1),
            status = CASE WHEN (pcs - $1) <= 0 THEN $5 ELSE 'in_stock' END,
            sold_bill_id = CASE
                WHEN (pcs - $1) <= 0 AND $5 = 'sold' THEN $2
                WHEN (pcs - $1) > 0 THEN NULL
                ELSE sold_bill_id
            END,
            shadow_bill_id = CASE
                WHEN (pcs - $1) <= 0 AND $5 = 'shadow_sold' THEN $2
                WHEN (pcs - $1) > 0 THEN NULL
                ELSE shadow_bill_id
            END,
            rfid_tag = CASE WHEN (pcs - $1) <= 0 THEN NULL ELSE rfid_tag END,
            updated_at = NOW()
         WHERE reseller_user_id = $3 AND id = $4 AND status = 'in_stock' AND pcs >= $1
         RETURNING id, barcode, item_code, pcs`,
        [q, billId, resellerUserId, pieceId, soldStatus],
    );
    return rows[0] || null;
}

async function incrementQtyTrackedPiece(query, resellerUserId, pieceId, qty) {
    const q = Math.max(1, Math.floor(Number(qty) || 1));
    const rows = await query(
        `UPDATE reseller_erp_stock_pieces SET
            pcs = pcs + $1,
            status = 'in_stock',
            sold_bill_id = NULL,
            shadow_bill_id = NULL,
            updated_at = NOW()
         WHERE reseller_user_id = $2 AND id = $3
         RETURNING id, item_code`,
        [q, resellerUserId, pieceId],
    );
    return rows[0] || null;
}

async function assertStockAvailableForBillLines(query, resellerUserId, lines) {
    for (const line of lines || []) {
        const piece = await fetchStockPieceRowForLine(query, resellerUserId, line, true);
        if (!piece || !isQtyTrackedFixedPricePiece(piece)) continue;
        const need = lineBillQty(line);
        const have = Number(piece.pcs) || 0;
        if (have < need) {
            const bc = String(piece.barcode || lineStockBarcode(line) || '').trim();
            throw new Error(
                have > 0
                    ? `Only ${have} pc(s) left in stock for ${bc} (bill needs ${need}).`
                    : `Out of stock for ${bc}.`,
            );
        }
    }
}

async function markFullBarcodesSold(query, resellerUserId, barcodes, billId) {
    if (!barcodes.length) return;
    const linked = await query(
        `SELECT barcode, rfid_tag FROM reseller_erp_stock_pieces
         WHERE reseller_user_id = $1 AND barcode = ANY($2::text[])
           AND status = 'in_stock' AND rfid_tag IS NOT NULL`,
        [resellerUserId, barcodes],
    );
    await query(
        `UPDATE reseller_erp_stock_pieces SET
            status = 'sold', sold_bill_id = $1, rfid_tag = NULL, updated_at = NOW()
         WHERE reseller_user_id = $2 AND barcode = ANY($3::text[]) AND status = 'in_stock'`,
        [billId, resellerUserId, barcodes],
    );
    await unlinkRfidRows(query, resellerUserId, linked);
    const itemCodes = await query(
        `SELECT DISTINCT item_code FROM reseller_erp_stock_pieces
         WHERE reseller_user_id = $1 AND barcode = ANY($2::text[]) AND item_code IS NOT NULL`,
        [resellerUserId, barcodes],
    );
    for (const row of itemCodes) {
        await syncStockAlertCounts(query, resellerUserId, row.item_code);
    }
}

async function markPiecesSold(query, resellerUserId, lines, billId) {
    const fullSoldBarcodes = [];
    const seenBarcode = new Set();
    const touchedItemCodes = new Set();
    let runningTagSet = new Set();
    try {
        runningTagSet = await loadRunningTagBarcodeSet(query, resellerUserId);
    } catch {
        runningTagSet = new Set();
    }

    for (const line of lines || []) {
        const piece = await fetchStockPieceRowForLine(query, resellerUserId, line, true);
        if (piece && isQtyTrackedFixedPricePiece(piece)) {
            const updated = await decrementQtyTrackedPiece(
                query,
                resellerUserId,
                piece.id,
                lineBillQty(line),
                billId,
                false,
            );
            if (!updated) {
                const bc = String(piece.barcode || '').trim();
                throw new Error(`Not enough pieces in stock for ${bc}.`);
            }
            if (updated.item_code) touchedItemCodes.add(updated.item_code);
            continue;
        }
        const bc = lineStockBarcode(line);
        if (!bc) continue;
        const key = bc.toLowerCase();
        if (seenBarcode.has(key)) continue;
        seenBarcode.add(key);
        if (runningTagSet.has(key)) {
            const marked = await markRunningTagIntakeOfficialSold(
                query,
                resellerUserId,
                bc,
                lineWeightGm(line),
                billId,
            );
            for (const row of marked) {
                if (row.item_code) touchedItemCodes.add(row.item_code);
            }
            continue;
        }
        fullSoldBarcodes.push(bc);
    }

    await markFullBarcodesSold(query, resellerUserId, fullSoldBarcodes, billId);
    for (const code of touchedItemCodes) {
        await syncStockAlertCounts(query, resellerUserId, code);
    }
}

function lineStockPieceId(line) {
    const id = Number(line && line.stock_piece_id);
    return Number.isFinite(id) && id > 0 ? id : null;
}

function lineStockBarcode(line) {
    for (const raw of [line && line.barcode, line && line.code, line && line.sku]) {
        const s = String(raw || '').trim();
        if (s) return s;
    }
    return '';
}

function lineWeightGm(line) {
    const og = Number(line && line.originalWeightGm);
    const wg = Number(line && (line.weightGm ?? line.net_weight ?? line.weight));
    if (Number.isFinite(og) && og > 0) return roundGm(og);
    if (Number.isFinite(wg) && wg > 0) return roundGm(wg);
    return 0;
}

const RUNNING_TAG_SALE_WEIGHT_EPS_GM = 0.05;

/**
 * S + Enter bills use the 9-digit running tag on the line; stock is stored as tag~weight.
 */
async function markRunningTagIntakeShadowSold(query, resellerUserId, tagBarcode, weightGm, shadowBillId) {
    const rt = String(tagBarcode || '').trim();
    if (!rt) return [];
    const wt = roundGm(weightGm);
    const intakeBc = wt > 0 ? runningTagIntakeBarcode(rt, wt) : null;
    /** Match intake row by exact tag~weight only — partial bills must not clear the whole PV lump. */
    const barcodes = [...new Set([intakeBc].filter(Boolean))];
    const shadowId = Number.isFinite(Number(shadowBillId)) && Number(shadowBillId) > 0 ? Number(shadowBillId) : null;
    const rows = await query(
        `UPDATE reseller_erp_stock_pieces SET
            status = 'shadow_sold',
            shadow_bill_id = $1,
            sold_bill_id = NULL,
            updated_at = NOW()
         WHERE reseller_user_id = $2
           AND status = 'in_stock'
           AND (
                barcode = ANY($3::text[])
                OR (
                    lower(trim(COALESCE(payload_json->>'running_tag_barcode', ''))) = lower($4)
                    AND ($5::numeric <= 0 OR ABS(COALESCE(avg_weight, 0) - $5::numeric) <= $6::numeric)
                )
           )
         RETURNING id, item_code`,
        [shadowId, resellerUserId, barcodes, rt, wt, RUNNING_TAG_SALE_WEIGHT_EPS_GM],
    );
    return rows;
}

async function markRunningTagIntakeOfficialSold(query, resellerUserId, tagBarcode, weightGm, soldBillId) {
    const rt = String(tagBarcode || '').trim();
    if (!rt) return [];
    const wt = roundGm(weightGm);
    const intakeBc = wt > 0 ? runningTagIntakeBarcode(rt, wt) : null;
    const barcodes = [...new Set([intakeBc].filter(Boolean))];
    const billId = Number.isFinite(Number(soldBillId)) && Number(soldBillId) > 0 ? Number(soldBillId) : null;
    const rows = await query(
        `UPDATE reseller_erp_stock_pieces SET
            status = 'sold',
            sold_bill_id = $1,
            shadow_bill_id = NULL,
            rfid_tag = NULL,
            updated_at = NOW()
         WHERE reseller_user_id = $2
           AND status = 'in_stock'
           AND (
                barcode = ANY($3::text[])
                OR (
                    lower(trim(COALESCE(payload_json->>'running_tag_barcode', ''))) = lower($4)
                    AND ($5::numeric <= 0 OR ABS(COALESCE(avg_weight, 0) - $5::numeric) <= $6::numeric)
                )
           )
         RETURNING id, item_code`,
        [billId, resellerUserId, barcodes, rt, wt, RUNNING_TAG_SALE_WEIGHT_EPS_GM],
    );
    return rows;
}

/** Backfill shadow_sold on running-tag intake rows when Jainav bill used the 9-digit tag barcode. */
async function healRunningTagIntakeShadowSold(query, resellerUserId) {
    let runningTagSet;
    try {
        runningTagSet = await loadRunningTagBarcodeSet(query, resellerUserId);
    } catch {
        return 0;
    }
    if (!runningTagSet.size) return 0;
    let bills = [];
    try {
        bills = await query(
            `SELECT id, bill_type, lines_json
             FROM reseller_erp_shadow_bills
             WHERE reseller_user_id = $1
               AND bill_type IN ('sale', 'sales_return')
               AND lower(COALESCE(status, '')) NOT IN ('cancelled', 'canceled', 'void')`,
            [resellerUserId],
        );
    } catch {
        return 0;
    }
    let touched = 0;
    for (const bill of bills) {
        let lines = bill.lines_json;
        if (typeof lines === 'string') {
            try {
                lines = JSON.parse(lines);
            } catch {
                lines = [];
            }
        }
        if (!Array.isArray(lines)) continue;
        const bt = String(bill.bill_type || 'sale').toLowerCase();
        for (const line of lines) {
            const bc = lineStockBarcode(line);
            if (!bc || !runningTagSet.has(bc.toLowerCase())) continue;
            const wt = lineWeightGm(line);
            if (bt === 'sales_return') {
                await restorePiecesInStock(query, resellerUserId, [line]);
                continue;
            }
            const rows = await markRunningTagIntakeShadowSold(query, resellerUserId, bc, wt, bill.id);
            touched += rows.length;
        }
    }
    return touched;
}

async function syncAlertsForPieceIds(query, resellerUserId, pieceIds) {
    const ids = [...new Set((pieceIds || []).filter((id) => Number.isFinite(id) && id > 0))];
    if (!ids.length) return;
    const itemCodes = await query(
        `SELECT DISTINCT item_code FROM reseller_erp_stock_pieces
         WHERE reseller_user_id = $1 AND item_code IS NOT NULL AND id = ANY($2::int[])`,
        [resellerUserId, ids],
    );
    for (const row of itemCodes) {
        await syncStockAlertCounts(query, resellerUserId, row.item_code);
    }
}

/** Sold pieces whose bill was deleted — restore so PV / stock delete can proceed. */
async function healOrphanSoldPiecesInBatch(query, resellerUserId, batchId) {
    if (!batchId) return 0;
    const rows = await query(
        `UPDATE reseller_erp_stock_pieces p SET
            status = 'in_stock',
            sold_bill_id = NULL,
            shadow_bill_id = NULL,
            updated_at = NOW()
         WHERE p.batch_id = $1::uuid AND p.reseller_user_id = $2
           AND p.status IN ('sold', 'shadow_sold', 'lane')
           AND (
                (p.sold_bill_id IS NOT NULL AND NOT EXISTS (
                    SELECT 1 FROM reseller_erp_bills b
                    WHERE b.id = p.sold_bill_id AND b.reseller_user_id = $2
                ))
                OR (p.shadow_bill_id IS NOT NULL AND NOT EXISTS (
                    SELECT 1 FROM reseller_erp_shadow_bills b
                    WHERE b.id = p.shadow_bill_id AND b.reseller_user_id = $2
                ))
           )
         RETURNING id`,
        [batchId, resellerUserId],
    );
    return rows.length;
}

async function restoreRunningTagSoldLine(query, resellerUserId, line) {
    const tagBarcode = lineStockBarcode(line);
    if (!tagBarcode) return null;
    let runningTagSet;
    try {
        runningTagSet = await loadRunningTagBarcodeSet(query, resellerUserId);
    } catch {
        return null;
    }
    if (!runningTagSet.has(String(tagBarcode).trim().toLowerCase())) return null;
    const wt = lineWeightGm(line);
    const rt = String(tagBarcode).trim();
    const intakeBc = wt > 0 ? runningTagIntakeBarcode(rt, wt) : null;
    const barcodes = [...new Set([intakeBc, rt].filter(Boolean))];
    const rows = await query(
        `UPDATE reseller_erp_stock_pieces SET
            status = 'in_stock',
            sold_bill_id = NULL,
            shadow_bill_id = NULL,
            rfid_tag = NULL,
            updated_at = NOW()
         WHERE reseller_user_id = $1
           AND status IN ('sold', 'shadow_sold', 'lane')
           AND (
                barcode = ANY($2::text[])
                OR (
                    lower(trim(COALESCE(payload_json->>'running_tag_barcode', ''))) = lower($3)
                    AND ($4::numeric <= 0 OR ABS(COALESCE(avg_weight, 0) - $4::numeric) <= $5::numeric)
                )
           )
         RETURNING id`,
        [resellerUserId, barcodes, rt, wt, RUNNING_TAG_SALE_WEIGHT_EPS_GM],
    );
    return rows[0]?.id || null;
}

/** Restore only the returned piece(s) — never every sold piece of the same item_code. */
async function restorePiecesInStock(query, resellerUserId, lines) {
    const restoredIds = [];
    for (const line of lines || []) {
        const pieceRow = await fetchStockPieceRowForLine(query, resellerUserId, line, false);
        if (pieceRow && isQtyTrackedFixedPricePiece(pieceRow)) {
            const updated = await incrementQtyTrackedPiece(
                query,
                resellerUserId,
                pieceRow.id,
                lineBillQty(line),
            );
            if (updated?.id) restoredIds.push(updated.id);
            continue;
        }
        const pieceId = lineStockPieceId(line);
        const barcode = lineStockBarcode(line);
        let rows = [];
        if (pieceId) {
            rows = await query(
                `UPDATE reseller_erp_stock_pieces SET
                    status = 'in_stock', sold_bill_id = NULL, updated_at = NOW()
                 WHERE reseller_user_id = $1 AND id = $2
                   AND status IN ('sold', 'lane', 'shadow_sold')
                 RETURNING id`,
                [resellerUserId, pieceId],
            );
        }
        if (!rows.length && barcode) {
            rows = await query(
                `UPDATE reseller_erp_stock_pieces SET
                    status = 'in_stock', sold_bill_id = NULL, shadow_bill_id = NULL, updated_at = NOW()
                 WHERE id = (
                    SELECT id FROM reseller_erp_stock_pieces
                    WHERE reseller_user_id = $1
                      AND status IN ('sold', 'lane', 'shadow_sold')
                      AND lower(barcode) = lower($2)
                    ORDER BY id
                    LIMIT 1
                 )
                 RETURNING id`,
                [resellerUserId, barcode],
            );
        }
        if (!rows.length) {
            const rtId = await restoreRunningTagSoldLine(query, resellerUserId, line);
            if (rtId) restoredIds.push(rtId);
        } else if (rows[0]) {
            restoredIds.push(rows[0].id);
        }
    }
    await syncAlertsForPieceIds(query, resellerUserId, restoredIds);
}

/** Reverse a sales return — mark only those returned pieces sold again. */
async function markReturnedPiecesSoldAgain(query, resellerUserId, lines) {
    const touchedIds = [];
    for (const line of lines || []) {
        const soldBillId = Number(line.source_bill_id) || null;
        const piece = await fetchStockPieceRowForLine(query, resellerUserId, line, true);
        if (piece && isQtyTrackedFixedPricePiece(piece)) {
            const updated = await decrementQtyTrackedPiece(
                query,
                resellerUserId,
                piece.id,
                lineBillQty(line),
                soldBillId,
                false,
            );
            if (updated?.id) touchedIds.push(updated.id);
            continue;
        }
        const pieceId = lineStockPieceId(line);
        const barcode = lineStockBarcode(line);
        let rows = [];
        if (pieceId) {
            rows = await query(
                `UPDATE reseller_erp_stock_pieces SET
                    status = 'sold', sold_bill_id = COALESCE($1, sold_bill_id), updated_at = NOW()
                 WHERE reseller_user_id = $2 AND id = $3 AND status = 'in_stock'
                 RETURNING id`,
                [soldBillId, resellerUserId, pieceId],
            );
        }
        if (!rows.length && barcode) {
            rows = await query(
                `UPDATE reseller_erp_stock_pieces SET
                    status = 'sold', sold_bill_id = COALESCE($1, sold_bill_id), updated_at = NOW()
                 WHERE id = (
                    SELECT id FROM reseller_erp_stock_pieces
                    WHERE reseller_user_id = $2
                      AND status = 'in_stock'
                      AND lower(barcode) = lower($3)
                    ORDER BY id
                    LIMIT 1
                 )
                 RETURNING id`,
                [soldBillId, resellerUserId, barcode],
            );
        }
        if (rows[0]) touchedIds.push(rows[0].id);
    }
    await syncAlertsForPieceIds(query, resellerUserId, touchedIds);
}

/** Jainav / cash SCB — hide from ROL / stock scan / inventory, keep RFID and official products look. */
async function markPiecesShadowSold(query, resellerUserId, lines, shadowBillId) {
    const billId = Number(shadowBillId);
    const shadowId = Number.isFinite(billId) && billId > 0 ? billId : null;
    const fullSoldBarcodes = [];
    const seenBarcode = new Set();
    const touchedItemCodes = new Set();
    let runningTagSet = new Set();
    try {
        runningTagSet = await loadRunningTagBarcodeSet(query, resellerUserId);
    } catch {
        runningTagSet = new Set();
    }

    for (const line of lines || []) {
        const piece = await fetchStockPieceRowForLine(query, resellerUserId, line, true);
        if (piece && isQtyTrackedFixedPricePiece(piece)) {
            const updated = await decrementQtyTrackedPiece(
                query,
                resellerUserId,
                piece.id,
                lineBillQty(line),
                shadowId,
                true,
            );
            if (!updated) {
                const bc = String(piece.barcode || '').trim();
                throw new Error(`Not enough pieces in stock for ${bc}.`);
            }
            if (updated.item_code) touchedItemCodes.add(updated.item_code);
            continue;
        }
        const bc = lineStockBarcode(line);
        if (!bc) continue;
        const key = bc.toLowerCase();
        if (seenBarcode.has(key)) continue;
        seenBarcode.add(key);
        if (runningTagSet.has(key)) {
            const marked = await markRunningTagIntakeShadowSold(
                query,
                resellerUserId,
                bc,
                lineWeightGm(line),
                shadowId,
            );
            for (const row of marked) {
                if (row.item_code) touchedItemCodes.add(row.item_code);
            }
            continue;
        }
        fullSoldBarcodes.push(bc);
    }

    if (fullSoldBarcodes.length) {
        await query(
            `UPDATE reseller_erp_stock_pieces SET
                status = 'shadow_sold',
                shadow_bill_id = $1,
                sold_bill_id = NULL,
                updated_at = NOW()
             WHERE reseller_user_id = $2 AND barcode = ANY($3::text[]) AND status = 'in_stock'`,
            [shadowId, resellerUserId, fullSoldBarcodes],
        );
        const itemCodes = await query(
            `SELECT DISTINCT item_code FROM reseller_erp_stock_pieces
             WHERE reseller_user_id = $1 AND barcode = ANY($2::text[]) AND item_code IS NOT NULL`,
            [resellerUserId, fullSoldBarcodes],
        );
        for (const row of itemCodes) {
            await syncStockAlertCounts(query, resellerUserId, row.item_code);
        }
    }
    for (const code of touchedItemCodes) {
        await syncStockAlertCounts(query, resellerUserId, code);
    }
}

/** Approval → Jainav bill: pieces already `sold` on the GAI row become `shadow_sold`. */
async function reclassifyOfficialSoldToShadow(query, resellerUserId, lines, officialBillId, shadowBillId) {
    const officialId = Number(officialBillId);
    const shadowId = Number(shadowBillId);
    const officialOk = Number.isFinite(officialId) && officialId > 0;
    const shadowOk = Number.isFinite(shadowId) && shadowId > 0 ? shadowId : null;
    const barcodes = [];
    const pieceIds = [];
    for (const line of lines || []) {
        const pieceId = lineStockPieceId(line);
        if (pieceId) pieceIds.push(pieceId);
        const bc = lineStockBarcode(line);
        if (bc) barcodes.push(bc);
    }
    const params = [resellerUserId, shadowOk];
    const match = [];
    if (officialOk) {
        params.push(officialId);
        match.push(`sold_bill_id = $${params.length}`);
    }
    if (pieceIds.length) {
        params.push([...new Set(pieceIds)]);
        match.push(`id = ANY($${params.length}::int[])`);
    }
    if (barcodes.length) {
        params.push([...new Set(barcodes)]);
        match.push(`barcode = ANY($${params.length}::text[])`);
    }
    if (!match.length) return;
    await query(
        `UPDATE reseller_erp_stock_pieces SET
            status = 'shadow_sold',
            shadow_bill_id = $2,
            sold_bill_id = NULL,
            updated_at = NOW()
         WHERE reseller_user_id = $1 AND status = 'sold' AND (${match.join(' OR ')})`,
        params,
    );
}

async function restorePiecesFromShadowSold(query, resellerUserId, lines) {
    const restoredIds = [];
    for (const line of lines || []) {
        const pieceRow = await fetchStockPieceRowForLine(query, resellerUserId, line, false);
        if (pieceRow && isQtyTrackedFixedPricePiece(pieceRow)) {
            const updated = await incrementQtyTrackedPiece(
                query,
                resellerUserId,
                pieceRow.id,
                lineBillQty(line),
            );
            if (updated?.id) restoredIds.push(updated.id);
            continue;
        }
        const pieceId = lineStockPieceId(line);
        const barcode = lineStockBarcode(line);
        let rows = [];
        if (pieceId) {
            rows = await query(
                `UPDATE reseller_erp_stock_pieces SET
                    status = 'in_stock', shadow_bill_id = NULL, updated_at = NOW()
                 WHERE reseller_user_id = $1 AND id = $2 AND status = 'shadow_sold'
                 RETURNING id`,
                [resellerUserId, pieceId],
            );
        }
        if (!rows.length && barcode) {
            rows = await query(
                `UPDATE reseller_erp_stock_pieces SET
                    status = 'in_stock', shadow_bill_id = NULL, updated_at = NOW()
                 WHERE id = (
                    SELECT id FROM reseller_erp_stock_pieces
                    WHERE reseller_user_id = $1
                      AND status = 'shadow_sold'
                      AND lower(barcode) = lower($2)
                    ORDER BY id
                    LIMIT 1
                 )
                 RETURNING id`,
                [resellerUserId, barcode],
            );
        }
        if (rows[0]) restoredIds.push(rows[0].id);
    }
    await syncAlertsForPieceIds(query, resellerUserId, restoredIds);
}

/** Legacy lane marker — unused for new sales (RFID-safe shadow_sold is used instead). */
async function markPiecesShadowLane(query, resellerUserId, lines) {
    const barcodes = (lines || [])
        .map((l) => (l.barcode || l.code || '').trim())
        .filter(Boolean);
    if (!barcodes.length) return;

    const linked = await query(
        `SELECT barcode, rfid_tag FROM reseller_erp_stock_pieces
         WHERE reseller_user_id = $1 AND barcode = ANY($2::text[])
           AND rfid_tag IS NOT NULL`,
        [resellerUserId, barcodes],
    );

    await query(
        `UPDATE reseller_erp_stock_pieces SET
            status = 'lane', sold_bill_id = NULL, rfid_tag = NULL, updated_at = NOW()
         WHERE reseller_user_id = $1 AND barcode = ANY($2::text[]) AND status = 'in_stock'`,
        [resellerUserId, barcodes],
    );

    await unlinkRfidRows(query, resellerUserId, linked);

    const itemCodes = await query(
        `SELECT DISTINCT item_code FROM reseller_erp_stock_pieces
         WHERE reseller_user_id = $1 AND barcode = ANY($2::text[]) AND item_code IS NOT NULL`,
        [resellerUserId, barcodes],
    );
    for (const row of itemCodes) {
        await syncStockAlertCounts(query, resellerUserId, row.item_code);
    }
}

function mapPieceForClient(row, opts = {}) {
    const p = mapPiece(row);
    const hidden = p.status === 'lane' || p.status === 'shadow_sold';
    if (!hidden) return p;
    if (opts.maskLane === false) {
        return { ...p, status: 'sold' };
    }
    return { ...p, status: 'in_stock' };
}

function rfidFromPayload(payloadJson) {
    let payload = payloadJson;
    if (typeof payload === 'string') {
        try {
            payload = JSON.parse(payload);
        } catch {
            payload = null;
        }
    }
    if (!payload || typeof payload !== 'object') return null;
    const raw =
        payload.RFID ||
        payload.rfid_tag ||
        payload.RFIDTag ||
        payload['Rfid Tag'] ||
        payload['RFID Tag'] ||
        payload.RfidTag ||
        null;
    return raw ? poshRfid.normalizeRfidTag(String(raw)) : null;
}

async function healLanePiecesToInStock(query, resellerUserId) {
    const rows = await query(
        `SELECT id, rfid_tag, payload_json FROM reseller_erp_stock_pieces
         WHERE reseller_user_id = $1 AND status = 'lane'`,
        [resellerUserId],
    );
    if (!rows.length) return;
    await query(
        `UPDATE reseller_erp_stock_pieces
         SET status = 'in_stock', sold_bill_id = NULL, updated_at = NOW()
         WHERE reseller_user_id = $1 AND status = 'lane'`,
        [resellerUserId],
    );
    for (const row of rows) {
        if (row.rfid_tag) continue;
        const tag = rfidFromPayload(row.payload_json);
        if (!tag) continue;
        try {
            await query(
                `UPDATE reseller_erp_stock_pieces
                 SET rfid_tag = $1, updated_at = NOW()
                 WHERE id = $2 AND reseller_user_id = $3 AND rfid_tag IS NULL
                   AND NOT EXISTS (
                     SELECT 1 FROM reseller_erp_stock_pieces x
                     WHERE x.reseller_user_id = $3 AND lower(x.rfid_tag) = lower($1) AND x.id <> $2
                   )`,
                [tag, row.id, resellerUserId],
            );
        } catch {
            /* unique / missing tag — leave without RFID */
        }
    }
}

async function lookupStockPiece(query, resellerUserId, code, opts = {}) {
    await healLanePiecesToInStock(query, resellerUserId);
    const row = await findStockPieceRowByScanCode(query, resellerUserId, code);
    if (!row) return null;
    const p = mapPiece(row);
    if (!opts.includeHiddenSold && (p.status === 'lane' || p.status === 'shadow_sold')) {
        return null;
    }
    let availability = null;
    if (p.item_code) {
        const avail = await query(
            `SELECT COUNT(*)::int AS n FROM reseller_erp_stock_pieces
             WHERE reseller_user_id = $1 AND item_code = $2 AND status = 'in_stock'`,
            [resellerUserId, p.item_code],
        );
        const n = avail[0]?.n ?? 0;
        availability = {
            item_code: p.item_code,
            in_stock: n,
            label: n <= 0 ? 'Make on order' : n === 1 ? '1 piece left' : `${n} pieces left`,
        };
    }
    return { piece: p, availability };
}

function normalizeBarcodeList(barcodes) {
    return [...new Set((barcodes || []).map((b) => String(b || '').trim().toLowerCase()).filter(Boolean))];
}

function parseSessionMobile(sessionJson) {
    if (!sessionJson) return null;
    let session = sessionJson;
    if (typeof session === 'string') {
        try {
            session = JSON.parse(session);
        } catch {
            return null;
        }
    }
    const mobile = session?.mobile;
    return mobile != null && String(mobile).trim() ? String(mobile).trim() : null;
}

async function mapSoldBillRow(row) {
    if (!row) return null;
    return {
        bill_id: row.id,
        bill_number: row.bill_number,
        customer_name: row.customer_name || null,
        mobile: parseSessionMobile(row.session_json),
        address: (() => {
            let session = row.session_json;
            if (typeof session === 'string') {
                try {
                    session = JSON.parse(session);
                } catch {
                    return null;
                }
            }
            return session?.address ? String(session.address).trim() : null;
        })(),
        bill_date: row.bill_date,
        created_at: row.created_at,
        total_inr: row.total_inr != null ? Number(row.total_inr) : null,
        status: row.status,
    };
}

/** Find barcodes already sold in completed sales bills or marked sold in stock. */
async function findSoldBarcodeConflicts(query, resellerUserId, barcodes, excludeBillId = null) {
    let normalized = await resolveScanBarcodesForStockLookup(query, resellerUserId, barcodes);
    normalized = [...new Set(normalized)];
    if (!normalized.length) return [];
    try {
        const tagSet = await loadRunningTagBarcodeSet(query, resellerUserId);
        if (tagSet && tagSet.size) {
            normalized = normalized.filter((bc) => !tagSet.has(String(bc || '').trim().toLowerCase()));
        }
    } catch {
        /* running tags optional */
    }
    if (!normalized.length) return [];

    const conflicts = [];
    const seen = new Set();

    const stockRows = await query(
        `SELECT p.barcode, p.status, p.sold_bill_id,
                b.id, b.bill_number, b.customer_name, b.bill_date, b.created_at, b.session_json, b.total_inr, b.status AS bill_status
         FROM reseller_erp_stock_pieces p
         LEFT JOIN reseller_erp_bills b ON b.id = p.sold_bill_id AND b.reseller_user_id = p.reseller_user_id
         WHERE p.reseller_user_id = $1
           AND lower(trim(p.barcode)) = ANY($2::text[])
           AND p.status = 'sold'`,
        [resellerUserId, normalized],
    );
    for (const row of stockRows) {
        const bc = String(row.barcode || '').trim();
        const key = bc.toLowerCase();
        if (!key || seen.has(key)) continue;
        if (excludeBillId && row.sold_bill_id === excludeBillId) continue;
        seen.add(key);
        conflicts.push({
            barcode: bc,
            source: 'stock_piece',
            sold_bill: row.bill_number
                ? await mapSoldBillRow({
                      id: row.id,
                      bill_number: row.bill_number,
                      customer_name: row.customer_name,
                      bill_date: row.bill_date,
                      created_at: row.created_at,
                      session_json: row.session_json,
                      total_inr: row.total_inr,
                      status: row.bill_status,
                  })
                : row.sold_bill_id
                  ? (
                        await mapSoldBillRow(
                            (
                                await query(
                                    `SELECT id, bill_number, customer_name, bill_date, created_at, session_json, total_inr, status
                                     FROM reseller_erp_bills WHERE id = $1 AND reseller_user_id = $2 LIMIT 1`,
                                    [row.sold_bill_id, resellerUserId],
                                )
                            )[0],
                        )
                    )
                  : null,
        });
    }

    const billRows = await query(
        `SELECT DISTINCT ON (lower(trim(line->>'barcode')))
                lower(trim(line->>'barcode')) AS bc_key,
                COALESCE(NULLIF(trim(line->>'barcode'), ''), NULLIF(trim(line->>'code'), '')) AS barcode,
                b.id, b.bill_number, b.customer_name, b.bill_date, b.created_at, b.session_json, b.total_inr, b.status
         FROM reseller_erp_bills b,
              jsonb_array_elements(b.lines_json) AS line
         WHERE b.reseller_user_id = $1
           AND b.bill_type = 'sale'
           AND lower(b.status) IN ('completed', 'paid', 'final')
           AND ($3::int IS NULL OR b.id <> $3)
           AND (
             lower(trim(line->>'barcode')) = ANY($2::text[])
             OR lower(trim(line->>'code')) = ANY($2::text[])
           )
         ORDER BY lower(trim(line->>'barcode')), b.created_at DESC`,
        [resellerUserId, normalized, excludeBillId],
    );
    for (const row of billRows) {
        const key = String(row.bc_key || '').trim();
        if (!key || seen.has(key)) continue;
        seen.add(key);
        conflicts.push({
            barcode: String(row.barcode || key).trim(),
            source: 'prior_sale',
            sold_bill: await mapSoldBillRow(row),
        });
    }

    return conflicts;
}

/** Barcodes already on an open estimate or approval (still in_stock until sold). */
async function findOpenEstimateBarcodeConflicts(query, resellerUserId, barcodes, excludeBillId = null) {
    let normalized = await resolveScanBarcodesForStockLookup(query, resellerUserId, barcodes);
    normalized = [...new Set(normalized)];
    try {
        const tagSet = await loadRunningTagBarcodeSet(query, resellerUserId);
        if (tagSet && tagSet.size) {
            normalized = normalized.filter((bc) => !lineBarcodeLooksLikeRunningTag(bc, tagSet));
        }
    } catch {
        /* running tags optional */
    }
    if (!normalized.length) return [];
    const excludeIds = (Array.isArray(excludeBillId) ? excludeBillId : [excludeBillId])
        .map((n) => parseInt(String(n), 10))
        .filter((n) => Number.isFinite(n) && n > 0);
    const rows = await query(
        `SELECT
            COALESCE(NULLIF(trim(line->>'barcode'), ''), NULLIF(trim(line->>'code'), '')) AS barcode,
            NULLIF(trim(line->>'name'), '') AS product_name,
            NULLIF(trim(line->>'sku'), '') AS sku,
            NULLIF(trim(line->>'style_code'), '') AS style_code,
            b.id AS bill_id,
            b.bill_number,
            b.bill_type,
            b.customer_name,
            b.status
         FROM reseller_erp_bills b,
              jsonb_array_elements(COALESCE(b.lines_json, '[]'::jsonb)) AS line
         WHERE b.reseller_user_id = $1
           AND LOWER(TRIM(b.bill_type)) IN ('estimate', 'approval')
           AND LOWER(TRIM(COALESCE(b.status, ''))) NOT IN ('cancelled', 'canceled', 'billed')
           AND (cardinality($3::int[]) = 0 OR NOT (b.id = ANY($3::int[])))
           AND (
             lower(trim(COALESCE(line->>'barcode', ''))) = ANY($2::text[])
             OR lower(trim(COALESCE(line->>'code', ''))) = ANY($2::text[])
           )
         ORDER BY b.created_at DESC, b.id DESC`,
        [resellerUserId, normalized, excludeIds],
    );
    const seen = new Set();
    const conflicts = [];
    let runningTagSet = new Set();
    try {
        runningTagSet = await loadRunningTagBarcodeSet(query, resellerUserId);
    } catch {
        runningTagSet = new Set();
    }
    for (const row of rows) {
        const bc = String(row.barcode || '').trim();
        const key = bc.toLowerCase();
        if (!key || seen.has(key)) continue;
        if (lineBarcodeLooksLikeRunningTag(bc, runningTagSet)) continue;
        seen.add(key);
        const kind = String(row.bill_type || '').toLowerCase() === 'approval' ? 'approval' : 'estimate';
        conflicts.push({
            barcode: bc,
            name: row.product_name || null,
            sku: row.sku || null,
            style_code: row.style_code || null,
            bill_id: row.bill_id,
            bill_number: row.bill_number,
            bill_type: kind,
            customer_name: row.customer_name || null,
            estimate_number: kind === 'estimate' ? row.bill_number : null,
            approval_number: kind === 'approval' ? row.bill_number : null,
        });
    }
    return conflicts;
}

function registerStockPieceRoutes(app, deps) {
    const { query, pool, checkAuth, requireJson, erpGate } = deps;

    const requireRfid = async (req, res, next) => {
        try {
            const rows = await query(
                `SELECT COALESCE(reseller_rfid_enabled, false) AS enabled FROM users WHERE id = $1`,
                [req.user.id],
            );
            if (!rows[0]?.enabled) {
                return res.status(403).json({ error: 'RFID is not enabled for this reseller account.' });
            }
            req.user.reseller_rfid_enabled = true;
            next();
        } catch (e) {
            const msg = String(e.message || '');
            if (msg.includes('reseller_rfid_enabled')) {
                await pool.query(
                    'ALTER TABLE users ADD COLUMN IF NOT EXISTS reseller_rfid_enabled BOOLEAN NOT NULL DEFAULT false',
                );
                return res.status(403).json({ error: 'RFID is not enabled for this reseller account.' });
            }
            next(e);
        }
    };

    ensureStockPiecesSchema(pool).catch((e) => console.warn('erp stock pieces schema:', e.message));

    app.get('/api/reseller/erp/stock-pieces/batches', checkAuth, erpGate, async (req, res) => {
        try {
            const rows = await query(
                `SELECT b.*,
                    (SELECT COUNT(*)::int FROM reseller_erp_stock_pieces p
                     WHERE p.batch_id = b.id) AS piece_count,
                    pv.pv_category,
                    pv.metal_type AS pv_metal_type,
                    pv.status AS pv_status,
                    pv.pv_number AS pv_number,
                    pv.style_code AS pv_style_code,
                    pv.sku AS pv_sku,
                    pv.pv_lines_json AS pv_lines_json
                 FROM reseller_erp_stock_batches b
                 LEFT JOIN reseller_erp_purchase_vouchers pv ON pv.id = b.purchase_voucher_id
                 WHERE b.reseller_user_id = $1
                 ORDER BY b.created_at DESC
                 LIMIT 100`,
                [req.user.id],
            );
            const batches = rows.map((r) => {
                let pv_lines = [];
                const raw = r.pv_lines_json;
                if (Array.isArray(raw)) pv_lines = raw;
                else if (typeof raw === 'string') {
                    try {
                        const parsed = JSON.parse(raw);
                        if (Array.isArray(parsed)) pv_lines = parsed;
                    } catch {
                        pv_lines = [];
                    }
                }
                const { pv_lines_json, ...rest } = r;
                return {
                    ...rest,
                    pv_lines,
                    style_code: r.pv_style_code || null,
                    sku: r.pv_sku || null,
                };
            });
            res.json({ batches });
        } catch (e) {
            console.error('erp stock batches:', e);
            res.status(500).json({ error: e.message || 'Failed to list batches' });
        }
    });

    app.get('/api/reseller/erp/stock-pieces/batches/:batchId', checkAuth, erpGate, async (req, res) => {
        try {
            const batchId = String(req.params.batchId || '').trim();
            const batchRows = await query(
                `SELECT * FROM reseller_erp_stock_batches
                 WHERE id = $1::uuid AND reseller_user_id = $2`,
                [batchId, req.user.id],
            );
            if (!batchRows.length) return res.status(404).json({ error: 'Batch not found' });
            await healLanePiecesToInStock(query, req.user.id);
            if (req.session?.shadowUnlocked === true) {
                await healRunningTagIntakeShadowSold(query, req.user.id);
            }
            const pieces = await query(
                `SELECT * FROM reseller_erp_stock_pieces
                 WHERE batch_id = $1::uuid AND reseller_user_id = $2
                   AND status NOT IN ('split', 'merged')
                 ORDER BY id ASC`,
                [batchId, req.user.id],
            );
            let purchaseVoucher = null;
            const pvLinkId = batchRows[0].purchase_voucher_id;
            if (pvLinkId) {
                purchaseVoucher = await syncPvReceivedWeightFromStock(query, req.user.id, pvLinkId);
            }
            res.json({
                batch: batchRows[0],
                pieces: pieces.map((r) =>
                    mapPieceForClient(r, { maskLane: req.session?.shadowUnlocked !== true }),
                ),
                purchase_voucher: purchaseVoucher,
            });
        } catch (e) {
            console.error('erp stock batch detail:', e);
            res.status(500).json({ error: e.message || 'Failed to load batch' });
        }
    });

    app.post('/api/reseller/erp/stock-pieces/bulk', checkAuth, erpGate, requireJson, async (req, res) => {
        try {
            const rawRows = Array.isArray(req.body.rows) ? req.body.rows : [];
            if (!rawRows.length) return res.status(400).json({ error: 'rows array required' });
            if (rawRows.length > 2000) return res.status(400).json({ error: 'Max 2000 rows per upload' });

            const appendBatchId = String(req.body.batch_id || '').trim() || null;
            let pvDesign = null;
            if (appendBatchId) {
                const linked = await loadPvDesignForBatch(query, req.user.id, appendBatchId);
                pvDesign = linked.pv;
            }

            const pieces = [];
            const usedBarcodes = new Set();
            const duplicateInFile = [];
            const rejectedRows = [];
            const allowedSkus = pvAllowedSkuSet(pvDesign);
            const skuWeightLimits = pvSkuWeightLimitGmMap(pvDesign);
            let existingSkuGm = new Map();
            let fileSkuRunningGm = new Map();
            if (appendBatchId && skuWeightLimits.size > 0) {
                existingSkuGm = await sumBatchSkuWeightsGm(query, req.user.id, appendBatchId, pvDesign);
            }
            const barcodeSettings = await loadStockBarcodeSettings(query, req.user.id);
            let runningTagSet = new Set();
            try {
                runningTagSet = await loadRunningTagBarcodeSet(query, req.user.id);
            } catch {
                runningTagSet = new Set();
            }
            for (const row of rawRows) {
                let p = applyNetWeightToPiece(parseExcelRowToPiece(row));
                if (!p) continue;
                const skuKey = String(p.sku || '').trim().toUpperCase();
                if (allowedSkus.size > 0) {
                    if (!skuKey) {
                        rejectedRows.push({
                            sku: '',
                            weight_gm: p.avg_weight,
                            reason: 'SKU missing — this PV only accepts its listed SKUs',
                        });
                        continue;
                    }
                    if (!allowedSkus.has(skuKey)) {
                        rejectedRows.push({
                            sku: p.sku,
                            weight_gm: p.avg_weight,
                            reason: `SKU not on this PV (allowed: ${[...allowedSkus].join(', ')})`,
                        });
                        continue;
                    }
                }
                const pvStrict = allowedSkus.size > 0 || skuWeightLimits.size > 0;
                let pieceWt = roundStockGm(Number(p.avg_weight) || 0);
                if (pvStrict && (!pieceWt || pieceWt <= 0)) {
                    rejectedRows.push({
                        sku: p.sku,
                        weight_gm: p.avg_weight,
                        reason: 'Invalid or missing weight',
                    });
                    continue;
                }
                if (!pieceWt || pieceWt <= 0) {
                    p.avg_weight = null;
                    p.gross_weight = null;
                    pieceWt = 0;
                }
                const piecePurityBeforePv = parsePiecePurityPct(p);
                const purityReject = validatePieceAgainstPvPurity(pvDesign, skuKey, piecePurityBeforePv);
                if (purityReject) {
                    rejectedRows.push({
                        sku: p.sku,
                        weight_gm: pieceWt,
                        reason: purityReject,
                    });
                    continue;
                }
                fillPieceFromPvDesign(p, pvDesign);
                const isGoldPv = isPvGoldMetal(pvDesign);
                const purityAfterPv = parsePiecePurityPct(p) ?? piecePurityBeforePv;
                const bucketPurity = inferPvBucketPurityPct(pvDesign, skuKey, purityAfterPv);
                const bucketKey = pvSkuPurityBucketKey(skuKey, bucketPurity, isGoldPv);
                if (bucketKey && skuWeightLimits.size > 0) {
                    let limit = skuWeightLimits.get(bucketKey);
                    if (limit == null && isGoldPv && skuKey) {
                        const hasPurityBucket = [...skuWeightLimits.keys()].some(
                            (k) => k === skuKey || k.startsWith(`${skuKey}@`),
                        );
                        if (hasPurityBucket && bucketPurity == null) {
                            rejectedRows.push({
                                sku: p.sku,
                                weight_gm: pieceWt,
                                reason: `${skuKey}: fill Purity in Excel — required for PV weight check`,
                            });
                            continue;
                        }
                    }
                    if (limit != null) {
                        const base = existingSkuGm.get(bucketKey) || 0;
                        const prior = fileSkuRunningGm.get(bucketKey) || 0;
                        const totalAfter = roundStockGm(base + prior + pieceWt);
                        if (totalAfter - limit > PV_SKU_WEIGHT_EPSILON_GM) {
                            rejectedRows.push({
                                sku: p.sku,
                                weight_gm: pieceWt,
                                reason:
                                    `${bucketKey}: ${totalAfter}g exceeds PV max ${limit}g` +
                                    (base > 0 ? ` (already ${base}g in batch)` : ''),
                            });
                            continue;
                        }
                        fileSkuRunningGm.set(bucketKey, roundStockGm(prior + pieceWt));
                    }
                }
                await applyDesignMasterToPiece(query, req.user.id, p);
                const excelBcBefore = p.barcode ? String(p.barcode).trim() : '';
                if (excelBcBefore) {
                    const isRt = runningTagSet.has(excelBcBefore.toLowerCase());
                    const dedupeKey = isRt
                        ? runningTagDedupeKey(excelBcBefore, p.avg_weight)
                        : excelBcBefore.toLowerCase();
                    if (usedBarcodes.has(dedupeKey)) {
                        duplicateInFile.push(isRt ? `${excelBcBefore} @ ${roundGm(p.avg_weight)}g` : excelBcBefore);
                        continue;
                    }
                    usedBarcodes.add(dedupeKey);
                }
                delete p.mrp_cost;
                delete p.metal_cost_pct;
                delete p.mc_cost;
                delete p.wastage_cost_pct;
                await assignIncomingStockBarcode(
                    p,
                    barcodeSettings,
                    usedBarcodes,
                    query,
                    req.user.id,
                    runningTagSet,
                );
                if (p.barcode) usedBarcodes.add(String(p.barcode).trim());
                pieces.push(p);
            }
            if (!pieces.length) {
                if (rejectedRows.length) {
                    return res.status(400).json({
                        error:
                            `No rows accepted for this PV. ${rejectedRows.length} row(s) rejected — ` +
                            `match PV SKUs and per-SKU weights (${[...allowedSkus].join(', ') || 'none'}).`,
                        rejected_rows: rejectedRows.slice(0, 100),
                        allowed_skus: [...allowedSkus],
                    });
                }
                return res.status(400).json({ error: 'No valid rows found' });
            }

            const sourceFilename = String(
                req.body.source_filename || req.body.sourceFilename || 'Excel import',
            )
                .trim()
                .slice(0, 512);

            let batchId;
            let batchLabel;
            let pvId = null;
            if (appendBatchId) {
                const batchRows = await query(
                    `SELECT id, batch_label, purchase_voucher_id FROM reseller_erp_stock_batches
                     WHERE id = $1::uuid AND reseller_user_id = $2`,
                    [appendBatchId, req.user.id],
                );
                if (!batchRows.length) return res.status(404).json({ error: 'Batch not found' });
                batchId = appendBatchId;
                batchLabel = batchRows[0].batch_label;
                pvId = batchRows[0].purchase_voucher_id || null;
            } else {
                batchLabel =
                    String(req.body.batch_label || '').trim() ||
                    `Stock ${new Date().toLocaleDateString('en-IN')}`;
                batchId = randomUUID();
                await query(
                    `INSERT INTO reseller_erp_stock_batches (id, reseller_user_id, batch_label, row_count)
                     VALUES ($1::uuid, $2, $3, $4)`,
                    [batchId, req.user.id, batchLabel.slice(0, 255), pieces.length],
                );
            }

            let prospectiveAddGm = 0;
            for (const p of pieces) {
                const rtBc = String(
                    (p.payload_json && p.payload_json.running_tag_barcode) || p.barcode || '',
                ).trim();
                const isRt = !!(rtBc && runningTagSet.has(rtBc.toLowerCase()));
                const existing = await query(
                    `SELECT status FROM reseller_erp_stock_pieces
                     WHERE reseller_user_id = $1 AND barcode = $2 LIMIT 1`,
                    [req.user.id, p.barcode],
                );
                if (existing.length && !isRt) continue;
                prospectiveAddGm += Number(p.avg_weight) || 0;
            }
            if (pvId) {
                try {
                    await syncPvReceivedWeightFromStock(query, req.user.id, pvId);
                    await assertPvAcceptsAddedWeight(query, req.user.id, pvId, prospectiveAddGm);
                } catch (e) {
                    if (e.status === 400 || e.code === 'PV_WEIGHT_EXCEEDED') {
                        return res.status(400).json({
                            error: e.message,
                            code: e.code || 'PV_WEIGHT_EXCEEDED',
                            purchase_voucher: e.purchase_voucher || null,
                            excel_weight_gm: e.excel_weight_gm,
                            excess_weight_gm: e.excess_weight_gm,
                        });
                    }
                    throw e;
                }
            }

            const importBatchId = randomUUID();
            await query(
                `INSERT INTO reseller_erp_stock_import_batches (
                    id, stock_batch_id, reseller_user_id, source_filename, piece_count
                 ) VALUES ($1::uuid, $2::uuid, $3, $4, $5)`,
                [importBatchId, batchId, req.user.id, sourceFilename || 'Excel import', pieces.length],
            );

            let inserted = 0;
            let updated = 0;
            let duplicateSkipped = 0;
            let addedWeightGm = 0;
            let markedSold = 0;
            const itemCodes = new Set();
            const insertedPieces = [];

            const markUploadedPieceSold = async (pieceId, originalBarcode, pieceWeightGm, isRunningTagRow) => {
                if (!pieceId) return;
                const rtBc = String(originalBarcode || '').trim().toLowerCase();
                const runningTagRow =
                    isRunningTagRow && rtBc && runningTagSet.has(rtBc);
                let sale = null;
                try {
                    sale = runningTagRow
                        ? await findSaleForRunningTagUpload(
                              query,
                              req.user.id,
                              originalBarcode,
                              pieceWeightGm,
                          )
                        : await findAnySaleForBarcode(query, req.user.id, originalBarcode);
                } catch {
                    sale = null;
                }
                if (!sale) return;
                if (sale.source === 'jainav') {
                    await query(
                        `UPDATE reseller_erp_stock_pieces
                         SET status = 'shadow_sold', shadow_bill_id = COALESCE($1, shadow_bill_id),
                             sold_bill_id = NULL, updated_at = NOW()
                         WHERE id = $2 AND status <> 'sold'`,
                        [sale.id, pieceId],
                    );
                    markedSold += 1;
                    return;
                }
                await query(
                    `UPDATE reseller_erp_stock_pieces
                     SET status = 'sold', sold_bill_id = COALESCE($1, sold_bill_id), updated_at = NOW()
                     WHERE id = $2`,
                    [sale.id, pieceId],
                );
                markedSold += 1;
            };

            for (const p of pieces) {
                const originalBarcode = String(
                    (p.payload_json && p.payload_json.running_tag_barcode) || p.barcode || '',
                ).trim();
                const isRunningTag = !!(
                    originalBarcode && runningTagSet.has(originalBarcode.toLowerCase())
                );
                if (isRunningTag) {
                    p.payload_json = {
                        ...(p.payload_json && typeof p.payload_json === 'object' ? p.payload_json : {}),
                        running_tag_barcode: originalBarcode,
                    };
                    p.barcode = runningTagIntakeBarcode(originalBarcode, p.avg_weight);
                }
                const rfidTag = p.rfid_tag ? poshRfid.normalizeRfidTag(p.rfid_tag) : null;
                if (rfidTag) {
                    const taken = await query(
                        `SELECT barcode FROM reseller_erp_stock_pieces
                         WHERE reseller_user_id = $1 AND lower(rfid_tag) = lower($2)
                           AND status = 'in_stock' AND barcode <> $3 LIMIT 1`,
                        [req.user.id, rfidTag, p.barcode],
                    );
                    if (taken.length) {
                        return res.status(400).json({
                            error: `RFID ${rfidTag} already linked to barcode ${taken[0].barcode}`,
                        });
                    }
                }
                if (!p.image_url) {
                    try {
                        const url = await lookupCatalogImageUrl(query, {
                            barcode: p.barcode,
                            sku: p.sku,
                            style_code: p.style_code,
                            item_code: p.item_code,
                            metal_type: p.metal_type,
                        });
                        if (url) p.image_url = url;
                    } catch {
                        /* catalogue lookup is best-effort */
                    }
                }
                const existing = await query(
                    `SELECT id, rfid_tag, status FROM reseller_erp_stock_pieces
                     WHERE reseller_user_id = $1 AND barcode = $2`,
                    [req.user.id, p.barcode],
                );
                if (existing.length && existing[0].status === 'in_stock') {
                    duplicateSkipped++;
                    continue;
                }
                if (existing.length) {
                    const oldTag = existing[0].rfid_tag;
                    await query(
                        `UPDATE reseller_erp_stock_pieces SET
                            batch_id = $1::uuid, import_batch_id = $2::uuid,
                            sku = $3, style_code = $4, product_name = $5,
                            size = $6, avg_weight = $7, purity = $8, wastage_pct = $9,
                            mc_rate = $10, mc_type = $11, pcs = $12, box_charges = $13,
                            stone_charges = $14, stone_wt = $15, metal_type = $16, item_code = $17,
                            image_url = $18, attr_color = $19, attr_stone = $20,
                            fixed_price = $21, gross_weight = $22, bags = $23, bag_wt = $24,
                            mc_rate_slab_r = $25, mc_rate_slab_r1 = $26, mc_rate_slab_w = $27, mc_rate_slab_f = $28,
                            metal_slab_r_pct = $29, metal_slab_r1_pct = $30, metal_slab_w_pct = $31, metal_slab_f_pct = $32,
                            rfid_tag = COALESCE($33, rfid_tag),
                            payload_json = $34::jsonb,
                            status = CASE WHEN status = 'sold' THEN status ELSE 'in_stock' END,
                            updated_at = NOW()
                         WHERE id = $35`,
                        [
                            batchId,
                            importBatchId,
                            p.sku,
                            p.style_code,
                            p.product_name,
                            p.size,
                            p.avg_weight,
                            p.purity,
                            p.wastage_pct,
                            p.mc_rate,
                            p.mc_type,
                            p.pcs,
                            p.box_charges,
                            p.stone_charges,
                            p.stone_wt,
                            p.metal_type,
                            p.item_code,
                            p.image_url,
                            p.attr_color,
                            p.attr_stone,
                            p.fixed_price,
                            p.gross_weight,
                            p.bags,
                            p.bag_wt,
                            p.mc_rate_slab_r,
                            p.mc_rate_slab_r1,
                            p.mc_rate_slab_w,
                            p.mc_rate_slab_f,
                            p.metal_slab_r_pct,
                            p.metal_slab_r1_pct,
                            p.metal_slab_w_pct,
                            p.metal_slab_f_pct,
                            rfidTag,
                            JSON.stringify({
                                ...(p.payload_json && typeof p.payload_json === 'object' ? p.payload_json : {}),
                                chain_wt_only: p.chain_wt_only,
                                pendant_wt_only: p.pendant_wt_only,
                                earring_wt_only: p.earring_wt_only,
                            }),
                            existing[0].id,
                        ],
                    );
                    if (rfidTag) {
                        try {
                            const mapped = mapPiece(
                                (
                                    await query(
                                        `SELECT * FROM reseller_erp_stock_pieces WHERE id = $1`,
                                        [existing[0].id],
                                    )
                                )[0],
                            );
                            await poshRfid.syncPieceLinked(query, req.user.id, mapped);
                        } catch (e) {
                            console.warn('posh rfid link after upload update:', e.message);
                        }
                    } else if (oldTag && !rfidTag) {
                        await unlinkRfidRows(query, req.user.id, [{ rfid_tag: oldTag, barcode: p.barcode }]);
                    }
                    updated++;
                    await registerBarcodeAliases(
                        query,
                        req.user.id,
                        existing[0].id,
                        pendingAliasesFromPiece(p),
                    );
                    await markUploadedPieceSold(
                        existing[0].id,
                        originalBarcode,
                        p.avg_weight,
                        isRunningTag,
                    );
                } else {
                    const ins = await query(
                        `INSERT INTO reseller_erp_stock_pieces (
                            reseller_user_id, batch_id, import_batch_id, barcode, sku, style_code, product_name,
                            size, avg_weight, purity, wastage_pct, mc_rate, mc_type, pcs,
                            box_charges, stone_charges, stone_wt, metal_type, item_code, image_url,
                            attr_color, attr_stone, fixed_price, gross_weight, bags, bag_wt,
                            mc_rate_slab_r, mc_rate_slab_r1, mc_rate_slab_w, mc_rate_slab_f,
                            metal_slab_r_pct, metal_slab_r1_pct, metal_slab_w_pct, metal_slab_f_pct,
                            rfid_tag, payload_json
                         ) VALUES ($1,$2::uuid,$3::uuid,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,$33,$34,$35,$36::jsonb)
                         RETURNING *`,
                        [
                            req.user.id,
                            batchId,
                            importBatchId,
                            p.barcode,
                            p.sku,
                            p.style_code,
                            p.product_name,
                            p.size,
                            p.avg_weight,
                            p.purity,
                            p.wastage_pct,
                            p.mc_rate,
                            p.mc_type,
                            p.pcs,
                            p.box_charges,
                            p.stone_charges,
                            p.stone_wt,
                            p.metal_type,
                            p.item_code,
                            p.image_url,
                            p.attr_color,
                            p.attr_stone,
                            p.fixed_price,
                            p.gross_weight,
                            p.bags,
                            p.bag_wt,
                            p.mc_rate_slab_r,
                            p.mc_rate_slab_r1,
                            p.mc_rate_slab_w,
                            p.mc_rate_slab_f,
                            p.metal_slab_r_pct,
                            p.metal_slab_r1_pct,
                            p.metal_slab_w_pct,
                            p.metal_slab_f_pct,
                            rfidTag,
                            JSON.stringify({
                                ...(p.payload_json && typeof p.payload_json === 'object' ? p.payload_json : {}),
                                chain_wt_only: p.chain_wt_only,
                                pendant_wt_only: p.pendant_wt_only,
                                earring_wt_only: p.earring_wt_only,
                            }),
                        ],
                    );
                    if (rfidTag && ins[0]) {
                        try {
                            await poshRfid.syncPieceLinked(query, req.user.id, mapPiece(ins[0]));
                        } catch (e) {
                            console.warn('posh rfid link after upload insert:', e.message);
                        }
                    }
                    inserted++;
                    addedWeightGm += Number(p.avg_weight) || 0;
                    if (ins[0]) {
                        await registerBarcodeAliases(
                            query,
                            req.user.id,
                            ins[0].id,
                            pendingAliasesFromPiece(p),
                        );
                        insertedPieces.push({
                            id: ins[0].id,
                            barcode: ins[0].barcode,
                        });
                        await markUploadedPieceSold(
                            ins[0].id,
                            originalBarcode,
                            p.avg_weight,
                            isRunningTag,
                        );
                    }
                }
                if (p.item_code) itemCodes.add(p.item_code);
            }

            let purchaseVoucher = null;
            if (!pvId) {
                const batchPv = await query(
                    `SELECT purchase_voucher_id FROM reseller_erp_stock_batches WHERE id = $1::uuid AND reseller_user_id = $2`,
                    [batchId, req.user.id],
                );
                pvId = batchPv[0]?.purchase_voucher_id || null;
            }
            if (pvId) {
                purchaseVoucher = await syncPvReceivedWeightFromStock(query, req.user.id, pvId);
            }
            try {
                await recomputeRunningTagBalances(query, req.user.id);
            } catch (e) {
                console.warn('erp running tags recompute after stock upload:', e.message);
            }

            await query(
                `UPDATE reseller_erp_stock_batches SET
                    row_count = (SELECT COUNT(*)::int FROM reseller_erp_stock_pieces WHERE batch_id = $1::uuid),
                    updated_at = NOW()
                 WHERE id = $1::uuid AND reseller_user_id = $2`,
                [batchId, req.user.id],
            );

            for (const ic of itemCodes) {
                await syncStockAlertCounts(query, req.user.id, ic);
            }

            res.json({
                success: true,
                batch_id: batchId,
                batch_label: batchLabel,
                import_batch_id: importBatchId,
                source_filename: sourceFilename || 'Excel import',
                inserted,
                updated,
                duplicate_skipped: duplicateSkipped,
                duplicate_in_file: duplicateInFile.slice(0, 50),
                rejected_rows: rejectedRows.slice(0, 100),
                allowed_skus: allowedSkus.size ? [...allowedSkus] : undefined,
                inserted_pieces: insertedPieces,
                total: pieces.length,
                marked_sold: markedSold,
                excel_weight_gm: Math.round(prospectiveAddGm * 1000) / 1000,
                purchase_voucher: purchaseVoucher,
                weight_tallied: purchaseVoucher?.status === 'tallied',
            });
        } catch (e) {
            if (e.status === 400 || e.code === 'PV_WEIGHT_EXCEEDED') {
                return res.status(400).json({
                    error: e.message,
                    code: e.code || 'PV_WEIGHT_EXCEEDED',
                    purchase_voucher: e.purchase_voucher || null,
                    excel_weight_gm: e.excel_weight_gm,
                    excess_weight_gm: e.excess_weight_gm,
                });
            }
            console.error('erp stock bulk:', e);
            res.status(500).json({ error: e.message || 'Bulk upload failed' });
        }
    });

    app.patch('/api/reseller/erp/stock-pieces/batches/:batchId', checkAuth, erpGate, requireJson, async (req, res) => {
        try {
            const batchId = String(req.params.batchId || '').trim();
            const label = String(req.body.batch_label || req.body.batchLabel || '').trim();
            if (!label) return res.status(400).json({ error: 'batch_label required' });
            const rows = await query(
                `UPDATE reseller_erp_stock_batches SET batch_label = $1, updated_at = NOW()
                 WHERE id = $2::uuid AND reseller_user_id = $3 RETURNING *`,
                [label.slice(0, 255), batchId, req.user.id],
            );
            if (!rows.length) return res.status(404).json({ error: 'Batch not found' });
            res.json({ batch: rows[0] });
        } catch (e) {
            res.status(500).json({ error: e.message || 'Failed to rename batch' });
        }
    });

    app.get('/api/reseller/erp/stock-pieces/batches/:batchId/imports', checkAuth, erpGate, async (req, res) => {
        try {
            const batchId = String(req.params.batchId || '').trim();
            const rows = await query(
                `SELECT ib.id, ib.source_filename, ib.piece_count, ib.created_at,
                    (SELECT COUNT(*)::int FROM reseller_erp_stock_pieces p
                     WHERE p.import_batch_id = ib.id AND p.status <> 'sold') AS live_count
                 FROM reseller_erp_stock_import_batches ib
                 JOIN reseller_erp_stock_batches b ON b.id = ib.stock_batch_id
                 WHERE ib.stock_batch_id = $1::uuid AND ib.reseller_user_id = $2
                 ORDER BY ib.created_at DESC`,
                [batchId, req.user.id],
            );
            res.json({ imports: rows });
        } catch (e) {
            res.status(500).json({ error: e.message || 'Failed to list imports' });
        }
    });

    app.get(
        '/api/reseller/erp/stock-pieces/batches/:batchId/duplicate-barcodes',
        checkAuth,
        erpGate,
        async (req, res) => {
            try {
                const batchId = String(req.params.batchId || '').trim();
                const inBatch = await query(
                    `SELECT barcode, COUNT(*)::int AS cnt
                     FROM reseller_erp_stock_pieces
                     WHERE batch_id = $1::uuid AND reseller_user_id = $2
                       AND status = 'in_stock' AND barcode IS NOT NULL AND TRIM(barcode) <> ''
                     GROUP BY barcode HAVING COUNT(*) > 1
                     ORDER BY cnt DESC, barcode ASC
                     LIMIT 100`,
                    [batchId, req.user.id],
                );
                const crossStock = await query(
                    `SELECT p.barcode, COUNT(*)::int AS cnt
                     FROM reseller_erp_stock_pieces p
                     WHERE p.reseller_user_id = $1 AND p.status = 'in_stock'
                       AND p.barcode IS NOT NULL AND TRIM(p.barcode) <> ''
                       AND p.barcode IN (
                           SELECT barcode FROM reseller_erp_stock_pieces
                           WHERE batch_id = $2::uuid AND reseller_user_id = $1 AND status = 'in_stock'
                       )
                     GROUP BY p.barcode HAVING COUNT(*) > 1
                     ORDER BY cnt DESC, barcode ASC
                     LIMIT 100`,
                    [req.user.id, batchId],
                );
                res.json({
                    duplicates_in_batch: inBatch,
                    duplicates_across_stock: crossStock.filter(
                        (r) => !inBatch.some((x) => x.barcode === r.barcode),
                    ),
                });
            } catch (e) {
                res.status(500).json({ error: e.message || 'Duplicate scan failed' });
            }
        },
    );

    app.delete(
        '/api/reseller/erp/stock-pieces/batches/:batchId/imports/:importId',
        checkAuth,
        erpGate,
        requireJainavUnlockedAdmin(),
        async (req, res) => {
            try {
                const batchId = String(req.params.batchId || '').trim();
                const importId = String(req.params.importId || '').trim();
                const linked = await query(
                    `SELECT id, barcode, rfid_tag FROM reseller_erp_stock_pieces
                     WHERE import_batch_id = $1::uuid AND batch_id = $2::uuid
                       AND reseller_user_id = $3 AND status = 'in_stock'`,
                    [importId, batchId, req.user.id],
                );
                if (linked.length) {
                    const sold = await query(
                        `SELECT 1 FROM reseller_erp_stock_pieces
                         WHERE import_batch_id = $1::uuid AND status = 'sold' LIMIT 1`,
                        [importId],
                    );
                    if (sold.length) {
                        return res.status(400).json({ error: 'Cannot delete import — some pieces were sold.' });
                    }
                    await unlinkRfidRows(query, req.user.id, linked);
                    await query(
                        `DELETE FROM reseller_erp_stock_pieces
                         WHERE import_batch_id = $1::uuid AND batch_id = $2::uuid AND reseller_user_id = $3`,
                        [importId, batchId, req.user.id],
                    );
                }
                await query(
                    `DELETE FROM reseller_erp_stock_import_batches
                     WHERE id = $1::uuid AND stock_batch_id = $2::uuid AND reseller_user_id = $3`,
                    [importId, batchId, req.user.id],
                );
                await query(
                    `UPDATE reseller_erp_stock_batches SET
                        row_count = (SELECT COUNT(*)::int FROM reseller_erp_stock_pieces WHERE batch_id = $1::uuid),
                        updated_at = NOW()
                     WHERE id = $1::uuid`,
                    [batchId],
                );
                const purchaseVoucher = await syncPvReceivedWeightForBatch(query, req.user.id, batchId);
                res.json({ success: true, deletedPieces: linked.length, purchase_voucher: purchaseVoucher });
            } catch (e) {
                res.status(500).json({ error: e.message || 'Failed to delete import' });
            }
        },
    );

    app.put('/api/reseller/erp/stock-pieces/batches/:batchId/rows', checkAuth, erpGate, requireJson, async (req, res) => {
        try {
            const batchId = String(req.params.batchId || '').trim();
            const rows = Array.isArray(req.body.rows) ? req.body.rows : [];
            if (!rows.length) return res.status(400).json({ error: 'rows required' });
            if (rows.length > 500) return res.status(400).json({ error: 'Max 500 rows per save' });

            const batchRows = await query(
                `SELECT id FROM reseller_erp_stock_batches WHERE id = $1::uuid AND reseller_user_id = $2`,
                [batchId, req.user.id],
            );
            if (!batchRows.length) return res.status(404).json({ error: 'Batch not found' });
            const { pv: pvDesign } = await loadPvDesignForBatch(query, req.user.id, batchId);

            const barcodeSettings = await loadStockBarcodeSettings(query, req.user.id);
            const itemCodes = new Set();
            for (const r of rows) {
                const id = parseInt(String(r.id), 10);
                const isInsert = !Number.isFinite(id) || id <= 0;

                let avgWeight = r.avg_weight != null ? Number(r.avg_weight) : null;
                if (avgWeight == null && r.gross_weight != null) {
                    const gross = Number(r.gross_weight);
                    const bag = Number(r.bag_wt) || 0;
                    const stone = Number(r.stone_wt) || 0;
                    const net = gross - bag - stone;
                    if (Number.isFinite(net) && net >= 0) {
                        avgWeight = Math.round(net * 1000) / 1000;
                    }
                }

                let pieceRow = {
                    barcode: r.barcode ? String(r.barcode).trim().slice(0, 128) : null,
                    sku: r.sku ?? null,
                    style_code: r.style_code ?? null,
                    product_name: r.product_name ?? null,
                    size: r.size ?? null,
                    avg_weight: avgWeight,
                    purity: r.purity != null ? Number(r.purity) : null,
                    wastage_pct: r.wastage_pct != null ? Number(r.wastage_pct) : null,
                    mc_rate: r.mc_rate != null ? Number(r.mc_rate) : null,
                    mc_type: r.mc_type ?? null,
                    pcs: r.pcs != null ? parseInt(String(r.pcs), 10) || 1 : 1,
                    box_charges: r.box_charges != null ? Number(r.box_charges) : 0,
                    stone_charges: r.stone_charges != null ? Number(r.stone_charges) : 0,
                    stone_wt: r.stone_wt != null ? Number(r.stone_wt) : null,
                    metal_type: r.metal_type ?? null,
                    item_code: r.item_code ?? null,
                    image_url: r.image_url ?? null,
                    attr_color: r.attr_color ?? null,
                    attr_stone: r.attr_stone ?? null,
                    fixed_price: r.fixed_price != null ? Number(r.fixed_price) : null,
                    gross_weight: r.gross_weight != null ? Number(r.gross_weight) : null,
                    bags: r.bags ?? null,
                    bag_wt: r.bag_wt != null ? Number(r.bag_wt) : null,
                    mc_rate_slab_r: r.mc_rate_slab_r != null ? Number(r.mc_rate_slab_r) : null,
                    mc_rate_slab_r1: r.mc_rate_slab_r1 != null ? Number(r.mc_rate_slab_r1) : null,
                    mc_rate_slab_w: r.mc_rate_slab_w != null ? Number(r.mc_rate_slab_w) : null,
                    mc_rate_slab_f: r.mc_rate_slab_f != null ? Number(r.mc_rate_slab_f) : null,
                    metal_slab_r_pct: r.metal_slab_r_pct != null ? Number(r.metal_slab_r_pct) : null,
                    metal_slab_r1_pct: r.metal_slab_r1_pct != null ? Number(r.metal_slab_r1_pct) : null,
                    metal_slab_w_pct: r.metal_slab_w_pct != null ? Number(r.metal_slab_w_pct) : null,
                    metal_slab_f_pct: r.metal_slab_f_pct != null ? Number(r.metal_slab_f_pct) : null,
                    chain_wt_only: r.chain_wt_only != null ? Number(r.chain_wt_only) : null,
                    pendant_wt_only: r.pendant_wt_only != null ? Number(r.pendant_wt_only) : null,
                    earring_wt_only: r.earring_wt_only != null ? Number(r.earring_wt_only) : null,
                };

                fillPieceFromPvDesign(pieceRow, pvDesign);
                await applyDesignMasterToPiece(query, req.user.id, pieceRow);

                if (isInsert) {
                    if (!pieceRow.barcode) {
                        pieceRow.barcode = await generateUniqueStockBarcode(
                            query,
                            req.user.id,
                            pieceRow,
                            new Set(),
                            barcodeSettings,
                        );
                        markPieceSystemBarcode(pieceRow);
                    }
                    if (!pieceRow.image_url) {
                        try {
                            pieceRow.image_url = await lookupCatalogImageUrl(query, {
                                barcode: pieceRow.barcode,
                                sku: pieceRow.sku,
                                style_code: pieceRow.style_code,
                                item_code: pieceRow.item_code,
                                metal_type: pieceRow.metal_type,
                            });
                        } catch {
                            /* best-effort */
                        }
                    }
                    await query(
                        `INSERT INTO reseller_erp_stock_pieces (
                            reseller_user_id, batch_id, barcode, sku, style_code, product_name,
                            size, avg_weight, purity, wastage_pct, mc_rate, mc_type, pcs,
                            box_charges, stone_charges, stone_wt, metal_type, item_code, image_url,
                            attr_color, attr_stone, fixed_price, gross_weight, bags, bag_wt,
                            mc_rate_slab_r, mc_rate_slab_r1, mc_rate_slab_w, mc_rate_slab_f,
                            metal_slab_r_pct, metal_slab_r1_pct, metal_slab_w_pct, metal_slab_f_pct, payload_json
                         ) VALUES ($1,$2::uuid,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,$33,$34::jsonb)`,
                        [
                            req.user.id,
                            batchId,
                            pieceRow.barcode,
                            pieceRow.sku,
                            pieceRow.style_code,
                            pieceRow.product_name,
                            pieceRow.size,
                            pieceRow.avg_weight,
                            pieceRow.purity,
                            pieceRow.wastage_pct,
                            pieceRow.mc_rate,
                            pieceRow.mc_type,
                            pieceRow.pcs,
                            pieceRow.box_charges,
                            pieceRow.stone_charges,
                            pieceRow.stone_wt,
                            pieceRow.metal_type,
                            pieceRow.item_code,
                            pieceRow.image_url,
                            pieceRow.attr_color,
                            pieceRow.attr_stone,
                            pieceRow.fixed_price,
                            pieceRow.gross_weight,
                            pieceRow.bags,
                            pieceRow.bag_wt,
                            pieceRow.mc_rate_slab_r,
                            pieceRow.mc_rate_slab_r1,
                            pieceRow.mc_rate_slab_w,
                            pieceRow.mc_rate_slab_f,
                            pieceRow.metal_slab_r_pct,
                            pieceRow.metal_slab_r1_pct,
                            pieceRow.metal_slab_w_pct,
                            pieceRow.metal_slab_f_pct,
                            JSON.stringify({
                                chain_wt_only: pieceRow.chain_wt_only,
                                pendant_wt_only: pieceRow.pendant_wt_only,
                                earring_wt_only: pieceRow.earring_wt_only,
                            }),
                        ],
                    );
                    if (pieceRow.item_code) itemCodes.add(String(pieceRow.item_code));
                    continue;
                }

                let imageUrl = r.image_url ?? null;
                if (!imageUrl) {
                    try {
                        imageUrl = await lookupCatalogImageUrl(query, {
                            barcode: r.barcode,
                            sku: r.sku,
                            style_code: r.style_code,
                            item_code: r.item_code,
                            metal_type: r.metal_type,
                        });
                    } catch {
                        /* best-effort */
                    }
                }
                await query(
                    `UPDATE reseller_erp_stock_pieces SET
                        barcode = COALESCE($1, barcode),
                        sku = $2, style_code = $3, product_name = $4, size = $5,
                        avg_weight = $6, purity = $7, wastage_pct = $8, mc_rate = $9,
                        mc_type = $10, pcs = $11, box_charges = $12, stone_charges = $13,
                        stone_wt = $14, metal_type = $15, item_code = $16, image_url = $17,
                        attr_color = $18, attr_stone = $19, fixed_price = $20,
                        gross_weight = $21, bags = $22, bag_wt = $23,
                        mc_rate_slab_r = $24, mc_rate_slab_r1 = $25, mc_rate_slab_w = $26, mc_rate_slab_f = $27,
                        metal_slab_r_pct = $28, metal_slab_r1_pct = $29, metal_slab_w_pct = $30, metal_slab_f_pct = $31,
                        payload_json = COALESCE(payload_json, '{}'::jsonb) || $32::jsonb,
                        updated_at = NOW()
                     WHERE id = $33 AND batch_id = $34::uuid AND reseller_user_id = $35
                       AND status <> 'sold'`,
                    [
                        pieceRow.barcode,
                        pieceRow.sku,
                        pieceRow.style_code,
                        pieceRow.product_name,
                        pieceRow.size,
                        pieceRow.avg_weight,
                        pieceRow.purity,
                        pieceRow.wastage_pct,
                        pieceRow.mc_rate,
                        pieceRow.mc_type,
                        pieceRow.pcs,
                        pieceRow.box_charges,
                        pieceRow.stone_charges,
                        pieceRow.stone_wt,
                        pieceRow.metal_type,
                        pieceRow.item_code,
                        imageUrl,
                        pieceRow.attr_color,
                        pieceRow.attr_stone,
                        pieceRow.fixed_price,
                        pieceRow.gross_weight,
                        pieceRow.bags,
                        pieceRow.bag_wt,
                        pieceRow.mc_rate_slab_r,
                        pieceRow.mc_rate_slab_r1,
                        pieceRow.mc_rate_slab_w,
                        pieceRow.mc_rate_slab_f,
                        pieceRow.metal_slab_r_pct,
                        pieceRow.metal_slab_r1_pct,
                        pieceRow.metal_slab_w_pct,
                        pieceRow.metal_slab_f_pct,
                        JSON.stringify({
                            chain_wt_only: pieceRow.chain_wt_only,
                            pendant_wt_only: pieceRow.pendant_wt_only,
                            earring_wt_only: pieceRow.earring_wt_only,
                        }),
                        id,
                        batchId,
                        req.user.id,
                    ],
                );
                if (pieceRow.item_code) itemCodes.add(String(pieceRow.item_code));
            }
            for (const ic of itemCodes) {
                await syncStockAlertCounts(query, req.user.id, ic);
            }
            await query(
                `UPDATE reseller_erp_stock_batches SET
                    row_count = (SELECT COUNT(*)::int FROM reseller_erp_stock_pieces WHERE batch_id = $1::uuid),
                    updated_at = NOW()
                 WHERE id = $1::uuid AND reseller_user_id = $2`,
                [batchId, req.user.id],
            );
            await syncPvReceivedWeightForBatch(query, req.user.id, batchId);
            const pieces = await query(
                `SELECT * FROM reseller_erp_stock_pieces
                 WHERE batch_id = $1::uuid AND reseller_user_id = $2 ORDER BY id`,
                [batchId, req.user.id],
            );
            res.json({
                success: true,
                pieces: pieces.map((r) =>
                    mapPieceForClient(r, { maskLane: req.session?.shadowUnlocked !== true }),
                ),
            });
        } catch (e) {
            console.error('erp stock rows update:', e);
            res.status(500).json({ error: e.message || 'Failed to save rows' });
        }
    });

    app.delete('/api/reseller/erp/stock-pieces/batches/:batchId', checkAuth, erpGate, requireJainavUnlockedAdmin(), async (req, res) => {
        try {
            const batchId = String(req.params.batchId || '').trim();
            const batchRows = await query(
                `SELECT id, purchase_voucher_id FROM reseller_erp_stock_batches WHERE id = $1::uuid AND reseller_user_id = $2`,
                [batchId, req.user.id],
            );
            if (!batchRows.length) return res.status(404).json({ error: 'Batch not found' });
            const batchPvId = batchRows[0].purchase_voucher_id || null;

            const sold = await query(
                `SELECT COUNT(*)::int AS n FROM reseller_erp_stock_pieces
                 WHERE batch_id = $1::uuid AND reseller_user_id = $2 AND status = 'sold'`,
                [batchId, req.user.id],
            );
            if ((sold[0]?.n ?? 0) > 0) {
                return res.status(400).json({ error: 'Cannot delete batch — some pieces are already sold.' });
            }

            const itemCodes = await query(
                `SELECT DISTINCT item_code FROM reseller_erp_stock_pieces
                 WHERE batch_id = $1::uuid AND reseller_user_id = $2 AND item_code IS NOT NULL`,
                [batchId, req.user.id],
            );

            const linkedRows = await query(
                `SELECT barcode, rfid_tag FROM reseller_erp_stock_pieces
                 WHERE batch_id = $1::uuid AND reseller_user_id = $2 AND rfid_tag IS NOT NULL`,
                [batchId, req.user.id],
            );
            await unlinkRfidRows(query, req.user.id, linkedRows);

            await query(
                `DELETE FROM reseller_erp_stock_pieces WHERE batch_id = $1::uuid AND reseller_user_id = $2`,
                [batchId, req.user.id],
            );
            await query(
                `DELETE FROM reseller_erp_stock_batches WHERE id = $1::uuid AND reseller_user_id = $2`,
                [batchId, req.user.id],
            );

            if (batchPvId) {
                await syncPvReceivedWeightFromStock(query, req.user.id, batchPvId);
            }

            for (const row of itemCodes) {
                await syncStockAlertCounts(query, req.user.id, row.item_code);
            }

            res.json({ success: true });
        } catch (e) {
            console.error('erp stock batch delete:', e);
            res.status(500).json({ error: e.message || 'Failed to delete batch' });
        }
    });

    app.delete('/api/reseller/erp/stock-pieces', checkAuth, erpGate, requireJson, requireJainavUnlockedAdmin(), async (req, res) => {
        try {
            const ids = Array.isArray(req.body.ids)
                ? req.body.ids.map((id) => parseInt(String(id), 10)).filter((n) => n > 0)
                : [];
            const itemCode = String(req.body.item_code || req.body.product_name || '').trim();
            const batchId = req.body.batch_id ? String(req.body.batch_id).trim() : null;

            if (!ids.length && !itemCode) {
                return res.status(400).json({ error: 'ids or item_code required' });
            }

            let deletedRows;
            const itemCodes = new Set();

            if (ids.length) {
                const sold = await query(
                    `SELECT COUNT(*)::int AS n FROM reseller_erp_stock_pieces
                     WHERE reseller_user_id = $1 AND id = ANY($2::int[]) AND status = 'sold'`,
                    [req.user.id, ids],
                );
                if ((sold[0]?.n ?? 0) > 0) {
                    return res.status(400).json({ error: 'Cannot delete sold pieces.' });
                }
                const codes = await query(
                    `SELECT DISTINCT item_code FROM reseller_erp_stock_pieces
                     WHERE reseller_user_id = $1 AND id = ANY($2::int[]) AND item_code IS NOT NULL`,
                    [req.user.id, ids],
                );
                for (const c of codes) itemCodes.add(c.item_code);
                deletedRows = await query(
                    `DELETE FROM reseller_erp_stock_pieces
                     WHERE reseller_user_id = $1 AND id = ANY($2::int[]) AND status <> 'sold'
                     RETURNING id, rfid_tag, barcode`,
                    [req.user.id, ids],
                );
            } else {
                const params = [req.user.id, itemCode];
                let sql = `DELETE FROM reseller_erp_stock_pieces
                           WHERE reseller_user_id = $1 AND status <> 'sold'
                             AND (item_code = $2 OR product_name ILIKE $2)`;
                if (batchId) {
                    params.push(batchId);
                    sql += ` AND batch_id = $3::uuid`;
                }
                sql += ' RETURNING id, item_code, rfid_tag, barcode';
                deletedRows = await query(sql, params);
                itemCodes.add(itemCode);
            }

            await unlinkRfidRows(query, req.user.id, deletedRows);

            for (const ic of itemCodes) {
                if (ic) await syncStockAlertCounts(query, req.user.id, ic);
            }

            if (batchId) {
                const count = await query(
                    `SELECT COUNT(*)::int AS n FROM reseller_erp_stock_pieces WHERE batch_id = $1::uuid`,
                    [batchId],
                );
                await query(
                    `UPDATE reseller_erp_stock_batches SET row_count = $1, updated_at = NOW()
                     WHERE id = $2::uuid AND reseller_user_id = $3`,
                    [count[0]?.n ?? 0, batchId, req.user.id],
                );
                await syncPvReceivedWeightForBatch(query, req.user.id, batchId);
            }

            res.json({ success: true, deleted: deletedRows.length });
        } catch (e) {
            console.error('erp stock delete:', e);
            res.status(500).json({ error: e.message || 'Failed to delete pieces' });
        }
    });

    async function findInStockPieceByBarcodeOrRfid(userId, rawCode) {
        const code = String(rawCode || '').trim();
        if (!code) return null;
        let rows = await query(
            `SELECT id, batch_id, item_code, status, rfid_tag, barcode FROM reseller_erp_stock_pieces
             WHERE reseller_user_id = $1 AND barcode = $2
             LIMIT 1`,
            [userId, code],
        );
        if (!rows.length) {
            const rfidTag = poshRfid.normalizeRfidTag(code);
            if (rfidTag) {
                rows = await query(
                    `SELECT id, batch_id, item_code, status, rfid_tag, barcode FROM reseller_erp_stock_pieces
                     WHERE reseller_user_id = $1 AND lower(rfid_tag) = lower($2)
                     LIMIT 1`,
                    [userId, rfidTag],
                );
            }
        }
        return rows[0] || null;
    }

    app.get('/api/reseller/erp/stock-pieces/resolve-tag', checkAuth, erpGate, async (req, res) => {
        try {
            const rawCode = String(req.query.code || req.query.barcode || '').trim();
            if (!rawCode) return res.status(400).json({ error: 'code required' });
            const piece = await findInStockPieceByBarcodeOrRfid(req.user.id, rawCode);
            if (!piece) {
                return res.status(404).json({
                    error: `No in-stock tag found for "${rawCode}" (try barcode or RFID tag).`,
                });
            }
            res.json({
                barcode: piece.barcode,
                rfid_tag: piece.rfid_tag || null,
                status: piece.status,
            });
        } catch (e) {
            console.error('erp stock resolve tag:', e);
            res.status(500).json({ error: e.message || 'Failed to resolve tag' });
        }
    });

    app.post('/api/reseller/erp/stock-pieces/delete-by-barcode', checkAuth, erpGate, requireJson, async (req, res) => {
        try {
            const rawCode = String(req.body.barcode || req.body.code || '').trim();
            if (!rawCode) return res.status(400).json({ error: 'barcode required' });

            const piece = await findInStockPieceByBarcodeOrRfid(req.user.id, rawCode);
            if (!piece) {
                return res.status(404).json({
                    error: `No in-stock tag found for "${rawCode}" (try barcode or RFID tag).`,
                });
            }
            if (piece.status === 'sold') {
                return res.status(400).json({ error: 'This tag is already sold and cannot be deleted.' });
            }

            if (piece.rfid_tag) {
                await unlinkRfidRows(query, req.user.id, [piece]);
            }

            await query(
                `DELETE FROM reseller_erp_stock_pieces
                 WHERE reseller_user_id = $1 AND id = $2`,
                [req.user.id, piece.id],
            );

            if (piece.item_code) {
                await syncStockAlertCounts(query, req.user.id, piece.item_code);
            }
            if (piece.batch_id) {
                const count = await query(
                    `SELECT COUNT(*)::int AS n FROM reseller_erp_stock_pieces WHERE batch_id = $1::uuid`,
                    [piece.batch_id],
                );
                await query(
                    `UPDATE reseller_erp_stock_batches SET row_count = $1, updated_at = NOW()
                     WHERE id = $2::uuid AND reseller_user_id = $3`,
                    [count[0]?.n ?? 0, piece.batch_id, req.user.id],
                );
                await syncPvReceivedWeightForBatch(query, req.user.id, piece.batch_id);
            }

            res.json({
                success: true,
                barcode: piece.barcode,
                rfid_tag: piece.rfid_tag || null,
                deleted: 1,
            });
        } catch (e) {
            console.error('erp stock delete barcode:', e);
            res.status(500).json({ error: e.message || 'Failed to delete tag' });
        }
    });

    app.post(
        '/api/reseller/erp/stock-pieces/:pieceId/link-rfid',
        checkAuth,
        erpGate,
        requireRfid,
        requireJson,
        async (req, res) => {
            try {
                const pieceId = parseInt(String(req.params.pieceId), 10);
                if (!Number.isFinite(pieceId)) {
                    return res.status(400).json({ error: 'Invalid piece id' });
                }
                const rfidTag = poshRfid.normalizeRfidTag(req.body.rfid_tag);
                if (!rfidTag) return res.status(400).json({ error: 'rfid_tag required (e.g. B0297)' });

                const rows = await query(
                    `SELECT * FROM reseller_erp_stock_pieces
                     WHERE id = $1 AND reseller_user_id = $2 LIMIT 1`,
                    [pieceId, req.user.id],
                );
                if (!rows.length) return res.status(404).json({ error: 'Stock piece not found' });
                const piece = rows[0];
                if (piece.status === 'sold') {
                    return res.status(400).json({ error: 'Cannot link RFID to a sold piece.' });
                }

                const taken = await query(
                    `SELECT id, barcode FROM reseller_erp_stock_pieces
                     WHERE reseller_user_id = $1 AND lower(rfid_tag) = lower($2)
                       AND status = 'in_stock' AND id <> $3
                     LIMIT 1`,
                    [req.user.id, rfidTag, pieceId],
                );
                if (taken.length) {
                    return res.status(409).json({
                        error: `RFID tag ${rfidTag} is already linked to barcode ${taken[0].barcode}. Unlink it first (sell or delete that tag).`,
                    });
                }

                if (piece.rfid_tag && String(piece.rfid_tag).toLowerCase() !== rfidTag.toLowerCase()) {
                    await unlinkRfidRows(query, req.user.id, [piece]);
                }

                const updated = await query(
                    `UPDATE reseller_erp_stock_pieces
                     SET rfid_tag = $1, updated_at = NOW()
                     WHERE id = $2 AND reseller_user_id = $3
                     RETURNING *`,
                    [rfidTag, pieceId, req.user.id],
                );
                const mapped = mapPiece(updated[0]);

                try {
                    await poshRfid.syncPieceLinked(query, req.user.id, mapped);
                } catch (syncErr) {
                    await query(
                        `UPDATE reseller_erp_stock_pieces SET rfid_tag = NULL, updated_at = NOW()
                         WHERE id = $1 AND reseller_user_id = $2`,
                        [pieceId, req.user.id],
                    );
                    return res.status(502).json({
                        error: syncErr.message || 'Posh RFID sync failed — tag was not saved.',
                    });
                }

                res.json({ success: true, piece: mapped });
            } catch (e) {
                console.error('erp link rfid:', e);
                res.status(500).json({ error: e.message || 'Failed to link RFID tag' });
            }
        },
    );

    app.post(
        '/api/reseller/erp/stock-pieces/:pieceId/unlink-rfid',
        checkAuth,
        erpGate,
        requireRfid,
        requireJson,
        async (req, res) => {
            try {
                const pieceId = parseInt(String(req.params.pieceId), 10);
                if (!Number.isFinite(pieceId)) {
                    return res.status(400).json({ error: 'Invalid piece id' });
                }
                const rows = await query(
                    `SELECT * FROM reseller_erp_stock_pieces
                     WHERE id = $1 AND reseller_user_id = $2 LIMIT 1`,
                    [pieceId, req.user.id],
                );
                if (!rows.length) return res.status(404).json({ error: 'Stock piece not found' });
                const piece = rows[0];
                if (!piece.rfid_tag) {
                    return res.json({ success: true, piece: mapPiece(piece) });
                }
                await unlinkRfidRows(query, req.user.id, [piece]);
                const updated = await query(
                    `UPDATE reseller_erp_stock_pieces
                     SET rfid_tag = NULL, updated_at = NOW()
                     WHERE id = $1 AND reseller_user_id = $2
                     RETURNING *`,
                    [pieceId, req.user.id],
                );
                res.json({ success: true, piece: mapPiece(updated[0]) });
            } catch (e) {
                console.error('erp unlink rfid:', e);
                res.status(500).json({ error: e.message || 'Failed to unlink RFID tag' });
            }
        },
    );

    app.get('/api/reseller/erp/rfid/lookup', checkAuth, erpGate, requireRfid, async (req, res) => {
        try {
            const q = poshRfid.normalizeRfidTag(req.query.tag || req.query.rfid || req.query.q || req.query.barcode);
            if (!q) {
                return res.status(400).json({ error: 'Scan or type an RFID tag or product barcode (e.g. B0297 or FS001)' });
            }

            let rows = await query(
                `SELECT * FROM reseller_erp_stock_pieces
                 WHERE reseller_user_id = $1 AND lower(trim(COALESCE(rfid_tag, ''))) = lower(trim($2))
                 ORDER BY CASE WHEN status = 'in_stock' THEN 0 ELSE 1 END, updated_at DESC
                 LIMIT 1`,
                [req.user.id, q],
            );
            if (rows.length) {
                return res.json({
                    found: true,
                    lookup_by: 'rfid',
                    rfid_tag: rows[0].rfid_tag,
                    barcode: rows[0].barcode,
                    piece: mapPiece(rows[0]),
                });
            }

            const rowByScan = await findStockPieceRowByScanCode(query, req.user.id, q);
            rows = rowByScan ? [rowByScan] : [];
            if (rows.length) {
                return res.json({
                    found: true,
                    lookup_by: 'barcode',
                    rfid_tag: rows[0].rfid_tag,
                    barcode: rows[0].barcode,
                    piece: mapPiece(rows[0]),
                });
            }

            res.json({ found: false, piece: null, lookup_by: null, rfid_tag: null, barcode: q, query: q });
        } catch (e) {
            console.error('erp rfid lookup:', e);
            res.status(500).json({ error: e.message || 'RFID lookup failed' });
        }
    });

    app.post('/api/reseller/erp/rfid/sync-inventory', checkAuth, erpGate, requireRfid, async (req, res) => {
        try {
            const result = await poshRfid.syncBulkInventory(query, req.user.id);
            res.json({ success: true, result });
        } catch (e) {
            console.error('erp rfid bulk sync:', e);
            res.status(500).json({ error: e.message || 'RFID inventory sync failed' });
        }
    });

    app.get('/api/reseller/erp/stock-pieces/availability', checkAuth, erpGate, async (req, res) => {
        try {
            const itemCode = String(req.query.item_code || req.query.product || '').trim();
            if (!itemCode) return res.status(400).json({ error: 'item_code required' });
            const rows = await query(
                `SELECT COUNT(*)::int AS n FROM reseller_erp_stock_pieces
                 WHERE reseller_user_id = $1 AND item_code = $2 AND status = 'in_stock'`,
                [req.user.id, itemCode],
            );
            const n = rows[0]?.n ?? 0;
            res.json({
                item_code: itemCode,
                in_stock: n,
                status: n <= 0 ? 'make_on_order' : n <= 3 ? 'low' : 'in_stock',
                label: n <= 0 ? 'Make on order' : n === 1 ? '1 piece left' : `${n} pieces left`,
            });
        } catch (e) {
            console.error('erp availability:', e);
            res.status(500).json({ error: e.message || 'Failed' });
        }
    });

    app.get('/api/reseller/erp/rates/live', checkAuth, erpGate, async (req, res) => {
        try {
            const rows = await query(
                `SELECT silver_per_gram, gold_24k_per_gram, gold_22k_per_gram, gold_18k_per_gram, updated_at
                 FROM reseller_metal_rates WHERE user_id = $1`,
                [req.user.id],
            );
            const r = rows[0];
            res.json({
                rates: r
                    ? {
                          gold_per_gram: Number(r.gold_22k_per_gram) || Number(r.gold_24k_per_gram) || 0,
                          gold_24k_per_gram: Number(r.gold_24k_per_gram) || 0,
                          gold_22k_per_gram: Number(r.gold_22k_per_gram) || 0,
                          gold_18k_per_gram: Number(r.gold_18k_per_gram) || 0,
                          silver_per_gram: Number(r.silver_per_gram) || 0,
                          platinum_per_gram: 3500,
                          updated_at: r.updated_at,
                      }
                    : { gold_per_gram: 7500, silver_per_gram: 252.2, platinum_per_gram: 3500 },
            });
        } catch (e) {
            res.json({ rates: { gold_per_gram: 7500, silver_per_gram: 252.2, platinum_per_gram: 3500 } });
        }
    });

    app.post('/api/reseller/erp/print/barcodes', checkAuth, erpGate, requireJson, async (req, res) => {
        try {
            const pieceIds = Array.isArray(req.body.piece_ids) ? req.body.piece_ids : [];
            const barcodes = Array.isArray(req.body.barcodes)
                ? req.body.barcodes.map((b) => String(b).trim()).filter(Boolean)
                : [];
            const batchId = req.body.batch_id ? String(req.body.batch_id) : null;
            let pieces = [];
            if (pieceIds.length) {
                const ids = pieceIds.map((id) => parseInt(String(id), 10)).filter((n) => n > 0);
                const rows = await query(
                    `SELECT * FROM reseller_erp_stock_pieces
                     WHERE reseller_user_id = $1 AND id = ANY($2::int[])`,
                    [req.user.id, ids],
                );
                const byId = new Map(rows.map((r) => [r.id, r]));
                pieces = ids.map((id) => byId.get(id)).filter(Boolean).map(mapPiece);
            } else if (barcodes.length) {
                const rows = await query(
                    `SELECT * FROM reseller_erp_stock_pieces
                     WHERE reseller_user_id = $1 AND lower(trim(barcode)) = ANY($2::text[])`,
                    [req.user.id, barcodes.map((b) => b.toLowerCase())],
                );
                pieces = rows.map(mapPiece);
            } else if (batchId) {
                const rows = await query(
                    `SELECT * FROM reseller_erp_stock_pieces
                     WHERE reseller_user_id = $1 AND batch_id = $2::uuid AND status = 'in_stock'
                     ORDER BY id ASC`,
                    [req.user.id, batchId],
                );
                pieces = rows.map(mapPiece);
            } else {
                return res.status(400).json({ error: 'piece_ids, barcodes, or batch_id required' });
            }
            if (!pieces.length) {
                return res.status(404).json({ error: 'No matching stock pieces found for printing' });
            }
            pieces = await enrichPiecesWithLocation(query, req.user.id, pieces);

            const repeatByPcs =
                req.body.repeat_by_pcs === true ||
                req.body.repeat_by_pcs === 1 ||
                String(req.body.repeat_by_pcs || '').trim() === '1';
            if (repeatByPcs) {
                const expanded = [];
                for (const p of pieces) {
                    if (isQtyTrackedFixedPricePiece(p)) {
                        const copies = Math.max(1, Math.floor(Number(p.pcs) || 1));
                        for (let i = 0; i < copies; i++) expanded.push(p);
                    } else {
                        expanded.push(p);
                    }
                }
                pieces = expanded;
            }

            const settingsRows = await query(
                `SELECT settings FROM reseller_erp_settings WHERE reseller_user_id = $1`,
                [req.user.id],
            );
            let settings = settingsRows[0]?.settings ?? {};
            if (typeof settings === 'string') {
                try {
                    settings = JSON.parse(settings);
                } catch {
                    settings = {};
                }
            }
            const hw = settings.hardware || {};
            const printFormats = settings.printFormats || {};
            const profile = resolvePrinterProfile(hw, req.body.printer_profile_id || null);
            const printerConfig = profileToPrinterConfig(profile);
            const usePrn = erpPrint.shouldUsePrnTemplate(profile, printFormats);

            const rawOverrides = req.body.piece_overrides && typeof req.body.piece_overrides === 'object'
                ? req.body.piece_overrides
                : {};
            const PIECE_OVERRIDE_FIELDS = [
                'avg_weight',
                'gross_weight',
                'chain_wt_only',
                'pendant_wt_only',
                'earring_wt_only',
                'bag_wt',
                'stone_charges',
                'stone_wt',
                'box_charges',
                'wastage_pct',
                'mc_rate',
                'mc_type',
                'metal_type',
                'bags',
                'purity',
                'product_name',
                'item_code',
                'style_code',
                'sku',
                'barcode',
            ];
            function mergePieceOverrides(p) {
                const ov = rawOverrides[p.id] || rawOverrides[String(p.id)] || null;
                if (!ov || typeof ov !== 'object') return p;
                const merged = { ...p };
                for (const key of PIECE_OVERRIDE_FIELDS) {
                    if (ov[key] == null || ov[key] === '') continue;
                    if (['mc_type', 'metal_type', 'bags', 'product_name', 'item_code', 'style_code', 'sku', 'barcode'].includes(key)) {
                        merged[key] = String(ov[key]).trim();
                        continue;
                    }
                    const n = Number(ov[key]);
                    if (Number.isFinite(n)) merged[key] = n;
                }
                return merged;
            }

            const prnTemplateName = erpPrint.resolveEffectiveTscPrnLayout(
                req.body.prn_template_name || profile?.prnTemplateName || null,
                profile,
            );
            const hasPrnSource =
                printFormats.labelPrnTemplate ||
                printFormats.labelPrnTemplate3Across ||
                (Array.isArray(printFormats.labelPrnRules) && printFormats.labelPrnRules.length) ||
                (Array.isArray(printFormats.labelPrn3AcrossRules) &&
                    printFormats.labelPrn3AcrossRules.length) ||
                erpPrint.DEFAULT_LABEL_PRN;

            const winPrinterName = profile?.windowsPrinter?.name || null;
            const prepared = [];
            for (const p of pieces) {
                const piece = mergePieceOverrides(p);
                const itemData = buildLabelItemData(piece, hw, profile);
                if (profile?.labelFormat === 'prn' && !hasPrnSource) {
                    prepared.push({
                        piece,
                        barcode: p.barcode,
                        piece_id: p.id,
                        error: 'PRN template missing — set it in Print formats.',
                    });
                    continue;
                }
                let tspl;
                let labelRuleName = null;
                let template = '';
                let prnLayout = null;
                if (usePrn) {
                    const rendered = erpPrint.renderPrnLabelForPiece(
                        piece,
                        hw,
                        profile,
                        printFormats,
                        prnTemplateName,
                    );
                    tspl = rendered.tspl;
                    labelRuleName = rendered.ruleName;
                    template = rendered.template || '';
                    prnLayout = rendered.prnLayout || null;
                } else if (erpPrint.isZebraLabelProfile(profile)) {
                    const rendered = erpPrint.renderPrnLabelForPiece(
                        piece,
                        hw,
                        profile,
                        {
                            ...printFormats,
                            labelZebraPrnTemplate:
                                printFormats.labelZebraPrnTemplate || erpPrint.DEFAULT_LABEL_ZPL,
                            labelUseZebraPrn: true,
                        },
                    );
                    tspl = rendered.tspl;
                    labelRuleName = rendered.ruleName;
                    template = rendered.template || '';
                    prnLayout = rendered.prnLayout || null;
                } else {
                    tspl = labelPrinter.generateTSPLLabel(itemData);
                }
                prepared.push({
                    piece,
                    barcode: p.barcode,
                    piece_id: p.id,
                    tspl,
                    template,
                    labelRuleName,
                    prnLayout,
                });
            }

            const isThreeAcross =
                erpPrint.normalizeTscPrnLayout(prnTemplateName) === erpPrint.TSC_PRN_LAYOUT_3ACROSS;
            const prnReady = prepared.filter((r) => r.tspl);
            const threeAcrossTemplate =
                printFormats.labelPrnTemplate3Across || erpPrint.DEFAULT_LABEL_PRN_3ACROSS;
            const jobs = usePrn
                ? isThreeAcross
                    ? erpPrint.batchThreeAcrossLabelRows(prnReady, threeAcrossTemplate)
                    : erpPrint.batchRenderedPrnLabels(prnReady)
                : prnReady.map((r) => ({ tspl: r.tspl, items: [r] }));

            const results = [];
            for (const row of prepared) {
                if (row.error) {
                    results.push({
                        barcode: row.barcode,
                        piece_id: row.piece_id,
                        printed: false,
                        error: row.error,
                    });
                }
            }
            const tsplJobs = [];
            for (const job of jobs) {
                const formatted = erpPrint.formatTsplLineEndings(job.tspl, winPrinterName);
                tsplJobs.push({
                    tspl: formatted,
                    barcodes: job.items.map((i) => i.barcode),
                    pieceCount: job.items.length,
                });
                let printed = false;
                let sendError = null;
                let clientPrint = false;
                let clientPrintMode = null;
                if (printerConfig?.type === 'serial') {
                    clientPrint = true;
                    clientPrintMode = 'serial';
                } else if (printerConfig?.type === 'usb') {
                    clientPrint = true;
                    clientPrintMode = 'usb';
                } else if (printerConfig?.type === 'network' && printerConfig.address) {
                    try {
                        await labelPrinter.sendRawToPrinter(formatted, printerConfig);
                        printed = true;
                    } catch (err) {
                        sendError = err.message;
                        clientPrint = true;
                    }
                } else {
                    clientPrint = true;
                }
                job.items.forEach((item, idx) => {
                    results.push({
                        barcode: item.barcode,
                        piece_id: item.piece_id,
                        printed,
                        error: idx === 0 ? sendError || undefined : undefined,
                        clientPrint,
                        clientPrintMode,
                        labelRuleName: item.labelRuleName,
                    });
                });
            }
            const clientPrintRequired = results.some((r) => r.clientPrint);
            res.json({
                success: true,
                results,
                tsplJobs,
                printerConfigured: !!printerConfig?.address,
                clientPrintRequired,
                printerProfile: profile
                    ? {
                          id: profile.id,
                          name: profile.name,
                          connection: profile.connection,
                          serial: profile.serial || null,
                          windowsPrinter: profile.windowsPrinter || null,
                      }
                    : null,
            });
        } catch (e) {
            console.error('erp print barcodes:', e);
            res.status(500).json({ error: e.message || 'Print failed' });
        }
    });

    app.post('/api/reseller/erp/print/test-label', checkAuth, erpGate, requireJson, async (req, res) => {
        try {
            const settingsRows = await query(
                `SELECT settings FROM reseller_erp_settings WHERE reseller_user_id = $1`,
                [req.user.id],
            );
            let settings = settingsRows[0]?.settings ?? {};
            if (typeof settings === 'string') {
                try {
                    settings = JSON.parse(settings);
                } catch {
                    settings = {};
                }
            }
            const hw = settings.hardware || {};
            const printFormats = settings.printFormats || {};
            const profile = resolvePrinterProfile(hw, req.body.printer_profile_id || null);
            const printerConfig = profileToPrinterConfig(profile);
            const itemData = buildTestLabelItemData(hw, profile);
            const usePrn = erpPrint.shouldUsePrnTemplate(profile, printFormats);
            const prnTemplateName = req.body.prn_template_name || profile?.prnTemplateName || null;
            let tspl;
            if (usePrn && erpPrint.isZebraLabelProfile(profile)) {
                const rendered = erpPrint.renderPrnLabelForPiece(
                    { barcode: itemData.barcode, product_name: itemData.productName },
                    hw,
                    profile,
                    {
                        ...printFormats,
                        labelZebraPrnTemplate:
                            printFormats.labelZebraPrnTemplate || erpPrint.DEFAULT_LABEL_ZPL,
                        labelUseZebraPrn: true,
                    },
                );
                tspl = rendered.tspl;
            } else if (usePrn) {
                const rendered = erpPrint.renderPrnLabelForPiece(
                    { barcode: itemData.barcode, product_name: itemData.productName },
                    hw,
                    profile,
                    printFormats,
                    prnTemplateName,
                );
                tspl = rendered.tspl;
            } else if (erpPrint.isZebraLabelProfile(profile)) {
                tspl = labelPrinter.generateZPLLabel(itemData);
            } else {
                tspl = labelPrinter.generateTSPLLabel(itemData);
            }

            if (req.body.send_to_printer && printerConfig?.type === 'network' && printerConfig.address) {
                await labelPrinter.sendRawToPrinter(tspl, printerConfig);
                return res.json({
                    printed: true,
                    message: `Test label sent to ${printerConfig.address}:${printerConfig.port || 9100}`,
                });
            }

            res.json({
                tspl: erpPrint.formatTsplLineEndings(tspl),
                clientPrint: printerConfig?.type === 'serial' || printerConfig?.type === 'usb',
                clientPrintMode: printerConfig?.type === 'usb' ? 'usb' : printerConfig?.type === 'serial' ? 'serial' : null,
                printerProfile: profile
                    ? {
                          id: profile.id,
                          name: profile.name,
                          connection: profile.connection,
                          serial: profile.serial || null,
                          windowsPrinter: profile.windowsPrinter || null,
                      }
                    : null,
            });
        } catch (e) {
            console.error('erp print test-label:', e);
            res.status(500).json({ error: e.message || 'Test print failed' });
        }
    });

    return { lookupStockPiece, markPiecesSold, markPiecesShadowLane, markPiecesShadowSold, restorePiecesFromShadowSold, restorePiecesInStock, markReturnedPiecesSoldAgain, reclassifyOfficialSoldToShadow, syncStockAlertCounts, mapPiece, mapPieceForClient, parseExcelRowToPiece, findSoldBarcodeConflicts, findOpenEstimateBarcodeConflicts };
}

module.exports = {
    ensureStockPiecesSchema,
    registerStockPieceRoutes,
    normalizeErpStockMetalType,
    lookupStockPiece,
    markPiecesSold,
    markPiecesShadowLane,
    markPiecesShadowSold,
    restorePiecesFromShadowSold,
    restorePiecesInStock,
    markReturnedPiecesSoldAgain,
    reclassifyOfficialSoldToShadow,
    mapPiece,
    mapPieceForClient,
    parseExcelRowToPiece,
    findSoldBarcodeConflicts,
    findOpenEstimateBarcodeConflicts,
    syncStockAlertCounts,
    assertStockAvailableForBillLines,
    isQtyTrackedFixedPricePiece,
    healRunningTagIntakeShadowSold,
    healOrphanSoldPiecesInBatch,
    generateUniqueStockBarcode,
    loadStockBarcodeSettings,
    isKcSystemStockBarcode,
    registerBarcodeAliases,
    findStockPieceRowByScanCode,
    normalizeScanBarcode,
    resolveScanBarcodesForStockLookup,
    markReturnedPiecesSoldAgain,
    reclassifyOfficialSoldToShadow,
    mapPiece,
    mapPieceForClient,
    parseExcelRowToPiece,
    findSoldBarcodeConflicts,
    findOpenEstimateBarcodeConflicts,
    syncStockAlertCounts,
    assertStockAvailableForBillLines,
    isQtyTrackedFixedPricePiece,
    healRunningTagIntakeShadowSold,
    healOrphanSoldPiecesInBatch,
    generateUniqueStockBarcode,
    loadStockBarcodeSettings,
    isKcSystemStockBarcode,
    registerBarcodeAliases,
};
