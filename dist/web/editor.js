// Posting from the published site. Runs in the browser on inbox.html.
//
// The curator signs in once with a GitHub fine-grained token limited to their site's repo.
// Posting reads frontpage.json through the GitHub API, applies the same edit the CLI would
// (core/ops.ts), and commits it back; the push triggers the site's rebuild. Visitors without
// a token see a plain inbox: no buttons, nothing to click.
import { addPick } from '../core/ops.js';
import { parseProject, PROJECT_FILE, serializeProject } from '../core/project.js';
import { hostOf, truncate } from '../core/text.js';
const KEYS = { token: 'fp.token', repo: 'fp.repo', lastVisit: 'fp.lastVisit' };
const TOKEN_URL = 'https://github.com/settings/personal-access-tokens/new';
// localStorage can be unavailable (private windows, blocked storage); everything still renders.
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
        const hint = res.status === 401 ? 'The token is invalid or expired. Sign in again.'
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
// ---------------------------------------------------------------------------
// Sign in
// ---------------------------------------------------------------------------
function signInDialog(onDone) {
    const repoInput = el('input', { type: 'text', value: repo(), placeholder: 'you/your-site', required: '', autocomplete: 'off', spellcheck: 'false' });
    const tokenInput = el('input', { type: 'password', placeholder: 'github_pat_…', required: '', autocomplete: 'off' });
    const error = el('p', { class: 'fp-error' });
    const save = el('button', { type: 'submit', class: 'fp-primary' }, 'Sign in');
    const out = el('button', { type: 'button' }, 'Sign out');
    const cancel = el('button', { type: 'button' }, 'Cancel');
    const dialog = el('dialog', { class: 'fp-dialog' }, el('form', { method: 'dialog' }, el('h2', {}, 'Post from this page'), el('p', {}, 'Sign in with a GitHub token so you can post from your inbox. ', el('a', { href: TOKEN_URL, target: '_blank', rel: 'noopener' }, 'Create a fine-grained token'), ' with Repository access → Only select repositories → this site\'s repo, and Permissions → Contents → Read and write.'), el('label', {}, 'Site repo', repoInput), el('label', {}, 'Token', tokenInput), el('p', { class: 'fp-note' }, 'The token is kept in this browser only. Anyone using this browser profile can post as you.'), error, el('div', { class: 'fp-actions' }, store.get(KEYS.token) ? out : null, cancel, save)));
    const close = () => {
        dialog.close();
        dialog.remove();
    };
    cancel.addEventListener('click', close);
    out.addEventListener('click', () => {
        store.set(KEYS.token, '');
        close();
        onDone();
        toast('Signed out');
    });
    dialog.querySelector('form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const r = repoInput.value.trim().replace(/^https:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/$/, '');
        if (!/^[\w.-]+\/[\w.-]+$/.test(r))
            return void (error.textContent = 'Enter the repo as owner/name.');
        const previous = { token: store.get(KEYS.token), repo: store.get(KEYS.repo) };
        store.set(KEYS.repo, r === metaContent('fp-repo') ? '' : r);
        store.set(KEYS.token, tokenInput.value.trim());
        save.disabled = true;
        error.textContent = '';
        try {
            const info = await gh('');
            if (!info.permissions?.push)
                throw new GitHubError(`The token can't write to ${r}. It needs Contents: Read and write.`, 403);
            close();
            onDone();
            toast('Signed in. Quote buttons are on every story.');
        }
        catch (err) {
            store.set(KEYS.token, previous.token);
            store.set(KEYS.repo, previous.repo);
            error.textContent = err instanceof Error ? err.message : String(err);
        }
        finally {
            save.disabled = false;
        }
    });
    document.body.append(dialog);
    dialog.showModal();
    (repoInput.value ? tokenInput : repoInput).focus();
}
// ---------------------------------------------------------------------------
// Quote
// ---------------------------------------------------------------------------
function quoteDialog(it, button) {
    const title = it.curator?.originalTitle || it.title || it.link;
    const description = it.curator ? '' : truncate(it.summary, 300);
    const take = el('textarea', { rows: '4', placeholder: 'Your take (optional)' });
    const error = el('p', { class: 'fp-error' });
    const post = el('button', { type: 'submit', class: 'fp-primary' }, 'Post');
    const cancel = el('button', { type: 'button' }, 'Cancel');
    const dialog = el('dialog', { class: 'fp-dialog' }, el('form', { method: 'dialog' }, take, el('div', { class: `card${it.image ? '' : ' plain'}` }, it.image ? el('img', { src: it.image, alt: '', referrerpolicy: 'no-referrer' }) : null, el('span', { class: 'card-body' }, el('span', { class: 'domain' }, hostOf(it.link)), el('span', { class: 'card-title' }, title), description ? el('span', { class: 'desc' }, description) : null)), error, el('div', { class: 'fp-actions' }, cancel, post)));
    dialog.querySelector('img')?.addEventListener('error', (e) => e.target.remove());
    const close = () => {
        dialog.close();
        dialog.remove();
    };
    cancel.addEventListener('click', close);
    dialog.querySelector('form').addEventListener('submit', async (e) => {
        e.preventDefault();
        post.disabled = true;
        post.textContent = 'Posting…';
        error.textContent = '';
        try {
            await editProject((data) => {
                addPick(data, {
                    url: it.link,
                    comment: take.value.trim() || undefined,
                    title: title || undefined,
                    description: description || undefined,
                    image: it.image,
                    source: it.feedTitle,
                    sourceUrl: it.feedUrl,
                });
                return `Post: ${truncate(title, 60)}`;
            });
            close();
            markPosted(button);
            toast('Posted. Your front page updates in a minute or two.');
        }
        catch (err) {
            error.textContent = err instanceof Error ? err.message : String(err);
            post.disabled = false;
            post.textContent = 'Post';
        }
    });
    document.body.append(dialog);
    dialog.showModal();
    take.focus();
}
function markPosted(button) {
    button.textContent = 'Posted';
    button.disabled = true;
}
// ---------------------------------------------------------------------------
// Page setup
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
async function addQuoteButtons(items) {
    document.querySelectorAll('.fp-quote').forEach((b) => b.remove());
    if (!signedIn())
        return;
    const posted = new Set();
    try {
        const res = await fetch('picks.json', { cache: 'no-store' });
        for (const p of (await res.json()).picks)
            posted.add(p.url);
    }
    catch {
        /* buttons still work; a duplicate post is refused by addPick */
    }
    for (const li of document.querySelectorAll('.river li[data-i]')) {
        const it = items[Number(li.dataset.i)];
        if (!it?.link)
            continue;
        const button = el('button', { type: 'button', class: 'fp-quote' }, 'Quote');
        if (posted.has(it.link))
            markPosted(button);
        button.addEventListener('click', () => quoteDialog(it, button));
        li.append(button);
    }
}
async function main() {
    let items = [];
    try {
        items = (await (await fetch('inbox.json', { cache: 'no-store' })).json()).items;
    }
    catch {
        return; // no inbox data: leave the page as it is
    }
    markNew(items);
    const link = document.getElementById('fp-signin');
    const refresh = () => {
        if (link)
            link.textContent = signedIn() ? 'Posting settings' : 'Curator sign-in';
        void addQuoteButtons(items);
    };
    link?.addEventListener('click', (e) => {
        e.preventDefault();
        signInDialog(refresh);
    });
    refresh();
}
void main();
