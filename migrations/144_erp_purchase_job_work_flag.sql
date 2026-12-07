-- PV / ledger purchase: amount entered as GST-inclusive job-work (5% IGST or 2.5%+2.5%).

ALTER TABLE reseller_erp_purchase_vouchers
    ADD COLUMN IF NOT EXISTS purchased_as_job_work BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE reseller_erp_ledger_entries
    ADD COLUMN IF NOT EXISTS purchased_as_job_work BOOLEAN NOT NULL DEFAULT false;