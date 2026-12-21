'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useErpModuleSession } from '@/hooks/useErpModuleSession'
import axios from '@/lib/axios'
import { useAuth } from '@/hooks/useAuth'
import type { WholesaleUserFields } from '@/lib/customer-tier'
import { ErpImportSelectCheckbox } from '@/components/reseller/erp/ErpImportSelectCheckbox'
import { ErpStockExcelEditor } from '@/components/reseller/erp/ErpStockExcelEditor'
import { ErpStockExcelBuilder } from '@/components/reseller/erp/ErpStockExcelBuilder'
import { ErpManualAddProduct } from '@/components/reseller/erp/ErpManualAddProduct'
import { useErpWorkstationSelection } from '@/components/reseller/erp/ErpWorkstationBar'
import { erpBtnGhost, erpBtnPrimary, erpCardCls, erpErr, erpInputCls, type ErpStockPiece, useErpFlash } from '@/components/reseller/erp/erp-ui'
import { migrateHardwareSettings, type ErpHardwareSettings } from '@/lib/erp-hardware'
import { printStockLabels } from '@/lib/erp-print-labels'
import { parseStockExcelRows, downloadStockPiecesExcel } from '@/lib/reseller-erp-stock-editor'
import { formatErpDateDdMmYyyy, formatErpDateTime } from '@/lib/erp-date-format'
import { ArrowLeft, Download, FileSpreadsheet, Loader2, Pencil, Printer, ScanBarcode, Trash2, Upload } from 'lucide-react'
import { useErpOperator } from '@/context/ErpOperatorContext'
import { appAlert, appConfirm } from '@/lib/app-notice'
import { formatPvGrams, formatPvWeightGrams } from '@/lib/erp-pv-weight'
import { formatPvCategoryLabel } from '@/lib/erp-pv-category'
import {
  formatPvDisplaySummary,
  formatPvMetalLabel,
  pvAllowedSkuSet,
  isPvGoldMetal,
  pvSkuPurityBucketKey,
  revalidatePvPreviewRows,
  roundStockGm,
} from '@/lib/erp-pv-label'

type PvLine = {
  sku?: string | null
  style_code?: string | null
  weight_gm?: number | null
  metal_pct?: number | null
}

type ActivePv = {
  pv_number: string
  weight_kg: number
  received_weight_kg: number
  pending_weight_kg: number
  weight_gm?: number
  received_weight_gm?: number
  pending_weight_gm?: number
  status: string
  pv_category?: string | null
  metal_type?: string | null
  style_code?: string | null
  sku?: string | null
  vendor_name?: string | null
  customer_name?: string | null
  pv_lines?: PvLine[] | null
}

type ExcelPreviewRow = {
  id: string
  sku: string
  weight: string
  metal: string
  purity: string
  accepted: boolean
  reason: string
  raw: Record<string, unknown>
}

function ProductsStatusFlash({ msg, tone }: { msg: string | null; tone: 'ok' | 'err' }) {
  if (!msg) return null
  return (
    <p
      role="status"
      className={`rounded-xl border px-3 py-2.5 text-xs font-semibold leading-snug ${
        tone === 'err'
          ? 'border-rose-200 bg-rose-50 text-rose-800'
          : 'border-emerald-200 bg-emerald-50 text-emerald-800'
      }`}
    >
      {msg}
    </p>
  )
}

function PvWeightTally({ pv }: { pv: ActivePv }) {
  const holdGm = pv.weight_gm ?? Number(pv.weight_kg || 0) * 1000
  const uploadedGm = pv.received_weight_gm ?? Number(pv.received_weight_kg || 0) * 1000
  const pendingGm = pv.pending_weight_gm ?? Number(pv.pending_weight_kg || 0) * 1000
  return (
    <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
      <div className="rounded-xl border border-blue-200 bg-white px-3 py-2">
        <p className="text-[10px] font-semibold uppercase tracking-wide text-blue-900/55">PV holds</p>
        <p className="mt-0.5 text-sm font-semibold tabular-nums text-[var(--color-jewelry-black,#1a1814)]">
          {formatPvGrams(holdGm)}
        </p>
      </div>
      <div className="rounded-xl border border-emerald-200 bg-white px-3 py-2">
        <p className="text-[10px] font-semibold uppercase tracking-wide text-emerald-900/55">Uploaded</p>
        <p className="mt-0.5 text-sm font-semibold tabular-nums text-[var(--color-jewelry-black,#1a1814)]">
          {formatPvGrams(uploadedGm)}
        </p>
      </div>
      <div className="rounded-xl border border-amber-200 bg-white px-3 py-2">
        <p className="text-[10px] font-semibold uppercase tracking-wide text-amber-900/55">Pending</p>
        <p className="mt-0.5 text-sm font-semibold tabular-nums text-[var(--color-jewelry-black,#1a1814)]">
          {formatPvGrams(pendingGm)}
        </p>
      </div>
    </div>
  )
}

type Batch = {
  id: string
  batch_label: string
  row_count: number
  piece_count?: number
  created_at: string
  pv_category?: string | null
  pv_metal_type?: string | null
  pv_status?: string | null
  pv_number?: string | null
  style_code?: string | null
  sku?: string | null
  pv_lines?: PvLine[] | null
}

type ImportBatch = {
  id: string
  source_filename: string
  piece_count: number
  live_count: number
  created_at: string
}

