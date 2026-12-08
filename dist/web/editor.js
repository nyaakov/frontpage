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
import { addFollow, addPick, archivePicks, removeFollows, removePicks, renameFollow, setSiteValue, updatePick } from '../core/ops.js';
import { normalizeUrl, parseProject, PROJECT_FILE, serializeProject } from '../core/project.js';
import { hostOf, safeUrl, truncate } from '../core/text.js';
import { archivePostsHtml, frontPostsHtml } from '../core/view.js';
const KEYS = { token: 'fp.token', repo: 'fp.repo', login: 'fp.login', lastVisit: 'fp.lastVisit', pending: 'fp.pendingSignIn' };
const TOKEN_URL = 'https://github.com/settings/personal-access-tokens/new';
const LIVE_NOTE = "It's on your front page now. Visitors see it within a few minutes; RSS readers within about half an hour.";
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
        const hint = res.status === 401 ? 'Your sign-in is invalid or expired. Sign in again (top right of the page).'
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
/**
 * Commits a change to frontpage.json. Pages show it right away (they load frontpage.json live),
 * so post changes skip the site build ("[skip ci]"); the scheduled build updates the RSS feed.
 * Pass `rebuild` for changes that only a build can show: sources (the inbox) and the site's name.
 */
async function editProject(change, rebuild = false) {
    const ref = branch ? `?ref=${encodeURIComponent(branch)}` : '';
    for (let attempt = 1;; attempt++) {
        const file = await gh(`contents/${PROJECT_FILE}${ref}`);
        const { data } = parseProject(fromBase64(file.content));
        const message = change(data) + (rebuild ? '' : '\n\n[skip ci]');
        try {
            await gh(`contents/${PROJECT_FILE}`, {
                method: 'PUT',
                body: JSON.stringify({ message, content: toBase64(serializeProject(data)), sha: file.sha, ...(branch ? { branch } : {}) }),
            });
            // Show the change right away instead of waiting for the site to rebuild.
            applyLive(data);
            return;
        }
        catch (err) {
            if (err instanceof GitHubError && (err.status === 409 || err.status === 422) && attempt < 3)
                continue;
            throw err;
        }
    }
}
// ---------------------------------------------------------------------------
// Live posts: pages draw posts from frontpage.json in the repo, so new posts, edits and
// archiving show up without waiting for a rebuild. The built page is the starting point.
// ---------------------------------------------------------------------------
/** Posts as of the last build, with the previews the build filled in. */
let built = null;
/** Posts as they are in the repo now, once loaded. */
let live = null;
/** Called after posts are redrawn, to re-apply search and posting controls. */
const afterRedraw = [];
async function builtPicks() {
    if (!built) {
        try {
            built = (await (await fetch('picks.json', { cache: 'no-store' })).json()).picks;
        }
        catch {
            built = [];
        }
    }
    return built;
}
/** The newest posts known: live from the repo if loaded, otherwise as last built. */
async function currentPicks() {
    return live ?? builtPicks();
}
/**
 * Reads frontpage.json from the repo. Signed in, through the GitHub API (always current);
 * otherwise from raw.githubusercontent.com, which GitHub caches for up to about 5 minutes.
 */
