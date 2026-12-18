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
import { ChevronDown, ChevronRight, LayoutGrid, Search, X } from 'lucide-react'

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

const LARGE_CATALOG_THRESHOLD = 18
const RECENT_STYLES_KEY = 'kc-catalog-recent-style-ids'
const RECENT_MAX = 6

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

function compareCatalogNavCategories(a: CatalogNavCategory, b: CatalogNavCategory): number {
  const la = initialLetter(a.name)
  const lb = initialLetter(b.name)
  if (la !== lb) {
    if (la === '#') return 1
    if (lb === '#') return -1
    return la.localeCompare(lb)
  }
  const byName = String(a.name || '').localeCompare(String(b.name || ''), undefined, {
    sensitivity: 'base',
  })
  if (byName !== 0) return byName
  return a.id - b.id
}

function readRecentIds(): number[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = sessionStorage.getItem(RECENT_STYLES_KEY)
    const parsed = raw ? (JSON.parse(raw) as unknown) : []
    if (!Array.isArray(parsed)) return []
    return parsed
      .map((n) => parseInt(String(n), 10))
      .filter((n) => Number.isFinite(n) && n > 0)
      .slice(0, RECENT_MAX)
  } catch {
    return []
  }
}

function pushRecentStyleId(id: number) {
  if (typeof window === 'undefined') return
  try {
    const prev = readRecentIds().filter((x) => x !== id)
    sessionStorage.setItem(
      RECENT_STYLES_KEY,
      JSON.stringify([id, ...prev].slice(0, RECENT_MAX)),
    )
  } catch {
    /* ignore */
  }
}

