/**
 * The `link` custom field type — an External Link.
 *
 * An admin adds a field of this type ("Brochure", "Catalogue", "Video",
 * "Google Review page") and whoever fills the record pastes a web address into
 * it. Wherever the record is then read — web detail pages, the phone — the
 * value is a tappable link instead of a line of text nobody can use.
 *
 * Everything here is deliberately dependency-free so the phone app can hold an
 * identical copy without pulling in anything from the web app.
 */

/** Schemes we are willing to turn into a clickable link. */
const SAFE_SCHEMES = ['http:', 'https:', 'mailto:', 'tel:'];

/**
 * What to actually open for a value the user typed.
 *
 * People paste "www.ozzo.co.in" and "ozzo.co.in" far more often than they
 * paste a full address, and a bare host in an `href` is read as a RELATIVE
 * path — "ozzo.co.in" would open `app.ozzo.co.in/products/ozzo.co.in`. So a
 * value with no scheme gets `https://`.
 *
 * Returns null when there is nothing safely openable, which is the signal to
 * show the text plainly rather than as a dead link. `javascript:` and `data:`
 * values therefore never become clickable.
 */
export function normalizeLinkValue(raw: string | null | undefined): string | null {
  const value = (raw ?? '').trim();
  if (!value) return null;

  // A scheme is letters/digits/+/-/. followed by a colon. Anything that has
  // one must be on the allow-list; anything that has none gets https://.
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(value);
  const candidate = hasScheme ? value : `https://${value}`;

  try {
    const url = new URL(candidate);
    if (!SAFE_SCHEMES.includes(url.protocol.toLowerCase())) return null;
    // "https://" alone parses but goes nowhere.
    if (!url.hostname && url.protocol !== 'mailto:' && url.protocol !== 'tel:') return null;
    return url.toString();
  } catch {
    return null;
  }
}

/**
 * The short text to show for a link, so a 200-character tracking URL does not
 * break the layout of a detail card. The full address is still what opens, and
 * is put in the `title`/long-press text by the callers.
 */
export function linkDisplayLabel(raw: string | null | undefined, maxLength = 42): string {
  const value = (raw ?? '').trim();
  if (!value) return '';
  const normalized = normalizeLinkValue(value);
  if (!normalized) return value;

  let label = normalized;
  try {
    const url = new URL(normalized);
    if (url.protocol === 'mailto:' || url.protocol === 'tel:') {
      label = decodeURIComponent(url.pathname);
    } else {
      // Drop the scheme and a leading www. — nobody reads those, and the space
      // is better spent on the part of the address that identifies the page.
      const host = url.host.replace(/^www\./i, '');
      const rest = `${url.pathname === '/' ? '' : url.pathname}${url.search}${url.hash}`;
      label = `${host}${rest}`;
    }
  } catch {
    label = value;
  }

  return label.length > maxLength ? `${label.slice(0, maxLength - 1)}…` : label;
}

/** True when the value cannot be turned into something openable. */
export function isInvalidLinkValue(raw: string | null | undefined): boolean {
  const value = (raw ?? '').trim();
  if (!value) return false; // blank is "not filled in", not "wrong"
  return normalizeLinkValue(value) === null;
}
