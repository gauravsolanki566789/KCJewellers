require('dotenv').config();

/** Backend public origin (no trailing slash), e.g. https://api.kcjewellers.co.in */
function getPublicApiBaseUrl() {
    const raw = (process.env.API_PUBLIC_URL || process.env.API_BASE_URL || '').trim();
    if (raw) return raw.replace(/\/$/, '');
    const domain = (process.env.DOMAIN || '').trim();
    const port = process.env.PORT || 3000;
    if (process.env.NODE_ENV === 'production') {
        if (domain) return `https://${domain}`;
        console.warn('⚠️ Set API_PUBLIC_URL (recommended) or DOMAIN so upload/certificate URLs use your API host.');
    }
    return `http://localhost:${port}`;
}

const {
    isPlatformStorefrontOrigin,
    deriveDefaultWebOrigins,
    normalizeStorefrontHostname: normalizeStorefrontHostForCors,
} = require('./services/platformOrigins');

/** Origins allowed for CORS and Socket.IO (set CLIENT_URL, optional CORS_ORIGINS comma list). */
function buildAllowedCorsOrigins() {
    const out = [];
    if (process.env.NODE_ENV !== 'production') {
        out.push('http://localhost:3001', 'http://localhost:3000');
    }
    deriveDefaultWebOrigins().forEach((o) => out.push(o));
    return [...new Set(out)];
}

const express = require('express');
const path = require('path');
const cors = require('cors');
const bcrypt = require('bcrypt');
const http = require('http');
const session = require('express-session');
const passport = require('./config/passport');
const { Server } = require('socket.io');
const { exec } = require('child_process');
const fs = require('fs');
const multer = require('multer');
const { 
    pool, 
    initDatabase, 
    query,
    getPool
} = require('./config/database');
const { checkRole, checkAuth, checkAdmin, noCache, securityHeaders, getUserPermissions, isAdminStrict, requireB2BWholesale, requireSharedCatalogCreator } = require('./middleware/auth');
const { antiScrapeMiddleware } = require('./middleware/antiScrape');
const { ipBanMiddleware } = require('./middleware/ipBan');
const { createStorefrontProtect } = require('./middleware/storefrontProtect');
const {
    resolveUserRole,
    hasWholesaleCatalogAccess,
    hasB2bWholesalePortalAccess,
    CUSTOMER_TIER,
    isSuperAdmin,
    SUPER_ADMIN_EMAILS,
} = require('./services/authService');
const SUPER_ADMIN_EMAILS_SQL_ARRAY = SUPER_ADMIN_EMAILS.map((e) =>
    `'${String(e).toLowerCase().replace(/'/g, "''")}'`,
).join(', ');
const SUPER_ADMIN_USER_SORT_SQL = `CASE WHEN LOWER(TRIM(email)) = ANY(ARRAY[${SUPER_ADMIN_EMAILS_SQL_ARRAY}]) THEN 0 ELSE 1 END`;
const { sanitizeMiddleware, validateNumbers } = require('./middleware/sanitize');
const { globalLimiter, authLimiter, adminLimiter, skipRateLimitForCurrentUser, requireJson } = require('./middleware/rateLimit');
const { hasPermission, getPermissionContext } = require('./middleware/checkPermission');
const TallyIntegration = require('./config/tally-integration');
const TallySyncService = require('./config/tally-sync-service');
const { calculateBillTotals, calculatePurchaseCost } = require('./services/pricingService');
const liveRateService = require('./services/liveRateService');
const { getThemeCatalog, normalizeKcThemeId, VALID_KC_THEME_IDS } = require('./services/kcThemeCatalog');
const {
    getAppKcThemeId,
    getResellerDefaultKcThemeId,
    resolveUserKcThemeId,
} = require('./services/kcThemeSettings');
const {
    registerResellerProductRoutes,
    excelRowToSyncItem,
    summarizeRawExcelByStyle,
} = require('./services/resellerProductSubmissions');
const { upsertWebProductFromSyncItem } = require('./services/upsertWebProductFromSyncItem');
const {
    registerResellerRatesRoutes,
    resolveDisplayRatesForRequest,
    resolveLiveRatesForRequest,
    getRatesSnapshotForSharedCatalogCreator,
    getLiveRatesForSharedCatalogCreator,
    findResellerByDomain,
    normalizeDomain,
} = require('./services/resellerMetalRates');
const {
    ensureSharedCatalogLimitColumns,
    getResellerCatalogLimitStatus,
    assertResellerCanCreateCatalog,
    logSharedCatalogInquiry,
    resolveInquiryCustomerIdentity,
    getAdminResellerCatalogAnalytics,
    getAdminResellerCatalogInquiries,
    updateSharedCatalogInquiryStatus,
    countCatalogInquiriesAttention,
    getResellerCatalogInquiriesSummary,
    PLATFORM_MAX_PRODUCTS,
} = require('./services/sharedCatalogLimits');
const {
    getSharedCatalogExpiryOptions,
    getSharedCatalogMaxExpiryDays,
    upsertSharedCatalogExpiryOptions,
    upsertSharedCatalogMaxExpiryDays,
} = require('./services/sharedCatalogSettings');
const {
    resolveSipMetalRatePerGram,
    gramsFromInstallment,
} = require('./services/digiInvestRates');
const { registerResellerLoginEmailRoutes } = require('./services/resellerLoginEmails');
const {
    ensureResellerSubscriptionColumns,
    SUBSCRIPTION_COLUMNS_SQL,
    loadResellerSubscriptions,
    applySubscriptionBody,
    attachSubscriptionFields,
    getWebsiteModuleAccess,
    compactPublic,
    denialError,
    openPayload,
} = require('./services/resellerSubscription');
const {
    ensureResellerErpSchema,
    registerResellerErpRoutes,
} = require('./services/resellerErp');
const { registerResellerDigiRoutes, ensureDigiSchema } = require('./services/resellerDigi');
const {
    registerResellerEnhancedPictureRoutes,
    ensureEnhancedPicturesSchema,
} = require('./services/resellerEnhancedPictures');
const {
    sanitizeStoredRows,
    parseUploadedMcSlabKey,
    ensureMcSlabColumns,
    registerResellerMcSlabRoutes,
} = require('./services/resellerMcSlabs');
const {
    ensurePricelistSchema,
    registerResellerPricelistRoutes,
} = require('./services/resellerPricelist');
const { registerResellerImageSearchRoutes } = require('./services/resellerImageSearch');
const {
    registerResellerKumuduLinkRoutes,
    ensureKumuduSchema,
    provisionResellerKumuduLink,
    scheduleReplaySkippedKumuduEvents,
} = require('./services/resellerKumuduLink');
const {
    isStorefrontInvestAllowed,
    assertStorefrontInvestAllowed,
} = require('./services/storefrontInvest');
const {
    classifyCatalogMetalFamily,
    sqlProductMatchesCatalogMetal,
    parseDiscountByMetal,
    resolveCategoryDiscountPct,
    resolveCategoryDiscountForMetalTab,
    CATALOG_METAL_KEYS,
    parseCatalogMetalsArray,
} = require('./services/catalogMetalFamily');
const {
    sortCatalogProductsByDesignGroupOrder,
    compareCatalogProductRows,
} = require('./services/catalogProductOrder');
const {
    normalizeStoredMobile,
    isIndianMobileDigits,
    parseInternationalMobileInput,
    mobilesMatch,
} = require('./services/internationalMobile');
const { getCatalogInquiryPdfContext } = require('./services/catalogInquiryPdf');
const {
    parseAllowedCategoryMetals,
    filterCatalogForResellerScope,
    expandResellerAllowedCategoryScope,
    resolveResellerStorefrontCatalogScope,
    maybeHealResellerAllowedCategoryScope,
    unionPublishedStylePeers,
    mergeCatalogStyleBranches,
    buildFilteredStorefrontCatalogForReseller,
} = require('./services/resellerCatalogScope');

// Multer config for ERP sync: save images to public/uploads/web_products/ with barcode as filename
const uploadsWebProductsDir = path.join(__dirname, 'public', 'uploads', 'web_products');
fs.mkdirSync(uploadsWebProductsDir, { recursive: true });
/** Multipart file fields accepted on POST /api/sync/receive (Jewellery ERP sends primary + optional secondary). */
const SYNC_RECEIVE_UPLOAD = multer({
    storage: multer.diskStorage({
        destination: (req, file, cb) => cb(null, uploadsWebProductsDir),
        /** Safe basename — must match filenames used in ERP (`{barcode}.webp`). */
        filename: (req, file, cb) => {
            const raw = path.basename(String(file.originalname || '').trim()) || `upload-${Date.now()}.webp`;
            cb(null, raw);
        },
    }),
}).fields([
    { name: 'images', maxCount: 150 },
    { name: 'secondaryImages', maxCount: 150 },
    { name: 'secondary_images', maxCount: 150 },
    { name: 'secondaryImage', maxCount: 150 },
    { name: 'secondary_image', maxCount: 150 },
]);

/**
 * Barcode keys for matching multipart secondary files (ERP may use spaces; filenames use hyphens or compact).
 */
function registerSecondaryUploadStem(map, stemFromFilename, diskName) {
    const s = String(stemFromFilename || '').trim().toLowerCase();
    if (!s || !diskName) return;
    const compact = s.replace(/\s+/g, '');
    const hyphen = s.replace(/\s+/g, '-');
    /** @type {string[]} */
    const keys = [];
    keys.push(s, compact);
    if (hyphen !== s) keys.push(hyphen);
    for (const k of keys) if (k) map[k] = diskName;
}

function lookUpSecondaryDisk(map, prodSku) {
    const lc = String(prodSku || '').trim().toLowerCase();
    if (!lc) return '';
    const compact = lc.replace(/\s+/g, '');
    const hyphen = lc.replace(/\s+/g, '-');
    return map[lc] || map[compact] || map[hyphen] || '';
}

/**
 * Map barcode stem → exact secondary filename on disk (e.g. `{barcode}_secondary.webp`).
 * Scans all multipart file fields except `images` / `payload` so alternate ERP field names still work.
 */
function indexSyncedWebProductSecondaryUploads(files) {
    const map = Object.create(null);
    if (!files || typeof files !== 'object') return map;
    const seen = new Set();
    for (const [fieldName, val] of Object.entries(files)) {
        if (fieldName === 'images' || fieldName === 'payload') continue;
        const arr = Array.isArray(val) ? val : val ? [val] : [];
        for (const f of arr) {
            if (!f || seen.has(f)) continue;
            seen.add(f);
            const disk = String((f && f.filename) || '').trim();
            if (!disk) continue;
            const m = disk.toLowerCase().match(/^(.+)_secondary\.(webp|jpe?g|png)$/);
            if (!m) continue;
            registerSecondaryUploadStem(map, m[1], disk);
        }
    }
    return map;
}

/** Turn ERP `secondaryImageUrl` / `secondary_image_url` into an absolute app URL for web_products. */
function resolveSecondaryUrlFromPayload(rawStr, apiBase) {
    let s = String(rawStr || '').trim();
    if (!s) return '';
    s = s.replace(/\\/g, '/');
    if (/^https?:\/\//i.test(s)) return s;
    const low = s.toLowerCase();
    const slashIx = low.indexOf('/uploads/');
    const bareIx = low.indexOf('uploads/');
    const ix = slashIx >= 0 ? slashIx : bareIx;
    if (ix >= 0) {
        let tail = s.slice(ix).replace(/\\/g, '/');
        if (!tail.startsWith('/')) tail = `/${tail.replace(/^uploads\/?/i, 'uploads/')}`;
        if (!tail.toLowerCase().startsWith('/uploads/')) tail = `/uploads/${tail.replace(/^\/+/, '')}`;
        return `${apiBase}${tail}`;
    }
    const baseOnly = path.basename(s);
    if (/_secondary\.(webp|jpe?g|png)$/i.test(baseOnly)) {
        return `${apiBase}/uploads/web_products/${baseOnly}`;
    }
    if (s.startsWith('/')) return `${apiBase}${s}`;
    return `${apiBase}/uploads/web_products/${baseOnly}`;
}

// Multer for diamond certificates: public/uploads/certificates/
const uploadsCertificatesDir = path.join(__dirname, 'public', 'uploads', 'certificates');
fs.mkdirSync(uploadsCertificatesDir, { recursive: true });
const uploadCertificate = multer({
    storage: multer.diskStorage({
        destination: (req, file, cb) => cb(null, uploadsCertificatesDir),
        filename: (req, file, cb) => {
            const barcode = req.params.barcode || 'unknown';
            const ext = (file.originalname || '').split('.').pop()?.toLowerCase() || 'pdf';
            cb(null, `${barcode}.${ext}`);
        },
    }),
    limits: { fileSize: 10 * 1024 * 1024 }, // 10MB
    fileFilter: (req, file, cb) => {
        const mime = (file.mimetype || '').toLowerCase();
        const ext = (file.originalname || '').split('.').pop()?.toLowerCase() || '';
        const allowedMimes = ['application/pdf', 'image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif'];
        const allowedExts = ['pdf', 'jpeg', 'jpg', 'png', 'webp', 'gif'];
        if (allowedMimes.includes(mime) || allowedExts.includes(ext)) return cb(null, true);
        cb(new Error('Certificate must be PDF or image (JPEG, PNG, WebP, GIF)'));
    },
});

const uploadsResellerLogosDir = path.join(__dirname, 'public', 'uploads', 'reseller_logos');
fs.mkdirSync(uploadsResellerLogosDir, { recursive: true });
const uploadResellerLogo = multer({
    storage: multer.diskStorage({
        destination: (req, file, cb) => cb(null, uploadsResellerLogosDir),
        filename: (req, file, cb) => {
            const uid = parseInt(String(req.params.id || '0'), 10) || 0;
            const ext = (file.originalname || '').split('.').pop()?.toLowerCase();
            const safe = ['webp', 'jpg', 'jpeg', 'png', 'gif'].includes(ext || '') ? ext : 'png';
            cb(null, `reseller-${uid}-${Date.now()}.${safe}`);
        },
    }),
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        const mime = (file.mimetype || '').toLowerCase();
        if (mime.startsWith('image/')) return cb(null, true);
        cb(new Error('Logo must be an image file'));
    },
});

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

/** Lightweight probe for nginx / uptime checks (no DB). */
app.get('/api/health', (_req, res) => {
    res.status(200).json({
        ok: true,
        service: 'kc-backend',
        ts: Date.now(),
    });
});
const server = http.createServer(app);
const allowedOrigins = buildAllowedCorsOrigins();
if (process.env.NODE_ENV === 'production') {
    if (allowedOrigins.length === 0) {
        console.warn('⚠️ CORS: no explicit CLIENT_URL — allowing kcjewellers.co.in via platform defaults + reseller custom domains.');
    } else {
        console.log(`✓ CORS origins: ${allowedOrigins.join(', ')}`);
    }
}
const storefrontProtect = createStorefrontProtect({ query, allowedOrigins });
if (process.env.NODE_ENV === 'production' && !String(process.env.STOREFRONT_SSR_SECRET || '').trim()) {
    console.warn('⚠️ STOREFRONT_SSR_SECRET is not set; server-side catalog fetches may be blocked in production.');
}

/** Apex hostname for matching `users.custom_domain` (RESELLER storefront hosts). */
function normalizeStorefrontHostname(hostname) {
    return normalizeStorefrontHostForCors(hostname);
}

const resellerOriginCache = new Map();
const RESELLER_ORIGIN_CACHE_MS = 120000;

async function originMatchesResellerCustomDomain(originHeader) {
    let hostname;
    try {
        hostname = normalizeStorefrontHostname(new URL(originHeader).hostname);
    } catch {
        return false;
    }
    if (!hostname) return false;
    const now = Date.now();
    const cached = resellerOriginCache.get(hostname);
    if (cached && now - cached.at < RESELLER_ORIGIN_CACHE_MS) return cached.ok;
    let ok = false;
    try {
        const rows = await query(
            `SELECT 1 FROM users
             WHERE UPPER(TRIM(COALESCE(customer_tier::text, ''))) = 'RESELLER'
               AND NULLIF(TRIM(custom_domain), '') IS NOT NULL
               AND LOWER(TRIM(REGEXP_REPLACE(REGEXP_REPLACE(REGEXP_REPLACE(TRIM(custom_domain), '^https?://', '', 'i'), '/.*$', ''), '^www\.', '', 'i'))) = $1
             LIMIT 1`,
            [hostname],
        );
        ok = rows.length > 0;
    } catch {
        ok = false;
    }
    resellerOriginCache.set(hostname, { ok, at: now });
    return ok;
}

function corsOriginCallback(origin, callback) {
    if (!origin) return callback(null, true);
    const normalized = String(origin).trim().replace(/\/$/, '');
    if (allowedOrigins.includes(normalized)) return callback(null, true);
    if (isPlatformStorefrontOrigin(normalized)) return callback(null, true);
    originMatchesResellerCustomDomain(normalized)
        .then((allow) => {
            if (allow) callback(null, true);
            else callback(null, false);
        })
        .catch(() => callback(null, false));
}

const io = new Server(server, {
    cors: {
        origin: corsOriginCallback,
        methods: ["GET", "POST"],
        credentials: true
    }
});
const PORT = process.env.PORT || 3000;

// Middleware - CORS must allow credentials for cross-subdomain cookie sharing
app.use(cors({
    origin: corsOriginCallback,
    credentials: true,
}));
app.use(express.json({ limit: '100mb' }));
app.use(express.urlencoded({ limit: '100mb', extended: true }));

// Session and Passport MUST run before /api/admin so req.user is populated
// COOKIE_DOMAIN e.g. .kcjewellers.co.in — required for session cookies on api.* + apex/www when using separate hosts.
const isProduction = process.env.NODE_ENV === 'production';
const cookieDomain = (process.env.COOKIE_DOMAIN || '').trim() || undefined;
if (isProduction && !cookieDomain) {
    console.warn('⚠️ COOKIE_DOMAIN is not set; OAuth/session cookies may not work across api and web subdomains. Set e.g. COOKIE_DOMAIN=.kcjewellers.co.in');
}

app.use(session({
    secret: process.env.SESSION_SECRET || 'jewelry_estimation_secret_change_me',
    resave: false,
    saveUninitialized: true,
    name: 'jp.sid',
    cookie: {
        // secure + SameSite=None are REQUIRED for cross-origin (subdomain) cookie sharing.
        // In local dev over HTTP, secure:false / sameSite:lax so the cookie still works.
        secure:   isProduction,
        httpOnly: true,
        sameSite: isProduction ? 'none' : 'lax',
        maxAge:   24 * 60 * 60 * 1000,
        // Only attach domain in production; omitting it in dev avoids localhost quirks.
        ...(cookieDomain ? { domain: cookieDomain } : {}),
    },
}));
app.use(passport.initialize());
app.use(passport.session());

// CRITICAL: Ensure req.user role is always resolved correctly for authenticated users
app.use((req, res, next) => {
    if (req.isAuthenticated() && req.user) {
        // Always resolve role to ensure super_admin gets correct role
        req.user = resolveUserRole(req.user);
    }
    next();
});

function strictAdminOrigin(req, res, next) {
    const list = String(process.env.ADMIN_ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
    if (list.length === 0) return next();
    const origin = String(req.headers.origin || '');
    const referer = String(req.headers.referer || '');
    const ok = list.some(a => (origin && origin.startsWith(a)) || (referer && referer.startsWith(a)));
    if (!ok) return res.status(403).json({ error: 'Forbidden origin' });
    next();
}
// Allow multipart for diamond-details, reseller logo, and reseller product photo uploads
const adminRequireJson = (req, res, next) => {
    const pathOnly = String(req.path || req.url || '').split('?')[0];
    if (
        pathOnly.includes('diamond-details') ||
        pathOnly.includes('reseller-logo') ||
        pathOnly.includes('reseller-product-submissions') ||
        pathOnly.includes('enhanced-pictures/test-generate') ||
        pathOnly.includes('enhanced-picture-payment')
    ) {
        return next();
    }
    return requireJson(req, res, next);
};

/** Catalogue Builder shared-link is allowed for RESELLER (handled by route-level middleware); skip global super-admin-only gate. */
function adminAccessGate(req, res, next) {
    const pathFull = String(req.originalUrl || req.url || '').split('?')[0];
    if (req.method === 'POST' && pathFull.includes('/api/admin/shared-catalog')) {
        return next();
    }
    // Resellers append products or update wholesale rates on their own shared catalogue links.
    if (
        req.method === 'PATCH' &&
        pathFull.includes('/api/admin/shared-catalog/') &&
        (pathFull.endsWith('/products') || pathFull.endsWith('/pricing'))
    ) {
        return next();
    }
    return isAdminStrict(req, res, next);
}

app.use('/api/admin', adminLimiter, adminRequireJson, strictAdminOrigin, adminAccessGate);

// SECURITY: Apply security headers to all requests
app.use(securityHeaders);

// SECURITY: Temp-ban exploit probes + repeat abusers (before scrape / storefront gates)
app.use(ipBanMiddleware);

// SECURITY: Block common scrapers on public/catalog routes (before rate limits)
app.use(antiScrapeMiddleware);
app.use(storefrontProtect.storefrontProtectMiddleware);

// SECURITY: Global input sanitation and baseline rate limit
app.use(sanitizeMiddleware());
app.use(skipRateLimitForCurrentUser);

// SECURITY: Middleware to sanitize password fields from logging
app.use((req, res, next) => {
    if (req.body && typeof req.body === 'object') {
        const sanitizedBody = { ...req.body };
        if (sanitizedBody.password) sanitizedBody.password = '[REDACTED]';
        if (sanitizedBody.masterPassword) sanitizedBody.masterPassword = '[REDACTED]';
        if (sanitizedBody.adminPassword) sanitizedBody.adminPassword = '[REDACTED]';
        req.sanitizedBody = sanitizedBody;
    }
    next();
});

// Store admin sessions
const adminSessions = new Map();

// Admin panel protection
app.use('/admin.html', async (req, res, next) => {
    const sessionToken = req.query.session || req.headers['x-admin-session'];
    const authQuery = req.query.auth;
    
    if (sessionToken && adminSessions.has(sessionToken)) {
        const session = adminSessions.get(sessionToken);
        if (session.expires > Date.now()) {
            return next();
        } else {
            adminSessions.delete(sessionToken);
        }
    }
    
    if (authQuery) {
        try {
            const credentials = Buffer.from(authQuery, 'base64').toString('utf-8');
            const [username, password] = credentials.split(':');
            
            const admin = await pool.query(
                'SELECT * FROM admin_users WHERE username = $1',
                [username]
            );
            
            if (admin.rows.length > 0) {
                const isValid = await bcrypt.compare(password, admin.rows[0].password_hash);
                if (isValid && admin.rows[0].is_super_admin) {
                    const sessionId = require('crypto').randomBytes(32).toString('hex');
                    adminSessions.set(sessionId, {
                        username,
                        expires: Date.now() + (24 * 60 * 60 * 1000)
                    });
                    return res.redirect(`/admin.html?session=${sessionId}`);
                }
            }
        } catch (error) {
            console.error('Admin auth error:', error);
        }
    }
    
    return res.redirect('/admin-login.html');
});

// Clean expired sessions (every hour)
setInterval(() => {
    const now = Date.now();
    for (const [token, session] of adminSessions.entries()) {
        if (session.expires < now) {
            adminSessions.delete(token);
        }
    }
}, 60 * 60 * 1000);

// ==========================================
// GOOGLE OAUTH ROUTES
// ==========================================

// Bypass Login (localhost development only) - explicit route for "Bypass Login" button
app.get('/auth/bypass', authLimiter, async (req, res, next) => {
    const isLocalhost = req.hostname === 'localhost' || req.hostname === '127.0.0.1' || process.env.NODE_ENV === 'development';
    if (!isLocalhost) {
        return res.status(403).json({ error: 'Bypass login only available on localhost' });
    }
    const email = 'jaigaurav56789@gmail.com';
    try {
        let result = await pool.query('SELECT * FROM users WHERE email = $1', [email]);
        let user = result.rows[0];
        if (!user) {
            const newUser = await pool.query(`
                INSERT INTO users (email, name, role, account_status, allowed_tabs, permissions)
                VALUES ($1, $2, $3, $4, $5, $6)
                RETURNING *
            `, [email, 'Local Admin', 'admin', 'active', ['all'], JSON.stringify({ all: true, modules: ['*'] })]);
            user = newUser.rows[0];
        }
        const resolvedUser = resolveUserRole(user);
        req.login(resolvedUser, (error) => {
            if (error) return next(error);
            const redirect = req.query.redirect && typeof req.query.redirect === 'string' ? req.query.redirect : '/catalog';
            res.redirect(redirect);
        });
    } catch (error) {
        console.error('Bypass Error:', error);
        res.status(500).send('Local login failed: ' + error.message);
    }
});

const KC_RETURN_TO = 'kc_return_to';

/** Parse Cookie header for a single value (no external deps) */
function getCookie(req, name) {
    const h = req.headers?.cookie || '';
    const match = RegExp('(?:^|; )' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '=([^;]*)').exec(h);
    return match ? decodeURIComponent(match[1].replace(/\+/g, ' ')) : null;
}

const RETURN_TO_COOKIE_OPTS = {
    maxAge: 5 * 60 * 1000,
    httpOnly: true,
    secure: isProduction,
    sameSite: isProduction ? 'none' : 'lax',
    path: '/',
    ...(cookieDomain ? { domain: cookieDomain } : {}),
};

const KC_RETURN_ORIGIN = 'kc_return_origin';

function defaultFrontendOrigin() {
    return String(process.env.CLIENT_URL || 'http://localhost:3001').replace(/\/$/, '');
}

function isSafeReturnPath(p) {
    return typeof p === 'string' && p.startsWith('/') && !p.startsWith('//') && !p.includes('\\');
}

async function isAllowedFrontendOrigin(originRaw) {
    if (!originRaw || typeof originRaw !== 'string') return false;
    let u;
    try {
        u = new URL(originRaw);
    } catch {
        return false;
    }
    const host = String(u.hostname || '').toLowerCase();
    const isLocal = host === 'localhost' || host === '127.0.0.1';
    if (u.protocol === 'http:') {
        if (!isLocal) return false;
    } else if (u.protocol !== 'https:') {
        return false;
    }
    const origin = u.origin;
    if (allowedOrigins.includes(origin)) return true;
    const client = defaultFrontendOrigin();
    if (origin === client) return true;
    try {
        const clientUrl = new URL(client);
        if (normalizeStorefrontHostname(u.hostname) === normalizeStorefrontHostname(clientUrl.hostname)) {
            return true;
        }
    } catch {
        /* ignore */
    }
    return originMatchesResellerCustomDomain(origin);
}

async function rememberOAuthReturn(req, res, returnTo, originRaw) {
    let dirty = false;
    if (isSafeReturnPath(returnTo)) {
        req.session.redirect_after_login = returnTo;
        res.cookie(KC_RETURN_TO, returnTo, RETURN_TO_COOKIE_OPTS);
        dirty = true;
    }
    if (originRaw && await isAllowedFrontendOrigin(originRaw)) {
        const clean = new URL(originRaw).origin;
        req.session.redirect_after_login_origin = clean;
        res.cookie(KC_RETURN_ORIGIN, clean, RETURN_TO_COOKIE_OPTS);
        dirty = true;
    }
    if (!dirty) return;
    try {
        await new Promise((resolve, reject) => {
            req.session.save((error) => (error ? reject(error) : resolve()));
        });
    } catch (error) {
        console.warn('Session save before OAuth redirect failed:', error?.message);
    }
}

async function resolvePostLoginOrigin(req, res) {
    const sessionOrigin = req.session?.redirect_after_login_origin;
    if (req.session) delete req.session.redirect_after_login_origin;
    const originOpts = { path: '/', ...(cookieDomain ? { domain: cookieDomain } : {}) };
    if (sessionOrigin && await isAllowedFrontendOrigin(sessionOrigin)) {
        res.clearCookie(KC_RETURN_ORIGIN, originOpts);
        return String(sessionOrigin).replace(/\/$/, '');
    }
    const cookieOrigin = getCookie(req, KC_RETURN_ORIGIN);
    if (cookieOrigin && await isAllowedFrontendOrigin(cookieOrigin)) {
        res.clearCookie(KC_RETURN_ORIGIN, originOpts);
        return String(cookieOrigin).replace(/\/$/, '');
    }
    return defaultFrontendOrigin();
}

function takeReturnToPath(req, res) {
    let returnTo = req.session?.redirect_after_login;
    if (req.session) delete req.session.redirect_after_login;
    const cookieVal = getCookie(req, KC_RETURN_TO);
    if (!returnTo && isSafeReturnPath(cookieVal)) {
        returnTo = cookieVal;
    }
    res.clearCookie(KC_RETURN_TO, { path: '/', ...(cookieDomain ? { domain: cookieDomain } : {}) });
    return isSafeReturnPath(returnTo) ? returnTo : '/catalog';
}

function buildPostLoginRedirect(clientUrl, returnTo, user) {
    const email = String(user?.loginEmail || user?.email || '').toLowerCase().trim();
    const role = encodeURIComponent(user?.role || '');
    // Google / alias login: show the signed-in identity, not the shared account owner name in DB.
    const displayName = String(user?.loginName || user?.name || 'User').trim();
    const name = encodeURIComponent(displayName);
    const q = `auth=success&email=${encodeURIComponent(email)}&role=${role}&name=${name}`;
    const basePath = isSafeReturnPath(returnTo) ? returnTo : '/catalog';
    const pathOnly = basePath.split('?')[0];
    if (pathOnly === '/' || pathOnly === '/catalog') {
        return `${clientUrl}/catalog?${q}`;
    }
    const sep = basePath.includes('?') ? '&' : '?';
    return `${clientUrl}${basePath}${sep}${q}`;
}

app.get('/auth/google', authLimiter, async (req, res, next) => {
    const returnTo = req.query.returnTo && typeof req.query.returnTo === 'string'
        ? req.query.returnTo
        : null;
    const originRaw = req.query.origin && typeof req.query.origin === 'string'
        ? req.query.origin
        : null;
    await rememberOAuthReturn(req, res, returnTo, originRaw);
    // 🛠️ LOCAL DEV BYPASS
    if (process.env.NODE_ENV === 'development') {
        console.log("🛠️ Local Dev Detected: Attempting Bypass...");
        
        try {
            const email = 'jaigaurav56789@gmail.com'; // Your admin email
            
            // 1. Try to find the user in your LOCAL database
            let result = await pool.query('SELECT * FROM users WHERE email = $1', [email]);
            let user = result.rows[0];

            // 2. If user doesn't exist locally, create a temporary one so you don't crash
            if (!user) {
                console.log("⚠️ Admin not found locally. Creating one...");
                // Note: We let PostgreSQL generate the UUID automatically to avoid syntax errors
                const newUser = await pool.query(`
                    INSERT INTO users (email, name, role, account_status, allowed_tabs, permissions)
                    VALUES ($1, $2, $3, $4, $5, $6)
                    RETURNING *
                `, [
                    email, 
                    'Local Admin', 
                    'super_admin', 
                    'active', 
                    ['all'], 
                    JSON.stringify({ all: true, modules: ["*"] })
                ]);
                user = newUser.rows[0];
            }

            // 3. Force super_admin role and ['all'] tabs via authService, then log in
            const resolvedUser = resolveUserRole(user);
            // Ensure super_admin role and ['all'] tabs are set
            resolvedUser.role = 'super_admin';
            resolvedUser.allowed_tabs = ['all'];
                req.login(resolvedUser, async (error) => {
                if (error) { 
                    console.error("Login Error:", error);
                    return next(error); 
                }
                const clientUrl = await resolvePostLoginOrigin(req, res);
                const target = takeReturnToPath(req, res);
                return res.redirect(clientUrl + (isSafeReturnPath(target) ? target : '/catalog'));
            });

        } catch (error) {
            console.error("Bypass Error:", error);
            res.status(500).send("Local login failed: " + error.message);
        }
    } else {
        // 🔒 PRODUCTION: Strict Google Auth
        passport.authenticate('google', { scope: ['profile', 'email'] })(req, res, next);
    }
});


// Google OAuth Callback — return to the originating storefront (reseller domain or KC).
app.get('/auth/google/callback', authLimiter, (req, res, next) => {
    passport.authenticate('google', { failureMessage: true }, (err, user) => {
        const run = async () => {
            const clientUrl = await resolvePostLoginOrigin(req, res);
            const fail = (reason) =>
                res.redirect(`${clientUrl}/login?auth=failed&reason=${encodeURIComponent(reason || 'ACCESS_DENIED')}`);

            if (err || !user) {
                return fail('ACCESS_DENIED');
            }

            req.logIn(user, async (loginErr) => {
                if (loginErr) {
                    console.error('OAuth login error:', loginErr);
                    return fail('ACCESS_DENIED');
                }

                if (!req.user) {
                    return fail('ACCESS_DENIED');
                }

                const { resolveUserRole } = require('./services/authService');
                req.user = resolveUserRole(req.user);

                const email = String(req.user.email || '').toLowerCase().trim();
                if (isSuperAdmin(email)) {
                    req.user.role = 'super_admin';
                    req.user.allowed_tabs = ['all'];
                    req.user.account_status = 'active';
                }

                if (req.user.account_status === 'pending') {
                    return res.redirect(clientUrl + '/complete-profile');
                }
                if (req.user.account_status === 'active') {
                    console.log(`✅ Login successful: ${email} (Role: ${req.user.role})`);
                    logUserActivity({ user_id: req.user.id, action_type: 'login', user: req.user }).catch(() => {});
                    const returnTo = takeReturnToPath(req, res);
                    return res.redirect(buildPostLoginRedirect(clientUrl, returnTo, req.user));
                }
                if (req.user.account_status === 'rejected' || req.user.account_status === 'suspended') {
                    return req.logout((error) => {
                        if (error) { console.error('Logout error:', error); }
                        req.session.destroy((error) => {
                            if (error) { console.error('Session destroy error:', error); }
                            res.clearCookie('jp.sid');
                            res.redirect(clientUrl + '/catalog?auth=suspended&email=' + encodeURIComponent(email));
                        });
                    });
                }
                return fail('UNKNOWN_STATUS');
            });
        };
        run().catch(next);
    })(req, res, next);
});  

// Current user endpoint - include full permissions context
app.get('/api/auth/current_user', async (req, res) => {
    res.set('Cache-Control', 'private, no-store, no-cache, must-revalidate');
    const appTheme = await getAppKcThemeId();
    if (req.isAuthenticated()) {
        // CRITICAL: Always resolve role to ensure super_admin gets correct role
        const { resolveUserRole } = require('./services/authService');
        const resolvedUser = resolveUserRole(req.user);
        if (req.user && typeof req.user === 'object') {
            resolvedUser.loginEmail = req.user.loginEmail || resolvedUser.loginEmail;
            resolvedUser.loginName = req.user.loginName || resolvedUser.loginName;
        }
        
        // Get both legacy and new permission formats using resolved user
        const legacyPermissions = getUserPermissions(resolvedUser);
        const permissionContext = getPermissionContext(resolvedUser);
        
        const tier = String(resolvedUser.customer_tier || 'B2C_CUSTOMER').toUpperCase();
        const catIds = resolvedUser.allowed_category_ids;
        const allowedCategoryIds = Array.isArray(catIds)
            ? catIds.map((x) => parseInt(String(x), 10)).filter((n) => !Number.isNaN(n))
            : null;
        const allowedCategoryMetals = parseAllowedCategoryMetals(resolvedUser.allowed_category_metals);
        const kc_theme_id = await resolveUserKcThemeId(resolvedUser);
        /** Fresh from DB — session deserialize can lag new columns until re-login on some hosts. */
        let resellerProductUploadsEnabled = !!resolvedUser.reseller_product_uploads_enabled;
        let resellerProductEditsEnabled = !!resolvedUser.reseller_product_edits_enabled;
        let resellerHideSharedCatalogPdf = !!resolvedUser.reseller_hide_shared_catalog_pdf;
        let resellerRatesUpdateEnabled = !!resolvedUser.reseller_rates_update_enabled;
        let resellerInvestManageEnabled = !!resolvedUser.reseller_invest_manage_enabled;
        let resellerSlabSettings = parseResellerSlabSettingsServer(resolvedUser.reseller_slab_settings);
        let resellerUploadSlabsEnabled = !!resolvedUser.reseller_upload_slabs_enabled;
        let resellerErpEnabled = !!resolvedUser.reseller_erp_enabled;
        let resellerRfidEnabled = !!resolvedUser.reseller_rfid_enabled;
        let resellerDigigoldEnabled = !!resolvedUser.reseller_digigold_enabled;
        let resellerDigisilverEnabled = !!resolvedUser.reseller_digisilver_enabled;
        let resellerEnhancedPicturesEnabled = !!resolvedUser.reseller_enhanced_pictures_enabled;
        let resellerPricelistEnabled = !!resolvedUser.reseller_pricelist_enabled;
        let resellerImageSearchEnabled = !!resolvedUser.reseller_image_search_enabled;
        let resellerKumuduStockLinkEnabled = !!resolvedUser.reseller_kumudu_stock_link_enabled;
        let resellerStorefrontWebsiteEnabled = !!resolvedUser.reseller_storefront_website_enabled;
        let resellerOwnPricesEnabled = !!resolvedUser.reseller_own_prices_enabled;
        let resellerShowLiveStock = !!resolvedUser.reseller_show_live_stock;
        try {
            const fresh = await query(
                `SELECT COALESCE(reseller_product_uploads_enabled, false) AS product_uploads,
                        COALESCE(reseller_product_edits_enabled, false) AS product_edits,
                        COALESCE(reseller_hide_shared_catalog_pdf, false) AS hide_shared_catalog_pdf,
                        COALESCE(reseller_rates_update_enabled, false) AS rates_update,
                        COALESCE(reseller_invest_manage_enabled, false) AS invest_manage,
                        COALESCE(reseller_upload_slabs_enabled, false) AS upload_slabs,
                        COALESCE(reseller_erp_enabled, false) AS erp_enabled,
                        COALESCE(reseller_rfid_enabled, false) AS rfid_enabled,
                        COALESCE(reseller_digigold_enabled, false) AS digigold_enabled,
                        COALESCE(reseller_digisilver_enabled, false) AS digisilver_enabled,
                        COALESCE(reseller_enhanced_pictures_enabled, false) AS enhanced_pictures,
                        COALESCE(reseller_pricelist_enabled, false) AS pricelist_enabled,
                        COALESCE(reseller_image_search_enabled, false) AS image_search_enabled,
                        COALESCE(reseller_kumudu_stock_link_enabled, false) AS kumudu_stock_link,
                        COALESCE(reseller_storefront_website_enabled, false) AS storefront_website,
                        COALESCE(reseller_own_prices_enabled, false) AS own_prices,
                        COALESCE(reseller_show_live_stock, false) AS show_live_stock,
                        COALESCE(reseller_slab_settings, '{}'::jsonb) AS reseller_slab_settings
                 FROM users WHERE id = $1`,
                [resolvedUser.id],
            );
            if (fresh.length) {
                resellerProductUploadsEnabled = !!fresh[0].product_uploads;
                resellerProductEditsEnabled = !!fresh[0].product_edits;
                resellerHideSharedCatalogPdf = !!fresh[0].hide_shared_catalog_pdf;
                resellerRatesUpdateEnabled = !!fresh[0].rates_update;
                resellerInvestManageEnabled = !!fresh[0].invest_manage;
                resellerUploadSlabsEnabled = !!fresh[0].upload_slabs;
                resellerErpEnabled = !!fresh[0].erp_enabled;
                resellerRfidEnabled = !!fresh[0].rfid_enabled;
                resellerDigigoldEnabled = !!fresh[0].digigold_enabled;
                resellerDigisilverEnabled = !!fresh[0].digisilver_enabled;
                resellerEnhancedPicturesEnabled = !!fresh[0].enhanced_pictures;
                resellerPricelistEnabled = !!fresh[0].pricelist_enabled;
                resellerImageSearchEnabled = !!fresh[0].image_search_enabled;
                resellerKumuduStockLinkEnabled = !!fresh[0].kumudu_stock_link;
                resellerStorefrontWebsiteEnabled = !!fresh[0].storefront_website;
                resellerOwnPricesEnabled = !!fresh[0].own_prices;
                resellerShowLiveStock = !!fresh[0].show_live_stock;
                resellerSlabSettings = parseResellerSlabSettingsServer(fresh[0].reseller_slab_settings);
            }
        } catch (e) {
            const msg = String(e.message || '');
            if (msg.includes('reseller_own_prices_enabled')) {
                await pool.query(
                    'ALTER TABLE users ADD COLUMN IF NOT EXISTS reseller_own_prices_enabled BOOLEAN NOT NULL DEFAULT false',
                );
            }
            if (msg.includes('reseller_storefront_website_enabled')) {
                await pool.query(
                    'ALTER TABLE users ADD COLUMN IF NOT EXISTS reseller_storefront_website_enabled BOOLEAN NOT NULL DEFAULT false',
                );
            }
            if (msg.includes('reseller_product_uploads_enabled')) {
                await pool.query(
                    'ALTER TABLE users ADD COLUMN IF NOT EXISTS reseller_product_uploads_enabled BOOLEAN NOT NULL DEFAULT false',
                );
            }
            if (msg.includes('reseller_product_edits_enabled')) {
                await pool.query(
                    'ALTER TABLE users ADD COLUMN IF NOT EXISTS reseller_product_edits_enabled BOOLEAN NOT NULL DEFAULT false',
                );
            }
            if (msg.includes('reseller_hide_shared_catalog_pdf')) {
                await pool.query(
                    'ALTER TABLE users ADD COLUMN IF NOT EXISTS reseller_hide_shared_catalog_pdf BOOLEAN NOT NULL DEFAULT false',
                );
            }
            if (msg.includes('reseller_rates_update_enabled')) {
                await pool.query(
                    'ALTER TABLE users ADD COLUMN IF NOT EXISTS reseller_rates_update_enabled BOOLEAN NOT NULL DEFAULT false',
                );
            }
            if (msg.includes('reseller_invest_manage_enabled')) {
                await pool.query(
                    'ALTER TABLE users ADD COLUMN IF NOT EXISTS reseller_invest_manage_enabled BOOLEAN NOT NULL DEFAULT false',
                );
            }
            if (msg.includes('reseller_slab_settings')) {
                await pool.query(
                    `ALTER TABLE users ADD COLUMN IF NOT EXISTS reseller_slab_settings JSONB NOT NULL DEFAULT '{}'::jsonb`,
                );
            }
            if (msg.includes('reseller_upload_slabs_enabled')) {
                await pool.query(
                    'ALTER TABLE users ADD COLUMN IF NOT EXISTS reseller_upload_slabs_enabled BOOLEAN NOT NULL DEFAULT false',
                );
            }
            if (msg.includes('reseller_erp_enabled')) {
                await pool.query(
                    'ALTER TABLE users ADD COLUMN IF NOT EXISTS reseller_erp_enabled BOOLEAN NOT NULL DEFAULT false',
                );
            }
            if (msg.includes('reseller_rfid_enabled')) {
                await pool.query(
                    'ALTER TABLE users ADD COLUMN IF NOT EXISTS reseller_rfid_enabled BOOLEAN NOT NULL DEFAULT false',
                );
            }
            if (msg.includes('reseller_digigold_enabled')) {
                await pool.query(
                    'ALTER TABLE users ADD COLUMN IF NOT EXISTS reseller_digigold_enabled BOOLEAN NOT NULL DEFAULT false',
                );
            }
            if (msg.includes('reseller_digisilver_enabled')) {
                await pool.query(
                    'ALTER TABLE users ADD COLUMN IF NOT EXISTS reseller_digisilver_enabled BOOLEAN NOT NULL DEFAULT false',
                );
            }
            if (msg.includes('reseller_enhanced_pictures_enabled')) {
                await pool.query(
                    'ALTER TABLE users ADD COLUMN IF NOT EXISTS reseller_enhanced_pictures_enabled BOOLEAN NOT NULL DEFAULT false',
                );
            }
            if (msg.includes('reseller_pricelist_enabled')) {
                await pool.query(
                    'ALTER TABLE users ADD COLUMN IF NOT EXISTS reseller_pricelist_enabled BOOLEAN NOT NULL DEFAULT false',
                );
            }
            if (msg.includes('reseller_image_search_enabled')) {
                await pool.query(
                    'ALTER TABLE users ADD COLUMN IF NOT EXISTS reseller_image_search_enabled BOOLEAN NOT NULL DEFAULT false',
                );
            }
            if (msg.includes('reseller_kumudu_stock_link_enabled')) {
                await pool.query(
                    'ALTER TABLE users ADD COLUMN IF NOT EXISTS reseller_kumudu_stock_link_enabled BOOLEAN NOT NULL DEFAULT false',
                );
            }
        }
        let catalogLimits = null;
        let websiteSubscription = openPayload('website');
        let erpSubscription = openPayload('erp');
        if (tier === 'RESELLER') {
            try {
                await ensureSharedCatalogLimitColumns(pool);
                catalogLimits = await getResellerCatalogLimitStatus(query, resolvedUser.id);
            } catch (e) {
                console.warn('catalog limits:', e.message);
            }
            try {
                const subs = await loadResellerSubscriptions(query, resolvedUser.id);
                websiteSubscription = subs.website;
                erpSubscription = subs.erp;
            } catch (e) {
                console.warn('reseller subscription:', e.message);
            }
        }
        res.json({
            isAuthenticated: true,
            kc_theme_id,
            user: {
                id: resolvedUser.id,
                email: resolvedUser.loginEmail || resolvedUser.email,
                mobile_number: resolvedUser.mobile_number,
                name: resolvedUser.loginName || resolvedUser.name,
                role: resolvedUser.role,
                customer_tier: tier,
                wholesale_making_charge_discount_percent: Number(resolvedUser.wholesale_making_charge_discount_percent ?? 0),
                wholesale_markup_percent: Number(resolvedUser.wholesale_markup_percent ?? 0),
                b2b_linked_customer_id: resolvedUser.b2b_linked_customer_id ?? null,
                business_name: resolvedUser.business_name ?? null,
                custom_domain: resolvedUser.custom_domain ?? null,
                logo_url: resolvedUser.logo_url ?? null,
                allowed_category_ids: allowedCategoryIds,
                allowed_category_metals: Object.keys(allowedCategoryMetals).length
                    ? allowedCategoryMetals
                    : null,
                reseller_hide_prices: !!resolvedUser.reseller_hide_prices,
                reseller_invite_code: resolvedUser.reseller_invite_code
                    ? normalizeResellerInviteCode(resolvedUser.reseller_invite_code)
                    : null,
                reseller_product_uploads_enabled: resellerProductUploadsEnabled,
                reseller_product_edits_enabled: resellerProductEditsEnabled,
                reseller_hide_shared_catalog_pdf: resellerHideSharedCatalogPdf,
                reseller_rates_update_enabled: resellerRatesUpdateEnabled,
                reseller_invest_manage_enabled: resellerInvestManageEnabled,
                reseller_upload_slabs_enabled: resellerUploadSlabsEnabled,
                reseller_erp_enabled: resellerErpEnabled,
                reseller_rfid_enabled: resellerRfidEnabled,
                reseller_digigold_enabled: resellerDigigoldEnabled || resellerDigisilverEnabled,
                reseller_digisilver_enabled: resellerDigigoldEnabled || resellerDigisilverEnabled,
                reseller_digi_enabled: resellerDigigoldEnabled || resellerDigisilverEnabled,
                reseller_enhanced_pictures_enabled: resellerEnhancedPicturesEnabled,
                reseller_pricelist_enabled: resellerPricelistEnabled,
                reseller_image_search_enabled: resellerImageSearchEnabled,
                reseller_kumudu_stock_link_enabled: resellerKumuduStockLinkEnabled,
                reseller_storefront_website_enabled: resellerStorefrontWebsiteEnabled,
                reseller_own_prices_enabled: resellerOwnPricesEnabled,
                reseller_show_live_stock: resellerShowLiveStock,
                reseller_website_subscription: websiteSubscription,
                reseller_erp_subscription: erpSubscription,
                reseller_website_from_date: websiteSubscription.from_date,
                reseller_website_to_date: websiteSubscription.to_date,
                reseller_website_trial_enabled: websiteSubscription.trial_enabled,
                reseller_website_trial_from_date: websiteSubscription.trial_from_date,
                reseller_website_trial_to_date: websiteSubscription.trial_to_date,
                reseller_erp_from_date: erpSubscription.from_date,
                reseller_erp_to_date: erpSubscription.to_date,
                reseller_erp_trial_enabled: erpSubscription.trial_enabled,
                reseller_erp_trial_from_date: erpSubscription.trial_from_date,
                reseller_erp_trial_to_date: erpSubscription.trial_to_date,
                reseller_slab_settings: resellerSlabSettings,
                referred_by_user_id: resolvedUser.referred_by_user_id ?? null,
                kc_theme_id: resolvedUser.kc_theme_id != null && String(resolvedUser.kc_theme_id).trim()
                    ? String(resolvedUser.kc_theme_id).trim()
                    : null,
                account_status: resolvedUser.account_status,
                allowed_tabs: resolvedUser.allowed_tabs || [],
                permissions: resolvedUser.permissions || {},
                ...(catalogLimits
                    ? {
                          reseller_catalog_max_products: catalogLimits.maxProducts,
                          reseller_catalog_daily_limit: catalogLimits.dailyLimit,
                          reseller_catalog_generations_today: catalogLimits.generationsToday,
                          reseller_catalog_generations_remaining: catalogLimits.generationsRemaining,
                          reseller_catalog_can_generate: catalogLimits.canGenerate,
                      }
                    : {}),
            },
            has_wholesale_access: hasWholesaleCatalogAccess(resolvedUser),
            has_b2b_portal_access: hasB2bWholesalePortalAccess(resolvedUser),
            // Legacy format for backward compatibility
            permissions: legacyPermissions,
            // New granular permission context
            permissionContext: permissionContext
        });
    } else {
        res.json({ 
            isAuthenticated: false,
            kc_theme_id: appTheme,
            has_wholesale_access: false,
            has_b2b_portal_access: false,
            permissions: getUserPermissions(null),
            permissionContext: getPermissionContext(null)
        });
    }
});

/** Public: active colour theme for main storefront (app_settings.kc_theme_id). */
app.get('/api/public/kc-theme', async (req, res) => {
    try {
        const kc_theme_id = await getAppKcThemeId();
        res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=120');
        res.json({ kc_theme_id });
    } catch (error) {
        console.error('public kc-theme:', error);
        res.json({ kc_theme_id: normalizeKcThemeId(null) });
    }
});

function parseAppSettingBool(raw) {
    const v = String(raw ?? '').trim().toLowerCase();
    return v === 'true' || v === '1' || v === 'yes';
}

const CATALOG_RETAIL_BROWSE_METAL_KEYS = ['gold', 'silver', 'diamond'];

async function getCatalogRetailBrowseByMetal() {
    const out = { gold: false, silver: false, diamond: false };
    try {
        const keys = [
            'catalog_retail_browse_enabled',
            ...CATALOG_RETAIL_BROWSE_METAL_KEYS.map((m) => `catalog_retail_browse_${m}`),
        ];
        const rows = await query(
            `SELECT key, value FROM app_settings WHERE key = ANY($1::text[])`,
            [keys],
        );
        const map = new Map(rows.map((r) => [r.key, r.value]));
        const legacyGlobal = parseAppSettingBool(map.get('catalog_retail_browse_enabled'));
        for (const m of CATALOG_RETAIL_BROWSE_METAL_KEYS) {
            const perKey = `catalog_retail_browse_${m}`;
            if (map.has(perKey)) {
                out[m] = parseAppSettingBool(map.get(perKey));
            } else {
                out[m] = legacyGlobal;
            }
        }
    } catch {
        /* keep defaults */
    }
    return out;
}

async function getGiftingGstEnabled() {
    try {
        const rows = await query(
            `SELECT value FROM app_settings WHERE key = 'gifting_gst_enabled' LIMIT 1`,
        );
        if (!rows.length) return true;
        return parseAppSettingBool(rows[0].value);
    } catch {
        return true;
    }
}

async function getSharedCatalogOtpEnabled() {
    try {
        const config = await getSmsConfig(query);
        return parseSmsSettingBool(config.shared_catalog_otp_enabled);
    } catch {
        return true;
    }
}

async function createAndSendOtp(mobile_number, smsConfig) {
    const otp_code = String(Math.floor(100000 + Math.random() * 900000));
    const expires_at = new Date(Date.now() + 10 * 60 * 1000);
    await query('INSERT INTO otps (mobile_number, otp_code, expires_at) VALUES ($1, $2, $3)', [
        mobile_number,
        otp_code,
        expires_at,
    ]);
    try {
        await sendSMS(mobile_number, otp_code, smsConfig);
    } catch (smsError) {
        await query('DELETE FROM otps WHERE mobile_number = $1 AND otp_code = $2', [
            mobile_number,
            otp_code,
        ]);
        throw smsError;
    }
    return { success: true, message: 'OTP sent' };
}

async function sendSmsTestOtp(mobile_number, smsConfig) {
    const otp_code = String(Math.floor(100000 + Math.random() * 900000));
    const result = await sendSMSDetailed(mobile_number, otp_code, smsConfig);
    return { otp_code, ...result };
}

const CO3_CCC_DELIVERY_HINT =
    'Gateway accepted the SMS (message ID returned) but if nothing arrives on the phone: (1) Log in to sms.co3.live → Manage template → add DLT ID 1701160034160122394 with the exact {#alp#} template and wait for approval. (2) Confirm transactional SMS credits are loaded. (3) Ask Co3 support to check delivery for the message ID.';

/** Create or find customer by mobile and establish session (no OTP). Used when admin disables OTP. */
async function findUserByStoredMobile(mobile_number) {
    const stored = normalizeStoredMobile(mobile_number);
    if (!stored) return null;
    let userRows = await query('SELECT * FROM users WHERE mobile_number = $1', [stored]);
    if (userRows.length) return userRows[0];
    if (stored.length === 10) {
        userRows = await query('SELECT * FROM users WHERE mobile_number = $1', [`91${stored}`]);
        if (userRows.length) return userRows[0];
        userRows = await query(
            `SELECT * FROM users
             WHERE mobile_number IS NOT NULL
               AND RIGHT(REGEXP_REPLACE(mobile_number, '[^0-9]', '', 'g'), 10) = $1
             LIMIT 1`,
            [stored],
        );
        if (userRows.length) return userRows[0];
    }
    if (stored.startsWith('91') && stored.length === 12) {
        userRows = await query('SELECT * FROM users WHERE mobile_number = $1', [stored.slice(2)]);
        if (userRows.length) return userRows[0];
    }
    const all = await query(
        `SELECT * FROM users WHERE mobile_number IS NOT NULL AND LENGTH(TRIM(mobile_number)) >= 8 LIMIT 5000`,
    );
    for (const row of all) {
        if (mobilesMatch(row.mobile_number, stored)) return row;
    }
    return null;
}

async function loginCustomerByMobile(req, res, mobile_number) {
    const stored = normalizeStoredMobile(mobile_number);
    const { findOrCreateMobileUser } = require('./services/storefrontTenantAuth');
    const { user: mobileUser } = await findOrCreateMobileUser(
        req,
        stored,
        `Customer ${stored.slice(-4)}`,
    );
    let user = mobileUser;
    user = resolveUserRole(user);
    return new Promise((resolve, reject) => {
        req.login(user, async (error) => {
            if (error) {
                reject(error);
                return;
            }
            try {
                await logUserActivity({ user_id: user.id, action_type: 'login', user });
                const tier = String(user.customer_tier || 'B2C_CUSTOMER').toUpperCase();
                const rawCatIds = user.allowed_category_ids;
                let allowed_category_ids = null;
                if (Array.isArray(rawCatIds)) {
                    allowed_category_ids = rawCatIds
                        .map((x) => parseInt(String(x), 10))
                        .filter((n) => !Number.isNaN(n));
                }
                resolve({
                    success: true,
                    has_wholesale_access: hasWholesaleCatalogAccess(user),
                    has_b2b_portal_access: hasB2bWholesalePortalAccess(user),
                    user: {
                        id: user.id,
                        email: user.email,
                        mobile_number: user.mobile_number,
                        name: user.name,
                        role: user.role,
                        customer_tier: tier,
                        wholesale_making_charge_discount_percent: Number(
                            user.wholesale_making_charge_discount_percent ?? 0,
                        ),
                        wholesale_markup_percent: Number(user.wholesale_markup_percent ?? 0),
                        business_name: user.business_name ?? null,
                        custom_domain: user.custom_domain ?? null,
                        logo_url: user.logo_url ?? null,
                        allowed_category_ids,
                        reseller_hide_prices: !!user.reseller_hide_prices,
                        account_status: user.account_status,
                        allowed_tabs: user.allowed_tabs || [],
                    },
                });
            } catch (err) {
                reject(err);
            }
        });
    });
}

/** Public: whether storefront adds GST on gift-item fixed prices. */
app.get('/api/public/catalog-pricing-settings', async (req, res) => {
    try {
        const gifting_gst_enabled = await getGiftingGstEnabled();
        res.setHeader('Cache-Control', 'public, max-age=30, s-maxage=60');
        res.json({ gifting_gst_enabled });
    } catch (error) {
        res.json({ gifting_gst_enabled: true });
    }
});

/** Admin: gift-item GST toggle. */
app.get('/api/admin/settings/catalog-pricing', isAdminStrict, async (req, res) => {
    try {
        res.json({ gifting_gst_enabled: await getGiftingGstEnabled() });
    } catch (error) {
        res.status(500).json({ error: error.message || 'Failed to load catalog pricing settings' });
    }
});

app.put('/api/admin/settings/catalog-pricing', requireJson, isAdminStrict, async (req, res) => {
    try {
        const { gifting_gst_enabled } = req.body || {};
        if (gifting_gst_enabled === undefined) {
            return res.status(400).json({ error: 'gifting_gst_enabled is required' });
        }
        const enabled = !!gifting_gst_enabled;
        await query(`
            INSERT INTO app_settings (key, value, updated_at) VALUES ($1, $2, CURRENT_TIMESTAMP)
            ON CONFLICT (key) DO UPDATE SET value = $2, updated_at = CURRENT_TIMESTAMP
        `, ['gifting_gst_enabled', enabled ? 'true' : 'false']);
        res.json({ success: true, gifting_gst_enabled: enabled });
    } catch (error) {
        res.status(500).json({ error: error.message || 'Failed to save catalog pricing settings' });
    }
});

/** Public: whether storefront shows Shop for (Women / Men / Kids) browse UI. */
app.get('/api/public/catalog-retail-settings', async (req, res) => {
    try {
        const retail_browse_by_metal = await getCatalogRetailBrowseByMetal();
        const retail_browse_enabled = CATALOG_RETAIL_BROWSE_METAL_KEYS.some(
            (m) => retail_browse_by_metal[m],
        );
        res.setHeader('Cache-Control', 'public, max-age=30, s-maxage=60');
        res.json({ retail_browse_enabled, retail_browse_by_metal });
    } catch (error) {
        res.json({
            retail_browse_enabled: false,
            retail_browse_by_metal: { gold: false, silver: false, diamond: false },
        });
    }
});

/** Admin: retail browse toggle + tag vocabulary (matches catalog-retail-tags.ts). */
app.get('/api/admin/settings/catalog-retail', isAdminStrict, async (req, res) => {
    try {
        const retail_browse_by_metal = await getCatalogRetailBrowseByMetal();
        res.json({
            retail_browse_enabled: CATALOG_RETAIL_BROWSE_METAL_KEYS.some(
                (m) => retail_browse_by_metal[m],
            ),
            retail_browse_by_metal,
            audience_values: Array.from(CATALOG_AUDIENCE_VALUES),
            product_type_values: Array.from(CATALOG_PRODUCT_TYPE_VALUES),
        });
    } catch (error) {
        res.status(500).json({ error: error.message || 'Failed to load catalog retail settings' });
    }
});

app.put('/api/admin/settings/catalog-retail', requireJson, isAdminStrict, async (req, res) => {
    try {
        const { retail_browse_enabled, metal, retail_browse_by_metal } = req.body || {};
        if (retail_browse_by_metal && typeof retail_browse_by_metal === 'object') {
            for (const m of CATALOG_RETAIL_BROWSE_METAL_KEYS) {
                if (retail_browse_by_metal[m] === undefined) continue;
                const enabled = !!retail_browse_by_metal[m];
                await query(`
                    INSERT INTO app_settings (key, value, updated_at) VALUES ($1, $2, CURRENT_TIMESTAMP)
                    ON CONFLICT (key) DO UPDATE SET value = $2, updated_at = CURRENT_TIMESTAMP
                `, [`catalog_retail_browse_${m}`, enabled ? 'true' : 'false']);
            }
        } else if (
            metal &&
            CATALOG_RETAIL_BROWSE_METAL_KEYS.includes(String(metal).toLowerCase()) &&
            retail_browse_enabled !== undefined
        ) {
            const m = String(metal).toLowerCase();
            const enabled = !!retail_browse_enabled;
            await query(`
                INSERT INTO app_settings (key, value, updated_at) VALUES ($1, $2, CURRENT_TIMESTAMP)
                ON CONFLICT (key) DO UPDATE SET value = $2, updated_at = CURRENT_TIMESTAMP
            `, [`catalog_retail_browse_${m}`, enabled ? 'true' : 'false']);
        } else if (retail_browse_enabled !== undefined) {
            const enabled = !!retail_browse_enabled;
            for (const m of CATALOG_RETAIL_BROWSE_METAL_KEYS) {
                await query(`
                    INSERT INTO app_settings (key, value, updated_at) VALUES ($1, $2, CURRENT_TIMESTAMP)
                    ON CONFLICT (key) DO UPDATE SET value = $2, updated_at = CURRENT_TIMESTAMP
                `, [`catalog_retail_browse_${m}`, enabled ? 'true' : 'false']);
            }
            await query(`
                INSERT INTO app_settings (key, value, updated_at) VALUES ($1, $2, CURRENT_TIMESTAMP)
                ON CONFLICT (key) DO UPDATE SET value = $2, updated_at = CURRENT_TIMESTAMP
            `, ['catalog_retail_browse_enabled', enabled ? 'true' : 'false']);
        }
        const updated = await getCatalogRetailBrowseByMetal();
        res.json({
            success: true,
            retail_browse_enabled: CATALOG_RETAIL_BROWSE_METAL_KEYS.some((m) => updated[m]),
            retail_browse_by_metal: updated,
        });
    } catch (error) {
        res.status(500).json({ error: error.message || 'Failed to save catalog retail settings' });
    }
});

/** Public: reseller storefront branding by custom domain host (Next.js middleware passes Host-derived domain). */
app.get('/api/admin/settings/kc-theme', isAdminStrict, async (req, res) => {
    try {
        const kc_theme_id = await getAppKcThemeId();
        const kc_reseller_theme_id = await getResellerDefaultKcThemeId();
        res.json({
            ...getThemeCatalog(),
            kc_theme_id,
            kc_reseller_theme_id,
        });
    } catch (error) {
        res.status(500).json({ error: error.message || 'Failed to load theme settings' });
    }
});

app.put('/api/admin/settings/kc-theme', requireJson, isAdminStrict, async (req, res) => {
    try {
        const { kc_theme_id, kc_reseller_theme_id } = req.body || {};
        const upsert = async (key, val) => {
            await query(`
                INSERT INTO app_settings (key, value, updated_at) VALUES ($1, $2, CURRENT_TIMESTAMP)
                ON CONFLICT (key) DO UPDATE SET value = $2, updated_at = CURRENT_TIMESTAMP
            `, [key, String(val)]);
        };
        if (kc_theme_id !== undefined) {
            await upsert('kc_theme_id', normalizeKcThemeId(kc_theme_id, await getAppKcThemeId()));
        }
        if (kc_reseller_theme_id !== undefined) {
            await upsert('kc_reseller_theme_id', normalizeKcThemeId(kc_reseller_theme_id, await getResellerDefaultKcThemeId()));
        }
        res.json({
            success: true,
            kc_theme_id: await getAppKcThemeId(),
            kc_reseller_theme_id: await getResellerDefaultKcThemeId(),
        });
    } catch (error) {
        res.status(500).json({ error: error.message || 'Failed to save theme settings' });
    }
});

/** Public: whether a Host is allowed to serve the storefront (registered reseller custom domain or platform). */
app.get('/api/public/storefront-host-allowed', async (req, res) => {
    try {
        const raw = String(req.query.domain || req.query.host || '').trim().toLowerCase();
        const domain = normalizeStorefrontHostname(
            raw.replace(/^https?:\/\//, '').split(':')[0].split('/')[0],
        );
        if (!domain) return res.json({ allowed: false });
        const allowed = await storefrontProtect.isStorefrontHostAllowedPublic(domain);
        res.setHeader('Cache-Control', 'public, max-age=120');
        res.json({ allowed: !!allowed, domain });
    } catch (error) {
        console.error('storefront-host-allowed:', error);
        res.status(500).json({ allowed: false, error: error.message });
    }
});

/** Public: reseller storefront branding by custom domain host (Next.js middleware passes Host-derived domain). */
app.get('/api/public/reseller-branding', async (req, res) => {
    try {
        const raw = String(req.query.domain || req.query.host || '').trim().toLowerCase();
        const domain = normalizeStorefrontHostname(
            raw.replace(/^https?:\/\//, '').split(':')[0].split('/')[0],
        );
        if (!domain) {
            return res.status(400).json({ error: 'domain query parameter required' });
        }
        const rows = await query(
            `SELECT id, business_name, logo_url, mobile_number, kc_theme_id, allowed_category_ids,
                    COALESCE(allowed_category_metals, '{}'::jsonb) AS allowed_category_metals,
                    COALESCE(reseller_invest_enabled, false) AS reseller_invest_enabled,
                    COALESCE(reseller_show_mrp_behind_box, false) AS reseller_show_mrp_behind_box,
                    COALESCE(reseller_hide_prices, false) AS reseller_hide_prices,
                    COALESCE(reseller_show_live_stock, false) AS reseller_show_live_stock,
                    COALESCE(reseller_storefront_website_enabled, false) AS reseller_storefront_website_enabled,
                    COALESCE(reseller_slab_settings, '{}'::jsonb) AS reseller_slab_settings
             FROM users
             WHERE customer_tier = 'RESELLER'
             AND NULLIF(TRIM(custom_domain), '') IS NOT NULL
             AND LOWER(TRIM(REGEXP_REPLACE(REGEXP_REPLACE(REGEXP_REPLACE(TRIM(custom_domain), '^https?://', '', 'i'), '/.*$', ''), '^www\.', '', 'i'))) = $1
             LIMIT 1`,
            [domain],
        );
        if (!rows.length) {
            return res.json({
                business_name: null,
                logo_url: null,
                contact_phone: null,
                kc_theme_id: null,
                allowed_category_ids: null,
                allowed_category_metals: null,
                reseller_invest_enabled: false,
                website_subscription: compactPublic(openPayload('website')),
            });
        }
        const rawDigits = String(rows[0].mobile_number || '').replace(/\D/g, '');
        const contact_phone =
            rawDigits.length >= 10 ? rawDigits.slice(-10) : rawDigits.length > 0 ? rawDigits : null;
        const resellerDef = await getResellerDefaultKcThemeId();
        const kc_theme_id = normalizeKcThemeId(rows[0].kc_theme_id, resellerDef);
        const rawCatIds = rows[0].allowed_category_ids;
        let allowed_category_ids = Array.isArray(rawCatIds)
            ? rawCatIds.map((n) => parseInt(String(n), 10)).filter((n) => Number.isFinite(n) && n > 0)
            : null;
        let allowed_category_metals = parseAllowedCategoryMetals(rows[0].allowed_category_metals);
        if (allowed_category_ids?.length) {
            const expanded = await resolveResellerStorefrontCatalogScope(
                query,
                rows[0].id,
                allowed_category_ids,
                allowed_category_metals,
            );
            allowed_category_ids = expanded.ids;
            allowed_category_metals = expanded.metals;
            await maybeHealResellerAllowedCategoryScope(query, rows[0].id, expanded);
            scheduleReplaySkippedKumuduEvents(
                {
                    query,
                    pool,
                    getPublicApiBaseUrl,
                    lookUpSecondaryDisk,
                    resolveSecondaryUrlFromPayload,
                    uploadsWebProductsDir,
                },
                rows[0].id,
            );
        }
        const slabSettings = parseResellerSlabSettingsServer(rows[0].reseller_slab_settings);
        const storefrontMarginPct = Math.max(
            0,
            Math.min(1000, Number(slabSettings?.slab_r?.margin_pct) || 0),
        );
        let websiteSubscription = compactPublic(openPayload('website'));
        try {
            const subs = await loadResellerSubscriptions(query, rows[0].id);
            websiteSubscription = compactPublic(subs.website);
        } catch (e) {
            console.warn('reseller-branding subscription:', e.message);
        }
        let sharedCatalogOtpEnabled = false;
        try {
            await ensureResellerSmsColumns(pool);
            const otpMeta = await getSharedCatalogOtpForCreator(
                query,
                rows[0].id,
                getSharedCatalogOtpEnabled,
            );
            sharedCatalogOtpEnabled = !!otpMeta.otpEnabled;
        } catch (otpErr) {
            console.warn('reseller-branding otp:', otpErr.message);
        }
        res.json({
            business_name: rows[0].business_name || null,
            logo_url: rows[0].logo_url || null,
            contact_phone,
            kc_theme_id,
            allowed_category_ids: allowed_category_ids?.length ? allowed_category_ids : null,
            allowed_category_metals: Object.keys(allowed_category_metals).length
                ? allowed_category_metals
                : null,
            reseller_invest_enabled: !!rows[0].reseller_invest_enabled,
            storefront_margin_pct: storefrontMarginPct,
            show_mrp_behind_box: !!rows[0].reseller_show_mrp_behind_box,
            reseller_hide_prices: !!rows[0].reseller_hide_prices,
            reseller_show_live_stock: !!rows[0].reseller_show_live_stock,
            storefront_website_enabled: !!rows[0].reseller_storefront_website_enabled,
            website_subscription: websiteSubscription,
            shared_catalog_otp_enabled: sharedCatalogOtpEnabled,
        });
    } catch (error) {
        console.error('reseller-branding:', error);
        res.status(500).json({ error: error.message });
    }
});

/** Public: whether Invest (SIP) is enabled for a storefront host (vanity domain). */
app.get('/api/public/storefront-invest', async (req, res) => {
    try {
        const allowed = await isStorefrontInvestAllowed(req);
        res.json({ invest_enabled: allowed });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ==========================================
// RESELLER INVITE — public validate + apply; reseller panel; admin queue
// ==========================================

app.get('/api/public/reseller-invite/validate', async (req, res) => {
    try {
        const code = normalizeResellerInviteCode(req.query.code || req.query.reseller_invite_code);
        if (!code) {
            return res.json({ valid: false, error: 'Invite code is required' });
        }
        const referrer = await findActiveResellerByInviteCode(code);
        if (!referrer) {
            return res.json({ valid: false, error: 'Invalid or inactive invite code' });
        }
        res.setHeader('Cache-Control', 'public, max-age=60');
        res.json({
            valid: true,
            reseller_invite_code: code,
            referrer: {
                business_name: referrer.business_name || null,
                name: referrer.name || null,
            },
        });
    } catch (error) {
        console.error('reseller-invite validate:', error);
        res.status(500).json({ valid: false, error: error.message });
    }
});

app.post('/api/public/reseller-applications', globalLimiter, requireJson, async (req, res) => {
    try {
        const body = req.body || {};
        const code = normalizeResellerInviteCode(body.reseller_invite_code || body.code);
        const contactName = String(body.contact_name || body.name || '').trim().slice(0, 255);
        const businessName = String(body.business_name || '').trim().slice(0, 255);
        const emailRaw = String(body.email || '').trim().toLowerCase().slice(0, 255);
        const mobileDigits = String(body.mobile_number || body.mobile || '')
            .replace(/\D/g, '')
            .slice(-10);
        const cityState = String(body.city_state || body.city || '').trim().slice(0, 255) || null;
        const desiredDomainRaw = String(body.desired_custom_domain || body.custom_domain || '').trim();
        const desiredDomain = desiredDomainRaw
            ? desiredDomainRaw
                  .replace(/^https?:\/\//i, '')
                  .split('/')[0]
                  .split(':')[0]
                  .toLowerCase()
                  .slice(0, 255)
            : null;
        const notes = String(body.notes || '').trim().slice(0, 2000) || null;

        if (!code) return res.status(400).json({ error: 'Reseller invite code is required' });
        if (!contactName) return res.status(400).json({ error: 'Your name is required' });
        if (!businessName) return res.status(400).json({ error: 'Business name is required' });
        if (!emailRaw || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailRaw)) {
            return res.status(400).json({ error: 'Valid email is required' });
        }
        if (mobileDigits.length !== 10) {
            return res.status(400).json({ error: 'Enter a valid 10-digit mobile number' });
        }

        const referrer = await findActiveResellerByInviteCode(code);
        if (!referrer) {
            return res.status(404).json({ error: 'Invalid or inactive invite code' });
        }

        const mobileOwner = await findUserByStoredMobile(mobileDigits);
        const existingUsers = await query('SELECT * FROM users WHERE LOWER(TRIM(email)) = $1 LIMIT 1', [emailRaw]);
        let userId;

        if (existingUsers.length > 0) {
            const u = existingUsers[0];
            const tierUp = String(u.customer_tier || '').toUpperCase();
            if (tierUp === 'RESELLER' || tierUp === 'ADMIN') {
                return res.status(409).json({ error: 'This email is already a reseller account' });
            }
            userId = u.id;
            if (mobileOwner && mobileOwner.id !== userId) {
                return res.status(409).json({
                    error: 'This mobile number is already registered with another account. Sign in with that number or use a different mobile.',
                });
            }
            const currentMobile = normalizeStoredMobile(u.mobile_number);
            if (!currentMobile || currentMobile === mobileDigits) {
                await query(
                    `UPDATE users SET
                        name = COALESCE(NULLIF($1, ''), name),
                        mobile_number = COALESCE(mobile_number, $2),
                        business_name = $3,
                        referred_by_user_id = $4,
                        updated_at = CURRENT_TIMESTAMP
                     WHERE id = $5`,
                    [contactName, mobileDigits, businessName, referrer.id, userId],
                );
            } else {
                await query(
                    `UPDATE users SET
                        name = COALESCE(NULLIF($1, ''), name),
                        business_name = $2,
                        referred_by_user_id = $3,
                        updated_at = CURRENT_TIMESTAMP
                     WHERE id = $4`,
                    [contactName, businessName, referrer.id, userId],
                );
            }
        } else if (mobileOwner) {
            const tierUp = String(mobileOwner.customer_tier || '').toUpperCase();
            if (tierUp === 'RESELLER' || tierUp === 'ADMIN') {
                return res.status(409).json({ error: 'This mobile number is already a reseller account' });
            }
            userId = mobileOwner.id;
            const ownerEmail = String(mobileOwner.email || '').trim().toLowerCase();
            if (ownerEmail && ownerEmail !== emailRaw) {
                return res.status(409).json({
                    error: 'This mobile is linked to another email. Sign in with that account or use a different mobile.',
                });
            }
            await query(
                `UPDATE users SET
                    email = COALESCE(NULLIF(email, ''), $1),
                    name = COALESCE(NULLIF($2, ''), name),
                    business_name = $3,
                    referred_by_user_id = $4,
                    updated_at = CURRENT_TIMESTAMP
                 WHERE id = $5`,
                [emailRaw, contactName, businessName, referrer.id, userId],
            );
        } else {
            const inserted = await query(
                `INSERT INTO users (email, name, mobile_number, business_name, role, account_status, customer_tier, referred_by_user_id, created_at, updated_at)
                 VALUES ($1, $2, $3, $4, 'customer', 'active', 'B2C_CUSTOMER', $5, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                 RETURNING id`,
                [emailRaw, contactName, mobileDigits, businessName, referrer.id],
            );
            userId = inserted[0].id;
        }

        const pendingApps = await query(
            `SELECT id FROM reseller_applications
             WHERE user_id = $1 AND application_status = 'pending'
             LIMIT 1`,
            [userId],
        );
        if (pendingApps.length > 0) {
            return res.status(409).json({
                error: 'You already have a pending reseller application. We will contact you soon.',
                application_id: pendingApps[0].id,
            });
        }

        const appRows = await query(
            `INSERT INTO reseller_applications (
                user_id, reseller_invite_code, referred_by_user_id,
                contact_name, business_name, email, mobile_number,
                city_state, desired_custom_domain, notes,
                application_status, created_at, updated_at
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'pending', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
             RETURNING *`,
            [
                userId,
                code,
                referrer.id,
                contactName,
                businessName,
                emailRaw,
                mobileDigits,
                cityState,
                desiredDomain,
                notes,
            ],
        );

        res.status(201).json({
            success: true,
            application: appRows[0],
            message: 'Application received. Sign in with this email to track status. Our team will contact you for domain setup.',
        });
    } catch (error) {
        console.error('reseller-applications submit:', error);
        const msg = String(error.message || error.detail || '');
        const pgCode = error.code;
        if (pgCode === '23505' || msg.includes('users_mobile_number_key')) {
            return res.status(409).json({
                error: 'This mobile number is already registered. Sign in with that number or use a different mobile.',
            });
        }
        if (pgCode === '23505' || msg.includes('users_email') || msg.includes('email')) {
            return res.status(409).json({
                error: 'This email is already registered. Sign in with Google using this email.',
            });
        }
        res.status(500).json({
            error: 'Could not submit application. Please try again or contact KC Jewellers support.',
        });
    }
});

app.get('/api/reseller/invite', async (req, res) => {
    try {
        if (!req.isAuthenticated()) {
            return res.status(401).json({ error: 'Not authenticated' });
        }
        const tier = String(req.user.customer_tier || '').toUpperCase();
        if (tier !== 'RESELLER') {
            return res.status(403).json({ error: 'RESELLER tier required' });
        }
        const userId = req.user.id;
        const userRows = await query(
            'SELECT reseller_invite_code, business_name FROM users WHERE id = $1',
            [userId],
        );
        const inviteCode = userRows[0]?.reseller_invite_code
            ? normalizeResellerInviteCode(userRows[0].reseller_invite_code)
            : null;

        const countRows = await query(
            `SELECT application_status, COUNT(*)::int AS n
             FROM reseller_applications
             WHERE referred_by_user_id = $1
             GROUP BY application_status`,
            [userId],
        );
        const referral_counts = { pending: 0, approved: 0, rejected: 0, total: 0 };
        for (const r of countRows) {
            const st = String(r.application_status || '').toLowerCase();
            const n = Number(r.n || 0);
            if (st === 'pending') referral_counts.pending = n;
            else if (st === 'approved') referral_counts.approved = n;
            else if (st === 'rejected') referral_counts.rejected = n;
            referral_counts.total += n;
        }

        const referralRows = await query(
            `SELECT id, contact_name, business_name, email, mobile_number, application_status, created_at
             FROM reseller_applications
             WHERE referred_by_user_id = $1
             ORDER BY created_at DESC
             LIMIT 50`,
            [userId],
        );

        const clientBase = (process.env.NEXT_PUBLIC_CLIENT_URL || process.env.CLIENT_URL || '').replace(/\/$/, '');
        const sharePath = inviteCode ? `/join-reseller?code=${encodeURIComponent(inviteCode)}` : '/join-reseller';
        const shareUrl = clientBase ? `${clientBase}${sharePath}` : sharePath;

        res.json({
            reseller_invite_code: inviteCode,
            share_path: sharePath,
            share_url: shareUrl,
            referral_counts,
            referrals: referralRows,
        });
    } catch (error) {
        console.error('reseller invite panel:', error);
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/reseller/application', async (req, res) => {
    try {
        if (!req.isAuthenticated()) {
            return res.status(401).json({ error: 'Not authenticated' });
        }
        const rows = await query(
            `SELECT ra.*,
                    ref.business_name AS referrer_business_name,
                    ref.name AS referrer_name
             FROM reseller_applications ra
             LEFT JOIN users ref ON ref.id = ra.referred_by_user_id
             WHERE ra.user_id = $1
             ORDER BY ra.created_at DESC
             LIMIT 1`,
            [req.user.id],
        );
        if (!rows.length) {
            return res.json({ application: null });
        }
        res.json({ application: rows[0] });
    } catch (error) {
        console.error('reseller application status:', error);
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/admin/reseller-applications', isAdminStrict, async (req, res) => {
    try {
        const statusFilter = String(req.query.application_status || req.query.status || '').trim().toLowerCase();
        const params = [];
        let where = '1=1';
        if (statusFilter && ['pending', 'approved', 'rejected'].includes(statusFilter)) {
            params.push(statusFilter);
            where += ` AND ra.application_status = $${params.length}`;
        }
        const rows = await query(
            `SELECT ra.*,
                    ref.business_name AS referrer_business_name,
                    ref.name AS referrer_name,
                    ref.email AS referrer_email,
                    ref.reseller_invite_code AS referrer_reseller_invite_code,
                    u.customer_tier AS applicant_customer_tier,
                    u.account_status AS applicant_account_status
             FROM reseller_applications ra
             LEFT JOIN users ref ON ref.id = ra.referred_by_user_id
             LEFT JOIN users u ON u.id = ra.user_id
             WHERE ${where}
             ORDER BY
                CASE ra.application_status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END,
                ra.created_at DESC
             LIMIT 500`,
            params,
        );
        res.json(rows);
    } catch (error) {
        console.error('admin reseller-applications:', error);
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/admin/reseller-applications/:id/approve', isAdminStrict, requireJson, async (req, res) => {
    try {
        const appId = parseInt(String(req.params.id || ''), 10);
        if (!appId || Number.isNaN(appId)) {
            return res.status(400).json({ error: 'Invalid application id' });
        }
        const apps = await query('SELECT * FROM reseller_applications WHERE id = $1', [appId]);
        if (!apps.length) return res.status(404).json({ error: 'Application not found' });
        const app = apps[0];
        if (app.application_status === 'approved') {
            return res.json({ success: true, message: 'Already approved', application: app });
        }

        const reviewerId = req.user?.id || null;
        await query(
            `UPDATE users SET
                customer_tier = 'RESELLER',
                account_status = 'active',
                business_name = COALESCE(NULLIF(TRIM(business_name), ''), $1),
                mobile_number = COALESCE(NULLIF(TRIM(mobile_number), ''), $2),
                referred_by_user_id = COALESCE(referred_by_user_id, $3),
                updated_at = CURRENT_TIMESTAMP
             WHERE id = $4`,
            [app.business_name, app.mobile_number, app.referred_by_user_id, app.user_id],
        );

        const updatedApps = await query(
            `UPDATE reseller_applications SET
                application_status = 'approved',
                reviewed_at = CURRENT_TIMESTAMP,
                reviewed_by_user_id = $1,
                updated_at = CURRENT_TIMESTAMP
             WHERE id = $2
             RETURNING *`,
            [reviewerId, appId],
        );

        res.json({
            success: true,
            application: updatedApps[0],
            message: 'Approved — set custom domain & categories in Edit reseller.',
        });
    } catch (error) {
        console.error('approve reseller application:', error);
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/admin/reseller-applications/:id/reject', isAdminStrict, requireJson, async (req, res) => {
    try {
        const appId = parseInt(String(req.params.id || ''), 10);
        if (!appId || Number.isNaN(appId)) {
            return res.status(400).json({ error: 'Invalid application id' });
        }
        const reviewerId = req.user?.id || null;
        const updatedApps = await query(
            `UPDATE reseller_applications SET
                application_status = 'rejected',
                reviewed_at = CURRENT_TIMESTAMP,
                reviewed_by_user_id = $1,
                updated_at = CURRENT_TIMESTAMP
             WHERE id = $2 AND application_status = 'pending'
             RETURNING *`,
            [reviewerId, appId],
        );
        if (!updatedApps.length) {
            return res.status(404).json({ error: 'Pending application not found' });
        }
        res.json({ success: true, application: updatedApps[0] });
    } catch (error) {
        console.error('reject reseller application:', error);
        res.status(500).json({ error: error.message });
    }
});

registerResellerProductRoutes(app, {
    query,
    pool,
    getPublicApiBaseUrl,
    lookUpSecondaryDisk,
    resolveSecondaryUrlFromPayload,
    indexSyncedWebProductSecondaryUploads,
    isAdminStrict,
    uploadsWebProductsDir,
    SYNC_RECEIVE_UPLOAD,
});

registerResellerRatesRoutes(app, { checkAuth, liveRateService, io });
const {
    registerResellerStorefrontRoutes,
    ensureCmsSchema,
} = require('./services/resellerStorefrontCms');
const { ensureStorefrontTenantSchema } = require('./services/storefrontTenantAuth');
registerResellerStorefrontRoutes(app, { requireSharedCatalogCreator, getPublicApiBaseUrl, globalLimiter, requireJson });
ensureCmsSchema().catch((e) => console.warn('storefront cms schema:', e.message));
ensureStorefrontTenantSchema().catch((e) => console.warn('storefront tenant schema:', e.message));
registerResellerLoginEmailRoutes(app, { isAdminStrict, requireJson });
registerResellerMcSlabRoutes(app, { query, requireSharedCatalogCreator, requireJson });
ensureMcSlabColumns(pool).catch((e) => console.warn('mc slab columns:', e.message));
const {
    registerResellerOwnPriceRoutes,
    applyOwnPricesToProducts,
    applyOwnPricesForRequest,
    ensureOwnPricesSchema,
} = require('./services/resellerOwnPrices');
registerResellerOwnPriceRoutes(app, { query, pool, requireSharedCatalogCreator, requireJson });
ensureOwnPricesSchema(pool).catch((e) => console.warn('own prices schema:', e.message));
registerResellerErpRoutes(app, { query, pool, checkAuth, requireJson, getPublicApiBaseUrl });
ensureResellerErpSchema(pool).catch((e) => console.warn('reseller erp schema:', e.message));
ensureResellerSubscriptionColumns(pool).catch((e) => console.warn('reseller subscription columns:', e.message));
registerResellerDigiRoutes(app, {
    query,
    pool,
    checkAuth,
    requireJson,
    globalLimiter,
    authLimiter,
    requireSharedCatalogCreator,
    createAndSendOtp,
    getSharedCatalogOtpEnabled,
    parseInternationalMobileInput,
});
ensureDigiSchema(pool).catch((e) => console.warn('reseller digi schema:', e.message));
registerResellerEnhancedPictureRoutes(app, {
    query,
    pool,
    checkAuth,
    isAdminStrict,
    requireJson,
    getPublicApiBaseUrl,
    uploadsWebProductsDir,
});
ensureEnhancedPicturesSchema(pool).catch((e) =>
    console.warn('reseller enhanced pictures schema:', e.message),
);
registerResellerImageSearchRoutes(app, {
    query,
    pool,
    checkAuth,
    uploadsRoot: path.join(__dirname, 'uploads'),
});
registerResellerKumuduLinkRoutes(app, {
    query,
    pool,
    checkAuth,
    requireJson,
    getPublicApiBaseUrl,
    lookUpSecondaryDisk,
    resolveSecondaryUrlFromPayload,
    uploadsWebProductsDir,
});
ensureKumuduSchema(pool).catch((e) => console.warn('kumudu stock link schema:', e.message));
registerResellerPricelistRoutes(app, {
    query,
    pool,
    checkAuth,
    requireJson,
    getPublicApiBaseUrl,
    uploadsWebProductsDir,
    uploadsPricelistDir: path.join(__dirname, 'public', 'uploads', 'pricelist'),
});
ensurePricelistSchema(pool).catch((e) => console.warn('reseller pricelist schema:', e.message));

// ==========================================
// B2B WHOLESALE — client ledger (Khata) & admin ledger lines
// ==========================================

app.get('/api/b2b/ledger', checkAuth, requireB2BWholesale, async (req, res) => {
    try {
        const userId = req.user.id;
        const rows = await query(
            `SELECT id, txn_category, amount_rupees, fine_metal_grams, metal_type, description, reference, created_at
             FROM b2b_client_ledger_entries WHERE user_id = $1 ORDER BY created_at DESC LIMIT 500`,
            [userId],
        );
        const sum = await query(
            `SELECT COALESCE(SUM(amount_rupees),0) AS rupee_balance,
                    COALESCE(SUM(fine_metal_grams),0) AS fine_metal_balance
             FROM b2b_client_ledger_entries WHERE user_id = $1`,
            [userId],
        );
        res.json({
            rupee_balance: Number(sum[0]?.rupee_balance || 0),
            fine_metal_balance_grams: Number(sum[0]?.fine_metal_balance || 0),
            transactions: rows,
        });
    } catch (error) {
        console.error('B2B ledger GET:', error);
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/admin/b2b/ledger-entries', isAdminStrict, requireJson, async (req, res) => {
    try {
        const {
            user_id,
            txn_category,
            amount_rupees,
            fine_metal_grams,
            metal_type,
            description,
            reference,
        } = req.body || {};
        const uid = parseInt(String(user_id), 10);
        if (!uid || Number.isNaN(uid)) {
            return res.status(400).json({ error: 'user_id required' });
        }
        const cat = String(txn_category || '').toUpperCase();
        const validCat = ['PURCHASE', 'CASH_PAYMENT', 'METAL_DEPOSIT'];
        if (!validCat.includes(cat)) {
            return res.status(400).json({ error: 'txn_category must be PURCHASE, CASH_PAYMENT, or METAL_DEPOSIT' });
        }
        const urows = await query('SELECT id, customer_tier FROM users WHERE id = $1', [uid]);
        if (urows.length === 0) return res.status(404).json({ error: 'User not found' });
        const tier = String(urows[0].customer_tier || '').toUpperCase();
        if (tier === CUSTOMER_TIER.RESELLER) {
            return res.status(400).json({
                error: 'Khata ledger is not used for RESELLER accounts. Use B2B_WHOLESALE for wholesale + ledger.',
                code: 'LEDGER_NOT_FOR_RESELLER',
            });
        }
        const ar = Number(amount_rupees);
        const fg = Number(fine_metal_grams);
        if (Number.isNaN(ar) || Number.isNaN(fg)) {
            return res.status(400).json({ error: 'amount_rupees and fine_metal_grams must be numbers' });
        }
        const mt = String(metal_type || 'gold').toLowerCase().slice(0, 32) || 'gold';
        const result = await query(
            `INSERT INTO b2b_client_ledger_entries
             (user_id, txn_category, amount_rupees, fine_metal_grams, metal_type, description, reference)
             VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
            [uid, cat, ar, fg, mt, description || '', reference || ''],
        );
        res.json({ success: true, entry: result[0] });
    } catch (error) {
        console.error('admin b2b ledger-entries:', error);
        res.status(500).json({ error: error.message });
    }
});

// Complete Profile (Update user details after first login)
app.post('/api/users/complete-profile', async (req, res) => {
    if (!req.isAuthenticated()) {
        return res.status(401).json({ error: 'Not authenticated' });
    }

    const { phone, dob, companyName } = req.body;

    try {
        await pool.query(
            'UPDATE users SET phone_number = $1, dob = $2, company_name = $3, account_status = $4 WHERE id = $5',
            [phone, dob, companyName, 'pending', req.user.id]
        );
        
        req.user.phone_number = phone;
        req.user.dob = dob;
        req.user.company_name = companyName;
        req.user.account_status = 'pending';

        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ==========================================
// OTP AUTHENTICATION
// ==========================================
const { sendSMS, sendSMSDetailed } = require('./services/smsService');
const { getSmsConfig, publicSmsSettings, upsertSmsSettings, parseSmsSettingBool, mergeO3SmsConfigFromBody } = require('./services/smsConfig');
const {
    ensureResellerSmsColumns,
    getResellerSmsConfigForSend,
    getSharedCatalogOtpForCreator,
    upsertResellerSmsSettings,
    publicResellerSmsSettings,
    loadResellerSmsRow,
    resellerRowToSmsConfig,
} = require('./services/resellerSmsConfig');

app.post('/api/auth/send-otp', authLimiter, requireJson, async (req, res) => {
    try {
        const mobile_number = String(req.body.mobile_number || '').replace(/\D/g, '').slice(-10);
        if (mobile_number.length !== 10) {
            return res.status(400).json({ error: 'Valid 10-digit mobile number required' });
        }
        const smsConfig = await getSmsConfig(query);
        const result = await createAndSendOtp(mobile_number, smsConfig);
        res.json(result);
    } catch (error) {
        console.error('Send OTP error:', error.message || error);
        const userMessage = error.message || 'Failed to send OTP';
        res.status(500).json({ error: userMessage });
    }
});

app.post('/api/auth/verify-otp', authLimiter, requireJson, async (req, res) => {
    try {
        const mobile_number = String(req.body.mobile_number || '').replace(/\D/g, '').slice(-10);
        const otp_code = String(req.body.otp_code || '').trim();
        if (mobile_number.length !== 10 || otp_code.length < 4) {
            return res.status(400).json({ error: 'Valid mobile number and OTP required' });
        }
        const rows = await query(
            'SELECT id, otp_code, expires_at FROM otps WHERE mobile_number = $1 ORDER BY created_at DESC LIMIT 1',
            [mobile_number]
        );
        if (rows.length === 0) {
            return res.status(400).json({ error: 'Invalid or expired OTP' });
        }
        const otp = rows[0];
        if (otp.otp_code !== otp_code) {
            return res.status(400).json({ error: 'Invalid OTP' });
        }
        if (new Date(otp.expires_at) < new Date()) {
            return res.status(400).json({ error: 'OTP expired' });
        }
        await query('DELETE FROM otps WHERE mobile_number = $1', [mobile_number]);
        const { findOrCreateMobileUser } = require('./services/storefrontTenantAuth');
        const { user: otpUser } = await findOrCreateMobileUser(
            req,
            mobile_number,
            `Customer ${mobile_number.slice(-4)}`,
        );
        let user = otpUser;
        user = resolveUserRole(user);
        req.login(user, async (error) => {
            if (error) {
                console.error('OTP login session error:', error);
                return res.status(500).json({ error: 'Login failed' });
            }
            await logUserActivity({ user_id: user.id, action_type: 'login', user });
            const tier = String(user.customer_tier || 'B2C_CUSTOMER').toUpperCase();
            const rawCatIds = user.allowed_category_ids;
            let allowed_category_ids = null;
            if (Array.isArray(rawCatIds)) {
                allowed_category_ids = rawCatIds
                    .map((x) => parseInt(String(x), 10))
                    .filter((n) => !Number.isNaN(n));
            }
            res.json({
                success: true,
                has_wholesale_access: hasWholesaleCatalogAccess(user),
                has_b2b_portal_access: hasB2bWholesalePortalAccess(user),
                user: {
                    id: user.id,
                    email: user.email,
                    mobile_number: user.mobile_number,
                    name: user.name,
                    role: user.role,
                    customer_tier: tier,
                    wholesale_making_charge_discount_percent: Number(user.wholesale_making_charge_discount_percent ?? 0),
                    wholesale_markup_percent: Number(user.wholesale_markup_percent ?? 0),
                    business_name: user.business_name ?? null,
                    custom_domain: user.custom_domain ?? null,
                    logo_url: user.logo_url ?? null,
                    allowed_category_ids,
                    reseller_hide_prices: !!user.reseller_hide_prices,
                    account_status: user.account_status,
                    allowed_tabs: user.allowed_tabs || [],
                },
            });
        });
    } catch (error) {
        console.error('Verify OTP error:', error);
        res.status(500).json({ error: error.message || 'Verification failed' });
    }
});

/** Shared catalogue: mobile-only sign-in when admin disables OTP verification. */
app.post('/api/auth/register-mobile', authLimiter, requireJson, async (req, res) => {
    try {
        const otpEnabled = await getSharedCatalogOtpEnabled();
        const countryCode = req.body.country_code ?? req.body.countryCode ?? null;
        const rawMobile = String(req.body.mobile_number || req.body.mobile || '').trim();
        let stored;
        if (countryCode != null && String(countryCode).trim()) {
            const parsed = parseInternationalMobileInput(countryCode, rawMobile);
            if (!parsed.ok) {
                return res.status(400).json({ error: parsed.error });
            }
            stored = parsed.stored;
        } else {
            stored = normalizeStoredMobile(rawMobile);
        }
        if (stored.length < 8) {
            return res.status(400).json({ error: 'Valid mobile number required' });
        }
        if (otpEnabled && isIndianMobileDigits(stored)) {
            return res.status(403).json({
                error: 'OTP verification is required for Indian numbers. Use Send OTP to continue.',
            });
        }
        const payload = await loginCustomerByMobile(req, res, stored);
        res.json(payload);
    } catch (error) {
        console.error('Register mobile error:', error.message || error);
        res.status(500).json({ error: error.message || 'Could not save mobile number' });
    }
});

// ==========================================
// ANALYTICS: First-party activity tracking
// ==========================================
const ALLOWED_ACTION_TYPES = ['login', 'view_product', 'add_to_cart'];

function activityActorFromUser(user) {
    if (!user || typeof user !== 'object') return {};
    const loginEmail = String(user.loginEmail || user.email || '')
        .toLowerCase()
        .trim();
    const loginName = String(user.loginName || user.name || '').trim();
    const out = {};
    if (loginEmail) out.login_email = loginEmail.slice(0, 255);
    if (loginName) out.login_name = loginName.slice(0, 255);
    return out;
}

function mergeActivityMetadata(user, metadata) {
    const base =
        metadata && typeof metadata === 'object' && !Array.isArray(metadata)
            ? { ...metadata }
            : {};
    const actor = activityActorFromUser(user);
    if (actor.login_email && !base.login_email) base.login_email = actor.login_email;
    if (actor.login_name && !base.login_name) base.login_name = actor.login_name;
    return base;
}

async function logUserActivity(payload) {
    const { user_id, session_id, action_type, target_id, metadata, user } = payload || {};
    if (!action_type || !ALLOWED_ACTION_TYPES.includes(String(action_type))) return;
    const meta = mergeActivityMetadata(user, metadata);
    try {
        await query(
            `INSERT INTO user_activity_logs (user_id, session_id, action_type, target_id, metadata, created_at)
             VALUES ($1, $2, $3, $4, $5, CURRENT_TIMESTAMP)`,
            [
                user_id ? parseInt(user_id, 10) : null,
                session_id ? String(session_id).slice(0, 255) : null,
                String(action_type).slice(0, 50),
                target_id ? String(target_id).slice(0, 255) : null,
                JSON.stringify(meta),
            ]
        );
    } catch (e) { console.warn('logUserActivity:', e?.message); }
}

app.post('/api/analytics/track', globalLimiter, requireJson, async (req, res) => {
    try {
        const { user_id, session_id, action_type, target_id, metadata } = req.body || {};
        if (!action_type || !ALLOWED_ACTION_TYPES.includes(String(action_type))) {
            return res.status(400).json({ error: 'Invalid action_type. Use: login, view_product, add_to_cart' });
        }
        const uid = req.isAuthenticated() && req.user?.id ? req.user.id : (user_id ? parseInt(user_id, 10) : null);
        const sid = session_id ? String(session_id).slice(0, 255) : null;
        const meta = mergeActivityMetadata(req.isAuthenticated() ? req.user : null, metadata);
        await query(
            `INSERT INTO user_activity_logs (user_id, session_id, action_type, target_id, metadata, created_at)
             VALUES ($1, $2, $3, $4, $5, CURRENT_TIMESTAMP)`,
            [
                uid,
                sid,
                String(action_type).slice(0, 50),
                target_id ? String(target_id).slice(0, 255) : null,
                JSON.stringify(meta),
            ]
        );
        res.json({ success: true });
    } catch (error) {
        console.warn('Analytics track error:', error?.message);
        res.status(500).json({ error: 'Failed to track' });
    }
});

// ==========================================
// SECURE LOGOUT (Fixes back button bug)
// ==========================================

app.get('/api/auth/logout', (req, res) => {
    const performLogout = () => {
        req.logout((error) => {
            if (error) { 
                console.error('Logout error:', error);
                if (req.xhr || req.headers.accept?.includes('application/json') || req.path.startsWith('/api/')) {
                    return res.status(500).json({ error: 'Logout failed', details: error.message });
                }
            }
            
            // Destroy the session completely
            req.session.destroy((sessionError) => {
                if (sessionError) { console.error('Session destroy error:', sessionError); }
                
                // Clear all cookies
                res.clearCookie('jp.sid', { 
                    path: '/',
                    ...(cookieDomain ? { domain: cookieDomain } : {}),
                    secure: true,
                    sameSite: 'none',
                    httpOnly: true
                });
                res.clearCookie('connect.sid', { path: '/' }); // Legacy fallback
                
                // Set cache control to prevent back button access
                res.set({
                    'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
                    'Pragma': 'no-cache',
                    'Expires': '0'
                });
                
                // Return JSON for API calls, redirect for browser
                if (req.xhr || req.headers.accept?.includes('application/json') || req.path.startsWith('/api/')) {
                    return res.json({ success: true, message: 'Logged out successfully' });
                }
                
                res.redirect('/');
            });
        });
    };
    
    performLogout();
});

app.post('/api/auth/logout', (req, res) => {
    req.logout((error) => {
        if (error) { 
            console.error('Logout error:', error);
            return res.status(500).json({ error: 'Logout failed' }); 
        }
        
        // Destroy the session completely
        req.session.destroy((sessionError) => {
            if (sessionError) { console.error('Session destroy error:', sessionError); }
            
            // Clear all cookies
            res.clearCookie('jp.sid', { path: '/' });
            res.clearCookie('connect.sid', { path: '/' });
            
            // Set cache control headers
            res.set({
                'Cache-Control': 'no-store, no-cache, must-revalidate',
                'Pragma': 'no-cache',
                'Expires': '0'
            });
            
            res.json({ success: true, message: 'Logged out successfully' });
        });
    });
});

// Static files — serve public/ and explicitly expose uploads under /uploads
app.use(express.static('public'));
app.use(
    '/uploads',
    express.static(path.join(__dirname, 'public', 'uploads'), {
        maxAge: process.env.NODE_ENV === 'production' ? '30d' : 0,
        etag: true,
        lastModified: true,
    }),
);

// ==========================================
// SCHEMA CHECK FUNCTION - Ensures products table has required columns
// ==========================================
async function checkAndUpdateProductsSchema() {
    try {
        console.log('🔍 Checking products table schema...');
        
        const dbPool = getPool();
        
        // Check and add 'status' column
        await dbPool.query(`
            DO $$ 
            BEGIN
                IF NOT EXISTS (
                    SELECT 1 FROM information_schema.columns 
                    WHERE table_name = 'products' AND column_name = 'status'
                ) THEN
                    ALTER TABLE products ADD COLUMN status VARCHAR(50) DEFAULT 'available';
                    UPDATE products SET status = 'available' WHERE status IS NULL;
                    UPDATE products SET status = 'sold' WHERE is_sold = true;
                    RAISE NOTICE 'Added status column';
                END IF;
            END $$;
        `);
        
        // Check and add 'sold_bill_no' column
        await dbPool.query(`
            DO $$ 
            BEGIN
                IF NOT EXISTS (
                    SELECT 1 FROM information_schema.columns 
                    WHERE table_name = 'products' AND column_name = 'sold_bill_no'
                ) THEN
                    ALTER TABLE products ADD COLUMN sold_bill_no VARCHAR(50);
                    RAISE NOTICE 'Added sold_bill_no column';
                END IF;
            END $$;
        `);
        
        // Check and add 'sold_customer_name' column
        await dbPool.query(`
            DO $$ 
            BEGIN
                IF NOT EXISTS (
                    SELECT 1 FROM information_schema.columns 
                    WHERE table_name = 'products' AND column_name = 'sold_customer_name'
                ) THEN
                    ALTER TABLE products ADD COLUMN sold_customer_name VARCHAR(255);
                    RAISE NOTICE 'Added sold_customer_name column';
                END IF;
            END $$;
        `);
        
        // Check and add 'is_deleted' column
        await dbPool.query(`
            DO $$ 
            BEGIN
                IF NOT EXISTS (
                    SELECT 1 FROM information_schema.columns 
                    WHERE table_name = 'products' AND column_name = 'is_deleted'
                ) THEN
                    ALTER TABLE products ADD COLUMN is_deleted BOOLEAN DEFAULT false;
                    UPDATE products SET is_deleted = false WHERE is_deleted IS NULL;
                    RAISE NOTICE 'Added is_deleted column';
                END IF;
            END $$;
        `);
        
        // Check and add 'is_deleted' column to quotations table
        await dbPool.query(`
            DO $$ 
            BEGIN
                IF NOT EXISTS (
                    SELECT 1 FROM information_schema.columns 
                    WHERE table_name = 'quotations' AND column_name = 'is_deleted'
                ) THEN
                    ALTER TABLE quotations ADD COLUMN is_deleted BOOLEAN DEFAULT false;
                    UPDATE quotations SET is_deleted = false WHERE is_deleted IS NULL;
                    RAISE NOTICE 'Added is_deleted column to quotations';
                END IF;
            END $$;
        `);
        
        console.log('✅ Products table schema verified and updated');
        return true;
    } catch (error) {
        console.error('❌ Schema check failed:', error.message);
        console.error('   Full error:', error);
        return false;
    }
}

// Check and create styles table if it doesn't exist
async function checkAndCreateStylesTable() {
    try {
        console.log('🔍 Checking styles table...');
        
        const dbPool = getPool();
        
        // Create styles table if it doesn't exist
        await dbPool.query(`
            CREATE TABLE IF NOT EXISTS styles (
                id SERIAL PRIMARY KEY,
                style_code VARCHAR(100) NOT NULL,
                sku_code VARCHAR(100) NOT NULL,
                item_name VARCHAR(255),
                category VARCHAR(100),
                metal_type VARCHAR(50),
                purity VARCHAR(50),
                mc_type VARCHAR(50),
                mc_value NUMERIC(10,2),
                hsn_code VARCHAR(50),
                description TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                UNIQUE(style_code, sku_code)
            )
        `);
        
        // Create indexes if they don't exist
        await dbPool.query(`
            CREATE INDEX IF NOT EXISTS idx_styles_style_code ON styles(style_code)
        `);
        
        await dbPool.query(`
            CREATE INDEX IF NOT EXISTS idx_styles_sku_code ON styles(sku_code)
        `);
        
        // Add missing columns if they don't exist (for existing tables)
        await dbPool.query(`
            DO $$ 
            BEGIN
                IF NOT EXISTS (
                    SELECT 1 FROM information_schema.columns 
                    WHERE table_name = 'styles' AND column_name = 'purity'
                ) THEN
                    ALTER TABLE styles ADD COLUMN purity VARCHAR(50);
                    RAISE NOTICE 'Added purity column';
                END IF;
            END $$;
        `);
        
        await dbPool.query(`
            DO $$ 
            BEGIN
                IF NOT EXISTS (
                    SELECT 1 FROM information_schema.columns 
                    WHERE table_name = 'styles' AND column_name = 'metal_type'
                ) THEN
                    ALTER TABLE styles ADD COLUMN metal_type VARCHAR(50);
                    RAISE NOTICE 'Added metal_type column';
                END IF;
            END $$;
        `);
        
        await dbPool.query(`
            DO $$ 
            BEGIN
                IF NOT EXISTS (
                    SELECT 1 FROM information_schema.columns 
                    WHERE table_name = 'styles' AND column_name = 'item_name'
                ) THEN
                    ALTER TABLE styles ADD COLUMN item_name VARCHAR(255);
                    RAISE NOTICE 'Added item_name column';
                END IF;
            END $$;
        `);
        
        await dbPool.query(`
            DO $$ 
            BEGIN
                IF NOT EXISTS (
                    SELECT 1 FROM information_schema.columns 
                    WHERE table_name = 'styles' AND column_name = 'mc_type'
                ) THEN
                    ALTER TABLE styles ADD COLUMN mc_type VARCHAR(50);
                    RAISE NOTICE 'Added mc_type column';
                END IF;
            END $$;
        `);
        
        await dbPool.query(`
            DO $$ 
            BEGIN
                IF NOT EXISTS (
                    SELECT 1 FROM information_schema.columns 
                    WHERE table_name = 'styles' AND column_name = 'mc_value'
                ) THEN
                    ALTER TABLE styles ADD COLUMN mc_value NUMERIC(10,2);
                    RAISE NOTICE 'Added mc_value column';
                END IF;
            END $$;
        `);
        
        console.log('✅ Styles table verified and ready');
        return true;
    } catch (error) {
        console.error('❌ Styles table check failed:', error.message);
        console.error('   Full error:', error);
        return false;
    }
}

// Check and migrate users table schema (add missing columns)
async function checkAndMigrateUsersTable() {
    try {
        console.log('🔍 Checking users table schema...');
        
        const dbPool = getPool();
        
        // Check and add 'permissions' column (JSONB)
        await dbPool.query(`
            DO $$ 
            BEGIN
                IF NOT EXISTS (
                    SELECT 1 FROM information_schema.columns 
                    WHERE table_name = 'users' AND column_name = 'permissions'
                ) THEN
                    ALTER TABLE users ADD COLUMN permissions JSONB DEFAULT '{}';
                    RAISE NOTICE 'Added permissions column';
                END IF;
            END $$;
        `);
        
        // Check and add 'allowed_tabs' column (TEXT[])
        await dbPool.query(`
            DO $$ 
            BEGIN
                IF NOT EXISTS (
                    SELECT 1 FROM information_schema.columns 
                    WHERE table_name = 'users' AND column_name = 'allowed_tabs'
                ) THEN
                    ALTER TABLE users ADD COLUMN allowed_tabs TEXT[];
                    RAISE NOTICE 'Added allowed_tabs column';
                END IF;
            END $$;
        `);
        
        // Check and add 'account_status' column (VARCHAR)
        await dbPool.query(`
            DO $$ 
            BEGIN
                IF NOT EXISTS (
                    SELECT 1 FROM information_schema.columns 
                    WHERE table_name = 'users' AND column_name = 'account_status'
                ) THEN
                    ALTER TABLE users ADD COLUMN account_status VARCHAR(50) DEFAULT 'pending';
                    UPDATE users SET account_status = 'pending' WHERE account_status IS NULL;
                    RAISE NOTICE 'Added account_status column';
                END IF;
            END $$;
        `);
        
        // Check and add 'role' column (VARCHAR)
        await dbPool.query(`
            DO $$ 
            BEGIN
                IF NOT EXISTS (
                    SELECT 1 FROM information_schema.columns 
                    WHERE table_name = 'users' AND column_name = 'role'
                ) THEN
                    ALTER TABLE users ADD COLUMN role VARCHAR(50) DEFAULT 'employee';
                    UPDATE users SET role = 'employee' WHERE role IS NULL;
                    RAISE NOTICE 'Added role column';
                END IF;
            END $$;
        `);
        
        // Check and add 'is_deleted' column (BOOLEAN) for soft deletes
        await dbPool.query(`
            DO $$ 
            BEGIN
                IF NOT EXISTS (
                    SELECT 1 FROM information_schema.columns 
                    WHERE table_name = 'users' AND column_name = 'is_deleted'
                ) THEN
                    ALTER TABLE users ADD COLUMN is_deleted BOOLEAN DEFAULT false;
                    UPDATE users SET is_deleted = false WHERE is_deleted IS NULL;
                    RAISE NOTICE 'Added is_deleted column';
                END IF;
            END $$;
        `);
        
        // Create indexes for performance (if they don't exist)
        await dbPool.query(`
            CREATE INDEX IF NOT EXISTS idx_users_permissions ON users USING gin(permissions);
        `);
        
        await dbPool.query(`
            CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);
        `);
        
        await dbPool.query(`
            CREATE INDEX IF NOT EXISTS idx_users_account_status ON users(account_status);
        `);
        
        // Update existing users with default permissions if needed
        await dbPool.query(`
            UPDATE users 
            SET permissions = COALESCE(permissions, '{}'::jsonb)
            WHERE permissions IS NULL;
        `);
        
        // Set default permissions for super admin
        await dbPool.query(`
            UPDATE users 
            SET permissions = '{"all": true, "modules": ["*"]}'::jsonb,
                allowed_tabs = COALESCE(allowed_tabs, ARRAY['all']),
                role = COALESCE(role, 'admin')
            WHERE LOWER(TRIM(email)) = ANY(ARRAY[${SUPER_ADMIN_EMAILS_SQL_ARRAY}])
            AND (permissions IS NULL OR permissions = '{}'::jsonb);
        `);
        
        console.log('✅ Users table schema verified and migrated');
        return true;
    } catch (error) {
        console.error('❌ Users table migration failed:', error.message);
        console.error('   Full error:', error);
        return false;
    }
}

/** B2B wholesale: customer_tier, discount columns, b2b_client_ledger_entries */
async function checkAndMigrateB2BWholesale() {
    try {
        const dbPool = getPool();
        await dbPool.query(`
            DO $$
            BEGIN
                IF NOT EXISTS (
                    SELECT 1 FROM information_schema.columns
                    WHERE table_name = 'users' AND column_name = 'customer_tier'
                ) THEN
                    ALTER TABLE users ADD COLUMN customer_tier VARCHAR(32) NOT NULL DEFAULT 'B2C_CUSTOMER';
                    ALTER TABLE users ADD CONSTRAINT users_customer_tier_check
                        CHECK (customer_tier IN ('ADMIN', 'B2C_CUSTOMER', 'B2B_WHOLESALE', 'RESELLER'));
                END IF;
            END $$;
        `);
        await dbPool.query(`
            DO $$
            BEGIN
                IF NOT EXISTS (
                    SELECT 1 FROM information_schema.columns
                    WHERE table_name = 'users' AND column_name = 'wholesale_making_charge_discount_percent'
                ) THEN
                    ALTER TABLE users ADD COLUMN wholesale_making_charge_discount_percent NUMERIC(8,4) NOT NULL DEFAULT 0;
                END IF;
            END $$;
        `);
        await dbPool.query(`
            DO $$
            BEGIN
                IF NOT EXISTS (
                    SELECT 1 FROM information_schema.columns
                    WHERE table_name = 'users' AND column_name = 'wholesale_markup_percent'
                ) THEN
                    ALTER TABLE users ADD COLUMN wholesale_markup_percent NUMERIC(8,4) NOT NULL DEFAULT 0;
                END IF;
            END $$;
        `);
        await dbPool.query(`
            DO $$
            BEGIN
                IF NOT EXISTS (
                    SELECT 1 FROM information_schema.columns
                    WHERE table_name = 'users' AND column_name = 'b2b_linked_customer_id'
                ) THEN
                    ALTER TABLE users ADD COLUMN b2b_linked_customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL;
                END IF;
            END $$;
        `);
        await dbPool.query(`
            CREATE TABLE IF NOT EXISTS b2b_client_ledger_entries (
                id SERIAL PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                txn_category VARCHAR(32) NOT NULL,
                amount_rupees NUMERIC(16,2) NOT NULL DEFAULT 0,
                fine_metal_grams NUMERIC(16,6) NOT NULL DEFAULT 0,
                metal_type VARCHAR(32) DEFAULT 'gold',
                description TEXT,
                reference VARCHAR(128),
                created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
                CONSTRAINT b2b_ledger_txn_category_check CHECK (
                    txn_category IN ('PURCHASE', 'CASH_PAYMENT', 'METAL_DEPOSIT')
                )
            );
        `);
        await dbPool.query(`
            CREATE INDEX IF NOT EXISTS idx_b2b_ledger_user_created ON b2b_client_ledger_entries(user_id, created_at DESC);
        `);
        console.log('✅ B2B wholesale schema verified');
        return true;
    } catch (error) {
        console.error('❌ B2B wholesale migration failed:', error.message);
        return false;
    }
}

/** Reseller white-label: widen tier CHECK + branding columns (idempotent). */
async function checkAndMigrateResellerWhiteLabel() {
    try {
        const dbPool = getPool();
        await dbPool.query('ALTER TABLE users DROP CONSTRAINT IF EXISTS users_customer_tier_check');
        await dbPool.query(`
            ALTER TABLE users ADD CONSTRAINT users_customer_tier_check
            CHECK (customer_tier IN ('ADMIN', 'B2C_CUSTOMER', 'B2B_WHOLESALE', 'RESELLER'))
        `);
        await dbPool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS business_name VARCHAR(255)');
        await dbPool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS custom_domain VARCHAR(255)');
        await dbPool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS logo_url TEXT');
        await dbPool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS allowed_category_ids INTEGER[]');
        await dbPool.query(
            `ALTER TABLE users ADD COLUMN IF NOT EXISTS allowed_category_metals JSONB NOT NULL DEFAULT '{}'::jsonb`,
        );
        await dbPool.query(
            'ALTER TABLE users ADD COLUMN IF NOT EXISTS reseller_hide_prices BOOLEAN NOT NULL DEFAULT false',
        );
        await dbPool.query(
            'ALTER TABLE users ADD COLUMN IF NOT EXISTS reseller_show_live_stock BOOLEAN NOT NULL DEFAULT false',
        );
        await dbPool.query(
            'ALTER TABLE shared_catalogs ADD COLUMN IF NOT EXISTS hide_prices BOOLEAN NOT NULL DEFAULT false',
        );
        await dbPool.query(
            'ALTER TABLE shared_catalogs ADD COLUMN IF NOT EXISTS show_live_stock BOOLEAN NOT NULL DEFAULT false',
        );
        await dbPool.query(
            'ALTER TABLE shared_catalogs ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP',
        );
        await dbPool.query(`
            CREATE UNIQUE INDEX IF NOT EXISTS idx_users_custom_domain_lower
            ON users (LOWER(TRIM(custom_domain)))
            WHERE custom_domain IS NOT NULL AND TRIM(custom_domain) <> ''
        `);
        console.log('✅ Reseller white-label schema verified');
        return true;
    } catch (error) {
        console.error('❌ Reseller white-label migration failed:', error.message);
        return false;
    }
}

/** Reseller invite codes + `reseller_applications` queue (migration 039). */
async function checkAndMigrateResellerInvite() {
    try {
        const dbPool = getPool();
        await dbPool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS reseller_invite_code VARCHAR(50)');
        await dbPool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS referred_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL');
        await dbPool.query(`
            CREATE UNIQUE INDEX IF NOT EXISTS idx_users_reseller_invite_code_lower
            ON users (LOWER(TRIM(reseller_invite_code)))
            WHERE reseller_invite_code IS NOT NULL AND TRIM(reseller_invite_code) <> ''
        `);
        await dbPool.query(`
            CREATE INDEX IF NOT EXISTS idx_users_referred_by_user_id
            ON users (referred_by_user_id)
            WHERE referred_by_user_id IS NOT NULL
        `);
        await dbPool.query(`
            CREATE TABLE IF NOT EXISTS reseller_applications (
                id SERIAL PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                reseller_invite_code VARCHAR(50) NOT NULL,
                referred_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                contact_name VARCHAR(255) NOT NULL,
                business_name VARCHAR(255) NOT NULL,
                email VARCHAR(255) NOT NULL,
                mobile_number VARCHAR(20) NOT NULL,
                city_state VARCHAR(255),
                desired_custom_domain VARCHAR(255),
                notes TEXT,
                application_status VARCHAR(32) NOT NULL DEFAULT 'pending'
                    CHECK (application_status IN ('pending', 'approved', 'rejected')),
                reviewed_at TIMESTAMPTZ,
                reviewed_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
            )
        `);
        await dbPool.query(`
            CREATE INDEX IF NOT EXISTS idx_reseller_applications_status
            ON reseller_applications (application_status)
        `);
        await dbPool.query(`
            CREATE INDEX IF NOT EXISTS idx_reseller_applications_referred_by
            ON reseller_applications (referred_by_user_id)
            WHERE referred_by_user_id IS NOT NULL
        `);
        await dbPool.query(`
            CREATE INDEX IF NOT EXISTS idx_reseller_applications_user_created
            ON reseller_applications (user_id, created_at DESC)
        `);
        console.log('✅ Reseller invite schema verified');
        return true;
    } catch (error) {
        console.error('❌ Reseller invite migration failed:', error.message);
        return false;
    }
}

function normalizeResellerInviteCode(raw) {
    return String(raw || '')
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9-]/g, '')
        .slice(0, 50);
}

async function findActiveResellerByInviteCode(code) {
    const normalized = normalizeResellerInviteCode(code);
    if (!normalized) return null;
    const rows = await query(
        `SELECT id, business_name, name, email, reseller_invite_code
         FROM users
         WHERE UPPER(TRIM(reseller_invite_code)) = $1
           AND UPPER(TRIM(COALESCE(customer_tier::text, ''))) = 'RESELLER'
           AND COALESCE(account_status, 'active') = 'active'
         LIMIT 1`,
        [normalized],
    );
    return rows[0] || null;
}

/** B2B wholesale purchase orders: orders.order_channel, b2b_checkout_type */
async function checkAndMigrateB2BOrdersChannel() {
    try {
        const dbPool = getPool();
        await dbPool.query(`
            DO $$
            BEGIN
                IF NOT EXISTS (
                    SELECT 1 FROM information_schema.columns
                    WHERE table_name = 'orders' AND column_name = 'order_channel'
                ) THEN
                    ALTER TABLE orders ADD COLUMN order_channel VARCHAR(32) NOT NULL DEFAULT 'RETAIL';
                    ALTER TABLE orders ADD CONSTRAINT orders_order_channel_check
                        CHECK (order_channel IN ('RETAIL', 'B2B_WHOLESALE'));
                END IF;
                IF NOT EXISTS (
                    SELECT 1 FROM information_schema.columns
                    WHERE table_name = 'orders' AND column_name = 'b2b_checkout_type'
                ) THEN
                    ALTER TABLE orders ADD COLUMN b2b_checkout_type VARCHAR(16);
                    ALTER TABLE orders ADD CONSTRAINT orders_b2b_checkout_type_check
                        CHECK (b2b_checkout_type IS NULL OR b2b_checkout_type IN ('NEFT', 'LEDGER'));
                END IF;
            END $$;
        `);
        await dbPool.query(`
            DO $$
            BEGIN
                IF EXISTS (
                    SELECT 1 FROM information_schema.columns
                    WHERE table_name = 'orders' AND column_name = 'payment_status'
                      AND character_maximum_length IS NOT NULL AND character_maximum_length < 36
                ) THEN
                    ALTER TABLE orders ALTER COLUMN payment_status TYPE VARCHAR(48);
                END IF;
            END $$;
        `);
        await dbPool.query(`
            CREATE INDEX IF NOT EXISTS idx_orders_b2b_pending
            ON orders (order_channel, payment_status)
            WHERE order_channel = 'B2B_WHOLESALE' AND payment_status = 'PENDING_APPROVAL';
        `);
        console.log('✅ B2B wholesale order columns verified');
        return true;
    } catch (error) {
        console.error('❌ B2B orders column migration failed:', error.message);
        return false;
    }
}

// Initialize database on startup
initDatabase().then(async success => {
    if (success) {
        console.log('✅ Database ready');
        // Run schema check after database initialization
        await checkAndUpdateProductsSchema();
        await checkAndCreateStylesTable();
        await checkAndMigrateUsersTable();
        await checkAndMigrateB2BWholesale();
        await checkAndMigrateResellerWhiteLabel();
        await checkAndMigrateResellerInvite();
        await checkAndMigrateB2BOrdersChannel();
    } else {
        console.log('⚠️ Server started but database initialization failed.');
        console.log('💡 Please check your PostgreSQL connection and restart the server.');
    }
}).catch(error => {
    console.error('❌ Unexpected error during database initialization:', error);
});

// ==========================================
// LOGIN API (Email/Password - No Tenant Code)
// ==========================================

app.post('/api/auth/login', async (req, res) => {
    try {
        const { username, password } = req.body;
        
        if (!username || !password) {
            return res.status(400).json({ error: 'Username and password required' });
        }

        // Check admin_users table first (super admin)
        const adminResult = await pool.query(
            'SELECT * FROM admin_users WHERE username = $1',
            [username]
        );
        
        if (adminResult.rows.length > 0) {
            const admin = adminResult.rows[0];
            const isValid = await bcrypt.compare(password, admin.password_hash);
            if (isValid) {
                return res.json({
                    success: true,
                    username: admin.username,
                    role: 'super_admin',
                    allowedTabs: ['all'],
                    isMasterAdmin: true
                });
            }
        }
        
        // Check regular users table
        const userResult = await pool.query(
            'SELECT * FROM users WHERE (username = $1 OR email = $1)',
            [username]
        );
        
        if (userResult.rows.length > 0) {
            const user = userResult.rows[0];
            
            // Check if password field exists and is hashed
            if (user.password) {
                let passwordValid = false;
                if (user.password.startsWith('$2')) {
                    passwordValid = await bcrypt.compare(password, user.password);
                } else {
                    // Legacy plain text - migrate to hashed
                    if (password === user.password) {
                        const hashedPassword = await bcrypt.hash(password, 10);
                        await pool.query('UPDATE users SET password = $1 WHERE id = $2', [hashedPassword, user.id]);
                        passwordValid = true;
                    }
                }
                
                if (passwordValid) {
                    let allowedTabs = user.allowed_tabs || ['all'];
                    if (typeof allowedTabs === 'string') {
                        try {
                            allowedTabs = JSON.parse(allowedTabs);
                        } catch (error) {
                            allowedTabs = allowedTabs.split(',').map(t => t.trim()).filter(t => t);
                        }
                    }
                    
                    return res.json({
                        success: true,
                        username: user.username || user.email,
                        role: user.role || 'employee',
                        allowedTabs: allowedTabs,
                        isMasterAdmin: false
                    });
                }
            }
        }
        
        res.status(401).json({ error: 'Invalid credentials' });
    } catch (error) {
        console.error('Login error:', error);
        res.status(500).json({ error: error.message });
    }
});

// ==========================================
// SOFTWARE UPDATE API
// ==========================================

app.post('/api/update-software', checkAuth, async (req, res) => {
    console.log("🔄 Update triggered by user...");
    
    // Only allow admin/super_admin to update
    if (req.user && !['admin', 'super_admin'].includes(req.user.role)) {
        return res.status(403).json({ success: false, message: 'Admin access required', output: 'Access denied: Admin privileges required' });
    }
    
    // Execute the shell script with extended timeout (5 minutes) and capture all output
    exec('bash update.sh 2>&1', { 
        cwd: __dirname, 
        timeout: 300000, // 5 minute timeout
        maxBuffer: 1024 * 1024 * 10 // 10MB buffer for output
    }, (error, stdout, stderr) => {
        const fullOutput = stdout + (stderr ? '\n--- STDERR ---\n' + stderr : '');
        
        if (error) {
            console.error(`❌ Update error: ${error.message}`);
            console.error(`Output: ${fullOutput}`);
            
            // Return error but include the output for debugging
            return res.status(500).json({ 
                success: false, 
                message: 'Update failed: ' + (error.message || 'Unknown error'),
                output: fullOutput,
                error: error.message
            });
        }
        
        console.log(`✅ Update Output:\n${fullOutput}`);
        
        // Return success with full output
        res.json({ 
            success: true, 
            message: 'Server updated & restarted successfully!',
            output: fullOutput
        });
    });
});

// Check for updates (version check)
app.get('/api/update/check', async (req, res) => {
    try {
        const packageJson = require('./package.json');
        const currentVersion = packageJson.version;
        
        const githubRepo = process.env.GITHUB_REPO;
        
        if (githubRepo) {
            try {
                const https = require('https');
                const githubUrl = `https://api.github.com/repos/${githubRepo}/releases/latest`;
                
                const githubResponse = await new Promise((resolve, reject) => {
                    https.get(githubUrl, {
                        headers: { 'User-Agent': 'JP-Jewellery-Estimations' }
                    }, (res) => {
                        let data = '';
                        res.on('data', chunk => data += chunk);
                        res.on('end', () => {
                            if (res.statusCode === 200) {
                                resolve(JSON.parse(data));
                            } else {
                                reject(new Error(`GitHub API returned ${res.statusCode}`));
                            }
                        });
                    }).on('error', reject);
                });
                
                const latestVersion = githubResponse.tag_name.replace(/^v/i, '');
                const updateAvailable = latestVersion !== currentVersion;
                
                return res.json({
                    available: updateAvailable,
                    version: latestVersion,
                    currentVersion: currentVersion,
                    releaseNotes: githubResponse.body || 'Latest update with improvements',
                    mandatory: false
                });
            } catch (githubError) {
                console.error('GitHub check failed:', githubError);
            }
        }
        
        res.json({
            available: false,
            version: currentVersion,
            currentVersion: currentVersion,
            releaseNotes: 'No updates available',
            mandatory: false
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ==========================================
// PRODUCTS API (Single Tenant - No :tenant prefix)
// GET: Public access (no auth required)
// POST/PUT/DELETE: Protected by: hasPermission('products')
// ==========================================

// STEP 3: Public GET access for products (read-only)
app.get('/api/products', async (req, res) => {
    try {
        const { barcode, styleCode, search, includeDeleted, limit, offset, recent, category_id, subcategory_id } = req.query;

        // Base query — reads from web_products (ERP-synced catalogue)
        // JOINs bring in category/subcategory names for filtering and display
        const baseSelect = `
            SELECT
                wp.id,
                wp.sku,
                wp.barcode,
                wp.name,
                wp.size,
                wp.gross_weight::float    AS gross_weight,
                wp.net_weight::float     AS net_weight,
                wp.weight_display,
                wp.wastage_pct::float AS wastage_pct,
                wp.chain_weight::float AS chain_weight,
                wp.pendant_weight::float AS pendant_weight,
                wp.earring_weight::float AS earring_weight,
                wp.purity::float         AS purity,
                COALESCE(wp.box_charges, 0)::float AS box_charges,
                COALESCE(wp.with_box_charges_only, false) AS with_box_charges_only,
                COALESCE(wp.mrp_rate_behind_box, 0)::float AS mrp_rate_behind_box,
                wp.box_image_url,
                wp.video_url,
                wp.mc_rate::float        AS mc_rate,
                wp.mc_type,
                COALESCE(wp.fixed_price, 0)::float AS fixed_price,
                COALESCE(wp.stone_charges, 0)::float AS stone_charges,
                wp.design_group,
                wp.brand,
                COALESCE(wp.make_to_order_only, false) AS make_to_order_only,
                COALESCE(wp.quantity, 0)::int AS quantity,
                wp.image_url,
                wp.secondary_image_url,
                COALESCE(wp.metal_type, 'silver') AS metal_type,
                wp.diamond_carat,
                wp.diamond_cut,
                wp.diamond_color,
                wp.diamond_clarity,
                wp.certificate_url,
                COALESCE(wp.discount_percentage, 0)::float AS product_discount_percentage,
                COALESCE(wc.discount_percentage, 0)::float AS category_discount_percentage,
                COALESCE(wc.discount_by_metal, '{}'::jsonb) AS category_discount_by_metal,
                wp.subcategory_id,
                wp.is_active,
                wp.last_synced_at,
                wp.created_at,
                wp.updated_at,
                ws.name  AS sku_code,
                ws.slug  AS subcategory_slug,
                wc.id    AS category_id,
                wc.name  AS style_code,
                wc.slug  AS category_slug
            FROM web_products wp
            LEFT JOIN web_subcategories ws ON wp.subcategory_id = ws.id
            LEFT JOIN web_categories    wc ON ws.category_id    = wc.id
        `;

        const baseCount = `
            SELECT COUNT(*) AS total
            FROM web_products wp
            LEFT JOIN web_subcategories ws ON wp.subcategory_id = ws.id
            LEFT JOIN web_categories    wc ON ws.category_id    = wc.id
        `;

        let whereClauses = ['1=1'];
        const params = [];
        let p = 1;

        // Active-only filter — mirror public /api/catalog (NULL treated as active)
        if (includeDeleted !== 'true') {
            whereClauses.push(`(wp.is_active IS NULL OR wp.is_active = true)`);
        }

        if (barcode) {
            const key = String(barcode).trim().slice(0, 64);
            whereClauses.push(
                `(TRIM(COALESCE(wp.barcode, '')) = $${p} OR TRIM(COALESCE(wp.sku, '')) = $${p} OR CAST(wp.id AS TEXT) = $${p})`,
            );
            params.push(key);
            p++;
        }
        if (styleCode) {
            whereClauses.push(`wc.name ILIKE $${p++}`);
            params.push(styleCode);
        }
        if (category_id) {
            whereClauses.push(`wc.id = $${p++}`);
            params.push(parseInt(category_id));
        }
        if (subcategory_id != null && subcategory_id !== '') {
            const sid = parseInt(subcategory_id, 10);
            if (!isNaN(sid)) {
                whereClauses.push(`ws.id = $${p++}`);
                params.push(sid);
            }
        }
        if (search) {
            whereClauses.push(`(wp.name ILIKE $${p} OR wp.sku ILIKE $${p} OR wp.barcode ILIKE $${p} OR wc.name ILIKE $${p} OR ws.name ILIKE $${p++})`);
            params.push(`%${search}%`);
        }
        if (req.query.metal_type) {
            const mt = String(req.query.metal_type).toLowerCase();
            if (['gold', 'silver', 'diamond', 'gifting'].includes(mt)) {
                whereClauses.push(`(${sqlProductMatchesCatalogMetal('wp.metal_type', mt)})`);
            }
        }

        const whereSQL = 'WHERE ' + whereClauses.join(' AND ');

        // Pagination (cap raised so admin Products view can list large single-style inventories)
        const limitValue = recent === 'true' ? 5 : (limit ? Math.min(parseInt(limit, 10), 5000) : (search ? 100 : null));
        let paginationSQL = ' ORDER BY wp.updated_at DESC';
        const paginationParams = [...params];
        let pp = p;

        if (limitValue) {
            paginationSQL += ` LIMIT $${pp++}`;
            paginationParams.push(limitValue);
        }
        if (offset) {
            paginationSQL += ` OFFSET $${pp++}`;
            paginationParams.push(parseInt(offset));
        }

        const rawResult = await query(`${baseSelect} ${whereSQL} ${paginationSQL}`, paginationParams);
        const mapProductRowDiscount = (row) => {
            const categoryDisc = resolveCategoryDiscountPct(
                {
                    discount_percentage: row.category_discount_percentage,
                    discount_by_metal: row.category_discount_by_metal,
                },
                row.metal_type,
            );
            const productDisc = Number(row.product_discount_percentage || 0) || 0;
            const {
                product_discount_percentage: _pd,
                category_discount_percentage: _cd,
                category_discount_by_metal: _cbm,
                ...rest
            } = row;
            return {
                ...rest,
                discount_percentage: Math.max(categoryDisc, productDisc),
            };
        };
        const result = rawResult.map(mapProductRowDiscount);
        const pricedResult = await applyOwnPricesForRequest(query, req, result);

        let size_variants = [];
        if (barcode && pricedResult.length > 0) {
            const first = pricedResult[0];
            const dg = String(first.design_group || '').trim();
            const subId = first.subcategory_id;
            const mt = String(first.metal_type || '').toLowerCase();
            if (dg && subId != null && classifyCatalogMetalFamily(mt) === 'gifting') {
                const variantParams = [subId, dg];
                const variantWhere = `
                    WHERE wp.subcategory_id = $1
                    AND TRIM(COALESCE(wp.design_group, '')) = $2
                    AND (wp.is_active IS NULL OR wp.is_active = true)
                    AND (${sqlProductMatchesCatalogMetal('wp.metal_type', 'gifting')})
                `;
                const rawVariants = await query(
                    `${baseSelect} ${variantWhere} ORDER BY wp.size NULLS LAST, wp.name ASC, wp.id ASC`,
                    variantParams,
                );
                size_variants = await applyOwnPricesForRequest(
                    query,
                    req,
                    rawVariants.map(mapProductRowDiscount),
                );
            }
        }

        // Total count for pagination
        let totalCount = null;
        if (limitValue || search) {
            const countResult = await query(`${baseCount} ${whereSQL}`, params);
            totalCount = parseInt(countResult[0].total);
        }

        res.json({
            products: pricedResult,
            items: pricedResult, // frontend compatibility
            size_variants,
            total: totalCount,
            limit: limitValue,
            offset: offset ? parseInt(offset) : 0,
            hasMore: totalCount !== null && (limitValue + (offset ? parseInt(offset) : 0)) < totalCount,
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

/**
 * SEO: product URLs for Next.js sitemap. Matches public catalogue rules:
 * web_products joined to published web_categories, active rows only.
 * product_key = COALESCE(barcode, sku, id::text) — same resolution as storefront /products/[id].
 */
app.get('/api/seo/sitemap-products', async (req, res) => {
    try {
        const rows = await query(`
            SELECT
                COALESCE(
                    NULLIF(TRIM(wp.barcode), ''),
                    NULLIF(TRIM(wp.sku), ''),
                    wp.id::text
                ) AS product_key,
                wp.updated_at
            FROM web_products wp
            INNER JOIN web_subcategories ws ON wp.subcategory_id = ws.id
            INNER JOIN web_categories wc ON ws.category_id = wc.id
            WHERE (wp.is_active IS NULL OR wp.is_active = true)
              AND wc.is_published = true
            ORDER BY wp.id ASC
        `);
        /** Dedupe by storefront product URL key; keep latest updated_at */
        const byKey = new Map();
        for (const r of rows) {
            const path = String(r.product_key || '').trim();
            if (!path) continue;
            const ts = r.updated_at ? new Date(r.updated_at).getTime() : 0;
            const prev = byKey.get(path);
            if (!prev || ts > prev.ts) {
                byKey.set(path, {
                    path,
                    lastmod: r.updated_at ? new Date(r.updated_at).toISOString() : null,
                    ts,
                });
            }
        }
        const items = Array.from(byKey.values()).map(({ path, lastmod }) => ({
            path,
            lastmod,
        }));
        res.set('Cache-Control', 'public, max-age=3600, s-maxage=3600');
        res.json({ items });
    } catch (error) {
        console.error('sitemap-products error:', error);
        res.status(500).json({ error: error.message, items: [] });
    }
});

// Adjacent products in the same catalog subcategory (same order as /api/catalog)
app.get('/api/products/neighbors', async (req, res) => {
    try {
        const raw = String(req.query.barcode || req.query.id || '').trim().slice(0, 64);
        if (!raw) {
            return res.status(400).json({ error: 'barcode or id required', prev: null, next: null });
        }
        const rows = await query(
            `SELECT id, barcode, sku, subcategory_id FROM web_products
             WHERE (
                TRIM(COALESCE(barcode, '')) = $1
                OR TRIM(COALESCE(sku, '')) = $1
                OR CAST(id AS TEXT) = $1
             )
             AND (is_active IS NULL OR is_active = true)
             LIMIT 1`,
            [raw]
        );
        if (rows.length === 0) {
            return res.json({ prev: null, next: null });
        }
        const row = rows[0];
        const subId = row.subcategory_id;
        if (subId == null) {
            return res.json({ prev: null, next: null });
        }
        const subRows = await query(
            `SELECT design_group_order FROM web_subcategories WHERE id = $1`,
            [subId],
        );
        const dgOrder = normalizeDesignGroupOrder(subRows[0]?.design_group_order);
        const siblings = await query(
            `SELECT barcode, sku, design_group, size, updated_at, id
             FROM web_products
             WHERE subcategory_id = $1 AND (is_active IS NULL OR is_active = true)`,
            [subId],
        );
        const ordered = sortCatalogProductsByDesignGroupOrder(siblings, dgOrder);
        const keys = ordered.map((s) => String(s.barcode || s.sku || '').trim()).filter(Boolean);
        const norm = (k) => String(k || '').trim().toLowerCase();
        const curKey = norm(row.barcode || row.sku || raw);
        const idx = keys.findIndex((k) => norm(k) === curKey);
        if (idx < 0) {
            return res.json({ prev: null, next: null });
        }
        const prevBarcode = idx > 0 ? keys[idx - 1] : null;
        const nextBarcode = idx < keys.length - 1 ? keys[idx + 1] : null;
        res.json({
            prev: prevBarcode ? { barcode: prevBarcode } : null,
            next: nextBarcode ? { barcode: nextBarcode } : null,
        });
    } catch (error) {
        console.error('Product neighbors error:', error);
        res.status(500).json({ error: error.message, prev: null, next: null });
    }
});

// ==========================================
// CATEGORIES API (Nested Catalog)
// ==========================================

// Admin: Create category
app.post('/api/categories', isAdminStrict, async (req, res) => {
    try {
        const { name, slug, parent_id } = req.body || {};
        if (!name || !slug) return res.status(400).json({ error: 'name and slug required' });
        const row = await query(
            `INSERT INTO categories (name, slug, parent_id) VALUES ($1, LOWER($2), $3) RETURNING *`,
            [name, slug, parent_id ? parseInt(parent_id) : null]
        );
        res.json(row[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Admin: Update category
app.put('/api/categories/:id', isAdminStrict, async (req, res) => {
    try {
        const { id } = req.params;
        const { name, slug, parent_id } = req.body || {};
        const updates = [];
        const params = [];
        let i = 1;
        if (name !== undefined) { updates.push(`name = $${i++}`); params.push(name); }
        if (slug !== undefined) { updates.push(`slug = LOWER($${i++})`); params.push(slug); }
        if (parent_id !== undefined) { updates.push(`parent_id = $${i++}`); params.push(parent_id ? parseInt(parent_id) : null); }
        if (updates.length === 0) return res.status(400).json({ error: 'no fields to update' });
        const row = await query(`UPDATE categories SET ${updates.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = $${i} RETURNING *`, [...params, parseInt(id)]);
        if (row.length === 0) return res.status(404).json({ error: 'not found' });
        res.json(row[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Admin: Delete category (cascades to children)
app.delete('/api/categories/:id', isAdminStrict, async (req, res) => {
    try {
        const { id } = req.params;
        await query('DELETE FROM categories WHERE id = $1', [parseInt(id)]);
        res.json({ ok: true });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Get full category tree
app.get('/api/categories/tree', checkAuth, async (req, res) => {
    try {
        const rows = await query('SELECT * FROM categories ORDER BY name ASC');
        const byId = new Map(rows.map(r => [r.id, { ...r, children: [] }]));
        const roots = [];
        for (const r of byId.values()) {
            if (r.parent_id) {
                const p = byId.get(r.parent_id);
                if (p) p.children.push(r);
                else roots.push(r);
            } else {
                roots.push(r);
            }
        }
        res.json(roots);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Get direct children of a category (or roots if no id)
app.get('/api/categories/:id/children', checkAuth, async (req, res) => {
    try {
        const { id } = req.params;
        const rows = await query('SELECT * FROM categories WHERE parent_id = $1 ORDER BY name ASC', [parseInt(id)]);
        res.json(rows);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Products for a category if it is a leaf (no children)
app.get('/api/categories/:id/products', checkAuth, async (req, res) => {
    try {
        const { id } = req.params;
        const kids = await query('SELECT 1 FROM categories WHERE parent_id = $1 LIMIT 1', [parseInt(id)]);
        if (kids.length > 0) return res.json({ products: [], leaf: false });
        const rows = await query('SELECT * FROM products WHERE category_id = $1 AND (is_deleted IS NULL OR is_deleted = false) AND (status IS NULL OR status != \'deleted\') ORDER BY created_at DESC LIMIT 100', [parseInt(id)]);
        res.json({ products: rows, leaf: true });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/products', checkAuth, hasPermission('products'), async (req, res) => {
    const product = req.body;
    
    try {
        if (product.barcode) {
            const existingCheck = await query('SELECT id FROM products WHERE barcode = $1', [product.barcode]);
            if (existingCheck.length > 0) {
                return res.status(409).json({ error: `Barcode ${product.barcode} already exists` });
            }
        }
        
        const queryText = `INSERT INTO products (
            barcode, sku, style_code, short_name, item_name, metal_type, size, weight,
            purity, rate, mc_rate, mc_type, pcs, box_charges, stone_charges, floor, avg_wt, status,
            category_id, net_weight, gross_weight, making_charges, making_charges_type, gst_percentage
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19,
                  $20, $21, $22, $23, $24)
        RETURNING *`;
        
        const params = [
            product.barcode, product.sku, product.styleCode, product.shortName, product.itemName,
            product.metalType, product.size, product.weight, product.purity, product.rate,
            product.mcRate, product.mcType, product.pcs || 1, product.boxCharges || 0,
            product.stoneCharges || 0, product.floor, product.avgWt || product.weight,
            product.status || 'available',
            product.category_id || null,
            product.net_weight || null,
            product.gross_weight || null,
            product.making_charges || null,
            product.making_charges_type || null,
            product.gst_percentage || null
        ];
        
        const result = await query(queryText, params);
        broadcast('product-created', result[0]);
        res.json(result[0]);
    } catch (error) {
        if (error.message.includes('unique') || error.message.includes('duplicate')) {
            return res.status(409).json({ error: `Barcode ${product.barcode} already exists` });
        }
        res.status(500).json({ error: error.message });
    }
});

app.put('/api/products/:id', checkAuth, hasPermission('products'), async (req, res) => {
    try {
        const { id } = req.params;
        const product = req.body;
        
        const queryText = `UPDATE products SET
            barcode = $1, sku = $2, style_code = $3, short_name = $4, item_name = $5,
            metal_type = $6, size = $7, weight = $8, purity = $9, rate = $10,
            mc_rate = $11, mc_type = $12, pcs = $13, box_charges = $14, stone_charges = $15,
            floor = $16, avg_wt = $17, status = COALESCE($18, status),
            category_id = COALESCE($19, category_id),
            net_weight = COALESCE($20, net_weight),
            gross_weight = COALESCE($21, gross_weight),
            making_charges = COALESCE($22, making_charges),
            making_charges_type = COALESCE($23, making_charges_type),
            gst_percentage = COALESCE($24, gst_percentage),
            updated_at = CURRENT_TIMESTAMP
        WHERE id = $25 RETURNING *`;
        
        const params = [
            product.barcode, product.sku, product.styleCode, product.shortName, product.itemName,
            product.metalType, product.size, product.weight, product.purity, product.rate,
            product.mcRate, product.mcType, product.pcs || 1, product.boxCharges || 0,
            product.stoneCharges || 0, product.floor, product.avgWt || product.weight,
            product.status || 'available',
            product.category_id || null,
            product.net_weight || null,
            product.gross_weight || null,
            product.making_charges || null,
            product.making_charges_type || null,
            product.gst_percentage || null,
            id
        ];
        
        const result = await query(queryText, params);
        broadcast('product-updated', result[0]);
        res.json(result[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/products/bulk', checkAuth, hasPermission('products'), async (req, res) => {
    try {
        const { products: productsArray } = req.body;
        
        if (!Array.isArray(productsArray) || productsArray.length === 0) {
            return res.status(400).json({ error: 'Products array is required' });
        }
        
        const dbPool = getPool();
        const client = await dbPool.connect();
        try {
            await client.query('BEGIN');
            
            const insertedProducts = [];
            const errors = [];
            
            const insertQuery = `INSERT INTO products (
                barcode, sku, style_code, short_name, item_name, metal_type, size, weight,
                purity, rate, mc_rate, mc_type, pcs, box_charges, stone_charges, floor, avg_wt, status
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
            RETURNING *`;
            
            for (const product of productsArray) {
                try {
                    const existingCheck = await client.query('SELECT id FROM products WHERE barcode = $1', [product.barcode]);
                    
                    if (existingCheck.rows.length > 0) {
                        errors.push({ barcode: product.barcode, error: 'Barcode already exists' });
                        continue;
                    }
                    
                    const params = [
                        product.barcode, product.sku || '', product.styleCode || '', 
                        product.shortName, product.itemName || product.shortName,
                        product.metalType || 'gold', product.size || '', 
                        product.weight || 0, product.purity || 100, 
                        product.rate || 0, product.mcRate || 0,
                        product.mcType || 'MC/GM', product.pcs || 1, 
                        product.boxCharges || 0, product.stoneCharges || 0,
                        product.floor || 'Main Floor', product.avgWt || product.weight || 0,
                        product.status || 'available'
                    ];
                    
                    const result = await client.query(insertQuery, params);
                    insertedProducts.push(result.rows[0]);
                } catch (error) {
                    if (error.message.includes('unique') || error.message.includes('duplicate')) {
                        errors.push({ barcode: product.barcode, error: 'Barcode already exists' });
                    } else {
                        errors.push({ barcode: product.barcode, error: error.message });
                    }
                }
            }
            
            await client.query('COMMIT');
            
            insertedProducts.forEach(product => {
                broadcast('product-created', product);
            });
            
            res.json({
                success: true,
                inserted: insertedProducts.length,
                errors: errors.length,
                errorDetails: errors.slice(0, 10)
            });
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.delete('/api/products/:id', checkAuth, hasPermission('products'), async (req, res) => {
    try {
        const { id } = req.params;
        // Set status to 'deleted' instead of hard delete
        await query('UPDATE products SET status = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2', ['deleted', id]);
        broadcast('product-deleted', { id: parseInt(id) });
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Mark products as sold (used when bill is saved)
app.post('/api/products/mark-sold', checkAuth, hasPermission('products'), async (req, res) => {
    try {
        const { barcodes, billNo, customerName } = req.body;
        
        if (!Array.isArray(barcodes) || barcodes.length === 0) {
            return res.status(400).json({ error: 'Barcodes array is required' });
        }
        
        const placeholders = barcodes.map((_, i) => `$${i + 1}`).join(',');
        const queryText = `UPDATE products 
            SET status = 'sold', 
                sold_bill_no = $${barcodes.length + 1},
                sold_customer_name = $${barcodes.length + 2},
                is_sold = true,
                updated_at = CURRENT_TIMESTAMP 
            WHERE barcode IN (${placeholders}) AND (status IS NULL OR status = 'available')`;
        
        const params = [...barcodes, billNo || null, customerName || null];
        await query(queryText, params);
        
        broadcast('products-sold', { barcodes, billNo });
        res.json({ success: true, updated: barcodes.length });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ==========================================
// STYLES API (Product Hierarchy)
// ==========================================

// Get all styles (with optional category filter)
app.get('/api/styles', checkAuth, hasPermission('products'), async (req, res) => {
    try {
        const { category, styleCode } = req.query;
        let queryText = 'SELECT DISTINCT style_code, category FROM styles WHERE 1=1';
        const params = [];
        let paramIndex = 1;
        
        if (category) {
            queryText += ` AND category = $${paramIndex++}`;
            params.push(category);
        }
        
        if (styleCode) {
            queryText += ` AND style_code = $${paramIndex++}`;
            params.push(styleCode);
        }
        
        queryText += ' ORDER BY category, style_code';
        const result = await query(queryText, params);
        res.json(result);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Get all unique categories
app.get('/api/styles/categories', checkAuth, hasPermission('products'), async (req, res) => {
    try {
        const result = await query('SELECT DISTINCT category FROM styles WHERE category IS NOT NULL ORDER BY category');
        res.json(result.map(r => r.category));
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Get all styles (full list with all fields)
app.get('/api/styles/all', checkAuth, hasPermission('products'), async (req, res) => {
    try {
        const result = await query('SELECT * FROM styles ORDER BY style_code, sku_code');
        res.json(result);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Get SKUs for a specific style code
app.get('/api/styles/:styleCode/skus', checkAuth, hasPermission('products'), async (req, res) => {
    try {
        const { styleCode } = req.params;
        const result = await query(
            'SELECT sku_code, item_name, metal_type, purity, mc_type, mc_value, hsn_code FROM styles WHERE style_code = $1 ORDER BY sku_code',
            [styleCode]
        );
        res.json(result);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Get style details by style_code and sku_code
app.get('/api/styles/:styleCode/:skuCode', checkAuth, hasPermission('products'), async (req, res) => {
    try {
        const { styleCode, skuCode } = req.params;
        const result = await query(
            'SELECT * FROM styles WHERE style_code = $1 AND sku_code = $2',
            [styleCode, skuCode]
        );
        if (result.length === 0) {
            return res.status(404).json({ error: 'Style not found' });
        }
        res.json(result[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Update style by style_code and sku_code
app.put('/api/styles/:styleCode/:skuCode', checkAuth, hasPermission('products'), async (req, res) => {
    try {
        const { styleCode, skuCode } = req.params;
        const { item_name, category, metal_type, purity, mc_type, mc_value, hsn_code, description } = req.body;
        
        const updates = [];
        const params = [];
        let paramIndex = 1;
        
        if (item_name !== undefined) {
            updates.push(`item_name = $${paramIndex++}`);
            params.push(item_name);
        }
        if (category !== undefined) {
            updates.push(`category = $${paramIndex++}`);
            params.push(category);
        }
        if (metal_type !== undefined) {
            updates.push(`metal_type = $${paramIndex++}`);
            params.push(metal_type);
        }
        if (purity !== undefined) {
            updates.push(`purity = $${paramIndex++}`);
            params.push(purity);
        }
        if (mc_type !== undefined) {
            updates.push(`mc_type = $${paramIndex++}`);
            params.push(mc_type);
        }
        if (mc_value !== undefined) {
            updates.push(`mc_value = $${paramIndex++}`);
            params.push(mc_value);
        }
        if (hsn_code !== undefined) {
            updates.push(`hsn_code = $${paramIndex++}`);
            params.push(hsn_code);
        }
        if (description !== undefined) {
            updates.push(`description = $${paramIndex++}`);
            params.push(description);
        }
        
        if (updates.length === 0) {
            return res.status(400).json({ error: 'No fields to update' });
        }
        
        updates.push(`updated_at = CURRENT_TIMESTAMP`);
        params.push(styleCode, skuCode);
        
        const queryText = `UPDATE styles SET ${updates.join(', ')} WHERE style_code = $${paramIndex} AND sku_code = $${paramIndex + 1} RETURNING *`;
        const result = await query(queryText, params);
        
        if (result.length === 0) {
            return res.status(404).json({ error: 'Style not found' });
        }
        
        res.json(result[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Delete style by style_code and sku_code
app.delete('/api/styles/:styleCode/:skuCode', checkAuth, hasPermission('products'), async (req, res) => {
    try {
        const { styleCode, skuCode } = req.params;
        const result = await query(
            'DELETE FROM styles WHERE style_code = $1 AND sku_code = $2 RETURNING *',
            [styleCode, skuCode]
        );
        
        if (result.length === 0) {
            return res.status(404).json({ error: 'Style not found' });
        }
        
        res.json({ success: true, deleted: result[0] });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Create new style
app.post('/api/styles', checkAuth, hasPermission('products'), async (req, res) => {
    try {
        const { style_code, sku_code, item_name, category, metal_type, purity, mc_type, mc_value, hsn_code, description } = req.body;
        
        if (!style_code || !sku_code) {
            return res.status(400).json({ error: 'style_code and sku_code are required' });
        }
        
        const queryText = `INSERT INTO styles (
            style_code, sku_code, item_name, category, metal_type, purity, mc_type, mc_value, hsn_code, description
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
        RETURNING *`;
        
        const params = [
            style_code, sku_code, item_name || null, category || null, metal_type || null,
            purity || null, mc_type || null, mc_value || null, hsn_code || null, description || null
        ];
        
        const result = await query(queryText, params);
        res.json(result[0]);
    } catch (error) {
        if (error.message.includes('unique') || error.message.includes('duplicate')) {
            return res.status(409).json({ error: 'Style with this style_code and sku_code already exists' });
        }
        res.status(500).json({ error: error.message });
    }
});

// ==========================================
// CUSTOMERS API
// ==========================================

app.get('/api/customers', checkAuth, hasPermission('customers'), async (req, res) => {
    try {
        const { mobile, search } = req.query;
        
        let queryText = 'SELECT * FROM customers WHERE 1=1';
        const params = [];
        let paramCount = 1;
        
        if (mobile) {
            queryText += ` AND mobile = $${paramCount++}`;
            params.push(mobile);
        }
        if (search) {
            queryText += ` AND (name ILIKE $${paramCount} OR mobile ILIKE $${paramCount++})`;
            params.push(`%${search}%`);
        }
        
        queryText += ' ORDER BY name';
        
        const result = await query(queryText, params);
        res.json(result);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/customers', checkAuth, hasPermission('customers'), async (req, res) => {
    try {
        const customer = req.body;
        
        const queryText = `INSERT INTO customers (name, mobile, address1, address2, city, state, pincode, gstin)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`;
        
        const params = [
            customer.name, customer.mobile, customer.address1, customer.address2,
            customer.city, customer.state, customer.pincode, customer.gstin
        ];
        
        const result = await query(queryText, params);
        broadcast('customer-created', result[0]);
        res.json(result[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.put('/api/customers/:id', checkAuth, hasPermission('customers'), async (req, res) => {
    try {
        const { id } = req.params;
        const customer = req.body;
        
        const queryText = `UPDATE customers SET
            name = $1, mobile = $2, address1 = $3, address2 = $4, city = $5,
            state = $6, pincode = $7, gstin = $8, updated_at = CURRENT_TIMESTAMP
        WHERE id = $9 RETURNING *`;
        
        const params = [
            customer.name, customer.mobile, customer.address1, customer.address2,
            customer.city, customer.state, customer.pincode, customer.gstin, id
        ];
        
        const result = await query(queryText, params);
        broadcast('customer-updated', result[0]);
        res.json(result[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.delete('/api/customers/:id', checkAuth, hasPermission('customers'), async (req, res) => {
    try {
        const { id } = req.params;
        await query('DELETE FROM customers WHERE id = $1', [id]);
        broadcast('customer-deleted', { id: parseInt(id) });
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ==========================================
// QUOTATIONS API
// ==========================================

app.get('/api/quotations', checkAuth, hasPermission('quotations'), async (req, res) => {
    try {
        const { type } = req.query;
        
        let queryText = 'SELECT * FROM quotations WHERE (is_deleted = false OR is_deleted IS NULL)';
        const params = [];
        
        // Filter by bill_type if provided
        if (type) {
            queryText += ' AND bill_type = $1';
            params.push(type);
        }
        
        queryText += ' ORDER BY date DESC';
        
        const result = await query(queryText, params);
        res.json(result);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/quotations', checkAuth, hasPermission('quotations'), async (req, res) => {
    try {
        const quotation = req.body;
        const billType = quotation.bill_type || 'TAX'; // Default to 'TAX' if not provided
        
        const queryText = `INSERT INTO quotations (
            quotation_no, customer_id, customer_name, customer_mobile, items, total, gst, net_total,
            discount, advance, final_amount, payment_status, remarks, bill_type
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING *`;
        
        const params = [
            quotation.quotationNo, quotation.customerId, quotation.customerName,
            quotation.customerMobile, JSON.stringify(quotation.items), quotation.total,
            quotation.gst, quotation.netTotal, quotation.discount || 0, quotation.advance || 0,
            quotation.finalAmount, quotation.paymentStatus, quotation.remarks, billType
        ];
        
        const result = await query(queryText, params);
        
        // CRUCIAL: When quotation is saved, mark products as 'sold' in products table
        // This ensures physical stock decreases regardless of bill type
        if (quotation.items && Array.isArray(quotation.items)) {
            const barcodes = quotation.items
                .map(item => item.barcode)
                .filter(barcode => barcode); // Filter out null/undefined barcodes
            
            if (barcodes.length > 0) {
                try {
                    const placeholders = barcodes.map((_, i) => `$${i + 1}`).join(',');
                    const markSoldQuery = `UPDATE products 
                        SET status = 'sold', 
                            sold_bill_no = $${barcodes.length + 1},
                            sold_customer_name = $${barcodes.length + 2},
                            is_sold = true,
                            updated_at = CURRENT_TIMESTAMP 
                        WHERE barcode IN (${placeholders}) AND (status IS NULL OR status = 'available')`;
                    
                    const markSoldParams = [...barcodes, quotation.quotationNo || null, quotation.customerName || null];
                    await query(markSoldQuery, markSoldParams);
                    
                    broadcast('products-sold', { barcodes, billNo: quotation.quotationNo });
                } catch (markSoldError) {
                    // Log error but don't fail the quotation creation
                    console.error('Error marking products as sold:', markSoldError);
                }
            }
        }
        
        broadcast('quotation-created', result[0]);
        res.json(result[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.put('/api/quotations/:id', checkAuth, hasPermission('quotations'), async (req, res) => {
    try {
        const { id } = req.params;
        const quotation = req.body;
        
        const queryText = `UPDATE quotations SET
            customer_id = $1, customer_name = $2, customer_mobile = $3, items = $4,
            total = $5, gst = $6, net_total = $7, discount = $8, advance = $9,
            final_amount = $10, payment_status = $11, remarks = $12, bill_type = COALESCE($13, bill_type)
        WHERE id = $14 RETURNING *`;
        
        const params = [
            quotation.customerId, quotation.customerName, quotation.customerMobile,
            JSON.stringify(quotation.items), quotation.total, quotation.gst,
            quotation.netTotal, quotation.discount || 0, quotation.advance || 0,
            quotation.finalAmount, quotation.paymentStatus, quotation.remarks, 
            quotation.bill_type || null, id
        ];
        
        const result = await query(queryText, params);
        broadcast('quotation-updated', result[0]);
        res.json(result[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.delete('/api/quotations/:id', checkAuth, hasPermission('quotations'), async (req, res) => {
    try {
        const { id } = req.params;
        // Soft delete: Set is_deleted = true instead of hard delete
        await query('UPDATE quotations SET is_deleted = true, updated_at = CURRENT_TIMESTAMP WHERE id = $1', [id]);
        broadcast('quotation-deleted', { id: parseInt(id) });
        res.json({ success: true, message: 'Quotation deleted successfully' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ==========================================
// RECYCLE QUOTATION (Professional Version with Audit Timestamp)
// ==========================================
app.post('/api/quotations/:id/recycle', checkAuth, hasPermission('quotations'), async (req, res) => {
    const dbPool = getPool(); 
    const client = await dbPool.connect(); 
    
    try {
        const { id } = req.params;
        await client.query('BEGIN'); // Start Transaction

        // 1. Get current items
        const quotationResult = await client.query('SELECT items FROM quotations WHERE id = $1', [id]);
        if (quotationResult.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Quotation not found' });
        }

        const quotation = quotationResult.rows[0];
        let items = [];
        try {
            items = typeof quotation.items === 'string' ? JSON.parse(quotation.items) : quotation.items;
        } catch (error) { items = []; }

        // 2. Revert Stock (Un-sell products)
        if (items && Array.isArray(items) && items.length > 0) {
            const barcodes = items.map(item => item.barcode).filter(b => b);
            if (barcodes.length > 0) {
                const placeholders = barcodes.map((_, i) => `$${i + 1}`).join(',');
                
                // Keep updated_at here for audit trail
                await client.query(
                    `UPDATE products SET 
                        status = 'available', 
                        sold_bill_no = NULL, 
                        sold_customer_name = NULL, 
                        is_sold = false,
                        updated_at = CURRENT_TIMESTAMP
                     WHERE barcode IN (${placeholders})`,
                    barcodes
                );
            }
        }

        // 3. Reset Quotation Record
        // Keep updated_at here for audit trail
        const resetResult = await client.query(
            `UPDATE quotations SET 
                customer_id = NULL, customer_name = '', customer_mobile = '', 
                items = '[]', total = 0, gst = 0, net_total = 0, 
                discount = 0, advance = 0, final_amount = 0, 
                payment_status = NULL, remarks = NULL, is_deleted = false,
                updated_at = CURRENT_TIMESTAMP
             WHERE id = $1 RETURNING *`,
            [id]
        );

        await client.query('COMMIT'); 
        
        if (items.length > 0) {
             const barcodes = items.map(item => item.barcode).filter(b => b);
             if(typeof broadcast === 'function') broadcast('products-reverted', { barcodes, quotationId: id });
        }
        if(typeof broadcast === 'function') broadcast('quotation-recycled', resetResult.rows[0]);

        res.json({ success: true, message: 'Quotation reset successfully', quotation: resetResult.rows[0] });
    } catch (error) {
        await client.query('ROLLBACK');
        console.error('Error recycling quotation:', error);
        res.status(500).json({ error: error.message });
    } finally {
        client.release();
    }
});

// ==========================================
// BILLS API
// Protected by: hasPermission('billing')
// ==========================================

app.get('/api/bills', checkAuth, hasPermission('billing'), async (req, res) => {
    try {
        const { billNo, date } = req.query;
        
        let queryText = 'SELECT * FROM bills WHERE 1=1';
        const params = [];
        let paramCount = 1;
        
        if (billNo) {
            queryText += ` AND bill_no = $${paramCount++}`;
            params.push(billNo);
        }
        if (date) {
            queryText += ` AND DATE(date) = $${paramCount++}`;
            params.push(date);
        }
        
        queryText += ' ORDER BY date DESC';
        
        const result = await query(queryText, params);
        res.json(result);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/bills/by-number/:billNo', checkAuth, hasPermission('billing'), async (req, res) => {
    try {
        const { billNo } = req.params;
        const result = await query('SELECT * FROM bills WHERE bill_no = $1', [billNo]);
        if (result.length === 0) {
            return res.status(404).json({ error: 'Bill not found' });
        }
        res.json(result[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/bills', checkAuth, hasPermission('billing'), async (req, res) => {
    try {
        const bill = req.body;
        const ratesResult = await query('SELECT * FROM rates ORDER BY updated_at DESC LIMIT 1');
        const liveRates = ratesResult[0] || { gold: 0, silver: 0, platinum: 0 };
        const totals = calculateBillTotals(bill.items || [], liveRates, bill.gstRate || 0);
        
        const queryText = `INSERT INTO bills (
            bill_no, quotation_id, customer_id, customer_name, customer_mobile, items,
            total, gst, cgst, sgst, net_total, payment_method
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING *`;
        
        const params = [
            bill.billNo, bill.quotationId || null, bill.customerId, bill.customerName,
            bill.customerMobile, JSON.stringify(bill.items), totals.taxable,
            totals.total_gst, totals.cgst, totals.sgst, totals.net_total, bill.paymentMethod || 'cash'
        ];
        
        const result = await query(queryText, params);
        broadcast('bill-created', result[0]);
        
        // Update quotation to mark as billed
        if (bill.quotationId) {
            await query(
                `UPDATE quotations SET is_billed = true, bill_no = $1, bill_date = CURRENT_TIMESTAMP WHERE id = $2`,
                [bill.billNo, bill.quotationId]
            );
        }
        
        // Sync to Tally if enabled
        try {
            const tallyService = new TallySyncService();
            await tallyService.initialize();
            if (tallyService.shouldAutoSync()) {
                await tallyService.syncSalesBill(result[0], true);
            }
        } catch (tallyError) {
            console.error('Tally sync error (non-blocking):', tallyError);
        }
        
        res.json(result[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.put('/api/bills/:id', checkAuth, hasPermission('billing'), async (req, res) => {
    try {
        const { id } = req.params;
        const bill = req.body;
        const ratesResult = await query('SELECT * FROM rates ORDER BY updated_at DESC LIMIT 1');
        const liveRates = ratesResult[0] || { gold: 0, silver: 0, platinum: 0 };
        const totals = calculateBillTotals(bill.items || [], liveRates, bill.gstRate || 0);
        
        const queryText = `UPDATE bills SET
            customer_id = $1, customer_name = $2, customer_mobile = $3, items = $4,
            total = $5, gst = $6, cgst = $7, sgst = $8, net_total = $9, payment_method = $10
        WHERE id = $11 RETURNING *`;
        
        const params = [
            bill.customerId, bill.customerName, bill.customerMobile, JSON.stringify(bill.items),
            totals.taxable, totals.total_gst, totals.cgst, totals.sgst,
            totals.net_total, bill.paymentMethod || 'cash', id
        ];
        
        const result = await query(queryText, params);
        broadcast('bill-updated', result[0]);
        res.json(result[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.delete('/api/bills/:id', checkAuth, hasPermission('billing'), async (req, res) => {
    try {
        const { id } = req.params;
        await query('DELETE FROM bills WHERE id = $1', [id]);
        broadcast('bill-deleted', { id: parseInt(id) });
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ==========================================
// ADMIN PANEL API
// ==========================================

// Get all users (for admin panel)
app.get('/api/admin/users', isAdminStrict, async (req, res) => {
    try {
        // Try query with is_deleted filter first, fallback to query without it if column doesn't exist
        let result;
        try {
            result = await query(`
                SELECT id, google_id, email, name, role, allowed_tabs, permissions, 
                       account_status, phone_number, mobile_number,
                       customer_tier, wholesale_making_charge_discount_percent, wholesale_markup_percent,
                       business_name, custom_domain, logo_url, allowed_category_ids,
                       COALESCE(allowed_category_metals, '{}'::jsonb) AS allowed_category_metals,
                       kc_theme_id,
                       COALESCE(reseller_hide_prices, false) AS reseller_hide_prices,
                       COALESCE(reseller_show_live_stock, false) AS reseller_show_live_stock,
                       COALESCE(reseller_product_uploads_enabled, false) AS reseller_product_uploads_enabled,
                       COALESCE(reseller_product_edits_enabled, false) AS reseller_product_edits_enabled,
                       COALESCE(reseller_hide_shared_catalog_pdf, false) AS reseller_hide_shared_catalog_pdf,
                       COALESCE(reseller_rates_update_enabled, false) AS reseller_rates_update_enabled,
                       COALESCE(reseller_upload_slabs_enabled, false) AS reseller_upload_slabs_enabled,
                       COALESCE(reseller_erp_enabled, false) AS reseller_erp_enabled,
                       COALESCE(reseller_rfid_enabled, false) AS reseller_rfid_enabled,
                       COALESCE(reseller_digigold_enabled, false) AS reseller_digigold_enabled,
                       COALESCE(reseller_digisilver_enabled, false) AS reseller_digisilver_enabled,
                       COALESCE(reseller_enhanced_pictures_enabled, false) AS reseller_enhanced_pictures_enabled,
                       COALESCE(reseller_pricelist_enabled, false) AS reseller_pricelist_enabled,
                       COALESCE(reseller_image_search_enabled, false) AS reseller_image_search_enabled,
                       COALESCE(reseller_kumudu_stock_link_enabled, false) AS reseller_kumudu_stock_link_enabled,
                       COALESCE(reseller_storefront_website_enabled, false) AS reseller_storefront_website_enabled,
                       COALESCE(reseller_own_prices_enabled, false) AS reseller_own_prices_enabled,
                       COALESCE(reseller_invest_manage_enabled, false) AS reseller_invest_manage_enabled,
                       COALESCE(reseller_invest_enabled, false) AS reseller_invest_enabled,
                       COALESCE(reseller_slab_settings, '{}'::jsonb) AS reseller_slab_settings,
                       COALESCE(reseller_catalog_max_products, 50) AS reseller_catalog_max_products,
                       COALESCE(reseller_catalog_daily_limit, 10) AS reseller_catalog_daily_limit,
                       ${SUBSCRIPTION_COLUMNS_SQL},
                       reseller_invite_code, referred_by_user_id,
                       created_at, updated_at 
                FROM users 
                WHERE COALESCE(is_deleted, false) = false
                ORDER BY 
                    ${SUPER_ADMIN_USER_SORT_SQL},
                    role ASC,
                    created_at DESC
            `);
        } catch (colError) {
            const msg = colError.message || '';
            if (msg.includes('reseller_website_') || msg.includes('reseller_erp_from') || msg.includes('reseller_erp_trial')) {
                await ensureResellerSubscriptionColumns(pool);
                result = await query(`
                    SELECT id, google_id, email, name, role, allowed_tabs, permissions, 
                           account_status, phone_number, mobile_number,
                           customer_tier, wholesale_making_charge_discount_percent, wholesale_markup_percent,
                           business_name, custom_domain, logo_url, allowed_category_ids,
                           COALESCE(allowed_category_metals, '{}'::jsonb) AS allowed_category_metals,
                           kc_theme_id,
                           COALESCE(reseller_hide_prices, false) AS reseller_hide_prices,
                           COALESCE(reseller_product_uploads_enabled, false) AS reseller_product_uploads_enabled,
                           reseller_invite_code, referred_by_user_id,
                           created_at, updated_at 
                    FROM users 
                    WHERE COALESCE(is_deleted, false) = false
                    ORDER BY 
                        ${SUPER_ADMIN_USER_SORT_SQL},
                        role ASC,
                        created_at DESC
                `);
            } else if (msg.includes('reseller_product_uploads_enabled')) {
                await pool.query(
                    'ALTER TABLE users ADD COLUMN IF NOT EXISTS reseller_product_uploads_enabled BOOLEAN NOT NULL DEFAULT false',
                );
                result = await query(`
                    SELECT id, google_id, email, name, role, allowed_tabs, permissions, 
                           account_status, phone_number, mobile_number,
                           customer_tier, wholesale_making_charge_discount_percent, wholesale_markup_percent,
                           business_name, custom_domain, logo_url, allowed_category_ids, kc_theme_id,
                           COALESCE(reseller_hide_prices, false) AS reseller_hide_prices,
                           COALESCE(reseller_product_uploads_enabled, false) AS reseller_product_uploads_enabled,
                           reseller_invite_code, referred_by_user_id,
                           created_at, updated_at 
                    FROM users 
                    WHERE COALESCE(is_deleted, false) = false
                    ORDER BY 
                        ${SUPER_ADMIN_USER_SORT_SQL},
                        role ASC,
                        created_at DESC
                `);
            } else if (msg.includes('is_deleted')) {
                console.warn('is_deleted column not found, querying all users');
                result = await query(`
                    SELECT id, google_id, email, name, role, allowed_tabs, permissions, 
                           account_status, phone_number, mobile_number,
                           customer_tier, wholesale_making_charge_discount_percent, wholesale_markup_percent,
                           business_name, custom_domain, logo_url, allowed_category_ids, kc_theme_id,
                           COALESCE(reseller_hide_prices, false) AS reseller_hide_prices,
                           COALESCE(reseller_product_uploads_enabled, false) AS reseller_product_uploads_enabled,
                           reseller_invite_code, referred_by_user_id,
                           created_at, updated_at 
                    FROM users 
                    ORDER BY 
                        ${SUPER_ADMIN_USER_SORT_SQL},
                        role ASC,
                        created_at DESC
                `);
            } else {
                throw colError;
            }
        }
        
        // Handle NULL or undefined result - return empty array instead of crashing
        if (!result || !Array.isArray(result)) {
            return res.json([]);
        }
        
        res.json(result.map((row) => attachSubscriptionFields(row)));
    } catch (error) {
        console.error('Error fetching users:', error);
        // Return empty array on error instead of crashing (prevents 500 error)
        res.json([]);
    }
});

// Update user status/role (for admin panel)
app.post('/api/admin/users/:id/status', isAdminStrict, async (req, res) => {
    try {
        const { id } = req.params;
        const { status, role } = req.body;
        
        const updates = [];
        const params = [];
        let paramIndex = 1;
        
        if (status) {
            updates.push(`account_status = $${paramIndex++}`);
            params.push(status);
        }
        if (role) {
            updates.push(`role = $${paramIndex++}`);
            params.push(role);
        }
        
        if (updates.length === 0) {
            return res.status(400).json({ error: 'No updates provided' });
        }
        
        params.push(id);
        const result = await query(
            `UPDATE users SET ${updates.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = $${paramIndex} RETURNING *`,
            params
        );
        
        if (result.length === 0) {
            return res.status(404).json({ error: 'User not found' });
        }
        
        res.json(result[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Admin SQL query endpoint (SELECT only)
app.post('/api/admin/query', isAdminStrict, async (req, res) => {
    try {
        const { query: sqlQuery } = req.body;
        
        if (!sqlQuery || typeof sqlQuery !== 'string') {
            return res.status(400).json({ error: 'Query is required' });
        }
        
        // Security: Only allow SELECT statements
        const trimmedQuery = sqlQuery.trim().toUpperCase();
        if (!trimmedQuery.startsWith('SELECT')) {
            return res.status(403).json({ error: 'Only SELECT queries are allowed' });
        }
        
        // Block dangerous keywords
        const dangerousKeywords = ['DROP', 'DELETE', 'INSERT', 'UPDATE', 'ALTER', 'CREATE', 'TRUNCATE', 'GRANT', 'REVOKE'];
        for (const keyword of dangerousKeywords) {
            if (trimmedQuery.includes(keyword)) {
                return res.status(403).json({ error: `Query contains forbidden keyword: ${keyword}` });
            }
        }
        
        const result = await pool.query(sqlQuery);
        res.json({ rows: result.rows, rowCount: result.rowCount });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Change admin password
app.post('/api/admin/change-password', isAdminStrict, async (req, res) => {
    try {
        const { currentPassword, newPassword } = req.body;
        const bcrypt = require('bcrypt');
        
        // Get current admin user
        const adminUser = await query('SELECT * FROM admin_users WHERE username = $1', ['Gaurav']);
        
        if (adminUser.length === 0) {
            return res.status(404).json({ error: 'Admin user not found' });
        }
        
        // Verify current password
        const validPassword = await bcrypt.compare(currentPassword, adminUser[0].password_hash);
        if (!validPassword) {
            return res.status(401).json({ error: 'Current password is incorrect' });
        }
        
        // Hash and save new password
        const hashedPassword = await bcrypt.hash(newPassword, 10);
        await query('UPDATE admin_users SET password_hash = $1 WHERE username = $2', [hashedPassword, 'Gaurav']);
        
        res.json({ success: true, message: 'Password changed successfully' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ==========================================
// USER WHITELIST MANAGEMENT (Admin Only)
// Granular Permissions System v2.0
// ==========================================

// Available permission modules
const PERMISSION_MODULES = [
    'billing',      // Billing tab
    'products',     // Products & Stock tab
    'customers',    // CRM / Customers tab
    'rol',          // ROL Management tab
    'quotations',   // Quotations tab
    'salesbill',    // Sales Bill tab
    'salesreturn',  // Sales Return tab
    'billhistory',  // Bill History tab
    'ledger',       // Ledger tab
    'styles',       // Style Master tab
    'pv',           // Purchase Voucher / Stock-In tab
    'tagsplit',     // Tag Split/Merge tab
    'tagsearch',    // Tag Search tab
    'floor',        // Floor Management tab
    'reports'       // Reports tab
];

// Get available permission modules (for frontend)
app.get('/api/admin/permission-modules', isAdminStrict, (req, res) => {
    res.json({
        modules: PERMISSION_MODULES,
        moduleGroups: {
            'Sales & Billing': ['billing', 'salesbill', 'salesreturn', 'quotations', 'billhistory'],
            'Inventory': ['products', 'pv', 'tagsplit', 'tagsearch', 'floor'],
            'CRM & Finance': ['customers', 'ledger'],
            'Management': ['rol', 'styles', 'reports']
        }
    });
});

// Add user to whitelist (pre-approve email) with permissions
app.post('/api/admin/add-user', isAdminStrict, async (req, res) => {
    try {
        const { email, name, role, allowed_tabs, permissions: requestPermissions } = req.body;
        
        if (!email) {
            return res.status(400).json({ error: 'Email is required' });
        }
        
        // Validate email format
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!emailRegex.test(email)) {
            return res.status(400).json({ error: 'Invalid email format' });
        }
        
        // Check if user already exists
        const existingUser = await query('SELECT * FROM users WHERE email = $1', [email.toLowerCase()]);
        if (existingUser.length > 0) {
            return res.status(409).json({ error: 'User with this email already exists' });
        }
        
        // Validate role
        const validRoles = ['employee', 'admin'];
        const userRole = validRoles.includes(role) ? role : 'employee';
        
        // Set default permissions based on role
        let userAllowedTabs = allowed_tabs;
        if (!userAllowedTabs || !Array.isArray(userAllowedTabs) || userAllowedTabs.length === 0) {
            // Default: Admin gets all, Employee gets billing only
            userAllowedTabs = userRole === 'admin' ? ['all'] : ['billing'];
        }
        
        // Validate allowed_tabs values
        const validTabs = ['all', ...PERMISSION_MODULES];
        userAllowedTabs = userAllowedTabs.filter(tab => validTabs.includes(tab));
        if (userAllowedTabs.length === 0) {
            userAllowedTabs = ['billing']; // Fallback to billing
        }
        
        // Build permissions JSON - merge with request permissions (for no2_access)
        const permissions = {
            all: userAllowedTabs.includes('all'),
            modules: userAllowedTabs.includes('all') ? ['*'] : userAllowedTabs,
            ...(requestPermissions || {}) // Merge custom permissions like no2_access
        };
        
        // Insert new user with permissions
        const result = await query(
            `INSERT INTO users (email, name, role, account_status, allowed_tabs, permissions, created_at) 
             VALUES ($1, $2, $3, $4, $5, $6, CURRENT_TIMESTAMP) RETURNING *`,
            [email.toLowerCase(), name || 'New User', userRole, 'active', userAllowedTabs, JSON.stringify(permissions)]
        );
        
        console.log(`✅ User whitelisted by admin: ${email} (Role: ${userRole}, Tabs: ${userAllowedTabs.join(', ')})`);
        
        res.json({ 
            success: true, 
            message: `User ${email} added to whitelist successfully`,
            user: result[0]
        });
    } catch (error) {
        console.error('Error adding user:', error);
        res.status(500).json({ error: error.message });
    }
});

// Update existing user (full edit)
app.put('/api/admin/users/:id', isAdminStrict, async (req, res) => {
    try {
        const { id } = req.params;
        const {
            name,
            role,
            account_status,
            allowed_tabs,
            permissions,
            customer_tier,
            wholesale_making_charge_discount_percent,
            wholesale_markup_percent,
            mobile_number,
            business_name,
            custom_domain,
            logo_url,
            allowed_category_ids,
            kc_theme_id,
            reseller_hide_prices,
            reseller_invite_code,
        } = req.body;
        
        // Check if user exists
        const existingUser = await query('SELECT * FROM users WHERE id = $1', [id]);
        if (existingUser.length === 0) {
            return res.status(404).json({ error: 'User not found' });
        }
        
        const user = existingUser[0];
        
        // Prevent modifying super admin's role or permissions
        if (isSuperAdmin(user.email)) {
            // Only allow name update for super admin
            if (role && role !== 'admin') {
                return res.status(403).json({ error: 'Cannot change Super Admin role' });
            }
            if (allowed_tabs && !allowed_tabs.includes('all')) {
                return res.status(403).json({ error: 'Cannot restrict Super Admin permissions' });
            }
        }
        
        // Build update query dynamically
        const updates = [];
        const params = [];
        let paramIndex = 1;
        
        if (name !== undefined) {
            updates.push(`name = $${paramIndex++}`);
            params.push(name);
        }
        
        if (role !== undefined) {
            const validRoles = ['employee', 'admin'];
            if (validRoles.includes(role)) {
                updates.push(`role = $${paramIndex++}`);
                params.push(role);
            }
        }
        
        if (account_status !== undefined) {
            const validStatuses = ['active', 'pending', 'suspended', 'rejected'];
            if (validStatuses.includes(account_status)) {
                updates.push(`account_status = $${paramIndex++}`);
                params.push(account_status);
            }
        }

        if (customer_tier !== undefined) {
            const validTiers = ['ADMIN', 'B2C_CUSTOMER', 'B2B_WHOLESALE', 'RESELLER'];
            const t = String(customer_tier).toUpperCase();
            if (validTiers.includes(t)) {
                updates.push(`customer_tier = $${paramIndex++}`);
                params.push(t);
            }
        }
        if (wholesale_making_charge_discount_percent !== undefined) {
            const n = Number(wholesale_making_charge_discount_percent);
            if (!Number.isNaN(n)) {
                updates.push(`wholesale_making_charge_discount_percent = $${paramIndex++}`);
                params.push(Math.max(-100, Math.min(100, n)));
            }
        }
        if (wholesale_markup_percent !== undefined) {
            const n = Number(wholesale_markup_percent);
            if (!Number.isNaN(n)) {
                updates.push(`wholesale_markup_percent = $${paramIndex++}`);
                params.push(Math.max(-100, Math.min(100, n)));
            }
        }
        if (mobile_number !== undefined) {
            if (mobile_number === null || String(mobile_number).trim() === '') {
                updates.push(`mobile_number = $${paramIndex++}`);
                params.push(null);
            } else {
                const digits = normalizeStoredMobile(mobile_number);
                if (digits.length === 10) {
                    updates.push(`mobile_number = $${paramIndex++}`);
                    params.push(digits);
                }
            }
        }

        if (business_name !== undefined) {
            const b =
                business_name === null || business_name === ''
                    ? null
                    : String(business_name).trim().slice(0, 255);
            updates.push(`business_name = $${paramIndex++}`);
            params.push(b || null);
        }
        if (custom_domain !== undefined) {
            const raw =
                custom_domain === null || custom_domain === ''
                    ? ''
                    : String(custom_domain).trim();
            const normalized = raw
                ? raw
                      .replace(/^https?:\/\//i, '')
                      .split('/')[0]
                      .split(':')[0]
                      .toLowerCase()
                : null;
            if (normalized) {
                const clash = await query(
                    `SELECT id FROM users WHERE id <> $1 AND LOWER(TRIM(custom_domain)) = $2`,
                    [parseInt(String(id), 10), normalized],
                );
                if (clash.length > 0) {
                    return res.status(409).json({ error: 'custom_domain already in use' });
                }
            }
            updates.push(`custom_domain = $${paramIndex++}`);
            params.push(normalized);
        }
        if (logo_url !== undefined) {
            const u =
                logo_url === null || logo_url === ''
                    ? null
                    : String(logo_url).trim().slice(0, 2048);
            updates.push(`logo_url = $${paramIndex++}`);
            params.push(u);
        }
        if (allowed_category_ids !== undefined) {
            let ids = allowed_category_ids;
            if (!Array.isArray(ids)) ids = [];
            let ints = [...new Set(ids.map((x) => parseInt(String(x), 10)).filter((n) => !Number.isNaN(n)))];
            if (ints.length) {
                const peerUnion = new Set(ints);
                await unionPublishedStylePeers(query, peerUnion);
                const metalsDraft = parseAllowedCategoryMetals(req.body.allowed_category_metals);
                const expanded = await expandResellerAllowedCategoryScope(query, [...peerUnion], metalsDraft);
                ints = expanded.ids?.length
                    ? [...new Set(expanded.ids)]
                    : [...peerUnion].sort((a, b) => a - b);
            }
            updates.push(`allowed_category_ids = $${paramIndex++}`);
            params.push(ints.length ? ints : null);
        }
        if (req.body.allowed_category_metals !== undefined) {
            const parsed = parseAllowedCategoryMetals(req.body.allowed_category_metals);
            updates.push(`allowed_category_metals = $${paramIndex++}::jsonb`);
            params.push(JSON.stringify(parsed));
        }

        if (reseller_hide_prices !== undefined) {
            updates.push(`reseller_hide_prices = $${paramIndex++}`);
            params.push(!!reseller_hide_prices);
        }

        if (req.body.reseller_show_live_stock !== undefined) {
            updates.push(`reseller_show_live_stock = $${paramIndex++}`);
            params.push(!!req.body.reseller_show_live_stock);
        }

        if (req.body.reseller_product_uploads_enabled !== undefined) {
            updates.push(`reseller_product_uploads_enabled = $${paramIndex++}`);
            params.push(!!req.body.reseller_product_uploads_enabled);
        }

        if (req.body.reseller_product_edits_enabled !== undefined) {
            updates.push(`reseller_product_edits_enabled = $${paramIndex++}`);
            params.push(!!req.body.reseller_product_edits_enabled);
        }

        if (req.body.reseller_own_prices_enabled !== undefined) {
            updates.push(`reseller_own_prices_enabled = $${paramIndex++}`);
            params.push(!!req.body.reseller_own_prices_enabled);
        }

        if (req.body.reseller_hide_shared_catalog_pdf !== undefined) {
            updates.push(`reseller_hide_shared_catalog_pdf = $${paramIndex++}`);
            params.push(!!req.body.reseller_hide_shared_catalog_pdf);
        }

        if (req.body.reseller_rates_update_enabled !== undefined) {
            updates.push(`reseller_rates_update_enabled = $${paramIndex++}`);
            params.push(!!req.body.reseller_rates_update_enabled);
        }

        if (req.body.reseller_upload_slabs_enabled !== undefined) {
            updates.push(`reseller_upload_slabs_enabled = $${paramIndex++}`);
            params.push(!!req.body.reseller_upload_slabs_enabled);
        }

        if (req.body.reseller_erp_enabled !== undefined) {
            updates.push(`reseller_erp_enabled = $${paramIndex++}`);
            params.push(!!req.body.reseller_erp_enabled);
        }

        if (req.body.reseller_rfid_enabled !== undefined) {
            updates.push(`reseller_rfid_enabled = $${paramIndex++}`);
            params.push(!!req.body.reseller_rfid_enabled);
        }

        if (req.body.reseller_digi_enabled !== undefined) {
            const on = !!req.body.reseller_digi_enabled;
            updates.push(`reseller_digigold_enabled = $${paramIndex++}`);
            params.push(on);
            updates.push(`reseller_digisilver_enabled = $${paramIndex++}`);
            params.push(on);
        } else {
            if (req.body.reseller_digigold_enabled !== undefined || req.body.reseller_digisilver_enabled !== undefined) {
                const on =
                    req.body.reseller_digigold_enabled !== undefined &&
                    req.body.reseller_digisilver_enabled !== undefined
                        ? !!req.body.reseller_digigold_enabled || !!req.body.reseller_digisilver_enabled
                        : !!(req.body.reseller_digigold_enabled ?? req.body.reseller_digisilver_enabled);
                updates.push(`reseller_digigold_enabled = $${paramIndex++}`);
                params.push(on);
                updates.push(`reseller_digisilver_enabled = $${paramIndex++}`);
                params.push(on);
            }
        }

        if (req.body.reseller_enhanced_pictures_enabled !== undefined) {
            updates.push(`reseller_enhanced_pictures_enabled = $${paramIndex++}`);
            params.push(!!req.body.reseller_enhanced_pictures_enabled);
        }

        if (req.body.reseller_pricelist_enabled !== undefined) {
            updates.push(`reseller_pricelist_enabled = $${paramIndex++}`);
            params.push(!!req.body.reseller_pricelist_enabled);
        }

        if (req.body.reseller_image_search_enabled !== undefined) {
            updates.push(`reseller_image_search_enabled = $${paramIndex++}`);
            params.push(!!req.body.reseller_image_search_enabled);
        }

        if (req.body.reseller_kumudu_stock_link_enabled !== undefined) {
            updates.push(`reseller_kumudu_stock_link_enabled = $${paramIndex++}`);
            params.push(!!req.body.reseller_kumudu_stock_link_enabled);
        }

        if (req.body.reseller_storefront_website_enabled !== undefined) {
            updates.push(`reseller_storefront_website_enabled = $${paramIndex++}`);
            params.push(!!req.body.reseller_storefront_website_enabled);
        }

        const subParamIndex = { value: paramIndex };
        applySubscriptionBody(req.body, updates, params, subParamIndex);
        paramIndex = subParamIndex.value;

        if (req.body.reseller_invest_manage_enabled !== undefined) {
            updates.push(`reseller_invest_manage_enabled = $${paramIndex++}`);
            params.push(!!req.body.reseller_invest_manage_enabled);
        }

        if (req.body.reseller_invest_enabled !== undefined) {
            updates.push(`reseller_invest_enabled = $${paramIndex++}`);
            params.push(!!req.body.reseller_invest_enabled);
        }

        if (req.body.reseller_slab_settings !== undefined) {
            const parsed = parseResellerSlabSettingsServer(req.body.reseller_slab_settings);
            updates.push(`reseller_slab_settings = $${paramIndex++}::jsonb`);
            params.push(JSON.stringify(parsed));
        }

        if (req.body.reseller_catalog_max_products !== undefined) {
            const n = parseInt(String(req.body.reseller_catalog_max_products), 10);
            updates.push(`reseller_catalog_max_products = $${paramIndex++}`);
            params.push(Number.isFinite(n) ? Math.max(0, Math.min(PLATFORM_MAX_PRODUCTS, n)) : 50);
        }

        if (req.body.reseller_catalog_daily_limit !== undefined) {
            const n = parseInt(String(req.body.reseller_catalog_daily_limit), 10);
            updates.push(`reseller_catalog_daily_limit = $${paramIndex++}`);
            params.push(Number.isFinite(n) ? Math.max(0, Math.min(1000, n)) : 10);
        }

        if (req.body.reseller_shared_catalog_otp_enabled !== undefined) {
            updates.push(`reseller_shared_catalog_otp_enabled = $${paramIndex++}`);
            params.push(!!req.body.reseller_shared_catalog_otp_enabled);
        }
        if (req.body.reseller_sms_provider !== undefined) {
            updates.push(`reseller_sms_provider = $${paramIndex++}`);
            params.push(String(req.body.reseller_sms_provider ?? '').trim().slice(0, 32));
        }
        const adminResellerO3Key = req.body.reseller_o3sms_api_key;
        if (adminResellerO3Key !== undefined) {
            const val = String(adminResellerO3Key ?? '').trim();
            if (val && !val.includes('•')) {
                updates.push(`reseller_o3sms_api_key = $${paramIndex++}`);
                params.push(val);
            }
        }
        if (req.body.reseller_o3sms_sender_id !== undefined) {
            updates.push(`reseller_o3sms_sender_id = $${paramIndex++}`);
            params.push(String(req.body.reseller_o3sms_sender_id ?? '').trim().slice(0, 16));
        }
        if (req.body.reseller_o3sms_route !== undefined) {
            updates.push(`reseller_o3sms_route = $${paramIndex++}`);
            params.push(String(req.body.reseller_o3sms_route ?? '2').trim().slice(0, 8));
        }
        if (req.body.reseller_o3sms_dlt_template_id !== undefined) {
            updates.push(`reseller_o3sms_dlt_template_id = $${paramIndex++}`);
            params.push(String(req.body.reseller_o3sms_dlt_template_id ?? '').trim().slice(0, 64));
        }
        if (req.body.reseller_o3sms_message_template !== undefined) {
            updates.push(`reseller_o3sms_message_template = $${paramIndex++}`);
            params.push(String(req.body.reseller_o3sms_message_template ?? '').trim());
        }

        if (reseller_invite_code !== undefined) {
            const tierForCode = String(
                customer_tier !== undefined ? customer_tier : user.customer_tier || '',
            ).toUpperCase();
            if (tierForCode !== 'RESELLER' && String(user.customer_tier || '').toUpperCase() !== 'RESELLER') {
                return res.status(400).json({
                    error: 'reseller_invite_code can only be set for RESELLER accounts',
                });
            }
            if (reseller_invite_code === null || reseller_invite_code === '') {
                updates.push(`reseller_invite_code = $${paramIndex++}`);
                params.push(null);
            } else {
                const normalizedCode = normalizeResellerInviteCode(reseller_invite_code);
                if (!normalizedCode || normalizedCode.length < 3) {
                    return res.status(400).json({
                        error: 'Invite code must be at least 3 characters (letters, numbers, hyphen)',
                    });
                }
                const clash = await query(
                    `SELECT id FROM users WHERE id <> $1 AND UPPER(TRIM(reseller_invite_code)) = $2`,
                    [parseInt(String(id), 10), normalizedCode],
                );
                if (clash.length > 0) {
                    return res.status(409).json({ error: 'reseller_invite_code already in use' });
                }
                updates.push(`reseller_invite_code = $${paramIndex++}`);
                params.push(normalizedCode);
            }
        }

        if (kc_theme_id !== undefined) {
            const tierNow = String(user.customer_tier || '').toUpperCase();
            if (tierNow === 'RESELLER') {
                if (kc_theme_id === null || kc_theme_id === '') {
                    updates.push(`kc_theme_id = $${paramIndex++}`);
                    params.push(null);
                } else {
                    const tid = String(kc_theme_id).trim();
                    if (!VALID_KC_THEME_IDS.has(tid)) {
                        return res.status(400).json({ error: 'Invalid kc_theme_id' });
                    }
                    updates.push(`kc_theme_id = $${paramIndex++}`);
                    params.push(tid);
                }
            }
        }
        
        // Handle permissions update - merge logic to avoid duplicate column assignment
        let finalPermissions = user.permissions || {};
        
        if (allowed_tabs !== undefined && Array.isArray(allowed_tabs)) {
            // Validate allowed_tabs values
            const validTabs = ['all', ...PERMISSION_MODULES];
            const cleanTabs = allowed_tabs.filter(tab => validTabs.includes(tab));
            
            if (cleanTabs.length > 0) {
                updates.push(`allowed_tabs = $${paramIndex++}`);
                params.push(cleanTabs);
                
                // Merge permissions instead of overwriting (preserve no2_access and other custom permissions)
                finalPermissions = {
                    ...finalPermissions, // Preserve existing permissions (like no2_access)
                    all: cleanTabs.includes('all'),
                    modules: cleanTabs.includes('all') ? ['*'] : cleanTabs
                };
            }
        }
        
        // Handle explicit permissions update separately (for no2_access and other custom permissions)
        if (permissions !== undefined && typeof permissions === 'object') {
            // Merge with existing permissions instead of overwriting
            finalPermissions = {
                ...finalPermissions,
                ...permissions // Merge new permissions (preserves no2_access if sent)
            };
        }
        
        // Only add permissions to SET clause once if it was modified
        if (allowed_tabs !== undefined || (permissions !== undefined && typeof permissions === 'object')) {
            updates.push(`permissions = $${paramIndex++}`);
            params.push(JSON.stringify(finalPermissions));
        }
        
        if (updates.length === 0) {
            return res.status(400).json({ error: 'No valid fields to update' });
        }
        
        updates.push(`updated_at = CURRENT_TIMESTAMP`);
        params.push(id);
        
        const queryText = `UPDATE users SET ${updates.join(', ')} WHERE id = $${paramIndex} RETURNING *`;
        let result;
        try {
            result = await query(queryText, params);
        } catch (updateErr) {
            const umsg = updateErr.message || '';
            if (umsg.includes('reseller_storefront_website_enabled')) {
                await pool.query(
                    'ALTER TABLE users ADD COLUMN IF NOT EXISTS reseller_storefront_website_enabled BOOLEAN NOT NULL DEFAULT false',
                );
                result = await query(queryText, params);
            } else if (umsg.includes('reseller_website_') || umsg.includes('reseller_erp_from') || umsg.includes('reseller_erp_trial')) {
                await ensureResellerSubscriptionColumns(pool);
                result = await query(queryText, params);
            } else if (umsg.includes('reseller_product_uploads_enabled')) {
                await pool.query(
                    'ALTER TABLE users ADD COLUMN IF NOT EXISTS reseller_product_uploads_enabled BOOLEAN NOT NULL DEFAULT false',
                );
                result = await query(queryText, params);
            } else if (umsg.includes('reseller_kumudu_stock_link_enabled')) {
                await pool.query(
                    'ALTER TABLE users ADD COLUMN IF NOT EXISTS reseller_kumudu_stock_link_enabled BOOLEAN NOT NULL DEFAULT false',
                );
                result = await query(queryText, params);
            } else {
                throw updateErr;
            }
        }

        if (result?.[0]?.reseller_kumudu_stock_link_enabled) {
            try {
                await ensureKumuduSchema(pool);
                await provisionResellerKumuduLink(query, result[0]);
            } catch (e) {
                console.warn('kumudu provision after admin save:', e.message);
            }
        }
        
        console.log(`📝 User updated: ${user.email} (ID: ${id})`);
        
        res.json({ success: true, user: result[0] });
    } catch (error) {
        console.error('Error updating user:', error);
        if (error.code === '23505' && String(error.message || error.detail || '').includes('mobile_number')) {
            return res.status(409).json({
                error: 'This mobile number is already registered with another account.',
            });
        }
        res.status(500).json({ error: error.message });
    }
});

function resellerLogoUploadMiddleware(req, res, next) {
    uploadResellerLogo.single('logo')(req, res, (error) => {
        if (!error) return next();
        if (error.code === 'LIMIT_FILE_SIZE') {
            return res.status(400).json({ error: 'Image too large. Maximum size is 5 MB.' });
        }
        return res.status(400).json({ error: error.message || 'Invalid logo file' });
    });
}

app.post(
    '/api/admin/users/:id/reseller-logo',
    adminLimiter,
    checkAuth,
    isAdminStrict,
    resellerLogoUploadMiddleware,
    async (req, res) => {
        try {
            const userId = parseInt(String(req.params.id || ''), 10);
            if (!userId || Number.isNaN(userId)) {
                return res.status(400).json({ error: 'Invalid user id' });
            }
            if (!req.file?.filename) {
                return res.status(400).json({ error: 'logo file required (field name: logo)' });
            }
            const baseUrl = getPublicApiBaseUrl();
            const logoUrl = `${baseUrl}/uploads/reseller_logos/${req.file.filename}`;
            await query(
                'UPDATE users SET logo_url = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2 RETURNING id',
                [logoUrl, userId],
            );
            res.json({ success: true, logo_url: logoUrl });
        } catch (error) {
            console.error('reseller-logo upload:', error);
            res.status(500).json({ error: error.message });
        }
    },
);

// Remove user from whitelist (revoke access)
app.delete('/api/admin/users/:id', isAdminStrict, async (req, res) => {
    try {
        const { id } = req.params;
        
        // Validate ID is a number
        const userId = parseInt(id);
        if (isNaN(userId)) {
            return res.status(400).json({ error: 'Invalid user ID' });
        }
        
        // Check if user exists and get details
        const userResult = await query('SELECT * FROM users WHERE id = $1', [userId]);
        
        if (userResult.length === 0) {
            return res.status(404).json({ error: 'User not found' });
        }
        
        const user = userResult[0];
        
        // Prevent deleting super admin
        if (isSuperAdmin(user.email)) {
            return res.status(403).json({ error: 'Cannot delete Super Admin account' });
        }
        
        // Prevent admin from deleting themselves
        if (req.user && req.user.id === userId) {
            return res.status(403).json({ error: 'Cannot delete your own account' });
        }
        
        // Delete the user
        await query('DELETE FROM users WHERE id = $1', [userId]);
        
        console.log(`🗑️ User removed from whitelist: ${user.email} (ID: ${userId})`);
        res.json({ success: true, message: `User ${user.email} removed successfully` });
    } catch (error) {
        console.error('Error deleting user:', error);
        res.status(500).json({ error: error.message });
    }
});

// Update user allowed tabs (legacy endpoint, kept for compatibility)
app.put('/api/admin/users/:id/tabs', isAdminStrict, async (req, res) => {
    try {
        const { id } = req.params;
        const { allowedTabs } = req.body;
        
        if (!Array.isArray(allowedTabs)) {
            return res.status(400).json({ error: 'allowedTabs must be an array' });
        }
        
        // Check if user exists
        const existingUser = await query('SELECT * FROM users WHERE id = $1', [id]);
        if (existingUser.length === 0) {
            return res.status(404).json({ error: 'User not found' });
        }
        
        // Prevent restricting super admin
        if (isSuperAdmin(existingUser[0].email) && !allowedTabs.includes('all')) {
            return res.status(403).json({ error: 'Cannot restrict Super Admin permissions' });
        }
        
        // Validate and clean tabs
        const validTabs = ['all', ...PERMISSION_MODULES];
        const cleanTabs = allowedTabs.filter(tab => validTabs.includes(tab));
        
        // Build permissions JSON
        const permissions = {
            all: cleanTabs.includes('all'),
            modules: cleanTabs.includes('all') ? ['*'] : cleanTabs
        };
        
        const result = await query(
            'UPDATE users SET allowed_tabs = $1, permissions = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $3 RETURNING *',
            [cleanTabs, JSON.stringify(permissions), id]
        );
        
        res.json({ success: true, user: result[0] });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ==========================================
// RATES API
// ==========================================

app.get('/api/rates', checkAuth, async (req, res) => {
    try {
        const result = await query('SELECT * FROM rates ORDER BY updated_at DESC LIMIT 1');
        res.json(result[0] || { gold: 7500, silver: 156, platinum: 3500 });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/rates', checkAuth, async (req, res) => {
    try {
        const { gold, silver, platinum } = req.body;
        
        const queryText = `UPDATE rates SET gold = $1, silver = $2, platinum = $3, updated_at = CURRENT_TIMESTAMP
        WHERE id = (SELECT id FROM rates ORDER BY updated_at DESC LIMIT 1)
        RETURNING *`;
        
        const result = await query(queryText, [gold, silver, platinum]);
        broadcast('rates-updated', result[0]);
        res.json(result[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// PUT route for rates (same as POST, for RESTful API compatibility)
app.put('/api/rates', checkAuth, async (req, res) => {
    try {
        const { gold, silver, platinum } = req.body;
        
        const queryText = `UPDATE rates SET gold = $1, silver = $2, platinum = $3, updated_at = CURRENT_TIMESTAMP
        WHERE id = (SELECT id FROM rates ORDER BY updated_at DESC LIMIT 1)
        RETURNING *`;
        
        const result = await query(queryText, [gold, silver, platinum]);
        broadcast('rates-updated', result[0]);
        res.json(result[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ==========================================
// LEDGER TRANSACTIONS API
// ==========================================

app.get('/api/ledger/transactions', checkAuth, hasPermission('ledger'), async (req, res) => {
    try {
        const { customerId, type, startDate, endDate } = req.query;
        
        let queryText = 'SELECT * FROM ledger_transactions WHERE 1=1';
        const params = [];
        let paramCount = 1;
        
        if (customerId) {
            queryText += ` AND customer_id = $${paramCount++}`;
            params.push(customerId);
        }
        if (type) {
            queryText += ` AND transaction_type = $${paramCount++}`;
            params.push(type);
        }
        if (startDate) {
            queryText += ` AND DATE(date) >= $${paramCount++}`;
            params.push(startDate);
        }
        if (endDate) {
            queryText += ` AND DATE(date) <= $${paramCount++}`;
            params.push(endDate);
        }
        
        queryText += ' ORDER BY date DESC';
        
        const result = await query(queryText, params);
        res.json(result);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/ledger/transactions', checkAuth, hasPermission('ledger'), async (req, res) => {
    try {
        const transaction = req.body;
        
        const queryText = `INSERT INTO ledger_transactions (
            customer_id, transaction_type, amount, description, date, cash_type, is_restricted, payment_method, reference, customer_name, customer_mobile, bill_no
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING *`;
        
        const params = [
            transaction.customerId || null, transaction.transactionType,
            transaction.amount, transaction.description, transaction.date || new Date(),
            transaction.cashType || null, transaction.isRestricted || false,
            transaction.paymentMethod || 'Cash', transaction.reference || '',
            transaction.customerName || '', transaction.customerMobile || '',
            transaction.billNo || ''
        ];
        
        const result = await query(queryText, params);
        
        // Sync to Tally if enabled
        try {
            const tallyService = new TallySyncService();
            await tallyService.initialize();
            if (tallyService.shouldAutoSync()) {
                const transactionType = transaction.transactionType;
                if (['Cash Received', 'Cash Paid', 'Cash Transfer'].includes(transactionType)) {
                    await tallyService.syncCashEntry(result[0], true);
                } else if (['Payment Received', 'Payment Made', 'Receipt', 'Payment'].includes(transactionType)) {
                    await tallyService.syncPaymentReceipt(result[0], true);
                }
            }
        } catch (tallyError) {
            console.error('Tally sync error (non-blocking):', tallyError);
        }
        
        res.json(result[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ==========================================
// PURCHASE VOUCHERS API
// ==========================================

app.get('/api/purchase-vouchers', checkAuth, async (req, res) => {
    try {
        const { pvNo } = req.query;
        
        let queryText = 'SELECT * FROM purchase_vouchers WHERE 1=1';
        const params = [];
        
        if (pvNo) {
            queryText += ' AND pv_no = $1';
            params.push(pvNo);
        }
        
        queryText += ' ORDER BY date DESC';
        
        const result = await query(queryText, params);
        res.json(result);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/purchase-vouchers', checkAuth, async (req, res) => {
    try {
        const pv = req.body;
        
        const queryText = `INSERT INTO purchase_vouchers (
            pv_no, supplier_name, items, total
        ) VALUES ($1, $2, $3, $4) RETURNING *`;
        
        const params = [
            pv.pvNo, pv.supplierName || '', JSON.stringify(pv.items), pv.total || 0
        ];
        
        const result = await query(queryText, params);
        
        // Sync to Tally if enabled
        try {
            const tallyService = new TallySyncService();
            await tallyService.initialize();
            if (tallyService.shouldAutoSync()) {
                await tallyService.syncPurchaseVoucher(result[0], true);
            }
        } catch (tallyError) {
            console.error('Tally sync error (non-blocking):', tallyError);
        }
        
        res.json(result[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ==========================================
// ROL DATA API
// ==========================================

app.get('/api/rol', checkAuth, async (req, res) => {
    try {
        const { barcode, styleCode } = req.query;
        
        let queryText = 'SELECT * FROM rol_data WHERE 1=1';
        const params = [];
        let paramCount = 1;
        
        if (barcode) {
            queryText += ` AND barcode = $${paramCount++}`;
            params.push(barcode);
        }
        if (styleCode) {
            queryText += ` AND barcode IN (SELECT barcode FROM products WHERE style_code = $${paramCount++})`;
            params.push(styleCode);
        }
        
        const result = await query(queryText, params);
        res.json(result);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/rol', checkAuth, async (req, res) => {
    try {
        const rolData = req.body;
        
        const queryText = `INSERT INTO rol_data (barcode, rol, available)
        VALUES ($1, $2, $3)
        ON CONFLICT (barcode) DO UPDATE SET
            rol = EXCLUDED.rol,
            available = EXCLUDED.available,
            updated_at = CURRENT_TIMESTAMP
        RETURNING *`;
        
        const params = [rolData.barcode, rolData.rol || 0, rolData.available || 0];
        
        const result = await query(queryText, params);
        res.json(result[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.put('/api/rol/:barcode', checkAuth, async (req, res) => {
    try {
        const { barcode } = req.params;
        const { rol, available } = req.body;
        
        const queryText = `UPDATE rol_data SET
            rol = $1, available = $2, updated_at = CURRENT_TIMESTAMP
        WHERE barcode = $3 RETURNING *`;
        
        const result = await query(queryText, [rol, available, barcode]);
        res.json(result[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ==========================================
// SALES RETURNS API
// ==========================================

app.get('/api/sales-returns', checkAuth, async (req, res) => {
    try {
        const result = await query('SELECT * FROM sales_returns ORDER BY date DESC');
        res.json(result);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/sales-returns/:id', checkAuth, async (req, res) => {
    try {
        const { id } = req.params;
        const result = await query('SELECT * FROM sales_returns WHERE id = $1', [id]);
        if (result.length === 0) {
            return res.status(404).json({ error: 'Sales return not found' });
        }
        res.json(result[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/sales-returns', checkAuth, async (req, res) => {
    try {
        const salesReturn = req.body;
        
        const queryText = `INSERT INTO sales_returns (
            ssr_no, bill_id, bill_no, quotation_id, customer_id, customer_name, customer_mobile,
            items, total, gst, cgst, sgst, net_total, reason, remarks
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) RETURNING *`;
        
        const params = [
            salesReturn.ssrNo, salesReturn.billId, salesReturn.billNo, salesReturn.quotationId,
            salesReturn.customerId, salesReturn.customerName, salesReturn.customerMobile,
            JSON.stringify(salesReturn.items), salesReturn.total,
            salesReturn.gst || 0, salesReturn.cgst || 0, salesReturn.sgst || 0,
            salesReturn.netTotal, salesReturn.reason || '', salesReturn.remarks || ''
        ];
        
        const result = await query(queryText, params);
        broadcast('sales-return-created', result[0]);
        
        // Add to ledger as negative transaction
        await query(`
            INSERT INTO ledger_transactions (
                customer_id, transaction_type, amount, description, date,
                customer_name, customer_mobile, reference, bill_no
            ) VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP, $5, $6, $7, $8)
        `, [
            salesReturn.customerId,
            'Sales Return',
            -Math.abs(salesReturn.netTotal),
            `Sales Return ${salesReturn.ssrNo} - ${salesReturn.reason || 'Product Return'}`,
            salesReturn.customerName,
            salesReturn.customerMobile,
            salesReturn.ssrNo,
            salesReturn.billNo
        ]);
        
        // Sync to Tally if enabled
        try {
            const tallyService = new TallySyncService();
            await tallyService.initialize();
            if (tallyService.shouldAutoSync()) {
                await tallyService.syncSalesReturn(result[0], true);
            }
        } catch (tallyError) {
            console.error('Tally sync error (non-blocking):', tallyError);
        }
        
        res.json(result[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ==========================================
// USER MANAGEMENT API (Whitelist-Based - No Passwords)
// Users authenticate via Google OAuth only
// ==========================================

// Get all whitelisted users
app.get('/api/users', isAdminStrict, async (req, res) => {
    try {
        const result = await query(`
            SELECT id, email, name, role, allowed_tabs, account_status, created_at, updated_at 
            FROM users 
            ORDER BY created_at DESC
        `);
        res.json(result);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Add user to whitelist (Google OAuth - no password)
app.post('/api/users', isAdminStrict, async (req, res) => {
    try {
        const { email, name, role, allowedTabs } = req.body;
        
        // Validate email
        if (!email || !email.trim()) {
            return res.status(400).json({ error: 'Email is required' });
        }
        
        const emailLower = email.toLowerCase().trim();
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!emailRegex.test(emailLower)) {
            return res.status(400).json({ error: 'Invalid email format' });
        }
        
        // Check if user already exists
        const existing = await query('SELECT * FROM users WHERE email = $1', [emailLower]);
        if (existing.length > 0) {
            return res.status(409).json({ error: 'User with this email already exists' });
        }
        
        // Validate role
        const validRoles = ['admin', 'employee'];
        const userRole = role && validRoles.includes(role.toLowerCase()) ? role.toLowerCase() : 'employee';
        
        // Insert new whitelisted user (no password - Google OAuth only)
        const result = await query(`
            INSERT INTO users (email, name, role, allowed_tabs, account_status, created_at, updated_at)
            VALUES ($1, $2, $3, $4, 'active', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP) 
            RETURNING id, email, name, role, allowed_tabs, account_status, created_at
        `, [emailLower, name || 'New User', userRole, allowedTabs || ['all']]);
        
        console.log(`✅ User whitelisted: ${emailLower} (Role: ${userRole})`);
        broadcast('user-created', result[0]);
        res.json({ success: true, user: result[0] });
    } catch (error) {
        console.error('Error creating user:', error);
        res.status(500).json({ error: error.message });
    }
});

// Update user (role, name, tabs, status)
app.put('/api/users/:id', isAdminStrict, async (req, res) => {
    try {
        const { id } = req.params;
        const { email, name, role, allowedTabs, accountStatus } = req.body;
        
        // Prevent editing super admin email
        const existingUser = await query('SELECT * FROM users WHERE id = $1', [id]);
        if (existingUser.length === 0) {
            return res.status(404).json({ error: 'User not found' });
        }
        
        if (isSuperAdmin(existingUser[0].email) && email && !isSuperAdmin(email)) {
            return res.status(403).json({ error: 'Cannot change super admin email' });
        }
        
        // Validate role
        const validRoles = ['admin', 'employee'];
        const userRole = role && validRoles.includes(role.toLowerCase()) ? role.toLowerCase() : existingUser[0].role;
        
        const result = await query(`
            UPDATE users SET 
                name = COALESCE($1, name),
                role = $2,
                allowed_tabs = COALESCE($3, allowed_tabs),
                account_status = COALESCE($4, account_status),
                updated_at = CURRENT_TIMESTAMP
            WHERE id = $5 
            RETURNING id, email, name, role, allowed_tabs, account_status
        `, [name, userRole, allowedTabs, accountStatus, id]);
        
        broadcast('user-updated', result[0]);
        res.json({ success: true, user: result[0] });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Remove user from whitelist
app.delete('/api/users/:id', isAdminStrict, async (req, res) => {
    try {
        const { id } = req.params;
        
        // Prevent deleting super admin
        const user = await query('SELECT * FROM users WHERE id = $1', [id]);
        if (user.length > 0 && isSuperAdmin(user[0].email)) {
            return res.status(403).json({ error: 'Cannot delete super admin' });
        }
        
        await query('DELETE FROM users WHERE id = $1', [id]);
        console.log(`🗑️ User removed from whitelist: ID ${id}`);
        broadcast('user-deleted', { id: parseInt(id) });
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ==========================================
// TALLY INTEGRATION API
// ==========================================

app.get('/api/tally/config', checkAuth, async (req, res) => {
    try {
        const tallyService = new TallySyncService();
        const result = await tallyService.getConfig();
        res.json(result);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.put('/api/tally/config', checkAuth, async (req, res) => {
    try {
        const config = req.body;
        const tallyService = new TallySyncService();
        const result = await tallyService.updateConfig(config);
        res.json(result);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/tally/test', checkAuth, async (req, res) => {
    try {
        const tallyService = new TallySyncService();
        const result = await tallyService.testConnection();
        res.json(result);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/tally/sync-logs', checkAuth, async (req, res) => {
    try {
        const { limit = 100, status } = req.query;
        const tallyService = new TallySyncService();
        const logs = await tallyService.getSyncLogs(parseInt(limit), status || null);
        res.json(logs);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ADMIN ALIASES
app.get('/api/admin/ledger', isAdminStrict, async (req, res) => {
    try {
        const { limit = 100 } = req.query;
        const result = await query('SELECT * FROM ledger_transactions ORDER BY date DESC LIMIT $1', [parseInt(limit)]);
        res.json(result);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/admin/stock', isAdminStrict, async (req, res) => {
    try {
        const { limit = 1000 } = req.query;
        const result = await query(`
            SELECT * FROM products 
            WHERE COALESCE(is_deleted, false) = false AND COALESCE(is_sold, false) = false
            ORDER BY updated_at DESC
            LIMIT $1
        `, [parseInt(limit)]);
        res.json(result);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/admin/tally', isAdminStrict, async (req, res) => {
    try {
        const tallyService = new TallySyncService();
        const config = await tallyService.getConfig();
        res.json(config);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/live-rates', async (req, res) => {
    try {
        const rows = await query('SELECT metal_type, buy_rate, sell_rate, admin_margin, updated_at FROM live_rates ORDER BY metal_type');
        res.json(rows);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.put('/api/live-rates', adminLimiter, requireJson, isAdminStrict, async (req, res) => {
    try {
        const list = Array.isArray(req.body) ? req.body : [req.body];
        const results = [];
        for (const r of list) {
            const metal = (r.metal_type || r.metalType || '').toLowerCase();
            if (!metal) continue;
            const buy = Number(r.buy_rate || r.buyRate || 0);
            const sell = Number(r.sell_rate || r.sellRate || 0);
            const margin = Number(r.admin_margin || r.adminMargin || 0);
            const up = await query(`
                INSERT INTO live_rates (metal_type, buy_rate, sell_rate, admin_margin, updated_at)
                VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP)
                ON CONFLICT (metal_type) DO UPDATE SET 
                    buy_rate = EXCLUDED.buy_rate,
                    sell_rate = EXCLUDED.sell_rate,
                    admin_margin = EXCLUDED.admin_margin,
                    updated_at = CURRENT_TIMESTAMP
                RETURNING *
            `, [metal, buy, sell, margin]);
            results.push(up[0]);
        }
        res.json(results);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/rates/set-margin', isAdminStrict, async (req, res) => {
    try {
        const list = Array.isArray(req.body) ? req.body : [req.body];
        const results = [];
        for (const r of list) {
            const metal = r.metal_type || r.metalType;
            const margin = r.admin_margin ?? r.margin ?? r.adminMargin;
            if (!metal) continue;
            const row = await liveRateService.setMargin(metal, Number(margin || 0), io);
            results.push(row);
        }
        res.json(results);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/rates/display', async (req, res) => {
    try {
        const payload = await resolveDisplayRatesForRequest(req, liveRateService);
        res.json(payload);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/rates/live', async (req, res) => {
    try {
        const result = await resolveLiveRatesForRequest(req, liveRateService);
        res.json({
            success: result.success,
            rates: result.rates,
            source: result.source,
            timestamp: result.timestamp
        });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

app.post('/api/rate-lock', async (req, res) => {
    try {
        const { metals } = req.body || {};
        const payload = await liveRateService.getCurrentPayload();
        const list = Array.isArray(metals) && metals.length > 0 ? metals : ['gold', 'silver', 'gold_22k'];
        const now = Date.now();
        const ttl = 5 * 60 * 1000;
        req.session.rateLocks = req.session.rateLocks || {};
        for (const m of list) {
            const r = (payload?.rates || []).find(x => (x.metal_type || '').toLowerCase() === String(m).toLowerCase());
            if (!r) continue;
            const display = Number(r.display_rate || r.sell_rate || r.buy_rate || 0);
            req.session.rateLocks[String(m).toLowerCase()] = { rate: display, expiresAt: now + ttl };
        }
        await new Promise(resolve => req.session.save(resolve));
        res.json({ ok: true, locks: req.session.rateLocks });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/rate-lock', async (req, res) => {
    try {
        const locks = req.session.rateLocks || {};
        const now = Date.now();
        const pruned = {};
        for (const [k, v] of Object.entries(locks)) {
            if (v && v.expiresAt > now) pruned[k] = v;
        }
        req.session.rateLocks = pruned;
        res.json(pruned);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ==========================================
// BOOKING ADVANCE - Settings & Advance Payment
// ==========================================
app.get('/api/settings/booking-advance', async (req, res) => {
    try {
        const [advRow, weightsRow] = await Promise.all([
            query('SELECT value FROM app_settings WHERE key = $1', ['booking_advance_amount']),
            query('SELECT value FROM app_settings WHERE key = $1', ['booking_weights'])
        ]);
        const amount = advRow.length ? Math.max(0, parseInt(advRow[0].value || '5000', 10)) : 5000;
        let bookingWeights = { gold: [1, 5, 10, 50], silver: [10, 100, 1000] };
        if (weightsRow.length && weightsRow[0].value) {
            try {
                const parsed = JSON.parse(weightsRow[0].value);
                if (parsed && typeof parsed === 'object') {
                    bookingWeights = { gold: Array.isArray(parsed.gold) ? parsed.gold : bookingWeights.gold, silver: Array.isArray(parsed.silver) ? parsed.silver : bookingWeights.silver };
                }
            } catch (_) {}
        }
        res.json({ advanceAmount: amount, bookingWeights });
    } catch (error) {
        res.json({ advanceAmount: 5000, bookingWeights: { gold: [1, 5, 10, 50], silver: [10, 100, 1000] } });
    }
});

app.put('/api/admin/settings/booking-advance', requireJson, isAdminStrict, async (req, res) => {
    try {
        const { advanceAmount } = req.body || {};
        const amount = Math.max(0, parseInt(advanceAmount, 10));
        await query(`
            INSERT INTO app_settings (key, value, updated_at)
            VALUES ('booking_advance_amount', $1, CURRENT_TIMESTAMP)
            ON CONFLICT (key) DO UPDATE SET value = $1, updated_at = CURRENT_TIMESTAMP
        `, [String(amount)]);
        res.json({ success: true, advanceAmount: amount });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Admin: Get all margin/settings (for Rates & Margins page)
app.get('/api/admin/settings/margins', isAdminStrict, async (req, res) => {
    try {
        const rows = await query('SELECT key, value FROM app_settings WHERE key IN ($1, $2, $3, $4, $5, $6)', [
            'gold_import_duty_percent', 'silver_premium_percent', 'default_mc_22k_per_gram', 'default_mc_18k_per_gram', 'booking_advance_amount', 'booking_weights'
        ]);
        const map = {};
        rows.forEach(r => { map[r.key] = r.value; });
        let bookingWeights = { gold: [1, 5, 10, 50], silver: [10, 100, 1000] };
        if (map.booking_weights) {
            try {
                const parsed = JSON.parse(map.booking_weights);
                if (parsed && typeof parsed === 'object') {
                    bookingWeights = { gold: Array.isArray(parsed.gold) ? parsed.gold : bookingWeights.gold, silver: Array.isArray(parsed.silver) ? parsed.silver : bookingWeights.silver };
                }
            } catch (_) {}
        }
        res.json({
            goldImportDutyPercent: parseFloat(map.gold_import_duty_percent || '15') || 15,
            silverPremiumPercent: parseFloat(map.silver_premium_percent || '12') || 12,
            defaultMc22kPerGram: parseFloat(map.default_mc_22k_per_gram || '500') || 500,
            defaultMc18kPerGram: parseFloat(map.default_mc_18k_per_gram || '450') || 450,
            advanceAmount: parseInt(map.booking_advance_amount || '5000', 10) || 5000,
            bookingWeights
        });
    } catch (error) {
        res.json({ goldImportDutyPercent: 15, silverPremiumPercent: 12, defaultMc22kPerGram: 500, defaultMc18kPerGram: 450, advanceAmount: 5000, bookingWeights: { gold: [1, 5, 10, 50], silver: [10, 100, 1000] } });
    }
});

// Admin: Save all margin/settings
app.put('/api/admin/settings/margins', requireJson, isAdminStrict, async (req, res) => {
    try {
        const { goldImportDutyPercent, silverPremiumPercent, defaultMc22kPerGram, defaultMc18kPerGram, advanceAmount, bookingWeights } = req.body || {};
        const upsert = async (key, val) => {
            await query(`
                INSERT INTO app_settings (key, value, updated_at) VALUES ($1, $2, CURRENT_TIMESTAMP)
                ON CONFLICT (key) DO UPDATE SET value = $2, updated_at = CURRENT_TIMESTAMP
            `, [key, String(val)]);
        };
        await upsert('gold_import_duty_percent', Math.max(0, parseFloat(goldImportDutyPercent) || 0));
        await upsert('silver_premium_percent', Math.max(0, parseFloat(silverPremiumPercent) || 0));
        await upsert('default_mc_22k_per_gram', Math.max(0, parseFloat(defaultMc22kPerGram) || 0));
        await upsert('default_mc_18k_per_gram', Math.max(0, parseFloat(defaultMc18kPerGram) || 0));
        await upsert('booking_advance_amount', Math.max(0, parseInt(advanceAmount, 10) || 0));
        if (bookingWeights && typeof bookingWeights === 'object') {
            const gold = Array.isArray(bookingWeights.gold) ? bookingWeights.gold.filter(n => !isNaN(Number(n)) && Number(n) > 0).map(n => Number(n)) : [1, 5, 10, 50];
            const silver = Array.isArray(bookingWeights.silver) ? bookingWeights.silver.filter(n => !isNaN(Number(n)) && Number(n) > 0).map(n => Number(n)) : [10, 100, 1000];
            await upsert('booking_weights', JSON.stringify({ gold, silver }));
        }
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/bookings/advance', requireJson, async (req, res) => {
    try {
        const { metalType, lockedRate, mobileNumber, advancePaid, weight } = req.body || {};
        if (!mobileNumber || String(mobileNumber).trim().length < 10) {
            return res.status(400).json({ error: 'Valid mobile number required' });
        }
        const mobile = String(mobileNumber).replace(/\D/g, '').slice(0, 10);
        if (mobile.length !== 10) return res.status(400).json({ error: 'Valid 10-digit mobile number required' });
        const metal = String(metalType || 'gold').toLowerCase();
        const rate = Math.max(0, Number(lockedRate) || 0);
        const amount = Math.max(0, Number(advancePaid) || 0);
        const weightBooked = weight != null && !isNaN(Number(weight)) && Number(weight) > 0 ? Number(weight) : null;
        const rows = await query(`
            INSERT INTO bookings (user_id, status, locked_gold_rate, advance_amount, metal_type, mobile_number, weight_booked, created_at, updated_at)
            VALUES ($1, $2, $3, $4, $5, $6, $7, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
            RETURNING id, status, metal_type, mobile_number, advance_amount, locked_gold_rate, weight_booked, created_at
        `, [null, 'pending_payment', rate, amount, metal, mobile, weightBooked]);
        res.json({ success: true, message: 'Booking created. Payment integration coming soon.', booking: rows[0] });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ==========================================
// QUOTATIONS - ISSUE SERVER NUMBER
// ==========================================
app.post('/api/quotations/issue', requireJson, async (req, res) => {
    try {
        const { customer_name, customer_mobile, items, totals } = req.body || {};
        const year = new Date().getFullYear();
        const seqRes = await query(`SELECT nextval('quotation_seq') AS seq`);
        const seq = seqRes[0].seq;
        const quotation_no = `Q${year}${String(seq).padStart(5, '0')}`;
        const rows = await query(`
            INSERT INTO quotations (quotation_no, customer_name, customer_mobile, items, total, gst, net_total, final_amount, payment_status, created_at)
            VALUES ($1, $2, $3, $4, COALESCE($5,0), COALESCE($6,0), COALESCE($7,0), COALESCE($8,0), 'PENDING', CURRENT_TIMESTAMP)
            RETURNING *
        `, [quotation_no, customer_name || null, customer_mobile || null, JSON.stringify(items || []), totals?.total, totals?.gst, totals?.net_total, totals?.final_amount]);
        res.json({ quotation_no: rows[0].quotation_no, quotation: rows[0] });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ==========================================
// BOOKING LOCK (Cut Rate)
// Helper: Convert Rupees to Paise for Razorpay (amount must be integer paise)
function toPaise(rupees) {
    return Math.round(Number(rupees) * 100);
}

// ==========================================
app.post('/api/booking/lock', requireJson, validateNumbers(['quantity_kg']), async (req, res) => {
    try {
        const { metal_type, quantity_kg, amount: clientPayableAmount, user_id, mobile_number } = req.body || {};
        if (!metal_type || !quantity_kg) return res.status(400).json({ error: 'metal_type and quantity_kg required' });
        const payload = await liveRateService.getCurrentPayload();
        const rateEntry = (payload?.rates || []).find(r => (r.metal_type || '').toLowerCase() === String(metal_type).toLowerCase());
        if (!rateEntry) return res.status(404).json({ error: 'Rate not found' });
        const displayRate = Number(rateEntry.display_rate || rateEntry.sell_rate || 0);
        const qtyKg = Number(quantity_kg);
        const metal = String(metal_type || '').toLowerCase();
        // Gold: display_rate per 10g → value = displayRate * (grams/10) = displayRate * qtyKg * 100
        // Silver: display_rate per 1kg → value = displayRate * qtyKg. totalAmount in Rupees.
        const totalAmount = metal.startsWith('gold')
            ? Math.round(displayRate * qtyKg * 100 * 100) / 100
            : Math.round(displayRate * qtyKg * 100) / 100;
        
        // Fetch standard advance amount from settings (default ₹5000)
        let standardAdvance = 5000;
        try {
            const advRow = await query('SELECT value FROM app_settings WHERE key = $1', ['booking_advance_amount']);
            if (advRow.length && advRow[0].value) {
                standardAdvance = Math.max(0, parseInt(advRow[0].value || '5000', 10));
            }
        } catch (error) {
            console.warn('Failed to fetch advance amount from settings, using default:', error.message);
        }
        // Payable advance: min(totalValue, standardAdvance). Client sends amount when total < standard.
        const clientAmount = clientPayableAmount != null ? Math.round(Number(clientPayableAmount)) : null;
        const advanceAmount = (clientAmount != null && clientAmount > 0)
            ? Math.min(clientAmount, Math.ceil(totalAmount), standardAdvance)
            : Math.min(Math.ceil(totalAmount), standardAdvance);
        
        const expires_at = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes
        const userId = user_id != null && !isNaN(parseInt(user_id)) ? parseInt(user_id) : null;
        const mobile = (mobile_number && String(mobile_number).replace(/\D/g, '').length === 10)
            ? String(mobile_number).replace(/\D/g, '').slice(0, 10) : null;
        const insert = await query(`
            INSERT INTO booking_locks (user_id, metal_type, quantity_kg, lock_rate, total_amount, advance_amount, mobile_number, status, expires_at, created_at)
            VALUES ($1, $2, $3, $4, $5, $6, $7, 'LOCKED', $8, CURRENT_TIMESTAMP) RETURNING *
        `, [userId, metal_type, Number(quantity_kg), displayRate, totalAmount, advanceAmount, mobile, expires_at]);
        const lock = insert[0];
        let orderId = `order_${lock.id}`;
        const keyId = process.env.RAZORPAY_KEY_ID;
        const keySecret = process.env.RAZORPAY_KEY_SECRET;
        try {
            if (keyId && keySecret) {
                const auth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
                const resp = await fetch('https://api.razorpay.com/v1/orders', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Basic ${auth}`
                    },
                    body: JSON.stringify({
                        amount: toPaise(advanceAmount),
                        currency: 'INR',
                        receipt: `lock_${lock.id}`,
                        payment_capture: 1,
                        notes: { metal_type, quantity_kg: String(quantity_kg), lock_id: String(lock.id), total_amount: String(totalAmount), advance_amount: String(advanceAmount) }
                    })
                });
                const data = await resp.json();
                if (resp.ok && data && data.id) {
                    orderId = data.id;
                } else {
                    console.warn('Razorpay order creation failed:', data);
                }
            }
        } catch (error) {
            console.warn('Razorpay order error:', error.message);
        }
        await query(`UPDATE booking_locks SET razorpay_order_id = $1 WHERE id = $2`, [orderId, lock.id]);
        res.json({ lock_id: lock.id, razorpay_order_id: orderId, amount: advanceAmount, currency: 'INR', expires_at });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ==========================================
// POST /api/bookings/verify - Client-side payment verification
// Verifies Razorpay signature and inserts into bookings table
// ==========================================
app.post('/api/bookings/verify', requireJson, async (req, res) => {
    try {
        const { razorpay_order_id, razorpay_payment_id, razorpay_signature, user_id, mobile_number } = req.body || {};
        if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
            return res.status(400).json({ error: 'razorpay_order_id, razorpay_payment_id, razorpay_signature required' });
        }
        const mobile = (mobile_number && String(mobile_number).replace(/\D/g, '').length === 10)
            ? String(mobile_number).replace(/\D/g, '').slice(0, 10) : null;
        if (!mobile) {
            return res.status(400).json({ error: 'Valid 10-digit mobile_number required' });
        }

        const keySecret = process.env.RAZORPAY_KEY_SECRET;
        if (!keySecret) {
            return res.status(500).json({ error: 'Payment verification not configured' });
        }

        const body = `${razorpay_order_id}|${razorpay_payment_id}`;
        const expectedSig = crypto.createHmac('sha256', keySecret).update(body).digest('hex');
        if (expectedSig !== razorpay_signature) {
            return res.status(400).json({ error: 'Invalid payment signature' });
        }

        const rows = await query(`SELECT * FROM booking_locks WHERE razorpay_order_id = $1`, [razorpay_order_id]);
        if (rows.length === 0) {
            return res.status(404).json({ error: 'Booking not found' });
        }
        const lock = rows[0];
        if (lock.status === 'CONFIRMED') {
            return res.json({ success: true, message: 'Already verified', booking_id: lock.id });
        }

        const userId = user_id != null && !isNaN(parseInt(user_id)) ? parseInt(user_id) : null;
        const weightBooked = Number(lock.quantity_kg || 0) * 1000;
        const advanceAmount = Number(lock.advance_amount || lock.total_amount || 0);
        const lockRate = Number(lock.lock_rate || 0);

        const insert = await query(`
            INSERT INTO bookings (user_id, status, locked_gold_rate, advance_amount, metal_type, mobile_number, weight_booked, created_at, updated_at)
            VALUES ($1, 'booked', $2, $3, $4, $5, $6, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
            RETURNING id, status, metal_type, mobile_number, advance_amount, locked_gold_rate, weight_booked, created_at
        `, [userId, lockRate, advanceAmount, String(lock.metal_type || '').toLowerCase(), mobile, weightBooked]);

        await query(`UPDATE booking_locks SET status = 'CONFIRMED' WHERE id = $1`, [lock.id]);

        res.json({ success: true, booking: insert[0] });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ==========================================
// Razorpay Webhook (Verification)
// ==========================================
const crypto = require('crypto');
app.post('/api/payment/razorpay/webhook', require('express').raw({ type: '*/*' }), async (req, res) => {
    try {
        const rawBody = req.body instanceof Buffer ? req.body.toString('utf8') : JSON.stringify(req.body || {});
        const headerSig = (req.headers['x-razorpay-signature'] || req.headers['X-Razorpay-Signature'] || '').toString();
        const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
        if (webhookSecret) {
            const expected = crypto.createHmac('sha256', webhookSecret).update(rawBody).digest('hex');
            if (!headerSig || expected !== headerSig) {
                return res.status(401).json({ error: 'invalid_signature' });
            }
        }
        const body = rawBody ? JSON.parse(rawBody) : {};
        const event = body.event || body.payload?.payment?.entity?.status || 'payment.captured';
        const orderId = body.payload?.payment?.entity?.order_id || body.payload?.order?.entity?.id || body.order_id || body.razorpay_order_id;
        if (!orderId) return res.status(400).json({ error: 'order_id required' });

        // Check for catalog order (orders table with PENDING + razorpay_order_id)
        const orderRows = await query(`SELECT * FROM orders WHERE razorpay_order_id = $1 AND payment_status = 'PENDING'`, [orderId]);
        if (orderRows.length > 0 && event === 'payment.captured') {
            await query(`UPDATE orders SET payment_status = 'PAID', payment_method = 'RAZORPAY', updated_at = NOW() WHERE razorpay_order_id = $1`, [orderId]);
            return res.json({ status: 'CONFIRMED', type: 'catalog' });
        }

        // Bullion: booking_locks flow
        const rows = await query(`SELECT * FROM booking_locks WHERE razorpay_order_id = $1`, [orderId]);
        if (rows.length === 0) return res.status(404).json({ error: 'Booking not found' });
        const lock = rows[0];
        const payTs = new Date(body.payload?.payment?.entity?.created_at ? body.payload.payment.entity.created_at * 1000 : Date.now());
        const withinWindow = payTs.getTime() <= new Date(lock.expires_at).getTime();
        if (event === 'payment.captured' && withinWindow) {
            await query(`UPDATE booking_locks SET status = 'CONFIRMED' WHERE id = $1`, [lock.id]);
            await query(`
                INSERT INTO orders (user_id, total_amount, payment_status, payment_method, razorpay_order_id, delivery_status, items_snapshot_json, created_at)
                VALUES ($1, $2, 'PAID', 'RAZORPAY', $3, 'PENDING', $4, CURRENT_TIMESTAMP)
            `, [null, Number(lock.total_amount || 0), orderId, JSON.stringify([{ type: 'bullion', metal_type: lock.metal_type, qty_kg: lock.quantity_kg, rate: lock.lock_rate }])]);
            // Decrement bullion inventory
            await query(`INSERT INTO bullion_inventory (metal_type, available_kg, updated_at) VALUES ($1, 0, CURRENT_TIMESTAMP) ON CONFLICT (metal_type) DO NOTHING`, [String(lock.metal_type).toLowerCase()]);
            await query(`UPDATE bullion_inventory SET available_kg = GREATEST(0, available_kg - $2), updated_at = CURRENT_TIMESTAMP WHERE metal_type = $1`, [String(lock.metal_type).toLowerCase(), Number(lock.quantity_kg || 0)]);
            return res.json({ status: 'CONFIRMED' });
        } else {
            await query(`UPDATE booking_locks SET status = 'RATE_MISMATCH' WHERE id = $1`, [lock.id]);
            return res.json({ status: 'RATE_MISMATCH' });
        }
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ==========================================
// SIP Subscribe
// Fintech SIP: plan_id -> user_sips | Legacy: user_id/amount/frequency -> sip_subscriptions
// ==========================================
app.post('/api/sip/subscribe', checkAuth, async (req, res) => {
    try {
        const { plan_id, user_id, amount, frequency } = req.body || {};
        if (plan_id) {
            const userId = req.user?.id;
            if (!userId) return res.status(401).json({ error: 'Not authenticated' });
            const plans = await query('SELECT * FROM sip_plans WHERE id = $1 AND is_active = true', [parseInt(plan_id)]);
            if (plans.length === 0) return res.status(404).json({ error: 'Plan not found or inactive' });

            const existing = await query(
                'SELECT id FROM user_sips WHERE user_id = $1 AND plan_id = $2 AND status = $3',
                [userId, parseInt(plan_id), 'active']
            );
            if (existing.length > 0) {
                return res.status(409).json({ error: 'You already have an active subscription to this plan.' });
            }

            const plan = plans[0];
            const durationMonths = parseInt(plan.duration_months) || 12;
            const startDate = new Date();
            const maturityDate = new Date(startDate);
            maturityDate.setMonth(maturityDate.getMonth() + durationMonths);
            const rows = await query(`
                INSERT INTO user_sips (user_id, plan_id, start_date, maturity_date, autopay_mandate_id, status)
                VALUES ($1, $2, $3, $4, NULL, 'active') RETURNING *
            `, [userId, parseInt(plan_id), startDate, maturityDate]);
            return res.json(rows[0]);
        }
        if (!user_id || !amount || !frequency) return res.status(400).json({ error: 'user_id, amount, frequency required' });
        const keyId = process.env.RAZORPAY_KEY_ID;
        const keySecret = process.env.RAZORPAY_KEY_SECRET;
        let planId = null;
        let subscriptionId = null;
        try {
            if (keyId && keySecret) {
                const auth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
                const interval = frequency === 'DAILY' ? 1 : 1;
                const period = frequency === 'DAILY' ? 'daily' : 'monthly';
                const planResp = await fetch('https://api.razorpay.com/v1/plans', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'Authorization': `Basic ${auth}` },
                    body: JSON.stringify({
                        period, interval,
                        item: { name: `Gold SIP ${period}`, amount: Math.round(Number(amount) * 100), currency: 'INR' }
                    })
                });
                const planData = await planResp.json();
                if (planResp.ok && planData.id) planId = planData.id;
                const subResp = await fetch('https://api.razorpay.com/v1/subscriptions', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'Authorization': `Basic ${auth}` },
                    body: JSON.stringify({ plan_id: planId, total_count: 0, customer_notify: 1, notes: { user_id: String(user_id) } })
                });
                const subData = await subResp.json();
                if (subResp.ok && subData.id) subscriptionId = subData.id;
            }
        } catch (error) {
            console.warn('Razorpay subscription error:', error.message);
        }
        const rows = await query(`
            INSERT INTO sip_subscriptions (user_id, amount, frequency, razorpay_subscription_id, status, created_at)
            VALUES ($1, $2, $3, $4, $5, CURRENT_TIMESTAMP) RETURNING *
        `, [user_id, Number(amount), frequency, subscriptionId, subscriptionId ? 'ACTIVE' : 'PENDING']);
        res.json(rows[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ==========================================
// SIP Wallet and Withdraw
// ==========================================
app.get('/api/sip/wallet', checkAuth, async (req, res) => {
    try {
        const { user_id } = req.query;
        if (!user_id) return res.status(400).json({ error: 'user_id required' });
        const users = await query('SELECT wallet_gold_balance FROM users WHERE id = $1', [user_id]);
        const wallet = await query('SELECT balance_grams FROM user_gold_wallet WHERE user_id = $1', [user_id]).catch(() => []);
        const txs = await query('SELECT * FROM sip_transactions WHERE user_id = $1 ORDER BY transaction_date DESC LIMIT 50', [user_id]).catch(() => []);
        res.json({ wallet_gold_balance: users[0]?.wallet_gold_balance || 0, balance_grams: wallet[0]?.balance_grams || 0, transactions: txs });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/sip/withdraw', checkAuth, async (req, res) => {
    try {
        const { user_id, grams: reqGrams } = req.body || {};
        if (!user_id) return res.status(400).json({ error: 'user_id required' });
        const u = await query('SELECT wallet_gold_balance FROM users WHERE id = $1', [user_id]);
        const currentGrams = Number(u[0]?.wallet_gold_balance || 0);
        const grams = reqGrams ? Math.min(Number(reqGrams), currentGrams) : currentGrams;
        const payload = await liveRateService.getCurrentPayload();
        const gold = (payload?.rates || []).find(r => (r.metal_type || '').toLowerCase() === 'gold');
        const sell = Number(gold?.display_rate || gold?.sell_rate || 0);
        const amount = Math.round(grams * sell * 100) / 100;
        const row = await query(`
            INSERT INTO sip_payout_requests (user_id, grams, amount, status, created_at)
            VALUES ($1, $2, $3, 'PENDING_ADMIN_APPROVAL', CURRENT_TIMESTAMP) RETURNING *
        `, [user_id, grams, amount]);
        res.json(row[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/admin/sip/withdraw/approve', requireJson, isAdminStrict, async (req, res) => {
    try {
        const { request_id } = req.body || {};
        if (!request_id) return res.status(400).json({ error: 'request_id required' });
        const rows = await query('SELECT * FROM sip_payout_requests WHERE id = $1', [request_id]);
        if (rows.length === 0) return res.status(404).json({ error: 'Not found' });
        const r = rows[0];
        const u = await query('SELECT wallet_gold_balance FROM users WHERE id = $1', [r.user_id]);
        const bal = Number(u[0]?.wallet_gold_balance || 0);
        if (bal < Number(r.grams)) return res.status(409).json({ error: 'insufficient_balance' });
        await query('UPDATE users SET wallet_gold_balance = wallet_gold_balance - $2 WHERE id = $1', [r.user_id, Number(r.grams)]);
        await query('UPDATE sip_payout_requests SET status = $2 WHERE id = $1', [request_id, 'APPROVED']);
        await query('INSERT INTO gold_lot_movements (user_id, direction, grams, reference, created_at) VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP)', [r.user_id, 'DEBIT', Number(r.grams), 'WITHDRAW']);
        res.json({ ok: true });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});
app.get('/api/admin/sip/payout_requests', isAdminStrict, async (req, res) => {
    try {
        const rows = await query('SELECT * FROM sip_payout_requests ORDER BY created_at DESC');
        res.json(rows);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});
app.get('/api/admin/gold_lot_movements', isAdminStrict, async (req, res) => {
    try {
        const { limit, start, end, user_id, direction, format } = req.query;
        const l = Math.min(parseInt(limit || '100'), 2000);
        let q = 'SELECT * FROM gold_lot_movements WHERE 1=1';
        const params = [];
        let pc = 1;
        if (user_id) {
            q += ` AND user_id = $${pc++}`;
            params.push(parseInt(user_id));
        }
        if (direction) {
            q += ` AND direction = $${pc++}`;
            params.push(direction);
        }
        if (start) {
            q += ` AND created_at >= $${pc++}`;
            params.push(new Date(start));
        }
        if (end) {
            q += ` AND created_at <= $${pc++}`;
            params.push(new Date(end));
        }
        q += ' ORDER BY created_at DESC';
        q += ` LIMIT $${pc++}`;
        params.push(l);
        const rows = await query(q, params);
        if (String(format).toLowerCase() === 'csv') {
            const header = ['id','user_id','direction','grams','reference','created_at'].join(',');
            const lines = rows.map(r => [
                r.id,
                r.user_id,
                r.direction,
                Number(r.grams),
                (r.reference || '').replace(/,/g, ' '),
                r.created_at?.toISOString?.() || r.created_at
            ].join(','));
            const csv = [header, ...lines].join('\n');
            res.set('Content-Type', 'text/csv');
            return res.send(csv);
        }
        res.json(rows);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});
// ==========================================
// GET /api/admin/liabilities - Metal Liabilities Ledger (unified)
// UNION of SIPs (grams/cash) + Rate Bookings (grams locked)
// ==========================================
app.get('/api/admin/liabilities', isAdminStrict, async (req, res) => {
    try {
        const { metal, origin } = req.query;
        const metalFilter = metal && String(metal).trim() ? String(metal).toLowerCase() : null;
        const originFilter = origin && String(origin).trim() ? String(origin).toLowerCase() : null;

        const sipRows = await query(`
            SELECT us.id AS ref_id, us.user_id, u.mobile_number, u.email,
                   sp.name AS plan_name, sp.metal_type,
                   COALESCE(SUM(CASE WHEN st.accumulated_grams IS NOT NULL THEN st.accumulated_grams ELSE st.gold_credited END), 0) AS grams,
                   COALESCE(SUM(CASE WHEN st.amount_paid IS NOT NULL THEN st.amount_paid ELSE st.amount END), 0) AS amount_inr,
                   'SIP' AS origin, us.created_at
            FROM user_sips us
            LEFT JOIN sip_plans sp ON sp.id = us.plan_id
            LEFT JOIN sip_transactions st ON st.user_sip_id = us.id
            LEFT JOIN users u ON u.id = us.user_id
            WHERE us.status = 'active' AND sp.metal_type IS NOT NULL
            GROUP BY us.id, us.user_id, us.created_at, u.mobile_number, u.email, sp.name, sp.metal_type
            HAVING (LOWER(sp.metal_type) IN ('gold','silver') AND COALESCE(SUM(CASE WHEN st.accumulated_grams IS NOT NULL THEN st.accumulated_grams ELSE st.gold_credited END), 0) > 0)
               OR (LOWER(sp.metal_type) = 'diamond' AND COALESCE(SUM(CASE WHEN st.amount_paid IS NOT NULL THEN st.amount_paid ELSE st.amount END), 0) > 0)
        `);

        const bookingRows = await query(`
            SELECT b.id AS ref_id, b.user_id, b.mobile_number, NULL AS email,
                   'Rate Booking' AS plan_name, b.metal_type,
                   COALESCE(b.weight_booked, 0) AS grams,
                   COALESCE(b.advance_amount, 0) AS amount_inr,
                   'BOOKING' AS origin, b.created_at
            FROM bookings b
            WHERE b.status = 'booked'
              AND (LOWER(COALESCE(b.metal_type,'')) LIKE 'gold%' OR LOWER(COALESCE(b.metal_type,'')) = 'silver')
              AND COALESCE(b.weight_booked, 0) > 0
        `);

        const isGold = (m) => (m || '').toLowerCase().startsWith('gold') || (m || '').toLowerCase() === 'gold_22k' || (m || '').toLowerCase() === 'gold_24k' || (m || '').toLowerCase() === 'gold_18k';
        const isSilver = (m) => (m || '').toLowerCase() === 'silver';
        const isDiamond = (m) => (m || '').toLowerCase() === 'diamond';

        let items = [
            ...sipRows.map(r => ({
                ref_id: r.ref_id,
                user_id: r.user_id,
                mobile_number: r.mobile_number,
                email: r.email,
                plan_name: r.plan_name,
                metal_type: (r.metal_type || '').toLowerCase(),
                grams: Number(r.grams || 0),
                amount_inr: Number(r.amount_inr || 0),
                origin: 'SIP',
                created_at: r.created_at,
            })),
            ...bookingRows.map(r => ({
                ref_id: r.ref_id,
                user_id: r.user_id,
                mobile_number: r.mobile_number,
                email: r.email,
                plan_name: r.plan_name,
                metal_type: (r.metal_type || '').toLowerCase().replace(/^gold.*/, 'gold'),
                grams: Number(r.grams || 0),
                amount_inr: Number(r.amount_inr || 0),
                origin: 'BOOKING',
                created_at: r.created_at,
            })),
        ];

        const totalGoldGrams = items.reduce((s, i) => s + (isGold(i.metal_type) ? (i.grams || 0) : 0), 0);
        const totalSilverGrams = items.reduce((s, i) => s + (isSilver(i.metal_type) ? (i.grams || 0) : 0), 0);
        const totalDiamondValue = items.reduce((s, i) => s + (isDiamond(i.metal_type) ? (i.amount_inr || 0) : 0), 0);

        if (metalFilter) {
            if (metalFilter === 'gold') items = items.filter(i => isGold(i.metal_type));
            else if (metalFilter === 'silver') items = items.filter(i => isSilver(i.metal_type));
            else if (metalFilter === 'diamond') items = items.filter(i => isDiamond(i.metal_type));
        }
        if (originFilter) {
            if (originFilter === 'sips') items = items.filter(i => i.origin === 'SIP');
            else if (originFilter === 'bookings') items = items.filter(i => i.origin === 'BOOKING');
        }

        items.sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());

        res.json({
            summary: { totalGoldGrams, totalSilverGrams, totalDiamondValue },
            items,
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Alias: hyphenated URL for frontend compatibility
app.get('/api/admin/gold-lot-movements', isAdminStrict, async (req, res) => {
    try {
        const { limit, start, end, user_id, direction, format } = req.query;
        const l = Math.min(parseInt(limit || '100'), 2000);
        let q = 'SELECT * FROM gold_lot_movements WHERE 1=1';
        const params = [];
        let pc = 1;
        if (user_id) { q += ` AND user_id = $${pc++}`; params.push(parseInt(user_id)); }
        if (direction) { q += ` AND direction = $${pc++}`; params.push(direction); }
        if (start) { q += ` AND created_at >= $${pc++}`; params.push(new Date(start)); }
        if (end) { q += ` AND created_at <= $${pc++}`; params.push(new Date(end)); }
        q += ' ORDER BY created_at DESC';
        q += ` LIMIT $${pc++}`;
        params.push(l);
        const rows = await query(q, params);
        if (String(format).toLowerCase() === 'csv') {
            const header = ['id','user_id','direction','grams','reference','created_at'].join(',');
            const lines = rows.map(r => [r.id, r.user_id, r.direction, Number(r.grams), (r.reference || '').replace(/,/g, ' '), r.created_at?.toISOString?.() || r.created_at].join(','));
            res.set('Content-Type', 'text/csv');
            return res.send([header, ...lines].join('\n'));
        }
        res.json(rows);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});
// Placeholder endpoints (return 200 OK with empty data)
app.get('/api/admin/rates', isAdminStrict, (req, res) => res.json({ success: true, data: [] }));
// Fintech SIP: Admin payouts (replaces placeholder)
app.get('/api/admin/sip/payouts', isAdminStrict, async (req, res) => {
    try {
        const rows = await query(`
            SELECT pr.id, pr.user_sip_id, pr.user_id, pr.requested_amount, pr.amount, pr.request_date, pr.status, pr.admin_remarks, pr.paid_on_date, pr.grams,
                   u.name AS customer_name, u.email AS customer_email, u.phone_number AS customer_phone, u.mobile_number AS customer_mobile,
                   sp.name AS plan_name, sp.metal_type AS plan_metal_type, sp.duration_months AS plan_duration_months
            FROM sip_payout_requests pr
            LEFT JOIN users u ON u.id = pr.user_id
            LEFT JOIN user_sips us ON us.id = pr.user_sip_id
            LEFT JOIN sip_plans sp ON sp.id = us.plan_id
            ORDER BY pr.request_date DESC NULLS LAST, pr.id DESC
        `);
        res.json(rows);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/admin/sip/payouts/:id/mark-paid', requireJson, isAdminStrict, async (req, res) => {
    try {
        const payoutId = parseInt(req.params.id, 10);
        if (isNaN(payoutId)) return res.status(400).json({ error: 'Invalid payout id' });
        const { admin_remarks } = req.body || {};

        const payouts = await query('SELECT * FROM sip_payout_requests WHERE id = $1', [payoutId]);
        if (payouts.length === 0) return res.status(404).json({ error: 'Payout request not found' });
        const p = payouts[0];
        if (p.status === 'paid') return res.status(409).json({ error: 'Already marked as paid' });

        await query(`
            UPDATE sip_payout_requests SET status = 'paid', admin_remarks = $2, paid_on_date = CURRENT_TIMESTAMP WHERE id = $1
        `, [payoutId, admin_remarks || null]);

        if (p.user_sip_id) {
            await query('UPDATE user_sips SET status = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2', ['cancelled_and_refunded', p.user_sip_id]);
        }
        res.json({ success: true, status: 'paid' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/admin/sip-payouts', isAdminStrict, (req, res) => res.json({ success: true, data: [] }));

// Order statuses for admin dashboard (delivery_status in DB)
const ORDER_STATUSES = ['New', 'Accepted', 'Ready', 'Dispatched', 'Delivered', 'Cancelled'];
const STATUS_TO_DB = { New: ['PENDING', 'NEW'], Accepted: 'ACCEPTED', Ready: 'READY', Dispatched: 'DISPATCHED', Delivered: 'DELIVERED', Cancelled: 'CANCELLED' };

function normalizeCheckoutMobile(raw) {
    return String(raw || '').replace(/\D/g, '').slice(-10);
}

function parseCheckoutContact(body) {
    const src = body && typeof body === 'object' ? body : {};
    const name = String(
        src.checkout_contact_name || src.contact_name || src.name || '',
    ).trim();
    const mobile = normalizeCheckoutMobile(
        src.checkout_contact_mobile || src.contact_mobile || src.mobile_number || src.mobile,
    );
    return { name, mobile };
}

function validateCheckoutContact(contact) {
    if (!contact || contact.name.length < 2) {
        return 'Enter your full name (at least 2 characters)';
    }
    if (contact.mobile.length !== 10) {
        return 'Valid 10-digit mobile / WhatsApp number required';
    }
    if (!/^[6-9]/.test(contact.mobile)) {
        return 'Mobile number should start with 6, 7, 8, or 9';
    }
    return null;
}

async function persistCheckoutContact(userId, contact) {
    if (!userId || !contact?.mobile) return;
    await query(
        `UPDATE users SET
            name = COALESCE(NULLIF(TRIM($1), ''), name),
            mobile_number = COALESCE(NULLIF(TRIM($2), ''), mobile_number),
            updated_at = CURRENT_TIMESTAMP
         WHERE id = $3`,
        [contact.name, contact.mobile, userId],
    );
}

function mergeOrderCustomerFields(row) {
    if (!row || typeof row !== 'object') return row;
    const checkoutName = String(row.checkout_contact_name || '').trim();
    const checkoutMobile = String(row.checkout_contact_mobile || '').trim();
    if (!checkoutName && !checkoutMobile) return row;
    return {
        ...row,
        customer_name: checkoutName || row.customer_name || null,
        customer_mobile: checkoutMobile || row.customer_mobile || null,
    };
}

/** Merge `web_products` into `items_snapshot_json` when lines lack name / image / style / SKU (legacy orders). */
async function enrichManyOrderRows(rows) {
    if (!Array.isArray(rows) || rows.length === 0) return rows;
    const allKeys = new Set();
    const allProductIds = new Set();
    for (const row of rows) {
        let arr = row.items_snapshot_json;
        if (typeof arr === 'string') {
            try { arr = JSON.parse(arr); } catch { continue; }
        }
        if (!Array.isArray(arr)) continue;
        for (const line of arr) {
            if (!line || typeof line !== 'object') continue;
            const bc = line.barcode != null ? String(line.barcode).trim() : '';
            const sk = line.sku != null ? String(line.sku).trim() : '';
            if (bc) allKeys.add(bc);
            if (sk && sk !== bc) allKeys.add(sk);
            const pidRaw = line.product_id != null ? parseInt(String(line.product_id), 10) : NaN;
            if (!Number.isNaN(pidRaw) && pidRaw > 0) allProductIds.add(pidRaw);
        }
    }
    const barcodes = Array.from(allKeys).filter(Boolean).slice(0, 500);
    const productIds = Array.from(allProductIds).slice(0, 500);
    if (barcodes.length === 0 && productIds.length === 0) return rows;

    let products = [];
    try {
        const whereParts = [];
        const params = [];
        if (barcodes.length > 0) {
            params.push(barcodes);
            whereParts.push(`(wp.barcode::text = ANY($${params.length}::text[]) OR wp.sku::text = ANY($${params.length}::text[]))`);
        }
        if (productIds.length > 0) {
            params.push(productIds);
            whereParts.push(`wp.id = ANY($${params.length}::int[])`);
        }
        products = await query(`
            SELECT wp.id, wp.barcode, wp.sku, wp.name, wp.image_url, wp.secondary_image_url, wp.net_weight::float AS net_weight,
                   COALESCE(wp.metal_type, 'silver') AS metal_type,
                   wc.name AS style_name
            FROM web_products wp
            LEFT JOIN web_subcategories ws ON ws.id = wp.subcategory_id
            LEFT JOIN web_categories wc ON wc.id = ws.category_id
            WHERE ${whereParts.join(' OR ')}
        `, params);
    } catch (e) {
        console.warn('[enrichManyOrderRows] catalog lookup failed:', e.message);
        return rows;
    }

    const byBarcode = {};
    const bySku = {};
    const byId = {};
    for (const p of products) {
        if (p.barcode != null) byBarcode[String(p.barcode).trim()] = p;
        if (p.sku != null) bySku[String(p.sku).trim()] = p;
        if (p.id != null) byId[Number(p.id)] = p;
    }

    const mergeLine = (line) => {
        if (!line || typeof line !== 'object') return line;
        const bc = line.barcode != null ? String(line.barcode).trim() : '';
        const sk = line.sku != null ? String(line.sku).trim() : '';
        const pid = line.product_id != null ? parseInt(String(line.product_id), 10) : NaN;
        const p =
            (bc && byBarcode[bc]) ||
            (sk && bySku[sk]) ||
            (bc && bySku[bc]) ||
            (!Number.isNaN(pid) && pid > 0 ? byId[pid] : null) ||
            null;
        if (!p) return line;
        const out = { ...line };
        const currentName = String(out.item_name || line.name || '').trim();
        if (!currentName || currentName === 'Item') {
            if (p.name) out.item_name = p.name;
        }
        /** Packing PDFs need a scannable barcode column — fill from catalogue when snapshot omitted it. */
        if (!bc && p.barcode != null && String(p.barcode).trim() !== '') {
            out.barcode = String(p.barcode).trim();
        }
        if (!out.image_url && p.image_url) out.image_url = p.image_url;
        /** Prefer ERP `web_products.sku` — cart snapshots often copy barcode into `sku`. */
        if (p.sku != null && String(p.sku).trim() !== '') {
            out.sku = String(p.sku).trim();
        }
        if (!out.style_code && p.style_name) out.style_code = String(p.style_name);
        if (out.net_wt_g == null && p.net_weight != null) {
            const nw = Number(p.net_weight);
            if (!Number.isNaN(nw)) out.net_wt_g = nw;
        }
        if (!out.metal_type && p.metal_type) out.metal_type = p.metal_type;
        return out;
    };

    return rows.map((row) => {
        let next = mergeOrderCustomerFields(row);
        const arr = next.items_snapshot_json;
        if (arr == null) return next;
        let parsed = arr;
        if (typeof parsed === 'string') {
            try { parsed = JSON.parse(parsed); } catch { return next; }
        }
        if (!Array.isArray(parsed)) return next;
        return { ...next, items_snapshot_json: parsed.map(mergeLine) };
    });
}

// Admin Orders - who ordered what, when, rate, delivery
app.get('/api/admin/orders', isAdminStrict, async (req, res) => {
    try {
        const status = req.query.status && typeof req.query.status === 'string' ? req.query.status.trim() : null;
        let q = `
            SELECT o.id, o.user_id, o.total_amount, o.payment_status, o.payment_method,
                   o.delivery_status, o.items_snapshot_json, o.razorpay_order_id, o.created_at,
                   o.order_channel, o.checkout_contact_name, o.checkout_contact_mobile,
                   u.name as customer_name, u.email as customer_email, u.mobile_number as customer_mobile
            FROM orders o
            LEFT JOIN users u ON o.user_id = u.id
        `;
        const params = [];
        if (status && ORDER_STATUSES.includes(status)) {
            const dbVal = STATUS_TO_DB[status];
            if (Array.isArray(dbVal)) {
                q += ` WHERE (o.delivery_status IN (${dbVal.map((_, i) => `$${i + 1}`).join(',')}) OR o.delivery_status IS NULL)`;
                params.push(...dbVal);
            } else {
                q += ` WHERE o.delivery_status = $1`;
                params.push(dbVal);
            }
        }
        q += ` ORDER BY o.created_at DESC LIMIT 500`;
        const rows = await query(q, params);
        const enriched = await enrichManyOrderRows(rows);
        res.json({ success: true, data: enriched });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Admin: single order for packing / fulfilment (full row + customer + items_snapshot_json)
app.get('/api/admin/orders/detail/:id', isAdminStrict, async (req, res) => {
    try {
        const id = parseInt(req.params.id, 10);
        if (isNaN(id)) return res.status(400).json({ error: 'Invalid order ID' });
        const rows = await query(`
            SELECT o.*,
                   u.name AS customer_name, u.email AS customer_email, u.mobile_number AS customer_mobile
            FROM orders o
            LEFT JOIN users u ON o.user_id = u.id
            WHERE o.id = $1
        `, [id]);
        /* checkout_contact_* merged in enrichManyOrderRows via mergeOrderCustomerFields */
        if (rows.length === 0) return res.status(404).json({ error: 'Order not found' });
        const enriched = await enrichManyOrderRows([rows[0]]);
        res.json({ success: true, data: enriched[0] });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Admin: update order delivery status
app.patch('/api/admin/orders/:id/status', isAdminStrict, requireJson, async (req, res) => {
    try {
        const id = parseInt(req.params.id, 10);
        if (isNaN(id)) return res.status(400).json({ error: 'Invalid order ID' });
        const { delivery_status } = req.body || {};
        const map = { New: 'PENDING', Accepted: 'ACCEPTED', Ready: 'READY', Dispatched: 'DISPATCHED', Delivered: 'DELIVERED', Cancelled: 'CANCELLED' };
        const val = typeof delivery_status === 'string' ? map[delivery_status] || delivery_status : null;
        if (!val || !ORDER_STATUSES.includes(delivery_status)) return res.status(400).json({ error: 'Invalid status. Use: ' + ORDER_STATUSES.join(', ') });
        await query(`UPDATE orders SET delivery_status = $1, updated_at = NOW() WHERE id = $2`, [val, id]);
        res.json({ success: true, delivery_status: val });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Admin: delete order (cascade - orders table only; items in items_snapshot_json)
app.delete('/api/admin/orders/:id', isAdminStrict, async (req, res) => {
    try {
        const id = parseInt(req.params.id, 10);
        if (isNaN(id)) return res.status(400).json({ error: 'Invalid order ID' });
        const rows = await query('DELETE FROM orders WHERE id = $1 RETURNING id', [id]);
        if (rows.length === 0) return res.status(404).json({ error: 'Order not found' });
        res.json({ success: true, deleted_id: id });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

/** Matches `attention_section_key` in admin_attention_section_seen (and client `attentionSectionKey`). */
const KC_ADMIN_ATTENTION_SECTION_KEYS = new Set([
    'retail_orders',
    'b2b_purchase_orders',
    'sip_payouts',
    'rate_bookings',
    'customer_insights',
    'reseller_applications',
    'reseller_product_submissions',
    'reseller_catalog_inquiries',
]);

async function loadAdminAttentionLastSeenMap(userId) {
    const rows = await query(
        `SELECT attention_section_key, last_seen_at FROM admin_attention_section_seen WHERE user_id = $1`,
        [userId]
    );
    const m = Object.create(null);
    for (const r of rows) {
        m[r.attention_section_key] = r.last_seen_at;
    }
    return m;
}

/** Orders “touched” time for unread badges (orders.updated_at from migration 034). */
const KC_ORDER_TOUCH_SQL = `COALESCE(updated_at, created_at::timestamptz)`;

// Admin: Customer Insights - activity feed from user_activity_logs
app.get('/api/admin/insights', isAdminStrict, async (req, res) => {
    try {
        const limit = Math.min(parseInt(req.query.limit, 10) || 100, 500);
        const rows = await query(`
            SELECT l.id, l.user_id, l.session_id, l.action_type, l.target_id, l.metadata, l.created_at,
                   u.name as customer_name, u.mobile_number as customer_mobile, u.email as customer_email
            FROM user_activity_logs l
            LEFT JOIN users u ON l.user_id = u.id
            ORDER BY l.created_at DESC
            LIMIT $1
        `, [limit]);
        res.json({ success: true, data: rows });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Admin dashboard + nav: operational totals + unread badges (since last visit per attention section)
app.get('/api/admin/inbox-summary', async (req, res) => {
    try {
        const userId = req.user?.id;
        let seenMap = Object.create(null);
        if (userId != null) {
            try {
                seenMap = await loadAdminAttentionLastSeenMap(userId);
            } catch (e) {
                console.warn('inbox-summary: admin_attention_section_seen unavailable:', e.message);
                seenMap = Object.create(null);
            }
        }

        const seenRetail = seenMap.retail_orders || null;
        const seenB2b = seenMap.b2b_purchase_orders || null;
        const seenSip = seenMap.sip_payouts || null;
        const seenBookings = seenMap.rate_bookings || null;
        const seenInsights = seenMap.customer_insights || null;
        const seenResellerApps = seenMap.reseller_applications || null;
        const seenResellerProducts = seenMap.reseller_product_submissions || null;
        const seenResellerCatalog = seenMap.reseller_catalog_inquiries || null;

        const superAdminEmailSql = SUPER_ADMIN_EMAILS.map((e) =>
            `'${String(e).toLowerCase().replace(/'/g, "''")}'`,
        ).join(', ');
        const insightsUserExclusion = `LOWER(TRIM(COALESCE(email, ''))) NOT IN (${superAdminEmailSql}) AND COALESCE(role, '') NOT IN ('admin', 'super_admin')`;

        const [
            b2bRows,
            retailPendingRows,
            retailFulfillRows,
            sipRows,
            bookingRows,
            newUsersRows,
            activityRows,
            resellerAppPendingRows,
            resellerProductPendingRows,
            resellerCatalogPendingRows,
        ] = await Promise.all([
            query(`SELECT COUNT(*)::int AS n FROM orders WHERE order_channel = 'B2B_WHOLESALE' AND payment_status = 'PENDING_APPROVAL'`),
            query(`SELECT COUNT(*)::int AS n FROM orders WHERE order_channel = 'RETAIL' AND payment_status = 'PENDING'`),
            query(`SELECT COUNT(*)::int AS n FROM orders WHERE order_channel = 'RETAIL' AND payment_status = 'PAID' AND COALESCE(delivery_status, 'PENDING') NOT IN ('DELIVERED', 'CANCELLED') AND created_at >= NOW() - INTERVAL '3 days'`),
            query(`SELECT COUNT(*)::int AS n FROM sip_payout_requests WHERE LOWER(TRIM(status)) IN ('pending', 'pending_admin_approval')`),
            query(`SELECT COUNT(*)::int AS n FROM bookings WHERE status = 'booked' AND created_at >= NOW() - INTERVAL '7 days'`),
            query(`SELECT COUNT(*)::int AS n FROM users WHERE created_at >= NOW() - INTERVAL '7 days' AND ${insightsUserExclusion}`),
            query(`SELECT COUNT(*)::int AS n FROM user_activity_logs WHERE created_at >= NOW() - INTERVAL '24 hours'`),
            query(`SELECT COUNT(*)::int AS n FROM reseller_applications WHERE application_status = 'pending'`).catch(() => [{ n: 0 }]),
            query(`SELECT COUNT(*)::int AS n FROM reseller_product_submissions WHERE submission_status = 'pending'`).catch(() => [{ n: 0 }]),
            query(`SELECT COUNT(*)::int AS n FROM shared_catalog_inquiries WHERE inquiry_status = 'pending' AND created_at >= NOW() - INTERVAL '30 days'`).catch(() => [{ n: 0 }]),
        ]);

        const b2bOrdersPendingApproval = Number(b2bRows[0]?.n || 0);
        const retailOrdersPaymentPending = Number(retailPendingRows[0]?.n || 0);
        const retailOrdersRecentFulfillment = Number(retailFulfillRows[0]?.n || 0);
        const sipPayoutsPending = Number(sipRows[0]?.n || 0);
        const rateBookingsRecentBooked = Number(bookingRows[0]?.n || 0);
        const newCustomersLast7Days = Number(newUsersRows[0]?.n || 0);
        const customerActivityEvents24h = Number(activityRows[0]?.n || 0);
        const resellerApplicationsPending = Number(resellerAppPendingRows[0]?.n || 0);
        const resellerProductSubmissionsPending = Number(resellerProductPendingRows[0]?.n || 0);
        const resellerCatalogInquiriesPending = Number(resellerCatalogPendingRows[0]?.n || 0);

        let insightsAttentionOperational = newCustomersLast7Days;
        if (insightsAttentionOperational === 0 && customerActivityEvents24h > 0) {
            insightsAttentionOperational = Math.min(customerActivityEvents24h, 99);
        }

        const retailOrderUnreadBase = `order_channel = 'RETAIL' AND (
            payment_status = 'PENDING'
            OR (
                payment_status = 'PAID'
                AND COALESCE(delivery_status, 'PENDING') NOT IN ('DELIVERED', 'CANCELLED')
                AND created_at >= NOW() - INTERVAL '3 days'
            )
        )`;
        const retailOrdersUnreadRows = seenRetail
            ? await query(
                `SELECT COUNT(*)::int AS n FROM orders WHERE ${retailOrderUnreadBase} AND ${KC_ORDER_TOUCH_SQL} > $1`,
                [seenRetail]
            )
            : await query(`SELECT COUNT(*)::int AS n FROM orders WHERE ${retailOrderUnreadBase}`);
        const retailOrdersUnread = Number(retailOrdersUnreadRows[0]?.n || 0);

        const b2bUnreadRows = seenB2b
            ? await query(
                `SELECT COUNT(*)::int AS n FROM orders WHERE order_channel = 'B2B_WHOLESALE' AND payment_status = 'PENDING_APPROVAL' AND ${KC_ORDER_TOUCH_SQL} > $1`,
                [seenB2b]
            )
            : await query(`SELECT COUNT(*)::int AS n FROM orders WHERE order_channel = 'B2B_WHOLESALE' AND payment_status = 'PENDING_APPROVAL'`);
        const b2bOrdersUnread = Number(b2bUnreadRows[0]?.n || 0);

        const sipUnreadRows = seenSip
            ? await query(
                `SELECT COUNT(*)::int AS n FROM sip_payout_requests WHERE LOWER(TRIM(status)) IN ('pending', 'pending_admin_approval') AND COALESCE(created_at::timestamptz, request_date::timestamptz) > $1`,
                [seenSip]
            )
            : await query(`SELECT COUNT(*)::int AS n FROM sip_payout_requests WHERE LOWER(TRIM(status)) IN ('pending', 'pending_admin_approval')`);
        const sipPayoutsUnread = Number(sipUnreadRows[0]?.n || 0);

        const bookingUnreadRows = seenBookings
            ? await query(
                `SELECT COUNT(*)::int AS n FROM bookings WHERE status = 'booked' AND created_at >= NOW() - INTERVAL '7 days' AND created_at::timestamptz > $1`,
                [seenBookings]
            )
            : await query(`SELECT COUNT(*)::int AS n FROM bookings WHERE status = 'booked' AND created_at >= NOW() - INTERVAL '7 days'`);
        const rateBookingsUnread = Number(bookingUnreadRows[0]?.n || 0);

        let insightsUnread = insightsAttentionOperational;
        if (seenInsights) {
            const suRows = await query(
                `SELECT COUNT(*)::int AS n FROM users WHERE created_at >= NOW() - INTERVAL '7 days' AND ${insightsUserExclusion} AND created_at::timestamptz > $1`,
                [seenInsights]
            );
            const actRows = await query(
                `SELECT COUNT(*)::int AS n FROM user_activity_logs WHERE created_at >= NOW() - INTERVAL '24 hours' AND created_at::timestamptz > $1`,
                [seenInsights]
            );
            const suN = Number(suRows[0]?.n || 0);
            const actN = Number(actRows[0]?.n || 0);
            insightsUnread = suN;
            if (insightsUnread === 0 && actN > 0) insightsUnread = Math.min(actN, 99);
        }

        const resellerAppsUnreadRows = seenResellerApps
            ? await query(
                `SELECT COUNT(*)::int AS n FROM reseller_applications
                 WHERE application_status = 'pending' AND created_at::timestamptz > $1`,
                [seenResellerApps],
            ).catch(() => [{ n: resellerApplicationsPending }])
            : await query(
                `SELECT COUNT(*)::int AS n FROM reseller_applications WHERE application_status = 'pending'`,
            ).catch(() => [{ n: resellerApplicationsPending }]);
        const resellerApplicationsUnread = Number(resellerAppsUnreadRows[0]?.n || 0);

        const resellerProductUnreadRows = seenResellerProducts
            ? await query(
                `SELECT COUNT(*)::int AS n FROM reseller_product_submissions
                 WHERE submission_status = 'pending' AND created_at::timestamptz > $1`,
                [seenResellerProducts],
            ).catch(() => [{ n: resellerProductSubmissionsPending }])
            : await query(
                `SELECT COUNT(*)::int AS n FROM reseller_product_submissions WHERE submission_status = 'pending'`,
            ).catch(() => [{ n: resellerProductSubmissionsPending }]);
        const resellerProductSubmissionsUnread = Number(resellerProductUnreadRows[0]?.n || 0);

        const resellerCatalogUnread = await countCatalogInquiriesAttention(query, seenResellerCatalog).catch(() => resellerCatalogInquiriesPending);

        const insights = {
            newSignupsLast7Days: newCustomersLast7Days,
            hasVisitorActivity24h: customerActivityEvents24h > 0,
        };

        const badgesByHref = {
            '/admin/rates': 0,
            '/admin/sip/plans': 0,
            '/admin/sip/payouts': sipPayoutsUnread,
            '/admin/liabilities': 0,
            '/admin/transactions': 0,
            '/admin/products': resellerProductSubmissionsUnread,
            '/admin/bookings': rateBookingsUnread,
            '/admin/orders': retailOrdersUnread,
            '/admin/orders/b2b': b2bOrdersUnread,
            '/admin/b2b-clients': resellerApplicationsUnread,
            '/admin/reseller-catalog-analytics': resellerCatalogUnread,
            '/admin/promos': 0,
            '/admin/insights': insightsUnread,
            '/admin/developer': 0,
        };

        const totalAttentionCount =
            retailOrdersPaymentPending +
            retailOrdersRecentFulfillment +
            b2bOrdersPendingApproval +
            sipPayoutsPending +
            rateBookingsRecentBooked +
            resellerApplicationsPending +
            resellerProductSubmissionsPending +
            resellerCatalogInquiriesPending;

        const unreadSum =
            retailOrdersUnread +
            b2bOrdersUnread +
            sipPayoutsUnread +
            rateBookingsUnread +
            insightsUnread +
            resellerApplicationsUnread +
            resellerProductSubmissionsUnread +
            resellerCatalogUnread;
        const navAttentionCount = Math.min(99, unreadSum);

        res.json({
            success: true,
            data: {
                counts: {
                    retailOrdersPaymentPending,
                    retailOrdersRecentFulfillment,
                    b2bOrdersPendingApproval,
                    sipPayoutsPending,
                    rateBookingsRecentBooked,
                    newCustomersLast7Days,
                    customerActivityEvents24h,
                    resellerApplicationsPending,
                    resellerProductSubmissionsPending,
                    resellerCatalogInquiriesPending,
                },
                insights,
                badgesByHref,
                totalAttentionCount,
                navAttentionCount,
                unreadCountsByAttentionSectionKey: {
                    retail_orders: retailOrdersUnread,
                    b2b_purchase_orders: b2bOrdersUnread,
                    sip_payouts: sipPayoutsUnread,
                    rate_bookings: rateBookingsUnread,
                    customer_insights: insightsUnread,
                    reseller_applications: resellerApplicationsUnread,
                    reseller_product_submissions: resellerProductSubmissionsUnread,
                    reseller_catalog_inquiries: resellerCatalogUnread,
                },
                generatedAt: new Date().toISOString(),
            },
        });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

app.post('/api/admin/attention/mark-seen', async (req, res) => {
    try {
        const key = String(req.body?.attentionSectionKey || '').trim();
        if (!KC_ADMIN_ATTENTION_SECTION_KEYS.has(key)) {
            return res.status(400).json({
                success: false,
                error: 'Invalid attentionSectionKey',
            });
        }
        const userId = req.user?.id;
        if (userId == null) {
            return res.status(401).json({ success: false, error: 'Not authenticated' });
        }
        await query(
            `INSERT INTO admin_attention_section_seen (user_id, attention_section_key, last_seen_at, updated_at)
             VALUES ($1, $2, NOW(), NOW())
             ON CONFLICT (user_id, attention_section_key)
             DO UPDATE SET last_seen_at = NOW(), updated_at = NOW()`,
            [userId, key]
        );
        res.json({ success: true, attentionSectionKey: key });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

function normalizeDesignGroupOrder(raw) {
    if (raw == null) return null;
    if (Array.isArray(raw)) {
        return raw.map((x) => String(x).trim()).filter(Boolean);
    }
    if (typeof raw === 'string') {
        try {
            const p = JSON.parse(raw);
            if (Array.isArray(p)) {
                return p.map((x) => String(x).trim()).filter(Boolean);
            }
        } catch {
            /* ignore */
        }
    }
    return null;
}

/** Retail tags on web_subcategories — must match client/src/lib/catalog-retail-tags.ts */
const CATALOG_AUDIENCE_VALUES = new Set(['women', 'men', 'kids', 'unisex']);
const CATALOG_PRODUCT_TYPE_VALUES = new Set([
    'necklace', 'bangle', 'bracelet', 'ring', 'pendant', 'pendant_set',
    'earring', 'chain', 'set', 'kada', 'other',
]);

function normalizeCatalogAudienceDb(raw) {
    const v = String(raw ?? '').trim().toLowerCase();
    if (!v) return null;
    return CATALOG_AUDIENCE_VALUES.has(v) ? v : null;
}

function normalizeCatalogProductTypeDb(raw) {
    const v = String(raw ?? '').trim().toLowerCase().replace(/\s+/g, '_');
    if (!v) return null;
    return CATALOG_PRODUCT_TYPE_VALUES.has(v) ? v : null;
}

function mapSubcategoryRetailTags(s) {
    let designGroupsDiscovered = [];
    const raw = s.design_groups_discovered;
    if (Array.isArray(raw)) {
        designGroupsDiscovered = raw.map((x) => String(x).trim()).filter(Boolean);
    } else if (typeof raw === 'string' && raw.trim()) {
        try {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
                designGroupsDiscovered = parsed.map((x) => String(x).trim()).filter(Boolean);
            }
        } catch {
            designGroupsDiscovered = [];
        }
    }
    return {
        id: s.id,
        name: s.name,
        slug: s.slug,
        design_group_order: normalizeDesignGroupOrder(s.design_group_order),
        design_groups_discovered: designGroupsDiscovered,
        audience: normalizeCatalogAudienceDb(s.audience),
        product_type: normalizeCatalogProductTypeDb(s.product_type),
        product_count: Number(s.product_count ?? 0) || 0,
        has_gold: !!s.has_gold,
        has_silver: !!s.has_silver,
        has_diamond: !!s.has_diamond,
        has_gifting: !!s.has_gifting,
    };
}

// Public catalog - published categories only (Style → SKU → Products)
// Reads from web_products (ERP-synced data) with image_url, mc_rate, etc.
app.get('/api/catalog', async (req, res) => {
    try {
        const cats = await query(`
            SELECT id, name, slug, image_url,
                   COALESCE(discount_percentage, 0)::float AS discount_percentage,
                   COALESCE(discount_by_metal, '{}'::jsonb) AS discount_by_metal
            FROM web_categories
            WHERE is_published = true
            ORDER BY sort_order, name
        `);
        let categories = [];
        for (const c of cats) {
            const subs = await query(`
                SELECT id, name, slug, design_group_order, audience, product_type FROM web_subcategories
                WHERE category_id = $1 ORDER BY sort_order, name
            `, [c.id]);
            const subcategories = [];
            for (const s of subs) {
                const products = await query(`
                    SELECT
                        wp.id, wp.sku, wp.barcode, wp.name, wp.size, wp.image_url, wp.secondary_image_url,
                        box_image_url, video_url, subcategory_id,
                        wp.gross_weight::float AS gross_weight,
                        wp.net_weight::float   AS net_weight,
                        weight_display,
                        wastage_pct::float AS wastage_pct,
                        chain_weight::float AS chain_weight,
                        pendant_weight::float AS pendant_weight,
                        earring_weight::float AS earring_weight,
                        purity::float       AS purity,
                        mc_rate::float      AS mc_rate,
                        mc_type,
                        COALESCE(fixed_price, 0)::float AS fixed_price,
                        COALESCE(stone_charges, 0)::float AS stone_charges,
                        COALESCE(box_charges, 0)::float AS box_charges,
                        COALESCE(with_box_charges_only, false) AS with_box_charges_only,
                        COALESCE(mrp_rate_behind_box, 0)::float AS mrp_rate_behind_box,
                        design_group,
                        COALESCE(metal_type, 'silver') AS metal_type,
                        diamond_carat, diamond_cut, diamond_color, diamond_clarity, certificate_url,
                        COALESCE(wp.quantity, 1)::int AS quantity,
                        COALESCE(u.reseller_hide_prices, false) AS reseller_hide_prices,
                        COALESCE(u.reseller_show_live_stock, false) AS reseller_show_live_stock,
                        wp.updated_at
                    FROM web_products wp
                    LEFT JOIN users u ON u.id = wp.submitted_by_user_id
                    WHERE wp.subcategory_id = $1 AND (wp.is_active IS NULL OR wp.is_active = true)
                `, [s.id]);
                const dgOrder = normalizeDesignGroupOrder(s.design_group_order);
                const productsOrdered = sortCatalogProductsByDesignGroupOrder(products, dgOrder);
                const productsWithDiscount = productsOrdered.map((p) => {
                    const categoryDisc = resolveCategoryDiscountPct(c, p.metal_type);
                    return {
                        ...p,
                        discount_percentage: categoryDisc,
                    };
                });
                const mapped = mapSubcategoryRetailTags(s);
                mapped.products = productsWithDiscount;
                subcategories.push(mapped);
            }
            categories.push({ id: c.id, name: c.name, slug: c.slug, image_url: c.image_url, subcategories });
        }
        categories = mergeCatalogStyleBranches(categories);
        const domain =
            normalizeDomain(req.query?.domain) ||
            normalizeDomain(req.headers['x-storefront-domain']) ||
            normalizeDomain(req.headers['x-custom-domain']);
        let filtered = categories;
        let catalogResellerId = null;
        if (domain) {
            const reseller = await findResellerByDomain(domain);
            catalogResellerId = reseller?.id || null;
            const allowed = reseller?.allowed_category_ids;
            if (Array.isArray(allowed) && allowed.length > 0) {
                const built = await buildFilteredStorefrontCatalogForReseller(
                    query,
                    categories,
                    reseller.id,
                    allowed,
                    reseller?.allowed_category_metals,
                );
                filtered = built.categories;
                scheduleReplaySkippedKumuduEvents(
                    {
                        query,
                        pool,
                        getPublicApiBaseUrl,
                        lookUpSecondaryDisk,
                        resolveSecondaryUrlFromPayload,
                        uploadsWebProductsDir,
                    },
                    reseller.id,
                );
            }
        } else if (req.isAuthenticated() && req.user?.id) {
            const sessionTier = String(req.user.customer_tier || '').toUpperCase();
            const sessionRole = String(req.user.role || '').toLowerCase();
            const sessionIsStaffAdmin =
                sessionRole === 'admin' ||
                sessionRole === 'super_admin' ||
                sessionTier === 'ADMIN';
            if (sessionTier === 'RESELLER' && !sessionIsStaffAdmin) {
                const scopeRows = await query(
                    `SELECT id, allowed_category_ids,
                            COALESCE(allowed_category_metals, '{}'::jsonb) AS allowed_category_metals
                     FROM users WHERE id = $1`,
                    [req.user.id],
                );
                const scopeUser = scopeRows[0];
                const sessionAllowed = scopeUser?.allowed_category_ids;
                if (Array.isArray(sessionAllowed) && sessionAllowed.length > 0) {
                    const built = await buildFilteredStorefrontCatalogForReseller(
                        query,
                        categories,
                        scopeUser.id,
                        sessionAllowed,
                        parseAllowedCategoryMetals(scopeUser.allowed_category_metals),
                    );
                    filtered = built.categories;
                    catalogResellerId = scopeUser.id;
                }
            }
        }
        if (catalogResellerId) {
            for (const cat of filtered) {
                for (const sub of cat.subcategories || []) {
                    if (Array.isArray(sub.products) && sub.products.length) {
                        sub.products = await applyOwnPricesToProducts(
                            query,
                            catalogResellerId,
                            sub.products,
                        );
                    }
                }
            }
        }
        if (catalogResellerId) {
            res.setHeader('Cache-Control', 'no-store, max-age=0');
        }
        res.json({ categories: filtered });
    } catch (error) {
        console.error('Catalog error:', error);
        res.json({ categories: [] });
    }
});

/**
 * RESELLER tier: shared links may only include SKUs/barcodes under allowed web_categories.
 */
async function validateResellerSharedProducts(userId, identifiers) {
    const uid = parseInt(String(userId || ''), 10);
    if (!uid || Number.isNaN(uid)) return;
    const rows = await query(`SELECT customer_tier, allowed_category_ids FROM users WHERE id = $1`, [uid]);
    if (!rows.length) return;
    const tier = String(rows[0].customer_tier || '').toUpperCase();
    if (tier !== 'RESELLER') return;
    const allowed = rows[0].allowed_category_ids;
    if (!allowed || !Array.isArray(allowed) || allowed.length === 0) return;
    const distinct = [...new Set(identifiers.map(String))];
    const r = await query(
        `SELECT COUNT(*)::int AS n FROM unnest($1::text[]) AS bid(code)
         WHERE EXISTS (
            SELECT 1 FROM web_products wp
            INNER JOIN web_subcategories ws ON ws.id = wp.subcategory_id
            WHERE (wp.barcode::text = bid.code OR wp.sku::text = bid.code)
            AND ws.category_id = ANY($2::int[])
            AND (wp.is_active IS NULL OR wp.is_active = true)
         )`,
        [distinct, allowed],
    );
    const cnt = Number(r[0]?.n || 0);
    if (cnt !== distinct.length) {
        const er = new Error('Selection includes items outside your allowed categories');
        er.code = 'RESELLER_CATEGORY_DENIED';
        throw er;
    }
}

const { randomUUID } = require('crypto');
const UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function userHasAdminDashboardAccess(user) {
    if (!user) return false;
    const email = String(user.email || '')
        .toLowerCase()
        .trim();
    const role = String(user.role || '');
    return isSuperAdmin(email) || role === 'super_admin' || role === 'admin';
}

async function buildSharedCatalogShareUrl(catalogUuid, creatorUserId) {
    let clientSite =
        (process.env.NEXT_PUBLIC_SITE_URL || process.env.CLIENT_URL || '').trim().replace(/\/$/, '') ||
        'https://kcjewellers.co.in';
    const uid = creatorUserId != null ? parseInt(String(creatorUserId), 10) : null;
    if (Number.isFinite(uid) && uid > 0) {
        const urows = await query(`SELECT customer_tier, custom_domain FROM users WHERE id = $1`, [uid]);
        const tier = String(urows[0]?.customer_tier || '').toUpperCase();
        if (tier === 'RESELLER') {
            const cd = String(urows[0]?.custom_domain || '')
                .trim()
                .replace(/^https?:\/\//i, '')
                .split('/')[0]
                .split(':')[0]
                .toLowerCase();
            if (cd) {
                clientSite = `https://${cd}`;
            }
        }
    }
    return `${clientSite}/shared/${catalogUuid}`;
}

/** Persist & retrieve brochure markup % reliably (handles numeric strings from JSON/forms). */
function parseSharedMarkupPct(raw) {
    if (raw == null || raw === '') return 0;
    const n =
        typeof raw === 'number' && Number.isFinite(raw)
            ? raw
            : parseFloat(String(raw).replace(/,/g, '').trim());
    if (!Number.isFinite(n)) return 0;
    return Math.max(0, Math.min(1000, n));
}

/** Brochure customer discount % — keyword discountPercentage / shared_catalogs.discount_percentage */
function parseSharedDiscountPct(raw) {
    if (raw == null || raw === '') return 0;
    const n =
        typeof raw === 'number' && Number.isFinite(raw)
            ? raw
            : parseFloat(String(raw).replace(/,/g, '').trim());
    if (!Number.isFinite(n)) return 0;
    return Math.max(0, Math.min(100, n));
}

const PRICING_SLAB_KINDS = new Set(['standard', 'slab_r', 'slab_r1', 'slab_w', 'slab_f']);

function parsePricingSlab(raw) {
    const s = String(raw || 'standard').trim().toLowerCase();
    return PRICING_SLAB_KINDS.has(s) ? s : 'standard';
}

function clampSlabPct(n, lo = 0, hi = 100) {
    const v = Number(n);
    if (!Number.isFinite(v)) return 0;
    return Math.max(lo, Math.min(hi, v));
}

/** Sanitize admin/reseller slab defaults stored on users.reseller_slab_settings. */
function parseResellerSlabSettingsServer(raw) {
    if (!raw || typeof raw !== 'object') return {};
    const tier = (key) => {
        const t = raw[key];
        if (!t || typeof t !== 'object') return undefined;
        const row = {
            mc_discount_pct: clampSlabPct(t.mc_discount_pct),
            mc_gm_discount_pct: clampSlabPct(t.mc_gm_discount_pct),
            silver_rate_offset_per_g: Math.max(0, Number(t.silver_rate_offset_per_g) || 0),
            gold_rate_offset_per_g: Math.max(0, Number(t.gold_rate_offset_per_g) || 0),
            wastage_discount_pct: clampSlabPct(t.wastage_discount_pct),
            gift_discount_pct: clampSlabPct(t.gift_discount_pct),
            margin_pct: Math.max(0, Math.min(1000, Number(t.margin_pct) || 0)),
        };
        return row;
    };
    return {
        slab_r: tier('slab_r'),
        slab_r1: tier('slab_r1'),
        slab_w: tier('slab_w'),
        slab_f: tier('slab_f'),
        gold_slab_r: tier('gold_slab_r'),
        gold_slab_r1: tier('gold_slab_r1'),
        gold_slab_w: tier('gold_slab_w'),
        gold_slab_f: tier('gold_slab_f'),
    };
}

function parseWholesaleRatePerG(raw) {
    if (raw == null || raw === '') return null;
    const n =
        typeof raw === 'number' && Number.isFinite(raw)
            ? raw
            : parseFloat(String(raw).replace(/,/g, '').trim());
    if (!Number.isFinite(n) || n <= 0) return null;
    return Math.min(n, 999999);
}

/** Which fine-metal wholesale ₹/g inputs a shared catalogue slab link requires. */
async function sharedCatalogSlabMetalRequirements(barcodes) {
    const needs = { gold: false, silver: false };
    if (!Array.isArray(barcodes) || barcodes.length === 0) return needs;
    const rows = await query(
        `SELECT DISTINCT LOWER(COALESCE(metal_type, 'silver')) AS metal_type,
                COALESCE(fixed_price, 0)::float AS fixed_price
         FROM web_products
         WHERE barcode = ANY($1::text[])
         AND (is_active IS NULL OR is_active = true)`,
        [barcodes],
    );
    for (const row of rows) {
        if (Number(row.fixed_price) > 0) continue;
        const mt = String(row.metal_type || '').toLowerCase();
        if (mt.startsWith('gold')) needs.gold = true;
        if (mt.startsWith('silver')) needs.silver = true;
    }
    return needs;
}

function sharedCatalogSlabJsonFields(row) {
    const pricingSlab = parsePricingSlab(row?.pricing_slab);
    let slabSettingsSnapshot = row?.slab_settings_snapshot ?? null;
    if (typeof slabSettingsSnapshot === 'string') {
        try {
            slabSettingsSnapshot = JSON.parse(slabSettingsSnapshot);
        } catch {
            slabSettingsSnapshot = null;
        }
    }
    let uploadedMcSlabRowsSnapshot = row?.uploaded_mc_slab_rows_snapshot ?? null;
    if (typeof uploadedMcSlabRowsSnapshot === 'string') {
        try {
            uploadedMcSlabRowsSnapshot = JSON.parse(uploadedMcSlabRowsSnapshot);
        } catch {
            uploadedMcSlabRowsSnapshot = null;
        }
    }
    const uploadedMcSlabKey = row?.uploaded_mc_slab_key
        ? parseUploadedMcSlabKey(row.uploaded_mc_slab_key)
        : null;
    return {
        pricingSlab,
        slabSettingsSnapshot: slabSettingsSnapshot || null,
        wholesaleGoldRatePerG:
            row?.slab_wholesale_gold_rate_per_g != null
                ? Number(row.slab_wholesale_gold_rate_per_g)
                : null,
        wholesaleSilverRatePerG:
            row?.slab_wholesale_silver_rate_per_g != null
                ? Number(row.slab_wholesale_silver_rate_per_g)
                : null,
        uploadedMcSlabKey,
        uploadedMcSlabRowsSnapshot: sanitizeStoredRows(uploadedMcSlabRowsSnapshot),
    };
}

/** Sort shared-catalog barcodes to match public catalogue order (style → SKU → design group → size). */
async function sortSharedCatalogProductIds(barcodes, options = {}) {
    const ids = [...new Set((barcodes || []).map((x) => String(x).trim()).filter(Boolean))];
    if (ids.length <= 1) return ids;
    const catalogShowLiveStock = !!options.showLiveStock;

    const rows = await query(
        `SELECT
            TRIM(wp.barcode::text) AS barcode,
            TRIM(COALESCE(wp.design_group, '')) AS design_group,
            wp.size,
            wp.updated_at,
            wp.id,
            COALESCE(wp.quantity, 0)::int AS quantity,
            COALESCE(wp.make_to_order_only, false) AS make_to_order_only,
            COALESCE(u.reseller_show_live_stock, false) AS reseller_show_live_stock,
            ws.id AS subcategory_id,
            COALESCE(ws.sort_order, 0)::int AS subcategory_sort,
            ws.design_group_order,
            COALESCE(wc.sort_order, 0)::int AS category_sort
        FROM web_products wp
        JOIN web_subcategories ws ON ws.id = wp.subcategory_id
        JOIN web_categories wc ON wc.id = ws.category_id
        LEFT JOIN users u ON u.id = wp.submitted_by_user_id
        WHERE wp.barcode::text = ANY($1::text[])`,
        [ids],
    );
    const byBarcode = new Map(rows.map((r) => [String(r.barcode), r]));
    const rowForSort = (id) => {
        const r = byBarcode.get(id);
        if (!r) return r;
        return {
            ...r,
            show_live_stock: catalogShowLiveStock || !!r.reseller_show_live_stock,
        };
    };
    const sorted = ids
        .filter((id) => byBarcode.has(id))
        .sort((a, b) => compareCatalogProductRows(rowForSort(a), rowForSort(b)));
    for (const id of ids) {
        if (!sorted.includes(id)) sorted.push(id);
    }
    return sorted;
}

/** Brochure product row — include all size variants for each selected design_group (silver + gift items). */
async function expandGiftingSizeVariantsForBrochure(products) {
    if (!Array.isArray(products) || products.length === 0) return products;

    const knownBarcodes = new Set(
        products.map((p) => String(p.barcode || '').trim()).filter(Boolean),
    );
    const pairKeys = new Map();
    for (const p of products) {
        const dg = String(p.design_group || '').trim();
        const subId = p.subcategory_id;
        const hasSize = String(p.size ?? '').trim() !== '';
        if (!dg || subId == null || !hasSize) continue;
        pairKeys.set(`${subId}\0${dg}`, { subId, dg });
    }
    if (pairKeys.size === 0) return products;

    const pairs = [...pairKeys.values()];
    const valuesSql = pairs
        .map((_, i) => `($${i * 2 + 1}::int, $${i * 2 + 2}::text)`)
        .join(', ');
    const pairParams = pairs.flatMap((x) => [x.subId, x.dg]);

    const siblingRows = await query(
        `SELECT
            wp.id, wp.sku, wp.barcode, wp.name AS name, wp.image_url, wp.secondary_image_url,
            wp.box_image_url, wp.video_url,
            wp.gross_weight::float AS gross_weight,
            wp.net_weight::float AS net_weight,
            wp.weight_display,
            wp.wastage_pct::float AS wastage_pct,
            wp.chain_weight::float AS chain_weight,
            wp.pendant_weight::float AS pendant_weight,
            wp.earring_weight::float AS earring_weight,
            wp.purity::float AS purity,
            wp.mc_rate::float AS mc_rate,
            wp.mc_type,
            COALESCE(wp.fixed_price, 0)::float AS fixed_price,
            COALESCE(wp.stone_charges, 0)::float AS stone_charges,
            COALESCE(wp.box_charges, 0)::float AS box_charges,
            COALESCE(wp.with_box_charges_only, false) AS with_box_charges_only,
            COALESCE(wp.mrp_rate_behind_box, 0)::float AS mrp_rate_behind_box,
            COALESCE(wp.metal_type, 'silver') AS metal_type,
            wp.size,
            wp.design_group,
            wp.diamond_carat, wp.diamond_cut, wp.diamond_color, wp.diamond_clarity, wp.certificate_url,
            COALESCE(wp.discount_percentage, 0)::float AS product_discount_percentage,
            COALESCE(wc.discount_percentage, 0)::float AS category_discount_percentage,
            COALESCE(wc.discount_by_metal, '{}'::jsonb) AS category_discount_by_metal,
            wc.name AS style_name,
            ws.id AS subcategory_id,
            ws.name AS subcategory_name,
            ws.slug AS subcategory_slug,
            COALESCE(ws.sort_order, 0)::int AS subcategory_sort_order
        FROM web_products wp
        JOIN web_subcategories ws ON ws.id = wp.subcategory_id
        JOIN web_categories wc ON wc.id = ws.category_id
        WHERE (wp.is_active IS NULL OR wp.is_active = true)
        AND (wp.subcategory_id, TRIM(COALESCE(wp.design_group, ''))) IN (VALUES ${valuesSql})`,
        pairParams,
    );

    const merged = [...products];
    for (const row of siblingRows) {
        const bc = String(row.barcode || '').trim();
        if (!bc || knownBarcodes.has(bc)) continue;
        knownBarcodes.add(bc);
        merged.push(row);
    }
    return merged;
}

/** Parse frozen live rates from shared_catalogs.rates_snapshot (JSONB). */
function parseSharedCatalogRatesSnapshot(raw) {
    if (raw == null) return null;
    if (Array.isArray(raw)) return raw;
    if (typeof raw === 'string') {
        try {
            const parsed = JSON.parse(raw);
            return Array.isArray(parsed) ? parsed : null;
        } catch {
            return null;
        }
    }
    return null;
}

/** RESELLER accounts with admin `reseller_hide_prices` — snapshot on shared_catalogs.hide_prices at link creation. */
async function resellerHidePricesForUser(userId) {
    const uid = parseInt(String(userId), 10);
    if (!Number.isFinite(uid) || uid <= 0) return false;
    const rows = await query(
        `SELECT customer_tier, COALESCE(reseller_hide_prices, false) AS reseller_hide_prices
         FROM users WHERE id = $1`,
        [uid],
    );
    if (!rows.length) return false;
    if (String(rows[0].customer_tier || '').toUpperCase() !== 'RESELLER') return false;
    return !!rows[0].reseller_hide_prices;
}

/** RESELLER accounts with admin `reseller_show_live_stock` — snapshot on shared_catalogs.show_live_stock at link creation. */
async function resellerShowLiveStockForUser(userId) {
    const uid = parseInt(String(userId), 10);
    if (!Number.isFinite(uid) || uid <= 0) return false;
    try {
        const rows = await query(
            `SELECT customer_tier, COALESCE(reseller_show_live_stock, false) AS reseller_show_live_stock
             FROM users WHERE id = $1`,
            [uid],
        );
        if (!rows.length) return false;
        if (String(rows[0].customer_tier || '').toUpperCase() !== 'RESELLER') return false;
        return !!rows[0].reseller_show_live_stock;
    } catch (e) {
        const msg = String(e.message || '');
        if (msg.includes('reseller_show_live_stock')) {
            await pool.query(
                'ALTER TABLE users ADD COLUMN IF NOT EXISTS reseller_show_live_stock BOOLEAN NOT NULL DEFAULT false',
            );
            return resellerShowLiveStockForUser(userId);
        }
        throw e;
    }
}

/** RESELLER accounts with admin `reseller_hide_shared_catalog_pdf` — snapshot on shared_catalogs.hide_pdf. */
async function resellerHideSharedCatalogPdfForUser(userId) {
    const uid = parseInt(String(userId), 10);
    if (!Number.isFinite(uid) || uid <= 0) return false;
    try {
        const rows = await query(
            `SELECT customer_tier, COALESCE(reseller_hide_shared_catalog_pdf, false) AS reseller_hide_shared_catalog_pdf
             FROM users WHERE id = $1`,
            [uid],
        );
        if (!rows.length) return false;
        if (String(rows[0].customer_tier || '').toUpperCase() !== 'RESELLER') return false;
        return !!rows[0].reseller_hide_shared_catalog_pdf;
    } catch (e) {
        const msg = String(e.message || '');
        if (msg.includes('reseller_hide_shared_catalog_pdf')) {
            await pool.query(
                'ALTER TABLE users ADD COLUMN IF NOT EXISTS reseller_hide_shared_catalog_pdf BOOLEAN NOT NULL DEFAULT false',
            );
            return resellerHideSharedCatalogPdfForUser(userId);
        }
        throw e;
    }
}

/** When brochure creator is RESELLER, mirror catalogue wholesale pricing before link markup. */
function creatorWholesaleForBrochure(row) {
    if (!row || !row.created_by_user_id) return null;
    const tier = String(row.creator_customer_tier || '').toUpperCase();
    if (tier !== 'RESELLER') return null;
    return {
        wholesale_markup_percent: Number(row.creator_wholesale_markup_pct ?? 0) || 0,
        wholesale_making_charge_discount_percent: Number(row.creator_wholesale_mc_disc ?? 0) || 0,
    };
}

/** 10-digit Indian mobile for brochure “share my picks” WhatsApp when creator is RESELLER. */
function selectionWhatsAppDigitsFromBrochureRow(row) {
    if (!row || !row.created_by_user_id) return null;
    const tier = String(row.creator_customer_tier || '').toUpperCase();
    if (tier !== 'RESELLER') return null;
    const raw = String(row.creator_mobile_number || '').replace(/\D/g, '');
    if (raw.length >= 10) return raw.slice(-10);
    return raw.length > 0 ? raw : null;
}

/**
 * Catalogue Builder: super-admin OR authenticated RESELLER — shared catalogue link (WhatsApp-friendly).
 * Body: { selectedProductIds, markupPercentage, discountPercentage, format: 'temporary_web_link'|'pdf', expiresAt?: ISO string }
 * PDF format is handled on the client; this endpoint only persists web links.
 */
async function resellerWebsiteSubscriptionBlock(userId, tier) {
    if (String(tier || '').toUpperCase() !== 'RESELLER' || !userId) return null;
    try {
        const access = await getWebsiteModuleAccess(query, userId);
        return access.hasAccess ? null : access;
    } catch {
        return null;
    }
}

async function assertResellerWebsiteSubscription(req, res) {
    const tier = String(req.user?.customer_tier || '').toUpperCase();
    if (tier !== 'RESELLER') return true;
    try {
        const access = await getWebsiteModuleAccess(query, req.user.id);
        if (access.hasAccess) return true;
        res.status(403).json(denialError(access));
        return false;
    } catch (e) {
        console.warn('website subscription assert:', e.message);
        return true;
    }
}

app.post('/api/admin/shared-catalog', adminLimiter, requireJson, requireSharedCatalogCreator, async (req, res) => {
    try {
        if (!(await assertResellerWebsiteSubscription(req, res))) return;
        const { selectedProductIds, markupPercentage, discountPercentage, format, expiresAt, pricingSlab, wholesaleGoldRatePerG, wholesaleSilverRatePerG, uploadedMcSlabKey } = req.body || {};
        const ids = Array.isArray(selectedProductIds)
            ? [...new Set(selectedProductIds.map((x) => String(x).trim()).filter(Boolean))]
            : [];
        if (ids.length === 0) {
            return res.status(400).json({ error: 'selectedProductIds is required and must be non-empty' });
        }
        if (ids.length > PLATFORM_MAX_PRODUCTS) {
            return res.status(400).json({ error: `Too many products (max ${PLATFORM_MAX_PRODUCTS})` });
        }
        const markup = parseSharedMarkupPct(markupPercentage);
        const discount = parseSharedDiscountPct(discountPercentage);
        const slabKind = parsePricingSlab(pricingSlab);
        const fmt = format === 'pdf' ? 'pdf' : 'temporary_web_link';

        if (fmt === 'pdf') {
            return res.json({
                success: true,
                format: 'pdf',
                message: 'Generate the PDF in the browser using selected products and markup.',
            });
        }

        const exp = expiresAt ? new Date(expiresAt) : new Date(Date.now() + 24 * 60 * 60 * 1000);
        if (Number.isNaN(exp.getTime()) || exp.getTime() <= Date.now()) {
            return res.status(400).json({ error: 'expiresAt must be a future date' });
        }
        const maxExpDays = await getSharedCatalogMaxExpiryDays(query);
        const maxExp = Date.now() + maxExpDays * 24 * 60 * 60 * 1000;
        if (exp.getTime() > maxExp) {
            return res.status(400).json({ error: `expiresAt cannot be more than ${maxExpDays} days ahead` });
        }

        try {
            await validateResellerSharedProducts(req.user?.id, ids);
        } catch (ve) {
            if (ve.code === 'RESELLER_CATEGORY_DENIED') {
                return res.status(403).json({ error: ve.message });
            }
            throw ve;
        }

        const creatorUid = req.user?.id != null ? parseInt(String(req.user.id), 10) : null;
        if (Number.isFinite(creatorUid) && creatorUid > 0) {
            const creatorTier = String(resolveUserRole(req.user)?.customer_tier || '').toUpperCase();
            if (creatorTier === 'RESELLER') {
                try {
                    await ensureSharedCatalogLimitColumns(pool);
                    await assertResellerCanCreateCatalog(query, creatorUid, ids.length);
                } catch (le) {
                    return res.status(le.status || 403).json({
                        error: le.message,
                        code: le.code || 'CATALOG_LIMIT',
                    });
                }
            }
        }

        let slabSettingsSnapshot = {};
        if (Number.isFinite(creatorUid) && creatorUid > 0) {
            try {
                const urows = await query(
                    `SELECT COALESCE(reseller_slab_settings, '{}'::jsonb) AS reseller_slab_settings FROM users WHERE id = $1`,
                    [creatorUid],
                );
                if (urows.length) {
                    slabSettingsSnapshot = parseResellerSlabSettingsServer(urows[0].reseller_slab_settings);
                }
            } catch (e) {
                const msg = String(e.message || '');
                if (msg.includes('reseller_slab_settings')) {
                    await pool.query(
                        `ALTER TABLE users ADD COLUMN IF NOT EXISTS reseller_slab_settings JSONB NOT NULL DEFAULT '{}'::jsonb`,
                    );
                } else {
                    throw e;
                }
            }
        }

        const wholesaleGold = parseWholesaleRatePerG(wholesaleGoldRatePerG);
        const wholesaleSilver = parseWholesaleRatePerG(wholesaleSilverRatePerG);
        if (slabKind === 'slab_w' || slabKind === 'slab_f') {
            const metalReq = await sharedCatalogSlabMetalRequirements(ids);
            if (metalReq.gold && wholesaleGold == null) {
                return res.status(400).json({ error: 'Enter wholesale gold rate (₹/g) for Slab W / Slab F.' });
            }
            if (metalReq.silver && wholesaleSilver == null) {
                return res.status(400).json({ error: 'Enter wholesale silver rate (₹/g) for Slab W / Slab F.' });
            }
        }

        const id = randomUUID();
        const hidePrices =
            Number.isFinite(creatorUid) && creatorUid > 0
                ? await resellerHidePricesForUser(creatorUid)
                : false;
        const showLiveStock =
            Number.isFinite(creatorUid) && creatorUid > 0
                ? await resellerShowLiveStockForUser(creatorUid)
                : false;
        const sortedIds = await sortSharedCatalogProductIds(ids, { showLiveStock });
        const hidePdf =
            Number.isFinite(creatorUid) && creatorUid > 0
                ? await resellerHideSharedCatalogPdfForUser(creatorUid)
                : false;
        const ratesSnapshot =
            Number.isFinite(creatorUid) && creatorUid > 0
                ? await getRatesSnapshotForSharedCatalogCreator(creatorUid, liveRateService)
                : (await liveRateService.getCurrentPayload())?.rates ?? [];

        let parsedUploadedMcSlabKey = parseUploadedMcSlabKey(uploadedMcSlabKey);
        let uploadedMcSlabRowsSnapshot = [];
        if (parsedUploadedMcSlabKey && Number.isFinite(creatorUid) && creatorUid > 0) {
            try {
                const uMc = await query(
                    `SELECT COALESCE(reseller_upload_slabs_enabled, false) AS enabled,
                            COALESCE(reseller_mc_slab_rows, '[]'::jsonb) AS rows
                     FROM users WHERE id = $1`,
                    [creatorUid],
                );
                if (uMc.length && uMc[0].enabled) {
                    uploadedMcSlabRowsSnapshot = sanitizeStoredRows(uMc[0].rows);
                    if (!uploadedMcSlabRowsSnapshot.length) {
                        parsedUploadedMcSlabKey = null;
                    }
                } else {
                    parsedUploadedMcSlabKey = null;
                }
            } catch (mcErr) {
                const msg = String(mcErr.message || '');
                if (msg.includes('reseller_mc_slab_rows') || msg.includes('reseller_upload_slabs_enabled')) {
                    await ensureMcSlabColumns(pool);
                } else {
                    throw mcErr;
                }
            }
        } else {
            parsedUploadedMcSlabKey = null;
        }

        try {
            await query(
                `INSERT INTO shared_catalogs (
                    id, product_ids, markup_percentage, discount_percentage, expires_at, created_by_user_id,
                    rates_snapshot, hide_prices, hide_pdf, show_live_stock, pricing_slab, slab_wholesale_gold_rate_per_g,
                    slab_wholesale_silver_rate_per_g, slab_settings_snapshot,
                    uploaded_mc_slab_key, uploaded_mc_slab_rows_snapshot
                 )
                 VALUES ($1::uuid, $2::text[], $3::float8, $4::float8, $5, $6, $7::jsonb, $8, $9, $10, $11, $12, $13, $14::jsonb, $15, $16::jsonb)`,
                [
                    id,
                    sortedIds,
                    markup,
                    discount,
                    exp,
                    Number.isFinite(creatorUid) && creatorUid > 0 ? creatorUid : null,
                    JSON.stringify(ratesSnapshot),
                    hidePrices,
                    hidePdf,
                    showLiveStock,
                    slabKind,
                    wholesaleGold,
                    wholesaleSilver,
                    JSON.stringify(slabSettingsSnapshot),
                    parsedUploadedMcSlabKey,
                    JSON.stringify(uploadedMcSlabRowsSnapshot),
                ],
            );
        } catch (insErr) {
            const msg = String(insErr.message || '');
            if (msg.includes('uploaded_mc_slab')) {
                await ensureMcSlabColumns(pool);
                await query(
                    `INSERT INTO shared_catalogs (
                        id, product_ids, markup_percentage, discount_percentage, expires_at, created_by_user_id,
                        rates_snapshot, hide_prices, hide_pdf, pricing_slab, slab_wholesale_gold_rate_per_g,
                        slab_wholesale_silver_rate_per_g, slab_settings_snapshot,
                        uploaded_mc_slab_key, uploaded_mc_slab_rows_snapshot
                     )
                     VALUES ($1::uuid, $2::text[], $3::float8, $4::float8, $5, $6, $7::jsonb, $8, $9, $10, $11, $12, $13::jsonb, $14, $15::jsonb)`,
                    [
                        id,
                        sortedIds,
                        markup,
                        discount,
                        exp,
                        Number.isFinite(creatorUid) && creatorUid > 0 ? creatorUid : null,
                        JSON.stringify(ratesSnapshot),
                        hidePrices,
                        hidePdf,
                        slabKind,
                        wholesaleGold,
                        wholesaleSilver,
                        JSON.stringify(slabSettingsSnapshot),
                        parsedUploadedMcSlabKey,
                        JSON.stringify(uploadedMcSlabRowsSnapshot),
                    ],
                );
            } else if (msg.includes('pricing_slab') || msg.includes('slab_settings_snapshot')) {
                await pool.query(`
                    ALTER TABLE shared_catalogs ADD COLUMN IF NOT EXISTS pricing_slab VARCHAR(16) NOT NULL DEFAULT 'standard';
                    ALTER TABLE shared_catalogs ADD COLUMN IF NOT EXISTS slab_wholesale_gold_rate_per_g NUMERIC(12, 4);
                    ALTER TABLE shared_catalogs ADD COLUMN IF NOT EXISTS slab_wholesale_silver_rate_per_g NUMERIC(12, 4);
                    ALTER TABLE shared_catalogs ADD COLUMN IF NOT EXISTS slab_settings_snapshot JSONB;
                `);
                await query(
                    `INSERT INTO shared_catalogs (
                        id, product_ids, markup_percentage, discount_percentage, expires_at, created_by_user_id,
                        rates_snapshot, hide_prices, pricing_slab, slab_wholesale_gold_rate_per_g,
                        slab_wholesale_silver_rate_per_g, slab_settings_snapshot
                     )
                     VALUES ($1::uuid, $2::text[], $3::float8, $4::float8, $5, $6, $7::jsonb, $8, $9, $10, $11, $12::jsonb)`,
                    [
                        id,
                        ids,
                        markup,
                        discount,
                        exp,
                        Number.isFinite(creatorUid) && creatorUid > 0 ? creatorUid : null,
                        JSON.stringify(ratesSnapshot),
                        hidePrices,
                        slabKind,
                        wholesaleGold,
                        wholesaleSilver,
                        JSON.stringify(slabSettingsSnapshot),
                    ],
                );
            } else if (msg.includes('hide_pdf')) {
                await pool.query(
                    'ALTER TABLE shared_catalogs ADD COLUMN IF NOT EXISTS hide_pdf BOOLEAN NOT NULL DEFAULT false',
                );
                await query(
                    `INSERT INTO shared_catalogs (
                        id, product_ids, markup_percentage, discount_percentage, expires_at, created_by_user_id,
                        rates_snapshot, hide_prices, hide_pdf, pricing_slab, slab_wholesale_gold_rate_per_g,
                        slab_wholesale_silver_rate_per_g, slab_settings_snapshot
                     )
                     VALUES ($1::uuid, $2::text[], $3::float8, $4::float8, $5, $6, $7::jsonb, $8, $9, $10, $11, $12, $13::jsonb)`,
                    [
                        id,
                        ids,
                        markup,
                        discount,
                        exp,
                        Number.isFinite(creatorUid) && creatorUid > 0 ? creatorUid : null,
                        JSON.stringify(ratesSnapshot),
                        hidePrices,
                        hidePdf,
                        slabKind,
                        wholesaleGold,
                        wholesaleSilver,
                        JSON.stringify(slabSettingsSnapshot),
                    ],
                );
            } else {
                throw insErr;
            }
        }

        const creator = resolveUserRole(req.user);
        const tier = String(creator?.customer_tier || '').toUpperCase();
        let clientSite =
            (process.env.NEXT_PUBLIC_SITE_URL || process.env.CLIENT_URL || '').trim().replace(/\/$/, '') ||
            'https://kcjewellers.co.in';
        if (tier === 'RESELLER') {
            const urows = await query(`SELECT custom_domain FROM users WHERE id = $1`, [req.user.id]);
            const cd = String(urows[0]?.custom_domain || '')
                .trim()
                .replace(/^https?:\/\//i, '')
                .split('/')[0]
                .split(':')[0]
                .toLowerCase();
            if (cd) {
                clientSite = `https://${cd}`;
            }
        }
        const shareUrl = `${clientSite}/shared/${id}`;

        res.json({
            success: true,
            format: 'temporary_web_link',
            id,
            shareUrl,
            expiresAt: exp.toISOString(),
            selectedProductIds: ids,
            markupPercentage: markup,
            discountPercentage: discount,
            hidePrices,
            hidePdf,
            pricingSlab: slabKind,
            wholesaleGoldRatePerG: wholesaleGold,
            wholesaleSilverRatePerG: wholesaleSilver,
            slabSettingsSnapshot,
        });
    } catch (error) {
        console.error('shared-catalog create:', error);
        res.status(500).json({ error: error.message || 'Failed to create shared catalog' });
    }
});

/** Public: link expiry options configured by admin (for WhatsApp catalogue modal). */
app.get('/api/shared-catalog/expiry-options', async (req, res) => {
    try {
        const options = await getSharedCatalogExpiryOptions(query);
        const maxExpiryDays = await getSharedCatalogMaxExpiryDays(query);
        res.json({ options, maxExpiryDays });
    } catch (error) {
        console.error('shared-catalog expiry-options:', error);
        res.status(500).json({ error: error.message || 'Failed to load expiry options' });
    }
});

/** Admin: shared catalogue link settings (expiry dropdown options). */
app.get('/api/admin/shared-catalog-settings', isAdminStrict, async (req, res) => {
    try {
        const options = await getSharedCatalogExpiryOptions(query);
        const maxExpiryDays = await getSharedCatalogMaxExpiryDays(query);
        res.json({ options, maxExpiryDays });
    } catch (error) {
        res.status(500).json({ error: error.message || 'Failed to load settings' });
    }
});

app.patch('/api/admin/shared-catalog-settings', isAdminStrict, requireJson, async (req, res) => {
    try {
        let options = await getSharedCatalogExpiryOptions(query);
        let maxExpiryDays = await getSharedCatalogMaxExpiryDays(query);
        if (req.body?.options !== undefined) {
            options = await upsertSharedCatalogExpiryOptions(query, req.body.options);
        }
        if (req.body?.maxExpiryDays !== undefined) {
            maxExpiryDays = await upsertSharedCatalogMaxExpiryDays(query, req.body.maxExpiryDays);
        }
        res.json({ success: true, options, maxExpiryDays });
    } catch (error) {
        res.status(500).json({ error: error.message || 'Failed to save settings' });
    }
});

/** Active (non-expired) shared catalogues for the logged-in creator — add products to existing links. */
app.get('/api/reseller/shared-catalogs/active', requireSharedCatalogCreator, async (req, res) => {
    try {
        const uid = req.user?.id != null ? parseInt(String(req.user.id), 10) : null;
        if (!Number.isFinite(uid) || uid <= 0) {
            return res.status(401).json({ error: 'Not authenticated' });
        }
        const rows = await query(
            `SELECT id, product_ids, expires_at, created_at, markup_percentage, discount_percentage,
                    COALESCE(pricing_slab, 'standard') AS pricing_slab,
                    slab_wholesale_gold_rate_per_g,
                    slab_wholesale_silver_rate_per_g
             FROM shared_catalogs
             WHERE created_by_user_id = $1 AND expires_at > NOW()
             ORDER BY created_at DESC
             LIMIT 20`,
            [uid],
        );
        const catalogs = await Promise.all(
            rows.map(async (r) => ({
                id: String(r.id),
                productCount: Array.isArray(r.product_ids) ? r.product_ids.length : 0,
                expiresAt: new Date(r.expires_at).toISOString(),
                createdAt: new Date(r.created_at).toISOString(),
                markupPercentage: parseSharedMarkupPct(r.markup_percentage),
                discountPercentage: parseSharedDiscountPct(r.discount_percentage),
                pricingSlab: String(r.pricing_slab || 'standard'),
                wholesaleGoldRatePerG:
                    r.slab_wholesale_gold_rate_per_g != null ? Number(r.slab_wholesale_gold_rate_per_g) : null,
                wholesaleSilverRatePerG:
                    r.slab_wholesale_silver_rate_per_g != null ? Number(r.slab_wholesale_silver_rate_per_g) : null,
                shareUrl: await buildSharedCatalogShareUrl(String(r.id), uid),
            })),
        );
        res.json({ catalogs });
    } catch (error) {
        console.error('active shared-catalogs:', error);
        res.status(500).json({ error: error.message || 'Failed to load catalogues' });
    }
});

/** Append products to an existing shared catalogue link (same UUID, extended product list). */
app.patch('/api/admin/shared-catalog/:uuid/products', adminLimiter, requireJson, requireSharedCatalogCreator, async (req, res) => {
    try {
        if (!(await assertResellerWebsiteSubscription(req, res))) return;
        const uuid = String(req.params.uuid || '').trim();
        if (!UUID_RE.test(uuid)) {
            return res.status(400).json({ error: 'Invalid catalog id' });
        }
        const addIds = Array.isArray(req.body?.addProductIds)
            ? [...new Set(req.body.addProductIds.map((x) => String(x).trim()).filter(Boolean))]
            : [];
        if (addIds.length === 0) {
            return res.status(400).json({ error: 'addProductIds is required and must be non-empty' });
        }

        const rows = await query(
            `SELECT id, product_ids, expires_at, created_by_user_id,
                    COALESCE(pricing_slab, 'standard') AS pricing_slab,
                    COALESCE(show_live_stock, false) AS show_live_stock
             FROM shared_catalogs WHERE id = $1::uuid`,
            [uuid],
        );
        if (!rows.length) return res.status(404).json({ error: 'Catalog not found' });
        const row = rows[0];
        if (new Date(row.expires_at).getTime() <= Date.now()) {
            return res.status(410).json({ error: 'Catalog link has expired. Create a new link.' });
        }

        const creatorUid = row.created_by_user_id != null ? parseInt(String(row.created_by_user_id), 10) : null;
        const requesterUid = req.user?.id != null ? parseInt(String(req.user.id), 10) : null;
        const isAdminUser = userHasAdminDashboardAccess(req.user);
        if (!isAdminUser && (!Number.isFinite(requesterUid) || requesterUid !== creatorUid)) {
            return res.status(403).json({ error: 'You can only edit your own shared catalogues' });
        }

        const validateUid = isAdminUser && Number.isFinite(creatorUid) ? creatorUid : requesterUid;
        try {
            await validateResellerSharedProducts(validateUid, addIds);
        } catch (ve) {
            if (ve.code === 'RESELLER_CATEGORY_DENIED') {
                return res.status(403).json({ error: ve.message });
            }
            throw ve;
        }

        const existing = Array.isArray(row.product_ids) ? row.product_ids.map(String) : [];
        const merged = [...existing];
        for (const id of addIds) {
            if (!merged.includes(id)) merged.push(id);
        }
        const sortedMerged = await sortSharedCatalogProductIds(merged, {
            showLiveStock: !!row.show_live_stock,
        });
        if (sortedMerged.length > PLATFORM_MAX_PRODUCTS) {
            return res.status(400).json({ error: `Too many products (max ${PLATFORM_MAX_PRODUCTS})` });
        }

        const tier = String(resolveUserRole(req.user)?.customer_tier || '').toUpperCase();
        if (tier === 'RESELLER' && Number.isFinite(requesterUid)) {
            const maxProducts = await query(
                `SELECT COALESCE(reseller_catalog_max_products, 50)::int AS max_products FROM users WHERE id = $1`,
                [requesterUid],
            );
            const cap = maxProducts[0]?.max_products ?? 50;
            const effectiveCap = cap === 0 ? PLATFORM_MAX_PRODUCTS : Math.min(cap, PLATFORM_MAX_PRODUCTS);
            if (sortedMerged.length > effectiveCap) {
                return res.status(400).json({
                    error: `Catalogue limit is ${effectiveCap} products. Remove items or ask KC admin to increase your cap.`,
                });
            }
        }

        await query(`UPDATE shared_catalogs SET product_ids = $1::text[] WHERE id = $2::uuid`, [sortedMerged, uuid]);

        const shareUrl = await buildSharedCatalogShareUrl(uuid, creatorUid);
        res.json({
            success: true,
            id: uuid,
            shareUrl,
            addedCount: sortedMerged.length - existing.length,
            productCount: sortedMerged.length,
            expiresAt: new Date(row.expires_at).toISOString(),
        });
    } catch (error) {
        console.error('shared-catalog append products:', error);
        res.status(500).json({ error: error.message || 'Failed to update catalogue' });
    }
});

/** Update wholesale metal rates on an existing shared catalogue (Slab W / F). */
app.patch('/api/admin/shared-catalog/:uuid/pricing', adminLimiter, requireJson, requireSharedCatalogCreator, async (req, res) => {
    try {
        if (!(await assertResellerWebsiteSubscription(req, res))) return;
        const uuid = String(req.params.uuid || '').trim();
        if (!UUID_RE.test(uuid)) return res.status(400).json({ error: 'Invalid catalog id' });

        const rows = await query(
            `SELECT id, expires_at, created_by_user_id, pricing_slab, product_ids,
                    slab_wholesale_gold_rate_per_g, slab_wholesale_silver_rate_per_g
             FROM shared_catalogs WHERE id = $1::uuid`,
            [uuid],
        );
        if (!rows.length) return res.status(404).json({ error: 'Catalog not found' });
        const row = rows[0];
        if (new Date(row.expires_at).getTime() <= Date.now()) {
            return res.status(410).json({ error: 'Catalog link has expired' });
        }

        const creatorUid = row.created_by_user_id != null ? parseInt(String(row.created_by_user_id), 10) : null;
        const requesterUid = req.user?.id != null ? parseInt(String(req.user.id), 10) : null;
        const isAdminUser = userHasAdminDashboardAccess(req.user);
        if (!isAdminUser && (!Number.isFinite(requesterUid) || requesterUid !== creatorUid)) {
            return res.status(403).json({ error: 'You can only edit your own shared catalogues' });
        }

        const slab = String(row.pricing_slab || 'standard').toLowerCase();
        if (slab !== 'slab_w' && slab !== 'slab_f') {
            return res.status(400).json({ error: 'Wholesale rates apply only to Slab W or Slab F links' });
        }

        const goldRaw = req.body.wholesaleGoldRatePerG ?? req.body.wholesale_gold_rate_per_g;
        const silverRaw = req.body.wholesaleSilverRatePerG ?? req.body.wholesale_silver_rate_per_g;
        const gold = goldRaw != null && goldRaw !== '' ? Number(goldRaw) : null;
        const silver = silverRaw != null && silverRaw !== '' ? Number(silverRaw) : null;

        const productIds = Array.isArray(row.product_ids) ? row.product_ids.map(String) : [];
        const needs = await sharedCatalogSlabMetalRequirements(productIds);
        if (needs.gold && (!Number.isFinite(gold) || gold <= 0)) {
            return res.status(400).json({ error: 'Valid wholesale gold ₹/g required' });
        }
        if (needs.silver && (!Number.isFinite(silver) || silver <= 0)) {
            return res.status(400).json({ error: 'Valid wholesale silver ₹/g required' });
        }

        await query(
            `UPDATE shared_catalogs SET
                slab_wholesale_gold_rate_per_g = COALESCE($1, slab_wholesale_gold_rate_per_g),
                slab_wholesale_silver_rate_per_g = COALESCE($2, slab_wholesale_silver_rate_per_g),
                updated_at = CURRENT_TIMESTAMP
             WHERE id = $3::uuid`,
            [needs.gold ? gold : null, needs.silver ? silver : null, uuid],
        );

        res.json({
            success: true,
            id: uuid,
            wholesaleGoldRatePerG: needs.gold ? gold : null,
            wholesaleSilverRatePerG: needs.silver ? silver : null,
        });
    } catch (error) {
        console.error('shared-catalog update pricing:', error);
        res.status(500).json({ error: error.message || 'Failed to update pricing' });
    }
});

/**
 * Public: minimal brochure metadata for Open Graph / WhatsApp (no product payload).
 */
app.get('/api/public/shared-catalog-meta/:uuid', async (req, res) => {
    try {
        const uuid = String(req.params.uuid || '').trim();
        if (!UUID_RE.test(uuid)) {
            return res.status(400).json({ error: 'Invalid catalog id' });
        }
        const rows = await query(
            `SELECT sc.expires_at, sc.created_by_user_id,
                    u.customer_tier AS creator_customer_tier,
                    u.business_name AS creator_business_name,
                    u.logo_url AS creator_logo_url,
                    u.kc_theme_id AS creator_kc_theme_id
             FROM shared_catalogs sc
             LEFT JOIN users u ON u.id = sc.created_by_user_id
             WHERE sc.id = $1::uuid`,
            [uuid],
        );
        if (rows.length === 0) {
            return res.status(404).json({ error: 'Catalog not found' });
        }
        const row = rows[0];
        const expiresAt = new Date(row.expires_at);
        let expired = expiresAt.getTime() <= Date.now();
        const tier = String(row.creator_customer_tier || '').toUpperCase();
        const isResellerCreator = tier === 'RESELLER' && row.created_by_user_id;
        const ownerBlock = await resellerWebsiteSubscriptionBlock(row.created_by_user_id, row.creator_customer_tier);
        if (ownerBlock) expired = true;
        const appTheme = await getAppKcThemeId();
        const resellerDefault = await getResellerDefaultKcThemeId();
        let kc_theme_id = appTheme;
        if (isResellerCreator) {
            kc_theme_id = normalizeKcThemeId(row.creator_kc_theme_id, resellerDefault);
        }
        res.setHeader('Cache-Control', 'public, max-age=120, s-maxage=120');
        return res.json({
            expired,
            subscriptionBlocked: !!ownerBlock,
            subscriptionStatus: ownerBlock ? ownerBlock.status : null,
            subscriptionHeadline: ownerBlock ? ownerBlock.public_headline : null,
            creatorBusinessName: isResellerCreator ? row.creator_business_name || null : null,
            creatorLogoUrl: isResellerCreator ? row.creator_logo_url || null : null,
            kc_theme_id,
        });
    } catch (error) {
        console.error('shared-catalog-meta:', error);
        return res.status(500).json({ error: error.message || 'Failed to load catalog meta' });
    }
});

/**
 * Public: load a shared catalogue by UUID (for /shared/[uuid] brochure page).
 */
app.get('/api/shared-catalog/:uuid', async (req, res) => {
    try {
        res.setHeader('Cache-Control', 'private, no-store');
        const uuid = String(req.params.uuid || '').trim();
        if (!UUID_RE.test(uuid)) {
            return res.status(400).json({ error: 'Invalid catalog id' });
        }
        const rows = await query(
            `SELECT sc.id, sc.product_ids, sc.markup_percentage, sc.discount_percentage, sc.expires_at, sc.created_at,
                    sc.created_by_user_id, sc.rates_snapshot,
                    COALESCE(sc.hide_prices, false) AS hide_prices,
                    COALESCE(sc.hide_pdf, false) AS hide_pdf,
                    COALESCE(sc.show_live_stock, false) AS show_live_stock,
                    COALESCE(sc.pricing_slab, 'standard') AS pricing_slab,
                    sc.slab_wholesale_gold_rate_per_g,
                    sc.slab_wholesale_silver_rate_per_g,
                    sc.slab_settings_snapshot,
                    sc.uploaded_mc_slab_key,
                    sc.uploaded_mc_slab_rows_snapshot,
                    u.customer_tier AS creator_customer_tier,
                    u.mobile_number AS creator_mobile_number,
                    u.wholesale_markup_percent AS creator_wholesale_markup_pct,
                    u.wholesale_making_charge_discount_percent AS creator_wholesale_mc_disc,
                    u.kc_theme_id AS creator_kc_theme_id,
                    COALESCE(u.reseller_show_mrp_behind_box, false) AS show_mrp_behind_box
             FROM shared_catalogs sc
             LEFT JOIN users u ON u.id = sc.created_by_user_id
             WHERE sc.id = $1::uuid`,
            [uuid],
        );
        if (rows.length === 0) {
            return res.status(404).json({ error: 'Catalog not found' });
        }
        const row = rows[0];
        const gifting_gst_enabled = await getGiftingGstEnabled();
        const otpMeta = await getSharedCatalogOtpForCreator(
            query,
            row.created_by_user_id,
            getSharedCatalogOtpEnabled,
        );
        const shared_catalog_otp_enabled = otpMeta.otpEnabled;
        const shared_catalog_otp_requested = otpMeta.otpRequested ?? otpMeta.otpEnabled;
        const shared_catalog_otp_configured = otpMeta.otpConfigured ?? true;
        const hidePrices = !!row.hide_prices;
        const hidePdf = !!row.hide_pdf;
        const showLiveStock = !!row.show_live_stock;
        const showMrpBehindBox = !!row.show_mrp_behind_box;
        const slabFields = sharedCatalogSlabJsonFields(row);
        const markupPctJson = parseSharedMarkupPct(row.markup_percentage);
        const discountPctJson = parseSharedDiscountPct(row.discount_percentage);
        const cwPricing = creatorWholesaleForBrochure(row);
        const selectionWhatsAppDigits = selectionWhatsAppDigitsFromBrochureRow(row);
        const creatorCustomerTier = row.created_by_user_id
            ? String(row.creator_customer_tier || '').trim().toUpperCase() || null
            : null;
        const creatorTierUp = String(row.creator_customer_tier || '').toUpperCase();
        const isResellerCreator = creatorTierUp === 'RESELLER' && row.created_by_user_id;
        const appThemeBrochure = await getAppKcThemeId();
        const resellerDefaultBrochure = await getResellerDefaultKcThemeId();
        let kc_theme_id = appThemeBrochure;
        if (isResellerCreator) {
            kc_theme_id = normalizeKcThemeId(row.creator_kc_theme_id, resellerDefaultBrochure);
        }
        const expiresAt = new Date(row.expires_at);
        const ownerBlock = await resellerWebsiteSubscriptionBlock(row.created_by_user_id, row.creator_customer_tier);
        if (expiresAt.getTime() <= Date.now() || ownerBlock) {
            return res.json({
                expired: true,
                expiresAt: expiresAt.toISOString(),
                subscriptionBlocked: !!ownerBlock,
                subscriptionStatus: ownerBlock ? ownerBlock.status : null,
                subscriptionHeadline: ownerBlock ? ownerBlock.public_headline : null,
                subscriptionDetail: ownerBlock ? ownerBlock.public_detail : null,
                markupPercentage: markupPctJson,
                discountPercentage: discountPctJson,
                hidePrices,
                hidePdf,
                showLiveStock,
                showMrpBehindBox,
                creatorWholesalePricing: cwPricing,
                products: [],
                kc_theme_id,
                gifting_gst_enabled,
                shared_catalog_otp_enabled,
                shared_catalog_otp_requested,
                shared_catalog_otp_configured,
                ...slabFields,
            });
        }

        const barcodes = await sortSharedCatalogProductIds(
            Array.isArray(row.product_ids) ? row.product_ids.map(String) : [],
            { showLiveStock },
        );
        const ratesForBrochure = await getLiveRatesForSharedCatalogCreator(
            row.created_by_user_id,
            liveRateService,
        );
        const ratesFrozenAtShare = false;

        if (barcodes.length === 0) {
            return res.json({
                expired: false,
                expiresAt: expiresAt.toISOString(),
                createdAt: new Date(row.created_at).toISOString(),
                markupPercentage: markupPctJson,
                discountPercentage: discountPctJson,
                hidePrices,
                hidePdf,
                showLiveStock,
                showMrpBehindBox,
                creatorWholesalePricing: cwPricing,
                selectionWhatsAppDigits,
                creatorCustomerTier,
                products: [],
                rates: ratesForBrochure,
                ratesFrozenAtShare,
                kc_theme_id,
                gifting_gst_enabled,
                shared_catalog_otp_enabled,
                shared_catalog_otp_requested,
                shared_catalog_otp_configured,
                ...slabFields,
            });
        }

        const products = await query(
            `SELECT
                wp.id, wp.sku, wp.barcode, wp.name AS name, wp.image_url, wp.secondary_image_url,
                wp.box_image_url, wp.video_url,
                wp.gross_weight::float AS gross_weight,
                wp.net_weight::float AS net_weight,
                wp.weight_display,
                wp.wastage_pct::float AS wastage_pct,
                wp.chain_weight::float AS chain_weight,
                wp.pendant_weight::float AS pendant_weight,
                wp.earring_weight::float AS earring_weight,
                wp.purity::float AS purity,
                wp.mc_rate::float AS mc_rate,
            wp.mc_type,
                COALESCE(wp.fixed_price, 0)::float AS fixed_price,
                COALESCE(wp.stone_charges, 0)::float AS stone_charges,
                COALESCE(wp.box_charges, 0)::float AS box_charges,
                COALESCE(wp.with_box_charges_only, false) AS with_box_charges_only,
                COALESCE(wp.mrp_rate_behind_box, 0)::float AS mrp_rate_behind_box,
                COALESCE(wp.metal_type, 'silver') AS metal_type,
                COALESCE(wp.quantity, 1)::int AS quantity,
                wp.brand,
                COALESCE(wp.make_to_order_only, false) AS make_to_order_only,
                wp.size,
                wp.design_group,
                wp.diamond_carat, wp.diamond_cut, wp.diamond_color, wp.diamond_clarity, wp.certificate_url,
                COALESCE(wp.discount_percentage, 0)::float AS product_discount_percentage,
                COALESCE(wc.discount_percentage, 0)::float AS category_discount_percentage,
                COALESCE(wc.discount_by_metal, '{}'::jsonb) AS category_discount_by_metal,
                wc.name AS style_name,
                ws.id AS subcategory_id,
                ws.name AS subcategory_name,
                ws.slug AS subcategory_slug,
                COALESCE(ws.sort_order, 0)::int AS subcategory_sort_order,
                ws.design_group_order
            FROM web_products wp
            JOIN web_subcategories ws ON ws.id = wp.subcategory_id
            JOIN web_categories wc ON wc.id = ws.category_id
            WHERE wp.barcode = ANY($1::text[])
            AND (wp.is_active IS NULL OR wp.is_active = true)
            ORDER BY array_position($1::text[], wp.barcode::text)`,
            [barcodes],
        );
        const productsWithSizeVariants = await expandGiftingSizeVariantsForBrochure(products);
        const expandedBarcodes = productsWithSizeVariants
            .map((p) => String(p.barcode || '').trim())
            .filter(Boolean);
        const sortedExpandedBarcodes = await sortSharedCatalogProductIds(expandedBarcodes, {
            showLiveStock,
        });
        const productByBarcode = new Map(
            productsWithSizeVariants.map((p) => [String(p.barcode || '').trim(), p]),
        );
        const orderedProductsWithVariants = sortedExpandedBarcodes
            .map((bc) => productByBarcode.get(bc))
            .filter(Boolean);
        const brochureProducts = await applyOwnPricesToProducts(
            query,
            row.created_by_user_id,
            orderedProductsWithVariants.map((p) => {
            const categoryDisc = resolveCategoryDiscountPct(
                {
                    discount_percentage: p.category_discount_percentage,
                    discount_by_metal: p.category_discount_by_metal,
                },
                p.metal_type,
            );
            const productDisc = Number(p.product_discount_percentage || 0) || 0;
            const {
                product_discount_percentage: _pd,
                category_discount_percentage: _cd,
                category_discount_by_metal: _cbm,
                ...rest
            } = p;
            return {
                ...rest,
                discount_percentage: Math.max(categoryDisc, productDisc),
            };
        }),
        );

        res.json({
            expired: false,
            expiresAt: expiresAt.toISOString(),
            createdAt: new Date(row.created_at).toISOString(),
            markupPercentage: markupPctJson,
            discountPercentage: discountPctJson,
            hidePrices,
            hidePdf,
            showLiveStock,
            showMrpBehindBox,
            creatorWholesalePricing: cwPricing,
            selectionWhatsAppDigits,
            creatorCustomerTier,
            products: brochureProducts,
            selectedProductIds: barcodes,
            rates: ratesForBrochure,
            ratesFrozenAtShare,
            kc_theme_id,
            gifting_gst_enabled,
            shared_catalog_otp_enabled,
            shared_catalog_otp_requested,
            shared_catalog_otp_configured,
            ...slabFields,
        });
    } catch (error) {
        console.error('shared-catalog get:', error);
        res.status(500).json({ error: error.message || 'Failed to load shared catalog' });
    }
});

/** Public: log customer shortlist handoff (WhatsApp / PDF) from shared brochure — admin analytics. */
app.post('/api/shared-catalog/:uuid/inquiry', globalLimiter, requireJson, async (req, res) => {
    try {
        const uuid = String(req.params.uuid || '').trim();
        if (!UUID_RE.test(uuid)) {
            return res.status(400).json({ error: 'Invalid catalog id' });
        }
        await ensureSharedCatalogLimitColumns(pool);
        const rows = await query(
            `SELECT sc.id, sc.created_by_user_id, sc.expires_at
             FROM shared_catalogs sc WHERE sc.id = $1::uuid`,
            [uuid],
        );
        if (!rows.length) return res.status(404).json({ error: 'Catalog not found' });
        const row = rows[0];
        if (new Date(row.expires_at).getTime() <= Date.now()) {
            return res.status(410).json({ error: 'Catalog link expired' });
        }
        const body = req.body || {};
        const source = String(body.source || 'whatsapp').trim().toLowerCase();
        if (!['whatsapp', 'pdf'].includes(source)) {
            return res.status(400).json({ error: 'source must be whatsapp or pdf' });
        }
        const lineCount = parseInt(String(body.lineCount ?? body.line_count ?? 0), 10) || 0;
        const totalPieces = parseInt(String(body.totalPieces ?? body.total_pieces ?? 0), 10) || 0;
        const totalInr = body.totalInr ?? body.total_inr ?? null;
        const lines = Array.isArray(body.lines) ? body.lines.slice(0, 200) : [];
        const catalogUrl = body.catalogUrl ?? body.catalog_url ?? null;
        const clickId = body.clickId ?? body.click_id ?? null;

        const customerIdentity = await resolveInquiryCustomerIdentity(query, req, body);
        if (!customerIdentity) {
            return res.status(401).json({
                error: 'Enter your mobile number before submitting your shortlist',
            });
        }
        const { customerUserId, customerMobile, customerName } = customerIdentity;

        const saved = await logSharedCatalogInquiry(query, {
            sharedCatalogId: uuid,
            resellerUserId: row.created_by_user_id,
            source,
            lineCount,
            totalPieces,
            totalInr,
            lines,
            catalogUrl,
            customerUserId,
            customerMobile,
            customerName,
            clickId,
        });
        res.json({
            success: true,
            id: saved.id,
            createdAt: saved.created_at,
            deduplicated: saved.deduplicated === true,
        });
    } catch (error) {
        console.error('shared-catalog inquiry:', error);
        res.status(500).json({ error: error.message || 'Failed to record inquiry' });
    }
});

function storefrontDomainFromReq(req) {
    return (
        normalizeDomain(req.query?.domain) ||
        normalizeDomain(req.body?.domain) ||
        normalizeDomain(req.headers['x-storefront-domain']) ||
        normalizeDomain(req.headers['x-custom-domain'])
    );
}

async function loadStorefrontWebsiteReseller(req) {
    const domain = storefrontDomainFromReq(req);
    if (!domain) return { error: 'Storefront domain required', status: 400 };
    const reseller = await findResellerByDomain(domain);
    if (!reseller?.id) return { error: 'Storefront not found', status: 404 };
    const rows = await query(
        `SELECT id,
                COALESCE(reseller_hide_prices, false) AS reseller_hide_prices,
                COALESCE(reseller_storefront_website_enabled, false) AS storefront_website_enabled
         FROM users WHERE id = $1 LIMIT 1`,
        [reseller.id],
    );
    if (!rows.length) return { error: 'Storefront not found', status: 404 };
    if (!rows[0].storefront_website_enabled) {
        return { error: 'Website orders are not enabled for this storefront', status: 403 };
    }
    return {
        resellerId: reseller.id,
        domain,
        hidePrices: !!rows[0].reseller_hide_prices,
    };
}

/** Weight-only reseller website: mobile-only sign-in when OTP is off. */
app.post('/api/public/storefront/register-mobile', authLimiter, requireJson, async (req, res) => {
    try {
        const loaded = await loadStorefrontWebsiteReseller(req);
        if (loaded.error) return res.status(loaded.status).json({ error: loaded.error });
        await ensureResellerSmsColumns(pool);
        const otpMeta = await getSharedCatalogOtpForCreator(
            query,
            loaded.resellerId,
            getSharedCatalogOtpEnabled,
        );
        const countryCode = req.body.country_code ?? req.body.countryCode ?? null;
        const rawMobile = String(req.body.mobile_number || req.body.mobile || '').trim();
        let stored;
        if (countryCode != null && String(countryCode).trim()) {
            const parsed = parseInternationalMobileInput(countryCode, rawMobile);
            if (!parsed.ok) {
                return res.status(400).json({ error: parsed.error });
            }
            stored = parsed.stored;
        } else {
            stored = normalizeStoredMobile(rawMobile);
        }
        if (stored.length < 8) {
            return res.status(400).json({ error: 'Valid mobile number required' });
        }
        if (otpMeta.otpEnabled && isIndianMobileDigits(stored)) {
            return res.status(403).json({
                error: 'OTP verification is required for Indian numbers. Use Send OTP to continue.',
            });
        }
        const payload = await loginCustomerByMobile(req, res, stored);
        res.json(payload);
    } catch (error) {
        console.error('storefront register-mobile:', error.message || error);
        res.status(500).json({ error: error.message || 'Could not save mobile number' });
    }
});

/** Weight-only reseller website: send OTP with this reseller's SMS credentials. */
app.post('/api/public/storefront/send-otp', authLimiter, requireJson, async (req, res) => {
    try {
        const loaded = await loadStorefrontWebsiteReseller(req);
        if (loaded.error) return res.status(loaded.status).json({ error: loaded.error });
        await ensureResellerSmsColumns(pool);
        const countryCode = req.body.country_code ?? req.body.countryCode ?? '91';
        const rawMobile = String(req.body.mobile_number || '').trim();
        const parsed = parseInternationalMobileInput(countryCode, rawMobile);
        if (!parsed.ok) {
            return res.status(400).json({ error: parsed.error });
        }
        if (!parsed.isIndian) {
            return res.status(400).json({
                error: 'SMS OTP is available for Indian (+91) numbers only. Tap Continue — international numbers are verified without SMS.',
            });
        }
        const otpMeta = await getSharedCatalogOtpForCreator(
            query,
            loaded.resellerId,
            getSharedCatalogOtpEnabled,
        );
        if (!otpMeta.otpEnabled) {
            if (otpMeta.otpRequested && !otpMeta.otpConfigured) {
                return res.status(503).json({
                    error: 'OTP is enabled but SMS is not configured yet. Use mobile-only sign-in.',
                });
            }
            return res.status(403).json({ error: 'OTP verification is not enabled for this store.' });
        }
        let smsConfig = null;
        if (otpMeta.usesResellerConfig) {
            smsConfig = await getResellerSmsConfigForSend(query, loaded.resellerId);
        }
        if (!smsConfig) {
            smsConfig = await getSmsConfig(query);
        }
        const result = await createAndSendOtp(parsed.stored, smsConfig);
        res.json(result);
    } catch (error) {
        console.error('storefront send-otp:', error.message || error);
        res.status(500).json({ error: error.message || 'Could not send OTP' });
    }
});

/** Reseller vanity website checkout → catalogue inquiries (weight-only or priced). */
app.post('/api/public/storefront/inquiry', globalLimiter, requireJson, async (req, res) => {
    try {
        const loaded = await loadStorefrontWebsiteReseller(req);
        if (loaded.error) return res.status(loaded.status).json({ error: loaded.error });
        await ensureSharedCatalogLimitColumns(pool);
        const body = req.body || {};
        const lineCount = parseInt(String(body.lineCount ?? body.line_count ?? 0), 10) || 0;
        const totalPieces = parseInt(String(body.totalPieces ?? body.total_pieces ?? 0), 10) || 0;
        const lines = Array.isArray(body.lines) ? body.lines.slice(0, 200) : [];
        let totalInr = null;
        if (!loaded.hidePrices) {
            const rawTotal = body.totalInr ?? body.total_inr;
            const n = rawTotal != null ? Number(String(rawTotal).replace(/[,₹\s]/g, '')) : NaN;
            if (Number.isFinite(n) && n > 0) totalInr = Math.round(n);
        }
        if (!lines.length) {
            return res.status(400).json({ error: 'Add at least one item before confirming the order' });
        }
        const catalogUrl = body.catalogUrl ?? body.catalog_url ?? null;
        const clickId = body.clickId ?? body.click_id ?? null;
        const customerIdentity = await resolveInquiryCustomerIdentity(query, req, body);
        if (!customerIdentity) {
            return res.status(401).json({
                error: 'Enter your mobile number before confirming the order',
            });
        }
        const billingName = String(body.customerName ?? body.customer_name ?? body.billingName ?? '').trim();
        const customerName = (billingName || customerIdentity.customerName || '').slice(0, 255);
        const saved = await logSharedCatalogInquiry(query, {
            sharedCatalogId: null,
            resellerUserId: loaded.resellerId,
            source: 'website',
            lineCount: lineCount || lines.length,
            totalPieces,
            totalInr,
            lines,
            catalogUrl,
            customerUserId: customerIdentity.customerUserId,
            customerMobile: customerIdentity.customerMobile,
            customerName,
            clickId,
        });
        res.json({
            success: true,
            id: saved.id,
            createdAt: saved.created_at,
            inquiryNumber: saved.reseller_inquiry_number ?? null,
            deduplicated: saved.deduplicated === true,
        });
    } catch (error) {
        console.error('storefront inquiry:', error);
        res.status(500).json({ error: error.message || 'Failed to record inquiry' });
    }
});

/** Shared catalogue: send OTP using brochure creator's SMS credentials (reseller or KC admin). */
app.post('/api/shared-catalog/:uuid/send-otp', authLimiter, requireJson, async (req, res) => {
    try {
        const uuid = String(req.params.uuid || '').trim();
        if (!UUID_RE.test(uuid)) {
            return res.status(400).json({ error: 'Invalid catalog id' });
        }
        await ensureResellerSmsColumns(pool);
        const countryCode = req.body.country_code ?? req.body.countryCode ?? '91';
        const rawMobile = String(req.body.mobile_number || '').trim();
        const parsed = parseInternationalMobileInput(countryCode, rawMobile);
        if (!parsed.ok) {
            return res.status(400).json({ error: parsed.error });
        }
        if (!parsed.isIndian) {
            return res.status(400).json({
                error: 'SMS OTP is available for Indian (+91) numbers only. Tap Continue — international numbers are verified without SMS.',
            });
        }
        const mobile_number = parsed.stored;
        const rows = await query(
            `SELECT sc.id, sc.created_by_user_id, sc.expires_at FROM shared_catalogs sc WHERE sc.id = $1::uuid`,
            [uuid],
        );
        if (!rows.length) return res.status(404).json({ error: 'Catalog not found' });
        const row = rows[0];
        if (new Date(row.expires_at).getTime() <= Date.now()) {
            return res.status(410).json({ error: 'Catalog link expired' });
        }
        const otpMeta = await getSharedCatalogOtpForCreator(
            query,
            row.created_by_user_id,
            getSharedCatalogOtpEnabled,
        );
        if (!otpMeta.otpEnabled) {
            if (otpMeta.otpRequested && !otpMeta.otpConfigured) {
                return res.status(503).json({
                    error: 'OTP is enabled but SMS is not configured yet. Use mobile-only sign-in.',
                });
            }
            return res.status(403).json({ error: 'OTP verification is not enabled for this catalogue.' });
        }
        let smsConfig = null;
        if (otpMeta.usesResellerConfig) {
            smsConfig = await getResellerSmsConfigForSend(query, row.created_by_user_id);
        }
        if (!smsConfig) {
            smsConfig = await getSmsConfig(query);
        }
        const result = await createAndSendOtp(mobile_number, smsConfig);
        res.json(result);
    } catch (error) {
        console.error('shared-catalog send-otp:', error.message || error);
        res.status(500).json({ error: error.message || 'Failed to send OTP' });
    }
});

/** Reseller: own catalogue WhatsApp/PDF inquiries + summary. */
app.get('/api/reseller/catalog-limits', requireSharedCatalogCreator, async (req, res) => {
    try {
        await ensureSharedCatalogLimitColumns(pool);
        const status = await getResellerCatalogLimitStatus(query, req.user.id);
        res.json(status);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

/** Admin: reseller shared catalogue analytics (links + WhatsApp/PDF inquiries). */
app.get('/api/admin/reseller-catalog-analytics', isAdminStrict, async (req, res) => {
    try {
        await ensureSharedCatalogLimitColumns(pool);
        const period = String(req.query.period || req.query.days || '30').trim();
        const resellerId = req.query.reseller_id ?? req.query.resellerId ?? null;
        const data = await getAdminResellerCatalogAnalytics(query, { period, resellerId });
        res.json(data);
    } catch (error) {
        console.error('reseller-catalog-analytics:', error);
        res.status(500).json({ error: error.message || 'Failed to load analytics' });
    }
});

/** Admin: PDF follow-up context for a catalogue inquiry (product photos + quoted lines). */
app.get('/api/admin/reseller-catalog-inquiries/:id/pdf-context', isAdminStrict, async (req, res) => {
    try {
        await ensureSharedCatalogLimitColumns(pool);
        const data = await getCatalogInquiryPdfContext(query, req.params.id);
        if (data.pricing) {
            data.pricing.giftingGstEnabled = await getGiftingGstEnabled();
        }
        res.json(data);
    } catch (error) {
        const code = error.status || 500;
        res.status(code).json({ error: error.message || 'Failed to load PDF context' });
    }
});

/** Reseller: PDF follow-up context for own catalogue inquiry. */
app.get('/api/reseller/catalog-inquiries/:id/pdf-context', requireSharedCatalogCreator, async (req, res) => {
    try {
        await ensureSharedCatalogLimitColumns(pool);
        const data = await getCatalogInquiryPdfContext(query, req.params.id, {
            resellerUserId: req.user.id,
        });
        if (data.pricing) {
            data.pricing.giftingGstEnabled = await getGiftingGstEnabled();
        }
        res.json(data);
    } catch (error) {
        const code = error.status || 500;
        res.status(code).json({ error: error.message || 'Failed to load PDF context' });
    }
});

/** Admin: update inquiry workflow status. */
app.patch('/api/admin/reseller-catalog-inquiries/:id/status', isAdminStrict, requireJson, async (req, res) => {
    try {
        await ensureSharedCatalogLimitColumns(pool);
        const id = req.params.id;
        const status = req.body?.status ?? req.body?.inquiry_status;
        const note = req.body?.note ?? req.body?.status_note;
        const row = await updateSharedCatalogInquiryStatus(query, id, status, { note });
        res.json({ success: true, inquiry: row });
    } catch (error) {
        const code = error.status || 500;
        res.status(code).json({ error: error.message || 'Failed to update status' });
    }
});

/** Admin: list individual WhatsApp/PDF shortlist inquiries with line items. */
app.get('/api/admin/reseller-catalog-inquiries', isAdminStrict, async (req, res) => {
    try {
        await ensureSharedCatalogLimitColumns(pool);
        const period = String(req.query.period || req.query.days || '30').trim();
        const resellerId = req.query.reseller_id ?? req.query.resellerId;
        const rows = await getAdminResellerCatalogInquiries(query, {
            period,
            resellerId,
            limit: req.query.limit,
        });
        res.json({ inquiries: rows });
    } catch (error) {
        console.error('reseller-catalog-inquiries:', error);
        res.status(500).json({ error: error.message || 'Failed to load inquiries' });
    }
});

/** Reseller profile + nav: pending catalogue inquiries since last visit. */
const KC_RESELLER_ATTENTION_SECTION_KEYS = new Set(['own_catalog_inquiries']);

app.get('/api/reseller/inbox-summary', requireSharedCatalogCreator, async (req, res) => {
    try {
        const tier = String(req.user?.customer_tier || '').toUpperCase();
        if (tier !== 'RESELLER') {
            return res.json({
                success: true,
                data: {
                    counts: { catalogInquiriesPending: 0 },
                    badgesByHref: {},
                    navAttentionCount: 0,
                    generatedAt: new Date().toISOString(),
                },
            });
        }

        const userId = req.user?.id;
        let seenMap = Object.create(null);
        if (userId != null) {
            try {
                seenMap = await loadAdminAttentionLastSeenMap(userId);
            } catch (e) {
                console.warn('reseller inbox-summary: attention seen unavailable:', e.message);
            }
        }
        const seenInquiries = seenMap.own_catalog_inquiries || null;

        const pendingRows = await query(
            `SELECT COUNT(*)::int AS n FROM shared_catalog_inquiries
             WHERE reseller_user_id = $1
               AND inquiry_status = 'pending'
               AND created_at >= NOW() - INTERVAL '30 days'`,
            [userId],
        );
        const catalogInquiriesPending = Number(pendingRows[0]?.n || 0);

        let storefrontContactOpen = 0;
        try {
            const contactRows = await query(
                `SELECT COUNT(*)::int AS n FROM reseller_storefront_contact_messages
                 WHERE reseller_user_id = $1 AND status = 'open'`,
                [userId],
            );
            storefrontContactOpen = Number(contactRows[0]?.n || 0);
        } catch (e) {
            if (!String(e.message || '').includes('reseller_storefront_contact_messages')) {
                console.warn('reseller inbox storefront contact:', e.message);
            }
        }

        let catalogInquiriesUnread = catalogInquiriesPending;
        if (seenInquiries) {
            const unreadRows = await query(
                `SELECT COUNT(*)::int AS n FROM shared_catalog_inquiries
                 WHERE reseller_user_id = $1
                   AND inquiry_status = 'pending'
                   AND created_at >= NOW() - INTERVAL '30 days'
                   AND created_at > $2`,
                [userId, seenInquiries],
            );
            catalogInquiriesUnread = Number(unreadRows[0]?.n || 0);
        }

        const navAttentionCount = Math.min(99, catalogInquiriesUnread + storefrontContactOpen);

        res.json({
            success: true,
            data: {
                counts: { catalogInquiriesPending, storefrontContactOpen },
                badgesByHref: {
                    '/reseller/inquiries': catalogInquiriesUnread,
                    '/profile': navAttentionCount,
                    '/profile/storefront-messages': storefrontContactOpen,
                },
                navAttentionCount,
                generatedAt: new Date().toISOString(),
            },
        });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

app.post('/api/reseller/attention/mark-seen', requireSharedCatalogCreator, requireJson, async (req, res) => {
    try {
        const tier = String(req.user?.customer_tier || '').toUpperCase();
        if (tier !== 'RESELLER') {
            return res.status(403).json({ success: false, error: 'Reseller account required' });
        }
        const key = String(req.body?.attentionSectionKey || '').trim();
        if (!KC_RESELLER_ATTENTION_SECTION_KEYS.has(key)) {
            return res.status(400).json({
                success: false,
                error: 'Invalid attentionSectionKey',
            });
        }
        const userId = req.user?.id;
        if (userId == null) {
            return res.status(401).json({ success: false, error: 'Not authenticated' });
        }
        await query(
            `INSERT INTO admin_attention_section_seen (user_id, attention_section_key, last_seen_at, updated_at)
             VALUES ($1, $2, NOW(), NOW())
             ON CONFLICT (user_id, attention_section_key)
             DO UPDATE SET last_seen_at = NOW(), updated_at = NOW()`,
            [userId, key],
        );
        res.json({ success: true, attentionSectionKey: key });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

/** Reseller: own catalogue WhatsApp/PDF inquiries + summary. */
app.get('/api/reseller/catalog-inquiries', requireSharedCatalogCreator, async (req, res) => {
    try {
        await ensureSharedCatalogLimitColumns(pool);
        const period = String(req.query.period || req.query.days || '30').trim();
        const data = await getResellerCatalogInquiriesSummary(query, req.user.id, {
            period,
            limit: req.query.limit,
        });
        res.json(data);
    } catch (error) {
        res.status(500).json({ error: error.message || 'Failed to load inquiries' });
    }
});

/** Reseller: mark own inquiry completed / no sale / pending. */
app.patch('/api/reseller/catalog-inquiries/:id/status', requireSharedCatalogCreator, requireJson, async (req, res) => {
    try {
        await ensureSharedCatalogLimitColumns(pool);
        const status = req.body?.status ?? req.body?.inquiry_status;
        const note = req.body?.note ?? req.body?.status_note;
        const row = await updateSharedCatalogInquiryStatus(query, req.params.id, status, {
            note,
            resellerUserId: req.user.id,
        });
        res.json({ success: true, inquiry: row });
    } catch (error) {
        const code = error.status || 500;
        res.status(code).json({ error: error.message || 'Failed to update status' });
    }
});

/** Reseller: SMS / OTP settings for own shared catalogue links. */
app.get('/api/reseller/sms-settings', requireSharedCatalogCreator, async (req, res) => {
    try {
        await ensureResellerSmsColumns(pool);
        const tier = String(req.user?.customer_tier || '').toUpperCase();
        if (tier !== 'RESELLER') {
            return res.status(403).json({ error: 'Reseller account required' });
        }
        const row = await loadResellerSmsRow(query, req.user.id);
        res.json(publicResellerSmsSettings(row));
    } catch (error) {
        console.error('reseller sms-settings GET:', error.message);
        res.status(500).json({ error: error.message || 'Failed to load SMS settings' });
    }
});

app.patch('/api/reseller/sms-settings', requireSharedCatalogCreator, requireJson, async (req, res) => {
    try {
        await ensureResellerSmsColumns(pool);
        const tier = String(req.user?.customer_tier || '').toUpperCase();
        if (tier !== 'RESELLER') {
            return res.status(403).json({ error: 'Reseller account required' });
        }
        const settings = await upsertResellerSmsSettings(query, req.user.id, req.body || {});
        res.json({ success: true, settings });
    } catch (error) {
        const code = error.status || 500;
        console.error('reseller sms-settings PATCH:', error.message);
        res.status(code).json({ error: error.message || 'Failed to save SMS settings' });
    }
});

/** Reseller staff: shared catalogue slab defaults (same JSON as admin B2B edit). */
app.get('/api/reseller/catalog-slab-settings', requireSharedCatalogCreator, async (req, res) => {
    try {
        const tier = String(req.user?.customer_tier || '').toUpperCase();
        if (tier !== 'RESELLER') {
            return res.status(403).json({ error: 'Reseller account required' });
        }
        const rows = await query(
            `SELECT COALESCE(reseller_slab_settings, '{}'::jsonb) AS reseller_slab_settings,
                    COALESCE(reseller_show_mrp_behind_box, false) AS show_mrp_behind_box
             FROM users WHERE id = $1`,
            [req.user.id],
        );
        const slabSettings = parseResellerSlabSettingsServer(rows[0]?.reseller_slab_settings);
        res.json({
            slab_settings: slabSettings,
            show_mrp_behind_box: !!rows[0]?.show_mrp_behind_box,
        });
    } catch (error) {
        console.error('reseller catalog-slab-settings GET:', error.message);
        res.status(500).json({ error: error.message || 'Failed to load slab settings' });
    }
});

app.patch('/api/reseller/catalog-slab-settings', requireSharedCatalogCreator, requireJson, async (req, res) => {
    try {
        const tier = String(req.user?.customer_tier || '').toUpperCase();
        if (tier !== 'RESELLER') {
            return res.status(403).json({ error: 'Reseller account required' });
        }
        const parsed = parseResellerSlabSettingsServer(
            req.body?.slab_settings ?? req.body?.reseller_slab_settings ?? {},
        );
        const showMrp =
            req.body?.show_mrp_behind_box !== undefined ? !!req.body.show_mrp_behind_box : undefined;
        if (showMrp !== undefined) {
            await query(
                `UPDATE users SET reseller_slab_settings = $1::jsonb,
                    reseller_show_mrp_behind_box = $2, updated_at = NOW() WHERE id = $3`,
                [JSON.stringify(parsed), showMrp, req.user.id],
            );
        } else {
            await query(
                `UPDATE users SET reseller_slab_settings = $1::jsonb, updated_at = NOW() WHERE id = $2`,
                [JSON.stringify(parsed), req.user.id],
            );
        }
        const fresh = await query(
            `SELECT COALESCE(reseller_show_mrp_behind_box, false) AS show_mrp_behind_box FROM users WHERE id = $1`,
            [req.user.id],
        );
        res.json({
            success: true,
            slab_settings: parsed,
            show_mrp_behind_box: !!fresh[0]?.show_mrp_behind_box,
        });
    } catch (error) {
        console.error('reseller catalog-slab-settings PATCH:', error.message);
        res.status(500).json({ error: error.message || 'Failed to save slab settings' });
    }
});

app.post('/api/reseller/sms-settings/test-otp', requireSharedCatalogCreator, requireJson, async (req, res) => {
    try {
        await ensureResellerSmsColumns(pool);
        const tier = String(req.user?.customer_tier || '').toUpperCase();
        if (tier !== 'RESELLER') {
            return res.status(403).json({ error: 'Reseller account required' });
        }
        const mobile_number = String(req.body.mobile_number || '').replace(/\D/g, '').slice(-10);
        if (mobile_number.length !== 10) {
            return res.status(400).json({ error: 'Valid 10-digit mobile number required' });
        }
        const row = await loadResellerSmsRow(query, req.user.id);
        const saved = resellerRowToSmsConfig(row) || {};
        const config = mergeO3SmsConfigFromBody(saved, req.body);
        if (!String(config.o3sms_api_key || '').trim()) {
            return res.status(400).json({
                error: 'Co3SMS API key required. Paste your key above and save, or include it in the test request.',
            });
        }
        const result = await sendSmsTestOtp(mobile_number, config);
        res.json({
            success: true,
            message: `Test OTP sent to +91 ${mobile_number}`,
            mobile: `+91${mobile_number}`,
            provider: result.provider || 'o3sms',
            messageId: result.messageId || null,
            gatewayResponse: result.gatewayResponse || null,
            filledMessage: result.filledMessage || null,
            dltTemplate: result.dltTemplate || null,
            dltVariables: result.dltVariables || null,
            smsBodySent: result.smsBodySent || null,
            attempt: result.attempt || null,
            hint: 'Check your phone within 1–2 minutes.',
            cccHint: CO3_CCC_DELIVERY_HINT,
        });
    } catch (error) {
        console.error('reseller sms-settings test-otp:', error.message || error);
        res.status(502).json({
            error: error.message || 'Failed to send test OTP',
            gatewayResponse: error.gatewayResponse || null,
            filledMessage: error.filledMessage || null,
            dltTemplate: error.dltTemplate || null,
            cccHint: CO3_CCC_DELIVERY_HINT,
        });
    }
});

// Admin: list all catalog categories with publish status
app.get('/api/admin/catalog', isAdminStrict, async (req, res) => {
    try {
        try {
            await query(
                `ALTER TABLE web_categories ADD COLUMN IF NOT EXISTS catalog_metals JSONB NOT NULL DEFAULT '[]'::jsonb`,
            );
        } catch {
            /* ignore */
        }
        const cats = await query(`
            SELECT id, name, slug, image_url, COALESCE(is_published, false) as is_published,
                   COALESCE(discount_percentage, 0)::float AS discount_percentage,
                   COALESCE(discount_by_metal, '{}'::jsonb) AS discount_by_metal,
                   COALESCE(catalog_metals, '[]'::jsonb) AS catalog_metals
            FROM web_categories ORDER BY sort_order, name
        `);
        /** Per-style metal presence (matches storefront filtering; not limited by /api/products LIMIT). */
        const metalRows = await query(`
            SELECT wc.id,
                COUNT(wp.id) FILTER (
                    WHERE wp.id IS NOT NULL AND (wp.is_active IS NULL OR wp.is_active = true)
                )::int AS product_count,
                COUNT(wp.id) FILTER (
                    WHERE wp.id IS NOT NULL AND (wp.is_active IS NULL OR wp.is_active = true)
                    AND (${sqlProductMatchesCatalogMetal('wp.metal_type', 'gold')})
                )::int AS gold_product_count,
                COUNT(wp.id) FILTER (
                    WHERE wp.id IS NOT NULL AND (wp.is_active IS NULL OR wp.is_active = true)
                    AND (${sqlProductMatchesCatalogMetal('wp.metal_type', 'silver')})
                )::int AS silver_product_count,
                COUNT(wp.id) FILTER (
                    WHERE wp.id IS NOT NULL AND (wp.is_active IS NULL OR wp.is_active = true)
                    AND (${sqlProductMatchesCatalogMetal('wp.metal_type', 'diamond')})
                )::int AS diamond_product_count,
                COUNT(wp.id) FILTER (
                    WHERE wp.id IS NOT NULL AND (wp.is_active IS NULL OR wp.is_active = true)
                    AND (${sqlProductMatchesCatalogMetal('wp.metal_type', 'gifting')})
                )::int AS gifting_product_count,
                COALESCE(BOOL_OR(
                    wp.id IS NOT NULL AND (${sqlProductMatchesCatalogMetal('wp.metal_type', 'gold')})
                ), false) AS has_gold,
                COALESCE(BOOL_OR(
                    wp.id IS NOT NULL AND (${sqlProductMatchesCatalogMetal('wp.metal_type', 'silver')})
                ), false) AS has_silver,
                COALESCE(BOOL_OR(
                    wp.id IS NOT NULL AND (${sqlProductMatchesCatalogMetal('wp.metal_type', 'diamond')})
                ), false) AS has_diamond,
                COALESCE(BOOL_OR(
                    wp.id IS NOT NULL AND (${sqlProductMatchesCatalogMetal('wp.metal_type', 'gifting')})
                ), false) AS has_gifting
            FROM web_categories wc
            LEFT JOIN web_subcategories ws ON ws.category_id = wc.id
            LEFT JOIN web_products wp ON wp.subcategory_id = ws.id
                AND (wp.is_active IS NULL OR wp.is_active = true)
            GROUP BY wc.id
        `);
        const metalById = new Map(metalRows.map((r) => [r.id, r]));
        const categories = [];
        for (const c of cats) {
            const subs = await query(`
                SELECT ws.id, ws.name, ws.slug, ws.design_group_order, ws.audience, ws.product_type,
                    COUNT(wp.id) FILTER (
                        WHERE wp.id IS NOT NULL AND (wp.is_active IS NULL OR wp.is_active = true)
                    )::int AS product_count,
                    COALESCE(BOOL_OR(
                        wp.id IS NOT NULL AND (${sqlProductMatchesCatalogMetal('wp.metal_type', 'gold')})
                    ), false) AS has_gold,
                    COALESCE(BOOL_OR(
                        wp.id IS NOT NULL AND (${sqlProductMatchesCatalogMetal('wp.metal_type', 'silver')})
                    ), false) AS has_silver,
                    COALESCE(BOOL_OR(
                        wp.id IS NOT NULL AND (${sqlProductMatchesCatalogMetal('wp.metal_type', 'diamond')})
                    ), false) AS has_diamond,
                    COALESCE(BOOL_OR(
                        wp.id IS NOT NULL AND (${sqlProductMatchesCatalogMetal('wp.metal_type', 'gifting')})
                    ), false) AS has_gifting,
                    COALESCE(
                        (
                            SELECT json_agg(dg ORDER BY dg)
                            FROM (
                                SELECT DISTINCT TRIM(wp2.design_group) AS dg
                                FROM web_products wp2
                                WHERE wp2.subcategory_id = ws.id
                                  AND (wp2.is_active IS NULL OR wp2.is_active = true)
                                  AND NULLIF(TRIM(COALESCE(wp2.design_group, '')), '') IS NOT NULL
                            ) dg_rows
                        ),
                        '[]'::json
                    ) AS design_groups_discovered
                FROM web_subcategories ws
                LEFT JOIN web_products wp ON wp.subcategory_id = ws.id
                    AND (wp.is_active IS NULL OR wp.is_active = true)
                WHERE ws.category_id = $1
                GROUP BY ws.id
                ORDER BY ws.sort_order, ws.name
            `, [c.id]);
            const m = metalById.get(c.id) || {
                has_gold: false,
                has_silver: false,
                has_diamond: false,
                has_gifting: false,
                gold_product_count: 0,
                silver_product_count: 0,
                diamond_product_count: 0,
                gifting_product_count: 0,
            };
            categories.push({
                ...c,
                catalog_metals: parseCatalogMetalsArray(c.catalog_metals),
                product_count: Number(m.product_count ?? 0) || 0,
                gold_product_count: Number(m.gold_product_count ?? 0) || 0,
                silver_product_count: Number(m.silver_product_count ?? 0) || 0,
                diamond_product_count: Number(m.diamond_product_count ?? 0) || 0,
                gifting_product_count: Number(m.gifting_product_count ?? 0) || 0,
                has_gold: !!m.has_gold,
                has_silver: !!m.has_silver,
                has_diamond: !!m.has_diamond,
                has_gifting: !!m.has_gifting,
                subcategories: subs.map((s) => mapSubcategoryRetailTags(s)),
            });
        }
        res.json({ categories });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Admin: toggle publish for categories
app.put('/api/admin/catalog/publish', requireJson, isAdminStrict, async (req, res) => {
    try {
        const { categoryIds, publish } = req.body || {};
        const ids = Array.isArray(categoryIds) ? categoryIds.map(id => parseInt(id)).filter(n => !isNaN(n)) : [];
        if (ids.length === 0) {
            return res.json({ success: true, updated: 0 });
        }
        const val = publish === true || publish === 'true' ? true : false;
        const placeholders = ids.map((_, i) => `$${i + 1}`).join(',');
        await query(`
            UPDATE web_categories SET is_published = $${ids.length + 1}, updated_at = CURRENT_TIMESTAMP
            WHERE id IN (${placeholders})
        `, [...ids, val]);
        res.status(200).json({ success: true, updated: ids.length });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Admin: reorder categories (styles)
app.put('/api/admin/catalog/reorder-categories', requireJson, isAdminStrict, async (req, res) => {
    try {
        const { orderedIds } = req.body || {};
        if (!Array.isArray(orderedIds) || orderedIds.length === 0) return res.json({ success: true });
        for (let i = 0; i < orderedIds.length; i++) {
            await query('UPDATE web_categories SET sort_order = $1 WHERE id = $2', [i + 1, parseInt(orderedIds[i])]);
        }
        res.json({ success: true, updated: orderedIds.length });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Admin: update web_category (Style) discount percentage — scoped per metal tab (gold/silver/diamond/gifting)
app.put('/api/admin/catalog/:id/discount', requireJson, isAdminStrict, async (req, res) => {
    try {
        const { id } = req.params;
        const { discount_percentage, metal_type: metalTypeRaw } = req.body || {};
        const pct = Math.max(0, Math.min(100, Number(discount_percentage) || 0));
        const metalKey = String(metalTypeRaw || '').trim().toLowerCase();
        const categoryId = parseInt(id, 10);
        if (!Number.isFinite(categoryId)) return res.status(400).json({ error: 'Invalid category id' });

        if (CATALOG_METAL_KEYS.includes(metalKey)) {
            const existing = await query(
                `SELECT COALESCE(discount_by_metal, '{}'::jsonb) AS discount_by_metal
                 FROM web_categories WHERE id = $1`,
                [categoryId],
            );
            if (!existing.length) return res.status(404).json({ error: 'Category not found' });
            const merged = {
                ...parseDiscountByMetal(existing[0].discount_by_metal),
                [metalKey]: pct,
            };
            const result = await query(
                `UPDATE web_categories
                 SET discount_by_metal = $1::jsonb, updated_at = CURRENT_TIMESTAMP
                 WHERE id = $2
                 RETURNING id, discount_by_metal`,
                [JSON.stringify(merged), categoryId],
            );
            return res.json({
                success: true,
                metal_type: metalKey,
                discount_percentage: pct,
                discount_by_metal: parseDiscountByMetal(result[0].discount_by_metal),
            });
        }

        const result = await query(
            'UPDATE web_categories SET discount_percentage = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2 RETURNING id',
            [pct, categoryId],
        );
        if (result.length === 0) return res.status(404).json({ error: 'Category not found' });
        res.json({ success: true, discount_percentage: pct });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Admin: reorder subcategories (SKUs) within a category
app.put('/api/admin/catalog/reorder-subcategories', requireJson, isAdminStrict, async (req, res) => {
    try {
        const { categoryId, orderedIds } = req.body || {};
        if (!categoryId || !Array.isArray(orderedIds) || orderedIds.length === 0) return res.json({ success: true });
        for (let i = 0; i < orderedIds.length; i++) {
            await query('UPDATE web_subcategories SET sort_order = $1 WHERE id = $2 AND category_id = $3', [i + 1, parseInt(orderedIds[i]), parseInt(categoryId)]);
        }
        res.json({ success: true, updated: orderedIds.length });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Admin: ordered design_group values for catalogue chips (matches web_products.design_group / ERP itemCode)
app.put('/api/admin/catalog/subcategory/:subId/design-group-order', requireJson, isAdminStrict, async (req, res) => {
    try {
        const subId = parseInt(req.params.subId, 10);
        if (Number.isNaN(subId)) {
            return res.status(400).json({ error: 'Invalid subcategory id' });
        }
        const { orderedKeys } = req.body || {};
        if (!Array.isArray(orderedKeys)) {
            return res.status(400).json({ error: 'orderedKeys must be an array' });
        }
        const cleaned = orderedKeys
            .map((k) => String(k).trim())
            .filter(Boolean)
            .slice(0, 200);
        const rows = await query(
            'UPDATE web_subcategories SET design_group_order = $1::jsonb WHERE id = $2 RETURNING id',
            [JSON.stringify(cleaned), subId],
        );
        if (!rows.length) return res.status(404).json({ error: 'Subcategory not found' });
        res.json({ success: true, updated: cleaned.length });
    } catch (error) {
        if (typeof error.message === 'string' && error.message.includes('design_group_order')) {
            console.warn('design_group_order column may be missing — run migrations/033_subcategory_design_group_order.sql');
        }
        res.status(500).json({ error: error.message });
    }
});

// Admin: retail presentation tags on subcategory (audience + product_type)
app.put('/api/admin/catalog/subcategory/:subId/retail-tags', requireJson, isAdminStrict, async (req, res) => {
    try {
        const subId = parseInt(req.params.subId, 10);
        if (Number.isNaN(subId)) {
            return res.status(400).json({ error: 'Invalid subcategory id' });
        }
        const { audience, product_type } = req.body || {};
        const audNorm = audience === null || audience === '' ? null : normalizeCatalogAudienceDb(audience);
        const ptNorm = product_type === null || product_type === '' ? null : normalizeCatalogProductTypeDb(product_type);
        if (audience != null && audience !== '' && audNorm === null) {
            return res.status(400).json({ error: 'Invalid audience' });
        }
        if (product_type != null && product_type !== '' && ptNorm === null) {
            return res.status(400).json({ error: 'Invalid product_type' });
        }
        const rows = await query(
            `UPDATE web_subcategories
             SET audience = $1, product_type = $2, updated_at = CURRENT_TIMESTAMP
             WHERE id = $3
             RETURNING id, name, slug, audience, product_type, design_group_order`,
            [audNorm, ptNorm, subId],
        );
        if (!rows.length) return res.status(404).json({ error: 'Subcategory not found' });
        res.json({
            success: true,
            subcategory: mapSubcategoryRetailTags(rows[0]),
        });
    } catch (error) {
        if (typeof error.message === 'string' && (error.message.includes('audience') || error.message.includes('product_type'))) {
            console.warn('retail tag columns may be missing — run migrations/037_subcategory_retail_tags.sql');
        }
        res.status(500).json({ error: error.message });
    }
});

// Admin: delete catalogue style (category) — removes SKUs and products under it.
app.delete('/api/admin/catalog/category/:id', isAdminStrict, async (req, res) => {
    try {
        const catId = parseInt(String(req.params.id), 10);
        if (!Number.isFinite(catId) || catId <= 0) {
            return res.status(400).json({ error: 'Invalid category id' });
        }
        const subs = await query('SELECT id FROM web_subcategories WHERE category_id = $1', [catId]);
        const subIds = subs.map((s) => s.id).filter((id) => Number.isFinite(id));
        let productsRemoved = 0;
        if (subIds.length) {
            const del = await query(
                `DELETE FROM web_products WHERE subcategory_id = ANY($1::int[]) RETURNING id`,
                [subIds],
            );
            productsRemoved = del.length;
            await query('DELETE FROM web_subcategories WHERE category_id = $1', [catId]);
        }
        const removed = await query('DELETE FROM web_categories WHERE id = $1 RETURNING id', [catId]);
        if (!removed.length) {
            return res.status(404).json({ error: 'Category not found' });
        }
        res.json({
            success: true,
            categoryId: catId,
            subcategoriesRemoved: subIds.length,
            productsRemoved,
        });
    } catch (error) {
        res.status(500).json({ error: error.message || 'Failed to delete category' });
    }
});

// Admin: delete one SKU row (subcategory).
app.delete('/api/admin/catalog/subcategory/:subId', isAdminStrict, async (req, res) => {
    try {
        const subId = parseInt(String(req.params.subId), 10);
        if (!Number.isFinite(subId) || subId <= 0) {
            return res.status(400).json({ error: 'Invalid subcategory id' });
        }
        const delProds = await query(
            'DELETE FROM web_products WHERE subcategory_id = $1 RETURNING id',
            [subId],
        );
        const removed = await query('DELETE FROM web_subcategories WHERE id = $1 RETURNING category_id', [
            subId,
        ]);
        if (!removed.length) {
            return res.status(404).json({ error: 'Subcategory not found' });
        }
        const catId = removed[0].category_id;
        const left = await query(
            'SELECT COUNT(*)::int AS c FROM web_subcategories WHERE category_id = $1',
            [catId],
        );
        let categoryRemoved = false;
        if ((left[0]?.c || 0) === 0) {
            const catDel = await query('DELETE FROM web_categories WHERE id = $1 RETURNING id', [catId]);
            categoryRemoved = catDel.length > 0;
        }
        res.json({
            success: true,
            subcategoryId: subId,
            productsRemoved: delProds.length,
            categoryRemoved,
        });
    } catch (error) {
        res.status(500).json({ error: error.message || 'Failed to delete subcategory' });
    }
});

// Admin: bulk retail tags — body: { tags: [{ subcategoryId, audience?, product_type? }] }
app.put('/api/admin/catalog/subcategory/bulk-retail-tags', requireJson, isAdminStrict, async (req, res) => {
    try {
        const { tags } = req.body || {};
        if (!Array.isArray(tags) || tags.length === 0) {
            return res.json({ success: true, updated: 0 });
        }
        if (tags.length > 500) {
            return res.status(400).json({ error: 'Too many rows (max 500)' });
        }
        let updated = 0;
        for (const row of tags) {
            const subId = parseInt(row.subcategoryId ?? row.subcategory_id ?? row.id, 10);
            if (Number.isNaN(subId)) continue;
            const audRaw = row.audience;
            const ptRaw = row.product_type;
            const audNorm = audRaw === null || audRaw === '' || audRaw === undefined
                ? null
                : normalizeCatalogAudienceDb(audRaw);
            const ptNorm = ptRaw === null || ptRaw === '' || ptRaw === undefined
                ? null
                : normalizeCatalogProductTypeDb(ptRaw);
            if (audRaw != null && audRaw !== '' && audNorm === null) continue;
            if (ptRaw != null && ptRaw !== '' && ptNorm === null) continue;
            const r = await query(
                `UPDATE web_subcategories
                 SET audience = $1, product_type = $2, updated_at = CURRENT_TIMESTAMP
                 WHERE id = $3
                 RETURNING id`,
                [audNorm, ptNorm, subId],
            );
            if (r.length) updated += 1;
        }
        res.json({ success: true, updated });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Admin: Diamond enrichment — update specs + upload certificate (multipart)
const diamondDetailsUpload = (req, res, next) => {
    uploadCertificate.single('certificate')(req, res, (error) => {
        if (error) return res.status(400).json({ error: error.message || 'Invalid certificate file' });
        next();
    });
};
app.post('/api/admin/products/:barcode/diamond-details', diamondDetailsUpload, async (req, res) => {
    try {
        const barcode = String(req.params.barcode || '').trim();
        if (!barcode) return res.status(400).json({ error: 'Barcode required' });

        const diamondCarat = req.body?.diamond_carat != null ? String(req.body.diamond_carat).trim() : null;
        const diamondCut = req.body?.diamond_cut != null ? String(req.body.diamond_cut).trim() : null;
        const diamondColor = req.body?.diamond_color != null ? String(req.body.diamond_color).trim() : null;
        const diamondClarity = req.body?.diamond_clarity != null ? String(req.body.diamond_clarity).trim() : null;
        let certificateUrl = null;
        if (req.file && req.file.filename) {
            const baseUrl = getPublicApiBaseUrl();
            certificateUrl = `${baseUrl}/uploads/certificates/${req.file.filename}`;
        }

        // Build dynamic UPDATE: each field maps to (column, value); only include non-null
        const fields = [
            ['diamond_carat', diamondCarat],
            ['diamond_cut', diamondCut],
            ['diamond_color', diamondColor],
            ['diamond_clarity', diamondClarity],
            ['certificate_url', certificateUrl],
        ].filter(([, v]) => v != null && v !== '');

        if (fields.length === 0) {
            return res.status(400).json({ error: 'At least one diamond field or certificate must be provided' });
        }

        const setParts = [];
        const values = [];
        fields.forEach(([col, v], idx) => {
            setParts.push(`${col} = $${idx + 1}`);
            values.push(v);
        });
        values.push(barcode);
        const barcodeParam = values.length;

        const rows = await query(
            `SELECT id, certificate_url FROM web_products WHERE barcode = $1 OR sku = $1 LIMIT 1`,
            [barcode]
        );
        if (rows.length === 0) return res.status(404).json({ error: 'Product not found' });

        const sql = `UPDATE web_products SET ${setParts.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE barcode = $${barcodeParam} OR sku = $${barcodeParam}`;
        await query(sql, values);
        res.json({ success: true, certificate_url: certificateUrl });
    } catch (error) {
        console.error('Diamond details error:', error);
        res.status(500).json({ error: error.message });
    }
});

// Admin Bookings - real data from bookings table
app.get('/api/admin/bookings', isAdminStrict, async (req, res) => {
    try {
        const { metal } = req.query;
        let q = `SELECT id, user_id, status, locked_gold_rate, advance_amount, metal_type, mobile_number, weight_booked, created_at FROM bookings WHERE 1=1`;
        const params = [];
        if (metal && String(metal).trim()) {
            const m = String(metal).toLowerCase();
            if (m === 'gold') {
                q += ` AND (LOWER(COALESCE(metal_type, '')) LIKE 'gold%' OR LOWER(COALESCE(metal_type, '')) = 'gold')`;
            } else {
                q += ` AND LOWER(COALESCE(metal_type, '')) = $1`;
                params.push(m);
            }
        }
        q += ` ORDER BY created_at DESC LIMIT 500`;
        const rows = await query(q, params);
        res.json({ success: true, data: rows });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ==========================================
// Master Transactions Ledger: Orders + Bookings + SIP Installments
// ==========================================
app.get('/api/admin/transactions', isAdminStrict, async (req, res) => {
    try {
        const { type } = req.query;
        const typeFilter = type && typeof type === 'string' ? type.trim().toLowerCase().replace(/\s+/g, '_') : '';

        let typeCondition = '';
        if (typeFilter === 'catalog_order' || typeFilter === 'order') {
            typeCondition = " AND t.type = 'Catalog Order'";
        } else if (typeFilter === 'rate_booking' || typeFilter === 'booking') {
            typeCondition = " AND t.type = 'Rate Booking'";
        } else if (typeFilter === 'sip_installment' || typeFilter === 'sip') {
            typeCondition = " AND t.type = 'SIP Installment'";
        }

        const q = `
            SELECT t.ref_id AS id, t.ref_id, t.user_id, t.amount, t.date, t.type,
                   u.name AS customer_name, u.mobile_number AS customer_mobile, u.email AS customer_email
            FROM (
                SELECT id AS ref_id, user_id, total_amount AS amount, created_at AS date, 'Catalog Order' AS type
                FROM orders WHERE payment_status = 'PAID' AND total_amount > 0
                UNION ALL
                SELECT id AS ref_id, user_id, advance_amount AS amount, created_at AS date, 'Rate Booking' AS type
                FROM bookings WHERE status = 'booked' AND advance_amount > 0
                UNION ALL
                SELECT st.id AS ref_id, st.user_id, COALESCE(st.amount_paid, st.amount) AS amount,
                       COALESCE(st.payment_date, st.transaction_date) AS date, 'SIP Installment' AS type
                FROM sip_transactions st
                WHERE st.status = 'SUCCESS' AND (COALESCE(st.amount_paid, st.amount) > 0)
            ) t
            LEFT JOIN users u ON u.id = t.user_id
            WHERE 1=1 ${typeCondition}
            ORDER BY t.date DESC
            LIMIT 1000
        `;
        const rows = await query(q);
        const totalRevenue = rows.reduce((sum, r) => sum + Number(r.amount || 0), 0);
        res.json({ success: true, data: rows, total_revenue: totalRevenue });
    } catch (error) {
        console.error('[admin/transactions]', error);
        res.status(500).json({ error: error.message });
    }
});

// ==========================================
// Extend webhook: subscription invoice paid -> credit gold
// ==========================================
async function creditGoldFromPayment(userId, amountInr) {
    const payload = await liveRateService.getCurrentPayload();
    const gold = (payload?.rates || []).find(r => (r.metal_type || '').toLowerCase() === 'gold');
    const rate = Number(gold?.display_rate || gold?.sell_rate || 0);
    if (!rate || rate <= 0) return;
    const grams = Number(amountInr) / rate;
    await query('UPDATE users SET wallet_gold_balance = COALESCE(wallet_gold_balance,0) + $2 WHERE id = $1', [userId, grams]);
    try {
        await query(`
            INSERT INTO sip_transactions (user_id, plan_id, transaction_date, amount, grams, status, created_at)
            VALUES ($1, NULL, CURRENT_TIMESTAMP, $2, $3, 'SUCCESS', CURRENT_TIMESTAMP)
        `, [userId, Number(amountInr), grams]);
        await query(`INSERT INTO gold_lot_movements (user_id, direction, grams, reference, created_at) VALUES ($1, 'CREDIT', $2, 'SIP', CURRENT_TIMESTAMP)`, [userId, grams]);
    } catch {}
}

app.post('/api/payment/razorpay/webhook/subscription', require('express').raw({ type: '*/*' }), async (req, res) => {
    try {
        const rawBody = req.body instanceof Buffer ? req.body.toString('utf8') : JSON.stringify(req.body || {});
        const headerSig = (req.headers['x-razorpay-signature'] || '').toString();
        const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
        if (webhookSecret) {
            const expected = crypto.createHmac('sha256', webhookSecret).update(rawBody).digest('hex');
            if (!headerSig || expected !== headerSig) {
                return res.status(401).json({ error: 'invalid_signature' });
            }
        }
        const body = rawBody ? JSON.parse(rawBody) : {};
        const event = body.event;
        if (event === 'invoice.paid') {
            const subscription_id = body.payload?.invoice?.entity?.subscription_id;
            const amount = Number(body.payload?.invoice?.entity?.amount || 0) / 100;
            if (!subscription_id || !amount) return res.json({ ok: true });
            const subs = await query('SELECT * FROM sip_subscriptions WHERE razorpay_subscription_id = $1', [subscription_id]);
            if (subs.length) {
                await creditGoldFromPayment(subs[0].user_id, amount);
            }
        }
        res.json({ ok: true });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ==========================================
// Cron: reconcile daily subscription payments
// ==========================================
try {
    const cron = require('node-cron');
    cron.schedule('0 0 * * *', async () => {
        const keyId = process.env.RAZORPAY_KEY_ID;
        const keySecret = process.env.RAZORPAY_KEY_SECRET;
        if (!keyId || !keySecret) return;
        const auth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
        const since = Math.floor((Date.now() - 24 * 60 * 60 * 1000) / 1000);
        try {
            const resp = await fetch(`https://api.razorpay.com/v1/payments?from=${since}&count=100`, {
                headers: { 'Authorization': `Basic ${auth}` }
            });
            const data = await resp.json();
            if (resp.ok && Array.isArray(data.items)) {
                for (const p of data.items) {
                    if (p.status === 'captured' && p.method === 'upi' && p.subscription_id) {
                        const subs = await query('SELECT * FROM sip_subscriptions WHERE razorpay_subscription_id = $1', [p.subscription_id]).catch(() => []);
                        if (subs.length) {
                            await creditGoldFromPayment(subs[0].user_id, Number(p.amount) / 100);
                        }
                    }
                }
            }
        } catch (error) {
            console.warn('Cron reconcile error:', error.message);
        }
    });
} catch {}
app.get('/api/orders', checkAuth, async (req, res) => {
    try {
        const uid = req.user?.id;
        if (!uid) return res.status(401).json({ error: 'Unauthorized' });
        const rows = await query(`
            SELECT id, user_id, total_amount, payment_status, payment_method, delivery_status,
                   items_snapshot_json, razorpay_order_id, order_channel, b2b_checkout_type,
                   promo_code_id, promo_discount_amount, created_at
            FROM orders
            WHERE user_id = $1
            ORDER BY created_at DESC
            LIMIT 100
        `, [uid]);
        const enriched = await enrichManyOrderRows(rows);
        res.json(enriched);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/user/bookings', checkAuth, async (req, res) => {
    try {
        const uid = req.user?.id;
        if (!uid) return res.status(401).json({ error: 'Unauthorized' });
        const rows = await query(`
            SELECT id, user_id, status, locked_gold_rate, advance_amount, metal_type,
                   mobile_number, weight_booked, created_at, updated_at
            FROM bookings
            WHERE user_id = $1
            ORDER BY created_at DESC
            LIMIT 50
        `, [uid]);
        res.json(rows);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/orders/:id', checkAuth, async (req, res) => {
    try {
        const id = parseInt(req.params.id, 10);
        if (isNaN(id)) return res.status(400).json({ error: 'Invalid order ID' });
        const rows = await query('SELECT * FROM orders WHERE id = $1', [id]);
        if (rows.length === 0) return res.status(404).json({ error: 'Not found' });
        const order = rows[0];
        if (order.user_id != null && order.user_id !== req.user?.id) return res.status(403).json({ error: 'Forbidden' });
        const enriched = await enrichManyOrderRows([order]);
        res.json(enriched[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/orders', checkAuth, async (req, res) => {
    try {
        const body = req.body;
        let total = Number(body.total_amount || 0);
        if (!total && body.items_snapshot_json && Array.isArray(body.items_snapshot_json)) {
            const lr = await query('SELECT metal_type, sell_rate, admin_margin FROM live_rates');
            const map = {};
            for (const r of lr) map[(r.metal_type || '').toLowerCase()] = { sell_rate: r.sell_rate, admin_margin: r.admin_margin };
            const totals = calculateBillTotals(body.items_snapshot_json, map, body.gstRate || 0);
            total = totals.net_total;
        }
        const rows = await query(`
            INSERT INTO orders (user_id, total_amount, payment_status, payment_method, razorpay_order_id, delivery_status, items_snapshot_json, created_at)
            VALUES ($1, $2, $3, $4, $5, $6, $7, CURRENT_TIMESTAMP) RETURNING *
        `, [body.user_id || null, total || 0, body.payment_status || 'PENDING', body.payment_method || null, body.razorpay_order_id || null, body.delivery_status || 'PENDING', JSON.stringify(body.items_snapshot_json || [])]);
        res.json(rows[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ==========================================
// Promo Codes: Validate (public - used at checkout before auth)
// ==========================================
app.post('/api/promos/validate', requireJson, async (req, res) => {
    try {
        const code = (req.body.code || '').toString().trim().toUpperCase();
        const cartTotal = Math.max(0, Number(req.body.cart_total) || 0);
        if (!code) return res.status(400).json({ error: 'Promo code is required' });

        const promos = await query(
            'SELECT id, code, discount_type, discount_value, min_order_value, max_uses, current_uses, expires_at, is_active, description FROM promo_codes WHERE UPPER(code) = $1',
            [code]
        );
        if (promos.length === 0) return res.status(404).json({ error: 'Invalid or expired promo code' });

        const promo = promos[0];
        if (!promo.is_active) return res.status(400).json({ error: 'This promo code is no longer active' });
        if (promo.expires_at && new Date(promo.expires_at) < new Date()) return res.status(400).json({ error: 'This promo code has expired' });
        if (promo.max_uses != null && (promo.current_uses || 0) >= promo.max_uses) return res.status(400).json({ error: 'This promo code has reached its usage limit' });
        if (promo.min_order_value != null && cartTotal < Number(promo.min_order_value)) {
            return res.status(400).json({ error: `Minimum order value of ₹${Math.round(Number(promo.min_order_value)).toLocaleString('en-IN')} required` });
        }

        let discountAmount = 0;
        if (promo.discount_type === 'fixed_amount') {
            discountAmount = Math.min(Number(promo.discount_value) || 0, cartTotal);
        } else if (promo.discount_type === 'percentage') {
            const pct = Math.min(100, Math.max(0, Number(promo.discount_value) || 0));
            discountAmount = Math.round((cartTotal * pct) / 100);
        } else if (promo.discount_type === 'free_shipping') {
            discountAmount = Math.min(Number(promo.discount_value) || 0, cartTotal);
        }

        res.json({
            valid: true,
            promo_code_id: promo.id,
            code: promo.code,
            discount_type: promo.discount_type,
            discount_value: Number(promo.discount_value),
            discount_amount: discountAmount,
            description: promo.description || null,
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ==========================================
// Checkout: Create Razorpay order for catalog cart
// ==========================================

/** Persisted on `orders.items_snapshot_json` — must include catalogue `name` (not only item_name). */
function buildCatalogOrderSnapshotLine(ci) {
    const it = ci && typeof ci === 'object' && ci.item && typeof ci.item === 'object' ? ci.item : {};
    const lineId = ci && ci.id != null ? String(ci.id) : '';
    const bcRaw = it.barcode ?? it.sku ?? lineId;
    const barcode = bcRaw != null && String(bcRaw).trim() !== '' ? String(bcRaw).trim() : lineId;
    const item_name = String(it.item_name || it.short_name || it.name || 'Item').trim() || 'Item';
    let sku = it.sku != null && String(it.sku).trim() !== '' ? String(it.sku).trim() : null;
    if (sku && barcode && sku === barcode) sku = null;
    const style_code =
        it.style_code != null && String(it.style_code).trim() !== ''
            ? String(it.style_code).trim()
            : it.style_name != null && String(it.style_name).trim() !== ''
                ? String(it.style_name).trim()
                : null;
    const image_url = it.image_url != null && String(it.image_url).trim() !== '' ? String(it.image_url).trim() : null;
    const metal_type =
        it.metal_type != null && String(it.metal_type).trim() !== '' ? String(it.metal_type).trim() : null;
    const nw = it.net_weight ?? it.net_wt ?? it.weight ?? it.avg_wt ?? null;
    let net_wt_g = null;
    if (nw != null && nw !== '') {
        const n = Number(nw);
        if (!Number.isNaN(n)) net_wt_g = n;
    }
    const qty = Math.max(1, Math.floor(Number(ci.qty) || 1));
    const price = Number(ci.price) || 0;
    const breakdown = ci.breakdown && typeof ci.breakdown === 'object' ? ci.breakdown : {};
    const line = { barcode, sku, item_name, style_code, image_url, metal_type, qty, price, breakdown };
    const nwg = net_wt_g;
    if (nwg != null) line.net_wt_g = nwg;
    if (it.id != null) {
        const pid = parseInt(String(it.id), 10);
        if (!Number.isNaN(pid) && pid > 0) line.product_id = pid;
    }
    return line;
}

app.patch('/api/user/checkout-contact', checkAuth, requireJson, async (req, res) => {
    try {
        const contact = parseCheckoutContact(req.body);
        const err = validateCheckoutContact(contact);
        if (err) return res.status(400).json({ error: err });
        await persistCheckoutContact(req.user?.id, contact);
        if (req.user) {
            req.user.name = contact.name;
            req.user.mobile_number = contact.mobile;
        }
        res.json({
            success: true,
            name: contact.name,
            mobile_number: contact.mobile,
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/checkout/create-order', checkAuth, requireJson, async (req, res) => {
    try {
        const contact = parseCheckoutContact(req.body);
        const contactErr = validateCheckoutContact(contact);
        if (contactErr) return res.status(400).json({ error: contactErr });
        await persistCheckoutContact(req.user?.id, contact);

        const items = req.body.items || [];
        const sipUserSipId = req.body.sip_user_sip_id ? parseInt(req.body.sip_user_sip_id, 10) : null;
        const sipRedemptionAmount = sipUserSipId ? Math.max(0, Number(req.body.sip_redemption_amount || 0)) : 0;
        const promoCodeId = req.body.promo_code_id ? parseInt(req.body.promo_code_id, 10) : null;
        const promoDiscountAmount = promoCodeId ? Math.max(0, Number(req.body.promo_discount_amount || 0)) : 0;

        if (!Array.isArray(items) || items.length === 0) {
            return res.status(400).json({ error: 'Cart is empty' });
        }
        const grandTotal = items.reduce((sum, i) => sum + (Number(i.price) || 0) * (Number(i.qty) || 1), 0);
        if (grandTotal <= 0) return res.status(400).json({ error: 'Invalid total' });

        let amountToCharge = grandTotal;
        let finalSipRedemption = 0;
        let finalPromoDiscount = 0;

        if (promoCodeId && promoDiscountAmount > 0) {
            const promoCheck = await query(
                'SELECT id, code, discount_type, discount_value, min_order_value, max_uses, current_uses, expires_at, is_active FROM promo_codes WHERE id = $1',
                [promoCodeId]
            );
            if (promoCheck.length > 0) {
                const p = promoCheck[0];
                if (p.is_active && (!p.expires_at || new Date(p.expires_at) >= new Date()) &&
                    (p.max_uses == null || (p.current_uses || 0) < p.max_uses) &&
                    (p.min_order_value == null || grandTotal >= Number(p.min_order_value))) {
                    finalPromoDiscount = Math.min(promoDiscountAmount, amountToCharge);
                    amountToCharge = Math.max(0, amountToCharge - finalPromoDiscount);
                }
            }
        }

        if (sipUserSipId && sipRedemptionAmount > 0 && sipRedemptionAmount <= amountToCharge) {
            const sipCheck = await query(
                'SELECT id, status FROM user_sips WHERE id = $1 AND user_id = $2 AND status = $3',
                [sipUserSipId, req.user?.id, 'completed']
            );
            if (sipCheck.length > 0) {
                finalSipRedemption = sipRedemptionAmount;
                amountToCharge = Math.max(0, grandTotal - finalSipRedemption);
            }
        }

        const itemsSnapshot = items.map((ci) => buildCatalogOrderSnapshotLine(ci));

        const keyId = process.env.RAZORPAY_KEY_ID;
        const keySecret = process.env.RAZORPAY_KEY_SECRET;
        let razorpayOrderId = null;

        if (keyId && keySecret && amountToCharge > 0) {
            const auth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
            const resp = await fetch('https://api.razorpay.com/v1/orders', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': `Basic ${auth}` },
                body: JSON.stringify({
                    amount: toPaise(amountToCharge),
                    currency: 'INR',
                    receipt: `cart_${Date.now()}`,
                    payment_capture: 1,
                    notes: { type: 'catalog', user_id: String(req.user?.id || ''), sip_redemption: String(finalSipRedemption) },
                }),
            });
            const data = await resp.json();
            if (resp.ok && data?.id) razorpayOrderId = data.id;
        }
        if (!razorpayOrderId && amountToCharge > 0) razorpayOrderId = `order_${Date.now()}`;
        if (amountToCharge === 0) razorpayOrderId = razorpayOrderId || `order_${Date.now()}`;

        const [row] = await query(`
            INSERT INTO orders (user_id, total_amount, payment_status, payment_method, razorpay_order_id, delivery_status, items_snapshot_json, sip_redemption_amount, sip_user_sip_id, amount_paid_via_pg, promo_code_id, promo_discount_amount, checkout_contact_name, checkout_contact_mobile, created_at)
            VALUES ($1, $2, $3, $4, $5, 'PENDING', $6, $7, $8, $9, $10, $11, $12, $13, CURRENT_TIMESTAMP) RETURNING *
        `, [
            req.user?.id || null,
            grandTotal,
            amountToCharge === 0 ? 'PAID' : 'PENDING',
            amountToCharge === 0 ? 'SIP_REDEMPTION' : (finalSipRedemption > 0 ? 'SIP_AND_RAZORPAY' : 'RAZORPAY'),
            razorpayOrderId,
            JSON.stringify(itemsSnapshot),
            finalSipRedemption,
            finalSipRedemption > 0 ? sipUserSipId : null,
            amountToCharge > 0 ? amountToCharge : null,
            finalPromoDiscount > 0 ? promoCodeId : null,
            finalPromoDiscount,
            contact.name,
            contact.mobile,
        ]);

        if (finalSipRedemption > 0 && sipUserSipId) {
            await query('UPDATE user_sips SET status = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2', ['redeemed', sipUserSipId]);
        }
        if (finalPromoDiscount > 0 && promoCodeId) {
            await query('UPDATE promo_codes SET current_uses = current_uses + 1, updated_at = CURRENT_TIMESTAMP WHERE id = $1', [promoCodeId]);
        }

        res.json({
            order_id: row.id,
            razorpay_order_id: razorpayOrderId,
            amount: amountToCharge,
            grand_total: grandTotal,
            sip_redemption_amount: finalSipRedemption,
            promo_discount_amount: finalPromoDiscount,
            key_id: keyId || process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID,
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Config: B2B NEFT bank details (env — not hardcoded in app source)
app.get('/api/config/b2b-bank', (req, res) => {
    try {
        res.json({
            account_name: process.env.B2B_BANK_ACCOUNT_NAME || '',
            bank_name: process.env.B2B_BANK_NAME || '',
            account_number: process.env.B2B_BANK_ACCOUNT_NUMBER || '',
            ifsc: process.env.B2B_BANK_IFSC || '',
            upi_id: process.env.B2B_BANK_UPI_ID || '',
            notes: process.env.B2B_BANK_NOTES || '',
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// B2B wholesale checkout — no Razorpay; creates PENDING_APPROVAL purchase order
app.post('/api/checkout/b2b-create-order', checkAuth, requireB2BWholesale, requireJson, async (req, res) => {
    try {
        const contact = parseCheckoutContact(req.body);
        const contactErr = validateCheckoutContact(contact);
        if (contactErr) return res.status(400).json({ error: contactErr });
        await persistCheckoutContact(req.user?.id, contact);

        const rawType = String(req.body.b2b_checkout_type || '').toUpperCase();
        if (rawType !== 'NEFT' && rawType !== 'LEDGER') {
            return res.status(400).json({ error: 'b2b_checkout_type must be NEFT or LEDGER' });
        }
        const items = req.body.items || [];
        if (!Array.isArray(items) || items.length === 0) {
            return res.status(400).json({ error: 'Cart is empty' });
        }
        const grandTotal = items.reduce((sum, i) => sum + (Number(i.price) || 0) * (Number(i.qty) || 1), 0);
        if (grandTotal <= 0) return res.status(400).json({ error: 'Invalid total' });

        const itemsSnapshot = items.map((ci) => buildCatalogOrderSnapshotLine(ci));

        const refId = `b2b_po_${Date.now()}_${req.user.id}`;
        const paymentMethod = rawType === 'NEFT' ? 'B2B_NEFT' : 'B2B_LEDGER';

        const [row] = await query(`
            INSERT INTO orders (
                user_id, total_amount, payment_status, payment_method, razorpay_order_id,
                delivery_status, items_snapshot_json, order_channel, b2b_checkout_type,
                sip_redemption_amount, sip_user_sip_id, amount_paid_via_pg, promo_code_id, promo_discount_amount,
                checkout_contact_name, checkout_contact_mobile, created_at
            )
            VALUES ($1, $2, 'PENDING_APPROVAL', $3, $4, 'PENDING', $5, 'B2B_WHOLESALE', $6,
                0, NULL, NULL, NULL, NULL, $7, $8, CURRENT_TIMESTAMP) RETURNING *
        `, [
            req.user.id,
            grandTotal,
            paymentMethod,
            refId,
            JSON.stringify(itemsSnapshot),
            rawType,
            contact.name,
            contact.mobile,
        ]);

        res.json({
            success: true,
            order_id: row.id,
            razorpay_order_id: refId,
            grand_total: grandTotal,
        });
    } catch (error) {
        console.error('[checkout/b2b-create-order]', error);
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/admin/orders/b2b-pending', isAdminStrict, async (req, res) => {
    try {
        const rows = await query(`
            SELECT o.id, o.user_id, o.total_amount, o.payment_status, o.payment_method,
                   o.delivery_status, o.items_snapshot_json, o.razorpay_order_id, o.created_at,
                   o.order_channel, o.b2b_checkout_type, o.checkout_contact_name, o.checkout_contact_mobile,
                   u.name AS customer_name, u.email AS customer_email, u.mobile_number AS customer_mobile
            FROM orders o
            LEFT JOIN users u ON o.user_id = u.id
            WHERE o.order_channel = 'B2B_WHOLESALE' AND o.payment_status = 'PENDING_APPROVAL'
            ORDER BY o.created_at ASC
            LIMIT 200
        `);
        const enriched = await enrichManyOrderRows(rows);
        res.json({ success: true, data: enriched });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/admin/orders/:id/b2b-approve', isAdminStrict, requireJson, async (req, res) => {
    try {
        const id = parseInt(req.params.id, 10);
        if (Number.isNaN(id)) return res.status(400).json({ error: 'Invalid order ID' });
        const mode = String(req.body.mode || '').toLowerCase();
        if (mode !== 'confirm_neft' && mode !== 'post_ledger') {
            return res.status(400).json({ error: 'mode must be confirm_neft or post_ledger' });
        }

        const rows = await query(`SELECT * FROM orders WHERE id = $1`, [id]);
        if (rows.length === 0) return res.status(404).json({ error: 'Order not found' });
        const o = rows[0];
        if (o.order_channel !== 'B2B_WHOLESALE' || o.payment_status !== 'PENDING_APPROVAL') {
            return res.status(400).json({ error: 'Not a pending B2B purchase order' });
        }

        const total = Number(o.total_amount || 0);
        const uid = parseInt(String(o.user_id), 10);
        if (!uid) return res.status(400).json({ error: 'Order missing user' });

        if (mode === 'confirm_neft') {
            if (String(o.b2b_checkout_type || '').toUpperCase() !== 'NEFT') {
                return res.status(400).json({ error: 'This PO is not NEFT type' });
            }
        } else if (mode === 'post_ledger') {
            if (String(o.b2b_checkout_type || '').toUpperCase() !== 'LEDGER') {
                return res.status(400).json({ error: 'This PO is not Ledger type' });
            }
            await query(
                `INSERT INTO b2b_client_ledger_entries
                 (user_id, txn_category, amount_rupees, fine_metal_grams, metal_type, description, reference)
                 VALUES ($1, 'PURCHASE', $2, 0, 'gold', $3, $4)`,
                [uid, total, `Wholesale PO #${id}`, `ORDER_${id}`],
            );
        }

        await query(
            `UPDATE orders SET payment_status = 'PAID', delivery_status = 'ACCEPTED', updated_at = NOW() WHERE id = $1`,
            [id],
        );
        res.json({ success: true, order_id: id, payment_status: 'PAID', delivery_status: 'ACCEPTED' });
    } catch (error) {
        console.error('[admin/b2b-approve]', error);
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/addresses', checkAuth, async (req, res) => {
    try {
        const { user_id } = req.query;
        if (!user_id) return res.json([]);
        const rows = await query('SELECT * FROM addresses WHERE user_id = $1 ORDER BY created_at DESC', [user_id]);
        res.json(rows);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/addresses', checkAuth, async (req, res) => {
    try {
        const a = req.body;
        const rows = await query(`
            INSERT INTO addresses (user_id, line1, city, pincode, type, created_at)
            VALUES ($1, $2, $3, $4, $5, CURRENT_TIMESTAMP) RETURNING *
        `, [a.user_id, a.line1, a.city || null, a.pincode || null, a.type || 'HOME']);
        res.json(rows[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ==========================================
// Fintech SIP: Public plans (active only)
// ==========================================
app.get('/api/sip/plans', async (req, res) => {
    try {
        if (!(await isStorefrontInvestAllowed(req))) {
            return res.status(403).json({ error: 'Invest is not available on this storefront' });
        }
        const rows = await query('SELECT * FROM sip_plans WHERE is_active = true ORDER BY created_at DESC');
        res.json(rows);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ==========================================
// SIP Checkout: Create Razorpay Subscription (Autopay)
// Receives plan_id, creates/fetches Razorpay plan, creates subscription, returns subscription_id
// ==========================================
app.post('/api/sip/checkout', checkAuth, requireJson, async (req, res) => {
    try {
        await assertStorefrontInvestAllowed(req);
        const userId = req.user?.id;
        if (!userId) return res.status(401).json({ error: 'Not authenticated' });

        const { plan_id } = req.body || {};
        if (!plan_id) return res.status(400).json({ error: 'plan_id required' });

        const plans = await query('SELECT * FROM sip_plans WHERE id = $1 AND is_active = true', [parseInt(plan_id)]);
        if (plans.length === 0) return res.status(404).json({ error: 'Plan not found or inactive' });

        const existing = await query(
            'SELECT id FROM user_sips WHERE user_id = $1 AND plan_id = $2 AND status = $3',
            [userId, parseInt(plan_id), 'active']
        );
        if (existing.length > 0) {
            return res.status(409).json({ error: 'You already have an active subscription to this plan.' });
        }

        const plan = plans[0];
        const installmentAmount = Number(plan.installment_amount ?? plan.min_amount ?? 0);
        const durationMonths = parseInt(plan.duration_months) || 12;
        const planName = (plan.name || 'SIP Plan').substring(0, 100);

        if (installmentAmount <= 0) return res.status(400).json({ error: 'Invalid plan: installment amount must be positive' });

        const keyId = process.env.RAZORPAY_KEY_ID;
        const keySecret = process.env.RAZORPAY_KEY_SECRET;
        if (!keyId || !keySecret) return res.status(500).json({ error: 'Razorpay not configured' });

        let razorpayPlanId = plan.razorpay_plan_id || null;

        if (!razorpayPlanId) {
            const auth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
            const amountPaise = toPaise(installmentAmount);
            const planPayload = {
                period: 'monthly',
                interval: 1,
                item: {
                    name: planName,
                    amount: amountPaise,
                    currency: 'INR',
                    description: `SIP: ${planName}`,
                },
            };
            try {
                const planResp = await fetch('https://api.razorpay.com/v1/plans', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'Authorization': `Basic ${auth}` },
                    body: JSON.stringify(planPayload),
                });
                const planData = await planResp.json();
                if (!planResp.ok || !planData.id) {
                    const errMsg = planData.error?.description || planData.error?.reason || planData.error?.code || 'Failed to create Razorpay plan';
                    console.error('[sip/checkout] Razorpay plan creation failed:', {
                        status: planResp.status,
                        planPayload: { ...planPayload, item: { ...planPayload.item, amount: amountPaise } },
                        razorpayResponse: planData,
                    });
                    return res.status(500).json({ error: errMsg });
                }
                razorpayPlanId = planData.id;
                await query('UPDATE sip_plans SET razorpay_plan_id = $1 WHERE id = $2', [razorpayPlanId, plan.id]);
            } catch (planErr) {
                console.error('[sip/checkout] Razorpay plan creation exception:', planErr);
                throw planErr;
            }
        }

        const auth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
        const subPayload = {
            plan_id: razorpayPlanId,
            total_count: durationMonths,
            customer_notify: 1,
            notes: { user_id: String(userId), plan_id: String(plan.id) },
        };
        try {
            const subResp = await fetch('https://api.razorpay.com/v1/subscriptions', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': `Basic ${auth}` },
                body: JSON.stringify(subPayload),
            });
            const subData = await subResp.json();
            if (!subResp.ok || !subData.id) {
                const errMsg = subData.error?.description || subData.error?.reason || subData.error?.code || 'Failed to create Razorpay subscription';
                console.error('[sip/checkout] Razorpay subscription creation failed:', {
                    status: subResp.status,
                    subPayload,
                    razorpayResponse: subData,
                });
                return res.status(500).json({ error: errMsg });
            }

            res.json({
                subscription_id: subData.id,
                key_id: keyId,
                amount: installmentAmount,
                currency: 'INR',
            });
        } catch (subErr) {
            console.error('[sip/checkout] Razorpay subscription creation exception:', subErr);
            throw subErr;
        }
    } catch (error) {
        console.error('[sip/checkout] SIP checkout error:', error);
        const errMsg = error.message || 'Checkout failed';
        res.status(500).json({ error: errMsg });
    }
});

// ==========================================
// SIP Verify Subscription: Verify Razorpay signature, activate user_sip, record first payment
// ==========================================
app.post('/api/sip/verify-subscription', checkAuth, requireJson, async (req, res) => {
    try {
        await assertStorefrontInvestAllowed(req);
        const userId = req.user?.id;
        if (!userId) return res.status(401).json({ error: 'Not authenticated' });

        const { razorpay_payment_id, razorpay_subscription_id, razorpay_signature, plan_id } = req.body || {};
        if (!razorpay_payment_id || !razorpay_subscription_id || !razorpay_signature) {
            return res.status(400).json({ error: 'razorpay_payment_id, razorpay_subscription_id, razorpay_signature required' });
        }

        const keySecret = process.env.RAZORPAY_KEY_SECRET;
        if (!keySecret) return res.status(500).json({ error: 'Razorpay not configured' });

        const payload = `${razorpay_payment_id}|${razorpay_subscription_id}`;
        const expectedSig = crypto.createHmac('sha256', keySecret).update(payload).digest('hex');
        if (expectedSig !== razorpay_signature) {
            return res.status(400).json({ error: 'Invalid payment signature' });
        }

        const plans = await query('SELECT * FROM sip_plans WHERE id = $1 AND is_active = true', [parseInt(plan_id || '0')]);
        if (plans.length === 0) return res.status(404).json({ error: 'Plan not found' });
        const plan = plans[0];

        const startDate = new Date();
        const maturityDate = new Date(startDate);
        maturityDate.setMonth(maturityDate.getMonth() + (parseInt(plan.duration_months) || 12));

        const [userSip] = await query(`
            INSERT INTO user_sips (user_id, plan_id, start_date, maturity_date, autopay_mandate_id, status)
            VALUES ($1, $2, $3, $4, $5, 'active') RETURNING *
        `, [userId, plan.id, startDate, maturityDate, razorpay_subscription_id]);

        const installmentAmount = Number(plan.installment_amount ?? plan.min_amount ?? 0);
        const metalType = (plan.metal_type || '').toLowerCase();

        let accumulatedGrams = null;
        let metalRateOnDate = null;

        if (metalType === 'gold' || metalType === 'silver') {
            const rateInfo = await resolveSipMetalRatePerGram(metalType, liveRateService);
            if (rateInfo) {
                metalRateOnDate = rateInfo.displayRate;
                accumulatedGrams = gramsFromInstallment(installmentAmount, metalType, rateInfo);
            }
        }

        await query(`
            INSERT INTO sip_transactions (user_id, plan_id, user_sip_id, amount, amount_paid, metal_rate_on_date, accumulated_grams, payment_date, type, status, transaction_date)
            VALUES ($1, $2, $3, $4, $4, $5, $6, CURRENT_TIMESTAMP, 'installment', 'SUCCESS', CURRENT_TIMESTAMP)
        `, [userId, plan.id, userSip.id, installmentAmount, metalRateOnDate, accumulatedGrams]);

        if (metalType === 'gold' && accumulatedGrams != null && accumulatedGrams > 0) {
            await query('UPDATE users SET wallet_gold_balance = COALESCE(wallet_gold_balance,0) + $2 WHERE id = $1', [userId, accumulatedGrams]).catch(() => {});
        }
        if (metalType === 'silver' && accumulatedGrams != null && accumulatedGrams > 0) {
            await query('UPDATE users SET wallet_silver_balance = COALESCE(wallet_silver_balance,0) + $2 WHERE id = $1', [userId, accumulatedGrams]).catch(() => {});
        }

        res.json({ success: true, user_sip_id: userSip.id });
    } catch (error) {
        console.error('SIP verify-subscription error:', error);
        res.status(500).json({ error: error.message || 'Verification failed' });
    }
});

// ==========================================
// Fintech SIP: User's SIPs with totals (total paid, grams accumulated)
// ==========================================
app.get('/api/user/sips', checkAuth, async (req, res) => {
    try {
        const userId = req.user?.id;
        if (!userId) return res.status(401).json({ error: 'Not authenticated' });

        const rows = await query(`
            SELECT us.id, us.plan_id, us.start_date, us.maturity_date, us.autopay_mandate_id, us.status,
                   sp.name AS plan_name, sp.metal_type, sp.duration_months, sp.installment_amount, sp.jeweler_benefit_percentage,
                   COALESCE(SUM(CASE WHEN st.amount_paid IS NOT NULL THEN st.amount_paid ELSE st.amount END), 0) AS total_paid,
                   COALESCE(SUM(CASE WHEN st.accumulated_grams IS NOT NULL THEN st.accumulated_grams ELSE st.gold_credited END), 0) AS total_grams_accumulated
            FROM user_sips us
            LEFT JOIN sip_plans sp ON sp.id = us.plan_id
            LEFT JOIN sip_transactions st ON st.user_sip_id = us.id
            WHERE us.user_id = $1
            GROUP BY us.id, us.plan_id, us.start_date, us.maturity_date, us.autopay_mandate_id, us.status,
                     sp.name, sp.metal_type, sp.duration_months, sp.installment_amount, sp.jeweler_benefit_percentage
            ORDER BY us.start_date DESC
        `, [userId]);
        res.json(rows);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ==========================================
// Fintech SIP: Redeemable SIPs (completed only, with redemption_value)
// Used at checkout to apply SIP balance
// ==========================================
app.get('/api/user/sips/redeemable', checkAuth, async (req, res) => {
    try {
        const userId = req.user?.id;
        if (!userId) return res.status(401).json({ error: 'Not authenticated' });

        const rows = await query(`
            SELECT us.id, us.plan_id, us.status,
                   sp.name AS plan_name, sp.metal_type, sp.installment_amount, sp.jeweler_benefit_percentage,
                   COALESCE(SUM(CASE WHEN st.amount_paid IS NOT NULL THEN st.amount_paid ELSE st.amount END), 0) AS total_paid,
                   COALESCE(SUM(CASE WHEN st.accumulated_grams IS NOT NULL THEN st.accumulated_grams ELSE st.gold_credited END), 0) AS total_grams_accumulated
            FROM user_sips us
            LEFT JOIN sip_plans sp ON sp.id = us.plan_id
            LEFT JOIN sip_transactions st ON st.user_sip_id = us.id
            WHERE us.user_id = $1 AND us.status = 'completed'
            GROUP BY us.id, us.plan_id, us.status, sp.name, sp.metal_type, sp.installment_amount, sp.jeweler_benefit_percentage
            ORDER BY us.id DESC
        `, [userId]);

        const payload = await liveRateService.getCurrentPayload();
        const rates = payload?.rates || [];
        const goldRate = rates.find(r => (r.metal_type || '').toLowerCase() === 'gold');
        const silverRate = rates.find(r => (r.metal_type || '').toLowerCase() === 'silver');
        const goldPerGram = goldRate ? Number(goldRate.display_rate || goldRate.sell_rate || 0) / 10 : 0;
        const silverPerGram = silverRate ? Number(silverRate.display_rate || silverRate.sell_rate || 0) / 1000 : 0;

        const result = rows.map((r) => {
            const metal = (r.metal_type || '').toLowerCase();
            const totalPaid = Number(r.total_paid || 0);
            const totalGrams = Number(r.total_grams_accumulated || 0);
            const installmentAmount = Number(r.installment_amount || 0);
            const benefitPct = Number(r.jeweler_benefit_percentage || 0);
            const jewelerBenefitAmount = (benefitPct / 100) * installmentAmount;

            let redemptionValue = 0;
            if (metal === 'diamond') {
                redemptionValue = totalPaid + jewelerBenefitAmount;
            } else {
                const ratePerGram = metal === 'silver' ? silverPerGram : goldPerGram;
                const metalValue = totalGrams > 0 && ratePerGram > 0 ? totalGrams * ratePerGram : totalPaid;
                redemptionValue = metalValue + jewelerBenefitAmount;
            }

            return {
                id: r.id,
                plan_name: r.plan_name,
                metal_type: r.metal_type,
                total_paid: totalPaid,
                total_grams_accumulated: totalGrams,
                jeweler_benefit_amount: jewelerBenefitAmount,
                redemption_value: Math.round(redemptionValue * 100) / 100,
            };
        });

        res.json(result);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ==========================================
// Fintech SIP: Cancel subscription (sets cancellation_requested, creates payout request)
// ==========================================
app.post('/api/user/sips/:id/cancel', checkAuth, async (req, res) => {
    try {
        const userId = req.user?.id;
        if (!userId) return res.status(401).json({ error: 'Not authenticated' });
        const sipId = parseInt(req.params.id, 10);
        if (isNaN(sipId)) return res.status(400).json({ error: 'Invalid SIP id' });

        const sips = await query('SELECT * FROM user_sips WHERE id = $1 AND user_id = $2', [sipId, userId]);
        if (sips.length === 0) return res.status(404).json({ error: 'SIP not found' });
        const us = sips[0];
        if (us.status !== 'active') return res.status(409).json({ error: 'SIP is not active; cannot cancel' });

        const totalPaidRows = await query(`
            SELECT COALESCE(SUM(CASE WHEN amount_paid IS NOT NULL THEN amount_paid ELSE amount END), 0) AS total
            FROM sip_transactions WHERE user_sip_id = $1
        `, [sipId]);
        const totalPaid = Number(totalPaidRows[0]?.total || 0);

        await query('UPDATE user_sips SET status = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2', ['cancellation_requested', sipId]);

        const payoutRows = await query(`
            INSERT INTO sip_payout_requests (user_sip_id, user_id, requested_amount, amount, grams, request_date, status)
            VALUES ($1, $2, $3, $4, NULL, CURRENT_TIMESTAMP, 'pending') RETURNING *
        `, [sipId, userId, totalPaid, totalPaid]);
        res.json({ success: true, sip: { id: us.id, status: 'cancellation_requested' }, payout_request: payoutRows[0] });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/sip/plans', isAdminStrict, async (req, res) => {
    try {
        const p = req.body;
        const rows = await query(`
            INSERT INTO sip_plans (name, type, min_amount, duration_months, is_active, created_at)
            VALUES ($1, $2, $3, $4, COALESCE($5, true), CURRENT_TIMESTAMP) RETURNING *
        `, [p.name, p.type, Number(p.min_amount || 0), parseInt(p.duration_months), p.is_active]);
        res.json(rows[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/sip/transactions', checkAuth, async (req, res) => {
    try {
        const { user_id } = req.query;
        let q = 'SELECT * FROM sip_transactions';
        const params = [];
        if (user_id) {
            q += ' WHERE user_id = $1';
            params.push(user_id);
        }
        q += ' ORDER BY transaction_date DESC';
        const rows = await query(q, params);
        res.json(rows);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/sip/transactions', checkAuth, async (req, res) => {
    try {
        const t = req.body;
        const lr = await query('SELECT metal_type, sell_rate, admin_margin FROM live_rates WHERE LOWER(metal_type) = $1', ['gold']);
        const rate = lr.length > 0 ? Number(lr[0].sell_rate || 0) + Number(lr[0].admin_margin || 0) : 0;
        const credited = rate > 0 ? Number(t.amount || 0) / rate : 0;
        const rows = await query(`
            INSERT INTO sip_transactions (user_id, plan_id, amount, gold_rate_at_time, gold_credited, status, transaction_date)
            VALUES ($1, $2, $3, $4, $5, COALESCE($6, 'SUCCESS'), CURRENT_TIMESTAMP) RETURNING *
        `, [t.user_id || null, t.plan_id || null, Number(t.amount || 0), rate, credited, t.status]);
        // Update wallet balances
        if (t.user_id && credited > 0) {
            await query(`
                INSERT INTO user_gold_wallet (user_id, balance_grams, updated_at)
                VALUES ($1, $2, CURRENT_TIMESTAMP)
                ON CONFLICT (user_id) DO UPDATE SET balance_grams = user_gold_wallet.balance_grams + EXCLUDED.balance_grams, updated_at = CURRENT_TIMESTAMP
            `, [t.user_id, credited]);
            await query(`UPDATE users SET wallet_gold_balance = COALESCE(wallet_gold_balance, 0) + $2 WHERE id = $1`, [t.user_id, credited]).catch(() => {});
        }
        res.json(rows[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/sip/redeemables', async (req, res) => {
    try {
        const rows = await query(`
            SELECT id, item_name, short_name, COALESCE(net_weight, weight) AS grams, purity
            FROM products
            WHERE LOWER(COALESCE(metal_type,'gold')) = 'gold'
              AND (
                LOWER(COALESCE(item_name,'')) LIKE '%coin%' OR
                LOWER(COALESCE(short_name,'')) LIKE '%coin%' OR
                LOWER(COALESCE(item_name,'')) LIKE '%biscuit%' OR
                LOWER(COALESCE(short_name,'')) LIKE '%biscuit%'
              )
              AND COALESCE(is_sold, false) = false
              AND (status IS NULL OR status = 'available')
            ORDER BY grams NULLS LAST, item_name
        `);
        res.json(rows);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/sip/redeem', checkAuth, async (req, res) => {
    try {
        const { user_id, product_id } = req.body || {};
        if (!user_id || !product_id) return res.status(400).json({ error: 'user_id and product_id required' });
        const users = await query('SELECT wallet_gold_balance FROM users WHERE id = $1', [user_id]);
        if (users.length === 0) return res.status(404).json({ error: 'user_not_found' });
        const bal = Number(users[0]?.wallet_gold_balance || 0);
        const prows = await query('SELECT id, item_name, short_name, COALESCE(net_weight, weight) AS grams FROM products WHERE id = $1', [product_id]);
        if (prows.length === 0) return res.status(404).json({ error: 'product_not_found' });
        const p = prows[0];
        const grams = Number(p.grams || 0);
        if (!grams || grams <= 0) return res.status(400).json({ error: 'invalid_product_weight' });
        if (bal + 1e-6 < grams) return res.status(409).json({ error: 'insufficient_grams' });
        await query('UPDATE users SET wallet_gold_balance = wallet_gold_balance - $2 WHERE id = $1', [user_id, grams]);
        await query(`
            INSERT INTO user_gold_wallet (user_id, balance_grams, updated_at)
            VALUES ($1, 0, CURRENT_TIMESTAMP)
            ON CONFLICT (user_id) DO UPDATE SET balance_grams = GREATEST(0, user_gold_wallet.balance_grams - $2), updated_at = CURRENT_TIMESTAMP
        `, [user_id, grams]);
        await query(`INSERT INTO gold_lot_movements (user_id, direction, grams, reference, created_at) VALUES ($1, 'DEBIT', $2, 'REDEEM', CURRENT_TIMESTAMP)`, [user_id, grams]);
        const rows = await query(`
            INSERT INTO orders (user_id, total_amount, payment_status, payment_method, razorpay_order_id, delivery_status, items_snapshot_json, created_at)
            VALUES ($1, 0, 'PAID', 'SIP', NULL, 'PENDING', $2, CURRENT_TIMESTAMP) RETURNING *
        `, [user_id, JSON.stringify([{ type: 'sip_redeem', product_id: p.id, name: p.item_name || p.short_name, grams_used: grams }])]);
        res.json({ order: rows[0] });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ==========================================
// ADMIN: SIP MANAGEMENT (Strict Admin Email Guard)
// ==========================================

// List all SIP plans (including inactive)
app.get('/api/admin/sip/plans', isAdminStrict, async (req, res) => {
    try {
        const rows = await query('SELECT * FROM sip_plans ORDER BY created_at DESC');
        res.json(rows);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Create SIP plan (supports Fintech: metal_type, installment_amount, jeweler_benefit_percentage)
app.post('/api/admin/sip/plans', requireJson, isAdminStrict, validateNumbers(['min_amount','duration_months','installment_amount','jeweler_benefit_percentage']), async (req, res) => {
    try {
        const p = req.body || {};
        if (!p.name || !p.duration_months) {
            return res.status(400).json({ error: 'name, duration_months required' });
        }
        const metalType = p.metal_type && ['gold','silver','diamond'].includes(String(p.metal_type).toLowerCase()) ? String(p.metal_type).toLowerCase() : null;
        const rows = await query(`
            INSERT INTO sip_plans (name, type, min_amount, duration_months, metal_type, installment_amount, jeweler_benefit_percentage, is_active, created_at)
            VALUES ($1, COALESCE($2,'MONTHLY'), COALESCE($3,0), $4, $5, $6, $7, COALESCE($8, true), CURRENT_TIMESTAMP) RETURNING *
        `, [p.name, p.type, Number(p.min_amount || 0), parseInt(p.duration_months), metalType, Number(p.installment_amount || 0) || null, Number(p.jeweler_benefit_percentage || 0) || null, p.is_active]);
        res.json(rows[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Update SIP plan (partial, includes Fintech columns)
app.put('/api/admin/sip/plans/:id', requireJson, isAdminStrict, validateNumbers(['min_amount','duration_months','installment_amount','jeweler_benefit_percentage']), async (req, res) => {
    try {
        const { id } = req.params;
        const p = req.body || {};
        const updates = [];
        const params = [];
        let i = 1;
        if (p.name !== undefined) { updates.push(`name = $${i++}`); params.push(p.name); }
        if (p.type !== undefined) { updates.push(`type = $${i++}`); params.push(p.type); }
        if (p.min_amount !== undefined) { updates.push(`min_amount = $${i++}`); params.push(Number(p.min_amount)); }
        if (p.duration_months !== undefined) { updates.push(`duration_months = $${i++}`); params.push(parseInt(p.duration_months)); }
        if (p.metal_type !== undefined) { updates.push(`metal_type = $${i++}`); params.push(['gold','silver','diamond'].includes(String(p.metal_type).toLowerCase()) ? String(p.metal_type).toLowerCase() : null); }
        if (p.installment_amount !== undefined) { updates.push(`installment_amount = $${i++}`); params.push(Number(p.installment_amount) || null); }
        if (p.jeweler_benefit_percentage !== undefined) { updates.push(`jeweler_benefit_percentage = $${i++}`); params.push(Number(p.jeweler_benefit_percentage) || null); }
        if (p.is_active !== undefined) { updates.push(`is_active = $${i++}`); params.push(Boolean(p.is_active)); }
        if (updates.length === 0) return res.status(400).json({ error: 'no fields to update' });
        const rows = await query(`UPDATE sip_plans SET ${updates.join(', ')}, created_at = created_at WHERE id = $${i} RETURNING *`, [...params, parseInt(id)]);
        if (rows.length === 0) return res.status(404).json({ error: 'not_found' });
        res.json(rows[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Soft delete (deactivate) SIP plan
app.delete('/api/admin/sip/plans/:id', isAdminStrict, async (req, res) => {
    try {
        const { id } = req.params;
        const rows = await query(`UPDATE sip_plans SET is_active = false WHERE id = $1 RETURNING *`, [parseInt(id)]);
        if (rows.length === 0) return res.status(404).json({ error: 'not_found' });
        res.json(rows[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ==========================================
// Promo Codes: Admin CRUD
// ==========================================
app.get('/api/admin/promos', isAdminStrict, async (req, res) => {
    try {
        const rows = await query('SELECT * FROM promo_codes ORDER BY created_at DESC');
        res.json(rows);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/admin/promos', requireJson, isAdminStrict, validateNumbers(['discount_value', 'min_order_value', 'max_uses']), async (req, res) => {
    try {
        const p = req.body || {};
        const code = (p.code || '').toString().trim().toUpperCase();
        if (!code) return res.status(400).json({ error: 'Promo code is required' });
        const discountType = ['fixed_amount', 'percentage', 'free_shipping'].includes(p.discount_type) ? p.discount_type : 'fixed_amount';
        const discountValue = Math.max(0, Number(p.discount_value) || 0);
        const minOrderValue = p.min_order_value != null && p.min_order_value !== '' ? Number(p.min_order_value) : null;
        const maxUses = p.max_uses != null && p.max_uses !== '' ? Math.max(0, parseInt(p.max_uses, 10)) : null;
        const expiresAt = p.expires_at ? new Date(p.expires_at) : null;
        const isActive = p.is_active !== false;
        const description = (p.description || '').toString().trim() || null;

        const rows = await query(`
            INSERT INTO promo_codes (code, discount_type, discount_value, min_order_value, max_uses, expires_at, is_active, description, created_at, updated_at)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP) RETURNING *
        `, [code, discountType, discountValue, minOrderValue, maxUses, expiresAt && !isNaN(expiresAt.getTime()) ? expiresAt : null, isActive, description]);
        res.json(rows[0]);
    } catch (error) {
        if (error.code === '23505') return res.status(400).json({ error: 'Promo code already exists' });
        res.status(500).json({ error: error.message });
    }
});

app.put('/api/admin/promos/:id', requireJson, isAdminStrict, validateNumbers(['discount_value', 'min_order_value', 'max_uses']), async (req, res) => {
    try {
        const { id } = req.params;
        const p = req.body || {};
        const updates = ['updated_at = CURRENT_TIMESTAMP'];
        const params = [];
        let i = 1;
        if (p.code !== undefined) {
            const code = (p.code || '').toString().trim().toUpperCase();
            if (!code) return res.status(400).json({ error: 'Promo code cannot be empty' });
            updates.push(`code = $${i++}`);
            params.push(code);
        }
        if (p.discount_type !== undefined) {
            const dt = ['fixed_amount', 'percentage', 'free_shipping'].includes(p.discount_type) ? p.discount_type : null;
            if (dt) { updates.push(`discount_type = $${i++}`); params.push(dt); }
        }
        if (p.discount_value !== undefined) { updates.push(`discount_value = $${i++}`); params.push(Math.max(0, Number(p.discount_value) || 0)); }
        if (p.min_order_value !== undefined) { params.push(p.min_order_value === null || p.min_order_value === '' ? null : Number(p.min_order_value)); updates.push(`min_order_value = $${i++}`); }
        if (p.max_uses !== undefined) { params.push(p.max_uses === null || p.max_uses === '' ? null : Math.max(0, parseInt(p.max_uses, 10))); updates.push(`max_uses = $${i++}`); }
        if (p.expires_at !== undefined) {
            const exp = p.expires_at ? new Date(p.expires_at) : null;
            updates.push(`expires_at = $${i++}`);
            params.push(exp && !isNaN(exp.getTime()) ? exp : null);
        }
        if (p.is_active !== undefined) { updates.push(`is_active = $${i++}`); params.push(Boolean(p.is_active)); }
        if (p.description !== undefined) { updates.push(`description = $${i++}`); params.push((p.description || '').toString().trim() || null); }
        if (updates.length <= 1) return res.status(400).json({ error: 'No fields to update' });
        const rows = await query(`UPDATE promo_codes SET ${updates.join(', ')} WHERE id = $${i} RETURNING *`, [...params, parseInt(id)]);
        if (rows.length === 0) return res.status(404).json({ error: 'not_found' });
        res.json(rows[0]);
    } catch (error) {
        if (error.code === '23505') return res.status(400).json({ error: 'Promo code already exists' });
        res.status(500).json({ error: error.message });
    }
});

app.delete('/api/admin/promos/:id', isAdminStrict, async (req, res) => {
    try {
        const { id } = req.params;
        const rows = await query('DELETE FROM promo_codes WHERE id = $1 RETURNING *', [parseInt(id)]);
        if (rows.length === 0) return res.status(404).json({ error: 'not_found' });
        res.json({ deleted: true, id: rows[0].id });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// List products with redeemable flags
app.get('/api/admin/redeemables', isAdminStrict, async (req, res) => {
    try {
        const { search } = req.query || {};
        let q = `
            SELECT id, item_name, short_name, COALESCE(net_weight, weight) AS grams,
                   purity, is_redeemable, redeem_grams, status
            FROM products
            WHERE (is_deleted IS NULL OR is_deleted = false)
              AND (status IS NULL OR status != 'deleted')
              AND LOWER(COALESCE(metal_type,'gold')) = 'gold'
        `;
        const params = [];
        if (search) {
            q += ` AND (item_name ILIKE $1 OR short_name ILIKE $1)`;
            params.push(`%${search}%`);
        }
        q += ` ORDER BY is_redeemable DESC, redeem_grams NULLS LAST, item_name`;
        const rows = await query(q, params);
        res.json(rows);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Update redeemable flags for a product
app.put('/api/admin/products/:id/redeem', requireJson, isAdminStrict, validateNumbers(['redeem_grams']), async (req, res) => {
    try {
        const { id } = req.params;
        const { is_redeemable, redeem_grams } = req.body || {};
        const updates = ['updated_at = CURRENT_TIMESTAMP'];
        const params = [];
        let i = 1;
        if (is_redeemable !== undefined) {
            updates.push(`is_redeemable = $${i++}`);
            params.push(Boolean(is_redeemable));
        }
        if (redeem_grams !== undefined) {
            const g = redeem_grams === null || redeem_grams === '' ? null : Number(redeem_grams);
            updates.push(`redeem_grams = $${i++}`);
            params.push(g);
        }
        if (updates.length === 1) return res.status(400).json({ error: 'no fields to update' });
        const rows = await query(`UPDATE products SET ${updates.join(', ')} WHERE id = $${i} RETURNING *`, [...params, parseInt(id)]);
        if (rows.length === 0) return res.status(404).json({ error: 'not_found' });
        res.json(rows[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Viewer: SIP subscriptions and wallet balances
app.get('/api/admin/sip/subscriptions', isAdminStrict, async (req, res) => {
    try {
        const rows = await query(`
            SELECT s.id, s.user_id, s.amount, s.frequency, s.status, s.created_at,
                   u.email, u.name,
                   COALESCE(w.balance_grams, 0) AS wallet_balance
            FROM sip_subscriptions s
            LEFT JOIN users u ON u.id = s.user_id
            LEFT JOIN user_gold_wallet w ON w.user_id = s.user_id
            ORDER BY s.created_at DESC
        `);
        res.json(rows);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});
// ==========================================
// STYLES MASTER API (Enterprise Feature)
// ==========================================

app.get('/api/styles', checkAuth, async (req, res) => {
    try {
        const { search, category, active_only } = req.query;
        let queryText = 'SELECT * FROM styles WHERE 1=1';
        const params = [];
        let idx = 1;
        
        if (search) {
            queryText += ` AND (style_code ILIKE $${idx} OR item_name ILIKE $${idx++})`;
            params.push(`%${search}%`);
        }
        if (category) {
            queryText += ` AND category = $${idx++}`;
            params.push(category);
        }
        if (active_only === 'true') {
            queryText += ' AND is_active = true';
        }
        queryText += ' ORDER BY style_code';
        
        const result = await query(queryText, params);
        res.json(result);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/styles/:code', checkAuth, async (req, res) => {
    try {
        const { code } = req.params;
        const result = await query('SELECT * FROM styles WHERE style_code = $1', [code.toUpperCase()]);
        if (result.length === 0) {
            return res.status(404).json({ error: 'Style not found' });
        }
        res.json(result[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/styles', isAdminStrict, async (req, res) => {
    try {
        const { style_code, item_name, category, metal_type, default_purity, default_mc_type, default_mc_value, hsn_code, description } = req.body;
        
        if (!style_code || !item_name) {
            return res.status(400).json({ error: 'style_code and item_name are required' });
        }
        
        const result = await query(`
            INSERT INTO styles (style_code, item_name, category, metal_type, default_purity, default_mc_type, default_mc_value, hsn_code, description)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *
        `, [
            style_code.toUpperCase().trim(),
            item_name,
            category || '',
            metal_type || 'gold',
            parseFloat(default_purity) || 91.6,
            default_mc_type || 'PER_GRAM',
            parseFloat(default_mc_value) || 0,
            hsn_code || '7113',
            description || ''
        ]);
        
        broadcast('style-created', result[0]);
        res.json(result[0]);
    } catch (error) {
        if (error.message.includes('unique') || error.message.includes('duplicate')) {
            return res.status(409).json({ error: 'Style code already exists' });
        }
        res.status(500).json({ error: error.message });
    }
});

app.put('/api/styles/:id', isAdminStrict, async (req, res) => {
    try {
        const { id } = req.params;
        const { item_name, category, metal_type, default_purity, default_mc_type, default_mc_value, hsn_code, description, is_active } = req.body;
        
        const result = await query(`
            UPDATE styles SET
                item_name = COALESCE($1, item_name),
                category = COALESCE($2, category),
                metal_type = COALESCE($3, metal_type),
                default_purity = COALESCE($4, default_purity),
                default_mc_type = COALESCE($5, default_mc_type),
                default_mc_value = COALESCE($6, default_mc_value),
                hsn_code = COALESCE($7, hsn_code),
                description = COALESCE($8, description),
                is_active = COALESCE($9, is_active),
                updated_at = CURRENT_TIMESTAMP
            WHERE id = $10 RETURNING *
        `, [item_name, category, metal_type, default_purity, default_mc_type, default_mc_value, hsn_code, description, is_active, id]);
        
        if (result.length === 0) {
            return res.status(404).json({ error: 'Style not found' });
        }
        broadcast('style-updated', result[0]);
        res.json(result[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.delete('/api/styles/:id', isAdminStrict, async (req, res) => {
    try {
        const { id } = req.params;
        await query('UPDATE styles SET is_active = false, updated_at = CURRENT_TIMESTAMP WHERE id = $1', [id]);
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Get style categories
app.get('/api/styles/meta/categories', checkAuth, async (req, res) => {
    try {
        const result = await query('SELECT DISTINCT category FROM styles WHERE category IS NOT NULL AND category != \'\' ORDER BY category');
        res.json(result.map(r => r.category));
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ==========================================
// VENDORS MASTER API
// ==========================================

app.get('/api/vendors', checkAuth, async (req, res) => {
    try {
        const { search, active_only } = req.query;
        let queryText = 'SELECT * FROM vendors WHERE 1=1';
        const params = [];
        let idx = 1;
        
        if (search) {
            queryText += ` AND (vendor_code ILIKE $${idx} OR name ILIKE $${idx++})`;
            params.push(`%${search}%`);
        }
        if (active_only === 'true') {
            queryText += ' AND is_active = true';
        }
        queryText += ' ORDER BY name';
        
        const result = await query(queryText, params);
        res.json(result);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/vendors', isAdminStrict, async (req, res) => {
    try {
        const { vendor_code, name, contact_person, mobile, email, address, city, state, pincode, gstin } = req.body;
        
        if (!vendor_code || !name) {
            return res.status(400).json({ error: 'vendor_code and name are required' });
        }
        
        const result = await query(`
            INSERT INTO vendors (vendor_code, name, contact_person, mobile, email, address, city, state, pincode, gstin)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *
        `, [vendor_code.toUpperCase(), name, contact_person, mobile, email, address, city, state, pincode, gstin]);
        
        res.json(result[0]);
    } catch (error) {
        if (error.message.includes('unique')) {
            return res.status(409).json({ error: 'Vendor code already exists' });
        }
        res.status(500).json({ error: error.message });
    }
});

// ==========================================
// PURCHASE VOUCHER API (Stock-In)
// ==========================================

app.get('/api/purchase-vouchers', checkAuth, async (req, res) => {
    try {
        const { status, vendor_code, from_date, to_date } = req.query;
        let queryText = 'SELECT * FROM purchase_vouchers WHERE 1=1';
        const params = [];
        let idx = 1;
        
        if (status) {
            queryText += ` AND status = $${idx++}`;
            params.push(status);
        }
        if (vendor_code) {
            queryText += ` AND vendor_code = $${idx++}`;
            params.push(vendor_code);
        }
        if (from_date) {
            queryText += ` AND DATE(date) >= $${idx++}`;
            params.push(from_date);
        }
        if (to_date) {
            queryText += ` AND DATE(date) <= $${idx++}`;
            params.push(to_date);
        }
        queryText += ' ORDER BY date DESC';
        
        const result = await query(queryText, params);
        res.json(result);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Validate PV rows before saving
app.post('/api/purchase-vouchers/validate', checkAuth, async (req, res) => {
    try {
        const { rows } = req.body;
        if (!Array.isArray(rows)) {
            return res.status(400).json({ error: 'rows array required' });
        }
        
        // Get current rates
        const ratesResult = await query('SELECT * FROM rates ORDER BY updated_at DESC LIMIT 1');
        const rates = ratesResult[0] || { gold: 7500, silver: 156 };
        
        // Get existing styles
        const stylesResult = await query('SELECT style_code FROM styles WHERE is_active = true');
        const validStyles = new Set(stylesResult.map(s => s.style_code.toUpperCase()));
        
        // Get existing tags
        const tagsResult = await query('SELECT tag_no FROM products WHERE tag_no IS NOT NULL');
        const existingTags = new Set(tagsResult.map(t => t.tag_no?.toUpperCase()));
        
        const batchTags = new Set();
        
        const validatedRows = rows.map((row, index) => {
            const errors = [];
            let status = 'VALID';
            
            const styleCode = (row.style_code || '').toUpperCase().trim();
            const tagNo = (row.tag_no || '').toUpperCase().trim();
            const grossWt = parseFloat(row.gross_wt) || 0;
            const netWt = parseFloat(row.net_wt) || grossWt;
            const purity = parseFloat(row.purity) || 91.6;
            const mcValue = parseFloat(row.mc_value) || 0;
            const cost = parseFloat(row.cost) || 0;
            const metalType = (row.metal_type || 'gold').toLowerCase();
            
            // Style validation
            if (styleCode && !validStyles.has(styleCode)) {
                errors.push(`Style '${styleCode}' not found`);
                status = 'STYLE_NOT_FOUND';
            }
            
            // Tag duplicate check
            if (tagNo) {
                if (existingTags.has(tagNo)) {
                    errors.push(`Tag '${tagNo}' already exists`);
                    status = 'DUPLICATE_TAG';
                } else if (batchTags.has(tagNo)) {
                    errors.push(`Tag '${tagNo}' duplicated in batch`);
                    status = 'DUPLICATE_TAG';
                }
                batchTags.add(tagNo);
            }
            
            // Weight validation
            if (grossWt <= 0) {
                errors.push('Gross weight must be > 0');
                if (status === 'VALID') status = 'INVALID_DATA';
            }
            if (netWt > grossWt) {
                errors.push('Net weight cannot exceed gross weight');
                if (status === 'VALID') status = 'INVALID_DATA';
            }
            
            // Cost mismatch check
            if (cost > 0 && grossWt > 0) {
                const expectedCost = calculatePurchaseCost(
                    { metal_type: metalType, net_wt: netWt, purity, mc_type: row.mc_type, mc_value: mcValue },
                    rates
                );
                
                if (cost < expectedCost * 0.8 || cost > expectedCost * 1.3) {
                    errors.push(`Cost mismatch (Expected ~₹${Math.round(expectedCost)})`);
                    if (status === 'VALID') status = 'COST_MISMATCH';
                }
            }
            
            return {
                row_index: index,
                status,
                errors,
                style_found: validStyles.has(styleCode),
                data: { ...row, style_code: styleCode, tag_no: tagNo, gross_wt: grossWt, net_wt: netWt, purity, mc_value: mcValue, cost }
            };
        });
        
        res.json({
            valid: validatedRows.filter(r => r.status === 'VALID').length,
            invalid: validatedRows.filter(r => r.status !== 'VALID').length,
            rows: validatedRows,
            rates
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Save Purchase Voucher with items
app.post('/api/purchase-vouchers', checkAuth, async (req, res) => {
    try {
        const { pv_no, supplier_name, vendor_code, vendor_bill_no, vendor_bill_date, items, total } = req.body;
        
        if (!pv_no || !items || items.length === 0) {
            return res.status(400).json({ error: 'PV number and items required' });
        }
        
        const dbPool = getPool();
        const client = await dbPool.connect();
        
        try {
            await client.query('BEGIN');
            
            // Calculate totals
            const totalGrossWt = items.reduce((sum, i) => sum + (parseFloat(i.gross_wt) || 0), 0);
            const totalNetWt = items.reduce((sum, i) => sum + (parseFloat(i.net_wt) || 0), 0);
            const totalPcs = items.length;
            
            // Insert PV
            const pvResult = await client.query(`
                INSERT INTO purchase_vouchers (pv_no, supplier_name, vendor_code, vendor_bill_no, vendor_bill_date, items, total, total_gross_wt, total_net_wt, total_pcs, status)
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'completed') RETURNING *
            `, [pv_no, supplier_name, vendor_code, vendor_bill_no, vendor_bill_date, JSON.stringify(items), total || 0, totalGrossWt, totalNetWt, totalPcs]);
            
            const pvId = pvResult.rows[0].id;
            
            // Insert products
            for (const item of items) {
                const tagNo = item.tag_no || `${pv_no}-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`.toUpperCase();
                const barcode = item.barcode || tagNo;
                
                await client.query(`
                    INSERT INTO products (barcode, tag_no, style_code, short_name, item_name, metal_type, gross_wt, net_wt, weight, purity, rate, mc_rate, mc_type, purchase_cost, vendor_code, pv_id, bin_location)
                    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
                `, [
                    barcode, tagNo, item.style_code, item.item_name || item.style_code, item.item_name || item.style_code,
                    item.metal_type || 'gold', item.gross_wt, item.net_wt || item.gross_wt, item.net_wt || item.gross_wt,
                    item.purity || 91.6, item.rate || 0, item.mc_value || 0, item.mc_type || 'PER_GRAM',
                    item.cost || 0, vendor_code, pvId, item.bin_location || ''
                ]);
            }
            
            await client.query('COMMIT');
            
            broadcast('pv-created', pvResult.rows[0]);
            res.json({ success: true, pv: pvResult.rows[0], products_created: items.length });
            
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ==========================================
// TAG SPLIT / MERGE OPERATIONS
// ==========================================

// Split a tag into multiple
app.post('/api/tags/split', checkAuth, hasPermission('tagsplit'), async (req, res) => {
    try {
        const { source_tag, split_into, weights, notes } = req.body;
        
        if (!source_tag || !split_into || split_into < 2) {
            return res.status(400).json({ error: 'source_tag and split_into (min 2) required' });
        }
        
        // Get source product
        const sourceResult = await query('SELECT * FROM products WHERE tag_no = $1 AND tag_status = $2', [source_tag.toUpperCase(), 'active']);
        if (sourceResult.length === 0) {
            return res.status(404).json({ error: 'Source tag not found or not active' });
        }
        
        const source = sourceResult[0];
        const sourceWt = parseFloat(source.net_wt || source.weight);
        
        // Validate weights sum
        let splitWeights = weights;
        if (!Array.isArray(weights) || weights.length !== split_into) {
            // Auto-split equally
            const equalWt = Math.round((sourceWt / split_into) * 1000) / 1000;
            splitWeights = Array(split_into).fill(equalWt);
            splitWeights[split_into - 1] = Math.round((sourceWt - (equalWt * (split_into - 1))) * 1000) / 1000;
        }
        
        const totalSplitWt = splitWeights.reduce((a, b) => a + b, 0);
        if (Math.abs(totalSplitWt - sourceWt) > 0.001) {
            return res.status(400).json({ error: `Split weights (${totalSplitWt}g) must equal source weight (${sourceWt}g)` });
        }
        
        const dbPool = getPool();
        const client = await dbPool.connect();
        
        try {
            await client.query('BEGIN');
            
            const newTags = [];
            
            for (let i = 0; i < split_into; i++) {
                const newTag = `${source_tag}-${String.fromCharCode(65 + i)}`;
                const newWt = splitWeights[i];
                
                await client.query(`
                    INSERT INTO products (barcode, tag_no, style_code, short_name, item_name, metal_type, gross_wt, net_wt, weight, purity, rate, mc_rate, mc_type, floor, split_from_tag, tag_status)
                    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, 'active')
                `, [
                    newTag, newTag, source.style_code, source.short_name, source.item_name, source.metal_type,
                    newWt, newWt, newWt, source.purity, source.rate, source.mc_rate, source.mc_type, source.floor, source_tag
                ]);
                
                newTags.push(newTag);
            }
            
            // Deactivate source tag
            await client.query('UPDATE products SET tag_status = $1, updated_at = CURRENT_TIMESTAMP WHERE tag_no = $2', ['split', source_tag.toUpperCase()]);
            
            // Log operation
            await client.query(`
                INSERT INTO tag_operations (operation_type, source_tags, result_tags, source_total_wt, result_total_wt, notes, performed_by)
                VALUES ('SPLIT', $1, $2, $3, $4, $5, $6)
            `, [[source_tag], newTags, sourceWt, totalSplitWt, notes || '', req.user?.email || 'system']);
            
            await client.query('COMMIT');
            
            res.json({ success: true, source_tag, new_tags: newTags, weights: splitWeights });
            
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Merge multiple tags into one
app.post('/api/tags/merge', checkAuth, hasPermission('tagsplit'), async (req, res) => {
    try {
        const { source_tags, new_tag_prefix, notes } = req.body;
        
        if (!Array.isArray(source_tags) || source_tags.length < 2) {
            return res.status(400).json({ error: 'At least 2 source_tags required' });
        }
        
        // Get source products
        const placeholders = source_tags.map((_, i) => `$${i + 1}`).join(',');
        const sourceResult = await query(`SELECT * FROM products WHERE tag_no IN (${placeholders}) AND tag_status = 'active'`, source_tags.map(t => t.toUpperCase()));
        
        if (sourceResult.length !== source_tags.length) {
            return res.status(400).json({ error: 'Some tags not found or not active' });
        }
        
        // Validate same metal type
        const metalTypes = [...new Set(sourceResult.map(p => p.metal_type))];
        if (metalTypes.length > 1) {
            return res.status(400).json({ error: 'Cannot merge different metal types' });
        }
        
        const totalWt = sourceResult.reduce((sum, p) => sum + parseFloat(p.net_wt || p.weight || 0), 0);
        const avgPurity = sourceResult.reduce((sum, p) => sum + parseFloat(p.purity || 0), 0) / sourceResult.length;
        const first = sourceResult[0];
        
        const dbPool = getPool();
        const client = await dbPool.connect();
        
        try {
            await client.query('BEGIN');
            
            const newTag = new_tag_prefix ? `${new_tag_prefix}-MERGED-${Date.now()}` : `MERGED-${Date.now()}`;
            
            // Create merged product
            await client.query(`
                INSERT INTO products (barcode, tag_no, style_code, short_name, item_name, metal_type, gross_wt, net_wt, weight, purity, rate, mc_rate, mc_type, floor, tag_status)
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, 'active')
            `, [
                newTag, newTag, first.style_code, `Merged (${source_tags.length} items)`, `Merged Stock`,
                first.metal_type, totalWt, totalWt, totalWt, avgPurity, first.rate, first.mc_rate, first.mc_type, first.floor
            ]);
            
            // Deactivate source tags
            await client.query(`UPDATE products SET tag_status = 'merged', merged_into_tag = $1, updated_at = CURRENT_TIMESTAMP WHERE tag_no IN (${placeholders})`, [newTag, ...source_tags.map(t => t.toUpperCase())]);
            
            // Log operation
            await client.query(`
                INSERT INTO tag_operations (operation_type, source_tags, result_tags, source_total_wt, result_total_wt, notes, performed_by)
                VALUES ('MERGE', $1, $2, $3, $4, $5, $6)
            `, [source_tags, [newTag], totalWt, totalWt, notes || '', req.user?.email || 'system']);
            
            await client.query('COMMIT');
            
            res.json({ success: true, source_tags, new_tag: newTag, total_weight: totalWt });
            
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Get tag operations history
app.get('/api/tags/operations', checkAuth, hasPermission('tagsplit'), async (req, res) => {
    try {
        const { limit = 50, type } = req.query;
        let queryText = 'SELECT * FROM tag_operations WHERE 1=1';
        const params = [];
        
        if (type) {
            queryText += ' AND operation_type = $1';
            params.push(type.toUpperCase());
        }
        queryText += ` ORDER BY created_at DESC LIMIT $${params.length + 1}`;
        params.push(parseInt(limit));
        
        const result = await query(queryText, params);
        res.json(result);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ==========================================
// ENTERPRISE REPORTS API
// ==========================================

// ROL Analysis Report
app.get('/api/reports/rol-analysis', checkAuth, hasPermission('reports'), async (req, res) => {
    try {
        const { category, show_all } = req.query;
        
        let queryText = `
            SELECT p.*, s.category, s.item_name as style_name,
                   COALESCE(p.rol_limit, 0) as rol_limit,
                   1 as current_stock,
                   CASE WHEN COALESCE(p.rol_limit, 0) > 1 THEN COALESCE(p.rol_limit, 0) - 1 ELSE 0 END as shortage
            FROM products p
            LEFT JOIN styles s ON p.style_code = s.style_code
            WHERE p.tag_status = 'active' 
              AND p.is_sold = false
              AND COALESCE(p.is_deleted, false) = false
        `;
        const params = [];
        
        if (!show_all) {
            queryText += ' AND COALESCE(p.rol_limit, 0) > 1';
        }
        if (category) {
            queryText += ` AND s.category = $${params.length + 1}`;
            params.push(category);
        }
        
        queryText += ' ORDER BY shortage DESC, s.category, p.style_code';
        
        const result = await query(queryText, params);
        
        // Handle empty result
        if (!result || result.length === 0) {
            return res.json({
                summary: {
                    total_styles: 0,
                    total_shortage: 0
                },
                data: []
            });
        }
        
        // Group by style_code for aggregation
        const grouped = {};
        result.forEach(row => {
            const key = row.style_code || 'UNKNOWN';
            if (!grouped[key]) {
                grouped[key] = {
                    style_code: key,
                    style_name: row.style_name || row.short_name,
                    category: row.category || '',
                    current_stock: 0,
                    rol_limit: row.rol_limit,
                    shortage: 0,
                    items: []
                };
            }
            grouped[key].current_stock += 1;
            grouped[key].items.push(row);
        });
        
        // Calculate shortage
        const analysis = Object.values(grouped).map(g => ({
            ...g,
            shortage: Math.max(0, g.rol_limit - g.current_stock)
        })).filter(g => show_all || g.shortage > 0);
        
        res.json({
            summary: {
                total_styles: analysis.length,
                total_shortage: analysis.reduce((sum, a) => sum + a.shortage, 0)
            },
            data: analysis
        });
    } catch (error) {
        console.error('ROL Analysis Report Error:', error);
        // Return empty result instead of 500 error
        res.json({
            summary: {
                total_styles: 0,
                total_shortage: 0
            },
            data: []
        });
    }
});

// GST Tax Report
app.get('/api/reports/gst', checkAuth, hasPermission('reports'), async (req, res) => {
    try {
        const { from_date, to_date, gst_rate } = req.query;
        
        let queryText = `
            SELECT 
                bill_no, 
                DATE(date) as bill_date,
                customer_name,
                COALESCE(taxable_value, total) as taxable_value,
                COALESCE(cgst, ROUND(COALESCE(taxable_value, total) * 0.015, 2)) as cgst_amount,
                COALESCE(sgst, ROUND(COALESCE(taxable_value, total) * 0.015, 2)) as sgst_amount,
                COALESCE(gst, ROUND(COALESCE(taxable_value, total) * 0.03, 2)) as total_tax,
                net_total as total_amount,
                gst_rate
            FROM bills 
            WHERE COALESCE(is_deleted, false) = false
        `;
        const params = [];
        let idx = 1;
        
        if (from_date) {
            queryText += ` AND DATE(date) >= $${idx++}`;
            params.push(from_date);
        }
        if (to_date) {
            queryText += ` AND DATE(date) <= $${idx++}`;
            params.push(to_date);
        }
        if (gst_rate) {
            queryText += ` AND gst_rate = $${idx++}`;
            params.push(gst_rate);
        }
        
        queryText += ' ORDER BY date DESC';
        
        const result = await query(queryText, params);
        
        // Handle empty result
        if (!result || result.length === 0) {
            return res.json({
                bills: [],
                totals: {
                    taxable_value: 0,
                    cgst_amount: 0,
                    sgst_amount: 0,
                    total_tax: 0,
                    total_amount: 0
                },
                count: 0
            });
        }
        
        // Calculate totals
        const totals = {
            taxable_value: 0,
            cgst_amount: 0,
            sgst_amount: 0,
            total_tax: 0,
            total_amount: 0
        };
        
        result.forEach(row => {
            totals.taxable_value += parseFloat(row.taxable_value) || 0;
            totals.cgst_amount += parseFloat(row.cgst_amount) || 0;
            totals.sgst_amount += parseFloat(row.sgst_amount) || 0;
            totals.total_tax += parseFloat(row.total_tax) || 0;
            totals.total_amount += parseFloat(row.total_amount) || 0;
        });
        
        res.json({
            bills: result,
            totals: {
                taxable_value: Math.round(totals.taxable_value * 100) / 100,
                cgst_amount: Math.round(totals.cgst_amount * 100) / 100,
                sgst_amount: Math.round(totals.sgst_amount * 100) / 100,
                total_tax: Math.round(totals.total_tax * 100) / 100,
                total_amount: Math.round(totals.total_amount * 100) / 100
            },
            count: result.length
        });
    } catch (error) {
        console.error('GST Report Error:', error);
        // Return empty result instead of 500 error
        res.json({
            bills: [],
            totals: {
                taxable_value: 0,
                cgst_amount: 0,
                sgst_amount: 0,
                total_tax: 0,
                total_amount: 0
            },
            count: 0
        });
    }
});

// Stock Summary Report
app.get('/api/reports/stock-summary', checkAuth, hasPermission('reports'), async (req, res) => {
    try {
        const { category, metal_type } = req.query;
        
        let queryText = `
            SELECT 
                COALESCE(s.category, 'Uncategorized') as category,
                p.metal_type,
                COUNT(*) as total_items,
                SUM(COALESCE(p.net_wt, p.weight, 0)) as total_weight,
                SUM(COALESCE(p.purchase_cost, 0)) as total_cost,
                AVG(COALESCE(p.purity, 91.6)) as avg_purity
            FROM products p
            LEFT JOIN styles s ON p.style_code = s.style_code
            WHERE p.tag_status = 'active' 
              AND p.is_sold = false
              AND COALESCE(p.is_deleted, false) = false
        `;
        const params = [];
        let idx = 1;
        
        if (category) {
            queryText += ` AND s.category = $${idx++}`;
            params.push(category);
        }
        if (metal_type) {
            queryText += ` AND p.metal_type = $${idx++}`;
            params.push(metal_type);
        }
        
        queryText += ' GROUP BY COALESCE(s.category, \'Uncategorized\'), p.metal_type ORDER BY category, metal_type';
        
        const result = await query(queryText, params);
        
        // Handle empty result
        if (!result || result.length === 0) {
            return res.json([]);
        }
        
        res.json(result);
    } catch (error) {
        console.error('Stock Summary Report Error:', error);
        // Return empty result instead of 500 error
        res.json([]);
    }
});

// ==========================================
// LABEL PRINTING API
// ==========================================

const labelPrinter = require('./scripts/label-printer');

app.post('/api/print/label', async (req, res) => {
    try {
        const { itemData, printerConfig } = req.body;
        
        if (!itemData) {
            return res.status(400).json({ error: 'itemData is required' });
        }
        
        if (!printerConfig) {
            return res.status(400).json({ error: 'printerConfig is required' });
        }
        
        if (!printerConfig.type || !printerConfig.address) {
            return res.status(400).json({ error: 'printerConfig must have type and address' });
        }
        
        const success = await labelPrinter.printLabel(itemData, printerConfig);
        
        if (success) {
            res.json({ 
                success: true, 
                message: 'Label printed successfully',
                tspl: labelPrinter.generateTSPLLabel(itemData)
            });
        } else {
            res.status(500).json({ error: 'Failed to print label' });
        }
    } catch (error) {
        console.error('Label printing error:', error);
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/print/label/tspl', async (req, res) => {
    try {
        const { itemData } = req.body;
        
        if (!itemData) {
            return res.status(400).json({ error: 'itemData is required' });
        }
        
        const tspl = labelPrinter.generateTSPLLabel(itemData);
        res.json({ tspl, itemData });
    } catch (error) {
        console.error('TSPL generation error:', error);
        res.status(500).json({ error: error.message });
    }
});

// ==========================================
// BACKWARD COMPATIBLE ROUTES (for existing frontend)
// These routes accept :tenant param but ignore it
// ==========================================

// Redirect old tenant routes to new routes
const oldRoutes = [
    'products', 'customers', 'quotations', 'bills', 'rates',
    'ledger/transactions', 'purchase-vouchers', 'rol', 'sales-returns',
    'users', 'tally/config', 'tally/test', 'tally/sync-logs'
];

oldRoutes.forEach(route => {
    // GET with tenant prefix
    app.get(`/api/:tenant/${route}`, (req, res, next) => {
        req.url = `/api/${route}`;
        next('route');
    });
    
    // POST with tenant prefix
    app.post(`/api/:tenant/${route}`, (req, res, next) => {
        req.url = `/api/${route}`;
        next('route');
    });
});

// Also handle individual resource routes
app.get('/api/:tenant/products/:id', (req, res) => res.redirect(`/api/products/${req.params.id}`));
app.put('/api/:tenant/products/:id', checkAuth, async (req, res) => {
    req.params.tenant = undefined;
    // Forward to main route handler
    const { id } = req.params;
    const product = req.body;
    try {
        const queryText = `UPDATE products SET
            barcode = $1, sku = $2, style_code = $3, short_name = $4, item_name = $5,
            metal_type = $6, size = $7, weight = $8, purity = $9, rate = $10,
            mc_rate = $11, mc_type = $12, pcs = $13, box_charges = $14, stone_charges = $15,
            floor = $16, avg_wt = $17, updated_at = CURRENT_TIMESTAMP
        WHERE id = $18 RETURNING *`;
        const params = [
            product.barcode, product.sku, product.styleCode, product.shortName, product.itemName,
            product.metalType, product.size, product.weight, product.purity, product.rate,
            product.mcRate, product.mcType, product.pcs || 1, product.boxCharges || 0,
            product.stoneCharges || 0, product.floor, product.avgWt || product.weight, id
        ];
        const result = await query(queryText, params);
        broadcast('product-updated', result[0]);
        res.json(result[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});
app.delete('/api/:tenant/products/:id', checkAuth, async (req, res) => {
    try {
        const { id } = req.params;
        await query('DELETE FROM products WHERE id = $1', [id]);
        broadcast('product-deleted', { id: parseInt(id) });
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/:tenant/bills/by-number/:billNo', checkAuth, async (req, res) => {
    try {
        const { billNo } = req.params;
        const result = await query('SELECT * FROM bills WHERE bill_no = $1', [billNo]);
        if (result.length === 0) {
            return res.status(404).json({ error: 'Bill not found' });
        }
        res.json(result[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ==========================================
// SOCKET.IO FOR REAL-TIME SYNC
// ==========================================

const connectedClients = new Set();

io.on('connection', (socket) => {
    console.log('✅ Client connected:', socket.id);
    connectedClients.add(socket.id);
    
    socket.on('join-tenant', (tenantCode) => {
        // In single-tenant mode, all clients join the same room
        socket.join('main');
        console.log(`📱 Client ${socket.id} joined main room`);
    });
    
    socket.on('disconnect', () => {
        console.log('❌ Client disconnected:', socket.id);
        connectedClients.delete(socket.id);
    });
    
    socket.on('barcode-print-request', (data) => {
        const { barcode, product } = data;
        socket.to('main').emit('barcode-printed', { barcode, product });
        console.log(`📡 Barcode print sync: ${barcode}`);
    });
});

function broadcast(event, data) {
    io.to('main').emit(event, data);
    console.log(`📡 Broadcasted ${event}`);
}

global.broadcast = broadcast;

liveRateService.start(io);

// 5-minute poller: keep live rates cache fresh
setInterval(() => {
    liveRateService.fetchLiveRates().catch(error => console.error('Rate poller error:', error.message));
}, 5 * 60 * 1000);

// ==========================================
// DEVELOPER API - Key Management (Admin Only)
// ==========================================

// Helper: ensure the api_key column exists in app_settings, auto-migrating if missing.
async function ensureApiKeyColumn() {
    await query('ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS api_key VARCHAR(255)');
    console.log('✅ ensureApiKeyColumn: api_key column verified/created in app_settings');
}

// Returns true when the error indicates the api_key column is missing.
function isColumnMissingError(error) {
    return (
        error.code === '42703' ||              // PostgreSQL: undefined_column
        error.code === '42P01' ||              // PostgreSQL: undefined_table
        (typeof error.message === 'string' && error.message.includes('does not exist'))
    );
}

/** Admin: SMS / OTP provider settings (Fast2SMS, MSG91, Twilio). Env vars remain fallback. */
app.get('/api/admin/sms-settings', isAdminStrict, async (req, res) => {
    try {
        const config = await getSmsConfig(query);
        res.json(publicSmsSettings(config));
    } catch (error) {
        console.error('admin sms-settings GET:', error.message);
        res.status(500).json({ error: error.message || 'Failed to load SMS settings' });
    }
});

app.patch('/api/admin/sms-settings', isAdminStrict, requireJson, async (req, res) => {
    try {
        const config = await upsertSmsSettings(query, req.body || {});
        res.json({ success: true, settings: publicSmsSettings(config) });
    } catch (error) {
        console.error('admin sms-settings PATCH:', error.message);
        res.status(500).json({ error: error.message || 'Failed to save SMS settings' });
    }
});

app.post('/api/admin/sms-settings/test-otp', isAdminStrict, requireJson, async (req, res) => {
    try {
        const mobile_number = String(req.body.mobile_number || '').replace(/\D/g, '').slice(-10);
        if (mobile_number.length !== 10) {
            return res.status(400).json({ error: 'Valid 10-digit mobile number required' });
        }
        const saved = await getSmsConfig(query);
        const config = mergeO3SmsConfigFromBody(saved, req.body);
        if (!String(config.o3sms_api_key || '').trim()) {
            return res.status(400).json({
                error: 'Co3SMS API key required. Paste your key and save, or include it in the test request.',
            });
        }
        const result = await sendSmsTestOtp(mobile_number, config);
        res.json({
            success: true,
            message: `Test OTP sent to +91 ${mobile_number}`,
            mobile: `+91${mobile_number}`,
            provider: result.provider || 'o3sms',
            messageId: result.messageId || null,
            gatewayResponse: result.gatewayResponse || null,
            filledMessage: result.filledMessage || null,
            dltTemplate: result.dltTemplate || null,
            dltVariables: result.dltVariables || null,
            smsBodySent: result.smsBodySent || null,
            attempt: result.attempt || null,
            hint: 'Check your phone within 1–2 minutes.',
            cccHint: CO3_CCC_DELIVERY_HINT,
        });
    } catch (error) {
        console.error('admin sms-settings test-otp:', error.message || error);
        res.status(502).json({
            error: error.message || 'Failed to send test OTP',
            gatewayResponse: error.gatewayResponse || null,
            filledMessage: error.filledMessage || null,
            dltTemplate: error.dltTemplate || null,
            cccHint: CO3_CCC_DELIVERY_HINT,
        });
    }
});

// GET /api/admin/developer/key - return the current API key (masked except last 6 chars)
app.get('/api/admin/developer/key', isAdminStrict, async (req, res) => {
    const fetchKey = async () =>
        query("SELECT api_key FROM app_settings WHERE key = 'developer_api_key'");

    let rows;
    try {
        rows = await fetchKey();
    } catch (error) {
        if (isColumnMissingError(error)) {
            console.warn('⚠️  api_key column missing — running auto-migration and retrying...');
            try {
                await ensureApiKeyColumn();
                rows = await fetchKey();
            } catch (retryError) {
                console.error('❌ /api/admin/developer/key retry failed:', retryError.message);
                return res.status(500).json({ error: 'Failed to retrieve API key after migration', details: retryError.message });
            }
        } else if (error.code === 'ECONNREFUSED' || error.code === 'ETIMEDOUT') {
            console.error('❌ /api/admin/developer/key DB connection error:', error.message);
            return res.status(500).json({ error: 'Database connection error', details: error.message });
        } else {
            console.error('❌ /api/admin/developer/key unexpected error:', error.message);
            return res.status(500).json({ error: 'Failed to retrieve API key', details: error.message });
        }
    }

    if (!rows || rows.length === 0) {
        return res.json({ success: true, apiKey: null, message: 'No API key generated yet.' });
    }
    const apiKey = rows[0]?.api_key || null;
    if (!apiKey) {
        return res.json({ success: true, apiKey: null, message: 'No API key generated yet.' });
    }
    const preview = apiKey.slice(0, 6) + '••••••••••••••••••••••••' + apiKey.slice(-4);
    res.json({ success: true, apiKey, preview });
});

// POST /api/admin/developer/key/generate - generate a new 32-byte hex key and persist it
app.post('/api/admin/developer/key/generate', isAdminStrict, async (req, res) => {
    const newKey = crypto.randomBytes(32).toString('hex'); // 64-char hex string

    const persistKey = async () => query(`
        INSERT INTO app_settings (key, value, api_key, updated_at)
        VALUES ('developer_api_key', 'managed', $1, CURRENT_TIMESTAMP)
        ON CONFLICT (key) DO UPDATE SET api_key = $1, updated_at = CURRENT_TIMESTAMP
    `, [newKey]);

    try {
        await persistKey();
    } catch (error) {
        if (isColumnMissingError(error)) {
            console.warn('⚠️  api_key column missing — running auto-migration and retrying...');
            try {
                await ensureApiKeyColumn();
                await persistKey();
            } catch (retryError) {
                console.error('❌ /api/admin/developer/key/generate retry failed:', retryError.message);
                return res.status(500).json({ error: 'Failed to generate API key after migration', details: retryError.message });
            }
        } else {
            console.error('❌ /api/admin/developer/key/generate error:', error.message);
            return res.status(500).json({ error: 'Failed to generate API key', details: error.message });
        }
    }

    res.json({ success: true, apiKey: newKey, message: 'New API key generated. Store it securely — it will not be shown again in full.' });
});

// ==========================================
// ERP RECEIVER - POST /api/sync/receive
// Secured by x-api-key header (not admin session)
// ==========================================

async function validateApiKey(req, res, next) {
    const providedKey = (req.headers['x-api-key'] || '').trim();
    if (!providedKey) {
        return res.status(401).json({ error: 'Unauthorized: Missing x-api-key header' });
    }
    try {
        const rows = await query("SELECT api_key FROM app_settings WHERE key = 'developer_api_key'");
        const storedKey = rows[0]?.api_key;
        if (!storedKey || providedKey !== storedKey) {
            return res.status(401).json({ error: 'Unauthorized: Invalid API key' });
        }
        next();
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
}

/*
  Multipart/form-data:
    - "payload" = JSON.stringify({ products: [...] })
    - "images" = primary image file(s), originalname e.g. BAR123.webp
    - "secondaryImages", "secondary_images", "secondaryImage", "secondary_image" = optional second photo(s), e.g. BAR123_secondary.webp ( .jpg/.png OK )
      Secondary files in any multipart field besides images/payload are detected by filename *_secondary.*
  Expected payload JSON shape:
  {
    "products": [
      {
        "styleCode": "RING01",
        "sku": "RING01-001",
        "barcode": "BAR123456",
        "name": "22K Gold Ring",
        "netWeight": 5.5,
        "grossWeight": 6.0,
        "purity": "22K",
        "imageUrl": "https://...",
        "itemCode": "LAKSHMI-PCPHS00142",
        "metalType": "gold",
        "fixedPrice": 25000,
        "stoneCharges": 500,
        "secondaryImageUrl": "https://...",
        "hasSecondaryImage": true
      }
    ]
  }
  If barcode is omitted, sku is used as the product's unique identifier.
*/
app.post('/api/sync/receive', SYNC_RECEIVE_UPLOAD, validateApiKey, async (req, res) => {
    try {
        if (!req.body?.payload) {
            return res.status(400).json({ error: 'Missing payload field in form data' });
        }
        const products = JSON.parse(req.body.payload);
        const items = Array.isArray(products?.products) ? products.products : (Array.isArray(products) ? products : []);
        if (items.length === 0) {
            return res.status(400).json({ error: 'No products provided. Expected products array (top-level array or `{ "products": [...] }`).' });
        }

        /** Exact `{barcode}_secondary.webp` names from multipart → stored URL always matches disk (fixes broken 2nd image). */
        const secondaryUploadMap = indexSyncedWebProductSecondaryUploads(req.files);

        let categoriesUpserted = 0;
        let subcategoriesUpserted = 0;
        let productsUpserted = 0;
        const errors = [];
        const styleSummary = Object.create(null);

        // Cache lookups within this request to avoid redundant DB hits
        const catIdCache = new Map();   // styleSlug -> id
        const subIdCache = new Map();   // skuSlug   -> id

        const syncUpsertDeps = {
            query,
            pool,
            getPublicApiBaseUrl,
            lookUpSecondaryDisk,
            resolveSecondaryUrlFromPayload,
            uploadsWebProductsDir,
        };

        for (let i = 0; i < items.length; i++) {
            const raw = items[i];
            try {
                const item = excelRowToSyncItem(raw) || raw;
                const catBefore = catIdCache.size;
                const subBefore = subIdCache.size;
                await upsertWebProductFromSyncItem(syncUpsertDeps, item, {
                    catIdCache,
                    subIdCache,
                    secondaryUploadMap,
                    publishCategory: true,
                });
                if (catIdCache.size > catBefore) categoriesUpserted += catIdCache.size - catBefore;
                if (subIdCache.size > subBefore) subcategoriesUpserted += subIdCache.size - subBefore;
                productsUpserted++;
                const styleLabel = String(
                    raw?.StyleCode || raw?.styleCode || raw?.style_code || 'Uncategorized',
                ).trim() || 'Uncategorized';
                styleSummary[styleLabel] = (styleSummary[styleLabel] || 0) + 1;
            } catch (rowErr) {
                const styleHint = String(
                    raw?.StyleCode || raw?.styleCode || raw?.style_code || '',
                ).trim();
                const barcodeHint = String(raw?.Barcode || raw?.barcode || raw?.sku || '').trim();
                const label = [styleHint, barcodeHint].filter(Boolean).join(' · ');
                errors.push(
                    `Row ${i + 1}${label ? ` (${label})` : ''}: ${rowErr.message}`,
                );
            }
        }

        const status = errors.length > 0 && productsUpserted === 0 ? 207 : 200;
        res.status(status).json({
            success: productsUpserted > 0 || errors.length === 0,
            categoriesUpserted,
            subcategoriesUpserted,
            productsUpserted,
            expected_count: items.length,
            style_summary: Object.keys(styleSummary).length > 0 ? styleSummary : summarizeRawExcelByStyle(items),
            ...(errors.length > 0 && { errors }),
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ==========================================
// ERROR HANDLING
// ==========================================

app.use((error, req, res, next) => {
    if (req.path.startsWith('/api/')) {
        console.error('API Error:', error);
        res.status(error.status || 500).json({ 
            error: error.message || 'Internal server error',
            success: false 
        });
    } else {
        next(error);
    }
});

// Catch-all route (MUST BE LAST)
app.get('*', (req, res) => {
    if (req.path.startsWith('/api/')) {
        return res.status(404).json({ error: 'API endpoint not found', success: false });
    }
    res.status(404).json({ error: 'Not found' });
});

// ==========================================
// START SERVER
// ==========================================

const BASE_URL = getPublicApiBaseUrl();

process.on('uncaughtException', (err) => {
    console.error('❌ uncaughtException:', err && err.stack ? err.stack : err);
});
process.on('unhandledRejection', (reason) => {
    console.error('❌ unhandledRejection:', reason);
});

server.on('error', (err) => {
    console.error(`❌ HTTP server failed to bind on port ${PORT}:`, err && err.message ? err.message : err);
    process.exit(1);
});

server.listen(PORT, '0.0.0.0', async () => {
    try {
        await query(
            'ALTER TABLE web_subcategories ADD COLUMN IF NOT EXISTS design_group_order JSONB DEFAULT NULL',
        );
        await query(
            'ALTER TABLE web_subcategories ADD COLUMN IF NOT EXISTS audience VARCHAR(20) DEFAULT NULL',
        );
        await query(
            'ALTER TABLE web_subcategories ADD COLUMN IF NOT EXISTS product_type VARCHAR(40) DEFAULT NULL',
        );
        await query(`
            INSERT INTO app_settings (key, value, updated_at)
            VALUES ('catalog_retail_browse_enabled', 'false', CURRENT_TIMESTAMP)
            ON CONFLICT (key) DO NOTHING
        `);
        for (const m of ['gold', 'silver', 'diamond']) {
            await query(`
                INSERT INTO app_settings (key, value, updated_at)
                SELECT $1, value, CURRENT_TIMESTAMP FROM app_settings WHERE key = 'catalog_retail_browse_enabled'
                ON CONFLICT (key) DO NOTHING
            `, [`catalog_retail_browse_${m}`]);
        }
    } catch (e) {
        console.warn('⚠️  retail tag columns check failed:', e.message || e);
    }
    console.log(`✅ Server running on port ${PORT}`);
    console.log(`🌐 URL: ${BASE_URL}`);
    console.log(`📊 API available at ${BASE_URL}/api`);
    console.log(`🔄 Self-Update API: ${BASE_URL}/api/update-software`);
    console.log(`🔌 Real-time sync enabled (Socket.IO)`);
    if (process.env.NODE_ENV === 'production') {
        console.log(`☁️ Production mode active`);
    }
});
