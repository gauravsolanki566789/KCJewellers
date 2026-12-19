import {
  DEFAULT_ERP_SLAB_LABELS,
  type ErpSlabSettings,
  slabRelatedFieldLabel,
} from '@/lib/erp-slab-settings'
import type { ErpRateSlab } from '@/lib/erp-billing-pricing'

export type CustomerSlabExcelRateFields = {
  wastage_pct?: number
  wastage_pct_slab_r?: number
  wastage_pct_slab_r1?: number
  wastage_pct_slab_w?: number
  wastage_pct_slab_f?: number
  mc_rate?: number
  mc_rate_slab_r?: number
  mc_rate_slab_r1?: number
  mc_rate_slab_w?: number
  mc_rate_slab_f?: number
  metal_slab_r_pct?: number
  metal_slab_r1_pct?: number
  metal_slab_w_pct?: number
  metal_slab_f_pct?: number
  mc_type?: string
}

export type CustomerSlabExcelRow = {
  customer_name?: string
  metal_type: string
  style_code: string
  sku?: string
  purity?: number
  rates: CustomerSlabExcelRateFields
}

function normalizeHeaderKey(raw: string): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/%/g, ' %')
    .replace(/[_\s]+/g, ' ')
    .trim()
}

/** Match design-master style codes (Excel often has double spaces). */
export function collapseSlabStyleCode(raw: string): string {
  return String(raw || '')
    .replace(/\s+/g, ' ')
    .trim()
}

export function compactSlabCustomerKey(name: string | null | undefined): string {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '')
}

/** When a customer is picked on screen, keep only their rows from a multi-customer workbook. */
export function filterCustomerSlabRowsForCustomer<
  T extends { customer_name?: string },
>(rows: T[], customer: { name: string }): { rows: T[]; skippedOtherCustomers: number } {
  const target = compactSlabCustomerKey(customer.name)
  if (!target) return { rows, skippedOtherCustomers: 0 }
  const out: T[] = []
  let skippedOtherCustomers = 0
  for (const row of rows) {
    const rawName = String(row.customer_name || '').trim()
    if (!rawName) {
      out.push(row)
      continue
    }
    const key = compactSlabCustomerKey(rawName)
    if (key === target || key.includes(target) || target.includes(key)) {
      out.push(row)
    } else {
      skippedOtherCustomers += 1
    }
  }
  return { rows: out, skippedOtherCustomers }
}

function numOrUndef(raw: unknown): number | undefined {
  if (raw == null || raw === '') return undefined
  const n = Number(String(raw).replace(/[,₹\s]/g, ''))
  return Number.isFinite(n) ? n : undefined
}

type RateFieldKey = keyof Omit<CustomerSlabExcelRateFields, 'mc_type'>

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

  add(
    [`wastage % r`, `wast % r`, `wastage r`, `wastage % ${r}`, `wast % ${r}`],
    'wastage_pct_slab_r',
  )
  add(
    [`wastage % r1`, `wast % r1`, `wastage % spot`, `wast % spot`, `wastage spot`, `wastage % ${r1}`, `wast % ${r1}`],
    'wastage_pct_slab_r1',
  )
  add(
    [`wastage % w`, `wast % w`, `wastage % adv`, `wast % adv`, `wastage adv`, `wastage % ${w}`, `wast % ${w}`],
    'wastage_pct_slab_w',
  )
  add(
    [`wastage % f`, `wast % f`, `wastage % ${f}`, `wast % ${f}`],
    'wastage_pct_slab_f',
  )

  add([`met r %`, `metal r %`, `met ${r} %`, `metal ${r} %`], 'metal_slab_r_pct')
  add(
    [`met r1 %`, `metal r1 %`, `met spot %`, `metal spot %`, `met ${r1} %`, `metal ${r1} %`],
    'metal_slab_r1_pct',
  )
  add(
    [`met w %`, `metal w %`, `met adv %`, `metal adv %`, `met ${w} %`, `metal ${w} %`],
    'metal_slab_w_pct',
  )
  add([`met f %`, `metal f %`, `met ${f} %`, `metal ${f} %`], 'metal_slab_f_pct')

  return map
}

