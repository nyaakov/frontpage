import {
  APP_NAME, APP_URL, AUTH_URL, escapeXml, h, hostOf, NS, NS_PREFIX, truncate, type FeedStatus, type Inbox, type Pick, type Safe,
} from '../core/index.ts';
import { archivePostsHtml, frontPostsHtml } from '../core/view.ts';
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
  // With JavaScript the editor checks for new posts itself (every minute, no reload); this is the fallback.
  ? h`<noscript><meta http-equiv="refresh" content="${config.refreshMinutes * 60}"></noscript>`
  : ''}
<title>${opts.title}</title>
${config.tagline ? h`<meta name="description" content="${config.tagline}">` : ''}
<link rel="alternate" type="application/rss+xml" title="${config.title}" href="feed.xml">
<link rel="blogroll" type="text/xml+opml" href="follows.opml">
<link rel="stylesheet" href="style.css">
<link rel="manifest" href="manifest.webmanifest">
<link rel="icon" href="icon.svg" type="image/svg+xml">
<meta name="fp-title" content="${config.title}">
<meta name="fp-repo" content="${opts.publishing.repo}">
<meta name="fp-branch" content="${opts.publishing.branch}">
<meta name="fp-auth" content="${authUrl()}">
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

/** The sign-in service's address (its front page is the start page for new sites), or ''. */
const authUrl = () => (process.env.FRONTPAGE_AUTH_URL ?? AUTH_URL).replace(/\/+$/, '');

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
    ${link('sources.html', 'Sources', 'sources')}
    ${link('follow.html', 'Follow', 'follow')}
  </div>
  <a href="#" id="fp-signin" class="signin">Curator sign-in</a>
</nav>`;
}

function footer(config: SiteConfig, generated: string, here: 'front' | 'inbox' | 'post' | 'archive' | 'sources' | 'follow' | 'own'): Safe {
  return h`<footer>
  ${generated ? h`<p>Updated ${fmtUpdated(generated)}${config.author ? h` · Edited by ${config.author}` : ''}</p>` : ''}
  <p class="made">Made with <a href="${APP_URL}">${APP_NAME}</a>, free and open source</p>
  ${here === 'own' ? '' : h`<p><a class="chip" href="own.html">Make your own front page</a></p>`}
</footer>`;
}

// ---------------------------------------------------------------------------
// Front page
// ---------------------------------------------------------------------------

export function renderFront(config: SiteConfig, allPicks: Pick[], generated: string, publishing: Publishing): string {
  return page(
    config,
    { title: config.title, refresh: true, className: 'front', publishing },
    h`<main>
<header class="masthead">
  <h1><a href="./" data-site-title>${config.title}</a></h1>
  <p data-site-tagline${config.tagline ? '' : h` hidden`}>${config.tagline}</p>
</header>
${filterBar('Search posts')}
<div id="fp-posts">${frontPostsHtml(allPicks)}</div>
</main>
${footer(config, generated, 'front')}`,
  );
}

// ---------------------------------------------------------------------------
// Archive: posts taken off the front page (and the RSS feed), grouped by month
// ---------------------------------------------------------------------------

export function renderArchive(config: SiteConfig, allPicks: Pick[], generated: string, publishing: Publishing): string {
  return page(
    config,
    { title: `Archive · ${config.title}`, className: 'archive', publishing },
    h`<main>
<header class="masthead small">
  <h1><a href="./" data-site-title>${config.title}</a></h1>
  <p>Posts taken off the front page. They're kept here but left out of the RSS feed.</p>
</header>
${filterBar('Search the archive')}
<div id="fp-posts">${archivePostsHtml(allPicks)}</div>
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


export function renderInbox(config: SiteConfig, inbox: Inbox, publishing: Publishing): string {
  const now = Date.parse(inbox.generated);
  const failed = inbox.feeds.filter((f) => !f.ok).length;
  return page(
    config,
    { title: `Inbox · ${config.title}`, className: 'inbox', publishing },
    h`<main>
<header class="masthead small">
  <h1><a href="./" data-site-title>${config.title}</a></h1>
  <p>Inbox: everything from <a href="sources.html">${inbox.feeds.length} source${inbox.feeds.length === 1 ? '' : 's'}</a>${failed ? `, ${failed} not loading` : ''}.</p>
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
</main>
${footer(config, inbox.generated, 'inbox')}`,
  );
}

// ---------------------------------------------------------------------------
// Sources and Follow: readable pages for follows.opml and feed.xml, which stay as they are
// for feed readers
// ---------------------------------------------------------------------------

