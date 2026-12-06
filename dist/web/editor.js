// Interactive parts of the published site, loaded on every page. Everyone gets search and the
// inbox source filter; posting controls appear only once the curator signs in.
//
// The curator signs in once with a GitHub fine-grained token limited to their site's repo.
// Every change reads frontpage.json through the GitHub API, applies the same edit the CLI
// would (core/ops.ts), and commits it back; the push triggers the site's rebuild.
//
//   inbox.html  Quote button on every story, and "new since your last visit" markers
//   index.html  Edit and Delete on every post
//   post.html   Composer for the bookmarklet, the Android share sheet and iOS Shortcuts
import { addPick, archivePicks, removePicks, updatePick } from '../core/ops.js';
import { parseProject, PROJECT_FILE, serializeProject } from '../core/project.js';
import { hostOf, safeUrl, truncate } from '../core/text.js';
const KEYS = { token: 'fp.token', repo: 'fp.repo', login: 'fp.login', lastVisit: 'fp.lastVisit' };
const TOKEN_URL = 'https://github.com/settings/personal-access-tokens/new';
const REBUILD_NOTE = 'Your front page updates in a minute or two.';
// localStorage can be unavailable (private windows, blocked storage); pages still render.
const store = {
    get: (k) => {
        try {
            return localStorage.getItem(k) ?? '';
        }
        catch {
            return '';
        }
    },
    set: (k, v) => {
        try {
            if (v)
                localStorage.setItem(k, v);
            else
                localStorage.removeItem(k);
        }
        catch {
            /* not persisted; fine */
        }
    },
};
const metaContent = (name) => document.querySelector(`meta[name="${name}"]`)?.content ?? '';
const repo = () => store.get(KEYS.repo) || metaContent('fp-repo');
const branch = metaContent('fp-branch');
const signedIn = () => !!store.get(KEYS.token) && !!repo();
const errText = (err) => (err instanceof Error ? err.message : String(err));
/** Builds an element. Text is always set as text, never parsed as HTML. */
function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props))
        if (v !== undefined)
            node.setAttribute(k, v);
    for (const c of children)
        if (c)
            node.append(c);
    return node;
}
function toast(message, isError = false) {
    const t = el('div', { class: `fp-toast${isError ? ' error' : ''}`, role: 'status' }, message);
    document.body.append(t);
    setTimeout(() => t.remove(), isError ? 8000 : 4000);
}
/** Opens `content` in a modal dialog; returns a function that closes it. */
function modal(...content) {
    const dialog = el('dialog', { class: 'fp-dialog' }, ...content);
    document.body.append(dialog);
    dialog.showModal();
    return () => {
        dialog.close();
        dialog.remove();
    };
}
// ---------------------------------------------------------------------------
// GitHub
// ---------------------------------------------------------------------------
class GitHubError extends Error {
    status;
    constructor(message, status) {
        super(message);
        this.status = status;
    }
}
async function gh(path, init = {}) {
    const res = await fetch(`https://api.github.com/repos/${repo()}${path ? `/${path}` : ''}`, {
        ...init,
        cache: 'no-store',
        headers: {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${store.get(KEYS.token)}`,
            'X-GitHub-Api-Version': '2022-11-28',
            ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        },
    });
    if (!res.ok) {
        const body = (await res.json().catch(() => ({})));
        const hint = res.status === 401 ? 'The token is invalid or expired. Sign in again (link at the bottom of the page).'
            : res.status === 403 || res.status === 404 ? `The token can't write to ${repo()}. It needs Contents: Read and write on that repo.`
                : body.message ?? res.statusText;
        throw new GitHubError(hint, res.status);
    }
    return (await res.json());
}
const fromBase64 = (s) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, '')), (ch) => ch.charCodeAt(0)));
function toBase64(s) {
    let bin = '';
    for (const b of new TextEncoder().encode(s))
        bin += String.fromCharCode(b);
    return btoa(bin);
}
/**
 * Reads frontpage.json from GitHub, applies `change` (which returns the commit message) and
 * commits the result. If someone else committed in between, it starts over from their version.
 */
