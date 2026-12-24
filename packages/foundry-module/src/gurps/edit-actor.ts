/**
 * GURPS edits: change an actor's attributes, trackers, notes and portrait, and add or remove
 * list entries. Works on the nested-object data model (`gurps.use-foundry-items` off) and calls
 * the system's own actor methods where it has them.
 *
 * What a GCS re-import does to these edits (module/actor/actor-importer.js, 0.18.23): attributes,
 * HP and FP maximums, traits, skills, spells and attacks are replaced; equipment and notes with
 * `save: true` and all trackers are kept.
 */
import {
  allGurpsEntries,
  compact,
  findGurpsEntries,
  getPath,
  GURPS_ENTRY_CATEGORIES,
  toNumber,
  toWeight,
  type GurpsEntryCategory,
  type GurpsEntryMatch,
} from './character-reader.js';
import { checkTrackerValue } from './play-actions.js';

/** What the edits need from Foundry besides the actor. */
export interface GurpsEditContext {
  /** Read a `gurps` world setting; undefined when it does not exist. */
  setting: (key: string) => unknown;
  /** Resolve a document uuid ("Compendium.pack.Item.id"). */
  fromUuid: (uuid: string) => Promise<any>;
  randomId: () => string;
}

/** A problem with the request, found before anything was written. */
export class GurpsEditError extends Error {}

// ---------------------------------------------------------------------------
// Skill and spell levels
// ---------------------------------------------------------------------------

const ATTRIBUTE_LABELS: Record<string, string> = {
  ST: 'ST',
  DX: 'DX',
  IQ: 'IQ',
  HT: 'HT',
  WILL: 'Will',
  PER: 'Per',
};

const DIFFICULTY_BASE: Record<string, number> = { E: 0, A: -1, H: -2, VH: -3, W: -3 };

/**
 * Level relative to the attribute for points spent (B170). A wildcard skill costs three times as
 * much as a Very Hard one. Undefined below one point: the skill is used at default.
 */
export function relativeLevelForPoints(difficulty: string, points: number): number | undefined {
  const base = DIFFICULTY_BASE[difficulty.toUpperCase()];
  const spent = Math.floor(difficulty.toUpperCase() === 'W' ? points / 3 : points);
  if (base === undefined || spent < 1) return undefined;
  if (spent < 2) return base;
  if (spent < 4) return base + 1;
  return base + 1 + Math.floor(spent / 4);
}

/** "DX/A" → DX, A. */
function parseDifficulty(code: unknown): { attribute: string; difficulty: string } | undefined {
  const m = /^\s*(ST|DX|IQ|HT|Will|Per)\s*\/\s*(E|A|H|VH|W)\s*$/i.exec(String(code ?? ''));
  return m ? { attribute: m[1].toUpperCase(), difficulty: m[2].toUpperCase() } : undefined;
}

/** "DX+1" or "DX" → DX, 1 or 0. */
function parseRelative(text: unknown): { attribute: string; offset: number } | undefined {
  const m = /^\s*(ST|DX|IQ|HT|Will|Per)\s*([+-]\s*\d+)?\s*$/i.exec(String(text ?? ''));
  if (!m) return undefined;
  return { attribute: m[1].toUpperCase(), offset: Number((m[2] ?? '0').replace(/\s/g, '')) };
}

function relativeText(attribute: string, offset: number): string {
  return `${ATTRIBUTE_LABELS[attribute]}${offset < 0 ? '' : '+'}${offset}`;
}

/** The stored attribute. Not `value`: the system adds item bonuses to skills separately. */
function attributeScore(system: any, attribute: string): number | undefined {
  return toNumber(system.attributes?.[attribute]?.import);
}

/** Unlimited Magery, which adds to every spell. Limited forms ("One College") are not counted. */
function mageryLevel(system: any): number {
  const levels = allGurpsEntries({ system }, 'traits').map(m =>
    Number(/^Magery\s+(\d+)$/i.exec(String(m.entry.name ?? '').trim())?.[1] ?? 0)
  );
  return Math.max(0, ...levels);
}

// ---------------------------------------------------------------------------
// Adding entries
// ---------------------------------------------------------------------------

export type GurpsAddCategory = Exclude<GurpsEntryCategory, 'notes'>;

export interface GurpsNewEntry {
  /** Item to copy, "Compendium.<pack>.Item.<id>"; its type then decides the category. */
  uuid?: string;
  category?: GurpsAddCategory;
  [field: string]: unknown;
}

