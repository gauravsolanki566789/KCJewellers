/**
 * Non-metal stock (alloy, copper, zinc, stone, and shop-added kinds).
 * Separate from gold and silver. Add / edit / delete of kinds is Jainav-only.
 */

const DEFAULT_KINDS = ['Alloy', 'Copper', 'Zinc', 'Stone'];

async function ensureNonMetalSchema(query) {
    await query(`
        CREATE TABLE IF NOT EXISTS reseller_erp_non_metal_kinds (
            id SERIAL PRIMARY KEY,
            reseller_user_id INTEGER NOT NULL,
            name VARCHAR(64) NOT NULL,
            opening_gm NUMERIC(14, 3) NOT NULL DEFAULT 0,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            UNIQUE (reseller_user_id, name)
        );
        CREATE TABLE IF NOT EXISTS reseller_erp_non_metal_moves (
            id SERIAL PRIMARY KEY,
            reseller_user_id INTEGER NOT NULL,
            kind_id INTEGER NOT NULL REFERENCES reseller_erp_non_metal_kinds(id) ON DELETE CASCADE,
            entry_date DATE NOT NULL DEFAULT CURRENT_DATE,
            grams NUMERIC(14, 3) NOT NULL,
            direction VARCHAR(16) NOT NULL DEFAULT 'received',
            narration TEXT,
            created_by_name VARCHAR(128),
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
    `);
}

async function seedDefaultKinds(query, resellerUserId) {
    const existing = await query(
        `SELECT id FROM reseller_erp_non_metal_kinds WHERE reseller_user_id = $1 LIMIT 1`,
        [resellerUserId],
    );
    if (existing.length) return;
    for (const name of DEFAULT_KINDS) {
        await query(
            `INSERT INTO reseller_erp_non_metal_kinds (reseller_user_id, name, opening_gm)
             VALUES ($1, $2, 0)
             ON CONFLICT (reseller_user_id, name) DO NOTHING`,
            [resellerUserId, name],
        );
    }
}

function round3(n) {
    return Math.round(Number(n) * 1000) / 1000;
}

async function listNonMetalStock(query, resellerUserId) {
    await ensureNonMetalSchema(query);
    await seedDefaultKinds(query, resellerUserId);
    const rows = await query(
        `SELECT k.id, k.name, k.opening_gm,
                COALESCE(SUM(CASE WHEN m.grams > 0 THEN m.grams ELSE 0 END), 0) AS received_gm,
                COALESCE(SUM(CASE WHEN m.grams < 0 THEN -m.grams ELSE 0 END), 0) AS issued_gm
         FROM reseller_erp_non_metal_kinds k
         LEFT JOIN reseller_erp_non_metal_moves m
           ON m.kind_id = k.id AND m.reseller_user_id = k.reseller_user_id
         WHERE k.reseller_user_id = $1
         GROUP BY k.id
         ORDER BY lower(k.name)`,
        [resellerUserId],
    );
    return rows.map((r) => {
        const opening = round3(r.opening_gm);
        const received = round3(r.received_gm);
        const issued = round3(r.issued_gm);
        return {
            id: r.id,
            name: r.name,
            opening_gm: opening,
            received_gm: received,
            issued_gm: issued,
            in_stock_gm: round3(opening + received - issued),
            closing_gm: round3(opening + received - issued),
        };
    });
}

async function saveNonMetalKind(query, resellerUserId, body) {
    await ensureNonMetalSchema(query);
    const name = String(body.name || '').trim().slice(0, 64);
    if (!name) throw Object.assign(new Error('Enter a name'), { status: 400 });
    const opening = round3(body.opening_gm);
    if (body.id) {
        const rows = await query(
            `UPDATE reseller_erp_non_metal_kinds
             SET name = $3, opening_gm = $4
             WHERE reseller_user_id = $1 AND id = $2
             RETURNING id`,
            [resellerUserId, Number(body.id), name, Number.isFinite(opening) ? opening : 0],
        );
        if (!rows.length) throw Object.assign(new Error('Not found'), { status: 404 });
        return rows[0];
    }
    const rows = await query(
        `INSERT INTO reseller_erp_non_metal_kinds (reseller_user_id, name, opening_gm)
         VALUES ($1, $2, $3)
         ON CONFLICT (reseller_user_id, name) DO UPDATE SET opening_gm = EXCLUDED.opening_gm
         RETURNING id`,
        [resellerUserId, name, Number.isFinite(opening) ? opening : 0],
    );
    return rows[0];
}

async function deleteNonMetalKind(query, resellerUserId, id) {
    const rows = await query(
        `DELETE FROM reseller_erp_non_metal_kinds WHERE reseller_user_id = $1 AND id = $2 RETURNING id`,
        [resellerUserId, Number(id)],
    );
    return rows.length;
}

async function recordNonMetalMove(query, resellerUserId, body, staffName) {
    await ensureNonMetalSchema(query);
    const name = String(body.name || '').trim();
    const grams = Math.abs(round3(body.grams));
    if (!name || !(grams > 0)) {
        throw Object.assign(new Error('Choose a non-metal and enter grams'), { status: 400 });
    }
    const direction = String(body.direction || 'received').toLowerCase() === 'issued' ? 'issued' : 'received';
    const signed = direction === 'issued' ? -grams : grams;
    const kinds = await query(
        `SELECT id FROM reseller_erp_non_metal_kinds
         WHERE reseller_user_id = $1 AND lower(name) = lower($2) LIMIT 1`,
        [resellerUserId, name],
    );
    if (!kinds.length) throw Object.assign(new Error(`Unknown non-metal: ${name}`), { status: 400 });
    await query(
        `INSERT INTO reseller_erp_non_metal_moves
            (reseller_user_id, kind_id, entry_date, grams, direction, narration, created_by_name)
         VALUES ($1, $2, COALESCE($3::date, CURRENT_DATE), $4, $5, $6, $7)`,
        [
            resellerUserId,
            kinds[0].id,
            body.entry_date || null,
            signed,
            direction,
            String(body.narration || '').slice(0, 500),
            staffName || null,
        ],
    );
}

module.exports = {
    ensureNonMetalSchema,
    listNonMetalStock,
    saveNonMetalKind,
    deleteNonMetalKind,
    recordNonMetalMove,
};
