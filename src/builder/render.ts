import {
  APP_NAME, APP_URL, escapeXml, h, hostOf, NS, NS_PREFIX, truncate, type FeedStatus, type Inbox, type Pick, type Safe,
} from '../core/index.ts';
import type { SiteConfig } from '../core/index.ts';

// ---------------------------------------------------------------------------
// Shared page shell
// ---------------------------------------------------------------------------

/** Where the site is published from, so the inbox can post to it. Empty when unknown. */
export type Publishing = { repo: string; branch: string };

/** The in-browser editor (compiled from src/web/editor.ts), copied into the site by the builder. */
export const EDITOR_SCRIPT = 'app/web/editor.js';

type PageOpts = { title: string; refresh?: boolean; className: string; publishing: Publishing };

/** Every page loads the editor: search for everyone, and posting controls once the curator signs in. */
function page(config: SiteConfig, opts: PageOpts, body: Safe): string {
  return h`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="${APP_NAME}">
${opts.refresh && config.refreshMinutes > 0
  // The editor reloads the page itself, so it can wait while the curator is editing.
  ? h`<meta name="fp-refresh" content="${config.refreshMinutes * 60}">
<noscript><meta http-equiv="refresh" content="${config.refreshMinutes * 60}"></noscript>`
  : ''}
<title>${opts.title}</title>
${config.tagline ? h`<meta name="description" content="${config.tagline}">` : ''}
<link rel="alternate" type="application/rss+xml" title="${config.title}" href="feed.xml">
<link rel="blogroll" type="text/xml+opml" href="follows.opml">
<link rel="stylesheet" href="style.css">
<link rel="manifest" href="manifest.webmanifest">
<link rel="icon" href="icon.svg" type="image/svg+xml">
<meta name="fp-repo" content="${opts.publishing.repo}">
<meta name="fp-branch" content="${opts.publishing.branch}">
<script type="module" src="${EDITOR_SCRIPT}"></script>
</head>
<body class="${opts.className}">
${topNav(opts.className)}
${body}
</body>
</html>
`.s;
}

const fmtUpdated = (iso: string) => {
  const d = new Date(iso);
  return `${d.toUTCString().replace(' GMT', '')} UTC`;
};

/** Site navigation, at the top of every page. `current` is the page's body class. */
function topNav(current: string): Safe {
  const link = (href: string, label: string, kind: string) =>
    kind === current ? h`<a href="${href}" aria-current="page">${label}</a>` : h`<a href="${href}">${label}</a>`;
  return h`<nav class="topnav">
  <div class="links">
    ${link('./', 'Front page', 'front')}
    ${link('inbox.html', 'Inbox', 'inbox')}
    ${link('archive.html', 'Archive', 'archive')}
    ${link('post.html', 'Post', 'compose')}
    <a href="follows.opml">Sources</a>
    <a href="feed.xml">RSS</a>
  </div>
  <a href="#" id="fp-signin" class="signin">Curator sign-in</a>
</nav>`;
}

function footer(config: SiteConfig, generated: string, _here: 'front' | 'inbox' | 'post' | 'archive'): Safe {
  return h`<footer>
  ${generated ? h`<p>Updated ${fmtUpdated(generated)}${config.author ? h` · Edited by ${config.author}` : ''}</p>` : ''}
  <p class="made">Made with <a href="${APP_URL}">${APP_NAME}</a></p>
</footer>`;
}

// ---------------------------------------------------------------------------
// Front page
// ---------------------------------------------------------------------------

const fmtDate = (iso: string) => {
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '';
};

