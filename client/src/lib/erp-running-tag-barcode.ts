/** Reseller silver jewellery / articles running tags (S+A Enter barcodes). */

export type RunningTagsByKind = {
  jewellery?: { barcode?: string | null } | null
  articles?: { barcode?: string | null } | null
  gold_jewellery?: { barcode?: string | null } | null
  gold_articles?: { barcode?: string | null } | null
}

export function collectRunningTagBarcodeKeys(tags: RunningTagsByKind): Set<string> {
  const out = new Set<string>()
  for (const t of [tags.jewellery, tags.articles, tags.gold_jewellery, tags.gold_articles]) {
    const bc = String(t?.barcode ?? '').trim().toLowerCase()
    if (bc) out.add(bc)
  }
  return out
}

export function isRunningTagLineBarcode(barcode: string, keys: Set<string>): boolean {
  const k = String(barcode || '').trim().toLowerCase()
  if (!k || keys.size === 0) return false
  if (keys.has(k)) return true
  for (const tag of keys) {
    if (k.startsWith(`${tag}~`)) return true
  }
  return false
}