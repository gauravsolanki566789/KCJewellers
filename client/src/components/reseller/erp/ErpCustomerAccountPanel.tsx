'use client'

import { useCallback, useEffect, useMemo, useState, type KeyboardEvent } from 'react'
import axios from '@/lib/axios'
import { Download, FileText, Loader2, Search } from 'lucide-react'
import { useAuth } from '@/hooks/useAuth'
import type { WholesaleUserFields } from '@/lib/customer-tier'
import { ErpDateInput } from '@/components/reseller/erp/ErpDateInput'
import { erpBtnPrimary, erpCardCls, erpErr, erpInputCls, type ErpCustomer } from '@/components/reseller/erp/erp-ui'
import { formatErpInr } from '@/lib/reseller-erp-modules'
import { formatErpDateDdMmYyyy, formatErpDateTime } from '@/lib/erp-date-format'
import { appAlert, appConfirm, appPrompt } from '@/lib/app-notice'
import { downloadCustomerAccountPdf } from '@/lib/erp-ledger-statement-pdf'
import { formatLedgerTransactionKind } from '@/lib/erp-ledger-labels'
import {
  formatLedgerVirtualMetalCredit,
  formatLedgerDebitCell,
  formatLedgerBalanceCell,
  formatMetalBalanceCell,
  formatMetalGm,
  metalBalanceHint,
} from '@/lib/erp-ledger-metal'

export type CustomerAccountTx = {
  date: string
  kind: string
  ref: string
  description: string
  debit: number
  credit: number
  balance_inr: number
  balance_metal_gm?: number
  balance_gold_metal_gm?: number
  balance_silver_metal_gm?: number
  jewellery_metal?: string | null
  lane?: string
  rupee_only_debit?: boolean
  weight_gm?: number
  debit_metal_gm?: number
  credit_metal_gm?: number
  shadow_bill_id?: number
  bill_id?: number
  ledger_entry_id?: number
  metal_ledger_mode?: boolean
  payment_mode?: string | null
  virtual_metal_inr?: boolean
  virtual_metal_show_inr_credit?: boolean
  staff_name?: string | null
  created_at?: string | null
}

export type CustomerAccountData = {
  customer: ErpCustomer
  summary: {
    total_billed_inr: number
    total_paid_inr: number
    balance_due_inr: number
    metal_balance_gm?: number
    gold_metal_balance_gm?: number
    silver_metal_balance_gm?: number
    has_gold_metal?: boolean
    has_silver_metal?: boolean
    transaction_count: number
    opening_balance_inr?: number
    opening_balance_metal_gm?: number
  }
  transactions: CustomerAccountTx[]
}

function txHasMetalMovement(tx: CustomerAccountTx): boolean {
  const w = Number(tx.weight_gm) || 0
  return (
    Math.abs(w) >= 0.0005 ||
    Math.abs(tx.debit_metal_gm ?? 0) >= 0.0005 ||
    Math.abs(tx.credit_metal_gm ?? 0) >= 0.0005 ||
    String(tx.payment_mode || '').toLowerCase() === 'metal'
  )
}

function isMetalPaymentRow(tx: CustomerAccountTx): boolean {
  const k = String(tx.kind || '').toLowerCase()
  if (k === 'payment_in' || k === 'payment_out' || k === 'purchase' || k === 'bill_advance') return true
  return String(tx.payment_mode || '').toLowerCase() === 'metal'
}

const ledgerActionBtnPrimary =
  'mb-1 min-h-[36px] w-full whitespace-nowrap rounded-lg border border-emerald-400 bg-emerald-50 px-2.5 py-2 text-[10px] font-semibold leading-tight text-emerald-950 shadow-sm sm:min-h-[32px] sm:py-1.5 sm:text-[10px]'
const ledgerActionBtnSecondary =
  'mb-1 min-h-[36px] w-full whitespace-nowrap rounded-lg border border-[var(--color-slate-700,#e8e4df)] bg-white px-2.5 py-2 text-[10px] font-semibold leading-tight text-[#1a1814] shadow-sm sm:min-h-[32px] sm:py-1.5'

function formatMetalTypeLabel(tx: CustomerAccountTx): string {
  if (!txHasMetalMovement(tx)) return ''
  const s = String(tx.jewellery_metal || '').trim().toLowerCase()
  if (s === 'gold') return 'Gold'
  if (s === 'silver') return 'Silver'
  if (tx.metal_ledger_mode || (tx.kind === 'sale' && (tx.weight_gm || 0) > 0)) return 'Silver'
  return ''
}

