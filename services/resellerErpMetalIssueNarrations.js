const {
    requireErpOperatorAdmin,
    requireJainavUnlockedAdmin,
} = require('./resellerErpOperators');

const DEFAULT_LABELS = ['ITEM SEND FOR JOBWORK NOT FOR SALE'];

function trimLabel(v) {
    return String(v || '').trim().slice(0, 255);
}

async function readSettings(query, resellerUserId) {
    const rows = await query(
        `SELECT settings FROM reseller_erp_settings WHERE reseller_user_id = $1 LIMIT 1`,
        [resellerUserId],
    );
    let settings = rows[0]?.settings ?? {};
    if (typeof settings === 'string') {
        try {
            settings = JSON.parse(settings);
        } catch {
            settings = {};
        }
    }
    return settings && typeof settings === 'object' ? settings : {};
}

function metalIssueNarrationEnabledFromSettings(settings) {
    return settings.metalIssueNarrationEnabled === true;
}

async function mergeSettings(query, resellerUserId, patch) {
    const settings = await readSettings(query, resellerUserId);
    const next = { ...settings, ...patch };
    await query(
        `INSERT INTO reseller_erp_settings (reseller_user_id, settings, updated_at)
         VALUES ($1, $2::jsonb, NOW())
         ON CONFLICT (reseller_user_id) DO UPDATE
         SET settings = EXCLUDED.settings, updated_at = NOW()`,
        [resellerUserId, JSON.stringify(next)],
    );
    return next;
}

async function ensureDefaultNarrations(query, resellerUserId) {
    const count = await query(
        `SELECT COUNT(*)::int AS n FROM reseller_erp_metal_issue_narrations WHERE reseller_user_id = $1`,
        [resellerUserId],
    );
    if ((count[0]?.n || 0) > 0) return;
    for (let i = 0; i < DEFAULT_LABELS.length; i += 1) {
        await query(
            `INSERT INTO reseller_erp_metal_issue_narrations (reseller_user_id, label, sort_order)
             VALUES ($1, $2, $3)`,
            [resellerUserId, DEFAULT_LABELS[i], i * 10],
        ).catch(() => {});
    }
}

async function listMetalIssueNarrations(query, resellerUserId) {
    await ensureDefaultNarrations(query, resellerUserId);
    return query(
        `SELECT id, label, sort_order, created_at, updated_at
         FROM reseller_erp_metal_issue_narrations
         WHERE reseller_user_id = $1
         ORDER BY sort_order ASC, id ASC`,
        [resellerUserId],
    );
}

async function narrationLabelIsValid(query, resellerUserId, label) {
    const trimmed = trimLabel(label);
    if (!trimmed) return false;
    const rows = await query(
        `SELECT id FROM reseller_erp_metal_issue_narrations
         WHERE reseller_user_id = $1 AND lower(trim(label)) = lower(trim($2))
         LIMIT 1`,
        [resellerUserId, trimmed],
    );
    return rows.length > 0;
}

async function assertMetalIssueNarrationIfRequired(query, resellerUserId, metalKind, labelRaw) {
    if (String(metalKind || '').toLowerCase() !== 'issued') return null;
    const settings = await readSettings(query, resellerUserId);
    if (!metalIssueNarrationEnabledFromSettings(settings)) return null;
    const label = trimLabel(labelRaw);
    if (!label) {
        return 'Select a metal issue narration (Settings → Narrations → Metal issue).';
    }
    const ok = await narrationLabelIsValid(query, resellerUserId, label);
    if (!ok) {
        return 'Choose a narration from your metal issue list in Settings → Narrations.';
    }
    return null;
}

function ensureMetalIssueNarrationSchema(pool) {
    if (!pool) return;
    pool
        .query(
            `
        CREATE TABLE IF NOT EXISTS reseller_erp_metal_issue_narrations (
            id SERIAL PRIMARY KEY,
            reseller_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            label VARCHAR(255) NOT NULL,
            sort_order INTEGER NOT NULL DEFAULT 0,
            created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_reseller_erp_metal_issue_narrations_reseller
            ON reseller_erp_metal_issue_narrations (reseller_user_id, sort_order, id);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_reseller_erp_metal_issue_narrations_label
            ON reseller_erp_metal_issue_narrations (reseller_user_id, lower(trim(label)));
        `,
        )
        .catch((e) => console.warn('erp metal issue narrations schema:', e.message));
}