export function ErpProductsWorkspace() {
  const { canDeleteRecords } = useErpOperator()
  const auth = useAuth()
  const rfidEnabled = !!(auth.user as WholesaleUserFields | null)?.reseller_rfid_enabled
  const [batches, setBatches] = useState<Batch[]>([])
  const [activeBatchId, setActiveBatchId] = useState<string | null>(null)
  const [pieces, setPieces] = useState<ErpStockPiece[]>([])
  const [busy, setBusy] = useState(false)
  const [printing, setPrinting] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [msg, setMsg] = useErpFlash()
  const [msgTone, setMsgTone] = useState<'ok' | 'err'>('ok')
  const [tagDeleteCode, setTagDeleteCode] = useState('')
  const [tagDeleteBusy, setTagDeleteBusy] = useState(false)
  const tagDeleteRef = useRef<HTMLInputElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const appendFileRef = useRef<HTMLInputElement>(null)
  const [workstation] = useErpWorkstationSelection()
  const [hw, setHw] = useState<ErpHardwareSettings | null>(null)
  const [renameLabel, setRenameLabel] = useState('')
  const [renaming, setRenaming] = useState(false)
  const [appendBusy, setAppendBusy] = useState(false)
  const [imports, setImports] = useState<ImportBatch[]>([])
  const [importsLoading, setImportsLoading] = useState(false)
  const [deletingImportId, setDeletingImportId] = useState<string | null>(null)
  const [dupScanBusy, setDupScanBusy] = useState(false)
  const [selectedPieceIds, setSelectedPieceIds] = useState<number[]>([])
  const [printRepeatByPcs, setPrintRepeatByPcs] = useState(false)
  const [excelPreview, setExcelPreview] = useState<{
    rows: ExcelPreviewRow[]
    fileName: string
    appendToBatchId?: string
  } | null>(null)
  const [previewBusy, setPreviewBusy] = useState(false)

  const inStockSelectableIdsForImport = useCallback(
    (importId: string) =>
      pieces
        .filter(
          (p) =>
            p.import_batch_id != null &&
            String(p.import_batch_id) === importId &&
            p.status === 'in_stock' &&
            !p.locked,
        )
        .map((p) => p.id),
    [pieces],
  )

  const importCheckboxState = useCallback(
    (importId: string): 'all' | 'some' | 'none' => {
      const ids = inStockSelectableIdsForImport(importId)
      if (!ids.length) return 'none'
      const picked = ids.filter((id) => selectedPieceIds.includes(id))
      if (picked.length === ids.length) return 'all'
      if (picked.length > 0) return 'some'
      return 'none'
    },
    [inStockSelectableIdsForImport, selectedPieceIds],
  )

  const toggleImportSelection = useCallback(
    (importId: string, checked: boolean) => {
      const ids = inStockSelectableIdsForImport(importId)
      if (!ids.length) return
      setSelectedPieceIds((prev) =>
        checked ? [...new Set([...prev, ...ids])] : prev.filter((id) => !ids.includes(id)),
      )
    },
    [inStockSelectableIdsForImport],
  )

  useEffect(() => {
    try {
      setPrintRepeatByPcs(localStorage.getItem('kc-erp-print-repeat-by-pcs') === '1')
    } catch {
      /* ignore */
    }
  }, [])
  const [designTree, setDesignTree] = useState<
    { style_code: string; skus: { sku: string; product_name?: string | null }[] }[]
  >([])
  const [designStyles, setDesignStyles] = useState<string[]>([])
  const [designSkus, setDesignSkus] = useState<string[]>([])
  const [designProducts, setDesignProducts] = useState<string[]>([])
  const [pvNumber, setPvNumber] = useState('')
  const [pvBusy, setPvBusy] = useState(false)
  const [activePv, setActivePv] = useState<ActivePv | null>(null)

  const sessionRestore = useErpModuleSession(
    'products',
    () => ({ activeBatchId, pvNumber, tagDeleteCode }),
    [activeBatchId, pvNumber, tagDeleteCode],
  )
  const sessionAppliedRef = useRef(false)
  const [sessionReady, setSessionReady] = useState(false)
  const [batchLoading, setBatchLoading] = useState(false)

  useEffect(() => {
    setSessionReady(true)
  }, [])

  const loadDesignTree = useCallback(async () => {
    try {
      const res = await axios.get<{
        tree: { style_code: string; skus: { sku: string; product_name?: string | null }[] }[]
      }>('/api/reseller/erp/design-master/tree')
      const tree = res.data.tree || []
      setDesignTree(tree)
      setDesignStyles(tree.map((s) => s.style_code))
      const skus = new Set<string>()
      const products = new Set<string>()
      for (const s of tree) {
        for (const sk of s.skus || []) {
          if (sk.sku) skus.add(sk.sku)
          if (sk.product_name) products.add(sk.product_name)
        }
      }
      setDesignSkus(Array.from(skus).sort())
      setDesignProducts(Array.from(products).sort())
    } catch {
      setDesignTree([])
      setDesignStyles([])
      setDesignSkus([])
      setDesignProducts([])
    }
  }, [])

  useEffect(() => {
    void loadDesignTree()
  }, [loadDesignTree])

  useEffect(() => {
    void axios
      .get<{ settings: { hardware?: ErpHardwareSettings } }>('/api/reseller/erp/settings')
      .then((res) => setHw(migrateHardwareSettings(res.data.settings?.hardware)))
      .catch(() => setHw(null))
  }, [])

  const loadBatches = useCallback(async () => {
    const res = await axios.get<{ batches: Batch[] }>('/api/reseller/erp/stock-pieces/batches')
    setBatches(res.data.batches || [])
  }, [])

  const loadBatch = useCallback(async (batchId: string) => {
    const res = await axios.get<{ batch: Batch; pieces: ErpStockPiece[]; purchase_voucher?: ActivePv | null }>(
      `/api/reseller/erp/stock-pieces/batches/${batchId}`,
    )
    setPieces(res.data.pieces || [])
    setActiveBatchId(batchId)
    setRenameLabel(res.data.batch?.batch_label || '')
    setActivePv(res.data.purchase_voucher ?? null)
    setMsg(null)
  }, [])

  useEffect(() => {
    if (!sessionReady || sessionAppliedRef.current) return
    sessionAppliedRef.current = true
    if (!sessionRestore) return
    if (sessionRestore.pvNumber) setPvNumber(sessionRestore.pvNumber)
    if (sessionRestore.tagDeleteCode) setTagDeleteCode(sessionRestore.tagDeleteCode)
    const restoreId = sessionRestore.activeBatchId
    if (restoreId) {
      setBatchLoading(true)
      void loadBatch(restoreId)
        .catch(() => {
          setActiveBatchId(null)
          setPieces([])
        })
        .finally(() => setBatchLoading(false))
    }
  }, [sessionReady, sessionRestore, loadBatch])

  const loadImports = useCallback(async (batchId: string) => {
    setImportsLoading(true)
    try {
      const res = await axios.get<{ imports: ImportBatch[] }>(
        `/api/reseller/erp/stock-pieces/batches/${batchId}/imports`,
      )
      setImports(res.data.imports || [])
    } catch {
      setImports([])
    } finally {
      setImportsLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadBatches().catch(() => setBatches([]))
  }, [loadBatches])

  const pickExcelSku = (row: Record<string, unknown>) =>
    String(row.SKU || row.sku || row.Sku || '').trim()
  const pickExcelWeight = (row: Record<string, unknown>) =>
    String(row.AvgWeight || row.avg_weight || row.Gross || row.gross_weight || '').trim()
  const pickExcelMetal = (row: Record<string, unknown>) =>
    String(row.MetalType || row.metal_type || row.Metal || '').trim()
  const pickExcelPurity = (row: Record<string, unknown>) =>
    String(row.Purity || row.purity || '').trim()

  const existingSkuGmInBatch = useCallback((): Record<string, number> => {
    const m: Record<string, number> = {}
    const isGoldPv = isPvGoldMetal(activePv)
    for (const p of pieces) {
      const k = pvSkuPurityBucketKey(String(p.sku || ''), p.purity, isGoldPv)
      if (!k) continue
      m[k] = roundStockGm((m[k] || 0) + (Number(p.avg_weight) || 0))
    }
    return m
  }, [pieces, activePv])

  const buildPvPreviewRows = (rawRows: Record<string, unknown>[], pv: ActivePv | null): ExcelPreviewRow[] => {
    const pvMetal =
      formatPvMetalLabel(pv?.metal_type || '') ||
      (pv?.metal_type && String(pv.metal_type).toUpperCase().includes('GOLD') ? 'Gold' : '')
    const base = rawRows.map((raw, i) => ({
      id: `r${i}`,
      sku: pickExcelSku(raw),
      weight: pickExcelWeight(raw),
      metal: pickExcelMetal(raw) || pvMetal,
      purity: pickExcelPurity(raw),
      accepted: true,
      reason: 'OK — matches PV',
      raw,
    }))
    return revalidatePvPreviewRows(base, pv, existingSkuGmInBatch())
  }

  const syncPreviewRows = (rows: ExcelPreviewRow[]) =>
    revalidatePvPreviewRows(rows, activePv, existingSkuGmInBatch())

  const uploadRowsToServer = async (
    rows: Record<string, unknown>[],
    fileName: string,
    appendToBatchId?: string,
    opts?: { notify?: boolean },
  ) => {
    const notify = opts?.notify !== false
    const isAppend = !!appendToBatchId
    const res = await axios.post<{
      batch_id: string
      inserted: number
      updated: number
      duplicate_skipped?: number
      duplicate_in_file?: string[]
      rejected_rows?: { sku?: string; reason?: string }[]
      allowed_skus?: string[]
      total: number
      weight_tallied?: boolean
      purchase_voucher?: ActivePv
      excel_weight_gm?: number
      marked_sold?: number
    }>(
      '/api/reseller/erp/stock-pieces/bulk',
      isAppend
        ? {
            rows,
            batch_id: appendToBatchId,
            source_filename: fileName,
          }
        : { rows, batch_label: `Stock ${fileName.replace(/\.[^.]+$/, '')}`, source_filename: fileName },
    )
    setMsgTone('ok')
    let detail = isAppend
      ? `Added ${res.data.inserted} piece(s) to batch`
      : `Uploaded ${res.data.inserted} new piece(s)`
    if (res.data.duplicate_skipped) detail += ` · ${res.data.duplicate_skipped} duplicate barcode(s) skipped`
    if (res.data.duplicate_in_file?.length)
      detail += ` · ${res.data.duplicate_in_file.length} duplicate(s) in file`
    if (res.data.rejected_rows?.length)
      detail += ` · ${res.data.rejected_rows.length} row(s) rejected (PV SKU / weight rules)`
    if (res.data.marked_sold) detail += ` · ${res.data.marked_sold} tagged as sold`
    if (res.data.weight_tallied) {
      detail += ' · Weight tallied — stock taken in successfully!'
    } else if (res.data.purchase_voucher) {
      detail += ` · PV ${res.data.purchase_voucher.pv_number}: pending ${formatPvWeightGrams(res.data.purchase_voucher.pending_weight_kg)}`
    }
    setMsg(detail)
    await loadBatches()
    await loadBatch(res.data.batch_id)
    if (isAppend) await loadImports(res.data.batch_id)
    if (notify) {
      if (res.data.rejected_rows?.length) {
        appAlert(
          `${res.data.rejected_rows.length} row(s) were not uploaded — fix SKU / weight to match this PV${
            res.data.allowed_skus?.length ? ` (SKUs: ${res.data.allowed_skus.join(', ')})` : ''
          }.`,
          'error',
        )
      } else {
        appAlert(detail, 'success')
      }
    }
    return res.data
  }

  const onFile = async (file: File, appendToBatchId?: string) => {
    const isAppend = !!appendToBatchId
    if (isAppend) setAppendBusy(true)
    else setBusy(true)
    setMsg(null)
    try {
      const buf = await file.arrayBuffer()
      const rows = parseStockExcelRows(buf)
      if (!rows.length) throw new Error('No rows in file')
      const pvForCheck = isAppend ? activePv : null
      const allowed = pvAllowedSkuSet(pvForCheck)
      if (isAppend && allowed.size > 0) {
        setExcelPreview({
          rows: buildPvPreviewRows(rows, pvForCheck),
          fileName: file.name,
          appendToBatchId,
        })
        return
      }
      await uploadRowsToServer(rows, file.name, appendToBatchId)
    } catch (e) {
      setMsgTone('err')
      appAlert(erpErr(e), 'error')
      const targetBatchId = appendToBatchId || activeBatchId
      if (targetBatchId) {
        try {
          await loadBatch(targetBatchId)
        } catch {
          /* keep error message */
        }
      }
    } finally {
      if (isAppend) {
        setAppendBusy(false)
        if (appendFileRef.current) appendFileRef.current.value = ''
      } else {
        setBusy(false)
        if (fileRef.current) fileRef.current.value = ''
      }
    }
  }

  const confirmExcelPreview = async () => {
    if (!excelPreview || previewBusy) return
    const accepted = excelPreview.rows.filter((r) => r.accepted)
    const rejected = excelPreview.rows.filter((r) => !r.accepted)
    if (!accepted.length) {
      appAlert('No accepted rows — fix SKU and weight to match this PV before uploading.', 'error')
      return
    }
    setPreviewBusy(true)
    try {
      const rows = accepted.map((r) => {
        const next = { ...r.raw }
        if (r.sku) {
          next.SKU = r.sku
          next.sku = r.sku
        }
        const w = String(r.weight || '').trim()
        if (w) {
          next.AvgWeight = w
          next.avg_weight = w
          next.Gross = w
          next.gross_weight = w
        }
        const metal = String(r.metal || '').trim()
        if (metal) {
          next.MetalType = metal
          next.metal_type = metal
          next.Metal = metal
        }
        const purity = String(r.purity ?? '').trim()
        if (purity) {
          next.Purity = purity
          next.purity = purity
        }
        return next
      })
      await uploadRowsToServer(rows, excelPreview.fileName, excelPreview.appendToBatchId, {
        notify: false,
      })
      setExcelPreview(null)
      const skipNote = rejected.length
        ? ` Uploaded ${accepted.length} accepted row(s); skipped ${rejected.length} rejected.`
        : ''
      appAlert(`Stock uploaded for this PV.${skipNote}`, 'success')
    } catch (e) {
      setMsgTone('err')
      appAlert(erpErr(e), 'error')
    } finally {
      setPreviewBusy(false)
    }
  }

  const renameBatch = async () => {
    if (!activeBatchId || renaming) return
    const label = renameLabel.trim()
    if (!label) return
    setRenaming(true)
    try {
      await axios.patch(`/api/reseller/erp/stock-pieces/batches/${activeBatchId}`, {
        batch_label: label,
      })
      await loadBatches()
      setMsgTone('ok')
      setMsg('Batch renamed.')
    } catch (e) {
      setMsgTone('err')
      setMsg(erpErr(e))
    } finally {
      setRenaming(false)
    }
  }

  const deleteImport = async (importId: string, filename: string) => {
    if (!activeBatchId || deletingImportId) return
    if (!(await appConfirm(`Delete Excel upload "${filename}" and remove its pieces from this batch?`))) return
    setDeletingImportId(importId)
    try {
      await axios.delete(
        `/api/reseller/erp/stock-pieces/batches/${activeBatchId}/imports/${importId}`,
      )
      await loadBatch(activeBatchId)
      await loadImports(activeBatchId)
      await loadBatches()
      setMsgTone('ok')
      setMsg(`Removed upload "${filename}".`)
    } catch (e) {
      alert(erpErr(e))
    } finally {
      setDeletingImportId(null)
    }
  }

  const scanDuplicates = async () => {
    if (!activeBatchId || dupScanBusy) return
    setDupScanBusy(true)
    setMsg(null)
    try {
      const res = await axios.get<{
        duplicates_in_batch: { barcode: string; cnt: number }[]
        duplicates_across_stock: { barcode: string; cnt: number }[]
      }>(`/api/reseller/erp/stock-pieces/batches/${activeBatchId}/duplicate-barcodes`)
      const inBatch = res.data.duplicates_in_batch || []
      const cross = res.data.duplicates_across_stock || []
      if (!inBatch.length && !cross.length) {
        setMsgTone('ok')
        setMsg('No duplicate barcodes found in this batch.')
        return
      }
      const parts: string[] = []
      if (inBatch.length) {
        parts.push(
          `In batch: ${inBatch.slice(0, 8).map((d) => `${d.barcode} (×${d.cnt})`).join(', ')}${inBatch.length > 8 ? '…' : ''}`,
        )
      }
      if (cross.length) {
        parts.push(
          `Also elsewhere in stock: ${cross.slice(0, 8).map((d) => `${d.barcode} (×${d.cnt})`).join(', ')}${cross.length > 8 ? '…' : ''}`,
        )
      }
      setMsgTone('err')
      setMsg(`Duplicate barcodes — ${parts.join(' · ')}`)
    } catch (e) {
      setMsgTone('err')
      setMsg(erpErr(e))
    } finally {
      setDupScanBusy(false)
    }
  }

  useEffect(() => {
    if (activeBatchId) void loadImports(activeBatchId)
  }, [activeBatchId, loadImports])

  const printBarcodes = async () => {
    if (!activeBatchId) return
    setPrinting(true)
    setMsg(null)
    try {
      const orderedSelected =
        selectedPieceIds.length > 0
          ? pieces
              .filter((p) => selectedPieceIds.includes(p.id))
              .sort((a, b) => a.id - b.id)
              .map((p) => p.id)
          : undefined
      const result = await printStockLabels({
        batchId: orderedSelected?.length ? undefined : activeBatchId,
        pieceIds: orderedSelected,
        printerProfileId: workstation.printerProfileId,
        hardware: hw,
        repeatByPcs: printRepeatByPcs,
      })
      setMsgTone(result.ok ? 'ok' : 'err')
      setMsg(result.message)
    } catch (e) {
      setMsgTone('err')
      setMsg(erpErr(e))
    } finally {
      setPrinting(false)
    }
  }

  const formatStockTagPairLabel = (scanned: string, barcode?: string | null, rfid?: string | null) => {
    const parts: string[] = []
    const bc = String(barcode || '').trim()
    const rf = String(rfid || '').trim()
    if (bc) parts.push(`barcode ${bc}`)
    if (rf) parts.push(`RFID ${rf}`)
    if (!parts.length) return scanned
    return `${scanned} (${parts.join(' · ')})`
  }

  const deleteTagByBarcode = async (raw?: string) => {
    const code = String(raw ?? tagDeleteCode).trim()
    if (!code || tagDeleteBusy) return
    setTagDeleteBusy(true)
    setMsg(null)
    let resolvedBarcode: string | null = null
    let resolvedRfid: string | null = null
    try {
      const lookup = await axios.get<{ barcode: string; rfid_tag?: string | null }>(
        '/api/reseller/erp/stock-pieces/resolve-tag',
        { params: { code } },
      )
      resolvedBarcode = lookup.data.barcode || null
      resolvedRfid = lookup.data.rfid_tag ?? null
    } catch (e) {
      setTagDeleteBusy(false)
      setMsgTone('err')
      setMsg(erpErr(e))
      return
    }
    const tagLabel = formatStockTagPairLabel(code, resolvedBarcode, resolvedRfid)
    if (
      !(await appConfirm(
        `Delete tag "${tagLabel}"?\n\nThis permanently removes the piece from stock across all uploads.`,
      ))
    ) {
      setTagDeleteBusy(false)
      return
    }
    try {
      const del = await axios.post<{ barcode?: string; rfid_tag?: string | null }>(
        '/api/reseller/erp/stock-pieces/delete-by-barcode',
        { barcode: code },
      )
      setMsgTone('ok')
      const doneLabel = formatStockTagPairLabel(
        code,
        del.data.barcode ?? resolvedBarcode,
        del.data.rfid_tag ?? resolvedRfid,
      )
      setMsg(`Tag "${doneLabel}" deleted successfully — stock removed from database.`)
      setTagDeleteCode('')
      tagDeleteRef.current?.focus()
      if (activeBatchId) await loadBatch(activeBatchId)
      await loadBatches()
    } catch (e) {
      setMsgTone('err')
      setMsg(erpErr(e))
      setTagDeleteCode('')
      tagDeleteRef.current?.focus()
    } finally {
      setTagDeleteBusy(false)
    }
  }

  const downloadBatchExcel = () => {
    if (!activeBatch || !pieces.length) {
      setMsgTone('err')
      setMsg('No pieces in this batch to download.')
      return
    }
    const safe = (activeBatch.batch_label || 'stock').replace(/[^\w.-]+/g, '_')
    downloadStockPiecesExcel(pieces, `${safe}-${new Date().toISOString().slice(0, 10)}.xlsx`)
    setMsgTone('ok')
    setMsg(`Downloaded ${pieces.length} row(s) as Excel.`)
  }

  const deleteBatch = async () => {
    if (!activeBatchId || deleting) return
    if (!(await appConfirm(`Delete entire batch "${activeBatch?.batch_label}"? This cannot be undone.`))) return
    setDeleting(true)
    try {
      await axios.delete(`/api/reseller/erp/stock-pieces/batches/${activeBatchId}`)
      setActiveBatchId(null)
      setPieces([])
      setActivePv(null)
      await loadBatches()
      setMsg('Batch deleted.')
    } catch (e) {
      alert(erpErr(e))
    } finally {
      setDeleting(false)
    }
  }

  const openPvBatch = async () => {
    const pv = pvNumber.trim().toUpperCase()
    if (!pv || pvBusy) return
    setPvBusy(true)
    setMsg(null)
    try {
      const res = await axios.post<{
        batch: { id: string; batch_label: string }
        purchase_voucher: ActivePv
      }>('/api/reseller/erp/purchase-vouchers/open-batch', { pv_number: pv })
      setActivePv(res.data.purchase_voucher)
      await loadBatches()
      await loadBatch(res.data.batch.id)
      setMsgTone('ok')
      setMsg(
        `Opened ${pv} — holds ${formatPvWeightGrams(res.data.purchase_voucher.weight_kg)}, uploaded ${formatPvWeightGrams(res.data.purchase_voucher.received_weight_kg)}, pending ${formatPvWeightGrams(res.data.purchase_voucher.pending_weight_kg)}.`,
      )
    } catch (e) {
      setMsgTone('err')
      setMsg(erpErr(e))
    } finally {
      setPvBusy(false)
    }
  }

  const activeBatch = batches.find((b) => b.id === activeBatchId)

  if (!sessionReady || batchLoading) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center text-[var(--color-jewelry-black,#1a1814)]/60">
        <Loader2 className="mr-2 size-5 animate-spin" />
        Loading stock…
      </div>
    )
  }

  if (activeBatchId && activeBatch) {
    return (
      <div className="space-y-4">
        <ProductsStatusFlash msg={msg} tone={msgTone} />
        {/* Batch header */}
        <div className={`${erpCardCls} space-y-3`}>
          <div className="flex flex-wrap items-start gap-3">
            <button
              type="button"
              className={erpBtnGhost}
              onClick={() => {
                setActiveBatchId(null)
                setPieces([])
                setImports([])
                setActivePv(null)
                setMsg(null)
              }}
            >
              <ArrowLeft className="size-4" />
              All batches
            </button>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  className={`${erpInputCls} min-w-[120px] max-w-sm text-base font-semibold`}
                  value={renameLabel}
                  onChange={(e) => setRenameLabel(e.target.value)}
                  aria-label="Batch name"
                />
                <button
                  type="button"
                  className={erpBtnGhost}
                  disabled={renaming || !renameLabel.trim() || renameLabel.trim() === activeBatch.batch_label}
                  onClick={() => void renameBatch()}
                >
                  {renaming ? <Loader2 className="size-4 animate-spin" /> : <Pencil className="size-4" />}
                  Rename
                </button>
              </div>
              <p className="mt-1 text-xs text-[var(--color-jewelry-black,#1a1814)]/55">
                {pieces.length} piece(s) in this batch
              </p>
              {activePv ? (
                <div className="mt-2">
                  <p className="text-xs font-semibold text-[var(--color-jewelry-black,#1a1814)]">
                    {formatPvDisplaySummary(
                      {
                        pv_number: activePv.pv_number,
                        customer_name: activePv.customer_name,
                        vendor_name: activePv.vendor_name,
                        metal_type: activePv.metal_type,
                        pv_category: activePv.pv_category,
                        style_code: activePv.style_code,
                        sku: activePv.sku,
                        status: activePv.status,
                        weight_gm: activePv.weight_gm,
                        weight_kg: activePv.weight_kg,
                        pending_weight_gm: activePv.pending_weight_gm,
                        pv_lines: activePv.pv_lines,
                      },
                      { includeVendor: false, includePending: true },
                    )}
                  </p>
                  <PvWeightTally pv={activePv} />
                </div>
              ) : null}
            </div>
          </div>

          <div className="flex flex-wrap gap-2 border-t border-[var(--color-slate-700,#e8e4df)] pt-3">
            <label className={`${erpBtnPrimary} cursor-pointer`}>
              <input
                ref={appendFileRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                className="hidden"
                disabled={appendBusy}
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  if (f && activeBatchId) void onFile(f, activeBatchId)
                }}
              />
              {appendBusy ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}
              Add Excel
            </label>
            <button type="button" className={erpBtnGhost} disabled={!pieces.length} onClick={downloadBatchExcel}>
              <Download className="size-4" />
              Download Excel
            </button>
            <button type="button" className={erpBtnPrimary} disabled={printing} onClick={() => void printBarcodes()}>
              {printing ? <Loader2 className="size-4 animate-spin" /> : <Printer className="size-4" />}
              {selectedPieceIds.length
                ? `Generate barcodes (${selectedPieceIds.length} selected)`
                : 'Generate barcodes'}
            </button>
            <label
              className="flex min-h-[44px] max-w-full cursor-pointer items-center gap-2 rounded-xl border border-[var(--color-slate-700,#e8e4df)] bg-white px-3 text-xs font-medium text-[var(--color-jewelry-black,#1a1814)]"
              title="For fixed/MRP gift items only — prints one label per PCS (e.g. 6 pcs → 6 identical barcodes)"
            >
              <input
                type="checkbox"
                className="size-4 shrink-0"
                checked={printRepeatByPcs}
                onChange={(e) => {
                  const on = e.target.checked
                  setPrintRepeatByPcs(on)
                  try {
                    localStorage.setItem('kc-erp-print-repeat-by-pcs', on ? '1' : '0')
                  } catch {
                    /* ignore */
                  }
                }}
              />
              <span className="leading-snug">× PCS labels (fixed/MRP)</span>
            </label>
            <button
              type="button"
              className={erpBtnGhost}
              disabled={dupScanBusy || !pieces.length}
              onClick={() => void scanDuplicates()}
            >
              {dupScanBusy ? <Loader2 className="size-4 animate-spin" /> : <ScanBarcode className="size-4" />}
              Check duplicates
            </button>
            {canDeleteRecords ? (
            <button
              type="button"
              className="ml-auto inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 text-sm font-semibold text-rose-700"
              disabled={deleting}
              onClick={() => void deleteBatch()}
            >
              {deleting ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
              Delete batch
            </button>
            ) : null}
          </div>
        </div>

        {imports.length > 0 || importsLoading ? (
          <details className={`${erpCardCls} group`} open={imports.length <= 3}>
            <summary className="cursor-pointer list-none text-xs font-semibold uppercase tracking-wide text-[var(--color-jewelry-black,#1a1814)]/55 marker:content-none">
              <span className="inline-flex items-center gap-1">
                Excel uploads ({imports.length || '…'})
              </span>
            </summary>
            <div className="mt-2 space-y-1.5">
              {importsLoading ? (
                <p className="text-xs text-[var(--color-jewelry-black,#1a1814)]/55">Loading uploads…</p>
              ) : (
                imports.map((imp) => {
                  const selectableCount = inStockSelectableIdsForImport(imp.id).length
                  const selectState = importCheckboxState(imp.id)
                  return (
                  <div
                    key={imp.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--color-slate-700,#e8e4df)] bg-white px-3 py-2"
                  >
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      <ErpImportSelectCheckbox
                        state={selectState}
                        disabled={selectableCount === 0}
                        ariaLabel={`Select in-stock pieces from ${imp.source_filename}`}
                        onToggle={(checked) => toggleImportSelection(imp.id, checked)}
                      />
                      <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-[var(--color-jewelry-black,#1a1814)]">
                        {imp.source_filename}
                      </p>
                      <p className="text-[11px] text-[var(--color-jewelry-black,#1a1814)]/55">
                        {selectableCount} in stock · {imp.piece_count} uploaded ·{' '}
                        <span suppressHydrationWarning>{formatErpDateTime(imp.created_at)}</span>
                      </p>
                      </div>
                    </div>
                    {canDeleteRecords ? (
                    <button
                      type="button"
                      className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 text-xs font-semibold text-rose-700 disabled:opacity-50"
                      disabled={deletingImportId === imp.id}
                      onClick={() => void deleteImport(imp.id, imp.source_filename)}
                    >
                      {deletingImportId === imp.id ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="size-3.5" />
                      )}
                      Delete
                    </button>
                    ) : null}
                  </div>
                )})
              )}
            </div>
          </details>
        ) : null}

        <ErpManualAddProduct
          batches={batches.map((b) => ({ id: b.id, batch_label: b.batch_label }))}
          designTree={designTree}
          printerProfileId={workstation.printerProfileId}
          hardware={hw}
          rfidEnabled={rfidEnabled}
          defaultBatchId={activeBatchId}
          onDesignTreeRefresh={loadDesignTree}
          onAdded={async (batchId) => {
            await loadBatches()
            await loadBatch(batchId)
            await loadImports(batchId)
          }}
        />
        <ErpStockExcelEditor
          batchId={activeBatchId}
          pieces={pieces}
          onSaved={setPieces}
          scaleProfileId={workstation.scaleProfileId}
          printerProfileId={workstation.printerProfileId}
          rfidEnabled={rfidEnabled}
          printRepeatByPcs={printRepeatByPcs}
          onSelectedIdsChange={setSelectedPieceIds}
          syncSelectedIds={selectedPieceIds}
          pvAllowedSkus={[...pvAllowedSkuSet(activePv)]}
        />

        {excelPreview ? (
          <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-3 sm:items-center">
            <div className="max-h-[90vh] w-full max-w-3xl overflow-hidden rounded-2xl border border-[var(--color-slate-700,#e8e4df)] bg-white shadow-xl">
              <div className="border-b border-[var(--color-slate-700,#e8e4df)] px-4 py-3">
                <p className="text-sm font-semibold text-[#1a1814]">PV upload preview</p>
                <p className="mt-0.5 text-xs text-[#1a1814]/70">
                  Edit SKU or weight, then upload accepted rows only.
                </p>
              </div>
              <div className="max-h-[55vh] overflow-auto">
                <table className="min-w-full text-left text-xs">
                  <thead className="sticky top-0 bg-[var(--color-slate-900,#f7f4ef)] text-[10px] font-bold uppercase text-[#1a1814]/55">
                    <tr>
                      <th className="px-3 py-2">#</th>
                      <th className="px-3 py-2">SKU</th>
                      <th className="px-3 py-2">Wt</th>
                      <th className="px-3 py-2">Metal</th>
                      <th className="px-3 py-2">Purity</th>
                      <th className="px-3 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {excelPreview.rows.map((row, i) => (
                      <tr
                        key={row.id}
                        className={`border-t border-[var(--color-slate-700,#e8e4df)]/60 ${
                          row.accepted ? 'bg-emerald-50' : 'bg-rose-100'
                        }`}
                      >
                        <td className="px-3 py-2 tabular-nums text-[#1a1814]/55">{i + 1}</td>
                        <td className="px-3 py-2">
                          <input
                            className={`${erpInputCls} !min-h-[36px] py-1 text-xs`}
                            value={row.sku}
                            onChange={(e) => {
                              const sku = e.target.value
                              setExcelPreview((prev) => {
                                if (!prev) return prev
                                const next = prev.rows.map((r) => (r.id === row.id ? { ...r, sku } : r))
                                return { ...prev, rows: syncPreviewRows(next) }
                              })
                            }}
                          />
                        </td>
                        <td className="px-3 py-2">
                          <input
                            className={`${erpInputCls} !min-h-[36px] w-20 py-1 text-xs tabular-nums`}
                            inputMode="decimal"
                            value={row.weight}
                            onChange={(e) => {
                              const weight = e.target.value
                              setExcelPreview((prev) => {
                                if (!prev) return prev
                                const next = prev.rows.map((r) =>
                                  r.id === row.id ? { ...r, weight } : r,
                                )
                                return { ...prev, rows: syncPreviewRows(next) }
                              })
                            }}
                          />
                        </td>
                        <td className="px-3 py-2">{row.metal || '—'}</td>
                        <td className="px-3 py-2 tabular-nums">{row.purity || '—'}</td>
                        <td className="max-w-[11rem] px-3 py-2 text-[11px] font-medium leading-snug text-[#1a1814] sm:max-w-none">
                          {row.reason}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--color-slate-700,#e8e4df)] px-4 py-3">
                <p className="text-xs text-[#1a1814]/65">
                  {excelPreview.rows.filter((r) => r.accepted).length} accepted ·{' '}
                  {excelPreview.rows.filter((r) => !r.accepted).length} rejected
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    className={erpBtnGhost}
                    disabled={previewBusy}
                    onClick={() => setExcelPreview(null)}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className={erpBtnPrimary}
                    disabled={previewBusy}
                    onClick={() => void confirmExcelPreview()}
                  >
                    {previewBusy ? <Loader2 className="size-4 animate-spin" /> : null}
                    Upload accepted rows
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    )
  }

  return (
    <div className="space-y-5">
      <ProductsStatusFlash msg={msg} tone={msgTone} />
      <div className={`${erpCardCls} border-rose-100 bg-gradient-to-br from-white to-rose-50/40`}>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <ScanBarcode className="size-4 text-rose-700" aria-hidden />
          <div>
            <p className="text-sm font-semibold text-[var(--color-jewelry-black,#1a1814)]">Delete tag by barcode</p>
          </div>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            ref={tagDeleteRef}
            className={erpInputCls}
            placeholder="Scan barcode or RFID tag (e.g. BM1487)…"
            value={tagDeleteCode}
            disabled={tagDeleteBusy}
            onChange={(e) => setTagDeleteCode(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                void deleteTagByBarcode()
              }
            }}
          />
          <button
            type="button"
            className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 text-sm font-semibold text-rose-800 transition hover:bg-rose-100 disabled:opacity-60"
            disabled={tagDeleteBusy || !tagDeleteCode.trim()}
            onClick={() => void deleteTagByBarcode()}
          >
            {tagDeleteBusy ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
            Delete tag
          </button>
        </div>
      </div>
      <div className={`${erpCardCls} border-blue-100 bg-gradient-to-br from-white to-blue-50/30`}>
        <p className="mb-3 text-sm font-semibold text-[var(--color-jewelry-black,#1a1814)]">Open purchase voucher (PV)</p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            className={`${erpInputCls} font-mono uppercase`}
            placeholder="PV0001"
            value={pvNumber}
            onChange={(e) => setPvNumber(e.target.value.toUpperCase())}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void openPvBatch()
            }}
          />
          <button
            type="button"
            className={`${erpBtnPrimary} w-full sm:w-auto`}
            disabled={pvBusy || !pvNumber.trim()}
            onClick={() => void openPvBatch()}
          >
            {pvBusy ? <Loader2 className="size-4 animate-spin" /> : <FileSpreadsheet className="size-4" />}
            Open PV batch
          </button>
        </div>
      </div>
      <ErpManualAddProduct
        batches={batches.map((b) => ({ id: b.id, batch_label: b.batch_label }))}
        designTree={designTree}
        printerProfileId={workstation.printerProfileId}
        hardware={hw}
        rfidEnabled={rfidEnabled}
        onDesignTreeRefresh={loadDesignTree}
        onAdded={async (batchId) => {
          await loadBatches()
          await loadBatch(batchId)
        }}
      />
      <ErpStockExcelBuilder
        existingStyles={designStyles}
        existingSkus={designSkus}
        existingProducts={designProducts}
        styleSkuMap={Object.fromEntries(
          designTree.map((s) => [
            s.style_code,
            (s.skus || []).map((sk) => sk.sku).filter(Boolean) as string[],
          ]),
        )}
      />
      <div className={erpCardCls}>
        <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-[var(--color-jewelry-black,#1a1814)]">
          <FileSpreadsheet className="size-4 text-[var(--kc-accent,#c41e3a)]" />
          Upload stock Excel
        </div>
        <label className="flex min-h-[120px] cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[var(--color-slate-700,#e8e4df)] bg-[var(--color-slate-900,#faf8f4)] px-4 py-6 transition hover:border-[var(--kc-accent,#c41e3a)]/40">
          <input
            ref={fileRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            className="hidden"
            disabled={busy}
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void onFile(f)
            }}
          />
          {busy ? (
            <Loader2 className="size-8 animate-spin text-[var(--kc-accent,#c41e3a)]" />
          ) : (
            <>
              <Upload className="mb-2 size-8 text-[var(--kc-accent,#c41e3a)]" />
              <span className="text-sm font-semibold text-[var(--color-jewelry-black,#1a1814)]">Choose .xlsx or .csv</span>
            </>
          )}
        </label>
      </div>

      <div>
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-[var(--color-jewelry-black,#1a1814)]/55">
          Recent batches
        </p>
      <ul className="space-y-2">
        {batches.length === 0 ? (
          <li className="rounded-2xl border border-dashed border-[var(--color-slate-700,#e8e4df)] bg-white/70 px-4 py-10 text-center text-sm text-[var(--color-jewelry-black,#1a1814)]/55">
            No stock uploads yet.
          </li>
        ) : (
          batches.map((b) => (
            <li key={b.id}>
              <button
                type="button"
                className={`${erpCardCls} flex w-full flex-col gap-2 text-left transition hover:border-[var(--kc-accent,#c41e3a)]/35 sm:flex-row sm:items-center sm:justify-between`}
                onClick={() => void loadBatch(b.id)}
              >
                <div className="min-w-0 flex-1">
                  <p className="break-words font-semibold text-[var(--color-jewelry-black,#1a1814)]">{b.batch_label}</p>
                  <p className="mt-0.5 text-xs leading-snug text-[var(--color-jewelry-black,#1a1814)]/60">
                    {b.piece_count ?? b.row_count} pieces ·{' '}
                    <span suppressHydrationWarning>{formatErpDateDdMmYyyy(b.created_at)}</span>
                    {b.pv_number || b.pv_category || b.pv_metal_type
                      ? ` · ${formatPvDisplaySummary(
                          {
                            pv_number: b.pv_number || b.batch_label,
                            metal_type: b.pv_metal_type,
                            pv_category: b.pv_category,
                            style_code: b.style_code,
                            sku: b.sku,
                            status: b.pv_status,
                            pv_lines: b.pv_lines,
                          },
                          { includeVendor: false, includePending: false },
                        )}`
                      : ''}
                  </p>
                </div>
                <span className="inline-flex min-h-[40px] shrink-0 items-center justify-center rounded-lg bg-[var(--kc-accent,#c41e3a)]/10 px-3 text-xs font-semibold text-[var(--kc-accent,#c41e3a)] sm:min-h-0">
                  Open batch
                </span>
              </button>
            </li>
          ))
        )}
      </ul>
      </div>
    </div>
  )
}
