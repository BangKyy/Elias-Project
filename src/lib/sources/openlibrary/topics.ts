// The Arts topics Elias counts on Open Library (docs/MVP.md, Open Library),
// curated in code and never written or translated by a model. Only `query`
// ever leaves for Open Library, never anything about a brand or a user (DM-5,
// BR-7). An Arts trend selects a topic when a tag or its claim names one of
// `names` as whole words.
//
// The prompt meant to share Europeana's Arts topic map and topic ids, but
// Europeana was never integrated, so this map starts here; reuse these ids if
// Europeana is added later. Every query was tried by hand on openlibrary.org
// (9 Dec 2026) with samples of the works it matches, and kept only when they
// were about the topic. Plain words where Indonesian titles carry the topic;
// `title:` where the word is also a name (Mel Tari). Not added, and why:
// keris (also Keri's War and the author Keris Mas; `subject:krises` stems to
// "crisis"), anime (`subject:anime` stems to "animal"), k-pop (22 works by
// subject, notebooks by keyword), dangdut, keroncong, angklung (under
// OPENLIBRARY_MIN_TOTAL). Every new query is checked the same way first.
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

// Counts on 9 Dec 2026 (works, of which with an Indonesian edition) in each comment
export const OPENLIBRARY_TOPICS: OpenLibraryTopic[] = [
  // 991, 278
  { topicId: 'batik', labelId: 'batik', query: 'batik', names: ['batik'] },
  // 877, 546
  { topicId: 'wayang', labelId: 'wayang', query: 'wayang', names: ['wayang', 'dalang'] },
  // 291, 164
  { topicId: 'gamelan', labelId: 'gamelan dan karawitan', query: 'title:karawitan OR gamelan', names: ['gamelan', 'karawitan'] },
  // 158, 120
  { topicId: 'tenun', labelId: 'tenun dan songket', query: 'tenun OR songket', names: ['tenun', 'songket'] },
  // 1,116, 467
  { topicId: 'tari', labelId: 'seni tari', query: 'title:tari OR title:tarian', names: ['tari', 'tarian', 'seni tari'] },
  // 423, 219
  { topicId: 'seni_lukis', labelId: 'seni lukis', query: 'lukisan OR "seni lukis"', names: ['lukisan', 'seni lukis', 'pelukis'] },
  // 1,910, 1,182
  { topicId: 'puisi', labelId: 'puisi', query: 'puisi', names: ['puisi'] },
  // 681, 14
  { topicId: 'kaligrafi', labelId: 'kaligrafi', query: 'kaligrafi OR subject:"islamic calligraphy"', names: ['kaligrafi'] },
  // 15,641, 14
  { topicId: 'manga', labelId: 'manga', query: 'subject:"manga"', names: ['manga'] },
];
