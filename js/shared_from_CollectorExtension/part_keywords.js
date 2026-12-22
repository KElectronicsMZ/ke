// Technician Arabic/English part keyword dictionary -> GSPN #partDesc search terms.
// Pure, DOM-free ES module so it can be shared between the extension and future KE System UI.
//
// Each entry maps a spoken technician term (`techTerm`) to:
//   - searchTerms: substrings/tokens to look for in GSPN Parts Description (#partDesc)
//   - preferTerms: optional stronger disambiguators when multiple rows share a searchTerm
//   - preferLocations: optional GSPN Location column hints (e.g., "POWER" for power board)
//   - requirePrice: true when the real serviceable part always carries a unit price
//   - wordBoundary: optional tokens that must match as standalone tokens (avoids DC matching VDC)
//   - devices: optional device categories from decodeSamsungModel() (empty = any device)

export const PART_KEYWORD_MAP = [
  // --- TV / Display ---
  {
    techTerm: "كارت باور",
    searchTerms: ["DC", "VSS"],
    preferTerms: ["VSS-PD", "VSS", "PD BOARD", "SMPS", "POWER BOARD", "AC/DC"],
    preferLocations: ["POWER"],
    wordBoundary: ["DC", "VSS"],
    requirePrice: true,
    devices: ["TV", "MONITOR"],
  },
  {
    techTerm: "كارت مين",
    searchTerms: ["PCB", "MAIN"],
    requireAllSearchTerms: true,
    preferTerms: ["ASSY PCB MAIN", "MAIN PCB", "PCB MAIN", "PCB-MAIN"],
    preferLocations: ["MAIN"],
    wordBoundary: ["PCB", "MAIN"],
    requirePrice: true,
    devices: ["TV", "MONITOR"],
  },
  {
    techTerm: "IR",
    searchTerms: ["P-FUNCTION"],
    preferTerms: ["FUNCTION", "IR"],
    requirePrice: false,
    devices: ["TV", "MONITOR"],
  },
  {
    techTerm: "اوبن سيل",
    searchTerms: ["ASSY OPEN CELL"],
    preferTerms: ["ASSY OPEN CELL"],
    requirePrice: true,
    devices: ["TV", "MONITOR"],
  },
  {
    techTerm: "ليد بار",
    searchTerms: ["LED BAR"],
    preferTerms: ["ASSY LED BAR", "LED BAR"],
    requirePrice: true,
    devices: ["TV", "MONITOR"],
  },

  // --- Washing Machine (WM) ---
  {
    techTerm: "طلمبة",
    searchTerms: ["PUMP DRAIN"],
    preferTerms: ["PUMP DRAIN"],
    requirePrice: true,
    devices: ["WM", "DISHWASHER"],
  },
  {
    techTerm: "غطاء طلمبة كامل",
    searchTerms: ["ASSY PUMP DRAIN"],
    preferTerms: ["ASSY PUMP DRAIN"],
    requirePrice: true,
    devices: ["WM"],
  },
  {
    techTerm: "صمام مياه",
    searchTerms: ["VALVE"],
    preferTerms: ["VALVE WATER", "ASSY VALVE"],
    requirePrice: false,
    devices: ["WM", "DISHWASHER", "REF"],
  },
  {
    techTerm: "مروحة غسالة كاملة",
    searchTerms: ["PULSATOR"],
    preferTerms: ["ASSY PULSATOR", "PULSATOR"],
    requirePrice: false,
    devices: ["WM"],
  },
  {
    techTerm: "المساعدين",
    searchTerms: ["DAMPER"],
    preferTerms: ["ASSY DAMPER", "DAMPER"],
    requirePrice: false,
    devices: ["WM"],
  },
  {
    techTerm: "جيربوكس",
    searchTerms: ["CLUTCH"],
    preferTerms: ["ASSY CLUTCH", "CLUTCH"],
    requirePrice: true,
    devices: ["WM"],
  },
  {
    techTerm: "صامولة",
    searchTerms: ["NUT"],
    wordBoundary: ["NUT"],
    requirePrice: false,
    devices: ["WM"],
  },
  {
    techTerm: "ليفل",
    searchTerms: ["SENSOR PRESSURE"],
    preferTerms: ["SENSOR PRESSURE"],
    requirePrice: false,
    devices: ["WM"],
  },
  {
    techTerm: "صليبة الحلة",
    searchTerms: ["FLANG"],
    preferTerms: ["FLANGE", "FLANG", "SHAFT"],
    requirePrice: true,
    devices: ["WM"],
  },
  {
    techTerm: "كارت باور الغسالة",
    searchTerms: ["PCS EEPROM"],
    preferTerms: ["PCS EEPROM", "EEPROM", "ASSY PCB MAIN"],
    requirePrice: true,
    devices: ["WM"],
  },
  {
    techTerm: "سير الغسالة",
    searchTerms: ["BELT RUBBER"],
    preferTerms: ["BELT RUBBER"],
    requirePrice: false,
    devices: ["WM", "DRYER"],
  },
  {
    techTerm: "كابستور غسالة - سينسور",
    searchTerms: ["C-MOTOR RUN"],
    preferTerms: ["C-MOTOR RUN"],
    requirePrice: false,
    devices: ["WM"],
  },
  {
    techTerm: "شداد الصرف",
    searchTerms: ["MOTOR DRAIN"],
    preferTerms: ["MOTOR DRAIN"],
    requirePrice: false,
    devices: ["WM"],
  },
  {
    techTerm: "كاوتشة باب الغسالة",
    searchTerms: ["DOOR-DIAPHRAGM"],
    preferTerms: ["DOOR-DIAPHRAGM", "DIAPHRAGM"],
    requirePrice: false,
    devices: ["WM"],
  },
  {
    techTerm: "ذراع اتزان الغسالة",
    searchTerms: ["ASSY CHECKER"],
    preferTerms: ["ASSY CHECKER"],
    requirePrice: false,
    devices: ["WM"],
  },

  // --- Refrigerator (REF) ---
  {
    techTerm: "موتور الثلاجة",
    searchTerms: ["COMP"],
    wordBoundary: ["COMP"],
    preferTerms: ["COMPRESSOR", "COMP"],
    requirePrice: true,
    devices: ["REF"],
  },
  {
    techTerm: "دكت ثلاجة أو إيفاب",
    searchTerms: ["DUCT"],
    preferTerms: ["DUCT"],
    requirePrice: false,
    devices: ["REF"],
  },
  {
    techTerm: "DUCT",
    searchTerms: ["EVAP"],
    preferTerms: ["EVAP", "ASSY EVAP"],
    requirePrice: false,
    devices: ["REF"],
  },
  {
    techTerm: "DUCT كامل",
    searchTerms: ["ASSY COVER DAMPER"],
    preferTerms: ["ASSY COVER DAMPER"],
    requirePrice: false,
    devices: ["REF"],
  },
  {
    techTerm: "مجموعة الموتور",
    searchTerms: ["RELAY PROTECTOR"],
    preferTerms: ["RELAY PROTECTOR"],
    requirePrice: false,
    devices: ["REF"],
  },
  {
    techTerm: "كاوتشة الثلاجة",
    searchTerms: ["DOOR GASKET"],
    preferTerms: ["DOOR GASKET", "GASKET"],
    requirePrice: false,
    devices: ["REF"],
  },
  {
    techTerm: "HEATER",
    searchTerms: ["HEATER GLASS"],
    preferTerms: ["HEATER GLASS", "HEATER"],
    requirePrice: false,
    devices: ["REF"],
  },
  {
    techTerm: "THERMO FUSE",
    searchTerms: ["THERMO FUSE"],
    preferTerms: ["THERMO FUSE"],
    requirePrice: false,
    devices: ["REF"],
  },
  {
    techTerm: "THERMO DISK",
    searchTerms: ["SENSOR"],
    preferTerms: ["THERMO", "BIMETAL", "SENSOR"],
    requirePrice: false,
    devices: ["REF"],
  },
  {
    techTerm: "SENSOR COIL",
    searchTerms: [], // Placeholder — needs live GSPN BOM survey to finalize keyword
    requirePrice: false,
    devices: ["REF", "AC"],
  },

  // --- Air Conditioner (AC) ---
  {
    techTerm: "فلتر أمامي",
    searchTerms: ["FILTER CYCLE"],
    preferTerms: ["FILTER CYCLE"],
    requirePrice: false,
    devices: ["AC", "WM", "DRYER"],
  },
  {
    techTerm: "فلتر خلفي",
    searchTerms: ["ASSY FILTER"],
    preferTerms: ["ASSY FILTER"],
    requirePrice: false,
    devices: ["AC", "WM", "DRYER"],
  },
  {
    techTerm: "سينسور مكثف",
    searchTerms: ["HARNESS MOTOR"],
    preferTerms: ["HARNESS MOTOR"],
    requirePrice: false,
    devices: ["AC"],
  },
  {
    techTerm: "الكابستور",
    searchTerms: ["C-OIL"],
    preferTerms: ["C-OIL"],
    requirePrice: false,
    devices: ["AC", "REF"],
  },
  {
    techTerm: "شاشة تكييف",
    searchTerms: ["DISPLAY"],
    preferTerms: ["ASSY DISPLAY", "DISPLAY"],
    requirePrice: false,
    devices: ["AC"],
  },
  {
    techTerm: "ريسيفر",
    searchTerms: ["ASSY SUB"],
    preferTerms: ["ASSY SUB"],
    requirePrice: false,
    devices: ["AC"],
  },
  {
    techTerm: "كويل",
    searchTerms: ["COND-EVAP"],
    preferTerms: ["COND-EVAP"],
    requirePrice: true,
    devices: ["AC"],
  },
  {
    techTerm: "كباس",
    searchTerms: ["RCP", "COMP"],
    preferTerms: ["RCP", "COMPRESSOR", "COMP"],
    wordBoundary: ["RCP", "COMP"],
    requirePrice: true,
    devices: ["AC"],
  },
  {
    techTerm: "كابيلري",
    searchTerms: ["CAPPILLARY", "CAPILLARY"],
    preferTerms: ["CAPPILLARY", "CAPILLARY"],
    requirePrice: false,
    devices: ["AC", "REF"],
  },
  {
    techTerm: "ملف معاكس",
    searchTerms: ["4WAY"],
    preferTerms: ["4WAY", "4-WAY"],
    requirePrice: false,
    devices: ["AC"],
  },
  {
    techTerm: "ريشة التكييف",
    searchTerms: ["BLADE"],
    preferTerms: ["BLADE"],
    requirePrice: false,
    devices: ["AC"],
  },

  // --- Shared / Cross-Category ---
  {
    techTerm: "موتور",
    searchTerms: ["MOTOR FAN"],
    preferTerms: ["MOTOR FAN"],
    requirePrice: false,
    devices: ["AC", "REF", "MICROWAVE"],
  },
  {
    techTerm: "كارت انفرتر",
    searchTerms: ["INVERTER"],
    preferTerms: ["ASSY PCB INVERTER", "INVERTER"],
    requirePrice: true,
    devices: ["AC", "REF", "WM"],
  },
  {
    techTerm: "السينسور",
    searchTerms: ["THERMISTOR"],
    preferTerms: ["THERMISTOR"],
    requirePrice: false,
    devices: ["AC", "REF", "WM", "DRYER", "MICROWAVE"],
  },
  {
    techTerm: "كارت تاتش",
    searchTerms: ["SWITCH MEMBRANE"],
    preferTerms: ["SWITCH MEMBRANE"],
    requirePrice: false,
    devices: ["MICROWAVE", "WM", "REF"],
  },
  {
    techTerm: "سويتش الباب",
    searchTerms: ["SWITCH DOOR"],
    preferTerms: ["SWITCH DOOR"],
    requirePrice: false,
    devices: ["WM", "MICROWAVE", "REF", "DRYER", "DISHWASHER"],
  },
  {
    techTerm: "ضفيرة",
    searchTerms: ["ASSY WIRE HARNESS"],
    preferTerms: ["ASSY WIRE HARNESS", "WIRE HARNESS"],
    requirePrice: false,
    devices: [],
  },
];

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hasPositivePrice(rawPrice) {
  if (typeof rawPrice === "number") return rawPrice > 0;
  const cleaned = String(rawPrice || "").replace(/,/g, "").replace(/\[.*?\]/g, "").trim();
  const m = cleaned.match(/\d+(?:\.\d+)?/);
  return m ? parseFloat(m[0]) > 0 : false;
}

