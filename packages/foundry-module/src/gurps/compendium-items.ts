/**
 * GURPS compendium entries: what the search index loads, how entries are filtered, and the
 * item schema notes. Plain functions over index entries, so they can be tested without Foundry.
 */

export interface GurpsItemFilters {
  /** Item type: equipment, feature, skill, spell, meleeAtk or rangedAtk. */
  itemType?: string;
  /** Controlling attribute of a skill or spell: ST, DX, IQ, HT, Will or Per. */
  attribute?: string;
  /** Difficulty of a skill or spell: E, A, H, VH or W (wildcard). */
  difficulty?: string;
}

/** Extra index fields to request, so filtering needs no full document load. */
export const GURPS_INDEX_FIELDS = [
  'system.ski.type',
  'system.ski.relativelevel',
  'system.spl.difficulty',
  'system.spl.relativelevel',
  'system.spl.class',
  'system.eqt.cost',
  'system.eqt.weight',
  'system.fea.points',
];

const ATTRIBUTES = ['ST', 'DX', 'IQ', 'HT', 'WILL', 'PER'];

function attributeOf(text: unknown): string | undefined {
  const word = /^[A-Za-z]+/.exec(String(text ?? '').trim())?.[0]?.toUpperCase();
  return word && ATTRIBUTES.includes(word) ? word : undefined;
}

function difficultyOf(text: unknown): string | undefined {
  return /\/\s*(E|A|H|VH|W)$/i.exec(String(text ?? '').trim())?.[1]?.toUpperCase();
}

/** The few facts about an entry that help pick it from a list of results. */
export function gurpsIndexDetails(entry: any): Record<string, unknown> {
  const system = entry?.system ?? {};
  const out: Record<string, unknown> = {};
  const set = (key: string, value: unknown): void => {
    if (value !== undefined && value !== null && value !== '') out[key] = value;
  };

  if (entry?.type === 'skill' || entry?.type === 'spell') {
    // GCS skills store type "SKILL" and only "DX-1" as the relative level, so their
    // difficulty is not recorded. GCA skills ("DX/A") and spells ("IQ/H") record both.
    const data = entry.type === 'skill' ? system.ski : system.spl;
    const code = entry.type === 'skill' ? data?.type : data?.difficulty;
    set(
      'attribute',
      attributeOf(difficultyOf(code) ? code : '') ?? attributeOf(data?.relativelevel)
    );
    set('difficulty', difficultyOf(code));
    if (entry.type === 'spell') set('class', data?.class);
  } else if (entry?.type === 'equipment') {
    set('cost', system.eqt?.cost);
    set('weight', system.eqt?.weight);
  } else if (entry?.type === 'feature') {
    set('points', system.fea?.points);
  }
  return out;
}

/**
 * Whether an index entry passes the filters. A skill or spell whose difficulty is not recorded
 * is kept (its details then have no `difficulty`), so a filter never silently hides it.
 */
export function matchesGurpsItemFilters(entry: any, filters: GurpsItemFilters): boolean {
  if (filters.itemType && entry?.type !== filters.itemType) return false;
  if (!filters.attribute && !filters.difficulty) return true;
  if (entry?.type !== 'skill' && entry?.type !== 'spell') return false;

  const details = gurpsIndexDetails(entry);
  if (filters.attribute && details.attribute !== filters.attribute.toUpperCase()) return false;
  if (
    filters.difficulty &&
    details.difficulty !== undefined &&
    details.difficulty !== filters.difficulty.toUpperCase()
  ) {
    return false;
  }
  return true;
}

/** Item schema notes for manage-world-items "describe". */
export function gurpsItemSchema(useFoundryItems: boolean): Record<string, unknown> {
  return {
    system: 'gurps',
    note: useFoundryItems
      ? 'gurps.use-foundry-items is on: actors hold these as embedded Items.'
      : 'gurps.use-foundry-items is off: actor traits, skills, spells, attacks and most gear are nested ' +
        'data under actor.system, not embedded Items. Read them with gurps-get-character.',
    itemTypes: {
      equipment: {
        data: 'system.eqt',
        fields: [
          'name',
          'notes',
          'pageref',
          'count',
          'weight',
          'cost',
          'techlevel',
          'legalityclass',
        ],
      },
      feature: {
        data: 'system.fea',
        meaning: 'advantage, disadvantage, perk or quirk',
        fields: ['name', 'notes', 'pageref', 'points', 'userdesc'],
      },
      skill: {
        data: 'system.ski',
        fields: ['name', 'notes', 'pageref', 'points', 'import', 'type', 'relativelevel', 'otf'],
      },
      spell: {
        data: 'system.spl',
        fields: [
          'name',
          'notes',
          'pageref',
          'points',
          'import',
          'class',
          'college',
          'cost',
          'maintain',
          'duration',
          'resist',
          'casttime',
          'difficulty',
          'otf',
        ],
      },
      meleeAtk: {
        data: 'system.mel',
        fields: ['name', 'mode', 'import', 'damage', 'st', 'reach', 'parry', 'block', 'otf'],
      },
      rangedAtk: {
        data: 'system.rng',
        fields: [
          'name',
          'mode',
          'import',
          'damage',
          'st',
          'acc',
          'range',
          'rof',
          'shots',
          'bulk',
          'rcl',
        ],
      },
    },
    linked:
      'equipment, feature, skill and spell also hold what they grant: system.melee, system.ranged, ' +
      'system.ads, system.skills, system.spells (objects keyed "00000", "00001", …) and system.bonuses ' +
      '(one bonus per line, e.g. "DR +2 *torso").',
  };
}
