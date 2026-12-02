'use client'

import { useMemo } from 'react'
import { X } from 'lucide-react'
import {
  erpBtnGhost,
  erpCardCls,
  type ErpBill,
} from '@/components/reseller/erp/erp-ui'
import { formatErpDateDdMmYyyy } from '@/lib/erp-date-format'
import { formatErpInr } from '@/lib/reseller-erp-modules'
import { billLinesRatesUnfixed, type ErpBillSession } from '@/lib/erp-bill-session'
import {
  formatEstimateStatusLabel,
  resolveBillEstimateStatus,
} from '@/lib/erp-estimate-status'
import {
  buildBillPreviewDisplayLines,
  previewDisplayLabel,
  previewLineRateDisplay,
  rawPhysicalNetGm,
} from '@/lib/erp-invoice-settlement-display'
import { useJewelleryLedgerMetalEnabled } from '@/hooks/useJewelleryLedgerMetalEnabled'
import {
  billUsesMetalLedgerLiteDisplay,
  metalLedgerBillWeightGm,
  metalLedgerMcForwardTotalInr,
} from '@/lib/erp-metal-ledger-display'
import { computeMetalBillSummary } from '@/lib/erp-metal-bill'
import type { ErpRateSlab } from '@/lib/erp-billing-pricing'

type Props = {
  bill: ErpBill | null
  kind: 'estimate' | 'sale'
  onClose: () => void
}

