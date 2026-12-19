import type { Item } from '@/lib/pricing'
import { variantDisplayTitle } from '@/lib/product-variants'
export type InquiryLineNameSource = { name?: string; code?: string }

export function isGenericInquiryLineName(name: unknown): boolean {
  const n = String(name ?? '')
    .trim()
    .toLowerCase()
  return !n || n === 'item' || n === 'items'
}

/** Display title for cart / storefront inquiry payloads. */
export function inquiryLineNameFromItem(item: Item): string {
  const title = variantDisplayTitle(item)
  if (!isGenericInquiryLineName(title)) return title.trim()
  const name = String((item as { name?: string }).name || '').trim()
  if (name) return name
  const style = String((item as { style_name?: string }).style_name || '').trim()
  if (style) return style
  const code = String(item.barcode || item.sku || '').trim()
  return humanizeInquiryCode(code) || 'Item'
}

function humanizeInquiryCode(code: string): string {
  const raw = String(code || '').trim()
  if (!raw) return ''
  const parts = raw
    .split(/[-_/]+/)
    .map((p) => p.trim())
    .filter(Boolean)
  if (!parts.length) return raw
  const head = parts[0]
  if (/^[a-z]+\d*$/i.test(head) && head.length >= 2) {
    return head.toUpperCase()
  }
  if (parts.every((p) => p.toLowerCase() === parts[0].toLowerCase()) && parts[0].length >= 2) {
    return parts[0].toUpperCase()
  }
  return raw
}

/** Fallback when stored inquiry lines only have generic `Item`. */
export function resolvedInquiryLineName(line: InquiryLineNameSource): string {
  if (!isGenericInquiryLineName(line.name)) return String(line.name).trim()
  const fromCode = humanizeInquiryCode(String(line.code || '').trim())
  return fromCode || 'Item'
}