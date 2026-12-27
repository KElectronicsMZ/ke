// Verified GSPN branch codes (#asc_code) & location keywords

export const BRANCHES = {
  ALEX: "0004969685",     // K-Electronics Elibrahemia ALEXANDRIA
  KAFR: "0004969681",     // K-Electronics Kafr El Dawar BEHERA
  MATROUH: "0004969684",  // K-Electronics Marsa Matrouh
  AMREYA: "0004960219",   // Khalafallah Electronics ALEXANDERIA EL Amreya
};

export const BRANCH_LABELS = {
  "0004969685": "Elibrahemia",
  "0004969681": "Kafr El Dawar",
  "0004969684": "Marsa Matrouh",
  "0004960219": "Khalafallah (Amreya)",
};

export const BRANCH_KEYWORDS = [
  {
    code: BRANCHES.KAFR,
    words: ["kafr", "dawar", "behera", "beheira", "damanhor", "damanhur", "كفر", "دوار", "بحيرة", "بحيره", "دمنهور", "ابو حمص", "أبو حمص", "مطامير"],
  },
  {
    code: BRANCHES.MATROUH,
    words: ["matrouh", "matruh", "dabaa", "alamein", "salloum", "مطروح", "ضبعة", "ضبعه", "العلمين", "العالمين", "السلوم", "مرسى مطروح", "الحمام"],
  },
  {
    code: BRANCHES.AMREYA,
    words: ["amreya", "amrya", "amerya", "عامرية", "عامريه", "العامرية", "العامريه", "برج العرب"],
  },
  {
    code: BRANCHES.ALEX,
    words: ["alex", "alexandria", "ibrahimia", "elibrahemia", "smouha", "agamy", "sidi bishr", "اسكندرية", "إسكندرية", "الاسكندرية", "الإسكندرية", "الابراهيمية", "سموحة", "العجمي", "سيدي بشر"],
  },
];
