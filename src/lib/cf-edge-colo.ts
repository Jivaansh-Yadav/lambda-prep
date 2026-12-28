/**
 * Pure helpers for extracting Cloudflare's 3-letter IATA edge location code
 * from `CF-Ray` / `X-Lambda-Edge-Colo` HTTP headers and mapping it to a city name.
 */

export interface EdgeLocationInfo {
  /** Uppercase 3-letter IATA airport/colo code (e.g. `"BOM"`). */
  code: string;
  /** Human-readable city name when known (e.g. `"Mumbai"`). */
  city: string | null;
  /** Display label such as `"Mumbai (BOM)"` or `"XYZ"` if unmapped. */
  label: string;
}

const IATA_CODE_RE = /^[A-Z]{3}$/;
const CF_RAY_COLO_RE = /-([A-Za-z]{3})$/;

/** Major Cloudflare PoP IATA codes prioritized for India, South Asia, APAC, Europe, and Americas. */
export const CLOUDFLARE_COLO_CITIES: Readonly<Record<string, string>> = {
  // India
  AMD: "Ahmedabad",
  BBI: "Bhubaneswar",
  BHO: "Bhopal",
  BLR: "Bengaluru",
  BOM: "Mumbai",
  CCU: "Kolkata",
  CJB: "Coimbatore",
  CNN: "Kannur",
  COK: "Kochi",
  DEL: "New Delhi",
  GAU: "Guwahati",
  HYD: "Hyderabad",
  IDR: "Indore",
  IXC: "Chandigarh",
  JAI: "Jaipur",
  KNU: "Kanpur",
  LKO: "Lucknow",
  MAA: "Chennai",
  NAG: "Nagpur",
  PAT: "Patna",
  PNQ: "Pune",
  STV: "Surat",
  SXR: "Srinagar",
  TRV: "Thiruvananthapuram",
  VTZ: "Visakhapatnam",

  // South Asia & Middle East
  BAH: "Manama",
  CMB: "Colombo",
  DAC: "Dhaka",
  DOH: "Doha",
  DXB: "Dubai",
  ISB: "Islamabad",
  JED: "Jeddah",
  KHI: "Karachi",
  KTM: "Kathmandu",
  KWI: "Kuwait City",
  LHE: "Lahore",
  MCT: "Muscat",
  MLE: "Malé",
  RUH: "Riyadh",

  // APAC
  AKL: "Auckland",
  BKK: "Bangkok",
  CGK: "Jakarta",
  HAN: "Hanoi",
  HKG: "Hong Kong",
  HND: "Tokyo",
  ICN: "Seoul",
  KIX: "Osaka",
  KUL: "Kuala Lumpur",
  MEL: "Melbourne",
  MNL: "Manila",
  NRT: "Tokyo",
  PER: "Perth",
  PNH: "Phnom Penh",
  SGN: "Ho Chi Minh City",
  SIN: "Singapore",
  SYD: "Sydney",
  TPE: "Taipei",

  // Europe
  AMS: "Amsterdam",
  ARN: "Stockholm",
  BCN: "Barcelona",
  BER: "Berlin",
  BRU: "Brussels",
  CDG: "Paris",
  DUB: "Dublin",
  FRA: "Frankfurt",
  GVA: "Geneva",
  HEL: "Helsinki",
  LHR: "London",
  LIS: "Lisbon",
  MAD: "Madrid",
  MAN: "Manchester",
  MRS: "Marseille",
  MUC: "Munich",
  MXP: "Milan",
  OSL: "Oslo",
  OTP: "Bucharest",
  PRG: "Prague",
  VIE: "Vienna",
  WAW: "Warsaw",
  ZRH: "Zurich",

  // Americas & Africa
  ATL: "Atlanta",
  BOS: "Boston",
  CPT: "Cape Town",
  DFW: "Dallas",
  EWR: "Newark",
  GRU: "São Paulo",
  IAD: "Ashburn",
  JFK: "New York",
  JNB: "Johannesburg",
  LAX: "Los Angeles",
  MIA: "Miami",
  ORD: "Chicago",
  SEA: "Seattle",
  SFO: "San Francisco",
  SJC: "San Jose",
  YYZ: "Toronto",
};

/** Normalizes a raw 3-letter IATA colo code to uppercase, or `null` if invalid. */
export function normalizeColoCode(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().toUpperCase();
  return IATA_CODE_RE.test(trimmed) ? trimmed : null;
}

/**
 * Extracts the trailing 3-letter IATA code from a Cloudflare `CF-Ray` header
 * (e.g. `"8f3a1c2d4e5f6789-BOM"` → `"BOM"`).
 */
export function extractColoFromCfRay(cfRay: string | null | undefined): string | null {
  if (!cfRay) return null;
  const match = CF_RAY_COLO_RE.exec(cfRay.trim());
  if (!match?.[1]) return null;
  return match[1].toUpperCase();
}

/**
 * Extracts the 3-letter IATA edge code from response headers, preferring
 * `X-Lambda-Edge-Colo` and falling back to `CF-Ray`.
 */
export function extractEdgeColo(
  headers: Pick<Headers, "get"> | null | undefined,
): string | null {
  if (!headers) return null;
  return (
    normalizeColoCode(headers.get("x-lambda-edge-colo")) ??
    extractColoFromCfRay(headers.get("cf-ray"))
  );
}

/** Maps a 3-letter IATA code to its city name, or `null` if not in the table. */
export function getCityForColo(code: string | null | undefined): string | null {
  const normalized = normalizeColoCode(code);
  if (!normalized) return null;
  return CLOUDFLARE_COLO_CITIES[normalized] ?? null;
}

/** Formats a 3-letter IATA code into `{ code, city, label }` for UI display. */
export function formatEdgeLocation(code: string | null | undefined): EdgeLocationInfo | null {
  const normalized = normalizeColoCode(code);
  if (!normalized) return null;
  const city = CLOUDFLARE_COLO_CITIES[normalized] ?? null;
  return {
    code: normalized,
    city,
    label: city ? `${city} (${normalized})` : normalized,
  };
}