/** Tool field → stored field, per category. */
const COMMON_FIELDS = { name: 'name', notes: 'notes', pageRef: 'pageref' };
const ATTACK_FIELDS = {
  ...COMMON_FIELDS,
  mode: 'mode',
  level: 'import',
  relativeLevel: '',
  damage: 'damage',
  st: 'st',
};
const LEARNED_FIELDS = {
  ...COMMON_FIELDS,
  points: 'points',
  level: 'import',
  relativeLevel: 'relativelevel',
};
const FIELDS: Record<GurpsAddCategory, Record<string, string>> = {
  traits: { ...COMMON_FIELDS, points: 'points', level: 'level' },
  skills: { ...LEARNED_FIELDS, difficulty: 'type' },
  spells: {
    ...LEARNED_FIELDS,
    difficulty: 'difficulty',
    class: 'class',
    college: 'college',
    cost: 'cost',
    maintain: 'maintain',
    duration: 'duration',
    castTime: 'casttime',
    resist: 'resist',
  },
  melee: { ...ATTACK_FIELDS, reach: 'reach', parry: 'parry', block: 'block' },
  ranged: {
    ...ATTACK_FIELDS,
    acc: 'acc',
    range: 'range',
    rof: 'rof',
    shots: 'shots',
    rcl: 'rcl',
    bulk: 'bulk',
  },
  equipment: {
    ...COMMON_FIELDS,
    count: 'count',
    weight: 'weight',
    cost: 'cost',
    equipped: 'equipped',
    carried: 'carried',
    techLevel: 'techlevel',
    legalityClass: 'legalityclass',
    uses: 'uses',
    maxUses: 'maxuses',
  },
};

/** Blank entries, with the fields the system's own classes (actor-components.js) give them. */
const BASE = {
  name: '',
  notes: '',
  pageref: '',
  contains: {},
  parentuuid: '',
  originalName: '',
  itemid: '',
  itemInfo: {},
  itemModifiers: '',
  modifierTags: '',
  addToQuickRoll: false,
};
const ATTACK = {
  ...BASE,
  import: '',
  damage: '',
  st: '',
  mode: '',
  level: '',
  extraAttacks: 0,
  consumeAction: true,
};
const BLANKS: Record<GurpsAddCategory, Record<string, unknown>> = {
  traits: { ...BASE, points: 0, fromItem: '', userdesc: '', note: '' },
  skills: {
    ...BASE,
    points: 0,
    fromItem: '',
    import: '',
    level: 0,
    type: '',
    relativelevel: '',
    consumeAction: false,
  },
  spells: {
    ...BASE,
    points: 0,
    fromItem: '',
    import: '',
    level: 0,
    class: '',
    college: '',
    cost: '',
    maintain: '',
    duration: '',
    resist: '',
    casttime: '',
    difficulty: '',
    relativelevel: '',
    consumeAction: true,
  },
  melee: {
    ...ATTACK,
    weight: '',
    techlevel: '',
    cost: '',
    reach: '',
    parry: '',
    block: '',
    baseParryPenalty: -4,
  },
  ranged: {
    ...ATTACK,
    bulk: '',
    legalityclass: '',
    ammo: '',
    acc: '',
    range: '',
    rof: '',
    shots: '',
    rcl: '',
    halfd: '',
    max: '',
  },
  equipment: {
    ...BASE,
    count: 1,
    cost: 0,
    weight: 0,
    equipped: false,
    carried: true,
    location: '',
    techlevel: '',
    legalityclass: '',
    categories: '',
    costsum: 0,
    weightsum: 0,
    uses: '',
    maxuses: '',
    ignoreImportQty: false,
    originalCount: '',
    collapsed: {},
  },
};

/** Item type → where the entry goes, and where the item keeps its data. */
const ITEM_TYPES: Record<string, { category: GurpsAddCategory; dataKey: string }> = {
  equipment: { category: 'equipment', dataKey: 'eqt' },
  feature: { category: 'traits', dataKey: 'fea' },
  skill: { category: 'skills', dataKey: 'ski' },
  spell: { category: 'spells', dataKey: 'spl' },
  meleeAtk: { category: 'melee', dataKey: 'mel' },
  rangedAtk: { category: 'ranged', dataKey: 'rng' },
};

/** Lists an item can carry along (a Claws trait with its attack), by their key on the item. */
const ATTACHED: Record<string, GurpsAddCategory> = {
  melee: 'melee',
  ranged: 'ranged',
  ads: 'traits',
  skills: 'skills',
  spells: 'spells',
};

