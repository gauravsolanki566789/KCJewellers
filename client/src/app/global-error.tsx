'use client'

/**
 * Root error UI — must not import app providers (they are unavailable here).
 * Keeps `next build` from failing on static prerender of `/_global-error`.
 */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: '100vh',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 12,
          padding: 24,
          fontFamily: 'system-ui, sans-serif',
          background: '#f7f4ef',
          color: '#1a1814',
        }}
      >
        <h1 style={{ fontSize: '1.25rem', fontWeight: 600, margin: 0 }}>Something went wrong</h1>
        <p style={{ fontSize: '0.875rem', margin: 0, opacity: 0.75, textAlign: 'center', maxWidth: 360 }}>
          {error?.message?.trim() || 'An unexpected error occurred. Please try again.'}
        </p>
        <button
          type="button"
          onClick={() => reset()}
          style={{
            marginTop: 8,
            padding: '10px 20px',
            borderRadius: 12,
            border: 'none',
            cursor: 'pointer',
            fontWeight: 600,
            background: '#1b5e20',
            color: '#fff',
          }}
        >
          Try again
        </button>
      </body>
    </html>
  )
}