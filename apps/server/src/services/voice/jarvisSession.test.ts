import { describe, expect, it } from 'vitest';
import {
  JarvisSession,
  LANGUAGE_HINT,
  countTurns,
  lastReply,
  persona,
  toSpoken,
} from './jarvisSession';
import { VoiceSettingsSchema } from './voiceStore';
import { JarvisNotes } from './jarvisNotes';

const turn = '{"k":"turn","outcome":"done"}';
const line = (o: object) => JSON.stringify(o);

describe('log reading', () => {
  const log = [
    line({ k: 'user', text: 'old' }),
    line({ k: 'text', text: 'old answer' }),
    turn,
    line({ k: 'user', text: 'new' }),
    line({ k: 'text', text: 'Mas Budi ' }),
    line({ k: 'text_delta', text: 'sudah komentar.' }),
    '{"k":"tu',
  ].join('\n');
  it('counts turns and takes the text after the last user message', () => {
    expect(countTurns(log)).toBe(1);
    expect(lastReply(log)).toBe('Mas Budi sudah komentar.');
  });
  it('speaks plain text', () => {
    expect(toSpoken('## Hi\n- **Two** MRs, see [here](http://x.y) and `code`\n```\nx\n```')).toBe(
      'Hi Two MRs, see here and code',
    );
  });
});

function fake(
  opts: {
    double?: boolean;
    onPrompt?: () => void;
    /** The model never answers by itself: only an interrupt ends its turn. */
    slow?: boolean;
    notes?: Pick<JarvisNotes, 'list' | 'version'>;
  } = {},
) {
  let settings = VoiceSettingsSchema.parse({ doubleConfirm: !!opts.double });
  let saved: string | undefined;
  let version = 1;
  const starts: unknown[] = [];
  let log = '';
  const calls = { start: 0, prompt: [] as string[], kill: [] as string[], input: [] as string[] };
  let slow = !!opts.slow;
  const store = {
    getSettings: () => settings,
    getJarvisSessionId: () => saved,
    setJarvisSessionId: (i?: string) => void (saved = i),
    getJarvisToolsVersion: () => version,
    setJarvisToolsVersion: (v?: number) => void (version = v ?? 0),
  };
  let n = 0;
  const j = new JarvisSession({
    store: store as never,
    chats: {
      start: async (_i: unknown, internal?: unknown) => (
        starts.push(internal),
        calls.start++,
        { id: `session-${++n}-aaaa` } as never
      ),
      update: async () => undefined,
    },
    sessions: {
      list: async () => (saved ? [{ id: saved }] : []),
      replayLog: async () => log,
      prompt: async (_id, text) => {
        calls.prompt.push(text);
        opts.onPrompt?.();
        log += `\n${line({ k: 'user', text })}\n${line({ k: 'text', text: `answer ${calls.prompt.length}` })}`;
        if (!slow) log += `\n${turn}`;
      },
      kill: async (id) => void calls.kill.push(id),
      input: async (_id, data) => {
        calls.input.push(data);
        if (data.includes('interrupt')) log += `\n${turn}`;
      },
    },
    log: { warn: () => undefined },
    ...(opts.notes ? { notes: opts.notes } : {}),
    pollMs: 1,
    timeoutMs: 200,
  });
  return {
    j,
    calls,
    starts,
    staleChat: () => (version = 0),
    setDouble: (d: boolean) => (settings = { ...settings, doubleConfirm: d }),
    reset: () => (log = ''),
    answerAtOnce: () => (slow = false),
  };
}

describe('JarvisSession cancel', () => {
  it('stops the turn, drops its answer and proposal, and the next ask runs at once', async () => {
    const hook: { j?: ReturnType<typeof fake>['j'] } = {};
    const { j, calls, answerAtOnce } = fake({
      slow: true,
      onPrompt: () =>
        hook.j?.proposals.set({
          summary: { en: 'merge it', id: 'merge' },
          run: async () => 'merged',
        }),
    });
    hook.j = j;
    const first = j.ask('merge my MR');
    await new Promise((r) => setTimeout(r, 20));
    expect(j.cancel()).toBe(true);
    expect(j.cancel()).toBe(false); // once
    expect(await first).toEqual({ kind: 'cancelled', text: '' });
    expect(calls.input).toEqual([JSON.stringify({ type: 'interrupt' })]);
    answerAtOnce();
    hook.j = undefined;
    // The proposal of the stopped turn never waits for a yes, and the next ask hears what was stopped.
    const next = await j.ask('no, just show it', undefined, undefined, undefined, 'merge my MR');
    expect(next.kind).toBe('reply');
    expect(calls.prompt[1]).toContain('[you were stopped before answering: "merge my MR"');
  });
  it('is false when nothing is running', () => {
    expect(fake().j.cancel()).toBe(false);
  });
});

