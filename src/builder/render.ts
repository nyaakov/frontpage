import {
  APP_NAME, APP_URL, escapeXml, h, hostOf, NS, NS_PREFIX, truncate, type FeedStatus, type Inbox, type Pick, type Safe,
} from '../core/index.ts';
import type { SiteConfig } from '../core/index.ts';

// ---------------------------------------------------------------------------
// Shared page shell
// ---------------------------------------------------------------------------

function page(config: SiteConfig, opts: { title: string; refresh?: boolean; className: string }, body: Safe): string {
  return h`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="${APP_NAME}">
${opts.refresh && config.refreshMinutes > 0 ? h`<meta http-equiv="refresh" content="${config.refreshMinutes * 60}">` : ''}
<title>${opts.title}</title>
${config.tagline ? h`<meta name="description" content="${config.tagline}">` : ''}
<link rel="alternate" type="application/rss+xml" title="${config.title}" href="feed.xml">
<link rel="blogroll" type="text/xml+opml" href="follows.opml">
<link rel="stylesheet" href="style.css">
</head>
<body class="${opts.className}">
${body}
</body>
</html>
`.s;
}

const fmtUpdated = (iso: string) => {
  const d = new Date(iso);
  return `${d.toUTCString().replace(' GMT', '')} UTC`;
};

function footer(config: SiteConfig, generated: string, here: 'front' | 'inbox'): Safe {
  return h`<footer>
  <nav>
    ${here === 'inbox' ? h`<a href="./">Front page</a>` : h`<a href="inbox.html">Inbox</a>`}
    · <a href="follows.opml">Sources</a>
    · <a href="feed.xml">RSS</a>
  </nav>
  <p>Updated ${fmtUpdated(generated)}${config.author ? h` · Edited by ${config.author}` : ''}</p>
  <p class="made">Made with <a href="${APP_URL}">${APP_NAME}</a></p>
</footer>`;
}

// ---------------------------------------------------------------------------
// Front page
// ---------------------------------------------------------------------------

const headlineOf = (p: Pick) => p.headline || p.title || p.url;

function story(p: Pick, cls = ''): Safe {
  const tip = [p.title && p.title !== p.headline ? p.title : '', p.source || hostOf(p.url)].filter(Boolean).join(' — ');
  return h`<div class="story ${cls}">
  <a href="${p.url}" class="${p.red ? 'red' : ''}" title="${tip}" target="_blank" rel="noopener">${headlineOf(p)}</a>
  ${p.comment ? h`<p class="comment">${p.comment}</p>` : ''}
</div>`;
}

