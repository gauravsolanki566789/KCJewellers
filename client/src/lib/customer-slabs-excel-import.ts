import {
  DEFAULT_ERP_SLAB_LABELS,
  type ErpSlabSettings,
  slabRelatedFieldLabel,
} from '@/lib/erp-slab-settings'
import type { ErpRateSlab } from '@/lib/erp-billing-pricing'

export type CustomerSlabExcelRateFields = {
  wastage_pct?: number
  mc_rate?: number
  mc_rate_slab_r?: number
  mc_rate_slab_r1?: number
  mc_rate_slab_w?: number
  mc_rate_slab_f?: number
  metal_slab_r_pct?: number
  metal_slab_r1_pct?: number
  metal_slab_w_pct?: number
  metal_slab_f_pct?: number
}

export type CustomerSlabExcelRow = {
  customer_name?: string
  metal_type: string
  style_code: string
  sku?: string
  rates: CustomerSlabExcelRateFields
}

function normalizeHeaderKey(raw: string): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[_\s]+/g, ' ')
    .replace(/\s+%/g, ' %')
}

function numOrUndef(raw: unknown): number | undefined {
  if (raw == null || raw === '') return undefined
  const n = Number(String(raw).replace(/[,₹\s]/g, ''))
  return Number.isFinite(n) ? n : undefined
}

type RateFieldKey = keyof CustomerSlabExcelRateFields

function slabLabelNorm(settings: ErpSlabSettings, key: ErpRateSlab): string {
  const v = String(settings.labels[key] || DEFAULT_ERP_SLAB_LABELS[key]).trim()
  return normalizeHeaderKey(v)
}

/** Map normalized Excel header → customer slab rate field (uses shop slab rename labels). */
export function customerSlabHeaderFieldMap(settings: ErpSlabSettings): Map<string, RateFieldKey> {
  const map = new Map<string, RateFieldKey>()
  const add = (headers: string[], field: RateFieldKey) => {
    for (const h of headers) map.set(normalizeHeaderKey(h), field)
  }

  add(['wastage %', 'wast %', 'wastage', 'wast'], 'wastage_pct')
  add(['mc'], 'mc_rate')

  const r = slabLabelNorm(settings, 'R')
  const r1 = slabLabelNorm(settings, 'R1')
  const w = slabLabelNorm(settings, 'W')
  const f = slabLabelNorm(settings, 'F')

  add([`mc r`, `mc slab r`, `mc ${r}`], 'mc_rate_slab_r')
  add([`mc r1`, `mc slab r1`, `mc spot`, `mc ${r1}`], 'mc_rate_slab_r1')
  add([`mc w`, `mc slab w`, `mc adv`, `mc wholesale`, `mc ${w}`], 'mc_rate_slab_w')
  add([`mc f`, `mc slab f`, `mc ${f}`], 'mc_rate_slab_f')

  add([`met r %`, `metal r %`, `met ${r} %`, `metal ${r} %`], 'metal_slab_r_pct')
  add([`met r1 %`, `metal r1 %`, `met spot %`, `metal spot %`, `met ${r1} %`, `metal ${r1} %`], 'metal_slab_r1_pct')
  add([`met w %`, `metal w %`, `met adv %`, `metal adv %`, `met ${w} %`, `metal ${w} %`], 'metal_slab_w_pct')
  add([`met f %`, `metal f %`, `met ${f} %`, `metal ${f} %`], 'metal_slab_f_pct')

  return map
}

const CUSTOMER_KEYS = ['customer', 'customer name', 'party', 'party name']
const METAL_KEYS = ['metal', 'metal type']
const STYLE_KEYS = ['style', 'style code', 'style name']
const SKU_KEYS = ['sku', 'sku code', 'item code']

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

function pickRates(row: Record<string, unknown>, settings: ErpSlabSettings): CustomerSlabExcelRateFields {
  const headerMap = customerSlabHeaderFieldMap(settings)
  const rates: CustomerSlabExcelRateFields = {}
  for (const [rawKey, val] of Object.entries(row)) {
    const hk = normalizeHeaderKey(rawKey)
    const field = headerMap.get(hk)
    if (!field) continue
    if (field === 'mc_rate' && hk !== 'mc') continue
    const n = numOrUndef(val)
    if (n !== undefined) rates[field] = n
  }
  return rates
}

function rowHasAnyRate(rates: CustomerSlabExcelRateFields): boolean {
  return Object.values(rates).some((v) => v != null && Number.isFinite(v))
}

export function parseCustomerSlabsExcelRows(
  rawRows: Record<string, unknown>[],
  settings: ErpSlabSettings,
): { rows: CustomerSlabExcelRow[]; skipped: number } {
  const out: CustomerSlabExcelRow[] = []
  let skipped = 0
  for (const row of rawRows) {
    const style_code = pickCell(row, STYLE_KEYS).slice(0, 128)
    const customer_name = pickCell(row, CUSTOMER_KEYS).slice(0, 255) || undefined
    const metalRaw = pickCell(row, METAL_KEYS)
    const sku = pickCell(row, SKU_KEYS).slice(0, 128) || undefined
    const styleLooksHeader = normalizeHeaderKey(style_code) === 'style' || normalizeHeaderKey(style_code) === 'style code'
    if (styleLooksHeader && !pickCell(row, SKU_KEYS)) {
      skipped += 1
      continue
    }
    if (!style_code) {
      skipped += 1
      continue
    }
    const rates = pickRates(row, settings)
    if (!rowHasAnyRate(rates)) {
      skipped += 1
      continue
    }
    const metal_type = (metalRaw || 'Silver').slice(0, 32)
    out.push({ customer_name, metal_type, style_code, sku, rates })
  }
  return { rows: out, skipped }
}

export async function readCustomerSlabsExcelFile(
  file: File,
  settings: ErpSlabSettings,
): Promise<{ rows: CustomerSlabExcelRow[]; skipped: number }> {
  const buf = await file.arrayBuffer()
  const XLSX = await import('xlsx')
  const wb = XLSX.read(buf, { type: 'array' })
  const sheet = wb.Sheets[wb.SheetNames[0] || '']
  if (!sheet) return { rows: [], skipped: 0 }
  const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' })
  return parseCustomerSlabsExcelRows(raw, settings)
}

export function customerSlabsSampleColumnHeaders(settings: ErpSlabSettings): string[] {
  const labels = { ...DEFAULT_ERP_SLAB_LABELS, ...settings.labels }
  return [
    'CUSTOMER',
    'METAL',
    'STYLE',
    'WASTAGE %',
    slabRelatedFieldLabel('mc_rate', labels),
    slabRelatedFieldLabel('mc_rate_slab_r1', labels),
    slabRelatedFieldLabel('mc_rate_slab_w', labels),
    slabRelatedFieldLabel('metal_slab_r1_pct', labels),
    slabRelatedFieldLabel('metal_slab_w_pct', labels),
  ]
}

export async function downloadCustomerSlabsSampleExcel(settings: ErpSlabSettings): Promise<void> {
  const XLSX = await import('xlsx')
  const headers = customerSlabsSampleColumnHeaders(settings)
  const sample = {
    [headers[0]]: 'JP JEWELLERY',
    [headers[1]]: 'SILVER',
    [headers[2]]: 'CASTING',
    [headers[3]]: '',
    [headers[4]]: 60,
    [headers[5]]: 70,
    [headers[6]]: 60,
    [headers[7]]: '',
    [headers[8]]: '',
  }
  const ws = XLSX.utils.json_to_sheet([sample])
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, 'Customer slabs')
  XLSX.writeFile(wb, 'customerslabs-sample.xlsx')
}