async function fetchLive() {
    if (!repo())
        return null;
    try {
        let text;
        if (signedIn()) {
            const ref = branch ? `?ref=${encodeURIComponent(branch)}` : '';
            text = fromBase64((await gh(`contents/${PROJECT_FILE}${ref}`)).content);
        }
        else {
            const res = await fetch(`https://raw.githubusercontent.com/${repo()}/${branch || 'HEAD'}/${PROJECT_FILE}`, { cache: 'no-store' });
            if (!res.ok)
                return null;
            text = await res.text();
        }
        return parseProject(text).data;
    }
    catch {
        return null;
    }
}
/** Redraws the page's posts from `picks`, keeping previews the build filled in for posts it knows. */
function showLive(picks) {
    const before = (built ?? []).map((p) => [p.id, p]);
    const known = new Map(before);
    live = picks.map((p) => {
        const b = known.get(p.id);
        return b ? { ...p, image: p.image ?? b.image, description: p.description ?? b.description, title: p.title ?? b.title } : p;
    });
    const container = document.getElementById('fp-posts');
    const kind = document.body.className;
    if (!container || (kind !== 'front' && kind !== 'archive'))
        return;
    const html = (kind === 'front' ? frontPostsHtml(live) : archivePostsHtml(live)).s;
    if (container.innerHTML === html)
        return;
    container.innerHTML = html;
    for (const fn of afterRedraw)
        fn();
}
/** Page-specific updates when the repo's data is loaded or saved (e.g. the Sources list). */
const onData = [];
function applyLive(data) {
    showSite(data.site);
    showLive(data.picks);
    for (const fn of onData)
        fn(data);
}
/** Shows the site's name and tagline as they are in the repo, so renaming doesn't wait for a rebuild. */
function showSite(site) {
    const meta = document.querySelector('meta[name="fp-title"]');
    const old = meta?.content ?? '';
    if (site.title && site.title !== old) {
        document.querySelectorAll('[data-site-title]').forEach((n) => (n.textContent = site.title));
        // Tab titles are "<Page> · <site name>", or just the name on the front page.
        const i = old ? document.title.lastIndexOf(old) : -1;
        document.title = i >= 0 ? document.title.slice(0, i) + site.title + document.title.slice(i + old.length) : document.title;
        if (meta)
            meta.content = site.title;
    }
    const tagline = document.querySelector('[data-site-tagline]');
    if (tagline && tagline.textContent !== site.tagline) {
        tagline.textContent = site.tagline;
        tagline.hidden = !site.tagline;
    }
}
/** Loads the live posts and redraws if anything changed since the page was built (or last checked). */
async function refreshLive() {
    await builtPicks();
    const data = await fetchLive();
    if (data)
        applyLive(data); // redraws only what changed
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
/** The sign-in service (see worker/), or '' when this site uses pasted tokens only. */
const AUTH = metaContent('fp-auth').replace(/\/+$/, '');
/**
 * Signs in with GitHub in a small popup run by the sign-in service, so the curator never leaves
 * this page. Once they've approved it, the popup opens and closes on its own.
 * Resolves with null if the popup is closed without signing in.
 */
function githubPopup() {
    const nonce = crypto.randomUUID();
    store.set(KEYS.pending, nonce);
    const u = new URL(`${AUTH}/login`);
    u.searchParams.set('origin', location.origin);
    u.searchParams.set('return', location.href.split('#')[0]);
    u.searchParams.set('nonce', nonce);
    // Sign-in only works on this repo: the service's GitHub App is installed on it alone.
    u.searchParams.set('kind', 'site');
    u.searchParams.set('repo', repo());
    const w = 520;
    const ht = 720;
    const popup = window.open(u.href, 'fp-signin', `popup,width=${w},height=${ht},left=${Math.round(screenX + (outerWidth - w) / 2)},top=${Math.round(screenY + (outerHeight - ht) / 2)}`);
    if (!popup)
        return Promise.reject(new Error('Your browser blocked the sign-in window. Allow pop-ups for this site and try again.'));
    return new Promise((resolve, reject) => {
        const authOrigin = new URL(AUTH).origin;
        const finish = (r) => {
            window.removeEventListener('message', onMessage);
            clearInterval(timer);
            store.set(KEYS.pending, '');
            if (!r)
                resolve(null);
            else if (r.error || !r.token)
                reject(new Error(r.error || 'GitHub didn\'t sign you in.'));
            else
                resolve({ token: r.token, login: r.login ?? '' });
        };
        const onMessage = (e) => {
            const d = e.data;
            if (e.origin === authOrigin && d?.type === 'fp-auth' && d.nonce === nonce)
                finish(d);
        };
        window.addEventListener('message', onMessage);
        // Closed without a message: cancelled, or the popup finished by redirecting (see takeRedirectedSignIn),
        // in which case the "storage" listener in main() picks up the new token.
        const timer = setInterval(() => {
            if (popup.closed)
                setTimeout(() => finish(null), 300);
        }, 500);
    });
}
/**
 * If the popup lost its link back to this page, the service sends it here with the result in the
 * address. Store it (the opening tab sees the change) and close the popup.
 */
function takeRedirectedSignIn() {
    if (!location.hash.startsWith('#fp-auth='))
        return false;
    let r = {};
    try {
        r = JSON.parse(decodeURIComponent(location.hash.slice('#fp-auth='.length)));
    }
    catch {
        /* ignore a mangled address */
    }
    history.replaceState(null, '', location.pathname + location.search);
    const expected = store.get(KEYS.pending);
    if (!r.token || !expected || r.nonce !== expected)
        return false;
    store.set(KEYS.pending, '');
    store.set(KEYS.login, r.login ?? '');
    store.set(KEYS.token, r.token);
    if (window.name === 'fp-signin')
        window.close();
    return true;
}
/** Checks the newly signed-in account can write to this site's repo; undoes the sign-in if not. */
async function confirmAccess(token, login) {
    const previous = { token: store.get(KEYS.token), login: store.get(KEYS.login) };
    store.set(KEYS.token, token);
    try {
        const info = await gh('');
        if (info.permissions && !info.permissions.push) {
            throw new GitHubError(`You're signed in to GitHub as ${login || 'an account'} that can't post to ${repo()}. Sign in with the account that owns this site.`, 403);
        }
        store.set(KEYS.login, login || (await accountName()));
    }
    catch (err) {
        store.set(KEYS.token, previous.token);
        store.set(KEYS.login, previous.login);
        throw err;
    }
}
function signIn(onDone) {
    if (!AUTH || !repo())
        return tokenSignIn(onDone);
    const go = el('button', { type: 'button', class: 'fp-primary fp-github' }, store.get(KEYS.token) ? 'Switch account' : 'Sign in with GitHub');
    const out = el('button', { type: 'button' }, 'Sign out');
    const cancel = el('button', { type: 'button' }, store.get(KEYS.token) ? 'Close' : 'Cancel');
    const useToken = el('a', { href: '#' }, 'Use a token instead');
    const error = el('p', { class: 'fp-error' });
    const on = signedIn();
    const box = el('div', {}, el('h2', {}, on ? `Signed in as ${store.get(KEYS.login) || 'curator'}` : 'Curator sign-in'), el('p', {}, on ? `You can post, edit and delete on this site (${repo()}).` : 'Sign in with the GitHub account that owns this site to post, edit and delete from here.'), error, el('div', { class: 'fp-actions' }, on ? out : null, cancel, go), el('p', { class: 'fp-note' }, 'You stay signed in in this browser only. ', useToken));
    const close = modal(box);
    cancel.addEventListener('click', close);
    useToken.addEventListener('click', (e) => {
        e.preventDefault();
        close();
        tokenSignIn(onDone);
    });
    out.addEventListener('click', () => {
        store.set(KEYS.token, '');
        store.set(KEYS.login, '');
        close();
        onDone();
        toast('Signed out');
    });
    go.addEventListener('click', async () => {
        go.disabled = true;
        error.textContent = '';
        try {
            const r = await githubPopup();
            if (!r) {
                // Closed without signing in. Often that's after adding this site's repo to the app on GitHub.
                error.textContent = "Not signed in. If you just gave the app access to this site's repo, click Sign in with GitHub again.";
                return;
            }
            await confirmAccess(r.token, r.login);
            close();
            onDone();
            toast('Signed in');
        }
        catch (err) {
            error.textContent = errText(err);
        }
        finally {
            go.disabled = false;
        }
    });
    go.focus();
}
/** Signing in by pasting a fine-grained token: for sites without the sign-in service. */
function tokenSignIn(onDone) {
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
    const posted = new Set((await currentPicks()).map((p) => p.url));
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
                    toast("Posted. It's on your front page now.");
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
            close();
            toast('Saved');
        }
        catch (err) {
            error.textContent = errText(err);
            save.disabled = false;
        }
    });
}
/** The site's name (page header and browser tab) and tagline. */
function renameDialog() {
    const name = el('input', { type: 'text', maxlength: '100', autocomplete: 'off', 'aria-label': 'Site name' });
    name.value = metaContent('fp-title');
    const tagline = el('input', { type: 'text', maxlength: '200', autocomplete: 'off', placeholder: 'Optional', 'aria-label': 'Tagline' });
    tagline.value = document.querySelector('[data-site-tagline]')?.textContent ?? '';
    const error = el('p', { class: 'fp-error' });
    const save = el('button', { type: 'submit', class: 'fp-primary' }, 'Save');
    const cancel = el('button', { type: 'button' }, 'Cancel');
    const form = el('form', {}, el('h2', {}, 'Site name'), el('label', {}, 'Name', name), el('label', {}, 'Tagline', tagline), el('p', { class: 'fp-note' }, 'Shown at the top of every page and in the browser tab. The RSS feed and the installed app pick it up with the next site build.'), error, el('div', { class: 'fp-actions' }, cancel, save));
    const close = modal(form);
    name.focus();
    name.select();
    cancel.addEventListener('click', close);
    form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const title = name.value.trim();
        if (!title)
            return void (error.textContent = 'Enter a name.');
        save.disabled = true;
        error.textContent = '';
        try {
            await editProject((data) => {
                setSiteValue(data, 'title', title);
                setSiteValue(data, 'tagline', tagline.value.trim());
                return `Rename site: ${truncate(title, 60)}`;
            }, true);
            close();
            toast('Saved');
        }
        catch (err) {
            error.textContent = errText(err);
            save.disabled = false;
        }
    });
}
/** An "Edit name" button under the page header, for the signed-in curator. */
function setUpRename() {
    document.querySelectorAll('.fp-rename').forEach((b) => b.remove());
    const masthead = document.querySelector('.masthead');
    if (!signedIn() || !masthead)
        return;
    const button = el('button', { type: 'button', class: 'fp-rename' }, 'Edit name');
    button.addEventListener('click', renameDialog);
    masthead.append(button);
}
async function deletePost(pick, article) {
    if (!confirm(`Delete this post?\n\n${pick.comment || pick.title || pick.url}`))
        return;
    try {
        await editProject((data) => {
            removePicks(data, [pick.id]);
            return `Remove post: ${truncate(pick.title || pick.url, 60)}`;
        });
        toast('Deleted');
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
        toast(archived ? 'Archived: off the front page and RSS, kept in the archive' : 'Back on the front page');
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
    const byId = new Map((await currentPicks()).map((p) => [p.id, p]));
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
            root.replaceChildren(el('div', { class: 'composer fp-done' }, el('p', { class: 'big' }, 'Posted'), el('p', {}, LIVE_NOTE), el('p', {}, el('a', { href: './' }, 'Go to your front page'), ' · ', el('a', { href: 'post.html' }, 'Post another'))));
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
    afterRedraw.push(apply);
}
// ---------------------------------------------------------------------------
// follow.html
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// sources.html: follow, rename and unfollow
// ---------------------------------------------------------------------------
/** The follows as saved in the repo, once loaded, so new and removed sources show before a rebuild. */
let liveFollows = null;
const followLabel = (f) => f.name || f.title || hostOf(f.url);
/** Brings the list in line with the repo: adds sources followed since the build, drops unfollowed ones. */
function syncSources(data) {
    liveFollows = data.follows;
    const list = document.getElementById('fp-sources');
    if (!list)
        return;
    const wanted = new Set(data.follows.map((f) => f.url));
    for (const row of list.querySelectorAll('li[data-follow]')) {
        if (!wanted.has(row.dataset.follow ?? ''))
            row.remove();
    }
    const shown = new Set([...list.querySelectorAll('li[data-follow]')].map((row) => row.dataset.follow));
    for (const f of data.follows.filter((x) => !shown.has(x.url))) {
        const row = el('li', { class: 'source pending', 'data-follow': f.url }, el('div', { class: 'source-main' }, el('a', { class: 'source-name', href: f.site || f.url, target: '_blank', rel: 'noopener' }, followLabel(f)), el('span', { class: 'domain' }, hostOf(f.url))), el('div', { class: 'source-meta' }, 'Just added · stories arrive with the next site build'));
        list.prepend(row);
    }
    // Renamed since the build: show the new name.
    for (const f of data.follows) {
        const name = list.querySelector(`li[data-follow="${CSS.escape(f.url)}"] .source-name`);
        if (f.name && name && name.textContent !== f.name)
            name.textContent = f.name;
    }
    const empty = document.getElementById('fp-sources-empty');
    if (empty)
        empty.hidden = data.follows.length > 0;
    setUpSources();
}
/** The follow box and each source's Rename / Unfollow buttons, for the signed-in curator. */
function setUpSources() {
    document.querySelectorAll('.follow-form, #fp-sources .fp-tools').forEach((n) => n.remove());
    if (!signedIn())
        return;
    const slot = document.getElementById('fp-follow-form');
    if (slot)
        slot.append(followForm());
    for (const row of document.querySelectorAll('#fp-sources li[data-follow]')) {
        const url = row.dataset.follow ?? '';
        const name = () => row.querySelector('.source-name')?.textContent ?? hostOf(url);
        const rename = el('button', { type: 'button' }, 'Rename');
        const unfollow = el('button', { type: 'button' }, 'Unfollow');
        rename.addEventListener('click', () => renameSourceDialog(url, name()));
        unfollow.addEventListener('click', () => void unfollowSource(url, name()));
        row.querySelector('.source-meta')?.append(el('span', { class: 'fp-tools' }, rename, unfollow));
    }
}
function followForm() {
    const input = el('input', { type: 'text', inputmode: 'url', placeholder: 'A website, blog, YouTube channel or feed address', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Website or feed to follow' });
    const go = el('button', { type: 'submit', class: 'fp-primary' }, 'Follow');
    const error = el('p', { class: 'fp-error' });
    const form = el('form', { class: 'follow-form' }, input, go, error, el('p', { class: 'fp-note' }, 'Paste any site: its feed is found for you. Its stories show up in your inbox after the next site build, usually a minute or two.'));
    form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        error.textContent = '';
        const url = normalizeUrl(input.value);
        if (!url)
            return void (error.textContent = 'Enter a website or feed address, like theverge.com.');
        go.disabled = true;
        try {
            await editProject((data) => {
                // The site build finds the feed behind a website address (browsers can't read most sites).
                const f = addFollow(data, { url });
                return `Follow ${hostOf(f.url)}`;
            }, true);
            toast(`Following ${hostOf(url)}. Its stories arrive with the next site build.`);
        }
        catch (err) {
            error.textContent = errText(err);
        }
        finally {
            go.disabled = false;
        }
    });
    return form;
}
async function unfollowSource(url, name) {
    if (!confirm(`Stop following ${name}?`))
        return;
    try {
        await editProject((data) => {
            removeFollows(data, [url]);
            return `Unfollow ${name}`;
        }, true);
        toast(`Unfollowed ${name}. Its stories leave the inbox with the next site build.`);
    }
    catch (err) {
        toast(errText(err), true);
    }
}
function renameSourceDialog(url, current) {
    const input = el('input', { type: 'text', maxlength: '100', autocomplete: 'off', 'aria-label': 'Source name' });
    input.value = liveFollows?.find((f) => f.url === url)?.name ?? current;
    const error = el('p', { class: 'fp-error' });
    const save = el('button', { type: 'submit', class: 'fp-primary' }, 'Save');
    const cancel = el('button', { type: 'button' }, 'Cancel');
    const form = el('form', {}, el('h2', {}, 'Rename source'), el('label', {}, 'Name', input), el('p', { class: 'fp-note' }, 'Leave it empty to use the feed\'s own name.'), error, el('div', { class: 'fp-actions' }, cancel, save));
    const close = modal(form);
    input.focus();
    input.select();
    cancel.addEventListener('click', close);
    form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        save.disabled = true;
        error.textContent = '';
        try {
            await editProject((data) => {
                const f = renameFollow(data, url, input.value);
                return `Rename source: ${followLabel(f)}`;
            }, true);
            close();
            toast('Saved');
        }
        catch (err) {
            error.textContent = errText(err);
            save.disabled = false;
        }
    });
}
function setUpFollow() {
    const input = document.getElementById('fp-feed-url');
    const copy = document.getElementById('fp-copy');
    if (!input)
        return;
    // Without a configured site URL the build only knows "feed.xml"; make it a full address.
    const feedUrl = new URL(input.value, location.href).href;
    if (input.value !== feedUrl) {
        input.value = feedUrl;
        document.getElementById('fp-feedly')?.setAttribute('href', `https://feedly.com/i/subscription/feed/${encodeURIComponent(feedUrl)}`);
        document.getElementById('fp-inoreader')?.setAttribute('href', `https://www.inoreader.com/?add_feed=${encodeURIComponent(feedUrl)}`);
        document.getElementById('fp-feedapp')?.setAttribute('href', `feed:${feedUrl}`);
    }
    input.addEventListener('focus', () => input.select());
    copy?.addEventListener('click', async () => {
        try {
            await navigator.clipboard.writeText(feedUrl);
            copy.textContent = 'Copied';
        }
        catch {
            input.select();
            copy.textContent = 'Press Ctrl+C';
        }
        setTimeout(() => (copy.textContent = 'Copy'), 2000);
    });
}
// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------
/**
 * Keeps the front page and archive current: checks the repo for new posts when the page opens,
 * then every minute while the tab is visible, and whenever it comes back into view. Never
 * while a dialog is open, so nothing moves while the curator is editing.
 */
