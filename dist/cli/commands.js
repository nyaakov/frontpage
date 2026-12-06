import { spawnSync } from 'node:child_process';
import { cpSync, createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { aggregate } from '../builder/aggregate.js';
import { build as buildSite } from '../builder/build.js';
import { addFollow, addPick, APP_NAME, APP_URL, fetchPageMeta, findPick, getSiteValue, hostOf, mergeProjects, newProject, normalizeUrl, OpError, parseOpml, parseProject, PROJECT_FILE, removeFollows, removePicks, renameFollow, resolveFeed, setSiteValue, SITE_KEYS, archivePicks, truncate, updatePick, } from '../core/index.js';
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
/** One-line label for a pick in listings and messages. */
const labelOf = (p) => p.comment || p.title || p.url;
const errMsg = (err) => (err instanceof Error ? (err.name === 'TimeoutError' ? 'Timed out' : err.message) : String(err));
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
    // Starter sources are opt-in: only added on an explicit "y" or --starters.
    const starters = flags.starters ? true : flags.empty || !ask_ ? false : await confirm('Start with a few general news sources?', false);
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
export async function pick(dir, { positional, flags }) {
    const ref = positional[0];
    if (!ref)
        throw usage('pick <inbox #|url> [--comment ..]');
    const { data } = loadProject(dir);
    let story;
    if (/^\d+$/.test(ref)) {
        const box = loadInboxCache(dir);
        if (!box)
            throw new OpError(`No inbox yet. Run "${APP_NAME} inbox" first, then pick by number.`);
        const it = box.items[Number(ref) - 1];
        if (!it)
            throw new OpError(`There is no inbox story #${ref}. Run "${APP_NAME} inbox" to see the list.`);
        if (!it.link)
            throw new OpError('That story has no link to point to.');
        story = {
            url: it.link,
            title: it.curator?.originalTitle || it.title || undefined,
            description: it.curator ? undefined : truncate(it.summary, 300) || undefined,
            image: it.image,
            source: it.feedTitle,
            sourceUrl: it.feedUrl,
        };
    }
    else {
        const url = normalizeUrl(ref);
        if (!url)
            throw new OpError(`"${ref}" is not a valid URL or inbox number`);
        story = { url, source: hostOf(url) };
    }
    // The preview card is saved now, so the page still looks right if the site later changes or goes down.
    try {
        const meta = await fetchPageMeta(story.url, { userAgent: USER_AGENT });
        story.title = meta.title || story.title;
        story.description = meta.description || story.description;
        story.image = meta.image || story.image;
        if (meta.siteName)
            story.source = meta.siteName;
    }
    catch (err) {
        console.log(c.yellow(`Couldn't read the page's preview (${errMsg(err)}); using what the feed provides.`));
    }
    if (str(flags.title))
        story.title = str(flags.title);
    if (str(flags.image))
        story.image = str(flags.image);
    const prompts = interactive() && !flags.yes;
    if (prompts)
        console.log(`\n${c.bold(story.title ?? story.url)}\n${c.dim(story.url)}\n`);
    const comment = str(flags.comment) ?? (prompts ? await ask('Your take (Enter to post just the link)') : '');
    const added = addPick(data, { ...story, comment: comment || undefined });
    saveProject(dir, data);
    console.log(`${c.green('✓')} Posted ${c.cyan(added.id)}: ${c.bold(labelOf(added))}`);
    console.log(c.dim(`Run "${APP_NAME} preview" to see it, "${APP_NAME} publish" to put it live.`));
}
export function picks(dir) {
    const { data } = loadProject(dir);
    if (!data.picks.length) {
        console.log(`Your front page is empty. Run "${APP_NAME} inbox", then "${APP_NAME} pick <number>".`);
        return;
    }
    const width = (process.stdout.columns || 120) + 20;
    for (const p of data.picks) {
        const tag = p.archived ? c.dim('[archived] ') : '';
        console.log(fit(`  ${c.cyan(p.id.padEnd(4))} ${tag}${p.comment ? c.bold(p.comment) : c.dim('(no comment)')}`, width));
        console.log(fit(`       ${c.dim(`${p.title ? p.title + ' — ' : ''}${hostOf(p.url)}`)}`, width));
    }
}
export async function edit(dir, { positional, flags }) {
    const ref = positional[0];
    if (!ref)
        throw usage('edit <id|url> [--comment ..] [--title ..] [--description ..] [--image ..]');
    const { data } = loadProject(dir);
    const current = data.picks[findPick(data, ref)];
    const patch = {
        comment: field(flags.comment),
        title: field(flags.title),
        description: field(flags.description),
        image: field(flags.image),
        source: field(flags.source),
    };
    const noFlags = Object.values(patch).every((v) => v === undefined);
    if (noFlags) {
        if (!interactive())
            throw new OpError('Nothing to change. Pass --comment, --title, --description or --image.');
        console.log(`\n${c.bold(current.title ?? current.url)}\n${c.dim(current.url)}\n${c.dim('Enter keeps the current value; "-" clears it.')}\n`);
        const a = await ask('Your take', current.comment ?? '');
        patch.comment = a === '-' ? null : a === (current.comment ?? '') ? undefined : a;
    }
    const updated = updatePick(data, ref, patch);
    saveProject(dir, data);
    console.log(`${c.green('✓')} Pick ${c.cyan(updated.id)} updated: ${c.bold(labelOf(updated))}`);
}
function setArchived(dir, positional, archived) {
    if (!positional.length)
        throw usage(`${archived ? 'archive' : 'unarchive'} <id|url>...`);
    const { data } = loadProject(dir);
    const changed = archivePicks(data, positional, archived);
    saveProject(dir, data);
    for (const p of changed)
        console.log(`${c.green('✓')} ${archived ? 'Archived' : 'Back on the front page'}: ${labelOf(p)}`);
    if (archived)
        console.log(c.dim('Archived posts leave the front page and the RSS feed, and stay on archive.html.'));
}
export const archive = (dir, { positional }) => setArchived(dir, positional, true);
export const unarchive = (dir, { positional }) => setArchived(dir, positional, false);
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
        console.log(`${c.green('✓')} Removed: ${labelOf(p)}`);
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
    '.xml': 'application/rss+xml; charset=utf-8', '.opml': 'text/xml; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
    '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png',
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
/**
 * Brings in commits made on GitHub (e.g. posts from the site's inbox). frontpage.json is merged
 * entry by entry, so posts and edits from both sides are kept even when git would see a conflict.
 */
function syncFromGitHub(dir) {
    const ahead = Number(git(dir, ['rev-list', '--count', '@{u}..HEAD']).stdout.trim() || 0);
    if (!ahead) {
        if (git(dir, ['merge', '--ff-only', '--quiet', '@{u}']).status !== 0) {
            throw new OpError('Couldn\'t bring in changes from GitHub (git merge --ff-only failed). Check "git status".');
        }
        console.log(`${c.green('✓')} Brought in changes made on GitHub`);
        return;
    }
    const show = (rev) => {
        const r = git(dir, ['show', `${rev}:${PROJECT_FILE}`]);
        return r.status === 0 ? parseProject(r.stdout).data : null;
    };
    const base = show(git(dir, ['merge-base', 'HEAD', '@{u}']).stdout.trim());
    const ours = show('HEAD');
    const theirs = show('@{u}');
    git(dir, ['merge', '--no-ff', '--no-commit', '@{u}']); // conflicts in frontpage.json are resolved below
    if (base && ours && theirs) {
        saveProject(dir, mergeProjects(base, ours, theirs));
        git(dir, ['add', '--', PROJECT_FILE]);
    }
    const conflicts = git(dir, ['diff', '--name-only', '--diff-filter=U']).stdout.trim();
    if (conflicts) {
        git(dir, ['merge', '--abort']);
        throw new OpError(`Your site changed on GitHub and these files conflict:\n${conflicts}\nResolve them with git, then publish again.`);
    }
    if (git(dir, ['commit', '--no-edit', '--quiet']).status !== 0)
        throw new OpError('Committing the merge with GitHub failed. Check "git status".');
    console.log(`${c.green('✓')} Merged in changes made on GitHub`);
}
export function publish(dir, { flags }) {
    loadProject(dir); // fail early on a missing or broken project file
    if (git(dir, ['rev-parse', '--is-inside-work-tree']).status !== 0) {
        if (git(dir, ['init', '--quiet', '--initial-branch=main']).status !== 0)
            throw new OpError(`Couldn't create a git repository in ${dir}. Is git installed?`);
        console.log(`${c.green('✓')} Created a git repository for your site`);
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
    // Posts can also be made from the site itself, which commits straight to GitHub. Bring those
    // in first, or the push would be rejected.
    const hasUpstream = git(dir, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']).status === 0;
    if (hasUpstream) {
        if (git(dir, ['fetch', '--quiet']).status !== 0)
            throw new OpError('git fetch failed: check your connection and GitHub access');
        if (Number(git(dir, ['rev-list', '--count', 'HEAD..@{u}']).stdout.trim() || 0))
            syncFromGitHub(dir);
    }
    // Push whenever there is something GitHub doesn't have yet, including commits left over
    // from an earlier publish whose push failed.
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
