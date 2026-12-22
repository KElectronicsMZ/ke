// CE Equation Pricing Engine — Non-TV / Home Appliance (HA) section
// Reverse-engineered directly from CE Equation V 0.0.2.1.xlsx (Rows 14–18, 47, 50–56).
// Pure, DOM-free ES module so both the Chrome extension and KE System can reuse it unchanged.

import { EQUATION_VERSION, roundUpTo10, parseUnitPrice } from "./pricing_equations.js";

export const HA_CATEGORIES = ["REF", "WM", "AC", "MICROWAVE", "VCC"];

export const HA_ITEM_TYPES = {
  REF: ["NON", "LOW", "MID", "HIGH"],
  WM: ["NON", "SIMPLE_LOW", "SIMPLE_HIGH", "ASSEMBLY_LOW", "ASSEMBLY_HIGH"],
  AC: ["NON", "INDOOR_PART", "OUTDOOR_PART", "COIL_CHANGE"],
  MICROWAVE: ["NON", "PART_REPLACEMENT"],
  VCC: ["NON", "PART_REPLACEMENT"],
};

export const HA_REGIONS = [
  "SAMSUNG LIST",
  "CARRY IN",
  "IN HOME",
  "COMPANY",
  "COMPANY SAHEL",
];

// Rules confirmed from coordinator guide (replacing ambiguous Excel rows 21–22 notes):
//   WM (2-step):
//     1) Tier by load type & kg: Front Load/Combo <= 9 kg -> LOW, > 9 kg -> HIGH;
//                               Top Load <= 14 kg -> LOW, > 14 kg -> HIGH
//     2) Complexity by part price: <= 200 EGP -> SIMPLE, > 200 EGP -> ASSEMBLY
//   REF (by capacity in liters):
//     <= 450 L -> LOW | 451–560 L -> MID | > 560 L -> HIGH
export const HA_TIER_NOTES = {
  WM: "Front <=9 kg / Top <=14 kg = LOW (else HIGH) • Part <=200 = SIMPLE (else ASSEMBLY)",
  REF: "<=450 L = LOW | 451–560 L = MID | >560 L = HIGH",
  AC: "INDOOR_PART (+437.5) | OUTDOOR_PART / COIL_CHANGE (+725)",
  MICROWAVE: "Unit Price < 200: +230 | >= 200: +402.5",
  VCC: "Unit Price < 200: +172.5 | >= 200: +345",
};

// Company Freon charges (Rows 50–56 of CE Equation V 0.0.2.1.xlsx)
export const FREON_PRICES = {
  REF: {
    LOW: { base: 3000, withTax: 3450 },
    MID: { base: 3750, withTax: 4350 },
    HIGH: { base: 4500, withTax: 5250 },
  },
  AC: {
    "1.5 & 2.25 HP": { base: 1500, withTax: 1800 },
    "3 HP": { base: 2250, withTax: 2700 },
    "5 HP": { base: 3000, withTax: 3450 },
  },
};

// Matches Excel ROUNDUP(x, 1) with float-jitter guard
function roundUpTo1Decimal(value) {
  const n = Number(value) || 0;
  if (n <= 0) return 0;
  const cleaned = Math.round(n * 1e6) / 1e6;
  return Math.ceil(cleaned * 10) / 10;
}

/**
 * Exact formula matching Excel cells G14:G18 and F14:F18 (CE Equation v2.1).
 * Base multiplier across all HA categories: E * 1.3 * 1.14 (= E * 1.482).
 *
 * Note on legacy tables in the same Excel sheet (not used here):
 *   Rows 25–29 (old REF): +400 / +600 / +800, branch/alex 150 / beheira 200 / matrouh 200
 *   Rows 32–36 (old WM):  +200 / +300 / +400 / +600, same legacy branch fees
 */
