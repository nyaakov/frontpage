// Shared data model. Browser-safe: no Node imports.

export const APP_NAME = 'frontpage';
export const APP_URL = 'https://github.com/OWNER/frontpage'; // TODO: set once the repo exists

/**
 * XML namespace for curator data in published feeds. A namespace URI is only an identifier;
 * it does not need to resolve. Changing it breaks compatibility between published sites.
 */
export const NS = 'https://frontpage-rss.github.io/ns/1.0';
export const NS_PREFIX = 'fp';

export const SLOTS = ['top', 'lead', 'left', 'middle', 'right'] as const;
export type Slot = (typeof SLOTS)[number];

/** A story the curator has put on their front page (one entry in frontpage.json). */
export type Pick = {
  /** Short permanent id, e.g. "kx7", used to refer to the pick in commands. Never changes. */
  id: string;
  url: string;
  /** The curator's headline. Falls back to `title`, then the URL. */
  headline?: string;
  /** The story's original title. */
  title?: string;
  /** Editorial comment shown under the headline. */
  comment?: string;
  /** Where on the page it goes. Picks without a slot are spread across the three columns. */
  slot?: Slot;
  /** Red, attention-grabbing headline. */
  red?: boolean;
  /** Optional image, shown above lead stories. */
  image?: string;
  /** Name of the feed or site it came from. */
  source?: string;
  /** Feed URL it came from, if known. */
  sourceUrl?: string;
  /** When it was picked (ISO 8601). */
  added?: string;
};

/** Present on items that come from another curator's published feed. */
export type CuratorInfo = {
  headline?: string;
  comment?: string;
  originalTitle?: string;
  source?: { title: string; url: string };
};

export type FeedItem = {
  id: string;
  title: string;
  link: string;
  summary: string;
  /** Epoch ms. Items without a date get the time they were fetched. */
  published: number;
  curator?: CuratorInfo;
};

export type ParsedFeed = {
  title: string;
  siteUrl: string;
  description: string;
  /** True when the feed was published by a frontpage curator. */
  isCurator: boolean;
  items: FeedItem[];
};

export type InboxItem = FeedItem & { feedTitle: string; feedUrl: string };

export type FeedStatus = {
  input: string;
  url: string;
  title: string;
  siteUrl: string;
  isCurator: boolean;
  ok: boolean;
  error?: string;
  count: number;
};

/** The aggregated firehose: written to inbox.json for the editor and extension. */
export type Inbox = {
  generated: string;
  feeds: FeedStatus[];
  items: InboxItem[];
};
