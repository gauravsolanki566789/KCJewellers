-- External / Excel barcodes (long codes) resolve to internal stock piece barcodes.
CREATE TABLE IF NOT EXISTS reseller_erp_stock_barcode_aliases (
    id SERIAL PRIMARY KEY,
    reseller_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    piece_id INTEGER NOT NULL REFERENCES reseller_erp_stock_pieces(id) ON DELETE CASCADE,
    alias VARCHAR(128) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_reseller_erp_stock_barcode_aliases_uq
    ON reseller_erp_stock_barcode_aliases (reseller_user_id, lower(trim(alias)));

CREATE INDEX IF NOT EXISTS idx_reseller_erp_stock_barcode_aliases_piece
    ON reseller_erp_stock_barcode_aliases (piece_id);