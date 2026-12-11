import { buildWhatsAppShareLink } from '@/lib/whatsapp'
import { openExternalUrl, shouldUseSameTabWhatsAppNavigation } from '@/lib/cart-order-whatsapp'
import { openPdfOverlay } from '@/lib/pdf-viewer-overlay-store'
import {
  printPdfBlobViaLocalAgent,
  type ErpPdfPrintTarget,
} from '@/lib/erp-billing-print'
import { getLocalPrintAgentInfo } from '@/lib/erp-local-print'

function openWhatsAppFallback(text: string, explicitHref?: string | null) {
  const href =
    typeof explicitHref === 'string' && explicitHref.trim().length > 0
      ? explicitHref.trim()
      : buildWhatsAppShareLink(text)
  openExternalUrl(href, { preferNewTab: !shouldUseSameTabWhatsAppNavigation() })
}

/** iPhone / iPad (incl. iPadOS desktop UA). */
export function isIosDevice(): boolean {
  if (typeof navigator === 'undefined') return false
  const ua = navigator.userAgent || ''
  if (/iPad|iPhone|iPod/.test(ua)) return true
  return navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1
}

export function isMobileBrowser(): boolean {
  if (typeof navigator === 'undefined') return false
  return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(
    navigator.userAgent || '',
  )
}

/**
 * iOS (and most mobile) lose the user-activation token while a PDF is generating.
 * Show an action sheet so Share runs on a fresh tap.
 */
export function shouldPresentPdfShareSheet(): boolean {
  if (typeof navigator === 'undefined') return false
  return isIosDevice() || (isMobileBrowser() && typeof navigator.share === 'function')
}

function triggerDownload(blob: Blob, filename: string) {
  const file =
    blob instanceof File
      ? blob
      : new File([blob], filename, { type: blob.type || 'application/pdf' })
  const url = URL.createObjectURL(file)
  try {
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    a.rel = 'noopener'
    document.body.appendChild(a)
    a.click()
    a.remove()
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 30_000)
  }
}

/** Save a PDF blob to the user’s device (desktop save-as / Android Downloads). */
export function downloadPdfBlob(blob: Blob, filename: string): void {
  triggerDownload(blob, filename)
}

export type PrintPdfBlobOptions = {
  /** When true, skip browser print and only use the local agent (throws if unavailable). */
  localOnly?: boolean
  /** Hardware printer profile for PDF routing (default: billing / Epson billing printer). */
  printerTarget?: ErpPdfPrintTarget
  /** When false, always use the browser print dialog. */
  preferLocalAgent?: boolean
}

/** Open PDF in a hidden iframe and trigger the browser print dialog. */
export function printPdfBlobInBrowser(blob: Blob): void {
  if (typeof document === 'undefined') return
  const url = URL.createObjectURL(blob)
  const iframe = document.createElement('iframe')
  iframe.style.position = 'fixed'
  iframe.style.right = '0'
  iframe.style.bottom = '0'
  iframe.style.width = '0'
  iframe.style.height = '0'
  iframe.style.border = 'none'
  iframe.src = url
  document.body.appendChild(iframe)
  iframe.onload = () => {
    try {
      iframe.contentWindow?.focus()
      iframe.contentWindow?.print()
    } catch {
      void openPdfBlobInViewer(blob, { filename: 'print.pdf', title: 'Print preview' })
    }
  }
  setTimeout(() => {
    iframe.remove()
    URL.revokeObjectURL(url)
  }, 120_000)
}

/**
 * Print a PDF: on shop PCs with KC Print Service running, sends to the Epson named in Hardware;
 * otherwise opens the browser print dialog (mobile / no agent).
 */
export type PrintPdfBlobResult = {
  mode: 'local' | 'browser'
  /** Shown when local agent failed and the browser print dialog was used instead. */
  fallbackNote?: string
}

export async function printPdfBlob(blob: Blob, opts?: PrintPdfBlobOptions): Promise<PrintPdfBlobResult> {
  const preferLocal = opts?.preferLocalAgent !== false && !isMobileBrowser()
  let fallbackNote: string | undefined
  if (preferLocal) {
    try {
      const info = await getLocalPrintAgentInfo()
      if (info.ok) {
        if (info.pdfSilent === false) {
          fallbackNote =
            'One-click PDF needs SumatraPDF on this PC. Close the print window, run: winget install -e --id SumatraPDF.SumatraPDF, then restart START-KC-Label-Print.bat. Opening the browser print dialog now.'
        } else {
          await printPdfBlobViaLocalAgent(blob, opts?.printerTarget ?? 'billing')
          return { mode: 'local' }
        }
      } else if (opts?.localOnly) {
        throw new Error('Local print service is not running on this PC.')
      }
    } catch (e) {
      if (opts?.localOnly) throw e
      const msg = e instanceof Error ? e.message : ''
      if (msg.trim()) {
        fallbackNote = `${msg} Opening the browser print dialog — choose your Epson printer there.`
      }
    }
  } else if (opts?.localOnly) {
    throw new Error('Local print is not available on this device.')
  }
  printPdfBlobInBrowser(blob)
  return { mode: 'browser', fallbackNote }
}

export type InvoiceCopyViewerControl = {
  labels: [string, string, string]
  index: number
  regenerate: (index: number) => Promise<Blob>
}