const KEPT_ON_REIMPORT: GurpsEntryCategory[] = ['equipment', 'notes'];

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

function nameOf(match: GurpsEntryMatch): string {
  return String(match.entry.name || match.entry.notes || '');
}

/** First unused "00000"-style key, as the system's own GURPS.put picks it. */
function nextKey(list: Record<string, unknown> | undefined): string {
  let index = 0;
  while (list && Object.hasOwn(list, String(index).padStart(5, '0'))) index++;
  return String(index).padStart(5, '0');
}

interface Level {
  level?: number;
  relative?: string;
  from?: string;
  warning?: string;
}

/**
 * Level of a new skill, spell or attack on this actor: what the caller gave, else worked out from
 * points and difficulty, a relative level ("DX-1") or the entry's own OTF formula.
 */
async function resolveLevel(
  actor: any,
  category: GurpsAddCategory,
  data: Record<string, any>,
  given: GurpsNewEntry
): Promise<Level> {
  const system = actor.system;
  const learned = category === 'skills' || category === 'spells';
  const code = learned
    ? parseDifficulty(category === 'skills' ? data.type : data.difficulty)
    : undefined;

  const fromRelative = (text: unknown): Level | undefined => {
    const rel = parseRelative(text);
    const score = rel && attributeScore(system, rel.attribute);
    if (!rel || score === undefined) return undefined;
    const relative = relativeText(rel.attribute, rel.offset);
    return { level: score + rel.offset, relative, from: relative };
  };

  if (given.level !== undefined) {
    const level = Number(given.level);
    const attribute = code?.attribute ?? parseRelative(data.relativelevel)?.attribute;
    const score = attribute && attributeScore(system, attribute);
    return {
      level,
      from: 'given',
      ...(attribute && score !== undefined
        ? { relative: relativeText(attribute, level - Number(score)) }
        : {}),
    };
  }

  if (given.relativeLevel !== undefined) {
    const level = fromRelative(given.relativeLevel);
    if (level) return level;
    throw new GurpsEditError(
      `"${given.relativeLevel}" is not a relative level like "DX+1" that ${actor.name} can use`
    );
  }

  const repriced = given.points !== undefined || given.difficulty !== undefined;
  let warning: string | undefined;
  if (code && (repriced || !data.relativelevel)) {
    const points = Number(data.points) || 0;
    const offset = relativeLevelForPoints(code.difficulty, points);
    const score = attributeScore(system, code.attribute);
    if (offset !== undefined && score !== undefined) {
      const magery = category === 'spells' ? mageryLevel(system) : 0;
      const bonus = magery ? `, Magery ${magery}` : '';
      return {
        level: score + offset + magery,
        relative: relativeText(code.attribute, offset + magery),
        from: `${ATTRIBUTE_LABELS[code.attribute]}/${code.difficulty}, ${points} point${points === 1 ? '' : 's'}${bonus}`,
      };
    }
  } else if (repriced && learned) {
    warning = `${data.name}: its difficulty is not recorded, so the points given do not change its level. Give difficulty (like "DX/A") or level.`;
  }

  if (!repriced || !code) {
    const level = learned ? fromRelative(data.relativelevel) : undefined;
    if (level) return { ...level, ...(warning ? { warning } : {}) };
  }

  if (data.otf && typeof actor._getSkillLevelFromOTF === 'function') {
    const level = toNumber(await actor._getSkillLevelFromOTF(data.otf));
    if (level !== undefined) return { level, from: String(data.otf) };
  }

  const stored = given.uuid && !repriced ? toNumber(data.import) : undefined;
  if (stored) {
    return {
      level: stored,
      from: 'copied',
      warning: `${data.name}: level ${stored} was copied from the item, not worked out for ${actor.name}. Check it.`,
    };
  }
  return {
    warning:
      warning ??
      `${data.name} has no level. Give level${learned ? ', or difficulty (like "DX/A") with at least 1 point' : ' or relativeLevel (like "DX+1")'}.`,
  };
}

interface Prepared {
  category: GurpsAddCategory;
  name: string;
  /** A stored entry to write, for everything but an equipment item. */
  entry?: Record<string, any>;
  /** Item data for the system's own addNewItemData. */
  itemData?: any;
  levelFrom?: string | undefined;
  warnings: string[];
}

