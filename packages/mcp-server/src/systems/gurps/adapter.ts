/**
 * GURPS (GURPS 4e Game Aid, system id "gurps") adapter.
 *
 * Gives the generic tools a basic view of a GURPS actor and describes its data layout. The full
 * character view is gurps-get-character, which reads the actor inside Foundry.
 */

import type { SystemAdapter, SystemCreatureIndex, SystemMetadata } from '../types.js';
import { GurpsFiltersSchema, describeGurpsFilters } from './filters.js';

const ATTRIBUTES = ['ST', 'DX', 'IQ', 'HT', 'WILL', 'PER'] as const;

/** Where each item type keeps its own data under `system`. */
const ITEM_DATA_KEYS: Record<string, string> = {
  equipment: 'eqt',
  feature: 'fea',
  skill: 'ski',
  spell: 'spl',
  meleeAtk: 'mel',
  rangedAtk: 'rng',
};

const ITEM_DETAIL_FIELDS = [
  'notes',
  'pageref',
  'points',
  'import',
  'level',
  'relativelevel',
  'difficulty',
  'class',
  'college',
  'mode',
  'damage',
  'reach',
  'parry',
  'block',
  'acc',
  'range',
  'rof',
  'shots',
  'count',
  'weight',
  'cost',
  'techlevel',
];

function toNumber(value: unknown): number | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

function compact(obj: Record<string, any>): Record<string, any> {
  return Object.fromEntries(
    Object.entries(obj).filter(([, value]) => value !== undefined && value !== null && value !== '')
  );
}

function pool(data: any): { current: number; max: number } | undefined {
  const current = toNumber(data?.value);
  const max = toNumber(data?.max);
  return current === undefined || max === undefined ? undefined : { current, max };
}

export class GurpsAdapter implements SystemAdapter {
  getMetadata(): SystemMetadata {
    return {
      id: 'gurps',
      name: 'gurps',
      displayName: 'GURPS 4th Edition',
      version: '1.0.0',
      description:
        'GURPS 4e Game Aid: attributes, HP/FP, defenses and item filters. ' +
        'Use the gurps-* tools for full characters, rolls, damage, pools and edits.',
      supportedFeatures: {
        creatureIndex: false, // GURPS has no Challenge Rating or level to index creatures by
        characterStats: true,
        spellcasting: false,
        powerLevel: false,
      },
    };
  }

  canHandle(systemId: string): boolean {
    return systemId.toLowerCase() === 'gurps';
  }

  extractCreatureData(): null {
    return null;
  }

  getFilterSchema() {
    return GurpsFiltersSchema;
  }

  matchesFilters(entry: SystemCreatureIndex, filters: Record<string, any>): boolean {
    const parsed = GurpsFiltersSchema.safeParse(filters);
    if (!parsed.success) return false;
    const { itemType, attribute, difficulty } = parsed.data;
    const data = entry.systemData ?? {};
    if (itemType && entry.type !== itemType) return false;
    if (attribute && data.attribute !== attribute.toUpperCase()) return false;
    if (difficulty && data.difficulty !== undefined && data.difficulty !== difficulty) return false;
    return true;
  }

  getDataPaths(): Record<string, string | null> {
    return {
      attributes: 'system.attributes',
      hitPoints: 'system.HP',
      fatiguePoints: 'system.FP',
      basicSpeed: 'system.basicspeed.value',
      basicMove: 'system.basicmove.value',
      move: 'system.currentmove',
      dodge: 'system.currentdodge',
      encumbrance: 'system.encumbrance',
      hitLocations: 'system.hitlocations',
      posture: 'system.conditions.posture',
      trackers: 'system.additionalresources.tracker',
      traits: 'system.ads',
      skills: 'system.skills',
      spells: 'system.spells',
      melee: 'system.melee',
      ranged: 'system.ranged',
      equipment: 'system.equipment.carried',

      // Not GURPS concepts
      challengeRating: null,
      level: null,
      creatureType: null,
      alignment: null,
      armorClass: null,
      rarity: null,
    };
  }

  formatCreatureForList(creature: SystemCreatureIndex): any {
    return {
      id: creature.id,
      name: creature.name,
      type: creature.type,
      pack: { id: creature.packName, label: creature.packLabel },
      ...(creature.img ? { hasImage: true } : {}),
    };
  }

