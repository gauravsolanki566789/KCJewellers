'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ChevronLeft } from 'lucide-react'
import axios from '@/lib/axios'
import { useCart } from '@/context/CartContext'
import { useStorefrontCustomer } from '@/context/StorefrontCustomerContext'
import { useResellerBranding } from '@/context/ResellerBrandingContext'
import { CATALOG_PATH } from '@/lib/routes'
import { cartLinePieces } from '@/lib/storefront-weight-cart'
import { getCustomerDisplaySize, getCustomerDisplayWeightLabel } from '@/lib/pricing'
import { formatStoredMobileDisplay } from '@/lib/international-mobile'
import { inquiryLineNameFromItem } from '@/lib/inquiry-line-display'

export default function WeightOnlyCheckout() {
  const router = useRouter()
  const { items, clearAll } = useCart()
  const { customer, requireCustomer } = useStorefrontCustomer()
  const { businessName, hidePrices } = useResellerBranding()
  const [name, setName] = useState(customer?.name && !/^Customer \d+$/.test(customer.name) ? customer.name : '')
  const [firm, setFirm] = useState('')
  const [email, setEmail] = useState('')
  const [message, setMessage] = useState('')
  const [nameError, setNameError] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [error, setError] = useState('')

  const pieces = useMemo(() => items.reduce((sum, i) => sum + cartLinePieces(i), 0), [items])
  const weightTotal = useMemo(() => {
    let gm = 0
    for (const ci of items) {
      const label = getCustomerDisplayWeightLabel(ci.item)
      const m = label ? String(label).match(/([\d.]+)/) : null
      const w = m ? parseFloat(m[1]) : 0
      gm += (Number.isFinite(w) ? w : 0) * cartLinePieces(ci)
    }
    return Math.round(gm * 1000) / 1000
  }, [items])

  const orderTotalInr = useMemo(() => {
    if (hidePrices) return null
    return Math.round(
      items.reduce((sum, ci) => sum + Number(ci.price || 0) * cartLinePieces(ci), 0),
    )
  }, [items, hidePrices])

  const submit = async () => {
    if (!customer) {
      requireCustomer()
      return
    }
    if (!name.trim()) {
      setNameError('Please enter your name')
      return
    }
    setBusy(true)
    setError('')
    try {
      const lines = items.map((ci) => {
        const piecesQty = cartLinePieces(ci)
        const weightLabel = getCustomerDisplayWeightLabel(ci.item)
        const sizeLabel = getCustomerDisplaySize(ci.item)
        const mto = ci.makeOnOrderQty ?? 0
        const linePieces = piecesQty
        const unit = hidePrices ? null : Math.round(Number(ci.price) || 0)
        const lineTotal =
          hidePrices || unit == null ? null : Math.round(unit * linePieces)
        return {
          name: inquiryLineNameFromItem(ci.item),
          code: String(ci.item.barcode || ci.item.sku || ci.id),
          qty: linePieces,
          unitInr: unit,
          lineTotalInr: lineTotal,
          sizeLabel,
          weightLabel,
          metalSpecSummary: [
            weightLabel,
            mto > 0 ? `Make on order: ${mto}` : null,
            message.trim() ? `Note: ${message.trim()}` : null,
            firm.trim() ? `Business: ${firm.trim()}` : null,
          ]
            .filter(Boolean)
            .join(' · ') || null,
        }
      })
      await axios.post('/api/public/storefront/inquiry', {
        source: 'website',
        lineCount: lines.length,
        totalPieces: pieces,
        totalInr: orderTotalInr,
        lines,
        catalogUrl: typeof window !== 'undefined' ? window.location.origin + CATALOG_PATH : undefined,
        customerUserId: customer.userId,
        customerMobile: customer.mobile,
        customerName: name.trim(),
        billingName: name.trim(),
        clickId:
          typeof crypto !== 'undefined' && crypto.randomUUID
            ? crypto.randomUUID()
            : `web-${Date.now()}`,
      })
      clearAll()
      router.replace('/checkout/success?finalized=1')
    } catch (e: unknown) {
      const msg =
        e && typeof e === 'object' && 'response' in e
          ? (e as { response?: { data?: { error?: string } } }).response?.data?.error
          : null
      setError(msg || 'Could not confirm the order. Try again.')
      setConfirmOpen(false)
    } finally {
      setBusy(false)
    }
  }

  if (items.length === 0) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16 text-center">
        <p className="text-[var(--color-jewelry-black,#1a1814)]">Your cart is empty.</p>
        <Link
          href={CATALOG_PATH}
          className="mt-4 inline-flex min-h-11 items-center rounded-xl bg-[var(--kc-accent,#1d4ed8)] px-5 text-sm font-semibold text-white"
        >
          Go back to catalogue
        </Link>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-[var(--color-slate-950,#f8fafc)] pb-28 text-[var(--color-jewelry-black,#1a1814)]">
      <div className="mx-auto max-w-lg px-4 pt-4">
        <button
          type="button"
          onClick={() => router.push(CATALOG_PATH)}
          className="mb-4 inline-flex items-center gap-2 text-sm text-[var(--color-jewelry-black,#1a1814)]/70"
        >
          <ChevronLeft className="size-4" />
          Catalogue
        </button>
        <div className="mb-4 rounded-2xl border border-[var(--color-slate-700,#e8e4df)] bg-white p-4 text-center shadow-sm">
          <p className="text-lg font-semibold">
            {hidePrices
              ? weightTotal > 0
                ? `${weightTotal} gm`
                : `${pieces} pcs`
              : orderTotalInr != null
                ? `₹${orderTotalInr.toLocaleString('en-IN')}`
                : `${pieces} pcs`}
          </p>
          <p className="text-sm text-[var(--color-jewelry-black,#1a1814)]/60">
            {items.length} item{items.length === 1 ? '' : 's'}
            {hidePrices ? ' · Review' : ' · incl. GST where shown'}
          </p>
        </div>

        <div className="mb-4 space-y-3 rounded-2xl border border-[var(--color-slate-700,#e8e4df)] bg-white p-4 shadow-sm">
          <p className="text-sm font-semibold">Your order items</p>
          {items.map((ci) => (
            <div key={ci.id} className="flex items-start justify-between gap-3 border-t border-stone-100 pt-3 first:border-0 first:pt-0">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{ci.item.item_name || ci.item.short_name || ci.id}</p>
                <p className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
                  {getCustomerDisplayWeightLabel(ci.item) || '—'}
                  {(ci.makeOnOrderQty ?? 0) > 0 ? ` · Make on order ${ci.makeOnOrderQty}` : ''}
                </p>
              </div>
              <p className="shrink-0 text-right text-sm font-semibold tabular-nums">
                {cartLinePieces(ci)} pc
                {!hidePrices && ci.price > 0 ? (
                  <span className="block text-xs font-medium text-[var(--color-jewelry-black,#1a1814)]/55">
                    ₹{Math.round(ci.price * cartLinePieces(ci)).toLocaleString('en-IN')}
                  </span>
                ) : null}
              </p>
            </div>
          ))}
          <textarea
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Type a message"
            className="mt-2 min-h-[72px] w-full rounded-xl border border-[var(--color-slate-700,#e8e4df)] bg-white px-3 py-2 text-sm text-[var(--color-jewelry-black,#1a1814)] outline-none"
          />
        </div>

        <div className="rounded-2xl border border-[var(--color-slate-700,#e8e4df)] bg-white p-4 shadow-sm">
          <p className="mb-3 text-sm font-semibold">Billing details</p>
          <label className="mb-1 block text-xs font-medium">Name*</label>
          <input
            value={name}
            onChange={(e) => {
              setName(e.target.value)
              setNameError('')
            }}
            placeholder="Please enter your name"
            className={`mb-1 min-h-11 w-full rounded-xl border bg-white px-3 text-sm text-[var(--color-jewelry-black,#1a1814)] outline-none ${
              nameError ? 'border-rose-500' : 'border-[var(--color-slate-700,#e8e4df)]'
            }`}
          />
          {nameError ? <p className="mb-2 text-xs text-rose-600">{nameError}</p> : <div className="mb-2" />}
          <label className="mb-1 block text-xs font-medium">Business name</label>
          <input
            value={firm}
            onChange={(e) => setFirm(e.target.value)}
            placeholder="Enter Here"
            className="mb-3 min-h-11 w-full rounded-xl border border-[var(--color-slate-700,#e8e4df)] bg-white px-3 text-sm text-[var(--color-jewelry-black,#1a1814)] outline-none"
          />
          <label className="mb-1 block text-xs font-medium">Mobile number*</label>
          <div className="mb-3 flex items-center justify-between rounded-xl border border-[var(--color-slate-700,#e8e4df)] bg-stone-50 px-3 py-2.5 text-sm">
            <span>{customer ? formatStoredMobileDisplay(customer.mobile) || customer.mobile : 'Enter mobile to continue'}</span>
            <button
              type="button"
              className="text-xs font-semibold text-[var(--kc-accent,#1d4ed8)]"
              onClick={() => requireCustomer()}
            >
              {customer ? 'Change Number' : 'Add number'}
            </button>
          </div>
          <label className="mb-1 block text-xs font-medium">Email</label>
          <input
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Please enter your email address"
            className="min-h-11 w-full rounded-xl border border-[var(--color-slate-700,#e8e4df)] bg-white px-3 text-sm text-[var(--color-jewelry-black,#1a1814)] outline-none"
          />
        </div>

        {error ? <p className="mt-3 text-sm text-rose-600">{error}</p> : null}

        <button
          type="button"
          disabled={busy}
          onClick={() => {
            if (!customer) {
              requireCustomer()
              return
            }
            if (!name.trim()) {
              setNameError('Please enter your name')
              return
            }
            setConfirmOpen(true)
          }}
          className="mt-5 flex min-h-12 w-full items-center justify-center rounded-xl bg-[#1d4ed8] text-sm font-semibold text-white disabled:opacity-60"
        >
          Confirm order
        </button>
        <p className="mt-3 text-center text-[11px] text-[var(--color-jewelry-black,#1a1814)]/45">
          {businessName}
        </p>
      </div>

      {confirmOpen ? (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/45 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 text-[var(--color-jewelry-black,#1a1814)] shadow-xl">
            <p className="text-base font-semibold">Confirm order</p>
            <p className="mt-1 text-sm text-[var(--color-jewelry-black,#1a1814)]/70">
              Do you want to confirm and finalize this order?
            </p>
            <div className="mt-4 flex items-center justify-end gap-3">
              <button
                type="button"
                className="min-h-10 px-3 text-sm font-medium text-[var(--color-jewelry-black,#1a1814)]/70"
                onClick={() => setConfirmOpen(false)}
              >
                Back
              </button>
              <button
                type="button"
                disabled={busy}
                className="min-h-10 rounded-lg bg-emerald-600 px-4 text-sm font-semibold text-white disabled:opacity-60"
                onClick={() => void submit()}
              >
                {busy ? 'Saving…' : 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
