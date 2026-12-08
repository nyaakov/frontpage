// Post markup, shared by the builder (static pages) and the browser (live updates from
// frontpage.json), so both always draw posts the same way. Browser-safe: no Node imports.
import { h, type Safe } from './html.ts';
import type { Pick } from './model.ts';
import { hostOf } from './text.ts';

export const fmtDate = (iso: string) => {
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '';
};

export const monthOf = (iso: string | undefined) => {
  const d = new Date(iso ?? '');
  return Number.isFinite(d.getTime()) ? d.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : 'Undated';
};

/** One post: the curator's take above a preview card of the linked page. */
export function postHtml(p: Pick): Safe {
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
  <button type="button" class="share" data-share><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 10V2M4.5 5.5 8 2l3.5 3.5M3 9v4.5h10V9"/></svg>Share</button>
</article>`;
}

/** The front page's posts: everything not archived, newest first, plus a link to the archive. */
export function frontPostsHtml(picks: Pick[]): Safe {
  const shown = picks.filter((p) => !p.archived);
  const archived = picks.length - shown.length;
  return h`${shown.length ? h`<section class="timeline">${shown.map(postHtml)}</section>` : h`<p class="empty">Nothing here yet.</p>`}
${archived ? h`<p class="more"><a href="archive.html">${archived} archived post${archived === 1 ? '' : 's'} →</a></p>` : ''}`;
}

/** The archive's posts, grouped by the month each was posted, newest first. */
export function archivePostsHtml(picks: Pick[]): Safe {
  const groups = new Map<string, Pick[]>();
  for (const p of picks.filter((x) => x.archived)) {
    const m = monthOf(p.added);
    groups.set(m, [...(groups.get(m) ?? []), p]);
  }
  if (!groups.size) return h`<p class="empty">Nothing archived yet. Archived posts leave the front page and the RSS feed, and are kept here.</p>`;
  return h`${[...groups].map(([month, ps]) => h`<section class="month" data-group>
  <h2>${month}</h2>
  <div class="timeline">${ps.map(postHtml)}</div>
</section>`)}`;
}
