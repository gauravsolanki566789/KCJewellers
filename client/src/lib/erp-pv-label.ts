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

function lineSkuWeightParts(lines: PvLineLike[]): string[] {
  return lines
    .map((l) => {
      const sku = String(l.sku || '').trim()
      if (!sku) return ''
      const wt = Number(l.weight_gm)
      if (Number.isFinite(wt) && wt > 0) return `${sku} ${formatPvGrams(wt).replace(/\s*g$/i, '')}g`
      return sku
    })
    .filter(Boolean)
}

/** Compact PV summary for lists / stock upload header (metal ledger shops). */
export function formatPvDisplaySummary(
  pv: PvLabelSource,
  opts?: { includeVendor?: boolean; includePending?: boolean; includeDate?: boolean },
): string {
  const parts: string[] = []
  if (opts?.includeVendor !== false && pv.vendor_name) parts.push(String(pv.vendor_name))
  else if (pv.pv_number) parts.push(String(pv.pv_number))

  const cat = formatPvCategoryLabel(pv.pv_category)
  if (cat) parts.push(cat)

  const metal = formatPvMetalLabel(pv.metal_type || pv.pv_metal_type)
  if (metal) parts.push(metal)

  const lines = Array.isArray(pv.pv_lines) ? pv.pv_lines : []
  const lineParts = lineSkuWeightParts(lines)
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
  pv: ({ sku?: string | null; weight_gm?: number | null; pv_lines?: PvLineLike[] | null } | null) | undefined,
): Map<string, number> {
  const m = new Map<string, number>()
  if (!pv) return m
  for (const l of pv.pv_lines || []) {
    const k = String(l.sku || '').trim().toUpperCase()
    const w = roundStockGm(Number(l.weight_gm))
    if (k && w > 0) m.set(k, w)
  }
  const topSku = String(pv.sku || '').trim().toUpperCase()
  const topWt = roundStockGm(Number(pv.weight_gm ?? 0))
  if (topSku && topWt > 0 && !m.has(topSku)) m.set(topSku, topWt)
  return m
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
  const runningInFile: Record<string, number> = {}

  return rows.map((row) => {
    const skuKey = String(row.sku || '').trim().toUpperCase()
    const wt = parsePreviewWeightGm(row.weight)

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

    if (checkWeight && skuKey) {
      const limit = limits.get(skuKey)
      if (limit != null) {
        const base = roundStockGm(existingGmBySku[skuKey] || 0)
        const prior = roundStockGm(runningInFile[skuKey] || 0)
        const totalAfter = roundStockGm(base + prior + wt)
        if (totalAfter - limit > PV_SKU_WEIGHT_EPSILON_GM) {
          const extra =
            base > 0
              ? ` (already ${formatReasonGm(base)}g in batch + ${formatReasonGm(prior + wt)}g in file)`
              : prior > 0
                ? ` (${formatReasonGm(prior + wt)}g in file)`
                : ''
          return {
            ...row,
            accepted: false,
            reason: `${skuKey}: ${formatReasonGm(totalAfter)}g exceeds PV max ${formatReasonGm(limit)}g${extra}`,
          }
        }
        runningInFile[skuKey] = roundStockGm(prior + wt)
      }
    }

    return { ...row, accepted: true, reason: 'OK — matches PV' }
  })
}
