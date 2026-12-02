// The project file (frontpage.json): format, validation and serialization.
// Browser-safe: no Node imports. The CLI reads and writes it on disk; the extension will do
// the same through the GitHub API.
import { SLOTS, type Pick, type Slot } from './model.ts';
import { safeUrl } from './text.ts';

export const PROJECT_FILE = 'frontpage.json';
export const SCHEMA_VERSION = 1;

export type SiteConfig = {
  title: string;
  tagline: string;
  author: string;
  /** Public URL of the site; used for absolute links in feed.xml. Filled in automatically on GitHub Pages. */
  url: string;
  /** How often the front page reloads itself in readers' browsers. 0 disables. */
  refreshMinutes: number;
  inbox: { perFeed: number; maxItems: number; maxAgeDays: number };
};

export type Follow = {
  /** Feed URL (or a page URL, which is resolved to its feed at build time). */
  url: string;
  /** Display name chosen by the curator; overrides the feed's own title. */
  name?: string;
  /** The feed's title when it was followed, for listings without fetching. */
  title?: string;
  /** The website the feed belongs to. */
  site?: string;
};

export type ProjectData = {
  version: number;
  site: SiteConfig;
  follows: Follow[];
  picks: Pick[];
};

export const DEFAULT_SITE: SiteConfig = {
  title: 'THE FRONT PAGE',
  tagline: '',
  author: '',
  url: '',
  refreshMinutes: 10,
  inbox: { perFeed: 20, maxItems: 500, maxAgeDays: 14 },
};

export function newProject(site: Partial<Omit<SiteConfig, 'inbox'>> = {}): ProjectData {
  return { version: SCHEMA_VERSION, site: { ...DEFAULT_SITE, inbox: { ...DEFAULT_SITE.inbox }, ...site }, follows: [], picks: [] };
}

/** Order picks appear in the file and in listings: grouped by slot, auto-placed last. */
const SLOT_ORDER: (Slot | undefined)[] = ['top', 'lead', 'left', 'middle', 'right', undefined];
export const slotRank = (slot: Slot | undefined) => SLOT_ORDER.indexOf(slot);

/** Stable sort by slot, keeping the curator's order within each slot. */
export const sortPicks = (picks: Pick[]) => [...picks].sort((a, b) => slotRank(a.slot) - slotRank(b.slot));

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const num = (v: unknown, fallback: number, min: number, max: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : fallback;
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const opt = (s: string) => s || undefined;

// Pick ids are short, lowercase and letters-only, so they can never be confused with an
// inbox number. No vowels, so they don't spell words.
const ID_ALPHABET = 'bcdfghjkmnpqrstvwxz';
export const isPickId = (s: string) => /^[bcdfghjkmnpqrstvwxz]{3,8}$/.test(s);

/** A new id not in `taken`. Three letters (6,859 combinations); longer if those run short. */
export function newPickId(taken: Iterable<string>): string {
  const used = new Set(taken);
  for (let len = 3; ; len++) {
    for (let attempt = 0; attempt < 50; attempt++) {
      const bytes = globalThis.crypto.getRandomValues(new Uint8Array(len));
      const id = Array.from(bytes, (b) => ID_ALPHABET[b % ID_ALPHABET.length]).join('');
      if (!used.has(id)) return id;
    }
  }
}

/** Accepts "example.com" as well as full URLs. */
export const normalizeUrl = (input: string) => safeUrl(/^[a-z][a-z0-9+.-]*:/i.test(input.trim()) ? input : `https://${input.trim()}`);

export function validateProject(raw: unknown): { data: ProjectData; warnings: string[]; assignedIds: boolean } {
  const warnings: string[] = [];
  const r = obj(raw);
  const s = obj(r.site);
  const inbox = obj(s.inbox);

  const site: SiteConfig = {
    title: str(s.title) || DEFAULT_SITE.title,
    tagline: str(s.tagline),
    author: str(s.author),
    url: safeUrl(str(s.url)),
    refreshMinutes: num(s.refreshMinutes, DEFAULT_SITE.refreshMinutes, 0, 1440),
    inbox: {
      perFeed: num(inbox.perFeed, DEFAULT_SITE.inbox.perFeed, 1, 100),
      maxItems: num(inbox.maxItems, DEFAULT_SITE.inbox.maxItems, 10, 5000),
      maxAgeDays: num(inbox.maxAgeDays, DEFAULT_SITE.inbox.maxAgeDays, 1, 3650),
    },
  };

  const follows: Follow[] = [];
  (Array.isArray(r.follows) ? r.follows : []).forEach((entry, i) => {
    const f = typeof entry === 'string' ? { url: entry } : obj(entry);
    const url = normalizeUrl(str(f.url));
    if (!url) return warnings.push(`follows[${i}]: invalid URL; skipped`);
    if (follows.some((x) => x.url === url)) return;
    follows.push({ url, name: opt(str(f.name)), title: opt(str(f.title)), site: opt(safeUrl(str(f.site))) });
  });

  const picks: Pick[] = [];
  let assignedIds = false;
  const rawPicks = (Array.isArray(r.picks) ? r.picks : []).map(obj);
  // Keep every valid id first, so a pick missing one can't be handed an id that's already used.
  const ids = new Set<string>();
  const keptId = rawPicks.map((p) => {
    const id = str(p.id).toLowerCase();
    if (!isPickId(id) || ids.has(id)) return '';
    ids.add(id);
    return id;
  });
  rawPicks.forEach((p, i) => {
    const url = safeUrl(str(p.url));
    if (!url) return warnings.push(`picks[${i}]: invalid URL; skipped`);
    const slot = str(p.slot).toLowerCase();
    if (slot && slot !== 'auto' && !SLOTS.includes(slot as Slot)) warnings.push(`picks[${i}]: unknown slot "${slot}"; placed automatically`);
    let id = keptId[i];
    if (!id) {
      id = newPickId(ids);
      ids.add(id);
      assignedIds = true;
    }
    picks.push({
      id,
      url,
      headline: opt(str(p.headline)),
      title: opt(str(p.title)),
      comment: opt(str(p.comment)),
      slot: SLOTS.includes(slot as Slot) ? (slot as Slot) : undefined,
      red: p.red === true || undefined,
      image: opt(safeUrl(str(p.image))),
      source: opt(str(p.source)),
      sourceUrl: opt(safeUrl(str(p.sourceUrl))),
      added: opt(str(p.added)),
    });
  });

  // `assignedIds`: some picks got new ids, so the caller should save right away, or the ids
  // shown to the user would be different on the next load.
  return { data: { version: SCHEMA_VERSION, site, follows, picks: sortPicks(picks) }, warnings, assignedIds };
}

export function parseProject(text: string): { data: ProjectData; warnings: string[]; assignedIds: boolean } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    throw new Error(`${PROJECT_FILE} is not valid JSON: ${(err as Error).message}`);
  }
  const version = obj(raw).version;
  if (typeof version === 'number' && version > SCHEMA_VERSION) {
    throw new Error(`${PROJECT_FILE} was written by a newer version of frontpage (format v${version}); please upgrade`);
  }
  return validateProject(raw);
}

/** Deterministic, diff-friendly JSON. Undefined fields are dropped. */
export function serializeProject(data: ProjectData): string {
  return JSON.stringify({ ...data, version: SCHEMA_VERSION, picks: sortPicks(data.picks) }, null, 2) + '\n';
}
