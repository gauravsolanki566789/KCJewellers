import { formatPvCategoryLabel } from '@/lib/erp-pv-category'
import { formatPvGrams, formatPvWeightGrams } from '@/lib/erp-pv-weight'

export type PvLineLike = {
  sku?: string | null
  style_code?: string | null
  weight_gm?: number | string | null
  metal_pct?: number | string | null
}

export type PvLabelSource = {
  pv_number?: string | null
  vendor_name?: string | null
  customer_name?: string | null
  metal_type?: string | null
  pv_metal_type?: string | null
  pv_category?: string | null
  style_code?: string | null
  sku?: string | null
  status?: string | null
  pv_status?: string | null
  weight_kg?: number | null
  weight_gm?: number | null
  pending_weight_kg?: number | null
  pending_weight_gm?: number | null
  entry_date?: string | null
  pv_lines?: PvLineLike[] | null
}

export function formatPvMetalLabel(raw?: string | null): string {
  const s = String(raw || '').trim().toLowerCase()
  if (!s) return ''
  if (s.includes('gold')) return 'Gold'
  if (s.includes('silver')) return 'Silver'
  if (s === 'general' || s === 'other') return 'General'
  return s.charAt(0).toUpperCase() + s.slice(1)
}

export function isPvGoldMetal(pv?: { metal_type?: string | null; pv_metal_type?: string | null } | null): boolean {
  const label = formatPvMetalLabel(pv?.metal_type || pv?.pv_metal_type || '')
  return label.toLowerCase().includes('gold')
}

export function formatPvLinePurityPct(raw: unknown): string {
  const n = Number(raw)
  if (!Number.isFinite(n) || n <= 0) return ''
  const r = Math.round(n * 1000) / 1000
  const s = Number.isInteger(r) ? String(r) : String(r)
  return `${s}%`
}

/** Bucket key for per-line weight caps — gold PVs split same SKU by purity. */
/** When Excel purity is blank, use the sole PV line purity for that SKU (gold PV). */
export function inferPvBucketPurityPct(
  skuKey: string,
  rowPurity: number | null,
  pv: PvLabelSource | null | undefined,
): number | null {
  if (rowPurity != null && Number.isFinite(rowPurity) && rowPurity > 0) return rowPurity
  if (!pv || !skuKey) return null
  const lines = (pv.pv_lines || []).filter(
    (l) => String(l.sku || '').trim().toUpperCase() === skuKey,
  )
  const purities = lines
    .map((l) => Number(l.metal_pct))
    .filter((p) => Number.isFinite(p) && p > 0)
  if (purities.length === 1) return purities[0]!
  return null
}

export function pvSkuPurityBucketKey(
  sku: string,
  metalPct: unknown,
  isGoldPv: boolean,
): string {
  const k = String(sku || '').trim().toUpperCase()
  if (!k) return ''
  if (!isGoldPv) return k
  const p = Number(metalPct)
  if (Number.isFinite(p) && p > 0) return `${k}@${p}`
  return k
}

function lineSkuWeightParts(lines: PvLineLike[], isGoldPv: boolean): string[] {
  return lines
    .map((l) => {
      const sku = String(l.sku || '').trim()
      if (!sku) return ''
      const wt = Number(l.weight_gm)
      const pctLabel =
        isGoldPv && l.metal_pct != null && Number(l.metal_pct) > 0
          ? ` ${formatPvLinePurityPct(l.metal_pct)}`
          : ''
      if (Number.isFinite(wt) && wt > 0) {
        return `${sku} ${formatPvGrams(wt).replace(/\s*g$/i, '')}g${pctLabel}`
      }
      return sku + pctLabel
    })
    .filter(Boolean)
}

export function pvPartyDisplayName(pv: PvLabelSource): string {
  const customer = String(pv.customer_name || '').trim()
  const vendor = String(pv.vendor_name || '').trim()
  return customer || vendor
}

