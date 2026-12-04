/**
 * Reseller allowed catalogue — per StyleCode (web_categories) and metal tab.
 * Chain Pendant Gold (CBT) ≠ Chain Pendant Silver (PREMIUM / EXCLUSIVE / ROSE GOLD).
 */
const { classifyCatalogMetalFamily, productMatchesCatalogMetal } = require('./catalogMetalFamily');
const { styleSlugFromCode } = require('./upsertWebProductFromSyncItem');

const CATALOG_METAL_KEYS = ['gold', 'silver', 'diamond', 'gifting'];

function parseAllowedCategoryMetals(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const out = Object.create(null);
    for (const [key, val] of Object.entries(raw)) {
        const catId = parseInt(String(key), 10);
        if (!Number.isFinite(catId) || catId <= 0) continue;
        const metals = Array.isArray(val)
            ? val.map((m) => String(m || '').trim().toLowerCase()).filter((m) => CATALOG_METAL_KEYS.includes(m))
            : [];
        if (metals.length) out[String(catId)] = [...new Set(metals)];
    }
    return out;
}

function metalsAllowedForCategory(categoryId, allowedCategoryMetals) {
    const scoped = allowedCategoryMetals?.[String(categoryId)] ?? allowedCategoryMetals?.[categoryId];
    if (!Array.isArray(scoped) || scoped.length === 0) return null;
    return new Set(scoped.map((m) => String(m).toLowerCase()));
}

function productAllowedInCategoryMetalScope(metalType, metalSet) {
    if (!metalSet || metalSet.size === 0) return true;
    for (const key of metalSet) {
        if (productMatchesCatalogMetal(metalType, key)) return true;
    }
    return false;
}

