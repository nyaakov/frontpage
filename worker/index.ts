// The frontpage sign-in service, a Cloudflare Worker. It does the two things a static site can't:
//
//   1. Sign in with GitHub. GitHub only hands out a token in exchange for a secret, so that
//      exchange happens here. It runs in a small popup and passes the token back to the page that
//      opened it, which keeps it in that browser. Nothing is stored here.
//
//      Sites sign in through a GitHub App that the curator installs on their site's repo only, so
//      the token can't touch any of their other repos.
//
//   2. Create a new site in one step (the page at /): a repo with frontpage.json and the build
//      workflow, with GitHub Pages switched on. Making a repo needs a broader permission than any
//      one-repo app can have, so that step uses a separate OAuth App token, which is revoked as
//      soon as the site is created. The GitHub App is then installed on the new repo alone.
//
// Deploying it is described in the README ("Running the sign-in service").

import { APP_URL } from '../src/core/model.ts';
import { newProject, PROJECT_FILE, serializeProject, STARTER_SOURCES } from '../src/core/project.ts';
import WORKFLOW from '../template/.github/workflows/build.yml';
import { startPage } from './start.ts';

type Env = {
  /** The GitHub App sites sign in with (installed on each site's repo only). */
  APP_SLUG: string;
  APP_CLIENT_ID: string;
  APP_CLIENT_SECRET: string;
  /** The OAuth App used only to create a new site's repo; each token is revoked straight after. */
  OAUTH_CLIENT_ID: string;
  OAUTH_CLIENT_SECRET: string;
  /** Extra sites allowed to sign in, space or comma separated: custom domains, http://localhost:4000 for previews. */
  ALLOWED_ORIGINS?: string;
};

/**
 * What a sign-in is for. site: a curator signing in on their site. create: the start page making
 * a new site. install: the start page installing the app on the site it just made.
 */
type Kind = 'site' | 'create' | 'install';
/** Carried through GitHub and back: who asked (origin, return page, nonce), what for, and which repo. */
type State = { o: string; r: string; n: string; k: Kind; p?: string };

// Creating a site makes a repo and adds the workflow file to it.
const CREATE_SCOPES = 'public_repo workflow';
const REPO_NAME = /^[\w.-]+\/[\w.-]+$/;

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    try {
      if (url.pathname === '/' && req.method === 'GET') return page(startPage());
      if (url.pathname === '/login' && req.method === 'GET') return login(url, env);
      if (url.pathname === '/callback' && req.method === 'GET') return await callback(url, env);
      if (url.pathname === '/api/create' && req.method === 'POST') return await create(req, url, env);
      return new Response('Not found', { status: 404 });
    } catch (err) {
      const status = err instanceof GitHubError ? err.status : 500;
      const message = err instanceof Error ? err.message : String(err);
      if (url.pathname.startsWith('/api/')) return json({ error: message }, status >= 400 && status < 600 ? status : 500);
      return new Response(message, { status: 500 });
    }
  },
};

// ---------------------------------------------------------------------------
// Sign in with GitHub
// ---------------------------------------------------------------------------