function rankCustomersForQuery(list: ErpCustomer[], q: string): ErpCustomer[] {
  const n = q.trim().toLowerCase()
  const compact = n.replace(/[\s._-]+/g, '')
  const score = (c: ErpCustomer) => {
    const name = String(c.name || '').trim().toLowerCase()
    const nc = name.replace(/[\s._-]+/g, '')
    if (name === n || nc === compact) return 0
    if (name.startsWith(n) || nc.startsWith(compact)) return 1
    return 2
  }
  return [...list].sort((a, b) => score(a) - score(b))
}

type Props = {
  laneMode?: boolean
  /** Shop setting: show metal balance, rate-cut, and convert actions on cash book too. */
  metalLedgerEnabled?: boolean
  from: string
  to: string
  resetToken?: number
  focusCustomerId?: number | null
  onCustomerSelected?: (customerId: number | null) => void
}

export function ErpCustomerAccountPanel({
  laneMode = false,
  metalLedgerEnabled = false,
  from,
  to,
  resetToken = 0,
  focusCustomerId = null,
  onCustomerSelected,
}: Props) {
  const metalView = laneMode || metalLedgerEnabled
  const auth = useAuth()
  const shopName = useMemo(() => {
    const name = auth.user && (auth.user as WholesaleUserFields).business_name
    return typeof name === 'string' && name.trim() ? name.trim() : 'Shop'
  }, [auth.user])

  const [q, setQ] = useState('')
  const [pickIdx, setPickIdx] = useState(-1)
  const [results, setResults] = useState<ErpCustomer[]>([])
  const [selected, setSelected] = useState<ErpCustomer | null>(null)
  const [account, setAccount] = useState<CustomerAccountData | null>(null)
  const [busy, setBusy] = useState(false)
  const [filterFrom, setFilterFrom] = useState(from)
  const [filterTo, setFilterTo] = useState(to)
  const [onDate, setOnDate] = useState('')

  const showMetalTypeColumn = useMemo(() => {
    if (metalView) return true
    return (account?.transactions || []).some((t) => Boolean(formatMetalTypeLabel(t)))
  }, [metalView, account?.transactions])

  const splitMetalColumns = metalView || showMetalTypeColumn

  const showActionsColumn = Boolean(account?.transactions?.length)

  const ensureMetalLedgerOn = useCallback(async (): Promise<boolean> => {
    if (metalLedgerEnabled || laneMode) return true
    appAlert(
      'Turn on Ledger in metal under Print formats → Templates, then refresh this page.',
      'error',
    )
    return false
  }, [metalLedgerEnabled, laneMode])

  useEffect(() => {
    const t = setTimeout(() => {
      const term = q.trim()
      if (!term) {
        setResults([])
        return
      }
      if (selected && term.toLowerCase() === selected.name.trim().toLowerCase()) {
        setResults([])
        return
      }
      void axios
        .get<{ customers: ErpCustomer[] }>('/api/reseller/erp/customers', {
          params: { q: term, ...(laneMode ? { lane_books: '1' } : { cash_book: '1' }) },
        })
        .then((r) => setResults(rankCustomersForQuery(r.data.customers || [], term)))
        .catch(() => setResults([]))
    }, 200)
    return () => clearTimeout(t)
  }, [q, laneMode, selected])

  const loadAccount = useCallback(
    async (customer: ErpCustomer) => {
      setBusy(true)
      try {
        const path = laneMode
          ? '/api/reseller/erp/shadow/customer-account'
          : '/api/reseller/erp/ledger/customer-account'
        const params: Record<string, string | number> = { customer_id: customer.id }
        if (onDate) params.on = onDate
        else {
          if (filterFrom) params.from = filterFrom
          if (filterTo) params.to = filterTo
        }
        const res = await axios.get<CustomerAccountData>(path, { params })
        setAccount(res.data)
        setSelected(customer)
        setQ(customer.name)
        setResults([])
      } catch (e) {
        appAlert(erpErr(e), 'error')
        setAccount(null)
        setSelected(null)
        setQ('')
        onCustomerSelected?.(null)
      } finally {
        setBusy(false)
      }
    },
    [laneMode, filterFrom, filterTo, onDate, onCustomerSelected],
  )

  const pickCustomer = (c: ErpCustomer) => {
    setSelected(c)
    setQ(c.name)
    setResults([])
    setPickIdx(-1)
    onCustomerSelected?.(c.id)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    const list = results.slice(0, 8)
    if (e.key === 'ArrowDown' && list.length) {
      e.preventDefault()
      setPickIdx((i) => Math.min(i + 1, list.length - 1))
    } else if (e.key === 'ArrowUp' && list.length) {
      e.preventDefault()
      setPickIdx((i) => Math.max(i - 1, 0))
    } else if (e.key === 'Enter' && list.length) {
      e.preventDefault()
      const idx = pickIdx >= 0 && pickIdx < list.length ? pickIdx : 0
      pickCustomer(list[idx])
    }
  }

  const exportAccount = async (format: 'csv' | 'pdf') => {
    if (!selected || !account) return
    setBusy(true)
    try {
      if (format === 'pdf') {
        await downloadCustomerAccountPdf(account, {
          shopName,
          fromDate: onDate ? null : filterFrom || null,
          toDate: onDate ? null : filterTo || null,
          onDate: onDate || null,
          laneLedger: metalView,
        })
        appAlert('PDF downloaded.', 'success')
      } else {
        const path = laneMode
          ? '/api/reseller/erp/shadow/customer-account/export'
          : '/api/reseller/erp/ledger/customer-account/export'
        const params: Record<string, string | number> = { customer_id: selected.id, format: 'csv' }
        if (onDate) params.on = onDate
        else {
          if (filterFrom) params.from = filterFrom
          if (filterTo) params.to = filterTo
        }
        const res = await axios.get(path, { params, responseType: 'blob' })
        const url = URL.createObjectURL(res.data)
        const a = document.createElement('a')
        a.href = url
        a.download = `payment ledger-${selected.name.replace(/\W+/g, '_')}.csv`
        a.click()
        URL.revokeObjectURL(url)
        appAlert('Excel (CSV) downloaded.', 'success')
      }
    } catch (e) {
      appAlert(erpErr(e), 'error')
    } finally {
      setBusy(false)
    }
  }

  const clear = useCallback(() => {
    setSelected(null)
    setAccount(null)
    setQ('')
    setResults([])
    setPickIdx(-1)
    onCustomerSelected?.(null)
  }, [onCustomerSelected])

  useEffect(() => {
    if (!resetToken) return
    clear()
  }, [resetToken, clear])

  useEffect(() => {
    setFilterFrom(from)
    setFilterTo(to)
  }, [from, to])

  useEffect(() => {
    if (!focusCustomerId || focusCustomerId <= 0) return
    void axios
      .get<{ customers: ErpCustomer[] }>('/api/reseller/erp/customers', {
        params: { id: focusCustomerId, ...(laneMode ? { lane_books: '1' } : { cash_book: '1' }) },
      })
      .then((r) => {
        const c = r.data.customers?.[0]
        if (c) void loadAccount(c)
      })
      .catch(() => {})
  }, [focusCustomerId, laneMode, loadAccount])

  useEffect(() => {
    if (!selected) return
    void loadAccount(selected)
  }, [selected, filterFrom, filterTo, onDate, loadAccount])

  const convertInrToMetal = async (opts: { ledgerEntryId?: number; billId?: number; inrAmount: number }) => {
    if (!(await ensureMetalLedgerOn())) return
    const { ledgerEntryId, billId, inrAmount } = opts
    if (inrAmount < 0.01) return
    const rateStr = await appPrompt(
      `Convert ₹${inrAmount.toFixed(2)} to metal — enter rate (₹/g):`,
      '230',
    )
    if (rateStr == null || !rateStr.trim()) return
    const rate = Number(rateStr.replace(/[,₹\s]/g, ''))
    if (!Number.isFinite(rate) || rate <= 0) {
      appAlert('Enter a valid rate.', 'error')
      return
    }
    const previewGm = (inrAmount / rate).toFixed(4)
    if (
      !(await appConfirm(
        `₹${inrAmount.toFixed(2)} ÷ ₹${rate}/g = ${previewGm} g. Convert this line to metal on the ledger?`,
      ))
    ) {
      return
    }
    setBusy(true)
    try {
      if (ledgerEntryId) {
        const tx = account?.transactions.find((row) => row.ledger_entry_id === ledgerEntryId)
        await axios.post(`/api/reseller/erp/ledger/entries/${ledgerEntryId}/convert-inr-to-metal`, {
          metal_rate_per_g: rate,
          jewellery_metal: tx?.jewellery_metal || undefined,
        })
      } else if (billId) {
        await axios.post(`/api/reseller/erp/bills/${billId}/convert-inr-to-metal`, {
          metal_rate_per_g: rate,
        })
      }
      appAlert(`Converted to ${previewGm} g at ₹${rate}/g.`, 'success')
      if (selected) await loadAccount(selected)
    } catch (e) {
      appAlert(erpErr(e), 'error')
    } finally {
      setBusy(false)
    }
  }

  const revertBillMetalToInr = async (billId: number) => {
    if (!(await ensureMetalLedgerOn())) return
    if (!(await appConfirm('Show this sale as full bill amount (₹) on the ledger again?'))) return
    setBusy(true)
    try {
      await axios.post(`/api/reseller/erp/bills/${billId}/convert-metal-to-inr`, {})
      appAlert('Sale reverted to ₹ on the ledger.', 'success')
      if (selected) await loadAccount(selected)
    } catch (e) {
      appAlert(erpErr(e), 'error')
    } finally {
      setBusy(false)
    }
  }

  const revertEntryMetalToInr = async (ledgerEntryId: number) => {
    if (!(await ensureMetalLedgerOn())) return
    const rateStr = await appPrompt('Metal rate (₹/g) for converting back to ₹:', '230')
    if (rateStr == null || !rateStr.trim()) return
    const rate = Number(rateStr.replace(/[,₹\s]/g, ''))
    if (!Number.isFinite(rate) || rate <= 0) {
      appAlert('Enter a valid rate.', 'error')
      return
    }
    setBusy(true)
    try {
      await axios.post(`/api/reseller/erp/ledger/entries/${ledgerEntryId}/convert-metal-to-inr`, {
        metal_rate_per_g: rate,
      })
      appAlert('Entry reverted to ₹ amount.', 'success')
      if (selected) await loadAccount(selected)
    } catch (e) {
      appAlert(erpErr(e), 'error')
    } finally {
      setBusy(false)
    }
  }

  const convertMetalCreditToInr = async () => {
    if (!(await ensureMetalLedgerOn())) return
    if (!selected || !account) return
    const bal = account.summary.metal_balance_gm || 0
    if (bal >= -0.0005) {
      appAlert('No metal credit on this account.', 'error')
      return
    }
    const rateStr = await appPrompt(
      `Convert ${Math.abs(bal).toFixed(3)} g metal credit to ₹ balance at rate (₹/g):`,
      '230',
    )
    if (rateStr == null || !rateStr.trim()) return
    const rate = Number(rateStr.replace(/[,₹\s]/g, ''))
    if (!Number.isFinite(rate) || rate <= 0) {
      appAlert('Enter a valid rate.', 'error')
      return
    }
    setBusy(true)
    try {
      await axios.post('/api/reseller/erp/ledger/convert-metal-credit', {
        customer_id: selected.id,
        metal_rate_per_g: rate,
        ledger_scope: laneMode ? 'lane' : 'official',
      })
      appAlert('Metal credit converted to ₹ balance.', 'success')
      await loadAccount(selected)
    } catch (e) {
      appAlert(erpErr(e), 'error')
    } finally {
      setBusy(false)
    }
  }

  const setOfficialBillLedgerMode = async (billId: number, mode: 'metal' | 'amount') => {
    if (!(await ensureMetalLedgerOn())) return
    const label =
      mode === 'metal'
        ? 'Convert this sale on the ledger to metal owed (g) + MC (₹)? The bill PDF/total stays the same; only the customer statement splits weight and MC.'
        : 'Show this sale as the full bill amount (₹) on the ledger again?'
    if (!(await appConfirm(label))) return
    setBusy(true)
    try {
      const res = await axios.post<{
        metal_owed_gm?: number
        mc_owed_inr?: number
        mc_inr?: number
        amount_inr?: number
      }>(`/api/reseller/erp/bills/${billId}/ledger-mode`, { mode })
      if (mode === 'metal') {
        const gm = res.data.metal_owed_gm ?? 0
        const mc = res.data.mc_owed_inr ?? res.data.mc_inr ?? 0
        appAlert(
          `Ledger: ${gm.toFixed(3)} g metal + ₹${Math.round(mc).toLocaleString('en-IN')} MC/GST.`,
          'success',
        )
      } else {
        appAlert('Sale shown as full ₹ amount on the ledger.', 'success')
      }
      if (selected) await loadAccount(selected)
    } catch (e) {
      appAlert(erpErr(e), 'error')
    } finally {
      setBusy(false)
    }
  }

  const applyMetalRateCut = async (ledgerEntryId: number, jewelleryMetal?: string | null) => {
    if (!(await ensureMetalLedgerOn())) return
    const metalWord = jewelleryMetal === 'gold' ? 'Gold' : jewelleryMetal === 'silver' ? 'Silver' : 'Metal'
    const rateStr = await appPrompt(`${metalWord} rate cut — ₹/g:`, '160')
    if (rateStr == null || !rateStr.trim()) return
    const rate = Number(rateStr.replace(/[,₹\s]/g, ''))
    if (!Number.isFinite(rate) || rate <= 0) {
      appAlert('Enter a valid rate.', 'error')
      return
    }
    if (
      !(await appConfirm(
        `Apply ₹${rate}/g to this metal receipt? Metal balance for cleared grams goes to 0; excess is valued into ₹ balance.`,
      ))
    ) {
      return
    }
    setBusy(true)
    try {
      await axios.post(`/api/reseller/erp/ledger/entries/${ledgerEntryId}/apply-metal-rate`, {
        metal_rate_per_g: rate,
        jewellery_metal: jewelleryMetal || undefined,
      })
      appAlert('Rate cut applied.', 'success')
      if (selected) await loadAccount(selected)
    } catch (e) {
      appAlert(erpErr(e), 'error')
    } finally {
      setBusy(false)
    }
  }

  const setShadowLedgerMode = async (shadowBillId: number, mode: 'metal' | 'amount') => {
    if (!(await ensureMetalLedgerOn())) return
    const label =
      mode === 'metal'
        ? 'Show this sale as metal owed (g) + MC (₹) on the ledger? Bill total stays on the bill; only the ledger view changes.'
        : 'Show this sale as full bill amount (₹) only on the ledger?'
    if (!(await appConfirm(label))) return
    setBusy(true)
    try {
      await axios.post(`/api/reseller/erp/shadow/documents/${shadowBillId}/ledger-mode`, { mode })
      appAlert(mode === 'metal' ? 'Sale converted to metal + MC on ledger.' : 'Sale shown as amount only.', 'success')
      if (selected) await loadAccount(selected)
    } catch (e) {
      appAlert(erpErr(e), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={`${erpCardCls} space-y-3`}>
      <p className="text-sm font-semibold text-[var(--color-jewelry-black,#1a1814)]">Customer payment ledger</p>
      <div className="grid gap-2 sm:grid-cols-3">
        <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
          From
          <ErpDateInput
            className={`${erpInputCls} mt-1`}
            value={filterFrom}
            onChange={(v) => {
              setOnDate('')
              setFilterFrom(v)
            }}
          />
        </label>
        <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
          To
          <ErpDateInput
            className={`${erpInputCls} mt-1`}
            value={filterTo}
            onChange={(v) => {
              setOnDate('')
              setFilterTo(v)
            }}
          />
        </label>
        <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
          On date
          <ErpDateInput
            className={`${erpInputCls} mt-1`}
            value={onDate}
            onChange={setOnDate}
          />
        </label>
      </div>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--color-jewelry-black,#1a1814)]/40" />
        <input
          className={`${erpInputCls} pl-9`}
          placeholder="Search customer by name or mobile…"
          value={q}
          onChange={(e) => {
            const next = e.target.value
            setQ(next)
            setPickIdx(-1)
            if (selected && next.trim() !== selected.name.trim()) {
              setSelected(null)
              setAccount(null)
              onCustomerSelected?.(null)
            }
          }}
          onKeyDown={onKeyDown}
        />
        {results.length > 0 &&
        q.trim() &&
        !(selected && q.trim().toLowerCase() === selected.name.trim().toLowerCase()) ? (
          <ul className="absolute z-20 mt-1 max-h-48 w-full overflow-auto rounded-xl border border-[var(--color-slate-700,#e8e4df)] bg-white shadow-lg">
            {results.slice(0, 8).map((c, i) => (
              <li key={c.id}>
                <button
                  type="button"
                  className={`block w-full px-3 py-2.5 text-left text-sm ${
                    i === pickIdx ? 'bg-[var(--kc-accent,#c41e3a)]/10' : 'hover:bg-[var(--color-slate-900,#f7f4ef)]'
                  }`}
                  onClick={() => pickCustomer(c)}
                >
                  <span className="font-medium text-[var(--color-jewelry-black,#1a1814)]">{c.name}</span>
                  {c.mobile ? (
                    <span className="ml-2 text-xs text-[var(--color-jewelry-black,#1a1814)]/50">{c.mobile}</span>
                  ) : null}
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      {selected ? (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-semibold text-[var(--color-jewelry-black,#1a1814)]">{selected.name}</span>
          {selected.mobile ? <span className="text-[var(--color-jewelry-black,#1a1814)]/50">{selected.mobile}</span> : null}
          <button type="button" className="text-[var(--kc-accent,#c41e3a)] underline" onClick={clear}>
            Clear
          </button>
        </div>
      ) : null}

      {account ? (
        <>
          <div
            className={`grid grid-cols-2 gap-2 ${
              metalView && account.summary.has_gold_metal && account.summary.has_silver_metal
                ? 'sm:grid-cols-3 lg:grid-cols-6'
                : metalView && (account.summary.has_gold_metal || account.summary.has_silver_metal)
                  ? 'sm:grid-cols-3 lg:grid-cols-5'
                  : metalView
                    ? 'sm:grid-cols-4'
                    : 'sm:grid-cols-3'
            }`}
          >
            {[
              { l: 'Total billed', v: formatErpInr(account.summary.total_billed_inr) },
              { l: 'Total paid', v: formatErpInr(account.summary.total_paid_inr) },
              {
                l: 'Balance due',
                v: formatErpInr(account.summary.balance_due_inr),
                accent: account.summary.balance_due_inr > 0,
              },
              ...(metalView
                ? [
                    {
                      l: 'Metal balance',
                      v: formatMetalGm(account.summary.metal_balance_gm) || '0.000 g',
                      sub: metalBalanceHint(account.summary.metal_balance_gm || 0),
                      accent: Math.abs(account.summary.metal_balance_gm || 0) >= 0.0005,
                    },
                    ...(account.summary.has_gold_metal
                      ? [
                          {
                            l: 'Gold metal balance',
                            v: formatMetalGm(account.summary.gold_metal_balance_gm) || '0.000 g',
                            sub: metalBalanceHint(account.summary.gold_metal_balance_gm || 0),
                            accent: Math.abs(account.summary.gold_metal_balance_gm || 0) >= 0.0005,
                          },
                        ]
                      : []),
                    ...(account.summary.has_silver_metal
                      ? [
                          {
                            l: 'Silver metal balance',
                            v: formatMetalGm(account.summary.silver_metal_balance_gm) || '0.000 g',
                            sub: metalBalanceHint(account.summary.silver_metal_balance_gm || 0),
                            accent: Math.abs(account.summary.silver_metal_balance_gm || 0) >= 0.0005,
                          },
                        ]
                      : []),
                  ]
                : []),
            ].map((c: { l: string; v: string; accent?: boolean; sub?: string }) => (
              <div key={c.l} className="rounded-xl border border-[var(--color-slate-700,#e8e4df)] bg-white px-3 py-2">
                <p className="text-[10px] font-semibold uppercase text-[var(--color-jewelry-black,#1a1814)]/45">{c.l}</p>
                <p
                  className={`mt-0.5 text-sm font-semibold tabular-nums ${
                    c.accent ? 'text-[var(--kc-accent,#c41e3a)]' : 'text-[var(--color-jewelry-black,#1a1814)]'
                  }`}
                >
                  {c.v}
                </p>
                {c.sub ? (
                  <p className="mt-0.5 text-[10px] leading-snug text-[var(--color-jewelry-black,#1a1814)]/55">{c.sub}</p>
                ) : null}
              </div>
            ))}
          </div>
          {metalView && Math.abs(account.summary.metal_balance_gm || 0) >= 0.0005 ? (
            <div className="flex flex-wrap gap-2">
              {account.summary.metal_balance_gm != null && account.summary.metal_balance_gm < -0.0005 ? (
                <button
                  type="button"
                  className="rounded-xl border border-[var(--color-slate-700,#e8e4df)] bg-white px-3 py-2.5 text-xs font-semibold text-[#1a1814] shadow-sm hover:bg-[var(--color-slate-900,#f7f4ef)]"
                  disabled={busy}
                  onClick={() => void convertMetalCreditToInr()}
                >
                  Convert metal credit to ₹
                </button>
              ) : null}
            </div>
          ) : null}
          {!metalLedgerEnabled && !laneMode ? (
            <p className="text-[11px] leading-snug text-[var(--color-jewelry-black,#1a1814)]/65">
              Use <span className="font-semibold text-[#1a1814]">Metal+MC</span> and{' '}
              <span className="font-semibold text-[#1a1814]">Rate cut</span> in the Actions column (scroll right on
              mobile). Enable <span className="font-semibold text-[#1a1814]">Ledger in metal</span> under Print
              formats → Templates if a button asks you to turn it on.
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={erpBtnPrimary} disabled={busy} onClick={() => void exportAccount('csv')}>
              <Download className="size-4" />
              Excel (CSV)
            </button>
            <button type="button" className={erpBtnPrimary} disabled={busy} onClick={() => void exportAccount('pdf')}>
              <FileText className="size-4" />
              PDF download
            </button>
          </div>
          <div className="-mx-1 overflow-x-auto rounded-xl border border-[var(--color-slate-700,#e8e4df)] px-1 sm:mx-0 sm:px-0">
            <table className="w-full min-w-[880px] table-fixed text-left text-xs text-[var(--color-jewelry-black,#1a1814)]">
              <colgroup>
                <col className="w-[4.5rem]" />
                <col className="w-[3.25rem]" />
                {showMetalTypeColumn ? <col className="w-[3.5rem]" /> : null}
                <col className="w-[4.25rem]" />
                <col />
                <col className="w-[4.25rem]" />
                <col className="w-[5.25rem]" />
                <col className="w-[5.25rem]" />
                <col className="w-[5.75rem]" />
                {metalView ? <col className="w-[4.75rem]" /> : null}
                {metalView && account.summary.has_gold_metal ? <col className="w-[4.25rem]" /> : null}
                {metalView && account.summary.has_silver_metal ? <col className="w-[4.25rem]" /> : null}
                {showActionsColumn ? <col className="w-[5.75rem]" /> : null}
              </colgroup>
              <thead className="bg-[var(--color-slate-900,#f7f4ef)] text-[10px] font-bold uppercase tracking-wide text-[var(--color-jewelry-black,#1a1814)]/55">
                <tr>
                  <th className="px-2 py-2.5 sm:px-2.5">Date</th>
                  <th className="px-2 py-2.5 sm:px-2.5">Type</th>
                  {showMetalTypeColumn ? <th className="px-2 py-2.5 sm:px-2.5">Metal</th> : null}
                  <th className="px-2.5 py-2.5 sm:px-3">Bill / ref</th>
                  <th className="px-2.5 py-2.5 sm:px-3">Description</th>
                  <th className="px-2.5 py-2.5 text-right sm:px-3">Weight</th>
                  <th className="px-2.5 py-2.5 text-right sm:px-3">Debit</th>
                  <th className="px-2.5 py-2.5 text-right sm:px-3">Credit</th>
                  <th className="px-2.5 py-2.5 text-right sm:px-3">Balance</th>
                  {metalView ? <th className="px-2.5 py-2.5 text-right sm:px-3">Metal balance</th> : null}
                  {metalView && account.summary.has_gold_metal ? (
                    <th className="px-2.5 py-2.5 text-right sm:px-3">Gold bal.</th>
                  ) : null}
                  {metalView && account.summary.has_silver_metal ? (
                    <th className="px-2.5 py-2.5 text-right sm:px-3">Silver bal.</th>
                  ) : null}
                  {showActionsColumn ? (
                    <th className="sticky right-0 z-10 border-l border-[var(--color-slate-700,#e8e4df)] bg-[var(--color-slate-900,#f7f4ef)] px-1.5 py-2.5 text-[9px] font-bold uppercase sm:px-2">
                      Actions
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {account.transactions.map((t, i) => (
                  <tr key={`${t.date}-${t.ref}-${i}`} className="border-t border-[var(--color-slate-700,#e8e4df)]/60">
                    <td className="whitespace-nowrap px-2.5 py-2.5 sm:px-3">{formatErpDateDdMmYyyy(t.date)}</td>
                    <td className="px-2.5 py-2.5 sm:px-3">{formatLedgerTransactionKind(t.kind)}</td>
                    {showMetalTypeColumn ? (
                      <td className="px-2 py-2.5 text-[11px] font-medium capitalize sm:px-2.5">
                        {formatMetalTypeLabel(t) || '—'}
                      </td>
                    ) : null}
                    <td className="px-2.5 py-2.5 font-mono sm:px-3">{t.ref || '—'}</td>
                    <td className="max-w-[10rem] truncate px-2.5 py-2.5 sm:px-3" title={t.description}>
                      {t.description}
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-2.5 text-right tabular-nums sm:px-3">
                      {t.weight_gm && t.weight_gm > 0 ? `${t.weight_gm.toFixed(3)} g` : '—'}
                    </td>
                    <td className="px-2.5 py-2.5 text-right tabular-nums sm:px-3">
                      {formatLedgerDebitCell(t, {
                        laneLedger: metalView,
                        splitMetalColumn: splitMetalColumns,
                      })}
                    </td>
                    <td className="px-2.5 py-2.5 text-right tabular-nums sm:px-3">
                      {formatLedgerVirtualMetalCredit(t, {
                        laneLedger: metalView,
                        splitMetalColumn: splitMetalColumns,
                      })}
                    </td>
                    <td className="px-2.5 py-2.5 text-right font-semibold tabular-nums sm:px-3">
                      {formatLedgerBalanceCell(t.balance_inr, t.balance_metal_gm, {
                        laneLedger: metalView,
                        splitMetalColumn: splitMetalColumns,
                      })}
                    </td>
                    {metalView ? (
                      <td className="whitespace-nowrap px-2.5 py-2.5 text-right tabular-nums sm:px-3">
                        {formatMetalBalanceCell(t.balance_metal_gm)}
                      </td>
                    ) : null}
                    {metalView && account.summary.has_gold_metal ? (
                      <td className="whitespace-nowrap px-2.5 py-2.5 text-right tabular-nums sm:px-3">
                        {formatMetalBalanceCell(t.balance_gold_metal_gm)}
                      </td>
                    ) : null}
                    {metalView && account.summary.has_silver_metal ? (
                      <td className="whitespace-nowrap px-2.5 py-2.5 text-right tabular-nums sm:px-3">
                        {formatMetalBalanceCell(t.balance_silver_metal_gm)}
                      </td>
                    ) : null}
                    {showActionsColumn ? (
                      <td className="sticky right-0 z-10 border-l border-[var(--color-slate-700,#e8e4df)]/80 bg-white px-1 py-2 align-top sm:px-1.5">
                        <div className="flex min-w-[5.25rem] flex-col gap-0.5">
                          {t.kind === 'sale' && t.bill_id && !t.shadow_bill_id ? (
                            <button
                              type="button"
                              disabled={busy}
                              className={ledgerActionBtnPrimary}
                              onClick={() =>
                                void setOfficialBillLedgerMode(
                                  t.bill_id!,
                                  t.metal_ledger_mode ? 'amount' : 'metal',
                                )
                              }
                            >
                              {t.metal_ledger_mode ? '₹ only' : 'Metal+MC'}
                            </button>
                          ) : null}
                          {t.kind === 'sale' && t.shadow_bill_id ? (
                            <button
                              type="button"
                              disabled={busy}
                              className={ledgerActionBtnPrimary}
                              onClick={() =>
                                void setShadowLedgerMode(
                                  t.shadow_bill_id!,
                                  t.metal_ledger_mode ? 'amount' : 'metal',
                                )
                              }
                            >
                              {t.metal_ledger_mode ? '₹ only' : 'Metal+MC'}
                            </button>
                          ) : null}
                          {t.ledger_entry_id &&
                          isMetalPaymentRow(t) &&
                          txHasMetalMovement(t) &&
                          !t.virtual_metal_inr ? (
                            <button
                              type="button"
                              disabled={busy}
                              className={ledgerActionBtnPrimary}
                              onClick={() => void applyMetalRateCut(t.ledger_entry_id!, t.jewellery_metal)}
                            >
                              Rate cut
                            </button>
                          ) : null}
                          {t.ledger_entry_id &&
                          (t.credit > 0 || t.debit > 0) &&
                          (!t.weight_gm || t.weight_gm <= 0) ? (
                            <button
                              type="button"
                              disabled={busy}
                              className={ledgerActionBtnSecondary}
                              onClick={() =>
                                void convertInrToMetal({
                                  ledgerEntryId: t.ledger_entry_id,
                                  inrAmount: t.credit > 0 ? t.credit : t.debit,
                                })
                              }
                            >
                              ₹→metal
                            </button>
                          ) : null}
                          {(t.kind === 'sale' || t.kind === 'credit' || t.kind === 'sales_return') &&
                          t.bill_id &&
                          !t.shadow_bill_id &&
                          !t.metal_ledger_mode &&
                          (t.debit > 0 || t.credit > 0) &&
                          (t.debit_metal_gm ?? 0) <= 0 &&
                          (t.credit_metal_gm ?? 0) <= 0 ? (
                            <button
                              type="button"
                              disabled={busy}
                              className={ledgerActionBtnSecondary}
                              onClick={() =>
                                void convertInrToMetal({
                                  billId: t.bill_id,
                                  inrAmount: t.debit > 0 ? t.debit : t.credit,
                                })
                              }
                            >
                              Full ₹→metal
                            </button>
                          ) : null}
                          {t.ledger_entry_id &&
                          t.weight_gm &&
                          t.weight_gm > 0 &&
                          t.debit <= 0 &&
                          t.credit <= 0 &&
                          !t.virtual_metal_inr ? (
                            <button
                              type="button"
                              disabled={busy}
                              className={ledgerActionBtnSecondary}
                              onClick={() => void revertEntryMetalToInr(t.ledger_entry_id!)}
                            >
                              Metal→₹
                            </button>
                          ) : null}
                        </div>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : busy ? (
        <p className="flex items-center gap-2 text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
          <Loader2 className="size-4 animate-spin" /> Loading…
        </p>
      ) : null}

    </div>
  )
}
