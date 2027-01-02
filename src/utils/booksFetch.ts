/**
 * Shelves from the Readwise Books app, read from its public feed.
 *
 * The public token can only read what the account publishes and cannot change
 * anything. Kept free of relative value imports so the failure paths can be
 * unit tested directly, like ./webmentionFetch.
 *
 * API: https://readwise.io/books_api (marked experimental by Readwise).
 */

export type Shelf = "currently_reading" | "finished";

export type Book = {
  title: string;
  author?: string;
  /** Calendar dates in UTC, YYYY-MM-DD. */
  startedDate?: string;
  finishedDate?: string;
  /** 0.25 to 5, absent when unrated. */
  rating?: number;
};

export type FetchBooksOptions = {
  profileId: number;
  shelf: Shelf;
  token?: string;
  limit?: number;
  /** YYYY-MM-DD. Leaves out books finished earlier, or without a finish date. */
  finishedSince?: string;
  /** Injectable so tests can drive the failure paths without a server. */
  fetchImpl?: typeof fetch;
  warn?: (message: string) => void;
  timeoutMs?: number;
};

type ApiBook = Record<string, unknown>;

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;

const calendarDate = (value: unknown): string | undefined => {
  const date = new Date(text(value) ?? "");
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString().slice(0, 10);
};

/** Throws when the response does not have the documented shape. */
export const parseBooks = (
  body: unknown,
  { shelf, limit = 10, finishedSince }: Pick<FetchBooksOptions, "shelf" | "limit" | "finishedSince">,
): Book[] => {
  const results = (body as { results?: unknown } | null)?.results;
  if (!Array.isArray(results)) throw new Error("unexpected response shape");

  return (
    (results as ApiBook[])
      // The shelf is already part of the request. Checking it again means a
      // change on the API side cannot put another shelf on the site.
      .filter((book) => book?.status === shelf && text(book.title))
      // Fields are picked one by one so that reviews never reach a page.
      .map((book) => ({
        title: text(book.title)!,
        author: text(book.author),
        startedDate: calendarDate(book.started_reading_at),
        finishedDate: calendarDate(book.finished_reading_at),
        // The lowest rating is 0.25, so a 0 could only mean unrated.
        rating: typeof book.rating === "number" && book.rating > 0 ? book.rating : undefined,
      }))
      .filter((book) => !finishedSince || (book.finishedDate ?? "") >= finishedSince)
      // Requested in this order too; sorting keeps the limit below correct if
      // the API ever ignores that.
      .sort((a, b) =>
        shelf === "finished" ? (b.finishedDate ?? "").localeCompare(a.finishedDate ?? "") : 0,
      )
      .slice(0, limit)
  );
};

/**
 * Never rejects. `null` means the shelf could not be read, which the page
 * words differently from a shelf that is simply empty.
 */
export const fetchBooks = async ({
  profileId,
  shelf,
  token,
  limit = 10,
  finishedSince,
  fetchImpl = globalThis.fetch,
  warn = console.warn,
  timeoutMs = 15000,
}: FetchBooksOptions): Promise<Book[] | null> => {
  const secret = token?.trim();
  if (!secret) {
    warn(`[logbook] READWISE_BOOKS_PUBLIC_TOKEN not set - skipping ${shelf} books.`);
    return null;
  }

  const order = shelf === "finished" ? "-finished_reading_at" : "-started_reading_at";
  const query = new URLSearchParams({ status: shelf, order, limit: String(limit) });

  try {
    const response = await fetchImpl(
      `https://readwise.io/books/api/v1/public/${profileId}/books?${query}`,
      {
        headers: { "Books-Public-Token": secret },
        signal: AbortSignal.timeout(timeoutMs),
      },
    );
    if (!response.ok) {
      warn(`[logbook] Readwise Books responded ${response.status} - skipping ${shelf} books.`);
      return null;
    }
    return parseBooks(await response.json(), { shelf, limit, finishedSince });
  } catch (error) {
    // fetch quotes a malformed header value in its error, and build logs are
    // not a place for the token.
    const reason = String((error as Error)?.message ?? error).replaceAll(secret, "[token]");
    warn(`[logbook] could not read Readwise Books (${reason}) - skipping ${shelf} books.`);
    return null;
  }
};
