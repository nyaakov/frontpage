#!/usr/bin/env node
import path from 'node:path';
import { APP_NAME, OpError } from '../core/index.js';
import * as cmd from './commands.js';
import { c, parseArgs, str } from './ui.js';
const HELP = `${c.bold(APP_NAME)}: a self-hosted front page of links with your take, built from RSS

${c.bold('Set up')}
  init [dir]                      Create a new site (asks for a title)
      --starters                    Also follow a few general news sources
  config [key] [value]            Show or change settings (title, tagline, author, ...)

${c.bold('Sources')}
  follow <url|file.opml>...       Follow a website, feed or curator (feeds are found automatically)
      --name <name>                 Display name instead of the feed's own title
      --force                       Add even if no feed can be found right now
  unfollow <#|url>...             Stop following
  rename <#|url> <name>           Change a source's display name ("" to reset)
  follows                         List your sources

${c.bold('Curating')}
  inbox                           Fetch your sources and list the latest stories
      --source <text>  --search <text>  --limit <n>  --cached
  pick <#|url>                    Post a page to your front page, with your take above it
      --comment <text>  --title <text>  --image <url>  --yes (skip questions)
  picks                           Show your posts, newest first, with each one's id
  edit <id|url>                   Change a post (asks, or use --comment, --title,
                                    --description, --image; "" clears a field)
  archive <id|url>...             Move posts to the archive: off the front page and RSS,
                                    still on the site
  unarchive <id|url>...           Put archived posts back on the front page
  unpick <id|url>... | --all      Delete posts

${c.bold('Publishing')}
  build                           Fetch sources and build the static site into _site/
      --out <dir>  --base-url <url>
  preview                         Build, then serve the site at http://localhost:4000
      --port <n>
  publish                         Commit ${c.dim('frontpage.json')} and push, so GitHub rebuilds the site
      -m, --message <text>

Global: --dir <path> (site folder, default: current folder)`;
const BOOLEANS = new Set(['force', 'yes', 'cached', 'all', 'help', 'empty', 'starters']);
const ALIASES = { m: 'message', y: 'yes', h: 'help', n: 'limit' };
async function main() {
    const [command, ...rest] = process.argv.slice(2);
    const args = parseArgs(rest, BOOLEANS, ALIASES);
    const dir = path.resolve(str(args.flags.dir) ?? '.');
    if (!command || command === 'help' || command === '--help' || command === '-h' || args.flags.help) {
        console.log(HELP);
        return;
    }
    const commands = {
        init: cmd.init,
        config: cmd.config,
        follow: cmd.follow,
        import: cmd.follow,
        unfollow: cmd.unfollow,
        rename: cmd.rename,
        follows: cmd.follows,
        inbox: cmd.inbox,
        pick: cmd.pick,
        picks: cmd.picks,
        edit: cmd.edit,
        archive: cmd.archive,
        unarchive: cmd.unarchive,
        unpick: cmd.unpick,
        build: cmd.build,
        preview: cmd.preview,
        publish: cmd.publish,
    };
    const run = commands[command];
    if (!run) {
        console.error(`Unknown command "${command}". Run "${APP_NAME} help" for a list.`);
        process.exitCode = 1;
        return;
    }
    await run(dir, args);
}
main().catch((err) => {
    // User mistakes get a clean one-line message; anything else is a bug worth a stack trace.
    if (err instanceof OpError || (err instanceof Error && !process.env.DEBUG))
        console.error(c.red(`error: ${err.message}`));
    else
        console.error(err);
    process.exitCode = 1;
});
