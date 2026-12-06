// Edits to a project. Shared by the CLI and (later) the browser extension, so every editing
// rule lives here. Browser-safe: no Node imports. Functions mutate `data` in place.
import { APP_NAME, type Pick } from './model.ts';
import { isPickId, newPickId, normalizeUrl, type Follow, type ProjectData, type SiteConfig } from './project.ts';
import { safeUrl } from './text.ts';

/** An error caused by the user's input, with a message fit to show them. */
export class OpError extends Error {}

/** Resolves a 1-based number or a URL to an index in `list`. */
function findIndex<T extends { url: string }>(list: T[], ref: string, what: string): number {
  const trimmed = ref.trim();
  if (/^\d+$/.test(trimmed)) {
    const n = Number(trimmed);
    if (n < 1 || n > list.length) throw new OpError(`There is no ${what} #${n} (there are ${list.length})`);
    return n - 1;
  }
  const url = normalizeUrl(trimmed);
  const i = list.findIndex((x) => x.url === url || x.url === trimmed);
  if (i < 0) throw new OpError(`No ${what} matches "${ref}"`);
  return i;
}

/** Removes several entries by reference, resolving all references before removing any. */
function removeMany<T extends { url: string }>(list: T[], refs: string[], what: string): T[] {
  const indexes = [...new Set(refs.map((r) => findIndex(list, r, what)))].sort((a, b) => b - a);
  return indexes.map((i) => list.splice(i, 1)[0]).reverse();
}

// ---------------------------------------------------------------------------
// Follows
// ---------------------------------------------------------------------------

export const findFollow = (data: ProjectData, ref: string) => findIndex(data.follows, ref, 'source');

export function addFollow(data: ProjectData, follow: Follow): Follow {
  const url = normalizeUrl(follow.url);
  if (!url) throw new OpError(`"${follow.url}" is not a valid URL`);
  const existing = data.follows.find((f) => f.url === url);
  if (existing) throw new OpError(`Already following ${existing.name ?? existing.title ?? url}`);
  const entry: Follow = { ...follow, url };
  data.follows.push(entry);
  return entry;
}

export const removeFollows = (data: ProjectData, refs: string[]) => removeMany(data.follows, refs, 'source');

export function renameFollow(data: ProjectData, ref: string, name: string) {
  const f = data.follows[findFollow(data, ref)];
  f.name = name.trim() || undefined;
  return f;
}

// ---------------------------------------------------------------------------
// Picks
// ---------------------------------------------------------------------------

/** Resolves a pick id ("kx7") or URL to an index. Picks have no numbers, since those would shift. */
export function findPick(data: ProjectData, ref: string): number {
  const r = ref.trim().toLowerCase();
  if (/^\d+$/.test(r)) {
    throw new OpError(`Picks are referred to by their id, not a number (e.g. "${data.picks[0]?.id ?? 'kx7'}"). Run "${APP_NAME} picks" to see them.`);
  }
  if (isPickId(r)) {
    const i = data.picks.findIndex((p) => p.id === r);
    if (i < 0) throw new OpError(`There is no pick "${r}". Run "${APP_NAME} picks" to see them.`);
    return i;
  }
  const url = normalizeUrl(ref.trim());
  const i = data.picks.findIndex((p) => p.url === url || p.url === ref.trim());
  if (i < 0) throw new OpError(`No pick matches "${ref}"`);
  return i;
}

/** A pick before it's added: the id is assigned by addPick. */
export type NewPick = Omit<Pick, 'id'>;

/** Adds a pick at the top of the page (newest first). */
export function addPick(data: ProjectData, pick: NewPick, now = new Date()): Pick {
  const url = safeUrl(pick.url);
  if (!url) throw new OpError(`"${pick.url}" is not a valid URL`);
  const dupe = data.picks.find((p) => p.url === url);
  if (dupe) throw new OpError(`That page is already on the front page (pick ${dupe.id})`);
  const id = newPickId(data.picks.map((p) => p.id));
  const entry = clean({ id, ...pick, url, added: pick.added ?? now.toISOString() });
  data.picks.unshift(entry);
  return entry;
}

/** Fields that can be edited. `null` clears a field. */
export type PickPatch = {
  comment?: string | null;
  title?: string | null;
  description?: string | null;
  image?: string | null;
  source?: string | null;
};

