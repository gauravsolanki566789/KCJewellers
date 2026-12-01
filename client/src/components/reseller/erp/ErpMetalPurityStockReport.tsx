'use client'

import { useCallback, useEffect, useState } from 'react'
import axios from '@/lib/axios'
import { ArrowLeft, Download, FileText, Loader2 } from 'lucide-react'
import { erpBtnGhost, erpBtnPrimary, erpCardCls, erpErr, erpInputCls } from '@/components/reseller/erp/erp-ui'
import { previewMetalPurityStockPdf } from '@/lib/erp-metal-purity-stock-pdf'
import { useAuth } from '@/hooks/useAuth'

type PoolRow = {
  jewellery_metal: string
  metal_pct: number
  remaining_gross_gm: number
  remaining_net_gm: number
}

type Report = {
  jewellery_metal: string | null
  pools: PoolRow[]
  total_gross_gm: number
  total_net_gm: number
}

function gm(n: number): string {
  if (!Number.isFinite(n)) return '0'
  return (Math.round(n * 1000) / 1000).toFixed(3)
}

export function ErpMetalPurityStockReport({ onBack }: { onBack: () => void }) {
  const auth = useAuth()
  const [jewelleryMetal, setJewelleryMetal] = useState<'silver' | 'gold'>('silver')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [data, setData] = useState<Report | null>(null)

  const load = useCallback(async () => {
    setBusy(true)
    setErr(null)
    try {
      const res = await axios.get<Report>('/api/reseller/erp/ledger/reports/metal-purity-stock', {
        params: { jewellery_metal: jewelleryMetal },
      })
      setData(res.data)
    } catch (e) {
      setErr(erpErr(e))
      setData(null)
    } finally {
      setBusy(false)
    }
  }, [jewelleryMetal])

  useEffect(() => {
    void load()
  }, [load])

  const exportCsv = () => {
    if (!data?.pools?.length) return
    const lines = [
      'Metal,Purity %,Gross available (g),Net available (g)',
      ...data.pools.map(
        (p) =>
          `${p.jewellery_metal},${p.metal_pct},${gm(p.remaining_gross_gm)},${gm(p.remaining_net_gm)}`,
      ),
      `Total,,${gm(data.total_gross_gm)},${gm(data.total_net_gm)}`,
    ]
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `metal-purity-stock-${jewelleryMetal}.csv`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  const previewPdf = async () => {
    if (!data) return
    const u = auth.user as Record<string, unknown> | null | undefined
    await previewMetalPurityStockPdf({
      shopName: String(u?.shop_name || u?.business_name || u?.name || '').trim() || undefined,
      jewelleryMetal,
      pools: data.pools,
      total_gross_gm: data.total_gross_gm,
      total_net_gm: data.total_net_gm,
    })
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={erpBtnGhost} onClick={onBack}>
          <ArrowLeft className="size-4" />
          All reports
        </button>
        <p className="text-sm font-semibold text-[var(--color-jewelry-black,#1a1814)]">
          Metal purity stock available
        </p>
      </div>

      <div className={`${erpCardCls} space-y-3`}>
        <p className="text-xs leading-relaxed text-[var(--color-jewelry-black,#1a1814)]/55">
          Shop metal by purity % — gross grams and net (fine) grams currently on hand from ledger metal
          receipts minus issues.
        </p>
        <label className="block text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
          Metal
          <select
            className={`${erpInputCls} mt-1 max-w-xs`}
            value={jewelleryMetal}
            onChange={(e) => setJewelleryMetal(e.target.value as 'silver' | 'gold')}
          >
            <option value="silver">Silver</option>
            <option value="gold">Gold</option>
          </select>
        </label>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={erpBtnPrimary} disabled={busy} onClick={() => void load()}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : null}
            Refresh
          </button>
          <button type="button" className={erpBtnGhost} disabled={!data?.pools?.length} onClick={exportCsv}>
            <Download className="size-4" />
            Excel (CSV)
          </button>
          <button
            type="button"
            className={erpBtnGhost}
            disabled={!data?.pools?.length}
            onClick={() => void previewPdf()}
          >
            <FileText className="size-4" />
            Preview PDF
          </button>
        </div>
        {err ? (
          <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800">
            {err}
          </p>
        ) : null}
      </div>

      <div className={`${erpCardCls} overflow-x-auto p-0`}>
        <table className="w-full min-w-[480px] text-sm">
          <thead>
            <tr className="border-b border-[var(--color-slate-700,#e8e4df)] bg-[var(--color-slate-900,#faf8f4)] text-left text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
              <th className="px-3 py-2.5 font-semibold">Purity %</th>
              <th className="px-3 py-2.5 text-right font-semibold">Gross available (g)</th>
              <th className="px-3 py-2.5 text-right font-semibold">Net available (g)</th>
            </tr>
          </thead>
          <tbody>
            {!data?.pools?.length ? (
              <tr>
                <td colSpan={3} className="px-4 py-10 text-center text-[var(--color-jewelry-black,#1a1814)]/45">
                  {busy ? 'Loading…' : 'No metal stock on hand for this filter.'}
                </td>
              </tr>
            ) : (
              data.pools.map((p) => (
                <tr
                  key={`${p.metal_pct}-${p.jewellery_metal}`}
                  className="border-b border-[var(--color-slate-700,#e8e4df)]/50 text-[var(--color-jewelry-black,#1a1814)]"
                >
                  <td className="px-3 py-2.5 tabular-nums font-semibold">{gm(p.metal_pct)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{gm(p.remaining_gross_gm)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{gm(p.remaining_net_gm)}</td>
                </tr>
              ))
            )}
          </tbody>
          {data?.pools?.length ? (
            <tfoot>
              <tr className="bg-[var(--color-slate-900,#faf8f4)] font-bold text-[var(--color-jewelry-black,#1a1814)]">
                <td className="px-3 py-2.5">Total</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{gm(data.total_gross_gm)}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{gm(data.total_net_gm)}</td>
              </tr>
            </tfoot>
          ) : null}
        </table>
      </div>
    </div>
  )
}