// Detailed step-by-step breakdown for a single HA part (CE Equation v2.1)
export function getHaPartBreakdown({ category, itemType, partPrice }) {
  const cat = String(category || "").trim().toUpperCase();
  const type = String(itemType || "NON").trim().toUpperCase();
  const basePrice = parseUnitPrice(partPrice);

  if (type === "NON" || basePrice <= 0) {
    return {
      itemType: type,
      basePrice,
      multiplierLabel: "",
      multiplierAmount: 0,
      afterMultiplier: 0,
      tierLabel: "",
      tierFee: 0,
      rawTotal: 0,
      roundingDiff: 0,
      finalPrice: 0,
      formula: type === "NON" ? "Excluded (NON)" : "Unit Price is 0",
    };
  }

  const afterMultiplier = basePrice * 1.3 * 1.14;
  let add = null;
  let tierLabel = `${cat} ${type}`;

  if (cat === "REF") {
    if (type === "LOW") add = 610;
    else if (type === "MID") add = 840;
    else if (type === "HIGH") add = 1070;
    tierLabel = `REF ${type} Fee`;
  } else if (cat === "AC") {
    if (type === "INDOOR_PART") add = 437.5;
    else if (type === "OUTDOOR_PART" || type === "COIL_CHANGE") add = 725;
    tierLabel = `AC ${type} Fee`;
  } else if (cat === "MICROWAVE") {
    if (type === "PART_REPLACEMENT") {
      add = basePrice < 200 ? 230 : 402.5;
      tierLabel = `Microwave Fee (${basePrice < 200 ? "< 200" : ">= 200"})`;
    }
  } else if (cat === "VCC") {
    if (type === "PART_REPLACEMENT") {
      add = basePrice < 200 ? 172.5 : 345;
      tierLabel = `Vacuum Fee (${basePrice < 200 ? "< 200" : ">= 200"})`;
    }
  } else if (cat === "WM") {
    if (type === "SIMPLE_LOW") add = 380;
    else if (type === "SIMPLE_HIGH") add = 495;
    else if (type === "ASSEMBLY_LOW") add = 610;
    else if (type === "ASSEMBLY_HIGH") add = 840;
    tierLabel = `WM ${type} Fee`;
  }

  if (add === null) {
    return {
      itemType: type,
      basePrice,
      multiplierLabel: "",
      multiplierAmount: 0,
      afterMultiplier: 0,
      tierLabel: "",
      tierFee: 0,
      rawTotal: 0,
      roundingDiff: 0,
      finalPrice: 0,
      formula: "Unknown HA category/type",
    };
  }

  const rawTotal = afterMultiplier + add;
  const gVal = roundUpTo1Decimal(rawTotal);
  const finalPrice = roundUpTo10(gVal);

  return {
    itemType: type,
    basePrice: Math.round(basePrice * 100) / 100,
    multiplierLabel: "Margin 30% & VAT 14% (×1.482)",
    multiplierAmount: Math.round((afterMultiplier - basePrice) * 100) / 100,
    afterMultiplier: Math.round(afterMultiplier * 100) / 100,
    tierLabel,
    tierFee: Math.round(add * 100) / 100,
    rawTotal: Math.round(rawTotal * 100) / 100,
    roundingDiff: Math.round((finalPrice - rawTotal) * 100) / 100,
    finalPrice,
    formula: `(${basePrice.toFixed(2)} × 1.3 × 1.14) + ${add.toFixed(2)}`,
  };
}

export function calculateHaPartPrice({ category, itemType, partPrice }) {
  return getHaPartBreakdown({ category, itemType, partPrice }).finalPrice;
}

/**
 * Exact formula matching Excel cells I14 (TOTAL PRICE) and J14 (BILLING) for HA categories.
 */
export function calculateHaQuote({ category, region = "SAMSUNG LIST", parts = [] }) {
  const cat = String(category || "").trim().toUpperCase();
  const reg = String(region || "SAMSUNG LIST").trim().toUpperCase();

  const computedParts = (Array.isArray(parts) ? parts : []).map((p) => {
    const breakdown = getHaPartBreakdown({
      category: cat,
      itemType: p.itemType,
      partPrice: p.partPrice,
    });
    return { ...p, finalPrice: breakdown.finalPrice, breakdown };
  });

  const sumParts = computedParts.reduce((acc, p) => acc + p.finalPrice, 0);

  let regionAddition = 0;
  let regionLabel = "SAMSUNG LIST (No extra fee)";
  if (reg === "CARRY IN") {
    regionAddition = 300;
    regionLabel = "CARRY IN (+300 EGP)";
  } else if (reg === "IN HOME") {
    regionAddition = 1400;
    regionLabel = "IN HOME (+1,400 EGP)";
  } else if (reg === "COMPANY" || reg === "COMPANY SAHEL") {
    regionAddition = (sumParts + 1400) * 1.14 - sumParts;
    regionLabel = `${reg} ((${sumParts.toFixed(0)} + 1,400) × 1.14 - ${sumParts.toFixed(0)})`;
  } else {
    regionAddition = 0;
  }

  const rawTotal = sumParts + regionAddition;
  const totalPrice = roundUpTo10(rawTotal);
  const billing = totalPrice > 0 ? Math.round((totalPrice / 1.14) * 100) / 100 : 0;

  return {
    equationVersion: EQUATION_VERSION,
    category: cat,
    region: reg,
    parts: computedParts,
    sumParts,
    regionAddition: Math.round(regionAddition * 100) / 100,
    regionLabel,
    rawTotal: Math.round(rawTotal * 100) / 100,
    totalRoundingDiff: Math.round((totalPrice - rawTotal) * 100) / 100,
    totalPrice,
    billing,
  };
}