/** One post: the curator's take above a preview card of the linked page. */
function post(p: Pick): Safe {
  return h`<article class="post" id="${p.id}">
  ${p.comment ? h`<p class="take">${p.comment}</p>` : ''}
  <a class="card${p.image ? '' : ' plain'}" href="${p.url}" target="_blank" rel="noopener">
    ${p.image ? h`<img src="${p.image}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}
    <span class="card-body">
      <span class="domain">${hostOf(p.url)}</span>
      <span class="card-title">${p.title || p.url}</span>
      ${p.description ? h`<span class="desc">${p.description}</span>` : ''}
    </span>
  </a>
  ${p.added ? h`<a class="when" href="#${p.id}"><time datetime="${p.added}">${fmtDate(p.added)}</time></a>` : ''}
</article>`;
}

export function renderFront(config: SiteConfig, allPicks: Pick[], generated: string, publishing: Publishing): string {
  const picks = allPicks.filter((p) => !p.archived);
  const archived = allPicks.length - picks.length;
  return page(
    config,
    { title: config.title, refresh: true, className: 'front', publishing },
    h`<main>
<header class="masthead">
  <h1><a href="./">${config.title}</a></h1>
  ${config.tagline ? h`<p>${config.tagline}</p>` : ''}
</header>
${picks.length
  ? h`${filterBar('Search posts')}
<section class="timeline">${picks.map(post)}</section>`
  : h`<p class="empty">Nothing here yet.</p>`}
${archived ? h`<p class="more"><a href="archive.html">${archived} archived post${archived === 1 ? '' : 's'} →</a></p>` : ''}
</main>
${footer(config, generated, 'front')}`,
  );
}

// ---------------------------------------------------------------------------
// Archive: posts taken off the front page (and the RSS feed), grouped by month
// ---------------------------------------------------------------------------

const monthOf = (iso: string | undefined) => {
  const d = new Date(iso ?? '');
  return Number.isFinite(d.getTime()) ? d.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : 'Undated';
};

export function renderArchive(config: SiteConfig, allPicks: Pick[], generated: string, publishing: Publishing): string {
  const picks = allPicks.filter((p) => p.archived);
  // Grouped by the month each post was first posted, newest first (the file's order).
  const groups = new Map<string, Pick[]>();
  for (const p of picks) {
    const m = monthOf(p.added);
    groups.set(m, [...(groups.get(m) ?? []), p]);
  }
  return page(
    config,
    { title: `Archive · ${config.title}`, className: 'archive', publishing },
    h`<main>
<header class="masthead small">
  <h1><a href="./">${config.title}</a></h1>
  <p>Archive: ${picks.length} post${picks.length === 1 ? '' : 's'} no longer on the front page.</p>
</header>
${picks.length
  ? h`${filterBar('Search the archive')}
${[...groups].map(([month, ps]) => h`<section class="month" data-group>
  <h2>${month}</h2>
  <div class="timeline">${ps.map(post)}</div>
</section>`)}`
  : h`<p class="empty">Nothing archived yet. Archived posts leave the front page and the RSS feed, and are kept here.</p>`}
</main>
${footer(config, generated, 'archive')}`,
  );
}

// ---------------------------------------------------------------------------
// Inbox (the firehose)
// ---------------------------------------------------------------------------

function when(ms: number, now: number): string {
  const mins = Math.round((now - ms) / 60_000);
  if (mins < 60) return `${Math.max(mins, 0)}m`;
  if (mins < 60 * 24) return `${Math.floor(mins / 60)}h`;
  return `${Math.floor(mins / 1440)}d`;
}

/** Sources in the inbox with their story counts, most stories first. */
function sourceCounts(inbox: Inbox): [string, number][] {
  const counts = new Map<string, number>();
  for (const it of inbox.items) counts.set(it.feedTitle, (counts.get(it.feedTitle) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

/**
 * Search box (and, for the inbox, a source filter). Hidden until the editor script wires it
 * up, so visitors without JavaScript don't see controls that do nothing.
 */
function filterBar(placeholder: string, sources?: [string, number][]): Safe {
  return h`<div class="filters" id="fp-filters" hidden>
  <input type="search" id="fp-q" placeholder="${placeholder}" aria-label="${placeholder}" autocomplete="off">
  ${sources
    ? h`<select id="fp-source" aria-label="Source">
    <option value="">All sources</option>
    ${sources.map(([name, n]) => h`<option value="${name}">${name} (${n})</option>`)}
  </select>`
    : ''}
</div>
<p class="fp-count" id="fp-count" hidden></p>`;
}

function feedStatus(f: FeedStatus): Safe {
  return h`<li class="${f.ok ? '' : 'failed'}">
  ${f.siteUrl ? h`<a href="${f.siteUrl}" target="_blank" rel="noopener">${f.title}</a>` : f.title}
  ${f.isCurator ? h`<span class="tag">curator</span>` : ''}
  <span class="dim">${f.ok ? `${f.count} items` : `failed: ${f.error}`}</span>
</li>`;
}

export function renderInbox(config: SiteConfig, inbox: Inbox, publishing: Publishing): string {
  const now = Date.parse(inbox.generated);
  const failed = inbox.feeds.filter((f) => !f.ok).length;
  return page(
    config,
    { title: `Inbox · ${config.title}`, className: 'inbox', publishing },
    h`<main>
<header class="masthead small">
  <h1><a href="./">${config.title}</a></h1>
  <p>Inbox: everything from ${inbox.feeds.length} source${inbox.feeds.length === 1 ? '' : 's'}${failed ? `, ${failed} failing` : ''}.</p>
</header>
${inbox.items.length
  ? h`${filterBar('Search the inbox', sourceCounts(inbox))}
<ol class="river">${inbox.items.map(
      (it, i) => h`<li data-i="${i}" data-source="${it.feedTitle}">
  <span class="when" title="${new Date(it.published).toUTCString()}">${when(it.published, now)}</span>
  <div>
    <span class="src">${it.feedTitle}</span>
    ${it.link ? h`<a href="${it.link}" target="_blank" rel="noopener">${it.title || it.link}</a>` : h`<span>${it.title}</span>`}
    ${it.curator?.comment
      ? h`<p class="comment">${it.curator.comment}${it.curator.source ? h` <span class="dim">(via ${it.curator.source.title})</span>` : ''}</p>`
      : it.summary ? h`<p class="summary">${truncate(it.summary, 280)}</p>` : ''}
  </div>
</li>`,
    )}</ol>`
  : h`<p class="empty">The inbox is empty. Add sources with <code>frontpage follow</code>.</p>`}
<hr class="wide">
<section class="sources">
  <h2>Sources</h2>
  <ul>${inbox.feeds.map(feedStatus)}</ul>
</section>
</main>
${footer(config, inbox.generated, 'inbox')}`,
  );
}

// ---------------------------------------------------------------------------
// Post page: the composer opened by the bookmarklet, the Android share sheet or an iOS Shortcut
// ---------------------------------------------------------------------------

export function renderPost(config: SiteConfig, publishing: Publishing): string {
  return page(
    config,
    { title: `New post · ${config.title}`, className: 'compose', publishing },
    h`<main class="compose-page">
<h1 class="page-title">New post</h1>
<section id="fp-compose"><p class="empty">Posting needs JavaScript.</p></section>
<details class="howto">
  <summary>Post from other apps and pages</summary>
  <dl>
    <dt>Computer</dt>
    <dd>Drag <a id="fp-bookmarklet" class="chip" href="#">Post to ${config.title}</a> to your bookmarks bar. Click it on any page to post that page, with any text you selected as a quote.</dd>
    <dt>Android</dt>
    <dd>In Chrome, open this site and choose <em>Add to Home screen</em>. It then appears in every app's <em>Share</em> menu.</dd>
    <dt>iPhone</dt>
    <dd>In Shortcuts, make a shortcut that shows in the Share Sheet, receives URLs, and opens <code id="fp-shortcut-url">post.html?url=</code> followed by the Shortcut Input.</dd>
  </dl>
</details>
</main>
${footer(config, '', 'post')}`,
  );
}

/** Web app manifest: lets the site be installed, and on Android puts it in the share sheet. */
export function renderManifest(config: SiteConfig): string {
  return JSON.stringify(
    {
      name: config.title,
      short_name: truncate(config.title, 24),
      start_url: './',
      scope: './',
      display: 'standalone',
      background_color: '#f6f6f4',
      theme_color: '#f6f6f4',
      icons: [
        { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
        { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
        { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml' },
      ],
      share_target: { action: 'post.html', method: 'GET', params: { title: 'title', text: 'text', url: 'url' } },
    },
    null,
    2,
  );
}

/** Site icon: the title's first letter on the accent color. */
export function renderIconSvg(config: SiteConfig): string {
  const letter = escapeXml((config.title.trim()[0] ?? 'F').toUpperCase());
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="96" fill="#1d6fd8"/><text x="256" y="256" dy=".35em" text-anchor="middle" font-family="Georgia, serif" font-size="300" font-weight="bold" fill="#fff">${letter}</text></svg>\n`;
}

