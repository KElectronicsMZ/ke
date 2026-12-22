// CE Equation Pricing Engine (Unified TV + HA — reverse-engineered from CE Equation v2.1)
// Pure, DOM-free ES module so both the Chrome extension and KE System can reuse it unchanged.
// When Samsung updates the equation (e.g., v2.2), update ONLY this file.

export const EQUATION_VERSION = "2.1";

export const TV_ITEM_TYPES = [
  "NON",
  "PART_REPLACEMENT",
  "MR",
  "L3_REPAIR",
  "PANEL_COMPONENT",
  "COF",
  "PANEL_REPLACEMENT",
  "OPEN_CELL",
];

export const TV_REGIONS = [
  "SAMSUNG LIST",
  "CARRY IN",
  "IN HOME",
  "COMPANY",
  "COMPANY SAHEL",
];

// Excel ROUNDUP(x, -1): always rounds UP to the nearest multiple of 10
// Guard against IEEE-754 float jitter (e.g. 1500.0000000000002 -> 1500, not 1510)
export function roundUpTo10(value) {
  const n = Number(value) || 0;
  if (n <= 0) return 0;
  const cleaned = Math.round(n * 1e6) / 1e6;
  return Math.ceil(cleaned / 10) * 10;
}

// Parses strings like "3,800.00 [EGP]", "2657.85", or 650 into a clean number
export function parseUnitPrice(raw) {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : 0;
  const s = String(raw || "")
    .replace(/,/g, "")
    .replace(/\[.*?\]/g, "")
    .trim();
  const m = s.match(/-?\d+(?:\.\d+)?/);
  if (!m) return 0;
  const n = parseFloat(m[0]);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

// Extracts TV screen size in inches from Samsung model code (e.g., UA49N5300ASXEG -> 49)
export function parseTvSizeFromModel(model) {
  const m = String(model || "").trim().toUpperCase();
  if (!m) return null;
  const match = m.match(/^(?:UA|UN|UE|QA|QE|QN|LA|LE|LN|HG|LH|PS|LQ|QM|QB|QH|LS)(\d{2,3})/);
  if (!match) return null;
  const size = parseInt(match[1], 10);
  if (isNaN(size) || size < 19 || size > 120) return null;
  return size;
}

/**
 * Decodes any Samsung model code into device category, subtype, and size/capacity specs.
 * Built for the calculator now and future HA/AC pricing equations later.
 */
export function decodeSamsungModel(model) {
  const raw = String(model || "").trim().toUpperCase();
  const clean = raw.replace(/^UNKNOWN\s+/, "");
  if (!clean) {
    return { category: "UNKNOWN", label: "Unknown", subType: "", sizeValue: null, sizeLabel: "" };
  }

  // Mobile / Tablet
  if (clean.startsWith("SM-") || /\bSM-[A-Z0-9]/.test(clean)) {
    return { category: "MOBILE", label: "Mobile / Tablet", subType: "", sizeValue: null, sizeLabel: "" };
  }

  // Monitor (check before TV LS* Lifestyle TVs)
  const monMatch = clean.match(/^(?:LU|LC|LF|LT|LS)(\d{2})[A-Z]/);
  if (
    /^(LU|LC|LF|LT)/.test(clean) ||
    /^LS(19|20|22|24|27|28|32|34|43|49)[A-Z]/.test(clean) ||
    /^(S22|S24|S27|S32|S34|C24|C27|C32|C34|C49)[A-Z0-9]/.test(clean)
  ) {
    const sMatch = monMatch || clean.match(/^[SC](\d{2})/);
    const sz = sMatch ? parseInt(sMatch[1], 10) : null;
    return {
      category: "MONITOR",
      label: "Monitor",
      subType: "",
      sizeValue: sz,
      sizeLabel: sz ? `${sz}"` : "",
    };
  }

  // TV / Display
  if (clean.includes("VDE") || /^(UA|UN|UE|QA|QE|QN|LQ|LS|LH|HG|PS|LA|LE|LN|QM|QB|QH)/.test(clean)) {
    const sz = parseTvSizeFromModel(clean);
    let subType = "LED/Smart TV";
    if (/^(QA|QE|QN)/.test(clean)) subType = "QLED / Neo QLED";
    else if (/^LS(01|03|05)/.test(clean)) subType = "Lifestyle TV";
    else if (/^(LH|QM|QB|QH)/.test(clean)) subType = "Commercial Display";
    return {
      category: "TV",
      label: "TV",
      subType,
      sizeValue: sz,
      sizeLabel: sz ? `${sz}"` : "",
    };
  }

  // Refrigerator
  if (clean.includes("REF") || /^(RT|RS|RB|RF|RR|RZ|RH|RL|BRB)/.test(clean)) {
    let subType = "Refrigerator";
    if (/^RT/.test(clean)) subType = "Top Freezer";
    else if (/^RB|^BRB/.test(clean)) subType = "Bottom Freezer";
    else if (/^RS/.test(clean)) subType = "Side-by-Side";
    else if (/^RF/.test(clean)) subType = "French Door";
    else if (/^RR|^RZ/.test(clean)) subType = "Single Door";
    const capMatch = clean.match(/^(?:RT|RS|RB|RF|RR|RZ|RH|RL)(\d{2,3})/);
    const capNum = capMatch ? parseInt(capMatch[1], 10) : null;
    const sizeLabel = capNum ? (capNum >= 100 ? `~${capNum} L` : `Series ${capNum}`) : "";
    return {
      category: "REF",
      label: "Fridge",
      subType,
      sizeValue: capNum,
      sizeLabel,
    };
  }

  // Washing Machine / Combo
  if (clean.includes("WSM") || /^(WW|WA|WF|WD|WV|WR)/.test(clean)) {
    let subType = "Washer";
    if (/^WW|^WF/.test(clean)) subType = "Front Load";
    else if (/^WD/.test(clean)) subType = "Washer-Dryer";
    else if (/^WA/.test(clean)) subType = "Top Load";
    const kgMatch = clean.match(/^(?:WW|WA|WF|WD|WV|WR)(\d{2})/);
    let kg = null;
    if (kgMatch) {
      const n = parseInt(kgMatch[1], 10);
      // International WW90 -> 9 kg, WW11 -> 11 kg, WA14 -> 14 kg
      if (n >= 50 && n <= 190 && n % 5 === 0) kg = n / 10;
      else if (n >= 6 && n <= 25) kg = n;
    }
    return {
      category: "WM",
      label: "Washer",
      subType,
      sizeValue: kg,
      sizeLabel: kg ? `${kg} kg` : "",
    };
  }

  // Dryer / AirDresser
  if (/^(DV|DF)/.test(clean)) {
    const kgMatch = clean.match(/^DV(\d{2})/);
    let kg = null;
    if (kgMatch) {
      const n = parseInt(kgMatch[1], 10);
      if (n >= 50 && n <= 190 && n % 5 === 0) kg = n / 10;
      else if (n >= 6 && n <= 25) kg = n;
    }
    return {
      category: "DRYER",
      label: "Dryer",
      subType: clean.startsWith("DF") ? "AirDresser" : "Tumble Dryer",
      sizeValue: kg,
      sizeLabel: kg ? `${kg} kg` : "",
    };
  }

  // Air Conditioner
  if (clean.includes("ACN") || /^(AR|AQ|AC|AJ|AM|AS)/.test(clean)) {
    const btuMatch = clean.match(/^(?:AR|AQ|AC|AJ|AM|AS)(\d{2})/);
    const btuK = btuMatch ? parseInt(btuMatch[1], 10) : null;
    let sizeLabel = "";
    if (btuK === 9) sizeLabel = "9K BTU (~1 HP)";
    else if (btuK === 12) sizeLabel = "12K BTU (~1.5 HP)";
    else if (btuK === 18) sizeLabel = "18K BTU (~2.25 HP)";
    else if (btuK === 24) sizeLabel = "24K BTU (~3 HP)";
    else if (btuK === 36 || btuK === 48) sizeLabel = `${btuK}K BTU (~5 HP)`;
    else if (btuK) sizeLabel = `${btuK}K BTU`;
    return {
      category: "AC",
      label: "AC",
      subType: clean.startsWith("AC") ? "Commercial AC" : "Split AC",
      sizeValue: btuK,
      sizeLabel,
    };
  }

  // Microwave / Oven
  if (/^(MG|MC|MS|ME|MW|NQ|NV|NE|NX|NZ|NK|GE|CE)/.test(clean)) {
    const subType = /^(MG|MC|MS|ME|MW|GE|CE)/.test(clean) ? "Microwave" : "Built-in Oven";
    const lMatch = clean.match(/^(?:MG|MC|MS|MW|GE|CE)(\d{2})/);
    const liters = lMatch ? parseInt(lMatch[1], 10) : null;
    return {
      category: "MICROWAVE",
      label: subType,
      subType: clean.startsWith("MG") ? "Grill" : clean.startsWith("MC") ? "Convection" : clean.startsWith("MS") ? "Solo" : "",
      sizeValue: liters,
      sizeLabel: liters && liters >= 15 && liters <= 60 ? `${liters} L` : "",
    };
  }

  // Dishwasher
  if (/^DW/.test(clean)) {
    return { category: "DISHWASHER", label: "Dishwasher", subType: "", sizeValue: null, sizeLabel: "" };
  }

  // Vacuum Cleaner
  if (/^(VC|VS|VR|VU|SC)/.test(clean)) {
    return { category: "VCC", label: "Vacuum", subType: "", sizeValue: null, sizeLabel: "" };
  }

  // Audio / Soundbar
  if (/^(HW|MX|VL)/.test(clean)) {
    return { category: "AUDIO", label: "Audio", subType: "", sizeValue: null, sizeLabel: "" };
  }

  return { category: "UNKNOWN", label: "Unknown", subType: "", sizeValue: null, sizeLabel: "" };
}

// Smart editable default Item Type from BOM description / part number
export function guessTvItemType(description = "", partNo = "") {
  const d = `${description} ${partNo}`.toUpperCase();
  if (/OPEN[\s_-]*CELL/.test(d)) return "OPEN_CELL";
  if (/\bPANEL\b|DISPLAY\s*PANEL|LCM|LCD\s*PANEL|LED\s*PANEL/.test(d)) return "PANEL_REPLACEMENT";
  if (/\bCOF\b|TAB\s*IC|GATE\s*COF|SOURCE\s*COF/.test(d)) return "COF";
  return "PART_REPLACEMENT";
}

function getTier(sizeInches, tiers) {
  const sz = Number(sizeInches) || 0;
  for (const [maxSize, fee] of tiers) {
    if (sz <= maxSize) return fee;
  }
  return tiers[tiers.length - 1][1];
}

// Normalizes part quantity (integer >= 1; default 1)
export function normalizeQty(qty) {
  const n = Math.floor(Number(qty));
  return Number.isFinite(n) && n >= 1 ? n : 1;
}

// Detailed step-by-step breakdown for a single TV part (CE Equation v2.1)
// Labor/tier fee is applied ONCE per part row; basePrice = unitPrice × qty.
export function getTvPartBreakdown({ itemType, partPrice, sizeInches, qty = 1 }) {
  const type = String(itemType || "NON").trim().toUpperCase();
  const unitPrice = parseUnitPrice(partPrice);
  const safeQty = normalizeQty(qty);
  const basePrice = unitPrice * safeQty;
  const sz = Number(sizeInches) || 0;

  if (type === "NON" || basePrice <= 0) {
    return {
      itemType: type,
      unitPrice,
      qty: safeQty,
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

  let multiplier = 1.254;
  let multiplierLabel = "Tax & Margin (×1.254)";
  let tierFee = 0;
  let tierLabel = "";
  let rawTotal = 0;
  let formula = "";

  if (type === "PANEL_REPLACEMENT") {
    multiplier = 1.14;
    multiplierLabel = "VAT 14% on (Base + Tier)";
    tierFee = getTier(sz, [
      [50, 1315.78947],
      [65, 1973.68421],
      [85, 3508.77192],
      [Infinity, 5263.15789],
    ]);
    tierLabel = `Panel Tier (${sz ? sz + '"' : "default"})`;
    rawTotal = 1.14 * (basePrice + tierFee);
    formula = `1.14 × (${basePrice.toFixed(2)} + ${tierFee.toFixed(2)})`;
  } else if (type === "OPEN_CELL") {
    multiplier = 1.14;
    multiplierLabel = "VAT 14% (×1.14)";
    tierFee = getTier(sz, [
      [50, 1500],
      [65, 2250],
      [85, 4000],
      [Infinity, 6000],
    ]);
    tierLabel = `Open Cell Tier (${sz ? sz + '"' : "default"})`;
    rawTotal = basePrice * 1.14 + tierFee;
    formula = `(${basePrice.toFixed(2)} × 1.14) + ${tierFee.toFixed(2)}`;
  } else if (type === "MR") {
    tierFee = getTier(sz, [
      [32, 400],
      [40, 450],
      [50, 500],
      [65, 600],
      [Infinity, 700],
    ]);
    tierLabel = `MR Tier (${sz ? sz + '"' : "default"})`;
    rawTotal = basePrice * 1.254 + tierFee;
    formula = `(${basePrice.toFixed(2)} × 1.254) + ${tierFee.toFixed(2)}`;
  } else if (type === "PART_REPLACEMENT") {
    tierFee = getTier(sz, [
      [32, 500],
      [40, 600],
      [50, 650],
      [65, 750],
      [Infinity, 900],
    ]);
    tierLabel = `Part Replacement Tier (${sz ? sz + '"' : "default"})`;
    rawTotal = basePrice * 1.254 + tierFee;
    formula = `(${basePrice.toFixed(2)} × 1.254) + ${tierFee.toFixed(2)}`;
  } else if (type === "L3_REPAIR") {
    tierFee = getTier(sz, [
      [32, 560],
      [40, 675],
      [50, 962.5],
      [65, 1250],
      [Infinity, 1925],
    ]);
    tierLabel = `L3 Repair Tier (${sz ? sz + '"' : "default"})`;
    rawTotal = basePrice * 1.254 + tierFee;
    formula = `(${basePrice.toFixed(2)} × 1.254) + ${tierFee.toFixed(2)}`;
  } else if (type === "PANEL_COMPONENT") {
    tierFee = getTier(sz, [
      [32, 500],
      [40, 550],
      [50, 600],
      [65, 700],
      [Infinity, 850],
    ]);
    tierLabel = `Panel Component Tier (${sz ? sz + '"' : "default"})`;
    rawTotal = basePrice * 1.254 + tierFee;
    formula = `(${basePrice.toFixed(2)} × 1.254) + ${tierFee.toFixed(2)}`;
  } else if (type === "COF") {
    tierFee = getTier(sz, [
      [40, 900],
      [50, 1500],
      [58, 2100],
      [65, 2700],
      [Infinity, 3300],
    ]);
    tierLabel = `COF Tier (${sz ? sz + '"' : "default"})`;
    rawTotal = basePrice * 1.254 + tierFee;
    formula = `(${basePrice.toFixed(2)} × 1.254) + ${tierFee.toFixed(2)}`;
  } else {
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
      formula: "Unknown item type",
    };
  }

  const finalPrice = roundUpTo10(rawTotal);
  const afterMultiplier =
    type === "PANEL_REPLACEMENT"
      ? Math.round((basePrice + tierFee) * multiplier * 100) / 100
      : Math.round(basePrice * multiplier * 100) / 100;
  const multiplierAmount =
    type === "PANEL_REPLACEMENT"
      ? Math.round((basePrice + tierFee) * (multiplier - 1) * 100) / 100
      : Math.round(basePrice * (multiplier - 1) * 100) / 100;

  return {
    itemType: type,
    unitPrice: Math.round(unitPrice * 100) / 100,
    qty: safeQty,
    basePrice: Math.round(basePrice * 100) / 100,
    multiplierLabel,
    multiplierAmount,
    afterMultiplier,
    tierLabel,
    tierFee: Math.round(tierFee * 100) / 100,
    rawTotal: Math.round(rawTotal * 100) / 100,
    roundingDiff: Math.round((finalPrice - rawTotal) * 100) / 100,
    finalPrice,
    formula,
  };
}

// Exact formula matching Excel rows G39:G42 (CE Equation v2.1)
export function calculateTvPartPrice({ itemType, partPrice, sizeInches, qty = 1 }) {
  return getTvPartBreakdown({ itemType, partPrice, sizeInches, qty }).finalPrice;
}

// Exact formula matching Excel cells I39 (TOTAL PRICE) and J39 (BILLING)
export function calculateTvQuote({ sizeInches, region = "SAMSUNG LIST", parts = [] }) {
  const reg = String(region || "SAMSUNG LIST").trim().toUpperCase();
  const sz = Number(sizeInches) || 0;

  const computedParts = (Array.isArray(parts) ? parts : []).map((p) => {
    const qty = normalizeQty(p.qty);
    const breakdown = getTvPartBreakdown({
      itemType: p.itemType,
      partPrice: p.partPrice,
      sizeInches: sz,
      qty,
    });
    return { ...p, qty, finalPrice: breakdown.finalPrice, breakdown };
  });

  const sumParts = computedParts.reduce((acc, p) => acc + p.finalPrice, 0);

  let regionAddition = 0;
  let regionLabel = "SAMSUNG LIST (No extra fee)";
  if (reg === "CARRY IN") {
    regionAddition = 300;
    regionLabel = "CARRY IN (+300 EGP)";
  } else if (reg === "IN HOME") {
    regionAddition = 800;
    regionLabel = "IN HOME (+800 EGP)";
  } else if (reg === "COMPANY") {
    regionAddition = sumParts * 0.14 + 1000;
    regionLabel = `COMPANY (14% of ${sumParts.toFixed(0)} + 1,000)`;
  } else if (reg === "COMPANY SAHEL") {
    regionAddition = sumParts * 0.14 + 741;
    regionLabel = `COMPANY SAHEL (14% of ${sumParts.toFixed(0)} + 741)`;
  } else {
    regionAddition = 0;
  }

  const rawTotal = sumParts + regionAddition;
  const totalPrice = roundUpTo10(rawTotal);
  const billing = totalPrice > 0 ? Math.round((totalPrice / 1.14) * 100) / 100 : 0;

  return {
    equationVersion: EQUATION_VERSION,
    sizeInches: sz,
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

// ============================================================================
// CE Equation Pricing Engine — Non-TV / Home Appliance (HA) section
// Reverse-engineered directly from CE Equation V 0.0.2.1.xlsx (Rows 14–18, 47, 50–56).
// Pure, DOM-free ES module so both the Chrome extension and KE System can reuse it unchanged.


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
// Labor/tier fee is applied ONCE per part row; basePrice = unitPrice × qty.
export function getHaPartBreakdown({ category, itemType, partPrice, qty = 1 }) {
  const cat = String(category || "").trim().toUpperCase();
  const type = String(itemType || "NON").trim().toUpperCase();
  const unitPrice = parseUnitPrice(partPrice);
  const safeQty = normalizeQty(qty);
  const basePrice = unitPrice * safeQty;

  if (type === "NON" || basePrice <= 0) {
    return {
      itemType: type,
      unitPrice,
      qty: safeQty,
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
    unitPrice: Math.round(unitPrice * 100) / 100,
    qty: safeQty,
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

export function calculateHaPartPrice({ category, itemType, partPrice, qty = 1 }) {
  return getHaPartBreakdown({ category, itemType, partPrice, qty }).finalPrice;
}

/**
 * Exact formula matching Excel cells I14 (TOTAL PRICE) and J14 (BILLING) for HA categories.
 */
export function calculateHaQuote({ category, region = "SAMSUNG LIST", parts = [] }) {
  const cat = String(category || "").trim().toUpperCase();
  const reg = String(region || "SAMSUNG LIST").trim().toUpperCase();

  const computedParts = (Array.isArray(parts) ? parts : []).map((p) => {
    const qty = normalizeQty(p.qty);
    const breakdown = getHaPartBreakdown({
      category: cat,
      itemType: p.itemType,
      partPrice: p.partPrice,
      qty,
    });
    return { ...p, qty, finalPrice: breakdown.finalPrice, breakdown };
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
// ============================================================================
// Unified TV + HA Calculator Entry Point (auto-detects from category or model)
// ============================================================================
export function calculateQuote({ model = "", category = "", sizeInches = 0, region = "SAMSUNG LIST", parts = [] } = {}) {
  const decoded = model ? decodeSamsungModel(model) : null;
  const cat = String(category || decoded?.category || "TV").trim().toUpperCase();
  if (HA_CATEGORIES.includes(cat)) {
    return calculateHaQuote({ category: cat, region, parts });
  }
  const sz = Number(sizeInches) || (decoded && (decoded.category === "TV" || decoded.category === "MONITOR") ? decoded.sizeValue : 0) || 0;
  return calculateTvQuote({ sizeInches: sz, region, parts });
}
