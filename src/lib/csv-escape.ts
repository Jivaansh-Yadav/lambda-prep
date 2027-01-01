/**
 * Formula-safe CSV cell serialization shared by Admin exports and Spreadsheet Reader.
 * Neutralizes spreadsheet formula injection prefixes (`=`, `+`, `-`, `@`, tab, CR)
 * while preserving legitimate negative numbers and signed percentage strings.
 */

const PLAIN_NEGATIVE_NUMBER_RE = /^-\d+(?:,\d{3})*(?:\.\d+)?%?$/;
const FORMULA_PREFIX_RE = /^(?:[=+\-@\t\r]|\s+[=+\-@])/;

export function neutralizeCsvFormula(text: string): string {
  if (!text) return text;
  if (PLAIN_NEGATIVE_NUMBER_RE.test(text.trim())) {
    return text;
  }
  if (FORMULA_PREFIX_RE.test(text)) {
    return `'${text}`;
  }
  return text;
}

export function escapeCsvCell(
  value: unknown,
  options?: { preserveNewlines?: boolean },
): string {
  const raw = String(value ?? '');
  const normalized = options?.preserveNewlines ? raw : raw.replace(/\r\n|\r|\n/g, ' ');
  const safe = neutralizeCsvFormula(normalized);
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}