/** Compact PV summary for lists / stock upload header (metal ledger shops). */
export function formatPvDisplaySummary(
  pv: PvLabelSource,
  opts?: { includeVendor?: boolean; includePending?: boolean; includeDate?: boolean },
): string {
  const parts: string[] = []
  const party = pvPartyDisplayName(pv)
  if (opts?.includeVendor !== false) {
    if (party) parts.push(party)
    else if (pv.pv_number) parts.push(String(pv.pv_number))
  } else if (pv.pv_number) parts.push(String(pv.pv_number))

  const cat = formatPvCategoryLabel(pv.pv_category)
  if (cat) parts.push(cat)

  const metal = formatPvMetalLabel(pv.metal_type || pv.pv_metal_type)
  if (metal) parts.push(metal)

  const lines = Array.isArray(pv.pv_lines) ? pv.pv_lines : []
  const isGoldPv = isPvGoldMetal(pv)
  const lineParts = lineSkuWeightParts(lines, isGoldPv)
  if (lineParts.length > 1) {
    parts.push(...lineParts)
  } else if (lineParts.length === 1) {
    const only = lines[0]
    const style = String(only?.style_code || pv.style_code || '').trim()
    parts.push(style ? `${style} / ${lineParts[0]}` : lineParts[0])
  } else {
    const style = String(pv.style_code || '').trim()
    const sku = String(pv.sku || '').trim()
    if (style && sku) parts.push(`${style} / ${sku}`)
    else if (sku) parts.push(sku)
    else if (style) parts.push(style)
  }

  const hold =
    pv.weight_gm != null && Number.isFinite(Number(pv.weight_gm))
      ? formatPvGrams(Number(pv.weight_gm))
      : pv.weight_kg != null
        ? formatPvWeightGrams(pv.weight_kg)
        : ''
  if (hold) parts.push(hold)

  if (opts?.includePending) {
    const pending =
      pv.pending_weight_gm != null && Number.isFinite(Number(pv.pending_weight_gm))
        ? formatPvGrams(Number(pv.pending_weight_gm))
        : pv.pending_weight_kg != null
          ? formatPvWeightGrams(pv.pending_weight_kg)
          : ''
    if (pending) parts.push(`pending ${pending}`)
  }

  const status = String(pv.status || pv.pv_status || '').trim()
  if (status) parts.push(status)

  return parts.filter(Boolean).join(' · ')
}

export function pvAllowedSkuSet(pv: {
  sku?: string | null
  pv_lines?: PvLineLike[] | null
} | null | undefined): Set<string> {
  const set = new Set<string>()
  if (!pv) return set
  for (const l of pv.pv_lines || []) {
    const s = String(l.sku || '').trim().toUpperCase()
    if (s) set.add(s)
  }
  const top = String(pv.sku || '').trim().toUpperCase()
  if (top) set.add(top)
  return set
}

/** Max overshoot allowed vs PV line weight (grams). */
export const PV_SKU_WEIGHT_EPSILON_GM = 0.0001

export function roundStockGm(n: number): number {
  if (!Number.isFinite(n)) return 0
  return Math.round(n * 10000) / 10000
}

export function pvSkuWeightLimitGmMap(
  pv: ({ sku?: string | null; weight_gm?: number | null; metal_type?: string | null; pv_metal_type?: string | null; pv_lines?: PvLineLike[] | null } | null) | undefined,
): Map<string, number> {
  const m = new Map<string, number>()
  if (!pv) return m
  const isGoldPv = isPvGoldMetal(pv)
  for (const l of pv.pv_lines || []) {
    const k = pvSkuPurityBucketKey(String(l.sku || ''), l.metal_pct, isGoldPv)
    const w = roundStockGm(Number(l.weight_gm))
    if (k && w > 0) m.set(k, w)
  }
  const topSku = String(pv.sku || '').trim().toUpperCase()
  const topWt = roundStockGm(Number(pv.weight_gm ?? 0))
  const topKey = pvSkuPurityBucketKey(topSku, null, isGoldPv)
  if (topKey && topWt > 0 && !m.has(topKey)) m.set(topKey, topWt)
  return m
}

function pvSkuHasMultiplePurities(
  pv: PvLabelSource | null | undefined,
  skuKey: string,
): boolean {
  if (!pv || !skuKey) return false
  const pcts = new Set<number>()
  for (const l of pv.pv_lines || []) {
    if (String(l.sku || '').trim().toUpperCase() !== skuKey) continue
    const p = Number(l.metal_pct)
    if (Number.isFinite(p) && p > 0) pcts.add(p)
  }
  return pcts.size > 1
}

function parsePreviewPurityPct(raw: unknown): number | null {
  if (raw == null || String(raw).trim() === '') return null
  const n = Number(String(raw).replace(/%/g, '').trim())
  return Number.isFinite(n) && n > 0 ? n : null
}

function purityMatchesPvLine(a: number, b: number): boolean {
  return Math.abs(a - b) < 0.02
}

export function parsePreviewWeightGm(weight: string): number {
  const raw = String(weight || '')
    .trim()
    .replace(/,/g, '')
  const n = Number(raw)
  return roundStockGm(n)
}

function formatReasonGm(gm: number): string {
  const r = roundStockGm(gm)
  return Number.isInteger(r) ? String(r) : String(r)
}

export type PvPreviewRowLike = {
  sku: string
  weight: string
  purity?: string | number | null
  accepted?: boolean
  reason?: string
}