function storedFields(category: GurpsAddCategory, given: GurpsNewEntry): Record<string, unknown> {
  const allowed = FIELDS[category];
  const out: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(given)) {
    if (field === 'uuid' || field === 'category' || value === undefined) continue;
    if (!(field in allowed)) {
      throw new GurpsEditError(
        `"${field}" does not apply to ${category}. Fields: ${Object.keys(allowed).join(', ')}`
      );
    }
    if (allowed[field]) out[allowed[field]] = value;
  }
  return out;
}

async function prepareEntry(
  actor: any,
  category: GurpsAddCategory,
  source: Record<string, any>,
  given: GurpsNewEntry,
  context: GurpsEditContext
): Promise<Prepared> {
  const data: Record<string, any> = {
    ...clone(BLANKS[category]),
    ...clone(source),
    ...storedFields(category, given),
  };
  if (!String(data.name ?? '').trim())
    throw new GurpsEditError(`A new ${category} entry needs a name`);
  Object.assign(data, {
    originalName: data.originalName || data.name,
    uuid: `GGA${context.randomId()}`,
    parentuuid: '',
    contains: {},
    itemid: '',
    save: true, // marks a user-made entry; a GCS re-import keeps equipment that has it
  });

  const warnings: string[] = [];
  let levelFrom: string | undefined;
  if (category !== 'traits' && category !== 'equipment') {
    const { level, relative, from, warning } = await resolveLevel(actor, category, data, given);
    if (warning) warnings.push(warning);
    levelFrom = from;
    data.import = level ?? '';
    data.level = level ?? '';
    if ('relativelevel' in data && level !== undefined) data.relativelevel = relative ?? '';
  }
  return { category, name: data.name, entry: data, levelFrom, warnings };
}

async function prepareAdd(
  actor: any,
  given: GurpsNewEntry,
  context: GurpsEditContext
): Promise<Prepared[]> {
  if (!given.uuid) {
    if (!given.category) throw new GurpsEditError('Give each entry a category or an item uuid');
    return [await prepareEntry(actor, given.category, {}, given, context)];
  }

  const item = await context.fromUuid(given.uuid);
  const kind = ITEM_TYPES[item?.type];
  if (!item || !kind) {
    throw new GurpsEditError(
      item ? `"${item.name}" is not a GURPS item` : `No item found for uuid "${given.uuid}"`
    );
  }
  if (given.category && given.category !== kind.category) {
    throw new GurpsEditError(
      `"${item.name}" is a ${item.type} item, which goes in ${kind.category}, not ${given.category}`
    );
  }

  const plain = clone(typeof item.toObject === 'function' ? item.toObject() : item);
  const source = { ...plain.system?.[kind.dataKey] };
  source.name = source.name || plain.name;

  if (kind.category === 'equipment') {
    const eqt = { ...source, ...storedFields('equipment', given) };
    if (given.name === undefined) eqt.name = plain.name;
    delete plain._id;
    plain.name = eqt.name;
    plain.system = {
      ...plain.system,
      eqt,
      equipped: given.equipped ?? plain.system.equipped ?? true,
      carried: given.carried ?? plain.system.carried ?? true,
      globalid: plain.system.globalid || given.uuid,
    };
    return [{ category: 'equipment', name: eqt.name, itemData: plain, warnings: [] }];
  }

  const main = await prepareEntry(actor, kind.category, source, given, context);
  if (plain.system?.bonuses || plain.system?.itemModifiers) {
    main.warnings.push(
      `${main.name}: GURPS applies item bonuses only from equipment, so this item's bonuses have no effect. Account for them by hand.`
    );
  }
  const prepared = [main];
  for (const [key, category] of Object.entries(ATTACHED)) {
    for (const attached of Object.values<any>(plain.system?.[key] ?? {})) {
      const data = { ...attached, name: attached.name || plain.name };
      prepared.push(await prepareEntry(actor, category, data, { uuid: given.uuid }, context));
    }
  }
  return prepared;
}

const DEFENSES = ['parry', 'block', 'parrybonus', 'blockbonus'];

/** The melee list as stored, before the system adds item bonuses to it. */
function storedMelee(actor: any): { key: string; id: string; entry: any }[] {
  const list = (actor._source ?? actor).system?.melee ?? {};
  return Object.keys(list)
    .sort()
    .map(key => {
      const { name, mode, import: level, damage, uuid, itemid } = list[key];
      const id = JSON.stringify([name, mode, level, damage, uuid, itemid]);
      return { key, id, entry: clone(list[key]) };
    });
}

