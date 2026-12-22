-- Re-link ERP rows to CRM customers after bulk delete + re-import (new customer ids, same names).
-- Run on production: sudo -u postgres psql -d kcjewellers -f scripts/erp-relink-customer-foreign-keys.sql
-- Or paste sections into psql after setting reseller_user_id below.

BEGIN;

-- ── 1) Set your reseller's users.id (UTSARVA / shop owner login) ─────────────────
--    SELECT u.id, u.email, u.name FROM users u WHERE u.reseller_erp_enabled = true ORDER BY u.id;

CREATE TEMP TABLE IF NOT EXISTS _erp_relink_params (
    reseller_user_id INTEGER NOT NULL
) ON COMMIT DROP;

TRUNCATE _erp_relink_params;
INSERT INTO _erp_relink_params (reseller_user_id)
VALUES (
    (SELECT u.id FROM users u WHERE u.reseller_erp_enabled = true ORDER BY u.id LIMIT 1)
);

-- Override if the auto-pick is wrong:
-- UPDATE _erp_relink_params SET reseller_user_id = 123;

CREATE OR REPLACE FUNCTION erp_compact_customer_name(t TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
    SELECT lower(
        regexp_replace(
            regexp_replace(coalesce(trim(t), ''), '&', ' and ', 'g'),
            '[^a-z0-9]+',
            '',
            'g'
        )
    );
$$;

-- ── 2) Preview: orphan PVs (vendor_name is usually the old CRM name) ───────────
SELECT pv.pv_number,
       pv.vendor_name,
       pv.customer_id,
       e.counterparty_name AS ledger_counterparty,
       e.customer_id AS ledger_customer_id
FROM reseller_erp_purchase_vouchers pv
LEFT JOIN reseller_erp_ledger_entries e
    ON e.reseller_user_id = pv.reseller_user_id
   AND (e.pv_id = pv.id OR pv.ledger_entry_id = e.id)
CROSS JOIN _erp_relink_params p
WHERE pv.reseller_user_id = p.reseller_user_id
  AND pv.pv_number ~ '^PV'
ORDER BY pv.pv_number;

-- ── 3) Preview: ledger rows still missing a valid customer ─────────────────────
SELECT e.id,
       e.entry_date,
       e.entry_type,
       e.reference_no,
       e.counterparty_name,
       e.customer_id AS stale_customer_id
FROM reseller_erp_ledger_entries e
CROSS JOIN _erp_relink_params p
WHERE e.reseller_user_id = p.reseller_user_id
  AND (
      e.customer_id IS NULL
      OR NOT EXISTS (
          SELECT 1
          FROM reseller_erp_customers c
          WHERE c.id = e.customer_id AND c.reseller_user_id = e.reseller_user_id
      )
  )
ORDER BY e.entry_date DESC, e.id DESC
LIMIT 50;

-- ── 4) Copy PV vendor_name onto ledger counterparty when blank ──────────────────
UPDATE reseller_erp_ledger_entries e
SET counterparty_name = pv.vendor_name
FROM reseller_erp_purchase_vouchers pv
CROSS JOIN _erp_relink_params p
WHERE e.reseller_user_id = p.reseller_user_id
  AND pv.reseller_user_id = p.reseller_user_id
  AND (e.pv_id = pv.id OR pv.ledger_entry_id = e.id)
  AND pv.vendor_name IS NOT NULL
  AND trim(pv.vendor_name) <> ''
  AND (e.counterparty_name IS NULL OR trim(e.counterparty_name) = '');

-- ── 5) Purchase vouchers: vendor_name → current customer ───────────────────────
UPDATE reseller_erp_purchase_vouchers pv
SET customer_id = c.id,
    updated_at = NOW()
FROM reseller_erp_customers c
CROSS JOIN _erp_relink_params p
WHERE pv.reseller_user_id = p.reseller_user_id
  AND c.reseller_user_id = p.reseller_user_id
  AND pv.vendor_name IS NOT NULL
  AND trim(pv.vendor_name) <> ''
  AND length(erp_compact_customer_name(pv.vendor_name)) >= 3
  AND erp_compact_customer_name(pv.vendor_name) = erp_compact_customer_name(c.name)
  AND (pv.customer_id IS DISTINCT FROM c.id);

