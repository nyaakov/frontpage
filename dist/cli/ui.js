// Terminal helpers: argument parsing, colors and prompts.
import { createInterface } from 'node:readline/promises';
/**
 * Parses `--key value`, `--key=value`, `--flag` and `--no-flag`. Flags listed in `booleans`
 * never consume the next argument. `-x` short flags map through `aliases`.
 */
export function parseArgs(argv, booleans, aliases = {}) {
    const positional = [];
    const flags = {};
    for (let i = 0; i < argv.length; i++) {
        let a = argv[i];
        if (a === '--') {
            positional.push(...argv.slice(i + 1));
            break;
        }
        if (/^-[a-z]$/i.test(a) && aliases[a.slice(1)])
            a = `--${aliases[a.slice(1)]}`;
        if (!a.startsWith('--')) {
            positional.push(a);
            continue;
        }
        const eq = a.indexOf('=');
        const key = a.slice(2, eq < 0 ? undefined : eq);
        if (eq >= 0)
            flags[key] = a.slice(eq + 1);
        else if (key.startsWith('no-') && booleans.has(key.slice(3)))
            flags[key.slice(3)] = false;
        else if (booleans.has(key))
            flags[key] = true;
        else if (i + 1 < argv.length)
            flags[key] = argv[++i];
        else
            throw new Error(`--${key} needs a value`);
    }
    return { positional, flags };
}
export const str = (v) => (typeof v === 'string' ? v : undefined);
const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code) => (s) => (useColor ? `\x1b[${code}m${s}\x1b[0m` : s);
export const c = { bold: paint(1), dim: paint(2), red: paint(31), green: paint(32), yellow: paint(33), cyan: paint(36) };
export const interactive = () => Boolean(process.stdin.isTTY && process.stdout.isTTY);
/** Asks a question. Enter returns `fallback`. */
export async function ask(question, fallback = '') {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try {
        const hint = fallback ? c.dim(` [${fallback}]`) : '';
        const answer = (await rl.question(`${question}${hint}: `)).trim();
        return answer || fallback;
    }
    finally {
        rl.close();
    }
}
export async function confirm(question, fallback) {
    const answer = (await ask(`${question} ${c.dim(fallback ? '(Y/n)' : '(y/N)')}`)).toLowerCase();
    return answer ? answer.startsWith('y') : fallback;
}
/** Fits text to one terminal line. */
export function fit(s, width = (process.stdout.columns || 100) - 1) {
    return s.length > width ? s.slice(0, Math.max(0, width - 1)) + '…' : s;
}
export function ago(ms, now = Date.now()) {
    const mins = Math.round((now - ms) / 60_000);
    if (mins < 60)
        return `${Math.max(mins, 0)}m`;
    if (mins < 1440)
        return `${Math.floor(mins / 60)}h`;
    return `${Math.floor(mins / 1440)}d`;
}
