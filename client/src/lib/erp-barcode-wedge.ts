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

  useEffect(() => {
    if (disabled) return
    const trimmed = value.trim()
    if (trimmed.length < minLength) return

    const timer = window.setTimeout(() => {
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