describe('JarvisSession changes', () => {
  it('a proposed change is asked, runs only after yes', async () => {
    let ran = 0;
    // The write tool is called while the model answers: it parks the change on the session.
    const hook: { j?: ReturnType<typeof fake>['j'] } = {};
    const { j } = fake({
      onPrompt: () =>
        hook.j!.proposals.set({
          summary: { en: 'approve MR 7', id: 'menyetujui MR 7' },
          run: async () => (ran++, 'Done.'),
        }),
    });
    hook.j = j;
    const first = await j.ask('approve my MR');
    expect(first).toEqual({ kind: 'confirm', text: expect.stringContaining('approve MR 7') });
    expect(ran).toBe(0);
    expect(await j.ask('yes')).toEqual({ kind: 'done', text: 'Done.' });
    expect(ran).toBe(1);
  });

  it('a reply that is not a yes drops the change and tells the model nothing ran', async () => {
    let ran = 0;
    let proposed = false;
    const hook: { j?: ReturnType<typeof fake>['j'] } = {};
    const { j, calls } = fake({
      onPrompt: () => {
        if (proposed) return;
        proposed = true;
        hook.j!.proposals.set({
          summary: { en: 'stop what "Review" is doing now', id: 'hentikan proses "Review"' },
          run: async () => (ran++, 'Done, it stopped.'),
          stops: true,
        });
      },
    });
    hook.j = j;
    await j.ask('stop the generating now');
    // A one-word mishearing gets the question once more.
    expect(await j.ask('cause.')).toEqual({
      kind: 'confirm',
      text: expect.stringContaining("didn't catch a yes or no"),
    });
    expect((await j.ask('is the build page open on my laptop')).kind).toBe('reply');
    expect(ran).toBe(0);
    expect(calls.prompt[1]).toContain(
      `[your proposal to stop what 'Review' is doing now was cancelled`,
    );
    expect(calls.prompt[1]).toContain('nothing was done');
  });

  it('"yes yes yes" and "yes, stop it" confirm a stop', async () => {
    let ran = 0;
    const hook: { j?: ReturnType<typeof fake>['j'] } = {};
    const { j } = fake({
      onPrompt: () =>
        hook.j!.proposals.set({
          summary: { en: 'stop what "Review" is doing now', id: 'hentikan proses "Review"' },
          run: async () => (ran++, 'Done, it stopped.'),
          stops: true,
        }),
    });
    hook.j = j;
    await j.ask('stop it');
    expect(await j.ask('Si, si, si, si, si, si.')).toEqual({
      kind: 'done',
      text: 'Done, it stopped.',
    });
    await j.ask('stop it again');
    expect(await j.ask('yes, stop it')).toEqual({ kind: 'done', text: 'Done, it stopped.' });
    expect(ran).toBe(2);
  });

  it('a failed change is spoken in plain words, without the raw error', async () => {
    const hook: { j?: ReturnType<typeof fake>['j'] } = {};
    const { j } = fake({
      onPrompt: () =>
        hook.j!.proposals.set({
          summary: { en: 'switch the AI language', id: 'ganti bahasa AI' },
          run: async () => {
            throw new Error('PATCH /api/settings 404 not found');
          },
        }),
    });
    hook.j = j;
    await j.ask('switch the AI language');
    expect(await j.ask('yes')).toEqual({
      kind: 'done',
      text: 'Sorry, I could not switch the AI language.',
    });
  });
});