function matchesToken(textUpper, token, useWordBoundary) {
  const t = String(token || "").trim().toUpperCase();
  if (!t) return false;
  if (useWordBoundary) {
    return new RegExp(`(?:^|[^A-Z0-9])${escapeRegExp(t)}(?:$|[^A-Z0-9])`).test(textUpper);
  }
  return textUpper.includes(t);
}

/**
 * Matches a GSPN BOM row against PART_KEYWORD_MAP.
 * Returns { primary, matches } where primary is the highest-scoring keyword (or null).
 * Does NOT mutate the original row description.
 */
export function matchPartTechKeywords(partRow, deviceCategory = "UNKNOWN") {
  const desc = String(partRow?.description || "").toUpperCase();
  const loc = String(partRow?.location || "").toUpperCase();
  const cat = String(deviceCategory || "UNKNOWN").toUpperCase();
  if (!desc && !loc) return { primary: null, matches: [] };

  const priced = hasPositivePrice(partRow?.unitPrice);
  const hits = [];

  for (const entry of PART_KEYWORD_MAP) {
    if (!Array.isArray(entry.searchTerms) || entry.searchTerms.length === 0) continue;

    // Respect device category when both are known
    const hasDeviceFilter = Array.isArray(entry.devices) && entry.devices.length > 0;
    const deviceMatches = !hasDeviceFilter || cat === "UNKNOWN" || entry.devices.includes(cat);
    if (hasDeviceFilter && cat !== "UNKNOWN" && !deviceMatches) continue;

    const wbSet = new Set((entry.wordBoundary || []).map((t) => t.toUpperCase()));
    const matchedTerms = entry.searchTerms.filter((t) =>
      matchesToken(desc, t, wbSet.has(t.toUpperCase()))
    );
    if (matchedTerms.length === 0) continue;
    if (entry.requireAllSearchTerms && matchedTerms.length < entry.searchTerms.length) continue;

    const preferHits = (entry.preferTerms || []).filter((t) => desc.includes(t.toUpperCase()));
    const locHits = (entry.preferLocations || []).filter((t) => loc.includes(t.toUpperCase()));

    // Avoid false positives on power boards (e.g., IC-DC/DC CONVERTER or VARISTOR...VDC)
    // unless a strong preferTerm (like VSS) or preferLocation (like POWER) also hits.
    if (entry.techTerm === "كارت باور" && preferHits.length === 0 && locHits.length === 0) {
      continue;
    }

    let score = matchedTerms.length * 10;
    if (preferHits.length > 0) score += preferHits.length * 15;
    if (locHits.length > 0) score += locHits.length * 20;
    if (entry.requirePrice && priced) score += 12;
    if (entry.requirePrice && !priced) score -= 10;
    if (hasDeviceFilter && deviceMatches && cat !== "UNKNOWN") score += 8;

    hits.push({
      techTerm: entry.techTerm,
      score,
      matchedTerms,
      preferHits,
      locHits,
      hasPrice: priced,
    });
  }

  hits.sort((a, b) => b.score - a.score);
  return {
    primary: hits.length > 0 ? hits[0] : null,
    matches: hits,
  };
}

