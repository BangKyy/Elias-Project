// The research topics Elias counts on OpenAlex (docs/MVP.md, OpenAlex),
// curated in code and never written or translated by a model. Only `query`
// ever leaves for OpenAlex, never anything about a brand or a user (DM-5,
// BR-7). An Education or Technology trend selects a topic when a tag or its
// claim names one of `names` as whole words. A starting list for the content
// team. No imports: the tests and the refresh job read it.
//
// `search` matches loosely and reads full text too, so a plain query
// overcounts. Checked live on 2 Dec 2026 (12 months): quotes make it a phrase
// ("online learning" 893,266 loose, 93,593 quoted), so multi-word queries are
// quoted. The short word "AI" barely narrows a phrase ("generative AI" 414,197
// against "generative artificial intelligence" 136,921), so it is spelled out
// where it can be. Even quoted, a count is works that mention the topic.

export type OpenAlexTopic = {
  id: string;
  /** The topic as a line names it, after "topik" */
  label: string;
  /** The OpenAlex `search` string */
  query: string;
  /** The brand category whose cards may carry this line */
  category: 'education' | 'technology';
  /** What Elias's trends call it, lowercase, whole words */
  names: string[];
};

export const OPENALEX_TOPICS: OpenAlexTopic[] = [
  {
    id: 'generative-ai',
    label: 'AI generatif',
    query: '"generative artificial intelligence"',
    category: 'technology',
    names: ['ai generatif', 'generative ai', 'chatgpt', 'llm', 'large language model'],
  },
  { id: 'ai-agents', label: 'AI agent', query: '"AI agent" OR "AI agents"', category: 'technology', names: ['ai agent', 'ai agents', 'agentic ai'] },
  { id: 'cybersecurity', label: 'keamanan siber', query: 'cybersecurity', category: 'technology', names: ['keamanan siber', 'cybersecurity', 'serangan siber'] },
  {
    id: 'ai-in-education',
    label: 'AI dalam pendidikan',
    query: '"artificial intelligence in education"',
    category: 'education',
    names: ['ai pendidikan', 'ai di sekolah', 'ai untuk guru', 'ai dalam pendidikan', 'chatgpt pendidikan'],
  },
  { id: 'online-learning', label: 'pembelajaran daring', query: '"online learning"', category: 'education', names: ['pembelajaran daring', 'belajar online', 'e learning', 'kelas online'] },
];