function normCatalogKey(s) {
    return String(s || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function normSubcategoryLabel(name) {
    let n = normCatalogKey(name);
    n = n.replace(/\s+\d+$/, '').trim();
    return n;
}

function subCatalogKey(cat, sub) {
    const style = styleNameKey(cat);
    const subLabel = normSubcategoryLabel(sub?.name) || normCatalogKey(sub?.slug);
    if (style && subLabel) return `${style}::${subLabel}`;
    return subMergeKey(sub);
}

function subMergeKey(sub) {
    const name = normSubcategoryLabel(sub?.name);
    if (name) return `name:${name}`;
    const slug = normCatalogKey(sub?.slug);
    if (slug) return `slug:${slug}`;
    return `id:${sub?.id}`;
}

function styleMergeGroupKey(cat) {
    const name = styleNameKey(cat);
    if (name) return `name:${name}`;
    const slug = styleSlugKey(cat);
    if (slug) return `slug:${slug}`;
    return `id:${cat?.id}`;
}

function mergeProductsForCatalog(products) {
    const byKey = new Map();
    for (const p of products || []) {
        const barcode = String(p?.barcode || '')
            .trim()
            .toLowerCase();
        const sku = String(p?.sku || '')
            .trim()
            .toLowerCase();
        const key = barcode || sku || `id:${p?.id}`;
        const prev = byKey.get(key);
        if (!prev) {
            byKey.set(key, p);
            continue;
        }
        const pick = String(p?.image_url || '').trim() ? p : prev;
        byKey.set(key, {
            ...prev,
            ...pick,
            quantity: Math.max(Number(prev?.quantity) || 0, Number(p?.quantity) || 0),
        });
    }
    return [...byKey.values()];
}

/**
 * Kumudu can create a thin web_categories fork (few subs) while KC keeps the full tree.
 * Union every matching branch so storefront sees all subs + products (e.g. AIR COLLECTION).
 */
function mergeCatalogStyleBranches(categories) {
    const groups = new Map();
    for (const cat of categories || []) {
        const key = styleMergeGroupKey(cat);
        const list = groups.get(key) || [];
        list.push(cat);
        groups.set(key, list);
    }
    const merged = [];
    for (const group of groups.values()) {
        if (group.length === 1) {
            merged.push(group[0]);
            continue;
        }
        const subMap = new Map();
        let bestCat = group[0];
        let bestScore = -1;
        for (const cat of group) {
            const subs = cat.subcategories || [];
            const prodN = subs.reduce((n, s) => n + (s.products?.length || 0), 0);
            const score = prodN * 1000 + subs.length;
            if (score > bestScore) {
                bestScore = score;
                bestCat = cat;
            }
            for (const sub of subs) {
                const sk = subMergeKey(sub);
                const prev = subMap.get(sk);
                if (!prev) {
                    subMap.set(sk, { ...sub, products: mergeProductsForCatalog(sub.products) });
                    continue;
                }
                const products = mergeProductsForCatalog([...(prev.products || []), ...(sub.products || [])]);
                const meta = (sub.products?.length || 0) > (prev.products?.length || 0) ? sub : prev;
                subMap.set(sk, { ...meta, products });
            }
        }
        const subcategories = [...subMap.values()].sort((a, b) =>
            String(a.name || '').localeCompare(String(b.name || '')),
        );
        merged.push({ ...bestCat, subcategories });
    }
    return merged;
}

function styleNameKey(cat) {
    return normCatalogKey(cat?.name);
}

function styleSlugKey(cat) {
    return normCatalogKey(cat?.slug);
}

function categoryMatchesResellerAllowList(cat, idSet, slugSet, nameSet) {
    if (idSet.has(cat.id)) return true;
    const slug = styleSlugKey(cat);
    const name = styleNameKey(cat);
    if (slug && slugSet.has(slug)) return true;
    if (name && nameSet.has(name)) return true;
    return false;
}

/** Pull every published fork that shares the same style name/slug as an allowed row (KC full tree + Kumudu fork). */
function expandResellerStyleSiblings(allCategories, seedCategories) {
    const nameSet = new Set();
    const slugSet = new Set();
    for (const cat of seedCategories || []) {
        const n = styleNameKey(cat);
        const s = styleSlugKey(cat);
        if (n) nameSet.add(n);
        if (s) slugSet.add(s);
    }
    if (!nameSet.size && !slugSet.size) return seedCategories || [];
    return (allCategories || []).filter((cat) => {
        const n = styleNameKey(cat);
        const s = styleSlugKey(cat);
        return (n && nameSet.has(n)) || (s && slugSet.has(s));
    });
}

/**
 * After reseller filter, replace each allowed style with the merged KC + Kumudu branch
 * from the full published tree (JP sidebar must match kcjewellers.co.in SKU lines).
 */
function enrichResellerFilteredCatalogFromFullTree(fullTree, filteredTree) {
    const byName = new Map();
    for (const c of fullTree || []) {
        const k = styleNameKey(c);
        if (!k) continue;
        const list = byName.get(k) || [];
        list.push(c);
        byName.set(k, list);
    }
    const seen = new Set();
    const out = [];
    for (const cat of filteredTree || []) {
        const k = styleNameKey(cat);
        const peers = k ? byName.get(k) : null;
        let row = cat;
        if (peers?.length) {
            const merged = mergeCatalogStyleBranches(peers);
            row =
                merged.find((m) => styleNameKey(m) === k) ||
                merged.sort(
                    (a, b) =>
                        (b.subcategories?.length || 0) - (a.subcategories?.length || 0) ||
                        (b.subcategories?.reduce((n, s) => n + (s.products?.length || 0), 0) || 0) -
                            (a.subcategories?.reduce((n, s) => n + (s.products?.length || 0), 0) || 0),
                )[0] ||
                cat;
        }
        const dedupe = k || `id:${row.id}`;
        if (seen.has(dedupe)) continue;
        seen.add(dedupe);
        out.push(row);
    }
    return out;
}

/**
 * Every published web_categories row that shares a name or slug with an granted id
 * (admin UI + Kumudu often point at a thin fork while KC keeps the full style).
 */
async function unionPublishedStylePeers(query, idSet) {
    const ids = [...(idSet || [])]
        .map((n) => parseInt(String(n), 10))
        .filter((n) => Number.isFinite(n) && n > 0);
    if (!ids.length) return;
    const labels = await query(
        `SELECT DISTINCT LOWER(TRIM(name)) AS name, LOWER(TRIM(slug)) AS slug
         FROM web_categories
         WHERE id = ANY($1::int[])`,
        [ids],
    );
    const names = [...new Set(labels.map((r) => r.name).filter(Boolean))];
    const slugs = [...new Set(labels.map((r) => r.slug).filter(Boolean))];
    if (!names.length && !slugs.length) return;
    const peers = await query(
        `
        SELECT id
        FROM web_categories
        WHERE COALESCE(is_published, false) = true
          AND (
            (CARDINALITY($1::text[]) > 0 AND LOWER(TRIM(name)) = ANY($1::text[]))
            OR (CARDINALITY($2::text[]) > 0 AND LOWER(TRIM(slug)) = ANY($2::text[]))
          )
        `,
        [names, slugs],
    );
    for (const row of peers) {
        const id = parseInt(String(row.id), 10);
        if (Number.isFinite(id) && id > 0) idSet.add(id);
    }
}

function categoryHasMetalInScope(categoryId, metalKey, allowedIds, allowedCategoryMetals) {
    if (!allowedIds?.length) return true;
    const id = parseInt(String(categoryId), 10);
    if (!allowedIds.includes(id)) return false;
    const metalSet = metalsAllowedForCategory(id, allowedCategoryMetals);
    if (!metalSet) return true;
    return metalSet.has(String(metalKey).toLowerCase());
}

/**
 * Filter public catalogue tree for reseller restrictions.
 * @param {object[]} categories
 * @param {number[]|null} allowedCategoryIds
 * @param {object|null} allowedCategoryMetals
 * @param {{ categoryIdsOnly?: boolean, matchSlugs?: string[], matchNames?: string[] }} [opts]
 *   When categoryIdsOnly is true (storefront /api/catalog), keep full subcategories + products;
 *   client metal tabs filter products like on the main KC host. B2B tooling omits this flag.
 *   matchSlugs/matchNames resolve Kumudu fork category ids to the shared KC style row (same slug/name).
 */
/**
 * Storefront whitelist: same styles/subs/products as KC main tree, only allowed styles visible.
 */
function buildResellerStorefrontCatalogFromMainTree(
    fullTree,
    allowedCategoryIds,
    allowedCategoryMetals,
    opts = {},
) {
    const ids = Array.isArray(allowedCategoryIds)
        ? allowedCategoryIds.map((n) => parseInt(String(n), 10)).filter((n) => Number.isFinite(n) && n > 0)
        : [];
    if (!ids.length) return fullTree;

    const categoryIdsOnly = !!opts.categoryIdsOnly;
    const metalsMap = parseAllowedCategoryMetals(allowedCategoryMetals);
    const idSet = new Set(ids);
    if (Array.isArray(opts.extraCategoryIds)) {
        for (const raw of opts.extraCategoryIds) {
            const n = parseInt(String(raw), 10);
            if (Number.isFinite(n) && n > 0) idSet.add(n);
        }
    }
    const slugSet = new Set(
        (Array.isArray(opts.matchSlugs) ? opts.matchSlugs : []).map((s) => normCatalogKey(s)).filter(Boolean),
    );
    const nameSet = new Set(
        (Array.isArray(opts.matchNames) ? opts.matchNames : []).map((s) => normCatalogKey(s)).filter(Boolean),
    );

    const seed = (fullTree || []).filter((cat) => categoryMatchesResellerAllowList(cat, idSet, slugSet, nameSet));
    const pool = expandResellerStyleSiblings(fullTree, seed);
    let allowedCats = mergeCatalogStyleBranches(pool.length ? pool : seed);
    allowedCats = enrichResellerFilteredCatalogFromFullTree(fullTree, allowedCats);
    allowedCats = graftResellerCatalogProductsFromMainTree(fullTree, allowedCats);

    const seen = new Set();
    const deduped = [];
    for (const cat of allowedCats) {
        const k = styleNameKey(cat) || `id:${cat.id}`;
        if (seen.has(k)) continue;
        seen.add(k);
        deduped.push(cat);
    }

    return deduped
        .map((cat) => {
            const metalSet = metalsAllowedForCategory(cat.id, metalsMap);
            if (!metalSet || categoryIdsOnly) return cat;
            const subcategories = (cat.subcategories || [])
                .map((sub) => {
                    const products = (sub.products || []).filter((p) =>
                        productAllowedInCategoryMetalScope(p.metal_type, metalSet),
                    );
                    return { ...sub, products };
                })
                .filter((sub) => (sub.products?.length ?? 0) > 0);
            return { ...cat, subcategories };
        })
        .filter((cat) => (cat.subcategories?.length ?? 0) > 0);
}

/** JP must show every product KC has for the same style + SKU line (different category forks). */
function graftResellerCatalogProductsFromMainTree(mainTree, resellerTree) {
    const subsByKey = new Map();
    for (const cat of mainTree || []) {
        for (const sub of cat.subcategories || []) {
            const k = subCatalogKey(cat, sub);
            const cur = subsByKey.get(k);
            const n = sub.products?.length || 0;
            const curN = cur?.products?.length || 0;
            if (!cur || n > curN) {
                subsByKey.set(k, sub);
            }
        }
    }
    return (resellerTree || []).map((cat) => ({
        ...cat,
        subcategories: (cat.subcategories || []).map((sub) => {
            const k = subCatalogKey(cat, sub);
            const rich = subsByKey.get(k);
            if (!rich) return sub;
            const products = mergeProductsForCatalog([...(sub.products || []), ...(rich.products || [])]);
            const pick = (sub.products?.length || 0) >= (rich.products?.length || 0) ? sub : rich;
            return {
                ...pick,
                id: sub.id,
                slug: sub.slug || rich.slug,
                name: sub.name || rich.name,
                products,
            };
        }),
    }));
}

/**
 * Drop products (and empty subs/categories) outside admin "Allowed catalogue categories" metal scope.
 * Run after grafting from the KC main tree so resellers never see gold SKUs when only silver is granted.
 */
function applyResellerProductMetalScopeToTree(tree, allowedCategoryMetals) {
    const metalsMap = parseAllowedCategoryMetals(allowedCategoryMetals);
    if (!Object.keys(metalsMap).length) return tree || [];
    return (tree || [])
        .map((cat) => {
            const metalSet = metalsAllowedForCategory(cat.id, metalsMap);
            if (!metalSet) return cat;
            const subcategories = (cat.subcategories || [])
                .map((sub) => ({
                    ...sub,
                    products: (sub.products || []).filter((p) =>
                        productAllowedInCategoryMetalScope(p.metal_type, metalSet),
                    ),
                }))
                .filter((sub) => (sub.products?.length ?? 0) > 0);
            return { ...cat, subcategories };
        })
        .filter((cat) => (cat.subcategories?.length ?? 0) > 0);
}

/**
 * Full storefront catalogue pipeline for a reseller account (vanity domain or KC login).
 */
async function buildFilteredStorefrontCatalogForReseller(
    query,
    fullCategories,
    resellerUserId,
    allowedCategoryIds,
    allowedCategoryMetals,
) {
    const allowed = Array.isArray(allowedCategoryIds) ? allowedCategoryIds : [];
    if (!allowed.length) {
        return { categories: fullCategories, expanded: null, resellerId: null };
    }
    const expanded = await resolveResellerStorefrontCatalogScope(
        query,
        resellerUserId,
        allowed,
        allowedCategoryMetals,
    );
    if (resellerUserId) {
        await maybeHealResellerAllowedCategoryScope(query, resellerUserId, expanded);
    }
    const catalogAllowIds = [
        ...new Set(
            [...(expanded.ids || []), ...(expanded.mergedIds || [])]
                .map((n) => parseInt(String(n), 10))
                .filter((n) => Number.isFinite(n) && n > 0),
        ),
    ];
    let filtered = buildResellerStorefrontCatalogFromMainTree(fullCategories, catalogAllowIds, expanded.metals, {
        categoryIdsOnly: true,
        matchSlugs: expanded.matchSlugs,
        matchNames: expanded.matchNames,
        extraCategoryIds: expanded.mergedIds,
    });
    filtered = await finalizeResellerStorefrontCatalogTree(query, fullCategories, filtered);
    filtered = graftResellerCatalogProductsFromMainTree(fullCategories, filtered);
    filtered = applyResellerProductMetalScopeToTree(filtered, expanded.metals);
    filtered = await augmentResellerCatalogWithKumuduProducts(
        query,
        resellerUserId,
        fullCategories,
        filtered,
    );
    filtered = applyResellerProductMetalScopeToTree(filtered, expanded.metals);
    return { categories: filtered, expanded, resellerId: resellerUserId };
}

function filterCatalogForResellerScope(categories, allowedCategoryIds, allowedCategoryMetals, opts = {}) {
    const ids = Array.isArray(allowedCategoryIds)
        ? allowedCategoryIds.map((n) => parseInt(String(n), 10)).filter((n) => Number.isFinite(n) && n > 0)
        : [];
    if (!ids.length) return categories;

    const categoryIdsOnly = !!opts.categoryIdsOnly;
    const metalsMap = parseAllowedCategoryMetals(allowedCategoryMetals);
    const idSet = new Set(ids);
    if (Array.isArray(opts.extraCategoryIds)) {
        for (const raw of opts.extraCategoryIds) {
            const n = parseInt(String(raw), 10);
            if (Number.isFinite(n) && n > 0) idSet.add(n);
        }
    }
    const slugSet = new Set(
        (Array.isArray(opts.matchSlugs) ? opts.matchSlugs : []).map((s) => normCatalogKey(s)).filter(Boolean),
    );
    const nameSet = new Set(
        (Array.isArray(opts.matchNames) ? opts.matchNames : []).map((s) => normCatalogKey(s)).filter(Boolean),
    );

    const seed = categories.filter((cat) => categoryMatchesResellerAllowList(cat, idSet, slugSet, nameSet));
    const pool = expandResellerStyleSiblings(categories, seed);
    let allowedCats = mergeCatalogStyleBranches(pool.length ? pool : seed);
    if (categoryIdsOnly) {
        allowedCats = enrichResellerFilteredCatalogFromFullTree(categories, allowedCats);
        for (const cat of categories) {
            if (!categoryMatchesResellerAllowList(cat, idSet, slugSet, nameSet)) continue;
            const n = styleNameKey(cat);
            if (!n || allowedCats.some((c) => styleNameKey(c) === n)) continue;
            allowedCats.push(cat);
        }
        allowedCats = enrichResellerFilteredCatalogFromFullTree(categories, allowedCats);
        allowedCats = graftResellerCatalogProductsFromMainTree(categories, allowedCats);
    }

    return allowedCats
        .map((cat) => {
            const metalSet = metalsAllowedForCategory(cat.id, metalsMap);
            if (!metalSet || categoryIdsOnly) return cat;
            const subcategories = (cat.subcategories || [])
                .map((sub) => {
                    const products = (sub.products || []).filter((p) =>
                        productAllowedInCategoryMetalScope(p.metal_type, metalSet),
                    );
                    return { ...sub, products };
                })
                .filter((sub) => (sub.products?.length ?? 0) > 0);
            return { ...cat, subcategories };
        })
        .filter((cat) => (cat.subcategories?.length ?? 0) > 0);
}

function remapAllowedCategoryMetals(metalsMap, idMap) {
    const out = Object.create(null);
    for (const [key, val] of Object.entries(metalsMap || {})) {
        const oldId = parseInt(String(key), 10);
        if (!Number.isFinite(oldId) || oldId <= 0) continue;
        const canon = idMap.get(oldId) ?? oldId;
        const k = String(canon);
        const cur = Array.isArray(out[k]) ? out[k] : [];
        const add = Array.isArray(val) ? val : [];
        out[k] = [...new Set([...cur, ...add])];
    }
    return out;
}

/**
 * Kumudu sync can grant a duplicate web_categories row (few subs). Map allowed ids to the
 * richest published category per slug/name (most subcategories).
 */
async function expandResellerAllowedCategoryScope(query, allowedCategoryIds, allowedCategoryMetals) {
    const ids = Array.isArray(allowedCategoryIds)
        ? allowedCategoryIds.map((n) => parseInt(String(n), 10)).filter((n) => Number.isFinite(n) && n > 0)
        : [];
    const metalsMap = parseAllowedCategoryMetals(allowedCategoryMetals);
    if (!ids.length) {
        return {
            ids: [],
            metals: metalsMap,
            idMap: new Map(),
            needsHeal: false,
            matchSlugs: [],
            matchNames: [],
        };
    }

    const meta = await query(
        `SELECT id, LOWER(TRIM(slug)) AS slug, LOWER(TRIM(name)) AS name
         FROM web_categories
         WHERE id = ANY($1::int[])`,
        [ids],
    );
    const slugList = [...new Set(meta.map((r) => r.slug).filter(Boolean))];
    const nameList = [...new Set(meta.map((r) => r.name).filter(Boolean))];

    const idMap = new Map();
    const bestBySlug = new Map();
    const bestByName = new Map();

    if (slugList.length || nameList.length) {
        const candidates = await query(
            `
            SELECT wc.id,
                   LOWER(TRIM(wc.slug)) AS slug,
                   LOWER(TRIM(wc.name)) AS name,
                   COUNT(DISTINCT ws.id)::int AS sub_count,
                   COUNT(wp.id)::int AS product_count
            FROM web_categories wc
            LEFT JOIN web_subcategories ws ON ws.category_id = wc.id
            LEFT JOIN web_products wp ON wp.subcategory_id = ws.id
              AND (wp.is_active IS NULL OR wp.is_active = true)
            WHERE COALESCE(wc.is_published, false) = true
              AND (
                (CARDINALITY($1::text[]) > 0 AND LOWER(TRIM(wc.slug)) = ANY($1::text[]))
                OR (CARDINALITY($2::text[]) > 0 AND LOWER(TRIM(wc.name)) = ANY($2::text[]))
              )
            GROUP BY wc.id, wc.slug, wc.name
            ORDER BY product_count DESC, sub_count DESC, wc.id ASC
            `,
            [slugList, nameList],
        );
        for (const c of candidates) {
            if (c.slug && !bestBySlug.has(c.slug)) bestBySlug.set(c.slug, c.id);
            if (c.name && !bestByName.has(c.name)) bestByName.set(c.name, c.id);
        }
    }

    for (const r of meta) {
        const canon =
            (r.slug && bestBySlug.get(r.slug)) || (r.name && bestByName.get(r.name)) || r.id;
        idMap.set(r.id, canon);
    }
    for (const id of ids) {
        if (!idMap.has(id)) idMap.set(id, id);
    }

    const canonicalSet = new Set();
    for (const id of ids) canonicalSet.add(idMap.get(id) ?? id);

    const remappedMetals = remapAllowedCategoryMetals(metalsMap, idMap);
    const canonicalIds = [...canonicalSet].sort((a, b) => a - b);

    let needsHeal = canonicalIds.length !== ids.length;
    if (!needsHeal) {
        const sortedIn = [...ids].sort((a, b) => a - b);
        needsHeal = canonicalIds.some((id, i) => id !== sortedIn[i]);
    }
    if (!needsHeal) {
        for (const [oldId, canon] of idMap) {
            if (oldId !== canon) {
                needsHeal = true;
                break;
            }
        }
    }
    if (!needsHeal) {
        const oldKeys = Object.keys(metalsMap).sort().join(',');
        const newKeys = Object.keys(remappedMetals).sort().join(',');
        needsHeal = oldKeys !== newKeys;
    }

    const matchSlugs = new Set();
    const matchNames = new Set();
    for (const r of meta) {
        if (r.slug) matchSlugs.add(r.slug);
        if (r.name) matchNames.add(r.name);
    }
    if (canonicalIds.length) {
        const canonRows = await query(
            `SELECT LOWER(TRIM(slug)) AS slug, LOWER(TRIM(name)) AS name
             FROM web_categories WHERE id = ANY($1::int[])`,
            [canonicalIds],
        );
        for (const r of canonRows) {
            if (r.slug) matchSlugs.add(r.slug);
            if (r.name) matchNames.add(r.name);
        }
    }

    return {
        ids: canonicalIds,
        metals: remappedMetals,
        idMap,
        needsHeal,
        matchSlugs: [...matchSlugs],
        matchNames: [...matchNames],
    };
}

async function resolveCanonicalWebCategoryId(query, categoryId) {
    const id = parseInt(String(categoryId), 10);
    if (!Number.isFinite(id) || id <= 0) return id;
    const { idMap } = await expandResellerAllowedCategoryScope(query, [id], null);
    return idMap.get(id) ?? id;
}

/**
 * Storefront scope = explicit B2B allows ∪ every style/SKU touched by Kumudu sync or reseller uploads.
 */
async function resolveResellerStorefrontCatalogScope(
    query,
    resellerUserId,
    allowedCategoryIds,
    allowedCategoryMetals,
) {
    let ids = Array.isArray(allowedCategoryIds)
        ? allowedCategoryIds.map((n) => parseInt(String(n), 10)).filter((n) => Number.isFinite(n) && n > 0)
        : [];
    const union = new Set(ids);
    const uid = parseInt(String(resellerUserId), 10);
    if (Number.isFinite(uid) && uid > 0) {
        try {
            const directCats = await query(
                `
                SELECT DISTINCT web_category_id AS id
                FROM reseller_kumudu_sync_records
                WHERE reseller_user_id = $1 AND web_category_id IS NOT NULL
                `,
                [uid],
            );
            for (const row of directCats) {
                const id = parseInt(String(row.id), 10);
                if (Number.isFinite(id) && id > 0) union.add(id);
            }
            const synced = await query(
                `
                SELECT DISTINCT ws.category_id AS id
                FROM reseller_kumudu_sync_records r
                INNER JOIN web_products wp ON wp.id = r.web_product_id
                INNER JOIN web_subcategories ws ON ws.id = wp.subcategory_id
                WHERE r.reseller_user_id = $1
                  AND r.web_product_id IS NOT NULL
                  AND (wp.is_active IS NULL OR wp.is_active = true)
                `,
                [uid],
            );
            for (const row of synced) {
                const id = parseInt(String(row.id), 10);
                if (Number.isFinite(id) && id > 0) union.add(id);
            }
            const subLinked = await query(
                `
                SELECT DISTINCT ws.category_id AS id
                FROM reseller_kumudu_sync_records r
                INNER JOIN web_subcategories ws ON ws.id = r.web_subcategory_id
                WHERE r.reseller_user_id = $1
                  AND r.web_subcategory_id IS NOT NULL
                `,
                [uid],
            );
            for (const row of subLinked) {
                const id = parseInt(String(row.id), 10);
                if (Number.isFinite(id) && id > 0) union.add(id);
            }
            const styleRows = await query(
                `
                SELECT DISTINCT TRIM(style_code) AS style_code
                FROM reseller_kumudu_sync_records
                WHERE reseller_user_id = $1 AND NULLIF(TRIM(style_code), '') IS NOT NULL
                `,
                [uid],
            );
            const slugList = [
                ...new Set(
                    styleRows
                        .map((r) => styleSlugFromCode(r.style_code))
                        .filter(Boolean),
                ),
            ];
            if (slugList.length) {
                const bySlug = await query(
                    `SELECT id FROM web_categories WHERE LOWER(TRIM(slug)) = ANY($1::text[])`,
                    [slugList.map((s) => String(s).toLowerCase().trim())],
                );
                for (const row of bySlug) {
                    const id = parseInt(String(row.id), 10);
                    if (Number.isFinite(id) && id > 0) union.add(id);
                }
            }
        } catch {
            /* reseller_kumudu_sync_records may be missing on old DBs */
        }
        try {
            const submitted = await query(
                `
                SELECT DISTINCT ws.category_id AS id
                FROM web_products wp
                INNER JOIN web_subcategories ws ON ws.id = wp.subcategory_id
                WHERE wp.submitted_by_user_id = $1
                  AND (wp.is_active IS NULL OR wp.is_active = true)
                `,
                [uid],
            );
            for (const row of submitted) {
                const id = parseInt(String(row.id), 10);
                if (Number.isFinite(id) && id > 0) union.add(id);
            }
        } catch {
            /* ignore */
        }
    }
    await unionPublishedStylePeers(query, union);
    const mergedIds = [...union].sort((a, b) => a - b);
    const expanded = await expandResellerAllowedCategoryScope(query, mergedIds, allowedCategoryMetals);
    const storedSorted = [...ids].sort((a, b) => a - b);
    let needsHeal = !!expanded.needsHeal;
    if (!needsHeal && mergedIds.length !== storedSorted.length) {
        needsHeal = true;
    } else if (!needsHeal) {
        needsHeal = mergedIds.some((id, i) => id !== storedSorted[i]);
    }
    return { ...expanded, needsHeal, mergedIds };
}

async function finalizeResellerStorefrontCatalogTree(query, fullTree, filteredTree) {
    let tree = enrichResellerFilteredCatalogFromFullTree(fullTree, filteredTree);
    const out = [];
    for (const cat of tree) {
        const nameKey = styleNameKey(cat);
        if (!nameKey) {
            out.push(cat);
            continue;
        }
        let peerRows = [];
        try {
            peerRows = await query(
                `
                SELECT wc.id, COUNT(ws.id)::int AS sub_count
                FROM web_categories wc
                LEFT JOIN web_subcategories ws ON ws.category_id = wc.id
                WHERE COALESCE(wc.is_published, false) = true
                  AND LOWER(
                    TRIM(
                      REGEXP_REPLACE(REGEXP_REPLACE(TRIM(wc.name), '[^a-zA-Z0-9]+', ' ', 'g'), '\\s+', ' ', 'g')
                    )
                  ) = $1
                GROUP BY wc.id
                ORDER BY sub_count DESC, wc.id ASC
                `,
                [nameKey],
            );
        } catch {
            peerRows = [];
        }
        const peers = [];
        const seenIds = new Set();
        for (const row of peerRows) {
            const id = parseInt(String(row.id), 10);
            if (!Number.isFinite(id) || seenIds.has(id)) continue;
            seenIds.add(id);
            const hit = (fullTree || []).find((c) => c.id === id);
            if (hit) peers.push(hit);
        }
        if (!peers.some((p) => p.id === cat.id)) peers.push(cat);
        if (!peers.length) {
            out.push(cat);
            continue;
        }
        const merged = mergeCatalogStyleBranches(peers);
        const best =
            merged.sort(
                (a, b) =>
                    (b.subcategories?.length || 0) - (a.subcategories?.length || 0) ||
                    (b.subcategories?.reduce((n, s) => n + (s.products?.length || 0), 0) || 0) -
                        (a.subcategories?.reduce((n, s) => n + (s.products?.length || 0), 0) || 0),
            )[0] || cat;
        out.push(best);
    }
    return graftResellerCatalogProductsFromMainTree(fullTree, out);
}

/**
 * JP storefront must show every product touched by Kumudu — merge from full KC tree if filter dropped them.
 */
async function augmentResellerCatalogWithKumuduProducts(query, resellerUserId, fullTree, filteredTree) {
    const uid = parseInt(String(resellerUserId), 10);
    if (!Number.isFinite(uid) || uid <= 0) return filteredTree;
    let rows = [];
    try {
        rows = await query(
            `
            SELECT DISTINCT r.web_product_id AS product_id,
                   COALESCE(r.web_subcategory_id, wp.subcategory_id) AS subcategory_id,
                   COALESCE(r.web_category_id, ws.category_id) AS category_id
            FROM reseller_kumudu_sync_records r
            LEFT JOIN web_products wp ON wp.id = r.web_product_id
            LEFT JOIN web_subcategories ws ON ws.id = COALESCE(r.web_subcategory_id, wp.subcategory_id)
            WHERE r.reseller_user_id = $1
              AND r.web_product_id IS NOT NULL
              AND (wp.is_active IS NULL OR wp.is_active = true)
            `,
            [uid],
        );
    } catch {
        return filteredTree;
    }
    const productById = new Map();
    const catById = new Map();
    for (const cat of fullTree || []) {
        catById.set(cat.id, cat);
        for (const sub of cat.subcategories || []) {
            for (const p of sub.products || []) {
                if (p?.id != null) productById.set(p.id, { ...p, subcategory_id: sub.id });
            }
        }
    }
    const extrasBySub = new Map();
    const neededCatIds = new Set();
    for (const row of rows) {
        const pid = parseInt(String(row.product_id), 10);
        const sid = parseInt(String(row.subcategory_id), 10);
        const cid = parseInt(String(row.category_id), 10);
        if (Number.isFinite(cid) && cid > 0) neededCatIds.add(cid);
        const p = productById.get(pid);
        if (!p || !Number.isFinite(sid)) continue;
        const list = extrasBySub.get(sid) || [];
        if (!list.some((x) => x.id === p.id)) list.push(p);
        extrasBySub.set(sid, list);
    }
    let tree = [...(filteredTree || [])];
    const presentNames = new Set(tree.map((c) => styleNameKey(c)).filter(Boolean));
    for (const cid of neededCatIds) {
        const src = catById.get(cid);
        if (!src) continue;
        const k = styleNameKey(src);
        if (!k || presentNames.has(k)) continue;
        tree.push(src);
        presentNames.add(k);
    }
    tree = enrichResellerFilteredCatalogFromFullTree(fullTree, tree);
    tree = graftResellerCatalogProductsFromMainTree(fullTree, tree);
    return tree.map((cat) => ({
        ...cat,
        subcategories: (cat.subcategories || []).map((sub) => {
            const extra = extrasBySub.get(sub.id) || [];
            if (!extra.length) return sub;
            return { ...sub, products: mergeProductsForCatalog([...(sub.products || []), ...extra]) };
        }),
    }));
}

async function maybeHealResellerAllowedCategoryScope(query, resellerUserId, expanded) {
    if (!resellerUserId || !expanded?.needsHeal) return;
    const idMap = expanded.idMap || new Map();
    const raw = Array.isArray(expanded.mergedIds) && expanded.mergedIds.length ? expanded.mergedIds : expanded.ids;
    const storeIds = [
        ...new Set(
            (raw || [])
                .map((id) => parseInt(String(id), 10))
                .filter((n) => Number.isFinite(n) && n > 0)
                .map((id) => idMap.get(id) ?? id),
        ),
    ].sort((a, b) => a - b);
    await query(
        `UPDATE users
         SET allowed_category_ids = $2::int[],
             allowed_category_metals = $3::jsonb,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1`,
        [resellerUserId, storeIds, JSON.stringify(expanded.metals || {})],
    );
}

module.exports = {
    CATALOG_METAL_KEYS,
    parseAllowedCategoryMetals,
    metalsAllowedForCategory,
    productAllowedInCategoryMetalScope,
    categoryHasMetalInScope,
    filterCatalogForResellerScope,
    expandResellerAllowedCategoryScope,
    resolveResellerStorefrontCatalogScope,
    resolveCanonicalWebCategoryId,
    maybeHealResellerAllowedCategoryScope,
    remapAllowedCategoryMetals,
    unionPublishedStylePeers,
    enrichResellerFilteredCatalogFromFullTree,
    mergeCatalogStyleBranches,
    finalizeResellerStorefrontCatalogTree,
    augmentResellerCatalogWithKumuduProducts,
    buildResellerStorefrontCatalogFromMainTree,
    graftResellerCatalogProductsFromMainTree,
    applyResellerProductMetalScopeToTree,
    buildFilteredStorefrontCatalogForReseller,
    styleNameKey,
};
