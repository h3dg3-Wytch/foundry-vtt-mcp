/**
 * Read-only views of a GURPS (gurps system, "GGA") actor.
 *
 * Targets the nested-object data model used when the world setting
 * `gurps.use-foundry-items` is off: lists live under `actor.system` as objects keyed
 * "00000", "00001", …, and entries nest through a `contains` object of the same shape.
 *
 * Plain functions over plain data, so they can be tested against saved actor JSON.
 */

type Keyed = Record<string, any> | null | undefined;

/** A list entry flattened out of its keyed (and possibly nested) parent. */
interface FlatEntry {
  /** Dotted path under `system`, e.g. "ads.00004.contains.00001". */
  path: string;
  /** Name of the container this entry sits in, if any. */
  container?: string;
  entry: any;
}

/** Lists that `findGurpsEntries` searches, and where each lives under `system`. */
export const GURPS_ENTRY_CATEGORIES = {
  traits: ['ads'],
  skills: ['skills'],
  spells: ['spells'],
  melee: ['melee'],
  ranged: ['ranged'],
  equipment: ['equipment.carried', 'equipment.other'],
  notes: ['notes'],
} as const;

export type GurpsEntryCategory = keyof typeof GURPS_ENTRY_CATEGORIES;

const ATTRIBUTE_KEYS = ['ST', 'DX', 'IQ', 'HT', 'WILL', 'PER'] as const;

export function toNumber(value: unknown): number | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

/** Round away float noise from summed or derived weights (0.09999999999999999 → 0.1). */
export function toWeight(value: unknown): number | undefined {
  const n = toNumber(value);
  return n === undefined ? undefined : Math.round(n * 1000) / 1000;
}

/** Drop keys whose value is undefined or an empty string, to keep tool output small. */
export function compact<T extends Record<string, any>>(obj: T): Partial<T> {
  const out: Record<string, any> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined && value !== '') out[key] = value;
  }
  return out as Partial<T>;
}

export function getPath(root: any, path: string): any {
  return path.split('.').reduce((node, key) => (node == null ? undefined : node[key]), root);
}

/**
 * Flatten a keyed list depth-first, in key order, following `contains` and `collapsed` (where
 * the system moves a container's contents when it is folded up on the sheet).
 */
function flatten(list: Keyed, basePath: string, container?: string): FlatEntry[] {
  if (!list || typeof list !== 'object') return [];
  const out: FlatEntry[] = [];
  for (const key of Object.keys(list).sort()) {
    const entry = list[key];
    if (!entry || typeof entry !== 'object') continue;
    const path = `${basePath}.${key}`;
    out.push(container ? { path, container, entry } : { path, entry });
    out.push(...flatten(entry.contains, `${path}.contains`, entry.name));
    out.push(...flatten(entry.collapsed, `${path}.collapsed`, entry.name));
  }
  return out;
}

function flattenCategory(system: any, category: GurpsEntryCategory): FlatEntry[] {
  return GURPS_ENTRY_CATEGORIES[category].flatMap(path => flatten(getPath(system, path), path));
}

function pool(value: any): { value: number; max: number } | undefined {
  const max = toNumber(value?.max);
  if (!max) return undefined;
  return { value: toNumber(value?.value) ?? max, max };
}

/**
 * The level flagged current. Unless the world turns on `gurps.automatic-encumbrance`, that
 * flag is whatever was imported or clicked on the sheet, so `carriedWeight` (the system's
 * live sum of carried equipment) is reported alongside it.
 */
function currentEncumbrance(system: any) {
  const levels: any[] = Object.values(system.encumbrance ?? {});
  const current = levels.find(level => level?.current) ?? levels[0];
  if (!current) return undefined;
  return compact({
    level: toNumber(current.level),
    move: toNumber(current.move),
    dodge: toNumber(current.dodge),
    maxWeight: current.weight,
    carriedWeight: toWeight(system.eqtsummary?.eqtlbs),
  });
}

/**
 * Active conditions and the current maneuver, which GURPS stores as ActiveEffects. The posture
 * effect is left out because `posture` reports it. `id` is what toggle-token-condition takes;
 * effects that are not a status (a temporary bonus, say) have only a name.
 */
function activeEffects(actor: any, localize: (key: string) => string) {
  const conditions: { id?: string; name: string }[] = [];
  let maneuver: string | undefined;
  for (const effect of Array.from<any>(actor?.effects ?? [])) {
    if (effect.disabled) continue;
    const id = Array.from<string>(effect.statuses ?? [])[0];
    const gurps = effect.flags?.gurps;
    const name = localize(String(effect.name ?? id ?? ''));
    if (id === 'maneuver') maneuver = name || gurps?.name;
    else if (gurps?.effect?.type !== 'posture') conditions.push(id ? { id, name } : { name });
  }
  return { conditions, maneuver };
}

/**
 * Compact summary of a GURPS actor: stats, pools, defenses, conditions and the name/level of
 * every list entry. Detail for one entry comes from `findGurpsEntries`. `localize` translates
 * effect names, which the system may store as i18n keys.
 */
