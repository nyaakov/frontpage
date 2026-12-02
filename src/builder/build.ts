import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Inbox, ProjectData } from '../core/index.ts';
import { loadProject, saveInboxCache } from '../node/store.ts';
import { aggregate } from './aggregate.ts';
import { renderFront, renderInbox, renderOpml, renderPicksFeed, STYLES } from './render.ts';

export type BuildOptions = {
  dir: string;
  out: string;
  /** Overrides the site URL setting. The GitHub workflow passes the Pages URL here. */
  baseUrl?: string;
};

export type BuildResult = { data: ProjectData; warnings: string[]; inbox: Inbox; out: string; baseUrl: string };

export async function build(opts: BuildOptions): Promise<BuildResult> {
  const { data, warnings } = loadProject(opts.dir);
  const { site, follows, picks } = data;
  let baseUrl = opts.baseUrl || site.url;
  if (baseUrl && !baseUrl.endsWith('/')) baseUrl += '/';
  if (!baseUrl) warnings.push('No site URL set (frontpage config url <url>); feed.xml will lack absolute self links');

  const inbox = await aggregate(follows, site);
  saveInboxCache(opts.dir, inbox);

  const files: Record<string, string> = {
    'index.html': renderFront(site, picks, inbox.generated),
    'inbox.html': renderInbox(site, inbox),
    'inbox.json': JSON.stringify(inbox),
    'picks.json': JSON.stringify({ generated: inbox.generated, picks }),
    'feed.xml': renderPicksFeed(site, picks, inbox.generated, baseUrl),
    'follows.opml': renderOpml(site, inbox.feeds, inbox.generated),
    'style.css': STYLES,
    // Tell GitHub Pages not to run Jekyll over the output.
    '.nojekyll': '',
  };

  mkdirSync(opts.out, { recursive: true });
  for (const [name, content] of Object.entries(files)) writeFileSync(path.join(opts.out, name), content);

  return { data, warnings, inbox, out: opts.out, baseUrl };
}