async function editProject(change) {
    const ref = branch ? `?ref=${encodeURIComponent(branch)}` : '';
    for (let attempt = 1;; attempt++) {
        const file = await gh(`contents/${PROJECT_FILE}${ref}`);
        const { data } = parseProject(fromBase64(file.content));
        const message = change(data);
        try {
            await gh(`contents/${PROJECT_FILE}`, {
                method: 'PUT',
                body: JSON.stringify({ message, content: toBase64(serializeProject(data)), sha: file.sha, ...(branch ? { branch } : {}) }),
            });
            return;
        }
        catch (err) {
            if (err instanceof GitHubError && (err.status === 409 || err.status === 422) && attempt < 3)
                continue;
            throw err;
        }
    }
}
/** Posts as the site currently has them (as of the last build). */
async function publishedPicks() {
    try {
        return (await (await fetch('picks.json', { cache: 'no-store' })).json()).picks;
    }
    catch {
        return [];
    }
}
// ---------------------------------------------------------------------------
// Sign in
// ---------------------------------------------------------------------------
/** The token owner's GitHub username, for the signed-in badge. Falls back to the repo owner. */
async function accountName() {
    try {
        const res = await fetch('https://api.github.com/user', {
            cache: 'no-store',
            headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${store.get(KEYS.token)}` },
        });
        if (res.ok)
            return (await res.json()).login ?? '';
    }
    catch {
        /* fall through */
    }
    return repo().split('/')[0];
}
function signIn(onDone) {
    const repoInput = el('input', { type: 'text', value: repo(), placeholder: 'you/your-site', autocomplete: 'off', spellcheck: 'false' });
    const tokenInput = el('input', { type: 'password', placeholder: 'github_pat_…', autocomplete: 'off' });
    const error = el('p', { class: 'fp-error' });
    const save = el('button', { type: 'submit', class: 'fp-primary' }, 'Sign in');
    const out = el('button', { type: 'button' }, 'Sign out');
    const cancel = el('button', { type: 'button' }, 'Cancel');
    const form = el('form', {}, el('h2', {}, 'Curator sign-in'), el('p', {}, 'Sign in with a GitHub token to post, edit and delete from this site. ', el('a', { href: TOKEN_URL, target: '_blank', rel: 'noopener' }, 'Create a fine-grained token'), ' with Repository access → Only select repositories → this site\'s repo, and Permissions → Contents → Read and write.'), el('label', {}, 'Site repo', repoInput), el('label', {}, 'Token', tokenInput), el('p', { class: 'fp-note' }, 'The token is kept in this browser only. Anyone using this browser profile can post as you.'), error, el('div', { class: 'fp-actions' }, store.get(KEYS.token) ? out : null, cancel, save));
    const close = modal(form);
    cancel.addEventListener('click', close);
    out.addEventListener('click', () => {
        store.set(KEYS.token, '');
        store.set(KEYS.login, '');
        close();
        onDone();
        toast('Signed out');
    });
    form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const r = repoInput.value.trim().replace(/^https:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/$/, '');
        if (!/^[\w.-]+\/[\w.-]+$/.test(r))
            return void (error.textContent = 'Enter the repo as owner/name.');
        if (!tokenInput.value.trim())
            return void (error.textContent = 'Paste your token.');
        const previous = { token: store.get(KEYS.token), repo: store.get(KEYS.repo) };
        store.set(KEYS.repo, r === metaContent('fp-repo') ? '' : r);
        store.set(KEYS.token, tokenInput.value.trim());
        save.disabled = true;
        error.textContent = '';
        try {
            const info = await gh('');
            // Some token types leave out `permissions`; then a failed write reports the problem instead.
            if (info.permissions && !info.permissions.push)
                throw new GitHubError(`The token can't write to ${r}. It needs Contents: Read and write.`, 403);
            store.set(KEYS.login, await accountName());
            close();
            onDone();
            toast('Signed in');
        }
        catch (err) {
            store.set(KEYS.token, previous.token);
            store.set(KEYS.repo, previous.repo);
            error.textContent = errText(err);
        }
        finally {
            save.disabled = false;
        }
    });
    (repoInput.value ? tokenInput : repoInput).focus();
}
function card(d) {
    const img = d.image ? el('img', { src: d.image, alt: '', referrerpolicy: 'no-referrer' }) : null;
    img?.addEventListener('error', () => img.remove());
    return el('div', { class: `card${d.image ? '' : ' plain'}` }, img, el('span', { class: 'card-body' }, el('span', { class: 'domain' }, hostOf(d.url)), el('span', { class: 'card-title' }, d.title || d.url), d.description ? el('span', { class: 'desc' }, d.description) : null));
}
/**
 * The posting form: your take, then the link's preview card, then Post. With `editableLink`
 * (the post page), the link can be pasted or changed. Calls `onPosted` after a successful commit.
 */