/**
 * Looks up the GSPN search keyword(s) for a given Arabic/English technician term.
 */
export function getSearchHintForTerm(term) {
  const target = String(term || "").trim().toLowerCase();
  if (!target) return null;
  return (
    PART_KEYWORD_MAP.find((e) => e.techTerm.toLowerCase() === target) ||
    PART_KEYWORD_MAP.find((e) => e.techTerm.toLowerCase().includes(target)) ||
    null
  );
}

/**
 * Refines "كارت مين" badges across a list of matched rows (grouped per version).
 * - If any "كارت مين" row in a version has Location === "MAIN", keep the badge ONLY on those rows.
 * - If none in that version has Location === "MAIN", keep all "كارت مين" badges (fallback).
 */
export function refineMainboardKeywords(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return rows;
  const groups = new Map();
  for (const row of rows) {
    if (String(row?.techKeyword || "").trim() !== "كارت مين") continue;
    const key = String(row?.version || "__ALL__").trim().toUpperCase();
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  for (const groupRows of groups.values()) {
    const hasMainLoc = groupRows.some(
      (r) => String(r?.location || "").trim().toUpperCase() === "MAIN"
    );
    if (hasMainLoc) {
      for (const r of groupRows) {
        if (String(r?.location || "").trim().toUpperCase() !== "MAIN") {
          r.techKeyword = "";
        }
      }
    }
  }
  return rows;
}