/**
 * Run an edit without letting it change the parry and block of other attacks. When the system
 * adds an item or removes an entry it rewrites the melee list from live data, which saves a DX
 * or attack bonus into the stored parry and block; every further edit then adds it again.
 */
async function keepingDefenses<T>(actor: any, edit: () => Promise<T>): Promise<T> {
  const before = storedMelee(actor);
  try {
    return await edit();
  } finally {
    const update: Record<string, unknown> = {};
    for (const { key, id, entry } of storedMelee(actor)) {
      // Entries keep their order, so the first unused match is the same one.
      const index = before.findIndex(old => old.id === id);
      if (index < 0) continue;
      const [old] = before.splice(index, 1);
      for (const field of DEFENSES) {
        if (entry[field] !== old.entry[field]) {
          update[`system.melee.${key}.${field}`] = old.entry[field] ?? '';
        }
      }
    }
    if (Object.keys(update).length) await actor.update(update);
  }
}

/** Carried weight, and the encumbrance level it calls for next to the one the sheet marks. */
function load(system: any, automatic: boolean) {
  const levels: any[] = Object.keys(system.encumbrance ?? {})
    .sort()
    .map(key => system.encumbrance[key]);
  const carriedWeight = toWeight(system.eqtsummary?.eqtlbs) ?? 0;
  const limit = (level: any) => parseFloat(String(level.weight ?? '').replace(/,/g, ''));
  const byWeight = levels.find(level => carriedWeight <= limit(level)) ?? levels.at(-1);
  const current = levels.find(level => level.current) ?? levels[0];
  return compact({
    carriedWeight,
    encumbranceLevel: toNumber(current?.level),
    encumbranceLevelByWeight: toNumber(byWeight?.level),
    automaticEncumbrance: automatic,
  });
}

function loadWarning(summary: ReturnType<typeof load>): string[] {
  if (
    summary.automaticEncumbrance ||
    summary.encumbranceLevel === summary.encumbranceLevelByWeight
  ) {
    return [];
  }
  return [
    `The sheet still shows encumbrance level ${summary.encumbranceLevel}, but the carried weight calls for level ${summary.encumbranceLevelByWeight}. The world setting for automatic encumbrance is off: click the level on the sheet, or turn the setting on.`,
  ];
}

/** Add entries to an actor. Everything is resolved and checked before the first write. */
export async function addGurpsEntries(
  actor: any,
  entries: GurpsNewEntry[],
  context: GurpsEditContext
) {
  const prepared: Prepared[] = [];
  for (const given of entries) prepared.push(...(await prepareAdd(actor, given, context)));

  const added: Record<string, unknown>[] = [];
  const warnings: string[] = [];

  for (const { category, name, entry, itemData, levelFrom, warnings: notes } of prepared) {
    warnings.push(...notes);
    const twin = allGurpsEntries(actor, category).some(
      m => nameOf(m).toLowerCase() === name.toLowerCase()
    );
    if (twin) warnings.push(`${actor.name} already had an entry named "${name}" in ${category}.`);

    if (itemData) {
      const before = new Set(Array.from<any>(actor.items ?? []).map(item => item.id));
      await keepingDefenses(actor, () => actor.addNewItemData(itemData));
      const item = Array.from<any>(actor.items ?? []).find(i => !before.has(i.id));
      const key = item && actor._findEqtkeyForId('itemid', item.id);
      if (!key) throw new Error(`GURPS did not add "${name}" to the equipment list`);
      const alsoAdded = Object.values(ATTACHED).flatMap(cat =>
        allGurpsEntries(actor, cat)
          .filter(m => m.entry.itemid === item.id)
          .map(m => ({ category: cat, id: m.path, name: nameOf(m) }))
      );
      added.push(
        compact({
          category,
          id: key.replace(/^system\./, ''),
          name,
          keptOnReimport: true,
          alsoAdded: alsoAdded.length ? alsoAdded : undefined,
        })
      );
      if (alsoAdded.length || itemData.system.bonuses) {
        warnings.push(
          `"${name}" itself is kept by a GCS re-import, but the attacks, traits and bonuses that came with it are lost.`
        );
      }
      continue;
    }

    const listPath =
      category === 'equipment'
        ? `equipment.${entry!.carried ? 'carried' : 'other'}`
        : GURPS_ENTRY_CATEGORIES[category][0];
    const path = `${listPath}.${nextKey(getPath(actor.system, listPath))}`;
    await actor.update({ [`system.${path}`]: entry });
    // The system's own cost and weight sums.
    if (category === 'equipment') await actor.updateParentOf(`system.${path}`, false);
    added.push(
      compact({
        category,
        id: path,
        name,
        level: category === 'traits' ? undefined : toNumber(entry!.import),
        levelFrom,
        keptOnReimport: KEPT_ON_REIMPORT.includes(category),
      })
    );
  }
  actor._forceRender?.();

  const lost = added.filter(a => !a.keptOnReimport).map(a => `"${a.name}"`);
  if (lost.length) {
    warnings.push(
      `The next GCS re-import removes ${lost.join(', ')}. To keep them, add them in GCS too.`
    );
  }
  const result: Record<string, unknown> = { added };
  if (added.some(a => a.category === 'equipment')) {
    const summary = load(actor.system, !!context.setting('automatic-encumbrance'));
    result.load = summary;
    warnings.push(...loadWarning(summary));
  }
  return { ...result, warnings };
}

