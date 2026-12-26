/**
 * Bridge to the "Mythic GME Tools" module (mythic-gme-tools, read against 2.13.0).
 *
 * That module only offers its fate chart and random event through pop-ups, and reports results
 * only as chat messages. So we open its pop-up, fill it in, submit it, and read the chat message
 * it posts. All rolling and rules stay in that module; anything unexpected is an error, never a
 * made-up answer.
 */

const MYTHIC_ID = 'mythic-gme-tools';

/** Total time for one request; the server gives up on a query after 10 seconds. */
const TIME_LIMIT_MS = 8000;

/** How long to let an earlier pop-up finish closing: it stays on the page while it fades out. */
const CLOSING_MS = 1500;

/** Odds as the tools name them, and the value the module's fate chart pop-up uses. */
const ODDS: Record<string, string> = {
  impossible: 'i',
  'nearly-impossible': 'ni',
  'very-unlikely': 'vu',
  unlikely: 'u',
  '50-50': 'ff',
  likely: 'l',
  'very-likely': 'vl',
  'nearly-certain': 'nc',
  certain: 'c',
};

/** Focus, then two meaning words: the module adds each to the message in its own update. */
const EVENT_UPDATES = 3;

export class MythicError extends Error {}

export interface FateQuestionRequest {
  question?: string;
  odds: string;
}

export interface MythicRollRequest {
  /** "random-event", or a meaning table such as "actions" or "character-motivations". */
  table?: string;
  /** What the random event is about; shown as its heading. */
  context?: string;
}

const localize = (key: string): string => (game as any).i18n.localize(key);
const setting = (key: string): any => (game.settings as any).get(MYTHIC_ID, key);
const escapeHtml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function mythicApi(...methods: string[]): any {
  const module = (game.modules as any).get(MYTHIC_ID);
  if (!module?.active) {
    throw new MythicError('The Mythic GME Tools module is not enabled in this world');
  }
  const missing = methods.filter(m => typeof module.api?.[m] !== 'function');
  if (missing.length) {
    throw new MythicError(
      `Mythic GME Tools ${module.version} does not offer ${missing.join(', ')}; ` +
        'this bridge was written for 2.13.0'
    );
  }
  return module.api;
}

