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