function sourceRow(f: FeedStatus): Safe {
  const site = f.siteUrl || f.url;
  return h`<li class="source${f.ok ? '' : ' failed'}" data-follow="${f.input}">
  <div class="source-main">
    <a class="source-name" href="${site}" target="_blank" rel="noopener">${f.title}</a>
    ${f.isCurator ? h`<span class="tag">curator</span>` : ''}
    <span class="domain">${hostOf(site)}</span>
  </div>
  <div class="source-meta">
    ${f.ok
      ? h`<a href="inbox.html?source=${encodeURIComponent(f.title)}">${f.count} ${f.count === 1 ? 'story' : 'stories'}</a>`
      : h`<span class="error" title="${f.error ?? ''}">Not loading</span>`}
    · <a href="${f.url}" target="_blank" rel="noopener">Feed</a>
  </div>
</li>`;
}

export function renderSources(config: SiteConfig, inbox: Inbox, publishing: Publishing): string {
  const feeds = [...inbox.feeds].sort((a, b) => Number(b.ok) - Number(a.ok) || a.title.localeCompare(b.title));
  const curators = feeds.filter((f) => f.isCurator).length;
  return page(
    config,
    { title: `Sources · ${config.title}`, className: 'sources', publishing },
    h`<main>
<header class="masthead small">
  <h1><a href="./" data-site-title>${config.title}</a></h1>
  <p>${feeds.length} source${feeds.length === 1 ? '' : 's'}${curators ? h`, including ${curators} curator${curators === 1 ? '' : 's'}` : ''}</p>
</header>
<div id="fp-follow-form"></div>
<ul class="source-list" id="fp-sources">${feeds.map(sourceRow)}</ul>
<p class="empty" id="fp-sources-empty"${feeds.length ? h` hidden` : ''}>No sources yet.</p>
${feeds.length
  ? h`<p class="more"><a class="chip" href="follows.opml" download>Download as OPML</a></p>
<p class="note">Import the OPML file into any feed reader to follow all of these at once.</p>`
  : ''}
</main>
${footer(config, inbox.generated, 'sources')}`,
  );
}

