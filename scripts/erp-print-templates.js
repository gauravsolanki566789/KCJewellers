/**
 * ERP print templates — TSC PRN labels & Epson receipt bills.
 */

const DEFAULT_LABEL_PRN_SILVER = `
SIZE 92.5 mm, 15 mm
GAP 3 mm, 0 mm
DIRECTION 0,0
REFERENCE 0,0
OFFSET 0 mm
SET PEEL OFF
SET CUTTER OFF
SET PARTIAL_CUTTER OFF
SET TEAR ON
CLS
CODEPAGE 1252
TEXT 738,101,"ROMAN.TTF",180,1,8,"{{product_name}}"
TEXT 738,77,"ROMAN.TTF",180,1,8,"GWT:"
TEXT 666,77,"ROMAN.TTF",180,1,9,"{{gross_weight}}"
TEXT 738,53,"ROMAN.TTF",180,1,8,"NWT:"
TEXT 666,53,"ROMAN.TTF",180,1,9,"{{net_weight}}"
TEXT 530,101,"ROMAN.TTF",180,1,9,"{{barcode}}"
TEXT 530,61,"ROMAN.TTF",180,1,9,"{{company_code}}"
TEXT 530,23,"ROMAN.TTF",180,1,9,"RFID:{{rfid_tag}}"
TEXT 738,21,"ROMAN.TTF",180,1,8,"{{pcs_label}}"
QRCODE 418,68,L,2,A,180,M2,S7,"{{qr_code}}"
PRINT 1,1
`.trim();

const DEFAULT_LABEL_PRN_GOLD = `
SIZE 92.5 mm, 15 mm
GAP 3 mm, 0 mm
DIRECTION 0,0
REFERENCE 0,0
OFFSET 0 mm
SET PEEL OFF
SET CUTTER OFF
SET PARTIAL_CUTTER OFF
SET
SET TEAR ON
CLS
CODEPAGE 1252
TEXT 720,101,"ROMAN.TTF",180,1,8,"{{product_name}}"
TEXT 720,77,"ROMAN.TTF",180,1,8,"NWT:"
TEXT 648,77,"ROMAN.TTF",180,1,9,"{{net_weight}}"
TEXT 720,53,"ROMAN.TTF",180,1,8,"GWT:"
TEXT 648,53,"ROMAN.TTF",180,1,9,"{{gross_weight}}"
TEXT 720,29,"ROMAN.TTF",180,1,8,"MC:"
TEXT 648,29,"ROMAN.TTF",180,1,9,"{{mc_rate}}"
TEXT 530,101,"ROMAN.TTF",180,1,9,"{{barcode}}"
TEXT 530,61,"ROMAN.TTF",180,1,9,"{{company_code}}"
TEXT 530,23,"ROMAN.TTF",180,1,9,"RFID:{{rfid_tag}}"
TEXT 720,21,"ROMAN.TTF",180,1,8,"{{pcs_label}}"
QRCODE 418,68,L,2,A,180,M2,S7,"{{qr_code}}"
PRINT 1,1
`.trim();

const DEFAULT_LABEL_PRN_SILVER_EXTRAS = `
SIZE 92.5 mm, 15 mm
GAP 3 mm, 0 mm
DIRECTION 0,0
REFERENCE 0,0
OFFSET 0 mm
SET PEEL OFF
SET CUTTER OFF
SET PARTIAL_CUTTER OFF
SET TEAR ON
CLS
CODEPAGE 1252
TEXT 738,101,"ROMAN.TTF",180,1,8,"{{product_name}}"
TEXT 738,77,"ROMAN.TTF",180,1,8,"GWT:"
TEXT 666,77,"ROMAN.TTF",180,1,9,"{{gross_weight}}"
TEXT 738,53,"ROMAN.TTF",180,1,8,"NWT:"
TEXT 666,53,"ROMAN.TTF",180,1,9,"{{net_weight}}"
TEXT 738,29,"ROMAN.TTF",180,1,8,"V.A:"
TEXT 666,29,"ROMAN.TTF",180,1,9,"{{wastage_pct}}"
TEXT 530,101,"ROMAN.TTF",180,1,9,"{{barcode}}"
TEXT 530,61,"ROMAN.TTF",180,1,9,"{{company_code}}"
TEXT 530,23,"ROMAN.TTF",180,1,9,"RFID:{{rfid_tag}}"
TEXT 738,21,"ROMAN.TTF",180,1,8,"{{pcs_label}}"
QRCODE 418,68,L,2,A,180,M2,S7,"{{qr_code}}"
PRINT 1,1
`.trim();

/** Legacy alias — silver standard layout. */
const DEFAULT_LABEL_PRN = DEFAULT_LABEL_PRN_SILVER;

/**
 * TSC 3-across sheet (same TTP-244, different media).
 * Layout numbers live in the PRN (COLUMNS, COLUMN_PITCH, SIZE, GAP, x,y) — not in JS.
 */
const DEFAULT_LABEL_PRN_3ACROSS = `
COLUMNS 3
COLUMN_PITCH 34.67 mm
SIZE 104 mm, 22 mm
GAP 3 mm, 0 mm
DIRECTION 0,0
REFERENCE 0,0
OFFSET 0 mm
SET PEEL OFF
SET CUTTER OFF
SET PARTIAL_CUTTER OFF
SET TEAR ON
CLS
CODEPAGE 1252
TEXT 268,152,"ROMAN.TTF",180,1,8,"{{product_name_short}}"
TEXT 268,118,"ROMAN.TTF",180,1,7,"GWT:{{gross_weight}}"
TEXT 268,84,"ROMAN.TTF",180,1,7,"NWT:{{net_weight}}"
TEXT 268,50,"ROMAN.TTF",180,1,7,"Pcs:{{pcs_label}}"
TEXT 168,152,"ROMAN.TTF",180,1,7,"{{barcode}}"
QRCODE 168,106,L,2,A,180,"{{qr_code}}"
TEXT 168,36,"ROMAN.TTF",180,1,8,"{{company_code}}"
PRINT 1,1
`.trim();

const TSC_PRN_LAYOUT_STANDARD = 'standard';
const TSC_PRN_LAYOUT_3ACROSS = 'tsc-3across';

function resolveEffectiveTscPrnLayout(prnTemplateName, profile) {
    const fromBody = prnTemplateName ? normalizeTscPrnLayout(prnTemplateName) : null;
    const fromProfile = profile?.prnTemplateName
        ? normalizeTscPrnLayout(profile.prnTemplateName)
        : null;
    const nameHint =
        profile?.name && /3.?across/i.test(profile.name) ? TSC_PRN_LAYOUT_3ACROSS : null;

    if (fromBody === TSC_PRN_LAYOUT_3ACROSS) return TSC_PRN_LAYOUT_3ACROSS;
    if (fromProfile === TSC_PRN_LAYOUT_3ACROSS || nameHint === TSC_PRN_LAYOUT_3ACROSS) {
        return TSC_PRN_LAYOUT_3ACROSS;
    }
    return fromBody || fromProfile || TSC_PRN_LAYOUT_STANDARD;
}

function normalizeTscPrnLayout(raw) {
    const s = String(raw || '')
        .trim()
        .toLowerCase()
        .replace(/[\s-]+/g, '_');
    if (
        s === 'tsc_3across' ||
        s === 'tsc3across' ||
        s === '3across' ||
        s === '3_across' ||
        s === 'three_across'
    ) {
        return TSC_PRN_LAYOUT_3ACROSS;
    }
    return TSC_PRN_LAYOUT_STANDARD;
}

/** Zebra GC420t — single-line ZPL (.prn export). Do not run TSPL line-break repair on this. */
const DEFAULT_LABEL_ZPL =
    'CT~~CD,~CC^~CT~^XA~TA000~JSN^LT0^MNW^MTT^PON^PMN^LH0,0^JMA^PR2,2~SD15^JUS^LRN^CI0^XZ^XA^MMT^PW280^LL0120^LS0^BY1,3,46^FT9,97^BCN,,N,N^FD{{barcode}}^FS^FT25,33^A0N,14,14^FH^FD{{product_name}}^FS^FT20,50^A0N,17,16^FH^FD{{company_code}}^FS^FT156,40^A0N,23,24^FH^FDWT:{{gross_weight}}^FS^FT158,68^A0N,23,24^FH^FDPCS:{{pcs_label}}^FS^FT150,102^A0N,23,24^FH^FDMY925 {{net_weight}}^FS^FT157,120^A0N,22,21^FH^FDInc:{{size}}^FS^FT20,120^A0N,23,21^FH^FD{{barcode}}^FS^PQ1,0,1,Y^XZ';

function isZplLabelTemplate(raw) {
    return /\^XA|\^XZ|\^FO|\^FT|\^BY|\^BCN|\^FD|\^PQ|\^A0/i.test(String(raw || ''));
}

function isZebraLabelProfile(profile) {
    if (profile?.labelFormat === 'zpl') return true;
    const blob = `${profile?.name || ''} ${profile?.windowsPrinter?.name || ''}`;
    return /Zebra|ZDesigner|GC420|EPL/i.test(blob);
}

function isTvsLp46LabelProfile(profile) {
    if (profile?.labelFormat === 'tvs') return true;
    const blob = `${profile?.name || ''} ${profile?.windowsPrinter?.name || ''}`;
    return /LP\s*46|LP46|TVS.*NEO|NEO.*TPS|LP\s*46\s*NEO/i.test(blob);
}

function migrateLabelTvsLp46PrnRules(pf) {
    const raw = pf?.labelTvsLp46PrnRules;
    if (!Array.isArray(raw) || !raw.length) return [];
    return raw
        .map((rule) => ({
            id: String(rule.id || newRuleId()),
            name: String(rule.name || 'Label rule').trim() || 'Label rule',
            enabled: rule.enabled !== false,
            priority: Number(rule.priority) || 0,
            metalTypes: Array.isArray(rule.metalTypes)
                ? rule.metalTypes.map((t) => String(t).trim()).filter(Boolean)
                : [],
            requireAny: normalizeLabelRuleFieldList(rule.requireAny),
            requireAll: normalizeLabelRuleFieldList(rule.requireAll),
            requireNone: normalizeLabelRuleFieldList(rule.requireNone),
            template: normalizePrnTemplate(
                rule.template || pf.labelTvsLp46PrnTemplate || pf.labelPrnTemplate || DEFAULT_LABEL_PRN,
            ),
        }))
        .sort((a, b) => (b.priority || 0) - (a.priority || 0));
}

function resolveLabelTvsLp46PrnTemplate(piece, printFormats) {
    const pf = printFormats || {};
    const rules = migrateLabelTvsLp46PrnRules(pf);
    for (const rule of rules) {
        if (ruleMatchesPiece(piece, rule)) {
            return {
                template: normalizePrnTemplate(
                    rule.template ||
                        pf.labelTvsLp46PrnTemplate ||
                        pf.labelPrnTemplate ||
                        DEFAULT_LABEL_PRN,
                ),
                ruleId: rule.id,
                ruleName: rule.name,
            };
        }
    }
    return {
        template: normalizePrnTemplate(
            pf.labelTvsLp46PrnTemplate || pf.labelPrnTemplate || DEFAULT_LABEL_PRN,
        ),
        ruleId: null,
        ruleName: 'Default',
    };
}

/** Map Zebra Designer / third-party angle-bracket fields to ERP {{placeholders}}. */
function migrateZplPlaceholders(raw) {
    let s = String(raw || '');
    const pairs = [
        ['TAGNO_ALPHA', 'barcode'],
        ['TAGNO', 'barcode'],
        ['INAME', 'product_name'],
        ['DESIGN', 'company_code'],
        ['GROSS', 'gross_weight'],
        ['QTY', 'pcs_label'],
        ['SIZENORMAL', 'size'],
        ['MC', 'net_weight'],
    ];
    for (const [tag, key] of pairs) {
        s = s.replace(new RegExp(`<${tag}>`, 'gi'), `{{${key}}}`);
    }
    return s;
}

