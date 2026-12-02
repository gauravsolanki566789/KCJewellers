import type { ErpBillLine } from '@/components/reseller/erp/erp-ui'
import {
  tierSettingsForSlab,
  type CatalogSlabKind,
  type ResellerSlabSettings,
} from '@/lib/catalog-slab-pricing'
import type { ErpRateSlab } from '@/lib/erp-billing-pricing'
import { isMcPerGmBillingType } from '@/lib/erp-mc-type-field'
import { isMcPerPiece } from '@/lib/pricing'

function slabToKind(slab: ErpRateSlab): CatalogSlabKind {
  if (slab === 'R1') return 'slab_r1'
  if (slab === 'W') return 'slab_w'
  if (slab === 'F') return 'slab_f'
  if (slab === 'Q') return 'standard'
  return 'slab_r'
}

function clampPct(n: unknown): number {
  return Math.max(0, Math.min(100, Number(n) || 0))
}

function roundMc(n: number): number {
  return Math.round(n * 100) / 100
}

/** G-enter gift / shipping — Gift/MRP disc or GST-exempt fixed, not catalogue MC/PC %. */
export function skipCatalogMcPcDiscount(line: ErpBillLine): boolean {
  return line.manualCategory === 'gift' || line.manualCategory === 'shipping'
}

/** Base catalogue MC (design “MC” column) — not slab-specific MC SPOT/ADV columns. */
export function erpCatalogMcPerUnit(line: ErpBillLine): number {
  const cat = Number(line.mc_rate_catalog ?? 0)
  if (Number.isFinite(cat) && cat > 0) return cat
  const mc = Number(line.mc_rate ?? 0)
  if (Number.isFinite(mc) && mc > 0) return mc
  return 0
}

export function inferMcRateCatalogPatch(line: ErpBillLine): Partial<ErpBillLine> | null {
  if (line.mc_rate_catalog != null && Number(line.mc_rate_catalog) > 0) return null
  const catalog = erpCatalogMcPerUnit(line)
  if (catalog <= 0) return null
  return { mc_rate_catalog: catalog }
}

export function erpTierMcDiscountPct(
  line: ErpBillLine,
  slab: ErpRateSlab,
  slabSettings?: ResellerSlabSettings | null,
): number {
  if (!slabSettings || skipCatalogMcPcDiscount(line)) return 0
  const tier = tierSettingsForSlab(slabSettings, slabToKind(slab), line.metal_type || 'silver')
  if (isMcPerGmBillingType(line.mc_type)) {
    return clampPct(tier.mc_gm_discount_pct ?? 0)
  }
  if (isMcPerPiece(line.mc_type)) {
    return clampPct(tier.mc_discount_pct)
  }
  return 0
}

function pieceMcFieldForSlab(
  slab: ErpRateSlab,
): 'mc_rate_slab_r' | 'mc_rate_slab_r1' | 'mc_rate_slab_w' | 'mc_rate_slab_f' {
  if (slab === 'R1') return 'mc_rate_slab_r1'
  if (slab === 'W') return 'mc_rate_slab_w'
  if (slab === 'F') return 'mc_rate_slab_f'
  return 'mc_rate_slab_r'
}

/** Excel / design MCRateSlabR|R1|W|F when set — overrides catalogue MC/PC disc %. */
export function explicitPieceSlabMcPerUnit(
  line: ErpBillLine,
  slab: ErpRateSlab,
): number | null {
  if (line.manualEntry) return null
  if (slab === 'Q') {
    const r = line.mc_rate_slab_r
    if (r != null && Number.isFinite(Number(r)) && Number(r) > 0) return Number(r)
    return null
  }
  const field = pieceMcFieldForSlab(slab)
  const v = line[field]
  if (v != null && Number.isFinite(Number(v)) && Number(v) > 0) return Number(v)
  return null
}

/**
 * Billable ₹/pc (or ₹/gm) after catalogue slab MC disc — once.
 * Explicit MCRateSlab* from stock wins; else MC × (1 − catalogue MC/PC or MC/GM disc %).
 */
export function erpEffectiveMcPerUnit(
  line: ErpBillLine,
  slab: ErpRateSlab,
  slabSettings?: ResellerSlabSettings | null,
): number {
  if (skipCatalogMcPcDiscount(line)) {
    const base = Number(line.mc_rate ?? 0) || erpCatalogMcPerUnit(line)
    return base > 0 ? roundMc(base) : 0
  }
  const explicit = explicitPieceSlabMcPerUnit(line, slab)
  if (explicit != null) return roundMc(explicit)
  const catalog = erpCatalogMcPerUnit(line)
  if (catalog <= 0) return 0
  const pct = erpTierMcDiscountPct(line, slab, slabSettings)
  if (pct <= 0) return roundMc(catalog)
  return roundMc(catalog * (1 - pct / 100))
}
