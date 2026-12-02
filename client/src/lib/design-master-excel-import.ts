/** Parse Style + SKU + Product name map spreadsheets for design master import. */

export type DesignMasterExcelRow = {
  style_code: string
  sku: string
  product_name: string
}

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

export function parseDesignMasterExcelRows(
  rawRows: Record<string, unknown>[],
): { rows: DesignMasterExcelRow[]; skipped: number } {
  const out: DesignMasterExcelRow[] = []
  let skipped = 0
  for (const row of rawRows) {
    const style_code = pickCell(row, STYLE_KEYS).slice(0, 128)
    const sku = pickCell(row, SKU_KEYS).slice(0, 128)
    const product_name = pickCell(row, PRODUCT_KEYS).slice(0, 255)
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
    out.push({ style_code, sku, product_name })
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