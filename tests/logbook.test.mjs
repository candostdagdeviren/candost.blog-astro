/**
 * Unit tests for the logbook sources, plus a check of the built page.
 *
 * The feed is third-party data fetched during a build, so what matters is
 * that only the intended fields get through and that no failure escapes.
 */
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseBooks, fetchBooks } from "../src/utils/booksFetch.ts";
import { assertRefreshComplete, REFRESH_MARKER } from "../src/utils/logbookRefresh.ts";
import refresh, { config, marker } from "../netlify/functions/logbook-refresh.mjs";
import { parseFilms, fetchFilms } from "../src/utils/letterboxdFetch.ts";

const film = ({ title, watched, rating = "", rewatch = "No", year = "2024" }) => `
  <item>
    <title>${title}, ${year} - ★★★★</title>
    <link>https://letterboxd.com/someone/film/example/</link>
    <guid isPermaLink="false">letterboxd-watch-1</guid>
    <letterboxd:watchedDate>${watched}</letterboxd:watchedDate>
    <letterboxd:rewatch>${rewatch}</letterboxd:rewatch>
    <letterboxd:filmTitle>${title}</letterboxd:filmTitle>
    <letterboxd:filmYear>${year}</letterboxd:filmYear>
    ${rating && `<letterboxd:memberRating>${rating}</letterboxd:memberRating>`}
    <description><![CDATA[<p>SECRET REVIEW</p><script>alert(1)</script>]]></description>
  </item>`;
const list = `<item><title>A list</title><link>https://letterboxd.com/someone/list/a/</link></item>`;
const feed = (...items) =>
  `<?xml version='1.0' encoding='utf-8'?><rss version="2.0"><channel><title>x</title>${items.join("")}</channel></rss>`;

const respond = (body, init) => async () => new Response(body, init);
const quiet = { username: "someone", warn: () => {} };

describe("parseFilms", () => {
  test("sorts by watched date, newest first, and applies the limit", () => {
    const xml = feed(
      film({ title: "Middle", watched: "2026-06-20" }),
      film({ title: "Newest", watched: "2026-12-30" }),
      film({ title: "Oldest", watched: "2026-04-21" }),
    );
    assert.deepEqual(parseFilms(xml, 2).map((f) => f.title), ["Newest", "Middle"]);
  });

  test("keeps only the allowed fields, so review text never gets through", () => {
    const [entry] = parseFilms(feed(film({ title: "Dune", watched: "2026-04-21", rating: "4.0" })));
    assert.deepEqual(entry, {
      title: "Dune",
      year: "2024",
      watchedDate: "2026-04-21",
      rating: 4,
      rewatch: false,
      url: "https://letterboxd.com/someone/film/example/",
    });
  });

  test("handles numeric titles, entities, rewatches and missing ratings", () => {
    const [a, b] = parseFilms(
      feed(
        film({ title: "1917", watched: "2026-02-02", rewatch: "Yes" }),
        film({ title: "Fast &amp; Furious", watched: "2026-02-01" }),
      ),
    );
    assert.equal(a.title, "1917");
    assert.equal(a.rewatch, true);
    assert.equal(a.rating, undefined);
    assert.equal(b.title, "Fast & Furious");
  });

  test("drops lists and entries without a usable date", () => {
    assert.deepEqual(parseFilms(feed(list)), []);
    const xml = feed(list, film({ title: "Bad", watched: "2026-99-99" }), film({ title: "Good", watched: "2026-04-21" }));
    assert.deepEqual(parseFilms(xml).map((f) => f.title), ["Good"]);
  });

  test("diary entries that can no longer be read are an error, not an empty diary", () => {
    const renamed = feed(film({ title: "Dune", watched: "2026-04-21" })).replaceAll("letterboxd:", "lb:");
    assert.throws(() => parseFilms(renamed), /none could be read/);
  });

  test("an empty feed is an empty list", () => {
    assert.deepEqual(parseFilms(feed()), []);
  });
});

