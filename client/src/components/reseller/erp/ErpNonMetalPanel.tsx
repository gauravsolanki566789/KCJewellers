'use client'

import { useCallback, useEffect, useState } from 'react'
import axios from '@/lib/axios'
import { useErpOperator } from '@/context/ErpOperatorContext'
import { erpBtnGhost, erpBtnPrimary, erpInputCls } from '@/components/reseller/erp/erp-ui'

type Kind = {
  id: number
  name: string
  opening_gm: number
  received_gm: number
  issued_gm: number
  in_stock_gm: number
  closing_gm: number
}

export function ErpNonMetalPanel() {
  const { shadowUnlocked } = useErpOperator()
  const [kinds, setKinds] = useState<Kind[]>([])
  const [openName, setOpenName] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [opening, setOpening] = useState('')
  const [err, setErr] = useState('')

  const load = useCallback(async () => {
    try {
      const res = await axios.get<{ kinds: Kind[] }>('/api/reseller/erp/non-metal')
      setKinds(res.data.kinds || [])
    } catch {
      setErr('Could not load non-metal stock')
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function saveKind() {
    setErr('')
    try {
      const existing = kinds.find((k) => k.name.toLowerCase() === name.trim().toLowerCase())
      await axios.post('/api/reseller/erp/non-metal', {
        id: existing?.id,
        name: name.trim(),
        opening_gm: opening,
      })
      setName('')
      setOpening('')
      await load()
    } catch (e: unknown) {
      const msg = axios.isAxiosError(e) ? e.response?.data?.error : ''
      setErr(String(msg || 'Save failed. Non-metals can be added in Jainav mode.'))
    }
  }

  async function removeKind(id: number) {
    if (!window.confirm('Delete this non-metal and its stock history?')) return
    try {
      await axios.delete(`/api/reseller/erp/non-metal/${id}`)
      await load()
    } catch (e: unknown) {
      const msg = axios.isAxiosError(e) ? e.response?.data?.error : ''
      setErr(String(msg || 'Delete failed'))
    }
  }

  const selected = kinds.find((k) => k.name === openName) || null

  return (
    <li className="space-y-1">
      <button
        type="button"
        className="flex w-full items-center gap-1 rounded-lg bg-[var(--color-slate-900,#f7f4ef)] px-2 py-1.5 text-left text-[11px] font-bold uppercase tracking-wide text-[var(--color-jewelry-black,#1a1814)]/70"
        onClick={() => setOpenName(openName === '' ? null : '')}
      >
        Non-metal
        <span className="ml-auto text-[10px] font-semibold normal-case opacity-60">{kinds.length}</span>
      </button>
      {openName !== null ? (
        <div className="space-y-2 pl-1">
          {kinds.map((k) => (
            <button
              key={k.id}
              type="button"
              className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-xs text-[var(--color-jewelry-black,#1a1814)] hover:bg-[var(--color-slate-900,#f7f4ef)]"
              onClick={() => setOpenName(k.name)}
            >
              <span>{k.name}</span>
              <span className="tabular-nums">{k.in_stock_gm.toFixed(3)} g</span>
            </button>
          ))}
          {selected ? (
            <div className="rounded-lg border border-[var(--color-slate-700,#e8e4df)] p-2 text-xs text-[var(--color-jewelry-black,#1a1814)]">
              <p className="font-semibold">{selected.name}</p>
              <p>Opening {selected.opening_gm.toFixed(3)} g</p>
              <p>Received {selected.received_gm.toFixed(3)} g</p>
              <p>Issued {selected.issued_gm.toFixed(3)} g</p>
              <p>In stock / closing {selected.closing_gm.toFixed(3)} g</p>
              {shadowUnlocked ? (
                <button type="button" className={`${erpBtnGhost} mt-2`} onClick={() => void removeKind(selected.id)}>
                  Delete
                </button>
              ) : null}
            </div>
          ) : null}
          {shadowUnlocked ? (
            <div className="space-y-1">
              <input
                className={erpInputCls}
                placeholder="Add alloy, copper, zinc…"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              <input
                className={erpInputCls}
                placeholder="Opening stock (g)"
                inputMode="decimal"
                value={opening}
                onChange={(e) => setOpening(e.target.value.replace(/[^\d.]/g, ''))}
              />
              <button type="button" className={erpBtnPrimary} onClick={() => void saveKind()}>
                Save non-metal
              </button>
            </div>
          ) : (
            <p className="text-[11px] text-[var(--color-jewelry-black,#1a1814)]/55">
              Open Jainav mode to add, edit, or delete non-metals.
            </p>
          )}
          {err ? <p className="text-[11px] text-rose-700">{err}</p> : null}
        </div>
      ) : null}
    </li>
  )
}