// ---------------------------------------------------------------------------
// Removing entries
// ---------------------------------------------------------------------------

/** The single entry an id or full name points at. Never a partial match: this one is deleted. */
function resolveOne(actor: any, query: string, category?: GurpsEntryCategory): GurpsEntryMatch {
  const needle = query.trim();
  const matches = findGurpsEntries(actor, needle, category, Infinity);
  const exact = matches.filter(
    m =>
      m.path === needle ||
      m.entry.uuid === needle ||
      nameOf(m).toLowerCase() === needle.toLowerCase()
  );
  if (exact.length === 1) return exact[0];
  const list = (exact.length ? exact : matches)
    .slice(0, 10)
    .map(m => `${m.path} (${m.category}: ${nameOf(m).slice(0, 60)})`)
    .join('; ');
  if (exact.length > 1) {
    throw new GurpsEditError(`"${needle}" matches several entries. Give the id of one: ${list}`);
  }
  throw new GurpsEditError(
    `No entry with the id or full name "${needle}" on ${actor.name}.${list ? ` Close matches: ${list}` : ''}`
  );
}

export async function removeGurpsEntries(
  actor: any,
  data: { entries: string[]; category?: GurpsEntryCategory; includeContents?: boolean },
  context: GurpsEditContext
) {
  const targets = new Map<string, GurpsEntryMatch>();
  for (const query of data.entries) {
    const match = resolveOne(actor, query, data.category);
    targets.set(match.path, match);
  }

  const everything = allGurpsEntries(actor);
  const contentsOf = (path: string) => everything.filter(m => m.path.startsWith(`${path}.`));
  for (const match of targets.values()) {
    if (match.category !== 'equipment' && match.entry.itemid) {
      const owner = allGurpsEntries(actor, 'equipment').find(
        m => m.entry.itemid === match.entry.itemid
      );
      if (owner) {
        throw new GurpsEditError(
          `"${nameOf(match)}" (${match.path}) comes with the equipment "${nameOf(owner)}" (${owner.path}). Remove or unequip that instead.`
        );
      }
    }
    const contents = contentsOf(match.path);
    if (contents.length && !data.includeContents) {
      throw new GurpsEditError(
        `"${nameOf(match)}" (${match.path}) contains ${contents.map(m => nameOf(m)).join(', ')}. Set includeContents to remove those too.`
      );
    }
  }

  // An entry inside a container that is itself going needs no removal of its own.
  const paths = Array.from(targets.keys()).filter(
    path => !Array.from(targets.keys()).some(other => path.startsWith(`${other}.`))
  );
  // Removing an entry renumbers the ones after it, so go from the last to the first. Equipment
  // goes last because removing it can also take entries out of the other lists.
  const isEquipment = (path: string) => Number(path.startsWith('equipment.'));
  paths.sort((a, b) => isEquipment(a) - isEquipment(b) || (a < b ? 1 : -1));

  const warnings: string[] = [];
  const removed: Record<string, unknown>[] = [];
  for (const path of paths) {
    const match = targets.get(path)!;
    const contents = contentsOf(path).map(m => nameOf(m));
    await keepingDefenses(actor, () => actor.deleteEntry(`system.${path}`));
    const parent = path.split('.').slice(0, 3).join('.');
    if (match.category === 'equipment' && path !== parent) {
      await actor.updateParentOf(`system.${parent}`, false);
    }
    removed.push(
      compact({
        category: match.category,
        id: path,
        name: nameOf(match),
        contents: contents.length ? contents : undefined,
      })
    );
    if (!match.entry.save) {
      warnings.push(
        `"${nameOf(match)}" came from the character file: a GCS re-import brings it back unless it is removed there too.`
      );
    }
    if (match.category === 'equipment') {
      const attacks = [
        ...allGurpsEntries(actor, 'melee'),
        ...allGurpsEntries(actor, 'ranged'),
      ].filter(m => nameOf(m).toLowerCase() === nameOf(match).toLowerCase());
      if (attacks.length) {
        warnings.push(
          `Attacks named "${nameOf(match)}" are still on the sheet: ${attacks.map(m => m.path).join(', ')}.`
        );
      }
    }
  }

  const result: Record<string, unknown> = { removed };
  if (removed.some(r => r.category === 'equipment')) {
    const summary = load(actor.system, !!context.setting('automatic-encumbrance'));
    result.load = summary;
    warnings.push(...loadWarning(summary));
  }
  return { ...result, warnings };
}