function composer(d, opts) {
    const take = el('textarea', { class: 'take-input', rows: '3', placeholder: 'What\'s your take?', 'aria-label': 'Your take' });
    take.value = d.take ?? '';
    const error = el('p', { class: 'fp-error' });
    const post = el('button', { type: 'submit', class: 'fp-primary' }, 'Post');
    const cancel = opts.onCancel ? el('button', { type: 'button' }, 'Cancel') : null;
    // The link: a preview card when we have one; on the post page, a field to paste one instead.
    const linkInput = opts.editableLink
        ? el('input', { class: 'link-input', type: 'url', placeholder: 'Paste a link', value: d.url, 'aria-label': 'Link', autocomplete: 'off' })
        : null;
    const linkArea = el('div', { class: 'card-wrap' });
    const showCard = (draft) => {
        const change = opts.editableLink ? el('button', { type: 'button', class: 'linkbutton' }, 'Change link') : null;
        change?.addEventListener('click', () => showInput());
        linkArea.replaceChildren(card(draft), ...(change ? [change] : []));
    };
    const showInput = () => {
        linkArea.replaceChildren(linkInput);
        linkInput.focus();
        linkInput.select();
    };
    const acceptLink = () => {
        const url = safeUrl(linkInput.value.trim());
        // Same link we arrived with: keep its full preview. A new one: the build fills in its preview.
        if (url)
            showCard(url === d.url ? d : { url });
        return !!url;
    };
    linkInput?.addEventListener('change', acceptLink);
    linkInput?.addEventListener('paste', () => setTimeout(() => acceptLink() && take.focus()));
    linkInput?.addEventListener('keydown', (e) => {
        // Enter confirms the link; it shouldn't post before you've written your take.
        if (e.key === 'Enter') {
            e.preventDefault();
            if (acceptLink())
                take.focus();
        }
    });
    if (d.url)
        showCard(d);
    else if (linkInput)
        linkArea.append(linkInput);
    const form = el('form', { class: 'composer' }, take, linkArea, el('div', { class: 'composer-foot' }, error, el('div', { class: 'buttons' }, cancel, post)));
    cancel?.addEventListener('click', () => opts.onCancel?.());
    form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const url = linkInput ? safeUrl(linkInput.value.trim()) : d.url;
        if (!url)
            return void (error.textContent = 'Enter the link to post.');
        const same = url === d.url;
        post.disabled = true;
        post.textContent = 'Posting…';
        error.textContent = '';
        try {
            await editProject((data) => {
                addPick(data, {
                    url,
                    comment: take.value.trim() || undefined,
                    title: (same && d.title) || undefined,
                    description: (same && d.description) || undefined,
                    image: (same && d.image) || undefined,
                    source: d.source,
                    sourceUrl: d.sourceUrl,
                });
                return `Post: ${truncate((same && d.title) || url, 60)}`;
            });
            opts.onPosted();
        }
        catch (err) {
            error.textContent = errText(err);
            post.disabled = false;
            post.textContent = 'Post';
        }
    });
    queueMicrotask(() => (linkInput?.isConnected && !linkInput.value ? linkInput : take).focus());
    return form;
}
// ---------------------------------------------------------------------------
// inbox.html
// ---------------------------------------------------------------------------
/** Highlights stories published since the last visit and says how many there are. */
function markNew(items) {
    const last = Number(store.get(KEYS.lastVisit)) || 0;
    store.set(KEYS.lastVisit, String(Date.now()));
    if (!last)
        return;
    let count = 0;
    for (const li of document.querySelectorAll('.river li[data-i]')) {
        const it = items[Number(li.dataset.i)];
        if (it && it.published > last) {
            li.classList.add('new');
            count++;
        }
    }
    if (count)
        document.querySelector('.river')?.before(el('p', { class: 'fp-new' }, `${count} new since your last visit`));
}
function markPosted(button) {
    button.textContent = 'Posted';
    button.disabled = true;
}
async function setUpInbox(items) {
    document.querySelectorAll('.fp-quote').forEach((b) => b.remove());
    if (!signedIn())
        return;
    const posted = new Set((await publishedPicks()).map((p) => p.url));
    for (const li of document.querySelectorAll('.river li[data-i]')) {
        const it = items[Number(li.dataset.i)];
        if (!it?.link)
            continue;
        const button = el('button', { type: 'button', class: 'fp-quote' }, 'Quote');
        if (posted.has(it.link))
            markPosted(button);
        button.addEventListener('click', () => {
            const close = modal(composer({
                url: it.link,
                title: it.curator?.originalTitle || it.title || undefined,
                description: it.curator ? undefined : truncate(it.summary, 300) || undefined,
                image: it.image,
                source: it.feedTitle,
                sourceUrl: it.feedUrl,
            }, {
                onCancel: () => close(),
                onPosted: () => {
                    close();
                    markPosted(button);
                    toast(`Posted. ${REBUILD_NOTE}`);
                },
            }));
        });
        li.append(button);
    }
}
// ---------------------------------------------------------------------------
// index.html: edit and delete posts
// ---------------------------------------------------------------------------
function editDialog(pick, article) {
    const take = el('textarea', { rows: '4', placeholder: 'Your take (optional)' });
    take.value = pick.comment ?? '';
    const error = el('p', { class: 'fp-error' });
    const save = el('button', { type: 'submit', class: 'fp-primary' }, 'Save');
    const cancel = el('button', { type: 'button' }, 'Cancel');
    const form = el('form', {}, el('h2', {}, 'Edit post'), take, card(pick), error, el('div', { class: 'fp-actions' }, cancel, save));
    const close = modal(form);
    take.focus();
    cancel.addEventListener('click', close);
    form.addEventListener('submit', async (e) => {
        e.preventDefault();
        save.disabled = true;
        error.textContent = '';
        const comment = take.value.trim();
        try {
            await editProject((data) => {
                updatePick(data, pick.id, { comment: comment || null });
                return `Edit post: ${truncate(pick.title || pick.url, 60)}`;
            });
            pick.comment = comment || undefined;
            // Show the change now; the rebuilt page will match.
            article.querySelector('.take')?.remove();
            if (comment)
                article.prepend(el('p', { class: 'take' }, comment));
            close();
            toast(`Saved. ${REBUILD_NOTE}`);
        }
        catch (err) {
            error.textContent = errText(err);
            save.disabled = false;
        }
    });
}
async function deletePost(pick, article) {
    if (!confirm(`Delete this post?\n\n${pick.comment || pick.title || pick.url}`))
        return;
    try {
        await editProject((data) => {
            removePicks(data, [pick.id]);
            return `Remove post: ${truncate(pick.title || pick.url, 60)}`;
        });
        article.remove();
        toast(`Deleted. ${REBUILD_NOTE}`);
    }
    catch (err) {
        toast(errText(err), true);
    }
}
/** Archives a post (front page) or brings it back (archive page). Either way it leaves this page. */
async function setArchived(pick, article, archived) {
    try {
        await editProject((data) => {
            archivePicks(data, [pick.id], archived);
            return `${archived ? 'Archive' : 'Unarchive'} post: ${truncate(pick.title || pick.url, 60)}`;
        });
        article.remove();
        toast(archived ? `Archived: off the front page and RSS, still in the archive. ${REBUILD_NOTE}` : `Back on the front page. ${REBUILD_NOTE}`);
    }
    catch (err) {
        toast(errText(err), true);
    }
}
/** Edit, Archive/Unarchive and Delete on each post (front page and archive). */
async function setUpPostTools(onArchivePage) {
    document.querySelectorAll('.fp-tools').forEach((t) => t.remove());
    if (!signedIn())
        return;
    const byId = new Map((await publishedPicks()).map((p) => [p.id, p]));
    for (const article of document.querySelectorAll('article.post[id]')) {
        const pick = byId.get(article.id);
        if (!pick)
            continue;
        const edit = el('button', { type: 'button' }, 'Edit');
        const archive = el('button', { type: 'button' }, onArchivePage ? 'Unarchive' : 'Archive');
        const del = el('button', { type: 'button' }, 'Delete');
        edit.addEventListener('click', () => editDialog(pick, article));
        archive.addEventListener('click', () => void setArchived(pick, article, !onArchivePage));
        del.addEventListener('click', () => void deletePost(pick, article));
        article.append(el('span', { class: 'fp-tools' }, edit, archive, del));
    }
}
// ---------------------------------------------------------------------------
// post.html
// ---------------------------------------------------------------------------
/**
 * Builds the bookmarklet: run on any page, it reads that page's preview data (which only code
 * on the page itself can do) and opens this site's post page with it.
 */
