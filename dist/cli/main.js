#!/usr/bin/env node
import path from 'node:path';
import { APP_NAME, OpError } from '../core/index.js';
import * as cmd from './commands.js';
import { c, parseArgs, str } from './ui.js';
const HELP = `${c.bold(APP_NAME)}: a self-hosted, Drudge-style front page built from RSS

${c.bold('Set up')}
  init [dir]                      Create a new site (asks for a title and starter sources)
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
  pick <#|url>                    Put a story on the front page (# is an inbox number)
      --headline <text>  --comment <text>  --slot <top|lead|left|middle|right|auto>
      --red  --image <url>  --position <first|last|n>  --yes (skip questions)
  picks                           Show the front page, with each pick's id
  edit <id|url>                   Change a pick (asks, or use the same flags as pick;
                                    "" clears a field; --no-red removes red)
  move <id|url> [slot]            Move a pick to another slot or position
      --position <first|last|n>
  unpick <id|url>... | --all      Take stories off the front page

${c.bold('Publishing')}
  build                           Fetch sources and build the static site into _site/
      --out <dir>  --base-url <url>
  preview                         Build, then serve the site at http://localhost:4000
      --port <n>
  publish                         Commit ${c.dim('frontpage.json')} and push, so GitHub rebuilds the site
      -m, --message <text>

Global: --dir <path> (site folder, default: current folder)`;
const BOOLEANS = new Set(['force', 'red', 'yes', 'cached', 'all', 'help', 'empty']);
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
        move: cmd.move,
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
