import type { GstInvoiceItem } from '@/components/reseller/erp/ErpGstInvoiceItemsPanel'

export type MetalIssueLineDefaults = {
  name: string
  hsn: string
}

export const DEFAULT_METAL_ISSUE_LINE: MetalIssueLineDefaults = {
  name: 'Waste and Scrap of precious metals',
  hsn: '711299',
}

export function resolveMetalIssueLineFromGstSettings(gst?: {
  metalIssue?: { name?: string; hsn?: string } | null
  invoiceItems?: GstInvoiceItem[] | null
}): MetalIssueLineDefaults {
  const saved = gst?.metalIssue
  const savedName = String(saved?.name || '').trim()
  const savedHsn = String(saved?.hsn || '').trim()
  if (savedName && savedHsn) {
    return { name: savedName, hsn: savedHsn }
  }
  const items = Array.isArray(gst?.invoiceItems) ? gst.invoiceItems : []
  const scrap = items.find((it) => {
    const n = String(it.name || '').toLowerCase()
    return n.includes('waste') && n.includes('scrap')
  })
  if (scrap?.name?.trim() && scrap?.hsn?.trim()) {
    return { name: scrap.name.trim(), hsn: scrap.hsn.trim() }
  }
  return { ...DEFAULT_METAL_ISSUE_LINE }
}

export async function fetchMetalIssueLineDefaults(): Promise<MetalIssueLineDefaults> {
  try {
    const axios = (await import('@/lib/axios')).default
    const res = await axios.get<{
      settings?: { gst?: { metalIssue?: { name?: string; hsn?: string }; invoiceItems?: GstInvoiceItem[] } }
    }>('/api/reseller/erp/settings')
    return resolveMetalIssueLineFromGstSettings(res.data.settings?.gst)
  } catch {
    return { ...DEFAULT_METAL_ISSUE_LINE }
  }
}