function sanitizeZplControlChars(raw) {
    return String(raw || '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
}

function preserveZplTemplate(raw) {
    return sanitizeZplControlChars(migrateZplPlaceholders(String(raw || '')))
        .replace(/\r\n/g, '\n')
        .replace(/\r/g, '\n')
        .split('\n')
        .map((line) => line.trimEnd())
        .join('\n')
        .trim();
}

function zebraEplDriverNeedsZplWake(windowsPrinterName) {
    return /EPL/i.test(String(windowsPrinterName || ''));
}

const DEFAULT_LABEL_PRN_MRP = `
SIZE 92.5 mm, 15 mm
GAP 3 mm, 0 mm
DIRECTION 0,0
REFERENCE 0,0
OFFSET 0 mm
SET PEEL OFF
SET CUTTER OFF
SET PARTIAL_CUTTER OFF
SET TEAR ON
CLS
CODEPAGE 1252
TEXT 738,101,"ROMAN.TTF",180,1,8,"{{product_name}}"
TEXT 738,77,"ROMAN.TTF",180,1,8,"MRP:"
TEXT 666,77,"ROMAN.TTF",180,1,9,"{{fixed_price}}"
TEXT 530,101,"ROMAN.TTF",180,1,9,"{{barcode}}"
TEXT 530,61,"ROMAN.TTF",180,1,9,"{{company_code}}"
TEXT 530,23,"ROMAN.TTF",180,1,9,"RFID:{{rfid_tag}}"
QRCODE 418,68,L,2,A,180,M2,S7,"{{qr_code}}"
PRINT 1,1
`.trim();

const LABEL_RULE_FIELD_KEYS = [
    'gross_weight',
    'net_weight',
    'bag_wt',
    'stone_charges',
    'stone_wt',
    'wastage_pct',
    'mc_rate',
    'bags',
    'box_charges',
    'box_code',
    'box_name',
    'fixed_price',
    'rfid_tag',
    'pcs_gt_1',
];

function newRuleId() {
    return `rule-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function normalizeLabelRuleFieldKey(field) {
    const f = String(field || '').trim();
    if (f === 'avg_weight' || f === 'weight_gm') return 'net_weight';
    return f;
}

function normalizeLabelRuleFieldList(list) {
    if (!Array.isArray(list)) return [];
    return list.map((f) => normalizeLabelRuleFieldKey(f)).filter(Boolean);
}

function buildDefaultLabelPrnRules(fallbackTemplate) {
    const silverFallback = normalizePrnTemplate(fallbackTemplate || DEFAULT_LABEL_PRN_SILVER);
    return [
        {
            id: 'mrp-only',
            name: 'MRP / fixed price (no weight)',
            enabled: true,
            priority: 40,
            metalTypes: [],
            requireAny: ['fixed_price'],
            requireAll: [],
            requireNone: ['gross_weight', 'net_weight'],
            template: DEFAULT_LABEL_PRN_MRP,
        },
        {
            id: 'silver-extras',
            name: 'Silver · gross / bag / stone',
            enabled: true,
            priority: 30,
            metalTypes: ['SILVER'],
            requireAny: ['gross_weight', 'bag_wt', 'stone_charges'],
            requireAll: [],
            requireNone: [],
            template: DEFAULT_LABEL_PRN_SILVER_EXTRAS,
        },
        {
            id: 'gold',
            name: 'Gold',
            enabled: true,
            priority: 20,
            metalTypes: ['GOLD'],
            requireAny: [],
            requireAll: [],
            requireNone: [],
            template: DEFAULT_LABEL_PRN_GOLD,
        },
        {
            id: 'silver-standard',
            name: 'Silver · standard',
            enabled: true,
            priority: 10,
            metalTypes: ['SILVER'],
            requireAny: ['net_weight', 'mc_rate'],
            requireAll: [],
            requireNone: [],
            template: silverFallback,
        },
    ];
}

function normalizeMetalType(raw) {
    return String(raw || '')
        .trim()
        .toUpperCase()
        .replace(/\s+/g, ' ');
}

function metalTypeMatches(piece, metalTypes) {
    if (!Array.isArray(metalTypes) || !metalTypes.length) return true;
    const m = normalizeMetalType(piece?.metal_type);
    if (!m) return false;
    return metalTypes.some((t) => {
        const T = normalizeMetalType(t);
        if (!T) return false;
        if (m === T) return true;
        if (m.includes(T) || T.includes(m)) return true;
        if (T === 'GOLD' && m.includes('GOLD')) return true;
        if (T === 'SILVER' && m.includes('SILVER')) return true;
        return false;
    });
}

function pieceFieldHasValue(piece, field) {
    if (!piece || !field) return false;
    if (field === 'pcs_gt_1') {
        return (Number(piece.pcs) || 1) > 1;
    }
    if (field === 'rfid_tag') {
        const tag = piece.rfid_tag ?? piece.tag_no;
        return tag != null && String(tag).trim().length > 0;
    }
    if (field === 'net_weight') {
        const keys = ['net_weight', 'avg_weight', 'weight_gm'];
        for (const k of keys) {
            const v = piece[k];
            if (v == null || v === '') continue;
            const n = Number(v);
            if (Number.isFinite(n) && n > 0) return true;
        }
        return false;
    }
    const v = piece[field];
    if (v == null || v === '') return false;
    if (typeof v === 'number') return Number.isFinite(v) && v !== 0;
    const s = String(v).trim();
    if (!s) return false;
    const n = Number(s);
    if (Number.isFinite(n) && n === 0) return false;
    return true;
}

function ruleMatchesPiece(piece, rule) {
    if (!rule || rule.enabled === false) return false;
    if (!metalTypeMatches(piece, rule.metalTypes)) return false;
    for (const f of rule.requireAll || []) {
        if (!pieceFieldHasValue(piece, f)) return false;
    }
    /** requireAny: every listed field must have a value (AND), despite legacy property name. */
    const matchAll = rule.requireAny || [];
    for (const f of matchAll) {
        if (!pieceFieldHasValue(piece, f)) return false;
    }
    for (const f of rule.requireNone || []) {
        if (pieceFieldHasValue(piece, f)) return false;
    }
    return true;
}

function migrateLabelPrnRules(printFormats) {
    const pf = printFormats || {};
    const raw = pf.labelPrnRules;
    if (!Array.isArray(raw) || !raw.length) return [];
    return raw
        .map((rule) => ({
            id: String(rule.id || newRuleId()),
            name: String(rule.name || 'Label rule').trim() || 'Label rule',
            enabled: rule.enabled !== false,
            priority: Number(rule.priority) || 0,
            metalTypes: Array.isArray(rule.metalTypes)
                ? rule.metalTypes.map((t) => String(t).trim()).filter(Boolean)
                : [],
            requireAny: normalizeLabelRuleFieldList(rule.requireAny),
            requireAll: normalizeLabelRuleFieldList(rule.requireAll),
            requireNone: normalizeLabelRuleFieldList(rule.requireNone),
            template: normalizePrnTemplate(rule.template || pf.labelPrnTemplate || DEFAULT_LABEL_PRN),
        }))
        .map((rule) => {
            const namedPcs = /pcs\s*greater\s*than\s*1/i.test(rule.name);
            const requireAll = [...(rule.requireAll || [])];
            if (namedPcs && !requireAll.includes('pcs_gt_1')) requireAll.push('pcs_gt_1');
            let template = rule.template;
            if (!/\{\{\s*pcs/i.test(template)) {
                template = template.replace(
                    /TEXT 738,21,"ROMAN\.TTF",180,1,8,""/,
                    'TEXT 738,21,"ROMAN.TTF",180,1,8,"{{pcs_label}}"',
                );
                template = template.replace(
                    /TEXT 720,21,"ROMAN\.TTF",180,1,8,""/,
                    'TEXT 720,21,"ROMAN.TTF",180,1,8,"{{pcs_label}}"',
                );
                if (namedPcs && !/\{\{\s*pcs/i.test(template)) {
                    template = template.replace(
                        /PRINT 1,1\s*$/m,
                        'TEXT 400,21,"ROMAN.TTF",180,1,8,"{{pcs_label}}"\nPRINT 1,1',
                    );
                }
            }
            return { ...rule, requireAll, template };
        })
        .sort((a, b) => (b.priority || 0) - (a.priority || 0));
}

function migrateLabelPrn3AcrossRules(printFormats) {
    const pf = printFormats || {};
    const raw = pf.labelPrn3AcrossRules;
    if (!Array.isArray(raw) || !raw.length) return [];
    return raw
        .map((rule) => ({
            id: String(rule.id || newRuleId()),
            name: String(rule.name || 'Label rule').trim() || 'Label rule',
            enabled: rule.enabled !== false,
            priority: Number(rule.priority) || 0,
            metalTypes: Array.isArray(rule.metalTypes)
                ? rule.metalTypes.map((t) => String(t).trim()).filter(Boolean)
                : [],
            requireAny: normalizeLabelRuleFieldList(rule.requireAny),
            requireAll: normalizeLabelRuleFieldList(rule.requireAll),
            requireNone: normalizeLabelRuleFieldList(rule.requireNone),
            template: normalizePrnTemplateWithFallback(
                rule.template || pf.labelPrnTemplate3Across || DEFAULT_LABEL_PRN_3ACROSS,
                DEFAULT_LABEL_PRN_3ACROSS,
            ),
        }))
        .sort((a, b) => (b.priority || 0) - (a.priority || 0));
}

function migrateLabelZebraPrnRules(printFormats) {
    const pf = printFormats || {};
    const raw = pf.labelZebraPrnRules;
    if (!Array.isArray(raw) || !raw.length) return [];
    return raw
        .map((rule) => ({
            id: String(rule.id || newRuleId()),
            name: String(rule.name || 'Label rule').trim() || 'Label rule',
            enabled: rule.enabled !== false,
            priority: Number(rule.priority) || 0,
            metalTypes: Array.isArray(rule.metalTypes)
                ? rule.metalTypes.map((t) => String(t).trim()).filter(Boolean)
                : [],
            requireAny: normalizeLabelRuleFieldList(rule.requireAny),
            requireAll: normalizeLabelRuleFieldList(rule.requireAll),
            requireNone: normalizeLabelRuleFieldList(rule.requireNone),
            template: normalizeLabelTemplate(
                rule.template || pf.labelZebraPrnTemplate || DEFAULT_LABEL_ZPL,
                'zpl',
            ),
        }))
        .sort((a, b) => (b.priority || 0) - (a.priority || 0));
}

function normalizeLabelTemplate(raw, engine) {
    const preserved = preservePrnTemplate(raw);
    if (!preserved.trim()) {
        return engine === 'zpl' ? DEFAULT_LABEL_ZPL : DEFAULT_LABEL_PRN;
    }
    if (engine === 'zpl' || isZplLabelTemplate(preserved)) {
        return preserveZplTemplate(preserved);
    }
    return normalizePrnTemplate(preserved);
}

function resolveLabelPrnTemplate(piece, printFormats, profile, prnTemplateName) {
    const pf = printFormats || {};
    const layout = normalizeTscPrnLayout(prnTemplateName || profile?.prnTemplateName);
    if (layout === TSC_PRN_LAYOUT_3ACROSS) {
        const rules = migrateLabelPrn3AcrossRules(pf);
        for (const rule of rules) {
            if (ruleMatchesPiece(piece, rule)) {
                return {
                    template: normalizePrnTemplateWithFallback(
                        rule.template || pf.labelPrnTemplate3Across || DEFAULT_LABEL_PRN_3ACROSS,
                        DEFAULT_LABEL_PRN_3ACROSS,
                    ),
                    ruleId: rule.id,
                    ruleName: rule.name,
                    prnLayout: layout,
                };
            }
        }
        return {
            template: normalizePrnTemplateWithFallback(
                pf.labelPrnTemplate3Across || DEFAULT_LABEL_PRN_3ACROSS,
                DEFAULT_LABEL_PRN_3ACROSS,
            ),
            ruleId: null,
            ruleName: 'TSC 3-across',
            prnLayout: layout,
        };
    }
    const rules = migrateLabelPrnRules(pf);
    for (const rule of rules) {
        if (ruleMatchesPiece(piece, rule)) {
            return {
                template: normalizePrnTemplate(rule.template || pf.labelPrnTemplate || DEFAULT_LABEL_PRN),
                ruleId: rule.id,
                ruleName: rule.name,
                prnLayout: TSC_PRN_LAYOUT_STANDARD,
            };
        }
    }
    return {
        template: normalizePrnTemplate(pf.labelPrnTemplate || DEFAULT_LABEL_PRN),
        ruleId: null,
        ruleName: 'Default',
        prnLayout: TSC_PRN_LAYOUT_STANDARD,
    };
}

function resolveLabelZebraPrnTemplate(piece, printFormats) {
    const pf = printFormats || {};
    const rules = migrateLabelZebraPrnRules(pf);
    for (const rule of rules) {
        if (ruleMatchesPiece(piece, rule)) {
            return {
                template: normalizeLabelTemplate(
                    rule.template || pf.labelZebraPrnTemplate || DEFAULT_LABEL_ZPL,
                    'zpl',
                ),
                ruleId: rule.id,
                ruleName: rule.name,
            };
        }
    }
    return {
        template: normalizeLabelTemplate(pf.labelZebraPrnTemplate || DEFAULT_LABEL_ZPL, 'zpl'),
        ruleId: null,
        ruleName: 'Default',
    };
}

const DEFAULT_BILL_TEMPLATE = `
================================
{{shop_name}}
{{shop_address}}
Ph: {{shop_phone}}
GSTIN: {{shop_gstin}}
================================
TAX INVOICE
Bill: {{bill_number}}
Date: {{bill_date}}
Slab: {{rate_slab}}
--------------------------------
Customer: {{customer_name}}
Mobile: {{customer_mobile}}
GSTIN: {{customer_gst}}
--------------------------------
{{lines_table}}
--------------------------------
Items: {{item_count}}
Gold rate: Rs.{{gold_rate}}/g
Silver rate: Rs.{{silver_rate}}/g
--------------------------------
TOTAL: Rs. {{total}}
MC discount: Rs. {{mc_discount}}
Cash discount: Rs. {{cash_discount}}
Total discount: Rs. {{total_discount}}
Collected: Rs. {{collected_amount}}
Advance: Rs. {{advance_paid}}
Balance: Rs. {{balance}}
================================
Thank you — visit again!
`.trim();

const DEFAULT_ESTIMATE_TEMPLATE_GOLD = `
================================
{{shop_name}}
{{shop_address}}
Ph: {{shop_phone}}
GSTIN: {{shop_gstin}}
================================
GOLD ESTIMATE
Estimate: {{bill_number}}
Date: {{bill_date}}
Slab: {{rate_slab}}

--------------------------------
Customer: {{customer_name}}
Mobile: {{customer_mobile}}
Address: {{customer_address}}
--------------------------------
{{lines_table}}
--------------------------------
Items: {{item_count}}
Gold rate: Rs.{{gold_rate}}/g
Silver rate: Rs.{{silver_rate}}/g
--------------------------------
ESTIMATE TOTAL: Rs. {{total}}
MC discount: Rs. {{mc_discount}}
Cash discount: Rs. {{cash_discount}}
Total discount: Rs. {{total_discount}}
Advance: Rs. {{advance_paid}}
Balance: Rs. {{balance}}
================================
Rates subject to change.
This is an estimate, not a tax invoice.
`.trim();

const DEFAULT_ESTIMATE_TEMPLATE_SILVER = `
================================
{{shop_name}}
{{shop_address}}
Ph: {{shop_phone}}
GSTIN: {{shop_gstin}}
================================
SILVER ESTIMATE
Estimate: {{bill_number}}
Date: {{bill_date}}
Slab: {{rate_slab}}

--------------------------------
Customer: {{customer_name}}
Mobile: {{customer_mobile}}
Address: {{customer_address}}
--------------------------------
{{lines_table}}
--------------------------------
{{savings_block}}
Items: {{item_count}}
Silver rate: Rs.{{silver_rate}}/g (live Rs.{{live_silver_rate}}/g)
--------------------------------
ESTIMATE TOTAL: Rs. {{total}}
MC discount: Rs. {{mc_discount}}
Cash discount: Rs. {{cash_discount}}
Total discount: Rs. {{total_discount}}
Advance: Rs. {{advance_paid}}
Balance: Rs. {{balance}}
================================
Rates subject to change.
This is an estimate, not a tax invoice.

Note: Epson "Generate estimate" uses a separate
ROUGH ESTIMATE layout (weight, Rate/Gm, MC total,
CGST/SGST). Silver items omit purity/karat.
`.trim();

const DEFAULT_ESTIMATE_SHEET_TEMPLATE = `
PAPER A5
MARGIN_MM 10
FONT_PT 9
FONT Courier New
{{estimate_body}}
`.trim();

function preserveBillTemplate(raw) {
    return preservePrnTemplate(raw);
}

function repairCollapsedBillTemplate(raw) {
    const preserved = preserveBillTemplate(raw);
    if (!preserved.trim()) return preserved;
    if (preserved.includes('\n')) return preserved;

    let s = preserved;
    s = s.replace(/={8,}/g, '\n$&\n');
    s = s.replace(/-{8,}/g, '\n$&\n');
    const breaks = [
        'TAX INVOICE',
        'GOLD ESTIMATE',
        'SILVER ESTIMATE',
        'Bill:',
        'Estimate:',
        'Date:',
        'Slab:',
        'Customer:',
        'Mobile:',
        'Address:',
        'GSTIN:',
        'Ph:',
        'Items:',
        'Gold rate:',
        'Silver rate:',
        'TOTAL:',
        'ESTIMATE TOTAL:',
        'MC discount:',
        'Cash discount:',
        'Total discount:',
        'Collected:',
        'Advance:',
        'Balance:',
        'Rates subject',
        'Thank you',
        'This is an estimate',
        '{{lines_table}}',
    ];
    for (const token of breaks) {
        s = s.split(token).join(`\n${token}`);
    }
    return s
        .split('\n')
        .map((l) => l.trimEnd())
        .join('\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

function applyBillTemplatePreservation(raw, fallback) {
    const preserved = preserveBillTemplate(raw);
    if (!preserved.trim()) return fallback;
    return repairCollapsedBillTemplate(preserved);
}

function migratePrintFormats(raw) {
    const pf = { ...(raw || {}) };
    if (pf.labelPrnTemplate3Across != null && String(pf.labelPrnTemplate3Across).trim()) {
        pf.labelPrnTemplate3Across = normalizePrnTemplateWithFallback(
            pf.labelPrnTemplate3Across,
            DEFAULT_LABEL_PRN_3ACROSS,
        );
    } else if (pf.labelPrnTemplate3Across == null || !String(pf.labelPrnTemplate3Across).trim()) {
        pf.labelPrnTemplate3Across = DEFAULT_LABEL_PRN_3ACROSS;
    }
    if (Array.isArray(pf.labelPrn3AcrossRules) && pf.labelPrn3AcrossRules.length) {
        pf.labelPrn3AcrossRules = migrateLabelPrn3AcrossRules(pf);
    }
    if (pf.billTemplate?.trim()) {
        pf.billTemplate = applyBillTemplatePreservation(pf.billTemplate, DEFAULT_BILL_TEMPLATE);
    } else {
        pf.billTemplate = DEFAULT_BILL_TEMPLATE;
    }
    if (pf.estimateTemplateGold?.trim()) {
        pf.estimateTemplateGold = applyBillTemplatePreservation(
            pf.estimateTemplateGold,
            DEFAULT_ESTIMATE_TEMPLATE_GOLD,
        );
    } else {
        pf.estimateTemplateGold = DEFAULT_ESTIMATE_TEMPLATE_GOLD;
    }
    if (pf.estimateTemplateSilver?.trim()) {
        pf.estimateTemplateSilver = applyBillTemplatePreservation(
            pf.estimateTemplateSilver,
            DEFAULT_ESTIMATE_TEMPLATE_SILVER,
        );
    } else {
        pf.estimateTemplateSilver = DEFAULT_ESTIMATE_TEMPLATE_SILVER;
    }
    if (pf.estimateSheetTemplate?.trim()) {
        pf.estimateSheetTemplate = preserveBillTemplate(pf.estimateSheetTemplate);
    } else {
        pf.estimateSheetTemplate = DEFAULT_ESTIMATE_SHEET_TEMPLATE;
    }
    if (!pf.defaultQuoteOutputMode) pf.defaultQuoteOutputMode = 'pdf';
    if (pf.goldSlabRShowMc == null) pf.goldSlabRShowMc = true;
    if (!pf.estimatePrintMode) pf.estimatePrintMode = 'rough';
    if (pf.estimateDuplicateCopy == null) pf.estimateDuplicateCopy = true;
    return pf;
}

function resolveEstimateTemplateForBill(lines, printFormats) {
    const pf = migratePrintFormats(printFormats);
    const list = lines || [];
    let gold = 0;
    let silver = 0;
    for (const line of list) {
        const metal = String(line?.metal_type || '').toLowerCase();
        if (metal.startsWith('gold')) gold += 1;
        else silver += 1;
    }
    if (gold > 0 && silver === 0) return pf.estimateTemplateGold || DEFAULT_ESTIMATE_TEMPLATE_GOLD;
    if (silver > 0 && gold === 0) return pf.estimateTemplateSilver || DEFAULT_ESTIMATE_TEMPLATE_SILVER;
    return gold >= silver
        ? pf.estimateTemplateGold || DEFAULT_ESTIMATE_TEMPLATE_GOLD
        : pf.estimateTemplateSilver || DEFAULT_ESTIMATE_TEMPLATE_SILVER;
}

function tsplSafe(value) {
    return String(value ?? '')
        .replace(/"/g, "'")
        .replace(/\r?\n/g, ' ')
        .trim();
}

/** Payload for TSPL QRCODE — strip chars that make older TSC firmware skip the symbol silently. */
function tsplQrContent(raw) {
    let s = String(raw ?? '').trim().toUpperCase();
    if (!s) return '';
    s = s.replace(/[()]/g, '').replace(/\s+/g, '');
    s = s.replace(/"/g, "'");
    return s.slice(0, 120);
}

function preservePrnTemplate(raw) {
    if (raw == null) return '';
    return String(raw).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

/** Merge `"{{\nbarcode}}"` → `"{{barcode}}"` after bad PRN repair split placeholders. */
function fixSplitTemplatePlaceholders(raw) {
    return String(raw || '')
        .replace(/"\{\{\s*\n\s*([\w.]+)\s*\}\}"/g, '"{{$1}}"')
        .replace(/,\s*"\{\{\s*\n\s*([\w.]+)\s*\}\}"/g, ',"{{$1}}"')
        .replace(/\{\{\s*\n\s*([\w.]+)\s*\}\}/g, '{{$1}}');
}

function shieldTemplatePlaceholders(raw) {
    const tokens = [];
    const out = String(raw || '').replace(/\{\{([\w.]+)\}\}/g, (_m, key) => {
        const id = tokens.length;
        tokens.push(`{{${key}}}`);
        return `\u0000KCPL${id}\u0000`;
    });
    return { out, tokens };
}

function unshieldTemplatePlaceholders(raw, tokens) {
    let out = String(raw || '');
    for (let id = 0; id < tokens.length; id += 1) {
        out = out.split(`\u0000KCPL${id}\u0000`).join(tokens[id]);
    }
    return out;
}

function repairCorruptedPrnTemplate(raw) {
    let s = fixSplitTemplatePlaceholders(preservePrnTemplate(raw)).trim();
    if (!s) return DEFAULT_LABEL_PRN;

    const shield = shieldTemplatePlaceholders(s);
    s = shield.out;

    s = s.replace(/SET PEEL OFFSET/gi, 'SET PEEL OFF\nSET');
    s = s.replace(/SET CUTTER OFFSET/gi, 'SET CUTTER OFF\nSET');
    s = s.replace(/SET PARTIAL_CUTTER OFFSET/gi, 'SET PARTIAL_CUTTER OFF\nSET');
    s = s.replace(/TEAR ON\s*CLS/gi, 'SET TEAR ON\nCLS');
    s = s.replace(/(\d)\s*mm\s*([A-Z])/gi, '$1 mm\n$2');
    s = s.replace(/0,0\s*([A-Z])/g, '0,0\n$1');
    s = s.replace(/ON\s*CLS/gi, 'ON\nCLS');
    s = s.replace(/CLS\s*CODEPAGE/gi, 'CLS\nCODEPAGE');
    s = s.replace(/1252\s*TEXT/gi, '1252\nTEXT');
    s = s.replace(/"\s*TEXT/gi, '"\nTEXT');
    s = s.replace(/"\s*QRCODE/gi, '"\nQRCODE');
    s = s.replace(/"\s*""\s*TEXT/gi, '""\nTEXT');
    s = s.replace(/^\s*SET\s*$/gim, '');

    const cmds = [
        'SIZE',
        'GAP',
        'DIRECTION',
        'REFERENCE',
        'OFFSET',
        'SET PEEL OFF',
        'SET CUTTER OFF',
        'SET PARTIAL_CUTTER OFF',
        'SET TEAR ON',
        'CLS',
        'CODEPAGE',
        'TEXT',
        'QRCODE',
        'BARCODE',
        'PRINT',
    ];
    for (const cmd of cmds) {
        const esc = cmd.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+');
        if (cmd === 'BARCODE') {
            s = s.replace(/(?<!\n)(BARCODE)\s+(?=\d)/gi, '\n$1 ');
            continue;
        }
        s = s.replace(new RegExp(`(?<!\\n)(${esc})`, 'gi'), '\n$1');
    }

    s = unshieldTemplatePlaceholders(s, shield.tokens);
    s = fixSplitTemplatePlaceholders(s);

    return s
        .split('\n')
        .map((l) => l.trimEnd())
        .join('\n')
        .replace(/\n{3,}/g, '\n\n');
}

/** Restore TSPL line breaks when sanitize middleware collapsed multi-line PRN (OFF+SET → OFFSET bug). */
function normalizePrnTemplate(raw) {
    const preserved = fixSplitTemplatePlaceholders(preservePrnTemplate(raw));
    if (!preserved.trim()) return DEFAULT_LABEL_PRN;
    if (isZplLabelTemplate(preserved)) return preserveZplTemplate(preserved);
    if (/mmGAP|ONCLS|PEEL OFFSET|CUTTER OFFSET|1252TEXT/i.test(preserved) || (preserved.length > 80 && !preserved.includes('\n'))) {
        return fixSplitTemplatePlaceholders(repairCorruptedPrnTemplate(preserved));
    }
    return preserved;
}

function normalizePrnTemplateWithFallback(raw, fallback) {
    const preserved = fixSplitTemplatePlaceholders(preservePrnTemplate(raw));
    if (!preserved.trim()) return fallback || DEFAULT_LABEL_PRN;
    if (isZplLabelTemplate(preserved)) return preserveZplTemplate(preserved);
    if (
        /mmGAP|ONCLS|PEEL OFFSET|CUTTER OFFSET|1252TEXT/i.test(preserved) ||
        (preserved.length > 80 && !preserved.includes('\n'))
    ) {
        return fixSplitTemplatePlaceholders(repairCorruptedPrnTemplate(preserved));
    }
    return preserved;
}

const TSPL_LAYOUT_DIRECTIVE_RE =
    /^(COLUMNS|COLUMN_PITCH|COLUMN_GAP|LABEL_WIDTH|LABEL_HEIGHT|DPI)\b/i;
const TSPL_DRAW_CMD_RE =
    /^(TEXT|BARCODE|QRCODE|BITMAP|PUTBMP|BOX|BAR|BLOCK|CIRCLE|ELLIPSE|ERASE|DMATRIX|PDF417|AZTEC|CODABLOCK|MAXICODE|TLC39)\b/i;
const TSPL_HEADER_CMD_RE =
    /^(SIZE|GAP|DIRECTION|REFERENCE|OFFSET|SET|CODEPAGE|CLS|SPEED|DENSITY|SHIFT)\b/i;

function tsplDotsPerMm(dpi) {
    const n = Number(dpi);
    if (Number.isFinite(n) && n >= 150) return n / 25.4;
    return 8;
}

function parseTsplLengthToDots(raw, dpi) {
    const s = String(raw || '').trim();
    if (!s) return null;
    const mm = s.match(/^(-?[\d.]+)\s*mm$/i);
    if (mm) {
        const v = parseFloat(mm[1]);
        if (!Number.isFinite(v)) return null;
        return Math.round(v * tsplDotsPerMm(dpi));
    }
    const n = Number(s);
    return Number.isFinite(n) ? Math.round(n) : null;
}

function isTsplLayoutDirective(line) {
    return TSPL_LAYOUT_DIRECTIVE_RE.test(String(line || '').trim());
}

function stripTsplLayoutDirectives(tspl) {
    return String(tspl || '')
        .split('\n')
        .filter((line) => !isTsplLayoutDirective(line))
        .join('\n');
}

function columnPitchDotsFromSheet(tspl, columns, dpi) {
    const cols = Math.max(1, Number(columns) || 1);
    const widthMm = labelWidthMmFromTspl(tspl);
    if (widthMm && cols > 0) {
        return Math.round((widthMm / cols) * tsplDotsPerMm(dpi));
    }
    return Math.round(34.67 * tsplDotsPerMm(dpi));
}

function parseTsplMultiColumnLayout(tspl) {
    const lines = String(tspl || '').split('\n');
    let columns = 1;
    let columnPitchDots = null;
    let dpi = 203;
    for (const line of lines) {
        const t = line.trim();
        const col = t.match(/^COLUMNS\s+(\d+)/i);
        if (col) {
            const n = parseInt(col[1], 10);
            if (Number.isFinite(n) && n > 0) columns = Math.min(12, n);
            continue;
        }
        const dpiM = t.match(/^DPI\s+(\d+)/i);
        if (dpiM) {
            const n = parseInt(dpiM[1], 10);
            if (Number.isFinite(n) && n >= 150) dpi = n;
            continue;
        }
        const pitch = t.match(/^COLUMN_PITCH\s+(.+)$/i);
        if (pitch) {
            columnPitchDots = parseTsplLengthToDots(pitch[1], dpi);
        }
    }
    if (columns <= 1) {
        return { columns: 1, columnPitchDots: 0, dpi };
    }
    if (!(columnPitchDots > 0)) {
        columnPitchDots = columnPitchDotsFromSheet(tspl, columns, dpi);
    }
    return { columns, columnPitchDots, dpi };
}

function resolveItemMultiColumnLayout(item) {
    const sources = [
        item?.template,
        item?.tspl,
        normalizeTscPrnLayout(item?.prnLayout) === TSC_PRN_LAYOUT_3ACROSS
            ? DEFAULT_LABEL_PRN_3ACROSS
            : '',
    ];
    for (const src of sources) {
        const text = String(src || '').trim();
        if (!text) continue;
        const layout = parseTsplMultiColumnLayout(text);
        if (layout.columns > 1) {
            if (!(layout.columnPitchDots > 0)) {
                layout.columnPitchDots = columnPitchDotsFromSheet(text, layout.columns, layout.dpi);
            }
            return layout;
        }
    }
    if (normalizeTscPrnLayout(item?.prnLayout) === TSC_PRN_LAYOUT_3ACROSS) {
        return parseTsplMultiColumnLayout(DEFAULT_LABEL_PRN_3ACROSS);
    }
    return { columns: 1, columnPitchDots: 0, dpi: 203 };
}

function shiftTsplDrawX(body, dxDots) {
    const dx = Math.round(Number(dxDots) || 0);
    if (!dx) return body;
    return String(body || '')
        .split('\n')
        .map((line) => {
            const t = line.trim();
            if (!TSPL_DRAW_CMD_RE.test(t)) return line;
            return line.replace(/^(\s*[A-Z]+)(\s+)(-?\d+)(\s*,)/i, (_, cmd, sp, x, comma) => {
                return `${cmd}${sp}${Number(x) + dx}${comma}`;
            });
        })
        .join('\n');
}

function splitTsplLabelParts(tspl) {
    const lines = String(tspl || '').split('\n');
    const header = [];
    const body = [];
    const trailer = [];
    let seenDraw = false;
    for (const line of lines) {
        const t = line.trim();
        if (!t) {
            if (seenDraw) body.push(line);
            else header.push(line);
            continue;
        }
        if (isTsplLayoutDirective(t)) continue;
        if (/^PRINT\b/i.test(t)) {
            trailer.push(line);
            continue;
        }
        if (!seenDraw && (TSPL_HEADER_CMD_RE.test(t) || /^REM\b/i.test(t))) {
            header.push(line);
            continue;
        }
        seenDraw = true;
        if (/^CLS\b/i.test(t)) continue;
        body.push(line);
    }
    if (!trailer.length) trailer.push('PRINT 1,1');
    return { header: header.join('\n').trim(), body: body.join('\n').trim(), trailer: trailer.join('\n').trim() };
}

function composeTsplMultiColumnRow(tsplList, layout) {
    const list = (tsplList || []).filter(Boolean);
    if (!list.length) return '';
    const cols = Math.max(1, Number(layout?.columns) || 1);
    let pitch = Math.max(0, Number(layout?.columnPitchDots) || 0);
    if (cols > 1 && !pitch) {
        pitch = columnPitchDotsFromSheet(list[0], cols, layout?.dpi || 203);
    }
    const first = splitTsplLabelParts(list[0]);
    if (cols <= 1 || !pitch) {
        return stripTsplLayoutDirectives(list[0]).trim();
    }
    const bodies = list.slice(0, cols).map((tspl, idx) => {
        const parts = splitTsplLabelParts(tspl);
        return shiftTsplDrawX(parts.body, idx * pitch);
    });
    return [first.header, 'CLS', ...bodies, first.trailer].filter(Boolean).join('\n').trim();
}

function batchThreeAcrossLabelRows(items, templateSource) {
    const list = (items || []).filter((r) => r && r.tspl);
    if (!list.length) return [];
    const layout = resolveItemMultiColumnLayout({
        template: templateSource,
        prnLayout: TSC_PRN_LAYOUT_3ACROSS,
    });
    const cols = Math.max(1, layout.columns);
    const jobs = [];
    for (let i = 0; i < list.length; i += cols) {
        const row = list.slice(i, i + cols);
        jobs.push({
            tspl: composeTsplMultiColumnRow(
                row.map((r) => r.tspl),
                layout,
            ),
            items: row,
        });
    }
    return jobs;
}

function batchRenderedPrnLabels(rendered) {
    const items = Array.isArray(rendered) ? rendered : [];
    const jobs = [];
    let i = 0;
    while (i < items.length) {
        const cur = items[i];
        const layout = resolveItemMultiColumnLayout(cur);
        if (layout.columns <= 1) {
            jobs.push({
                tspl: stripTsplLayoutDirectives(cur.tspl || ''),
                items: [cur],
            });
            i += 1;
            continue;
        }
        const row = [];
        while (row.length < layout.columns && i < items.length) {
            row.push(items[i]);
            i += 1;
        }
        jobs.push({
            tspl: composeTsplMultiColumnRow(
                row.map((r) => r.tspl),
                layout,
            ),
            items: row,
        });
    }
    return jobs;
}

function labelHeightMmFromTspl(tspl) {
    const m = String(tspl || '').match(/SIZE\s+[\d.]+\s*mm\s*,\s*([\d.]+)\s*mm/i);
    if (!m) return null;
    const h = parseFloat(m[1]);
    return Number.isFinite(h) ? h : null;
}

function labelWidthMmFromTspl(tspl) {
    const m = String(tspl || '').match(/SIZE\s+([\d.]+)\s*mm\s*,/i);
    if (!m) return null;
    const w = parseFloat(m[1]);
    return Number.isFinite(w) ? w : null;
}

function tsplQrSizeDots(cell) {
    const c = Math.max(1, Math.min(4, cell));
    const modules = 21 + (c - 1) * 4;
    return modules * c;
}

function tsplColumnWidthDots(tspl, columnsHint) {
    const widthMm = labelWidthMmFromTspl(tspl);
    const cols = Math.max(1, Number(columnsHint) || 1);
    if (widthMm && cols > 1) {
        return Math.round((widthMm / cols) * tsplDotsPerMm(203));
    }
    return null;
}

/** Sanitize QRCODE payload only — keep x/y/cell/rotation from the PRN (auto nudge clipped rotated QRs). */
function fixTsplQrcodeCommands(tspl) {
    const heightMm = labelHeightMmFromTspl(tspl);
    const smallTag = heightMm != null && heightMm <= 16;
    return String(tspl || '')
        .split('\n')
        .map((line) => {
            const t = line.trim();
            if (!/^QRCODE\b/i.test(t)) return line;
            const dataMatch = t.match(/"([^"]*)"\s*$/);
            let data = dataMatch ? String(dataMatch[1] || '').trim() : '';
            data = tsplQrContent(data);
            if (!data) return '';
            const m = t.match(
                /^QRCODE\s+(\d+)\s*,\s*(\d+)\s*,\s*([LMQH])\s*,\s*(\d+)\s*,\s*([AMan])\s*,\s*(\d+)(?:\s*,\s*M2\s*,\s*S7)?/i,
            );
            const rot = m ? String(m[6] || '0') : '0';
            const x = m ? parseInt(m[1], 10) : 92;
            const y = m ? parseInt(m[2], 10) : 22;
            const ecc = m ? String(m[3] || 'L').toUpperCase() : 'L';
            let cell = m ? parseInt(m[4], 10) || 2 : 2;
            cell = Math.min(4, Math.max(1, cell));
            if (smallTag && data.length <= 20 && cell < 2) cell = 2;
            const hasModel = /,\s*M2\s*,\s*S7/i.test(t);
            const modelSuffix = hasModel ? ',M2,S7' : ',M2,S7';
            return `QRCODE ${x},${y},${ecc},${cell},A,${rot}${modelSuffix},"${data}"`;
        })
        .filter((line) => line !== '')
        .join('\n');
}

function stripBareSetLines(tspl) {
    return String(tspl || '')
        .split('\n')
        .filter((line) => !/^\s*SET\s*$/i.test(line.trim()))
        .join('\n');
}

/** Omit TSPL TEXT lines that only print an empty RFID value (after {{rfid_tag}} substitution). */
function stripEmptyRfidLabelLines(tspl) {
    return String(tspl || '')
        .split('\n')
        .filter((line) => {
            const t = line.trim();
            if (!/^TEXT\b/i.test(t)) return true;
            const m = t.match(/,"([^"]*)"\s*$/);
            if (!m) return true;
            const labelText = m[1];
            if (/^RFID:\s*$/i.test(labelText)) return false;
            if (/^RFID:\{\{rfid_tag\}\}$/i.test(labelText)) return false;
            return true;
        })
        .join('\n');
}

function formatTsplLineEndings(tspl, windowsPrinterName) {
    if (isZplLabelTemplate(tspl)) {
        const body = preserveZplTemplate(tspl);
        const wire = body.includes('\n') ? body.split('\n').join('\r\n') : body;
        let out = `${wire}\r\n`;
        if (zebraEplDriverNeedsZplWake(windowsPrinterName)) {
            out = `! U1 setvar "device.languages" "zpl"\r\n${out}`;
        }
        return out;
    }
    const body = fixTsplQrcodeCommands(
        stripBareSetLines(stripTsplLayoutDirectives(normalizePrnTemplate(tspl))),
    );
    return `${body.split('\n').join('\r\n')}\r\n`;
}

function preserveMultilineTemplate(raw) {
    if (raw == null) return '';
    return String(raw).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

/**
 * Long split barcodes (e.g. 4409262-04) widen Code 128 — tighten bars and shift right-column text.
 */
function adaptZplLongBarcodeLayout(zpl, barcode) {
    const bc = String(barcode || '').trim();
    if (!isZplLabelTemplate(zpl) || bc.length <= 10) return zpl;
    let out = zpl;
    const shift = bc.length > 12 ? 62 : 48;
  const barH = bc.length > 12 ? 26 : 30;
    out = out.replace(/\^BY1,3,(\d+)/gi, (_, h) => {
        const prev = Number(h) || 40;
        return `^BY1,2,${Math.min(prev, barH)}`;
    });
    out = out.replace(/\^BY1,2,(\d+)/gi, (_, h) => `^BY1,2,${Math.min(Number(h) || barH, barH)}`);
    out = out.replace(/\^BCN,,N,N/gi, `^BCN,${barH},N,N`);
    out = out.replace(/\^BCN,(\d+),N,N/gi, () => `^BCN,${barH},N,N`);
    out = out.replace(/\^FT(\d+),(\d+)/g, (full, xStr, yStr) => {
        const x = Number(xStr);
        if (x >= 135 && x <= 175) return `^FT${x + shift},${yStr}`;
        return full;
    });
    if (bc.length > 12) {
        out = out.replace(/\^FT10,114\^A0N,23,25/gi, '^FT10,114^A0N,17,19');
        out = out.replace(/\^FT20,120\^A0N,23,21/gi, '^FT20,120^A0N,17,19');
        out = out.replace(/\^FT10,114\^A0N,23,2\d/gi, '^FT10,114^A0N,17,19');
    }
    return out;
}

function renderTemplate(template, vars, opts) {
    const plainText = opts && opts.plainText;
    const zpl = isZplLabelTemplate(template);
    let out = plainText || zpl
        ? zpl
            ? preserveZplTemplate(template)
            : preserveMultilineTemplate(template)
        : normalizePrnTemplate(String(template || ''));
    const entries = Object.entries(vars || {});
    for (const [key, val] of entries) {
        const replacement = key === 'lines_table' ? String(val ?? '') : tsplSafe(val);
        out = out.split(`{{${key}}}`).join(replacement);
    }
    if (!zpl) {
        out = stripEmptyRfidLabelLines(out);
        out = fixTsplQrcodeCommands(stripBareSetLines(out));
    } else {
        out = adaptZplLongBarcodeLayout(out, vars && vars.barcode);
    }
    return out;
}

function formatMcRate(piece) {
    const n = Number(piece?.mc_rate);
    if (!Number.isFinite(n) || n <= 0) return '';
    return n.toFixed(2);
}

function formatWastage(piece) {
    const n = Number(piece?.wastage_pct);
    if (!Number.isFinite(n) || n <= 0) return '';
    return n.toFixed(2);
}

function formatOptionalNumber(piece, field, decimals = 2) {
    const n = Number(piece?.[field]);
    if (!Number.isFinite(n) || n <= 0) return '';
    return n.toFixed(decimals);
}

function firstPositivePieceWeight(piece, fields) {
    for (const field of fields) {
        const n = Number(piece?.[field]);
        if (Number.isFinite(n) && n > 0) return n.toFixed(3);
    }
    return '';
}

function formatLabelWeight(piece, field) {
    if (field === 'gross_weight') {
        return (
            firstPositivePieceWeight(piece, ['gross_weight', 'avg_weight', 'net_weight']) || ''
        );
    }
    return (
        firstPositivePieceWeight(piece, ['avg_weight', 'net_weight', 'gross_weight']) || ''
    );
}

/** PCS line for label templates — only when {{pcs_label}} is present in the template. */
function resolvePcsLabel(template, pcsRaw) {
    const tpl = String(template || '');
    if (!tpl.includes('{{pcs_label}}')) return '';
    const pcs = Math.max(1, Math.floor(Number(pcsRaw) || 1));
    if (/PCS:\s*\{\{pcs_label\}\}/i.test(tpl)) {
        return String(pcs);
    }
    return `Pcs:${pcs}`;
}

function buildLabelTemplateVars(piece, hw, profile, template) {
    const companyCode = profile?.companyCode || hw?.companyCode || 'BMS925';
    const net = formatLabelWeight(piece, 'avg_weight');
    const gross = formatLabelWeight(piece, 'gross_weight') || net;
    const fixedPrice =
        piece.fixed_price != null && Number(piece.fixed_price) > 0
            ? String(Math.round(Number(piece.fixed_price)))
            : '';
    const barcodeFull = String(piece.barcode || '').trim().toUpperCase();
    const tpl = String(template || '');
    const threeAcross = /\bCOLUMNS\s+[2-9]/i.test(tpl);
    const productName = String(piece.product_name || piece.item_code || piece.style_code || '').trim();
    return {
        barcode: barcodeFull,
        barcode_short:
            threeAcross && barcodeFull.length > 12
                ? barcodeFull.slice(0, 12)
                : barcodeFull.length > 10
                  ? barcodeFull.slice(-10)
                  : barcodeFull,
        product_name_short:
            threeAcross && productName.length > 10 ? productName.slice(0, 10) : productName,
        qr_code: tsplQrContent(piece.barcode),
        product_name: productName,
        style_code: String(piece.style_code || piece.product_name || '').trim(),
        item_code: String(piece.item_code || '').trim(),
        sku: String(piece.sku || '').trim(),
        gross_weight: gross,
        net_weight: net,
        avg_weight: net,
        wastage_pct: formatWastage(piece),
        mc_rate: formatMcRate(piece),
        mc_type: String(piece.mc_type || '').trim(),
        company_code: companyCode,
        metal_type: String(piece.metal_type || 'SILVER').toUpperCase(),
        pcs: String(Math.max(1, Math.floor(Number(piece.pcs) || 1))),
        pcs_label: resolvePcsLabel(template, piece.pcs),
        bags: String(piece.bags || '').trim(),
        bag_wt: piece.bag_wt != null && Number.isFinite(Number(piece.bag_wt))
            ? Number(piece.bag_wt).toFixed(3)
            : '',
        stone_charges: formatOptionalNumber(piece, 'stone_charges', 2),
        stone_wt: piece.stone_wt != null && Number.isFinite(Number(piece.stone_wt))
            ? Number(piece.stone_wt).toFixed(3)
            : '',
        /** Alias — templates may use {{stone_weight}} instead of {{stone_wt}}. */
        stone_weight:
            piece.stone_wt != null && Number.isFinite(Number(piece.stone_wt))
                ? Number(piece.stone_wt).toFixed(3)
                : '',
        box_charges: formatOptionalNumber(piece, 'box_charges', 2),
        purity: piece.purity != null && String(piece.purity).trim() !== ''
            ? String(piece.purity).trim()
            : '',
        floor_name: String(piece.floor_name || '').trim(),
        floor_code: String(piece.floor_code || '').trim(),
        box_code: String(piece.box_code || '').trim(),
        box_label: String(piece.box_label || piece.box_code || '').trim(),
        box_name: String(piece.box_name || piece.box_label || piece.box_code || '').trim(),
        rfid_tag: String(piece.rfid_tag || '').trim(),
        tag_no: String(piece.rfid_tag || '').trim(),
        fixed_price: fixedPrice,
        size: String(piece.size || '').trim(),
    };
}

function buildLabelTemplateVarsFromItemData(itemData, template) {
    return {
        barcode: itemData.barcodeNumber || '',
        qr_code: tsplQrContent(itemData.barcodeNumber),
        product_name: itemData.styleCode || '',
        style_code: itemData.styleCode || '',
        item_code: '',
        sku: '',
        gross_weight: itemData.grossWeight || itemData.weight || '0.000',
        net_weight: itemData.weight || '0.000',
        avg_weight: itemData.weight || '0.000',
        wastage_pct: '',
        mc_rate: '',
        mc_type: '',
        company_code: itemData.companyCode || 'BMS925',
        metal_type: itemData.material || 'SILVER',
        pcs: String(Math.max(1, Math.floor(Number(itemData.pcs) || 1))),
        pcs_label: resolvePcsLabel(template, itemData.pcs),
        bags: String(itemData.bags || '').trim(),
    };
}

function renderPrnLabel(template, piece, hw, profile) {
    const tpl = template || DEFAULT_LABEL_PRN;
    const vars = buildLabelTemplateVars(piece, hw, profile, tpl);
    return renderTemplate(tpl, vars);
}

function renderPrnLabelForPiece(piece, hw, profile, printFormats, prnTemplateName) {
    const isZebra = isZebraLabelProfile(profile);
    const isTvs = !isZebra && isTvsLp46LabelProfile(profile);
    const resolved = isZebra
        ? resolveLabelZebraPrnTemplate(piece, printFormats)
        : isTvs
          ? resolveLabelTvsLp46PrnTemplate(piece, printFormats)
          : resolveLabelPrnTemplate(piece, printFormats, profile, prnTemplateName);
    const tplLayout = parseTsplMultiColumnLayout(resolved.template || '');
    if (tplLayout.columns > 1 && resolved.prnLayout !== TSC_PRN_LAYOUT_3ACROSS) {
        resolved.prnLayout = TSC_PRN_LAYOUT_3ACROSS;
    }
    const vars = buildLabelTemplateVars(piece, hw, profile, resolved.template);
    const tspl = renderTemplate(resolved.template, vars, {
        plainText: isZebra || isZplLabelTemplate(resolved.template),
    });
    return { tspl, ...resolved };
}

function isGoldSlabRLine(line, rateSlab) {
    const slab = String(rateSlab || 'R').toUpperCase();
    return slab === 'R' && String(line.metal_type || '').toLowerCase().startsWith('gold');
}

function isSlabR(rateSlab) {
    return String(rateSlab || 'R').toUpperCase() === 'R';
}

function isRetailQuoteSlab(rateSlab) {
    const s = String(rateSlab || 'R').toUpperCase();
    return s === 'Q' || s === 'RQUOTE' || s === 'RQ';
}

function isSilverLine(line) {
    return String(line?.metal_type || '').toLowerCase().startsWith('silver');
}

function isGoldSlabRMcMode(line, rateSlab, printFormats) {
    const pf = migratePrintFormats(printFormats);
    return isGoldSlabRLine(line, rateSlab) && pf.goldSlabRShowMc !== false;
}

function thermalWastageDisplay(line, rateSlab, printFormats) {
    if (isGoldSlabRMcMode(line, rateSlab, printFormats)) return '0';
    if (line.displayWastagePct != null && line.displayWastagePct !== '') {
        return String(line.displayWastagePct);
    }
    if (line.wastage_pct != null && line.wastage_pct !== '') return String(line.wastage_pct);
    return '';
}

function thermalMcDisplay(line, rateSlab, printFormats) {
    if (isGoldSlabRMcMode(line, rateSlab, printFormats) && line.displayMcInr != null && Number(line.displayMcInr) > 0) {
        return String(Math.round(Number(line.displayMcInr)));
    }
    if (line.mc_rate != null && line.mc_rate !== '') return String(line.mc_rate);
    return '';
}

function thermalRateDisplay(line) {
    if (line.rateLocked || line.ratePerGram == null || !Number.isFinite(Number(line.ratePerGram))) {
        return '';
    }
    return String(Math.round(Number(line.ratePerGram)));
}

function thermalFmtNum(v, decimals = 2) {
    if (v == null || v === '') return '';
    const n = Number(v);
    if (!Number.isFinite(n)) return String(v).trim();
    if (decimals <= 0) return String(Math.round(n));
    return n.toFixed(decimals);
}

function thermalClip(text, maxLen) {
    const t = String(text ?? '').trim();
    if (!t) return '';
    if (t.length <= maxLen) return t;
    return `${t.slice(0, Math.max(1, maxLen - 1))}…`;
}

function thermalPushLine(out, text, lineWidth) {
    const row = String(text || '').trim();
    if (!row) return;
    out.push(row.length <= lineWidth ? row : row.slice(0, lineWidth));
}

function formatBillDate(raw) {
    if (!raw) {
        return new Date().toLocaleString('en-IN', {
            day: '2-digit',
            month: 'short',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
        });
    }
    const d = raw instanceof Date ? raw : new Date(raw);
    if (!Number.isNaN(d.getTime())) {
        return d.toLocaleString('en-IN', {
            day: '2-digit',
            month: 'short',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
        });
    }
    const s = String(raw).trim();
    return s.length > 40 ? s.slice(0, 40) : s;
}

function buildLinesTable(lines, lineWidth = 48, rateSlab = 'R', printFormats = null) {
    const slab = String(rateSlab || 'R').toUpperCase();
    const out = [];
    let idx = 0;
    for (const line of lines || []) {
        idx += 1;
        const bc = thermalClip(line.barcode || line.code, 14);
        const sku = thermalClip(line.sku, 8);
        const style = thermalClip(line.style_code, 16);
        const name = thermalClip(line.name || line.product_name, 22);
        const invoiceItem = thermalClip(line.invoice_item_name, 20);
        const hsn = thermalClip(line.hsn_code, 12);
        const size = thermalClip(line.size, 14);
        const wt = thermalFmtNum(line.weightGm ?? line.net_weight, 1);
        const pur = line.purity != null && line.purity !== '' ? String(line.purity) : '';
        const wast = thermalWastageDisplay(line, slab, printFormats);
        const rate = thermalRateDisplay(line);
        const mc = thermalMcDisplay(line, slab, printFormats);
        const mcType = thermalClip(line.mc_type, 10);
        const pcs = line.qty != null ? String(line.qty) : '1';
        const box =
            line.box_charges != null && Number.isFinite(Number(line.box_charges))
                ? String(Math.round(Number(line.box_charges)))
                : '0';
        const stone =
            line.stone_charges != null && Number.isFinite(Number(line.stone_charges))
                ? String(Math.round(Number(line.stone_charges)))
                : '0';
        const stWt = thermalFmtNum(line.stone_wt, 2);
        const metal = thermalClip(String(line.metal_type || 'silver'), 12);
        const fixed =
            line.fixed_price != null && Number(line.fixed_price) > 0
                ? String(Math.round(Number(line.fixed_price)))
                  : '';
        const amt =
            line.lineTotalInr != null && Number.isFinite(Number(line.lineTotalInr))
                ? Math.round(Number(line.lineTotalInr))
                : line.unitInr != null
                  ? Math.round(Number(line.unitInr) * (line.qty || 1))
                  : null;

        thermalPushLine(out, `#${idx}  ${bc}  ${sku}  ${style}`, lineWidth);
        if (name) thermalPushLine(out, `Product: ${name}`, lineWidth);
        if (invoiceItem) thermalPushLine(out, `Item: ${invoiceItem}`, lineWidth);
        if (hsn || size) thermalPushLine(out, `HSN: ${hsn || '—'}  Size: ${size || '—'}`, lineWidth);

        const wtLine = [`Wt:${wt || '—'}g`, pur ? `Pur:${pur}` : '', `Pcs:${pcs}`, metal ? `Metal:${metal}` : '']
            .filter(Boolean)
            .join('  ');
        thermalPushLine(out, wtLine, lineWidth);

        const priceParts = [];
        if (rate) priceParts.push(`Rate:${rate}`);
        if (isSlabR(slab)) {
            if (mc) priceParts.push(`MC:${mc}`);
            if (wast !== '' && wast !== '0') priceParts.push(`Wast:${wast}%`);
        } else {
            if (wast !== '') priceParts.push(`Wast:${wast}%`);
            if (mc) priceParts.push(`MC:${mc}`);
        }
        if (mcType) priceParts.push(`MCType:${mcType}`);
        if (priceParts.length) thermalPushLine(out, priceParts.join('  '), lineWidth);

        const chargeParts = [`Box:${box}`, `Stone:${stone}`];
        if (stWt) chargeParts.push(`StWt:${stWt}g`);
        if (fixed) chargeParts.push(`Fixed:${fixed}`);
        thermalPushLine(out, chargeParts.join('  '), lineWidth);

        if (amt != null) thermalPushLine(out, `Amount: Rs.${amt}`, lineWidth);
        thermalPushLine(out, '-'.repeat(Math.min(32, lineWidth)), lineWidth);
    }
    if (out.length && out[out.length - 1].match(/^-+$/)) out.pop();
    return out.join('\n') || '(no items)';
}