describe('notes', () => {
  const store = () => {
    const rows: Record<string, unknown> = {};
    return new JarvisNotes({
      getState: <T>(k: string) => rows[k] as T | undefined,
      setState: (k: string, v: unknown) => void (rows[k] = v),
    });
  };

  it('gives a new chat the notes in its first message, and later messages none while unchanged', async () => {
    const notes = store();
    notes.save('Start new chats in Grill me mode.', 'said');
    const { j, calls } = fake({ notes });
    await j.ask('hello');
    await j.ask('and now?');
    expect(calls.prompt[0]).toContain('[your notes from the user, follow them]');
    expect(calls.prompt[0]).toContain('Start new chats in Grill me mode.');
    expect(calls.prompt[1]).not.toContain('notes');
  });

  it('tells the open chat when the notes changed elsewhere', async () => {
    const notes = store();
    const { j, calls } = fake({ notes });
    await j.ask('hello');
    expect(calls.prompt[0]).not.toContain('your notes');
    notes.save('Call me Abid', 'settings');
    await j.ask('who am I?');
    expect(calls.prompt[1]).toContain('[the user changed your notes; they now read]');
    expect(calls.prompt[1]).toContain('Call me Abid');
    await j.ask('again');
    expect(calls.prompt[2]).not.toContain('notes');
  });

  it('a note the chat saves itself is not sent back to it, and its notice reaches the tab', async () => {
    const notes = store();
    const hook: { j?: ReturnType<typeof fake>['j'] } = {};
    let saving = false;
    const { j, calls } = fake({
      notes,
      onPrompt: () => {
        if (!saving) return;
        notes.save('Reply in Indonesian', 'said');
        hook.j!.effects.setNoteSaved('Reply in Indonesian');
      },
    });
    hook.j = j;
    await j.ask('hello');
    saving = true;
    const r = await j.ask('remember to reply in Indonesian');
    saving = false;
    expect(r.noteSaved).toBe('Reply in Indonesian');
    await j.ask('next');
    expect(calls.prompt[2]).not.toContain('notes');
  });
});

describe('cut-in', () => {
  it('tells the model where its last answer was cut off, for that ask only', async () => {
    const { j, calls } = fake();
    await j.ask('hello');
    await j.ask('yes do it', undefined, 'I found two failing builds.');
    await j.ask('and the build?');
    expect(calls.prompt[1]).toContain('[you were cut off after: "I found two failing builds."');
    expect(calls.prompt[2]).not.toContain('cut off');
  });
});

describe('persona', () => {
  it('tells the model to summarize MR comments directly', () => {
    const p = persona('Awan');
    expect(p).toContain('summarize them directly');
    expect(p).toContain('mr_threads');
  });
});

describe('JarvisSession pages', () => {
  it('hands the page open_page asked for to the tab, once', async () => {
    const hook: { j?: ReturnType<typeof fake>['j'] } = {};
    let open = true;
    const { j } = fake({
      onPrompt: () => {
        if (open) hook.j!.navigation.set('/overview');
        open = false;
      },
    });
    hook.j = j;
    expect(await j.ask('buka overview')).toEqual({
      kind: 'reply',
      text: 'answer 1',
      navigate: '/overview',
    });
    expect(await j.ask('and the build?')).toEqual({ kind: 'reply', text: 'answer 2' });
  });
  it('hands the language ui_language asked for to the tab, once', async () => {
    const hook: { j?: ReturnType<typeof fake>['j'] } = {};
    let open = true;
    const { j } = fake({
      onPrompt: () => {
        if (open) hook.j!.effects.setLang('id');
        open = false;
      },
    });
    hook.j = j;
    expect(await j.ask('ganti bahasa ke indonesia')).toEqual({
      kind: 'reply',
      text: 'answer 1',
      setLang: 'id',
    });
    expect(await j.ask('and the build?')).toEqual({ kind: 'reply', text: 'answer 2' });
  });
  it('hands the settings ui_appearance asked for to the tab, once', async () => {
    const hook: { j?: ReturnType<typeof fake>['j'] } = {};
    let open = true;
    const { j } = fake({
      onPrompt: () => {
        if (open) hook.j!.effects.setAppearance({ theme: 'light' });
        open = false;
      },
    });
    hook.j = j;
    expect(await j.ask('switch to light mode')).toEqual({
      kind: 'reply',
      text: 'answer 1',
      setAppearance: { theme: 'light' },
    });
    expect(await j.ask('and the build?')).toEqual({ kind: 'reply', text: 'answer 2' });
  });
  it("tells the model the tab's appearance, for that ask only", async () => {
    const { j, calls } = fake();
    await j.ask('hello');
    await j.ask('what theme am I on', undefined, undefined, { theme: 'dark', lightweight: false });
    expect(calls.prompt[1]).toBe(
      '[reply in English]\n[appearance: theme=dark, lightweight=false]\nwhat theme am I on',
    );
    await j.ask('thanks');
    expect(calls.prompt[2]).toBe('[reply in English]\nthanks');
  });
  it('tells the model which page the tab has open, for that ask only', async () => {
    const { j, calls } = fake();
    await j.ask('hello');
    await j.ask('approve the plan', '/cockpit?ws=chat&session=chat-aaaa-0001&tab=agent');
    expect(calls.prompt[1]).toBe(
      '[reply in English]\n[open page: /cockpit?ws=chat&session=chat-aaaa-0001&tab=agent]\napprove the plan',
    );
    expect(j.openPage.get()).toBe('/cockpit?ws=chat&session=chat-aaaa-0001&tab=agent');
    await j.ask('and the build?');
    expect(calls.prompt[2]).toBe('[reply in English]\nand the build?');
    expect(j.openPage.get()).toBeNull();
  });
});