// ---------------------------------------------------------------------------
// Published feeds
// ---------------------------------------------------------------------------

/** RSS 2.0 feed of the curator's posts, newest first. Links point at the original pages; the description is the take. */
export function renderPicksFeed(config: SiteConfig, picks: Pick[], generated: string, baseUrl: string): string {
  const x = escapeXml;
  const el = (name: string, value: string | undefined) => (value ? `\n      <${NS_PREFIX}:${name}>${x(value)}</${NS_PREFIX}:${name}>` : '');

  const items = picks
    .filter((p) => !p.archived)
    .map((p) => {
      const pub = p.added && Number.isFinite(Date.parse(p.added)) ? `\n      <pubDate>${new Date(p.added).toUTCString()}</pubDate>` : '';
      const source = p.sourceUrl ? `\n      <source url="${x(p.sourceUrl)}">${x(p.source ?? hostOf(p.sourceUrl))}</source>` : '';
      return `
    <item>
      <title>${x(p.title || hostOf(p.url))}</title>
      <link>${x(p.url)}</link>
      <guid isPermaLink="false">${x(p.url)}</guid>${pub}
      <description>${x(p.comment ?? '')}</description>${source}${el('comment', p.comment)}${el('originalTitle', p.title)}
    </item>`;
    })
    .join('');

  const self = baseUrl ? `\n    <atom:link href="${x(baseUrl + 'feed.xml')}" rel="self" type="application/rss+xml"/>` : '';
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:${NS_PREFIX}="${NS}">
  <channel>
    <title>${x(config.title)}</title>
    <link>${x(baseUrl || APP_URL)}</link>${self}
    <description>${x(config.tagline || `Stories picked by ${config.author || config.title}`)}</description>
    <generator>${APP_NAME}</generator>
    <lastBuildDate>${new Date(generated).toUTCString()}</lastBuildDate>${items}
  </channel>
</rss>
`;
}

/** OPML list of everything this curator follows — the social graph. */
export function renderOpml(config: SiteConfig, feeds: FeedStatus[], generated: string): string {
  const x = escapeXml;
  const outlines = feeds
    .map(
      (f) =>
        `\n    <outline type="rss" text="${x(f.title)}" title="${x(f.title)}" xmlUrl="${x(f.url)}"${f.siteUrl ? ` htmlUrl="${x(f.siteUrl)}"` : ''}/>`,
    )
    .join('');
  return `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0">
  <head>
    <title>${x(`Sources followed by ${config.title}`)}</title>
    <dateModified>${new Date(generated).toUTCString()}</dateModified>${config.author ? `\n    <ownerName>${x(config.author)}</ownerName>` : ''}
  </head>
  <body>${outlines}
  </body>
</opml>
`;
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

export const STYLES = `
:root {
  --bg: #f6f6f4; --surface: #fff; --text: #14171a; --muted: #5f6870; --line: #e2e4e6; --accent: #1d6fd8;
  color-scheme: light dark;
}
@media (prefers-color-scheme: dark) {
  :root { --bg: #0f1113; --surface: #181b1f; --text: #e8eaed; --muted: #9aa3ab; --line: #2a2f35; --accent: #6aa8ff; }
}
* { box-sizing: border-box; }
html { background: var(--bg); }
body {
  margin: 0; color: var(--text); background: var(--bg); line-height: 1.45; font-size: 16px;
  font-family: system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
}
a { color: var(--accent); }
main { max-width: 620px; margin: 0 auto; padding: 16px; }
code { background: var(--line); padding: 1px 4px; border-radius: 4px; font-size: 0.9em; }
.dim { color: var(--muted); }
.empty { text-align: center; color: var(--muted); padding: 48px 0; }

.topnav { max-width: 620px; margin: 0 auto; padding: 12px 16px 0; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 16px; font-size: 14px; }
.topnav .links { display: flex; flex-wrap: wrap; gap: 4px 14px; }
.topnav a { color: var(--muted); text-decoration: none; }
.topnav a:hover { color: var(--text); text-decoration: underline; }
.topnav a[aria-current="page"] { color: var(--text); font-weight: 600; }
.topnav .signin { font-size: 13px; }
.masthead { text-align: center; padding: 24px 0 12px; }
.masthead h1 { margin: 0; font-family: Georgia, "Times New Roman", serif; font-size: clamp(32px, 7vw, 48px); line-height: 1.05; letter-spacing: -0.5px; }
.masthead h1 a { color: var(--text); text-decoration: none; }
.masthead p { margin: 8px 0 0; color: var(--muted); }
.masthead.small h1 { font-size: 30px; }

.timeline { display: flex; flex-direction: column; }
.post { padding: 20px 0; border-bottom: 1px solid var(--line); overflow-wrap: anywhere; }
.take { margin: 0 0 12px; font-size: 18px; white-space: pre-line; }
.card { display: block; border: 1px solid var(--line); border-radius: 14px; overflow: hidden; background: var(--surface); color: var(--text); text-decoration: none; }
.card:hover { border-color: var(--muted); }
.card img { display: block; width: 100%; aspect-ratio: 1.91 / 1; object-fit: cover; background: var(--line); border-bottom: 1px solid var(--line); }
.card-body { display: flex; flex-direction: column; gap: 2px; padding: 12px 14px; }
.domain { font-size: 13px; color: var(--muted); }
.card-title { font-weight: 600; }
.desc { font-size: 14px; color: var(--muted); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.when { display: inline-block; margin-top: 8px; font-size: 13px; color: var(--muted); text-decoration: none; }
.when:hover { text-decoration: underline; }

footer { text-align: center; font-size: 14px; color: var(--muted); padding: 16px 16px 40px; }
footer p { margin: 6px 0; }
footer a { color: var(--muted); }
footer .made { font-size: 12px; }

hr.wide { border: 0; border-top: 1px solid var(--line); margin: 16px 0; }
.river { list-style: none; margin: 0; padding: 0; }
.river li { display: flex; gap: 12px; padding: 12px 0; border-bottom: 1px solid var(--line); }
.river .when { flex: none; width: 3em; margin: 2px 0 0; text-align: right; }
.river div { min-width: 0; overflow-wrap: anywhere; }
.river a { font-weight: 600; color: var(--text); text-decoration: none; }
.river a:hover { text-decoration: underline; }
.src { display: block; font-size: 12px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.3px; }
.summary { margin: 4px 0 0; font-size: 14px; color: var(--muted); }
.inbox .comment { margin: 4px 0 0; font-size: 14px; }
.sources h2 { font-size: 18px; }
.sources ul { padding-left: 20px; font-size: 14px; }
.sources li { margin: 3px 0; }
.sources li.failed { color: #d33; }
.tag { font-size: 11px; border: 1px solid currentColor; border-radius: 4px; padding: 0 4px; }

/* Post page */
.compose-page { padding-top: 24px; }
.page-title { margin: 0 0 16px; font-size: 22px; }
#fp-compose { margin-bottom: 28px; }
#fp-compose > p { margin: 0 0 12px; color: var(--muted); }
.fp-done { padding: 28px 0; text-align: center; }
.fp-done p { margin: 0 0 8px; }
.fp-done .big { font-size: 18px; font-weight: 600; color: var(--text); }

/* The composer: one box with your take, the link and its preview */
.composer { display: flex; flex-direction: column; gap: 12px; padding: 16px; border: 1px solid var(--line); border-radius: 16px; background: var(--surface); }
.composer .take-input { font: inherit; font-size: 19px; line-height: 1.4; min-height: 96px; padding: 0; border: 0; outline: none; background: transparent; color: var(--text); resize: vertical; }
.composer .take-input::placeholder, .composer .link-input::placeholder { color: var(--muted); opacity: 0.8; }
.composer .link-input { font: inherit; font-size: 15px; width: 100%; padding: 10px 12px; border: 1px solid var(--line); border-radius: 10px; background: var(--bg); color: var(--text); outline: none; }
.composer .link-input:focus { border-color: var(--accent); }
.composer .card .desc { -webkit-line-clamp: 2; }
.composer .card img { max-height: 240px; }
.composer-foot { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding-top: 12px; border-top: 1px solid var(--line); }
.composer-foot .fp-error { flex: 1; margin: 0; }
.composer-foot .buttons { display: flex; gap: 8px; margin-left: auto; }
.linkbutton { padding: 0; border: 0; background: none; color: var(--muted); font-size: 13px; text-decoration: underline; cursor: pointer; }
.linkbutton:hover:not(:disabled) { color: var(--text); }
.card-wrap { display: flex; flex-direction: column; gap: 6px; }
.card-wrap .linkbutton { align-self: flex-end; }
.fp-dialog .composer { padding: 0; border: 0; background: none; }

/* Post from other apps */
.howto { font-size: 15px; color: var(--muted); }
.howto summary { cursor: pointer; color: var(--text); font-weight: 600; padding: 4px 0; }
.howto dl { display: grid; grid-template-columns: auto 1fr; gap: 10px 16px; margin: 12px 0 0; }
.howto dt { font-weight: 600; color: var(--text); }
.howto dd { margin: 0; }
.chip { display: inline-block; padding: 1px 10px; border: 1px solid var(--accent); border-radius: 999px; color: var(--accent); font-size: 14px; font-weight: 600; text-decoration: none; cursor: grab; white-space: nowrap; }
@media (max-width: 480px) { .howto dl { grid-template-columns: 1fr; gap: 2px; } .howto dd { margin-bottom: 10px; } }

/* Search and source filter (front page and inbox) */
.filters { display: flex; flex-wrap: wrap; gap: 8px; margin: 8px 0 4px; }
.filters[hidden] { display: none; }
.filters input, .filters select { font: inherit; font-size: 15px; padding: 8px 12px; border: 1px solid var(--line); border-radius: 10px; background: var(--surface); color: var(--text); outline: none; }
.filters input { flex: 1 1 220px; min-width: 0; }
.filters select { flex: 0 1 auto; max-width: 100%; }
.filters input:focus, .filters select:focus { border-color: var(--accent); }
.fp-count { margin: 4px 0 0; font-size: 13px; color: var(--muted); }
.fp-count[hidden] { display: none; }
.month h2 { margin: 28px 0 0; font-size: 15px; text-transform: uppercase; letter-spacing: 0.5px; color: var(--muted); }
.more { text-align: center; margin: 24px 0 0; }
.more a { color: var(--muted); }
.src-link { cursor: pointer; }
.src-link:hover { color: var(--accent); text-decoration: underline; }
.is-filtered { display: none !important; }

/* Signed-in status in the top nav */
.topnav .signin.on { display: inline-flex; align-items: center; gap: 6px; padding: 2px 10px; border: 1px solid var(--line); border-radius: 999px; color: var(--text); background: var(--surface); }
.topnav .signin.on::before { content: ""; width: 8px; height: 8px; border-radius: 50%; background: #2da44e; }

/* Front page, signed in */
.fp-tools { display: inline-flex; gap: 6px; margin-left: 10px; vertical-align: middle; }
.fp-tools button { padding: 2px 10px; font-size: 12px; }

/* In-browser posting (inbox.html, signed in) */
.river li { position: relative; }
.river li.new { box-shadow: inset 3px 0 0 var(--accent); padding-left: 8px; }
.fp-new { margin: 0 0 8px; font-size: 14px; font-weight: 600; color: var(--accent); }
button { font: inherit; font-size: 14px; padding: 6px 14px; border-radius: 999px; border: 1px solid var(--line); background: var(--surface); color: var(--text); cursor: pointer; }
button:hover:not(:disabled) { border-color: var(--muted); }
button:disabled { opacity: 0.6; cursor: default; }
button.fp-primary { background: var(--accent); border-color: var(--accent); color: #fff; font-weight: 600; }
.fp-quote { flex: none; align-self: flex-start; padding: 4px 12px; font-size: 13px; }
.fp-dialog { width: min(560px, calc(100vw - 32px)); border: 1px solid var(--line); border-radius: 16px; padding: 20px; background: var(--bg); color: var(--text); }
.fp-dialog::backdrop { background: rgb(0 0 0 / 0.45); }
.fp-dialog form { display: flex; flex-direction: column; gap: 12px; }
.fp-dialog h2 { margin: 0; font-size: 20px; }
.fp-dialog p { margin: 0; }
.fp-dialog label { display: flex; flex-direction: column; gap: 4px; font-size: 14px; font-weight: 600; }
.fp-dialog input, .fp-dialog textarea { font: inherit; font-weight: normal; padding: 8px 10px; border: 1px solid var(--line); border-radius: 8px; background: var(--surface); color: var(--text); }
.fp-dialog textarea { font-size: 18px; resize: vertical; }
.fp-dialog .card img { max-height: 220px; }
.fp-actions { display: flex; justify-content: flex-end; gap: 8px; }
.fp-note { font-size: 13px; color: var(--muted); }
.fp-error { color: #d33; font-size: 14px; }
.fp-error:empty { display: none; }
.fp-toast { position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%); max-width: calc(100vw - 32px); padding: 10px 16px; border-radius: 10px; background: var(--text); color: var(--bg); font-size: 14px; z-index: 10; }
.fp-toast.error { background: #d33; color: #fff; }
`;
