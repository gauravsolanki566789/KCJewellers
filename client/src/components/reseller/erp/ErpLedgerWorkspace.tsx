'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import axios from '@/lib/axios'
import {
  BookMarked,
  Check,
  Download,
  FileText,
  FileSpreadsheet,
  Loader2,
  Pencil,
  Plus,
  Trash2,
  Search,
  Upload,
  Wallet,
  X,
} from 'lucide-react'
import { ErpDateInput } from '@/components/reseller/erp/ErpDateInput'
import { ErpBillingSuggestField } from '@/components/reseller/erp/ErpBillingSuggestField'
import {
  erpBtnGhost,
  erpBtnPrimary,
  erpCardCls,
  erpInputCls,
  erpErr,
  type ErpCustomer,
  type ErpLedgerEntry,
} from '@/components/reseller/erp/erp-ui'
import { formatErpInr } from '@/lib/reseller-erp-modules'
import { appAlert, appConfirm, appPrompt } from '@/lib/app-notice'
import { parseBankStatementFile, type ParsedBankRow } from '@/lib/erp-bank-import-parser'
import { ErpCustomerAccountPanel } from '@/components/reseller/erp/ErpCustomerAccountPanel'
import { ErpLedgerReportsPanel } from '@/components/reseller/erp/ErpLedgerReportsPanel'
import { useErpOperator } from '@/context/ErpOperatorContext'
import {
  erpIndianFinancialYearStartIso,
  erpTodayIso,
  erpDateFilterToIso,
  formatErpDateTime,
  formatErpDateDdMmYyyy,
} from '@/lib/erp-date-format'
import { PV_CATEGORY_OPTIONS, pvCategoryUsesSkuLines } from '@/lib/erp-pv-category'
import { formatPvDisplaySummary } from '@/lib/erp-pv-label'
import { type LedgerCategoryRow } from '@/components/reseller/erp/ErpLedgerCategoriesSection'
import { formatLedgerTransactionKind } from '@/lib/erp-ledger-labels'
import { computeInclusiveGstFromTotal, JOB_WORK_GST_PCT } from '@/lib/erp-metal-bill'
import { exportDaybookToTallyLocal } from '@/lib/erp-tally-export'
import { downloadDaybookPdf, type DaybookExportData } from '@/lib/erp-ledger-statement-pdf'
import { useJewelleryLedgerMetalEnabled } from '@/hooks/useJewelleryLedgerMetalEnabled'
import { useAuth } from '@/hooks/useAuth'
import type { WholesaleUserFields } from '@/lib/customer-tier'
import { previewPaymentEntriesPdf } from '@/lib/erp-ledger-payment-entries-pdf'
import {
  formatLedgerMoneyOrMetal,
  formatLedgerVirtualMetalCredit,
  formatLedgerRunningBalance,
  formatLedgerDebitCell,
  formatLedgerBalanceCell,
  formatMetalGm,
  ledgerEntryMetalGm,
  metalBalanceHint,
} from '@/lib/erp-ledger-metal'

type ImportPreviewRow = ParsedBankRow & {
  customer_name?: string | null
  duplicate?: boolean
  skip?: boolean
  import?: boolean
  is_suspense?: boolean
}

type DaybookTransaction = {
  row_key: string
  source: 'bill' | 'ledger' | 'shadow_bill'
  bill_id: number | null
  ledger_entry_id: number | null
  shadow_bill_id: number | null
  entry_date: string
  kind: string
  customer_name: string
  payment_mode: string
  reference: string
  amount_inr: number
  received_inr: number
  paid_out_inr: number
  debit_inr?: number
  credit_inr?: number
  balance_inr?: number
  debit_metal_gm?: number
  credit_metal_gm?: number
  balance_metal_gm?: number
  weight_gm?: number
  description?: string
  metal_ledger_mode?: boolean
  virtual_metal_inr?: boolean
  virtual_metal_show_inr_credit?: boolean
  rupee_only_debit?: boolean
}

type DaybookData = {
  date: string
  lane_view?: boolean
  summary: {
    received_inr: number
    paid_out_inr: number
    net_inr: number
    total_debit_inr?: number
    total_credit_inr?: number
    closing_balance_inr?: number
    total_debit_metal_gm?: number
    total_credit_metal_gm?: number
    closing_balance_metal_gm?: number
    opening_balance_inr?: number
    opening_balance_metal_gm?: number
    shop_opening?: {
      opening_date: string
      opening_inr: number
      opening_metal_gm: number
    } | null
    transaction_count: number
  }
  transactions: DaybookTransaction[]
}

type LedgerSummary = {
  received_inr: number
  paid_out_inr: number
  entry_count: number
  suspense_total_inr: number
  suspense_count: number
  by_customer: {
    customer_id: number | null
    customer_name: string | null
    received: number
    paid_out: number
  }[]
}

const PAYMENT_MODES = ['cash', 'upi', 'neft', 'imps', 'cheque', 'card', 'other', 'metal'] as const

type LedgerTab =
  | 'entries'
  | 'customer'
  | 'add'
  | 'import'
  | 'suspense'
  | 'report'
  | 'daybook'
  | 'purchase'
  | 'expense'

type ImportDraftFile = {
  id: string
  fileName: string
  bankName: string
  uploadedAt: string
  rows: ImportPreviewRow[]
  duplicateCount: number
}

type LedgerDraftV2 = {
  v: 2
  tab: LedgerTab
  importFiles: ImportDraftFile[]
}

function ledgerDraftKey(laneMode: boolean) {
  return laneMode ? 'kc-erp-ledger-draft-v2-lane' : 'kc-erp-ledger-draft-v2'
}

function newImportFileId() {
  return `imp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function normalizeImportRows(rows: ImportPreviewRow[]): ImportPreviewRow[] {
  return (rows || []).map((r) => ({
    ...r,
    entry_type: r.entry_type === 'payment_out' ? 'payment_out' : 'payment_in',
  }))
}

function loadLedgerDraft(laneMode: boolean): LedgerDraftV2 | null {
  if (typeof window === 'undefined') return null
  try {
    const rawV2 = localStorage.getItem(ledgerDraftKey(laneMode))
    if (rawV2) {
      const d = JSON.parse(rawV2) as LedgerDraftV2
      if (d?.v === 2 && Array.isArray(d.importFiles)) return d
    }
    const legacyKey = laneMode ? 'kc-erp-ledger-draft-v1-lane' : 'kc-erp-ledger-draft-v1'
    const rawV1 = localStorage.getItem(legacyKey)
    if (!rawV1) return null
    const old = JSON.parse(rawV1) as {
      v?: number
      tab?: LedgerTab
      importPreview?: ImportPreviewRow[]
      importFileName?: string
      importBankName?: string
      importDuplicateCount?: number
      importUploadedAt?: string | null
    }
    const files: ImportDraftFile[] =
      Array.isArray(old.importPreview) && old.importPreview.length
        ? [
            {
              id: newImportFileId(),
              fileName: old.importFileName || 'Bank sheet',
              bankName: old.importBankName || '',
              uploadedAt: old.importUploadedAt || new Date().toISOString(),
              rows: normalizeImportRows(old.importPreview),
              duplicateCount: old.importDuplicateCount || 0,
            },
          ]
        : []
    return { v: 2, tab: old.tab || 'entries', importFiles: files }
  } catch {
    return null
  }
}

function saveLedgerDraft(laneMode: boolean, draft: LedgerDraftV2) {
  if (typeof window === 'undefined') return
  try {
    localStorage.setItem(ledgerDraftKey(laneMode), JSON.stringify(draft))
  } catch {
    /* quota / private mode */
  }
}

function ImportCustomerSearch({
  customerId,
  customerName,
  onPick,
}: {
  customerId?: number | null
  customerName?: string | null
  onPick: (next: { customer_id: number | null; customer_name: string | null; is_suspense: boolean }) => void
}) {
  const [q, setQ] = useState(customerId && customerName ? customerName : '')
  const [hits, setHits] = useState<ErpCustomer[]>([])
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (customerId && customerName) setQ(customerName)
    if (!customerId && !customerName) setQ('')
  }, [customerId, customerName])

  useEffect(() => {
    const term = q.trim()
    if (term.length < 1 || (customerId && term === String(customerName || '').trim())) {
      setHits([])
      return
    }
    const t = setTimeout(() => {
      void axios
        .get<{ customers: ErpCustomer[] }>('/api/reseller/erp/customers', {
          params: { q: term, limit: 12 },
        })
        .then((r) => setHits(r.data.customers || []))
        .catch(() => setHits([]))
    }, 180)
    return () => clearTimeout(t)
  }, [q, customerId, customerName])

  return (
    <div className="relative min-w-[11rem]">
      <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-[#1a1814]/40" />
      <input
        className={`${erpInputCls} min-h-[44px] py-1.5 pl-8 pr-2 text-xs`}
        placeholder="Search name, mobile, GST…"
        value={q}
        onChange={(e) => {
          const next = e.target.value
          setQ(next)
          setOpen(true)
          if (customerId && next.trim() !== String(customerName || '').trim()) {
            onPick({ customer_id: null, customer_name: null, is_suspense: true })
          }
          if (!next.trim()) {
            onPick({ customer_id: null, customer_name: null, is_suspense: true })
          }
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || !hits.length) return
          e.preventDefault()
          const c = hits[0]
          setQ(c.name)
          setHits([])
          setOpen(false)
          onPick({ customer_id: c.id, customer_name: c.name, is_suspense: false })
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => {
          window.setTimeout(() => setOpen(false), 180)
        }}
      />
      {open && hits.length > 0 ? (
        <ul className="absolute z-30 mt-1 max-h-48 w-full overflow-auto rounded-xl border border-[var(--color-slate-700,#e8e4df)] bg-white py-1 shadow-lg">
          <li>
            <button
              type="button"
              className="w-full px-3 py-2 text-left text-[11px] font-medium text-[#1a1814]/70 hover:bg-amber-50"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setQ('')
                setHits([])
                setOpen(false)
                onPick({ customer_id: null, customer_name: null, is_suspense: true })
              }}
            >
              Suspense / unassigned
            </button>
          </li>
          {hits.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                className="w-full px-3 py-2 text-left text-xs text-[#1a1814] hover:bg-emerald-50"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setQ(c.name)
                  setHits([])
                  setOpen(false)
                  onPick({ customer_id: c.id, customer_name: c.name, is_suspense: false })
                }}
              >
                <span className="font-semibold">{c.name}</span>
                <span className="mt-0.5 block text-[10px] text-[#1a1814]/60">
                  {[c.mobile, c.gstin].filter(Boolean).join(' · ')}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {!customerId ? (
        <p className="mt-0.5 text-[10px] font-medium text-amber-800">Suspense / unassigned</p>
      ) : (
        <p className="mt-0.5 text-[10px] font-medium text-emerald-800">{customerName}</p>
      )}
    </div>
  )
}

function ImportEntryTypeToggle({
  value,
  onChange,
}: {
  value: string
  onChange: (v: 'payment_in' | 'payment_out') => void
}) {
  const paid = value === 'payment_out'
  return (
    <div
      className="inline-flex min-h-[44px] w-[12.25rem] shrink-0 rounded-xl border border-[var(--color-slate-700,#e8e4df)] bg-white p-0.5"
      role="group"
      aria-label="Received or paid out"
    >
      <button
        type="button"
        className={`min-h-[40px] flex-1 rounded-lg px-2 text-[11px] font-semibold leading-tight ${
          paid
            ? 'bg-transparent text-[#1a1814]'
            : 'bg-emerald-700 text-white'
        }`}
        onClick={() => onChange('payment_in')}
      >
        Received
      </button>
      <button
        type="button"
        className={`min-h-[40px] flex-1 rounded-lg px-2 text-[11px] font-semibold leading-tight ${
          paid ? 'bg-rose-700 text-white' : 'bg-transparent text-[#1a1814]'
        }`}
        onClick={() => onChange('payment_out')}
      >
        Paid out
      </button>
    </div>
  )
}

const ENTRY_LABELS: Record<string, string> = {
  payment_in: 'Payment',
  payment_out: 'Payment',
  suspense_in: 'Suspense',
  bill_advance: 'Bill advance',
  adjustment: 'Adjustment',
  purchase: 'Purchase (PV)',
  expense: 'Expense',
  salary: 'Salary / staff',
  opening: 'Opening balance',
  opening_balance: 'Opening balance',
}

function todayIso() {
  return erpTodayIso()
}

function ledgerDefaultFromIso() {
  return erpIndianFinancialYearStartIso()
}

function fineGmFromGrossPct(gross: string, pct: string): string {
  const g = Number(String(gross).replace(/[,gG\s]/g, ''))
  const p = Number(String(pct).replace(/[,%\s]/g, ''))
  if (!(Number.isFinite(g) && g > 0 && Number.isFinite(p) && p > 0)) return ''
  return (Math.round(g * (p / 100) * 1000) / 1000).toFixed(3)
}

function rupeesToGrams(amount: string, rate: string): string {
  const a = Number(String(amount).replace(/[,₹\s]/g, ''))
  const r = Number(String(rate).replace(/[,₹\s]/g, ''))
  if (!(Number.isFinite(a) && a > 0 && Number.isFinite(r) && r > 0)) return ''
  return (Math.round((a / r) * 1000) / 1000).toFixed(3)
}

type MetalPurityPool = {
  jewellery_metal: string
  metal_pct: number
  remaining_gross_gm: number
}

function formatMetalPurityPoolLabel(p: MetalPurityPool) {
  return `${p.metal_pct}% · ${Number(p.remaining_gross_gm).toFixed(3)} g gross available`
}

function poolPctKey(p: MetalPurityPool) {
  return `${p.jewellery_metal}:${p.metal_pct}`
}

function emptyPaymentForm(metalLedger = false) {
  return {
    entry_date: todayIso(),
    entry_type: 'payment_in' as string,
    amount_inr: '',
    customer_id: '',
    payment_mode: (metalLedger ? 'metal' : 'neft') as string,
    reference_no: '',
    bank_name: '',
    counterparty_name: '',
    narration: '',
    is_suspense: false,
    currency: (metalLedger ? 'metal' : 'inr') as 'inr' | 'metal',
    jewellery_metal: 'silver' as 'silver' | 'gold',
    metal_kind: 'received' as
      | 'received'
      | 'fixed_asset_receive'
      | 'issued'
      | 'fixed_asset_issue'
      | 'apply'
      | 'mc_adjust'
      | 'to_cash'
      | 'opening_credit'
      | 'opening_debit',
    metal_gm: '',
    metal_rate: '',
    metal_value_offset_inr: false,
    gross_wt_gm: '',
    metal_pct: '',
    convert_inr_to_metal: false,
    opening_side: 'credit' as 'credit' | 'debit',
    ledger_category: '',
    source_metal_entry_id: '',
    issue_pool_pct: '',
    metal_issue_narration: '',
    style_code: '',
    sku: '',
  }
}

function emptyInlineDraft() {
  return {
    entry_date: todayIso(),
    entry_type: 'payment_in',
    amount_inr: '',
    customer_id: '',
    payment_mode: 'neft',
    reference_no: '',
    bank_name: '',
    counterparty_name: '',
    narration: '',
    is_suspense: false,
    employee_id: '',
    metal_gm: '',
  }
}

function emptyPvForm(metalLedger = false) {
  return {
    entry_date: todayIso(),
    vendor_name: '',
    vendor_bill_ref: '',
    amount_inr: '',
    gross_wt_gm: '',
    metal_pct: '',
    weight_gm: '',
    metal_type: 'SILVER',
    pv_category: '',
    style_code: '',
    sku: '',
    payment_mode: metalLedger ? 'metal' : 'neft',
    narration: '',
    customer_id: '',
    receipt_no: '',
    purchased_as_job_work: false,
  }
}

type PvExtraLine = {
  id: string
  sku: string
  weight_gm: string
  gross_wt_gm: string
  metal_pct: string
}

function newPvExtraLine(): PvExtraLine {
  return {
    id:
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `pv-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    sku: '',
    weight_gm: '',
    gross_wt_gm: '',
    metal_pct: '',
  }
}

type PaymentMetalExtraLine = {
  id: string
  gross_wt_gm: string
  metal_pct: string
  metal_gm: string
  sku: string
}