function registerMetalIssueNarrationRoutes(app, { query, pool, checkAuth, requireJson, erpGate }) {
    ensureMetalIssueNarrationSchema(pool);

    app.get('/api/reseller/erp/metal-issue-narrations', checkAuth, erpGate, async (req, res) => {
        try {
            const settings = await readSettings(query, req.user.id);
            const options = await listMetalIssueNarrations(query, req.user.id);
            res.json({
                enabled: metalIssueNarrationEnabledFromSettings(settings),
                options: options.map((r) => ({
                    id: r.id,
                    label: r.label,
                    sort_order: r.sort_order,
                })),
            });
        } catch (e) {
            console.error('erp metal issue narrations list:', e);
            res.status(500).json({ error: e.message || 'Failed to load narrations' });
        }
    });

    app.put(
        '/api/reseller/erp/metal-issue-narrations/settings/enabled',
        checkAuth,
        erpGate,
        requireJson,
        requireJainavUnlockedAdmin(),
        async (req, res) => {
            try {
                const enabled = req.body.enabled === true;
                const next = await mergeSettings(query, req.user.id, {
                    metalIssueNarrationEnabled: enabled,
                });
                res.json({ enabled: metalIssueNarrationEnabledFromSettings(next) });
            } catch (e) {
                console.error('erp metal issue narration toggle:', e);
                res.status(500).json({ error: e.message || 'Failed to update setting' });
            }
        },
    );

    app.post(
        '/api/reseller/erp/metal-issue-narrations',
        checkAuth,
        erpGate,
        requireJson,
        requireErpOperatorAdmin(),
        async (req, res) => {
            try {
                const label = trimLabel(req.body.label);
                if (!label) return res.status(400).json({ error: 'Label is required' });
                const sortOrder =
                    req.body.sort_order != null && Number.isFinite(Number(req.body.sort_order))
                        ? Math.round(Number(req.body.sort_order))
                        : 0;
                const rows = await query(
                    `INSERT INTO reseller_erp_metal_issue_narrations (reseller_user_id, label, sort_order)
                     VALUES ($1, $2, $3)
                     RETURNING id, label, sort_order`,
                    [req.user.id, label, sortOrder],
                );
                res.json({ option: rows[0] });
            } catch (e) {
                if (String(e.message || '').includes('idx_reseller_erp_metal_issue_narrations_label')) {
                    return res.status(409).json({ error: 'This narration already exists' });
                }
                console.error('erp metal issue narration create:', e);
                res.status(500).json({ error: e.message || 'Failed to add narration' });
            }
        },
    );

    app.put(
        '/api/reseller/erp/metal-issue-narrations/:id',
        checkAuth,
        erpGate,
        requireJson,
        requireErpOperatorAdmin(),
        async (req, res) => {
            try {
                const id = parseInt(String(req.params.id), 10);
                if (!Number.isFinite(id) || id <= 0) {
                    return res.status(400).json({ error: 'Invalid id' });
                }
                const label = trimLabel(req.body.label);
                if (!label) return res.status(400).json({ error: 'Label is required' });
                const rows = await query(
                    `UPDATE reseller_erp_metal_issue_narrations
                     SET label = $3, updated_at = NOW()
                     WHERE reseller_user_id = $1 AND id = $2
                     RETURNING id, label, sort_order`,
                    [req.user.id, id, label],
                );
                if (!rows.length) return res.status(404).json({ error: 'Not found' });
                res.json({ option: rows[0] });
            } catch (e) {
                if (String(e.message || '').includes('idx_reseller_erp_metal_issue_narrations_label')) {
                    return res.status(409).json({ error: 'This narration already exists' });
                }
                console.error('erp metal issue narration update:', e);
                res.status(500).json({ error: e.message || 'Failed to update narration' });
            }
        },
    );

    app.delete(
        '/api/reseller/erp/metal-issue-narrations/:id',
        checkAuth,
        erpGate,
        requireJainavUnlockedAdmin(),
        async (req, res) => {
            try {
                const id = parseInt(String(req.params.id), 10);
                if (!Number.isFinite(id) || id <= 0) {
                    return res.status(400).json({ error: 'Invalid id' });
                }
                const rows = await query(
                    `DELETE FROM reseller_erp_metal_issue_narrations
                     WHERE reseller_user_id = $1 AND id = $2
                     RETURNING id`,
                    [req.user.id, id],
                );
                if (!rows.length) return res.status(404).json({ error: 'Not found' });
                res.json({ success: true });
            } catch (e) {
                console.error('erp metal issue narration delete:', e);
                res.status(500).json({ error: e.message || 'Failed to delete narration' });
            }
        },
    );
}

module.exports = {
    registerMetalIssueNarrationRoutes,
    assertMetalIssueNarrationIfRequired,
    metalIssueNarrationEnabledFromSettings,
};