export function ErpBillPreviewModal({ bill, kind, onClose }: Props) {
  const { enabled: metalLedgerOn } = useJewelleryLedgerMetalEnabled()
  const displayLines = useMemo(
    () => (bill ? buildBillPreviewDisplayLines(bill) : []),
    [bill],
  )

  const metalLedgerLite = useMemo(
    () => (bill ? billUsesMetalLedgerLiteDisplay(bill, metalLedgerOn) : false),
    [bill, metalLedgerOn],
  )

  const metalSummary = useMemo(() => {
    if (!bill || !metalLedgerLite) return null
    const session = bill.session as ErpBillSession | undefined
    const slab = (session?.rateSlab as ErpRateSlab) || 'R'
    const gstOn = session?.gstEnabled !== false
    return computeMetalBillSummary({
      lines: bill.lines ?? [],
      slab,
      gstOn,
    })
  }, [bill, metalLedgerLite])

  if (!bill) return null

  const session = bill.session as ErpBillSession | undefined
  const ratesUnfixed = displayLines.length
    ? billLinesRatesUnfixed(bill.lines ?? [])
    : !!session?.ratesUnfixed
  const advancePaid = Math.max(0, Number(session?.advancePaidInr) || 0)
  const gstOn = session?.gstEnabled !== false
  const netTotal = metalLedgerLite
    ? metalLedgerMcForwardTotalInr(bill, gstOn)
    : Number(bill.total_inr) || 0
  const balanceDue = advancePaid > 0 ? Math.max(0, netTotal - advancePaid) : 0
  const effectiveStatus = resolveBillEstimateStatus(bill)
  const weight = metalLedgerLite
    ? metalLedgerBillWeightGm(bill, bill.lines ?? [])
    : displayLines.reduce((acc, l) => acc + rawPhysicalNetGm(l), 0)
  const hideLineAmounts = metalLedgerLite && ratesUnfixed

  const title =
    kind === 'estimate'
      ? 'Estimation preview'
      : bill.lane === 'jainav'
        ? 'Jainav sale preview — no GST invoice'
        : bill.shadow || bill.session?.gstEnabled === false
          ? 'Cash sale preview — no GST invoice'
          : 'Sales bill preview'

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 p-3 sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <div
        className={`${erpCardCls} max-h-[90vh] w-full max-w-3xl overflow-y-auto`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-[var(--color-jewelry-black,#1a1814)]/45">
              {title}
            </p>
            <h3 className="text-lg font-bold text-[var(--color-jewelry-black,#1a1814)]">{bill.bill_number}</h3>
            <p className="text-sm text-[var(--color-jewelry-black,#1a1814)]/60">
              {bill.customer_name || 'Walk-in'}
              {' · '}
              {formatErpDateDdMmYyyy(bill.created_at ?? bill.bill_date)}
              {session?.rateSlab ? ` · Slab ${session.rateSlab}` : ''}
            </p>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            {ratesUnfixed ? (
              <span className="rounded-lg border border-amber-300 bg-amber-50 px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-amber-900">
                Rate unfix
              </span>
            ) : null}
            {advancePaid > 0 ? (
              <span className="rounded-lg border border-emerald-300 bg-emerald-50 px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-emerald-900">
                Advance paid
              </span>
            ) : null}
            <span className="rounded-lg border border-[var(--color-slate-700,#e8e4df)] bg-white px-2 py-1 text-[10px] font-semibold uppercase text-[var(--color-jewelry-black,#1a1814)]/70">
              {formatEstimateStatusLabel(effectiveStatus)}
            </span>
            <button type="button" className={erpBtnGhost} onClick={onClose} aria-label="Close">
              <X className="size-4" />
            </button>
          </div>
        </div>

        <div className="overflow-x-auto rounded-xl border border-[var(--color-slate-700,#e8e4df)]">
          <table className="w-full min-w-[640px] text-[11px]">
            <thead>
              <tr className="bg-[var(--color-slate-900,#faf8f4)] text-left text-[var(--color-jewelry-black,#1a1814)]/55">
                <th className="px-2 py-2">#</th>
                <th className="px-2 py-2">Barcode</th>
                <th className="px-2 py-2">Product</th>
                <th className="px-2 py-2">Wt</th>
                {!hideLineAmounts ? <th className="px-2 py-2">Rate</th> : null}
                {!hideLineAmounts ? <th className="px-2 py-2">Amount</th> : null}
              </tr>
            </thead>
            <tbody>
              {displayLines.length === 0 ? (
                <tr>
                  <td
                    colSpan={hideLineAmounts ? 4 : 6}
                    className="px-3 py-8 text-center text-[var(--color-jewelry-black,#1a1814)]/45"
                  >
                    No line items.
                  </td>
                </tr>
              ) : (
                displayLines.map((line, i) => {
                  const rawWt = rawPhysicalNetGm(line)
                  return (
                    <tr
                      key={`${line.barcode || line.code}-${i}`}
                      className="border-t border-[var(--color-slate-700,#e8e4df)]/50"
                    >
                      <td className="px-2 py-2 tabular-nums">{i + 1}</td>
                      <td className="max-w-[100px] truncate px-2 py-2">{line.barcode || line.code || '—'}</td>
                      <td className="max-w-[140px] truncate px-2 py-2 font-medium">
                        {previewDisplayLabel(line) || line.name}
                      </td>
                      <td className="px-2 py-2 tabular-nums">{rawWt > 0 ? rawWt : '—'}</td>
                      {!hideLineAmounts ? (
                        <td className="px-2 py-2 tabular-nums">{previewLineRateDisplay(line)}</td>
                      ) : null}
                      {!hideLineAmounts ? (
                        <td className="px-2 py-2 font-semibold tabular-nums text-emerald-700">
                          {formatErpInr(line.lineTotalInr ?? 0)}
                        </td>
                      ) : null}
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="mt-3 flex flex-wrap justify-end gap-2 text-xs">
          <span className="rounded-lg border border-[var(--color-slate-700,#e8e4df)] bg-[var(--color-slate-900,#faf8f4)] px-3 py-2">
            Items <strong className="ml-1 tabular-nums">{displayLines.length}</strong>
          </span>
          <span className="rounded-lg border border-[var(--color-slate-700,#e8e4df)] bg-[var(--color-slate-900,#faf8f4)] px-3 py-2">
            Weight <strong className="ml-1 tabular-nums">{weight.toFixed(2)}g</strong>
          </span>
          {advancePaid > 0 ? (
            <>
              <span className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-emerald-900">
                Advance <strong className="ml-1 tabular-nums">{formatErpInr(advancePaid)}</strong>
              </span>
              <span className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900">
                To pay <strong className="ml-1 tabular-nums">{formatErpInr(balanceDue)}</strong>
              </span>
            </>
          ) : null}
          {metalLedgerLite && metalSummary ? (
            <>
              <span className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-emerald-900">
                MC <strong className="ml-1 tabular-nums">{formatErpInr(metalSummary.mcInr)}</strong>
              </span>
              {gstOn ? (
                <span className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-blue-900">
                  GST ({metalSummary.gstPct}%){' '}
                  <strong className="ml-1 tabular-nums">{formatErpInr(metalSummary.gstInr)}</strong>
                </span>
              ) : null}
            </>
          ) : null}
          <span className="rounded-lg border-2 border-[var(--kc-accent,#c41e3a)]/30 bg-[var(--kc-accent,#c41e3a)]/[0.06] px-3 py-2 font-bold text-[var(--kc-accent,#c41e3a)]">
            Net {formatErpInr(netTotal)}
          </span>
        </div>
      </div>
    </div>
  )
}