function newPaymentMetalExtraLine(): PaymentMetalExtraLine {
  return {
    id:
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `pay-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    gross_wt_gm: '',
    metal_pct: '',
    metal_gm: '',
    sku: '',
  }
}

function paymentLineFineGm(gross_wt_gm: string, metal_pct: string, metal_gm: string): number {
  const fromGross = fineGmFromGrossPct(gross_wt_gm, metal_pct)
  if (fromGross) return Number(fromGross)
  return Number(String(metal_gm).replace(/[,gG\s]/g, ''))
}

function pvLineFineGm(weight_gm: string, gross_wt_gm: string, metal_pct: string): number {
  const fromGross = fineGmFromGrossPct(gross_wt_gm, metal_pct)
  if (fromGross) return Number(fromGross)
  return Number(String(weight_gm).replace(/[,₹\s]/g, ''))
}

/** Fine / pure gold (g) — when net wt is entered, apply touch %; gross×% path already yields fine wt. */
function pvLinePureGm(weight_gm: string, gross_wt_gm: string, metal_pct: string): number {
  const wt = pvLineFineGm(weight_gm, gross_wt_gm, metal_pct)
  if (!(Number.isFinite(wt) && wt > 0)) return 0
  if (fineGmFromGrossPct(gross_wt_gm, metal_pct)) return wt
  const p = Number(String(metal_pct).replace(/[,%\s]/g, ''))
  if (!(Number.isFinite(p) && p > 0)) return 0
  return Math.round(wt * (p / 100) * 1000) / 1000
}

function roundPvGm3(n: number): number {
  return Math.round(n * 1000) / 1000
}

type DesignMasterStyle = {
  style_code: string
  style_name?: string | null
  metal_type?: string | null
  skus: {
    sku: string
    product_name?: string | null
    metal_type?: string | null
    purity?: number | null
  }[]
}

function normDesignKey(v: string): string {
  return String(v || '')
    .trim()
    .toUpperCase()
}

function metalMatchesPv(raw: string | null | undefined, pvMetal: string): boolean {
  const m = String(raw || '').toLowerCase()
  const want = String(pvMetal || '').toLowerCase()
  if (!m) return true
  if (want.startsWith('gold')) return m.includes('gold')
  if (want.startsWith('silver')) return m.includes('silver')
  return true
}

function stylesForPvMetal(tree: DesignMasterStyle[], pvMetal: string): DesignMasterStyle[] {
  return tree.filter((s) => {
    const styleOk = metalMatchesPv(s.metal_type, pvMetal) && !!String(s.metal_type || '').trim()
    if (styleOk) return true
    // Prefer styles whose SKUs match the selected metal (keeps gold vs silver separate).
    const skus = s.skus || []
    if (!skus.length) return metalMatchesPv(s.metal_type, pvMetal)
    return skus.some((sk) => metalMatchesPv(sk.metal_type || s.metal_type, pvMetal))
  })
}

function emptyExpenseForm() {
  return {
    entry_date: todayIso(),
    entry_type: 'expense' as 'expense' | 'salary' | 'payment_out',
    amount_inr: '',
    counterparty_name: '',
    employee_id: '',
    payment_mode: 'cash',
    narration: '',
  }
}

export function ErpLedgerWorkspace({ laneMode = false }: { laneMode?: boolean }) {
  const { enabled: metalLedgerShop } = useJewelleryLedgerMetalEnabled()
  const auth = useAuth()
  const shopName = useMemo(() => {
    const name = auth.user && (auth.user as WholesaleUserFields).business_name
    return typeof name === 'string' && name.trim() ? name.trim() : 'Shop'
  }, [auth.user])
  const daybookMetalView = laneMode || metalLedgerShop
  const { canDeleteRecords, canEditLedgerDate } = useErpOperator()
  const dateLocked = metalLedgerShop && !canEditLedgerDate
  const dateLockTitle = dateLocked
    ? 'Employees cannot change the date. Ask an ERP admin.'
    : undefined
  const [tab, setTab] = useState<LedgerTab>('entries')
  const [draftReady, setDraftReady] = useState(false)
  const [entries, setEntries] = useState<ErpLedgerEntry[]>([])
  const [customers, setCustomers] = useState<ErpCustomer[]>([])
  const [summary, setSummary] = useState<LedgerSummary | null>(null)
  const [from, setFrom] = useState(ledgerDefaultFromIso())
  const [to, setTo] = useState(todayIso())
  const [dayBookDate, setDayBookDate] = useState(todayIso())
  const [dayBookUnassignedOnly, setDayBookUnassignedOnly] = useState(false)
  const [dayBook, setDayBook] = useState<DaybookData | null>(null)
  const [customerFilter, setCustomerFilter] = useState('')
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const [accountResetToken, setAccountResetToken] = useState(0)
  const [focusCustomerId, setFocusCustomerId] = useState<number | null>(null)
  const [form, setForm] = useState(emptyPaymentForm)
  const [metalPools, setMetalPools] = useState<MetalPurityPool[]>([])
  const [metalPoolsLoading, setMetalPoolsLoading] = useState(false)
  const [issueMaxGrossG, setIssueMaxGrossG] = useState(0)
  const [metalIssueNarrationRequired, setMetalIssueNarrationRequired] = useState(false)
  const [metalIssueNarrationOptions, setMetalIssueNarrationOptions] = useState<string[]>([])

  const [resolveCustomerId, setResolveCustomerId] = useState<Record<number, string>>({})
  const [importFiles, setImportFiles] = useState<ImportDraftFile[]>([])
  const [lastBatchId, setLastBatchId] = useState<number | null>(null)
  const [importBatches, setImportBatches] = useState<
    { id: number; file_name: string; row_count: number; live_count: number; created_at: string }[]
  >([])
  const [purchaseVouchers, setPurchaseVouchers] = useState<
    {
      id: number
      pv_number: string
      vendor_name?: string | null
      weight_kg: number
      pending_weight_kg: number
      status: string
      entry_date: string
      metal_type?: string | null
      pv_category?: string | null
      customer_id?: number | null
      customer_name?: string | null
      customer_mobile?: string | null
      customer_gstin?: string | null
      customer_address?: string | null
      style_code?: string | null
      sku?: string | null
      pv_lines?: { sku: string; style_code?: string | null; weight_gm: number; metal_pct?: number | null }[]
      purchased_as_job_work?: boolean
    }[]
  >([])
  const [designTree, setDesignTree] = useState<DesignMasterStyle[]>([])
  const [ledgerCategories, setLedgerCategories] = useState<LedgerCategoryRow[]>([])
  const [editingId, setEditingId] = useState<number | null>(null)
  const [editDraft, setEditDraft] = useState<Partial<ErpLedgerEntry>>({})
  const [addingInline, setAddingInline] = useState(false)
  const [inlineDraft, setInlineDraft] = useState(emptyInlineDraft)
  const [employees, setEmployees] = useState<{ id: number; name: string; mobile?: string | null }[]>([])
  const [pvForm, setPvForm] = useState(() => emptyPvForm(false))
  const [pvExtraLines, setPvExtraLines] = useState<PvExtraLine[]>([])
  const [payExtraLines, setPayExtraLines] = useState<PaymentMetalExtraLine[]>([])
  const [payNonMetalLines, setPayNonMetalLines] = useState<
    { id: string; name: string; grams: string }[]
  >([])
  const [nonMetalNames, setNonMetalNames] = useState<string[]>([])
  const [expenseForm, setExpenseForm] = useState(emptyExpenseForm)
  const [shopOpeningInr, setShopOpeningInr] = useState('')
  const [shopOpeningGm, setShopOpeningGm] = useState('')
  const [shopOpeningSide, setShopOpeningSide] = useState<'hold' | 'owe'>('hold')
  const [newEmployeeName, setNewEmployeeName] = useState('')
  const [payCustomerQ, setPayCustomerQ] = useState('')
  const [payCustomerResults, setPayCustomerResults] = useState<ErpCustomer[]>([])
  const [payCustomerPickIdx, setPayCustomerPickIdx] = useState(-1)
  const [payCustomerLabel, setPayCustomerLabel] = useState('')
  const [payBalances, setPayBalances] = useState<{
    balance_due_inr: number
    metal_balance_gm: number
    gold_metal_balance_gm?: number
    has_gold_metal?: boolean
  } | null>(null)
  const [pvCustomerQ, setPvCustomerQ] = useState('')
  const [pvVendorGstin, setPvVendorGstin] = useState('')
  const [shopGstin, setShopGstin] = useState('')
  const [pvCustomerResults, setPvCustomerResults] = useState<ErpCustomer[]>([])
  const [pvCustomerPickIdx, setPvCustomerPickIdx] = useState(-1)
  const [pvCustomerLabel, setPvCustomerLabel] = useState('')
  const pvSkuLineCategory =
    metalLedgerShop &&
    pvCategoryUsesSkuLines(pvForm.pv_category) &&
    pvForm.metal_type !== 'GENERAL' &&
    pvForm.metal_type !== 'OTHER'
  const pvStylesForMetal = useMemo(
    () => stylesForPvMetal(designTree, pvForm.metal_type),
    [designTree, pvForm.metal_type],
  )
  const pvStyleOptions = useMemo(() => {
    return [...new Set(pvStylesForMetal.map((s) => s.style_code).filter(Boolean))]
  }, [pvStylesForMetal])
  const pvSkuOptions = useMemo(() => {
    const styles = pvStylesForMetal.filter(
      (s) => normDesignKey(s.style_code) === normDesignKey(pvForm.style_code),
    )
    const out: string[] = []
    for (const style of styles) {
      for (const sk of style.skus || []) {
        const metalRaw = sk.metal_type || style.metal_type
        if (!metalRaw || !metalMatchesPv(metalRaw, pvForm.metal_type)) continue
        if (sk.sku) out.push(sk.sku)
      }
    }
    return [...new Set(out)]
  }, [pvStylesForMetal, pvForm.style_code])
  const pvAllSkuOptions = useMemo(() => {
    const out: string[] = []
    for (const s of pvStylesForMetal) {
      for (const sk of s.skus || []) {
        const metalRaw = sk.metal_type || s.metal_type
        if (!metalRaw || !metalMatchesPv(metalRaw, pvForm.metal_type)) continue
        if (sk.sku) out.push(sk.sku)
      }
    }
    return [...new Set(out)]
  }, [pvStylesForMetal])
  const pvPurityOptionsForSku = useCallback(
    (skuRaw: string) => {
      if (!String(pvForm.metal_type || '').toUpperCase().startsWith('GOLD')) return [] as string[]
      const sku = normDesignKey(skuRaw)
      if (!sku) return []
      const set = new Set<string>()
      for (const s of pvStylesForMetal) {
        for (const sk of s.skus || []) {
          if (normDesignKey(sk.sku) !== sku) continue
          if (sk.purity != null && Number.isFinite(Number(sk.purity))) set.add(String(sk.purity))
        }
      }
      return [...set].sort((a, b) => Number(b) - Number(a))
    },
    [pvStylesForMetal, pvForm.metal_type],
  )
  const pvPurityOptions = useMemo(
    () => pvPurityOptionsForSku(pvForm.sku),
    [pvPurityOptionsForSku, pvForm.sku],
  )
  const payItemCategory =
    metalLedgerShop && String(form.ledger_category || '').toLowerCase() === 'item'
  const payStylesForMetal = useMemo(
    () => stylesForPvMetal(designTree, form.jewellery_metal),
    [designTree, form.jewellery_metal],
  )
  const paySkuOptions = useMemo(() => {
    const out: string[] = []
    for (const s of payStylesForMetal) {
      for (const sk of s.skus || []) {
        const metalRaw = sk.metal_type || s.metal_type
        if (!metalRaw || !metalMatchesPv(metalRaw, form.jewellery_metal)) continue
        if (sk.sku) out.push(sk.sku)
      }
    }
    return [...new Set(out)]
  }, [payStylesForMetal, form.jewellery_metal])
  const payPurityOptions = useMemo(() => {
    if (form.jewellery_metal !== 'gold') return [] as string[]
    const sku = normDesignKey(form.sku)
    if (!sku) return []
    const set = new Set<string>()
    for (const s of payStylesForMetal) {
      for (const sk of s.skus || []) {
        if (normDesignKey(sk.sku) !== sku) continue
        if (sk.purity != null && Number.isFinite(Number(sk.purity))) set.add(String(sk.purity))
      }
    }
    return [...set].sort((a, b) => Number(b) - Number(a))
  }, [payStylesForMetal, form.jewellery_metal, form.sku])
  const pvDraftTotals = useMemo(() => {
    const generalPurchase =
      pvForm.metal_type === 'GENERAL' || pvForm.metal_type === 'OTHER'
    if (generalPurchase) {
      return {
        lineCount: 0,
        totalGrossGm: 0,
        totalNetGm: 0,
        totalPureGm: null as number | null,
        show: false,
      }
    }
    const isGold = String(pvForm.metal_type || '').toUpperCase().startsWith('GOLD')
    const lines: { gross: number; net: number; pure: number }[] = []
    const pushLine = (weight_gm: string, gross_wt_gm: string, metal_pct: string, include: boolean) => {
      if (!include) return
      const net = pvLineFineGm(weight_gm, gross_wt_gm, metal_pct)
      if (!(Number.isFinite(net) && net > 0)) return
      const grossRaw = Number(String(gross_wt_gm).replace(/[,₹\s]/g, ''))
      const gross =
        Number.isFinite(grossRaw) && grossRaw > 0 ? grossRaw : net
      const pure = isGold ? pvLinePureGm(weight_gm, gross_wt_gm, metal_pct) : net
      lines.push({ gross, net, pure })
    }
    if (pvSkuLineCategory) {
      pushLine(pvForm.weight_gm, pvForm.gross_wt_gm, pvForm.metal_pct, !!pvForm.sku.trim())
      for (const l of pvExtraLines) {
        pushLine(l.weight_gm, l.gross_wt_gm, l.metal_pct, !!l.sku.trim())
      }
    } else {
      pushLine(pvForm.weight_gm, pvForm.gross_wt_gm, pvForm.metal_pct, true)
    }
    const totalGrossGm = roundPvGm3(lines.reduce((s, l) => s + l.gross, 0))
    const totalNetGm = roundPvGm3(lines.reduce((s, l) => s + l.net, 0))
    const pureSum = roundPvGm3(lines.reduce((s, l) => s + l.pure, 0))
    const totalPureGm = isGold && pureSum > 0 ? pureSum : null
    return {
      lineCount: lines.length,
      totalGrossGm,
      totalNetGm,
      totalPureGm,
      show: lines.length > 0,
    }
  }, [pvForm, pvExtraLines, pvSkuLineCategory])
  const payMetalDraftTotals = useMemo(() => {
    if (form.currency !== 'metal') {
      return { lineCount: 0, totalGrossGm: 0, totalNetGm: 0, totalPureGm: null as number | null, show: false }
    }
    const allowExtra =
      form.metal_kind === 'received' || form.metal_kind === 'fixed_asset_receive'
    const lines: { gross: number; net: number }[] = []
    const push = (gross_wt_gm: string, metal_pct: string, metal_gm: string) => {
      const net = paymentLineFineGm(gross_wt_gm, metal_pct, metal_gm)
      if (!(Number.isFinite(net) && net > 0)) return
      const g = Number(String(gross_wt_gm).replace(/[,gG\s]/g, ''))
      lines.push({
        gross: Number.isFinite(g) && g > 0 ? g : net,
        net,
      })
    }
    push(form.gross_wt_gm, form.metal_pct, form.metal_gm)
    if (allowExtra) {
      for (const l of payExtraLines) push(l.gross_wt_gm, l.metal_pct, l.metal_gm)
    }
    const totalGrossGm = roundPvGm3(lines.reduce((s, l) => s + l.gross, 0))
    const totalNetGm = roundPvGm3(lines.reduce((s, l) => s + l.net, 0))
    return {
      lineCount: lines.length,
      totalGrossGm,
      totalNetGm,
      totalPureGm: totalNetGm > 0 ? totalNetGm : null,
      show: lines.length > 0,
    }
  }, [
    form.currency,
    form.metal_kind,
    form.gross_wt_gm,
    form.metal_pct,
    form.metal_gm,
    payExtraLines,
  ])
  const categoryOptions = useMemo(
    () =>
      ledgerCategories.length
        ? ledgerCategories.map((c) => ({ value: c.slug, label: c.label }))
        : [...PV_CATEGORY_OPTIONS],
    [ledgerCategories],
  )
  useEffect(() => {
    const d = loadLedgerDraft(laneMode)
    if (d) {
      const allowed: LedgerTab[] = [
        'entries',
        'customer',
        'add',
        'import',
        'suspense',
        'report',
        'daybook',
        'purchase',
        'expense',
      ]
      if (allowed.includes(d.tab)) setTab(d.tab)
      if (Array.isArray(d.importFiles) && d.importFiles.length) {
        setImportFiles(
          d.importFiles.map((f) => ({
            ...f,
            id: f.id || newImportFileId(),
            rows: normalizeImportRows(f.rows || []),
          })),
        )
      }
    }
    setDraftReady(true)
  }, [laneMode])

  useEffect(() => {
    if (!metalLedgerShop) return
    const today = todayIso()
    setForm((f) => {
      const unused = !f.amount_inr && !f.metal_gm && !f.customer_id
      if (!unused && f.currency === 'metal') return f
      return {
        ...f,
        currency: unused ? 'metal' : f.currency,
        payment_mode: unused || f.payment_mode === 'neft' ? 'metal' : f.payment_mode,
        entry_date: dateLocked ? today : f.entry_date,
      }
    })
    setPvForm((f) => ({
      ...f,
      payment_mode: f.payment_mode === 'neft' || !f.payment_mode ? 'metal' : f.payment_mode,
      entry_date: dateLocked ? today : f.entry_date,
    }))
    setExpenseForm((f) => ({
      ...f,
      entry_date: dateLocked ? today : f.entry_date,
    }))
    setInlineDraft((f) => ({
      ...f,
      entry_date: dateLocked ? today : f.entry_date,
    }))
  }, [metalLedgerShop, dateLocked])

  useEffect(() => {
    if (!draftReady) return
    saveLedgerDraft(laneMode, {
      v: 2,
      tab,
      importFiles,
    })
  }, [draftReady, laneMode, tab, importFiles])

  useEffect(() => {
    const t = setTimeout(() => {
      if (!payCustomerQ.trim()) {
        setPayCustomerResults([])
        return
      }
      if (form.customer_id && payCustomerLabel) {
        const selectedName = payCustomerLabel.split(' · ')[0]?.trim().toLowerCase()
        if (selectedName && payCustomerQ.trim().toLowerCase() === selectedName) {
          setPayCustomerResults([])
          return
        }
      }
      void axios
        .get<{ customers: ErpCustomer[] }>('/api/reseller/erp/customers', {
          params: { q: payCustomerQ.trim(), ...(laneMode ? { lane_books: '1' } : {}) },
        })
        .then((r) => setPayCustomerResults(r.data.customers || []))
        .catch(() => setPayCustomerResults([]))
    }, 200)
    return () => clearTimeout(t)
  }, [payCustomerQ, laneMode, form.customer_id, payCustomerLabel])

  useEffect(() => {
    if (!form.customer_id) {
      setPayBalances(null)
      return
    }
    const path = laneMode
      ? '/api/reseller/erp/shadow/customer-account'
      : '/api/reseller/erp/ledger/customer-account'
    const ac = new AbortController()
    void axios
      .get<{
        summary: {
          balance_due_inr: number
          metal_balance_gm?: number
          gold_metal_balance_gm?: number
          has_gold_metal?: boolean
        }
      }>(path, {
        params: { customer_id: form.customer_id },
        signal: ac.signal,
      })
      .then((r) => {
        setPayBalances({
          balance_due_inr: r.data.summary.balance_due_inr || 0,
          metal_balance_gm: r.data.summary.metal_balance_gm || 0,
          gold_metal_balance_gm: r.data.summary.gold_metal_balance_gm || 0,
          has_gold_metal: !!r.data.summary.has_gold_metal,
        })
      })
      .catch(() => setPayBalances(null))
    return () => ac.abort()
  }, [form.customer_id, laneMode])

  useEffect(() => {
    const t = setTimeout(() => {
      if (!pvCustomerQ.trim()) {
        setPvCustomerResults([])
        return
      }
      void axios
        .get<{ customers: ErpCustomer[] }>('/api/reseller/erp/customers', { params: { q: pvCustomerQ.trim() } })
        .then((r) => setPvCustomerResults(r.data.customers || []))
        .catch(() => setPvCustomerResults([]))
    }, 200)
    return () => clearTimeout(t)
  }, [pvCustomerQ])

  useEffect(() => {
    axios
      .get<{ settings?: { gst?: { gstin?: string } } }>('/api/reseller/erp/settings')
      .then((r) => {
        const g = r.data?.settings?.gst?.gstin
        if (g) setShopGstin(String(g).trim().toUpperCase())
      })
      .catch(() => {})
  }, [])

  const pvJobWorkGstPreview = useMemo(() => {
    if (!pvForm.purchased_as_job_work) return null
    const total = Number(String(pvForm.amount_inr).replace(/[,₹\s]/g, ''))
    if (!Number.isFinite(total) || total <= 0) return null
    return computeInclusiveGstFromTotal(total, {
      sellerGstin: shopGstin,
      buyerGstin: pvVendorGstin,
      gstRatePct: JOB_WORK_GST_PCT,
    })
  }, [pvForm.purchased_as_job_work, pvForm.amount_inr, shopGstin, pvVendorGstin])

  const loadCustomers = useCallback(async () => {
    const res = await axios.get<{ customers: ErpCustomer[] }>('/api/reseller/erp/customers')
    setCustomers(res.data.customers || [])
  }, [])

  const loadDaybook = useCallback(async () => {
    const params: Record<string, string> = { date: dayBookDate }
    if (dayBookUnassignedOnly) params.unassigned_only = '1'
    if (laneMode) params.lane_view = '1'
    const path = laneMode ? '/api/reseller/erp/shadow/daybook' : '/api/reseller/erp/ledger/daybook'
    const res = await axios.get<DaybookData>(path, { params })
    setDayBook(res.data)
  }, [dayBookDate, dayBookUnassignedOnly, laneMode])

  const loadEntries = useCallback(async () => {
    const params: Record<string, string> = {}
    if (from) params.from = from
    if (to) params.to = to
    if (customerFilter) params.customer_id = customerFilter
    if (q.trim()) params.q = q.trim()
    if (tab === 'suspense') params.suspense_only = '1'
    if (laneMode) params.lane_view = '1'
    if (lastBatchId && tab === 'import') params.import_batch_id = String(lastBatchId)
    const res = await axios.get<{ entries: ErpLedgerEntry[] }>('/api/reseller/erp/ledger/entries', {
      params,
    })
    setEntries(res.data.entries || [])
  }, [from, to, customerFilter, q, tab, laneMode, lastBatchId])

  const exportPaymentEntriesCsv = useCallback(async () => {
    setBusy(true)
    try {
      const params: Record<string, string> = { include_summary: '1' }
      if (from) params.from = from
      if (to) params.to = to
      if (customerFilter) params.customer_id = customerFilter
      if (q.trim()) params.q = q.trim()
      if (tab === 'suspense') params.suspense_only = '1'
      if (laneMode) params.lane_view = '1'
      if (metalLedgerShop) params.metal_columns = '1'
      const res = await axios.get('/api/reseller/erp/ledger/entries/export', {
        params,
        responseType: 'blob',
      })
      const url = URL.createObjectURL(res.data)
      const a = document.createElement('a')
      a.href = url
      a.download = `payment-entries-${from || 'all'}-${to || 'all'}.csv`
      a.click()
      URL.revokeObjectURL(url)
      appAlert('Excel (CSV) downloaded.', 'success')
    } catch (e) {
      appAlert(erpErr(e), 'error')
    } finally {
      setBusy(false)
    }
  }, [from, to, customerFilter, q, tab, laneMode, metalLedgerShop])

  const previewPaymentEntries = useCallback(async () => {
    setBusy(true)
    try {
      await previewPaymentEntriesPdf(entries, {
        shopName,
        fromDate: from || undefined,
        toDate: to || undefined,
        received_inr: summary?.received_inr,
        paid_out_inr: summary?.paid_out_inr,
        metalColumns: metalLedgerShop,
      })
    } catch (e) {
      appAlert(erpErr(e), 'error')
    } finally {
      setBusy(false)
    }
  }, [entries, shopName, from, to, summary, metalLedgerShop])

  const loadSummary = useCallback(async () => {
    const params: Record<string, string> = {}
    if (from) params.from = from
    if (to) params.to = to
    if (laneMode) params.lane_view = '1'
    const res = await axios.get<LedgerSummary>('/api/reseller/erp/ledger/summary', { params })
    setSummary(res.data)
  }, [from, to, laneMode])

  const reload = useCallback(async () => {
    setBusy(true)
    try {
      if (tab === 'daybook') {
        await loadDaybook()
      } else {
        await Promise.all([loadEntries(), loadSummary()])
      }
    } finally {
      setBusy(false)
    }
  }, [tab, loadDaybook, loadEntries, loadSummary])

  useEffect(() => {
    void axios
      .get<{ enabled: boolean; options: { label: string }[] }>('/api/reseller/erp/metal-issue-narrations')
      .then((res) => {
        setMetalIssueNarrationRequired(res.data.enabled === true)
        setMetalIssueNarrationOptions((res.data.options || []).map((o) => o.label))
      })
      .catch(() => {
        setMetalIssueNarrationRequired(false)
        setMetalIssueNarrationOptions([])
      })
  }, [])

  const refreshWorkspace = useCallback(async () => {
    try {
      localStorage.removeItem(ledgerDraftKey(laneMode))
      localStorage.removeItem(laneMode ? 'kc-erp-ledger-draft-v1-lane' : 'kc-erp-ledger-draft-v1')
    } catch {
      /* ignore */
    }
    setTab('entries')
    setImportFiles([])
    setLastBatchId(null)
    setForm(emptyPaymentForm(metalLedgerShop))
    setPayExtraLines([])
    setInlineDraft(emptyInlineDraft())
    setPvForm(emptyPvForm(metalLedgerShop))
    setExpenseForm(emptyExpenseForm())
    setEditingId(null)
    setEditDraft({})
    setAddingInline(false)
    setResolveCustomerId({})
    setPayCustomerQ('')
    setPayCustomerResults([])
    setPayCustomerPickIdx(-1)
    setPayCustomerLabel('')
    setPvCustomerQ('')
    setPvCustomerResults([])
    setPvCustomerPickIdx(-1)
    setPvCustomerLabel('')
    setPvVendorGstin('')
    setNewEmployeeName('')
    setCustomerFilter('')
    setQ('')
    setAccountResetToken((n) => n + 1)
    await reload()
  }, [laneMode, reload, metalLedgerShop])

  useEffect(() => {
    void loadCustomers().catch(() => setCustomers([]))
    void axios
      .get<{ employees: { id: number; name: string; mobile?: string | null }[] }>(
        '/api/reseller/erp/employees',
      )
      .then((r) => setEmployees(r.data.employees || []))
      .catch(() => setEmployees([]))
    void axios
      .get<{ batches: typeof importBatches }>('/api/reseller/erp/ledger/import-batches')
      .then((r) => setImportBatches(r.data.batches || []))
      .catch(() => setImportBatches([]))
    void axios
      .get<{ purchase_vouchers: typeof purchaseVouchers }>('/api/reseller/erp/purchase-vouchers')
      .then((r) => setPurchaseVouchers(r.data.purchase_vouchers || []))
      .catch(() => setPurchaseVouchers([]))
    void axios
      .get<{ tree: DesignMasterStyle[] }>('/api/reseller/erp/design-master/tree')
      .then((r) => setDesignTree(r.data.tree || []))
      .catch(() => setDesignTree([]))
    axios
      .get<{ kinds: { name: string }[] }>('/api/reseller/erp/non-metal')
      .then((r) => setNonMetalNames((r.data.kinds || []).map((k) => k.name)))
      .catch(() => setNonMetalNames([]))
    void axios
      .get<{ categories: LedgerCategoryRow[] }>('/api/reseller/erp/ledger/categories')
      .then((r) => setLedgerCategories(r.data.categories || []))
      .catch(() => setLedgerCategories([]))
  }, [loadCustomers])

  useEffect(() => {
    void reload().catch(() => {
      if (tab === 'daybook') setDayBook(null)
      else setEntries([])
    })
  }, [reload, tab])

  const netReceived = useMemo(() => {
    if (!summary) return 0
    return (summary.received_inr || 0) - (summary.paid_out_inr || 0)
  }, [summary])

  const metalPctLocked = useMemo(
    () =>
      form.currency === 'metal' &&
      form.metal_kind === 'issued' &&
      !!form.issue_pool_pct &&
      !canEditLedgerDate,
    [form.currency, form.metal_kind, form.issue_pool_pct, canEditLedgerDate],
  )

  useEffect(() => {
    if (form.currency !== 'metal' || form.metal_kind !== 'issued') {
      setMetalPools([])
      setIssueMaxGrossG(0)
      return
    }
    let cancelled = false
    setMetalPoolsLoading(true)
    void axios
      .get<{ pools: MetalPurityPool[] }>('/api/reseller/erp/ledger/metal-purity-pools', {
        params: {
          jewellery_metal: form.jewellery_metal,
          ledger_scope: laneMode ? 'lane' : 'official',
        },
      })
      .then((res) => {
        if (!cancelled) setMetalPools(res.data.pools || [])
      })
      .catch(() => {
        if (!cancelled) setMetalPools([])
      })
      .finally(() => {
        if (!cancelled) setMetalPoolsLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [form.currency, form.metal_kind, form.jewellery_metal, laneMode])

  useEffect(() => {
    if (!form.issue_pool_pct || form.metal_kind !== 'issued') return
    const stillThere = metalPools.some((p) => poolPctKey(p) === form.issue_pool_pct)
    if (!stillThere && !metalPoolsLoading) {
      setForm((f) => ({
        ...f,
        issue_pool_pct: '',
        gross_wt_gm: '',
        metal_pct: '',
        metal_gm: '',
      }))
      setIssueMaxGrossG(0)
    }
  }, [metalPools, metalPoolsLoading, form.issue_pool_pct, form.metal_kind])

  const saveEntry = async () => {
    const amount = Number(String(form.amount_inr).replace(/[,₹\s]/g, ''))
    const rate = Number(String(form.metal_rate).replace(/[,₹\s]/g, ''))
    const convertInrToGm = form.currency === 'inr' && form.convert_inr_to_metal && metalLedgerShop
    let metalGm = Number(String(form.metal_gm).replace(/[,gG\s]/g, ''))
    let isMetal = form.currency === 'metal' || form.payment_mode === 'metal' || convertInrToGm
    let saveAmount = amount
    let saveNarration = form.narration
    const multiMetalKinds = new Set(['received', 'fixed_asset_receive'])
    const canMultiMetal =
      isMetal && !convertInrToGm && multiMetalKinds.has(form.metal_kind)
    if (convertInrToGm) {
      if (!(Number.isFinite(amount) && amount > 0 && Number.isFinite(rate) && rate > 0)) {
        alert('Enter amount (₹) and metal rate (₹/g) to convert rupees to grams')
        return
      }
      metalGm = Math.round((amount / rate) * 1000) / 1000
      saveAmount = 0
      isMetal = true
      const bit = `Converted ₹${amount.toFixed(2)} @ ₹${rate}/g → ${metalGm.toFixed(3)} g`
      saveNarration = saveNarration.trim() ? `${saveNarration.trim()} · ${bit}` : bit
    }
    type MetalLineSave = { gross_wt_gm: string; metal_pct: string; metal_gm: number; sku: string }
    let metalLines: MetalLineSave[] | null = null
    if (canMultiMetal) {
      const rawLines = [
        {
          gross_wt_gm: form.gross_wt_gm,
          metal_pct: form.metal_pct,
          metal_gm: form.metal_gm,
          sku: form.sku,
        },
        ...payExtraLines,
      ]
      metalLines = rawLines
        .map((l) => ({
          gross_wt_gm: String(l.gross_wt_gm || '').trim(),
          metal_pct: String(l.metal_pct || '').trim(),
          metal_gm: paymentLineFineGm(l.gross_wt_gm, l.metal_pct, l.metal_gm),
          sku: String(l.sku || '').trim(),
        }))
        .filter((l) => Number.isFinite(l.metal_gm) && Math.abs(l.metal_gm) >= 0.0005)
      if (!metalLines.length) {
        alert('Enter metal weight on at least one line (gross × % or Weight g)')
        return
      }
      metalGm = metalLines[0].metal_gm
    } else if (isMetal && !convertInrToGm) {
      if (form.metal_kind === 'mc_adjust') {
        if (
          !(Number.isFinite(metalGm) && Math.abs(metalGm) >= 0.0005) &&
          !(Number.isFinite(amount) && amount > 0 && rate > 0)
        ) {
          alert('Enter MC amount (₹) and metal rate, or metal grams')
          return
        }
      } else if (form.metal_kind === 'to_cash') {
        if (!Number.isFinite(metalGm) || Math.abs(metalGm) < 0.0005 || !(rate > 0)) {
          alert('Enter leftover metal grams and the metal rate (₹/g)')
          return
        }
      } else if (form.metal_kind === 'issued') {
        const gross = Number(String(form.gross_wt_gm).replace(/[,gG\s]/g, ''))
        if (!(Number.isFinite(gross) && gross >= 0.0005)) {
          alert('Enter gross weight (g) to issue')
          return
        }
        const fromFine = fineGmFromGrossPct(String(gross), form.metal_pct)
        metalGm = fromFine != null ? Number(fromFine) : metalGm
        if (!Number.isFinite(metalGm) || Math.abs(metalGm) < 0.0005) {
          alert('Select purity % and enter gross weight')
          return
        }
        // Rate is optional when Ledger in metal is on — SIV can be weight-only.
        if (!metalLedgerShop) {
          const issueRate = Number(String(form.metal_rate).replace(/[,₹\s]/g, ''))
          if (!(Number.isFinite(issueRate) && issueRate > 0)) {
            alert('Enter metal rate (₹/g) for Metal Issue (SIV) bill')
            return
          }
        }
      } else if (!Number.isFinite(metalGm) || Math.abs(metalGm) < 0.0005) {
        alert('Enter metal weight in grams')
        return
      }
    } else if (!isMetal && form.entry_type === 'opening' && (!Number.isFinite(amount) || amount <= 0)) {
      alert('Enter the opening amount (₹)')
      return
    } else if (!isMetal && form.entry_type !== 'opening' && (!Number.isFinite(amount) || amount <= 0)) {
      alert('Enter a valid amount')
      return
    }
    if (
      (form.metal_kind === 'opening_credit' ||
        form.metal_kind === 'opening_debit' ||
        form.entry_type === 'opening') &&
      !form.customer_id
    ) {
      alert('Select a customer to set opening balance')
      return
    }
    const openingBalanceEntry =
      form.entry_type === 'opening' ||
      form.metal_kind === 'opening_credit' ||
      form.metal_kind === 'opening_debit'
    const needsCategory =
      metalLedgerShop &&
      !openingBalanceEntry &&
      (form.currency === 'metal' || convertInrToGm || form.payment_mode === 'metal')
    if (needsCategory && !form.ledger_category) {
      alert('Select a category')
      return
    }
    if (isMetal && form.metal_kind === 'issued' && metalIssueNarrationRequired) {
      if (!form.metal_issue_narration.trim()) {
        alert('Select a metal issue narration (Settings → Narrations).')
        return
      }
    }
    if (
      isMetal &&
      form.metal_kind === 'issued' &&
      metalLedgerShop &&
      !canEditLedgerDate &&
      metalPools.length > 0 &&
      !form.issue_pool_pct
    ) {
      alert('Select metal % from shop stock')
      return
    }
    if (isMetal && form.metal_kind === 'issued' && issueMaxGrossG > 0) {
      const g = Number(String(form.gross_wt_gm).replace(/[,gG\s]/g, ''))
      if (Number.isFinite(g) && g > issueMaxGrossG + 0.0005) {
        alert(`Cannot issue more than ${issueMaxGrossG.toFixed(3)} g gross for this purity`)
        return
      }
    }
    setBusy(true)
    try {
      const metalKind = isMetal ? (convertInrToGm ? 'received' : form.metal_kind) : undefined
      const convertSide =
        isMetal && form.metal_kind === 'to_cash'
          ? payBalances && payBalances.metal_balance_gm < 0
            ? 'shop_owes'
            : 'customer_owes'
          : undefined
      const entryType = form.is_suspense
        ? 'suspense_in'
        : convertInrToGm
          ? form.entry_type === 'payment_out'
            ? 'payment_out'
            : 'payment_in'
          : isMetal
            ? form.metal_kind === 'opening_credit' || form.metal_kind === 'opening_debit'
              ? 'opening'
              : form.metal_kind === 'issued'
                ? 'payment_out'
                : form.metal_kind === 'apply' ||
                    form.metal_kind === 'mc_adjust' ||
                    form.metal_kind === 'to_cash'
                  ? 'adjustment'
                  : 'payment_in'
            : form.entry_type
      const basePayload = {
        entry_date: form.entry_date,
        entry_type: entryType,
        metal_kind: metalKind,
        jewellery_metal: isMetal ? form.jewellery_metal : undefined,
        convert_side: convertSide,
        metal_rate_per_g:
          isMetal && form.metal_rate.trim()
            ? Number(String(form.metal_rate).replace(/[,₹\s]/g, ''))
            : undefined,
        virtual_metal_value_inr:
          isMetal &&
          !convertInrToGm &&
          form.metal_value_offset_inr &&
          (form.metal_kind === 'received' || form.metal_kind === 'apply'),
        customer_id: form.customer_id ? Number(form.customer_id) : null,
        payment_mode: isMetal ? 'metal' : form.payment_mode,
        bank_name: form.bank_name,
        counterparty_name: form.counterparty_name,
        is_suspense: form.is_suspense,
        ledger_scope: laneMode ? 'lane' : 'official',
        opening_side:
          form.entry_type === 'opening' ||
          form.metal_kind === 'opening_credit' ||
          form.metal_kind === 'opening_debit'
            ? form.metal_kind === 'opening_debit' || form.opening_side === 'debit'
              ? 'debit'
              : 'credit'
            : undefined,
        ledger_category: form.ledger_category || null,
      }
      const linesToSave: MetalLineSave[] =
        metalLines && metalLines.length
          ? metalLines
          : [
              {
                gross_wt_gm: form.gross_wt_gm,
                metal_pct: form.metal_pct,
                metal_gm: metalGm,
                sku: form.sku,
              },
            ]
      let lastSivNo: string | undefined
      for (let i = 0; i < linesToSave.length; i++) {
        const line = linesToSave[i]
        const skuNote =
          String(form.ledger_category || '').toLowerCase() === 'item' && line.sku
            ? `SKU ${line.sku}${line.metal_pct ? ` · purity ${line.metal_pct}%` : ''}`
            : ''
        const baseNote =
          i === 0
            ? saveNarration
            : saveNarration.trim()
              ? `${saveNarration.trim()} · line ${i + 1}`
              : `Line ${i + 1}`
        const lineNarration = [baseNote, skuNote].filter(Boolean).join(' · ')
        const saveRes = await axios.post<{
          success?: boolean
          metal_issue?: { bill_number?: string } | null
        }>('/api/reseller/erp/ledger/entries', {
          ...basePayload,
          amount_inr:
            i === 0 && Number.isFinite(saveAmount) && saveAmount > 0 ? saveAmount : 0,
          metal_gm: isMetal ? line.metal_gm : undefined,
          reference_no: i === 0 ? form.reference_no : '',
          narration: lineNarration,
          gross_wt_gm: isMetal && line.gross_wt_gm ? line.gross_wt_gm : undefined,
          metal_pct: isMetal && line.metal_pct ? line.metal_pct : undefined,
          ...(i === 0 &&
            form.metal_kind === 'issued' &&
            form.metal_issue_narration.trim() && {
              metal_issue_narration: form.metal_issue_narration.trim(),
            }),
        })
        if (saveRes.data?.metal_issue?.bill_number) {
          lastSivNo = saveRes.data.metal_issue.bill_number
        }
      }
      if (payNonMetalLines.some((l) => l.name && Number(l.grams) > 0)) {
        const direction = form.metal_kind === 'issued' || form.metal_kind === 'fixed_asset_issue' ? 'issued' : 'received'
        await axios.post('/api/reseller/erp/non-metal/move', {
          entry_date: form.entry_date,
          narration: form.narration,
          lines: payNonMetalLines
            .filter((l) => l.name && Number(l.grams) > 0)
            .map((l) => ({ name: l.name, grams: Number(l.grams), direction })),
        })
      }
      setForm(emptyPaymentForm(metalLedgerShop))
      setPayExtraLines([])
      setPayNonMetalLines([])
      setMetalPools([])
      setIssueMaxGrossG(0)
      setPayCustomerQ('')
      setPayCustomerLabel('')
      setPayCustomerResults([])
      setPayBalances(null)
      const lineCount = isMetal && metalLines ? metalLines.length : 1
      appAlert(
        isMetal
          ? lastSivNo
            ? `Metal issued · ${lastSivNo} created (see Metal Issue tab).`
            : lineCount > 1
              ? `${lineCount} metal entries recorded (separate MT refs).`
              : 'Metal entry recorded.'
          : 'Payment recorded.',
        'success',
      )
      setTab('entries')
      await reload()
    } catch (e) {
      alert(erpErr(e))
    } finally {
      setBusy(false)
    }
  }

  const onImportFile = async (file: File) => {
    setBusy(true)
    try {
      const parsed = await parseBankStatementFile(file)
      if (!parsed.rows.length) throw new Error('No transactions found — check bank format (IDFC / HDFC / generic).')

      const previewRes = await axios.post<{
        preview: ImportPreviewRow[]
        duplicate_count: number
        skipped: number
      }>('/api/reseller/erp/ledger/import/preview', {
        rows: parsed.rows,
        file_name: file.name,
        bank_name: parsed.bankName,
        mark_unmatched_suspense: true,
        ledger_scope: laneMode ? 'lane' : 'official',
      })

      const rows = (previewRes.data.preview || []).map((r) => ({
        ...r,
        import: !r.duplicate,
        entry_type: (r.entry_type === 'payment_out' ? 'payment_out' : 'payment_in') as 'payment_in' | 'payment_out',
      }))
      setImportFiles((prev) => [
        ...prev,
        {
          id: newImportFileId(),
          fileName: file.name,
          bankName: parsed.bankName,
          uploadedAt: new Date().toISOString(),
          rows,
          duplicateCount: previewRes.data.duplicate_count || 0,
        },
      ])
      appAlert(
        `Added ${rows.length} transaction(s) from ${file.name}` +
          (previewRes.data.duplicate_count
            ? ` · ${previewRes.data.duplicate_count} duplicate(s) flagged`
            : '') +
          (parsed.format === 'idfc' ? ' · IDFC format' : ''),
        'success',
      )
    } catch (e) {
      alert(erpErr(e))
    } finally {
      setBusy(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const discardImportFile = async (fileId: string, fileName: string) => {
    if (!(await appConfirm(`Remove "${fileName}" and its review rows? Nothing in this file will be imported.`))) return
    setImportFiles((prev) => prev.filter((f) => f.id !== fileId))
    if (fileRef.current) fileRef.current.value = ''
  }

  const updatePreviewRow = (fileId: string, idx: number, patch: Partial<ImportPreviewRow>) => {
    setImportFiles((files) =>
      files.map((f) =>
        f.id === fileId ? { ...f, rows: f.rows.map((r, i) => (i === idx ? { ...r, ...patch } : r)) } : f,
      ),
    )
  }

  const setFileRowsSelected = (fileId: string, selected: boolean) => {
    setImportFiles((files) =>
      files.map((f) =>
        f.id === fileId
          ? { ...f, rows: f.rows.map((r) => (r.duplicate ? r : { ...r, import: selected })) }
          : f,
      ),
    )
  }

  const markFileSelectedSuspense = (fileId: string) => {
    setImportFiles((files) =>
      files.map((f) =>
        f.id === fileId
          ? {
              ...f,
              rows: f.rows.map((r) =>
                r.import === false || r.skip
                  ? r
                  : { ...r, customer_id: null, customer_name: null, is_suspense: true },
              ),
            }
          : f,
      ),
    )
  }

  const deleteFileRows = async (fileId: string, mode: 'selected' | 'unselected') => {
    const file = importFiles.find((f) => f.id === fileId)
    if (!file) return
    const selected = file.rows.filter((r) => r.import !== false && !r.skip)
    const unselected = file.rows.filter((r) => r.import === false || r.skip)
    const removing = mode === 'selected' ? selected : unselected
    if (!removing.length) {
      alert(mode === 'selected' ? 'No selected rows to delete' : 'No unselected rows to delete')
      return
    }
    if (!(await appConfirm(`Delete ${removing.length} row(s) from "${file.fileName}"? They will not be imported.`))) return
    setImportFiles((files) =>
      files.flatMap((f) => {
        if (f.id !== fileId) return [f]
        const remaining =
          mode === 'selected'
            ? f.rows.filter((r) => r.import === false || r.skip)
            : f.rows.filter((r) => r.import !== false && !r.skip)
        return remaining.length ? [{ ...f, rows: remaining }] : []
      }),
    )
  }

  const commitImportFile = async (fileId: string) => {
    const file = importFiles.find((f) => f.id === fileId)
    if (!file) return
    const toImport = file.rows.filter((r) => r.import !== false && !r.skip)
    if (!toImport.length) {
      alert('No rows selected for import')
      return
    }
    setBusy(true)
    try {
      const res = await axios.post<{
        inserted: number
        skipped: number
        suspense: number
        duplicates: number
        batch_id: number
      }>('/api/reseller/erp/ledger/import', {
        rows: toImport,
        file_name: file.fileName,
        bank_name: file.bankName,
        mark_unmatched_suspense: true,
        skip_duplicates: true,
        ledger_scope: laneMode ? 'lane' : 'official',
      })
      setLastBatchId(res.data.batch_id)
      setImportFiles((files) =>
        files.flatMap((f) => {
          if (f.id !== fileId) return [f]
          const remaining = f.rows.filter((r) => r.import === false || r.skip)
          return remaining.length ? [{ ...f, rows: remaining }] : []
        }),
      )
      void axios
        .get<{ batches: typeof importBatches }>('/api/reseller/erp/ledger/import-batches')
        .then((r) => setImportBatches(r.data.batches || []))
      appAlert(
        `Imported ${res.data.inserted} entry(s) from ${file.fileName}` +
          (res.data.duplicates ? ` · ${res.data.duplicates} duplicate(s) skipped` : '') +
          (res.data.suspense ? ` · ${res.data.suspense} in suspense` : ''),
        'success',
      )
      await reload()
    } catch (e) {
      alert(erpErr(e))
    } finally {
      setBusy(false)
    }
  }

  const downloadSample = async () => {
    const XLSX = await import('xlsx')
    const sample = [
      {
        Date: '05/08/2026',
        Narration: 'NEFT from Gaurav Solanki',
        Credit: 4104,
        Debit: '',
        UTR: 'UTR123456789',
        Bank: 'HDFC',
        Customer: 'Gaurav Solanki',
      },
      {
        Date: '06/08/2026',
        Narration: 'IMPS to vendor',
        Credit: '',
        Debit: 25000,
        UTR: 'IMPS998877',
        Bank: 'HDFC',
        Customer: '',
      },
    ]
    const ws = XLSX.utils.json_to_sheet(sample)
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'BankSheet')
    XLSX.writeFile(wb, 'erp-ledger-bank-sample.xlsx')
  }

  const resolveSuspense = async (entryId: number) => {
    const cid = resolveCustomerId[entryId]
    if (!cid) {
      alert('Select a customer to assign this payment')
      return
    }
    setBusy(true)
    try {
      await axios.post(`/api/reseller/erp/ledger/entries/${entryId}/resolve`, {
        customer_id: Number(cid),
      })
      await reload()
    } catch (e) {
      alert(erpErr(e))
    } finally {
      setBusy(false)
    }
  }

  const removeEntry = async (id: number) => {
    if (!(await appConfirm('Delete this ledger entry?'))) return
    setBusy(true)
    try {
      const res = await axios.delete<{ success?: boolean; deleted_siv_number?: string }>(
        `/api/reseller/erp/ledger/entries/${id}`,
      )
      if (res.data?.deleted_siv_number) {
        appAlert(`Ledger entry removed. ${res.data.deleted_siv_number} removed from Metal Issue.`, 'success')
      }
      if (editingId === id) setEditingId(null)
      void axios
        .get<{ purchase_vouchers: typeof purchaseVouchers }>('/api/reseller/erp/purchase-vouchers')
        .then((r) => setPurchaseVouchers(r.data.purchase_vouchers || []))
        .catch(() => {})
      await reload()
    } catch (e) {
      alert(erpErr(e))
    } finally {
      setBusy(false)
    }
  }

  const daybookConvertInrToMetal = async (row: DaybookTransaction) => {
    const inr =
      (row.debit_inr && row.debit_inr > 0 ? row.debit_inr : 0) ||
      (row.credit_inr && row.credit_inr > 0 ? row.credit_inr : 0) ||
      row.amount_inr
    if (inr < 0.01) return
    const rateStr = await appPrompt(`Convert ₹${inr.toFixed(2)} to metal — rate (₹/g):`, '230')
    if (rateStr == null || !rateStr.trim()) return
    const rate = Number(rateStr.replace(/[,₹\s]/g, ''))
    if (!Number.isFinite(rate) || rate <= 0) {
      appAlert('Enter a valid rate.', 'error')
      return
    }
    const previewGm = (inr / rate).toFixed(4)
    if (
      !(await appConfirm(
        `₹${inr.toFixed(2)} ÷ ₹${rate}/g = ${previewGm} g. Convert this line to metal on the ledger?`,
      ))
    ) {
      return
    }
    setBusy(true)
    try {
      if (row.ledger_entry_id) {
        await axios.post(`/api/reseller/erp/ledger/entries/${row.ledger_entry_id}/convert-inr-to-metal`, {
          metal_rate_per_g: rate,
        })
      } else if (row.bill_id) {
        await axios.post(`/api/reseller/erp/bills/${row.bill_id}/convert-inr-to-metal`, {
          metal_rate_per_g: rate,
        })
      } else {
        appAlert('This row cannot be converted here.', 'error')
        return
      }
      appAlert(`Converted to ${previewGm} g at ₹${rate}/g.`, 'success')
      await loadDaybook()
      setAccountResetToken((t) => t + 1)
    } catch (e) {
      appAlert(erpErr(e), 'error')
    } finally {
      setBusy(false)
    }
  }

  const daybookRevertMetalToInr = async (row: DaybookTransaction) => {
    try {
      if (row.bill_id && row.debit_metal_gm && row.debit_metal_gm > 0) {
        if (!(await appConfirm('Show this sale as full bill amount (₹) on the ledger again?'))) return
        setBusy(true)
        await axios.post(`/api/reseller/erp/bills/${row.bill_id}/convert-metal-to-inr`, {})
        appAlert('Sale reverted to ₹ on the ledger.', 'success')
      } else if (row.ledger_entry_id) {
        const rateStr = await appPrompt('Metal rate (₹/g) for converting back to ₹:', '230')
        if (rateStr == null || !rateStr.trim()) return
        const rate = Number(rateStr.replace(/[,₹\s]/g, ''))
        if (!Number.isFinite(rate) || rate <= 0) {
          appAlert('Enter a valid rate.', 'error')
          return
        }
        setBusy(true)
        await axios.post(`/api/reseller/erp/ledger/entries/${row.ledger_entry_id}/convert-metal-to-inr`, {
          metal_rate_per_g: rate,
        })
        appAlert('Entry reverted to ₹ amount.', 'success')
      } else {
        appAlert('This row cannot be reverted here.', 'error')
        return
      }
      await loadDaybook()
      setAccountResetToken((t) => t + 1)
    } catch (e) {
      appAlert(erpErr(e), 'error')
    } finally {
      setBusy(false)
    }
  }

  const convertOfficialBillLedgerMode = async (billId: number, toMetal: boolean) => {
    const label = toMetal
      ? 'Show this sale as metal owed (g) + MC (₹) on the ledger?'
      : 'Show this sale as full bill amount (₹) only on the ledger?'
    if (!(await appConfirm(label))) return
    setBusy(true)
    try {
      await axios.post(`/api/reseller/erp/bills/${billId}/ledger-mode`, {
        mode: toMetal ? 'metal' : 'amount',
      })
      appAlert(toMetal ? 'Sale converted to metal + MC on ledger.' : 'Sale shown as amount only.', 'success')
      await loadDaybook()
      setAccountResetToken((t) => t + 1)
    } catch (e) {
      appAlert(erpErr(e), 'error')
    } finally {
      setBusy(false)
    }
  }

  const convertShadowBillLedgerMode = async (shadowBillId: number, toMetal: boolean) => {
    const label = toMetal
      ? 'Show this sale as metal owed (g) + MC (₹) on the ledger?'
      : 'Show this sale as full bill amount (₹) only on the ledger?'
    if (!(await appConfirm(label))) return
    setBusy(true)
    try {
      await axios.post(`/api/reseller/erp/shadow/documents/${shadowBillId}/ledger-mode`, {
        mode: toMetal ? 'metal' : 'amount',
      })
      appAlert(toMetal ? 'Sale converted to metal + MC on ledger.' : 'Sale shown as amount only.', 'success')
      await loadDaybook()
      setAccountResetToken((t) => t + 1)
    } catch (e) {
      appAlert(erpErr(e), 'error')
    } finally {
      setBusy(false)
    }
  }

  const removeDaybookRow = async (row: DaybookTransaction) => {
    const msg =
      row.source === 'bill'
        ? 'Delete this bill and remove it from the ledger everywhere?'
        : row.source === 'shadow_bill'
          ? 'Delete this lane bill and linked entries everywhere?'
          : 'Delete this ledger entry everywhere?'
    if (!(await appConfirm(msg))) return
    setBusy(true)
    try {
      if (row.source === 'bill' && row.bill_id) {
        await axios.delete(`/api/reseller/erp/bills/${row.bill_id}`)
      } else if (row.source === 'shadow_bill' && row.shadow_bill_id) {
        await axios.delete(`/api/reseller/erp/shadow/documents/${row.shadow_bill_id}`)
      } else if (row.ledger_entry_id) {
        await axios.delete(`/api/reseller/erp/ledger/entries/${row.ledger_entry_id}`)
      }
      await loadDaybook()
    } catch (e) {
      alert(erpErr(e))
    } finally {
      setBusy(false)
    }
  }

  const saveShopOpening = async () => {
    const gm = Number(String(shopOpeningGm).replace(/[,gG\s]/g, ''))
    const inr = Number(String(shopOpeningInr).replace(/[,₹\s]/g, ''))
    if (!(Number.isFinite(gm) && Math.abs(gm) >= 0.0005) && !(Number.isFinite(inr) && Math.abs(inr) >= 0.005)) {
      alert('Enter opening metal (g) and/or opening ₹')
      return
    }
    setBusy(true)
    try {
      await axios.put('/api/reseller/erp/ledger/daybook/opening', {
        opening_date: dayBookDate,
        opening_inr: Number.isFinite(inr) ? inr : 0,
        opening_metal_gm: Number.isFinite(gm) ? Math.abs(gm) : 0,
        opening_side: shopOpeningSide,
        ledger_scope: laneMode ? 'lane' : 'official',
      })
      appAlert('Day book opening saved. Later days use this as the starting metal / ₹.', 'success')
      await reload()
    } catch (e) {
      alert(erpErr(e))
    } finally {
      setBusy(false)
    }
  }

  const deleteShopOpening = async () => {
    if (!(await appConfirm('Delete the shop day book opening? Jainav admin only. This cannot be undone.'))) return
    setBusy(true)
    try {
      await axios.delete('/api/reseller/erp/ledger/daybook/opening', {
        params: { lane_view: laneMode ? '1' : '0' },
      })
      appAlert('Shop opening deleted.', 'success')
      setShopOpeningInr('')
      setShopOpeningGm('')
      setShopOpeningSide('hold')
      await reload()
    } catch (e) {
      alert(erpErr(e))
    } finally {
      setBusy(false)
    }
  }

  const exportDaybookToTally = async () => {
    setBusy(true)
    try {
      const res = await exportDaybookToTallyLocal(dayBookDate)
      appAlert(res.message || 'Exported to Tally.', 'success')
    } catch (e) {
      alert(erpErr(e))
    } finally {
      setBusy(false)
    }
  }

  const exportDaybook = async (format: 'csv' | 'pdf', layout: 'detail' | 'summary' = 'detail') => {
    if (!dayBook) return
    setBusy(true)
    try {
      if (format === 'pdf') {
        const payload: DaybookExportData = {
          date: dayBook.date,
          lane_view: laneMode,
          metal_view: !laneMode && metalLedgerShop,
          summary: dayBook.summary,
          transactions: dayBook.transactions,
        }
        await downloadDaybookPdf(payload)
      } else {
        const path = laneMode
          ? '/api/reseller/erp/shadow/daybook/export'
          : '/api/reseller/erp/ledger/daybook/export'
        const params: Record<string, string> = { date: dayBookDate, layout }
        if (dayBookUnassignedOnly) params.unassigned_only = '1'
        const res = await axios.get(path, { params, responseType: 'blob' })
        const url = URL.createObjectURL(res.data)
        const a = document.createElement('a')
        a.href = url
        a.download = `daybook-${dayBookDate}${laneMode ? '-lane' : ''}-${layout}.csv`
        a.click()
        URL.revokeObjectURL(url)
      }
    } catch (e) {
      alert(erpErr(e))
    } finally {
      setBusy(false)
    }
  }

  const startEdit = (e: ErpLedgerEntry) => {
    setEditingId(e.id)
    setEditDraft({ ...e })
    setAddingInline(false)
  }

  const cancelEdit = () => {
    setEditingId(null)
    setEditDraft({})
  }

  const saveEdit = async () => {
    if (!editingId) return
    const amount = Number(String(editDraft.amount_inr ?? '').replace(/[,₹\s]/g, ''))
    const metalGm = ledgerEntryMetalGm(editDraft as ErpLedgerEntry)
    const draftMetal = Number(editDraft.metal_gm)
    const gm = Number.isFinite(draftMetal) && Math.abs(draftMetal) >= 0.0005 ? draftMetal : metalGm
    if ((!Number.isFinite(amount) || amount <= 0) && !(Math.abs(gm) >= 0.0005)) {
      alert('Enter a valid amount or metal weight')
      return
    }
    setBusy(true)
    try {
      await axios.put(`/api/reseller/erp/ledger/entries/${editingId}`, {
        entry_date: erpDateFilterToIso(String(editDraft.entry_date || '')) || editDraft.entry_date,
        entry_type: editDraft.entry_type,
        amount_inr: Number.isFinite(amount) ? amount : 0,
        metal_gm: Math.abs(gm) >= 0.0005 ? gm : undefined,
        customer_id: editDraft.customer_id ?? null,
        payment_mode: editDraft.payment_mode,
        reference_no: editDraft.reference_no,
        bank_name: editDraft.bank_name,
        counterparty_name: editDraft.counterparty_name,
        narration: editDraft.narration,
        is_suspense: editDraft.is_suspense,
        employee_id: editDraft.employee_id ?? null,
        weight_kg: editDraft.weight_kg ?? null,
        jewellery_metal: editDraft.jewellery_metal || undefined,
      })
      cancelEdit()
      void axios
        .get<{ purchase_vouchers: typeof purchaseVouchers }>('/api/reseller/erp/purchase-vouchers')
        .then((r) => setPurchaseVouchers(r.data.purchase_vouchers || []))
        .catch(() => {})
      await reload()
    } catch (e) {
      alert(erpErr(e))
    } finally {
      setBusy(false)
    }
  }

  const saveInlineAdd = async () => {
    const amount = Number(String(inlineDraft.amount_inr).replace(/[,₹\s]/g, ''))
    const metalGm = Number(String(inlineDraft.metal_gm).replace(/[,gG\s]/g, ''))
    const isMetal = inlineDraft.payment_mode === 'metal' || (Number.isFinite(metalGm) && metalGm > 0)
    if (isMetal) {
      if (!Number.isFinite(metalGm) || metalGm < 0.0005) {
        alert('Enter metal weight in grams')
        return
      }
    } else if (!Number.isFinite(amount) || amount <= 0) {
      alert('Enter a valid amount')
      return
    }
    setBusy(true)
    try {
      await axios.post('/api/reseller/erp/ledger/entries', {
        entry_date: inlineDraft.entry_date,
        entry_type: inlineDraft.is_suspense ? 'suspense_in' : inlineDraft.entry_type,
        amount_inr: Number.isFinite(amount) && amount > 0 ? amount : 0,
        metal_gm: isMetal ? metalGm : undefined,
        metal_kind:
          isMetal && inlineDraft.entry_type === 'payment_out'
            ? 'issued'
            : isMetal && inlineDraft.entry_type === 'adjustment'
              ? 'apply'
              : isMetal
                ? 'received'
                : undefined,
        customer_id: inlineDraft.customer_id ? Number(inlineDraft.customer_id) : null,
        payment_mode: isMetal ? 'metal' : inlineDraft.payment_mode,
        reference_no: inlineDraft.reference_no,
        bank_name: inlineDraft.bank_name,
        counterparty_name: inlineDraft.counterparty_name,
        narration: inlineDraft.narration,
        is_suspense: inlineDraft.is_suspense,
        employee_id: inlineDraft.employee_id ? Number(inlineDraft.employee_id) : null,
        ledger_scope: laneMode ? 'lane' : 'official',
      })
      setAddingInline(false)
      setInlineDraft(emptyInlineDraft())
      await reload()
    } catch (e) {
      alert(erpErr(e))
    } finally {
      setBusy(false)
    }
  }

  const savePurchase = async () => {
    const generalPurchase =
      pvForm.metal_type === 'GENERAL' || pvForm.metal_type === 'OTHER'
    const amount = Number(String(pvForm.amount_inr).replace(/[,₹\s]/g, ''))
    const weightGm = Number(String(pvForm.weight_gm).replace(/[,₹\s]/g, ''))
    const amountOptional =
      metalLedgerShop && (pvForm.payment_mode === 'metal' || !Number.isFinite(amount) || amount <= 0)
    if (!amountOptional && (!Number.isFinite(amount) || amount <= 0)) {
      alert('Enter purchase amount')
      return
    }
  const itemStockPv =
      metalLedgerShop && pvCategoryUsesSkuLines(pvForm.pv_category) && !generalPurchase
    let pv_lines: {
      sku: string
      weight_gm: number
      gross_wt_gm?: number
      metal_pct?: number
    }[] = []
    if (itemStockPv) {
      const primaryWt = pvLineFineGm(pvForm.weight_gm, pvForm.gross_wt_gm, pvForm.metal_pct)
      if (pvForm.sku.trim() && Number.isFinite(primaryWt) && primaryWt > 0) {
        const row: (typeof pv_lines)[0] = {
          sku: pvForm.sku.trim(),
          weight_gm: primaryWt,
        }
        const gross = Number(String(pvForm.gross_wt_gm).replace(/[,₹\s]/g, ''))
        const pct = Number(String(pvForm.metal_pct).replace(/[,₹\s]/g, ''))
        if (Number.isFinite(gross) && gross > 0) row.gross_wt_gm = gross
        if (Number.isFinite(pct) && pct > 0) row.metal_pct = pct
        pv_lines.push(row)
      }
      for (const line of pvExtraLines) {
        const w = pvLineFineGm(line.weight_gm, line.gross_wt_gm, line.metal_pct)
        if (!line.sku.trim() || !Number.isFinite(w) || w <= 0) continue
        const row: (typeof pv_lines)[0] = { sku: line.sku.trim(), weight_gm: w }
        const gross = Number(String(line.gross_wt_gm).replace(/[,₹\s]/g, ''))
        const pct = Number(String(line.metal_pct).replace(/[,₹\s]/g, ''))
        if (Number.isFinite(gross) && gross > 0) row.gross_wt_gm = gross
        if (Number.isFinite(pct) && pct > 0) row.metal_pct = pct
        pv_lines.push(row)
      }
      if (!pv_lines.length) {
        alert('Choose at least one SKU and weight for this category')
        return
      }
    } else if (!generalPurchase && (!Number.isFinite(weightGm) || weightGm <= 0)) {
      alert('Enter weight in grams')
      return
    }
    if (metalLedgerShop && !pvForm.pv_category) {
      alert('Select a category')
      return
    }
    if (itemStockPv) {
      if (pv_lines.some((l) => !l.sku)) {
        alert('Each item line needs a SKU from design master')
        return
      }
      if (String(pvForm.metal_type || '').toUpperCase().startsWith('GOLD')) {
        const missingPurity = !String(pvForm.metal_pct || '').trim()
          ? true
          : pvExtraLines.some((l) => l.sku.trim() && !String(l.metal_pct || '').trim())
        // Primary line purity is required; extra lines that have SKU also need purity.
        if (missingPurity || pv_lines.some((l) => l.metal_pct == null)) {
          alert('Choose purity % for each gold SKU line (91.7 / 75 / 37.5)')
          return
        }
      }
    } else if (
      !metalLedgerShop &&
      pvCategoryUsesSkuLines(pvForm.pv_category) &&
      !generalPurchase
    ) {
      if (!pvForm.style_code.trim() || !pvForm.sku.trim()) {
        alert('Choose a style and SKU from design master for this category')
        return
      }
    }
    const totalItemGm = pv_lines.reduce((s, l) => s + l.weight_gm, 0)
    setBusy(true)
    try {
      const res = await axios.post<{
        purchase_voucher?: { pv_number: string }
        general_purchase?: boolean
      }>('/api/reseller/erp/purchase-vouchers', {
        ...pvForm,
        entry_date: erpDateFilterToIso(pvForm.entry_date) || pvForm.entry_date,
        style_code: itemStockPv ? '' : pvForm.style_code,
        sku: itemStockPv ? '' : pvForm.sku,
        amount_inr: amountOptional ? amount > 0 ? amount : 0 : amount,
        weight_gm: generalPurchase ? 0 : itemStockPv ? totalItemGm : weightGm,
        general_purchase: generalPurchase,
        pv_category: pvForm.pv_category || null,
        receipt_no: pvForm.receipt_no || null,
        customer_id: pvForm.customer_id ? Number(pvForm.customer_id) : null,
        purchased_as_job_work: pvForm.purchased_as_job_work,
        pv_lines: itemStockPv ? pv_lines : undefined,
      })
      if (res.data.general_purchase) {
        appAlert('Purchase saved on the ledger (no PV).', 'success')
      } else {
        appAlert(
          `Purchase saved — ${res.data.purchase_voucher?.pv_number}. Upload stock in Products with this PV number.`,
          'success',
        )
      }
      setPvForm(emptyPvForm(metalLedgerShop))
      setPvExtraLines([])
      setPvCustomerQ('')
      setPvCustomerLabel('')
      setPvVendorGstin('')
      setPvCustomerResults([])
      void axios
        .get<{ purchase_vouchers: typeof purchaseVouchers }>('/api/reseller/erp/purchase-vouchers')
        .then((r) => setPurchaseVouchers(r.data.purchase_vouchers || []))
      setTab('entries')
      await reload()
    } catch (e) {
      alert(erpErr(e))
    } finally {
      setBusy(false)
    }
  }

  const deleteImportBatch = async (batchId: number, fileName: string) => {
    if (!(await appConfirm(`Delete bank import "${fileName}" and all its ledger entries?`))) return
    setBusy(true)
    try {
      await axios.delete(`/api/reseller/erp/ledger/import-batches/${batchId}`)
      setImportBatches((prev) => prev.filter((b) => b.id !== batchId))
      if (lastBatchId === batchId) setLastBatchId(null)
      appAlert(`Deleted import "${fileName}".`, 'success')
      await reload()
    } catch (e) {
      alert(erpErr(e))
    } finally {
      setBusy(false)
    }
  }

  const deletePurchaseVoucher = async (pvId: number, pvNumber: string) => {
    if (!(await appConfirm(`Delete ${pvNumber} and its stock batch (if any)? The PV number can be reused.`))) return
    setBusy(true)
    try {
      await axios.delete(`/api/reseller/erp/purchase-vouchers/${pvId}`)
      setPurchaseVouchers((prev) => prev.filter((p) => p.id !== pvId))
      appAlert(`Deleted ${pvNumber}. Number is free to reuse.`, 'success')
      await reload()
    } catch (e) {
      alert(erpErr(e))
    } finally {
      setBusy(false)
    }
  }

  const saveExpense = async () => {
    const amount = Number(String(expenseForm.amount_inr).replace(/[,₹\s]/g, ''))
    if (!Number.isFinite(amount) || amount <= 0) {
      alert('Enter a valid amount')
      return
    }
    setBusy(true)
    try {
      await axios.post('/api/reseller/erp/ledger/entries', {
        entry_date: expenseForm.entry_date,
        entry_type: expenseForm.entry_type,
        amount_inr: amount,
        counterparty_name: expenseForm.counterparty_name,
        employee_id: expenseForm.employee_id ? Number(expenseForm.employee_id) : null,
        payment_mode: expenseForm.payment_mode,
        narration: expenseForm.narration,
        ledger_scope: laneMode ? 'lane' : 'official',
      })
      appAlert('Entry saved.', 'success')
      setExpenseForm({
        entry_date: todayIso(),
        entry_type: 'expense',
        amount_inr: '',
        counterparty_name: '',
        employee_id: '',
        payment_mode: 'cash',
        narration: '',
      })
      setTab('entries')
      await reload()
    } catch (e) {
      alert(erpErr(e))
    } finally {
      setBusy(false)
    }
  }

  const addEmployee = async () => {
    const name = newEmployeeName.trim()
    if (!name) return
    try {
      const res = await axios.post<{ employee: { id: number; name: string } }>(
        '/api/reseller/erp/employees',
        { name },
      )
      setEmployees((list) => [...list, res.data.employee])
      setNewEmployeeName('')
    } catch (e) {
      alert(erpErr(e))
    }
  }

  const renderEntryRow = (e: ErpLedgerEntry, editing: boolean) => {
    const d = editing ? editDraft : e
    const metalGmEntry = ledgerEntryMetalGm(e)
    const isMetalEntry =
      metalGmEntry > 0 || String(e.payment_mode || '').toLowerCase() === 'metal'
    const metalTypeLabel = !isMetalEntry
      ? '—'
      : String(e.jewellery_metal || '').toLowerCase() === 'gold'
        ? 'Gold'
        : String(e.jewellery_metal || '').toLowerCase() === 'silver'
          ? 'Silver'
          : '—'
    if (editing) {
      return (
        <tr key={e.id} className="border-t border-[var(--color-slate-700,#e8e4df)]/60 bg-blue-50/40">
          <td className="px-2 py-2.5">
            <ErpDateInput
              className={`${erpInputCls} min-w-[110px] py-1.5 text-xs`}
              value={String(d.entry_date || '')}
              onChange={(v) => setEditDraft({ ...editDraft, entry_date: v })}
              disabled={dateLocked}
              title={dateLockTitle}
            />
          </td>
          <td className="px-2 py-2.5">
            <select
              className={`${erpInputCls} py-1.5 text-xs`}
              value={d.entry_type || 'payment_in'}
              onChange={(ev) => setEditDraft({ ...editDraft, entry_type: ev.target.value })}
            >
              {Object.entries(ENTRY_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </td>
          {metalLedgerShop ? (
            <td className="px-2 py-2.5">
              <select
                className={`${erpInputCls} py-1.5 text-xs`}
                value={String(d.jewellery_metal || e.jewellery_metal || 'silver')}
                onChange={(ev) =>
                  setEditDraft({
                    ...editDraft,
                    jewellery_metal: ev.target.value as 'gold' | 'silver',
                  })
                }
              >
                <option value="silver">Silver</option>
                <option value="gold">Gold</option>
              </select>
            </td>
          ) : null}
          <td className="px-2 py-2.5">
            <select
              className={`${erpInputCls} mb-1 min-w-[120px] py-1.5 text-xs`}
              value={d.customer_id ? String(d.customer_id) : ''}
              onChange={(ev) =>
                setEditDraft({
                  ...editDraft,
                  customer_id: ev.target.value ? Number(ev.target.value) : null,
                })
              }
            >
              <option value="">Walk-in / party</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <input
              className={`${erpInputCls} min-w-[120px] py-1.5 text-xs`}
              placeholder="Party name"
              value={d.counterparty_name || ''}
              onChange={(ev) => setEditDraft({ ...editDraft, counterparty_name: ev.target.value })}
            />
          </td>
          <td className="px-2 py-2.5">
            <select
              className={`${erpInputCls} py-1.5 text-xs`}
              value={d.payment_mode || 'neft'}
              onChange={(ev) => setEditDraft({ ...editDraft, payment_mode: ev.target.value })}
            >
              {PAYMENT_MODES.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </td>
          <td className="px-2 py-2.5">
            <input
              className={`${erpInputCls} min-w-[90px] py-1.5 text-xs`}
              value={d.reference_no || ''}
              onChange={(ev) => setEditDraft({ ...editDraft, reference_no: ev.target.value })}
            />
          </td>
          <td className="px-2 py-2.5 text-right">
            <input
              className={`${erpInputCls} w-24 py-1.5 text-right text-xs tabular-nums`}
              value={String(d.amount_inr ?? '')}
              onChange={(ev) => setEditDraft({ ...editDraft, amount_inr: Number(ev.target.value) || 0 })}
            />
            <input
              className={`${erpInputCls} mt-1 w-24 py-1.5 text-right text-xs tabular-nums`}
              placeholder="g"
              value={String(d.metal_gm ?? '')}
              onChange={(ev) => setEditDraft({ ...editDraft, metal_gm: Number(ev.target.value) || 0 })}
            />
          </td>
          <td className="px-2 py-2.5">
            <div className="flex gap-1">
              <button type="button" className="rounded-lg bg-emerald-600 p-1.5 text-white" onClick={() => void saveEdit()}>
                <Check className="size-4" />
              </button>
              <button type="button" className="rounded-lg border p-1.5" onClick={cancelEdit}>
                <X className="size-4" />
              </button>
            </div>
          </td>
        </tr>
      )
    }
    return (
      <tr key={e.id} className="border-t border-[var(--color-slate-700,#e8e4df)]/60">
        <td className="whitespace-nowrap px-2.5 py-2.5 sm:px-3">{formatErpDateDdMmYyyy(e.entry_date)}</td>
        <td className="px-2.5 py-2.5 sm:px-3">
          <span
            className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
              e.is_suspense
                ? 'bg-amber-100 text-amber-900'
                : e.entry_type === 'purchase'
                  ? 'bg-blue-50 text-blue-900'
                  : e.entry_type === 'payment_out' || e.entry_type === 'expense' || e.entry_type === 'salary'
                  ? 'bg-rose-50 text-rose-800'
                  : 'bg-emerald-50 text-emerald-800'
            }`}
          >
            {ENTRY_LABELS[e.entry_type] || e.entry_type}
          </span>
        </td>
        {metalLedgerShop ? (
          <td className="px-2.5 py-2.5 capitalize sm:px-3">{metalTypeLabel}</td>
        ) : null}
        <td className="max-w-[160px] truncate px-2.5 py-2.5 sm:px-3">
          {e.customer_name || e.counterparty_name || '—'}
          {e.pv_number ? (
            <span className="block text-[10px] font-semibold text-blue-800">{e.pv_number}</span>
          ) : null}
          {e.bill_number ? (
            <span className="block text-[10px] text-[var(--color-jewelry-black,#1a1814)]/45">{e.bill_number}</span>
          ) : null}
        </td>
        <td className="px-2.5 py-2.5 uppercase sm:px-3">{e.payment_mode}</td>
        <td className="max-w-[120px] truncate px-2.5 py-2.5 sm:px-3">{e.reference_no || '—'}</td>
        <td className="whitespace-nowrap px-2.5 py-2.5 text-right font-semibold tabular-nums sm:px-3">
          {formatLedgerMoneyOrMetal(e.amount_inr, ledgerEntryMetalGm(e))}
        </td>
        <td className="px-2 py-2.5">
          {tab === 'suspense' && e.is_suspense ? (
            <div className="flex min-w-[200px] flex-col gap-1 sm:flex-row">
              <select
                className={`${erpInputCls} min-h-[36px] py-1 text-[11px]`}
                value={resolveCustomerId[e.id] || ''}
                onChange={(ev) => setResolveCustomerId((m) => ({ ...m, [e.id]: ev.target.value }))}
              >
                <option value="">Assign customer…</option>
                {customers.map((c) => (
                  <option key={c.id} value={String(c.id)}>
                    {c.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="rounded-lg bg-emerald-600 px-2 py-1 text-[10px] font-semibold text-white"
                onClick={() => void resolveSuspense(e.id)}
              >
                Assign
              </button>
            </div>
          ) : tab === 'entries' ? (
            <div className="flex gap-1">
              <button
                type="button"
                className="rounded-lg p-1.5 text-blue-700 hover:bg-blue-50"
                onClick={() => startEdit(e)}
                aria-label="Edit"
              >
                <Pencil className="size-4" />
              </button>
              {canDeleteRecords ? (
              <button
                type="button"
                className="rounded-lg p-1.5 text-rose-500 hover:bg-rose-50"
                onClick={() => void removeEntry(e.id)}
                aria-label="Delete"
              >
                <Trash2 className="size-4" />
              </button>
              ) : null}
            </div>
          ) : canDeleteRecords ? (
            <button
              type="button"
              className="rounded-lg p-1.5 text-rose-500 hover:bg-rose-50"
              onClick={() => void removeEntry(e.id)}
              aria-label="Delete"
            >
              <Trash2 className="size-4" />
            </button>
          ) : null}
        </td>
      </tr>
    )
  }

  const tabs = [
    { id: 'entries' as const, label: 'All entries' },
    { id: 'customer' as const, label: 'Customer ledger' },
    { id: 'daybook' as const, label: 'Day book' },
    { id: 'add' as const, label: 'Add payment' },
    { id: 'purchase' as const, label: 'Purchase (PV)' },
    { id: 'expense' as const, label: 'Expenses / staff' },
    { id: 'import' as const, label: 'Bank import' },
    { id: 'suspense' as const, label: 'Suspense' },
    { id: 'report' as const, label: 'Reports' },
  ]

  const dayBookLedger = useMemo(() => {
    const s = dayBook?.summary
    return {
      debit: s?.total_debit_inr ?? 0,
      credit: s?.total_credit_inr ?? 0,
      balance: s?.closing_balance_inr ?? 0,
      debitMetal: s?.total_debit_metal_gm ?? 0,
      creditMetal: s?.total_credit_metal_gm ?? 0,
      balanceMetal: s?.closing_balance_metal_gm ?? 0,
    }
  }, [dayBook])

  const dayBookRows = dayBook?.transactions ?? []

  const shopOpeningSaved = !!dayBook?.summary.shop_opening
  const showShopOpeningSetup = canEditLedgerDate && daybookMetalView && !shopOpeningSaved
  const showShopOpeningJainav = canDeleteRecords && daybookMetalView && shopOpeningSaved

  useEffect(() => {
    const so = dayBook?.summary.shop_opening
    if (!so || tab !== 'daybook' || !canDeleteRecords) return
    setShopOpeningInr(so.opening_inr != null && so.opening_inr !== 0 ? String(so.opening_inr) : '')
    const signed = Number(so.opening_metal_gm) || 0
    setShopOpeningGm(Math.abs(signed) >= 0.0005 ? String(Math.abs(signed)) : '')
    setShopOpeningSide(signed < 0 ? 'hold' : 'owe')
  }, [dayBook?.summary.shop_opening, tab, canDeleteRecords])

  const renderPayCustomerField = () => (
            <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55 sm:col-span-2">
              Customer
              <div className="relative mt-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--color-jewelry-black,#1a1814)]/40" />
                <input
                  className={`${erpInputCls} pl-9`}
                  placeholder="Search by name or mobile…"
                  value={payCustomerQ}
                  disabled={form.is_suspense}
                  onChange={(e) => {
                    const next = e.target.value
                    setPayCustomerQ(next)
                    setPayCustomerPickIdx(-1)
                    if (!next.trim()) {
                      setForm({ ...form, customer_id: '' })
                      setPayCustomerLabel('')
                    } else if (form.customer_id && next.trim() !== payCustomerLabel.split(' · ')[0]?.trim()) {
                      setForm({ ...form, customer_id: '' })
                      setPayCustomerLabel('')
                    }
                  }}
                  onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
                    const list = payCustomerResults.slice(0, 8)
                    if (e.key === 'ArrowDown' && list.length) {
                      e.preventDefault()
                      setPayCustomerPickIdx((i) => Math.min(i + 1, list.length - 1))
                    } else if (e.key === 'ArrowUp' && list.length) {
                      e.preventDefault()
                      setPayCustomerPickIdx((i) => Math.max(i - 1, 0))
                    } else if (e.key === 'Enter' && list.length) {
                      e.preventDefault()
                      const idx =
                        payCustomerPickIdx >= 0 && payCustomerPickIdx < list.length ? payCustomerPickIdx : 0
                      const c = list[idx]
                      setForm({
                        ...form,
                        customer_id: String(c.id),
                        is_suspense: false,
                      })
                      setPayCustomerQ(c.name)
                      setPayCustomerLabel(c.mobile ? `${c.name} · ${c.mobile}` : c.name)
                      setPayCustomerResults([])
                    }
                  }}
                />
                {payCustomerResults.length > 0 && payCustomerQ.trim() ? (
                  <ul className="absolute z-20 mt-1 max-h-48 w-full overflow-auto rounded-xl border border-[var(--color-slate-700,#e8e4df)] bg-white shadow-lg">
                    {payCustomerResults.slice(0, 8).map((c, i) => (
                      <li key={c.id}>
                        <button
                          type="button"
                          className={`block w-full px-3 py-2.5 text-left text-sm text-[var(--color-jewelry-black,#1a1814)] ${
                            i === payCustomerPickIdx ? 'bg-[var(--kc-accent,#c41e3a)]/10' : 'hover:bg-[var(--color-slate-900,#f7f4ef)]'
                          }`}
                          onClick={() => {
                            setForm({
                              ...form,
                              customer_id: String(c.id),
                              is_suspense: false,
                            })
                            setPayCustomerQ(c.name)
                            setPayCustomerLabel(c.mobile ? `${c.name} · ${c.mobile}` : c.name)
                            setPayCustomerResults([])
                          }}
                        >
                          <span className="font-medium">{c.name}</span>
                          {c.mobile ? <span className="ml-2 text-xs text-[var(--color-jewelry-black,#1a1814)]/50">{c.mobile}</span> : null}
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
              {payCustomerLabel ? (
                <p className="mt-1 text-[11px] text-[var(--color-jewelry-black,#1a1814)]/55">{payCustomerLabel}</p>
              ) : null}
            </label>
  )

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className={`${erpCardCls} border-emerald-200/80 bg-emerald-50/40`}>
          <p className="text-[10px] font-bold uppercase tracking-wide text-emerald-800/70">Received</p>
          <p className="mt-1 text-xl font-bold tabular-nums text-emerald-900">
            {formatErpInr(summary?.received_inr ?? 0)}
          </p>
        </div>
        <div className={erpCardCls}>
          <p className="text-[10px] font-bold uppercase tracking-wide text-[var(--color-jewelry-black,#1a1814)]/45">
            Paid out
          </p>
          <p className="mt-1 text-xl font-bold tabular-nums text-[var(--color-jewelry-black,#1a1814)]">
            {formatErpInr(summary?.paid_out_inr ?? 0)}
          </p>
        </div>
        <div className={erpCardCls}>
          <p className="text-[10px] font-bold uppercase tracking-wide text-[var(--color-jewelry-black,#1a1814)]/45">
            Net (period)
          </p>
          <p className="mt-1 text-xl font-bold tabular-nums text-[var(--color-jewelry-black,#1a1814)]">
            {formatErpInr(netReceived)}
          </p>
        </div>
        <div className={`${erpCardCls} border-amber-200/80 bg-amber-50/50`}>
          <p className="text-[10px] font-bold uppercase tracking-wide text-amber-900/70">In suspense</p>
          <p className="mt-1 text-xl font-bold tabular-nums text-amber-900">
            {formatErpInr(summary?.suspense_total_inr ?? 0)}
          </p>
          <p className="text-[11px] text-amber-800/70">{summary?.suspense_count ?? 0} unmatched</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`min-h-[40px] rounded-xl px-3 text-xs font-semibold ${
              tab === t.id
                ? 'bg-[var(--kc-accent,#c41e3a)] text-white'
                : 'border border-[var(--color-slate-700,#e8e4df)] bg-white text-[var(--color-jewelry-black,#1a1814)]'
            }`}
          >
            {t.label}
          </button>
        ))}
        <button
          type="button"
          className={`${erpBtnGhost} ml-auto min-h-[40px] text-xs`}
          disabled={busy}
          onClick={() => void refreshWorkspace()}
        >
          {busy ? <Loader2 className="size-4 animate-spin" /> : null}
          Refresh
        </button>
      </div>

      {tab === 'customer' ? (
        <ErpCustomerAccountPanel
          laneMode={laneMode}
          metalLedgerEnabled={metalLedgerShop}
          from={from}
          to={to}
          resetToken={accountResetToken}
          focusCustomerId={focusCustomerId}
          onCustomerSelected={(id) => setCustomerFilter(id ? String(id) : '')}
        />
      ) : null}

      {(tab === 'entries' || tab === 'suspense') && (
        <div className={`${erpCardCls} space-y-3`}>
          <div>
            <p className="text-sm font-semibold text-[var(--color-jewelry-black,#1a1814)]">Payment entries</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
              From
              <ErpDateInput className={`${erpInputCls} mt-1`} value={from} onChange={setFrom} />
            </label>
            <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
              To
              <ErpDateInput className={`${erpInputCls} mt-1`} value={to} onChange={setTo} />
            </label>
            <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55 sm:col-span-2">
              Customer filter
              <input
                className={`${erpInputCls} mt-1`}
                placeholder="Customer id (optional)"
                value={customerFilter}
                onChange={(e) => setCustomerFilter(e.target.value.replace(/\D/g, ''))}
              />
            </label>
            <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
              Search
              <input
                className={`${erpInputCls} mt-1`}
                placeholder="UTR, narration…"
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
            </label>
          </div>

          {tab === 'entries' ? (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={erpBtnPrimary}
                disabled={busy}
                onClick={() => void exportPaymentEntriesCsv()}
              >
                <Download className="size-4" />
                Excel (CSV)
              </button>
              <button
                type="button"
                className={erpBtnPrimary}
                disabled={busy || !entries.length}
                onClick={() => void previewPaymentEntries()}
              >
                <FileText className="size-4" />
                Preview PDF
              </button>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold text-[var(--color-jewelry-black,#1a1814)]">Ledger entries</p>
            {tab === 'entries' ? (
              <button
                type="button"
                className={erpBtnGhost}
                onClick={() => {
                  setAddingInline(true)
                  setEditingId(null)
                }}
              >
                <Plus className="size-4" />
                Add entry
              </button>
            ) : null}
          </div>

          <div className="overflow-x-auto rounded-xl border border-[var(--color-slate-700,#e8e4df)]">
            <table className="w-full min-w-[720px] table-fixed text-left text-xs text-[var(--color-jewelry-black,#1a1814)]">
              <thead className="bg-[var(--color-slate-900,#f7f4ef)] text-[10px] font-bold uppercase tracking-wide text-[var(--color-jewelry-black,#1a1814)]/55">
                <tr>
                  <th className="px-2.5 py-2.5 sm:px-3">Date</th>
                  <th className="px-2.5 py-2.5 sm:px-3">Type</th>
                  {metalLedgerShop ? <th className="px-2.5 py-2.5 sm:px-3">Metal type</th> : null}
                  <th className="px-2.5 py-2.5 sm:px-3">Customer / party</th>
                  <th className="px-2.5 py-2.5 sm:px-3">Mode</th>
                  <th className="px-2.5 py-2.5 sm:px-3">Reference</th>
                  <th className="px-2.5 py-2.5 text-right sm:px-3">Amount / metal</th>
                  <th className="px-2.5 py-2.5 sm:px-3" />
                </tr>
              </thead>
              <tbody>
                {addingInline && tab === 'entries' ? (
                  <tr className="border-t border-[var(--color-slate-700,#e8e4df)]/60 bg-emerald-50/40">
                    <td className="px-2 py-2.5">
                      <ErpDateInput
                        className={`${erpInputCls} min-w-[110px] py-1.5 text-xs`}
                        value={inlineDraft.entry_date}
                        onChange={(v) => setInlineDraft({ ...inlineDraft, entry_date: v })}
                        disabled={dateLocked}
                        title={dateLockTitle}
                      />
                    </td>
                    <td className="px-2 py-2.5">
                      <select
                        className={`${erpInputCls} py-1.5 text-xs`}
                        value={inlineDraft.entry_type}
                        onChange={(ev) => setInlineDraft({ ...inlineDraft, entry_type: ev.target.value })}
                      >
                        {Object.entries(ENTRY_LABELS).map(([k, label]) => (
                          <option key={k} value={k}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </td>
                    {metalLedgerShop ? <td className="px-2 py-2.5 text-[var(--color-jewelry-black,#1a1814)]/45">—</td> : null}
                    <td className="px-2 py-2.5">
                      <select
                        className={`${erpInputCls} mb-1 min-w-[120px] py-1.5 text-xs`}
                        value={inlineDraft.customer_id}
                        onChange={(ev) => setInlineDraft({ ...inlineDraft, customer_id: ev.target.value })}
                      >
                        <option value="">Walk-in</option>
                        {customers.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                      <input
                        className={`${erpInputCls} min-w-[120px] py-1.5 text-xs`}
                        placeholder="Party"
                        value={inlineDraft.counterparty_name}
                        onChange={(ev) => setInlineDraft({ ...inlineDraft, counterparty_name: ev.target.value })}
                      />
                    </td>
                    <td className="px-2 py-2.5">
                      <select
                        className={`${erpInputCls} py-1.5 text-xs`}
                        value={inlineDraft.payment_mode}
                        onChange={(ev) => setInlineDraft({ ...inlineDraft, payment_mode: ev.target.value })}
                      >
                        {PAYMENT_MODES.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-2 py-2.5">
                      <input
                        className={`${erpInputCls} min-w-[90px] py-1.5 text-xs`}
                        value={inlineDraft.reference_no}
                        onChange={(ev) => setInlineDraft({ ...inlineDraft, reference_no: ev.target.value })}
                      />
                    </td>
                    <td className="px-2 py-2.5 text-right">
                      <input
                        className={`${erpInputCls} w-24 py-1.5 text-right text-xs tabular-nums`}
                        placeholder="₹"
                        value={inlineDraft.amount_inr}
                        onChange={(ev) => setInlineDraft({ ...inlineDraft, amount_inr: ev.target.value })}
                      />
                      <input
                        className={`${erpInputCls} mt-1 w-24 py-1.5 text-right text-xs tabular-nums`}
                        placeholder="g"
                        value={inlineDraft.metal_gm}
                        onChange={(ev) => setInlineDraft({ ...inlineDraft, metal_gm: ev.target.value })}
                      />
                    </td>
                    <td className="px-2 py-2.5">
                      <div className="flex gap-1">
                        <button type="button" className="rounded-lg bg-emerald-600 p-1.5 text-white" onClick={() => void saveInlineAdd()}>
                          <Check className="size-4" />
                        </button>
                        <button type="button" className="rounded-lg border p-1.5" onClick={() => setAddingInline(false)}>
                          <X className="size-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ) : null}
                {entries.length === 0 && !addingInline ? (
                  <tr>
                    <td
                      colSpan={metalLedgerShop ? 8 : 7}
                      className="px-3 py-10 text-center text-[var(--color-jewelry-black,#1a1814)]/45"
                    >
                      No entries for this filter.
                    </td>
                  </tr>
                ) : (
                  entries.map((e) => renderEntryRow(e, editingId === e.id))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'add' && (
        <div className={`${erpCardCls} space-y-3`}>
          <p className="flex items-center gap-2 text-sm font-semibold text-[var(--color-jewelry-black,#1a1814)]">
            <Wallet className="size-4 text-emerald-700" />
            Record payment or metal
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            {metalLedgerShop ? renderPayCustomerField() : null}
            <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
              Date
              <ErpDateInput
                className={`${erpInputCls} mt-1`}
                value={form.entry_date}
                onChange={(v) => setForm({ ...form, entry_date: v })}
                disabled={dateLocked}
                title={dateLockTitle}
              />
              {dateLocked ? (
                <span className="mt-1 block text-[10px] text-[var(--color-jewelry-black,#1a1814)]/45">
                  Today’s date — only an ERP admin can change it
                </span>
              ) : null}
            </label>
            <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
              Currency
              <select
                className={`${erpInputCls} mt-1`}
                value={form.currency}
                onChange={(e) => {
                  const currency = e.target.value as 'inr' | 'metal'
                  setForm({
                    ...form,
                    currency,
                    payment_mode: currency === 'metal' ? 'metal' : form.payment_mode === 'metal' ? 'neft' : form.payment_mode,
                  })
                }}
              >
                <option value="inr">Rupees (₹)</option>
                <option value="metal">Metal (g)</option>
              </select>
            </label>
            {form.currency === 'metal' ? (
              <>
                <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
                  Metal
                  <select
                    className={`${erpInputCls} mt-1`}
                    value={form.jewellery_metal}
                    onChange={(e) => {
                      setIssueMaxGrossG(0)
                      setForm({
                        ...form,
                        jewellery_metal: e.target.value as 'silver' | 'gold',
                        ...(form.metal_kind === 'issued'
                          ? {
                              issue_pool_pct: '',
                              gross_wt_gm: '',
                              metal_pct: '',
                              metal_gm: '',
                            }
                          : {}),
                      })
                    }}
                  >
                    <option value="silver">Silver</option>
                    <option value="gold">Gold</option>
                  </select>
                </label>
                <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
                  Metal movement
                  <select
                    className={`${erpInputCls} mt-1`}
                    value={form.metal_kind}
                    onChange={(e) => {
                      const metal_kind = e.target.value as typeof form.metal_kind
                      if (metal_kind !== 'issued') setIssueMaxGrossG(0)
                      if (metal_kind !== 'received' && metal_kind !== 'fixed_asset_receive') {
                        setPayExtraLines([])
                      }
                      setForm({
                        ...form,
                        metal_kind,
                        issue_pool_pct: '',
                        gross_wt_gm: '',
                        metal_pct: '',
                        metal_gm: '',
                        metal_issue_narration: metal_kind === 'issued' ? form.metal_issue_narration : '',
                      })
                    }}
                  >
                    <option value="received">Metal received from customer</option>
                    <option value="opening_credit">Opening — shop holds customer metal</option>
                    <option value="opening_debit">Opening — customer owes shop metal</option>
                    <option value="fixed_asset_receive">Metal received as fixed asset</option>
                    <option value="issued">Metal issued to customer</option>
                    <option value="apply">Apply existing metal to bill</option>
                    <option value="mc_adjust">Adjust MC against metal</option>
                    <option value="to_cash">Convert leftover metal to cash</option>
                    <option value="fixed_asset_issue">Fixed asset metal issued to customer</option>
                  </select>
                </label>
                {metalLedgerShop ? (
                  <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
                    Category
                    {form.metal_kind === 'opening_credit' || form.metal_kind === 'opening_debit' ? (
                      <span className="ml-1 font-normal text-[var(--color-jewelry-black,#1a1814)]/45">
                        (optional for opening balance)
                      </span>
                    ) : null}
                    <select
                      className={`${erpInputCls} mt-1`}
                      value={form.ledger_category}
                      onChange={(e) => setForm({ ...form, ledger_category: e.target.value })}
                    >
                      <option value="">Select category…</option>
                      {categoryOptions.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
                {payItemCategory ? (
                  <>
                    <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55 sm:col-span-2">
                      SKU
                      <div className="mt-1">
                        <ErpBillingSuggestField
                          value={form.sku}
                          placeholder="Type or pick SKU…"
                          options={paySkuOptions}
                          emptyText="No SKUs in design master for this metal"
                          inputClassName={erpInputCls}
                          onChange={(v) => setForm({ ...form, sku: v, style_code: '' })}
                          onCommit={(v) => {
                            const code = normDesignKey(v)
                            const match =
                              paySkuOptions.find((s) => normDesignKey(s) === code) || v.trim()
                            const hitStyle = payStylesForMetal.find((s) =>
                              (s.skus || []).some((sk) => normDesignKey(sk.sku) === normDesignKey(match)),
                            )
                            setForm({
                              ...form,
                              sku: match,
                              style_code: hitStyle?.style_code || '',
                              metal_pct: form.jewellery_metal === 'gold' ? '' : form.metal_pct,
                            })
                          }}
                        />
                      </div>
                    </label>
                    {form.jewellery_metal === 'gold' ? (
                      <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
                        Purity %
                        <div className="mt-1">
                          <ErpBillingSuggestField
                            value={form.metal_pct}
                            placeholder="91.7 / 75 / 37.5…"
                            options={payPurityOptions.length ? payPurityOptions : ['91.7', '75', '37.5']}
                            emptyText="Type or pick purity"
                            inputClassName={erpInputCls}
                            onChange={(v) => setForm({ ...form, metal_pct: v.replace(/[^\d.]/g, '') })}
                            onCommit={(v) => setForm({ ...form, metal_pct: v.replace(/[^\d.]/g, '') })}
                          />
                        </div>
                      </label>
                    ) : null}
                  </>
                ) : null}
                {form.metal_kind === 'issued' ? (
                  <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55 sm:col-span-2">
                    Shop stock purity (gross g)
                    <select
                      className={`${erpInputCls} mt-1`}
                      value={form.issue_pool_pct}
                      disabled={metalPoolsLoading}
                      onChange={(e) => {
                        const issue_pool_pct = e.target.value
                        if (!issue_pool_pct) {
                          setForm({
                            ...form,
                            issue_pool_pct: '',
                            gross_wt_gm: '',
                            metal_pct: '',
                            metal_gm: '',
                          })
                          setIssueMaxGrossG(0)
                          return
                        }
                        const picked = metalPools.find((p) => poolPctKey(p) === issue_pool_pct)
                        if (!picked) {
                          setForm({ ...form, issue_pool_pct })
                          return
                        }
                        setIssueMaxGrossG(Number(picked.remaining_gross_gm) || 0)
                        setForm({
                          ...form,
                          issue_pool_pct,
                          metal_pct: String(picked.metal_pct),
                          gross_wt_gm: '',
                          metal_gm: '',
                          ledger_category: form.ledger_category || 'metal',
                        })
                      }}
                    >
                      <option value="">
                        {metalPoolsLoading
                          ? 'Loading shop metal stock…'
                          : metalPools.length
                            ? 'Select purity % in stock…'
                            : 'No metal in shop stock — receive metal first'}
                      </option>
                      {metalPools.map((p) => (
                        <option key={poolPctKey(p)} value={poolPctKey(p)}>
                          {formatMetalPurityPoolLabel(p)}
                        </option>
                      ))}
                    </select>
                    {form.issue_pool_pct ? (
                      <span className="mt-1 block text-[11px] text-[var(--color-jewelry-black,#1a1814)]/60">
                        Enter gross grams to issue (max {issueMaxGrossG.toFixed(3)} g at this %).
                        {metalPctLocked ? ' Purity is locked — ask an ERP admin to change %.' : ''}
                      </span>
                    ) : null}
                  </label>
                ) : null}
                {form.metal_kind === 'issued' && metalIssueNarrationRequired ? (
                  <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55 sm:col-span-2">
                    Metal issue narration <span className="text-[var(--kc-accent,#c41e3a)]">*</span>
                    <div className="mt-1">
                      <ErpBillingSuggestField
                        value={form.metal_issue_narration}
                        placeholder="Search narration…"
                        options={metalIssueNarrationOptions}
                        emptyText="No narrations — add in Settings → Narrations"
                        inputClassName={erpInputCls}
                        onChange={(v) => setForm({ ...form, metal_issue_narration: v })}
                        onCommit={(v) => setForm({ ...form, metal_issue_narration: v })}
                      />
                    </div>
                  </label>
                ) : null}
                {form.metal_kind === 'mc_adjust' ? (
                  <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
                    MC amount (₹)
                    <input
                      className={`${erpInputCls} mt-1`}
                      inputMode="decimal"
                      value={form.amount_inr}
                      onChange={(e) => setForm({ ...form, amount_inr: e.target.value.replace(/[^\d.]/g, '') })}
                      placeholder="e.g. 7998"
                    />
                  </label>
                ) : null}
                <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
                  Gross Wt (g)
                  <input
                    className={`${erpInputCls} mt-1`}
                    inputMode="decimal"
                    value={form.gross_wt_gm}
                    onChange={(e) => {
                      let gross_wt_gm = e.target.value.replace(/[^\d.]/g, '')
                      if (form.metal_kind === 'issued' && issueMaxGrossG > 0) {
                        const g = Number(gross_wt_gm)
                        if (Number.isFinite(g) && g > issueMaxGrossG) {
                          gross_wt_gm = String(issueMaxGrossG)
                        }
                      }
                      const metal_gm = fineGmFromGrossPct(gross_wt_gm, form.metal_pct) || form.metal_gm
                      setForm({ ...form, gross_wt_gm, metal_gm })
                    }}
                    placeholder={
                      form.metal_kind === 'issued' && issueMaxGrossG > 0
                        ? `Max ${issueMaxGrossG.toFixed(3)} g`
                        : 'e.g. 10'
                    }
                  />
                </label>
                <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
                  Metal %
                  <input
                    className={`${erpInputCls} mt-1${metalPctLocked ? ' cursor-not-allowed bg-[var(--color-slate-900,#f7f4ef)]' : ''}`}
                    inputMode="decimal"
                    readOnly={metalPctLocked}
                    aria-readonly={metalPctLocked}
                    value={form.metal_pct}
                    onChange={(e) => {
                      if (metalPctLocked) return
                      const metal_pct = e.target.value.replace(/[^\d.]/g, '')
                      const metal_gm = fineGmFromGrossPct(form.gross_wt_gm, metal_pct) || form.metal_gm
                      setForm({ ...form, metal_pct, metal_gm })
                    }}
                    placeholder="e.g. 99.9"
                  />
                </label>
                <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
                  Weight (g)
                  <input
                    className={`${erpInputCls} mt-1${form.metal_kind === 'issued' && form.issue_pool_pct ? ' cursor-not-allowed bg-[var(--color-slate-900,#f7f4ef)]' : ''}`}
                    inputMode="decimal"
                    readOnly={form.metal_kind === 'issued' && !!form.issue_pool_pct}
                    aria-readonly={form.metal_kind === 'issued' && !!form.issue_pool_pct}
                    value={form.metal_gm}
                    onChange={(e) => {
                      if (form.metal_kind === 'issued' && form.issue_pool_pct) return
                      setForm({ ...form, metal_gm: e.target.value.replace(/[^\d.]/g, '') })
                    }}
                    placeholder={form.metal_kind === 'mc_adjust' ? 'Optional if MC + rate filled' : 'e.g. 200'}
                  />
                </label>
                <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
                  Metal rate (₹/g)
                  {form.metal_kind === 'issued'
                    ? metalLedgerShop
                      ? ' — optional'
                      : ' — required for SIV'
                    : form.metal_kind === 'to_cash' || form.metal_kind === 'mc_adjust'
                      ? ''
                      : ' — optional'}
                  <input
                    className={`${erpInputCls} mt-1`}
                    inputMode="decimal"
                    value={form.metal_rate}
                    onChange={(e) => setForm({ ...form, metal_rate: e.target.value.replace(/[^\d.]/g, '') })}
                    placeholder={
                      form.metal_kind === 'to_cash' || form.metal_kind === 'mc_adjust'
                        ? 'Required, e.g. 230'
                        : form.metal_kind === 'issued' && metalLedgerShop
                          ? 'Optional'
                          : form.metal_kind === 'apply'
                            ? 'Converts grams to ₹ payment'
                            : 'Optional'
                    }
                  />
                </label>
                {form.metal_kind === 'received' || form.metal_kind === 'apply' ? (
                  <label className="flex items-start gap-2 text-xs text-[var(--color-jewelry-black,#1a1814)]/70 sm:col-span-2">
                    <input
                      type="checkbox"
                      className="mt-0.5 size-4 rounded border-[var(--color-slate-700,#e8e4df)]"
                      checked={form.metal_value_offset_inr}
                      onChange={(e) => setForm({ ...form, metal_value_offset_inr: e.target.checked })}
                    />
                    <span>
                      Use metal × rate to reduce ₹ balance only (not cash received).
                    </span>
                  </label>
                ) : null}
                {form.metal_kind === 'received' || form.metal_kind === 'fixed_asset_receive' ? (
                  <div className="space-y-3 sm:col-span-2">
                    {payExtraLines.map((line) => (
                      <div
                        key={line.id}
                        className="space-y-3 rounded-xl border border-dashed border-[var(--color-slate-700,#e8e4df)] bg-[var(--color-slate-900,#faf8f4)]/40 p-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--color-jewelry-black,#1a1814)]/55">
                            Additional {form.jewellery_metal === 'gold' ? 'gold' : 'silver'} line
                          </p>
                          <button
                            type="button"
                            className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2 text-[11px] font-semibold text-rose-700"
                            onClick={() =>
                              setPayExtraLines((rows) => rows.filter((r) => r.id !== line.id))
                            }
                          >
                            <Trash2 className="size-3" />
                            Remove
                          </button>
                        </div>
                        <div className="grid gap-3 sm:grid-cols-3">
                          <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
                            Gross Wt (g){' '}
                            <span className="font-normal text-[var(--color-jewelry-black,#1a1814)]/40">
                              optional
                            </span>
                            <input
                              className={`${erpInputCls} mt-1 tabular-nums`}
                              inputMode="decimal"
                              value={line.gross_wt_gm}
                              onChange={(e) => {
                                const gross_wt_gm = e.target.value.replace(/[^\d.]/g, '')
                                const metal_gm =
                                  fineGmFromGrossPct(gross_wt_gm, line.metal_pct) || line.metal_gm
                                setPayExtraLines((rows) =>
                                  rows.map((r) =>
                                    r.id === line.id ? { ...r, gross_wt_gm, metal_gm } : r,
                                  ),
                                )
                              }}
                              placeholder="e.g. 4000"
                            />
                          </label>
                          <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
                            Metal %{' '}
                            <span className="font-normal text-[var(--color-jewelry-black,#1a1814)]/40">
                              optional
                            </span>
                            <input
                              className={`${erpInputCls} mt-1 tabular-nums`}
                              inputMode="decimal"
                              value={line.metal_pct}
                              onChange={(e) => {
                                const metal_pct = e.target.value.replace(/[^\d.]/g, '')
                                const metal_gm =
                                  fineGmFromGrossPct(line.gross_wt_gm, metal_pct) || line.metal_gm
                                setPayExtraLines((rows) =>
                                  rows.map((r) =>
                                    r.id === line.id ? { ...r, metal_pct, metal_gm } : r,
                                  ),
                                )
                              }}
                              placeholder="e.g. 99.5"
                            />
                          </label>
                          <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
                            Weight (g)
                            <input
                              className={`${erpInputCls} mt-1 tabular-nums`}
                              inputMode="decimal"
                              value={line.metal_gm}
                              onChange={(e) => {
                                const metal_gm = e.target.value.replace(/[^\d.]/g, '')
                                setPayExtraLines((rows) =>
                                  rows.map((r) => (r.id === line.id ? { ...r, metal_gm } : r)),
                                )
                              }}
                              placeholder="Net weight"
                            />
                          </label>
                        </div>
                      </div>
                    ))}
                    <button
                      type="button"
                      className={`${erpBtnGhost} min-h-[40px] w-full sm:w-auto`}
                      onClick={() =>
                        setPayExtraLines((rows) => [...rows, newPaymentMetalExtraLine()])
                      }
                    >
                      <Plus className="size-4" />
                      Add another {payItemCategory ? 'item' : form.jewellery_metal === 'gold' ? 'gold' : 'silver'} line
                    </button>
                    {payNonMetalLines.map((line) => (
                      <div
                        key={line.id}
                        className="grid gap-2 rounded-xl border border-dashed border-[var(--color-slate-700,#e8e4df)] p-3 sm:grid-cols-2"
                      >
                        <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
                          Non-metal
                          <select
                            className={`${erpInputCls} mt-1`}
                            value={line.name}
                            onChange={(e) =>
                              setPayNonMetalLines((rows) =>
                                rows.map((r) => (r.id === line.id ? { ...r, name: e.target.value } : r)),
                              )
                            }
                          >
                            <option value="">Select…</option>
                            {nonMetalNames.map((n) => (
                              <option key={n} value={n}>
                                {n}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
                          Grams
                          <input
                            className={`${erpInputCls} mt-1`}
                            inputMode="decimal"
                            value={line.grams}
                            placeholder="Grams"
                            onChange={(e) =>
                              setPayNonMetalLines((rows) =>
                                rows.map((r) =>
                                  r.id === line.id ? { ...r, grams: e.target.value.replace(/[^\d.]/g, '') } : r,
                                ),
                              )
                            }
                          />
                        </label>
                      </div>
                    ))}
                    <button
                      type="button"
                      className={`${erpBtnGhost} min-h-[40px] w-full sm:w-auto`}
                      onClick={() =>
                        setPayNonMetalLines((rows) => [
                          ...rows,
                          {
                            id: `nm-${Date.now()}`,
                            name: nonMetalNames[0] || '',
                            grams: '',
                          },
                        ])
                      }
                    >
                      <Plus className="size-4" />
                      Add non-metal line
                    </button>
                    {payMetalDraftTotals.show ? (
                      <div
                        className="rounded-xl border border-[var(--color-slate-700,#e8e4df)] bg-[var(--color-slate-900,#f7f4ef)]/60 px-3 py-3"
                        aria-live="polite"
                      >
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-[var(--color-jewelry-black,#1a1814)]/55">
                          Metal totals
                          {payMetalDraftTotals.lineCount > 1
                            ? ` · ${payMetalDraftTotals.lineCount} lines`
                            : ''}
                        </p>
                        <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
                          <div className="rounded-lg border border-[var(--color-slate-700,#e8e4df)] bg-white px-2.5 py-2">
                            <p className="text-[10px] text-[var(--color-jewelry-black,#1a1814)]/55">
                              Total gross (g)
                            </p>
                            <p className="text-sm font-semibold tabular-nums text-[var(--color-jewelry-black,#1a1814)]">
                              {payMetalDraftTotals.totalGrossGm.toFixed(3)}
                            </p>
                          </div>
                          <div className="rounded-lg border border-[var(--color-slate-700,#e8e4df)] bg-white px-2.5 py-2">
                            <p className="text-[10px] text-[var(--color-jewelry-black,#1a1814)]/55">
                              Total weight (g)
                            </p>
                            <p className="text-sm font-semibold tabular-nums text-[var(--color-jewelry-black,#1a1814)]">
                              {payMetalDraftTotals.totalNetGm.toFixed(3)}
                            </p>
                          </div>
                          {payMetalDraftTotals.totalPureGm != null ? (
                            <div className="col-span-2 rounded-lg border border-[var(--color-slate-700,#e8e4df)] bg-white px-2.5 py-2 sm:col-span-1">
                              <p className="text-[10px] text-[var(--color-jewelry-black,#1a1814)]/55">
                                Total pure (g)
                              </p>
                              <p className="text-sm font-semibold tabular-nums text-[var(--color-jewelry-black,#1a1814)]">
                                {payMetalDraftTotals.totalPureGm.toFixed(3)}
                              </p>
                            </div>
                          ) : null}
                        </div>
                      </div>
                    ) : null}
                    <p className="text-[11px] text-[var(--color-jewelry-black,#1a1814)]/50">
                      Each line saves as its own metal entry (MT0001, MT0002…). Same metal only (
                      {form.jewellery_metal === 'gold' ? 'gold' : 'silver'}).
                    </p>
                  </div>
                ) : null}
                {form.currency === 'metal' &&
                form.metal_kind !== 'received' &&
                form.metal_kind !== 'fixed_asset_receive' &&
                payMetalDraftTotals.show ? (
                  <div
                    className="rounded-xl border border-[var(--color-slate-700,#e8e4df)] bg-[var(--color-slate-900,#f7f4ef)]/60 px-3 py-3 sm:col-span-2"
                    aria-live="polite"
                  >
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-[var(--color-jewelry-black,#1a1814)]/55">
                      Metal totals
                    </p>
                    <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
                      <div className="rounded-lg border border-[var(--color-slate-700,#e8e4df)] bg-white px-2.5 py-2">
                        <p className="text-[10px] text-[var(--color-jewelry-black,#1a1814)]/55">
                          Total gross (g)
                        </p>
                        <p className="text-sm font-semibold tabular-nums text-[var(--color-jewelry-black,#1a1814)]">
                          {payMetalDraftTotals.totalGrossGm.toFixed(3)}
                        </p>
                      </div>
                      <div className="rounded-lg border border-[var(--color-slate-700,#e8e4df)] bg-white px-2.5 py-2">
                        <p className="text-[10px] text-[var(--color-jewelry-black,#1a1814)]/55">
                          Total weight (g)
                        </p>
                        <p className="text-sm font-semibold tabular-nums text-[var(--color-jewelry-black,#1a1814)]">
                          {payMetalDraftTotals.totalNetGm.toFixed(3)}
                        </p>
                      </div>
                      {payMetalDraftTotals.totalPureGm != null ? (
                        <div className="col-span-2 rounded-lg border border-[var(--color-slate-700,#e8e4df)] bg-white px-2.5 py-2 sm:col-span-1">
                          <p className="text-[10px] text-[var(--color-jewelry-black,#1a1814)]/55">
                            Total pure (g)
                          </p>
                          <p className="text-sm font-semibold tabular-nums text-[var(--color-jewelry-black,#1a1814)]">
                            {payMetalDraftTotals.totalPureGm.toFixed(3)}
                          </p>
                        </div>
                      ) : null}
                    </div>
                  </div>
                ) : null}
              </>
            ) : (
            <>
            <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
              Amount (₹)
              <input
                className={`${erpInputCls} mt-1`}
                inputMode="decimal"
                value={form.amount_inr}
                onChange={(e) => setForm({ ...form, amount_inr: e.target.value })}
              />
            </label>
            {metalLedgerShop ? (
              <div className="flex flex-col justify-end">
                <label className="flex min-h-[44px] items-center gap-2 text-xs text-[var(--color-jewelry-black,#1a1814)]/80">
                  <input
                    type="checkbox"
                    className="size-4 rounded border-[var(--color-slate-700,#e8e4df)]"
                    checked={form.convert_inr_to_metal}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        convert_inr_to_metal: e.target.checked,
                      })
                    }
                  />
                  Convert rupees to grams
                </label>
              </div>
            ) : null}
            {metalLedgerShop && form.convert_inr_to_metal ? (
              <>
                <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
                  Metal
                  <select
                    className={`${erpInputCls} mt-1`}
                    value={form.jewellery_metal}
                    onChange={(e) =>
                      setForm({ ...form, jewellery_metal: e.target.value as 'silver' | 'gold' })
                    }
                  >
                    <option value="silver">Silver</option>
                    <option value="gold">Gold</option>
                  </select>
                </label>
                <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
                  Metal rate (₹/g) to apply against ₹ balance
                  <input
                    className={`${erpInputCls} mt-1`}
                    inputMode="decimal"
                    value={form.metal_rate}
                    onChange={(e) => setForm({ ...form, metal_rate: e.target.value.replace(/[^\d.]/g, '') })}
                    placeholder="e.g. 220"
                  />
                </label>
                {rupeesToGrams(form.amount_inr, form.metal_rate) ? (
                  <p className="self-end rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-sm font-semibold tabular-nums text-[#1a1814]">
                    {rupeesToGrams(form.amount_inr, form.metal_rate)} g
                  </p>
                ) : (
                  <p className="self-end text-[11px] text-[var(--color-jewelry-black,#1a1814)]/50">
                    Enter amount and rate to see grams
                  </p>
                )}
              </>
            ) : null}
            </>
            )}
            {form.currency !== 'metal' ? (
              <>
            <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
              Type
              <select
                className={`${erpInputCls} mt-1`}
                value={form.entry_type}
                onChange={(e) => setForm({ ...form, entry_type: e.target.value })}
                disabled={form.is_suspense}
              >
                <option value="payment_in">Payment received</option>
                <option value="payment_out">Payment made (to party / supplier)</option>
                <option value="adjustment">Adjustment</option>
                {metalLedgerShop ? <option value="opening">Opening balance</option> : null}
              </select>
            </label>
                {metalLedgerShop && form.entry_type === 'opening' ? (
              <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
                Opening side
                <select
                  className={`${erpInputCls} mt-1`}
                  value={form.opening_side}
                  onChange={(e) =>
                    setForm({ ...form, opening_side: e.target.value as 'credit' | 'debit' })
                  }
                >
                  <option value="credit">Customer has credit (shop holds ₹)</option>
                  <option value="debit">Customer owes shop ₹</option>
                </select>
              </label>
            ) : null}
            <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
              Mode
              <select
                className={`${erpInputCls} mt-1`}
                value={form.payment_mode}
                onChange={(e) => setForm({ ...form, payment_mode: e.target.value })}
              >
                {PAYMENT_MODES.filter((m) => m !== 'metal').map((m) => (
                  <option key={m} value={m}>
                    {m.toUpperCase()}
                  </option>
                ))}
              </select>
            </label>
              </>
            ) : null}
            {!metalLedgerShop ? renderPayCustomerField() : null}
            <input
              className={erpInputCls}
              placeholder="UTR / Cheque no"
              value={form.reference_no}
              onChange={(e) => setForm({ ...form, reference_no: e.target.value })}
            />
            <input
              className={erpInputCls}
              placeholder="Bank name"
              value={form.bank_name}
              onChange={(e) => setForm({ ...form, bank_name: e.target.value })}
            />
            <input
              className={`${erpInputCls} sm:col-span-2`}
              placeholder="Party name (if walk-in / unmatched)"
              value={form.counterparty_name}
              onChange={(e) => setForm({ ...form, counterparty_name: e.target.value })}
            />
            {form.currency === 'metal' && form.metal_kind === 'issued' ? null : (
              <textarea
                className={`${erpInputCls} min-h-[80px] py-2.5 sm:col-span-2`}
                placeholder="Narration / notes"
                value={form.narration}
                onChange={(e) => setForm({ ...form, narration: e.target.value })}
              />
            )}
          </div>
          <label className="flex items-center gap-2 text-sm text-[var(--color-jewelry-black,#1a1814)]">
            <input
              type="checkbox"
              checked={form.is_suspense}
              onChange={(e) =>
                setForm({
                  ...form,
                  is_suspense: e.target.checked,
                  customer_id: e.target.checked ? '' : form.customer_id,
                })
              }
            />
            Put in suspense (assign customer later)
          </label>
          <button type="button" className={erpBtnPrimary} disabled={busy} onClick={() => void saveEntry()}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
            Save payment
          </button>
        </div>
      )}

      {tab === 'purchase' && (
        <div className={`${erpCardCls} space-y-4`}>
          <p className="text-sm font-semibold text-[var(--color-jewelry-black,#1a1814)]">
            Record purchase — stock metal generates a PV (PV0001…); general purchases post to the ledger only.
          </p>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55 sm:col-span-2 lg:col-span-3">
              <span className="sr-only">Customer (optional)</span>
              <div className="relative mt-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--color-jewelry-black,#1a1814)]/40" />
                <input
                  className={`${erpInputCls} pl-9`}
                  placeholder="Search name or mobile…"
                  value={pvCustomerQ}
                  onChange={(e) => {
                    setPvCustomerQ(e.target.value)
                    setPvCustomerPickIdx(-1)
                    if (!e.target.value.trim()) {
                      setPvForm({ ...pvForm, customer_id: '' })
                      setPvCustomerLabel('')
                      setPvVendorGstin('')
                    }
                  }}
                  onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
                    const list = pvCustomerResults.slice(0, 8)
                    if (!list.length) return
                    if (e.key === 'ArrowDown') {
                      e.preventDefault()
                      setPvCustomerPickIdx((i) => Math.min(i + 1, list.length - 1))
                    } else if (e.key === 'ArrowUp') {
                      e.preventDefault()
                      setPvCustomerPickIdx((i) => Math.max(i - 1, 0))
                    } else if (e.key === 'Enter' && pvCustomerPickIdx >= 0) {
                      e.preventDefault()
                      const c = list[pvCustomerPickIdx]
                      setPvForm({ ...pvForm, customer_id: String(c.id) })
                      setPvCustomerQ(c.name)
                      setPvVendorGstin(String(c.gstin || '').trim().toUpperCase())
                      setPvCustomerLabel(
                        [c.mobile, c.gstin, c.address].filter(Boolean).join(' · ') || c.name,
                      )
                      setPvCustomerResults([])
                    }
                  }}
                />
                {pvCustomerResults.length > 0 && pvCustomerQ.trim() && !pvForm.customer_id ? (
                  <ul className="absolute z-20 mt-1 max-h-56 w-full overflow-auto rounded-xl border border-[var(--color-slate-700,#e8e4df)] bg-white shadow-lg">
                    {pvCustomerResults.slice(0, 8).map((c, i) => (
                      <li key={c.id}>
                        <button
                          type="button"
                          className={`block w-full px-3 py-2.5 text-left text-sm ${
                            i === pvCustomerPickIdx
                              ? 'bg-[var(--kc-accent,#c41e3a)]/10'
                              : 'hover:bg-[var(--color-slate-900,#f7f4ef)]'
                          }`}
                          onClick={() => {
                            setPvForm({ ...pvForm, customer_id: String(c.id) })
                            setPvCustomerQ(c.name)
                            setPvVendorGstin(String(c.gstin || '').trim().toUpperCase())
                            setPvCustomerLabel(
                              [c.mobile, c.gstin, c.address].filter(Boolean).join(' · ') || c.name,
                            )
                            setPvCustomerResults([])
                          }}
                        >
                          <span className="font-medium text-[#1a1814]">{c.name}</span>
                          {c.mobile ? (
                            <span className="ml-2 text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
                              {c.mobile}
                            </span>
                          ) : null}
                          {c.gstin ? (
                            <span className="mt-0.5 block text-[10px] text-[var(--color-jewelry-black,#1a1814)]/45">
                              GSTIN {c.gstin}
                            </span>
                          ) : null}
                          {c.address ? (
                            <span className="mt-0.5 block text-[10px] text-[var(--color-jewelry-black,#1a1814)]/45">
                              {c.address}
                            </span>
                          ) : null}
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
              {pvCustomerLabel ? (
                <p className="mt-1.5 rounded-lg border border-emerald-200 bg-emerald-50/60 px-2.5 py-2 text-[11px] leading-relaxed text-[#1a1814]">
                  {pvCustomerLabel}
                  {pvForm.customer_id ? (
                    <button
                      type="button"
                      className="ml-2 font-semibold text-rose-600"
                      onClick={() => {
                        setPvForm({ ...pvForm, customer_id: '' })
                        setPvCustomerQ('')
                        setPvVendorGstin('')
                        setPvCustomerLabel('')
                      }}
                    >
                      Clear
                    </button>
                  ) : null}
                </p>
              ) : null}
            </label>
            <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
              Date
              <ErpDateInput
                className={`${erpInputCls} mt-1`}
                value={pvForm.entry_date}
                onChange={(v) => setPvForm({ ...pvForm, entry_date: v })}
                disabled={dateLocked}
                title={dateLockTitle}
              />
              {dateLocked ? (
                <span className="mt-1 block text-[10px] text-[var(--color-jewelry-black,#1a1814)]/45">
                  Today’s date — only an ERP admin can change it
                </span>
              ) : null}
            </label>
            {metalLedgerShop ? (
              <>
                <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
                  Gross Wt (g)
                  <input
                    className={`${erpInputCls} mt-1 tabular-nums`}
                    inputMode="decimal"
                    value={pvForm.gross_wt_gm}
                    onChange={(e) => {
                      const gross_wt_gm = e.target.value.replace(/[^\d.]/g, '')
                      const autoWt = fineGmFromGrossPct(gross_wt_gm, pvForm.metal_pct)
                      setPvForm({
                        ...pvForm,
                        gross_wt_gm,
                        weight_gm: autoWt || pvForm.weight_gm,
                      })
                    }}
                  />
                </label>
                <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
                  Metal %
                  <input
                    className={`${erpInputCls} mt-1 tabular-nums`}
                    inputMode="decimal"
                    value={pvForm.metal_pct}
                    onChange={(e) => {
                      const metal_pct = e.target.value.replace(/[^\d.]/g, '')
                      const autoWt = fineGmFromGrossPct(pvForm.gross_wt_gm, metal_pct)
                      setPvForm({
                        ...pvForm,
                        metal_pct,
                        weight_gm: autoWt || pvForm.weight_gm,
                      })
                    }}
                  />
                </label>
              </>
            ) : null}
            {pvForm.metal_type !== 'GENERAL' && pvForm.metal_type !== 'OTHER' ? (
              <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
                Weight (grams)
                <input
                  className={`${erpInputCls} mt-1 tabular-nums`}
                  inputMode="decimal"
                  value={pvForm.weight_gm}
                  onChange={(e) => setPvForm({ ...pvForm, weight_gm: e.target.value.replace(/[^\d.]/g, '') })}
                  readOnly={metalLedgerShop && !!fineGmFromGrossPct(pvForm.gross_wt_gm, pvForm.metal_pct)}
                  title={
                    metalLedgerShop && fineGmFromGrossPct(pvForm.gross_wt_gm, pvForm.metal_pct)
                      ? 'Calculated from gross weight × metal %'
                      : undefined
                  }
                />
              </label>
            ) : null}
            <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
              Metal
              <select
                className={`${erpInputCls} mt-1`}
                value={pvForm.metal_type}
                onChange={(e) => {
                  const metal_type = e.target.value
                  const still = stylesForPvMetal(designTree, metal_type).some(
                    (s) => normDesignKey(s.style_code) === normDesignKey(pvForm.style_code),
                  )
                  setPvForm({
                    ...pvForm,
                    metal_type,
                    style_code: still ? pvForm.style_code : '',
                    sku: still ? pvForm.sku : '',
                  })
                  setPvExtraLines([])
                }}
              >
                <option value="SILVER">Silver</option>
                <option value="GOLD">Gold</option>
                <option value="GENERAL">General purchase</option>
              </select>
            </label>
            {metalLedgerShop ? (
              <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
                Category
                <select
                  className={`${erpInputCls} mt-1`}
                  value={pvForm.pv_category}
                  onChange={(e) => {
                    const pv_category = e.target.value
                    setPvForm({
                      ...pvForm,
                      pv_category,
                      style_code: pvCategoryUsesSkuLines(pv_category) ? pvForm.style_code : '',
                      sku: pvCategoryUsesSkuLines(pv_category) ? pvForm.sku : '',
                    })
                    if (!pvCategoryUsesSkuLines(pv_category)) setPvExtraLines([])
                  }}
                >
                  <option value="">Select category…</option>
                  {categoryOptions.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            {pvSkuLineCategory ? (
              <>
                <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55 sm:col-span-2">
                  SKU
                  <div className="mt-1">
                    <ErpBillingSuggestField
                      value={pvForm.sku}
                      placeholder="Type or pick SKU…"
                      options={pvAllSkuOptions}
                      emptyText="No SKUs in design master for this metal"
                      inputClassName={erpInputCls}
                      onChange={(v) => setPvForm({ ...pvForm, sku: v })}
                      onCommit={(v) => {
                        const code = normDesignKey(v)
                        const match = pvAllSkuOptions.find((s) => normDesignKey(s) === code) || v.trim()
                        const hitStyle = pvStylesForMetal.find((s) =>
                          (s.skus || []).some((sk) => normDesignKey(sk.sku) === normDesignKey(match)),
                        )
                        setPvForm({
                          ...pvForm,
                          sku: match,
                          style_code: hitStyle?.style_code || pvForm.style_code,
                          // Leave purity blank until user picks (gold has multiple variants).
                          metal_pct: '',
                        })
                      }}
                    />
                  </div>
                </label>
                {String(pvForm.metal_type || '')
                  .toUpperCase()
                  .startsWith('GOLD') ? (
                  <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
                    Purity %
                    <div className="mt-1">
                      <ErpBillingSuggestField
                        value={pvForm.metal_pct}
                        placeholder="91.7 / 75 / 37.5…"
                        options={pvPurityOptions.length ? pvPurityOptions : ['91.7', '75', '37.5']}
                        emptyText="Type or pick purity"
                        inputClassName={erpInputCls}
                        onChange={(v) => setPvForm({ ...pvForm, metal_pct: v })}
                        onCommit={(v) => {
                          const metal_pct = v.replace(/[^\d.]/g, '')
                          const autoWt = fineGmFromGrossPct(pvForm.gross_wt_gm, metal_pct)
                          setPvForm({
                            ...pvForm,
                            metal_pct,
                            weight_gm: autoWt || pvForm.weight_gm,
                          })
                        }}
                      />
                    </div>
                  </label>
                ) : null}
                {pvExtraLines.map((line) => (
                  <div
                    key={line.id}
                    className="space-y-3 sm:col-span-2 lg:col-span-3 rounded-xl border border-dashed border-[var(--color-slate-700,#e8e4df)] bg-[var(--color-slate-900,#faf8f4)]/40 p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--color-jewelry-black,#1a1814)]/55">
                        Additional item line
                      </p>
                      <button
                        type="button"
                        className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2 text-[11px] font-semibold text-rose-700"
                        onClick={() => setPvExtraLines((rows) => rows.filter((r) => r.id !== line.id))}
                      >
                        <Trash2 className="size-3" />
                        Remove
                      </button>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                      <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
                        Gross Wt (g){' '}
                        <span className="font-normal text-[var(--color-jewelry-black,#1a1814)]/40">optional</span>
                        <input
                          className={`${erpInputCls} mt-1 tabular-nums`}
                          inputMode="decimal"
                          value={line.gross_wt_gm}
                          onChange={(e) => {
                            const gross_wt_gm = e.target.value.replace(/[^\d.]/g, '')
                            const autoWt = fineGmFromGrossPct(gross_wt_gm, line.metal_pct)
                            setPvExtraLines((rows) =>
                              rows.map((r) =>
                                r.id === line.id
                                  ? { ...r, gross_wt_gm, weight_gm: autoWt || r.weight_gm }
                                  : r,
                              ),
                            )
                          }}
                        />
                      </label>
                      <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
                        Weight (grams)
                        <input
                          className={`${erpInputCls} mt-1 tabular-nums`}
                          inputMode="decimal"
                          value={line.weight_gm}
                          onChange={(e) => {
                            const weight_gm = e.target.value.replace(/[^\d.]/g, '')
                            setPvExtraLines((rows) =>
                              rows.map((r) => (r.id === line.id ? { ...r, weight_gm } : r)),
                            )
                          }}
                          readOnly={!!fineGmFromGrossPct(line.gross_wt_gm, line.metal_pct)}
                        />
                      </label>
                      <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55 sm:col-span-2 lg:col-span-1">
                        SKU
                        <div className="mt-1">
                          <ErpBillingSuggestField
                            value={line.sku}
                            placeholder="Type or pick SKU…"
                            options={pvAllSkuOptions}
                            emptyText="No SKUs for this metal"
                            inputClassName={erpInputCls}
                            onChange={(v) =>
                              setPvExtraLines((rows) =>
                                rows.map((r) => (r.id === line.id ? { ...r, sku: v } : r)),
                              )
                            }
                            onCommit={(v) => {
                              const code = normDesignKey(v)
                              const match =
                                pvAllSkuOptions.find((s) => normDesignKey(s) === code) || v.trim()
                              setPvExtraLines((rows) =>
                                rows.map((r) =>
                                  r.id === line.id ? { ...r, sku: match, metal_pct: '' } : r,
                                ),
                              )
                            }}
                          />
                        </div>
                      </label>
                      {String(pvForm.metal_type || '')
                        .toUpperCase()
                        .startsWith('GOLD') ? (
                        <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55 sm:col-span-2 lg:col-span-1">
                          Purity %
                          <div className="mt-1">
                            <ErpBillingSuggestField
                              value={line.metal_pct}
                              placeholder="91.7 / 75 / 37.5…"
                              options={
                                pvPurityOptionsForSku(line.sku).length
                                  ? pvPurityOptionsForSku(line.sku)
                                  : ['91.7', '75', '37.5']
                              }
                              emptyText="Type or pick purity"
                              inputClassName={erpInputCls}
                              onChange={(v) => {
                                const metal_pct = v
                                setPvExtraLines((rows) =>
                                  rows.map((r) => (r.id === line.id ? { ...r, metal_pct } : r)),
                                )
                              }}
                              onCommit={(v) => {
                                const metal_pct = v.replace(/[^\d.]/g, '')
                                const autoWt = fineGmFromGrossPct(line.gross_wt_gm, metal_pct)
                                setPvExtraLines((rows) =>
                                  rows.map((r) =>
                                    r.id === line.id
                                      ? { ...r, metal_pct, weight_gm: autoWt || r.weight_gm }
                                      : r,
                                  ),
                                )
                              }}
                            />
                          </div>
                        </label>
                      ) : (
                        <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
                          Metal %{' '}
                          <span className="font-normal text-[var(--color-jewelry-black,#1a1814)]/40">optional</span>
                          <input
                            className={`${erpInputCls} mt-1 tabular-nums`}
                            inputMode="decimal"
                            value={line.metal_pct}
                            onChange={(e) => {
                              const metal_pct = e.target.value.replace(/[^\d.]/g, '')
                              const autoWt = fineGmFromGrossPct(line.gross_wt_gm, metal_pct)
                              setPvExtraLines((rows) =>
                                rows.map((r) =>
                                  r.id === line.id
                                    ? { ...r, metal_pct, weight_gm: autoWt || r.weight_gm }
                                    : r,
                                ),
                              )
                            }}
                          />
                        </label>
                      )}
                    </div>
                  </div>
                ))}
                <div className="sm:col-span-2 lg:col-span-3">
                  <button
                    type="button"
                    className={`${erpBtnGhost} min-h-[40px] w-full sm:w-auto`}
                    onClick={() => setPvExtraLines((rows) => [...rows, newPvExtraLine()])}
                  >
                    <Plus className="size-4" />
                    Add another item line (same PV)
                  </button>
                </div>
              </>
            ) : null}
            {pvDraftTotals.show ? (
              <div
                className="rounded-xl border border-[var(--color-slate-700,#e8e4df)] bg-[var(--color-slate-900,#f7f4ef)]/60 px-3 py-3 sm:col-span-2 lg:col-span-3"
                aria-live="polite"
              >
                <p className="text-[10px] font-semibold uppercase tracking-wide text-[var(--color-jewelry-black,#1a1814)]/55">
                  PV totals{pvDraftTotals.lineCount > 1 ? ` · ${pvDraftTotals.lineCount} lines` : ''}
                </p>
                <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
                  <div className="rounded-lg border border-[var(--color-slate-700,#e8e4df)] bg-white px-2.5 py-2">
                    <p className="text-[10px] text-[var(--color-jewelry-black,#1a1814)]/55">Total gross (g)</p>
                    <p className="text-sm font-semibold tabular-nums text-[var(--color-jewelry-black,#1a1814)]">
                      {pvDraftTotals.totalGrossGm.toFixed(3)}
                    </p>
                  </div>
                  <div className="rounded-lg border border-[var(--color-slate-700,#e8e4df)] bg-white px-2.5 py-2">
                    <p className="text-[10px] text-[var(--color-jewelry-black,#1a1814)]/55">Total weight (g)</p>
                    <p className="text-sm font-semibold tabular-nums text-[var(--color-jewelry-black,#1a1814)]">
                      {pvDraftTotals.totalNetGm.toFixed(3)}
                    </p>
                  </div>
                  {pvDraftTotals.totalPureGm != null ? (
                    <div className="col-span-2 rounded-lg border border-[var(--color-slate-700,#e8e4df)] bg-white px-2.5 py-2 sm:col-span-1">
                      <p className="text-[10px] text-[var(--color-jewelry-black,#1a1814)]/55">Total pure (g)</p>
                      <p className="text-sm font-semibold tabular-nums text-[var(--color-jewelry-black,#1a1814)]">
                        {pvDraftTotals.totalPureGm.toFixed(3)}
                      </p>
                    </div>
                  ) : null}
                </div>
              </div>
            ) : null}
            <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
              Payment mode
              <select className={`${erpInputCls} mt-1`} value={pvForm.payment_mode} onChange={(e) => setPvForm({ ...pvForm, payment_mode: e.target.value })}>
                {PAYMENT_MODES.map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
            </label>
            <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
              Vendor / supplier
              <input className={`${erpInputCls} mt-1`} value={pvForm.vendor_name} onChange={(e) => setPvForm({ ...pvForm, vendor_name: e.target.value })} />
            </label>
            <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
              Vendor bill ref
              <input className={`${erpInputCls} mt-1`} value={pvForm.vendor_bill_ref} onChange={(e) => setPvForm({ ...pvForm, vendor_bill_ref: e.target.value })} />
            </label>
            <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
              Receipt no
              <input className={`${erpInputCls} mt-1`} value={pvForm.receipt_no} onChange={(e) => setPvForm({ ...pvForm, receipt_no: e.target.value })} />
            </label>
            <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
              Amount (₹){metalLedgerShop ? ' — optional if metal mode' : ''}
              <input className={`${erpInputCls} mt-1 tabular-nums`} inputMode="decimal" value={pvForm.amount_inr} onChange={(e) => setPvForm({ ...pvForm, amount_inr: e.target.value.replace(/[^\d.]/g, '') })} />
            </label>
            <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-xl border border-[var(--color-slate-700,#e8e4df)] bg-[var(--color-slate-900,#f7f4ef)]/40 px-3 py-2.5 text-sm text-[var(--color-jewelry-black,#1a1814)] sm:col-span-2 lg:col-span-3">
              <input
                type="checkbox"
                className="mt-0.5 size-4 shrink-0 accent-[var(--kc-accent,#c41e3a)]"
                checked={pvForm.purchased_as_job_work}
                onChange={(e) =>
                  setPvForm({ ...pvForm, purchased_as_job_work: e.target.checked })
                }
              />
              <span className="font-semibold">Purchased as job work</span>
            </label>
            {pvJobWorkGstPreview ? (
              <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/50 px-3 py-2.5 text-xs text-[#1a1814] sm:col-span-2 lg:col-span-3">
                <p className="font-semibold text-emerald-900">Job work GST split (inclusive amount)</p>
                <p className="mt-1 tabular-nums">
                  Taxable {formatErpInr(pvJobWorkGstPreview.taxable_inr)}
                  {pvJobWorkGstPreview.igst_inr > 0 ? (
                    <>
                      {' '}
                      · IGST {formatErpInr(pvJobWorkGstPreview.igst_inr)} ({JOB_WORK_GST_PCT}%)
                    </>
                  ) : (
                    <>
                      {' '}
                      · CGST {formatErpInr(pvJobWorkGstPreview.cgst_inr)} · SGST{' '}
                      {formatErpInr(pvJobWorkGstPreview.sgst_inr)} (2.5% + 2.5%)
                    </>
                  )}
                </p>
              </div>
            ) : null}
            <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55 sm:col-span-2">
              Notes
              <textarea className={`${erpInputCls} mt-1 min-h-[72px] py-2`} value={pvForm.narration} onChange={(e) => setPvForm({ ...pvForm, narration: e.target.value })} />
            </label>
          </div>
          <button type="button" className={erpBtnPrimary} disabled={busy} onClick={() => void savePurchase()}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
            {pvForm.metal_type === 'GENERAL' || pvForm.metal_type === 'OTHER'
              ? 'Save purchase'
              : 'Save purchase & generate PV'}
          </button>

          {purchaseVouchers.length > 0 ? (
            <div className="space-y-2 border-t border-[var(--color-slate-700,#e8e4df)] pt-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-[var(--color-jewelry-black,#1a1814)]/55">
                Purchase vouchers
              </p>
              <div className="space-y-1.5">
                {purchaseVouchers.slice(0, 20).map((pv) => (
                  <div
                    key={pv.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--color-slate-700,#e8e4df)] bg-white px-3 py-2"
                  >
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-2 font-semibold text-[var(--color-jewelry-black,#1a1814)]">
                        {pv.pv_number}
                        {pv.purchased_as_job_work ? (
                          <span className="rounded-md bg-violet-100 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-violet-900">
                            Job work 5%
                          </span>
                        ) : null}
                      </p>
                      <p className="text-[11px] text-[var(--color-jewelry-black,#1a1814)]/55">
                        {formatPvDisplaySummary(
                          {
                            customer_name: pv.customer_name,
                            vendor_name: pv.vendor_name,
                            metal_type: pv.metal_type,
                            pv_category: pv.pv_category,
                            style_code: pv.style_code,
                            sku: pv.sku,
                            status: pv.status,
                            weight_kg: pv.weight_kg,
                            pending_weight_kg: pv.pending_weight_kg,
                            pv_lines: pv.pv_lines,
                          },
                          { includeVendor: true, includePending: true },
                        )}
                        {' · '}
                        {formatErpDateDdMmYyyy(pv.entry_date)}
                      </p>
                      {pv.customer_mobile || pv.customer_gstin ? (
                        <p className="text-[10px] text-emerald-800">
                          {pv.customer_mobile ? pv.customer_mobile : ''}
                          {pv.customer_mobile && pv.customer_gstin ? ' · ' : ''}
                          {pv.customer_gstin ? `GSTIN ${pv.customer_gstin}` : ''}
                        </p>
                      ) : null}
                    </div>
                    {canDeleteRecords ? (
                    <button
                      type="button"
                      className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 text-xs font-semibold text-rose-700 disabled:opacity-50"
                      disabled={busy}
                      onClick={() => void deletePurchaseVoucher(pv.id, pv.pv_number)}
                    >
                      <Trash2 className="size-3.5" />
                      Delete
                    </button>
                    ) : null}
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      )}

      {tab === 'expense' && (
        <div className={`${erpCardCls} space-y-4`}>
          <p className="text-sm font-semibold text-[var(--color-jewelry-black,#1a1814)]">
            Expenses, staff salary &amp; advances
          </p>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
              Date
              <ErpDateInput
                className={`${erpInputCls} mt-1`}
                value={expenseForm.entry_date}
                onChange={(v) => setExpenseForm({ ...expenseForm, entry_date: v })}
                disabled={dateLocked}
                title={dateLockTitle}
              />
              {dateLocked ? (
                <span className="mt-1 block text-[10px] text-[var(--color-jewelry-black,#1a1814)]/45">
                  Today’s date — only an ERP admin can change it
                </span>
              ) : null}
            </label>
            <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
              Type
              <select className={`${erpInputCls} mt-1`} value={expenseForm.entry_type} onChange={(e) => setExpenseForm({ ...expenseForm, entry_type: e.target.value as typeof expenseForm.entry_type })}>
                <option value="expense">Expense (food, rent…)</option>
                <option value="salary">Salary / staff payment</option>
                <option value="payment_out">Other payment out</option>
              </select>
            </label>
            <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
              Amount (₹)
              <input className={`${erpInputCls} mt-1 tabular-nums`} value={expenseForm.amount_inr} onChange={(e) => setExpenseForm({ ...expenseForm, amount_inr: e.target.value.replace(/[^\d.]/g, '') })} />
            </label>
            <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
              Employee
              <select className={`${erpInputCls} mt-1`} value={expenseForm.employee_id} onChange={(e) => setExpenseForm({ ...expenseForm, employee_id: e.target.value })}>
                <option value="">— Not linked —</option>
                {employees.map((emp) => (
                  <option key={emp.id} value={emp.id}>{emp.name}</option>
                ))}
              </select>
            </label>
            <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
              Party / description
              <input className={`${erpInputCls} mt-1`} value={expenseForm.counterparty_name} onChange={(e) => setExpenseForm({ ...expenseForm, counterparty_name: e.target.value })} />
            </label>
            <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
              Payment mode
              <select className={`${erpInputCls} mt-1`} value={expenseForm.payment_mode} onChange={(e) => setExpenseForm({ ...expenseForm, payment_mode: e.target.value })}>
                {PAYMENT_MODES.map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
            </label>
            <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55 sm:col-span-2">
              Notes
              <textarea className={`${erpInputCls} mt-1 min-h-[72px] py-2`} value={expenseForm.narration} onChange={(e) => setExpenseForm({ ...expenseForm, narration: e.target.value })} />
            </label>
          </div>
          <div className="flex flex-wrap items-end gap-2 border-t border-[var(--color-slate-700,#e8e4df)] pt-3">
            <input className={`${erpInputCls} min-w-[160px] flex-1`} placeholder="New employee name" value={newEmployeeName} onChange={(e) => setNewEmployeeName(e.target.value)} />
            <button type="button" className={erpBtnGhost} onClick={() => void addEmployee()}>
              <Plus className="size-4" />
              Add employee
            </button>
          </div>
          <button type="button" className={erpBtnPrimary} disabled={busy} onClick={() => void saveExpense()}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
            Save entry
          </button>
        </div>
      )}

      {tab === 'import' && (
        <div className={`${erpCardCls} space-y-4`}>
          <p className="flex items-center gap-2 text-sm font-semibold text-[var(--color-jewelry-black,#1a1814)]">
            <BookMarked className="size-4 text-blue-700" />
            Import bank sheet (.xlsx / .csv)
          </p>
          {laneMode ? (
            <p className="text-xs font-medium text-emerald-800">
              Jainav lane — entries go to lane ledger only (hidden from normal ledger).
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={erpBtnGhost} onClick={() => void downloadSample()}>
              <Download className="size-4" />
              Sample sheet
            </button>
            <button
              type="button"
              className={`${erpBtnPrimary} bg-blue-600 hover:opacity-90`}
              disabled={busy}
              onClick={() => fileRef.current?.click()}
            >
              {busy ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}
              Upload bank file
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) void onImportFile(f)
              }}
            />
          </div>

          {importFiles.map((file) => {
            const selectedCount = file.rows.filter((r) => r.import !== false && !r.skip).length
            const allSelected = file.rows.length > 0 && file.rows.every((r) => r.duplicate || (r.import !== false && !r.skip))
            return (
              <div key={file.id} className="space-y-3 rounded-2xl border border-blue-200 bg-blue-50/40 p-3">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 items-start gap-3">
                    <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-white ring-1 ring-blue-200">
                      <FileSpreadsheet className="size-5 text-blue-800" aria-hidden />
                    </div>
                    <div className="min-w-0">
                      <p className="break-all text-sm font-semibold text-[#1a1814]">{file.fileName}</p>
                      <p className="mt-0.5 text-[11px] text-[#1a1814]/70">
                        Uploaded {formatErpDateTime(file.uploadedAt)}
                        {file.bankName ? ` · ${file.bankName}` : ''}
                        {` · ${file.rows.length} row(s)`}
                        {file.duplicateCount > 0 ? ` · ${file.duplicateCount} duplicate(s)` : ''}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-white px-3 text-xs font-semibold text-rose-800"
                    disabled={busy}
                    onClick={() => void discardImportFile(file.id, file.fileName)}
                  >
                    <Trash2 className="size-3.5" />
                    Remove file
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className={`${erpBtnGhost} min-h-[40px] text-xs`}
                    onClick={() => setFileRowsSelected(file.id, !allSelected)}
                  >
                    {allSelected ? 'Deselect all' : 'Select all'}
                  </button>
                  <button
                    type="button"
                    className={`${erpBtnGhost} min-h-[40px] text-xs`}
                    disabled={busy || selectedCount === 0}
                    onClick={() => markFileSelectedSuspense(file.id)}
                  >
                    Mark selected suspense
                  </button>
                  <button
                    type="button"
                    className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-rose-200 bg-white px-3 text-xs font-semibold text-rose-800 disabled:opacity-50"
                    disabled={busy}
                    onClick={() => void deleteFileRows(file.id, 'selected')}
                  >
                    Delete selected
                  </button>
                  <button
                    type="button"
                    className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-rose-200 bg-white px-3 text-xs font-semibold text-rose-800 disabled:opacity-50"
                    disabled={busy}
                    onClick={() => void deleteFileRows(file.id, 'unselected')}
                  >
                    Delete unselected
                  </button>
                  <button
                    type="button"
                    className={`${erpBtnPrimary} ml-auto min-h-[40px] text-xs`}
                    disabled={busy || selectedCount === 0}
                    onClick={() => void commitImportFile(file.id)}
                  >
                    {busy ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
                    Import selected ({selectedCount})
                  </button>
                </div>

                <div className="overflow-x-auto rounded-xl border border-[var(--color-slate-700,#e8e4df)] bg-white">
                  <table className="min-w-[1080px] text-left text-xs">
                    <thead className="bg-[var(--color-slate-900,#f7f4ef)] text-[10px] font-bold uppercase text-[var(--color-jewelry-black,#1a1814)]/55">
                      <tr>
                        <th className="px-2 py-2">
                          <label className="inline-flex items-center gap-2">
                            <input
                              type="checkbox"
                              className="size-5 cursor-pointer accent-emerald-700"
                              checked={allSelected}
                              onChange={(e) => setFileRowsSelected(file.id, e.target.checked)}
                              aria-label="Select all rows"
                            />
                            Import
                          </label>
                        </th>
                        <th className="px-2 py-2">Date</th>
                        <th className="min-w-[12.25rem] px-2 py-2">Type</th>
                        <th className="px-2 py-2 text-right">Amount</th>
                        <th className="px-2 py-2">Party / narration</th>
                        <th className="px-2 py-2">UTR / ref</th>
                        <th className="px-2 py-2">Customer</th>
                      </tr>
                    </thead>
                    <tbody>
                      {file.rows.map((row, idx) => (
                        <tr
                          key={`${file.id}-${row.row_index}-${idx}`}
                          className={`border-t border-[var(--color-slate-700,#e8e4df)]/60 ${
                            row.duplicate ? 'bg-amber-50/80' : ''
                          }`}
                        >
                          <td className="px-2 py-2">
                            <input
                              type="checkbox"
                              className="size-5 cursor-pointer accent-emerald-700 disabled:opacity-40"
                              checked={row.import !== false && !row.skip}
                              disabled={!!row.duplicate}
                              onChange={(e) => updatePreviewRow(file.id, idx, { import: e.target.checked })}
                            />
                            {row.duplicate ? (
                              <span className="ml-1 text-[10px] font-semibold text-amber-800">Dup</span>
                            ) : null}
                          </td>
                          <td className="px-2 py-2">
                            <ErpDateInput
                              className={`${erpInputCls} min-w-[120px] py-1.5 text-xs`}
                              value={row.entry_date}
                              onChange={(v) => updatePreviewRow(file.id, idx, { entry_date: v })}
                            />
                          </td>
                          <td className="px-2 py-2">
                            <ImportEntryTypeToggle
                              value={row.entry_type}
                              onChange={(entry_type) => updatePreviewRow(file.id, idx, { entry_type })}
                            />
                          </td>
                          <td className="px-2 py-2 text-right">
                            <input
                              className={`${erpInputCls} w-24 py-1.5 text-right text-xs tabular-nums`}
                              value={String(row.amount_inr)}
                              onChange={(e) =>
                                updatePreviewRow(file.id, idx, {
                                  amount_inr: Number(e.target.value.replace(/[^\d.]/g, '')) || 0,
                                })
                              }
                            />
                          </td>
                          <td className="px-2 py-2">
                            <input
                              className={`${erpInputCls} mb-1 min-w-[180px] py-1.5 text-xs`}
                              value={row.counterparty_name}
                              placeholder="Party name"
                              onChange={(e) => updatePreviewRow(file.id, idx, { counterparty_name: e.target.value })}
                            />
                            <input
                              className={`${erpInputCls} min-w-[180px] py-1.5 text-xs`}
                              value={row.narration}
                              placeholder="Narration"
                              onChange={(e) => updatePreviewRow(file.id, idx, { narration: e.target.value })}
                            />
                          </td>
                          <td className="px-2 py-2">
                            <input
                              className={`${erpInputCls} min-w-[100px] py-1.5 text-xs`}
                              value={row.reference_no}
                              onChange={(e) => updatePreviewRow(file.id, idx, { reference_no: e.target.value })}
                            />
                          </td>
                          <td className="px-2 py-2">
                            <ImportCustomerSearch
                              customerId={row.customer_id}
                              customerName={row.customer_name}
                              onPick={(next) => updatePreviewRow(file.id, idx, next)}
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )
          })}

          {importBatches.length > 0 ? (
            <div className="space-y-2 border-t border-[var(--color-slate-700,#e8e4df)] pt-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-[var(--color-jewelry-black,#1a1814)]/55">
                Uploaded bank imports
              </p>
              <div className="space-y-1.5">
                {importBatches.map((b) => (
                  <div
                    key={b.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--color-slate-700,#e8e4df)] bg-white px-3 py-2"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-[var(--color-jewelry-black,#1a1814)]">
                        {b.file_name}
                      </p>
                      <p className="text-[11px] text-[var(--color-jewelry-black,#1a1814)]/55">
                        {b.live_count ?? b.row_count} entries · uploaded {formatErpDateTime(b.created_at)}
                      </p>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        className={erpBtnGhost}
                        onClick={() => {
                          setLastBatchId(b.id)
                          setTab('entries')
                        }}
                      >
                        View entries
                      </button>
                      {canDeleteRecords ? (
                      <button
                        type="button"
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 text-xs font-semibold text-rose-700 disabled:opacity-50"
                        disabled={busy}
                        onClick={() => void deleteImportBatch(b.id, b.file_name)}
                      >
                        <Trash2 className="size-3.5" />
                        Delete
                      </button>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      )}

      {tab === 'daybook' && (
        <div className={`${erpCardCls} space-y-3`}>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <p className="text-sm font-semibold text-[var(--color-jewelry-black,#1a1814)]">Day book</p>
            <div className="flex flex-wrap items-center gap-2">
              {!laneMode ? (
                <button
                  type="button"
                  className={`${erpBtnPrimary} inline-flex min-h-[40px] items-center gap-1.5 text-xs`}
                  disabled={busy || !dayBookRows.length}
                  onClick={() => void exportDaybookToTally()}
                >
                  <Upload className="size-4" />
                  Export to Tally
                </button>
              ) : null}
              <button
                type="button"
                className={`${erpBtnGhost} inline-flex min-h-[40px] items-center gap-1.5 text-xs`}
                disabled={busy || !dayBookRows.length}
                onClick={() => void exportDaybook('csv', 'detail')}
              >
                <FileSpreadsheet className="size-4" />
                Excel · detail
              </button>
              <button
                type="button"
                className={`${erpBtnGhost} inline-flex min-h-[40px] items-center gap-1.5 text-xs`}
                disabled={busy || !dayBookRows.length}
                onClick={() => void exportDaybook('csv', 'summary')}
              >
                <FileSpreadsheet className="size-4" />
                Excel · summary
              </button>
              <button
                type="button"
                className={`${erpBtnGhost} inline-flex min-h-[40px] items-center gap-1.5 text-xs`}
                disabled={busy || !dayBookRows.length}
                onClick={() => void exportDaybook('pdf')}
              >
                <Download className="size-4" />
                PDF
              </button>
              <button type="button" className={erpBtnGhost} disabled={busy} onClick={() => void reload()}>
                Refresh
              </button>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55 sm:col-span-2">
              Date
              <ErpDateInput className={`${erpInputCls} mt-1`} value={dayBookDate} onChange={setDayBookDate} />
            </label>
            <label className="flex min-h-[44px] items-center gap-2 text-xs text-[var(--color-jewelry-black,#1a1814)]">
              <input
                type="checkbox"
                className="size-4 rounded border-[var(--color-slate-700,#e8e4df)]"
                checked={dayBookUnassignedOnly}
                onChange={(e) => setDayBookUnassignedOnly(e.target.checked)}
              />
              Unassigned only
            </label>
          </div>
          {showShopOpeningSetup ? (
            <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/30 p-3">
              <p className="text-xs font-semibold text-[#1a1814]">Shop opening</p>
              <p className="mt-2 text-[11px] text-[var(--color-jewelry-black,#1a1814)]/50">No shop opening saved yet.</p>
              <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
                  Opening ₹
                  <input
                    className={`${erpInputCls} mt-1 tabular-nums`}
                    inputMode="decimal"
                    value={shopOpeningInr}
                    onChange={(e) => setShopOpeningInr(e.target.value.replace(/[^\d.-]/g, ''))}
                    placeholder="0"
                  />
                </label>
                <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
                  Opening metal (g)
                  <input
                    className={`${erpInputCls} mt-1 tabular-nums`}
                    inputMode="decimal"
                    value={shopOpeningGm}
                    onChange={(e) => setShopOpeningGm(e.target.value.replace(/[^\d.]/g, ''))}
                    placeholder="e.g. 1000"
                  />
                </label>
                <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
                  Metal meaning
                  <select
                    className={`${erpInputCls} mt-1`}
                    value={shopOpeningSide}
                    onChange={(e) => setShopOpeningSide(e.target.value as 'hold' | 'owe')}
                  >
                    <option value="hold">Shop holds (you owe customers)</option>
                    <option value="owe">Customers owe shop</option>
                  </select>
                </label>
                <div className="flex flex-wrap items-end gap-2">
                  <button type="button" className={erpBtnPrimary} disabled={busy} onClick={() => void saveShopOpening()}>
                    Save opening
                  </button>
                </div>
              </div>
            </div>
          ) : null}
          {showShopOpeningJainav ? (
            <div className="rounded-xl border border-amber-200/80 bg-amber-50/40 p-3">
              <p className="text-xs font-semibold text-[#1a1814]">Shop opening (Jainav)</p>
              {dayBook?.summary.shop_opening ? (
                <p className="mt-2 text-[11px] font-medium text-[#1a1814]">
                  Active from {formatErpDateDdMmYyyy(dayBook.summary.shop_opening.opening_date)}:{' '}
                  {formatErpInr(dayBook.summary.shop_opening.opening_inr)} ·{' '}
                  {formatMetalGm(Math.abs(dayBook.summary.shop_opening.opening_metal_gm || 0)) || '0.000 g'}
                  {dayBook.summary.shop_opening.opening_metal_gm < 0
                    ? ' (shop holds)'
                    : dayBook.summary.shop_opening.opening_metal_gm > 0
                      ? ' (customers owe)'
                      : ''}
                </p>
              ) : null}
              <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
                  Opening ₹
                  <input
                    className={`${erpInputCls} mt-1 tabular-nums`}
                    inputMode="decimal"
                    value={shopOpeningInr}
                    onChange={(e) => setShopOpeningInr(e.target.value.replace(/[^\d.-]/g, ''))}
                    placeholder="0"
                  />
                </label>
                <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
                  Opening metal (g)
                  <input
                    className={`${erpInputCls} mt-1 tabular-nums`}
                    inputMode="decimal"
                    value={shopOpeningGm}
                    onChange={(e) => setShopOpeningGm(e.target.value.replace(/[^\d.]/g, ''))}
                    placeholder="e.g. 1000"
                  />
                </label>
                <label className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
                  Metal meaning
                  <select
                    className={`${erpInputCls} mt-1`}
                    value={shopOpeningSide}
                    onChange={(e) => setShopOpeningSide(e.target.value as 'hold' | 'owe')}
                  >
                    <option value="hold">Shop holds (you owe customers)</option>
                    <option value="owe">Customers owe shop</option>
                  </select>
                </label>
                <div className="flex flex-wrap items-end gap-2">
                  <button type="button" className={erpBtnPrimary} disabled={busy} onClick={() => void saveShopOpening()}>
                    Update opening
                  </button>
                  <button type="button" className={erpBtnGhost} disabled={busy} onClick={() => void deleteShopOpening()}>
                    Delete
                  </button>
                </div>
              </div>
            </div>
          ) : null}
          <div className={`grid gap-2 ${daybookMetalView ? 'sm:grid-cols-2 lg:grid-cols-4' : 'sm:grid-cols-3'}`}>
            {daybookMetalView ? (
              <>
                <div className="rounded-xl border border-[var(--color-slate-700,#e8e4df)] px-3 py-2">
                  <p className="text-[10px] font-bold uppercase text-[var(--color-jewelry-black,#1a1814)]/45">Opening ₹</p>
                  <p className="font-bold tabular-nums text-[var(--color-jewelry-black,#1a1814)]">
                    {formatErpInr(dayBook?.summary.opening_balance_inr ?? 0)}
                  </p>
                </div>
                <div className="rounded-xl border border-[var(--color-slate-700,#e8e4df)] px-3 py-2">
                  <p className="text-[10px] font-bold uppercase text-[var(--color-jewelry-black,#1a1814)]/45">Opening metal</p>
                  <p className="font-bold tabular-nums text-[var(--color-jewelry-black,#1a1814)]">
                    {formatMetalGm(dayBook?.summary.opening_balance_metal_gm ?? 0) || '0.000 g'}
                  </p>
                </div>
                <div className="rounded-xl border border-[var(--color-slate-700,#e8e4df)] px-3 py-2">
                  <p className="text-[10px] font-bold uppercase text-[var(--color-jewelry-black,#1a1814)]/45">Metal in</p>
                  <p className="font-bold tabular-nums text-[var(--color-jewelry-black,#1a1814)]">
                    {formatMetalGm(dayBookLedger.creditMetal) || '0.000 g'}
                  </p>
                </div>
                <div className="rounded-xl border border-[var(--color-slate-700,#e8e4df)] px-3 py-2">
                  <p className="text-[10px] font-bold uppercase text-[var(--color-jewelry-black,#1a1814)]/45">Metal out</p>
                  <p className="font-bold tabular-nums text-[var(--color-jewelry-black,#1a1814)]">
                    {formatMetalGm(dayBookLedger.debitMetal) || '0.000 g'}
                  </p>
                </div>
              </>
            ) : null}
            <div className="rounded-xl border border-[var(--color-slate-700,#e8e4df)] px-3 py-2">
              <p className="text-[10px] font-bold uppercase text-[var(--color-jewelry-black,#1a1814)]/45">Debit ₹</p>
              <p className="font-bold tabular-nums text-[var(--color-jewelry-black,#1a1814)]">
                {formatErpInr(dayBookLedger.debit)}
              </p>
            </div>
            <div className="rounded-xl border border-[var(--color-slate-700,#e8e4df)] px-3 py-2">
              <p className="text-[10px] font-bold uppercase text-[var(--color-jewelry-black,#1a1814)]/45">Credit ₹</p>
              <p className="font-bold tabular-nums text-[var(--color-jewelry-black,#1a1814)]">
                {formatErpInr(dayBookLedger.credit)}
              </p>
            </div>
            <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/40 px-3 py-2">
              <p className="text-[10px] font-bold uppercase text-emerald-800/70">Closing ₹</p>
              <p className="font-bold tabular-nums text-emerald-900">
                {formatErpInr(dayBookLedger.balance)}
              </p>
            </div>
            {daybookMetalView ? (
              <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/40 px-3 py-2">
                <p className="text-[10px] font-bold uppercase text-emerald-800/70">Closing metal</p>
                <p className="font-bold tabular-nums text-emerald-900">
                  {formatMetalGm(dayBookLedger.balanceMetal) || '0.000 g'}
                </p>
              </div>
            ) : null}
          </div>
          <div className="overflow-x-auto rounded-xl border border-[var(--color-slate-700,#e8e4df)]">
            <table className="min-w-full text-left text-xs">
              <thead className="bg-[var(--color-slate-900,#f7f4ef)] text-[10px] font-bold uppercase text-[var(--color-jewelry-black,#1a1814)]/55">
                <tr>
                  <th className="px-3 py-2.5">Date</th>
                  <th className="px-3 py-2.5">Type</th>
                  <th className="px-3 py-2.5">Customer / party</th>
                  <th className="px-3 py-2.5">Mode</th>
                  <th className="px-3 py-2.5">Reference</th>
                  <th className="hidden px-3 py-2.5 text-right sm:table-cell">Debit</th>
                  <th className="hidden px-3 py-2.5 text-right sm:table-cell">Credit</th>
                  <th className="px-3 py-2.5 text-right">Balance</th>
                  {daybookMetalView ? (
                    <th className="hidden px-3 py-2.5 text-right md:table-cell">Metal bal.</th>
                  ) : null}
                  <th className="px-3 py-2.5 w-20" />
                </tr>
              </thead>
              <tbody>
                {dayBookRows.length === 0 ? (
                  <tr>
                    <td colSpan={daybookMetalView ? 10 : 9} className="px-3 py-8 text-center text-[var(--color-jewelry-black,#1a1814)]/45">
                      No entries on this date.
                    </td>
                  </tr>
                ) : (
                  dayBookRows.map((row) => (
                    <tr key={row.row_key} className="border-t border-[var(--color-slate-700,#e8e4df)]/60">
                      <td className="whitespace-nowrap px-3 py-2.5">
                        {formatErpDateDdMmYyyy(row.entry_date) || row.entry_date}
                      </td>
                      <td className="px-3 py-2.5">
                        <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold uppercase text-emerald-800">
                          {formatLedgerTransactionKind(row.kind)}
                        </span>
                      </td>
                      <td className="max-w-[160px] truncate px-3 py-2.5">{row.customer_name || '—'}</td>
                      <td className="px-3 py-2.5 uppercase">{row.payment_mode || '—'}</td>
                      <td className="max-w-[120px] truncate px-3 py-2.5">{row.reference || '—'}</td>
                      <td className="hidden whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-[var(--color-jewelry-black,#1a1814)] sm:table-cell">
                        {formatLedgerDebitCell(
                          {
                            debit_inr: row.debit_inr,
                            debit_metal_gm: row.debit_metal_gm,
                            weight_gm: row.weight_gm,
                            source: row.source,
                            rupee_only_debit: row.rupee_only_debit,
                            metal_ledger_mode: row.metal_ledger_mode,
                            shadow_bill_id: row.shadow_bill_id,
                            kind: row.kind,
                          },
                          { laneLedger: daybookMetalView, splitMetalColumn: daybookMetalView },
                        )}
                      </td>
                      <td className="hidden whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-[var(--color-jewelry-black,#1a1814)] sm:table-cell">
                        {formatLedgerVirtualMetalCredit({
                          virtual_metal_inr: row.virtual_metal_inr,
                          virtual_metal_show_inr_credit: row.virtual_metal_show_inr_credit,
                          credit: row.credit_inr,
                          weight_gm: row.weight_gm,
                          credit_metal_gm: row.credit_metal_gm,
                        })}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums text-[var(--color-jewelry-black,#1a1814)]">
                        {formatLedgerBalanceCell(row.balance_inr, row.balance_metal_gm, {
                          laneLedger: daybookMetalView,
                          splitMetalColumn: daybookMetalView,
                        })}
                      </td>
                      {daybookMetalView ? (
                        <td className="hidden whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-[var(--color-jewelry-black,#1a1814)] md:table-cell">
                          {formatMetalGm(row.balance_metal_gm) || '—'}
                        </td>
                      ) : null}
                      <td className="px-2 py-2">
                        <div className="flex flex-col gap-1 sm:flex-row sm:items-center">
                          {metalLedgerShop &&
                          !laneMode &&
                          (row.bill_id || row.ledger_entry_id) &&
                          ((row.debit_inr ?? 0) >= 0.01 || (row.credit_inr ?? 0) >= 0.01) &&
                          (row.debit_metal_gm ?? 0) <= 0 &&
                          !(row.weight_gm && row.weight_gm > 0 && row.virtual_metal_inr) ? (
                            <button
                              type="button"
                              disabled={busy}
                              className="rounded-lg border border-emerald-300 bg-emerald-50 px-1.5 py-1 text-[9px] font-semibold text-emerald-900"
                              onClick={() => void daybookConvertInrToMetal(row)}
                            >
                              ₹→metal
                            </button>
                          ) : null}
                          {metalLedgerShop &&
                          !laneMode &&
                          (row.bill_id || row.ledger_entry_id) &&
                          ((row.debit_metal_gm ?? 0) > 0 ||
                            (row.weight_gm &&
                              row.weight_gm > 0 &&
                              (row.debit_inr ?? 0) < 0.01 &&
                              (row.credit_inr ?? 0) < 0.01 &&
                              !row.virtual_metal_inr)) ? (
                            <button
                              type="button"
                              disabled={busy}
                              className="rounded-lg border border-[var(--color-slate-700,#e8e4df)] bg-white px-1.5 py-1 text-[9px] font-semibold text-[#1a1814]"
                              onClick={() => void daybookRevertMetalToInr(row)}
                            >
                              metal→₹
                            </button>
                          ) : null}
                          {laneMode && row.source === 'shadow_bill' && row.shadow_bill_id ? (
                            <button
                              type="button"
                              disabled={busy}
                              className="rounded-lg border border-emerald-300 bg-emerald-50 px-1.5 py-1 text-[9px] font-semibold text-emerald-900"
                              onClick={() =>
                                void convertShadowBillLedgerMode(row.shadow_bill_id!, !row.metal_ledger_mode)
                              }
                            >
                              {row.metal_ledger_mode ? '₹ only' : 'Metal+MC'}
                            </button>
                          ) : null}
                          {!laneMode && metalLedgerShop && row.bill_id && row.source === 'bill' ? (
                            <button
                              type="button"
                              disabled={busy}
                              className="rounded-lg border border-emerald-300 bg-emerald-50 px-1.5 py-1 text-[9px] font-semibold text-emerald-900"
                              onClick={() =>
                                void convertOfficialBillLedgerMode(row.bill_id!, !row.metal_ledger_mode)
                              }
                            >
                              {row.metal_ledger_mode ? '₹ only' : 'Metal+MC'}
                            </button>
                          ) : null}
                          {canDeleteRecords &&
                          (row.bill_id || row.ledger_entry_id || row.shadow_bill_id) ? (
                            <button
                              type="button"
                              className="rounded-lg p-1.5 text-rose-500 hover:bg-rose-50"
                              onClick={() => void removeDaybookRow(row)}
                              aria-label="Delete"
                            >
                              <Trash2 className="size-4" />
                            </button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'report' ? (
        <ErpLedgerReportsPanel
          laneMode={laneMode}
          defaultFrom={from}
          defaultTo={to}
          onOpenCustomerLedger={(customerId) => {
            setFocusCustomerId(customerId)
            setTab('customer')
          }}
        />
      ) : null}
    </div>
  )
}
