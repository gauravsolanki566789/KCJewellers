'use client'

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react'
import { ChevronDown, ChevronRight, Search, X } from 'lucide-react'

export type CatalogNavSub = {
  id: number
  name: string
  slug: string
  products: unknown[]
}

export type CatalogNavCategory = {
  id: number
  name: string
  slug: string
  subcategories: CatalogNavSub[]
}

type Props = {
  categories: CatalogNavCategory[]
  activeStyleId: number | null
  activeSkuId: number | null
  styleNavSubmenuCollapsed: boolean
  metalLabel: string
  emptyHint?: string
  onStyleClick: (cat: CatalogNavCategory) => void
  onSkuClick: (sub: CatalogNavSub, catId: number) => void
  renderStyleLeading?: (cat: CatalogNavCategory) => ReactNode
  renderSkuLeading?: (sub: CatalogNavSub, cat: CatalogNavCategory) => ReactNode
  variant: 'desktop' | 'mobile'
  /** Optional: scroll active chip into view (mobile strip). */
  mobileStyleStripRef?: RefObject<HTMLDivElement | null>
  mobileSkuStripRef?: RefObject<HTMLDivElement | null>
}

function matchesQuery(name: string, q: string): boolean {
  if (!q) return true
  return name.toLowerCase().includes(q)
}

function initialLetter(name: string): string {
  const ch = String(name || '')
    .trim()
    .charAt(0)
    .toUpperCase()
  if (ch >= 'A' && ch <= 'Z') return ch
  return '#'
}

