// Reads a web page's title, description, site name and preview image, for picking stories by URL.
// Browser-safe: no Node imports.
import { fetchText, parseAttrs } from './fetch.js';
import { decodeEntities, htmlToText, safeUrl } from './text.js';
export function extractPageMeta(html, pageUrl) {
    // Only the <head> matters; avoid scanning megabytes of body.
    const head = html.slice(0, 200_000).split(/<body[\s>]/i)[0];
    const meta = {};
    for (const m of head.matchAll(/<meta\b[^>]*>/gi)) {
        const a = parseAttrs(m[0]);
        const key = (a.property ?? a.name ?? '').toLowerCase();
        if (key && a.content && !(key in meta))
            meta[key] = a.content;
    }
    const titleTag = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(head)?.[1] ?? '';
    const canonical = [...head.matchAll(/<link\b[^>]*>/gi)].map((m) => parseAttrs(m[0])).find((a) => a.rel?.toLowerCase() === 'canonical');
    return {
        url: safeUrl(meta['og:url'], pageUrl) || safeUrl(canonical?.href, pageUrl) || pageUrl,
        title: htmlToText(meta['og:title'] ?? meta['twitter:title'] ?? decodeEntities(titleTag)).slice(0, 300),
        description: htmlToText(meta['og:description'] ?? meta['twitter:description'] ?? meta.description ?? '').slice(0, 500),
        siteName: htmlToText(meta['og:site_name'] ?? '').slice(0, 100),
        image: safeUrl(meta['og:image'] ?? meta['twitter:image'], pageUrl),
    };
}
export async function fetchPageMeta(url, opts = {}) {
    const res = await fetchText(url, { maxBytes: 2 * 1024 * 1024, ...opts });
    return extractPageMeta(res.body, res.url);
}
