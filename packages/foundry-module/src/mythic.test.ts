import { afterEach, describe, expect, it, vi } from 'vitest';
import { askFateQuestion, messageLines, mythicChaos, rollMythic } from './mythic.js';

const TEXT: Record<string, string> = {
  'MGME.FateChartQuestion': 'Fate Chart Question',
  'MGME.RandomEvent': 'Random Event',
  'MGME.Yes': 'Yes!',
  'MGME.No': 'No!',
  'MGME.ExceptionalYes': 'Exceptional Yes!',
  'MGME.ExceptionalNo': 'Exceptional No!',
  'MGME.Doubles': 'Doubles!',
};

/** A stand-in for the Mythic module that opens pop-ups and posts chat the way 2.13.0 does. */
function setup(
  options: { active?: boolean; answer?: string; settings?: any; odds?: string[] } = {}
) {
  const listeners = new Map<number, { name: string; fn: (...args: any[]) => void }>();
  let nextId = 1;
  const emit = (name: string, ...args: any[]) =>
    [...listeners.values()].filter(l => l.name === name).forEach(l => l.fn(...args));
  const settings = {
    currentChaos: 5,
    minChaos: 1,
    maxChaos: 9,
    mythicAutolog: true,
    ...options.settings,
  };
  const post = (flavor: string | undefined, content: string, extra = {}) => {
    const message = { id: `m${nextId++}`, author: { id: 'gm' }, flavor, content, ...extra };
    emit('createChatMessage', message);
    return message;
  };
  const extend = async (message: any, parts: string[]) => {
    for (const part of parts) {
      await Promise.resolve();
      message.content += part;
      emit('updateChatMessage', message, { content: message.content });
    }
  };
  const rollEvent = (start: string) =>
    extend(post('Random Event', start), [
      '<div><b><u>NPC Action</u></b></div>',
      '<div>Betray',
      '<div>Trust</div>',
    ]);

  const closed = vi.fn();
  const dialog = (fields: Record<string, any>, submit: () => void) => {
    const root = { querySelector: (s: string) => fields[s.slice(1)] ?? null };
    const app: any = { rendered: false, data: { buttons: { submit: { callback: submit } } } };
    app.submit = vi.fn((button: any) => button.callback());
    app.close = closed;
    setTimeout(() => {
      emit('renderDialog', app, [root]);
      app.rendered = true;
    });
  };

  const choices = options.odds ?? ['i', 'ni', 'vu', 'u', 'ff', 'l', 'vl', 'nc', 'c'];
  const oddsField = {
    current: 'ff',
    get value() {
      return this.current;
    },
    set value(v: string) {
      this.current = choices.includes(v) ? v : '';
    },
  };

  const api: any = {
    mgmeFateChart: vi.fn(async () => {
      const fields = {
        mgme_odds: oddsField,
        mgme_chaos: { value: String(settings.currentChaos) },
        mgme_question: { value: '' },
      };
      dialog(fields, () => {
        const answer = options.answer ?? '<b style="color: green">Yes!</b>';
        const heading = `<h2>${fields.mgme_question.value} <em>(Likely)</em></h2>`;
        post('Fate Chart Question', heading + answer, { rolls: [{ total: 44 }] });
        if (answer.includes('Doubles')) void rollEvent('Unexpected Random Event');
      });
    }),
    mgmeRandomEvent: vi.fn(async () => {
      const fields = { mgme_re_question: { value: '' }, mgme_re_efocus: { value: '' } };
      dialog(fields, () => {
        // Submitted before its choices load, the real module skips the focus.
        if (fields.mgme_re_efocus.value)
          void rollEvent(`<h2>${fields.mgme_re_question.value}</h2>`);
      });
      setTimeout(() => (fields.mgme_re_efocus.value = 'Random'), 60);
    }),
    mgmeCharacterMotivations: () =>
      void extend(post(undefined, ''), ['<b>Character Motivation:</b> Revenge (12)', ' Fear']),
    mgmeSceneAdjust: () => void post('Scene Adjustment', 'Remove a character'),
    mgmeIncreaseChaos: vi.fn(() => setTimeout(() => settings.currentChaos++, 5)),
    mgmeDecreaseChaos: vi.fn(() => setTimeout(() => settings.currentChaos--, 5)),
  };

  vi.stubGlobal('Hooks', {
    on: (name: string, fn: any) => {
      listeners.set(nextId, { name, fn });
      return nextId++;
    },
    off: (_name: string, id: number) => listeners.delete(id),
  });
  const document = { querySelector: vi.fn((): any => null) };
  vi.stubGlobal('document', document);
  vi.stubGlobal('game', {
    user: { id: 'gm' },
    i18n: { localize: (key: string) => TEXT[key] ?? key },
    settings: { get: (_id: string, key: string) => settings[key] },
    modules: new Map([
      ['mythic-gme-tools', { active: options.active ?? true, version: '2.13.0', api }],
    ]),
  });
  return { api, closed, document, listeners };
}

