# frontpage

A self-hosted front page of links with your take on each, built from RSS.

You follow sources from anywhere on the web: news sites, blogs, newsletters, YouTube channels, and other curators. You pick the stories that matter and post them with your take above a preview of the page, like a quote post. The result is a static site that you host for free on GitHub Pages (or anywhere else).

There is no server, database or account. You never edit a config file by hand: everything is done from the command line, and later from the browser extension.

## Quick start

**Without the command line:** open the start page of the sign-in service (see [Running the sign-in service](#running-the-sign-in-service)), name your front page and click **Continue with GitHub**. A small GitHub window opens; new users make a free GitHub account right there. Your site is created in your account, published, and live in a minute or two.

**With the command line:**

```sh
npm install -g github:nyaakov/frontpage         # installs the `frontpage` command
frontpage init my-frontpage
cd my-frontpage

frontpage follow theverge.com                    # any website; its feed is found automatically
frontpage inbox                                  # the latest stories from all your sources
frontpage pick 3                                 # asks for your take, then posts it
frontpage preview                                # http://localhost:4000
```

To put your front page online:
1. Create an empty repo on GitHub.
2. Run `git init`, then `git remote add origin <repo url>`.
3. Run `frontpage publish`.
4. In the repo, open **Settings → Pages** and set **Source** to **GitHub Actions**.

After that, run `frontpage publish` whenever you change your picks. The site rebuilds in about a minute, and the inbox refreshes every 30 minutes.

## Posting from your site

You don't need the command line to post. On any page of your site, click **Curator sign-in** at the top right, then **Sign in with GitHub**. A small GitHub window opens. The first time, it asks you to install the frontpage app on your site's repo (already selected); after that it opens and closes on its own. The sign-in can only reach that one repo, and only the account that owns the site can post.

If the sign-in service isn't set up, the same button asks for a token instead (also available under **Use a token instead**):

- **Site repo**: your site's repo as `owner/name` (filled in automatically on GitHub Pages).
- **Token**: [create a fine-grained token](https://github.com/settings/personal-access-tokens/new) with **Repository access → Only select repositories →** your site's repo, and **Permissions → Contents → Read and write**.

Once signed in:

- **Inbox:** each story gets a **Quote** button: add your take and post. Stories new since your last visit are marked.
- **Front page and archive:** each post gets **Edit**, **Archive** (or **Unarchive**) and **Delete**.
- **Sources:** follow any website, blog, YouTube channel or feed by pasting its address (the feed is found for you), and **Rename** or **Unfollow** each source. New sources' stories reach the inbox with the next site build, a minute or two later.
- **Post** (in the menu at the top, `post.html`): post any link. That page also has:
  - a **bookmarklet** to drag to your bookmarks bar. On any page, click it to post that page, with its preview; any text you selected starts your take as a quote.
  - on **Android**, install the site (Chrome menu → *Add to Home screen*) and it appears in the **Share** menu of every app.
  - on **iPhone**, make a Shortcut that shows in the Share Sheet, accepts URLs and opens `https://<your site>/post.html?url=` followed by the Shortcut Input.

Every change commits `frontpage.json` to your repo and shows up right away: the front page and archive load your posts straight from the repo, so they don't wait for a rebuild. Visitors see changes within a few minutes (GitHub caches the file briefly). Post changes don't start a site build (their commits say `[skip ci]`); the RSS feed catches up at the next scheduled build, within about half an hour. Following, unfollowing and renaming do start a build, since the inbox and the feed's name need one. The token stays in that browser; visitors never see any of the controls.

Posts made this way are merged in the next time you run `frontpage publish`, so you can use both. Until then, `frontpage picks` won't list them.

## Running the sign-in service

GitHub only gives out sign-in tokens in exchange for a secret, which a static site can't keep. The `worker/` folder is a small [Cloudflare Worker](https://workers.cloudflare.com/) (free plan) that does that exchange and nothing else: it stores no tokens and no data. Its front page is the **Start your front page** page for new users. One service is enough for everyone using this copy of frontpage.

**What a sign-in can touch.** Signing in on a site goes through a GitHub App that each curator installs on **their site's repo only**, with one permission: Contents, read and write. Like a fine-grained token, it can't touch any other repo. Creating a new site is the one step that needs more (making a repo and adding the build workflow), so the start page uses a separate OAuth App for that one call and revokes the token as soon as the site exists.

1. Deploy it once to get its address: `cd worker`, then `npx wrangler deploy`. It prints a URL like `https://frontpage-signin.<you>.workers.dev`. Below, `<address>` means that URL.
2. **The GitHub App** (for signing in on sites). On GitHub, open **Settings → Developer settings → GitHub Apps → New GitHub App**:
   - **Homepage URL**: `<address>`. **Callback URL**: `<address>/callback`.
   - Check **Request user authorization (OAuth) during installation**. Uncheck **Expire user authorization tokens**, or curators get signed out every 8 hours.
   - **Webhook**: uncheck **Active**.
   - **Repository permissions → Contents: Read and write**. Nothing else.
   - **Where can this GitHub App be installed?** **Any account**.
   - Create it, then **Generate a new client secret**. Note the **Client ID**, and the app's slug: the last part of its public page's address, `github.com/apps/<slug>`.
3. **The OAuth App** (only for creating new sites). Open **Settings → Developer settings → OAuth Apps → New OAuth App**. Set **Homepage URL** to `<address>` and **Authorization callback URL** to `<address>/callback`. Generate a client secret and note the **Client ID**.
4. Put `APP_SLUG`, `APP_CLIENT_ID` and `OAUTH_CLIENT_ID` in `worker/wrangler.toml`. Run `npx wrangler secret put APP_CLIENT_SECRET` and `npx wrangler secret put OAUTH_CLIENT_SECRET`, pasting each secret. Then `npx wrangler deploy` again.
5. Set `AUTH_URL` in `src/core/model.ts` to `<address>`, run `npm run compile` and push. Every site picks it up on its next build. (To try it on one site only, set `FRONTPAGE_AUTH_URL` in that site's build instead.)

The first time a curator signs in on their site, GitHub asks them to install the app with their site's repo already selected; after that, signing in is one click. Sign-in only hands a token to the signed-in person's own site (`https://<their username>.github.io`) or to the start page, so other sites can't use the service to collect tokens. Add custom domains, or `http://localhost:4000` for `frontpage preview`, to `ALLOWED_ORIGINS` in `wrangler.toml`.

New sites go in `<username>.github.io` if that repo name is free, otherwise in a repo named `frontpage` (at `https://<username>.github.io/frontpage/`).

## Changing the site's name

Signed in on your site, click **Edit name** under the page header to change the name (shown at the top of every page and in the browser tab) and the tagline. It shows right away; the RSS feed and the installed app pick it up with the next site build. From the command line: `frontpage config title "New name"`.

## Commands

| | |
|---|---|
| `init [dir]` | Create a site. It asks for a title. `--starters` also follows a few general news sources. |
| `config [key] [value]` | Show or change settings: `title`, `tagline`, `author`, `refreshMinutes`, `inbox.*` |
| `follow <url\|file.opml>...` | Follow a website, feed or curator. `--name` sets a display name. `--force` adds a source even if no feed can be found right now. |
| `unfollow <#\|url>...` | Stop following |
| `rename <#\|url> <name>` | Change a source's display name |
| `follows` | List your sources, with ✓ or ✗ from the last fetch |
| `inbox` | Fetch your sources and list the newest stories, numbered. Filters: `--source`, `--search`, `--limit`, `--cached` |
| `pick <#\|url>` | Post a page to the front page, newest first. It asks for your take (optional); `--comment` sets it directly. The page's title, description and image are saved for the preview card; `--title` and `--image` override them. |
| `picks` | List your posts, newest first, with each one's id (like `kx7`). Ids never change. |
| `edit <id\|url>` | Change a post, by asking or with `--comment`, `--title`, `--description`, `--image`. `""` clears a field. |
| `archive <id\|url>...` | Move posts to the archive: they leave the front page and the RSS feed but stay on the site. `unarchive` brings them back. |
| `unpick <id\|url>... \| --all` | Delete posts |
| `build` | Build the static site into `_site/` |
| `preview` | Build and serve the site locally |
| `publish` | Commit and push your site files so GitHub rebuilds the site |

## Sharing

Every post has a **Share** link under it, for you and for visitors. On a phone it opens the share sheet with the post's take and a link straight to that post on your site; on a computer it copies the link.

## Search

The front page, the archive and the inbox each have a search box that filters as you type. The inbox can also be filtered by source: pick one from the menu, or click a source name on any story. The search is kept in the page address, so a filtered view can be bookmarked or shared.

## What gets published

| File | What it is |
|---|---|
| `index.html` | **Your front page**: your posts, newest first, each with your take above a preview card of the page. Archived posts are left out. |
| `archive.html` | **The archive**: posts you archived, grouped by month. They're still on your site but not in the RSS feed. |
| `inbox.html` | **The firehose**: everything from your sources, newest first |
| `feed.xml` | Your posts as RSS, minus archived ones. Anyone can follow your front page in any RSS reader. |
| `post.html` | **New post**: post any link once signed in; also where the bookmarklet, Android share menu and iOS Shortcuts open |
| `sources.html` | **Sources**: everything you follow, with story counts and which sources aren't loading |
| `own.html` | **Make your own**: what frontpage is, a link to this repo, and how to get a site (the start page, or self-hosting). Every page's footer links to it. |
| `follow.html` | **Follow**: the feed address with a copy button and one-click Feedly and Inoreader links |
| `follows.opml` | Your sources as OPML, for importing into a feed reader |
| `inbox.json`, `picks.json` | Data the site's posting controls read |
| `manifest.webmanifest`, `icon*` | Let the site be installed as an app (and, on Android, appear in the Share menu) |
| `app/` | The in-browser code: live updates, sharing, and posting once signed in |

**Following another curator.** Run `frontpage follow` with their site's address. Their picks appear in your inbox with their comments attached.

## How it's stored

Everything lives in a single file, `frontpage.json`, which holds the settings, sources and picks. The CLI writes it, and the browser extension will write it through the GitHub API. Both use the same editing code in `src/core/ops.ts`, so the CLI and the extension can't disagree about the rules.

The `.frontpage/` folder caches the last inbox, so `pick <number>` works without refetching. It isn't published.

## Things to know

- **Your site is public.** That includes your front page, your inbox and your source list. GitHub Pages on a free plan requires a public repo.
- **Scheduled builds are approximate.** GitHub often runs them late. In public repos, GitHub also **disables scheduled workflows after 60 days with no commits**. Publishing your picks counts as activity.
- **Some sites block GitHub's servers.** `frontpage follows` and the inbox page show which sources fail. The planned browser extension fetches from your own browser, which avoids this.

## The `fp` RSS extension

Each item in `feed.xml` is a normal RSS item. `<title>` is the page's own title, `<link>` points to the page and `<description>` holds the curator's take. Curator data is also included in a namespace:

```xml
<rss version="2.0" xmlns:fp="https://frontpage-rss.github.io/ns/1.0">
  <item>
    <title>The page's own title</title>
    <link>https://original.example/story</link>
    <description>Curator's comment</description>
    <source url="https://original.example/feed.xml">Original Site</source>
    <fp:comment>Curator's comment</fp:comment>
    <fp:originalTitle>The story's own title</fp:originalTitle>
  </item>
</rss>
```

## Development

```sh
npm install
npm run dev -- help     # run the CLI from source
npm run typecheck
npm run compile         # compile to dist/
```

`dist/` is committed so that `npm install -g github:...` works without a build step on the user's machine. The script is deliberately not named `build`: npm treats a git dependency with a `build`, `prepare` or install script as needing preparation, and that step breaks `npm install -g`. Run `npm run compile` and commit `dist/` along with any change to `src/`.

| Folder | Contents |
|---|---|
| `src/core/` | Feed parsing, discovery, the project format and all editing operations. Uses no Node APIs, so the extension will share it. |
| `src/builder/` | Fetches the sources and renders the static site |
| `src/node/` | Reads and writes the project on the local disk |
| `src/cli/` | The commands |
| `template/` | The GitHub Actions workflow and `.gitignore` that `init` adds |
| `worker/` | The sign-in service and the start page for new sites (a Cloudflare Worker) |

## Roadmap

1. ~~Core library, builder and template~~
2. ~~A CLI for every edit~~
3. **Browser extension**: a live inbox fetched from your browser, picking and editing with the same operations, and publishing through the GitHub API

## License

MIT
