/**
 * GURPS compendium filters. GURPS has no Challenge Rating or level, so these filter items
 * (skills, spells, traits, gear) rather than creatures. The bridge module does the matching for
 * search-compendium (foundry-module/src/gurps/compendium-items.ts).
 */

import { z } from 'zod';

export const GurpsItemTypes = [
  'equipment',
  'feature',
  'skill',
  'spell',
  'meleeAtk',
  'rangedAtk',
] as const;
export const GurpsAttributes = ['ST', 'DX', 'IQ', 'HT', 'Will', 'Per'] as const;
export const GurpsDifficulties = ['E', 'A', 'H', 'VH', 'W'] as const;

export const GurpsFiltersSchema = z.object({
  itemType: z.enum(GurpsItemTypes).optional(),
  attribute: z.enum(GurpsAttributes).optional(),
  difficulty: z.enum(GurpsDifficulties).optional(),
});

export type GurpsFilters = z.infer<typeof GurpsFiltersSchema>;

export function describeGurpsFilters(filters: {
  itemType?: string | undefined;
  attribute?: string | undefined;
  difficulty?: string | undefined;
}): string {
  const parts: string[] = [];
  if (filters.itemType) parts.push(filters.itemType);
  if (filters.attribute) parts.push(`attribute ${filters.attribute}`);
  if (filters.difficulty) parts.push(`difficulty ${filters.difficulty}`);
  return parts.length > 0 ? parts.join(', ') : 'no filters';
}
