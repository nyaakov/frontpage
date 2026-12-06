// Feed parsing: RSS 2.0, Atom 1.0, RSS 1.0 (RDF), plus frontpage curator extensions.
// Browser-safe: no Node imports.
import { XMLParser } from 'fast-xml-parser';
import { NS } from './model.js';
import { decodeEntities, htmlToText, safeUrl } from './text.js';
const MAX_ITEMS = 100;
const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    textNodeName: '#text',
    parseTagValue: false,
    parseAttributeValue: false,
    trimValues: true,
    processEntities: true,
    htmlEntities: true,
    isArray: (name) => name === 'item' || name === 'entry' || name === 'link',
});
function deepText(v) {
    if (typeof v === 'string')
        return v;
    if (typeof v === 'number')
        return String(v);
    if (Array.isArray(v))
        return v.map(deepText).join(' ');
    if (v && typeof v === 'object') {
        return Object.entries(v)
            .filter(([k]) => !k.startsWith('@_'))
            .map(([, x]) => deepText(x))
            .join(' ');
    }
    return '';
}
function txt(v) {
    if (v == null)
        return '';
    if (Array.isArray(v))
        return txt(v[0]);
    if (typeof v === 'object' && '#text' in v)
        return String(v['#text']);
    return deepText(v).trim();
}
function pickLink(v) {
    const links = v == null ? [] : Array.isArray(v) ? v : [v];
    for (const l of links) {
        if (typeof l === 'string') {
            if (l.trim())
                return l.trim();
            continue;
        }
        const href = l?.['@_href'];
        const rel = l?.['@_rel'];
        if (href && (!rel || rel === 'alternate'))
            return href;
        if (!href && txt(l))
            return txt(l);
    }
    return '';
}
/** Finds the prefix the document bound to the frontpage namespace, e.g. "fp". */
function curatorPrefix(root) {
    if (!root || typeof root !== 'object')
        return null;
    for (const [k, v] of Object.entries(root)) {
        if (k.startsWith('@_xmlns:') && v === NS)
            return k.slice('@_xmlns:'.length);
    }
    return null;
}
function parseDate(s) {
    if (!s)
        return null;
    const t = Date.parse(s.trim());
    return Number.isFinite(t) ? t : null;
}
const asList = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
const isImageType = (t) => typeof t === 'string' && /^image\//i.test(t);
/** Image URLs from Media RSS elements on `n` (an item or a media:group). */
function mediaImages(n) {
    const out = [];
    for (const m of asList(n?.['media:content'])) {
        const type = m?.['@_type'];
        const medium = m?.['@_medium'];
        if (m?.['@_url'] && (medium === 'image' || isImageType(type) || (!type && !medium)))
            out.push(m['@_url']);
    }
    for (const m of asList(n?.['media:thumbnail']))
        if (m?.['@_url'])
            out.push(m['@_url']);
    return out;
}
/** The best preview image for a feed item: Media RSS, then image enclosures, then the first <img> in its HTML. */
function itemImage(it, html) {
    const candidates = [...asList(it['media:group']).flatMap(mediaImages), ...mediaImages(it)];
    for (const e of asList(it.enclosure))
        if (isImageType(e?.['@_type']) && e?.['@_url'])
            candidates.push(e['@_url']);
    for (const l of asList(it.link))
        if (l?.['@_rel'] === 'enclosure' && isImageType(l?.['@_type']) && l?.['@_href'])
            candidates.push(l['@_href']);
    const img = /<img\b[^>]*?\bsrc\s*=\s*["']([^"']+)["']/i.exec(html)?.[1];
    if (img)
        candidates.push(decodeEntities(img));
    return candidates.find((c) => typeof c === 'string' && c.trim()) ?? '';
}
function finishItem(base, raw, now) {
    const link = safeUrl(raw.link, base);
    const title = htmlToText(raw.title);
    const id = raw.id.trim() || link || (title ? `${title}|${raw.date}` : '');
    if (!id)
        return null;
    return {
        id,
        title: title.slice(0, 500),
        link,
        summary: htmlToText(raw.html).slice(0, 2000),
        image: safeUrl(raw.image, base) || undefined,
        // Don't let future-dated items pin themselves to the top.
        published: Math.min(parseDate(raw.date) ?? now, now),
    };
}
export function parseFeed(xml, feedUrl, now = Date.now()) {
    let doc;
    try {
        doc = parser.parse(xml);
    }
    catch {
        return null;
    }
    if (!doc || typeof doc !== 'object')
        return null;
    const items = (raw, map) => (raw ?? []).slice(0, MAX_ITEMS).map(map).filter((x) => x !== null);
    // RSS 2.0
    const channel = Array.isArray(doc.rss?.channel) ? doc.rss.channel[0] : doc.rss?.channel;
    if (channel) {
        const p = curatorPrefix(doc.rss);
        return {
            title: htmlToText(txt(channel.title)),
            siteUrl: safeUrl(pickLink(channel.link), feedUrl),
            description: htmlToText(txt(channel.description)).slice(0, 1000),
            isCurator: p !== null,
            items: items(channel.item, (it) => {
                const guid = txt(it.guid);
                const guidIsLink = it.guid?.['@_isPermaLink'] !== 'false' && /^https?:\/\//i.test(guid);
                const item = finishItem(feedUrl, {
                    id: guid,
                    title: txt(it.title),
                    link: pickLink(it.link) || (guidIsLink ? guid : ''),
                    html: txt(it.description) || txt(it['content:encoded']),
                    date: txt(it.pubDate) || txt(it['dc:date']),
                    image: itemImage(it, `${txt(it.description)} ${txt(it['content:encoded'])}`),
                }, now);
                if (item && p) {
                    const sourceUrl = safeUrl(it.source?.['@_url']);
                    item.curator = {
                        headline: htmlToText(txt(it[`${p}:headline`])) || undefined,
                        comment: htmlToText(txt(it[`${p}:comment`])) || undefined,
                        originalTitle: htmlToText(txt(it[`${p}:originalTitle`])) || undefined,
                        source: sourceUrl ? { title: htmlToText(txt(it.source)), url: sourceUrl } : undefined,
                    };
                }
                return item;
            }),
        };
    }
    // Atom
    if (doc.feed) {
        const f = doc.feed;
        return {
            title: htmlToText(txt(f.title)),
            siteUrl: safeUrl(pickLink(f.link), feedUrl),
            description: htmlToText(txt(f.subtitle)).slice(0, 1000),
            isCurator: false,
            items: items(f.entry, (e) => finishItem(feedUrl, {
                id: txt(e.id),
                title: txt(e.title),
                link: pickLink(e.link),
                html: txt(e.summary) || txt(e.content),
                date: txt(e.published) || txt(e.updated),
                image: itemImage(e, `${txt(e.summary)} ${txt(e.content)}`),
            }, now)),
        };
    }
    // RSS 1.0 (RDF)
    const rdf = doc['rdf:RDF'];
    if (rdf?.channel) {
        const ch = Array.isArray(rdf.channel) ? rdf.channel[0] : rdf.channel;
        return {
            title: htmlToText(txt(ch.title)),
            siteUrl: safeUrl(pickLink(ch.link), feedUrl),
            description: htmlToText(txt(ch.description)).slice(0, 1000),
            isCurator: false,
            items: items(rdf.item, (it) => finishItem(feedUrl, {
                id: it['@_rdf:about'] ?? '',
                title: txt(it.title),
                link: pickLink(it.link),
                html: txt(it.description) || txt(it['content:encoded']),
                date: txt(it['dc:date']),
                image: itemImage(it, `${txt(it.description)} ${txt(it['content:encoded'])}`),
            }, now)),
        };
    }
    return null;
}
/** Parses an OPML subscription list into feed URLs and titles. */
export function parseOpml(xml) {
    const opmlParser = new XMLParser({
        ignoreAttributes: false,
        attributeNamePrefix: '@_',
        isArray: (name) => name === 'outline',
    });
    let doc;
    try {
        doc = opmlParser.parse(xml);
    }
    catch {
        return [];
    }
    const out = [];
    const walk = (outlines) => {
        for (const o of outlines ?? []) {
            const url = safeUrl(o['@_xmlUrl']) || safeUrl(o['@_htmlUrl']) || safeUrl(o['@_url']);
            if (url)
                out.push({ url, title: String(o['@_title'] ?? o['@_text'] ?? '') });
            walk(o.outline);
        }
    };
    walk(doc?.opml?.body?.outline);
    return out;
}
/* eslint-enable @typescript-eslint/no-explicit-any */