function StyleSearchField({
  query,
  setQuery,
  categoriesCount,
  inputRef,
}: {
  query: string
  setQuery: (v: string) => void
  categoriesCount: number
  inputRef?: RefObject<HTMLInputElement | null>
}) {
  return (
    <div className="relative">
      <Search
        className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-[var(--color-jewelry-black,#1a1814)]/40"
        aria-hidden
      />
      <input
        ref={inputRef}
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={`Find style… (${categoriesCount})`}
        autoComplete="off"
        enterKeyHint="search"
        className="h-9 w-full rounded-lg border border-stone-200/90 bg-white pl-8 pr-8 text-sm text-[var(--color-jewelry-black,#1a1814)] placeholder:text-[var(--color-jewelry-black,#1a1814)]/40 outline-none transition focus:border-amber-500/40 focus:ring-2 focus:ring-amber-500/15"
        aria-label="Filter catalogue styles"
      />
      {query ? (
        <button
          type="button"
          onClick={() => setQuery('')}
          className="absolute right-1.5 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-[var(--color-jewelry-black,#1a1814)]/45 hover:bg-stone-100 hover:text-[var(--color-jewelry-black,#1a1814)]"
          aria-label="Clear style filter"
        >
          <X className="size-3.5" />
        </button>
      ) : null}
    </div>
  )
}

export default function CatalogStyleNavigator({
  categories,
  activeStyleId,
  activeSkuId,
  styleNavSubmenuCollapsed,
  metalLabel,
  emptyHint,
  onStyleClick,
  onSkuClick,
  renderStyleLeading,
  renderSkuLeading,
  variant,
  mobileStyleStripRef,
  mobileSkuStripRef,
}: Props) {
  const [query, setQuery] = useState('')
  const [mobileBrowseOpen, setMobileBrowseOpen] = useState(false)
  const listRef = useRef<HTMLElement | null>(null)
  const sheetListRef = useRef<HTMLElement | null>(null)
  const letterRefs = useRef<Map<string, HTMLElement>>(new Map())
  const sheetInputRef = useRef<HTMLInputElement | null>(null)

  const q = query.trim().toLowerCase()

  const filtered = useMemo(() => {
    if (!q) return categories
    return categories.filter((cat) => {
      if (matchesQuery(cat.name, q)) return true
      return cat.subcategories.some((s) => matchesQuery(s.name, q))
    })
  }, [categories, q])

  const letters = useMemo(() => {
    const set = new Set<string>()
    for (const cat of filtered) set.add(initialLetter(cat.name))
    return [...set].sort((a, b) => {
      if (a === '#') return 1
      if (b === '#') return -1
      return a.localeCompare(b)
    })
  }, [filtered])

  const jumpToLetter = useCallback(
    (letter: string, root: HTMLElement | null) => {
      const el = letterRefs.current.get(letter)
      if (!el || !root) return
      const rootRect = root.getBoundingClientRect()
      const elRect = el.getBoundingClientRect()
      root.scrollTop += elRect.top - rootRect.top - 8
    },
    [],
  )

  useEffect(() => {
    if (!mobileBrowseOpen) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const t = window.setTimeout(() => sheetInputRef.current?.focus(), 40)
    return () => {
      document.body.style.overflow = prev
      window.clearTimeout(t)
    }
  }, [mobileBrowseOpen])

  const letterRail = (getRoot: () => HTMLElement | null) =>
    letters.length > 4 ? (
      <div className="flex flex-wrap gap-0.5 px-0.5" role="navigation" aria-label="Jump to letter">
        {letters.map((letter) => (
          <button
            key={letter}
            type="button"
            onClick={() => jumpToLetter(letter, getRoot())}
            className="flex h-6 min-w-6 items-center justify-center rounded px-1 text-[10px] font-semibold text-[var(--color-jewelry-black,#1a1814)]/55 hover:bg-amber-500/10 hover:text-amber-700"
          >
            {letter}
          </button>
        ))}
      </div>
    ) : null

  const renderList = (opts?: { onPicked?: () => void; dense?: boolean }) => {
    if (filtered.length === 0) {
      return (
        <p className="px-2 py-4 text-sm text-[var(--color-jewelry-black,#1a1814)]/55">
          {q
            ? `No styles match “${query.trim()}”.`
            : emptyHint || `No ${metalLabel} styles`}
        </p>
      )
    }

    let lastLetter = ''
    return filtered.map((cat) => {
      const letter = initialLetter(cat.name)
      const showLetter = letter !== lastLetter
      lastLetter = letter
      const isExpanded =
        activeStyleId === cat.id &&
        !(styleNavSubmenuCollapsed && cat.subcategories.length > 0)
      const isActive = activeStyleId === cat.id

      return (
        <div
          key={cat.id}
          ref={
            showLetter
              ? (el) => {
                  if (el) letterRefs.current.set(letter, el)
                  else letterRefs.current.delete(letter)
                }
              : undefined
          }
        >
          {showLetter ? (
            <p className="sticky top-0 z-[1] bg-[color-mix(in_oklab,var(--kc-surface,#faf7f2)_92%,white)] px-2 py-1 text-[10px] font-bold tracking-[0.14em] text-[var(--color-jewelry-black,#1a1814)]/40 backdrop-blur-sm">
              {letter}
            </p>
          ) : null}
          <div
            className={`flex w-full items-center gap-1 rounded-lg px-0.5 ${
              isActive ? 'bg-amber-500/10' : ''
            }`}
          >
            {renderStyleLeading?.(cat)}
            <button
              type="button"
              onClick={() => {
                onStyleClick(cat)
                opts?.onPicked?.()
              }}
              data-catalog-nav-active={
                isActive && cat.subcategories.length === 0 ? 'true' : undefined
              }
              aria-expanded={
                cat.subcategories.length > 0
                  ? activeStyleId === cat.id
                    ? !styleNavSubmenuCollapsed
                    : false
                  : undefined
              }
              className={`flex min-w-0 flex-1 items-center justify-between gap-2 rounded-lg px-2 text-left transition-colors touch-manipulation ${
                opts?.dense ? 'min-h-8 py-1' : 'min-h-9 py-1.5'
              } ${
                isActive
                  ? 'font-semibold text-amber-800'
                  : 'text-[var(--color-jewelry-black,#1a1814)]/75 hover:bg-stone-900/5 hover:text-[var(--color-jewelry-black,#1a1814)]'
              }`}
            >
              <span className="truncate text-[13px] font-semibold tracking-wide uppercase">
                {cat.name}
              </span>
              {isExpanded ? (
                <ChevronDown className="size-3.5 shrink-0 opacity-45" />
              ) : (
                <ChevronRight className="size-3.5 shrink-0 opacity-45" />
              )}
            </button>
          </div>

          {isExpanded && cat.subcategories.length > 0 ? (
            <div className="mb-1 ml-2 space-y-0.5 border-l border-stone-200 pl-2">
              {cat.subcategories.map((sub) => {
                const isSubActive = activeSkuId === sub.id
                return (
                  <div
                    key={sub.id}
                    className={`flex w-full items-center gap-1 rounded-md px-0.5 ${
                      isSubActive ? 'bg-amber-500/10' : ''
                    }`}
                  >
                    {renderSkuLeading?.(sub, cat)}
                    <button
                      type="button"
                      onClick={() => {
                        onSkuClick(sub, cat.id)
                        opts?.onPicked?.()
                      }}
                      data-catalog-nav-active={isSubActive ? 'true' : undefined}
                      className={`min-h-8 min-w-0 flex-1 rounded-md px-2 py-1 text-left text-[13px] transition-colors touch-manipulation ${
                        isSubActive
                          ? 'font-semibold text-amber-800'
                          : 'text-[var(--color-jewelry-black,#1a1814)]/65 hover:bg-stone-900/5 hover:text-[var(--color-jewelry-black,#1a1814)]'
                      }`}
                    >
                      {sub.name}
                      <span className="ml-1.5 text-[11px] font-medium tabular-nums text-[var(--color-jewelry-black,#1a1814)]/40">
                        {sub.products.length}
                      </span>
                    </button>
                  </div>
                )
              })}
            </div>
          ) : null}
        </div>
      )
    })
  }

  if (variant === 'desktop') {
    return (
      <div className="flex h-full min-h-0 flex-col gap-2 rounded-xl border border-stone-200/80 bg-white/80 p-2.5 shadow-sm">
        <div className="shrink-0 space-y-1.5">
          <div className="flex items-center justify-between gap-2 px-0.5">
            <h3 className="text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--color-jewelry-black,#1a1814)]/45">
              Styles
            </h3>
            <span className="text-[10px] tabular-nums text-[var(--color-jewelry-black,#1a1814)]/40">
              {filtered.length}
              {q ? ` / ${categories.length}` : ''}
            </span>
          </div>
          <StyleSearchField query={query} setQuery={setQuery} categoriesCount={categories.length} />
          {letterRail(() => listRef.current)}
        </div>
        <nav
          ref={listRef}
          className="min-h-0 flex-1 space-y-0.5 overflow-y-auto overscroll-contain pr-0.5 kc-scroll-contain"
          aria-label="Catalogue styles"
        >
          {renderList({ dense: true })}
        </nav>
      </div>
    )
  }

  const chipCats = q ? filtered : categories
  const active = categories.find((c) => c.id === activeStyleId) ?? null

  return (
    <div className="space-y-1.5 lg:hidden">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <StyleSearchField query={query} setQuery={setQuery} categoriesCount={categories.length} />
        </div>
        <button
          type="button"
          onClick={() => setMobileBrowseOpen(true)}
          className="inline-flex h-9 shrink-0 items-center rounded-lg border border-stone-200 bg-white px-3 text-[11px] font-semibold uppercase tracking-wide text-[var(--color-jewelry-black,#1a1814)] shadow-sm touch-manipulation"
        >
          All
        </button>
      </div>

      <div
        ref={mobileStyleStripRef}
        className="flex gap-2 overflow-x-auto pb-1 scrollbar-hide kc-scroll-contain"
      >
        {chipCats.map((cat) => (
          <button
            key={cat.id}
            type="button"
            onClick={() => onStyleClick(cat)}
            data-catalog-nav-active={activeStyleId === cat.id ? 'true' : undefined}
            className={`kc-nav-chip touch-manipulation ${
              activeStyleId === cat.id ? 'kc-nav-chip--active' : ''
            }`}
          >
            {cat.name}
          </button>
        ))}
        {chipCats.length === 0 ? (
          <p className="py-2 text-sm text-[var(--color-jewelry-black,#1a1814)]/55">
            {q ? `No match for “${query.trim()}”.` : emptyHint || `No ${metalLabel} styles`}
          </p>
        ) : null}
      </div>

      {active && active.subcategories.length > 0 && !styleNavSubmenuCollapsed ? (
        <div
          ref={mobileSkuStripRef}
          className="flex gap-2 overflow-x-auto pb-1 scrollbar-hide kc-scroll-contain"
        >
          {active.subcategories.map((sub) => (
            <button
              key={sub.id}
              type="button"
              onClick={() => onSkuClick(sub, active.id)}
              data-catalog-nav-active={activeSkuId === sub.id ? 'true' : undefined}
              className={`kc-chip text-xs touch-manipulation ${
                activeSkuId === sub.id ? 'kc-chip--active' : ''
              }`}
            >
              {sub.name}
              <span className="ml-1 opacity-50 tabular-nums">{sub.products.length}</span>
            </button>
          ))}
        </div>
      ) : null}

      {mobileBrowseOpen ? (
        <div
          className="fixed inset-0 z-[80] flex flex-col bg-[#faf7f2] text-[var(--color-jewelry-black,#1a1814)]"
          role="dialog"
          aria-modal="true"
          aria-label="Browse catalogue styles"
        >
          <div className="safe-area-pt flex items-center gap-2 border-b border-stone-200 bg-white px-3 py-2.5">
            <p className="min-w-0 flex-1 truncate text-sm font-semibold">
              Browse {metalLabel} styles
            </p>
            <button
              type="button"
              onClick={() => setMobileBrowseOpen(false)}
              className="inline-flex h-9 items-center rounded-lg px-3 text-sm font-medium text-amber-800 touch-manipulation"
            >
              Done
            </button>
          </div>
          <div className="space-y-2 border-b border-stone-200 bg-white px-3 py-2">
            <StyleSearchField
              query={query}
              setQuery={setQuery}
              categoriesCount={categories.length}
              inputRef={sheetInputRef}
            />
            {letterRail(() => sheetListRef.current)}
          </div>
          <nav
            ref={sheetListRef}
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-2 pb-[calc(4.5rem+env(safe-area-inset-bottom,0px))] kc-scroll-contain"
          >
            {renderList({
              dense: true,
              onPicked: () => setMobileBrowseOpen(false),
            })}
          </nav>
        </div>
      ) : null}
    </div>
  )
}
