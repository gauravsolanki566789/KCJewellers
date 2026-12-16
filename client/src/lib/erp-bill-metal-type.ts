import type { ErpBillLine } from '@/components/reseller/erp/erp-ui'

type MetalHintLine = Pick<
  ErpBillLine,
  'metal_type' | 'invoice_item_name' | 'manualCategory' | 'manualEntry'
>

function invoiceMetalFamily(inv: string): 'gold' | 'silver' | null {
  const u = inv.toUpperCase()
  if (u.includes('SILVER')) return 'silver'
  if (u.includes('GOLD')) return 'gold'
  return null
}

/** Stock Excel sometimes puts purity (92.5 / 925) in MetalType — must not break silver billing. */
export function looksLikePurityMetalType(raw: string): boolean {
  const s = raw.trim()
  if (!s) return false
  if (/^925$|^92\.5$|^92,5$/i.test(s)) return true
  const n = Number(s.replace(/,/g, ''))
  if (!Number.isFinite(n) || n <= 0) return false
  if (n >= 37 && n <= 100) return true
  if (n >= 370 && n <= 999) return true
  return false
}

/** Canonical metal_type for ERP pricing (silver | gold | …). */
export function normalizeErpBillMetalType(line: MetalHintLine): string {
  const raw = String(line.metal_type ?? '').trim()
  const lower = raw.toLowerCase()
  if (lower.startsWith('gold')) return lower.includes('jewellery') ? lower : 'gold'
  if (lower.startsWith('silver')) return lower
  if (lower.includes('gift')) return raw || 'gift items'

  const fromInv = invoiceMetalFamily(String(line.invoice_item_name || ''))
  if (fromInv) return fromInv

  const cat = String(line.manualCategory || '')
  if (cat === 'gold_jewellery' || cat === 'gold_articles' || cat === 'bullion') return 'gold'
  if (cat === 'jewellery' || cat === 'articles') return 'silver'

  if (looksLikePurityMetalType(raw)) {
    const fam = invoiceMetalFamily(String(line.invoice_item_name || ''))
    return fam === 'gold' ? 'gold' : 'silver'
  }

  return raw || 'silver'
}

export function withNormalizedErpMetalType<T extends ErpBillLine>(line: T): T {
  const metal_type = normalizeErpBillMetalType(line)
  const isSilver = metal_type.startsWith('silver')
  const next: T = { ...line, metal_type }
  if (isSilver && line.gross_weight != null && Number(line.gross_weight) > 0) {
    const net = Number(line.originalWeightGm ?? line.weightGm ?? 0)
    const gross = Number(line.gross_weight)
    if (net > 0 && gross > net + 0.05) {
      ;(next as ErpBillLine).gross_weight = null
    }
  }
  if (metal_type === line.metal_type && next.gross_weight === line.gross_weight) return line
  return next
}