function keepLive() {
    const check = () => {
        if (document.visibilityState === 'visible' && !document.querySelector('dialog[open]'))
            void refreshLive();
    };
    check();
    setInterval(check, 60_000);
    document.addEventListener('visibilitychange', check);
}
/**
 * Share buttons on posts (for everyone, not just the curator): the phone's share sheet where
 * there is one, otherwise the post's link is copied. One listener covers posts redrawn live.
 */
function setUpSharing() {
    document.documentElement.classList.add('js');
    document.addEventListener('click', async (e) => {
        const button = e.target.closest?.('[data-share]');
        const article = button?.closest('article.post[id]');
        if (!article)
            return;
        const url = `${location.origin}${location.pathname}#${article.id}`;
        const take = article.querySelector('.take')?.textContent?.trim() ?? '';
        const title = article.querySelector('.card-title')?.textContent?.trim() ?? document.title;
        if (navigator.share) {
            try {
                await navigator.share({ title, text: take || title, url });
                return;
            }
            catch (err) {
                if (err.name === 'AbortError')
                    return; // closed the share sheet
            }
        }
        try {
            await navigator.clipboard.writeText(url);
            toast('Link copied');
        }
        catch {
            window.prompt('Copy this link:', url);
        }
    });
}
async function main() {
    const kind = document.body.className;
    if (takeRedirectedSignIn() && window.name === 'fp-signin')
        return;
    setUpSharing();
    if (kind === 'front' || kind === 'archive') {
        setUpFilters('article.post', 'posts');
        afterRedraw.push(() => void setUpPostTools(kind === 'archive'));
        keepLive();
    }
    // Other pages don't update live, but still show the current name.
    else
        void fetchLive().then((data) => data && applyLive(data));
    if (kind === 'follow')
        setUpFollow();
    if (kind === 'sources')
        onData.push(syncSources);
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
        setUpRename();
        if (kind === 'sources')
            setUpSources();
        if (kind === 'inbox')
            void setUpInbox(items);
        else if (kind === 'front' || kind === 'archive')
            void setUpPostTools(kind === 'archive');
        else if (kind === 'compose')
            setUpPost();
    };
    // After signing in, read posts through the API, which is never cached.
    const onSignIn = () => {
        refresh();
        if (kind === 'front' || kind === 'archive')
            void refreshLive();
    };
    link?.addEventListener('click', (e) => {
        e.preventDefault();
        signIn(onSignIn);
    });
    // A sign-in finished in another tab or in the popup (see takeRedirectedSignIn).
    window.addEventListener('storage', (e) => {
        if (e.key === KEYS.token)
            onSignIn();
    });
    refresh();
}
void main();