export function summarizeGurpsActor(actor: any, localize: (key: string) => string = key => key) {
  const system = actor?.system ?? {};
  const { conditions, maneuver } = activeEffects(actor, localize);

  const attributes: Record<string, number | undefined> = {};
  for (const key of ATTRIBUTE_KEYS) attributes[key] = toNumber(system.attributes?.[key]?.value);

  const trackers = flatten(system.additionalresources?.tracker, 'additionalresources.tracker').map(
    ({ entry }) =>
      compact({
        name: entry.name,
        alias: entry.alias,
        value: toNumber(entry.value),
        max: toNumber(entry.max),
        min: toNumber(entry.min),
      })
  );

  const reactions = [
    ...Object.values(system.reactions ?? {}),
    ...Object.values(system.conditionalmods ?? {}),
  ].map((mod: any) => `${mod.modifier >= 0 ? '+' : ''}${mod.modifier} ${mod.situation}`.trim());

  return compact({
    id: actor?.id ?? actor?._id,
    name: actor?.name,
    type: actor?.type,
    isToken: actor?.isToken || undefined,
    attributes,
    pools: compact({ HP: pool(system.HP), FP: pool(system.FP), QP: pool(system.QP) }),
    basicSpeed: toNumber(system.basicspeed?.value),
    basicMove: toNumber(system.basicmove?.value),
    move: toNumber(system.currentmove),
    dodge: toNumber(system.currentdodge),
    damage: compact({ thrust: system.thrust, swing: system.swing }),
    encumbrance: currentEncumbrance(system),
    posture: system.conditions?.posture,
    maneuver,
    conditions,
    hitLocations: flatten(system.hitlocations, 'hitlocations').map(({ entry }) =>
      compact({
        where: entry.where,
        roll: entry.roll,
        penalty: toNumber(entry.penalty),
        dr: toNumber(entry.dr) ?? entry.dr,
      })
    ),
    trackers,
    reactions,
    traits: flattenCategory(system, 'traits').map(({ entry, container }) =>
      compact({ name: entry.name, points: toNumber(entry.points), container })
    ),
    skills: flattenCategory(system, 'skills').map(({ entry, container }) =>
      compact({
        name: entry.name,
        level: toNumber(entry.level) ?? toNumber(entry.import),
        relative: entry.relativelevel,
        container,
      })
    ),
    spells: flattenCategory(system, 'spells').map(({ entry, container }) =>
      compact({
        name: entry.name,
        level: toNumber(entry.level) ?? toNumber(entry.import),
        cost: entry.cost,
        container,
      })
    ),
    melee: flattenCategory(system, 'melee').map(({ entry }) =>
      compact({
        name: entry.name,
        mode: entry.mode,
        level: toNumber(entry.level) ?? toNumber(entry.import),
        damage: entry.damage,
        reach: entry.reach,
        parry: entry.parry,
        block: entry.block,
      })
    ),
    ranged: flattenCategory(system, 'ranged').map(({ entry }) =>
      compact({
        name: entry.name,
        mode: entry.mode,
        level: toNumber(entry.level) ?? toNumber(entry.import),
        damage: entry.damage,
        acc: entry.acc,
        range: entry.range,
        rof: entry.rof,
        shots: entry.shots,
      })
    ),
    equipment: flattenCategory(system, 'equipment').map(({ path, entry, container }) =>
      compact({
        name: entry.name,
        count: toNumber(entry.count),
        weight: toWeight(entry.weight),
        equipped: entry.equipped || undefined,
        carried: path.startsWith('equipment.carried'),
        container,
      })
    ),
    totalPoints: toNumber(system.totalpoints?.total),
  });
}

export interface GurpsEntryMatch {
  category: GurpsEntryCategory;
  path: string;
  container?: string;
  entry: any;
}

/** Every list entry, nested ones included, optionally from one category only. */
export function allGurpsEntries(actor: any, category?: GurpsEntryCategory): GurpsEntryMatch[] {
  const system = actor?.system ?? {};
  const categories = category
    ? [category]
    : (Object.keys(GURPS_ENTRY_CATEGORIES) as GurpsEntryCategory[]);
  return categories.flatMap(cat =>
    flattenCategory(system, cat).map(flat => ({ category: cat, ...flat }))
  );
}

/**
 * Find list entries by name (case-insensitive) or by dotted path / uuid.
 * Exact name matches win over partial ones; one name often matches several entries
 * (a Broadsword skill, its melee modes and the equipment item), so all are returned.
 */
export function findGurpsEntries(
  actor: any,
  query: string,
  category?: GurpsEntryCategory,
  limit = 10
): GurpsEntryMatch[] {
  const all = allGurpsEntries(actor, category);

  const needle = query.trim().toLowerCase();
  const byId = all.filter(m => m.path === query.trim() || (m.entry.uuid && m.entry.uuid === query));
  if (byId.length > 0) return byId.slice(0, limit);

  const nameOf = (m: GurpsEntryMatch) => String(m.entry.name ?? m.entry.notes ?? '').toLowerCase();
  const exact = all.filter(m => nameOf(m) === needle);
  const matches = exact.length > 0 ? exact : all.filter(m => nameOf(m).includes(needle));
  return matches.slice(0, limit);
}
