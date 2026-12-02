// Fetching and feed discovery, built only on the standard `fetch` API so it runs in Node,
// browsers (with CORS) and extensions (without CORS limits). Browser-safe: no Node imports.
import type { ParsedFeed } from './model.ts';
import { parseFeed } from './parse.ts';
import { decodeEntities, safeUrl } from './text.ts';

export type FetchOptions = {
  timeoutMs?: number;
  maxBytes?: number;
  /** Ignored by browsers, which don't allow overriding it. */
  userAgent?: string;
};

const DEFAULTS = { timeoutMs: 15_000, maxBytes: 5 * 1024 * 1024 };

async function readLimited(res: Response, maxBytes: number): Promise<Uint8Array> {
  if (Number(res.headers.get('content-length') ?? 0) > maxBytes) throw new Error('Response is too large');
  if (!res.body) return new Uint8Array(await res.arrayBuffer());
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new Error('Response is too large');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

function decode(bytes: Uint8Array, contentType: string): string {
  let charset = /charset=["']?([\w-]+)/i.exec(contentType)?.[1];
  if (!charset) {
    const head = new TextDecoder('latin1').decode(bytes.subarray(0, 512));
    charset = /<\?xml[^>]*encoding=["']([\w-]+)["']/i.exec(head)?.[1] ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1];
  }
  try {
    return new TextDecoder(charset ?? 'utf-8').decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

export async function fetchText(url: string, opts: FetchOptions = {}): Promise<{ url: string; contentType: string; body: string }> {
  const { timeoutMs, maxBytes } = { ...DEFAULTS, ...opts };
  if (!safeUrl(url)) throw new Error('Only http and https URLs are supported');
  const headers: Record<string, string> = {
    Accept: 'application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.9, text/html;q=0.8, */*;q=0.5',
  };
  if (opts.userAgent) headers['User-Agent'] = opts.userAgent;

  const res = await fetch(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const finalUrl = res.url || url;
  if (!safeUrl(finalUrl)) throw new Error('Redirected to a non-http URL');
  const contentType = res.headers.get('content-type') ?? '';
  return { url: finalUrl, contentType, body: decode(await readLimited(res, maxBytes), contentType) };
}

export function parseAttrs(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const m of tag.matchAll(/([a-zA-Z:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
    attrs[m[1].toLowerCase()] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? '');
  }
  return attrs;
}

/** Finds feeds advertised by an HTML page through <link rel="alternate">. */
export function discoverFeeds(html: string, pageUrl: string): string[] {
  const found: string[] = [];
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const a = parseAttrs(m[0]);
    const rels = (a.rel ?? '').toLowerCase().split(/\s+/);
    if (rels.includes('alternate') && /application\/(rss|atom)\+xml/i.test(a.type ?? '')) {
      const u = safeUrl(a.href, pageUrl);
      if (u && !found.includes(u)) found.push(u);
    }
  }
  return found;
}

const GUESS_PATHS = ['/feed', '/rss.xml', '/feed.xml', '/atom.xml', '/index.xml'];

/**
 * Fetches a URL that is either a feed or a web page, and returns the feed.
 * Web pages are searched for <link rel="alternate">, then common feed paths are tried.
 */
export async function resolveFeed(inputUrl: string, opts: FetchOptions = {}): Promise<{ url: string; feed: ParsedFeed }> {
  const first = await fetchText(inputUrl, opts);
  const direct = parseFeed(first.body, first.url);
  if (direct) return { url: first.url, feed: direct };

  const candidates = discoverFeeds(first.body, first.url);
  if (candidates.length === 0) {
    for (const p of GUESS_PATHS) candidates.push(new URL(p, first.url).toString());
  }
  for (const candidate of candidates) {
    try {
      const res = await fetchText(candidate, opts);
      const feed = parseFeed(res.body, res.url);
      if (feed) return { url: res.url, feed };
    } catch {
      // try the next candidate
    }
  }
  throw new Error('No RSS or Atom feed found');
}
