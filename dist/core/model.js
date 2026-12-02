// Shared data model. Browser-safe: no Node imports.
export const APP_NAME = 'frontpage';
export const APP_URL = 'https://github.com/OWNER/frontpage'; // TODO: set once the repo exists
/**
 * XML namespace for curator data in published feeds. A namespace URI is only an identifier;
 * it does not need to resolve. Changing it breaks compatibility between published sites.
 */
export const NS = 'https://frontpage-rss.github.io/ns/1.0';
export const NS_PREFIX = 'fp';
export const SLOTS = ['top', 'lead', 'left', 'middle', 'right'];
