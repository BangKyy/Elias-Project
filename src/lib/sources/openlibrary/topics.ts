// The Arts topics Elias counts on Open Library (docs/MVP.md, Open Library),
// curated in code and never written or translated by a model. Only `query`
// ever leaves for Open Library, never anything about a brand or a user (DM-5,
// BR-7). An Arts trend selects a topic when a tag or its claim names one of
// `names` as whole words.
//
// The prompt meant to share Europeana's Arts topic map and topic ids, but
// Europeana was never integrated, so this map starts here, seeded with one
// example entry. The content team adds real topics, each query tried by hand
// on openlibrary.org first; reuse these ids if Europeana is added later.
// No imports: the tests and the jobs read it.

export type OpenLibraryTopic = {
  /** Stable id, shared with any future Arts source */
  topicId: string;
  /** The topic as a line names it, after "tentang" */
  labelId: string;
  /** The Open Library search q, before Elias adds a scope or measure clause */
  query: string;
  /** What Elias's trends call it, lowercase, whole words */
  names: string[];
};

export const OPENLIBRARY_TOPICS: OpenLibraryTopic[] = [{ topicId: 'batik', labelId: 'batik', query: 'batik', names: ['batik'] }];
