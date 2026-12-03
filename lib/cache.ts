/**
 * Cache headers for shared, read-only data. Vercel's CDN serves the cached copy to every
 * visitor, so the database is queried at most once per window no matter how many tabs are
 * open. The feeds only change every ~15 minutes, so a 5-minute window loses nothing.
 */
export const SHARED_CACHE = { "Cache-Control": "public, s-maxage=300, stale-while-revalidate=900" };
/** Data that changes on each subway poll but is cheap: a shorter window. */
export const SHORT_CACHE = { "Cache-Control": "public, s-maxage=120, stale-while-revalidate=600" };
/** Station list: changes weekly at most. */
export const DAILY_CACHE = { "Cache-Control": "public, s-maxage=86400, stale-while-revalidate=604800" };
