/** `URL.parse`, which Node.js 21 does not have: null when `text` is not a URL. */
export function parseUrl(text: string, base?: string): URL | null {
  return URL.canParse(text, base) ? new URL(text, base) : null;
}
