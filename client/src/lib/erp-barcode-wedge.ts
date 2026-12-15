import { useEffect, useRef } from 'react'

/** USB wedge / RFID guns usually type the code in one burst; auto-submit after a short idle gap. */
const DEFAULT_MIN_LENGTH = 3
const DEFAULT_IDLE_MS = 140

/**
 * After the scan field stops changing for `idleMs`, call `onSubmit` with the trimmed value
 * and then `clear()`. Enter key can still call submit immediately from the input handler.
 */
export function useBarcodeWedgeAutoSubmit(
  value: string,
  onSubmit: (code: string) => void | Promise<void>,
  clear: () => void,
  opts?: {
    minLength?: number
    idleMs?: number
    disabled?: boolean
  },
): void {
  const minLength = opts?.minLength ?? DEFAULT_MIN_LENGTH
  const idleMs = opts?.idleMs ?? DEFAULT_IDLE_MS
  const disabled = opts?.disabled ?? false
  const busyRef = useRef(false)
  const onSubmitRef = useRef(onSubmit)
  const clearRef = useRef(clear)
  onSubmitRef.current = onSubmit
  clearRef.current = clear

  const burstStartedAt = useRef(0)
  const burstLen = useRef(0)

  useEffect(() => {
    if (disabled) return
    const trimmed = value.trim()
    if (!trimmed) {
      burstStartedAt.current = 0
      burstLen.current = 0
      return
    }
    if (!burstStartedAt.current || trimmed.length < burstLen.current) {
      burstStartedAt.current = Date.now()
    }
    burstLen.current = trimmed.length
    if (trimmed.length < minLength) return

    const timer = window.setTimeout(() => {
      const elapsed = Date.now() - burstStartedAt.current
      const perChar = elapsed / Math.max(trimmed.length, 1)
      // Scanners dump the whole code in one burst. Typed digits wait for Enter.
      if (perChar > 70) return
      if (busyRef.current) return
      busyRef.current = true
      void Promise.resolve(onSubmitRef.current(trimmed))
        .then(() => clearRef.current())
        .finally(() => {
          busyRef.current = false
        })
    }, idleMs)

    return () => window.clearTimeout(timer)
  }, [value, disabled, minLength, idleMs])
}