// ---------------------------------------------------------------------------
// Updating the actor
// ---------------------------------------------------------------------------

export interface GurpsTrackerEdit {
  /** Name or alias of the tracker; a new one is made when there is none. */
  name: string;
  newName?: string;
  alias?: string;
  value?: number;
  min?: number;
  max?: number;
  isDamageTracker?: boolean;
  thresholds?: {
    comparison: string;
    operator: string;
    value: number;
    condition: string;
    color?: string;
  }[];
  remove?: boolean;
}

export interface GurpsActorUpdate {
  attributes?: Record<string, number>;
  trackers?: GurpsTrackerEdit[];
  notes?: { text: string; entry?: string }[];
  portrait?: string;
}

/** What GCS works out from each attribute and the system stores as plain numbers. */
const DEPENDS_ON: Record<string, string> = {
  ST: 'HP, Basic Lift, encumbrance limits, thrust and swing damage',
  DX: 'Basic Speed, Move, Dodge and attack levels',
  IQ: 'Will and Per',
  HT: 'FP, Basic Speed, Move and Dodge',
  WILL: 'Fright Check',
  PER: 'the senses',
};

function trackerKey(actor: any, name: string): string | undefined {
  const trackers = actor.system.additionalresources?.tracker ?? {};
  const needle = name.trim().toLowerCase();
  const keys = Object.keys(trackers).sort();
  const by = (field: string) =>
    keys.find(key => String(trackers[key]?.[field] ?? '').toLowerCase() === needle);
  return by('name') ?? by('alias');
}

const TRACKER_PATH = 'additionalresources.tracker';

/** The stored fields a tracker edit sets. */
function trackerFields(edit: GurpsTrackerEdit): Record<string, unknown> {
  return compact({
    name: edit.newName,
    alias: edit.alias,
    value: edit.value,
    min: edit.min,
    max: edit.max,
    isDamageTracker: edit.isDamageTracker,
    thresholds: edit.thresholds?.map(t => ({ ...t, color: t.color ?? '#FFFFFF' })),
  });
}

function newTracker(edit: GurpsTrackerEdit): Record<string, any> {
  const min = edit.min ?? 0;
  const max = edit.max ?? 0;
  return {
    alias: '',
    pdf: '',
    isDamageType: false,
    isDamageTracker: false,
    initialValue: '',
    thresholds: [],
    points: 0,
    ...trackerFields(edit),
    name: edit.newName ?? edit.name,
    min,
    max,
    // As the system does: a damage tracker starts empty, any other one full.
    value: edit.value ?? (edit.isDamageTracker ? min : max),
  };
}