function StyleSearchField({
  query,
  setQuery,
  categoriesCount,
  inputRef,
  onPick,
  suggestions,
}: {
  query: string
  setQuery: (v: string) => void
  categoriesCount: number
  inputRef?: RefObject<HTMLInputElement | null>
  onPick?: (cat: CatalogNavCategory) => void
  suggestions?: CatalogNavCategory[]
}) {
  const listId = 'kc-style-search-suggestions'
  const showSuggestions = !!onPick && query.trim().length > 0 && (suggestions?.length ?? 0) > 0

  return (
    <div className="relative">
      <Search
        className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-[var(--color-jewelry-black,#1a1814)]/50"
        aria-hidden
      />
      <input
        ref={inputRef}
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={`Search styles (${categoriesCount})`}
        autoComplete="off"
        enterKeyHint="search"
        list={showSuggestions ? listId : undefined}
        className="h-10 w-full rounded-lg border border-stone-200/90 bg-white pl-8 pr-8 text-sm text-[var(--color-jewelry-black,#1a1814)] placeholder:text-[var(--color-jewelry-black,#1a1814)]/45 outline-none transition focus:border-amber-500/50 focus:ring-2 focus:ring-amber-500/15"
        aria-label="Search catalogue styles"
      />
      {query ? (
        <button
          type="button"
          onClick={() => setQuery('')}
          className="absolute right-1.5 top-1/2 flex size-7 -translate-y-1/2 items-center justify-center rounded-md text-[var(--color-jewelry-black,#1a1814)]/55 hover:bg-stone-100"
          aria-label="Clear style search"
        >
          <X className="size-3.5" />
        </button>
      ) : null}
      {showSuggestions ? (
        <ul
          id={listId}
          className="absolute left-0 right-0 top-[calc(100%+4px)] z-20 max-h-52 overflow-y-auto rounded-lg border border-stone-200 bg-white py-1 shadow-lg"
          role="listbox"
        >
          {(suggestions ?? []).slice(0, 12).map((cat) => (
            <li key={cat.id}>
              <button
                type="button"
                role="option"
                className="flex w-full min-h-10 items-center px-3 text-left text-sm font-medium text-[var(--color-jewelry-black,#1a1814)] hover:bg-amber-500/10 touch-manipulation"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onPick!(cat)
                  setQuery('')
                }}
              >
                <span className="truncate uppercase tracking-wide">{cat.name}</span>
              </button>
            </li>
          ))}
        </ul>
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
  const [desktopBrowseAll, setDesktopBrowseAll] = useState(
    () => categories.length < LARGE_CATALOG_THRESHOLD,
  )
  const [recentIds, setRecentIds] = useState<number[]>([])
  const listRef = useRef<HTMLElement | null>(null)
  const sheetListRef = useRef<HTMLElement | null>(null)
  const letterRefs = useRef<Map<string, HTMLElement>>(new Map())
  const sheetInputRef = useRef<HTMLInputElement | null>(null)

  const isLargeCatalog = categories.length >= LARGE_CATALOG_THRESHOLD

  useEffect(() => {
    setRecentIds(readRecentIds())
  }, [])

  /** Small-metal trees show every collection; large trees start compact until “Browse all”. */
  useEffect(() => {
    if (categories.length < LARGE_CATALOG_THRESHOLD) {
      setDesktopBrowseAll(true)
      return
    }
    if (!query.trim()) {
      setDesktopBrowseAll(false)
    }
  }, [isLargeCatalog, categories.length, metalLabel, query])

  const q = query.trim().toLowerCase()

  const filtered = useMemo(() => {
    if (!q) return categories
    return categories.filter((cat) => {
      if (matchesQuery(cat.name, q)) return true
      return cat.subcategories.some((s) => matchesQuery(s.name, q))
    })
  }, [categories, q])

  /** Letter headers assume contiguous A–Z runs; sort by name within each letter. */
  const alphabetizedFiltered = useMemo(
    () => [...filtered].sort(compareCatalogNavCategories),
    [filtered],
  )

  const searchSuggestions = useMemo(() => {
    if (!q) return []
    return filtered.slice(0, 20)
  }, [filtered, q])

  const recentCategories = useMemo(() => {
    const out: CatalogNavCategory[] = []
    for (const id of recentIds) {
      const cat = categories.find((c) => c.id === id)
      if (cat) out.push(cat)
    }
    return out
  }, [categories, recentIds])

  const desktopListCategories = useMemo(() => {
    if (variant !== 'desktop') return alphabetizedFiltered
    if (q || desktopBrowseAll) return alphabetizedFiltered
    const active = alphabetizedFiltered.find((c) => c.id === activeStyleId)
    if (active) return [active]
    const combined = [...recentCategories]
    for (const c of alphabetizedFiltered.slice(0, 6)) {
      if (!combined.some((x) => x.id === c.id)) combined.push(c)
    }
    return combined.slice(0, 8)
  }, [
    variant,
    alphabetizedFiltered,
    q,
    desktopBrowseAll,
    activeStyleId,
    recentCategories,
  ])

  const letters = useMemo(() => {
    const set = new Set<string>()
    for (const cat of filtered) set.add(initialLetter(cat.name))
    return [...set].sort((a, b) => {
      if (a === '#') return 1
      if (b === '#') return -1
      return a.localeCompare(b)
    })
  }, [filtered])

  const pickStyle = useCallback(
    (cat: CatalogNavCategory, onPicked?: () => void) => {
      pushRecentStyleId(cat.id)
      setRecentIds(readRecentIds())
      onStyleClick(cat)
      onPicked?.()
    },
    [onStyleClick],
  )

  const jumpToLetter = useCallback((letter: string, root: HTMLElement | null) => {
    if (!root || !letter) return
    const target =
      root.querySelector<HTMLElement>(`[data-catalog-letter="${letter}"]`) ||
      letterRefs.current.get(letter)
    if (!target) return
    const nextTop =
      target.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop - 6
    root.scrollTo({ top: Math.max(0, nextTop), behavior: 'smooth' })
  }, [])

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
    letters.length > 1 ? (
      <div
        className="flex flex-wrap gap-0.5 px-0.5"
        role="navigation"
        aria-label="Jump to letter"
      >
        {letters.map((letter) => (
          <button
            key={letter}
            type="button"
            onClick={(e) => {
              e.preventDefault()
              e.stopPropagation()
              jumpToLetter(letter, getRoot())
            }}
            className="flex h-8 min-w-8 items-center justify-center rounded-md px-1 text-[11px] font-bold text-[var(--color-jewelry-black,#1a1814)] hover:bg-amber-500/15 hover:text-amber-950 active:bg-amber-500/25 touch-manipulation"
          >
            {letter}
          </button>
        ))}
      </div>
    ) : null

  const renderList = (
    listCategories: CatalogNavCategory[],
    opts?: { onPicked?: () => void; dense?: boolean; showRecent?: boolean },
  ) => {
    if (listCategories.length === 0 && !opts?.showRecent) {
      return (
        <p className="px-2 py-4 text-sm text-[var(--color-jewelry-black,#1a1814)]/60">
          {q ? `No styles match “${query.trim()}”.` : emptyHint || `No ${metalLabel} styles`}
        </p>
      )
    }

    const blocks: ReactNode[] = []

    if (opts?.showRecent && recentCategories.length > 0 && !q) {
      blocks.push(
        <div key="recent" className="mb-2 px-1">
          <p className="mb-1 text-[10px] font-bold uppercase tracking-[0.12em] text-[var(--color-jewelry-black,#1a1814)]/45">
            Recent
          </p>
          <div className="flex flex-wrap gap-1">
            {recentCategories.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => pickStyle(cat, opts?.onPicked)}
                className={`max-w-full truncate rounded-full px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide touch-manipulation ${
                  activeStyleId === cat.id
                    ? 'bg-amber-500/20 text-amber-950 ring-1 ring-amber-500/35'
                    : 'bg-stone-100 text-[var(--color-jewelry-black,#1a1814)] hover:bg-amber-500/10'
                }`}
              >
                {cat.name}
              </button>
            ))}
          </div>
        </div>,
      )
    }

    let lastLetter = ''
    for (const cat of listCategories) {
      const letter = initialLetter(cat.name)
      const showLetter = letter !== lastLetter
      lastLetter = letter
      const isExpanded =
        activeStyleId === cat.id &&
        !(styleNavSubmenuCollapsed && cat.subcategories.length > 0)
      const isActive = activeStyleId === cat.id

      blocks.push(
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
            <p
              data-catalog-letter={letter}
              className="sticky top-0 z-[1] bg-[color-mix(in_oklab,var(--kc-surface,#faf7f2)_94%,white)] px-2 py-1 text-[10px] font-bold tracking-[0.14em] text-[var(--color-jewelry-black,#1a1814)]/50 backdrop-blur-sm"
            >
              {letter}
            </p>
          ) : null}
          <div
            className={`flex w-full items-center gap-1 rounded-lg px-0.5 ${
              isActive ? 'bg-amber-500/12' : ''
            }`}
          >
            {renderStyleLeading?.(cat)}
            <button
              type="button"
              onClick={() => pickStyle(cat, opts?.onPicked)}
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
              className={`flex min-w-0 flex-1 items-center justify-between gap-2 rounded-lg px-2 text-left transition-colors touch-manipulation active:scale-[0.99] ${
                opts?.dense ? 'min-h-9 py-1' : 'min-h-10 py-1.5'
              } ${
                isActive
                  ? 'font-semibold text-amber-950'
                  : 'font-medium text-[var(--color-jewelry-black,#1a1814)] hover:bg-stone-900/5'
              }`}
            >
              <span className="truncate text-[13px] tracking-wide uppercase">{cat.name}</span>
              {cat.subcategories.length > 0 ? (
                isExpanded ? (
                  <ChevronDown className="size-3.5 shrink-0 text-[var(--color-jewelry-black,#1a1814)]/45" />
                ) : (
                  <ChevronRight className="size-3.5 shrink-0 text-[var(--color-jewelry-black,#1a1814)]/45" />
                )
              ) : null}
            </button>
          </div>

          {isExpanded && cat.subcategories.length > 0 ? (
            <div className="mb-1 ml-2 space-y-0.5 border-l-2 border-amber-500/20 pl-2">
              {cat.subcategories.map((sub) => {
                const isSubActive = activeSkuId === sub.id
                return (
                  <div
                    key={sub.id}
                    className={`flex w-full items-center gap-1 rounded-md px-0.5 ${
                      isSubActive ? 'bg-amber-500/12' : ''
                    }`}
                  >
                    {renderSkuLeading?.(sub, cat)}
                    <button
                      type="button"
                      onClick={() => {
                        pushRecentStyleId(cat.id)
                        setRecentIds(readRecentIds())
                        onSkuClick(sub, cat.id)
                        opts?.onPicked?.()
                      }}
                      data-catalog-nav-active={isSubActive ? 'true' : undefined}
                      className={`min-h-9 min-w-0 flex-1 rounded-md px-2 py-1 text-left text-[13px] transition-colors touch-manipulation active:scale-[0.99] ${
                        isSubActive
                          ? 'font-semibold text-amber-950'
                          : 'text-[var(--color-jewelry-black,#1a1814)]/80 hover:bg-stone-900/5'
                      }`}
                    >
                      {sub.name}
                      <span className="ml-1.5 text-[11px] font-medium tabular-nums text-[var(--color-jewelry-black,#1a1814)]/45">
                        {sub.products.length}
                      </span>
                    </button>
                  </div>
                )
              })}
            </div>
          ) : null}
        </div>,
      )
    }

    return blocks
  }

  if (variant === 'desktop') {
    return (
      <div className="flex h-full min-h-0 max-h-full flex-col gap-2 rounded-xl border border-stone-200/80 bg-white/90 p-2.5 shadow-sm">
        <div className="shrink-0 space-y-1.5">
          <div className="flex items-center justify-between gap-2 px-0.5">
            <h3 className="text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--color-jewelry-black,#1a1814)]/50">
              Collections
            </h3>
            <span className="text-[10px] tabular-nums text-[var(--color-jewelry-black,#1a1814)]/45">
              {filtered.length}
              {q ? ` / ${categories.length}` : ''}
            </span>
          </div>
          <StyleSearchField
            query={query}
            setQuery={setQuery}
            categoriesCount={categories.length}
            suggestions={searchSuggestions}
            onPick={(cat) => {
              pickStyle(cat)
              setDesktopBrowseAll(false)
            }}
          />
          {isLargeCatalog && !q ? (
            <button
              type="button"
              onClick={() => setDesktopBrowseAll((v) => !v)}
              className="flex w-full min-h-9 items-center justify-center gap-1.5 rounded-lg border border-dashed border-stone-300 bg-stone-50/80 text-[11px] font-semibold uppercase tracking-wide text-[var(--color-jewelry-black,#1a1814)] hover:border-amber-400/50 hover:bg-amber-500/5 touch-manipulation"
            >
              <LayoutGrid className="size-3.5 opacity-60" aria-hidden />
              {desktopBrowseAll
                ? 'Show active collection only'
                : `Browse all ${categories.length} collections`}
            </button>
          ) : null}
          {(desktopBrowseAll || q) && letterRail(() => listRef.current)}
        </div>
        <nav
          ref={listRef}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1 kc-scroll-contain [scrollbar-gutter:stable]"
          style={{ maxHeight: 'min(28rem, calc(100vh - 16rem))' }}
          aria-label="Catalogue styles"
        >
          <div className="space-y-0.5 pb-3">
            {renderList(desktopListCategories, {
              dense: true,
              showRecent: !q && !desktopBrowseAll,
            })}
          </div>
        </nav>
      </div>
    )
  }

  const active = categories.find((c) => c.id === activeStyleId) ?? null
  const showChipStrip = !isLargeCatalog && !q

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <StyleSearchField
            query={query}
            setQuery={setQuery}
            categoriesCount={categories.length}
            inputRef={sheetInputRef}
            suggestions={searchSuggestions}
            onPick={(cat) => pickStyle(cat)}
          />
        </div>
        <button
          type="button"
          onClick={() => setMobileBrowseOpen(true)}
          className="inline-flex h-10 shrink-0 items-center gap-1 rounded-lg border border-stone-200 bg-white px-3 text-[11px] font-bold uppercase tracking-wide text-[var(--color-jewelry-black,#1a1814)] shadow-sm touch-manipulation active:scale-[0.98]"
        >
          <LayoutGrid className="size-3.5 opacity-70" aria-hidden />
          All
        </button>
      </div>

      {isLargeCatalog || q ? (
        <button
          type="button"
          onClick={() => setMobileBrowseOpen(true)}
          className="flex w-full min-h-11 items-center justify-between gap-2 rounded-xl border border-stone-200 bg-white px-3 py-2 text-left shadow-sm touch-manipulation active:scale-[0.99]"
        >
          <span className="min-w-0">
            <span className="block text-[10px] font-bold uppercase tracking-[0.1em] text-[var(--color-jewelry-black,#1a1814)]/45">
              Collection
            </span>
            <span className="block truncate text-sm font-semibold text-[var(--color-jewelry-black,#1a1814)]">
              {active?.name ?? 'Choose a style'}
            </span>
          </span>
          <ChevronRight className="size-4 shrink-0 text-amber-800" aria-hidden />
        </button>
      ) : null}

      {showChipStrip ? (
        <div
          ref={mobileStyleStripRef}
          className="flex gap-2 overflow-x-auto pb-1 scrollbar-hide kc-scroll-contain"
        >
          {categories.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => pickStyle(cat)}
              data-catalog-nav-active={activeStyleId === cat.id ? 'true' : undefined}
              className={`kc-nav-chip touch-manipulation ${
                activeStyleId === cat.id ? 'kc-nav-chip--active' : ''
              }`}
            >
              {cat.name}
            </button>
          ))}
        </div>
      ) : null}

      {recentCategories.length > 0 && isLargeCatalog && !q ? (
        <div className="flex flex-wrap gap-1.5">
          <span className="w-full text-[10px] font-bold uppercase tracking-[0.1em] text-[var(--color-jewelry-black,#1a1814)]/45">
            Recent
          </span>
          {recentCategories.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => pickStyle(cat)}
              className={`max-w-[48%] truncate rounded-full px-2.5 py-1.5 text-[11px] font-semibold uppercase touch-manipulation ${
                activeStyleId === cat.id
                  ? 'bg-amber-500/20 text-amber-950 ring-1 ring-amber-500/30'
                  : 'bg-white text-[var(--color-jewelry-black,#1a1814)] ring-1 ring-stone-200'
              }`}
            >
              {cat.name}
            </button>
          ))}
        </div>
      ) : null}

      {active && active.subcategories.length > 0 && !styleNavSubmenuCollapsed ? (
        <div
          ref={mobileSkuStripRef}
          className="flex gap-2 overflow-x-auto pb-1 scrollbar-hide kc-scroll-contain -mx-0.5 px-0.5"
        >
          {active.subcategories.map((sub) => (
            <button
              key={sub.id}
              type="button"
              onClick={() => {
                pushRecentStyleId(active.id)
                onSkuClick(sub, active.id)
              }}
              data-catalog-nav-active={activeSkuId === sub.id ? 'true' : undefined}
              className={`kc-chip text-xs touch-manipulation shrink-0 ${
                activeSkuId === sub.id ? 'kc-chip--active' : ''
              }`}
            >
              {sub.name}
              <span className="ml-1 opacity-55 tabular-nums">{sub.products.length}</span>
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
          <div className="safe-area-pt flex items-center gap-2 border-b border-stone-200 bg-white px-3 py-2.5 shadow-sm">
            <p className="min-w-0 flex-1 truncate text-sm font-semibold text-[var(--color-jewelry-black,#1a1814)]">
              {metalLabel} · {categories.length} collections
            </p>
            <button
              type="button"
              onClick={() => setMobileBrowseOpen(false)}
              className="inline-flex h-10 items-center rounded-lg bg-amber-500/15 px-4 text-sm font-semibold text-amber-950 touch-manipulation"
            >
              Done
            </button>
          </div>
          <div className="space-y-2 border-b border-stone-200 bg-white px-3 py-2.5">
            <StyleSearchField
              query={query}
              setQuery={setQuery}
              categoriesCount={categories.length}
              inputRef={sheetInputRef}
              suggestions={searchSuggestions}
              onPick={(cat) => {
                pickStyle(cat, () => setMobileBrowseOpen(false))
              }}
            />
            {letterRail(() => sheetListRef.current)}
          </div>
          <nav
            ref={sheetListRef}
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-2 pb-[calc(5rem+env(safe-area-inset-bottom,0px))] kc-scroll-contain [scrollbar-gutter:stable]"
          >
            <div className="space-y-0.5">
              {renderList(alphabetizedFiltered, {
                dense: true,
                showRecent: true,
                onPicked: () => setMobileBrowseOpen(false),
              })}
            </div>
          </nav>
        </div>
      ) : null}
    </div>
  )
}