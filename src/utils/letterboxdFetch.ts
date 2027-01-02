import { XMLParser } from "fast-xml-parser";

/**
 * Films logged on Letterboxd, read from the member's public RSS feed.
 *
 * Letterboxd does not grant API access to personal projects and points to the
 * feed instead, so there is no credential here and nothing that could write
 * back. Kept free of relative value imports so the failure paths can be unit
 * tested directly, like ./webmentionFetch.
 */

export type Film = {
  title: string;
  year?: string;
  /** Calendar date as logged, YYYY-MM-DD. */
  watchedDate: string;
  /** 0.5 to 5, absent when the film was logged without a rating. */
  rating?: number;
  rewatch: boolean;
  url?: string;
};

export type FetchFilmsOptions = {
  username: string;
  limit?: number;
  /** Injectable so tests can drive the failure paths without a server. */
  fetchImpl?: typeof fetch;
  warn?: (message: string) => void;
  timeoutMs?: number;
};

const parser = new XMLParser({
  // Film titles such as "1917" have to stay strings.
  parseTagValue: false,
  // A feed with a single entry would otherwise parse to an object.
  isArray: (name) => name === "item",
});

const isCalendarDate = (value: unknown): value is string =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(new Date(value).getTime());

/**
 * Throws on a document that is not an RSS feed, and on one whose diary entries
 * can no longer be read. Treating the latter as an empty diary would let a
 * change on Letterboxd's side replace a good list with "nothing logged yet".
 */
export const parseFilms = (xml: string, limit: number = 10): Film[] => {
  const channel = parser.parse(xml, true)?.rss?.channel;
  if (channel === undefined) throw new Error("not an RSS feed");

  const items: Record<string, string | undefined>[] = channel.item ?? [];

  const films = (
    items
      // The feed also carries lists, which have no watched date.
      .flatMap((item) => {
        const title = item["letterboxd:filmTitle"];
        const watchedDate = item["letterboxd:watchedDate"];
        return title && isCalendarDate(watchedDate) ? [{ item, title, watchedDate }] : [];
      })
      // Fields are picked one by one so that review text, which sits in
      // <description> as HTML, never reaches a page.
      .map(({ item, title, watchedDate }) => {
        const rating = Number.parseFloat(item["letterboxd:memberRating"] ?? "");
        return {
          title,
          year: item["letterboxd:filmYear"] || undefined,
          watchedDate,
          rating: Number.isNaN(rating) ? undefined : rating,
          rewatch: item["letterboxd:rewatch"] === "Yes",
          url: item.link || undefined,
        };
      })
      // The feed is ordered by when a film was logged, not when it was watched.
      // Films watched on the same day keep that order, latest logged first.
      .sort((a, b) => b.watchedDate.localeCompare(a.watchedDate))
      .slice(0, limit)
  );

  if (films.length === 0 && items.some((item) => item.guid?.startsWith?.("letterboxd-watch-"))) {
    throw new Error("the feed has diary entries, but none could be read");
  }
  return films;
};

/**
 * Never rejects. `null` means the feed could not be read, which the page words
 * differently from a feed that is simply empty.
 */
export const fetchFilms = async ({
  username,
  limit = 10,
  fetchImpl = globalThis.fetch,
  warn = console.warn,
  timeoutMs = 15000,
}: FetchFilmsOptions): Promise<Film[] | null> => {
  try {
    const response = await fetchImpl(
      `https://letterboxd.com/${encodeURIComponent(username)}/rss/`,
      { signal: AbortSignal.timeout(timeoutMs) },
    );
    if (!response.ok) {
      warn(`[logbook] Letterboxd responded ${response.status} - skipping films.`);
      return null;
    }
    return parseFilms(await response.text(), limit);
  } catch (error) {
    warn(`[logbook] could not read Letterboxd (${(error as Error)?.message ?? error}) - skipping films.`);
    return null;
  }
};
