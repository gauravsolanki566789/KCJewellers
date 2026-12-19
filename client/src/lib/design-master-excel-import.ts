/** Parse Style + SKU + Product name map spreadsheets for design master import. */

export type DesignMasterExcelRow = {
  style_code: string
  sku: string
  product_name: string
  metal_type?: string
  mc_type?: string
  purity?: number
}

const SAMPLE_ROWS: DesignMasterExcelRow[] = [
  {
    sku: 'SHS',
    style_code: 'Casting',
    product_name: 'STONE HARAM SET',
    metal_type: 'SILVER',
  },
  {
    sku: 'SRNG',
    style_code: 'Casting',
    product_name: 'STONE RING GENTS',
    metal_type: 'SILVER',
  },
  {
    sku: 'PC SHS',
    style_code: 'Paper Casting',
    product_name: 'PAPER CASTING STONE HARAM SET',
    metal_type: 'SILVER',
  },
  {
    sku: 'EFPCS',
    style_code: 'Electro Form',
    product_name: 'ELECTRO FORM PAPER CASTING SET',
    metal_type: 'SILVER',
  },
]

function normalizeHeaderKey(raw: string): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[_\s]+/g, ' ')
}

function pickCell(row: Record<string, unknown>, keys: string[]): string {
  const map = new Map<string, unknown>()
  for (const [k, v] of Object.entries(row)) {
    map.set(normalizeHeaderKey(k), v)
  }
  for (const key of keys) {
    const val = map.get(normalizeHeaderKey(key))
    if (val != null && String(val).trim() !== '') return String(val).trim()
  }
  return ''
}

const STYLE_KEYS = ['style code', 'style', 'style_code', 'style name']
const SKU_KEYS = ['sku', 'sku code', 'item code', 'itemcode']
const PRODUCT_KEYS = ['product name', 'product_name', 'productname', 'name', 'product', 'design group']
const METAL_KEYS = ['metal', 'metal type', 'metal_type', 'jewellery metal']
const MCTYPE_KEYS = ['mctype', 'mc type', 'mc_type', 'making charge type']
const PURITY_KEYS = ['purity', 'karat', 'kt']

function collapseStyleCode(raw: string): string {
  return String(raw || '')
    .replace(/\s+/g, ' ')
    .trim()
}

function numOrUndef(raw: unknown): number | undefined {
  if (raw == null || raw === '') return undefined
  const n = Number(String(raw).replace(/[,]/g, ''))
  return Number.isFinite(n) ? n : undefined
}

export function parseDesignMasterExcelRows(
  rawRows: Record<string, unknown>[],
): { rows: DesignMasterExcelRow[]; skipped: number } {
  const out: DesignMasterExcelRow[] = []
  let skipped = 0
  for (const row of rawRows) {
    const style_code = collapseStyleCode(pickCell(row, STYLE_KEYS)).slice(0, 128)
    const sku = pickCell(row, SKU_KEYS).slice(0, 128)
    const product_name = pickCell(row, PRODUCT_KEYS).slice(0, 255)
    const metal_type = pickCell(row, METAL_KEYS).slice(0, 64)
    const mc_type = pickCell(row, MCTYPE_KEYS).slice(0, 32) || undefined
    const purity = numOrUndef(pickCell(row, PURITY_KEYS) || pickCell(row, ['purity ']))
    const styleLooksHeader =
      normalizeHeaderKey(style_code) === 'style code' || normalizeHeaderKey(style_code) === 'style'
    const skuLooksHeader = normalizeHeaderKey(sku) === 'sku'
    if (styleLooksHeader && skuLooksHeader) {
      skipped += 1
      continue
    }
    if (!style_code || !sku) {
      skipped += 1
      continue
    }
    out.push({
      style_code,
      sku,
      product_name,
      metal_type: metal_type || undefined,
      mc_type,
      purity,
    })
  }
  return { rows: out, skipped }
}

export async function readDesignMasterExcelFile(file: File): Promise<DesignMasterExcelRow[]> {
  const buf = await file.arrayBuffer()
  const XLSX = await import('xlsx')
  const wb = XLSX.read(buf, { type: 'array' })
  const sheet = wb.Sheets[wb.SheetNames[0] || '']
  if (!sheet) return []
  const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' })
  const { rows } = parseDesignMasterExcelRows(raw)
  return rows
}

export async function downloadDesignMasterSampleExcel(): Promise<void> {
  const XLSX = await import('xlsx')
  const sheetRows = SAMPLE_ROWS.map((r) => ({
    SKU: r.sku,
    'Style Code': r.style_code,
    Product_name: r.product_name,
    METAL: r.metal_type || 'SILVER',
    MCTYPE: 'MC/GM',
    PURITY: 925,
  }))
  const ws = XLSX.utils.json_to_sheet(sheetRows)
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, 'Style SKU map')
  XLSX.writeFile(wb, 'design-master-style-sku-sample.xlsx')
}