describe("fetchFilms — never rejects", () => {
  for (const [label, fetchImpl] of [
    ["a 403", respond("no", { status: 403 })],
    ["a 429", respond("slow down", { status: 429 })],
    ["malformed XML", respond("<rss><channel>")],
    ["an HTML page", respond("<html><body>Just a moment</body></html>")],
    ["an unreachable host", async () => { throw new Error("ENOTFOUND"); }],
    ["a timeout", (_url, { signal }) => new Promise((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason));
    })],
  ]) {
    test(`${label} gives null and a warning`, async () => {
      const warnings = [];
      // AbortSignal.timeout is unref'd, so something has to keep the loop alive.
      const keepAlive = setTimeout(() => {}, 1000);
      const films = await fetchFilms({
        ...quiet, fetchImpl, timeoutMs: 20, warn: (m) => warnings.push(m),
      });
      clearTimeout(keepAlive);
      assert.equal(films, null);
      assert.equal(warnings.length, 1);
    });
  }

  test("reads the feed of the configured member", async () => {
    let requested;
    const films = await fetchFilms({
      ...quiet,
      fetchImpl: async (url) => {
        requested = url;
        return new Response(feed(film({ title: "Dune", watched: "2026-04-21" })));
      },
    });
    assert.equal(requested, "https://letterboxd.com/someone/rss/");
    assert.equal(films.length, 1);
  });
});

const book = (extra = {}) => ({
  id: 1,
  title: "Middlemarch",
  subtitle: "A Study of Provincial Life",
  author: "George Eliot",
  status: "finished",
  started_reading_at: "2026-12-02T19:40:00Z",
  finished_reading_at: "2026-12-20T21:05:00Z",
  rating: 4.5,
  review: "SECRET REVIEW",
  product: null,
  ...extra,
});
const finishedShelf = { shelf: "finished", finishedSince: "2026-12-14" };

describe("parseBooks", () => {
  test("keeps only the allowed fields", () => {
    assert.deepEqual(parseBooks({ results: [book()] }, finishedShelf), [
      {
        title: "Middlemarch",
        author: "George Eliot",
        startedDate: "2026-12-02",
        finishedDate: "2026-12-20",
        rating: 4.5,
      },
    ]);
  });

  test("drops every other shelf", () => {
    const results = ["want_to_read", "did_not_finish", "interested", "paused", "currently_reading"]
      .map((status) => book({ status }));
    assert.deepEqual(parseBooks({ results }, finishedShelf), []);
  });

  test("leaves out books finished before the cutoff or without a date", () => {
    const results = [
      book({ title: "On the day", finished_reading_at: "2026-12-14T00:00:00Z" }),
      book({ title: "Import day", finished_reading_at: "2026-12-13T23:59:59Z" }),
      book({ title: "No date", finished_reading_at: null }),
    ];
    assert.deepEqual(parseBooks({ results }, finishedShelf).map((b) => b.title), ["On the day"]);
  });

  test("lists the latest finished book first and treats a rating of 0 as unrated", () => {
    const results = [
      book({ title: "Earlier", finished_reading_at: "2026-12-15T10:00:00Z", rating: 0 }),
      book({ title: "Later", finished_reading_at: "2026-12-30T10:00:00Z" }),
    ];
    const books = parseBooks({ results }, { ...finishedShelf, limit: 2 });
    assert.deepEqual(books.map((b) => b.title), ["Later", "Earlier"]);
    assert.equal(books[1].rating, undefined);
  });

  test("copes with missing author, dates and rating, and skips untitled books", () => {
    const empty = { author: null, started_reading_at: null, finished_reading_at: null, rating: null };
    const results = [
      book({ status: "currently_reading", ...empty }),
      book({ status: "currently_reading", title: null }),
    ];
    const books = parseBooks({ results }, { shelf: "currently_reading" });
    assert.equal(books.length, 1);
    assert.equal(books[0].author, undefined);
    assert.equal(books[0].startedDate, undefined);
  });
});