/**
 * Standalone Part Sale formula (Row 47 of CE Equation V 0.0.2.1.xlsx).
 */
export function calculatePartSale(unitPrice) {
  const B47 = parseUnitPrice(unitPrice);
  const tax = Math.round(B47 * 0.14 * 100) / 100;
  const afterTax = Math.round((B47 + tax) * 100) / 100;

  let raw = 0;
  if (B47 === 0) raw = 0;
  else if (B47 < 36) raw = 172.5;
  else if (B47 < 72) raw = 201.25;
  else if (B47 < 110) raw = 230;
  else raw = afterTax * 1.84;

  const finalPrice = roundUpTo10(raw);
  const billing = finalPrice > 0 ? Math.round((finalPrice / 1.14) * 100) / 100 : 0;

  return { unitPrice: B47, tax, afterTax, finalPrice, billing };
}

/**
 * Auto-selects the WM tier (LOW / HIGH) and complexity (SIMPLE / ASSEMBLY).
 * Matches the coordinator guide exactly:
 *   - Front Load (and Washer-Dryer): <= 9 kg -> LOW, > 9 kg -> HIGH
 *   - Top Load: <= 14 kg -> LOW, > 14 kg -> HIGH
 *   - Part Price: <= 200 EGP -> SIMPLE, > 200 EGP -> ASSEMBLY
 */
export function resolveWmItemType({ subType = "", sizeValue = null, partPrice = 0 } = {}) {
  const st = String(subType || "").toLowerCase();
  const kg = Number(sizeValue);
  const price = parseUnitPrice(partPrice);

  const isTopLoad = st.includes("top");
  const hasKg = Number.isFinite(kg) && kg > 0;
  let tier = "LOW";
  if (hasKg) {
    tier = isTopLoad ? (kg <= 14 ? "LOW" : "HIGH") : (kg <= 9 ? "LOW" : "HIGH");
  }

  const complexity = price > 200 ? "ASSEMBLY" : "SIMPLE";
  return `${complexity}_${tier}`;
}

/**
 * Auto-selects the REF tier (LOW / MID / HIGH) from capacity in liters.
 * Matches the coordinator guide exactly:
 *   - <= 450 L -> LOW
 *   - 451–560 L -> MID
 *   - > 560 L -> HIGH
 * Note: For 2-digit Samsung series codes (e.g. RT38 -> 38), returns MID unless
 * a 3-digit liter value (>= 100) is present; dropdown stays editable.
 */
export function resolveRefItemType({ sizeValue = null } = {}) {
  const cap = Number(sizeValue);
  if (!Number.isFinite(cap) || cap <= 0) return "MID";
  if (cap < 100) return "MID"; // 2-digit series code — not guaranteed to be exact liters
  if (cap <= 450) return "LOW";
  if (cap <= 560) return "MID";
  return "HIGH";
}

/**
 * Smart default itemType for HA categories when adding a part to the calculator.
 * Coordinators can always override the pre-selected dropdown value manually.
 */
export function guessHaItemType(category, description = "", location = "", options = {}) {
  const cat = String(category || "").toUpperCase();
  const hay = `${description} ${location}`.toUpperCase();
  if (cat === "MICROWAVE" || cat === "VCC") return "PART_REPLACEMENT";
  if (cat === "AC") {
    if (/COND-EVAP|COIL/.test(hay)) return "COIL_CHANGE";
    if (/COMP|RCP|OUTDOOR|COND/.test(hay)) return "OUTDOOR_PART";
    return "INDOOR_PART";
  }
  if (cat === "WM") {
    return resolveWmItemType({
      subType: options.subType,
      sizeValue: options.sizeValue,
      partPrice: options.partPrice,
    });
  }
  if (cat === "REF") {
    return resolveRefItemType({ sizeValue: options.sizeValue });
  }
  return "NON";
}