const encodeState = (s: State) => btoa(JSON.stringify(s)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function decodeState(raw: string): State | null {
  try {
    const s = JSON.parse(atob(raw.replace(/-/g, '+').replace(/_/g, '/'))) as State;
    return validState(s) ? s : null;
  } catch {
    return null;
  }
}

function validState(s: State): boolean {
  try {
    const o = new URL(s.o);
    return (
      o.origin === s.o && /^https?:$/.test(o.protocol) && new URL(s.r).origin === s.o && /^[\w-]{8,64}$/.test(s.n) &&
      ['site', 'create', 'install'].includes(s.k) && (s.k !== 'site' || REPO_NAME.test(s.p ?? ''))
    );
  } catch {
    return false;
  }
}

function authorizeUrl(state: State, self: string, env: Env): string {
  const gh = new URL('https://github.com/login/oauth/authorize');
  gh.searchParams.set('client_id', state.k === 'create' ? env.OAUTH_CLIENT_ID : env.APP_CLIENT_ID);
  gh.searchParams.set('redirect_uri', `${self}/callback`);
  if (state.k === 'create') gh.searchParams.set('scope', CREATE_SCOPES); // GitHub Apps use their own permissions instead
  gh.searchParams.set('state', encodeState(state));
  gh.searchParams.set('allow_signup', 'true');
  return gh.href;
}

/** Where a curator installs the app on one repo (preselected). GitHub then returns to /callback. */
function installUrl(state: State, ownerId: number, repoId: number, env: Env): string {
  const u = new URL(`https://github.com/apps/${env.APP_SLUG}/installations/new/permissions`);
  u.searchParams.set('target_id', String(ownerId));
  u.searchParams.append('repository_ids[]', String(repoId));
  u.searchParams.set('state', encodeState(state));
  return u.href;
}

/** Starts a sign-in: sends the popup to GitHub, remembering (in `state`) which page to answer. */
function login(url: URL, env: Env): Response {
  const q = url.searchParams;
  const kind = q.get('kind') === 'create' ? 'create' : 'site';
  const state: State = { o: q.get('origin') ?? '', r: q.get('return') ?? '', n: q.get('nonce') ?? '', k: kind, p: q.get('repo') ?? undefined };
  if (!validState(state)) return new Response('Bad sign-in request', { status: 400 });
  return Response.redirect(authorizeUrl(state, url.origin, env), 302);
}

/** GitHub sends the popup back here, after signing in or after installing the app. */
async function callback(url: URL, env: Env): Promise<Response> {
  const q = url.searchParams;
  const state = decodeState(q.get('state') ?? '');
  if (!state) {
    // Installing the app from GitHub's own pages arrives here without our state.
    return q.get('installation_id') ? message('Done. Close this window and click Sign in with GitHub again.', 'setTimeout(() => window.close(), 2500);') : new Response('Bad sign-in response', { status: 400 });
  }
  const answer = (result: Result) => relay(state, result);

  const error = q.get('error');
  if (error) return answer({ error: error === 'access_denied' ? 'Sign-in was cancelled.' : q.get('error_description') || error });

  const isApp = state.k !== 'create';
  const res = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_id: isApp ? env.APP_CLIENT_ID : env.OAUTH_CLIENT_ID,
      client_secret: isApp ? env.APP_CLIENT_SECRET : env.OAUTH_CLIENT_SECRET,
      code: q.get('code'),
      redirect_uri: `${url.origin}/callback`,
    }),
  });
  const tok = (await res.json().catch(() => ({}))) as { access_token?: string; error_description?: string };

  // The start page only needs to know the app is installed on the new site. The token that came
  // with it isn't needed there; the curator signs in on the site itself.
  if (state.k === 'install') return answer({ installed: true });
  if (!tok.access_token) return answer({ error: tok.error_description || 'GitHub didn\'t sign you in. Try again.' });
  const token = tok.access_token;

  const user = await github<{ login: string }>(token, '/user');
  // Only give the token to this service's own page or to the signed-in person's own site, so
  // another site can't use these apps to collect people's tokens.
  if (!allowedOrigin(state.o, user.login, url.origin, env)) {
    return answer({ error: `You're signed in as ${user.login}, and this sign-in only works on ${user.login}'s own site (https://${user.login.toLowerCase()}.github.io).` });
  }
  if (state.k === 'create') return answer({ token, login: user.login });

  // A site: the app must be installed on the site's repo. If it isn't yet, install it there (on
  // that repo only, preselected), and GitHub comes back here signed in.
  const repo = state.p!;
  if (!(await appCanReach(token, repo))) {
    if (q.get('installation_id')) return answer({ error: `Install it on ${repo} to post from your site.` });
    const r = await maybe(github<{ id: number; owner: { id: number } }>(token, `/repos/${repo}`));
    if (!r) return answer({ error: `Couldn't find ${repo} on GitHub.` });
    return Response.redirect(installUrl(state, r.owner.id, r.id, env), 302);
  }
  return answer({ token, login: user.login });
}

/** Whether the app is installed on `repo` for this user. */
async function appCanReach(token: string, repo: string): Promise<boolean> {
  const owner = repo.split('/')[0].toLowerCase();
  const { installations } = await github<{ installations: { id: number; account: { login: string } }[] }>(token, '/user/installations?per_page=100');
  for (const inst of installations.filter((i) => i.account.login.toLowerCase() === owner)) {
    const { repositories } = await github<{ repositories: { full_name: string }[] }>(token, `/user/installations/${inst.id}/repositories?per_page=100`);
    if (repositories.some((r) => r.full_name.toLowerCase() === repo.toLowerCase())) return true;
  }
  return false;
}