function buildSavingsBlock(bill, rates) {
    const session = bill.session && typeof bill.session === 'object' ? bill.session : {};
    const rateSlab = String(session.rateSlab || 'R').toUpperCase();
    if (rateSlab !== 'R' || isRetailQuoteSlab(rateSlab)) return '';
    let sumMetalDisc = 0;
    let sumMcDisc = 0;
    for (const line of bill.lines || []) {
        const d = computeSlabRLineDiscounts(line, rates);
        sumMetalDisc += d.metalDisc;
        sumMcDisc += d.mcDisc;
    }
    if (sumMetalDisc <= 0 && sumMcDisc <= 0) return '';
    const out = [];
    out.push('--- YOUR SAVINGS (Slab R) ---');
    if (sumMetalDisc > 0) {
        out.push(`Silver rate discount: Rs.${sumMetalDisc.toLocaleString('en-IN')}`);
    }
    if (sumMcDisc > 0) {
        out.push(`MC discount: Rs.${sumMcDisc.toLocaleString('en-IN')}`);
    }
    const totalSave = sumMetalDisc + sumMcDisc;
    out.push(`Total discount: Rs.${totalSave.toLocaleString('en-IN')}`);
    out.push('--------------------------------');
    return out.join('\n');
}

function buildBillTemplateVars(bill, printFormats, rates) {
    const pf = migratePrintFormats(printFormats);
    const session = bill.session && typeof bill.session === 'object' ? bill.session : {};
    if (session.goldSlabRShowMc === false) {
        pf.goldSlabRShowMc = false;
    }
    const advance = Number(session.advancePaidInr ?? session.advance_paid ?? 0) || 0;
    const total = Number(bill.total_inr) || 0;
    const collected = Number(session.collectedAmountInr);
    const mcDiscount = Number(session.mcDiscountInr) || 0;
    const cashDiscount =
        session.cashDiscountInr != null && Number.isFinite(Number(session.cashDiscountInr))
            ? Number(session.cashDiscountInr)
            : 0;
    const totalDiscount =
        Number(session.totalDiscountInr ?? session.billingDiscountInr) ||
        mcDiscount + cashDiscount;
    const rateSlab = String(session.rateSlab || 'R').toUpperCase();
    return {
        shop_name: resolveShopNameForPrint(pf, bill, bill?.reseller_shop_name),
        shop_address: pf.shopAddress || '',
        shop_phone: pf.shopPhone || '',
        shop_gstin: pf.shopGstin || '',
        bill_number: bill.bill_number || '',
        bill_date: formatBillDate(bill.bill_date),
        customer_name: bill.customer_name || 'Walk-in',
        customer_mobile: bill.customer_mobile || session.mobile || session.customerMobile || '',
        customer_address: bill.customer_address || session.address || session.customerAddress || '',
        customer_gst: bill.customer_gst || session.customerGst || '',
        rate_slab: rateSlab,
        lines_table: buildLinesTable(bill.lines || [], 48, rateSlab, pf),
        item_count: String((bill.lines || []).length),
        subtotal: String(Math.round(total)),
        total: String(Math.round(total)),
        advance_paid: String(Math.round(advance)),
        balance: String(Math.round(Math.max(0, total - advance))),
        collected_amount: Number.isFinite(collected) ? String(Math.round(collected)) : '',
        mc_discount: mcDiscount > 0 ? String(Math.round(mcDiscount)) : '',
        cash_discount: cashDiscount !== 0 ? String(Math.round(cashDiscount)) : '',
        total_discount: totalDiscount !== 0 ? String(Math.round(totalDiscount)) : '',
        gold_rate: rates?.gold != null ? String(Math.round(rates.gold)) : '',
        silver_rate: rates?.silver != null ? String(Math.round(rates.silver)) : '',
        savings_block: buildSavingsBlock(bill, rates),
        live_silver_rate: rates?.silver != null ? String(Math.round(rates.silver)) : '',
    };
}

