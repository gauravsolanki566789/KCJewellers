/** Route completed sales without valid GSTIN to Hitesh/Jainav ledger (not official SALE bills). */

export type ErpPaymentMethod = 'cash' | 'upi' | 'gpay' | 'card' | 'bank' | 'mixed'

export function hasValidGstin(gst: string | null | undefined): boolean {
  const s = String(gst || '').trim().toUpperCase()
  return /^[0-9]{2}[A-Z0-9]{13}$/.test(s)
}

function cashCollectedForJainav(
  paymentMethod?: string | null,
  collectedAmountInr?: string | number | null,
): boolean {
  const pay = String(paymentMethod || '').trim().toLowerCase()
  if (pay !== 'cash') return false
  const raw = collectedAmountInr
  if (raw == null || String(raw).trim() === '') return false
  const amount = Number(raw)
  return Number.isFinite(amount) && amount > 0
}

export function previewLedgerLane(
  paymentMethod: ErpPaymentMethod,
  collectedAmountInr?: string | number | null,
  jainavModeUnlocked = false,
): 'hitesh' | 'jainav' {
  if (jainavModeUnlocked) return 'jainav'
  return cashCollectedForJainav(paymentMethod, collectedAmountInr) ? 'jainav' : 'hitesh'
}

/** Jainav unlock, or cash + cash-received amount (> 0), routes the sale to the SCB lane. */
export function shouldRouteSaleToShadow(session: {
  customerGst?: string | null
  paymentMethod?: string | null
  collectedAmountInr?: number | string | null
  jainavModeUnlocked?: boolean
}): boolean {
  if (session.jainavModeUnlocked) return true
  return cashCollectedForJainav(session.paymentMethod, session.collectedAmountInr)
}
