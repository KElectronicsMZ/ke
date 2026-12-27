// Technician Arabic/English part keyword dictionary -> GSPN #partDesc search terms.
// Pure, DOM-free ES module so it can be shared between the extension and KE System UI.
//
// Each entry maps a spoken technician term (`techTerm`) to:
//   - searchTerms: substrings/tokens to look for in GSPN Parts Description (#partDesc)
//   - requireAllSearchTerms: when true, ALL searchTerms must appear in description
//   - excludeTerms: optional substrings in description that disqualify the row (e.g. HOLDER-LGP, LEAFLET)
//   - preferTerms: optional stronger disambiguators when multiple rows share a searchTerm
//   - preferLocations: optional GSPN Location column hints (e.g., "MAIN", "POWER")
//   - preferPartPrefixes: optional Samsung Part No prefixes (e.g., "BN94-", "BN44-", "BN59-")
//   - requirePrice: true when the real serviceable part always carries a unit price
//   - requireStatusSA: true when Status === "SA" should be strongly preferred
//   - wordBoundary: optional tokens that must match as standalone tokens (avoids DC matching VDC)
//   - devices: optional device categories from decodeSamsungModel() (empty = any device)

export const PART_KEYWORD_MAP = [
  // --- TV / Display ---
  {
    techTerm: "كارت باور",
    searchTerms: ["DC", "VSS"],
    preferTerms: ["VSS-PD", "VSS", "PD BOARD", "SMPS", "POWER BOARD", "AC/DC"],
    excludeTerms: ["POWER CORD", "LEAD CONNECTOR", "BRACKET", "HOLDER"],
    preferLocations: ["POWER"],
    preferPartPrefixes: ["BN44-"],
    wordBoundary: ["DC", "VSS"],
    requirePrice: true,
    requireStatusSA: true,
    devices: ["TV", "MONITOR"],
  },
  {
    techTerm: "كارت مين",
    searchTerms: ["PCB", "MAIN"],
    requireAllSearchTerms: true,
    preferTerms: ["ASSY PCB MAIN", "MAIN PCB", "PCB MAIN", "PCB-MAIN"],
    excludeTerms: ["MICOM", "BRACKET", "HOLDER", "SOURCE"],
    preferLocations: ["MAIN"],
    preferPartPrefixes: ["BN94-"],
    wordBoundary: ["PCB", "MAIN"],
    requirePrice: true,
    requireStatusSA: true,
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
  {
    techTerm: "ريموت",
    searchTerms: ["REMOCON"],
    preferTerms: ["REMOCON-SMART", "REMOCON"],
    excludeTerms: ["LEAFLET", "MANUAL"],
    preferPartPrefixes: ["BN59-"],
    requirePrice: true,
    devices: ["TV", "MONITOR"],
  },
  {
    techTerm: "دفيوزر",
    searchTerms: ["OPTICAL SHEET-DIFFUSER", "DIFFUSER"],
    preferTerms: ["OPTICAL SHEET-DIFFUSER"],
    preferPartPrefixes: ["BN61-"],
    requirePrice: true,
    devices: ["TV", "MONITOR"],
  },
  {
    techTerm: "ريفلكتور",
    searchTerms: ["OPTICAL SHEET-REFLECTOR", "REFLECTOR"],
    preferTerms: ["OPTICAL SHEET-REFLECTOR"],
    preferPartPrefixes: ["BN61-"],
    requirePrice: true,
    devices: ["TV", "MONITOR"],
  },
  {
    techTerm: "LGP",
    searchTerms: ["LGP"],
    preferTerms: ["LGP;"],
    excludeTerms: ["HOLDER-LGP", "HOLDER"],
    preferPartPrefixes: ["BN61-"],
    wordBoundary: ["LGP"],
    requirePrice: true,
    devices: ["TV", "MONITOR"],
  },
  {
    techTerm: "شيت أوبتيكال",
    searchTerms: ["OPTICAL SHEET-COMPLEX", "OPTICAL SHEET"],
    preferTerms: ["OPTICAL SHEET-COMPLEX"],
    excludeTerms: ["DIFFUSER", "REFLECTOR", "CONNECTOR"],
    preferPartPrefixes: ["BN61-"],
    requirePrice: true,
    devices: ["TV", "MONITOR"],
  },
  {
    techTerm: "سماعات",
    searchTerms: ["ASSY SPEAKER", "SPEAKER"],
    preferTerms: ["ASSY SPEAKER"],
    preferLocations: ["P-SPEAKER"],
    preferPartPrefixes: ["BN96-"],
    requirePrice: true,
    devices: ["TV", "MONITOR"],
  },
  {
    techTerm: "شاسيه",
    searchTerms: ["ASSY CHASSIS"],
    preferTerms: ["ASSY CHASSIS REAR", "ASSY CHASSIS FRONT", "ASSY CHASSIS"],
    excludeTerms: ["LABEL", "SCREW"],
    preferPartPrefixes: ["BN96-", "BN91-"],
    requirePrice: true,
    requireStatusSA: true,
    devices: ["TV", "MONITOR"],
  },
  {
    techTerm: "تي كون",
    searchTerms: ["T-CON", "TCON"],
    preferTerms: ["T-CON"],
    requirePrice: true,
    devices: ["TV", "MONITOR"],
  },
  {
    techTerm: "كابل داتا",
    searchTerms: ["LEAD CONNECTOR"],
    excludeTerms: ["POWER"],
    preferPartPrefixes: ["BN39-"],
    requirePrice: false,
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
    searchTerms: ["PCS EEPROM", "ASSY PCB MAIN"],
    preferTerms: ["PCS EEPROM", "EEPROM", "ASSY PCB MAIN"],
    preferPartPrefixes: ["DC94-", "DC92-", "DC82-"],
    excludeTerms: ["BRACKET", "HOLDER"],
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
  {
    techTerm: "درج مسحوق",
    searchTerms: ["ASSY DRAWER", "HOUSING DRAWER"],
    preferTerms: ["ASSY DRAWER", "HOUSING DRAWER"],
    preferPartPrefixes: ["DC97-"],
    requirePrice: false,
    devices: ["WM"],
  },
  {
    techTerm: "خرطوم صرف",
    searchTerms: ["HOSE DRAIN", "HOSE-DRAIN"],
    preferTerms: ["HOSE DRAIN"],
    preferPartPrefixes: ["DC62-"],
    requirePrice: false,
    devices: ["WM", "DISHWASHER"],
  },
  {
    techTerm: "حلة غسالة",
    searchTerms: ["ASSY DRUM", "ASSY TUB"],
    preferTerms: ["ASSY DRUM", "ASSY TUB"],
    preferPartPrefixes: ["DC97-"],
    requirePrice: true,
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
    excludeTerms: ["INDUCTOR"],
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
    excludeTerms: ["FIXER"],
    requirePrice: false,
    devices: ["REF"],
  },
  {
    techTerm: "SENSOR COIL",
    searchTerms: ["SENSOR TEMP"],
    preferTerms: ["SENSOR TEMP"],
    excludeTerms: ["FIXER"],
    preferLocations: ["A1018"],
    preferPartPrefixes: ["DA32-"],
    requirePrice: true,
    requireStatusSA: true,
    devices: ["REF"],
  },
  {
    techTerm: "كارتة ثلاجة",
    searchTerms: ["ASSY PCB MAIN", "ASSY PCB"],
    preferTerms: ["ASSY PCB MAIN"],
    excludeTerms: ["INVERTER", "BRACKET", "HOLDER"],
    preferPartPrefixes: ["DA92-", "DA82-"],
    requirePrice: true,
    devices: ["REF"],
  },
  {
    techTerm: "ايس ميكر",
    searchTerms: ["ICE MAKER"],
    preferTerms: ["ASSY ICE MAKER", "ICE MAKER"],
    requirePrice: true,
    devices: ["REF"],
  },
  {
    techTerm: "درج ثلاجة",
    searchTerms: ["ASSY DRAWER", "BOX-VEG"],
    preferTerms: ["ASSY DRAWER"],
    preferPartPrefixes: ["DA97-"],
    requirePrice: false,
    devices: ["REF"],
  },

  // --- Microwave (MICROWAVE) ---
  {
    techTerm: "ماجنترون",
    searchTerms: ["ASSY-MGT", "MAGNETRON"],
    preferTerms: ["ASSY-MGT"],
    preferPartPrefixes: ["OM75"],
    requirePrice: true,
    requireStatusSA: true,
    devices: ["MICROWAVE"],
  },
  {
    techTerm: "دايود مايكرويف",
    searchTerms: ["DIODE-H.V"],
    preferTerms: ["DIODE-H.V"],
    excludeTerms: ["RECTIFIER", "0402"],
    preferPartPrefixes: ["DE59-"],
    requirePrice: true,
    devices: ["MICROWAVE"],
  },
  {
    techTerm: "فيوز مايكرويف",
    searchTerms: ["ASSY H.V.FUSE", "H.V.FUSE"],
    preferTerms: ["ASSY H.V.FUSE"],
    preferPartPrefixes: ["DE91-"],
    requirePrice: true,
    devices: ["MICROWAVE"],
  },
  {
    techTerm: "مكثف مايكرويف",
    searchTerms: ["C-OIL HIGH VOLTAGE"],
    preferTerms: ["C-OIL HIGH VOLTAGE"],
    preferPartPrefixes: ["2501-"],
    requirePrice: true,
    devices: ["MICROWAVE"],
  },
  {
    techTerm: "كارتة مايكرويف",
    searchTerms: ["ASSY PCB MAIN"],
    preferTerms: ["ASSY PCB MAIN"],
    preferPartPrefixes: ["DE92-"],
    requirePrice: true,
    devices: ["MICROWAVE"],
  },
  {
    techTerm: "ميكا",
    searchTerms: ["MICA"],
    preferTerms: ["COVER MICA", "MICA"],
    requirePrice: false,
    devices: ["MICROWAVE"],
  },

  // --- Vacuum Cleaner (VCC) ---
  {
    techTerm: "موتور مكنسة",
    searchTerms: ["MOTOR FAN-AC"],
    preferTerms: ["MOTOR FAN-AC"],
    excludeTerms: ["CASE MOTOR", "HARNESS"],
    preferPartPrefixes: ["DJ31-"],
    requirePrice: true,
    requireStatusSA: true,
    devices: ["VCC"],
  },
  {
    techTerm: "فلاتر مكنسة",
    searchTerms: ["ASSY FILTER DUST", "FILTER-INSERT"],
    preferTerms: ["ASSY FILTER DUST", "FILTER-INSERT"],
    preferPartPrefixes: ["DJ97-", "DJ63-"],
    requirePrice: true,
    requireStatusSA: true,
    devices: ["VCC"],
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
    excludeTerms: ["HIGH VOLTAGE"],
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

const _wordBoundaryRegexCache = new Map();

function isStatusSA(rawStatus) {
  return String(rawStatus || "").trim().toUpperCase() === "SA";
}

function matchesToken(textUpper, token, useWordBoundary) {
  const t = String(token || "").trim().toUpperCase();
  if (!t) return false;
  if (useWordBoundary) {
    // PERF-10: Cache compiled word-boundary regexes once instead of rebuilding per keystroke
    let rx = _wordBoundaryRegexCache.get(t);
    if (!rx) {
      rx = new RegExp(`(?:^|[^A-Z0-9])${escapeRegExp(t)}(?:$|[^A-Z0-9])`);
      _wordBoundaryRegexCache.set(t, rx);
    }
    return rx.test(textUpper);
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
  const partNo = String(partRow?.partNo || "").toUpperCase();
  const cat = String(deviceCategory || "UNKNOWN").toUpperCase();
  if (!desc && !loc) return { primary: null, matches: [] };

  const priced = hasPositivePrice(partRow?.unitPrice);
  const statusSA = isStatusSA(partRow?.status);
  const hits = [];

  for (const entry of PART_KEYWORD_MAP) {
    if (!Array.isArray(entry.searchTerms) || entry.searchTerms.length === 0) continue;

    // Respect device category when both are known
    const hasDeviceFilter = Array.isArray(entry.devices) && entry.devices.length > 0;
    const deviceMatches = !hasDeviceFilter || cat === "UNKNOWN" || entry.devices.includes(cat);
    if (hasDeviceFilter && cat !== "UNKNOWN" && !deviceMatches) continue;

    // Skip disqualified rows (e.g., HOLDER-LGP, LEAFLET-REMOTE CONTROL, FIXER-SENSOR)
    if (Array.isArray(entry.excludeTerms) && entry.excludeTerms.length > 0) {
      const excluded = entry.excludeTerms.some((ex) => {
        const exUp = String(ex || "").trim().toUpperCase();
        return exUp && (desc.includes(exUp) || partNo.startsWith(exUp));
      });
      if (excluded) continue;
    }

    const wbSet = new Set((entry.wordBoundary || []).map((t) => t.toUpperCase()));
    const matchedTerms = entry.searchTerms.filter((t) =>
      matchesToken(desc, t, wbSet.has(t.toUpperCase()))
    );
    if (matchedTerms.length === 0) continue;
    if (entry.requireAllSearchTerms && matchedTerms.length < entry.searchTerms.length) continue;

    const preferHits = (entry.preferTerms || []).filter((t) => desc.includes(t.toUpperCase()));
    const locHits = (entry.preferLocations || []).filter((t) => loc.includes(t.toUpperCase()));
    const prefixHits = (entry.preferPartPrefixes || []).filter((p) =>
      partNo.startsWith(String(p || "").toUpperCase())
    );

    // Avoid false positives on power boards (e.g., IC-DC/DC CONVERTER or VARISTOR...VDC)
    // unless a strong preferTerm (like VSS), preferLocation (like POWER), or BN44- prefix also hits.
    if (
      entry.techTerm === "كارت باور" &&
      preferHits.length === 0 &&
      locHits.length === 0 &&
      prefixHits.length === 0
    ) {
      continue;
    }

    let score = matchedTerms.length * 10;
    if (preferHits.length > 0) score += preferHits.length * 15;
    if (locHits.length > 0) score += locHits.length * 20;
    if (prefixHits.length > 0) score += 25;
    if (entry.requirePrice && priced) score += 12;
    if (entry.requirePrice && !priced) score -= 10;
    if (entry.requireStatusSA && statusSA) score += 15;
    if (entry.requireStatusSA && !statusSA) score -= 8;
    if (hasDeviceFilter && deviceMatches && cat !== "UNKNOWN") score += 8;

    hits.push({
      techTerm: entry.techTerm,
      score,
      matchedTerms,
      preferHits,
      locHits,
      prefixHits,
      hasPrice: priced,
      statusSA,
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
 * Refines "كارت مين" badges INDEPENDENTLY PER VERSION (never drops parts across versions).
 * Priority ladder within each version:
 *   1. BN94-* rows with Status === "SA" or positive unit price
 *   2. Rows with Location === "MAIN"
 *   3. Rows with Status === "SA" or positive unit price
 *   4. Fallback: keep ALL matching "كارت مين" rows (preserves BN41-* bare PCB when no BN94-* exists)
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
    const isMainAssy = (r) =>
      String(r?.partNo || "").trim().toUpperCase().startsWith("BN94-") &&
      (isStatusSA(r?.status) || hasPositivePrice(r?.unitPrice));
    const isMainLoc = (r) => String(r?.location || "").trim().toUpperCase() === "MAIN";
    const isActiveOrPriced = (r) => isStatusSA(r?.status) || hasPositivePrice(r?.unitPrice);

    let keepPredicate = null;
    if (groupRows.some(isMainAssy)) {
      keepPredicate = isMainAssy;
    } else if (groupRows.some(isMainLoc)) {
      keepPredicate = isMainLoc;
    } else if (groupRows.some(isActiveOrPriced)) {
      keepPredicate = isActiveOrPriced;
    }

    if (keepPredicate) {
      for (const r of groupRows) {
        if (!keepPredicate(r)) {
          r.techKeyword = "";
        }
      }
    }
  }
  return rows;
}