function escPosQrCode(data, moduleSize = 4) {
    const GS = '\x1D';
    const payload = String(data || '').trim();
    if (!payload) return '';
    const storeLen = payload.length + 3;
    const pL = storeLen & 0xff;
    const pH = (storeLen >> 8) & 0xff;
    let out = '';
    out += GS + '(k' + String.fromCharCode(4, 0, 49, 65, 50, 0);
    out += GS + '(k' + String.fromCharCode(3, 0, 49, 67, Math.max(3, Math.min(8, moduleSize)));
    out += GS + '(k' + String.fromCharCode(3, 0, 49, 69, 48);
    out += GS + '(k' + String.fromCharCode(pL, pH, 49, 80, 48) + payload;
    out += GS + '(k' + String.fromCharCode(3, 0, 49, 81, 48);
    return out;
}

function textToEscPos(text, opts = {}) {
    const ESC = '\x1B';
    const GS = '\x1D';
    let out = ESC + '@';
    const qrData = opts.qrData != null ? String(opts.qrData).trim() : '';
    if (qrData && !opts.qrAfterInit) {
        out += ESC + 'a' + '\x02';
        out += escPosQrCode(qrData, opts.qrModuleSize || 4);
        out += '\r\n';
        out += ESC + 'a' + '\x00';
    }
    const normalized = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    out += normalized.split('\n').join('\r\n');
    out += '\r\n\r\n\r\n';
    out += GS + 'V' + '\x00';
    return out;
}

