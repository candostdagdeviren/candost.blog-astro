type SearchSource = {
  collection: string;
  id: string;
  data: { title: string; description?: string | null };
};

// Search is a client-only island, so Astro serializes its props into the page.
// Passing whole entries ships every post's body in the HTML; keep only the
// fields Search matches on and links with.
export const toSearchEntries = (entries: SearchSource[]): SearchSource[] =>
  entries.map(({ collection, id, data }) => ({
    collection,
    id,
    data: { title: data.title, description: data.description },
  }));