async function waitUntil<T>(check: () => T | undefined | false, deadline: number) {
  for (;;) {
    const value = check();
    if (value) return value;
    if (Date.now() >= deadline) return undefined;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}

/** Visible lines of a chat message. */
export function messageLines(html: string): string[] {
  return html
    .replace(/<(br|\/?(div|p|h[1-6]))\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&amp;/g, '&')
    .split('\n')
    .map(line => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

/** Drop the roll total that the module's debug setting puts after a result. */
const withoutDebug = (line: string): string => line.replace(/\s*\([\d*]+\)$/, '');

interface Watched {
  message: any;
  updates: number;
}

/** Chat messages this user posts, and how often each has been extended, while `run` is active. */
async function watchingChat<T>(run: (messages: Watched[]) => Promise<T>): Promise<T> {
  const hooks = (globalThis as any).Hooks;
  const messages: Watched[] = [];
  const created = hooks.on('createChatMessage', (message: any) => {
    if (message.author?.id === (game as any).user.id) messages.push({ message, updates: 0 });
  });
  const updated = hooks.on('updateChatMessage', (message: any, change: any) => {
    const watched = messages.find(w => w.message.id === message.id);
    if (watched && change?.content !== undefined) {
      watched.message = message;
      watched.updates++;
    }
  });
  try {
    return await run(messages);
  } finally {
    hooks.off('createChatMessage', created);
    hooks.off('updateChatMessage', updated);
  }
}

/** Open one of the module's pop-ups, fill it in, and press its "to chat" button. */
async function submitDialog(
  open: () => unknown,
  inputSelector: string,
  fill: (root: any) => boolean,
  deadline: number
): Promise<void> {
  const clear = await waitUntil(
    () => !document.querySelector('#mgme_question, #mgme_re_question'),
    Date.now() + CLOSING_MS
  );
  if (!clear) {
    throw new MythicError('A Mythic pop-up is already open in Foundry; close it and try again');
  }
  const hooks = (globalThis as any).Hooks;
  let dialog: any;
  let root: any;
  const hook = hooks.on('renderDialog', (app: any, html: any) => {
    const element = html?.[0] ?? html;
    if (!element?.querySelector?.(inputSelector)) return;
    dialog = app;
    root = element;
  });
  try {
    await open();
    // `rendered` turns true just after the hook; before that the dialog ignores being closed.
    // `fill` returns false while the pop-up is still loading its choices.
    const ready = await waitUntil(() => dialog?.rendered && fill(root), deadline);
    if (!ready) throw new MythicError('The Mythic pop-up did not open as expected');
    const button = dialog.data?.buttons?.submit;
    if (!button) throw new MythicError('The Mythic pop-up has no submit button');
    dialog.submit(button);
  } catch (error) {
    await dialog?.close?.();
    throw error;
  } finally {
    hooks.off('renderDialog', hook);
  }
}

/** Read a finished random event: focus, then the two meaning words, are its last lines. */
function readEvent(message: any) {
  const [focus, ...meaning] = messageLines(message.content).slice(-EVENT_UPDATES).map(withoutDebug);
  return { focus, meaning };
}

const eventMessage = (messages: Watched[]) =>
  messages.find(w => w.message.flavor === localize('MGME.RandomEvent'));

let busy = false;

/** The pop-ups share element ids, so requests run one at a time. */
async function exclusively<T>(run: () => Promise<T>): Promise<T> {
  if (busy) throw new MythicError('Another Mythic roll is still running; try again in a moment');
  busy = true;
  try {
    return await run();
  } finally {
    busy = false;
  }
}

export async function askFateQuestion(data: FateQuestionRequest) {
  const odds = ODDS[data.odds];
  if (!odds) throw new MythicError(`Unknown odds: ${data.odds}`);
  const api = mythicApi('mgmeFateChart');
  const question = data.question?.trim() ?? '';

  return exclusively(() =>
    watchingChat(async messages => {
      const deadline = Date.now() + TIME_LIMIT_MS;
      let chaos = 0;
      await submitDialog(
        () => api.mgmeFateChart(),
        '#mgme_question',
        root => {
          const oddsField = root.querySelector('#mgme_odds');
          oddsField.value = odds;
          if (oddsField.value !== odds) {
            throw new MythicError(
              `The Mythic pop-up has no "${data.odds}" odds; turn on the 2nd Edition panel in Mythic GME Tools`
            );
          }
          root.querySelector('#mgme_question').value = escapeHtml(question);
          chaos = Number(root.querySelector('#mgme_chaos').value);
          return true;
        },
        deadline
      );

      const flavor = localize('MGME.FateChartQuestion');
      const posted = await waitUntil(
        () => messages.find(w => w.message.flavor === flavor),
        deadline
      );
      if (!posted) {
        throw new MythicError(
          'The question was submitted but no answer appeared in chat; check the chat before asking again'
        );
      }

      const lines = messageLines(posted.message.content);
      const outcomes: Record<string, string> = {
        'exceptional yes': localize('MGME.ExceptionalYes'),
        yes: localize('MGME.Yes'),
        no: localize('MGME.No'),
        'exceptional no': localize('MGME.ExceptionalNo'),
      };
      const doubles = lines[lines.length - 1] === localize('MGME.Doubles');
      const answerLine = lines[lines.length - (doubles ? 2 : 1)];
      const answer = Object.keys(outcomes).find(key => outcomes[key] === answerLine);
      if (!answer) {
        throw new MythicError(`Could not read the answer from chat: "${lines.join(' / ')}"`);
      }

      const warnings: string[] = [];
      let randomEvent: ReturnType<typeof readEvent> | undefined;
      if (doubles) {
        const event = await waitUntil(() => {
          const found = eventMessage(messages);
          return found && found.updates >= EVENT_UPDATES && found;
        }, deadline);
        if (event) randomEvent = readEvent(event.message);
        else warnings.push('Doubles triggered a random event, but it is still rolling; see chat.');
      }

      return {
        success: true,
        question,
        odds: data.odds,
        chaos,
        roll: posted.message.rolls?.[0]?.total,
        answer,
        doubles,
        ...(randomEvent ? { randomEvent } : {}),
        savedToJournal: !!setting('mythicAutolog'),
        warnings,
      };
    })
  );
}

export async function rollMythic(data: MythicRollRequest) {
  const table = data.table ?? 'random-event';
  return exclusively(() =>
    watchingChat(async messages => {
      const deadline = Date.now() + TIME_LIMIT_MS;

      if (table === 'random-event') {
        const api = mythicApi('mgmeRandomEvent');
        await submitDialog(
          () => api.mgmeRandomEvent(),
          '#mgme_re_question',
          root => {
            // The focus choices load after the pop-up opens; submitting early would skip the focus.
            if (root.querySelector('#mgme_re_efocus')?.value !== 'Random') return false;
            root.querySelector('#mgme_re_question').value = escapeHtml(data.context?.trim() ?? '');
            return true;
          },
          deadline
        );
        const event = await waitUntil(() => {
          const found = eventMessage(messages);
          return found && found.updates >= EVENT_UPDATES && found;
        }, deadline);
        if (!event) {
          throw new MythicError('The random event did not finish in time; its result is in chat');
        }
        return {
          success: true,
          table,
          ...readEvent(event.message),
          savedToJournal: !!setting('mythicAutolog'),
        };
      }

      // "character-motivations" is the module's mgmeCharacterMotivations, and so on.
      const method = `mgme${table
        .split('-')
        .map(word => word.charAt(0).toUpperCase() + word.slice(1))
        .join('')}`;
      const api = mythicApi(method);
      // Every meaning table adds two words to its message; a scene adjustment is one finished message.
      const updates = table === 'scene-adjust' ? 0 : 2;
      api[method]();
      const result = await waitUntil(() => messages.find(w => w.updates >= updates), deadline);
      if (!result) {
        throw new MythicError('The roll did not finish in time; its result is in chat');
      }
      const text = messageLines(result.message.content).map(withoutDebug).join(' ');
      return {
        success: true,
        table,
        // Drop the "Character Motivation:" label.
        result: text.replace(/^[^:]+:\s*/, ''),
        // The module logs events and fate questions, but not these tables.
        savedToJournal: false,
      };
    })
  );
}

export async function mythicChaos(data: { change?: 'increase' | 'decrease' }) {
  const api = mythicApi('mgmeIncreaseChaos', 'mgmeDecreaseChaos');
  const before = Number(setting('currentChaos'));
  const range = { min: Number(setting('minChaos')), max: Number(setting('maxChaos')) };
  if (!data.change) return { success: true, chaos: before, ...range };

  const target = before + (data.change === 'increase' ? 1 : -1);
  if (target < range.min || target > range.max) {
    const limit = data.change === 'increase' ? 'highest' : 'lowest';
    return { success: true, chaos: before, ...range, note: `Already at the ${limit} level` };
  }
  if (data.change === 'increase') api.mgmeIncreaseChaos();
  else api.mgmeDecreaseChaos();
  // The module does not wait for the setting to save, so confirm it did.
  const saved = await waitUntil(
    () => Number(setting('currentChaos')) === target,
    Date.now() + TIME_LIMIT_MS
  );
  if (!saved) throw new MythicError(`Chaos is still ${setting('currentChaos')}; it did not change`);
  return { success: true, previous: before, chaos: target, ...range };
}