/** Epson estimate: QR top-right, then two-column header, then body (no extra blank band). */
function assembleRoughEstimateEscPos(headerLines, bodyText, qrData) {
    const ESC = '\x1B';
    const GS = '\x1D';
    let out = ESC + '@';
    const qr = String(qrData || '').trim();
    if (qr) {
        out += ESC + 'a' + '\x02';
        out += escPosQrCode(qr, 3);
        out += ESC + 'a' + '\x00';
        out += '\n';
    }
    const header = (headerLines || []).filter(Boolean).join('\n');
    const body = String(bodyText || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    out += header;
    if (header && body) out += '\n';
    out += body.split('\n').join('\r\n');
    out += '\r\n\r\n\r\n';
    out += GS + 'V' + '\x00';
    return out;
}

function buildSampleReceiptEscPos() {
    return textToEscPos(
        '========================\n' +
            'KC ERP — Epson test print\n' +
            '------------------------\n' +
            'If you can read this,\n' +
            'billing printer is OK.\n' +
            '========================\n',
    );
}

function renderBillEscPos(template, bill, printFormats, rates) {
    const vars = buildBillTemplateVars(bill, printFormats, rates);
    const body = renderTemplate(template || DEFAULT_BILL_TEMPLATE, vars, { plainText: true });
    return textToEscPos(body);
}

const ROUGH_ESTIMATE_WIDTH = 42;
const ESC_BOLD_ON = '\x1B\x45\x01';
const ESC_BOLD_OFF = '\x1B\x45\x00';
/** Auto-filled on old clients when shop name was blank — must not override other resellers. */
const LEGACY_MIGRATED_SHOP_DEFAULT = 'B N MARLECHA SILVER';
/** Reserved — double-width ESC/POS breaks 80mm lines; Grand Total uses bold only. */
const ESC_EMPHASIS_ON = '\x1B\x21\x30';
const ESC_EMPHASIS_OFF = '\x1B\x21\x00';

function roughVisibleLen(text) {
    return String(text || '')
        .replace(/\x1B\[[0-9;]*[A-Za-z]/g, '')
        .replace(/\x1B./g, '')
        .length;
}

/** Remove ESC/POS control bytes for inkjet / cut-sheet (L3310) — keeps plain text only. */
function stripEscPosPlainText(text) {
    let s = String(text || '');
    for (let i = 0; i < 8; i += 1) {
        const next = s
            .replace(/\x1B\[[0-9;]*[A-Za-z]/g, '')
            .replace(/\x1B[\x40-\x7E]/g, '')
            .replace(/\x1D[\x40-\x7E]/g, '');
        if (next === s) break;
        s = next;
    }
    return s.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
}

function resolveShopNameForPrint(pf, bill, resellerShopName) {
    const fromReseller = String(resellerShopName || '').trim();
    let fromPf = String(pf?.shopName || '').trim();
    if (
        fromPf.toUpperCase() === LEGACY_MIGRATED_SHOP_DEFAULT &&
        fromReseller &&
        fromReseller.toUpperCase() !== LEGACY_MIGRATED_SHOP_DEFAULT
    ) {
        fromPf = '';
    }
    const fromBill = String(bill?.shop_name || '').trim();
    if (fromPf) return fromPf;
    if (fromBill) return fromBill;
    if (fromReseller) return fromReseller;
    return 'Shop';
}

function enrichBillForPrint(bill, printFormats, resellerShopName) {
    const pf = migratePrintFormats(printFormats);
    const shop_name = resolveShopNameForPrint(pf, bill, resellerShopName);
    return { ...bill, shop_name };
}

function roughBold(text) {
    const t = String(text ?? '');
    if (!t) return '';
    return `${ESC_BOLD_ON}${t}${ESC_BOLD_OFF}`;
}

function roughGrandTotalRow(left, right, width = ROUGH_ESTIMATE_WIDTH) {
    return roughPadRow(roughBold(String(left ?? '')), roughBold(String(right ?? '')), width);
}

function roughCenter(text, width = ROUGH_ESTIMATE_WIDTH) {
    const t = String(text || '').trim();
    if (!t) return '';
    if (t.length >= width) return t;
    const pad = Math.floor((width - t.length) / 2);
    return `${' '.repeat(Math.max(0, pad))}${t}`;
}

function roughField(label, value, labelWidth = 14) {
    const lbl = String(label || '').trim();
    const val = String(value ?? '').trim();
    const padded = `${lbl}:`.padEnd(labelWidth, ' ');
    const line = `${padded} ${val}`;
    if (line.length <= ROUGH_ESTIMATE_WIDTH) return line;
    return `${lbl}:\n${' '.repeat(labelWidth)} ${val}`;
}

function roughDash(width = 20) {
    return '-'.repeat(Math.min(width, ROUGH_ESTIMATE_WIDTH));
}

/** Right-aligned short underline (under amount column on Epson estimate). */
function roughValueUnderline(width = ROUGH_ESTIMATE_WIDTH, dashLen = 9) {
    const len = Math.min(Math.max(4, dashLen), width);
    return ' '.repeat(Math.max(0, width - len)) + '-'.repeat(len);
}

function isMcPerPieceType(mcType) {
    const t = String(mcType || '').toUpperCase().replace(/\s/g, '');
    return t.includes('PC') || t.includes('PIECE') || t === 'MC/PCS';
}

function lineHasPieceSlabFields(line) {
    return (
        line?.mc_rate_slab_r != null ||
        line?.mc_rate_slab_r1 != null ||
        line?.mc_rate_slab_w != null ||
        line?.mc_rate_slab_f != null ||
        line?.metal_slab_r_pct != null ||
        line?.metal_slab_r1_pct != null ||
        line?.metal_slab_w_pct != null ||
        line?.metal_slab_f_pct != null
    );
}

function printPieceSlabMcRatePerUnit(line, rateSlab) {
    const slab = String(rateSlab || 'R').toUpperCase();
    if (slab === 'R1') {
        const v = line?.mc_rate_slab_r1;
        return v != null && Number(v) > 0 ? v : null;
    }
    if (slab === 'W') {
        const v = line?.mc_rate_slab_w;
        return v != null && Number(v) > 0 ? v : null;
    }
    if (slab === 'F') {
        const v = line?.mc_rate_slab_f;
        return v != null && Number(v) > 0 ? v : null;
    }
    if (slab === 'R') {
        const v = line?.mc_rate_slab_r;
        return v != null && Number(v) > 0 ? v : null;
    }
    return null;
}

/** Catalog / list MC before slab overlay (stock mc_rate column). */
function roughCatalogMcRatePerUnit(line) {
    if (line?.manualEntry) {
        const billMc = Number(line?.mc_rate);
        if (Number.isFinite(billMc) && billMc > 0) return billMc;
    }
    const raw =
        line?.mc_rate_catalog ??
        line?.mc_rate_standard ??
        line?.catalog_mc_rate ??
        null;
    if (raw != null && Number.isFinite(Number(raw)) && Number(raw) > 0) {
        return Number(raw);
    }
    const slabRates = [
        Number(line?.mc_rate_slab_r),
        Number(line?.mc_rate_slab_r1),
        Number(line?.mc_rate_slab_w),
        Number(line?.mc_rate_slab_f),
    ].filter((n) => Number.isFinite(n) && n > 0);
    const billMc = Number(line?.mc_rate);
    if (slabRates.length && Number.isFinite(billMc) && billMc > 0) {
        const maxRate = Math.max(billMc, ...slabRates);
        const minRate = Math.min(billMc, ...slabRates);
        if (maxRate > minRate) return maxRate;
    }
    if (!lineHasPieceSlabFields(line)) {
        const r = Number(line?.mc_rate);
        if (Number.isFinite(r) && r > 0) return r;
    }
    return null;
}

function manualMcDiscountPerUnitForPrint(line, rateSlab) {
    if (!line?.manualEntry) return 0;
    const slab = String(rateSlab || 'R').toUpperCase();
    const field =
        slab === 'R1'
            ? 'mc_rate_slab_r1'
            : slab === 'W'
              ? 'mc_rate_slab_w'
              : slab === 'F'
                ? 'mc_rate_slab_f'
                : 'mc_rate_slab_r';
    const v = Number(line[field]);
    return Number.isFinite(v) && v > 0 ? v : 0;
}

function enrichLineMcDisplayFieldsForPrint(line, rateSlab) {
    if (!line || typeof line !== 'object') return line;
    const before = Number(line.displayMcBeforeDiscount);
    const after = Number(line.displayMcInr);
    if (Number.isFinite(before) && Number.isFinite(after) && before > after) {
        return line;
    }
    if (line.manualEntry) {
        const baseRate = Number(line.mc_rate);
        const disc = manualMcDiscountPerUnitForPrint(line, rateSlab);
        if (Number.isFinite(baseRate) && baseRate > 0 && disc > 0) {
            const appliedRate = Math.max(0, baseRate - disc);
            if (baseRate > appliedRate) {
                const { wt, qty } = roughMcWeightOrQty(line);
                const std = isMcPerPieceType(line?.mc_type)
                    ? baseRate * qty
                    : baseRate * (wt > 0 ? wt : qty);
                const app = isMcPerPieceType(line?.mc_type)
                    ? appliedRate * qty
                    : appliedRate * (wt > 0 ? wt : qty);
                if (std > app) {
                    return {
                        ...line,
                        displayMcBeforeDiscount: Math.round(std),
                        displayMcInr: Math.round(app),
                    };
                }
            }
        }
    }
    const base = roughCatalogMcRatePerUnit(line);
    const applied = roughAppliedMcRatePerUnit(line, rateSlab);
    if (base == null || applied == null || !(base > applied)) return line;
    const { wt, qty } = roughMcWeightOrQty(line);
    const std = isMcPerPieceType(line?.mc_type) ? base * qty : base * (wt > 0 ? wt : qty);
    const app = isMcPerPieceType(line?.mc_type)
        ? applied * qty
        : applied * (wt > 0 ? wt : qty);
    if (!(std > app)) return line;
    return {
        ...line,
        displayMcBeforeDiscount: Math.round(std),
        displayMcInr: Math.round(app),
    };
}

function enrichBillLinesForEstimatePrint(bill, rateSlab) {
    if (!bill || !Array.isArray(bill.lines)) return bill;
    const session = bill.session && typeof bill.session === 'object' ? bill.session : {};
    const slab = String(rateSlab || session.rateSlab || 'R').toUpperCase();
    return {
        ...bill,
        lines: bill.lines.map((ln) => enrichLineMcDisplayFieldsForPrint(ln, slab)),
    };
}

function roughAppliedMcRatePerUnit(line, rateSlab) {
    if (line?.manualEntry) {
        const base = Number(line?.mc_rate);
        if (!Number.isFinite(base) || base <= 0) return 0;
        const disc = manualMcDiscountPerUnitForPrint(line, rateSlab);
        return disc > 0 ? Math.max(0, base - disc) : base;
    }
    if (lineHasPieceSlabFields(line)) {
        const slab = printPieceSlabMcRatePerUnit(line, rateSlab);
        if (slab != null && Number.isFinite(Number(slab))) return Number(slab);
        return 0;
    }
    const r = Number(line?.mc_rate);
    return Number.isFinite(r) && r > 0 ? r : 0;
}

function roughMcWeightOrQty(line) {
    const wt = Number(line?.originalWeightGm ?? line?.net_weight ?? line?.weightGm) || 0;
    const qty = Number(line?.qty) || 1;
    return { wt, qty };
}

/**
 * Attach catalog mc_rate from stock lookup for legacy bills (display/print only).
 * lookup: { byStockId?: Map|Record, byBarcode?: Map|Record }
 */
function enrichBillLinesMcCatalogForPrint(bill, lookup) {
    if (!bill || !lookup) return bill;
    const lines = Array.isArray(bill.lines) ? bill.lines : [];
    const byId = lookup.byStockId || lookup.byId;
    const byBarcode = lookup.byBarcode || lookup.byCode;
    const idGet = (id) => {
        if (id == null) return null;
        if (byId instanceof Map) return byId.get(Number(id));
        if (byId && typeof byId === 'object') return byId[String(id)] ?? byId[Number(id)];
        return null;
    };
    const codeGet = (code) => {
        const c = String(code || '').trim();
        if (!c) return null;
        if (byBarcode instanceof Map) return byBarcode.get(c);
        if (byBarcode && typeof byBarcode === 'object') return byBarcode[c];
        return null;
    };
    bill.lines = lines.map((line) => {
        if (roughCatalogMcRatePerUnit(line) != null) return line;
        let cat = line?.stock_piece_id != null ? idGet(line.stock_piece_id) : null;
        if (cat == null) cat = codeGet(line?.barcode || line?.code);
        if (cat != null && Number.isFinite(Number(cat)) && Number(cat) > 0) {
            return { ...line, mc_rate_catalog: Number(cat) };
        }
        return line;
    });
    return bill;
}

function formatPurityForEstimate(line) {
    if (isSilverLine(line)) return '';
    return purityToKarats(line.purity);
}

function purityToKarats(purity) {
    const p = Number(purity);
    if (!Number.isFinite(p) || p <= 0) return '';
    if (p >= 99) return '24 K';
    if (p >= 91) return '22 K';
    if (p >= 74) return '18 K';
    return `${p}%`;
}

function extractEstimateNo(billNumber) {
    const s = String(billNumber || '').trim();
    const m = s.match(/(\d+)\s*$/);
    if (m) return String(parseInt(m[1], 10));
    return s || '0';
}

function formatRoughDateTime(raw) {
    const d = raw ? new Date(raw) : new Date();
    if (Number.isNaN(d.getTime())) return '';
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const yy = String(d.getFullYear()).slice(-2);
    let h = d.getHours();
    const ampm = h >= 12 ? 'pm' : 'am';
    h = h % 12 || 12;
    const min = String(d.getMinutes()).padStart(2, '0');
    return `${dd}-${mm}-${yy}  ${String(h).padStart(2, '0')}:${min} ${ampm}`;
}

function roughVAddnGrams(line, rateSlab, printFormats) {
    if (isGoldSlabRMcMode(line, rateSlab, printFormats)) return '0.000';
    const wt = Number(line.weightGm ?? line.net_weight) || 0;
    const wastPct = Number(line.displayWastagePct ?? line.wastage_pct) || 0;
    if (wt <= 0 || wastPct <= 0) return '0.000';
    return (wt * (wastPct / 100)).toFixed(3);
}

function roughTodaySilverPerG(session, rates) {
    const dr = Array.isArray(session?.displayRates) ? session.displayRates : [];
    const row = dr.find((r) => String(r?.metal_type || '').toLowerCase() === 'silver');
    if (row?.display_rate != null) {
        const n = Number(row.display_rate);
        if (Number.isFinite(n) && n > 0) return n / 1000;
    }
    if (rates?.silver != null && Number.isFinite(Number(rates.silver))) {
        return Number(rates.silver);
    }
    return null;
}

function enrichPrintRatesFromBill(bill, rates) {
    const session = bill?.session && typeof bill.session === 'object' ? bill.session : {};
    const todaySilver = roughTodaySilverPerG(session, rates);
    const next = rates && typeof rates === 'object' ? { ...rates } : {};
    if (todaySilver != null) next.silver = todaySilver;
    return next;
}

function roughRateForLine(line, rates) {
    const metal = String(line.metal_type || '').toLowerCase();
    if (metal.startsWith('silver') && rates?.silver != null) {
        return Number(rates.silver).toFixed(2);
    }
    const fromLine = thermalRateDisplay(line);
    if (fromLine) {
        const n = Number(fromLine);
        if (isSilverLine(line)) return n.toFixed(2);
        return String(Math.round(n));
    }
    if (metal.startsWith('gold') && rates?.gold != null) {
        return String(Math.round(Number(rates.gold)));
    }
    return '';
}

function roughMcValueAmount(line, rateSlab, printFormats) {
    const amt = roughMcAmountInr(line, rateSlab, printFormats);
    return amt > 0 ? amt : 0;
}

function shouldShowRoughMcLine(line, rateSlab, printFormats) {
    if (isGoldSlabRMcMode(line, rateSlab, printFormats)) return true;
    return isSilverLine(line);
}

function roughMcForLine(line, rateSlab, printFormats) {
    if (!shouldShowRoughMcLine(line, rateSlab, printFormats)) return '';
    if (isGoldSlabRMcMode(line, rateSlab, printFormats)) {
        const mc = thermalMcDisplay(line, rateSlab, printFormats);
        if (!mc || Number(mc) === 0) return '';
        return String(Math.round(Number(mc)));
    }
    const mcRate = Number(line.mc_rate);
    if (!Number.isFinite(mcRate) || mcRate === 0) return '';
    const netWt = Number(line.weightGm ?? line.net_weight) || 0;
    const qty = Number(line.qty) || 1;
    if (isMcPerPieceType(line.mc_type)) {
        return String(Math.round(mcRate * qty));
    }
    if (netWt > 0) {
        return String(Math.round(mcRate * netWt));
    }
    return String(Math.round(mcRate));
}

function billGstEnabled(bill) {
    if (!bill) return true;
    if (bill.gst_enabled === false) return false;
    const session = bill.session && typeof bill.session === 'object' ? bill.session : {};
    if (session.gstEnabled === false) return false;
    return true;
}

function lineTaxableFromTotal(lineTotalInr, gstEnabled = true) {
    const total = Number(lineTotalInr) || 0;
    if (total <= 0) return 0;
    if (!gstEnabled) return Math.round(total * 100) / 100;
    return Math.round((total / 1.03) * 100) / 100;
}

function splitRoughGst(taxable, gstEnabled = true) {
    const base = Number(taxable) || 0;
    if (!gstEnabled) {
        const gross = Math.round(base * 100) / 100;
        return { taxable: base, cgst: 0, sgst: 0, gross };
    }
    const cgst = Math.round(base * 0.015 * 100) / 100;
    const sgst = cgst;
    const gross = Math.round((base + cgst + sgst) * 100) / 100;
    return { taxable: base, cgst, sgst, gross };
}

function shouldShowRoughValue(value) {
    if (value == null || value === '') return false;
    const n = Number(value);
    if (Number.isFinite(n)) return n !== 0;
    return String(value).trim().length > 0;
}

function roughMoney(value, decimals = 2) {
    const n = Number(value);
    if (!Number.isFinite(n)) return String(value ?? '').trim();
    return n.toLocaleString('en-IN', {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
    });
}

/** Whole-rupee display for item / grand totals (thermal). */
function roughMoneyRoundedTotal(value) {
    return roughMoney(Math.round(Number(value) || 0));
}

function roughDiscountVisible(amount) {
    const n = Number(amount) || 0;
    return n >= 1;
}

function formatRoughRowValue(value) {
    if (typeof value === 'number') {
        if (value < 0) return `-${roughMoney(Math.abs(value))}`;
        return roughMoney(value);
    }
    return String(value ?? '').trim();
}

function roughPadRow(left, right, width = ROUGH_ESTIMATE_WIDTH) {
    const l = String(left || '');
    const r = String(right || '').trim();
    if (!r) return l;
    const rVis = roughVisibleLen(r);
    let lOut = l;
    let lVis = roughVisibleLen(lOut);
    if (lVis + rVis + 1 > width) {
        while (lVis + rVis + 1 > width && lOut.length > 0) {
            lOut = lOut.slice(0, -1);
            lVis = roughVisibleLen(lOut);
        }
    }
    const gap = Math.max(1, width - lVis - rVis);
    return `${lOut}${' '.repeat(gap)}${r}`;
}

function roughKvRow(label, value, width = ROUGH_ESTIMATE_WIDTH, opts = {}) {
    if (!shouldShowRoughValue(value)) return '';
    const lblRaw = String(label || '').trim();
    const lbl = opts.boldLabel ? roughBold(lblRaw) : lblRaw;
    const formatted = formatRoughRowValue(value);
    const val = opts.multiply && formatted ? `* ${formatted}` : formatted;
    return roughPadRow(lbl, val, width);
}

function roughSplitRow(left, right, width = ROUGH_ESTIMATE_WIDTH) {
    const l = String(left || '').trim();
    const r = String(right || '').trim();
    if (!r) return l;
    return roughPadRow(l, r, width);
}

/** Right column width reserved for date/time on estimate header. */
const ROUGH_HEADER_RIGHT_RESERVE = 18;

function roughHeaderTwoCol(left, right, width = ROUGH_ESTIMATE_WIDTH) {
    const l = String(left || '');
    const r = String(right || '').trim();
    if (!r) return l;
    const maxLeft = Math.max(8, width - ROUGH_HEADER_RIGHT_RESERVE);
    let lVis = roughVisibleLen(l);
    let leftOut = l;
    if (lVis > maxLeft) {
        leftOut = l.slice(0, maxLeft);
        lVis = roughVisibleLen(leftOut);
    }
    const gap = Math.max(1, width - lVis - roughVisibleLen(r));
    return `${leftOut}${' '.repeat(gap)}${r}`;
}

/** Discount rows — label regular weight; amount bold on the right. */
function roughDiscountRow(label, amount, width = ROUGH_ESTIMATE_WIDTH) {
    const plainLabel = String(label || '').trim();
    const val = formatRoughRowValue(-Math.abs(Number(amount) || 0));
    const boldVal = roughBold(val);
    const gap = Math.max(1, width - plainLabel.length - roughVisibleLen(boldVal));
    return `${plainLabel}${' '.repeat(gap)}${boldVal}`;
}

function roughQtyForLine(line) {
    return Math.max(1, Number(line?.qty) || 1);
}

/** e.g. Disc on MC Value (150 x 5) when qty > 1 */
function roughLabelWithPcsBreakdown(baseLabel, totalAmount, qty) {
    const q = Math.max(1, Number(qty) || 1);
    if (q <= 1) return String(baseLabel || '').trim();
    const total = Math.abs(Number(totalAmount) || 0);
    if (total <= 0) return String(baseLabel || '').trim();
    const perPc = Math.round(total / q);
    if (perPc <= 0) return String(baseLabel || '').trim();
    return `${String(baseLabel || '').trim()} (${perPc} x ${q})`;
}

function roughMcValueKvLabel(line, mcVal) {
    const qty = roughQtyForLine(line);
    if (qty <= 1) return 'MC Value';
    const total = Number(mcVal) || 0;
    if (total <= 0) return 'MC Value';
    let perPc;
    if (isMcPerPieceType(line?.mc_type)) {
        const catalog = roughCatalogMcRatePerUnit(line);
        if (catalog != null && Number(catalog) > 0) {
            perPc = Math.round(Number(catalog));
        } else {
            perPc = Math.round(total / qty);
        }
    } else {
        perPc = Math.round(total / qty);
    }
    return `MC Value (${perPc} x ${qty})`;
}

function roughSandwichAmount(amount, width = ROUGH_ESTIMATE_WIDTH) {
    const val = roughMoney(amount);
    const dash = '--------';
    const pad = Math.max(0, width - dash.length);
    const dashLine = `${' '.repeat(pad)}${dash}`;
    const valPad = Math.max(0, width - val.length);
    const valLine = `${' '.repeat(valPad)}${val}`;
    return `${dashLine}\n${valLine}\n${dashLine}`;
}

function roughIstParts(iso) {
    const d = iso instanceof Date ? iso : new Date(iso);
    if (Number.isNaN(d.getTime())) return null;
    const utcMs = d.getTime() + d.getTimezoneOffset() * 60_000;
    const ist = new Date(utcMs + 330 * 60_000);
    return {
        dd: String(ist.getDate()).padStart(2, '0'),
        mm: String(ist.getMonth() + 1).padStart(2, '0'),
        yyyy: ist.getFullYear(),
        h: ist.getHours(),
        min: ist.getMinutes(),
    };
}

function resolveRoughBillDateTime(bill) {
    const createdRaw = bill?.created_at;
    if (createdRaw) {
        const created = new Date(createdRaw);
        if (!Number.isNaN(created.getTime())) return created;
    }
    const billRaw = bill?.bill_date;
    const s = String(billRaw || '').trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s.slice(0, 10))) {
        const nowParts = roughIstParts(new Date());
        if (nowParts) {
            return new Date(
                `${s.slice(0, 10)}T${String(nowParts.h).padStart(2, '0')}:${String(nowParts.min).padStart(2, '0')}:00`,
            );
        }
    }
    if (billRaw) {
        const billD = new Date(billRaw);
        if (!Number.isNaN(billD.getTime())) return billD;
    }
    return new Date();
}

function formatRoughHeaderDate(raw) {
    const parts = roughIstParts(raw instanceof Date ? raw : raw ? new Date(raw) : new Date());
    if (!parts) return '';
    return `${parts.dd}-${parts.mm}-${parts.yyyy}`;
}

function formatRoughHeaderTime(raw) {
    const parts = roughIstParts(raw instanceof Date ? raw : raw ? new Date(raw) : new Date());
    if (!parts) return '';
    let h = parts.h;
    const ampm = h >= 12 ? 'PM' : 'AM';
    h = h % 12 || 12;
    const min = String(parts.min).padStart(2, '0');
    return `${String(h).padStart(2, '0')}:${min} ${ampm}`;
}

function buildRoughEstimateHeaderLines(bill, printFormats) {
    const pf = migratePrintFormats(printFormats);
    const session = bill.session && typeof bill.session === 'object' ? bill.session : {};
    const shopName = String(
        bill.shop_name || resolveShopNameForPrint(pf, bill, bill?.reseller_shop_name),
    ).trim();
    const estNo = extractEstimateNo(bill.bill_number);
    const when = resolveRoughBillDateTime(bill);
    const customerName = String(bill.customer_name || 'Walk-in').trim();
    const customerMobile = String(
        bill.customer_mobile || session.mobile || session.customerMobile || '',
    ).trim();
    const customerLine = customerMobile ? `${customerName} / ${customerMobile}` : customerName;
    const dateLabel = formatRoughHeaderDate(when);
    const timeLabel = formatRoughHeaderTime(when);
    const staffName = roughEmpName(bill, session);
    return [
        roughHeaderTwoCol(roughBold(shopName.toUpperCase()), `DATE : ${dateLabel}`),
        roughHeaderTwoCol(roughBold(`ESTIMATE NO ${estNo}`), `TIME : ${timeLabel}`),
        roughHeaderTwoCol(customerLine, staffName),
    ];
}

function extractHeaderRates(session, rates) {
    const dr = Array.isArray(session?.displayRates) ? session.displayRates : [];
    const findDisplay = (key, divisor) => {
        const row = dr.find((r) => String(r?.metal_type || '').toLowerCase() === key);
        if (row && row.display_rate != null) {
            const n = Number(row.display_rate);
            if (Number.isFinite(n) && n > 0) return Math.round(n / divisor);
        }
        return null;
    };
    let silver = rates?.silver != null ? Math.round(Number(rates.silver)) : findDisplay('silver', 1000);
    let gold22 = findDisplay('gold_22k', 10);
    let gold18 = findDisplay('gold_18k', 10);
    const goldPerG = Number(session?.goldPerG ?? session?.gold_per_g ?? rates?.gold ?? 0);
    if (!gold22 && goldPerG > 0) gold22 = Math.round(goldPerG * 0.916);
    if (!gold18 && goldPerG > 0) gold18 = Math.round(goldPerG * 0.75);
    if (silver == null && rates?.silver != null) silver = Math.round(Number(rates.silver));
    return { silver, gold22, gold18 };
}

function roughEmpName(bill, session) {
    return String(
        session?.operatorDisplayName ||
            session?.operatorName ||
            session?.empName ||
            bill?.operator_name ||
            bill?.emp_name ||
            '',
    ).trim();
}

function isGiftEstimateLine(line) {
    if (line?.mrpMode || line?.manualCategory === 'gift') return true;
    const inv = String(line?.invoice_item_name || '').toUpperCase();
    if (inv.includes('GIFT ITEM')) return true;
    const pieceRate = Number(line?.unitInr ?? line?.fixed_price ?? 0);
    const wt = Number(line?.weightGm ?? line?.net_weight ?? 0);
    return pieceRate > 0 && wt <= 0;
}

function isGoldEstimateLine(line) {
    if (isGiftEstimateLine(line)) return false;
    if (isOldExchangeEstimateLine(line)) return false;
    return String(line?.metal_type || '').toLowerCase().startsWith('gold');
}

function isOldExchangeEstimateLine(line) {
    return line?.manualCategory === 'old';
}

function oldExchangeGrossWeightGm(line) {
    const weight = Number(line?.weightGm ?? line?.originalWeightGm);
    if (!Number.isFinite(weight) || weight < 0) return 0;
    const dust = Number(line?.oldDustStoneGm ?? 0);
    const dustAmt = Number.isFinite(dust) && dust > 0 ? dust : 0;
    const g = Number(line?.gross_weight);
    if (Number.isFinite(g) && g >= 0) return g;
    return Math.max(0, Math.round((weight - dustAmt) * 1000) / 1000);
}

function buildMarlechaOldExchangeItemSection(line, idx, gstEnabled = true) {
    const out = [];
    const title = roughItemDisplayName(line) || 'Silver Item';
    out.push(roughBold(`OLD ITEM ${idx} : ${title}`));
    const wtIn = Number(line?.weightGm ?? line?.originalWeightGm);
    pushIf(out, roughKvRow('Weight', Number.isFinite(wtIn) && wtIn > 0 ? wtIn.toFixed(3) : ''));
    const dust = Number(line?.oldDustStoneGm);
    if (Number.isFinite(dust) && dust > 0) {
        pushIf(out, roughKvRow('Dust/Stone', dust.toFixed(3)));
        pushIf(out, roughValueUnderline());
    }
    const grossWt = oldExchangeGrossWeightGm(line);
    pushIf(out, roughKvRow('Gross Weight', grossWt > 0 ? grossWt.toFixed(3) : ''));
    const pct = Number(line?.oldExchangePct);
    if (Number.isFinite(pct) && pct > 0) {
        pushIf(out, roughKvRow('Old Percentage', `${pct.toFixed(2)}%`, ROUGH_ESTIMATE_WIDTH, { multiply: true }));
        pushIf(out, roughValueUnderline());
    }
    const rate = Number(line?.ratePerGram);
    if (Number.isFinite(rate) && rate > 0) {
        pushIf(out, roughKvRow('Old Rate/Gm', rate.toFixed(2), ROUGH_ESTIMATE_WIDTH, { multiply: true }));
        pushIf(out, roughValueUnderline());
    }
    const credit = Math.abs(Number(line?.lineTotalInr) || 0);
    if (credit > 0) {
        pushIf(out, roughKvRow('Gross', credit));
    }
    out.push(roughDash(ROUGH_ESTIMATE_WIDTH));
    const total = Number(line?.lineTotalInr) || 0;
    pushIf(out, roughKvRow('Nett (C.R)', total));
    out.push(roughDash(ROUGH_ESTIMATE_WIDTH));
    return { lines: out, taxable: total, savings: 0, total };
}

function roughItemDisplayName(line) {
    const skuNorm = String(line?.sku || '')
        .trim()
        .toLowerCase();
    if (skuNorm === 'silver gift items') {
        const product = String(line?.name || line?.product_name || '').trim();
        if (product) return product;
    }
    return String(
        line?.sku ||
            line?.product_name ||
            line?.name ||
            line?.invoice_item_name ||
            line?.style_code ||
            'Item',
    ).trim();
}

function roughLessWeight(line) {
    const bagWt = Number(line?.bag_wt) || 0;
    if (bagWt <= 0) return 0;
    const bagsRaw = String(line?.bags || '').trim();
    const bagsNum = Number(bagsRaw);
    if (Number.isFinite(bagsNum) && bagsNum > 0) return bagWt * bagsNum;
    if (bagsRaw) return bagWt;
    return 0;
}

function roughOtherCharges(line, opts = {}) {
    const excludeDiamond = opts.excludeDiamond === true;
    let fixed = 0;
    const wt = Number(line?.weightGm ?? line?.originalWeightGm ?? line?.net_weight) || 0;
    if (wt > 0 && !isGiftEstimateLine(line)) {
        fixed = Number(line?.fixed_price) || 0;
    }
    return (
        fixed +
        (Number(line?.box_charges) || 0) +
        (Number(line?.stone_charges) || 0) +
        (excludeDiamond ? 0 : Number(line?.diamond_charges) || 0)
    );
}

function roughOtherChargesLabel(line) {
    const stone = Number(line?.stone_charges) || 0;
    const box = Number(line?.box_charges) || 0;
    if (stone > 0 && box > 0) return 'Other Charges';
    if (stone > 0) return 'Stone Charges';
    if (box > 0) return 'Box Charges';
    return 'Other Charges';
}

function roughMcDisplayValue(line, rateSlab, printFormats) {
    if (!shouldShowRoughMcLine(line, rateSlab, printFormats)) return null;
    const mcRate = Number(line?.mc_rate);
    if (Number.isFinite(mcRate) && mcRate > 0) return mcRate;
    if (isGoldSlabRMcMode(line, rateSlab, printFormats)) {
        const mc = line?.displayMcInr != null ? Number(line.displayMcInr) : NaN;
        if (Number.isFinite(mc) && mc > 0) return Math.round(mc);
    }
    return null;
}

function roughStandardMcAmountInr(line, rateSlab, printFormats) {
    if (!shouldShowRoughMcLine(line, rateSlab, printFormats)) return 0;
    if (line?.displayMcBeforeDiscount != null && Number(line.displayMcBeforeDiscount) > 0) {
        return Math.round(Number(line.displayMcBeforeDiscount));
    }
    const mcRate = roughCatalogMcRatePerUnit(line);
    if (mcRate != null && mcRate > 0) {
        const { wt, qty } = roughMcWeightOrQty(line);
        if (isMcPerPieceType(line?.mc_type)) return Math.round(mcRate * qty);
        if (wt > 0) return Math.round(mcRate * wt);
        return Math.round(mcRate);
    }
    const legacyRate = Number(line?.mc_rate);
    if (Number.isFinite(legacyRate) && legacyRate > 0) {
        const { wt, qty } = roughMcWeightOrQty(line);
        if (isMcPerPieceType(line?.mc_type)) return Math.round(legacyRate * qty);
        if (wt > 0) return Math.round(legacyRate * wt);
        return Math.round(legacyRate);
    }
    if (isGoldSlabRMcMode(line, rateSlab, printFormats) && Number(line?.displayMcInr) > 0) {
        return Math.round(Number(line.displayMcInr));
    }
    return 0;
}

function roughAppliedMcAmountInr(line, rateSlab, printFormats) {
    if (!shouldShowRoughMcLine(line, rateSlab, printFormats)) return 0;
    if (
        line?.displayMcBeforeDiscount != null &&
        line?.displayMcInr != null &&
        Number(line.displayMcBeforeDiscount) > Number(line.displayMcInr)
    ) {
        return Math.round(Number(line.displayMcInr));
    }
    const mcRate = roughAppliedMcRatePerUnit(line, rateSlab);
    const { wt, qty } = roughMcWeightOrQty(line);
    if (isMcPerPieceType(line?.mc_type)) return Math.round(mcRate * qty);
    if (wt > 0) return Math.round(mcRate * wt);
    return Math.round(mcRate);
}

function roughMcAmountInr(line, rateSlab, printFormats) {
    return roughStandardMcAmountInr(line, rateSlab, printFormats);
}

function roughMcDiscountAmount(line, rateSlab, rates, printFormats) {
    if (isRetailQuoteSlab(rateSlab)) return 0;
    if (isGoldEstimateLine(line)) return 0;
    const pf = printFormats || {};
    const before = Number(line?.displayMcBeforeDiscount);
    const after = Number(line?.displayMcInr);
    if (Number.isFinite(before) && Number.isFinite(after) && before > after) {
        return Math.round(before - after);
    }
    const std = roughStandardMcAmountInr(line, rateSlab, pf);
    const applied = roughAppliedMcAmountInr(line, rateSlab, pf);
    if (std > applied) return Math.round(std - applied);
    if (rateSlab === 'R') return computeSlabRLineDiscounts(line, rates, rateSlab).mcDisc;
    const base = roughCatalogMcRatePerUnit(line);
    const slabMc = roughAppliedMcRatePerUnit(line, rateSlab);
    if (base != null && base > slabMc) {
        const { wt, qty } = roughMcWeightOrQty(line);
        const stdAmt = isMcPerPieceType(line?.mc_type) ? base * qty : base * (wt > 0 ? wt : qty);
        const appAmt = isMcPerPieceType(line?.mc_type)
            ? slabMc * qty
            : slabMc * (wt > 0 ? wt : qty);
        if (stdAmt > appAmt) return Math.round(stdAmt - appAmt);
    }
    return 0;
}

function roughLinePureWeightTotalForSilverDisc(line) {
    const net = Number(line?.originalWeightGm ?? line?.weightGm ?? line?.net_weight) || 0;
    const qty = Math.max(1, Number(line?.qty) || 1);
    if (net <= 0) return 0;
    const wastRaw = line?.displayWastagePct ?? line?.wastage_pct;
    const wast = Number(wastRaw);
    const wastPct = Number.isFinite(wast) && wast > 0 ? wast : 0;
    const perPc = wastPct > 0 ? net * (1 + wastPct / 100) : net;
    return Math.round(perPc * qty * 1000) / 1000;
}

function roughSilverRateDiscountInfo(line, rates, rateSlab = 'R') {
    if (isRetailQuoteSlab(rateSlab)) return { amount: 0, label: 'Disc on Silver Rate' };
    const totalPureWt = roughLinePureWeightTotalForSilverDisc(line);
    const liveSilver = rates?.silver != null ? Number(rates.silver) : null;
    const lineRate = line?.ratePerGram != null ? Number(line.ratePerGram) : null;
    if (totalPureWt > 0 && liveSilver != null && lineRate != null && liveSilver > lineRate) {
        const perG = Math.round(liveSilver - lineRate);
        const wtLabel =
            Math.round(totalPureWt) === totalPureWt
                ? String(Math.round(totalPureWt))
                : String(totalPureWt);
        return {
            amount: Math.round((liveSilver - lineRate) * totalPureWt),
            label: `Disc on Silver Rate (${wtLabel} x ${perG})`,
        };
    }
    return { amount: 0, label: 'Disc on Silver Rate' };
}

function roughGoldRateLabel(line) {
    const p = Number(line?.purity) || 0;
    if ((p >= 74 && p <= 76) || Math.abs(p - 75) < 1.5) return 'Rate/Gm (18ct)';
    return 'Rate/Gm (22ct)';
}

function roughVAddnPercent(line, rateSlab, printFormats) {
    if (isGoldEstimateLine(line)) {
        const wast = line?.displayWastagePct ?? line?.wastage_pct;
        const n = Number(wast);
        return Number.isFinite(n) && n > 0 ? n : 0;
    }
    if (isGoldSlabRMcMode(line, rateSlab, printFormats)) return 0;
    const wast = line?.displayWastagePct ?? line?.wastage_pct;
    const n = Number(wast);
    return Number.isFinite(n) && n > 0 ? n : 0;
}

function erpGoldBillableWeightGmJs(netWt, purityPct, wastagePct) {
    const net = Number(netWt) || 0;
    if (net <= 0) return 0;
    const p = Math.max(0, Number(purityPct) || 0);
    const w = Math.max(0, Number(wastagePct) || 0);
    const combinedPct = p + w;
    if (combinedPct <= 0) return Math.floor(net * 1000 + 1e-9) / 1000;
    const billable = net * (combinedPct / 100);
    return Math.floor(billable * 1000 + 1e-9) / 1000;
}

function roughMetalValueForLine(line, rates, rateSlab, printFormats) {
    const wt = Number(line?.weightGm ?? line?.net_weight) || 0;
    const rate = Number(roughRateForLine(line, rates)) || 0;
    const qty = Math.max(1, Number(line?.qty) || 1);
    const wtUnits = isMcPerPieceType(line?.mc_type) ? qty : 1;
    if (wt <= 0 || rate <= 0) return 0;
    if (isGoldEstimateLine(line)) {
        const vPct = roughVAddnPercent(line, rateSlab, printFormats);
        const purity = Number(line?.purity) || 75;
        const p = Math.max(0, purity) / 100;
        const w = Math.max(0, vPct) / 100;
        const factor = p + w;
        return Math.round(wt * factor * rate * wtUnits * 100) / 100;
    }
    const vaddnG = Number(roughVAddnGrams(line, rateSlab, printFormats)) || 0;
    return Math.round(rate * (wt + vaddnG) * wtUnits * 100) / 100;
}

function roughPreDiscountSubtotal(line, rates, rateSlab, printFormats) {
    return Math.round(
        roughMetalValueForLine(line, rates, rateSlab, printFormats) +
            roughMcAmountInr(line, rateSlab, printFormats) +
            roughOtherCharges(line, { excludeDiamond: true }),
    );
}

function roughNetSubtotalAfterDiscounts(line, rates, rateSlab, printFormats) {
    const preDisc = roughPreDiscountSubtotal(line, rates, rateSlab, printFormats);
    const silverDisc = roughSilverRateDiscountInfo(line, rates, rateSlab);
    const mcDisc = roughMcDiscountAmount(line, rateSlab, rates, printFormats);
    const totalDisc =
        (roughDiscountVisible(silverDisc.amount) ? silverDisc.amount : 0) +
        (roughDiscountVisible(mcDisc) ? mcDisc : 0);
    return Math.max(0, Math.round(preDisc - totalDisc));
}

function roughGiftDiscountInfo(line, gstEnabled = true, rateSlab = 'R') {
    if (isRetailQuoteSlab(rateSlab)) {
        const qty = Number(line?.qty) || 1;
        const effPer =
            Number(line?.fixed_price_r) > 0
                ? Number(line.fixed_price_r)
                : Number(line?.unitInr ?? line?.fixed_price) || 0;
        const taxable = effPer > 0 ? Math.round(effPer * qty * 100) / 100 : 0;
        return { basePer: effPer, effPer, mrpTotal: taxable, disc: 0, taxable };
    }
    const qty = Number(line?.qty) || 1;
    const basePer =
        Number(line?.mrpListPrice) > 0
            ? Number(line.mrpListPrice)
            : Number(line?.fixed_price) || 0;
    const effPer =
        Number(line?.fixed_price_r) > 0
            ? Number(line.fixed_price_r)
            : Number(line?.unitInr ?? line?.fixed_price) || basePer;
    const mrpTotal = basePer > 0 ? Math.round(basePer * qty * 100) / 100 : 0;
    const effPiecesTotal = Math.round(effPer * qty * 100) / 100;
    const disc = mrpTotal > 0 ? Math.max(0, Math.round((mrpTotal - effPiecesTotal) * 100) / 100) : 0;
    const pct = mrpTotal > 0 ? Math.round((disc / mrpTotal) * 100) : 0;
    const itemTotal = Math.round(Number(line?.lineTotalInr) || 0);
    const taxable = lineTaxableFromTotal(itemTotal, gstEnabled);
    return { basePer, mrpTotal, disc, pct, taxable, itemTotal, effPiecesTotal };
}

function pushIf(out, row) {
    if (row) out.push(row);
}

function buildMarlechaSilverItemSection(line, idx, rateSlab, rates, printFormats, gstEnabled = true) {
    const out = [];
    const tag = String(line?.barcode || line?.code || '').trim();
    const qty = Math.max(1, Number(line?.qty) || 1);
    out.push(roughBold(`Item ${idx} : ${roughItemDisplayName(line)}`));
    if (tag) out.push(`Tag : ${tag}`);
    pushIf(out, roughKvRow('Weight (gm)', Number(line?.weightGm ?? line?.net_weight) || 0));
    if (qty > 1) pushIf(out, roughKvRow('Pcs', qty));
    const vPct = roughVAddnPercent(line, rateSlab, printFormats);
    if (vPct > 0) {
        pushIf(out, roughKvRow('V. ADDN (%)', `${vPct.toFixed(2)}%`, ROUGH_ESTIMATE_WIDTH, { multiply: true }));
    }
    pushIf(out, roughKvRow('Rate/Gm', roughRateForLine(line, rates)));
    const mcVal = roughMcValueAmount(line, rateSlab, printFormats);
    if (mcVal > 0) pushIf(out, roughKvRow(roughMcValueKvLabel(line, mcVal), mcVal));

    const otherCh = roughOtherCharges(line, { excludeDiamond: true });
    if (otherCh > 0) {
        pushIf(out, roughKvRow(roughOtherChargesLabel(line), otherCh));
    }

    const preDisc = roughPreDiscountSubtotal(line, rates, rateSlab, printFormats);
    out.push(roughSandwichAmount(preDisc));

    const silverDisc = roughSilverRateDiscountInfo(line, rates, rateSlab);
    const mcDisc = roughMcDiscountAmount(line, rateSlab, rates, printFormats);
    if (!isRetailQuoteSlab(rateSlab) && roughDiscountVisible(silverDisc.amount)) {
        pushIf(out, roughDiscountRow(silverDisc.label, silverDisc.amount));
    }
    if (!isRetailQuoteSlab(rateSlab) && roughDiscountVisible(mcDisc)) {
        pushIf(
            out,
            roughDiscountRow(roughLabelWithPcsBreakdown('Disc on MC Value', mcDisc, qty), mcDisc),
        );
    }

    const lineTotalStored = Math.round(Number(line?.lineTotalInr) || 0);
    let taxable = roughNetSubtotalAfterDiscounts(line, rates, rateSlab, printFormats);
    let itemTotal = Math.round(splitRoughGst(taxable, gstEnabled).gross);
    if (lineTotalStored > 0) {
        taxable = lineTaxableFromTotal(lineTotalStored, gstEnabled);
        itemTotal = lineTotalStored;
    }
    out.push(roughSandwichAmount(taxable));
    const gst = splitRoughGst(taxable, gstEnabled);
    if (gstEnabled) {
        pushIf(out, roughKvRow('CGST (1.5%)', gst.cgst));
        pushIf(out, roughKvRow('SGST (1.5%)', gst.sgst));
    }
    out.push(roughPadRow(roughBold('Total :'), roughBold(roughMoneyRoundedTotal(itemTotal))));
    out.push(roughDash(ROUGH_ESTIMATE_WIDTH));

    const savings =
        (roughDiscountVisible(silverDisc.amount) ? silverDisc.amount : 0) +
        (roughDiscountVisible(mcDisc) ? mcDisc : 0);
    return { lines: out, taxable, savings, total: itemTotal };
}

function buildMarlechaGiftItemSection(line, idx, rateSlab = 'R', gstEnabled = true) {
    const out = [];
    const tag = String(line?.barcode || line?.code || '').trim();
    const qty = roughQtyForLine(line);
    const gift = roughGiftDiscountInfo(line, gstEnabled, rateSlab);
    out.push(roughBold(`Item ${idx} : ${roughItemDisplayName(line)}`));
    if (tag) out.push(`Tag : ${tag}`);
    pushIf(out, roughKvRow('Qty', qty));
    if (gift.basePer > 0) pushIf(out, roughKvRow('MRP', gift.basePer));
    if (gift.disc > 0) {
        pushIf(
            out,
            roughDiscountRow(roughLabelWithPcsBreakdown('Disc on MRP', gift.disc, qty), gift.disc),
        );
    }
    out.push(roughSandwichAmount(gift.taxable));
    const gst = splitRoughGst(gift.taxable, gstEnabled);
    if (gstEnabled) {
        pushIf(out, roughKvRow('CGST (1.5%)', gst.cgst));
        pushIf(out, roughKvRow('SGST (1.5%)', gst.sgst));
    }
    const itemTotal = gift.itemTotal > 0 ? gift.itemTotal : Math.round(gst.gross);
    out.push(roughPadRow(roughBold('Total :'), roughBold(roughMoneyRoundedTotal(itemTotal))));
    out.push(roughDash(ROUGH_ESTIMATE_WIDTH));
    return { lines: out, taxable: gift.taxable, savings: gift.disc, total: itemTotal };
}

function buildMarlechaGoldItemSection(line, idx, rateSlab, rates, printFormats, gstEnabled = true) {
    const out = [];
    const tag = String(line?.barcode || line?.code || '').trim();
    out.push(roughBold(`Item ${idx} : ${roughItemDisplayName(line)}`));
    if (tag) out.push(`Tag : ${tag}`);
    pushIf(out, roughKvRow('Weight (gm)', Number(line?.weightGm ?? line?.net_weight) || 0));
    pushIf(out, roughKvRow('Less Weight', roughLessWeight(line)));
    pushIf(out, roughKvRow(roughGoldRateLabel(line), roughRateForLine(line, rates)));
    const vGold = roughVAddnPercent(line, rateSlab, printFormats);
    if (Number(vGold) > 0) {
        pushIf(out, roughKvRow('V.ADDN (%)', `${vGold}%`, ROUGH_ESTIMATE_WIDTH, { multiply: true }));
    } else {
        pushIf(out, roughKvRow('V.ADDN (%)', vGold));
    }
    pushIf(out, roughKvRow('MC', roughMcDisplayValue(line, rateSlab, printFormats)));
    pushIf(out, roughKvRow('Other Charges', roughOtherCharges(line, { excludeDiamond: true })));
    pushIf(out, roughKvRow('Diamond Charges', Number(line?.diamond_charges) || 0));

    const preDisc = roughPreDiscountSubtotal(line, rates, rateSlab, printFormats);
    out.push(roughSandwichAmount(preDisc));

    const taxable = lineTaxableFromTotal(line?.lineTotalInr, gstEnabled);
    out.push(roughSandwichAmount(taxable));
    const gst = splitRoughGst(taxable, gstEnabled);
    const itemTotal = Math.round(gst.gross);
    if (gstEnabled) {
        pushIf(out, roughKvRow('CGST (1.5%)', gst.cgst));
        pushIf(out, roughKvRow('SGST (1.5%)', gst.sgst));
    }
    out.push(roughPadRow(roughBold('Total :'), roughBold(roughMoneyRoundedTotal(itemTotal))));
    out.push(roughDash(ROUGH_ESTIMATE_WIDTH));
    return { lines: out, taxable, savings: 0, total: itemTotal };
}

function buildMarlechaEstimateItemSection(line, idx, rateSlab, rates, printFormats, gstEnabled = true) {
    if (isOldExchangeEstimateLine(line)) return buildMarlechaOldExchangeItemSection(line, idx, gstEnabled);
    if (isGiftEstimateLine(line)) return buildMarlechaGiftItemSection(line, idx, rateSlab, gstEnabled);
    if (isGoldEstimateLine(line)) return buildMarlechaGoldItemSection(line, idx, rateSlab, rates, printFormats, gstEnabled);
    return buildMarlechaSilverItemSection(line, idx, rateSlab, rates, printFormats, gstEnabled);
}

function computeSlabRLineDiscounts(line, rates, rateSlab = 'R') {
    const out = { metalDisc: 0, mcDisc: 0 };
    if (isRetailQuoteSlab(rateSlab)) return out;
    const wt = Number(line.weightGm ?? line.net_weight) || 0;
    if (wt <= 0) return out;
    const liveSilver = rates?.silver != null ? Number(rates.silver) : null;
    const lineRate = line.ratePerGram != null ? Number(line.ratePerGram) : null;
    if (isSilverLine(line) && liveSilver != null && lineRate != null && liveSilver > lineRate) {
        out.metalDisc = Math.round((liveSilver - lineRate) * wt);
    }
    const baseMc = roughCatalogMcRatePerUnit(line);
    const slabMc = printPieceSlabMcRatePerUnit(line, rateSlab);
    if (baseMc != null && baseMc > 0 && slabMc != null && baseMc > Number(slabMc)) {
        const mcType = String(line.mc_type || '').toUpperCase();
        if (mcType.includes('/PC') || mcType.includes('PER PC')) {
            out.mcDisc = Math.round((baseMc - Number(slabMc)) * (Number(line.qty) || 1));
        } else {
            out.mcDisc = Math.round((baseMc - Number(slabMc)) * wt);
        }
    }
    return out;
}

function buildRoughEstimateContent(bill, printFormats, rates, isDuplicate) {
    const pf = migratePrintFormats(printFormats);
    const session = bill.session && typeof bill.session === 'object' ? bill.session : {};
    if (session.goldSlabRShowMc === false) {
        pf.goldSlabRShowMc = false;
    }
    const rateSlab = String(session.rateSlab || 'R').toUpperCase();
    const gstOn = billGstEnabled(bill);
    const printBill = enrichBillLinesForEstimatePrint(bill, rateSlab);
    const out = [];

    out.push(roughDash(ROUGH_ESTIMATE_WIDTH));

    const items = printBill.lines || [];
    let grandTotal = 0;
    let totalSavings = 0;
    const nonGiftItems = items.filter((ln) => !isGiftEstimateLine(ln));
    const allGoldBill =
        nonGiftItems.length > 0 && nonGiftItems.every((ln) => isGoldEstimateLine(ln));
    for (let i = 0; i < items.length; i += 1) {
        const block = buildMarlechaEstimateItemSection(items[i], i + 1, rateSlab, rates, pf, gstOn);
        out.push(...block.lines);
        grandTotal += block.total || 0;
        totalSavings += block.savings || 0;
    }

    if (!items.length) {
        out.push('Item 1 : —');
        out.push('Tag : —');
        out.push(roughDash(ROUGH_ESTIMATE_WIDTH));
    }

    if (!grandTotal && Number(bill.total_inr) > 0) {
        grandTotal = Math.round(Number(bill.total_inr));
    } else {
        grandTotal = Math.round(grandTotal);
    }

    const preDiscountTotal = Math.round(grandTotal + (roughDiscountVisible(totalSavings) ? totalSavings : 0));
    out.push('='.repeat(ROUGH_ESTIMATE_WIDTH));
    out.push(
        roughPadRow(roughBold('Total :'), roughBold(roughMoneyRoundedTotal(preDiscountTotal))),
    );
    if (!allGoldBill && roughDiscountVisible(totalSavings)) {
        out.push(
            roughPadRow(roughBold('Total Savings :'), roughBold(roughMoneyRoundedTotal(totalSavings))),
        );
    }
    out.push(roughGrandTotalRow('Grand Total :', roughMoneyRoundedTotal(grandTotal)));
    out.push('='.repeat(ROUGH_ESTIMATE_WIDTH));
    out.push('Valid for One Hour Only');
    out.push('GST will be issued on Confirmation GST Bill');
    out.push('Join Our Savings Plan');
    out.push('');
    out.push('');

    return out.join('\n');
}

function buildRoughEstimateCopy(bill, printFormats, rates, isDuplicate) {
    const pf = migratePrintFormats(printFormats);
    const printRates = enrichPrintRatesFromBill(bill, rates);
    const headerLines = buildRoughEstimateHeaderLines(bill, pf);
    const content = buildRoughEstimateContent(bill, printFormats, printRates, isDuplicate);
    return [...headerLines, content].join('\n');
}

function buildRoughEstimateBody(bill, printFormats, rates) {
    const printRates = enrichPrintRatesFromBill(bill, rates);
    return buildRoughEstimateCopy(bill, printFormats, printRates, false);
}

function buildSampleBillForPreview(kind) {
    const isSilver =
        kind === 'estimate_silver' ||
        kind === 'silver' ||
        kind === 'estimate_sheet' ||
        kind === 'sheet';
    const rateSlab = isSilver ? 'R' : 'R';
    return {
        shop_name: 'B N MARLECHA SILVER',
        bill_number: 'EST-1042',
        bill_date: new Date().toISOString(),
        customer_name: 'Sample Customer',
        customer_mobile: '9841166668',
        customer_address: 'Sample Address',
        total_inr: 125000,
        session: {
            rateSlab,
            goldPerG: 13200,
            silverPerG: 270,
            goldSlabRShowMc: true,
        },
        lines: isSilver
            ? [
                  {
                      barcode: 'CHO-69321',
                      sku: 'PLAIN CHOMBU',
                      style_code: 'CHOMBU',
                      product_name: 'CHO',
                      metal_type: 'SILVER',
                      weightGm: 450.4,
                      purity: 80,
                      mc_rate: 4,
                      mc_rate_slab_r: 0,
                      mc_type: 'MC/GM',
                      ratePerGram: 265,
                      lineTotalInr: 118500,
                      qty: 1,
                  },
                  ...(kind === 'estimate_sheet' || kind === 'sheet'
                      ? [
                            {
                                barcode: '386512',
                                sku: 'SILVER GIFT ITEMS',
                                style_code: 'GIFT',
                                product_name: 'SILVER GIFT ITEMS',
                                metal_type: 'SILVER',
                                weightGm: 18.25,
                                purity: 80,
                                mc_rate: 7,
                                mc_rate_slab_r: 0,
                                mc_type: 'MC/GM',
                                ratePerGram: 245,
                                lineTotalInr: 6456,
                                qty: 1,
                            },
                            {
                                barcode: '514983',
                                sku: 'SILVER GIFT ITEMS',
                                style_code: 'GIFT',
                                product_name: 'SILVER GIFT ITEMS',
                                metal_type: 'SILVER',
                                weightGm: 45.5,
                                purity: 80,
                                mc_rate: 7,
                                mc_rate_slab_r: 0,
                                mc_type: 'MC/GM',
                                ratePerGram: 245,
                                lineTotalInr: 14253,
                                qty: 1,
                            },
                        ]
                      : []),
              ]
            : [
                  {
                      barcode: 'GOLD-001',
                      sku: 'RING',
                      style_code: 'RING',
                      product_name: 'Gold Ring',
                      metal_type: 'GOLD',
                      weightGm: 8.5,
                      purity: 91.6,
                      mc_rate: 450,
                      mc_rate_slab_r: 225,
                      mc_type: 'MC/GM',
                      ratePerGram: 13200,
                      lineTotalInr: 115000,
                      qty: 1,
                  },
              ],
    };
}

function parseEstimateSheetLayout(raw) {
    let paper = 'A5';
    let marginMm = 10;
    let fontPt = 9;
    let fontName = 'Courier New';
    const bodyLines = [];
    for (const line of String(raw || '').split('\n')) {
        const t = line.trim();
        const paperM = t.match(/^PAPER\s+(\S+)/i);
        if (paperM) {
            paper = String(paperM[1] || 'A5').toUpperCase();
            continue;
        }
        const marginM = t.match(/^MARGIN_MM\s+([\d.]+)/i);
        if (marginM) {
            const n = parseFloat(marginM[1]);
            if (Number.isFinite(n) && n >= 0) marginMm = n;
            continue;
        }
        const fontPtM = t.match(/^FONT_PT\s+([\d.]+)/i);
        if (fontPtM) {
            const n = parseFloat(fontPtM[1]);
            if (Number.isFinite(n) && n >= 6) fontPt = n;
            continue;
        }
        const fontM = t.match(/^FONT\s+(.+)$/i);
        if (fontM) {
            fontName = String(fontM[1] || '').trim() || 'Courier New';
            continue;
        }
        bodyLines.push(line);
    }
    if (!['A4', 'A5', 'A6', 'LETTER', 'HALFLETTER', 'HALLETTER'].includes(paper)) {
        paper = 'A5';
    }
    if (paper === 'HALLETTER') paper = 'HALFLETTER';
    return { paper, marginMm, fontPt, fontName, body: bodyLines.join('\n').trim() };
}

function resolveEstimateSheetPrinterName(hw) {
    const sp = hw?.estimateSheetPrinter || {};
    const name = sp.windowsPrinterName || 'Epson L3310 Series';
    return String(name).trim() || 'Epson L3310 Series';
}

function renderEstimateSheet(bill, printFormats, rates, hw, resellerShopName) {
    bill = enrichBillForPrint(bill, printFormats, resellerShopName);
    const pf = migratePrintFormats(printFormats);
    const session = bill.session && typeof bill.session === 'object' ? bill.session : {};
    const rateSlab = String(session.rateSlab || 'R').toUpperCase();
    bill = enrichBillLinesForEstimatePrint(bill, rateSlab);
    const printRates = enrichPrintRatesFromBill(bill, rates);
    const layout = parseEstimateSheetLayout(pf.estimateSheetTemplate || DEFAULT_ESTIMATE_SHEET_TEMPLATE);
    const paperFallback = String(hw?.estimateSheetPrinter?.paperSize || '').toUpperCase();
    if (paperFallback && !/\bPAPER\b/i.test(String(pf.estimateSheetTemplate || ''))) {
        if (['A4', 'A5', 'A6', 'LETTER', 'HALFLETTER'].includes(paperFallback)) {
            layout.paper = paperFallback;
        }
    }
    const marlecha = buildRoughEstimateCopy(bill, printFormats, printRates, false);
    let body = layout.body;
    if (!body || /\{\{\s*estimate_body\s*\}\}/i.test(body)) {
        body = String(body || '{{estimate_body}}').replace(/\{\{\s*estimate_body\s*\}\}/gi, marlecha);
    }
    if (/\{\{/.test(body)) {
        const vars = buildBillTemplateVars(bill, printFormats, printRates);
        vars.estimate_body = marlecha;
        body = renderTemplate(body, vars, { plainText: true });
    }
    return {
        text: stripEscPosPlainText(String(body || marlecha).replace(/\r\n/g, '\n').trim()),
        paper: layout.paper,
        marginMm: layout.marginMm,
        fontPt: layout.fontPt,
        fontName: layout.fontName,
        windowsPrinterName: resolveEstimateSheetPrinterName(hw),
    };
}

function renderEstimateEscPos(bill, printFormats, rates, resellerShopName) {
    bill = enrichBillForPrint(bill, printFormats, resellerShopName);
    const pf = migratePrintFormats(printFormats);
    const session = bill.session && typeof bill.session === 'object' ? bill.session : {};
    const rateSlab = String(session.rateSlab || 'R').toUpperCase();
    bill = enrichBillLinesForEstimatePrint(bill, rateSlab);
    const printRates = enrichPrintRatesFromBill(bill, rates);
    if (pf.estimatePrintMode === 'custom') {
        const template = resolveEstimateTemplateForBill(bill.lines, pf);
        const vars = buildBillTemplateVars(bill, printFormats, printRates);
        const body = renderTemplate(template, vars, { plainText: true });
        return textToEscPos(body);
    }
    const headerLines = buildRoughEstimateHeaderLines(bill, pf);
    const bodyText = buildRoughEstimateContent(bill, printFormats, printRates, false);
    const estNo = extractEstimateNo(bill.bill_number);
    return assembleRoughEstimateEscPos(headerLines, bodyText, estNo);
}

function previewTemplateText(template, bill, printFormats, rates) {
    const vars = buildBillTemplateVars(bill, printFormats, rates);
    try {
        vars.estimate_body = buildRoughEstimateCopy(bill, printFormats, rates, false);
    } catch {
        vars.estimate_body = vars.estimate_body || '';
    }
    return renderTemplate(template || DEFAULT_BILL_TEMPLATE, vars, { plainText: true });
}

function resolveBillingWindowsPrinterName(hw) {
    const bp = hw?.billingPrinter || {};
    const name =
        bp.windowsPrinterName ||
        bp.windowsPrinter?.name ||
        bp.windowsName ||
        'EPSON TM-m30III Receipt';
    return String(name).trim() || 'EPSON TM-m30III Receipt';
}

function resolveBillsBanaoWindowsPrinterName(hw) {
    const bb = hw?.billsBanaoPrinter || {};
    const name = bb.windowsPrinterName || 'Bills Banao Printer';
    return String(name).trim() || 'Bills Banao Printer';
}

function resolveBillingPrinterConfig(hw) {
    const bp = hw?.billingPrinter || {};
    if (bp.type === 'windows') {
        const name = resolveBillingWindowsPrinterName(hw);
        if (!name) return null;
        return { type: 'windows', address: name };
    }
    if (!bp.address) return null;
    const isNetwork = bp.type === 'network' || /^\d+\.\d+\.\d+\.\d+/.test(String(bp.address));
    if (isNetwork) {
        return {
            type: 'network',
            address: String(bp.address).trim(),
            port: Number(bp.port) || 9100,
        };
    }
    return {
        type: 'serial',
        address: String(bp.address).trim(),
    };
}

function escPosToBase64(escPos) {
    return Buffer.from(String(escPos || ''), 'latin1').toString('base64');
}

function shouldUsePrnTemplate(profile, printFormats) {
    const pf = printFormats || {};
    if (profile?.labelFormat === 'tspl') return false;
    if (isZebraLabelProfile(profile)) {
        if (pf.labelUseZebraPrn === false) return false;
        return !!(
            String(pf.labelZebraPrnTemplate || '').trim() ||
            (Array.isArray(pf.labelZebraPrnRules) && pf.labelZebraPrnRules.length)
        );
    }
    if (isTvsLp46LabelProfile(profile)) {
        if (pf.labelUseTvsLp46Prn === false) return false;
        return !!(
            String(pf.labelTvsLp46PrnTemplate || '').trim() ||
            String(pf.labelPrnTemplate || '').trim() ||
            (Array.isArray(pf.labelTvsLp46PrnRules) && pf.labelTvsLp46PrnRules.length)
        );
    }
    if (profile?.labelFormat === 'prn') return true;
    return pf.labelUsePrn !== false;
}

module.exports = {
    DEFAULT_LABEL_PRN,
    DEFAULT_LABEL_PRN_3ACROSS,
    DEFAULT_LABEL_ZPL,
    DEFAULT_LABEL_PRN_GOLD,
    DEFAULT_LABEL_PRN_SILVER,
    DEFAULT_LABEL_PRN_SILVER_EXTRAS,
    TSC_PRN_LAYOUT_STANDARD,
    TSC_PRN_LAYOUT_3ACROSS,
    normalizeTscPrnLayout,
    resolveEffectiveTscPrnLayout,
    DEFAULT_BILL_TEMPLATE,
    DEFAULT_ESTIMATE_TEMPLATE_GOLD,
    DEFAULT_ESTIMATE_TEMPLATE_SILVER,
    DEFAULT_ESTIMATE_SHEET_TEMPLATE,
    LABEL_RULE_FIELD_KEYS,
    normalizePrnTemplate,
    normalizePrnTemplateWithFallback,
    formatTsplLineEndings,
    stripTsplLayoutDirectives,
    parseTsplMultiColumnLayout,
    resolveItemMultiColumnLayout,
    columnPitchDotsFromSheet,
    composeTsplMultiColumnRow,
    batchRenderedPrnLabels,
    batchThreeAcrossLabelRows,
    fixTsplQrcodeCommands,
    labelHeightMmFromTspl,
    tsplQrContent,
    renderTemplate,
    renderPrnLabel,
    renderPrnLabelForPiece,
    resolveLabelPrnTemplate,
    resolveLabelZebraPrnTemplate,
    migrateLabelPrnRules,
    migrateLabelPrn3AcrossRules,
    migrateLabelZebraPrnRules,
    isZplLabelTemplate,
    isZebraLabelProfile,
    isTvsLp46LabelProfile,
    resolveLabelTvsLp46PrnTemplate,
    migrateLabelTvsLp46PrnRules,
    migrateZplPlaceholders,
    preserveZplTemplate,
    normalizeLabelTemplate,
    buildDefaultLabelPrnRules,
    resolveShopNameForPrint,
    stripEscPosPlainText,
    ruleMatchesPiece,
    pieceFieldHasValue,
    newRuleId,
    resolvePcsLabel,
    buildLabelTemplateVars,
    buildLabelTemplateVarsFromItemData,
    buildBillTemplateVars,
    buildLinesTable,
    buildRoughEstimateBody,
    enrichBillForPrint,
    enrichBillLinesMcCatalogForPrint,
    enrichBillLinesForEstimatePrint,
    buildSampleBillForPreview,
    previewTemplateText,
    renderBillEscPos,
    renderEstimateEscPos,
    renderEstimateSheet,
    parseEstimateSheetLayout,
    resolveEstimateSheetPrinterName,
    resolveEstimateTemplateForBill,
    migratePrintFormats,
    preserveBillTemplate,
    resolveBillingPrinterConfig,
    resolveBillingWindowsPrinterName,
    resolveBillsBanaoWindowsPrinterName,
    escPosToBase64,
    buildSampleReceiptEscPos,
    shouldUsePrnTemplate,
};