function allowedOrigin(origin: string, login: string, self: string, env: Env): boolean {
  if (origin === self) return true;
  if ((env.ALLOWED_ORIGINS ?? '').split(/[\s,]+/).includes(origin)) return true;
  return origin === `https://${login.toLowerCase()}.github.io`;
}

type Result = { token?: string; login?: string; error?: string; installed?: boolean };

/**
 * The page the popup ends on: it posts the result to the page that opened it. If the browser cut
 * the popup off from its opener, it goes to that page instead with the result in the address
 * fragment (never sent to a server), and the page's script picks it up from there.
 *
 * After `create` the popup stays open: the start page sends it on to install the app.
 */
function relay(state: State, result: Result): Response {
  const data = { type: 'fp-auth', nonce: state.n, ...result };
  const back = `${state.r}#fp-auth=${encodeURIComponent(JSON.stringify({ nonce: state.n, ...result }))}`;
  const keepOpen = state.k === 'create' && !result.error;
  const js = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c');
  const text = result.error ? 'Couldn’t sign in.' : keepOpen ? 'Setting up your site…' : 'Signed in. You can close this window.';
  return message(text, `
const data = ${js(data)};
if (window.opener) { window.opener.postMessage(data, ${js(state.o)}); ${keepOpen ? '' : 'window.close();'} }
else location.replace(${js(back)});`);
}

