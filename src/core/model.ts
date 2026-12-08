// Shared data model. Browser-safe: no Node imports.

export const APP_NAME = 'frontpage';
export const APP_URL = 'https://github.com/nyaakov/frontpage';
/**
 * The sign-in service (worker/ in this repo): signs curators in with GitHub and creates new sites.
 * Empty until it's deployed; sites then fall back to signing in with a pasted token.
 */
export const AUTH_URL = 'https://frontpage-signin.frontpage-sign-in.workers.dev';

/**
 * XML namespace for curator data in published feeds. A namespace URI is only an identifier;
 * it does not need to resolve. Changing it breaks compatibility between published sites.
 */
export const NS = 'https://frontpage-rss.github.io/ns/1.0';
export const NS_PREFIX = 'fp';

/**
 * A post on the front page (one entry in frontpage.json): the curator's take, shown above a
 * preview card of the linked page, like a quote post. Stored newest first.
 */
export type Pick = {
  /** Short permanent id, e.g. "kx7", used to refer to the pick in commands. Never changes. */
  id: string;
  url: string;
  /** The curator's take, shown above the preview card. */
  comment?: string;
  /** Preview card: the page's own title. */
  title?: string;
  /** Preview card: the page's own description. */
  description?: string;
  /** Preview card: the page's preview image. */
  image?: string;
  /** Name of the feed or site it came from. */
  source?: string;
  /** Feed URL it came from, if known. */
  sourceUrl?: string;
  /** When it was picked (ISO 8601). */
  added?: string;
  /** When it was archived (ISO 8601). Archived posts are off the front page and the RSS feed, but stay in the site's archive. */
  archived?: string;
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
  /** Preview image from the feed (media:content, media:thumbnail, an image enclosure or the first <img>). */
  image?: string;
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
