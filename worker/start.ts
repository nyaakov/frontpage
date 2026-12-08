// The start page: make a new front page in one go. Signing in happens in a popup; the page then
// asks this service to create the site and follows the first build until the site is live.

export function startPage(): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Start a front page</title>
<meta name="description" content="Your own front page of links with your take on each. Free, hosted on GitHub Pages.">
<style>
:root { --bg: #f6f7f9; --surface: #fff; --text: #16181c; --muted: #5d6470; --line: #dde1e6; --accent: #1d6fd8; --error: #c0392b; --ok: #1f8a4c; }
@media (prefers-color-scheme: dark) { :root { --bg: #0f1114; --surface: #181b20; --text: #e8eaed; --muted: #9aa1ab; --line: #2b3038; --accent: #5b9dff; --error: #ff7b6b; --ok: #4cc98a; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--text); font: 16px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
main { max-width: 480px; margin: 0 auto; padding: 56px 16px 64px; }
h1 { font-size: 32px; line-height: 1.15; margin: 0 0 8px; letter-spacing: -0.5px; }
.lede { color: var(--muted); margin: 0 0 28px; }
.panel { background: var(--surface); border: 1px solid var(--line); border-radius: 16px; padding: 24px; }
label { display: block; font-weight: 600; font-size: 14px; margin: 0 0 16px; }
label span { font-weight: 400; color: var(--muted); }
input[type=text] { display: block; width: 100%; margin-top: 6px; padding: 10px 12px; font: inherit; color: var(--text); background: var(--bg); border: 1px solid var(--line); border-radius: 10px; }
input[type=text]:focus { outline: 2px solid var(--accent); outline-offset: -1px; border-color: transparent; }
.check { display: flex; gap: 10px; align-items: flex-start; font-weight: 400; }
.check input { margin-top: 4px; }
button, .button { display: flex; width: 100%; align-items: center; justify-content: center; gap: 10px; padding: 12px 16px; font: inherit; font-weight: 600; border: 0; border-radius: 10px; background: var(--text); color: var(--bg); cursor: pointer; text-decoration: none; }
button:disabled { opacity: 0.6; cursor: default; }
.button.accent { background: var(--accent); color: #fff; }
.fine { font-size: 13px; color: var(--muted); margin: 14px 0 0; }
.error { color: var(--error); font-size: 14px; margin: 0 0 12px; }
.error:empty { display: none; }
ol.steps { list-style: none; margin: 0 0 20px; padding: 0; }
.steps li { display: flex; gap: 12px; align-items: center; padding: 8px 0; color: var(--muted); }
.steps li::before { content: ""; flex: none; width: 18px; height: 18px; border-radius: 50%; border: 2px solid var(--line); }
.steps li.doing { color: var(--text); }
.steps li.doing::before { border-color: var(--accent); border-right-color: transparent; animation: spin 0.8s linear infinite; }
.steps li.done { color: var(--text); }
.steps li.done::before { border-color: var(--ok); background: var(--ok); box-shadow: inset 0 0 0 3px var(--surface); }
.steps li.failed::before { border-color: var(--error); background: var(--error); }
@keyframes spin { to { transform: rotate(360deg); } }
.result h2 { margin: 0 0 6px; font-size: 22px; }
.result p { margin: 0 0 16px; }
.result a.addr { color: var(--accent); overflow-wrap: anywhere; }
.next { margin: 20px 0 0; padding: 0 0 0 20px; color: var(--muted); font-size: 14px; }
.next li { margin: 6px 0; }
[hidden] { display: none !important; }
</style>
</head>
<body>
<main>
  <h1>Start your front page</h1>
  <p class="lede">A page of links you pick, each with your take on it, fed by the sites you follow. Free, and it's yours: it lives in your own GitHub account.</p>

  <form class="panel" id="form">
    <label>Name of your front page
      <input type="text" id="title" placeholder="THE FRONT PAGE" maxlength="100" autocomplete="off">
    </label>
    <label>Tagline <span>(optional)</span>
      <input type="text" id="tagline" placeholder="What I'm reading" maxlength="200" autocomplete="off">
    </label>
    <label class="check"><input type="checkbox" id="starters" checked> <span>Start with a few news sources (Hacker News, BBC, NPR, the Guardian, the Verge). You can change them later.</span></label>
    <p class="error" id="error"></p>
    <button type="submit" id="go">
      <svg width="20" height="20" viewBox="0 0 16 16" aria-hidden="true" fill="currentColor"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0016 8c0-4.42-3.58-8-8-8z"/></svg>
      Continue with GitHub
    </button>
    <p class="fine">A small GitHub window opens. New to GitHub? Make a free account right there. You'll approve two things: creating your site, then letting it post to that one repo. Nothing else in your account is touched.</p>
  </form>

  <section class="panel" id="progress" hidden>
    <ol class="steps">
      <li data-step="signin">Signing in with GitHub</li>
      <li data-step="create">Setting up your site</li>
      <li data-step="connect">Letting your site post to its repo</li>
      <li data-step="build">Publishing it (usually a minute or two)</li>
    </ol>
    <p class="error" id="error2"></p>
    <div class="result" id="result" hidden></div>
  </section>
</main>
<script>
const $ = (id) => document.getElementById(id);
const KEY = 'fp.start';

// The popup normally reports back by message. If the browser cut it off from this page, it
// lands here instead with the result in the address: pass it on through storage and close.
if (location.hash.startsWith('#fp-auth=')) {
  try { localStorage.setItem(KEY + '.result', decodeURIComponent(location.hash.slice(9))); } catch {}
  history.replaceState(null, '', location.pathname);
  if (window.name === 'fp-signin') window.close();
}

function openPopup(href) {
  const w = 520, h = 720;
  return window.open(href, 'fp-signin', 'popup,width=' + w + ',height=' + h + ',left=' + Math.round(screenX + (outerWidth - w) / 2) + ',top=' + Math.round(screenY + (outerHeight - h) / 2));
}

/** Waits for the popup to report the result for nonce. Resolves null if it's closed first. */
function resultFrom(popup, nonce) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (r) => {
      if (settled) return;
      settled = true;
      removeEventListener('message', onMessage);
      removeEventListener('storage', onStorage);
      clearInterval(timer);
      resolve(r);
    };
    const onMessage = (e) => {
      if (e.origin === location.origin && e.data && e.data.type === 'fp-auth' && e.data.nonce === nonce) finish(e.data);
    };
    const onStorage = (e) => {
      if (e.key !== KEY + '.result' || !e.newValue) return;
      try { const r = JSON.parse(e.newValue); if (r.nonce === nonce) finish(r); } catch {}
    };
    addEventListener('message', onMessage);
    addEventListener('storage', onStorage);
    // Give a redirected popup a moment to report through storage before treating it as closed.
    const timer = setInterval(() => { if (popup.closed) setTimeout(() => finish(null), 1500); }, 500);
  });
}

/** Step 1: sign in, with permission to make the site's repo. The popup stays open for step 3. */
async function signIn() {
  const nonce = crypto.randomUUID();
  try { localStorage.removeItem(KEY + '.result'); } catch {}
  const u = new URL('/login', location.origin);
  u.searchParams.set('origin', location.origin);
  u.searchParams.set('return', location.origin + '/');
  u.searchParams.set('nonce', nonce);
  u.searchParams.set('kind', 'create');
  const popup = openPopup(u.href);
  if (!popup) throw new Error('Your browser blocked the GitHub window. Allow pop-ups for this page and try again.');
  const r = await resultFrom(popup, nonce);
  if (!r) throw new Error('The GitHub window was closed before you finished signing in.');
  if (r.error || !r.token) throw new Error(r.error || "GitHub didn't sign you in.");
  return { auth: r, popup };
}

/**
 * Step 3: install the frontpage app on the new repo only, so signing in on the site can reach
 * that repo and nothing else. Reuses the open popup; if the browser closed it, asks for a click.
 */
async function connect(popup, installUrl, nonce) {
  if (!popup || popup.closed) {
    popup = await new Promise((resolve) => {
      showResult('<p>One more step: let your site post to its own repo.</p><button type="button" id="connect">Connect your site</button>');
      $('connect').addEventListener('click', () => { $('result').hidden = true; resolve(openPopup(installUrl)); });
    });
    if (!popup) return { error: 'Your browser blocked the GitHub window. Allow pop-ups for this page and try again.' };
  } else {
    popup.location.href = installUrl;
  }
  return (await resultFrom(popup, nonce)) || { error: 'The GitHub window was closed before the app was installed.' };
}

function step(name, state) {
  for (const li of document.querySelectorAll('.steps li')) {
    if (li.dataset.step === name) li.className = state;
  }
}

/** Step 4: waits for the site's first build and deploy (GitHub Actions) to finish. Public data, no sign-in needed. */
async function waitForBuild(repo) {
  const started = Date.now();
  while (Date.now() - started < 8 * 60 * 1000) {
    await new Promise((r) => setTimeout(r, 8000));
    try {
      const res = await fetch('https://api.github.com/repos/' + repo + '/actions/runs?per_page=1', { cache: 'no-store' });
      const run = res.ok && (await res.json()).workflow_runs[0];
      if (run && run.status === 'completed') return run.conclusion === 'success' ? 'ok' : run.html_url;
    } catch {}
  }
  return 'slow';
}

function showResult(html) {
  const el = $('result');
  el.innerHTML = html;
  el.hidden = false;
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

$('form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('error').textContent = '';
  $('go').disabled = true;
  let auth, popup;
  try {
    ({ auth, popup } = await signIn()); // opened straight from the click, so pop-up blockers allow it
  } catch (err) {
    $('error').textContent = err.message;
    $('go').disabled = false;
    return;
  }
  $('form').hidden = true;
  $('progress').hidden = false;
  step('signin', 'done');
  step('create', 'doing');
  let current = 'create';
  try {
    const installNonce = crypto.randomUUID();
    const res = await fetch('/api/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + auth.token },
      body: JSON.stringify({ title: $('title').value, tagline: $('tagline').value, starters: $('starters').checked, nonce: installNonce }),
    });
    const site = await res.json();
    if (!res.ok) throw new Error(site.error || 'Something went wrong.');
    step('create', 'done');

    current = 'connect';
    step('connect', 'doing');
    const installed = await connect(popup, site.install, installNonce);
    if (installed.error) throw new Error(installed.error + ' You can also do it later: click Curator sign-in on your site.');
    step('connect', 'done');

    const link = '<a class="addr" href="' + esc(site.url) + '">' + esc(site.url) + '</a>';
    const next = '<ol class="next"><li>To post, click <b>Curator sign-in</b> at the top of your site, then <b>Sign in with GitHub</b>.</li>' +
      '<li>Install it on your phone (browser menu → Add to Home screen) to post from any app\\'s Share menu.</li>' +
      '<li>Your site\\'s files live at <a href="https://github.com/' + esc(site.repo) + '">github.com/' + esc(site.repo) + '</a>.</li></ol>';
    if (site.existing) {
      step('build', 'done');
      showResult('<h2>You already have a front page</h2><p>' + link + '</p><a class="button accent" href="' + esc(site.url) + '">Open it</a>' + next);
      return;
    }
    current = 'build';
    step('build', 'doing');
    const built = await waitForBuild(site.repo);
    if (built === 'ok') {
      step('build', 'done');
      showResult('<h2>Your front page is live</h2><p>' + link + '</p><a class="button accent" href="' + esc(site.url) + '">Open your front page</a>' + next);
    } else if (built === 'slow') {
      step('build', 'done');
      showResult('<h2>Almost there</h2><p>GitHub is taking a while to publish it. It will appear at ' + link + ' within a few minutes.</p><a class="button accent" href="' + esc(site.url) + '">Try it now</a>' + next);
    } else {
      step('build', 'failed');
      showResult('<h2>The first build failed</h2><p>Your site was created, but GitHub couldn\\'t publish it. <a href="' + esc(built) + '">See what went wrong</a>, or run the build again from there.</p>');
    }
  } catch (err) {
    step(current, 'failed');
    $('error2').textContent = err.message;
    if (current === 'create') showResult('<button type="button" onclick="location.reload()">Start over</button>');
  }
});
</script>
</body>
</html>`;
}
