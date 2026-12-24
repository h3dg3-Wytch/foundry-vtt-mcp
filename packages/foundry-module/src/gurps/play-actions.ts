/**
 * Plain helpers for the GURPS play-action tools (roll, request a roll, apply damage, adjust
 * pools). Everything that touches Foundry or the GURPS system lives in data-access.ts; these
 * functions only shape input and output, so they can be unit tested.
 */

/** Strip the outer brackets from an On-the-Fly formula: "[S:Broadsword]" → "S:Broadsword". */
export function normalizeOtf(formula: string): string {
  let otf = formula.trim();
  if (otf.startsWith('[') && otf.endsWith(']')) otf = otf.slice(1, -1).trim();
  return otf;
}

/**
 * GURPS dice ("2d+1", "1d-2", "3d") to Foundry dice ("2d6+1"). A die size given explicitly
 * ("1d10") is left alone.
 */
export function gurpsDiceToFoundry(dice: string): string {
  return dice.trim().replace(/(\d+)d(?!\d)/gi, '$1d6');
}

export interface GurpsRollResult {
  thing: string | undefined;
  target: number | undefined;
  modifiers: { mod: string; desc: string }[];
  finalTarget: number | undefined;
  roll: number | undefined;
  dice: string | undefined;
  margin: number | undefined;
  success: boolean | undefined;
  criticalSuccess: boolean;
  criticalFailure: boolean;
}

/** The useful part of the chat data the GURPS system keeps for its last targeted roll. */
export function summarizeTargetedRoll(chatdata: any): GurpsRollResult {
  return {
    thing: typeof chatdata?.thing === 'string' ? chatdata.thing.trim() || undefined : undefined,
    target: toInt(chatdata?.origtarget),
    modifiers: (chatdata?.targetmods ?? []).map((m: any) => ({
      mod: String(m.mod ?? m.modint ?? ''),
      desc: String(m.desc ?? ''),
    })),
    finalTarget: toInt(chatdata?.finaltarget),
    roll: toInt(chatdata?.rtotal),
    dice: chatdata?.rolls || undefined,
    margin: toInt(chatdata?.margin),
    success: chatdata?.failure === undefined ? undefined : !chatdata.failure,
    criticalSuccess: !!chatdata?.isCritSuccess,
    criticalFailure: !!chatdata?.isCritFailure,
  };
}

function toInt(value: unknown): number | undefined {
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

/**
 * Which GURPS HP or FP thresholds a change crosses, in either direction (B419, B426).
 * Returns short notes for the GM; the system itself toggles Reeling and Tired when its
 * automatic one-third setting is on.
 */
export function poolThresholdNotes(
  pool: 'HP' | 'FP',
  before: number,
  after: number,
  max: number
): string[] {
  if (!max || before === after) return [];
  const notes: string[] = [];
  const crossedDown = (t: number, strict = false) =>
    strict ? before >= t && after < t : before > t && after <= t;
  const crossedUp = (t: number, strict = false) =>
    strict ? before < t && after >= t : before <= t && after > t;

  if (pool === 'HP') {
    if (crossedDown(max / 3, true)) notes.push('Below 1/3 HP: reeling, half Move and Dodge');
    if (crossedUp(max / 3, true)) notes.push('Back to 1/3 HP or more: no longer reeling');
    if (crossedDown(0)) notes.push('0 HP or less: HT roll each turn or fall unconscious');
    if (crossedUp(0)) notes.push('Above 0 HP: no more HT rolls to stay conscious');
    for (let k = 1; k <= 4; k++) {
      if (crossedDown(-k * max)) notes.push(`-${k}×HP: HT roll or die`);
    }
    if (crossedDown(-5 * max)) notes.push('-5×HP: dead');
    if (crossedDown(-10 * max)) notes.push('-10×HP: body destroyed');
  } else {
    if (crossedDown(max / 3, true)) notes.push('Below 1/3 FP: tired, half Move, Dodge and ST');
    if (crossedUp(max / 3, true)) notes.push('Back to 1/3 FP or more: no longer tired');
    if (crossedDown(0))
      notes.push('0 FP or less: each FP lost also costs 1 HP; Will roll to stay awake');
    if (crossedDown(-max)) notes.push('-1×FP: unconscious');
  }
  return notes;
}

export interface TrackerLimits {
  value: number;
  min?: number;
  max?: number;
  isMaximumEnforced?: boolean;
}

/**
 * Check a new tracker value. Spending below the minimum is always refused (you can't spend
 * motes you don't have); going above the maximum is refused only when the tracker enforces it.
 */
export function checkTrackerValue(
  name: string,
  tracker: TrackerLimits,
  newValue: number
): string | undefined {
  const min = Number(tracker.min ?? 0);
  if (newValue < min) {
    return `${name} would go to ${newValue}, below its minimum of ${min} (current ${tracker.value})`;
  }
  const max = Number(tracker.max ?? 0);
  if (tracker.isMaximumEnforced && newValue > max) {
    return `${name} would go to ${newValue}, above its enforced maximum of ${max}`;
  }
  return undefined;
}
