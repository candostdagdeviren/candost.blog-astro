/**
 * Unit tests for the logbook sources, plus a check of the built page.
 *
 * The feed is third-party data fetched during a build, so what matters is
 * that only the intended fields get through and that no failure escapes.
 */
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
    assert.deepEqual(parseFilms(feed(list, film({ title: "Bad", watched: "2026-99-99" }))), []);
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

describe("/logbook/ — built page", () => {
  // Has to hold with and without network access, so it checks the frame only.
  const html = readFileSync(new URL("../dist/logbook/index.html", import.meta.url), "utf-8");

  test("is built and links to the full diary", () => {
    assert.match(html, /Recently watched/);
    assert.match(html, /https:\/\/letterboxd\.com\/candosten\//);
  });
});
