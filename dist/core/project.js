import { safeUrl } from './text.js';
export const PROJECT_FILE = 'frontpage.json';
export const SCHEMA_VERSION = 1;
export const DEFAULT_SITE = {
    title: 'THE FRONT PAGE',
    tagline: '',
    author: '',
    url: '',
    refreshMinutes: 10,
    inbox: { perFeed: 20, maxItems: 500, maxAgeDays: 14 },
};
/** A few general news sources a new site can start with. */
export const STARTER_SOURCES = [
    { url: 'https://hnrss.org/frontpage', title: 'Hacker News' },
    { url: 'https://feeds.bbci.co.uk/news/world/rss.xml', title: 'BBC News: World' },
    { url: 'https://feeds.npr.org/1001/rss.xml', title: 'NPR News' },
    { url: 'https://www.theguardian.com/world/rss', title: 'The Guardian: World' },
    { url: 'https://www.theverge.com/rss/index.xml', title: 'The Verge' },
];
export function newProject(site = {}) {
    return { version: SCHEMA_VERSION, site: { ...DEFAULT_SITE, inbox: { ...DEFAULT_SITE.inbox }, ...site }, follows: [], picks: [] };
}
// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------
const str = (v) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const num = (v, fallback, min, max) => typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : fallback;
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const opt = (s) => s || undefined;
// Pick ids are short, lowercase and letters-only, so they can never be confused with an
// inbox number. No vowels, so they don't spell words.
const ID_ALPHABET = 'bcdfghjkmnpqrstvwxz';
export const isPickId = (s) => /^[bcdfghjkmnpqrstvwxz]{3,8}$/.test(s);
/** A new id not in `taken`. Three letters (6,859 combinations); longer if those run short. */
export function newPickId(taken) {
    const used = new Set(taken);
    for (let len = 3;; len++) {
        for (let attempt = 0; attempt < 50; attempt++) {
            const bytes = globalThis.crypto.getRandomValues(new Uint8Array(len));
            const id = Array.from(bytes, (b) => ID_ALPHABET[b % ID_ALPHABET.length]).join('');
            if (!used.has(id))
                return id;
        }
    }
}
/** Accepts "example.com" as well as full URLs. */
export const normalizeUrl = (input) => safeUrl(/^[a-z][a-z0-9+.-]*:/i.test(input.trim()) ? input : `https://${input.trim()}`);
export function validateProject(raw) {
    const warnings = [];
    const r = obj(raw);
    const s = obj(r.site);
    const inbox = obj(s.inbox);
    const site = {
        title: str(s.title) || DEFAULT_SITE.title,
        tagline: str(s.tagline),
        author: str(s.author),
        url: safeUrl(str(s.url)),
        refreshMinutes: num(s.refreshMinutes, DEFAULT_SITE.refreshMinutes, 0, 1440),
        inbox: {
            perFeed: num(inbox.perFeed, DEFAULT_SITE.inbox.perFeed, 1, 100),
            maxItems: num(inbox.maxItems, DEFAULT_SITE.inbox.maxItems, 10, 5000),
            maxAgeDays: num(inbox.maxAgeDays, DEFAULT_SITE.inbox.maxAgeDays, 1, 3650),
        },
    };
    const follows = [];
    (Array.isArray(r.follows) ? r.follows : []).forEach((entry, i) => {
        const f = typeof entry === 'string' ? { url: entry } : obj(entry);
        const url = normalizeUrl(str(f.url));
        if (!url)
            return warnings.push(`follows[${i}]: invalid URL; skipped`);
        if (follows.some((x) => x.url === url))
            return;
        follows.push({ url, name: opt(str(f.name)), title: opt(str(f.title)), site: opt(safeUrl(str(f.site))) });
    });
    const picks = [];
    let assignedIds = false;
    const rawPicks = (Array.isArray(r.picks) ? r.picks : []).map(obj);
    // Keep every valid id first, so a pick missing one can't be handed an id that's already used.
    const ids = new Set();
    const keptId = rawPicks.map((p) => {
        const id = str(p.id).toLowerCase();
        if (!isPickId(id) || ids.has(id))
            return '';
        ids.add(id);
        return id;
    });
    rawPicks.forEach((p, i) => {
        const url = safeUrl(str(p.url));
        if (!url)
            return warnings.push(`picks[${i}]: invalid URL; skipped`);
        let id = keptId[i];
        if (!id) {
            id = newPickId(ids);
            ids.add(id);
            assignedIds = true;
        }
        picks.push({
            id,
            url,
            // Older files had a separate headline in the curator's own words; it becomes the take.
            comment: opt(str(p.comment)) ?? opt(str(p.headline)),
            title: opt(str(p.title)),
            description: opt(str(p.description)),
            image: opt(safeUrl(str(p.image))),
            archived: opt(str(p.archived)),
            source: opt(str(p.source)),
            sourceUrl: opt(safeUrl(str(p.sourceUrl))),
            added: opt(str(p.added)),
        });
    });
    // `assignedIds`: some picks got new ids, so the caller should save right away, or the ids
    // shown to the user would be different on the next load.
    return { data: { version: SCHEMA_VERSION, site, follows, picks }, warnings, assignedIds };
}
export function parseProject(text) {
    let raw;
    try {
        raw = JSON.parse(text);
    }
    catch (err) {
        throw new Error(`${PROJECT_FILE} is not valid JSON: ${err.message}`);
    }
    const version = obj(raw).version;
    if (typeof version === 'number' && version > SCHEMA_VERSION) {
        throw new Error(`${PROJECT_FILE} was written by a newer version of frontpage (format v${version}); please upgrade`);
    }
    return validateProject(raw);
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/**
 * Three-way list merge keyed by `key`: starts from `theirs`, drops entries we removed since
 * `base`, applies our edits, and adds our new entries (at the front when `newFirst`).
 */
function mergeList(key, base, ours, theirs, newFirst) {
    const b = new Map(base.map((x) => [key(x), x]));
    const o = new Map(ours.map((x) => [key(x), x]));
    const kept = theirs
        .filter((x) => !(b.has(key(x)) && !o.has(key(x))))
        .map((x) => {
        const mine = o.get(key(x));
        const was = b.get(key(x));
        return mine && was && !same(mine, was) ? mine : x;
    });
    const have = new Set(kept.map(key));
    const added = ours.filter((x) => !b.has(key(x)) && !have.has(key(x)));
    return newFirst ? [...added, ...kept] : [...kept, ...added];
}
/**
 * Merges two edited copies of a project that started from `base`: one edited here (`ours`),
 * one edited elsewhere, e.g. posts made from the browser (`theirs`). Neither side's additions,
 * removals or edits are lost; when both edited the same entry or setting, ours wins.
 */
export function mergeProjects(base, ours, theirs) {
    const site = JSON.parse(JSON.stringify(theirs.site));
    for (const k of Object.keys(ours.site)) {
        if (!same(ours.site[k], base.site[k]))
            site[k] = ours.site[k];
    }
    const picks = mergeList((p) => p.id, base.picks, ours.picks, theirs.picks, true);
    // The same page could have been posted on both sides under different ids; keep the first.
    const urls = new Set();
    return {
        version: SCHEMA_VERSION,
        site,
        follows: mergeList((f) => f.url, base.follows, ours.follows, theirs.follows, false),
        picks: picks.filter((p) => !urls.has(p.url) && urls.add(p.url)),
    };
}
/** Deterministic, diff-friendly JSON. Undefined fields are dropped. */
export function serializeProject(data) {
    return JSON.stringify({ ...data, version: SCHEMA_VERSION, picks: data.picks }, null, 2) + '\n';
}
