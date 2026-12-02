import { APP_NAME, APP_URL, resolveFeed } from '../core/index.js';
const CONCURRENCY = 8;
const USER_AGENT = `${APP_NAME} (+${APP_URL})`;
/** Fetches every followed source and merges them into one inbox, newest first. */
export async function aggregate(follows, config, now = Date.now()) {
    const statuses = [];
    const perFeed = [];
    const queue = follows.map((f, i) => ({ f, i }));
    const worker = async () => {
        for (let job = queue.shift(); job; job = queue.shift()) {
            const { f, i } = job;
            try {
                const { url, feed } = await resolveFeed(f.url, { userAgent: USER_AGENT });
                const title = f.name || feed.title || f.title || new URL(url).hostname;
                const items = feed.items
                    .sort((a, b) => b.published - a.published)
                    .slice(0, config.inbox.perFeed)
                    .map((it) => ({ ...it, summary: it.summary.slice(0, 600), feedTitle: title, feedUrl: url }));
                perFeed[i] = items;
                statuses[i] = { input: f.url, url, title, siteUrl: feed.siteUrl, isCurator: feed.isCurator, ok: true, count: items.length };
            }
            catch (err) {
                perFeed[i] = [];
                statuses[i] = {
                    input: f.url, url: f.url, title: f.name || f.title || f.url, siteUrl: f.site ?? '', isCurator: false, ok: false,
                    error: err instanceof Error ? (err.name === 'TimeoutError' ? 'Timed out' : err.message) : String(err), count: 0,
                };
            }
        }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, follows.length) }, worker));
    const cutoff = now - config.inbox.maxAgeDays * 86_400_000;
    const seen = new Set();
    const items = perFeed
        .flat()
        .filter((it) => it.published >= cutoff)
        .sort((a, b) => b.published - a.published)
        .filter((it) => {
        // The same story often arrives from several feeds; keep the first (newest) copy.
        const key = it.link || `${it.feedUrl}#${it.id}`;
        if (seen.has(key))
            return false;
        seen.add(key);
        return true;
    })
        .slice(0, config.inbox.maxItems);
    return { generated: new Date(now).toISOString(), feeds: statuses, items };
}
