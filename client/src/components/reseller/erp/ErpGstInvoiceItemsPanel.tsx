'use client'

import { useCallback, useEffect, useState } from 'react'
import axios from '@/lib/axios'
import {
  DEFAULT_METAL_ISSUE_LINE,
  resolveMetalIssueLineFromGstSettings,
} from '@/lib/erp-metal-issue-defaults'
import { erpBtnGhost, erpBtnPrimary, erpCardCls, erpErr, erpInputCls, useErpErrorFlash, useErpFlash } from '@/components/reseller/erp/erp-ui'
import { Loader2, Plus, Save, Trash2 } from 'lucide-react'

export type GstInvoiceItem = {
  id: string
  name: string
  hsn: string
  /** Bill by MRP / piece rate — no kg columns on tax invoice */
  mrp?: boolean
}

const DEFAULT_ITEMS: GstInvoiceItem[] = [
  { id: 'silver-jewellery', name: 'SILVER JEWELLERY', hsn: '711311' },
  { id: 'silver-bar', name: 'SILVER BAR', hsn: '710692' },
  { id: 'silver-articles', name: 'SILVER ARTICLES', hsn: '711411' },
  { id: 'gift-items', name: 'GIFT ITEMS', hsn: '711311' },
  { id: 'grains', name: 'GRAINS', hsn: '710692' },
  { id: 'mix-silver-god', name: 'MIX SILVER GOD IMAGES', hsn: '711411', mrp: true },
]