export function renderFront(config: SiteConfig, picks: Pick[], generated: string): string {
  const top = picks.filter((p) => p.slot === 'top');
  const lead = picks.filter((p) => p.slot === 'lead');
  const cols: Record<'left' | 'middle' | 'right', Pick[]> = {
    left: picks.filter((p) => p.slot === 'left'),
    middle: picks.filter((p) => p.slot === 'middle'),
    right: picks.filter((p) => p.slot === 'right'),
  };
  // Unslotted picks fill whichever column is currently shortest, in order.
  for (const p of picks.filter((x) => !x.slot)) {
    const shortest = (Object.keys(cols) as (keyof typeof cols)[]).reduce((a, b) => (cols[b].length < cols[a].length ? b : a));
    cols[shortest].push(p);
  }

  const column = (items: Pick[]) => h`<div class="col">${items.map((p) => [story(p), h`<hr>`])}</div>`;

  return page(
    config,
    { title: config.title, refresh: true, className: 'front' },
    h`<main>
${top.length ? h`<section class="top">${top.map((p) => story(p))}</section><hr class="wide">` : ''}
${lead.length
  ? h`<section class="lead">${lead.map(
      (p) => h`${p.image ? h`<a href="${p.url}" target="_blank" rel="noopener"><img src="${p.image}" alt=""></a>` : ''}${story(p, 'lead-story')}`,
    )}</section>`
  : ''}
<header class="masthead">
  <h1><a href="./">${config.title}</a></h1>
  ${config.tagline ? h`<p>${config.tagline}</p>` : ''}
</header>
<hr class="wide">
${picks.length
  ? h`<section class="columns">${column(cols.left)}${column(cols.middle)}${column(cols.right)}</section>`
  : h`<p class="empty">Nothing on the front page yet. Add one with <code>frontpage pick</code>.</p>`}
<hr class="wide">
</main>
${footer(config, generated, 'front')}`,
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

function feedStatus(f: FeedStatus): Safe {
  return h`<li class="${f.ok ? '' : 'failed'}">
  ${f.siteUrl ? h`<a href="${f.siteUrl}" target="_blank" rel="noopener">${f.title}</a>` : f.title}
  ${f.isCurator ? h`<span class="tag">curator</span>` : ''}
  <span class="dim">${f.ok ? `${f.count} items` : `failed: ${f.error}`}</span>
</li>`;
}

export function renderInbox(config: SiteConfig, inbox: Inbox): string {
  const now = Date.parse(inbox.generated);
  const failed = inbox.feeds.filter((f) => !f.ok).length;
  return page(
    config,
    { title: `Inbox · ${config.title}`, className: 'inbox' },
    h`<main>
<header class="masthead small">
  <h1><a href="./">${config.title}</a></h1>
  <p>Inbox: everything from ${inbox.feeds.length} source${inbox.feeds.length === 1 ? '' : 's'}${failed ? `, ${failed} failing` : ''}.</p>
</header>
<hr class="wide">
${inbox.items.length
  ? h`<ol class="river">${inbox.items.map(
      (it) => h`<li>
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
// Published feeds
// ---------------------------------------------------------------------------

/** RSS 2.0 feed of the curator's picks. Links point at the original stories. */
export function renderPicksFeed(config: SiteConfig, picks: Pick[], generated: string, baseUrl: string): string {
  const order = ['lead', 'top', undefined, 'left', 'middle', 'right'];
  const sorted = [...picks].sort((a, b) => order.indexOf(a.slot) - order.indexOf(b.slot));
  const x = escapeXml;
  const el = (name: string, value: string | undefined) => (value ? `\n      <${NS_PREFIX}:${name}>${x(value)}</${NS_PREFIX}:${name}>` : '');

  const items = sorted
    .map((p) => {
      const pub = p.added && Number.isFinite(Date.parse(p.added)) ? `\n      <pubDate>${new Date(p.added).toUTCString()}</pubDate>` : '';
      const source = p.sourceUrl ? `\n      <source url="${x(p.sourceUrl)}">${x(p.source ?? hostOf(p.sourceUrl))}</source>` : '';
      return `
    <item>
      <title>${x(headlineOf(p))}</title>
      <link>${x(p.url)}</link>
      <guid isPermaLink="false">${x(p.url)}</guid>${pub}
      <description>${x(p.comment ?? '')}</description>${source}${el('headline', p.headline)}${el('comment', p.comment)}${el('originalTitle', p.title)}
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
* { box-sizing: border-box; }
html { background: #fff; }
body { margin: 0; color: #000; background: #fff; font-family: "Courier New", Courier, monospace; font-size: 17px; line-height: 1.3; }
a { color: #000; text-decoration: underline; }
a:visited { color: #333; }
a.red, a.red:visited { color: #d00; }
main { max-width: 1080px; margin: 0 auto; padding: 12px 16px; }
hr { border: 0; border-top: 1px solid #000; width: 60%; margin: 12px 0; }
hr.wide { width: 100%; margin: 16px 0; }
.front { font-weight: bold; }
.story { margin: 0; overflow-wrap: anywhere; }
.comment { font-weight: normal; font-size: 14px; margin: 4px 0 0; }
.top .story { margin: 6px 0; font-size: 19px; }
.lead { text-align: center; margin: 16px 0 8px; }
.lead img { display: block; max-width: min(100%, 560px); max-height: 420px; margin: 0 auto 10px; }
.lead-story { margin-bottom: 14px; }
.lead-story a { font-size: clamp(30px, 5.5vw, 54px); line-height: 1.05; text-transform: uppercase; }
.lead-story .comment { font-size: 16px; }
.masthead { text-align: center; margin: 10px 0; }
.masthead h1 { margin: 0; font-family: Georgia, "Times New Roman", serif; font-size: clamp(34px, 7vw, 68px); letter-spacing: -1px; line-height: 1; }
.masthead h1 a { text-decoration: none; color: #000; }
.masthead p { margin: 6px 0 0; font-size: 14px; font-weight: normal; }
.masthead.small h1 { font-size: 36px; }
.columns { display: grid; grid-template-columns: repeat(3, 1fr); }
.col { padding: 0 16px; min-width: 0; }
.col + .col { border-left: 1px solid #000; }
.col .story { font-size: 17px; }
.empty { text-align: center; font-weight: normal; padding: 32px 0; }
footer { text-align: center; font-size: 14px; padding: 8px 16px 32px; font-weight: bold; }
footer p { margin: 6px 0; font-weight: normal; }
footer .made { font-size: 12px; }
.river { list-style: none; margin: 0; padding: 0; }
.river li { display: flex; gap: 12px; padding: 8px 0; border-bottom: 1px dotted #999; }
.river .when { flex: none; width: 3.2em; color: #666; font-size: 14px; padding-top: 2px; text-align: right; }
.river div { min-width: 0; overflow-wrap: anywhere; }
.river a { font-weight: bold; }
.src { display: block; font-size: 13px; color: #666; text-transform: uppercase; }
.summary { margin: 4px 0 0; font-size: 14px; color: #333; }
.inbox .comment { color: #d00; }
.sources h2 { font-size: 18px; }
.sources ul { padding-left: 20px; font-size: 14px; }
.sources li { margin: 3px 0; }
.sources li.failed { color: #d00; }
.dim { color: #666; }
.tag { font-size: 11px; border: 1px solid currentColor; padding: 0 3px; }
code { background: #f2f2f2; padding: 0 3px; }
@media (max-width: 720px) {
  .columns { grid-template-columns: 1fr; }
  .col { padding: 0; }
  .col + .col { border-left: 0; }
  hr { width: 40%; }
}
`;
