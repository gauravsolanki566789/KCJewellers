/**
 * AUTO-GENERATED — do not edit by hand.
 * Run: npm run build:exhibition-billing (or npm run build in client/)
 * Source: src/lib/exhibition/exhibition-billing-bundle.ts
 */

"use strict";
var KcExhibitionBillingModule = (() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };
  var __copyProps = (to, from, except, desc) => {
    if (from && typeof from === "object" || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
    }
    return to;
  };
  var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

  // src/lib/exhibition/exhibition-billing-bundle.ts
  var exhibition_billing_bundle_exports = {};
  __export(exhibition_billing_bundle_exports, {
    KcExhibitionBilling: () => api
  });

  // src/lib/pricing.ts
  function clampPct(n, lo, hi) {
    if (Number.isNaN(n)) return 0;
    return Math.max(lo, Math.min(hi, n));
  }
  function wholesaleIsActive(w) {
    if (!w) return false;
    return Math.abs(w.wholesale_making_charge_discount_percent) > 1e-6 || Math.abs(w.wholesale_markup_percent) > 1e-6;
  }
  function categoryDiscountPct(item) {
    const n = Number(item.discount_percentage || 0) || 0;
    return n > 0 ? clampPct(n, 0, 100) : 0;
  }
  function accountDiscountPct(wholesale, categoryDiscount) {
    if (!wholesale || categoryDiscount > 0) return 0;
    return clampPct(wholesale.wholesale_making_charge_discount_percent, -100, 100);
  }
  function accountMarkupPct(wholesale, categoryDiscount) {
    if (!wholesale || categoryDiscount > 0) return 0;
    return Number(wholesale.wholesale_markup_percent ?? 0) || 0;
  }
  function rateRow(live, metalType) {
    const key = (metalType || "").toLowerCase();
    if (!live) return null;
    if (Array.isArray(live)) {
      return live.find((r) => (r.metal_type || "").toLowerCase() === key) ?? null;
    }
    if (typeof live === "object" && live !== null) {
      return live[key] ?? null;
    }
    return null;
  }
  function displayRatePerGram(live, metalType, divisor) {
    const row = rateRow(live, metalType);
    if (!row || divisor <= 0) return 0;
    return Number(row.display_rate || row.sell_rate || 0) / divisor;
  }
  function goldRatePerGramForItem(live, item) {
    const g24 = displayRatePerGram(live, "gold", 10);
    const g22Row = displayRatePerGram(live, "gold_22k", 10);
    const g18Row = displayRatePerGram(live, "gold_18k", 10);
    const g22 = g22Row > 0 ? g22Row : g24 > 0 ? g24 * 0.916 : 0;
    const g18 = g18Row > 0 ? g18Row : g24 > 0 ? g24 * 0.75 : 0;
    const p = purityPct(item);
    if (p >= 99 || p >= 995) return g24;
    if (p >= 90 && p <= 93 || Math.abs(p - 91.6) < 1.5 || p === 916) return g22;
    if (p >= 74 && p <= 76 || Math.abs(p - 75) < 1.5 || p === 750) return g18;
    if (g24 > 0 && p > 0) return g24 * (p / 100);
    return g24 || g22 || g18;
  }
  function ratePerGram(live, metal, item) {
    const m = (metal || "silver").toLowerCase();
    if (!live) return 0;
    if (m.startsWith("silver")) return displayRatePerGram(live, "silver", 1e3);
    if (item) return goldRatePerGramForItem(live, item);
    return displayRatePerGram(live, "gold", 10);
  }
  function netWeight(item) {
    const n = item.net_weight ?? item.net_wt ?? item.weight ?? item.avg_wt ?? 0;
    return Number(n) || 0;
  }
  function parseWastagePercent(item) {
    const raw = item.wastage ?? item.wastage_pct ?? item.wastagePct ?? item["Wastage(%)"];
    if (raw == null || String(raw).trim() === "") return null;
    const n = Number(String(raw).replace(/%/g, "").trim());
    return Number.isFinite(n) && n >= 0 ? n : null;
  }
  function resolveProductWastagePercent(item) {
    if (!item || isFixedPriceCatalogItem(item)) return 0;
    const metal = String(item.metal_type || "").toLowerCase();
    const explicit = parseWastagePercent(item);
    if (metal.startsWith("silver")) {
      if (explicit == null || explicit <= 0) return 0;
      const w = snapWastagePercent(explicit);
      const p = purityPct(item);
      if (p > 0) {
        if (Math.abs(w - p) < 0.6) return 0;
        if (Math.abs(w * 10 - p) < 0.6) return 0;
        if (Math.abs(w - p * 10) < 0.6) return 0;
      }
      if (w > 50) return 0;
      return w;
    }
    if (explicit != null && explicit > 0) return snapWastagePercent(explicit);
    const net = netWeight(item);
    const gross = Number(item.gross_weight ?? item.grossWeight ?? 0) || 0;
    if (net > 0 && gross > net) {
      return snapWastagePercent(Math.round((gross / net - 1) * 1e4) / 100);
    }
    return 0;
  }
  function snapWastagePercent(pct) {
    if (!Number.isFinite(pct) || pct <= 0) return 0;
    const rounded = Math.round(pct);
    if (Math.abs(pct - rounded) <= 0.05) return rounded;
    return Math.round(pct * 100) / 100;
  }
  function metalBillableWeight(item) {
    const net = netWeight(item);
    const metal = String(item.metal_type || "").toLowerCase();
    if (metal.startsWith("silver")) {
      const w2 = erpSilverBillWastagePct(item);
      if (w2 > 0 && net > 0) return net * (1 + w2 / 100);
      return net;
    }
    const w = resolveProductWastagePercent(item);
    if (w > 0 && net > 0) return net * (1 + w / 100);
    const gross = Number(item.gross_weight ?? item.grossWeight ?? 0) || 0;
    if (gross > net && gross > 0) return gross;
    return net;
  }
  function billableWeight(item) {
    const net = netWeight(item);
    const bill = metalBillableWeight(item);
    if (bill > net) return Math.round(bill * 1e3) / 1e3;
    return net;
  }
  function goldStorefrontTotal(preGstBase, gstPct) {
    return Math.round(preGstBase * (1 + gstPct / 100));
  }
  function erpGoldBillableWeightGm(netWt, purityPct2, wastagePct) {
    const net = Number(netWt) || 0;
    if (net <= 0) return 0;
    const p = Math.max(0, Number(purityPct2) || 0);
    const w = Math.max(0, Number(wastagePct) || 0);
    const combinedPct = p + w;
    if (combinedPct <= 0) return Math.floor(net * 1e3 + 1e-9) / 1e3;
    const billable = net * (combinedPct / 100);
    return Math.floor(billable * 1e3 + 1e-9) / 1e3;
  }
  function erpGoldMetalPartInr(netWt, purityPct2, wastagePct, ratePerG, pcs = 1) {
    const billWt = erpGoldBillableWeightGm(netWt, purityPct2, wastagePct);
    const rate = Number(ratePerG) || 0;
    const q = Math.max(1, Number(pcs) || 1);
    if (billWt <= 0 || rate <= 0) return 0;
    return Math.round(billWt * rate * q * 100) / 100;
  }
  function parseLocaleWeightNumber(raw) {
    if (raw == null || typeof raw === "string" && raw.trim() === "") return null;
    if (typeof raw === "number" && Number.isFinite(raw)) return raw;
    let s = String(raw).trim().replace(/\s+/g, "");
    if (/^\d+,\d+$/.test(s)) s = s.replace(",", ".");
    else if (/^\d{1,3}(\.\d{3})+,\d+$/.test(s)) s = s.replace(/\./g, "").replace(",", ".");
    const num = Number(s);
    if (Number.isFinite(num)) return num;
    const m = s.match(/^(\d+(?:\.\d+)?)/);
    return m ? Number(m[1]) : null;
  }
  function getItemWeight(item) {
    if (!item) return null;
    const n = item.net_wt ?? item.net_weight ?? item.weight ?? item.avg_wt;
    if (n == null || typeof n === "string" && n === "") return null;
    const num = typeof n === "string" ? parseLocaleWeightNumber(n) : Number(n);
    return num == null || Number.isNaN(num) ? null : num;
  }
  function isDiamondItem(item) {
    const mt = (item?.metal_type ?? "").toString().toLowerCase();
    return mt.startsWith("diamond") || mt.includes("diamond");
  }
  function catalogGiftStyleHint(item) {
    if (!item) return false;
    const blob = [item.style_code, item.sku, item.item_name, item.design_group].map((s) => String(s ?? "").toUpperCase()).join(" ");
    if (!blob.trim()) return false;
    if (/\bBROOCH\b/.test(blob)) return true;
    if (blob.includes("PLATED")) return true;
    if (blob.includes("GIFT")) return true;
    return false;
  }
  function isGiftingItem(item) {
    const mt = (item?.metal_type ?? "").toString().toLowerCase();
    if (mt.startsWith("gifting") || mt.includes("gifting") || mt.startsWith("gift item") || mt === "gift items" || mt === "gift item" || mt.includes("gift")) {
      return true;
    }
    if (catalogGiftStyleHint(item)) {
      const fp2 = Number(item?.fixed_price ?? 0) || 0;
      const wt2 = getItemWeight(item);
      if (fp2 > 0 && (wt2 == null || wt2 <= 0)) return true;
    }
    const fp = Number(item?.fixed_price ?? 0) || 0;
    const wt = getItemWeight(item);
    if (fp > 0 && (wt == null || wt <= 0)) {
      if (mt.includes("plated") || mt.includes("brooch")) return true;
    }
    return false;
  }
  function giftCatalogMrpInclGst(mrp, gstPct = 3) {
    const m = Number(mrp);
    if (!Number.isFinite(m) || m <= 0) return 0;
    const g = Math.max(0, Number(gstPct) || 0);
    return Math.round(m * (1 + g / 100) * 100) / 100;
  }
  function isFixedPriceCatalogItem(item) {
    if (isDiamondItem(item) || isGiftingItem(item)) return true;
    if (item?.own_price_fixed === true && Number(item.fixed_price ?? 0) > 0) return true;
    return false;
  }
  function resolveItemGstRate(item, gstRate, pricingOptions) {
    if (isGiftingItem(item) && pricingOptions?.giftingGstEnabled === false) return 0;
    return Number(gstRate ?? item.gst_rate ?? 3) || 3;
  }
  function purityPct(item) {
    const p = Number(item.purity || 0);
    if (!p || p <= 0) return 0;
    if (p >= 100) return p / 10;
    if (p > 1) return p;
    return p * 100;
  }
  function silverEffectivePurityPct(purity) {
    if (!purity || purity <= 0) return 100;
    if (purity >= 74 && purity <= 76 || Math.abs(purity - 75) < 1.5) return 75;
    if (purity >= 90 && purity <= 100) return 100;
    if (purity >= 79 && purity <= 81 || Math.abs(purity - 80) < 1.5) return 100;
    return purity;
  }
  function erpSilverBillWastagePct(line) {
    const metal = String(line.metal_type || "").toLowerCase();
    if (!metal.startsWith("silver")) return Number(line.wastage_pct ?? 0) || 0;
    const w = Number(line.wastage_pct ?? 0) || 0;
    if (w <= 0) return 0;
    const p = purityPct({ purity: line.purity ?? 925, metal_type: "silver" });
    if (p > 0) {
      if (Math.abs(w - p) < 0.6) return 0;
      if (Math.abs(w * 10 - p) < 0.6) return 0;
      if (Math.abs(w - p * 10) < 0.6) return 0;
    }
    if (w > 50) return 0;
    return w;
  }
  function normalizeMcType(raw) {
    if (raw == null || String(raw).trim() === "") return null;
    const t = String(raw).trim().toUpperCase().replace(/\s+/g, "");
    if (t === "MC/PC" || t === "MCPC" || t === "PER_PIECE" || t === "PERPIECE" || t === "PIECE" || t === "FIXED") {
      return "MC/PC";
    }
    if (t === "MC/GM" || t === "MCGM" || t === "PER_GRAM" || t === "PERGRAM") {
      return "MC/GM";
    }
    return String(raw).trim().toUpperCase();
  }
  function isMcPerPiece(mcType) {
    return normalizeMcType(mcType) === "MC/PC";
  }
  function linePieceCount(item) {
    const n = Number(item.pcs ?? 1);
    return Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), 9999) : 1;
  }
  function mcAmount(item) {
    const val = Number(item.mc_rate ?? item.mc_value ?? 0) || 0;
    const pcs = linePieceCount(item);
    if (isMcPerPiece(item.mc_type)) return val * pcs;
    const metal = String(item.metal_type || "").toLowerCase();
    const wt = netWeight(item);
    return wt * val * pcs;
  }
  function stone(item) {
    return Number(item.stone_charges || 0) || 0;
  }
  function goldTagFormulaTotal(netWt, metalRate, wastagePct, gstPct, mcPart2, stoneAmt, purityPct2) {
    const metalPart = erpGoldMetalPartInr(netWt, purityPct2, wastagePct, metalRate, 1);
    return goldStorefrontTotal(metalPart + mcPart2 + stoneAmt, gstPct);
  }
  function attachWastageFields(item, isGold, netWt, metalRate, metalPart, row) {
    if (!isGold || isFixedPriceCatalogItem(item)) return row;
    const w = resolveProductWastagePercent(item);
    const purity = purityPct(item);
    const netMetal = Math.floor(netWt * (purity > 0 ? purity / 100 : 1) * metalRate);
    const wastageAmount = Math.max(0, metalPart - netMetal);
    const billable = purity > 0 && w > 0 ? erpGoldBillableWeightGm(netWt, purity, w) : metalBillableWeight(item);
    return {
      ...row,
      billable_weight_gm: billable,
      net_metal: netMetal,
      wastage_pct: w > 0 ? w : void 0,
      wastage_weight_gm: w > 0 ? Math.max(0, billable - netWt) : void 0,
      wastage_amount: wastageAmount > 0 ? wastageAmount : void 0
    };
  }
  function calculateBreakdown(item, liveRates, gstRate, wholesale, pricingOptions) {
    const metal = (item.metal_type || "silver").toLowerCase();
    const wIn = wholesale && wholesaleIsActive(wholesale) ? wholesale : null;
    if (isFixedPriceCatalogItem(item)) {
      const fixedPrice = Number(item.fixed_price ?? 0) || 0;
      const mcRate = Number(item.mc_rate ?? 0) || 0;
      const stoneAmt2 = Number(item.stone_charges ?? 0) || 0;
      const listMrpExGst = fixedPrice > 0 ? fixedPrice : mcRate > 0 ? mcRate : 0;
      const basePrice = listMrpExGst > 0 ? listMrpExGst : mcRate + stoneAmt2;
      const categoryDisc2 = categoryDiscountPct(item);
      const isGift = isGiftingItem(item);
      const gstPct = isGift ? 0 : resolveItemGstRate(item, gstRate, pricingOptions);
      const giftTotalFromExGst = (exGstBase) => Math.round(giftCatalogMrpInclGst(exGstBase) * 100) / 100;
      if (isGift) {
        if (categoryDisc2 > 0) {
          const afterCat = basePrice * (1 - categoryDisc2 / 100);
          const total4 = giftTotalFromExGst(afterCat);
          const originalTotal = giftTotalFromExGst(basePrice);
          return {
            metal: 0,
            mc: 0,
            stone: 0,
            cgst: 0,
            sgst: 0,
            taxable: total4,
            total: total4,
            originalTotal,
            discountPercent: categoryDisc2,
            wholesale_retail_total: void 0,
            is_wholesale_price: false
          };
        }
        const markup3 = accountMarkupPct(wIn, 0);
        const acctDisc3 = accountDiscountPct(wIn, 0);
        const exGstMarked = basePrice * (1 + markup3 / 100);
        const totalBeforeDiscount3 = giftTotalFromExGst(exGstMarked);
        const total3 = acctDisc3 > 0 ? Math.round(totalBeforeDiscount3 * (1 - acctDisc3 / 100) * 100) / 100 : totalBeforeDiscount3;
        const retailTotal2 = giftTotalFromExGst(basePrice);
        const wholesaleActive3 = !!wIn && (acctDisc3 > 0 || Math.abs(markup3) > 1e-6);
        return {
          metal: 0,
          mc: 0,
          stone: 0,
          cgst: 0,
          sgst: 0,
          taxable: total3,
          total: total3,
          originalTotal: acctDisc3 > 0 ? totalBeforeDiscount3 : void 0,
          discountPercent: acctDisc3 > 0 ? acctDisc3 : void 0,
          wholesale_retail_total: wholesaleActive3 ? retailTotal2 : void 0,
          is_wholesale_price: wholesaleActive3
        };
      }
      if (categoryDisc2 > 0) {
        const taxable3 = basePrice * (1 - categoryDisc2 / 100);
        const gstAmt2 = taxable3 * (gstPct / 100);
        const total3 = taxable3 + gstAmt2;
        const originalTotal = basePrice * (1 + gstPct / 100);
        return {
          metal: 0,
          mc: 0,
          stone: 0,
          cgst: gstAmt2 / 2,
          sgst: gstAmt2 / 2,
          taxable: taxable3,
          total: total3,
          originalTotal,
          discountPercent: categoryDisc2,
          wholesale_retail_total: void 0,
          is_wholesale_price: false
        };
      }
      const markup2 = accountMarkupPct(wIn, 0);
      const acctDisc2 = accountDiscountPct(wIn, 0);
      let taxable2 = basePrice * (1 + markup2 / 100);
      const gstAmt = taxable2 * (gstPct / 100);
      const totalBeforeDiscount2 = taxable2 + gstAmt;
      const total2 = acctDisc2 > 0 ? totalBeforeDiscount2 * (1 - acctDisc2 / 100) : totalBeforeDiscount2;
      const retailTotal = basePrice * (1 + gstPct / 100);
      const wholesaleActive2 = !!wIn && (acctDisc2 > 0 || Math.abs(markup2) > 1e-6);
      return {
        metal: 0,
        mc: 0,
        stone: 0,
        cgst: gstAmt / 2,
        sgst: gstAmt / 2,
        taxable: taxable2,
        total: total2,
        originalTotal: acctDisc2 > 0 ? totalBeforeDiscount2 : void 0,
        discountPercent: acctDisc2 > 0 ? acctDisc2 : void 0,
        wholesale_retail_total: wholesaleActive2 ? retailTotal : void 0,
        is_wholesale_price: wholesaleActive2
      };
    }
    const netWt = netWeight(item);
    const purity = purityPct(item);
    const isSilver = metal.startsWith("silver");
    const isGold = !isSilver && !isFixedPriceCatalogItem(item);
    const billWt = isGold || isSilver ? metalBillableWeight(item) : billableWeight(item);
    const rate = ratePerGram(liveRates, metal, isGold ? item : void 0);
    if ((isGold || isSilver) && rate > 0 && netWt > 0 && billWt > 0) {
      const effectivePurity = isSilver ? silverEffectivePurityPct(purity) : isGold ? 100 : purity;
      const metalRate = isGold ? rate : rate * (effectivePurity > 0 ? effectivePurity / 100 : 1);
      const wastagePct = isGold ? resolveProductWastagePercent(item) : 0;
      const pcs = linePieceCount(item);
      const metalPart = isGold ? erpGoldMetalPartInr(netWt, purity, wastagePct, metalRate, pcs) : metalRate * billWt * pcs;
      const mcPartVal = isGold ? Math.round(mcAmount(item)) : mcAmount(item);
      const stoneAmt2 = (isGold ? Math.round(stone(item)) : stone(item)) * pcs;
      const baseRetail2 = metalPart + mcPartVal + stoneAmt2;
      const gstPct = Number(gstRate ?? item.gst_rate ?? 3) || 3;
      const categoryDisc2 = categoryDiscountPct(item);
      if (categoryDisc2 > 0) {
        const totalBeforeDiscount3 = isGold ? goldTagFormulaTotal(netWt, metalRate, wastagePct, gstPct, mcPartVal, stoneAmt2, purity) : baseRetail2 * (1 + gstPct / 100);
        const total3 = totalBeforeDiscount3 * (1 - categoryDisc2 / 100);
        const gstAmt2 = totalBeforeDiscount3 - baseRetail2;
        return attachWastageFields(item, isGold, netWt, metalRate, metalPart, {
          metal: metalPart,
          mc: mcPartVal,
          stone: stoneAmt2,
          cgst: gstAmt2 / 2,
          sgst: gstAmt2 / 2,
          taxable: baseRetail2,
          total: total3,
          originalTotal: totalBeforeDiscount3,
          discountPercent: categoryDisc2,
          rate_per_gram: metalRate,
          net_weight: netWt,
          wholesale_retail_total: void 0,
          is_wholesale_price: false
        });
      }
      const markup2 = accountMarkupPct(wIn, 0);
      const acctDisc2 = accountDiscountPct(wIn, 0);
      const base = baseRetail2 * (1 + markup2 / 100);
      const useGoldTagFormula = isGold && !wIn && Math.abs(markup2) < 1e-6 && mcPartVal === 0 && stoneAmt2 === 0;
      const totalBeforeDiscount2 = isGold ? useGoldTagFormula ? goldTagFormulaTotal(netWt, metalRate, wastagePct, gstPct, 0, 0, purity) : goldStorefrontTotal(base, gstPct) : base * (1 + gstPct / 100);
      const total2 = acctDisc2 > 0 ? totalBeforeDiscount2 * (1 - acctDisc2 / 100) : totalBeforeDiscount2;
      const retailBeforePromo2 = isGold ? mcPartVal === 0 && stoneAmt2 === 0 ? goldTagFormulaTotal(netWt, metalRate, wastagePct, gstPct, 0, 0, purity) : goldStorefrontTotal(baseRetail2, gstPct) : baseRetail2 * (1 + gstPct / 100);
      const gstAmt = totalBeforeDiscount2 - base;
      const wholesaleActive2 = !!wIn && (acctDisc2 > 0 || Math.abs(markup2) > 1e-6);
      return attachWastageFields(item, isGold, netWt, metalRate, metalPart, {
        metal: metalPart,
        mc: mcPartVal,
        stone: stoneAmt2,
        cgst: gstAmt / 2,
        sgst: gstAmt / 2,
        taxable: base,
        total: total2,
        originalTotal: acctDisc2 > 0 ? totalBeforeDiscount2 : void 0,
        discountPercent: acctDisc2 > 0 ? acctDisc2 : void 0,
        rate_per_gram: metalRate,
        net_weight: netWt,
        wholesale_retail_total: wholesaleActive2 ? retailBeforePromo2 : void 0,
        is_wholesale_price: wholesaleActive2
      });
    }
    const wt = billWt > 0 ? billWt : netWt;
    const metalVal = wt * rate * (purity / 100);
    const mc = mcAmount(item);
    const stoneAmt = stone(item);
    const gst = Number(gstRate ?? item.gst_rate ?? 0) || 0;
    const categoryDisc = categoryDiscountPct(item);
    const baseRetail = metalVal + mc + stoneAmt;
    if (categoryDisc > 0) {
      const retailCgst2 = gst ? baseRetail * (gst / 200) : 0;
      const retailSgst2 = gst ? baseRetail * (gst / 200) : 0;
      const retailBeforePromo2 = baseRetail + retailCgst2 + retailSgst2;
      const total2 = retailBeforePromo2 * (1 - categoryDisc / 100);
      return {
        metal: metalVal,
        mc,
        stone: stoneAmt,
        cgst: retailCgst2,
        sgst: retailSgst2,
        taxable: baseRetail,
        total: total2,
        originalTotal: retailBeforePromo2,
        discountPercent: categoryDisc,
        rate_per_gram: wt > 0 ? rate * (purity / 100) : 0,
        net_weight: wt,
        wholesale_retail_total: void 0,
        is_wholesale_price: false
      };
    }
    const markup = accountMarkupPct(wIn, 0);
    const acctDisc = accountDiscountPct(wIn, 0);
    let taxable = baseRetail * (1 + markup / 100);
    const cgst = gst ? taxable * (gst / 200) : 0;
    const sgst = gst ? taxable * (gst / 200) : 0;
    const totalBeforeDiscount = taxable + cgst + sgst;
    const total = acctDisc > 0 ? totalBeforeDiscount * (1 - acctDisc / 100) : totalBeforeDiscount;
    const retailCgst = gst ? baseRetail * (gst / 200) : 0;
    const retailSgst = gst ? baseRetail * (gst / 200) : 0;
    const retailBeforePromo = baseRetail + retailCgst + retailSgst;
    const wholesaleActive = !!wIn && (acctDisc > 0 || Math.abs(markup) > 1e-6);
    return {
      metal: metalVal,
      mc,
      stone: stoneAmt,
      cgst,
      sgst,
      taxable,
      total,
      originalTotal: acctDisc > 0 ? totalBeforeDiscount : void 0,
      discountPercent: acctDisc > 0 ? acctDisc : void 0,
      rate_per_gram: wt > 0 ? rate * (purity / 100) : 0,
      net_weight: wt,
      wholesale_retail_total: wholesaleActive ? retailBeforePromo : void 0,
      is_wholesale_price: wholesaleActive
    };
  }

  // src/lib/catalog-slab-pricing.ts
  function clampPct2(n, lo = 0, hi = 100) {
    const v = Number(n);
    if (!Number.isFinite(v)) return 0;
    return Math.max(lo, Math.min(hi, v));
  }
  function clampMarginPct(n) {
    return clampPct2(n, 0, 1e3);
  }
  function applySlabMarginToBreakdown(b, marginPct) {
    const m = clampMarginPct(marginPct);
    if (m <= 0) return b;
    const factor = 1 + m / 100;
    const total = Math.round(b.total * factor);
    const taxable = b.taxable != null && Number.isFinite(b.taxable) ? Math.round(b.taxable * factor) : b.taxable;
    const gstAmt = taxable != null ? total - taxable : void 0;
    return {
      ...b,
      total,
      taxable,
      cgst: gstAmt != null ? gstAmt / 2 : b.cgst,
      sgst: gstAmt != null ? gstAmt / 2 : b.sgst,
      originalTotal: b.originalTotal != null && Number.isFinite(b.originalTotal) ? Math.round(b.originalTotal * factor) : b.originalTotal
    };
  }
  function parseResellerSlabSettings(raw) {
    if (!raw || typeof raw !== "object") return {};
    const o = raw;
    const tier = (key) => {
      const t = o[key];
      if (!t || typeof t !== "object") return void 0;
      const row = t;
      return {
        mc_discount_pct: clampPct2(row.mc_discount_pct, 0, 100),
        mc_gm_discount_pct: clampPct2(row.mc_gm_discount_pct, 0, 100),
        silver_rate_offset_per_g: Math.max(0, Number(row.silver_rate_offset_per_g) || 0),
        gold_rate_offset_per_g: Math.max(0, Number(row.gold_rate_offset_per_g) || 0),
        wastage_discount_pct: clampPct2(row.wastage_discount_pct, 0, 100),
        gift_discount_pct: clampPct2(row.gift_discount_pct, 0, 100),
        margin_pct: clampMarginPct(row.margin_pct)
      };
    };
    return {
      slab_r: tier("slab_r"),
      slab_r1: tier("slab_r1"),
      slab_w: tier("slab_w"),
      slab_f: tier("slab_f"),
      gold_slab_r: tier("gold_slab_r"),
      gold_slab_r1: tier("gold_slab_r1"),
      gold_slab_w: tier("gold_slab_w"),
      gold_slab_f: tier("gold_slab_f")
    };
  }
  function isGoldMetalType(metalType) {
    return String(metalType || "").toLowerCase().startsWith("gold");
  }
  function tierSettingsForSlab(settings, kind, metalType) {
    const gold = isGoldMetalType(metalType);
    if (kind === "slab_r") return (gold ? settings.gold_slab_r : settings.slab_r) ?? {};
    if (kind === "slab_r1") return (gold ? settings.gold_slab_r1 : settings.slab_r1) ?? {};
    if (kind === "slab_w") return (gold ? settings.gold_slab_w : settings.slab_w) ?? {};
    if (kind === "slab_f") return (gold ? settings.gold_slab_f : settings.slab_f) ?? {};
    return {};
  }
  function rateRow2(live, metalType) {
    const key = (metalType || "").toLowerCase();
    if (!live) return null;
    if (Array.isArray(live)) {
      return live.find(
        (r) => (r.metal_type || "").toLowerCase() === key
      ) ?? null;
    }
    if (typeof live === "object" && live !== null) {
      return live[key] ?? null;
    }
    return null;
  }
  function liveSilver999PerGram(rates) {
    const row = rateRow2(rates, "silver");
    if (!row) return 0;
    return Number(row.display_rate ?? row.sell_rate ?? 0) / 1e3;
  }
  function liveGold24PerGram(rates) {
    const row = rateRow2(rates, "gold");
    if (!row) return 0;
    return Number(row.display_rate ?? row.sell_rate ?? 0) / 10;
  }
  function catalogGoldSlabRRatePerGram(live, item, settings) {
    const liveRate = goldRateForItem(live, item);
    const offset = Math.max(0, Number(settings.gold_rate_offset_per_g) || 0);
    return Math.max(0, liveRate - offset);
  }
  function goldRateForItem(live, item) {
    const g24 = liveGold24PerGram(live);
    const g22Row = rateRow2(live, "gold_22k");
    const g18Row = rateRow2(live, "gold_18k");
    const g22 = g22Row && Number(g22Row.display_rate ?? g22Row.sell_rate) ? Number(g22Row.display_rate ?? g22Row.sell_rate) / 10 : g24 > 0 ? g24 * 0.916 : 0;
    const g18 = g18Row && Number(g18Row.display_rate ?? g18Row.sell_rate) ? Number(g18Row.display_rate ?? g18Row.sell_rate) / 10 : g24 > 0 ? g24 * 0.75 : 0;
    const p = purityPct(item);
    if (p >= 99 || p >= 99.5) return g24;
    if (p >= 90 && p <= 93 || Math.abs(p - 91.6) < 1.5) return g22;
    if (p >= 74 && p <= 76 || Math.abs(p - 75) < 1.5) return g18;
    if (g24 > 0 && p > 0) return g24 * (p / 100);
    return g24 || g22 || g18;
  }
  function silverEffectivePurity(purity) {
    return silverEffectivePurityPct(purity);
  }
  function resolveMcDiscountPct(item, settings) {
    if (isMcPerPiece(item.mc_type)) {
      return clampPct2(settings.mc_discount_pct, 0, 100);
    }
    const gm = settings.mc_gm_discount_pct;
    if (gm != null && Number.isFinite(Number(gm))) {
      return clampPct2(gm, 0, 100);
    }
    return clampPct2(settings.mc_discount_pct, 0, 100);
  }
  function mcBillingWeightGm(item) {
    return netWeight(item);
  }
  function mcPart(item, mcDiscountPct) {
    const val = Number(item.mc_rate ?? item.mc_value ?? 0) || 0;
    const wt = isMcPerPiece(item.mc_type) ? netWeight(item) : mcBillingWeightGm(item);
    const pcs = linePieceCount(item);
    const raw = isMcPerPiece(item.mc_type) ? val * pcs : wt * val * pcs;
    const disc = clampPct2(mcDiscountPct, 0, 100);
    return raw * (1 - disc / 100);
  }
  function stonePart(item) {
    return Number(item.stone_charges || 0) || 0;
  }
  function effectiveGoldWastagePct(item, wastageDiscountPts) {
    let w = resolveProductWastagePercent(item);
    if (w > 0 && wastageDiscountPts > 0) {
      w = snapWastagePercent(Math.max(0, w - clampPct2(wastageDiscountPts, 0, 100)));
    }
    return w;
  }
  function billableWithSlabWastage(item, wastageDiscountPct) {
    const net = netWeight(item);
    if (net <= 0) return net;
    let w = resolveProductWastagePercent(item);
    if (w > 0 && wastageDiscountPct > 0) {
      w = snapWastagePercent(Math.max(0, w - clampPct2(wastageDiscountPct, 0, 100)));
    }
    if (w > 0) return net * (1 + w / 100);
    const gross = Number(item.gross_weight ?? 0) || 0;
    if (gross > net) return gross;
    return net;
  }
  function resolveFineMetalRatePerG(item, rates, slab) {
    const metal = String(item.metal_type || "silver").toLowerCase();
    const isSilver = metal.startsWith("silver");
    if (slab.kind === "slab_r" && isSilver) {
      const live = liveSilver999PerGram(rates);
      const offset = Math.max(0, Number(slab.settings.silver_rate_offset_per_g) || 0);
      return Math.max(0, live - offset);
    }
    if (slab.kind === "slab_r" && metal.startsWith("gold")) {
      const live = goldRateForItem(rates, item);
      const offset = Math.max(0, Number(slab.settings.gold_rate_offset_per_g) || 0);
      return Math.max(0, live - offset);
    }
    if (slab.kind === "slab_r1" || slab.kind === "slab_w" || slab.kind === "slab_f") {
      if (isSilver) {
        const wr = Number(slab.wholesaleSilverRatePerG);
        if (Number.isFinite(wr) && wr > 0) return wr;
      } else if (metal.startsWith("gold")) {
        const wr = Number(slab.wholesaleGoldRatePerG);
        if (Number.isFinite(wr) && wr > 0) return wr;
      }
    }
    if (isSilver) return liveSilver999PerGram(rates);
    return goldRateForItem(rates, item);
  }
  function calculateBreakdownWithSlab(item, rates, gstRate, slab, wholesale, pricingOptions) {
    const gst = resolveItemGstRate(item, gstRate, pricingOptions);
    const kind = slab?.kind ?? "standard";
    if (!slab || kind === "standard") {
      return calculateBreakdown(item, rates, gst, wholesale ?? void 0, pricingOptions);
    }
    const settings = slab.allSettings ? tierSettingsForSlab(slab.allSettings, kind, item.metal_type) : slab.settings ?? {};
    const effectiveSlab = { ...slab, settings };
    const mcDisc = resolveMcDiscountPct(item, settings);
    const giftDisc = clampPct2(settings.gift_discount_pct, 0, 100);
    const finish = (b) => applySlabMarginToBreakdown(b, settings.margin_pct);
    if (isFixedPriceCatalogItem(item)) {
      const base = calculateBreakdown(item, rates, gst, null, pricingOptions);
      if (giftDisc <= 0) return finish(base);
      const total = Math.round(base.total * (1 - giftDisc / 100) * 100) / 100;
      return finish({
        ...base,
        total,
        originalTotal: base.total,
        discountPercent: giftDisc
      });
    }
    const metal = String(item.metal_type || "silver").toLowerCase();
    const isSilver = metal.startsWith("silver");
    const isGold = !isSilver && !metal.startsWith("diamond") && !isGiftingItem(item);
    if (!isGold && !isSilver) {
      return calculateBreakdown(item, rates, gst, wholesale ?? void 0, pricingOptions);
    }
    const netWt = netWeight(item);
    const purity = purityPct(item);
    const wastageDiscPts = clampPct2(settings.wastage_discount_pct, 0, 100);
    const wastageDiscForBillWt = kind === "slab_f" ? wastageDiscPts : 0;
    const goldWastageForBill = isGold ? effectiveGoldWastagePct(
      item,
      kind === "slab_w" || kind === "slab_f" ? wastageDiscPts : 0
    ) : 0;
    const billWt = isGold ? erpGoldBillableWeightGm(netWt, purity, goldWastageForBill) : kind === "slab_f" && wastageDiscForBillWt > 0 ? billableWithSlabWastage(item, wastageDiscForBillWt) : metalBillableWeight(item);
    const fineRate = resolveFineMetalRatePerG(item, rates, effectiveSlab);
    if (fineRate <= 0 || netWt <= 0 || billWt <= 0) {
      return calculateBreakdown(item, rates, gst, wholesale ?? void 0, pricingOptions);
    }
    const effPurity = isSilver ? silverEffectivePurity(purity) : 100;
    const metalRate = isGold ? fineRate : fineRate * (effPurity / 100);
    let metalPart;
    let mc;
    let stone2;
    let wastagePctVal = 0;
    let wastageAmount;
    let mcBeforeDiscount;
    const pcs = linePieceCount(item);
    if (isGold) {
      wastagePctVal = goldWastageForBill;
      metalPart = erpGoldMetalPartInr(netWt, purity, wastagePctVal, metalRate, pcs);
      const pureMetal = erpGoldMetalPartInr(netWt, purity, 0, metalRate, pcs);
      wastageAmount = Math.max(0, Math.round((metalPart - pureMetal) * 100) / 100);
      const mcRaw = Math.round(mcPart(item, 0));
      mc = mcDisc > 0 ? Math.round(mcRaw * (1 - mcDisc / 100)) : mcRaw;
      if (mcDisc > 0 && mcRaw > mc) mcBeforeDiscount = mcRaw;
      stone2 = Math.round(stonePart(item)) * pcs;
    } else {
      metalPart = metalRate * billWt * pcs;
      const mcRaw = mcPart(item, 0);
      mc = mcPart(item, mcDisc);
      if (mcDisc > 0 && mcRaw > mc) mcBeforeDiscount = Math.round(mcRaw);
      stone2 = stonePart(item) * pcs;
    }
    const baseRetail = metalPart + mc + stone2;
    const gstPct = gst;
    const categoryDisc = Number(item.discount_percentage || 0) || 0;
    if (categoryDisc > 0) {
      const totalBeforeDiscount2 = isGold ? goldStorefrontTotal(baseRetail, gstPct) : baseRetail * (1 + gstPct / 100);
      const total = totalBeforeDiscount2 * (1 - categoryDisc / 100);
      const gstAmt2 = totalBeforeDiscount2 - baseRetail;
      return finish({
        metal: metalPart,
        mc,
        stone: stone2,
        cgst: gstAmt2 / 2,
        sgst: gstAmt2 / 2,
        taxable: baseRetail,
        total,
        originalTotal: totalBeforeDiscount2,
        discountPercent: categoryDisc,
        rate_per_gram: metalRate,
        net_weight: netWt,
        billable_weight_gm: billWt,
        wastage_pct: isGold && wastagePctVal > 0 ? wastagePctVal : void 0,
        wastage_amount: wastageAmount
      });
    }
    const totalBeforeDiscount = isGold ? goldStorefrontTotal(baseRetail, gstPct) : Math.round(baseRetail * (1 + gstPct / 100));
    const gstAmt = totalBeforeDiscount - baseRetail;
    return finish({
      metal: metalPart,
      mc,
      stone: stone2,
      cgst: gstAmt / 2,
      sgst: gstAmt / 2,
      taxable: baseRetail,
      total: totalBeforeDiscount,
      rate_per_gram: metalRate,
      net_weight: netWt,
      billable_weight_gm: billWt,
      wastage_pct: isGold && wastagePctVal > 0 ? wastagePctVal : void 0,
      wastage_amount: wastageAmount,
      mc_before_discount: mcBeforeDiscount != null && mcBeforeDiscount > mc ? mcBeforeDiscount : void 0,
      mc_discount_pct: mcBeforeDiscount != null && mcBeforeDiscount > mc && mcDisc > 0 ? mcDisc : void 0
    });
  }

  // src/lib/erp-bill-metal-type.ts
  function invoiceMetalFamily(inv) {
    const u = inv.toUpperCase();
    if (u.includes("SILVER")) return "silver";
    if (u.includes("GOLD")) return "gold";
    return null;
  }
  function looksLikePurityMetalType(raw) {
    const s = raw.trim();
    if (!s) return false;
    if (/^925$|^92\.5$|^92,5$/i.test(s)) return true;
    const n = Number(s.replace(/,/g, ""));
    if (!Number.isFinite(n) || n <= 0) return false;
    if (n >= 37 && n <= 100) return true;
    if (n >= 370 && n <= 999) return true;
    return false;
  }
  function normalizeErpBillMetalType(line) {
    const raw = String(line.metal_type ?? "").trim();
    const lower = raw.toLowerCase();
    if (lower.startsWith("gold")) return lower.includes("jewellery") ? lower : "gold";
    if (lower.startsWith("silver")) return lower;
    if (lower.includes("gift")) return raw || "gift items";
    const fromInv = invoiceMetalFamily(String(line.invoice_item_name || ""));
    if (fromInv) return fromInv;
    const cat = String(line.manualCategory || "");
    if (cat === "gold_jewellery" || cat === "gold_articles" || cat === "bullion") return "gold";
    if (cat === "jewellery" || cat === "articles") return "silver";
    if (looksLikePurityMetalType(raw)) {
      const fam = invoiceMetalFamily(String(line.invoice_item_name || ""));
      return fam === "gold" ? "gold" : "silver";
    }
    return raw || "silver";
  }
  function withNormalizedErpMetalType(line) {
    const metal_type = normalizeErpBillMetalType(line);
    const isSilver = metal_type.startsWith("silver");
    const next = { ...line, metal_type };
    if (isSilver && line.gross_weight != null && Number(line.gross_weight) > 0) {
      const net = Number(line.originalWeightGm ?? line.weightGm ?? 0);
      const gross = Number(line.gross_weight);
      if (net > 0 && gross > net + 0.05) {
        ;
        next.gross_weight = null;
      }
    }
    if (metal_type === line.metal_type && next.gross_weight === line.gross_weight) return line;
    return next;
  }

  // src/lib/erp-slab-settings.ts
  var ERP_SLAB_KEYS = ["R", "R1", "W", "F", "Q"];
  var MC_FIELD_TO_SLAB = {
    mc_rate_slab_r: "R",
    mc_rate_slab_r1: "R1",
    mc_rate_slab_w: "W",
    mc_rate_slab_f: "F",
    metal_slab_r_pct: "R",
    metal_slab_r1_pct: "R1",
    metal_slab_w_pct: "W",
    metal_slab_f_pct: "F",
    wastage_pct_slab_r: "R",
    wastage_pct_slab_r1: "R1",
    wastage_pct_slab_w: "W",
    wastage_pct_slab_f: "F"
  };
  function shopShowsMcSlabFieldKey(fieldKey, settings) {
    const slab = MC_FIELD_TO_SLAB[fieldKey];
    if (!slab) return true;
    const enabled = settings?.enabled_keys?.length ? settings.enabled_keys : [...ERP_SLAB_KEYS];
    return enabled.includes(slab);
  }

  // src/lib/erp-mc-type-field.ts
  function normalizeMcTypeInput(raw) {
    const t = String(raw ?? "").trim().toLowerCase().replace(/\s+/g, "");
    if (!t) return null;
    if (t.includes("/pc") || t.includes("perpc") || t.includes("mcpc") || t.includes("piece")) {
      return "mc/pc";
    }
    if (t.includes("/gm") || t.includes("pergm") || t.includes("mcgm") || t === "mc") {
      return "mc/gm";
    }
    return "mc/gm";
  }
  function isMcPerGmBillingType(mcType) {
    return normalizeMcTypeInput(mcType) === "mc/gm";
  }

  // src/lib/erp-catalog-product.ts
  function resolveDesignFinishOptions(product) {
    const opts = (product?.finish_options || []).filter((o) => String(o.label || "").trim());
    if (opts.length < 2) return void 0;
    const multiSize = (product?.sizes?.length || 0) >= 2;
    if (multiSize) {
      const sizedMrp = (product?.sizes || []).map((s) => s.fixed_price).filter((p) => p != null && Number(p) > 0);
      if (sizedMrp.length >= 2) return void 0;
      const hasChargeOrMrp = opts.some(
        (o) => (Number(o.stone_charges) || 0) > 0 || o.fixed_price != null && Number(o.fixed_price) > 0
      );
      if (!hasChargeOrMrp) return void 0;
      const sig = new Set(
        opts.map((o) => `${String(o.label).trim().toUpperCase()}|${o.stone_charges}|${o.fixed_price ?? ""}`)
      );
      if (sig.size < 2) return void 0;
    }
    return opts;
  }
  function lineHasFinishPicker(line) {
    return (line.designFinishOptions?.length ?? 0) >= 2;
  }
  function isFixedMrpCatalogProduct(product, line) {
    if (!catalogProductUsesMrpPricing(product)) return false;
    const probe = {
      ...line,
      metal_type: product.metal_type ?? line.metal_type,
      manualCategory: line.manualCategory,
      mrpMode: line.mrpMode
    };
    return !shouldUseWeightSilverNotMrp(probe);
  }
  function clearFixedMrpMetalFields(patch) {
    return {
      ...patch,
      mc_rate: null,
      mc_rate_catalog: null,
      mc_type: null,
      wastage_pct: null,
      purity: null,
      weightGm: null,
      originalWeightGm: null,
      gross_weight: null,
      bag_wt: null,
      bags: null
    };
  }
  function catalogProductUsesMrpPricing(product) {
    const mt = String(product.metal_type || "").toLowerCase();
    if (isGiftingItem({ metal_type: mt })) return true;
    const hasWeight = (product.net_weight ?? 0) > 0 || (product.sizes || []).some((s) => (s.net_weight ?? 0) > 0);
    if (hasWeight && mt.startsWith("silver")) return false;
    return (product.fixed_price ?? 0) > 0;
  }
  function findCatalogProduct(catalog, name) {
    const q = name.trim().toUpperCase();
    if (!q || !catalog?.length) return null;
    return catalog.find((p) => p.name.trim().toUpperCase() === q) ?? null;
  }
  function isGoldStockLine(line) {
    if (line.stock_piece_id != null) return true;
    const metal = String(line.metal_type || "").toLowerCase();
    return metal.startsWith("gold") && !line.manualEntry;
  }
  function shouldKeepCatalogWeights(line, mrpMode) {
    if (isGoldStockLine(line)) return true;
    if (mrpMode) return true;
    return false;
  }
  function patchLineFromCatalogProduct(line, product) {
    const mrpMode = catalogProductUsesMrpPricing(product);
    const fixedMrp = isFixedMrpCatalogProduct(product, line);
    const patch = {
      name: product.name,
      imageUrl: product.image_url ?? line.imageUrl ?? null,
      mc_rate: fixedMrp ? null : product.mc_rate ?? line.mc_rate,
      mc_rate_catalog: fixedMrp ? null : product.mc_rate ?? line.mc_rate_catalog ?? line.mc_rate,
      mc_type: fixedMrp ? null : normalizeMcTypeInput(product.mc_type) ?? line.mc_type,
      wastage_pct: fixedMrp ? null : product.wastage_pct ?? line.wastage_pct,
      purity: fixedMrp ? null : product.purity ?? line.purity,
      metal_type: line.manualCategory === "gift" ? null : product.metal_type ?? line.metal_type ?? "silver",
      fixed_price: product.fixed_price ?? line.fixed_price,
      designSizeOptions: (product.sizes || []).length ? (product.sizes || []).map((s) => ({
        size_label: s.size_label,
        fixed_price_mrp: s.fixed_price ?? null
      })) : void 0,
      designBoxOptions: (product.box_options?.length || 0) >= 2 ? product.box_options : void 0,
      designFinishOptions: resolveDesignFinishOptions(product),
      size: null,
      /** Weight stays blank for silver weight-based lines so the cashier enters net wt. */
      weightGm: null,
      originalWeightGm: null,
      gross_weight: null,
      box_charges: (product.box_options?.length || 0) >= 2 ? null : product.box_options?.[0]?.box_charges ?? 0,
      packaging_label: (product.box_options?.length || 0) >= 2 ? null : void 0,
      finish_label: (product.finish_options?.length || 0) >= 2 ? null : void 0,
      stone_charges: product.stone_charges ?? 0,
      mrpMode: mrpMode || void 0
    };
    const multiFinish = resolveDesignFinishOptions(product) != null;
    if (multiFinish) {
      patch.fixed_price = null;
      patch.unitInr = null;
      patch.mrpListPrice = null;
      patch.mrpMode = true;
    }
    if (product.sizes?.length === 1) {
      const s = product.sizes[0];
      patch.size = s.size_label;
      if (shouldKeepCatalogWeights(line, mrpMode) && s.net_weight != null) {
        patch.weightGm = s.net_weight;
        patch.originalWeightGm = s.net_weight;
      }
      if (shouldKeepCatalogWeights(line, mrpMode) && s.gross_weight != null) {
        patch.gross_weight = s.gross_weight;
      }
      if (!fixedMrp) {
        if (s.mc_rate != null) {
          patch.mc_rate = s.mc_rate;
          patch.mc_rate_catalog = s.mc_rate;
        }
        if (s.mc_type) patch.mc_type = s.mc_type;
        if (s.wastage_pct != null) patch.wastage_pct = s.wastage_pct;
        if (s.purity != null) patch.purity = s.purity;
      }
      if (s.fixed_price != null) {
        const sizeWt = Number(s.net_weight ?? 0) || 0;
        const silverWeightSku = !catalogProductUsesMrpPricing(product) && String(product.metal_type || "").toLowerCase().startsWith("silver") && sizeWt > 0;
        if (!silverWeightSku) {
          patch.fixed_price = s.fixed_price;
          patch.mrpListPrice = s.fixed_price;
          patch.mrpMode = true;
        }
      }
      if (s.mc_rate_slab_r != null) patch.mc_rate_slab_r = s.mc_rate_slab_r;
      if (s.mc_rate_slab_r1 != null) patch.mc_rate_slab_r1 = s.mc_rate_slab_r1;
      if (s.mc_rate_slab_w != null) patch.mc_rate_slab_w = s.mc_rate_slab_w;
      if (s.mc_rate_slab_f != null) patch.mc_rate_slab_f = s.mc_rate_slab_f;
    }
    if (product.finish_options?.length === 1) {
      const f = product.finish_options[0];
      patch.stone_charges = f.stone_charges ?? 0;
      patch.finish_label = f.label;
      if (f.fixed_price != null) {
        patch.mrpListPrice = f.fixed_price;
        patch.mrpMode = true;
      }
    }
    if (product.box_options?.length === 1) {
      const b = product.box_options[0];
      patch.box_charges = b.box_charges ?? 0;
      patch.packaging_label = b.label;
    }
    if (patch.mrpMode && patch.fixed_price != null && patch.mrpListPrice == null) {
      patch.mrpListPrice = Number(patch.fixed_price);
    }
    if (fixedMrp) {
      return clearFixedMrpMetalFields(patch);
    }
    return patch;
  }
  function nextFieldAfterCatalogProduct(product) {
    if ((product.sizes?.length || 0) > 1) return "size";
    return nextFieldAfterCatalogSize(product);
  }
  function catalogProductNeedsFinishPick(product) {
    return resolveDesignFinishOptions(product) != null;
  }
  function findDesignOptionLabel(options, label) {
    const q = label.trim().toUpperCase();
    if (!q || !options?.length) return void 0;
    return options.find((o) => o.label.trim().toUpperCase() === q);
  }
  function nextFieldAfterCatalogSize(product) {
    if (catalogProductUsesMrpPricing(product)) {
      if (catalogProductNeedsFinishPick(product)) return "stone_charges";
      if ((product.box_options?.length || 0) >= 2) return "box_charges";
      return "qty";
    }
    if (catalogProductNeedsFinishPick(product)) return "stone_charges";
    return "weightGm";
  }
  function patchLineFromCatalogSize(line, product, sizeLabel) {
    const hit = product.sizes?.find((s) => s.size_label === sizeLabel);
    if (!hit) return { size: sizeLabel || null };
    const mrp = catalogProductUsesMrpPricing(product);
    const fixedMrp = isFixedMrpCatalogProduct(product, line);
    const keepWt = shouldKeepCatalogWeights(line, mrp);
    const base = {
      size: sizeLabel,
      weightGm: keepWt ? hit.net_weight ?? line.weightGm : null,
      originalWeightGm: keepWt ? hit.net_weight ?? line.originalWeightGm : null,
      gross_weight: keepWt ? hit.gross_weight ?? line.gross_weight : null,
      fixed_price: hit.fixed_price ?? line.fixed_price,
      box_charges: hit.box_charges ?? line.box_charges,
      ...mrp && hit.fixed_price != null ? {
        mrpListPrice: Number(hit.fixed_price),
        mrpMode: true,
        fixed_price: hit.fixed_price,
        unitInr: line.unitInr ?? hit.fixed_price
      } : {}
    };
    if (fixedMrp) {
      return clearFixedMrpMetalFields(base);
    }
    return {
      ...base,
      mc_rate: hit.mc_rate ?? line.mc_rate,
      mc_rate_catalog: hit.mc_rate ?? line.mc_rate_catalog ?? line.mc_rate,
      mc_type: hit.mc_type ?? line.mc_type,
      wastage_pct: hit.wastage_pct ?? line.wastage_pct,
      purity: hit.purity ?? line.purity,
      mc_rate_slab_r: hit.mc_rate_slab_r ?? line.mc_rate_slab_r,
      mc_rate_slab_r1: hit.mc_rate_slab_r1 ?? line.mc_rate_slab_r1,
      mc_rate_slab_w: hit.mc_rate_slab_w ?? line.mc_rate_slab_w,
      mc_rate_slab_f: hit.mc_rate_slab_f ?? line.mc_rate_slab_f
    };
  }

  // src/lib/erp-metal-slab-field.ts
  function billingShowsMcSlabRColumn(slab) {
    return slab === "R" || isRetailQuoteSlab(slab);
  }
  function metalSlabPctStorageKey(slab) {
    if (slab === "R1") return "metal_slab_r1_pct";
    if (slab === "W") return "metal_slab_w_pct";
    if (slab === "F") return "metal_slab_f_pct";
    return "metal_slab_r_pct";
  }
  function metalSlabPctUiFromStorage(raw) {
    if (raw == null || raw === "") return null;
    const n = typeof raw === "number" ? raw : Number(String(raw).replace(/,/g, "").trim());
    if (!Number.isFinite(n)) return null;
    if (n > 0 && n <= 1) return Math.round(n * 1e4) / 100;
    return n;
  }
  function readMetalSlabPct(line, slab) {
    const key = metalSlabPctStorageKey(slab);
    const ui = metalSlabPctUiFromStorage(line[key]);
    return ui != null ? ui : "";
  }
  function metalSlabPctMultiplier(line, slab) {
    const ui = readMetalSlabPct(line, slab);
    if (ui === "" || ui <= 0) return null;
    return ui / 100;
  }
  function erpLineNetWeightGm(line, slab = "R") {
    const metal = String(line.metal_type || "").toLowerCase();
    const og = Number(line.originalWeightGm);
    const wg = Number(line.weightGm ?? 0);
    const hasOg = Number.isFinite(og) && og > 0;
    const hasWg = Number.isFinite(wg) && wg > 0;
    if (normalizeErpBillMetalType(line).startsWith("silver")) {
      const gross = Number(line.gross_weight ?? 0);
      if (hasOg && hasWg) {
        const lo = Math.min(og, wg);
        if (Number.isFinite(gross) && gross > lo + 0.05 && Math.abs(og - gross) < 0.05) {
          return wg;
        }
        return lo;
      }
      if (hasWg) return wg;
      if (hasOg) return og;
      return 0;
    }
    const mult = metalSlabPctMultiplier(line, slab);
    if (mult != null && mult > 0 && mult < 1) {
      if (hasOg && hasWg) {
        const billFromOg = Math.round(og * mult * 1e3) / 1e3;
        if (Math.abs(billFromOg - wg) <= 0.05 || og >= wg * 0.99) return og;
        return Math.round(wg / mult * 1e3) / 1e3;
      }
      if (hasOg) return og;
      if (hasWg) return Math.round(wg / mult * 1e3) / 1e3;
    }
    if (hasOg && hasWg) return Math.min(og, wg);
    if (hasOg) return og;
    return hasWg ? wg : 0;
  }
  function formatMetalSlabPctForDisplay(line, slab) {
    const key = metalSlabPctStorageKey(slab);
    const raw = line[key];
    if (raw == null || raw === "") return "";
    const s = String(raw).trim();
    if (!s) return "";
    if (s.includes("%")) return s;
    const n = Number(s);
    if (!Number.isFinite(n)) return s;
    if (n > 0 && n <= 1) return `${Math.round(n * 1e3) / 10}%`;
    return `${n}%`;
  }
  function lineHasMetalSlabPctInput(line, slab) {
    return formatMetalSlabPctForDisplay(line, slab) !== "";
  }
  function isManualGridFieldVisible(field, line, rateSlab = "R", shopSlabs) {
    if (line.manualCategory === "shipping") {
      return field === "fixed_price" || field === "qty" || field === "name";
    }
    if (line.manualCategory === "old") {
      const allowed = /* @__PURE__ */ new Set([
        "name",
        "weightGm",
        "oldDustStoneGm",
        "gross_weight",
        "oldExchangePct",
        "ratePerGram",
        "invoice_item_name"
      ]);
      return allowed.has(field);
    }
    if (field === "mc_rate_slab_r" || field === "mc_rate_slab_r1" || field === "mc_rate_slab_w" || field === "mc_rate_slab_f") {
      if (line.manualEntry) return false;
      if (shopSlabs && !shopShowsMcSlabFieldKey(field, shopSlabs)) return false;
      if (field === "mc_rate_slab_r" && !billingShowsMcSlabRColumn(rateSlab)) return false;
      if (field === "mc_rate_slab_r1" && rateSlab !== "R1" && rateSlab !== "W" && rateSlab !== "F") return false;
      if (field === "mc_rate_slab_w" && rateSlab !== "W") return false;
      if (field === "mc_rate_slab_f" && rateSlab !== "F") return false;
    }
    if (field === "ratePerGram" || field === "metal_type") {
      if (shouldUseWeightSilverNotMrp(line)) return true;
      if (line.manualCategory === "gift" || line.mrpMode) return false;
    }
    if (field === "box_charges") return (line.designBoxOptions?.length ?? 0) >= 2;
    if (field === "stone_charges") return lineHasFinishPicker(line);
    if (field === "fixed_price_r") {
      if (erpSlabUsesWholesaleMetal(rateSlab)) return false;
      return line.manualCategory === "gift" || !!line.mrpMode;
    }
    return true;
  }
  function nextVisibleManualEntryField(current, line, order, rateSlab = "R") {
    const idx = order.indexOf(current);
    if (idx < 0) return null;
    for (let i = idx + 1; i < order.length; i += 1) {
      const key = order[i];
      if (isManualGridFieldVisible(key, line, rateSlab)) return key;
    }
    return null;
  }

  // src/lib/erp-piece-slab-pricing.ts
  function parseMetalSlabFraction(raw) {
    if (raw == null || raw === "") return 1;
    const n = Number(raw);
    if (!Number.isFinite(n)) return 1;
    if (n > 1) return Math.min(1, Math.max(0, n / 100));
    if (n > 0 && n <= 1) return n;
    return 1;
  }
  function lineHasPieceSlabFields(line) {
    return line.mc_rate_slab_r != null || line.mc_rate_slab_r1 != null || line.mc_rate_slab_w != null || line.mc_rate_slab_f != null || line.metal_slab_r_pct != null || line.metal_slab_r1_pct != null || line.metal_slab_w_pct != null || line.metal_slab_f_pct != null;
  }
  function pieceSlabMcRate(line, slab) {
    if (slab === "Q") {
      if (line.mc_rate_slab_r != null && Number.isFinite(Number(line.mc_rate_slab_r))) {
        return Number(line.mc_rate_slab_r);
      }
      return line.mc_rate ?? null;
    }
    if (slab === "R") {
      if (line.mc_rate_slab_r != null && Number.isFinite(Number(line.mc_rate_slab_r))) {
        return Number(line.mc_rate_slab_r);
      }
      return null;
    }
    if (slab === "R1") {
      if (line.mc_rate_slab_r1 != null && Number.isFinite(Number(line.mc_rate_slab_r1))) {
        return Number(line.mc_rate_slab_r1);
      }
      return null;
    }
    if (slab === "W") {
      if (line.mc_rate_slab_w != null && Number.isFinite(Number(line.mc_rate_slab_w))) {
        return Number(line.mc_rate_slab_w);
      }
      return null;
    }
    if (slab === "F") {
      if (line.mc_rate_slab_f != null && Number.isFinite(Number(line.mc_rate_slab_f))) {
        return Number(line.mc_rate_slab_f);
      }
      return null;
    }
    return null;
  }
  function pieceSlabMetalFraction(line, slab) {
    if (slab === "Q") {
      return parseMetalSlabFraction(line.metal_slab_r_pct ?? 1);
    }
    if (slab === "R1") {
      return parseMetalSlabFraction(line.metal_slab_r1_pct ?? line.metal_slab_r_pct ?? 1);
    }
    if (slab === "W") {
      return parseMetalSlabFraction(line.metal_slab_w_pct ?? line.metal_slab_r1_pct ?? line.metal_slab_r_pct ?? 1);
    }
    if (slab === "F") {
      return parseMetalSlabFraction(line.metal_slab_f_pct ?? line.metal_slab_w_pct ?? 1);
    }
    return parseMetalSlabFraction(line.metal_slab_r_pct ?? 1);
  }
  function pieceSlabBillableWeight(line, slab) {
    const net = erpLineNetWeightGm(line, slab);
    if (net <= 0) return 0;
    if (normalizeErpBillMetalType(line).startsWith("silver")) return net;
    const frac = pieceSlabMetalFraction(line, slab);
    return Math.round(net * frac * 1e3) / 1e3;
  }
  function resolveErpSilverMetalRatePerG(slab, silverPerG, wholesaleSilver, silverRateOffsetPerG = 0) {
    const offset = Math.max(0, Number(silverRateOffsetPerG) || 0);
    if (slab === "R") return Math.max(0, silverPerG - offset);
    const wh = wholesaleSilver ?? silverPerG;
    return Math.max(0, wh);
  }
  function resolveErpLineSilverMetalRatePerG(line, slab, silverPerG, wholesaleSilver, silverRateOffsetPerG = 0) {
    const rowRate = Number(line.ratePerGram);
    if (line.rateLocked && Number.isFinite(rowRate) && rowRate > 0) return rowRate;
    const slabRate = resolveErpSilverMetalRatePerG(
      slab,
      silverPerG,
      wholesaleSilver,
      silverRateOffsetPerG
    );
    if (slab === "R" && Number.isFinite(rowRate) && rowRate > 0) return rowRate;
    return slabRate;
  }
  function applyPieceSlabToLine(line, slab) {
    if (!lineHasPieceSlabFields(line)) return line;
    const net = erpLineNetWeightGm(line, slab) || null;
    const isSilver = normalizeErpBillMetalType(line).startsWith("silver");
    const billWt = isSilver ? net : pieceSlabBillableWeight(line, slab);
    return {
      ...line,
      originalWeightGm: net,
      weightGm: billWt
    };
  }
  function computeErpPieceSlabBreakdown(line, slab, silverPerG, wholesaleSilver, gstPct = 3, silverRateOffsetPerG = 0, mcDiscountPct = 0, effectiveMcPerUnit) {
    const netWt = erpLineNetWeightGm(line, slab);
    const isSilver = normalizeErpBillMetalType(line).startsWith("silver");
    const billWt = isSilver ? netWt : pieceSlabBillableWeight(line, slab);
    const metalRate = resolveErpLineSilverMetalRatePerG(
      line,
      slab,
      silverPerG,
      wholesaleSilver,
      silverRateOffsetPerG
    );
    const mcRate = effectiveMcPerUnit != null && Number(effectiveMcPerUnit) > 0 ? Number(effectiveMcPerUnit) : Number(pieceSlabMcRate(line, slab) ?? 0) || 0;
    const qty = Math.max(1, Number(line.qty) || 1);
    const stone2 = Number(line.stone_charges || 0) || 0;
    const box = Number(line.box_charges || 0) || 0;
    const mcGm = !isMcPerPiece(line.mc_type);
    let metalPart;
    let mc;
    const wastPct = erpSilverBillWastagePct(line);
    const mcWt = mcGm && wastPct > 0 ? Math.round(netWt * (1 + wastPct / 100) * 1e3) / 1e3 : netWt;
    const mcDisc = Math.max(0, Math.min(100, Number(mcDiscountPct) || 0));
    const skipTierDisc = effectiveMcPerUnit != null && Number(effectiveMcPerUnit) > 0;
    if (mcGm) {
      metalPart = Math.round(metalRate * billWt * qty);
      mc = Math.round(mcRate * mcWt * qty * 100) / 100;
      if (!skipTierDisc && mcDisc > 0) mc = Math.round(mc * (1 - mcDisc / 100) * 100) / 100;
    } else {
      metalPart = Math.round(metalRate * billWt * qty);
      const mcRaw = Math.round(mcRate * qty * 100) / 100;
      mc = !skipTierDisc && mcDisc > 0 ? Math.round(mcRaw * (1 - mcDisc / 100) * 100) / 100 : mcRaw;
    }
    const taxable = metalPart + mc + stone2 + box;
    const total = Math.round(taxable * (1 + gstPct / 100));
    const gstAmt = total - taxable;
    return {
      metal: metalPart,
      mc,
      stone: stone2,
      cgst: gstAmt / 2,
      sgst: gstAmt / 2,
      taxable,
      total,
      rate_per_gram: metalRate,
      net_weight: netWt,
      billable_weight_gm: billWt
    };
  }

  // src/lib/erp-gift-mrp-pricing.ts
  function resolveGiftMrpListPrice(line) {
    const stored = Number(line.mrpListPrice);
    if (Number.isFinite(stored) && stored > 0) return stored;
    const wt = Number(line.originalWeightGm ?? line.weightGm ?? 0) || 0;
    if (line.manualCategory === "gift" || line.mrpMode) {
      const fixed2 = Number(line.fixed_price ?? line.unitInr ?? 0);
      return Number.isFinite(fixed2) && fixed2 > 0 ? fixed2 : 0;
    }
    const inv = String(line.invoice_item_name || "").toUpperCase();
    const item = lineToItem(line);
    const fixedPriceGift = isFixedPriceCatalogItem(item) && wt <= 0;
    if (!fixedPriceGift && !inv.includes("GIFT ITEM")) return 0;
    const fixed = Number(line.fixed_price ?? line.unitInr ?? 0);
    return Number.isFinite(fixed) && fixed > 0 ? fixed : 0;
  }
  function giftMrpDiscountPct(slab, slabSettings) {
    if (isRetailQuoteSlab(slab)) return 0;
    const clamp = (n) => Math.max(0, Math.min(100, Number(n) || 0));
    const own = clamp(tierSettingsForSlab(slabSettings, erpSlabToKind(slab), "gifting").gift_discount_pct);
    if (slab === "F" && own === 0) {
      return clamp(tierSettingsForSlab(slabSettings, "slab_w", "gifting").gift_discount_pct);
    }
    return own;
  }
  function giftMrpSlabPrice(mrp, slab, slabSettings) {
    const m = Number(mrp);
    if (!Number.isFinite(m) || m <= 0) return 0;
    const baseInclGst = giftCatalogMrpInclGst(m);
    const disc = giftMrpDiscountPct(slab, slabSettings);
    return Math.round(baseInclGst * (1 - disc / 100) * 100) / 100;
  }
  function applyGiftMrpPieceRate(line, slab, slabSettings) {
    if (line.manualCategory === "shipping") return line;
    if (shouldUseWeightSilverNotMrp(line)) {
      return { ...line, mrpMode: false, mrpListPrice: null, unitInr: null };
    }
    const list = resolveGiftMrpListPrice(line);
    if (list <= 0) return line;
    const slabPrice = giftMrpSlabPrice(list, slab, slabSettings);
    return {
      ...line,
      mrpListPrice: list,
      fixed_price: slabPrice,
      unitInr: slabPrice,
      mrpMode: true
    };
  }

  // src/lib/erp-old-exchange-pricing.ts
  function isOldExchangeManualLine(line) {
    return !!line.manualEntry && line.manualCategory === "old";
  }
  function deriveOldExchangeGrossWeight(line) {
    const weight = Number(line.weightGm ?? line.originalWeightGm);
    if (!Number.isFinite(weight) || weight < 0) return null;
    const dust = Number(line.oldDustStoneGm ?? 0);
    const dustAmt = Number.isFinite(dust) && dust > 0 ? dust : 0;
    return Math.max(0, Math.round((weight - dustAmt) * 1e3) / 1e3);
  }
  function computeOldExchangeGrossAmount(line) {
    const grossWt = deriveOldExchangeGrossWeight(line) ?? (Number(line.gross_weight) > 0 ? Number(line.gross_weight) : 0);
    const pct = Number(line.oldExchangePct);
    const rate = Number(line.ratePerGram);
    if (grossWt <= 0 || !Number.isFinite(pct) || pct <= 0 || !Number.isFinite(rate) || rate <= 0) {
      return 0;
    }
    return Math.round(grossWt * (pct / 100) * rate * 100) / 100;
  }
  function computeOldExchangeLineTotalInr(line) {
    const amt = computeOldExchangeGrossAmount(line);
    return amt > 0 ? -amt : 0;
  }
  function computeOldExchangeBreakdown(line) {
    const total = computeOldExchangeLineTotalInr(line);
    const credit = Math.abs(total);
    return {
      metal: 0,
      mc: 0,
      stone: 0,
      cgst: 0,
      sgst: 0,
      taxable: -credit,
      total
    };
  }

  // src/lib/erp-mc-slab-effective.ts
  function slabToKind(slab) {
    if (slab === "R1") return "slab_r1";
    if (slab === "W") return "slab_w";
    if (slab === "F") return "slab_f";
    if (slab === "Q") return "standard";
    return "slab_r";
  }
  function clampPct3(n) {
    return Math.max(0, Math.min(100, Number(n) || 0));
  }
  function roundMc(n) {
    return Math.round(n * 100) / 100;
  }
  function skipCatalogMcPcDiscount(line) {
    return line.manualCategory === "gift" || line.manualCategory === "shipping";
  }
  function erpCatalogMcPerUnit(line) {
    const cat = Number(line.mc_rate_catalog ?? 0);
    if (Number.isFinite(cat) && cat > 0) return cat;
    const mc = Number(line.mc_rate ?? 0);
    if (Number.isFinite(mc) && mc > 0) return mc;
    return 0;
  }
  function erpTierMcDiscountPct(line, slab, slabSettings) {
    if (!slabSettings || skipCatalogMcPcDiscount(line)) return 0;
    const tier = tierSettingsForSlab(slabSettings, slabToKind(slab), line.metal_type || "silver");
    if (isMcPerGmBillingType(line.mc_type)) {
      return clampPct3(tier.mc_gm_discount_pct ?? 0);
    }
    if (isMcPerPiece(line.mc_type)) {
      return clampPct3(tier.mc_discount_pct);
    }
    return 0;
  }
  function pieceMcFieldForSlab(slab) {
    if (slab === "R1") return "mc_rate_slab_r1";
    if (slab === "W") return "mc_rate_slab_w";
    if (slab === "F") return "mc_rate_slab_f";
    return "mc_rate_slab_r";
  }
  function explicitPieceSlabMcPerUnit(line, slab) {
    if (slab === "Q") {
      const r = line.mc_rate_slab_r;
      if (r != null && Number.isFinite(Number(r)) && Number(r) > 0) return Number(r);
      return null;
    }
    const field = pieceMcFieldForSlab(slab);
    const v = line[field];
    if (v != null && Number.isFinite(Number(v)) && Number(v) > 0) return Number(v);
    return null;
  }
  function erpEffectiveMcPerUnit(line, slab, slabSettings) {
    if (skipCatalogMcPcDiscount(line)) {
      const base = Number(line.mc_rate ?? 0) || erpCatalogMcPerUnit(line);
      return base > 0 ? roundMc(base) : 0;
    }
    const explicit = explicitPieceSlabMcPerUnit(line, slab);
    if (explicit != null) return roundMc(explicit);
    const catalog = erpCatalogMcPerUnit(line);
    if (catalog <= 0) return 0;
    const pct = erpTierMcDiscountPct(line, slab, slabSettings);
    if (pct <= 0) return roundMc(catalog);
    return roundMc(catalog * (1 - pct / 100));
  }

  // src/lib/erp-manual-as-line-pricing.ts
  var GST_PCT = 3;
  function isManualArticlesOrJewelleryLine(line) {
    if (!line.manualEntry) return false;
    return line.manualCategory === "articles" || line.manualCategory === "jewellery" || line.manualCategory === "gold_jewellery" || line.manualCategory === "bullion";
  }
  function manualMcDiscountPerUnit(line, slab) {
    if (!line.manualEntry) return 0;
    if (slab === "W" || slab === "F" || isRetailQuoteSlab(slab)) return 0;
    const slabMc = pieceSlabMcRate(line, slab);
    if (slabMc != null && Number(slabMc) > 0) return 0;
    const field = mcSlabFieldForBillingSlab(slab);
    const v = Number(line[field] ?? 0);
    return Number.isFinite(v) && v > 0 ? v : 0;
  }
  function manualEffectiveMcRatePerUnit(line, slab, slabSettings) {
    if (!skipCatalogMcPcDiscount(line)) {
      const eff = erpEffectiveMcPerUnit(line, slab, slabSettings);
      if (eff > 0) return eff;
    }
    const slabMc = pieceSlabMcRate(line, slab);
    if (slabMc != null && Number(slabMc) > 0 && !line.manualEntry) return Number(slabMc);
    const base = Number(line.mc_rate ?? 0) || 0;
    if (base <= 0) return 0;
    const disc = manualMcDiscountPerUnit(line, slab);
    return disc > 0 ? Math.max(0, base - disc) : base;
  }
  function manualLineAsItemForGoldRate(line) {
    return {
      metal_type: line.metal_type || "gold",
      purity: line.purity ?? 916
    };
  }
  function resolveManualRowRatePerG(line, slab, silverPerG, goldPerG, wholesaleSilver, wholesaleGold, displayRates, slabSettings) {
    const rowRate = Number(line.ratePerGram);
    if (line.rateLocked && Number.isFinite(rowRate) && rowRate > 0) return rowRate;
    const metal = String(line.metal_type || "silver").toLowerCase();
    if (metal.startsWith("gold")) {
      if (erpSlabUsesWholesaleMetal(slab)) {
        const wh = Number(wholesaleGold ?? goldPerG) || 0;
        return wh > 0 ? wh : goldPerG > 0 ? goldPerG : 0;
      }
      if (displayRates && slabSettings) {
        const kind = erpSlabToKind(slab);
        const tier = tierSettingsForSlab(slabSettings, kind, line.metal_type);
        const item = manualLineAsItemForGoldRate(line);
        const r = catalogGoldSlabRRatePerGram(displayRates, item, tier);
        if (r > 0) return r;
      }
      return goldPerG > 0 ? goldPerG : 0;
    }
    if (erpSlabUsesWholesaleMetal(slab)) {
      const wh = Number(wholesaleSilver ?? silverPerG) || 0;
      return wh > 0 ? wh : silverPerG > 0 ? silverPerG : 0;
    }
    if (Number.isFinite(rowRate) && rowRate > 0) return rowRate;
    if (slabSettings) {
      const kind = erpSlabToKind(slab);
      const tier = tierSettingsForSlab(slabSettings, kind, line.metal_type);
      const offset = slab === "R" ? Math.max(0, Number(tier.silver_rate_offset_per_g) || 0) : 0;
      return resolveErpSilverMetalRatePerG(slab, silverPerG, wholesaleSilver, offset);
    }
    return silverPerG > 0 ? silverPerG : 0;
  }
  function manualSilverRateDiscountInr(line, slab, billedWt, lineRate, silverPerG) {
    if (slab !== "R") return 0;
    if (Number(line.ratePerGram) > 0) return 0;
    if (lineHasMetalSlabPctInput(line, slab)) return 0;
    if (billedWt <= 0 || silverPerG <= 0 || lineRate <= 0) return 0;
    if (silverPerG <= lineRate) return 0;
    return Math.round((silverPerG - lineRate) * billedWt);
  }
  function computeManualAsLineBreakdown(line, slab, silverPerG = 0, goldPerG = 0, wholesaleSilver, wholesaleGold, gstPct = GST_PCT, slabSettings, displayRates) {
    const netWt = erpLineNetWeightGm(line, slab) || 0;
    if (netWt <= 0) {
      return { metal: 0, mc: 0, stone: 0, cgst: 0, sgst: 0, taxable: 0, total: 0 };
    }
    const metalKey = String(line.metal_type || "silver").toLowerCase();
    const isGold = metalKey.startsWith("gold");
    const wastPct = isGold ? Number(line.wastage_pct ?? 0) || 0 : erpSilverBillWastagePct(line);
    const metalMult = metalSlabPctMultiplier(line, slab);
    const wholesaleMetalSlab = erpSlabUsesWholesaleMetal(slab);
    const useMetalSlabMult = wholesaleMetalSlab && metalMult != null && metalMult > 0 && !isGold;
    const isSilver = metalKey.startsWith("silver");
    let billedWt = netWt;
    if (isGold) {
      const purityVal = purityPct(manualLineAsItemForGoldRate(line));
      billedWt = erpGoldBillableWeightGm(netWt, purityVal, wastPct);
    } else if (isSilver) {
      if (wastPct > 0) billedWt = netWt * (1 + wastPct / 100);
    } else if (useMetalSlabMult) {
      billedWt = netWt * metalMult;
    } else if (wastPct > 0) {
      billedWt = netWt * (1 + wastPct / 100);
    }
    const rate = resolveManualRowRatePerG(
      line,
      slab,
      silverPerG,
      goldPerG,
      wholesaleSilver,
      wholesaleGold,
      displayRates,
      slabSettings
    );
    const pcs = Math.max(1, Number(line.qty) || 1);
    let metalCost = 0;
    if (rate > 0) {
      if (isGold && wholesaleMetalSlab) {
        const purityVal = purityPct(manualLineAsItemForGoldRate(line));
        metalCost = erpGoldMetalPartInr(netWt, purityVal, wastPct, rate, pcs);
      } else {
        metalCost = billedWt * rate * pcs;
      }
    }
    const catalogMc = erpCatalogMcPerUnit(line);
    const perGm = isMcPerGmBillingType(line.mc_type);
    const baseMcRate = perGm ? Number(line.mc_rate ?? catalogMc) || 0 : catalogMc;
    const effMcRate = manualEffectiveMcRatePerUnit(line, slab, slabSettings);
    let mcWt = netWt;
    if (perGm) {
      if (isGold || isSilver) {
        mcWt = wastPct > 0 && !isSilver ? billedWt : netWt;
      } else if (metalMult != null && metalMult > 0) {
        mcWt = netWt;
      } else if (wastPct > 0) {
        mcWt = billedWt;
      } else {
        mcWt = netWt;
      }
    }
    const totalMcBase = perGm ? mcWt * baseMcRate * pcs : pcs * baseMcRate;
    const totalMc = perGm ? mcWt * effMcRate * pcs : pcs * effMcRate;
    const fixedBase = Number(line.fixed_price ?? 0) || 0;
    const fixedR = Number(line.fixed_price_r ?? 0) || 0;
    let fixedTotal = fixedBase;
    if (line.mrpMode || line.manualCategory === "gift") {
      const baseTot = fixedBase * pcs;
      fixedTotal = fixedR > 0 ? fixedR * pcs : baseTot;
    }
    const box = Number(line.box_charges ?? 0) || 0;
    const stone2 = Number(line.stone_charges ?? 0) || 0;
    const metalDisc = manualSilverRateDiscountInr(line, slab, billedWt, rate, silverPerG);
    const mcDisc = Math.max(0, Math.round(totalMcBase - totalMc));
    const baseSubtotal = metalCost + totalMc + fixedTotal + box + stone2;
    const netSubtotal = Math.max(0, baseSubtotal - metalDisc);
    const taxable = Math.round(netSubtotal);
    const total = gstPct > 0 ? Math.round(taxable * (1 + gstPct / 100)) : taxable;
    const gstRounded = total - taxable;
    const mcBefore = catalogMc > effMcRate && totalMcBase > totalMc ? Math.round(totalMcBase) : void 0;
    const mcDiscountPct = erpTierMcDiscountPct(line, slab, slabSettings) || void 0;
    return {
      metal: Math.round(metalCost),
      mc: Math.round(totalMc * 100) / 100,
      mc_before_discount: mcBefore,
      mc_discount_pct: mcDiscountPct && mcBefore ? mcDiscountPct : void 0,
      stone: stone2 + box,
      cgst: gstRounded / 2,
      sgst: gstRounded / 2,
      taxable,
      total,
      rate_per_gram: rate > 0 ? rate : void 0,
      net_weight: netWt,
      billable_weight_gm: Math.round(billedWt * 1e3) / 1e3,
      wastage_pct: wastPct > 0 && !lineHasMetalSlabPctInput(line, slab) ? wastPct : void 0
    };
  }

  // src/lib/erp-billing-pricing.ts
  function erpSlabUsesWholesaleMetal(slab) {
    return slab === "R1" || slab === "W" || slab === "F";
  }
  function isRetailQuoteSlab(slab) {
    return slab === "Q";
  }
  function mcSlabFieldForBillingSlab(slab) {
    if (slab === "R1") return "mc_rate_slab_r1";
    if (slab === "W") return "mc_rate_slab_w";
    if (slab === "F") return "mc_rate_slab_f";
    return "mc_rate_slab_r";
  }
  function erpSlabToKind(slab) {
    if (slab === "R1") return "slab_r1";
    if (slab === "W") return "slab_w";
    if (slab === "F") return "slab_f";
    if (isRetailQuoteSlab(slab)) return "standard";
    return "slab_r";
  }
  function isSilverGiftStockLine(line) {
    const sku = String(line.sku || "").toUpperCase();
    const style = String(line.style_code || "").toUpperCase();
    const inv = String(line.invoice_item_name || "").toUpperCase();
    return sku.includes("GIFT") || style.includes("GIFT ITEM") || inv.includes("GIFT ITEM");
  }
  function lineToItem(line, slab = "R") {
    const metal_type = normalizeErpBillMetalType(line);
    const netGm = erpLineNetWeightGm(line, slab);
    return {
      barcode: line.barcode || line.code,
      sku: line.sku,
      item_name: line.name,
      style_code: line.style_code,
      metal_type,
      net_weight: netGm > 0 ? netGm : line.weightGm ?? line.originalWeightGm ?? void 0,
      net_wt: netGm > 0 ? netGm : line.weightGm ?? line.originalWeightGm ?? void 0,
      purity: line.purity ?? 925,
      wastage_pct: line.wastage_pct ?? void 0,
      mc_rate: line.mc_rate ?? void 0,
      mc_type: line.mc_type ?? void 0,
      stone_charges: line.stone_charges ?? 0,
      stone_wt: line.stone_wt ?? void 0,
      box_charges: line.box_charges ?? 0,
      fixed_price: line.fixed_price ?? void 0,
      size: line.size ?? void 0,
      pcs: line.qty ?? 1
    };
  }
  function buildSlabContext(slab, settings, wholesaleGold, wholesaleSilver, metalType, goldSlabRShowMc = true) {
    const kind = erpSlabToKind(slab);
    return {
      kind,
      settings: tierSettingsForSlab(settings, kind, metalType),
      allSettings: settings,
      wholesaleGoldRatePerG: wholesaleGold ?? null,
      wholesaleSilverRatePerG: wholesaleSilver ?? null,
      goldSlabRUseMcPricing: goldSlabRShowMc !== false
    };
  }
  function resolveLineDisplayRates(line, displayRates, goldPerG = 0, silverPerG = 0) {
    const base = Array.isArray(displayRates) && displayRates.length ? displayRates.map((r) => ({ ...r })) : perGramToDisplayRates(goldPerG, silverPerG);
    if (!line.rateLocked || line.ratePerGram == null || !Number.isFinite(line.ratePerGram)) {
      return base;
    }
    const metal = String(line.metal_type || "").toLowerCase();
    const rate = Number(line.ratePerGram);
    if (metal.startsWith("gold")) {
      const p = Number(line.purity) || 75;
      let key = "gold";
      if (p >= 74 && p <= 76 || Math.abs(p - 75) < 1.5) key = "gold_18k";
      else if (p >= 90 && p <= 93 || Math.abs(p - 91.6) < 1.5) key = "gold_22k";
      const idx = base.findIndex((r) => (r.metal_type || "").toLowerCase() === key);
      const display_rate = Math.round(rate * 10);
      if (idx >= 0) base[idx] = { ...base[idx], display_rate };
      else base.push({ metal_type: key, display_rate });
      return base;
    }
    if (metal.startsWith("silver")) {
      const idx = base.findIndex((r) => (r.metal_type || "").toLowerCase() === "silver");
      const display_rate = Math.round(rate * 1e3);
      if (idx >= 0) base[idx] = { ...base[idx], display_rate };
      else base.push({ metal_type: "silver", display_rate });
    }
    return base;
  }
  function isWeightBasedSilverGiftLine(line) {
    if (!isSilverGiftStockLine(line)) return false;
    const wt = Number(line.weightGm ?? line.originalWeightGm ?? 0);
    if (wt <= 0) return false;
    const metal = String(line.metal_type || "").toLowerCase();
    if (isGiftingItem({ metal_type: metal })) return false;
    return metal.startsWith("silver");
  }
  function isSilverGiftMcGmLine(line) {
    if (!isWeightBasedSilverGiftLine(line)) return false;
    return !isMcPerPiece(line.mc_type);
  }
  function computeSilverGiftMcGmBreakdown(line, slab, slabSettings, silverPerG, wholesaleSilver, gstPct = 3) {
    const netWt = erpLineNetWeightGm(line, slab) || 0;
    const qty = Math.max(1, Number(line.qty) || 1);
    const wastPct = erpSilverBillWastagePct(line);
    let billWt = netWt;
    if (wastPct > 0) {
      billWt = Math.round(netWt * (1 + wastPct / 100) * 1e3) / 1e3;
    }
    const tier = tierSettingsForSlab(slabSettings, erpSlabToKind(slab), line.metal_type);
    const silverOffset = slab === "R" ? Math.max(0, Number(tier.silver_rate_offset_per_g) || 0) : 0;
    const metalRate = resolveErpLineSilverMetalRatePerG(
      line,
      slab,
      silverPerG,
      wholesaleSilver,
      silverOffset
    );
    const mcBase = erpCatalogMcPerUnit(line) || Number(line.mc_rate) || 0;
    const mcPerG = erpEffectiveMcPerUnit(line, slab, slabSettings) || mcBase;
    const mcDisc = mcBase > mcPerG && mcBase > 0 ? Math.round((1 - mcPerG / mcBase) * 100) : 0;
    const metalPart = Math.round(metalRate * billWt * qty);
    const mc = Math.round(mcPerG * billWt * qty * 100) / 100;
    const taxable = metalPart + mc;
    const totalWithGst = Math.round(taxable * (1 + gstPct / 100));
    const gstAmt = totalWithGst - taxable;
    const box = Number(line.box_charges || 0) || 0;
    const total = totalWithGst + box;
    return {
      metal: metalPart,
      mc,
      stone: 0,
      cgst: gstAmt / 2,
      sgst: gstAmt / 2,
      taxable,
      total,
      rate_per_gram: metalRate,
      net_weight: netWt,
      billable_weight_gm: billWt,
      wastage_pct: wastPct > 0 ? wastPct : void 0,
      mc_before_discount: mcDisc > 0 && mcBase > mcPerG ? Math.round(mcBase * billWt * qty) : void 0,
      mc_discount_pct: mcDisc > 0 && mcBase > mcPerG ? mcDisc : void 0
    };
  }
  function shouldUseWeightSilverNotMrp(line) {
    if (isWeightBasedSilverGiftLine(line)) return true;
    const metal = String(line.metal_type || "").toLowerCase();
    if (isGiftingItem({ metal_type: metal })) return false;
    if (!metal.startsWith("silver")) return false;
    const wt = Number(line.originalWeightGm ?? line.weightGm ?? 0) || 0;
    return wt > 0;
  }
  function isShippingChargeLine(line) {
    return line.manualCategory === "shipping";
  }
  function erpLineBillPieceCount(line) {
    if (isShippingChargeLine(line)) return 0;
    const parsed = Number(line.qty);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
    if (line.manualCategory === "gift" || line.mrpMode) {
      const pieceRate = Number(line.unitInr ?? line.fixed_price ?? 0) || 0;
      const wt = Number(line.weightGm ?? line.originalWeightGm ?? 0) || 0;
      if (pieceRate > 0 && wt <= 0) return 0;
    }
    return 1;
  }
  function erpLinePiecePricingMultiplier(line) {
    if (isShippingChargeLine(line)) {
      const parsed = Number(line.qty);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
      return 1;
    }
    const pcs = erpLineBillPieceCount(line);
    return pcs > 0 ? pcs : 1;
  }
  function isPiecePricedBillLine(line) {
    if (isShippingChargeLine(line)) return true;
    if (shouldUseWeightSilverNotMrp(line)) return false;
    if (line.mrpMode) {
      const list = Number(line.mrpListPrice ?? 0);
      const fixed = Number(line.fixed_price ?? line.unitInr ?? 0);
      if (list > 0 || fixed > 0) return true;
    }
    const wt = Number(line.originalWeightGm ?? line.weightGm ?? 0) || 0;
    const mcType = String(line.mc_type || "").toUpperCase();
    if (mcType.includes("FIXED")) {
      const rate = Number(line.fixed_price ?? line.unitInr ?? line.mc_rate ?? 0);
      if (rate > 0 && wt <= 0) return true;
    }
    const item = lineToItem(line);
    if (isFixedPriceCatalogItem(item) && Number(item.fixed_price ?? 0) > 0) return true;
    if (line.mrpMode) return true;
    if (line.manualCategory === "gift") {
      const wt2 = Number(line.weightGm ?? line.originalWeightGm ?? 0);
      const metal = String(line.metal_type || "").toLowerCase();
      if (wt2 > 0 && metal.startsWith("silver") && isSilverGiftStockLine(line)) return false;
      const pieceRate2 = Number(line.unitInr ?? line.fixed_price ?? 0);
      return pieceRate2 > 0 && wt2 <= 0;
    }
    const pieceRate = Number(line.unitInr ?? line.fixed_price ?? 0);
    return pieceRate > 0 && wt <= 0;
  }
  var ERP_LINE_GST_PCT = 3;
  function erpBillGstPct(gstEnabled) {
    return gstEnabled === false ? 0 : ERP_LINE_GST_PCT;
  }
  function applyGstToBreakdown(bd, gstPct) {
    const taxable = Math.round(bd.taxable);
    if (gstPct <= 0) {
      return { ...bd, taxable, total: taxable, cgst: 0, sgst: 0 };
    }
    if (bd.total === taxable && (bd.cgst || 0) === 0 && (bd.sgst || 0) === 0) {
      const total = Math.round(taxable * (1 + gstPct / 100));
      const gstAmt = total - taxable;
      return { ...bd, taxable, total, cgst: gstAmt / 2, sgst: gstAmt / 2 };
    }
    return bd;
  }
  function erpAdditiveFixedChargeInr(line) {
    if (isPiecePricedBillLine(line)) return 0;
    const fixed = Number(line.fixed_price ?? 0) || 0;
    if (fixed <= 0) return 0;
    const wt = Number(line.originalWeightGm ?? line.weightGm ?? 0) || 0;
    return wt > 0 ? fixed : 0;
  }
  function appendTaxableExtraToBreakdown(bd, extra, gstPct = ERP_LINE_GST_PCT) {
    if (extra <= 0) return bd;
    const taxable = Math.round(bd.taxable + extra);
    if (gstPct <= 0) {
      return { ...bd, taxable, total: taxable, cgst: 0, sgst: 0 };
    }
    const total = Math.round(taxable * (1 + gstPct / 100));
    const gstAmt = total - taxable;
    return { ...bd, taxable, total, cgst: gstAmt / 2, sgst: gstAmt / 2 };
  }
  function finalizeWeightBasedBreakdown(line, bd, gstPct = ERP_LINE_GST_PCT) {
    const extra = erpAdditiveFixedChargeInr(line);
    if (extra > 0) return appendTaxableExtraToBreakdown(bd, extra, gstPct);
    if (gstPct <= 0) return applyGstToBreakdown(bd, 0);
    return bd;
  }
  function shouldSkipRetailSilverRateMarkdown(line, slab) {
    if (slab !== "R") return true;
    if (line.rateLocked && Number(line.ratePerGram) > 0) return true;
    if (lineHasMetalSlabPctInput(line, slab)) return true;
    if (lineHasPieceSlabFields(line) && pieceSlabMetalFraction(line, slab) < 0.999) return true;
    return false;
  }
  function finalizeSilverBillLineBreakdown(line, bd, silverPerG, slab = "R", gstPct = ERP_LINE_GST_PCT) {
    let next = finalizeWeightBasedBreakdown(line, bd, gstPct);
    if (isManualArticlesOrJewelleryLine(line) || isPiecePricedBillLine(line)) return next;
    if (isSilverGiftStockLine(line) || isSilverGiftMcGmLine(line)) return next;
    if (shouldSkipRetailSilverRateMarkdown(line, slab)) return next;
    const metal = String(line.metal_type || "").toLowerCase();
    if (!metal.startsWith("silver")) return next;
    const wt = Number(bd.billable_weight_gm ?? line.originalWeightGm ?? line.weightGm) || 0;
    const rate = Number(line.ratePerGram ?? bd.rate_per_gram);
    if (wt <= 0 || !Number.isFinite(rate) || rate <= 0 || silverPerG <= rate) {
      return applyGstToBreakdown(next, gstPct);
    }
    const metalDisc = Math.round((silverPerG - rate) * wt);
    const net = Math.max(0, next.taxable - metalDisc);
    return applyGstToBreakdown({ ...next, taxable: net }, gstPct);
  }
  function applyPiecePricedLineCalc(line, gstEnabled = true) {
    const parsed = Number(line.qty);
    const slabPer = Number(line.unitInr ?? line.fixed_price ?? 0) || 0;
    const customPer = Number(line.fixed_price_r ?? 0) || 0;
    const shipping = isShippingChargeLine(line);
    const pieceRate = shipping ? Number(line.fixed_price ?? line.unitInr ?? 0) || 0 : customPer > 0 ? customPer : slabPer > 0 ? slabPer : Number(line.ratePerGram ?? line.mc_rate) || 0;
    const isGift = line.manualCategory === "gift" || !!line.mrpMode;
    let qty;
    if (shipping) {
      qty = Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
    } else {
      qty = Number.isFinite(parsed) && parsed > 0 ? parsed : isGift ? 0 : 1;
      if (pieceRate > 0 && qty <= 0 && (line.mrpMode || isFixedPriceCatalogItem(lineToItem(line)))) {
        qty = 1;
      }
    }
    const billQty = shipping ? erpLinePiecePricingMultiplier({ ...line, qty }) : qty;
    const box = Number(line.box_charges || 0) || 0;
    const taxable = Math.round((billQty * pieceRate + box) * 100) / 100;
    const gstPct = shipping ? 0 : erpBillGstPct(gstEnabled);
    if ((line.manualCategory === "gift" || line.mrpMode) && !shipping && pieceRate > 0) {
      return {
        ...line,
        qty,
        unitInr: pieceRate,
        lineTotalInr: taxable
      };
    }
    const total = gstPct > 0 ? Math.round(taxable * (1 + gstPct / 100)) : Math.round(taxable);
    return {
      ...line,
      qty,
      unitInr: pieceRate > 0 ? pieceRate : line.unitInr,
      lineTotalInr: total
    };
  }
  function erpManualLineWithSlabRetailSilverRate(line, slab, silverPerG, slabSettings, wholesaleSilver, literalCustomMetalRate) {
    if (literalCustomMetalRate) return line;
    if (line.rateLocked && Number(line.ratePerGram) > 0) return line;
    const silverMetal = String(line.metal_type || "").toLowerCase().startsWith("silver");
    const silverOffset = slab === "R" ? Math.max(0, Number(slabSettings.slab_r?.silver_rate_offset_per_g) || 0) : 0;
    if (!silverMetal || slab !== "R" || silverOffset <= 0) return line;
    return {
      ...line,
      ratePerGram: resolveErpSilverMetalRatePerG(
        slab,
        silverPerG,
        wholesaleSilver,
        silverOffset
      )
    };
  }
  function computeLineBreakdown(line, displayRates, slab, slabSettings, wholesaleGold, wholesaleSilver, goldPerG = 0, silverPerG = 0, goldSlabRShowMc = true, opts) {
    line = withNormalizedErpMetalType(line);
    const gstPct = erpBillGstPct(opts?.gstEnabled);
    if (isOldExchangeManualLine(line)) {
      return computeOldExchangeBreakdown(line);
    }
    if (isSilverGiftMcGmLine(line)) {
      const bd2 = computeSilverGiftMcGmBreakdown(
        line,
        slab,
        slabSettings,
        silverPerG,
        wholesaleSilver,
        gstPct
      );
      return finalizeWeightBasedBreakdown(line, bd2, gstPct);
    }
    if (isManualArticlesOrJewelleryLine(line) || isWeightBasedSilverGiftLine(line) && isMcPerPiece(line.mc_type)) {
      const manualLine = erpManualLineWithSlabRetailSilverRate(
        line,
        slab,
        silverPerG,
        slabSettings,
        wholesaleSilver,
        opts?.literalCustomMetalRate
      );
      return computeManualAsLineBreakdown(
        manualLine,
        slab,
        silverPerG,
        goldPerG,
        wholesaleSilver,
        wholesaleGold,
        gstPct,
        slabSettings,
        displayRates
      );
    }
    if (isPiecePricedBillLine(line)) {
      const withMrp = applyGiftMrpPieceRate(line, slab, slabSettings);
      const priced = applyPiecePricedLineCalc(withMrp, opts?.gstEnabled !== false);
      const total = Number(priced.lineTotalInr) || 0;
      if (gstPct <= 0) {
        const taxable3 = Math.round(total);
        return {
          metal: 0,
          mc: 0,
          stone: Number(line.box_charges || 0) || 0,
          cgst: 0,
          sgst: 0,
          taxable: taxable3,
          total: taxable3
        };
      }
      const taxable2 = total / (1 + gstPct / 100);
      const gstAmt = total - taxable2;
      return {
        metal: 0,
        mc: 0,
        stone: Number(line.box_charges || 0) || 0,
        cgst: gstAmt / 2,
        sgst: gstAmt / 2,
        taxable: taxable2,
        total
      };
    }
    const metal = String(line.metal_type || "").toLowerCase();
    const netForBill = erpLineNetWeightGm(line, slab);
    const slabLine = {
      ...line,
      originalWeightGm: netForBill > 0 ? netForBill : line.weightGm ?? line.originalWeightGm,
      weightGm: netForBill > 0 ? netForBill : line.weightGm ?? line.originalWeightGm
    };
    const useStockPieceSlab = !slabLine.manualEntry && lineHasPieceSlabFields(slabLine) && metal.startsWith("silver") && !isSilverGiftStockLine(slabLine);
    if (useStockPieceSlab) {
      const adjusted = applyPieceSlabToLine(slabLine, slab);
      const tier = tierSettingsForSlab(slabSettings, erpSlabToKind(slab), line.metal_type);
      const silverOffset = opts?.literalCustomMetalRate ? 0 : slab === "R" ? Math.max(0, Number(tier.silver_rate_offset_per_g) || 0) : 0;
      const effMc2 = erpEffectiveMcPerUnit(adjusted, slab, slabSettings);
      const mcDisc = effMc2 > 0 ? 0 : Math.max(0, Number(tier.mc_gm_discount_pct ?? 0) || 0);
      let bd2 = computeErpPieceSlabBreakdown(
        adjusted,
        slab,
        silverPerG,
        wholesaleSilver,
        gstPct,
        silverOffset,
        mcDisc,
        effMc2 > 0 ? effMc2 : null
      );
      const catalogMc = erpCatalogMcPerUnit(adjusted);
      if (catalogMc > effMc2 && effMc2 > 0 && bd2.mc > 0) {
        const qty = Math.max(1, Number(adjusted.qty) || 1);
        const mcWt = !isMcPerPiece(adjusted.mc_type) ? Number(bd2.net_weight ?? adjusted.originalWeightGm ?? adjusted.weightGm) || 0 : 0;
        const mcBefore = isMcPerPiece(adjusted.mc_type) ? Math.round(catalogMc * qty) : mcWt > 0 ? Math.round(catalogMc * mcWt * qty) : 0;
        if (mcBefore > bd2.mc) {
          bd2 = {
            ...bd2,
            mc_before_discount: mcBefore,
            mc_discount_pct: catalogMc > 0 ? Math.round((1 - effMc2 / catalogMc) * 100) : bd2.mc_discount_pct
          };
        }
      }
      bd2 = finalizeSilverBillLineBreakdown(line, bd2, silverPerG, slab, gstPct);
      const box2 = Number(line.box_charges || 0) || 0;
      if (box2 <= 0) return bd2;
      const taxable2 = bd2.taxable + box2;
      return applyGstToBreakdown({ ...bd2, taxable: taxable2 }, gstPct);
    }
    let item = lineToItem(slabLine, slab);
    if (metal.startsWith("silver")) {
      const silverWast = erpSilverBillWastagePct(slabLine);
      item = {
        ...item,
        wastage_pct: silverWast > 0 ? silverWast : void 0,
        gross_weight: void 0
      };
    }
    const effMc = erpEffectiveMcPerUnit(slabLine, slab, slabSettings);
    if (effMc > 0) item = { ...item, mc_rate: effMc };
    const ctx = buildSlabContext(
      slab,
      slabSettings,
      wholesaleGold,
      wholesaleSilver,
      line.metal_type,
      goldSlabRShowMc
    );
    const rates = resolveLineDisplayRates(line, displayRates, goldPerG, silverPerG);
    let bd = calculateBreakdownWithSlab(item, rates, gstPct, ctx);
    bd = finalizeSilverBillLineBreakdown(line, bd, silverPerG, slab, gstPct);
    const box = Number(line.box_charges || 0) || 0;
    if (box <= 0) return bd;
    const taxable = bd.taxable + box;
    return applyGstToBreakdown({ ...bd, taxable }, gstPct);
  }
  function parseSlabSettingsFromUser(raw) {
    if (raw && typeof raw === "object" && "reseller_slab_settings" in raw) {
      return parseResellerSlabSettings(
        raw.reseller_slab_settings
      );
    }
    return parseResellerSlabSettings(raw);
  }
  function perGramToDisplayRates(goldPerG, silverPerG) {
    return [
      { metal_type: "gold", display_rate: Math.round(goldPerG * 10) },
      { metal_type: "gold_22k", display_rate: Math.round(goldPerG * 10 * 0.916) },
      { metal_type: "gold_18k", display_rate: Math.round(goldPerG * 10 * 0.75) },
      { metal_type: "silver", display_rate: Math.round(silverPerG * 1e3) }
    ];
  }

  // src/lib/erp-manual-barcode.ts
  var STORAGE_KEY = "kc-erp-manual-barcodes-v1";
  function loadUsed() {
    if (typeof window === "undefined") return /* @__PURE__ */ new Set();
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const list = raw ? JSON.parse(raw) : [];
      return new Set(list.filter(Boolean));
    } catch {
      return /* @__PURE__ */ new Set();
    }
  }
  function saveUsed(used) {
    if (typeof window === "undefined") return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...used].slice(-5e3)));
  }
  function randomDigits(length) {
    let out = "";
    for (let i = 0; i < length; i += 1) {
      out += String(Math.floor(Math.random() * 10));
    }
    if (out[0] === "0") out = `${Math.floor(Math.random() * 9) + 1}${out.slice(1)}`;
    return out;
  }
  function generateManualBarcode(extraUsed = []) {
    const used = loadUsed();
    for (const code of extraUsed) {
      const c = String(code || "").trim();
      if (c) used.add(c);
    }
    for (let len = 6; len <= 10; len += 1) {
      for (let attempt = 0; attempt < 500; attempt += 1) {
        const candidate = randomDigits(len);
        if (!used.has(candidate)) {
          used.add(candidate);
          saveUsed(used);
          return candidate;
        }
      }
    }
    const fallback = randomDigits(10);
    used.add(fallback);
    saveUsed(used);
    return fallback;
  }

  // src/lib/erp-billing-shortcuts.ts
  var CATEGORY_LABELS = {
    articles: ["SILVER ARTICLES", "SILVER ARTICLE"],
    jewellery: ["SILVER JEWELLERY", "SILVER JEWELRY"],
    gold_jewellery: ["GOLD JEWELLERY", "GOLD JEWELRY"],
    gold_articles: ["GOLD ARTICLES", "GOLD ARTICLE"],
    bullion: ["SILVER BAR", "GRAINS", "SILVER BULLION"],
    gift: ["GIFT ITEMS", "GIFT ITEM"],
    old: ["SILVER JEWELLERY", "SILVER JEWELRY"]
  };
  var BILLING_SCAN_SHORTCUTS = {
    A: "articles",
    S: "jewellery",
    B: "bullion",
    G: "gift",
    O: "old"
  };
  function resolveBillingScanShortcut(code) {
    const key = code.trim().toUpperCase();
    if (key === "SH") return "shipping";
    if (key === "GJ") return "gold_jewellery";
    if (key === "GA") return "gold_articles";
    if (key.length !== 1) return null;
    return BILLING_SCAN_SHORTCUTS[key] ?? null;
  }
  var SHIPPING_ENTRY_FIELD_ORDER = ["fixed_price", "qty"];
  function findInvoiceItemForCategory(category, items) {
    const labels = CATEGORY_LABELS[category].map((x) => x.toUpperCase());
    for (const label of labels) {
      const hit = items.find((it) => it.name.trim().toUpperCase() === label);
      if (hit) return hit;
    }
    for (const label of labels) {
      const hit = items.find((it) => it.name.trim().toUpperCase().includes(label.split(" ")[0]));
      if (hit) return hit;
    }
    return null;
  }
  function createManualBillLine(category, invoiceItem, slab = "R", usedCodes = [], runningTagBarcode) {
    const tag = String(runningTagBarcode || "").trim();
    const lineId = tag || generateManualBarcode(usedCodes);
    const base = {
      name: "",
      code: lineId,
      barcode: tag,
      sku: void 0,
      style_code: void 0,
      size: null,
      qty: category === "gift" ? 0 : 1,
      originalWeightGm: null,
      weightGm: null,
      gross_weight: null,
      bag_wt: null,
      bags: null,
      purity: null,
      wastage_pct: null,
      ratePerGram: null,
      mc_rate: null,
      mc_type: null,
      box_charges: 0,
      stone_charges: 0,
      metal_type: category === "gift" ? null : category === "gold_jewellery" || category === "gold_articles" ? "gold" : "silver",
      fixed_price: null,
      unitInr: null,
      stock_piece_id: null,
      lineTotalInr: null,
      invoice_item_name: invoiceItem.name,
      hsn_code: invoiceItem.hsn,
      manualEntry: true,
      manualEntryOpen: true,
      manualCategory: category,
      mrpMode: void 0
    };
    if (category === "gift") return base;
    if (category === "old") {
      return {
        ...base,
        name: "Old silver",
        qty: 1,
        metal_type: "silver",
        manualCategory: "old",
        oldDustStoneGm: null,
        oldExchangePct: 92,
        rateLocked: false
      };
    }
    return applyPieceSlabToLine(base, slab);
  }
  var GIFT_ENTRY_FIELD_ORDER = [
    "sku",
    "style_code",
    "name",
    "size",
    "stone_charges",
    "qty",
    "fixed_price",
    "fixed_price_r"
  ];
  var MANUAL_ENTRY_FIELD_ORDER = [
    "sku",
    "style_code",
    "name",
    "size",
    "weightGm",
    "gross_weight",
    "bags",
    "bag_wt",
    "metal_slab_pct",
    "purity",
    "wastage_pct",
    "ratePerGram",
    "mc_rate",
    "mc_rate_slab_r",
    "mc_type",
    "qty",
    "box_charges",
    "stone_charges",
    "metal_type",
    "fixed_price",
    "fixed_price_r"
  ];
  function skuKey(sku) {
    return sku.trim().toUpperCase();
  }
  function uniqueSkusFromCatalog(catalog) {
    const bySku = /* @__PURE__ */ new Map();
    for (const s of catalog) {
      for (const sk of s.skus) {
        const key = skuKey(sk.sku);
        if (!key) continue;
        const incoming = {
          sku: sk.sku.trim(),
          style_code: s.style_code,
          product_name: sk.product_name,
          product_names: sk.product_names,
          image_url: sk.image_url
        };
        const existing = bySku.get(key);
        if (!existing) {
          bySku.set(key, incoming);
          continue;
        }
        const incomingScore = (incoming.product_names?.length ?? 0) + (incoming.product_name ? 1 : 0);
        const existingScore = (existing.product_names?.length ?? 0) + (existing.product_name ? 1 : 0);
        if (incomingScore > existingScore) bySku.set(key, incoming);
      }
    }
    return [...bySku.values()].sort((a, b) => a.sku.localeCompare(b.sku));
  }
  function findStylesForSku(catalog, sku) {
    const q = skuKey(sku);
    const styles = [];
    const seen = /* @__PURE__ */ new Set();
    for (const s of catalog) {
      if (!s.skus.some((sk) => skuKey(sk.sku) === q)) continue;
      const code = s.style_code.trim();
      const k = code.toUpperCase();
      if (seen.has(k)) continue;
      seen.add(k);
      styles.push(code);
    }
    return styles;
  }
  function findStyleForSku(catalog, sku) {
    const unique = uniqueSkusFromCatalog(catalog);
    const hit = unique.find((x) => skuKey(x.sku) === skuKey(sku));
    if (hit) return hit.style_code;
    const styles = findStylesForSku(catalog, sku);
    return styles[0] ?? null;
  }
  function findSkuEntry(catalog, sku) {
    return uniqueSkusFromCatalog(catalog).find((x) => skuKey(x.sku) === skuKey(sku)) ?? null;
  }
  function productNamesForSku(catalog, sku) {
    const entry = findSkuEntry(catalog, sku);
    if (entry?.product_names?.length) return entry.product_names;
    const out = [];
    const seen = /* @__PURE__ */ new Set();
    for (const s of catalog) {
      for (const sk of s.skus) {
        if (skuKey(sk.sku) !== skuKey(sku)) continue;
        for (const p of sk.product_names || []) {
          const k = p.name.trim().toUpperCase();
          if (!k || seen.has(k)) continue;
          seen.add(k);
          out.push(p);
        }
        if (sk.product_name) {
          const k = sk.product_name.trim().toUpperCase();
          if (k && !seen.has(k)) {
            seen.add(k);
            out.push({ name: sk.product_name, image_url: sk.image_url });
          }
        }
      }
    }
    return out;
  }
  function isGiftManualLine(line) {
    if (shouldUseWeightSilverNotMrp(line)) return false;
    return line.manualCategory === "gift" || !!line.mrpMode;
  }
  var OLD_EXCHANGE_FIELD_ORDER = [
    "name",
    "weightGm",
    "oldDustStoneGm",
    "gross_weight",
    "oldExchangePct",
    "ratePerGram"
  ];
  function entryFieldOrderForLine(line) {
    if (line.manualCategory === "old") return OLD_EXCHANGE_FIELD_ORDER;
    if (isShippingChargeLine(line)) return SHIPPING_ENTRY_FIELD_ORDER;
    return isGiftManualLine(line) ? GIFT_ENTRY_FIELD_ORDER : MANUAL_ENTRY_FIELD_ORDER;
  }
  function nextManualEntryField(current, line, rateSlab = "R") {
    const order = line ? entryFieldOrderForLine(line) : MANUAL_ENTRY_FIELD_ORDER;
    if (line) return nextVisibleManualEntryField(current, line, order, rateSlab);
    const idx = order.indexOf(current);
    if (idx < 0 || idx >= order.length - 1) return null;
    return order[idx + 1] ?? null;
  }
  function firstManualEntryField(line) {
    return entryFieldOrderForLine(line)[0] ?? "sku";
  }

  // src/lib/exhibition/exhibition-bill-line-recalc.ts
  function recalcExhibitionBillLine(line, opts) {
    if (isPiecePricedBillLine(line)) {
      const withMrp = applyGiftMrpPieceRate(line, opts.slab, opts.slabSettings);
      const gstOn = !isShippingChargeLine(withMrp);
      return { ...withMrp, ...applyPiecePricedLineCalc(withMrp, gstOn) };
    }
    const rates = opts.displayRates ?? perGramToDisplayRates(opts.goldPerG, opts.silverPerG);
    const mcMode = opts.goldSlabRShowMc !== false;
    const withOriginal = {
      ...line,
      originalWeightGm: line.originalWeightGm ?? line.weightGm
    };
    const skipPieceSlabWeight = isWeightBasedSilverGiftLine(withOriginal) || isSilverGiftStockLine(withOriginal);
    const slabLine = skipPieceSlabWeight ? withOriginal : applyPieceSlabToLine(withOriginal, opts.slab);
    const bd = computeLineBreakdown(
      slabLine,
      rates,
      opts.slab,
      opts.slabSettings,
      opts.wholesaleGold ?? null,
      opts.wholesaleSilver ?? null,
      opts.goldPerG,
      opts.silverPerG,
      mcMode
    );
    const next = {
      ...slabLine,
      lineTotalInr: bd.total,
      originalWeightGm: withOriginal.originalWeightGm
    };
    const silverMetal = String(line.metal_type || "").toLowerCase().startsWith("silver");
    const silverOffset = opts.slab === "R" ? Math.max(0, Number(opts.slabSettings.slab_r?.silver_rate_offset_per_g) || 0) : 0;
    if (silverMetal && opts.slab === "R" && silverOffset > 0) {
      next.ratePerGram = resolveErpSilverMetalRatePerG(
        opts.slab,
        opts.silverPerG,
        opts.wholesaleSilver ?? null,
        silverOffset
      );
    } else if (!line.rateLocked) {
      const r = bd.rate_per_gram;
      next.ratePerGram = r != null && Number.isFinite(r) ? Math.round(r * 100) / 100 : null;
    }
    if (lineHasPieceSlabFields(line) && silverMetal && !isSilverGiftStockLine(line) && !line.rateLocked && next.ratePerGram == null) {
      const r = bd.rate_per_gram;
      if (r != null && Number.isFinite(r)) {
        next.ratePerGram = Math.round(r * 100) / 100;
      }
    }
    return next;
  }
  function cartTotalsFromLines(lines) {
    let items = 0;
    let weight = 0;
    let net = 0;
    for (const l of lines) {
      const qty = Math.max(1, Number(l.qty) || 1);
      items += qty;
      const wt = Number(l.weightGm ?? l.originalWeightGm ?? 0) || 0;
      weight += wt * qty;
      net += Number(l.lineTotalInr) || 0;
    }
    const gstPct = 3;
    const subtotal = net > 0 ? Math.round(net / (1 + gstPct / 100)) : 0;
    const gst = net - subtotal;
    return { items, weight, subtotal, gst, netTotal: net };
  }

  // src/lib/exhibition/exhibition-billing-bundle.ts
  function calcLineTotal(line, rates, slab, slabSettingsRaw) {
    const slabSettings = parseSlabSettingsFromUser(slabSettingsRaw);
    const recalced = recalcExhibitionBillLine(line, {
      slab,
      slabSettings,
      goldPerG: Number(rates.gold_per_gram) || 0,
      silverPerG: Number(rates.silver_per_gram) || 0,
      wholesaleGold: rates.wholesale_gold_per_gram ?? null,
      wholesaleSilver: rates.wholesale_silver_per_gram ?? null
    });
    return Number(recalced.lineTotalInr) || 0;
  }
  function recalcBillLine(line, rates, slab, slabSettingsRaw) {
    const slabSettings = parseSlabSettingsFromUser(slabSettingsRaw);
    return recalcExhibitionBillLine(line, {
      slab,
      slabSettings,
      goldPerG: Number(rates.gold_per_gram) || 0,
      silverPerG: Number(rates.silver_per_gram) || 0,
      wholesaleGold: rates.wholesale_gold_per_gram ?? null,
      wholesaleSilver: rates.wholesale_silver_per_gram ?? null
    });
  }
  var api = {
    generateManualBarcode,
    resolveBillingScanShortcut,
    findInvoiceItemForCategory,
    createManualBillLine,
    uniqueSkusFromCatalog,
    findStyleForSku,
    findStylesForSku,
    productNamesForSku,
    findCatalogProduct,
    patchLineFromCatalogProduct,
    patchLineFromCatalogSize,
    nextFieldAfterCatalogProduct,
    nextFieldAfterCatalogSize,
    findDesignOptionLabel,
    firstManualEntryField,
    nextManualEntryField,
    entryFieldOrderForLine: (line) => isGiftManualLine(line) ? GIFT_ENTRY_FIELD_ORDER : MANUAL_ENTRY_FIELD_ORDER,
    isGiftManualLine,
    calcLineTotal,
    recalcBillLine,
    computeLineBreakdown,
    parseSlabSettingsFromUser,
    perGramToDisplayRates,
    giftMrpSlabPrice,
    cartTotalsFromLines,
    MANUAL_ENTRY_FIELD_ORDER,
    GIFT_ENTRY_FIELD_ORDER
  };
  if (typeof window !== "undefined") {
    window.KcExhibitionBilling = api;
  }
  return __toCommonJS(exhibition_billing_bundle_exports);
})();
if(typeof window!=="undefined"&&window.KcExhibitionBillingModule){window.KcExhibitionBilling=window.KcExhibitionBillingModule.KcExhibitionBilling||window.KcExhibitionBillingModule;}