-- ── 6) Ledger: counterparty_name → current customer ───────────────────────────
UPDATE reseller_erp_ledger_entries e
SET customer_id = c.id
FROM reseller_erp_customers c
CROSS JOIN _erp_relink_params p
WHERE e.reseller_user_id = p.reseller_user_id
  AND c.reseller_user_id = p.reseller_user_id
  AND e.counterparty_name IS NOT NULL
  AND trim(e.counterparty_name) <> ''
  AND length(erp_compact_customer_name(e.counterparty_name)) >= 3
  AND erp_compact_customer_name(e.counterparty_name) = erp_compact_customer_name(c.name)
  AND (
      e.customer_id IS NULL
      OR NOT EXISTS (
          SELECT 1
          FROM reseller_erp_customers c0
          WHERE c0.id = e.customer_id AND c0.reseller_user_id = e.reseller_user_id
      )
      OR e.customer_id IS DISTINCT FROM c.id
  );

-- ── 7) Ledger ← PV (when counterparty was blank but PV now has customer) ────────
UPDATE reseller_erp_ledger_entries e
SET customer_id = pv.customer_id,
    counterparty_name = COALESCE(NULLIF(trim(e.counterparty_name), ''), c.name)
FROM reseller_erp_purchase_vouchers pv
LEFT JOIN reseller_erp_customers c ON c.id = pv.customer_id
CROSS JOIN _erp_relink_params p
WHERE e.reseller_user_id = p.reseller_user_id
  AND pv.reseller_user_id = p.reseller_user_id
  AND pv.customer_id IS NOT NULL
  AND (e.pv_id = pv.id OR e.id = pv.ledger_entry_id)
  AND (
      e.customer_id IS NULL
      OR e.customer_id IS DISTINCT FROM pv.customer_id
  );

-- ── 8) PV ← ledger (mirror) ─────────────────────────────────────────────────────
UPDATE reseller_erp_purchase_vouchers pv
SET customer_id = e.customer_id,
    updated_at = NOW()
FROM reseller_erp_ledger_entries e
CROSS JOIN _erp_relink_params p
WHERE pv.reseller_user_id = p.reseller_user_id
  AND e.reseller_user_id = p.reseller_user_id
  AND e.customer_id IS NOT NULL
  AND (e.pv_id = pv.id OR pv.ledger_entry_id = e.id)
  AND pv.customer_id IS DISTINCT FROM e.customer_id;

-- ── 9) Bills: customer_name text on saved bills ─────────────────────────────────
UPDATE reseller_erp_bills b
SET customer_id = c.id,
    updated_at = NOW()
FROM reseller_erp_customers c
CROSS JOIN _erp_relink_params p
WHERE b.reseller_user_id = p.reseller_user_id
  AND c.reseller_user_id = p.reseller_user_id
  AND b.customer_name IS NOT NULL
  AND trim(b.customer_name) <> ''
  AND erp_compact_customer_name(b.customer_name) = erp_compact_customer_name(c.name)
  AND (
      b.customer_id IS NULL
      OR b.customer_id IS DISTINCT FROM c.id
  );

-- ── 10) Summary after fixes ──────────────────────────────────────────────────────
SELECT 'ledger_still_orphan' AS metric,
       count(*)::bigint AS n
FROM reseller_erp_ledger_entries e
CROSS JOIN _erp_relink_params p
WHERE e.reseller_user_id = p.reseller_user_id
  AND e.entry_type IN ('purchase', 'payment', 'payment_in', 'payment_out')
  AND (
      e.customer_id IS NULL
      OR NOT EXISTS (
          SELECT 1 FROM reseller_erp_customers c
          WHERE c.id = e.customer_id AND c.reseller_user_id = e.reseller_user_id
      )
  )
UNION ALL
SELECT 'pv_still_orphan',
       count(*)::bigint
FROM reseller_erp_purchase_vouchers pv
CROSS JOIN _erp_relink_params p
WHERE pv.reseller_user_id = p.reseller_user_id
  AND pv.customer_id IS NULL
  AND pv.vendor_name IS NOT NULL
  AND trim(pv.vendor_name) <> '';

COMMIT;

-- Optional cleanup (only if nothing else uses this function):
-- DROP FUNCTION IF EXISTS erp_compact_customer_name(TEXT);