describe("fetchBooks — never rejects", () => {
  const options = { profileId: 1, token: "the-token", ...finishedShelf };

  test("asks for one shelf and sends the token as a header, not in the URL", async () => {
    let url, headers;
    const books = await fetchBooks({
      ...options,
      fetchImpl: async (u, init) => {
        url = new URL(u);
        headers = init.headers;
        return Response.json({ results: [book()], next: null });
      },
    });
    assert.equal(url.searchParams.get("status"), "finished");
    assert.ok(!url.href.includes("the-token"));
    assert.equal(headers["Books-Public-Token"], "the-token");
    assert.equal(books.length, 1);
  });

  test("without a token nothing is requested", async () => {
    const warnings = [];
    const fetchImpl = () => assert.fail("should not fetch");
    const books = await fetchBooks({
      ...options, token: undefined, fetchImpl, warn: (m) => warnings.push(m),
    });
    assert.equal(books, null);
    assert.match(warnings[0], /READWISE_BOOKS_PUBLIC_TOKEN/);
  });

  for (const [label, fetchImpl] of [
    ["a 401", respond("{}", { status: 401 })],
    ["a 403", respond("{}", { status: 403 })],
    ["invalid JSON", respond("<html>")],
    ["an unknown shape", respond("{\"books\":[]}")],
    ["an unreachable host", async () => { throw new Error("ENOTFOUND"); }],
  ]) {
    test(`${label} gives null and a warning`, async () => {
      const warnings = [];
      assert.equal(await fetchBooks({ ...options, fetchImpl, warn: (m) => warnings.push(m) }), null);
      assert.equal(warnings.length, 1);
    });
  }

  test("never writes the token to the log", async () => {
    const warnings = [];
    // The real fetch rejects this header before any request is made, and
    // quotes the value in its error.
    await fetchBooks({ ...options, token: "the-\ntoken", warn: (m) => warnings.push(m) });
    assert.equal(warnings.length, 1);
    assert.doesNotMatch(warnings[0], /the-\s*token/);
  });
});

describe("weekly rebuild", () => {
  test("a missing source stops the weekly rebuild and names the source", () => {
    assert.throws(
      () => assertRefreshComplete({ reading: [], films: null }, REFRESH_MARKER),
      /could not load films\./,
    );
  });

  test("empty lists are fine", () => {
    assertRefreshComplete({ reading: [], films: [] }, REFRESH_MARKER);
  });

  test("every other build goes through with a source missing", () => {
    assertRefreshComplete({ films: null }, undefined);
    assertRefreshComplete({ films: null }, "some other hook");
  });

  test("the function runs weekly and sends the marker the build looks for", async (t) => {
    assert.match(config.schedule, /^\d+ \d+ \* \* [0-6]$/);
    assert.equal(marker, REFRESH_MARKER);

    process.env.LOGBOOK_BUILD_HOOK_URL = "https://hook.example/SECRET";
    t.after(() => delete process.env.LOGBOOK_BUILD_HOOK_URL);
    const sent = t.mock.method(globalThis, "fetch", async () => new Response("", { status: 200 }));
    await refresh();
    assert.equal(sent.mock.callCount(), 1);
    const [url, init] = sent.mock.calls[0].arguments;
    assert.equal(url, "https://hook.example/SECRET");
    assert.equal(init.method, "POST");
    assert.equal(init.body, marker);
  });

  test("a failing or missing hook is an error that does not show the URL", async (t) => {
    delete process.env.LOGBOOK_BUILD_HOOK_URL;
    await assert.rejects(refresh(), /is not set/);

    process.env.LOGBOOK_BUILD_HOOK_URL = "https://hook.example/SECRET";
    t.after(() => delete process.env.LOGBOOK_BUILD_HOOK_URL);
    t.mock.method(globalThis, "fetch", async () => new Response("", { status: 404 }));
    await assert.rejects(refresh(), (error) => {
      assert.match(error.message, /404/);
      assert.doesNotMatch(error.message, /SECRET/);
      return true;
    });
  });
});

describe("/logbook/ — built page", () => {
  // Has to hold with and without network access, so it checks the frame only.
  const html = readFileSync(new URL("../dist/logbook/index.html", import.meta.url), "utf-8");

  test("is built and links to the full diary", () => {
    assert.match(html, /Recently finished/);
    assert.match(html, /https:\/\/readwise\.io\/books\/@candost"/);
    assert.match(html, /Recently watched/);
    assert.match(html, /https:\/\/letterboxd\.com\/candosten\//);
  });
});