export type OpenPdfViewerOptions = {
  filename: string
  title?: string
  text?: string
  fallbackWhatsAppText?: string
  fallbackWhatsAppHref?: string | null
  customerWhatsAppHref?: string | null
  /** 10-digit customer mobile — shown in viewer and used for WhatsApp send */
  customerMobile?: string | null
  brandLabel?: string
  /** Marlecha tax invoice: preview copy selector; download/print/share use the active copy only. */
  invoiceCopy?: InvoiceCopyViewerControl
  /** Route Print to Hardware Epson billing vs sheet (A4/L3250). */
  printPrinterTarget?: import('@/lib/erp-billing-print').ErpPdfPrintTarget
}

export type PdfShareSheetPayload = {
  blob: Blob
  filename: string
  title: string
  text: string
  fallbackWhatsAppText: string
  invoiceCopyLabels?: [string, string, string]
  rebuildWithCopyIndex?: (index: number) => Promise<Blob>
  fallbackWhatsAppHref?: string | null
  customerWhatsAppHref?: string | null
  customerMobile?: string | null
  brandLabel?: string
}

export function invoiceCopyOptsFromPayload(payload: PdfShareSheetPayload): Pick<OpenPdfViewerOptions, 'invoiceCopy'> {
  if (!payload.invoiceCopyLabels || !payload.rebuildWithCopyIndex) return {}
  return {
    invoiceCopy: {
      labels: payload.invoiceCopyLabels,
      index: 0,
      regenerate: payload.rebuildWithCopyIndex,
    },
  }
}

export function openPdfViewerOptionsFromPayload(
  payload: PdfShareSheetPayload,
  extra?: Omit<OpenPdfViewerOptions, 'filename' | 'invoiceCopy'>,
): OpenPdfViewerOptions {
  return {
    filename: payload.filename,
    title: payload.title,
    text: payload.text,
    fallbackWhatsAppText: payload.fallbackWhatsAppText,
    fallbackWhatsAppHref: payload.fallbackWhatsAppHref,
    customerWhatsAppHref: payload.customerWhatsAppHref,
    customerMobile: payload.customerMobile,
    brandLabel: payload.brandLabel,
    ...invoiceCopyOptsFromPayload(payload),
    ...extra,
  }
}

/** Open PDF in an in-page overlay (same tab — never navigate to raw blob: URLs). */
export async function openPdfBlobInViewer(blob: Blob, opts?: OpenPdfViewerOptions): Promise<void> {
  if (typeof window === 'undefined') return

  const filename = (opts?.filename || '').trim() || 'document.pdf'
  openPdfOverlay(blob, {
    filename,
    title: opts?.title || filename,
    text: opts?.text || opts?.filename || filename,
    fallbackWhatsAppText: opts?.fallbackWhatsAppText || opts?.text || filename,
    fallbackWhatsAppHref: opts?.fallbackWhatsAppHref ?? null,
    customerWhatsAppHref: opts?.customerWhatsAppHref ?? null,
    customerMobile: opts?.customerMobile ?? null,
    brandLabel: opts?.brandLabel,
    invoiceCopy: opts?.invoiceCopy,
    printPrinterTarget:
      opts?.printPrinterTarget ?? (opts?.invoiceCopy ? 'sheet' : 'billing'),
  })
}

/** Default PDF action — open viewer tab instead of downloading. */
export async function presentPdfBlob(blob: Blob, filename: string, opts?: Omit<OpenPdfViewerOptions, 'filename'>) {
  await openPdfBlobInViewer(blob, { filename, ...opts })
}

export type SharePdfBlobOptions = {
  title: string
  text: string
  fallbackWhatsAppText: string
  fallbackWhatsAppHref?: string | null
  customerWhatsAppHref?: string | null
  customerMobile?: string | null
}

export type SharePdfNativeResult = 'shared' | 'cancelled' | 'unsupported' | 'failed'

/** System share sheet with PDF file — must run inside a user tap (iOS requirement). */
export async function sharePdfFileNative(
  blob: Blob,
  filename: string,
  opts: Pick<SharePdfBlobOptions, 'title' | 'text'>,
): Promise<SharePdfNativeResult> {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
    return 'unsupported'
  }

  const file = new File([blob], filename, { type: 'application/pdf' })
  const payload: ShareData = {
    files: [file],
    title: opts.title,
    text: opts.text,
  }

  try {
    if (typeof navigator.canShare === 'function' && !navigator.canShare(payload)) {
      return 'unsupported'
    }
    await navigator.share(payload)
    return 'shared'
  } catch (e) {
    const err = e as Error
    if (err?.name === 'AbortError') return 'cancelled'
    return 'failed'
  }
}

/**
 * Desktop / Android auto-flow: download then try share.
 * On iOS, prefer {@link shouldPresentPdfShareSheet} + {@link sharePdfFileNative} on a second tap.
 */
export async function sharePdfBlob(blob: Blob, filename: string, opts: SharePdfBlobOptions): Promise<void> {
  await openPdfBlobInViewer(blob, {
    filename,
    title: opts.title,
    text: opts.text,
    fallbackWhatsAppText: opts.fallbackWhatsAppText,
    fallbackWhatsAppHref: opts.fallbackWhatsAppHref,
    customerWhatsAppHref: opts.customerWhatsAppHref,
    customerMobile: opts.customerMobile,
  })
}

export async function shareCatalogPdfBlob(blob: Blob, filename: string): Promise<void> {
  return sharePdfBlob(blob, filename, {
    title: 'KC Jewellers catalogue',
    text: 'KC Jewellers — catalogue PDF',
    fallbackWhatsAppText: `KC Jewellers — catalogue PDF (${filename}). Attach the file you just saved.`,
  })
}
