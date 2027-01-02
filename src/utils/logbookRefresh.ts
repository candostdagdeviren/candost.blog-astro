/**
 * Keeps the last good lists online when the weekly rebuild goes wrong.
 *
 * Most builds publish the owner's own writing, so a source being down must not
 * stop them. The weekly rebuild exists only to refresh /logbook/ and the books on
 * /now/: publishing it with a list missing would replace a good page with a worse one. Failing
 * that build leaves the previous deploy in place.
 */

// Sent by netlify/functions/logbook-refresh.mjs.
export const REFRESH_MARKER = "logbook-refresh";

/** Throws only in a weekly rebuild, and only when a source returned `null`. */
export const assertRefreshComplete = (
  sources: Record<string, unknown[] | null>,
  hookBody: string | undefined = process.env.INCOMING_HOOK_BODY,
): void => {
  if (!hookBody?.includes(REFRESH_MARKER)) return;

  const missing = Object.keys(sources).filter((name) => sources[name] === null);
  if (missing.length > 0) {
    throw new Error(
      `[logbook] weekly rebuild stopped on purpose: could not load ${missing.join(", ")}. ` +
        "The published site stays as it is; the warning above has the cause.",
    );
  }
};
