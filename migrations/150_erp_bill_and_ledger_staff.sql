-- Track which staff / operator created bills and ledger entries (Save User style).

ALTER TABLE reseller_erp_bills
    ADD COLUMN IF NOT EXISTS created_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS created_by_operator_id INTEGER REFERENCES reseller_erp_operators(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS created_by_name VARCHAR(255);

ALTER TABLE reseller_erp_ledger_entries
    ADD COLUMN IF NOT EXISTS created_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS created_by_operator_id INTEGER REFERENCES reseller_erp_operators(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS created_by_name VARCHAR(255);

CREATE INDEX IF NOT EXISTS idx_reseller_erp_bills_created_by_operator
    ON reseller_erp_bills (reseller_user_id, created_by_operator_id, bill_date DESC);

CREATE INDEX IF NOT EXISTS idx_reseller_erp_ledger_created_by_operator
    ON reseller_erp_ledger_entries (reseller_user_id, created_by_operator_id, entry_date DESC);
