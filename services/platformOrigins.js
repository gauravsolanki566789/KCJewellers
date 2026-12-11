/**
 * KC platform storefront hosts + derived browser origins for CORS / Socket.IO.
 * Keeps api.kcjewellers.co.in and kcjewellers.co.in working even when CLIENT_URL is misconfigured on the VPS.
 */

const PLATFORM_HOSTS = new Set([
    'kcjewellers.co.in',
    'www.kcjewellers.co.in',
    'localhost',
    '127.0.0.1',
]);

function trimOrigin(url) {
    return String(url || '').trim().replace(/\/$/, '');
}

function normalizeStorefrontHostname(hostname) {
    const h = String(hostname || '').split(':')[0].trim().toLowerCase();
    if (!h) return '';
    return h.replace(/^www\./, '');
}

function hostFromOrigin(origin) {
    try {
        return normalizeStorefrontHostname(new URL(origin).hostname);
    } catch {
        return '';
    }
}

function isPlatformStorefrontHost(hostname) {
    const h = normalizeStorefrontHostname(hostname);
    if (!h) return false;
    if (PLATFORM_HOSTS.has(h)) return true;
    return h.endsWith('.kcjewellers.co.in');
}

function isPlatformStorefrontOrigin(origin) {
    if (!origin) return false;
    return isPlatformStorefrontHost(hostFromOrigin(origin));
}

/** Web origins inferred from API_PUBLIC_URL, COOKIE_DOMAIN, CLIENT_URL (production safety net). */
function deriveDefaultWebOrigins(env = process.env) {
    const out = [];
    const add = (origin) => {
        const o = trimOrigin(origin);
        if (o && !out.includes(o)) out.push(o);
    };

    const client = trimOrigin(env.CLIENT_URL);
    if (client) add(client);

    const site = trimOrigin(env.NEXT_PUBLIC_SITE_URL);
    if (site) add(site);

    String(env.CORS_ORIGINS || '')
        .split(',')
        .map((s) => trimOrigin(s))
        .filter(Boolean)
        .forEach(add);

    const cookieDomain = String(env.COOKIE_DOMAIN || '')
        .trim()
        .replace(/^\./, '');
    if (cookieDomain && !cookieDomain.includes('localhost')) {
        add(`https://${cookieDomain}`);
        add(`https://www.${cookieDomain}`);
    }

    const apiPublic = trimOrigin(env.API_PUBLIC_URL || env.API_BASE_URL || '');
    if (apiPublic) {
        try {
            const host = new URL(apiPublic).hostname.toLowerCase();
            if (host.startsWith('api.')) {
                const apex = host.slice(4);
                add(`https://${apex}`);
                add(`https://www.${apex}`);
            }
        } catch {
            /* ignore */
        }
    }

    const domainOnly = String(env.DOMAIN || '').trim().toLowerCase();
    if (domainOnly && !domainOnly.includes('localhost')) {
        if (domainOnly.startsWith('api.')) {
            const apex = domainOnly.slice(4);
            add(`https://${apex}`);
            add(`https://www.${apex}`);
        } else {
            add(`https://${domainOnly}`);
            add(`https://www.${domainOnly}`);
        }
    }

    return out;
}

module.exports = {
    PLATFORM_HOSTS,
    normalizeStorefrontHostname,
    isPlatformStorefrontHost,
    isPlatformStorefrontOrigin,
    deriveDefaultWebOrigins,
};