afterEach(() => vi.unstubAllGlobals());

describe('messageLines', () => {
  it('splits blocks into lines, including an unclosed div', () => {
    expect(messageLines('<h2>A &amp; B</h2><div>One<div>Two</div>')).toEqual([
      'A & B',
      'One',
      'Two',
    ]);
  });
});

describe('askFateQuestion', () => {
  it('fills in the pop-up and reads the answer', async () => {
    const { listeners } = setup();
    const result = await askFateQuestion({ question: 'Is it locked?', odds: 'likely' });
    expect(result).toEqual({
      success: true,
      question: 'Is it locked?',
      odds: 'likely',
      chaos: 5,
      roll: 44,
      answer: 'yes',
      doubles: false,
      savedToJournal: true,
      warnings: [],
    });
    expect(listeners.size).toBe(0);
  });

  it('is not fooled by a question that contains an answer', async () => {
    setup({ answer: '<b>Exceptional No!</b>' });
    const result = await askFateQuestion({ question: '<b>Yes!</b>', odds: 'unlikely' });
    expect(result.answer).toBe('exceptional no');
  });

  it('includes the random event that doubles trigger', async () => {
    setup({ answer: '<b>No!</b><div><b>Doubles!</b></div>' });
    const result = await askFateQuestion({ odds: '50-50' });
    expect(result).toMatchObject({
      answer: 'no',
      doubles: true,
      randomEvent: { focus: 'NPC Action', meaning: ['Betray', 'Trust'] },
    });
  });

  it('fails rather than guess when the answer is not recognised', async () => {
    setup({ answer: '<b>Maybe</b>' });
    await expect(askFateQuestion({ odds: 'likely' })).rejects.toThrow(/Could not read/);
  });

  it('closes the pop-up when it lacks the odds', async () => {
    const { closed } = setup({ odds: ['ff'] });
    await expect(askFateQuestion({ odds: 'certain' })).rejects.toThrow(/2nd Edition/);
    expect(closed).toHaveBeenCalled();
  });

  it('refuses while the user has a Mythic pop-up open', async () => {
    const { api, document } = setup();
    document.querySelector.mockReturnValue({});
    await expect(askFateQuestion({ odds: 'likely' })).rejects.toThrow(/already open/);
    expect(api.mgmeFateChart).not.toHaveBeenCalled();
  });

  it('waits for an earlier pop-up to finish closing', async () => {
    const { document } = setup();
    document.querySelector.mockReturnValueOnce({}).mockReturnValueOnce({});
    await expect(askFateQuestion({ odds: 'likely' })).resolves.toMatchObject({ answer: 'yes' });
  });

  it('runs one request at a time and recovers afterwards', async () => {
    setup();
    const first = askFateQuestion({ odds: 'likely' });
    await expect(askFateQuestion({ odds: 'likely' })).rejects.toThrow(/still running/);
    await first;
    await expect(askFateQuestion({ odds: 'likely' })).resolves.toMatchObject({ answer: 'yes' });
  });

  it('says so when the module is not enabled', async () => {
    setup({ active: false });
    await expect(askFateQuestion({ odds: 'likely' })).rejects.toThrow(/not enabled/);
  });
});

describe('rollMythic', () => {
  it('waits for the focus choices before rolling an event', async () => {
    setup();
    expect(await rollMythic({ context: 'The market' })).toMatchObject({
      focus: 'NPC Action',
      meaning: ['Betray', 'Trust'],
      savedToJournal: true,
    });
  });

  it('reads both words of a meaning table without label or debug roll', async () => {
    setup();
    const result: any = await rollMythic({ table: 'character-motivations' });
    expect(result.result).toMatch(/^Revenge .*Fear$/);
    expect(result.savedToJournal).toBe(false);
  });

  it('reads a one-message table', async () => {
    setup();
    expect(await rollMythic({ table: 'scene-adjust' })).toMatchObject({
      result: 'Remove a character',
    });
  });

  it('names a table the module does not have', async () => {
    setup();
    await expect(rollMythic({ table: 'dragons' })).rejects.toThrow(/2\.13\.0 does not offer/);
  });
});

describe('mythicChaos', () => {
  it('reads without changing anything', async () => {
    const { api } = setup();
    expect(await mythicChaos({})).toEqual({ success: true, chaos: 5, min: 1, max: 9 });
    expect(api.mgmeIncreaseChaos).not.toHaveBeenCalled();
  });

  it('waits for the change to be saved', async () => {
    setup();
    expect(await mythicChaos({ change: 'decrease' })).toMatchObject({ previous: 5, chaos: 4 });
  });

  it('stops at the limit', async () => {
    const { api } = setup({ settings: { currentChaos: 9 } });
    expect(await mythicChaos({ change: 'increase' })).toMatchObject({
      chaos: 9,
      note: expect.stringMatching(/highest/),
    });
    expect(api.mgmeIncreaseChaos).not.toHaveBeenCalled();
  });
});