  formatCreatureForDetails(creature: SystemCreatureIndex): any {
    return {
      ...this.formatCreatureForList(creature),
      detailedStats: creature.systemData ?? {},
      ...(creature.img ? { img: creature.img } : {}),
    };
  }

  describeFilters(filters: Record<string, any>): string {
    const parsed = GurpsFiltersSchema.safeParse(filters);
    return parsed.success ? describeGurpsFilters(parsed.data) : 'invalid filters';
  }

  getPowerLevel(): undefined {
    return undefined;
  }

  extractCharacterStats(actorData: any): any {
    const system = actorData?.system ?? {};
    const attributes: Record<string, number> = {};
    for (const key of ATTRIBUTES) {
      const value = toNumber(system.attributes?.[key]?.value);
      if (value !== undefined) attributes[key] = value;
    }
    return compact({
      attributes,
      fatiguePoints: pool(system.FP),
      basicSpeed: toNumber(system.basicspeed?.value),
      basicMove: toNumber(system.basicmove?.value),
      move: toNumber(system.currentmove),
      dodge: toNumber(system.currentdodge),
      posture: system.conditions?.posture,
      note: 'Use gurps-get-character for traits, skills, spells, attacks, equipment and trackers.',
    });
  }

  extractBasicInfo(actorData: any): any {
    return compact({ hitPoints: pool(actorData?.system?.HP) });
  }

  /** The item's own fields (points, damage, weight, …) without its empty ones. */
  formatItemDetails(item: any): Record<string, any> {
    const data = item?.system?.[ITEM_DATA_KEYS[item?.type] ?? ''];
    if (!data) return {};
    return compact(Object.fromEntries(ITEM_DETAIL_FIELDS.map(field => [field, data[field]])));
  }

  describeActorSchema(): string {
    return [
      '=== GURPS (gurps system) Actor Schema Reference ===',
      '',
      'PREFER THE gurps-* TOOLS: gurps-get-character and gurps-get-entry to read, gurps-roll,',
      '  gurps-apply-damage and gurps-adjust-pools (HP, FP, trackers) to act, gurps-update-actor,',
      '  gurps-add-entries and gurps-remove-entries to edit.',
      '',
      'ACTOR TYPES: character, enemy (the NPC type). Same data layout for both.',
      '',
      'ITEM TYPES: equipment, feature (advantages, disadvantages, perks, quirks), skill, spell,',
      '  meleeAtk, rangedAtk. Field names: manage-world-items action "describe".',
      '',
      'TWO DATA MODELS, by the world setting gurps.use-foundry-items:',
      '  off (default): lists are nested objects under actor.system and actor.items is mostly empty.',
      '  on: lists are embedded Items. The gurps-* tools target the "off" layout.',
      '',
      'FIELD PATHS (under actor.system):',
      '  attributes.{ST,DX,IQ,HT,WILL,PER}   { value, import, points }',
      '                                      value is recalculated from import on load: write import',
      '  HP, FP                              { value, min, max, points }',
      '  basicspeed.value, basicmove.value   Basic Speed and Move (strings)',
      '  currentmove, currentdodge           derived: do not write',
      '  encumbrance                         keyed list; current: true marks the active level',
      '  hitlocations                        keyed list: where, roll, penalty, dr',
      '  conditions.posture                  set with toggle-token-condition, not by hand',
      '  ads                                 traits: name, points, notes, pageref, contains',
      '  skills, spells                      name, import (level), points, relativelevel, notes',
      '  melee, ranged                       name, mode, import (level), damage, reach or range',
      '  equipment.carried, equipment.other  name, count, weight, cost, equipped, contains',
      '  additionalresources.tracker         resource trackers: name, alias, value, min, max',
      '',
      'KEYED LISTS are objects keyed "00000", "00001", … (not arrays); entries nest under "contains".',
      '',
      'UPDATES: manage-actors "update" merges into nested data, so send only the fields to change;',
      '  use the same zero-padded key to change a list entry. GCS is the character builder: the next',
      '  GCS import can overwrite changes made in Foundry.',
    ].join('\n');
  }
}
