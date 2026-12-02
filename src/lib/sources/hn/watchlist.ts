// The tech topics Elias follows on Hacker News (docs/MVP.md, Hacker News),
// curated in code and never written or translated by a model. Only `query`
// ever leaves for HN, never anything about a brand or a user (DM-5, BR-7).
// A Technology trend matches a topic when a tag or its claim names one of
// `names` as whole words; HN stories match when their title holds one of
// `terms` as whole words. Short or ambiguous words (a bare "ai", "rust",
// "gemini" the zodiac sign) stay out. No imports: the tests and the snapshot
// job read it.

export type HnTopic = {
  id: string;
  /** The topic as a line names it */
  label: string;
  /** The Algolia search_by_date query */
  query: string;
  /** What Elias's trends call it (Indonesian text uses the same product names) */
  names: string[];
  /** What HN titles call it */
  terms: string[];
};

export const HN_TOPICS: HnTopic[] = [
  { id: 'openai', label: 'OpenAI dan ChatGPT', query: 'OpenAI', names: ['openai', 'chatgpt'], terms: ['OpenAI', 'ChatGPT'] },
  { id: 'anthropic', label: 'Anthropic dan Claude', query: 'Anthropic', names: ['anthropic', 'claude ai'], terms: ['Anthropic', 'Claude'] },
  { id: 'gemini', label: 'Google Gemini', query: 'Gemini', names: ['google gemini', 'gemini ai'], terms: ['Gemini'] },
  { id: 'deepseek', label: 'DeepSeek', query: 'DeepSeek', names: ['deepseek'], terms: ['DeepSeek'] },
  { id: 'ai-agents', label: 'AI agent', query: 'AI agents', names: ['ai agent', 'ai agents', 'agentic ai'], terms: ['AI agent', 'AI agents', 'agentic'] },
  { id: 'nvidia', label: 'Nvidia', query: 'Nvidia', names: ['nvidia'], terms: ['Nvidia'] },
  { id: 'iphone', label: 'iPhone', query: 'iPhone', names: ['iphone'], terms: ['iPhone'] },
];