function newId() {
  return `item-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
}

export function ErpGstInvoiceItemsPanel() {
  const [items, setItems] = useState<GstInvoiceItem[]>([])
  const [metalIssueName, setMetalIssueName] = useState(DEFAULT_METAL_ISSUE_LINE.name)
  const [metalIssueHsn, setMetalIssueHsn] = useState(DEFAULT_METAL_ISSUE_LINE.hsn)
  const [mounted, setMounted] = useState(false)
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [msg, setMsg] = useErpFlash()
  const [err, setErr] = useErpErrorFlash()

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await axios.get<{
        settings?: { gst?: { invoiceItems?: GstInvoiceItem[]; metalIssue?: { name?: string; hsn?: string } } }
      }>('/api/reseller/erp/settings')
      const gst = res.data.settings?.gst
      const saved = gst?.invoiceItems
      const itemRows = Array.isArray(saved) && saved.length ? saved : DEFAULT_ITEMS
      setItems(itemRows.map((it) => ({ id: it.id || newId(), name: it.name || '', hsn: it.hsn || '', mrp: !!it.mrp })))
      const mi = resolveMetalIssueLineFromGstSettings(gst)
      setMetalIssueName(mi.name)
      setMetalIssueHsn(mi.hsn)
    } catch {
      /* keep defaults */
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    setMounted(true)
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const save = async () => {
    setBusy(true)
    setErr(null)
    setMsg(null)
    try {
      const res = await axios.get<{ settings?: Record<string, unknown> }>('/api/reseller/erp/settings')
      const settings = res.data.settings || {}
      const gst = (settings.gst as Record<string, unknown>) || {}
      await axios.put('/api/reseller/erp/settings', {
        settings: {
          ...settings,
          gst: {
            ...gst,
            invoiceItems: items.filter((it) => it.name.trim() && it.hsn.trim()).map((it) => ({
              id: it.id,
              name: it.name.trim(),
              hsn: it.hsn.trim(),
              mrp: !!it.mrp,
            })),
            metalIssue: {
              name: metalIssueName.trim() || DEFAULT_METAL_ISSUE_LINE.name,
              hsn: metalIssueHsn.trim() || DEFAULT_METAL_ISSUE_LINE.hsn,
            },
          },
        },
      })
      setMsg('Invoice item categories and metal issue (SIV) defaults saved.')
    } catch (e) {
      setErr(erpErr(e))
    } finally {
      setBusy(false)
    }
  }

  const addRow = () => {
    setItems((prev) => [...prev, { id: newId(), name: '', hsn: '' }])
  }

  const updateRow = (id: string, patch: Partial<GstInvoiceItem>) => {
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...patch } : it)))
  }

  const removeRow = (id: string) => {
    setItems((prev) => prev.filter((it) => it.id !== id))
  }

  if (!mounted || loading) {
    return (
      <div className={`${erpCardCls} flex items-center gap-2 text-sm text-[var(--color-jewelry-black,#1a1814)]/55`}>
        <Loader2 className="size-4 animate-spin" />
        Loading invoice items…
      </div>
    )
  }

  return (
    <div className={`${erpCardCls} space-y-3`}>
      <div>
        <p className="text-sm font-semibold text-[var(--color-jewelry-black,#1a1814)]">Invoice item categories</p>
        <p className="mt-1 text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
          Define item names and HSN codes for tax invoices. Assign each Style + SKU in Design master — billing groups
          lines by item name automatically.
        </p>
      </div>
      <div className="overflow-x-auto rounded-xl border border-[var(--color-slate-700,#e8e4df)]">
        <table className="min-w-full text-sm">
          <thead>
            <tr className="border-b border-[var(--color-slate-700,#e8e4df)] bg-[var(--color-slate-900,#faf8f4)] text-left text-[10px] font-semibold uppercase tracking-wide text-[var(--color-jewelry-black,#1a1814)]/55">
              <th className="px-3 py-2">Item name (on invoice)</th>
              <th className="px-3 py-2 w-28">HSN</th>
              <th className="px-3 py-2 w-24 text-center">MRP</th>
              <th className="px-3 py-2 w-12" />
            </tr>
          </thead>
          <tbody>
            {items.map((it) => (
              <tr key={it.id} className="border-b border-[var(--color-slate-700,#e8e4df)]/60">
                <td className="px-2 py-1.5">
                  <input
                    className={erpInputCls}
                    value={it.name}
                    placeholder="e.g. SILVER JEWELLERY"
                    onChange={(e) => updateRow(it.id, { name: e.target.value.toUpperCase() })}
                  />
                </td>
                <td className="px-2 py-1.5">
                  <input
                    className={erpInputCls}
                    value={it.hsn}
                    placeholder="711311"
                    onChange={(e) => updateRow(it.id, { hsn: e.target.value.trim() })}
                  />
                </td>
                <td className="px-2 py-1.5 text-center">
                  <input
                    type="checkbox"
                    className="size-4 accent-[var(--kc-accent,#c41e3a)]"
                    checked={!!it.mrp}
                    title="MRP / piece rate — no kg on invoice"
                    onChange={(e) => updateRow(it.id, { mrp: e.target.checked })}
                  />
                </td>
                <td className="px-2 py-1.5">
                  <button
                    type="button"
                    className="rounded-lg p-2 text-rose-600 hover:bg-rose-50"
                    onClick={() => removeRow(it.id)}
                    aria-label="Remove"
                  >
                    <Trash2 className="size-4" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="rounded-xl border border-[var(--color-slate-700,#e8e4df)] bg-[var(--color-slate-900,#faf8f4)]/50 p-3">
        <p className="text-xs font-semibold uppercase tracking-wide text-[var(--color-jewelry-black,#1a1814)]/55">
          Metal issue (SIV) — default line
        </p>
        <p className="mt-1 text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
          Used on new SIV bills from Ledger → Metal issued. You can override per entry on the payment form.
        </p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
            Description of goods
            <input
              className={`${erpInputCls} mt-1`}
              value={metalIssueName}
              onChange={(e) => setMetalIssueName(e.target.value)}
              placeholder={DEFAULT_METAL_ISSUE_LINE.name}
            />
          </label>
          <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
            HSN
            <input
              className={`${erpInputCls} mt-1`}
              value={metalIssueHsn}
              onChange={(e) => setMetalIssueHsn(e.target.value.replace(/\s/g, ''))}
              placeholder="711299"
            />
          </label>
        </div>
        {items.length > 0 ? (
          <label className="mt-3 block text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
            Copy from category
            <select
              className={`${erpInputCls} mt-1`}
              value=""
              onChange={(e) => {
                const id = e.target.value
                if (!id) return
                const hit = items.find((it) => it.id === id)
                if (hit) {
                  setMetalIssueName(hit.name)
                  setMetalIssueHsn(hit.hsn)
                }
              }}
            >
              <option value="">Pick invoice item…</option>
              {items.map((it) => (
                <option key={it.id} value={it.id}>
                  {it.name} · {it.hsn}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={erpBtnGhost} onClick={addRow}>
          <Plus className="size-4" />
          Add item
        </button>
        <button type="button" className={erpBtnPrimary} disabled={busy} onClick={() => void save()}>
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
          Save items
        </button>
      </div>
      {msg ? <p className="text-xs font-medium text-emerald-700">{msg}</p> : null}
      {err ? <p className="text-xs font-medium text-rose-600">{err}</p> : null}
    </div>
  )
}

export async function fetchGstInvoiceItems(): Promise<GstInvoiceItem[]> {
  try {
    const res = await axios.get<{ settings?: { gst?: { invoiceItems?: GstInvoiceItem[] } } }>(
      '/api/reseller/erp/settings',
    )
    const saved = res.data.settings?.gst?.invoiceItems
    if (Array.isArray(saved) && saved.length) return saved.map((it) => ({ ...it, mrp: !!it.mrp }))
  } catch {
    /* ignore */
  }
  return DEFAULT_ITEMS
}

export function mrpInvoiceItemNames(items: GstInvoiceItem[]): Set<string> {
  return new Set(items.filter((it) => it.mrp).map((it) => it.name.trim().toUpperCase()))
}