const CUSTOMER_KEYS = ['customer', 'customer name', 'party', 'party name']
const METAL_KEYS = ['metal', 'metal type']
const STYLE_KEYS = ['style', 'style code', 'style name']
const SKU_KEYS = ['sku', 'sku code', 'item code']
const PURITY_KEYS = ['purity', 'karat', 'kt']
const MCTYPE_KEYS = ['mctype', 'mc type', 'mc_type']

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
  const mcType = pickCell(row, MCTYPE_KEYS)
  if (mcType) rates.mc_type = mcType.slice(0, 32)
  return rates
}

function rowHasAnyRate(rates: CustomerSlabExcelRateFields): boolean {
  return Object.entries(rates).some(([k, v]) => {
    if (k === 'mc_type') return Boolean(v)
    return v != null && Number.isFinite(v as number)
  })
}

export function parseCustomerSlabsExcelRows(
  rawRows: Record<string, unknown>[],
  settings: ErpSlabSettings,
): { rows: CustomerSlabExcelRow[]; skipped: number } {
  const out: CustomerSlabExcelRow[] = []
  let skipped = 0
  for (const row of rawRows) {
    const style_code = collapseSlabStyleCode(pickCell(row, STYLE_KEYS)).slice(0, 128)
    const customer_name = pickCell(row, CUSTOMER_KEYS).slice(0, 255) || undefined
    const metalRaw = pickCell(row, METAL_KEYS)
    const sku = pickCell(row, SKU_KEYS).slice(0, 128) || undefined
    const purity = numOrUndef(pickCell(row, PURITY_KEYS))
    const styleLooksHeader =
      normalizeHeaderKey(style_code) === 'style' || normalizeHeaderKey(style_code) === 'style code'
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
    out.push({ customer_name, metal_type, style_code, sku, purity, rates })
  }
  return { rows: out, skipped }
}

export async function readCustomerSlabsExcelFile(
  file: File,
  settings: ErpSlabSettings,
): Promise<{ rows: CustomerSlabExcelRow[]; skipped: number; sheetName: string }> {
  const buf = await file.arrayBuffer()
  const XLSX = await import('xlsx')
  const wb = XLSX.read(buf, { type: 'array' })
  let bestName = wb.SheetNames[0] || ''
  let bestRaw: Record<string, unknown>[] = []
  for (const name of wb.SheetNames) {
    const sheet = wb.Sheets[name]
    if (!sheet) continue
    const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' })
    if (raw.length > bestRaw.length) {
      bestRaw = raw
      bestName = name
    }
  }
  if (!bestRaw.length) return { rows: [], skipped: 0, sheetName: bestName }
  const parsed = parseCustomerSlabsExcelRows(bestRaw, settings)
  return { ...parsed, sheetName: bestName }
}

export function customerSlabsSampleColumnHeaders(settings: ErpSlabSettings): string[] {
  const labels = { ...DEFAULT_ERP_SLAB_LABELS, ...settings.labels }
  return [
    'CUSTOMER',
    'METAL',
    'STYLE',
    'PURITY',
    'WASTAGE %',
    `WASTAGE% ${labels.R1 || 'SPOT'}`,
    `WASTAGE% ${labels.W || 'ADV'}`,
    slabRelatedFieldLabel('mc_rate', labels),
    slabRelatedFieldLabel('mc_rate_slab_r1', labels),
    slabRelatedFieldLabel('mc_rate_slab_w', labels),
    'MCTYPE',
    slabRelatedFieldLabel('metal_slab_r1_pct', labels),
    slabRelatedFieldLabel('metal_slab_w_pct', labels),
  ]
}

export async function downloadCustomerSlabsSampleExcel(settings: ErpSlabSettings): Promise<void> {
  const XLSX = await import('xlsx')
  const headers = customerSlabsSampleColumnHeaders(settings)
  const sample = {
    [headers[0]]: 'JP JEWELLERY',
    [headers[1]]: 'GOLD',
    [headers[2]]: 'CASTING',
    [headers[3]]: 91.7,
    [headers[4]]: 2,
    [headers[5]]: 3,
    [headers[6]]: 2,
    [headers[7]]: '',
    [headers[8]]: '',
    [headers[9]]: '',
    [headers[10]]: 'MC/GM',
    [headers[11]]: '',
    [headers[12]]: '',
  }
  const ws = XLSX.utils.json_to_sheet([sample])
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, 'Customer slabs')
  XLSX.writeFile(wb, 'customerslabs-sample.xlsx')
}