/** PV SKU allowlist + per-SKU cumulative weight vs PV line limits (incl. batch already uploaded). */
export function revalidatePvPreviewRows<T extends PvPreviewRowLike>(
  rows: T[],
  pv: PvLabelSource | null | undefined,
  existingGmBySku: Record<string, number> = {},
): T[] {
  const allowed = pvAllowedSkuSet(pv)
  const limits = pvSkuWeightLimitGmMap(pv)
  const checkWeight = limits.size > 0
  const isGoldPv = isPvGoldMetal(pv)
  const runningInFile: Record<string, number> = {}

  return rows.map((row) => {
    const skuKey = String(row.sku || '').trim().toUpperCase()
    const wt = parsePreviewWeightGm(row.weight)
    const rowPurity = parsePreviewPurityPct(row.purity)

    if (allowed.size > 0) {
      if (!skuKey) {
        return { ...row, accepted: false, reason: 'Missing SKU' }
      }
      if (!allowed.has(skuKey)) {
        return {
          ...row,
          accepted: false,
          reason: `Not on PV (allowed: ${[...allowed].join(', ')})`,
        }
      }
    }

    if (!Number.isFinite(wt) || wt <= 0) {
      return { ...row, accepted: false, reason: 'Invalid or missing weight' }
    }

    if (isGoldPv && pv && skuKey) {
      const multiPurity = pvSkuHasMultiplePurities(pv, skuKey)
      const pvLinesForSku = (pv.pv_lines || []).filter(
        (l) => String(l.sku || '').trim().toUpperCase() === skuKey,
      )
      const pvPurities = pvLinesForSku
        .map((l) => Number(l.metal_pct))
        .filter((p) => Number.isFinite(p) && p > 0)
      if (multiPurity && rowPurity == null) {
        return {
          ...row,
          accepted: false,
          reason: `${skuKey}: fill Purity % in Excel — this PV has multiple purities for this SKU`,
        }
      }
      if (rowPurity != null && pvPurities.length > 0) {
        const match = pvPurities.some((p) => purityMatchesPvLine(p, rowPurity))
        if (!match) {
          const expect = pvPurities.map((p) => formatPvLinePurityPct(p)).join(', ')
          return {
            ...row,
            accepted: false,
            reason: `${skuKey}: purity ${formatPvLinePurityPct(rowPurity)} not on PV (expected ${expect})`,
          }
        }
      } else if (pvLinesForSku.length === 1 && pvLinesForSku[0]?.metal_pct != null) {
        const expect = Number(pvLinesForSku[0].metal_pct)
        if (Number.isFinite(expect) && expect > 0 && rowPurity != null && !purityMatchesPvLine(expect, rowPurity)) {
          return {
            ...row,
            accepted: false,
            reason: `${skuKey}: purity ${formatPvLinePurityPct(rowPurity)} not on PV (expected ${formatPvLinePurityPct(expect)})`,
          }
        }
      }
    }

    const bucketPurity = inferPvBucketPurityPct(skuKey, rowPurity, pv)
    const bucketKey = skuKey ? pvSkuPurityBucketKey(skuKey, bucketPurity, isGoldPv) : ''

    if (checkWeight && bucketKey) {
      const limit = limits.get(bucketKey)
      if (limit == null && isGoldPv && skuKey) {
        const hasPurityBucket = [...limits.keys()].some(
          (k) => k === skuKey || k.startsWith(`${skuKey}@`),
        )
        if (hasPurityBucket && bucketPurity == null) {
          return {
            ...row,
            accepted: false,
            reason: `${skuKey}: fill Purity % in Excel — required for PV weight check`,
          }
        }
      }
      if (limit != null) {
        const base = roundStockGm(existingGmBySku[bucketKey] || 0)
        const prior = roundStockGm(runningInFile[bucketKey] || 0)
        const totalAfter = roundStockGm(base + prior + wt)
        if (totalAfter - limit > PV_SKU_WEIGHT_EPSILON_GM) {
          const extra =
            base > 0
              ? ` (already ${formatReasonGm(base)}g in batch + ${formatReasonGm(prior + wt)}g in file)`
              : prior > 0
                ? ` (${formatReasonGm(prior + wt)}g in file)`
                : ''
          const pctNote =
            isGoldPv && rowPurity != null ? ` @ ${formatPvLinePurityPct(rowPurity)}` : ''
          return {
            ...row,
            accepted: false,
            reason: `${skuKey}${pctNote}: ${formatReasonGm(totalAfter)}g exceeds PV max ${formatReasonGm(limit)}g${extra}`,
          }
        }
        runningInFile[bucketKey] = roundStockGm(prior + wt)
      }
    }

    return { ...row, accepted: true, reason: 'OK — matches PV' }
  })
}
