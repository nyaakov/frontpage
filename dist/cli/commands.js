import { spawnSync } from 'node:child_process';
import { cpSync, createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { aggregate } from '../builder/aggregate.js';
import { build as buildSite } from '../builder/build.js';
import { addFollow, addPick, APP_NAME, APP_URL, fetchPageMeta, findPick, getSiteValue, hostOf, movePick, newProject, normalizeUrl, OpError, parseOpml, parseSlot, PROJECT_FILE, removeFollows, removePicks, renameFollow, resolveFeed, setSiteValue, SITE_KEYS, updatePick, } from '../core/index.js';
import { loadInboxCache, loadProject, projectFile, saveInboxCache, saveProject } from '../node/store.js';
import { ago, ask, c, confirm, fit, interactive, str } from './ui.js';
const USER_AGENT = `${APP_NAME} (+${APP_URL})`;
const TEMPLATE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'template');
const STARTER_SOURCES = [
    { url: 'https://hnrss.org/frontpage', title: 'Hacker News' },
    { url: 'https://feeds.bbci.co.uk/news/world/rss.xml', title: 'BBC News: World' },
    { url: 'https://feeds.npr.org/1001/rss.xml', title: 'NPR News' },
    { url: 'https://www.theguardian.com/world/rss', title: 'The Guardian: World' },
    { url: 'https://www.theverge.com/rss/index.xml', title: 'The Verge' },
];
const usage = (text) => new OpError(`Usage: ${APP_NAME} ${text}`);
const headlineOf = (p) => p.headline || p.title || p.url;
const errMsg = (err) => (err instanceof Error ? (err.name === 'TimeoutError' ? 'Timed out' : err.message) : String(err));
function parsePosition(v) {
    if (v === undefined || v === false)
        return undefined;
    if (v === 'first' || v === 'last')
        return v;
    const n = Number(v);
    if (Number.isInteger(n) && n >= 1)
        return n;
    throw new OpError('--position must be first, last or a number (1 = top of the slot)');
}
/** A string flag where "" means "clear this field". */
const field = (v) => (typeof v === 'string' ? v.trim() || null : undefined);
// ---------------------------------------------------------------------------
// init / config
// ---------------------------------------------------------------------------
export async function init(dirFlag, { positional, flags }) {
    const dir = path.resolve(positional[0] ?? dirFlag);
    if (existsSync(projectFile(dir)))
        throw new OpError(`${projectFile(dir)} already exists`);
    mkdirSync(dir, { recursive: true });
    const ask_ = interactive() && !flags.yes;
    const title = str(flags.title) ?? (ask_ ? await ask('Front page title', 'THE FRONT PAGE') : 'THE FRONT PAGE');
    const tagline = str(flags.tagline) ?? (ask_ ? await ask('Tagline (optional)') : '');
    const author = str(flags.author) ?? (ask_ ? await ask('Your name (optional)') : '');
    const starters = flags.empty ? false : ask_ ? await confirm('Start with a few general news sources?', true) : true;
    const data = newProject({ title, tagline, author });
    if (starters)
        data.follows = STARTER_SOURCES.map((s) => ({ ...s }));
    saveProject(dir, data);
    // GitHub Actions workflow: copy unless the user already has one.
    const workflow = path.join(dir, '.github', 'workflows', 'build.yml');
    if (!existsSync(workflow))
        cpSync(path.join(TEMPLATE_DIR, '.github'), path.join(dir, '.github'), { recursive: true });
    // .gitignore: add our lines without clobbering the user's.
    const gitignore = path.join(dir, '.gitignore');
    const existing = existsSync(gitignore) ? readFileSync(gitignore, 'utf8') : '';
    const wanted = readFileSync(path.join(TEMPLATE_DIR, '_gitignore'), 'utf8').split('\n').filter(Boolean);
    const missing = wanted.filter((line) => !existing.split(/\r?\n/).includes(line));
    if (missing.length)
        writeFileSync(gitignore, existing + (existing && !existing.endsWith('\n') ? '\n' : '') + missing.join('\n') + '\n');
    console.log(`
${c.green('Created')} ${path.relative(process.cwd(), dir) || '.'}/${PROJECT_FILE}${starters ? ` with ${data.follows.length} starter sources` : ''}

Next:
  ${APP_NAME} follow <website>     add sources
  ${APP_NAME} inbox                see what's new
  ${APP_NAME} pick <number>        put a story on your front page
  ${APP_NAME} preview              see it at http://localhost:4000
  ${APP_NAME} publish              push to GitHub (enable Pages → Source: GitHub Actions)`);
}
export function config(dir, { positional }) {
    const { data } = loadProject(dir);
    const [key, value] = positional;
    if (!key) {
        const shown = Object.keys(SITE_KEYS).map((k) => [k, String(getSiteValue(data.site, k)) || '(not set)']);
        const kw = Math.max(...shown.map(([k]) => k.length));
        const vw = Math.min(40, Math.max(...shown.map(([, v]) => v.length)));
        for (const [k, v] of shown) {
            const value = v === '(not set)' ? c.dim(v.padEnd(vw)) : c.bold(v.padEnd(vw));
            console.log(`${k.padEnd(kw)}  ${value}  ${c.dim(SITE_KEYS[k].help)}`);
        }
        console.log(c.dim(`\nChange one with: ${APP_NAME} config <key> <value>`));
        return;
    }
    if (value === undefined) {
        console.log(getSiteValue(data.site, key));
        return;
    }
    const set = setSiteValue(data, key, value);
    saveProject(dir, data);
    console.log(`${key} = ${set === '' ? c.dim('(not set)') : c.bold(String(set))}`);
}
// ---------------------------------------------------------------------------
// Sources
// ---------------------------------------------------------------------------
export async function follow(dir, { positional, flags }) {
    if (!positional.length)
        throw usage('follow <website|feed url|file.opml>...');
    const { data } = loadProject(dir);
    const name = positional.length === 1 ? str(flags.name) : undefined;
    let changed = 0;
    for (const input of positional) {
        // OPML exported from another RSS reader: the URLs are already feeds, so no fetching.
        if (/\.opml$/i.test(input) && existsSync(input)) {
            const feeds = parseOpml(readFileSync(input, 'utf8'));
            let added = 0;
            for (const f of feeds) {
                if (data.follows.some((x) => x.url === f.url))
                    continue;
                addFollow(data, { url: f.url, title: f.title || undefined });
                added++;
            }
            console.log(`Imported ${added} of ${feeds.length} sources from ${input}${added < feeds.length ? c.dim(' (the rest were already followed)') : ''}`);
            changed += added;
            continue;
        }
        const url = normalizeUrl(input);
        if (!url) {
            console.log(`${c.red('✗')} "${input}" is not a valid URL`);
            process.exitCode = 1;
            continue;
        }
        const already = data.follows.find((f) => f.url === url);
        if (already) {
            console.log(`${c.yellow('•')} Already following ${already.name ?? already.title ?? url}`);
            continue;
        }
        process.stdout.write(c.dim(`Looking for a feed at ${url} … `));
        try {
            const { url: feedUrl, feed } = await resolveFeed(url, { userAgent: USER_AGENT });
            if (data.follows.some((f) => f.url === feedUrl)) {
                console.log(`\n${c.yellow('•')} Already following that feed (${feedUrl})`);
                continue;
            }
            addFollow(data, { url: feedUrl, name, title: feed.title || undefined, site: feed.siteUrl || undefined });
            changed++;
            console.log(`\n${c.green('✓')} Following ${c.bold(name ?? (feed.title || hostOf(feedUrl)))}` +
                `${feed.isCurator ? c.cyan(' [curator]') : ''} ${c.dim(`· ${feed.items.length} items · ${feedUrl}`)}`);
        }
        catch (err) {
            if (flags.force) {
                addFollow(data, { url, name });
                changed++;
                console.log(`\n${c.yellow('!')} Added ${url} without finding a feed (${errMsg(err)}); the build will keep trying.`);
            }
            else {
                console.log(`\n${c.red('✗')} ${url}: ${errMsg(err)}. ${c.dim('Use --force to add it anyway.')}`);
                process.exitCode = 1;
            }
        }
    }
    if (changed)
        saveProject(dir, data);
}
export function unfollow(dir, { positional }) {
    if (!positional.length)
        throw usage('unfollow <#|url>...   (see numbers with: follows)');
    const { data } = loadProject(dir);
    const removed = removeFollows(data, positional);
    saveProject(dir, data);
    for (const f of removed)
        console.log(`${c.green('✓')} Unfollowed ${f.name ?? f.title ?? f.url}`);
}
export function rename(dir, { positional }) {
    if (positional.length < 2)
        throw usage('rename <#|url> <name>   ("" restores the feed\'s own title)');
    const { data } = loadProject(dir);
    const f = renameFollow(data, positional[0], positional[1]);
    saveProject(dir, data);
    console.log(`${c.green('✓')} ${f.url} is now shown as ${c.bold(f.name ?? f.title ?? f.url)}`);
}
export function follows(dir) {
    const { data } = loadProject(dir);
    if (!data.follows.length) {
        console.log(`You're not following anything yet. Try: ${APP_NAME} follow <website>`);
        return;
    }
    const status = new Map((loadInboxCache(dir)?.feeds ?? []).map((f) => [f.input, f]));
    data.follows.forEach((f, i) => {
        const s = status.get(f.url);
        const mark = !s ? ' ' : s.ok ? c.green('✓') : c.red('✗');
        const label = f.name ?? s?.title ?? f.title ?? hostOf(f.url);
        console.log(fit(`${String(i + 1).padStart(3)} ${mark} ${c.bold(label)}${s?.isCurator ? c.cyan(' [curator]') : ''}  ${c.dim(f.url)}`, 400));
        if (s && !s.ok)
            console.log(c.red(`        ${s.error}`));
    });
}
// ---------------------------------------------------------------------------
// Inbox and picks
// ---------------------------------------------------------------------------
async function freshInbox(dir) {
    const { data } = loadProject(dir);
    if (!data.follows.length)
        throw new OpError(`You're not following anything yet. Try: ${APP_NAME} follow <website>`);
    process.stderr.write(c.dim(`Fetching ${data.follows.length} sources … `));
    const inbox = await aggregate(data.follows, data.site);
    process.stderr.write(c.dim('done\n'));
    saveInboxCache(dir, inbox);
    return inbox;
}
export async function inbox(dir, { flags }) {
    const { data } = loadProject(dir);
    let box;
    if (flags.cached) {
        box = loadInboxCache(dir);
        if (!box)
            throw new OpError(`No saved inbox yet. Run "${APP_NAME} inbox" first.`);
    }
    else {
        box = await freshInbox(dir);
    }
    const source = str(flags.source)?.toLowerCase();
    const search = str(flags.search)?.toLowerCase();
    const limit = Number(str(flags.limit) ?? 30);
    const picked = new Set(data.picks.map((p) => p.url));
    const now = Date.parse(box.generated);
    const rows = box.items
        .map((it, i) => ({ it, n: i + 1 }))
        .filter(({ it }) => !source || it.feedTitle.toLowerCase().includes(source))
        .filter(({ it }) => !search || `${it.title} ${it.summary}`.toLowerCase().includes(search));
    for (const { it, n } of rows.slice(0, limit > 0 ? limit : rows.length)) {
        const mark = picked.has(it.link) ? c.green('★') : ' ';
        const head = `${String(n).padStart(4)} ${mark}${ago(it.published, now).padStart(4)}  `;
        console.log(fit(`${head}${c.dim(it.feedTitle.toUpperCase())}  ${it.title || it.link}`, (process.stdout.columns || 120) + 20));
        if (it.curator?.comment)
            console.log(fit(`${' '.repeat(12)}${c.red('“' + it.curator.comment + '”')}`, (process.stdout.columns || 120) + 10));
    }
    const failed = box.feeds.filter((f) => !f.ok);
    console.log(c.dim(`\n${Math.min(rows.length, limit > 0 ? limit : rows.length)} of ${rows.length} stories` +
        `${source || search ? ' matching' : ''} from ${box.feeds.length - failed.length}/${box.feeds.length} sources` +
        ` · ★ = on your front page`));
    for (const f of failed)
        console.log(c.red(`  ✗ ${f.title}: ${f.error}`));
    if (rows.length)
        console.log(`Pick one with: ${c.bold(`${APP_NAME} pick <number>`)}`);
}
/** Asks for a slot until the answer is valid. */
async function askSlot(fallback) {
    for (;;) {
        try {
            return parseSlot(await ask('Where? top, lead, left, middle, right or auto', fallback));
        }
        catch (err) {
            console.log(c.red(errMsg(err)));
        }
    }
}
export async function pick(dir, { positional, flags }) {
    const ref = positional[0];
    if (!ref)
        throw usage('pick <inbox #|url> [--headline ..] [--comment ..] [--slot ..] [--red]');
    const { data } = loadProject(dir);
    let story;
    let suggestedImage = '';
    if (/^\d+$/.test(ref)) {
        const box = loadInboxCache(dir);
        if (!box)
            throw new OpError(`No inbox yet. Run "${APP_NAME} inbox" first, then pick by number.`);
        const it = box.items[Number(ref) - 1];
        if (!it)
            throw new OpError(`There is no inbox story #${ref}. Run "${APP_NAME} inbox" to see the list.`);
        if (!it.link)
            throw new OpError('That story has no link to point to.');
        story = { url: it.link, title: it.curator?.originalTitle || it.title || undefined, source: it.feedTitle, sourceUrl: it.feedUrl };
    }
    else {
        const url = normalizeUrl(ref);
        if (!url)
            throw new OpError(`"${ref}" is not a valid URL or inbox number`);
        story = { url, source: hostOf(url) };
        try {
            const meta = await fetchPageMeta(url, { userAgent: USER_AGENT });
            story.title = meta.title || undefined;
            story.source = meta.siteName || story.source;
            suggestedImage = meta.image;
        }
        catch (err) {
            console.log(c.yellow(`Couldn't read the page's title (${errMsg(err)}); continuing without it.`));
        }
    }
    if (str(flags.title))
        story.title = str(flags.title);
    const prompts = interactive() && !flags.yes;
    if (prompts)
        console.log(`\n${c.bold(story.title ?? story.url)}\n${c.dim(story.url)}\n`);
    const headline = str(flags.headline) ?? (prompts ? await ask('Your headline (Enter keeps the original)') : '');
    const comment = str(flags.comment) ?? (prompts ? await ask('Your comment (optional)') : '');
    const slot = flags.slot !== undefined ? parseSlot(String(flags.slot)) : prompts ? await askSlot('auto') : undefined;
    const red = typeof flags.red === 'boolean' ? flags.red : prompts ? await confirm('Red headline?', false) : false;
    let image = str(flags.image) ?? '';
    if (!image && slot === 'lead' && suggestedImage && prompts && (await confirm('Show the story\'s image above it?', true)))
        image = suggestedImage;
    const added = addPick(data, { ...story, headline: headline || undefined, comment: comment || undefined, slot, red, image: image || undefined }, parsePosition(flags.position));
    saveProject(dir, data);
    console.log(`${c.green('✓')} Pick ${c.cyan(added.id)} in ${c.bold(added.slot ?? 'auto')}: ${added.red ? c.red(headlineOf(added)) : c.bold(headlineOf(added))}`);
    console.log(c.dim(`Run "${APP_NAME} preview" to see it, "${APP_NAME} publish" to put it live.`));
}
export function picks(dir) {
    const { data } = loadProject(dir);
    if (!data.picks.length) {
        console.log(`Your front page is empty. Run "${APP_NAME} inbox", then "${APP_NAME} pick <number>".`);
        return;
    }
    const labels = {
        top: 'TOP', lead: 'LEAD', left: 'LEFT COLUMN', middle: 'MIDDLE COLUMN', right: 'RIGHT COLUMN', auto: 'AUTO (fills the shortest column)',
    };
    let current = null;
    data.picks.forEach((p) => {
        const group = p.slot ?? 'auto';
        if (group !== current) {
            console.log(`${current === null ? '' : '\n'}${c.dim(labels[group])}`);
            current = group;
        }
        const head = p.red ? c.red(headlineOf(p)) : c.bold(headlineOf(p));
        console.log(fit(`  ${c.cyan(p.id.padEnd(4))} ${head}${p.image ? c.dim(' [image]') : ''}`, (process.stdout.columns || 120) + 20));
        if (p.comment)
            console.log(fit(`       ${c.dim('“' + p.comment + '”')}`, (process.stdout.columns || 120) + 10));
    });
}
export async function edit(dir, { positional, flags }) {
    const ref = positional[0];
    if (!ref)
        throw usage('edit <id|url> [--headline ..] [--comment ..] [--slot ..] [--red|--no-red] [--image ..]');
    const { data } = loadProject(dir);
    const current = data.picks[findPick(data, ref)];
    const patch = {
        headline: field(flags.headline),
        title: field(flags.title),
        comment: field(flags.comment),
        image: field(flags.image),
        source: field(flags.source),
        red: typeof flags.red === 'boolean' ? flags.red : undefined,
        slot: flags.slot !== undefined ? (parseSlot(String(flags.slot)) ?? null) : undefined,
    };
    const noFlags = Object.values(patch).every((v) => v === undefined);
    if (noFlags) {
        if (!interactive())
            throw new OpError('Nothing to change. Pass --headline, --comment, --slot, --red/--no-red or --image.');
        console.log(`\n${c.bold(headlineOf(current))}\n${c.dim(current.url)}\n${c.dim('Enter keeps the current value; "-" clears it.')}\n`);
        const answer = async (q, v) => {
            const a = await ask(q, v ?? '');
            return a === '-' ? null : a === (v ?? '') ? undefined : a;
        };
        patch.headline = await answer('Headline', current.headline);
        patch.comment = await answer('Comment', current.comment);
        const slot = await askSlot(current.slot ?? 'auto');
        if (slot !== current.slot)
            patch.slot = slot ?? null;
        patch.red = await confirm('Red headline?', !!current.red);
    }
    const updated = updatePick(data, ref, patch);
    saveProject(dir, data);
    console.log(`${c.green('✓')} Pick ${c.cyan(updated.id)} updated: ${updated.red ? c.red(headlineOf(updated)) : c.bold(headlineOf(updated))}`);
}
export function move(dir, { positional, flags }) {
    const [ref, slotArg] = positional;
    const position = parsePosition(flags.position);
    if (!ref || (slotArg === undefined && position === undefined))
        throw usage('move <id|url> [slot] [--position first|last|n]');
    const { data } = loadProject(dir);
    const slot = slotArg === undefined ? undefined : (parseSlot(slotArg) ?? null);
    const moved = movePick(data, ref, slot, position);
    saveProject(dir, data);
    const place = data.picks.filter((p) => p.slot === moved.slot).findIndex((p) => p.id === moved.id) + 1;
    console.log(`${c.green('✓')} ${c.cyan(moved.id)} is now #${place} in ${c.bold(moved.slot ?? 'auto')}: ${headlineOf(moved)}`);
}
export async function unpick(dir, { positional, flags }) {
    const { data } = loadProject(dir);
    if (flags.all) {
        if (!data.picks.length)
            return console.log('The front page is already empty.');
        if (interactive() && !flags.yes && !(await confirm(`Remove all ${data.picks.length} stories from the front page?`, false)))
            return;
        const count = data.picks.length;
        data.picks = [];
        saveProject(dir, data);
        return console.log(`${c.green('✓')} Cleared ${count} stories`);
    }
    if (!positional.length)
        throw usage('unpick <id|url>... | --all');
    const removed = removePicks(data, positional);
    saveProject(dir, data);
    for (const p of removed)
        console.log(`${c.green('✓')} Removed: ${headlineOf(p)}`);
}
// ---------------------------------------------------------------------------
// Build / preview / publish
// ---------------------------------------------------------------------------
async function runBuild(dir, flags) {
    const out = path.resolve(str(flags.out) ?? path.join(dir, '_site'));
    const started = Date.now();
    process.stderr.write(c.dim('Building … '));
    const result = await buildSite({ dir, out, baseUrl: str(flags['base-url']) });
    process.stderr.write(c.dim('done\n'));
    for (const w of result.warnings)
        console.warn(c.yellow(`warning: ${w}`));
    for (const f of result.inbox.feeds.filter((x) => !x.ok))
        console.log(c.red(`  ✗ ${f.title}: ${f.error}`));
    const failed = result.inbox.feeds.filter((f) => !f.ok).length;
    console.log(`Built ${path.relative(process.cwd(), out) || '.'} in ${((Date.now() - started) / 1000).toFixed(1)}s: ` +
        `${result.data.picks.length} picks, ${result.inbox.items.length} inbox stories from ` +
        `${result.inbox.feeds.length - failed}/${result.inbox.feeds.length} sources`);
    return out;
}
export async function build(dir, { flags }) {
    await runBuild(dir, flags);
}
const MIME = {
    '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json',
    '.xml': 'application/rss+xml; charset=utf-8', '.opml': 'text/xml; charset=utf-8',
};
export async function preview(dir, { flags }) {
    const out = await runBuild(dir, flags);
    const port = Number(str(flags.port) ?? 4000);
    http
        .createServer((req, res) => {
        const pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname);
        let file = path.join(out, pathname);
        if (!file.startsWith(out))
            return res.writeHead(403).end();
        if (existsSync(file) && statSync(file).isDirectory())
            file = path.join(file, 'index.html');
        if (!existsSync(file))
            return res.writeHead(404).end('Not found');
        res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
        createReadStream(file).pipe(res);
    })
        .listen(port, '127.0.0.1', () => console.log(`\nPreview at ${c.bold(`http://localhost:${port}/`)}  ${c.dim('(Ctrl+C to stop)')}`));
}
/** Files created by `init` that `publish` keeps in sync with GitHub. */
const MANAGED_FILES = [PROJECT_FILE, '.gitignore', path.join('.github', 'workflows', 'build.yml')];
function git(dir, args, inherit = false) {
    return spawnSync('git', args, { cwd: dir, encoding: 'utf8', stdio: inherit ? 'inherit' : 'pipe' });
}
export function publish(dir, { flags }) {
    loadProject(dir); // fail early on a missing or broken project file
    if (git(dir, ['rev-parse', '--is-inside-work-tree']).status !== 0) {
        throw new OpError(`${dir} is not a git repository. Create a GitHub repo for your site and push this folder to it first.`);
    }
    // Only the files frontpage manages are committed, even if the user has other changes staged.
    const files = MANAGED_FILES.filter((f) => existsSync(path.join(dir, f)));
    git(dir, ['add', '--', ...files]);
    const hasChanges = git(dir, ['diff', '--cached', '--quiet', '--', ...files]).status !== 0;
    if (hasChanges) {
        const message = str(flags.message) ?? 'Update front page';
        if (git(dir, ['commit', '-m', message, '--', ...files], true).status !== 0)
            throw new OpError('git commit failed (see above)');
    }
    // Push whenever there is something GitHub doesn't have yet, including commits left over
    // from an earlier publish whose push failed.
    const hasUpstream = git(dir, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']).status === 0;
    const hasCommits = git(dir, ['rev-parse', '--verify', '--quiet', 'HEAD']).status === 0;
    const ahead = hasUpstream ? Number(git(dir, ['rev-list', '--count', '@{u}..HEAD']).stdout.trim() || 0) : hasCommits ? 1 : 0;
    if (!ahead) {
        console.log('Nothing to publish: your front page has no unpublished changes.');
        return;
    }
    // First publish from a new repo: there's no upstream yet, so set it on the first remote.
    const remote = git(dir, ['remote']).stdout.split(/\r?\n/).filter(Boolean)[0];
    if (!hasUpstream && !remote) {
        throw new OpError('Committed locally, but this repo has no GitHub remote yet. Create an empty repo on GitHub, then run:\n' +
            `  git remote add origin https://github.com/<you>/<repo>.git\n  ${APP_NAME} publish`);
    }
    const pushArgs = hasUpstream ? ['push'] : ['push', '--set-upstream', remote, 'HEAD'];
    if (git(dir, pushArgs, true).status !== 0)
        throw new OpError('git push failed (see above). Your change is committed locally.');
    console.log(`${c.green('✓')} Published. GitHub will rebuild your site in about a minute.`);
}