export function renderFollow(config: SiteConfig, baseUrl: string, generated: string, publishing: Publishing): string {
  const feedUrl = baseUrl ? `${baseUrl}feed.xml` : 'feed.xml';
  return page(
    config,
    { title: `Follow · ${config.title}`, className: 'follow', publishing },
    h`<main>
<header class="masthead small">
  <h1><a href="./" data-site-title>${config.title}</a></h1>
  <p>Get new posts in your feed reader.</p>
</header>
<section class="follow-box">
  <label for="fp-feed-url">Feed address</label>
  <div class="copy-row">
    <input id="fp-feed-url" type="text" value="${feedUrl}" readonly>
    <button type="button" id="fp-copy">Copy</button>
  </div>
  <p class="follow-buttons">
    <a class="chip" id="fp-feedly" href="https://feedly.com/i/subscription/feed/${encodeURIComponent(feedUrl)}" target="_blank" rel="noopener">Feedly</a>
    <a class="chip" id="fp-inoreader" href="https://www.inoreader.com/?add_feed=${encodeURIComponent(feedUrl)}" target="_blank" rel="noopener">Inoreader</a>
    <a class="chip" id="fp-feedapp" href="feed:${feedUrl}">Open in your feed reader</a>
  </p>
  <p class="note">Paste the address into any RSS reader. New posts show up there with ${config.author ? h`${config.author}'s` : 'the'} take as the description. Archived posts aren't included.</p>
  <p class="note">Use frontpage too? Run <code>frontpage follow ${baseUrl || 'this site\'s address'}</code> and these posts appear in your inbox with their takes.</p>
</section>
</main>
${footer(config, generated, 'follow')}`,
  );
}

// ---------------------------------------------------------------------------
// Make your own: what frontpage is, and how to get a site like this one
// ---------------------------------------------------------------------------

export function renderOwn(config: SiteConfig, generated: string, publishing: Publishing): string {
  const start = authUrl();
  return page(
    config,
    { title: `Make your own · ${config.title}`, className: 'own', publishing },
    h`<main>
<header class="masthead small">
  <h1><a href="./" data-site-title>${config.title}</a></h1>
  <p>Make a front page like this one.</p>
</header>
<section class="follow-box own">
  <h2>What this is</h2>
  <p>This site is made with <a href="${APP_URL}">${APP_NAME}</a>, a free, open-source tool for running your own front page: the sites you follow come into an inbox, and you post the stories worth reading, each with your take on it. Visitors can read it here or follow it in any RSS reader.</p>
  <p>Your front page is an ordinary website that you own. There's no company account, no server, no database and no ads, and nothing stops you from moving it.</p>
  ${start ? h`<h2>The easy way</h2>
  <p>Sign in with GitHub (or make a free account), name your front page, and it's live in a couple of minutes, hosted free on GitHub Pages in your own account. No command line.</p>
  <p><a class="cta" href="${start}/">Start your front page</a></p>` : ''}
  <h2>Host it yourself</h2>
  <p>Everything runs from a command line tool. You need <a href="https://nodejs.org/">Node.js</a> 20 or newer.</p>
  <pre><code>npm install -g github:nyaakov/frontpage
frontpage init my-frontpage
cd my-frontpage
frontpage follow theverge.com     # any website; its feed is found automatically
frontpage inbox                   # the latest stories from your sources
frontpage pick 1                  # post one, with your take
frontpage preview                 # see it at http://localhost:4000</code></pre>
  <p>To put it online for free, push the folder to a GitHub repo and run <code>frontpage publish</code>: GitHub Pages builds and hosts it, and refreshes the inbox every 30 minutes. Or run <code>frontpage build</code> and upload the <code>_site</code> folder to any web host.</p>
  <p><a class="cta" href="${APP_URL}">frontpage on GitHub</a></p>
  <p class="note">The full instructions, and the code, are on GitHub.</p>
</section>
</main>
${footer(config, generated, 'own')}`,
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
.fp-rename { margin-top: 10px; padding: 2px 10px; font-size: 12px; }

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
/* Shown only once the script is running, since it needs it. */
.share { display: none; margin: 8px 0 0 12px; padding: 0; border: 0; background: none; font: inherit; font-size: 13px; color: var(--muted); cursor: pointer; vertical-align: baseline; }
.js .share { display: inline-block; }
.share:hover { color: var(--text); text-decoration: underline; }
.share svg { width: 13px; height: 13px; margin-right: 4px; vertical-align: -1px; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }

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

/* Sources page */
.source-list { list-style: none; margin: 8px 0 0; padding: 0; }
.source { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 4px 16px; padding: 12px 0; border-bottom: 1px solid var(--line); }
.source-main { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 8px; min-width: 0; }
.source-name { font-weight: 600; color: var(--text); text-decoration: none; }
.source-name:hover { text-decoration: underline; }
.source-meta { font-size: 14px; color: var(--muted); white-space: nowrap; }
.source-meta a { color: var(--muted); }
.source.failed .source-name { color: var(--muted); }
.source .error { color: #d33; cursor: help; }
.source.pending .source-name { color: var(--muted); }
.source .fp-tools { margin-left: 8px; }
.follow-form { display: flex; flex-wrap: wrap; gap: 8px; margin: 16px 0 4px; }
.follow-form input { flex: 1 1 240px; min-width: 0; padding: 9px 12px; font: inherit; color: var(--text); background: var(--surface); border: 1px solid var(--line); border-radius: 10px; }
.follow-form input:focus { outline: 2px solid var(--accent); outline-offset: -1px; border-color: transparent; }
.follow-form .fp-error, .follow-form .fp-note { flex-basis: 100%; margin: 0; }
.note { font-size: 14px; color: var(--muted); text-align: center; margin: 8px 0 0; }

/* Follow page */
.follow-box { display: flex; flex-direction: column; gap: 12px; margin-top: 16px; padding: 20px; border: 1px solid var(--line); border-radius: 16px; background: var(--surface); }
.follow-box label { font-size: 14px; font-weight: 600; }
.copy-row { display: flex; gap: 8px; }
.copy-row input { flex: 1; min-width: 0; font: inherit; font-size: 15px; padding: 8px 12px; border: 1px solid var(--line); border-radius: 10px; background: var(--bg); color: var(--text); }
.follow-buttons { display: flex; flex-wrap: wrap; gap: 8px; margin: 0; }
.follow-box .note { text-align: left; margin: 0; }
.own h2 { margin: 8px 0 0; font-size: 18px; }
.own p { margin: 0; }
.own pre { margin: 0; padding: 12px 14px; overflow-x: auto; background: var(--bg); border: 1px solid var(--line); border-radius: 10px; font-size: 13px; line-height: 1.6; }
.cta { display: inline-block; padding: 10px 18px; border-radius: 10px; background: var(--accent); color: #fff; font-weight: 600; text-decoration: none; }
.cta:hover { filter: brightness(1.08); }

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