/** Change attributes, trackers, notes or the portrait. All checks run before the first write. */
export async function updateGurpsActor(
  actor: any,
  data: GurpsActorUpdate,
  context: GurpsEditContext
) {
  const system = actor.system;
  const changes: Record<string, unknown>[] = [];
  const warnings: string[] = [];

  const seen = new Set<string>();
  for (const edit of data.trackers ?? []) {
    const key = trackerKey(actor, edit.name);
    const id = key ?? edit.name.trim().toLowerCase();
    if (seen.has(id)) throw new GurpsEditError(`Tracker "${edit.name}" is listed twice`);
    seen.add(id);
    if (edit.remove) {
      if (!key) throw new GurpsEditError(`No tracker "${edit.name}" on ${actor.name}`);
      continue;
    }
    const clash = edit.newName ? trackerKey(actor, edit.newName) : undefined;
    if (clash && clash !== key) {
      throw new GurpsEditError(`${actor.name} already has a tracker "${edit.newName}"`);
    }
    const after = key
      ? { ...system.additionalresources.tracker[key], ...trackerFields(edit) }
      : newTracker(edit);
    if (Number(after.min ?? 0) > Number(after.max ?? 0)) {
      throw new GurpsEditError(`Tracker "${edit.name}": min is above max`);
    }
    if (!key || edit.value !== undefined || edit.min !== undefined) {
      const refusal = checkTrackerValue(String(after.name), after, Number(after.value));
      if (refusal) throw new GurpsEditError(refusal);
    }
  }
  const noteEdits = (data.notes ?? []).map(note => ({
    text: note.text,
    match: note.entry === undefined ? undefined : resolveOne(actor, note.entry, 'notes'),
  }));

  // Attributes, HP and FP maximums, portrait: plain fields.
  const update: Record<string, unknown> = {};
  for (const [name, to] of Object.entries(data.attributes ?? {})) {
    const key = name.toUpperCase();
    const isPool = key === 'HP' || key === 'FP';
    // `import` holds the attribute; the system recalculates `value` from it.
    const path = isPool ? `${key}.max` : `attributes.${key}.import`;
    update[`system.${path}`] = to;
    changes.push({
      field: isPool ? `${key} max` : name,
      from: toNumber(getPath(system, path)),
      to,
    });
    if (isPool) continue;
    const based = [...allGurpsEntries(actor, 'skills'), ...allGurpsEntries(actor, 'spells')].filter(
      m => parseRelative(m.entry.relativelevel)?.attribute === key
    ).length;
    warnings.push(
      `${name} changed, but GURPS does not recalculate what depends on it: ${DEPENDS_ON[key]}${based ? `, and the levels of ${based} skill${based === 1 ? '' : 's'} or spells based on ${name}` : ''}. For a lasting change, edit it in GCS and re-import.`
    );
  }
  if (Object.keys(update).length) {
    warnings.push('The next GCS re-import overwrites attributes and HP and FP maximums.');
  }
  if (data.portrait !== undefined) {
    update.img = data.portrait;
    changes.push({ field: 'portrait', from: actor.img, to: data.portrait });
    if (context.setting('overwrite-portraitsk')) {
      warnings.push('This world lets a GCS re-import overwrite the portrait.');
    }
  }
  if (Object.keys(update).length) await actor.update(update);

  // Trackers. Keys are looked up each time because adding and removing renumber them.
  for (const edit of data.trackers ?? []) {
    const key = trackerKey(actor, edit.name);
    if (key && edit.remove) {
      await actor.removeTracker(`${TRACKER_PATH}.${key}`);
      changes.push({ field: `tracker ${edit.name}`, removed: true });
    } else if (key) {
      const fields = trackerFields(edit);
      const before = actor.system.additionalresources.tracker[key];
      const from = Object.fromEntries(Object.keys(fields).map(f => [f, before[f]]));
      await actor.update(
        Object.fromEntries(
          Object.entries(fields).map(([f, v]) => [`system.${TRACKER_PATH}.${key}.${f}`, v])
        )
      );
      changes.push({ field: `tracker ${edit.name}`, from, to: fields });
    } else {
      const tracker = newTracker(edit);
      await actor.addTracker();
      const slot = Object.keys(actor.system.additionalresources.tracker).sort().at(-1);
      await actor.update({ [`system.${TRACKER_PATH}.${slot}`]: tracker });
      changes.push({ field: `tracker ${tracker.name}`, added: tracker });
    }
  }

  for (const { text, match } of noteEdits) {
    if (match) {
      await actor.update({ [`system.${match.path}.notes`]: text });
      changes.push({ field: `note ${match.path}`, from: match.entry.notes, to: text });
      if (!match.entry.save) {
        warnings.push('An edited note that came from GCS goes back to its GCS text on re-import.');
      }
    } else {
      const path = `notes.${nextKey(actor.system.notes)}`;
      await actor.update({
        [`system.${path}`]: {
          pageref: '',
          contains: {},
          parentuuid: '',
          originalName: '',
          itemModifiers: '',
          modifierTags: '',
          addToQuickRoll: false,
          notes: text,
          uuid: `GGA${context.randomId()}`,
          save: true,
        },
      });
      changes.push({ field: `note ${path}`, added: text });
    }
  }
  return { changes, warnings };
}