function bookmarklet(postUrl) {
    const code = `(()=>{const m=n=>document.querySelector('meta[property="'+n+'"],meta[name="'+n+'"]')?.content||'';const a=s=>{try{return s?new URL(s,location.href).href:''}catch{return''}};const u=new URL(${JSON.stringify(postUrl)});const p=u.searchParams;p.set('url',a(m('og:url'))||location.href);p.set('title',m('og:title')||document.title);p.set('description',m('og:description')||m('description'));p.set('image',a(m('og:image')||m('twitter:image')));const s=String(getSelection()).trim();if(s)p.set('text',s);window.open(u.href,'frontpage','width=600,height=760')})()`;
    return `javascript:${encodeURIComponent(code)}`;
}
function setUpPost() {
    const postUrl = new URL('post.html', location.href).href;
    document.getElementById('fp-bookmarklet')?.setAttribute('href', bookmarklet(postUrl));
    const shortcut = document.getElementById('fp-shortcut-url');
    if (shortcut)
        shortcut.textContent = `${postUrl}?url=`;
    const root = document.getElementById('fp-compose');
    if (!root)
        return;
    root.replaceChildren();
    if (!signedIn()) {
        const button = el('button', { type: 'button', class: 'fp-primary' }, 'Sign in');
        // Same as the nav's sign-in link, so the nav badge updates too.
        button.addEventListener('click', () => document.getElementById('fp-signin')?.click());
        root.append(el('div', { class: 'composer' }, el('p', {}, 'Only the curator can post here. Sign in with your GitHub token to continue.'), el('div', { class: 'composer-foot' }, el('div', { class: 'buttons' }, button))));
        return;
    }
    // Share targets put the link in `url`, or only somewhere inside `text` (common on Android).
    const q = new URLSearchParams(location.search);
    const text = q.get('text') ?? '';
    const linkInText = /https?:\/\/\S+/.exec(text)?.[0] ?? '';
    const url = safeUrl(q.get('url') ?? '') || safeUrl(linkInText);
    const quote = text.replace(linkInText, '').trim();
    const draft = {
        url,
        title: q.get('title') || undefined,
        description: q.get('description') || undefined,
        image: safeUrl(q.get('image') ?? '') || undefined,
        // Text selected on the page (bookmarklet) or shared with the link starts the take as a quote.
        take: quote && quote !== q.get('title') ? `“${quote}”\n\n` : '',
    };
    root.append(composer(draft, {
        editableLink: true,
        onPosted: () => {
            root.replaceChildren(el('div', { class: 'composer fp-done' }, el('p', { class: 'big' }, 'Posted'), el('p', {}, REBUILD_NOTE), el('p', {}, el('a', { href: './' }, 'Go to your front page'), ' · ', el('a', { href: 'post.html' }, 'Post another'))));
            // Opened by the bookmarklet: close the popup and go back to reading.
            if (window.opener)
                setTimeout(() => window.close(), 1500);
        },
    }));
}
// ---------------------------------------------------------------------------
// Search and source filter (front page and inbox; for everyone, not just the curator)
// ---------------------------------------------------------------------------
function setUpFilters(rowSelector, noun) {
    const bar = document.getElementById('fp-filters');
    const q = document.getElementById('fp-q');
    const source = document.getElementById('fp-source');
    const count = document.getElementById('fp-count');
    if (!bar || !q)
        return;
    bar.hidden = false;
    // Start from the URL, so a filtered view can be bookmarked or shared.
    const params = new URLSearchParams(location.search);
    q.value = params.get('q') ?? '';
    if (source)
        source.value = params.get('source') ?? '';
    if (source && source.selectedIndex < 0)
        source.value = '';
    const apply = () => {
        const terms = q.value.toLowerCase().split(/\s+/).filter(Boolean);
        const src = source?.value ?? '';
        let shown = 0;
        let total = 0;
        for (const row of document.querySelectorAll(rowSelector)) {
            total++;
            const text = row.textContent?.toLowerCase() ?? '';
            const match = (!src || row.dataset.source === src) && terms.every((t) => text.includes(t));
            row.classList.toggle('is-filtered', !match);
            if (match)
                shown++;
        }
        // Hide month headings (archive) with nothing left under them.
        for (const group of document.querySelectorAll('[data-group]')) {
            group.classList.toggle('is-filtered', !group.querySelector(`${rowSelector}:not(.is-filtered)`));
        }
        const filtering = terms.length > 0 || !!src;
        if (count) {
            count.hidden = !filtering;
            count.textContent = shown ? `${shown} of ${total} ${noun}` : `No ${noun} match`;
        }
        const url = new URL(location.href);
        for (const [k, v] of [['q', q.value.trim()], ['source', src]]) {
            if (v)
                url.searchParams.set(k, v);
            else
                url.searchParams.delete(k);
        }
        history.replaceState(null, '', url);
    };
    q.addEventListener('input', apply);
    source?.addEventListener('change', apply);
    // The inbox's source names filter by that source when clicked.
    if (source) {
        for (const label of document.querySelectorAll('.river .src')) {
            label.classList.add('src-link');
            label.addEventListener('click', () => {
                source.value = label.closest('li')?.dataset.source ?? '';
                apply();
                window.scrollTo({ top: 0, behavior: 'smooth' });
            });
        }
    }
    apply();
}
// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------
/** Reloads the page every `fp-refresh` seconds, but never while a dialog is open. */
function autoRefresh() {
    const seconds = Number(metaContent('fp-refresh'));
    if (!(seconds > 0))
        return;
    const due = Date.now() + seconds * 1000;
    setInterval(() => {
        if (Date.now() >= due && !document.querySelector('dialog[open]'))
            location.reload();
    }, 15_000);
}
async function main() {
    autoRefresh();
    const kind = document.body.className;
    if (kind === 'front' || kind === 'archive')
        setUpFilters('article.post', 'posts');
    if (kind === 'inbox')
        setUpFilters('.river li[data-i]', 'stories');
    let items = [];
    if (kind === 'inbox') {
        try {
            items = (await (await fetch('inbox.json', { cache: 'no-store' })).json()).items;
        }
        catch {
            /* no inbox data: plain page */
        }
        markNew(items);
    }
    const link = document.getElementById('fp-signin');
    const refresh = () => {
        if (link) {
            // Signed in: a badge with a green dot and the account name. Clicking it opens settings / sign out.
            const on = signedIn();
            link.textContent = on ? store.get(KEYS.login) || 'Signed in' : 'Curator sign-in';
            link.classList.toggle('on', on);
            link.title = on ? `Signed in to post to ${repo()}. Click for settings or to sign out.` : '';
            // Signed in before the badge existed: look the name up once.
            if (on && !store.get(KEYS.login)) {
                void accountName().then((name) => {
                    store.set(KEYS.login, name);
                    if (name && signedIn())
                        link.textContent = name;
                });
            }
        }
        if (kind === 'inbox')
            void setUpInbox(items);
        else if (kind === 'front' || kind === 'archive')
            void setUpPostTools(kind === 'archive');
        else if (kind === 'compose')
            setUpPost();
    };
    link?.addEventListener('click', (e) => {
        e.preventDefault();
        signIn(refresh);
    });
    refresh();
}
void main();
