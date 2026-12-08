'use client'

import { useEffect, useMemo, useState } from 'react'
import axios from '@/lib/axios'
import { Loader2, X } from 'lucide-react'
import {
  erpBtnGhost,
  erpBtnPrimary,
  erpErr,
  erpInputCls,
  type ErpCustomer,
} from '@/components/reseller/erp/erp-ui'
import { ErpBillingSuggestField } from '@/components/reseller/erp/ErpBillingSuggestField'

type NarrationRow = { id: number; label: string }
type StaffRow = { id: number; displayName: string }

export type ApprovalIssueConfirm = {
  narration: string
  item_customer_name?: string
  staff_name?: string
}

function buildApprovalNarration(base: string, itemCustomer?: string, staffName?: string): string {
  let out = base.trim()
  const cust = String(itemCustomer || '').trim()
  if (cust) out = `${out} ${cust}'s item`.replace(/\s+/g, ' ').trim()
  const staff = String(staffName || '').trim()
  if (staff) out = `${out} ${staff}`.replace(/\s+/g, ' ').trim()
  return out.slice(0, 255)
}

export function ErpApprovalIssueModal({
  open,
  estimateLabel,
  busy,
  onClose,
  onConfirm,
}: {
  open: boolean
  estimateLabel: string
  busy?: boolean
  onClose: () => void
  onConfirm: (payload: ApprovalIssueConfirm) => void
}) {
  const [options, setOptions] = useState<NarrationRow[]>([])
  const [value, setValue] = useState('')
  const [loadErr, setLoadErr] = useState('')
  const [customers, setCustomers] = useState<ErpCustomer[]>([])
  const [customerQ, setCustomerQ] = useState('')
  const [itemCustomer, setItemCustomer] = useState<ErpCustomer | null>(null)
  const [staff, setStaff] = useState<StaffRow[]>([])
  const [staffName, setStaffName] = useState('')

  useEffect(() => {
    if (!open) return
    setValue('')
    setLoadErr('')
    setCustomerQ('')
    setItemCustomer(null)
    setStaffName('')
    void axios
      .get<{ options: NarrationRow[] }>('/api/reseller/erp/approval-narrations')
      .then((res) => setOptions(res.data.options || []))
      .catch((e) => setLoadErr(erpErr(e)))
    void axios
      .get<{ operators: { id: number; displayName: string }[] }>('/api/reseller/erp/operators')
      .then((res) =>
        setStaff((res.data.operators || []).map((o) => ({ id: o.id, displayName: o.displayName }))),
      )
      .catch(() => setStaff([]))
  }, [open])

  useEffect(() => {
    if (!open) return
    const t = setTimeout(() => {
      void axios
        .get<{ customers: ErpCustomer[] }>('/api/reseller/erp/customers', {
          params: customerQ.trim() ? { q: customerQ.trim() } : {},
        })
        .then((res) => setCustomers(res.data.customers || []))
        .catch(() => setCustomers([]))
    }, 200)
    return () => clearTimeout(t)
  }, [open, customerQ])

  const labels = options.map((o) => o.label)
  const match = labels.find((l) => l.trim().toLowerCase() === value.trim().toLowerCase())
  const staffLabels = useMemo(() => staff.map((s) => s.displayName).filter(Boolean), [staff])
  const customerLabels = useMemo(
    () =>
      customers.slice(0, 12).map((c) => (c.mobile ? `${c.name} · ${c.mobile}` : c.name)).filter(Boolean),
    [customers],
  )

  const preview = match
    ? buildApprovalNarration(match, itemCustomer?.name, staffName || undefined)
    : ''

  if (!open) return null

  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/40 p-3 sm:items-center">
      <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-[var(--color-slate-700,#e8e4df)] bg-white p-4 shadow-xl">
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-[#1a1814]">Issue as approval</p>
            <p className="mt-0.5 text-xs leading-relaxed text-[#1a1814]/70">
              {estimateLabel} — stock will leave inventory until you return this to an estimate or convert it to a
              sales bill.
            </p>
          </div>
          <button
            type="button"
            className="inline-flex size-9 items-center justify-center rounded-lg text-[#1a1814]"
            onClick={onClose}
            aria-label="Close"
          >
            <X className="size-4" />
          </button>
        </div>
        {loadErr ? <p className="mb-2 text-xs text-rose-700">{loadErr}</p> : null}

        <label className="mb-3 block text-xs font-medium text-[#1a1814]">
          Narration
          <div className="mt-1">
            <ErpBillingSuggestField
              value={value}
              placeholder="Type to search narration…"
              options={labels}
              autoFocus
              emptyText="No matching narration — add one in Estimate narrations"
              onChange={setValue}
              onCommit={(v) => setValue(v)}
            />
          </div>
        </label>

        <label className="mb-3 block text-xs font-medium text-[#1a1814]">
          Item belongs to (optional)
          <div className="mt-1">
            <ErpBillingSuggestField
              value={itemCustomer ? itemCustomer.name : customerQ}
              placeholder="Customer whose item this is…"
              options={customerLabels}
              emptyText="No matching customer"
              inputClassName={erpInputCls}
              onChange={(v) => {
                setCustomerQ(v)
                setItemCustomer(null)
              }}
              onCommit={(v) => {
                const raw = v.trim()
                const found =
                  customers.find((c) => {
                    const label = c.mobile ? `${c.name} · ${c.mobile}` : c.name
                    return label.toLowerCase() === raw.toLowerCase() || c.name.toLowerCase() === raw.toLowerCase()
                  }) || null
                if (found) {
                  setItemCustomer(found)
                  setCustomerQ('')
                } else {
                  setItemCustomer(null)
                  setCustomerQ(raw)
                }
              }}
            />
          </div>
          {itemCustomer ? (
            <button
              type="button"
              className="mt-1 text-[11px] font-semibold text-rose-600"
              onClick={() => {
                setItemCustomer(null)
                setCustomerQ('')
              }}
            >
              Clear customer
            </button>
          ) : null}
        </label>

        <label className="mb-3 block text-xs font-medium text-[#1a1814]">
          Staff responsible (optional)
          <div className="mt-1">
            <ErpBillingSuggestField
              value={staffName}
              placeholder="Type or pick staff…"
              options={staffLabels}
              emptyText="No matching staff"
              inputClassName={erpInputCls}
              onChange={setStaffName}
              onCommit={(v) => {
                const hit = staffLabels.find((s) => s.toLowerCase() === v.trim().toLowerCase())
                setStaffName(hit || v.trim())
              }}
            />
          </div>
        </label>

        {preview ? (
          <p className="mb-4 rounded-xl border border-[var(--color-slate-700,#e8e4df)] bg-[var(--color-slate-900,#f7f4ef)] px-3 py-2 text-xs text-[#1a1814]">
            {preview}
          </p>
        ) : null}

        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={erpBtnGhost} onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button
            type="button"
            className={erpBtnPrimary}
            disabled={busy || !match}
            onClick={() =>
              match &&
              onConfirm({
                narration: match,
                item_customer_name: itemCustomer?.name || undefined,
                staff_name: staffName.trim() || undefined,
              })
            }
          >
            {busy ? <Loader2 className="size-4 animate-spin" /> : null}
            Issue GAI
          </button>
        </div>
      </div>
    </div>
  )
}

export { buildApprovalNarration }