describe('JarvisSession', () => {
  it('starts its chat with the Relay tools and replaces a chat from before them', async () => {
    const { j, calls, starts, staleChat } = fake();
    await j.ask('hello');
    expect(starts).toEqual([{ relay: true }]);
    staleChat();
    await j.ask('again');
    expect(calls.start).toBe(2);
    expect(calls.kill).toEqual(['session-1-aaaa']);
  });
  it('keeps one chat across asks and sends the persona only first', async () => {
    const { j, calls } = fake();
    expect(await j.ask('did Budi comment on my MR')).toEqual({ kind: 'reply', text: 'answer 1' });
    expect(await j.ask('and the build?')).toEqual({ kind: 'reply', text: 'answer 2' });
    expect(calls.start).toBe(1);
    expect(calls.prompt[0]).toContain('voice assistant');
    expect(calls.prompt[1]).toBe('[reply in English]\nand the build?');
  });
  it('names the language of each sentence, so a switch is followed', async () => {
    const { j, calls } = fake();
    await j.ask('tolong cek apakah build saya sudah selesai');
    await j.ask('Approve the plan.');
    expect(calls.prompt[0]).toContain(`\n${LANGUAGE_HINT.id}\ntolong cek`);
    expect(calls.prompt[1]).toBe(`${LANGUAGE_HINT.en}\nApprove the plan.`);
  });
  it('reset needs a yes, then a new chat starts', async () => {
    const { j, calls, reset } = fake();
    await j.ask('hello there');
    const r = await j.ask('Jarvis, reset');
    expect(r.kind).toBe('confirm');
    expect(calls.kill).toEqual([]);
    expect((await j.ask('yes')).kind).toBe('reset');
    expect(calls.kill).toEqual(['session-1-aaaa']);
    reset();
    await j.ask('hello again');
    expect(calls.start).toBe(2);
  });
  it('answers a one-word yes in the language of the question', async () => {
    const { j } = fake();
    await j.ask('hello there');
    await j.ask('mulai dari awal');
    expect(await j.ask('ya')).toEqual({ kind: 'reset', text: expect.stringContaining('Siap') });
  });
  it('reset in double mode needs two yes', async () => {
    const { j, calls } = fake({ double: true });
    await j.ask('hello there');
    await j.ask('mulai dari awal');
    expect((await j.ask('ya')).kind).toBe('confirm');
    expect(calls.kill).toEqual([]);
    expect((await j.ask('ya')).kind).toBe('reset');
    expect(calls.kill).toHaveLength(1);
  });
  it('a no keeps the chat; a long sentence with "reset" in it is a normal question', async () => {
    const { j, calls } = fake();
    await j.ask('hello there');
    await j.ask('reset');
    expect((await j.ask('tidak')).kind).toBe('cancelled');
    expect((await j.ask('what does the reset button on the build page do exactly')).kind).toBe(
      'reply',
    );
    expect(calls.kill).toEqual([]);
  });
});
