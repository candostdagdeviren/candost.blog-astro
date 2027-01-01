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

/** Throws on a document that is not an RSS feed. */
export const parseFilms = (xml: string, limit: number = 10): Film[] => {
  const channel = parser.parse(xml, true)?.rss?.channel;
  if (channel === undefined) throw new Error("not an RSS feed");

  const items: Record<string, string>[] = channel.item ?? [];

  return (
    items
      // The feed also carries lists, which have no watched date.
      .filter((item) => item["letterboxd:filmTitle"] && isCalendarDate(item["letterboxd:watchedDate"]))
      // Fields are picked one by one so that review text, which sits in
      // <description> as HTML, never reaches a page.
      .map((item) => {
        const rating = Number.parseFloat(item["letterboxd:memberRating"]);
        return {
          title: item["letterboxd:filmTitle"],
          year: item["letterboxd:filmYear"] || undefined,
          watchedDate: item["letterboxd:watchedDate"],
          rating: Number.isNaN(rating) ? undefined : rating,
          rewatch: item["letterboxd:rewatch"] === "Yes",
          url: item.link || undefined,
        };
      })
      // The feed is ordered by when a film was logged, not when it was watched.
      .sort((a, b) => b.watchedDate.localeCompare(a.watchedDate))
      .slice(0, limit)
  );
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
