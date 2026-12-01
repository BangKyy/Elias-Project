// Elias's 15 brand categories (src/lib/brandCategories.ts) to Pinterest Trends
// `interests` (./config INTERESTS). Curated in code, never by a model, and
// never translated: a card is weighed against the keywords of the interests
// its brand categories map to. A category with no entry gets no Pinterest
// signal. The starting point is the interest list in the Pinterest task brief
// (beauty, fashion, food and drinks, art, education, DIY and crafts,
// architecture, animals, event planning); the content team owns the final
// list. Pinterest has no single "fashion" interest, so fashion maps to the
// women's and men's ones, and nothing maps to "animals" (no pet category yet).
// Type-only imports: scripts/pinterest.test.mjs loads this file directly.

import type { BrandCategory } from '../../brandCategories';
import type { Interest } from './config';

export const PINTEREST_INTERESTS: Partial<Record<BrandCategory, readonly Interest[]>> = {
  beauty: ['beauty'],
  fashion: ['womens_fashion', 'mens_fashion'],
  food_beverage: ['food_and_drinks'],
  health_wellness: ['health'],
  sports: ['sport'],
  arts: ['art', 'design', 'diy_and_crafts'],
  entertainment: ['entertainment', 'event_planning'],
  technology: ['electronics'],
  education: ['education'],
  travel: ['travel'],
  home_living: ['home_decor', 'architecture'],
  automotive: ['vehicles'],
  finance: ['finance'],
  parenting: ['parenting', 'childrens_fashion'],
  // politics: no Pinterest interest
};