export function updatePick(data: ProjectData, ref: string, patch: PickPatch): Pick {
  const i = findPick(data, ref);
  const pick = { ...data.picks[i] };
  for (const key of ['comment', 'title', 'description', 'source'] as const) {
    if (patch[key] !== undefined) pick[key] = patch[key]?.trim() || undefined;
  }
  if (patch.image !== undefined) {
    const image = patch.image ? safeUrl(patch.image) : '';
    if (patch.image && !image) throw new OpError(`"${patch.image}" is not a valid image URL`);
    pick.image = image || undefined;
  }
  data.picks[i] = clean(pick);
  return data.picks[i];
}

/**
 * Archives posts (or brings them back with `archived: false`). Archived posts leave the front
 * page and the RSS feed but stay on the site's archive page.
 */
export function archivePicks(data: ProjectData, refs: string[], archived: boolean, now = new Date()): Pick[] {
  const indexes = [...new Set(refs.map((r) => findPick(data, r)))];
  return indexes.map((i) => {
    const p = { ...data.picks[i], archived: archived ? (data.picks[i].archived ?? now.toISOString()) : undefined };
    data.picks[i] = clean(p);
    return data.picks[i];
  });
}

/** Removes several picks, resolving all references before removing any. */
export function removePicks(data: ProjectData, refs: string[]): Pick[] {
  const indexes = [...new Set(refs.map((r) => findPick(data, r)))].sort((a, b) => b - a);
  return indexes.map((i) => data.picks.splice(i, 1)[0]).reverse();
}

/** Drops undefined/empty/false fields so the JSON stays tidy. */
function clean(p: Pick): Pick {
  const out = { ...p } as Record<string, unknown>;
  for (const k of Object.keys(out)) if (out[k] === undefined || out[k] === '' || out[k] === false) delete out[k];
  return out as Pick;
}

// ---------------------------------------------------------------------------
// Site settings
// ---------------------------------------------------------------------------

type KeyDef = { kind: 'text' | 'url' | 'int'; min?: number; max?: number; help: string };

export const SITE_KEYS: Record<string, KeyDef> = {
  title: { kind: 'text', help: 'Name shown in big letters on the front page' },
  tagline: { kind: 'text', help: 'One line under the title' },
  author: { kind: 'text', help: 'Your name, shown in the footer' },
  url: { kind: 'url', help: 'Public URL of the site (automatic on GitHub Pages)' },
  refreshMinutes: { kind: 'int', min: 0, max: 1440, help: 'Browser auto-refresh interval; 0 disables' },
  'inbox.perFeed': { kind: 'int', min: 1, max: 100, help: 'Newest items kept from each source' },
  'inbox.maxItems': { kind: 'int', min: 10, max: 5000, help: 'Total items in the inbox' },
  'inbox.maxAgeDays': { kind: 'int', min: 1, max: 3650, help: 'Items older than this are dropped' },
};

export function getSiteValue(site: SiteConfig, key: string): string | number {
  if (!SITE_KEYS[key]) throw new OpError(`Unknown setting "${key}". Settings: ${Object.keys(SITE_KEYS).join(', ')}`);
  const [a, b] = key.split('.');
  return b ? (site as unknown as Record<string, Record<string, number>>)[a][b] : (site as unknown as Record<string, string | number>)[a];
}

export function setSiteValue(data: ProjectData, key: string, input: string): string | number {
  const def = SITE_KEYS[key];
  if (!def) throw new OpError(`Unknown setting "${key}". Settings: ${Object.keys(SITE_KEYS).join(', ')}`);
  let value: string | number;
  if (def.kind === 'int') {
    value = Number(input);
    if (!Number.isInteger(value) || value < (def.min ?? -Infinity) || value > (def.max ?? Infinity)) {
      throw new OpError(`${key} must be a whole number from ${def.min} to ${def.max}`);
    }
  } else if (def.kind === 'url') {
    value = input.trim() ? normalizeUrl(input) : '';
    if (input.trim() && !value) throw new OpError(`"${input}" is not a valid URL`);
  } else {
    value = input.trim();
    if (key === 'title' && !value) throw new OpError('The title cannot be empty');
  }
  const [a, b] = key.split('.');
  if (b) (data.site as unknown as Record<string, Record<string, unknown>>)[a][b] = value;
  else (data.site as unknown as Record<string, unknown>)[a] = value;
  return value;
}