function message(text: string, script = ''): Response {
  return page(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>frontpage</title>
<style>body{font:16px/1.5 system-ui,sans-serif;margin:0;display:grid;place-items:center;min-height:100vh;background:#fff;color:#222}@media(prefers-color-scheme:dark){body{background:#111;color:#eee}}</style>
</head><body><p>${text}</p>${script ? `<script>${script}</script>` : ''}</body></html>`);
}

// ---------------------------------------------------------------------------
// Create a site
// ---------------------------------------------------------------------------

type Repo = { id: number; full_name: string; default_branch: string; owner: { id: number } };

async function create(req: Request, url: URL, env: Env): Promise<Response> {
  // Only the start page on this service may call this.
  if (req.headers.get('Origin') !== url.origin) return json({ error: 'Not allowed' }, 403);
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!token) return json({ error: 'Sign in first.' }, 401);
  try {
    return await createSite(token, req, url, env);
  } finally {
    // This token can write to all the person's public repos. It has done its job: revoke it.
    await revoke(token, env);
  }
}

async function createSite(token: string, req: Request, url: URL, env: Env): Promise<Response> {
  const body = (await req.json().catch(() => ({}))) as { title?: unknown; tagline?: unknown; starters?: unknown; nonce?: unknown };
  const title = String(body.title ?? '').trim().slice(0, 100) || 'THE FRONT PAGE';
  const tagline = String(body.tagline ?? '').trim().slice(0, 200);
  // The next step installs the app on the new repo, answering the start page with this nonce.
  const install = (r: Repo) =>
    installUrl({ o: url.origin, r: `${url.origin}/`, n: String(body.nonce ?? ''), k: 'install' }, r.owner.id, r.id, env);

  const user = await github<{ login: string; name?: string | null }>(token, '/user');
  const host = `${user.login.toLowerCase()}.github.io`;
  const siteUrl = (name: string) => (name.toLowerCase() === host ? `https://${host}/` : `https://${host}/${name}/`);

  // Their main site address if it's free, else /frontpage. Coming back after a failed or
  // repeated attempt finds the site that's already there.
  let name = '';
  for (const candidate of [`${user.login}.github.io`, 'frontpage']) {
    const existing = await maybe(github<Repo>(token, `/repos/${user.login}/${candidate}`));
    if (!existing) {
      name = candidate;
      break;
    }
    if (await maybe(github(token, `/repos/${existing.full_name}/contents/${PROJECT_FILE}`))) {
      return json({ repo: existing.full_name, url: siteUrl(candidate), install: install(existing), existing: true });
    }
  }
  if (!name) {
    return json({ error: `You already have repos named ${user.login}.github.io and frontpage. Rename or delete the frontpage repo on GitHub and try again.` }, 409);
  }

  const url_ = siteUrl(name);
  const repo = await github<Repo>(token, '/user/repos', {
    method: 'POST',
    body: { name, description: `${title}: my front page`, homepage: url_, auto_init: true, has_issues: false, has_wiki: false, has_projects: false },
  });
  const full = repo.full_name;
  const branch = repo.default_branch || 'main';

  // Pages first, so the build that the commit below starts can publish.
  await retry(async () => {
    try {
      await github(token, `/repos/${full}/pages`, { method: 'POST', body: { build_type: 'workflow' } });
    } catch (err) {
      if (!(err instanceof GitHubError && err.status === 409)) throw err; // 409: already on
    }
  });

  const data = newProject({ title, tagline, author: user.name ?? '', url: url_ });
  if (body.starters) data.follows = STARTER_SOURCES.map((s) => ({ ...s }));
  const files: Record<string, string> = {
    [PROJECT_FILE]: serializeProject(data),
    '.github/workflows/build.yml': WORKFLOW,
    '.gitignore': '_site/\n.frontpage/\nnode_modules/\n',
    '.gitattributes': '* text=auto eol=lf\n',
    'README.md': `# ${title}\n\nMy front page, at ${url_}\n\nMade with [frontpage](${APP_URL}).\n`,
  };

  // All files in one commit, so the site builds once.
  const ref = await retry(() => github<{ object: { sha: string } }>(token, `/repos/${full}/git/ref/heads/${branch}`));
  const parent = await github<{ tree: { sha: string } }>(token, `/repos/${full}/git/commits/${ref.object.sha}`);
  const tree = await github<{ sha: string }>(token, `/repos/${full}/git/trees`, {
    method: 'POST',
    body: { base_tree: parent.tree.sha, tree: Object.entries(files).map(([path, content]) => ({ path, mode: '100644', type: 'blob', content })) },
  });
  const commit = await github<{ sha: string }>(token, `/repos/${full}/git/commits`, {
    method: 'POST',
    body: { message: 'Create my front page', tree: tree.sha, parents: [ref.object.sha] },
  });
  await github(token, `/repos/${full}/git/refs/heads/${branch}`, { method: 'PATCH', body: { sha: commit.sha } });

  return json({ repo: full, url: url_, install: install(repo) });
}

async function revoke(token: string, env: Env): Promise<void> {
  try {
    await fetch(`https://api.github.com/applications/${env.OAUTH_CLIENT_ID}/token`, {
      method: 'DELETE',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Basic ${btoa(`${env.OAUTH_CLIENT_ID}:${env.OAUTH_CLIENT_SECRET}`)}`,
        'Content-Type': 'application/json',
        'User-Agent': 'frontpage-sign-in',
      },
      body: JSON.stringify({ access_token: token }),
    });
  } catch {
    /* best effort */
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

class GitHubError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function github<T = unknown>(token: string, path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`https://api.github.com${path}`, {
    method: init.method ?? 'GET',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'User-Agent': 'frontpage-sign-in',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  if (!res.ok) {
    const j = (await res.json().catch(() => ({}))) as { message?: string };
    const message = res.status === 401 ? 'Your GitHub sign-in expired. Sign in again.' : `GitHub: ${j.message ?? res.statusText}`;
    throw new GitHubError(message, res.status);
  }
  return (res.status === 204 ? undefined : await res.json()) as T;
}

/** The value, or null if GitHub says it doesn't exist. */
async function maybe<T>(p: Promise<T>): Promise<T | null> {
  try {
    return await p;
  } catch (err) {
    if (err instanceof GitHubError && err.status === 404) return null;
    throw err;
  }
}

/** A brand-new repo takes a few seconds to be ready everywhere; retry what isn't ready yet. */
async function retry<T>(fn: () => Promise<T>, tries = 6): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (err) {
      if (i >= tries || !(err instanceof GitHubError) || ![404, 409, 422].includes(err.status)) throw err;
      await new Promise((r) => setTimeout(r, 1000 * i));
    }
  }
}

function page(html: string): Response {
  return new Response(html, {
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY' },
  });
}

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}
