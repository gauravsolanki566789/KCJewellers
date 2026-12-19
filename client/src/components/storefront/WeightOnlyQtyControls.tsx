'use client'

import { Minus, Plus } from 'lucide-react'
import { STOREFRONT_MAX_PIECE_QTY } from '@/lib/storefront-weight-cart'

export default function WeightOnlyQtyControls({
  qty,
  makeOnOrderQty,
  inStockCap,
  showLiveStock,
  onQty,
  onMakeOnOrder,
}: {
  qty: number
  makeOnOrderQty: number
  inStockCap: number
  showLiveStock: boolean
  onQty: (qty: number) => void
  onMakeOnOrder: (qty: number) => void
}) {
  return (
    <div
      className="mt-2 space-y-2"
      data-no-card-nav
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {inStockCap > 0 ? (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--color-slate-700,#e8e4df)] bg-white px-2 py-1.5">
          <span className="text-[10px] font-semibold uppercase tracking-wide text-[var(--color-jewelry-black,#1a1814)]/60">
            Qty
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              className="flex size-8 items-center justify-center rounded-md bg-stone-100 text-[var(--color-jewelry-black,#1a1814)]"
              aria-label="Decrease quantity"
              onClick={(e) => {
                e.preventDefault()
                e.stopPropagation()
                onQty(qty - 1)
              }}
            >
              <Minus className="size-4" />
            </button>
            <span className="w-7 text-center text-sm font-semibold tabular-nums text-[var(--color-jewelry-black,#1a1814)]">
              {Math.max(qty, 0)}
            </span>
            <button
              type="button"
              className="flex size-8 items-center justify-center rounded-md bg-stone-100 text-[var(--color-jewelry-black,#1a1814)] disabled:opacity-40"
              aria-label="Increase quantity"
              disabled={qty >= inStockCap}
              onClick={(e) => {
                e.preventDefault()
                e.stopPropagation()
                onQty(qty + 1)
              }}
            >
              <Plus className="size-4" />
            </button>
          </div>
        </div>
      ) : null}
      {showLiveStock && (inStockCap <= 0 || qty >= inStockCap) ? (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-2">
          <label className="block text-[10px] font-semibold uppercase tracking-wide text-amber-800">
            Make on order
          </label>
          <div className="mt-1.5 flex items-center gap-2">
            <input
              type="number"
              min={0}
              max={STOREFRONT_MAX_PIECE_QTY}
              inputMode="numeric"
              value={makeOnOrderQty > 0 ? makeOnOrderQty : ''}
              placeholder="Qty"
              onClick={(e) => e.stopPropagation()}
              onPointerDown={(e) => e.stopPropagation()}
              onFocus={(e) => e.stopPropagation()}
              onChange={(e) => {
                const raw = e.target.value
                if (raw === '') {
                  onMakeOnOrder(0)
                  return
                }
                onMakeOnOrder(parseInt(raw, 10) || 0)
              }}
              className="w-full min-w-0 rounded-md border border-amber-500/40 bg-white px-2 py-1.5 text-sm font-semibold tabular-nums !text-[#1a1814] placeholder:!text-neutral-400 outline-none focus:border-amber-600 focus:ring-1 focus:ring-amber-500/40"
            />
            <span className="shrink-0 text-[10px] font-medium text-amber-900">pcs</span>
          </div>
        </div>
      ) : null}
    </div>
  )
}
