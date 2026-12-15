-- Gold jewellery / gold articles running tags (GJ + GA Enter on Scan & bill).

ALTER TABLE reseller_erp_running_tags
    DROP CONSTRAINT IF EXISTS reseller_erp_running_tags_kind_chk;

ALTER TABLE reseller_erp_running_tags
    ADD CONSTRAINT reseller_erp_running_tags_kind_chk
        CHECK (kind IN ('jewellery', 'articles', 'gold_jewellery', 'gold_articles'));