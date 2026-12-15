/**
 * Texts and names in the page's language. The code is written in English; a page that embeds the globe (EDUFY's
 * Atlas) hands over its translations as JSON in <script type="application/json" id="globe-i18n">, keyed by the
 * English text, and sets <html lang>. Every text goes through tr('…') with the English written out, so the host can
 * list them (EDUFY's tests read them from the built file).
 */
const page = typeof document !== 'undefined' ? document : null;

function json<T>(id: string, fallback: T): T {
  try { return JSON.parse(page?.getElementById(id)?.textContent || 'null') ?? fallback; } catch { return fallback; }
}

const table: Record<string, string> = json('globe-i18n', {});
export const lang = page?.documentElement.lang || 'en';

/** The text in the page's language; {0}, {1} are filled in. */
export function tr(text: string, ...args: (string | number)[]): string {
  return (table[text] || text).replace(/\{(\d)\}/g, (_, i: string) => String(args[Number(i)] ?? ''));
}

/** A number written the page's way: 1.5 in English, 1,5 in Swedish. */
export const num = (n: number, digits = 0) =>
  n.toLocaleString(lang, { minimumFractionDigits: digits, maximumFractionDigits: digits });

let regions: Intl.DisplayNames | null = null;
try { regions = new Intl.DisplayNames([lang], { type: 'region' }); } catch { /* an old browser: English names */ }

/** A country's name in the page's language from its two-letter code (Sverige, Suède), else the English name. */
export function countryName(code: string | undefined, english: string): string {
  if (lang === 'en' || !code || !regions) return english;
  try { return regions.of(code) ?? english; } catch { return english; }
}

/** "Stockholm, Paris and Berlin" the page's way. */
export function list(items: string[]): string {
  try { return new Intl.ListFormat(lang, { type: 'conjunction' }).format(items); } catch { return items.join(', '); }
}

export { json as pageJson };
