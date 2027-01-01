import rss from "@astrojs/rss";
import { site } from "../consts";
import { getAllContent } from "../utils/getAllContent";
import { sortPostsByDate } from "../utils/sortPostsByDate";
import { buildFeedItems } from "../utils/buildFeedItems";

// Readers poll this feed constantly and it carries full post bodies, so the
// whole archive would be re-downloaded on every change.
const MAIN_FEED_LIMIT = 30;

export async function GET() {
  const blog = await getAllContent();
  const latest = sortPostsByDate(blog).slice(0, MAIN_FEED_LIMIT);

  return rss({
    title: site.title,
    description: site.description,
    site: site.url,
    stylesheet: "/rss/pretty-feed.xsl",
    items: buildFeedItems(latest),
  });
}
