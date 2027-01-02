/**
 * Rebuilds the site once a week so /logbook/ and /now/ pick up new books and films.
 *
 * Netlify runs scheduled functions in UTC, and only on the published deploy.
 */
export const config = { schedule: "0 4 * * 1" };

// Same value as REFRESH_MARKER in src/utils/logbookRefresh.ts. It reaches the
// build as INCOMING_HOOK_BODY and is how the build knows why it was started.
export const marker = "logbook-refresh";

export default async () => {
  // Anyone holding the hook URL can start builds, so it stays out of the repo
  // and out of the messages below.
  const hook = process.env.LOGBOOK_BUILD_HOOK_URL;
  if (!hook) throw new Error("[logbook] LOGBOOK_BUILD_HOOK_URL is not set.");

  const response = await fetch(hook, {
    method: "POST",
    body: marker,
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`[logbook] the build hook responded ${response.status}.`);
};
