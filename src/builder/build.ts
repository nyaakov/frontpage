import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_NAME, APP_URL, fetchPageMeta, type Inbox, type Pick, type ProjectData } from '../core/index.ts';
import { loadProject, saveInboxCache } from '../node/store.ts';
import { aggregate } from './aggregate.ts';
import { renderFront, renderInbox, renderOpml, renderPicksFeed, STYLES, type Publishing } from './render.ts';

export type BuildOptions = {
  dir: string;
  out: string;
  /** Overrides the site URL setting. The GitHub workflow passes the Pages URL here. */
  baseUrl?: string;
};

export type BuildResult = { data: ProjectData; warnings: string[]; inbox: Inbox; out: string; baseUrl: string };

const USER_AGENT = `${APP_NAME} (+${APP_URL})`;
/** Compiled code root (dist/). The browser editor and the core modules it imports live here. */
const DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export async function build(opts: BuildOptions): Promise<BuildResult> {
  const { data, warnings } = loadProject(opts.dir);
  const { site, follows, picks } = data;
  let baseUrl = opts.baseUrl || site.url;
  if (baseUrl && !baseUrl.endsWith('/')) baseUrl += '/';
  if (!baseUrl) warnings.push('No site URL set (frontpage config url <url>); feed.xml will lack absolute self links');

  const [inbox, shown] = await Promise.all([aggregate(follows, site), withPreviews(picks)]);
  saveInboxCache(opts.dir, inbox);

  const files: Record<string, string> = {
    'index.html': renderFront(site, shown, inbox.generated),
    'inbox.html': renderInbox(site, inbox, publishing(opts.dir)),
    'inbox.json': JSON.stringify(inbox),
    'picks.json': JSON.stringify({ generated: inbox.generated, picks }),
    'feed.xml': renderPicksFeed(site, shown, inbox.generated, baseUrl),
    'follows.opml': renderOpml(site, inbox.feeds, inbox.generated),
    'style.css': STYLES,
    // Tell GitHub Pages not to run Jekyll over the output.
    '.nojekyll': '',
  };

  mkdirSync(opts.out, { recursive: true });
  for (const [name, content] of Object.entries(files)) writeFileSync(path.join(opts.out, name), content);

  // The inbox's posting code: the compiled editor plus the core modules it imports, so the
  // browser applies exactly the same editing rules as the CLI.
  if (existsSync(path.join(DIST, 'web', 'editor.js'))) {
    for (const sub of ['core', 'web']) cpSync(path.join(DIST, sub), path.join(opts.out, 'app', sub), { recursive: true });
  } else {
    warnings.push('Posting from the inbox page is unavailable when running from source; run "npm run compile" first');
  }

  return { data, warnings, inbox, out: opts.out, baseUrl };
}

/**
 * Posts made in the browser can only use what the feed provided, since browsers can't read
 * other sites' pages. Fill in missing previews here for display. Best effort: a page that
 * can't be read keeps its plain card.
 */
async function withPreviews(picks: Pick[]): Promise<Pick[]> {
  const needs = picks.slice(0, 50).filter((p) => !p.image || !p.description);
  const found = new Map<string, Partial<Pick>>();
  const queue = [...needs];
  const worker = async () => {
    for (let p = queue.shift(); p; p = queue.shift()) {
      try {
        const meta = await fetchPageMeta(p.url, { userAgent: USER_AGENT, timeoutMs: 8000 });
        found.set(p.id, { image: p.image || meta.image || undefined, description: p.description || meta.description || undefined, title: p.title || meta.title || undefined });
      } catch {
        /* keep the plain card */
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, needs.length) }, worker));
  return picks.map((p) => (found.has(p.id) ? { ...p, ...found.get(p.id) } : p));
}

/** The GitHub repo and branch the site is published from: set by GitHub Actions, or read from git locally. */
function publishing(dir: string): Publishing {
  if (process.env.GITHUB_REPOSITORY) return { repo: process.env.GITHUB_REPOSITORY, branch: process.env.GITHUB_REF_NAME ?? '' };
  const git = (...args: string[]) => spawnSync('git', args, { cwd: dir, encoding: 'utf8' }).stdout?.trim() ?? '';
  const m = /github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?$/.exec(git('remote', 'get-url', 'origin'));
  return { repo: m?.[1] ?? '', branch: m ? git('rev-parse', '--abbrev-ref', 'HEAD') : '' };
}
