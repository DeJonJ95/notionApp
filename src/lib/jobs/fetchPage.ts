// Reads a page the user linked to. Callers must check isOwner first: sign-up
// is open, and this hands an attacker-chosen server's response to Node's
// fetch decoders.

import { stripHtml } from './jsonld';

const MAX_HTML = 3 * 1024 * 1024;
const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';

// Block obvious SSRF targets.
function isBlockedHost(host: string): boolean {
  const h = host.toLowerCase();
  if (h === 'localhost' || h.endsWith('.localhost') || h === '::1') return true;
  if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h)) return true;
  if (/^169\.254\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  if (h === '0.0.0.0') return true;
  return false;
}

export function pageUrl(raw: string): URL | null {
  try {
    const url = new URL(raw);
    return /^https?:$/.test(url.protocol) && !isBlockedHost(url.hostname) ? url : null;
  } catch {
    return null;
  }
}

// Browser-like UA: many sites block default fetch agents.
export async function fetchHtml(target: URL, unreachable: string): Promise<{ html: string } | { error: string }> {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12_000);
    const res = await fetch(target.toString(), {
      headers: { 'User-Agent': BROWSER_UA, Accept: 'text/html,*/*' },
      signal: ctrl.signal,
    });
    const html = (await res.text()).slice(0, MAX_HTML);
    clearTimeout(timer);
    return res.ok ? { html } : { error: `The page returned ${res.status}` };
  } catch {
    return { error: unreachable };
  }
}

/** What a reader sees on a page, led by its own description. Menus, footers and code are dropped. */
export function pageText(html: string): string {
  const meta = (html.match(/<meta\b[^>]*>/gi) ?? []).find((m) => /(name|property)=["'](og:)?description["']/i.test(m));
  const description = /content="([^"]*)"|content='([^']*)'/i.exec(meta ?? '');
  const body = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(head|script|style|noscript|template|svg|nav|footer)\b[\s\S]*?<\/\1\s*>/gi, ' ');
  return stripHtml(`${description?.[1] ?? description?.[2] ?? ''}<br>${body}`).replace(/\n\s*\n+/g, '\n');
}
