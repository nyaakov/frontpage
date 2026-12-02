# frontpage

A self-hosted front page in the style of the Drudge Report, built from RSS.

You follow sources from anywhere on the web: news sites, blogs, newsletters, YouTube channels, and other curators. You pick the stories that matter, write your own headlines, and add your take. The result is a static site that you host for free on GitHub Pages (or anywhere else).

There is no server, database or account. You never edit a config file by hand: everything is done from the command line, and later from the browser extension.

## Quick start

```sh
npm install -g github:nyaakov/frontpage         # installs the `frontpage` command
frontpage init my-frontpage
cd my-frontpage

frontpage follow theverge.com                    # any website; its feed is found automatically
frontpage inbox                                  # the latest stories from all your sources
frontpage pick 3                                 # asks for your headline, comment and placement
frontpage preview                                # http://localhost:4000
```

To put your front page online:
1. Create an empty repo on GitHub.
2. Run `git init`, then `git remote add origin <repo url>`.
3. Run `frontpage publish`.
4. In the repo, open **Settings → Pages** and set **Source** to **GitHub Actions**.

After that, run `frontpage publish` whenever you change your picks. The site rebuilds in about a minute, and the inbox refreshes every 30 minutes.

## Commands

| | |
|---|---|
| `init [dir]` | Create a site. It asks for a title and offers starter news sources. |
| `config [key] [value]` | Show or change settings: `title`, `tagline`, `author`, `refreshMinutes`, `inbox.*` |
| `follow <url\|file.opml>...` | Follow a website, feed or curator. `--name` sets a display name. `--force` adds a source even if no feed can be found right now. |
| `unfollow <#\|url>...` | Stop following |
| `rename <#\|url> <name>` | Change a source's display name |
| `follows` | List your sources, with ✓ or ✗ from the last fetch |
| `inbox` | Fetch your sources and list the newest stories, numbered. Filters: `--source`, `--search`, `--limit`, `--cached` |
| `pick <#\|url>` | Put a story on the front page. Flags: `--headline`, `--comment`, `--slot top\|lead\|left\|middle\|right\|auto`, `--red`, `--image`, `--position`. Without flags it asks. |
| `picks` | Show the front page by slot, with each pick's id (like `kx7`). Ids never change. |
| `edit <id\|url>` | Change a pick, by asking or with the same flags as `pick`. `""` clears a field and `--no-red` removes red. |
| `move <id\|url> [slot]` | Move a pick to another slot. `--position first\|last\|n` sets its place in the slot. |
| `unpick <id\|url>... \| --all` | Take stories off the front page |
| `build` | Build the static site into `_site/` |
| `preview` | Build and serve the site locally |
| `publish` | Commit and push your site files so GitHub rebuilds the site |

## What gets published

| File | What it is |
|---|---|
| `index.html` | **Your front page**: top headlines, a lead story and three columns, each pick with an optional comment |
| `inbox.html` | **The firehose**: everything from your sources, newest first |
| `feed.xml` | Your picks as RSS. Anyone can follow your front page in any RSS reader. |
| `follows.opml` | Your sources, so others can discover what you read |
| `inbox.json`, `picks.json` | Data for the browser extension |

**Following another curator.** Run `frontpage follow` with their site's address. Their picks appear in your inbox with their comments attached.

## How it's stored

Everything lives in a single file, `frontpage.json`, which holds the settings, sources and picks. The CLI writes it, and the browser extension will write it through the GitHub API. Both use the same editing code in `src/core/ops.ts`, so the CLI and the extension can't disagree about the rules.

The `.frontpage/` folder caches the last inbox, so `pick <number>` works without refetching. It isn't published.

## Things to know

- **Your site is public.** That includes your front page, your inbox and your source list. GitHub Pages on a free plan requires a public repo.
- **Scheduled builds are approximate.** GitHub often runs them late. In public repos, GitHub also **disables scheduled workflows after 60 days with no commits**. Publishing your picks counts as activity.
- **Some sites block GitHub's servers.** `frontpage follows` and the inbox page show which sources fail. The planned browser extension fetches from your own browser, which avoids this.

## The `fp` RSS extension

Each item in `feed.xml` is a normal RSS item. `<link>` points to the original story and `<description>` holds the comment. Curator data is also included in a namespace:

```xml
<rss version="2.0" xmlns:fp="https://frontpage-rss.github.io/ns/1.0">
  <item>
    <title>Curator's headline</title>
    <link>https://original.example/story</link>
    <description>Curator's comment</description>
    <source url="https://original.example/feed.xml">Original Site</source>
    <fp:headline>Curator's headline</fp:headline>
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

## Roadmap

1. ~~Core library, builder and template~~
2. ~~A CLI for every edit~~
3. **Browser extension**: a live inbox fetched from your browser, picking and editing with the same operations, and publishing through the GitHub API

## License

MIT
