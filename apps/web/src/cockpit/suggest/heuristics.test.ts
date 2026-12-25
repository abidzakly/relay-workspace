import { describe, expect, it } from 'vitest';
import { draftUnsure, replyUnsure, suggest, type SuggestInput } from './heuristics';

const base: SuggestInput = {
  text: '',
  mode: 'acceptEdits',
  contextPct: null,
  first: true,
  pastedLines: 0,
  canContinueFresh: false,
};
const kind = (p: Partial<SuggestInput>) => suggest({ ...base, ...p })?.kind ?? null;

describe('suggest', () => {
  it.each([
    // A big, vague task in Chat: Grill me.
    [
      'Add a notification center feature. Should we use websockets or polling? Which one is better for mobile, and where should the settings live?',
      'acceptEdits',
      'grill',
    ],
    [
      'Bikin fitur export laporan ke PDF. Sebaiknya pakai library apa, dan gimana dengan halaman yang panjang? Saya terbuka dengan saran.',
      'acceptEdits',
      'grill',
    ],
    // Big but concrete: Plan first.
    [
      '- rename `getUser` to `fetchUser` in src/api/user.ts\n- update the callers in src/pages/Profile.tsx\n- adjust the test in src/api/user.test.ts',
      'acceptEdits',
      'plan',
    ],
    // A small question while planning: Chat.
    ['What does the useSession hook return?', 'plan', 'chat'],
    ['apa bedanya rebase dan merge?', 'grill', 'chat'],
    // Nothing to suggest.
    ['fix the typo in README.md', 'acceptEdits', null],
    ['ok', 'plan', null],
  ] as const)('%s (%s) → %s', (text, mode, want) => {
    expect(kind({ text, mode })).toBe(want);
  });

  it('does not suggest Chat for a short reply after the first message', () => {
    expect(kind({ text: 'Why that file?', mode: 'plan', first: false })).toBeNull();
  });

  it('leaves a Figma link to its own card', () => {
    expect(
      kind({
        text: 'Implement this screen https://www.figma.com/design/abc/x?node-id=1-2 should we reuse the header or not?',
      }),
    ).toBeNull();
  });

  it('puts a long paste first, then an MR link, then a full context', () => {
    const mr = 'see https://gitlab.example.com/team/app/-/merge_requests/42 please';
    expect(kind({ text: mr, pastedLines: 250 })).toBe('attach');
    expect(suggest({ ...base, text: mr })).toEqual({
      kind: 'mrThreads',
      url: 'https://gitlab.example.com/team/app/-/merge_requests/42',
      key: 'mr:https://gitlab.example.com/team/app/-/merge_requests/42',
    });
    expect(kind({ text: 'next step', contextPct: 85, canContinueFresh: true })).toBe('fresh');
    expect(kind({ text: 'next step', contextPct: 85, canContinueFresh: false })).toBeNull();
  });

  it.each([
    // A change asked for in Chat (read-only): Allow everything.
    ['fix the typo in README.md', 'allow'],
    ['tolong perbaiki typo di README.md', 'allow'],
    ['add a loading state to the login button', 'allow'],
    // A question about a change stays a question.
    ['how do I fix the login redirect?', null],
    ['what does the useSession hook return?', null],
    // Big work in Chat: Plan first or Grill me, as from Allow everything.
    [
      '- rename `getUser` to `fetchUser` in src/api/user.ts\n- update the callers in src/pages/Profile.tsx\n- adjust the test in src/api/user.test.ts',
      'plan',
    ],
  ] as const)('Chat: %s → %s', (text, want) => {
    expect(kind({ text, mode: 'ask' })).toBe(want);
  });

  it('suggests Chat for a quick question in Allow everything, before the first message', () => {
    expect(kind({ text: 'What does the useSession hook return?', mode: 'acceptEdits' })).toBe(
      'chat',
    );
    expect(
      kind({ text: 'What does the useSession hook return?', mode: 'acceptEdits', first: false }),
    ).toBeNull();
  });

  it('puts a refused change first in Chat, and only in Chat', () => {
    const refused = { tool: 'Edit', summary: 'src/a.ts' };
    expect(kind({ mode: 'ask', refused, text: 'what now?' })).toBe('refused');
    expect(kind({ mode: 'acceptEdits', refused })).toBeNull();
    expect(kind({ mode: 'ask', refused, pastedLines: 300 })).toBe('attach');
  });

  describe('the agent reply (empty composer)', () => {
    const reply = (text: string, toolsRan = false) => ({ text, turn: 3, toolsRan });
    it('an offer in Chat suggests allowing it', () => {
      expect(
        kind({
          mode: 'ask',
          first: false,
          reply: reply('The bug is in auth.ts. Want me to fix it?'),
        }),
      ).toBe('offer');
      expect(
        kind({ mode: 'ask', first: false, reply: reply('Bug-nya di auth.ts. Mau saya perbaiki?') }),
      ).toBe('offer');
    });
    it('questions in Allow everything suggest Grill me', () => {
      expect(
        kind({
          mode: 'acceptEdits',
          first: false,
          reply: reply('Before I start: should it be a modal or a page? And who can see it?'),
        }),
      ).toBe('grill');
    });
    it('a proposal of many steps with no tools run suggests Plan first', () => {
      const text = "Here's the plan:\n1. a\n2. b\n3. c\n4. d\n5. e";
      expect(kind({ mode: 'acceptEdits', first: false, reply: reply(text) })).toBe('plan');
      expect(kind({ mode: 'acceptEdits', first: false, reply: reply(text, true) })).toBeNull();
    });
    it('a draft speaks over the reply', () => {
      expect(
        kind({ mode: 'ask', first: false, text: 'ok thanks', reply: reply('Want me to fix it?') }),
      ).toBeNull();
    });
  });

  it('shows the AI pick only where the rules found nothing, for its own source', () => {
    const ai = { mode: 'plan', source: 'draft', key: 'draft:x' } as const;
    const text = 'a long draft that says a lot of things without any clear rule matching it at all';
    expect(suggest({ ...base, mode: 'ask', first: false, text, ai })).toEqual({
      kind: 'plan',
      key: 'ai:draft:x',
    });
    expect(kind({ mode: 'ask', first: false, text: '', ai })).toBeNull();
    expect(kind({ mode: 'plan', first: false, text, ai })).toBeNull();
  });

  it('says when the AI check may look', () => {
    const long = Array.from({ length: 30 }, (_, i) => `word${i}`).join(' ');
    expect(draftUnsure({ ...base, mode: 'ask', text: long })).toBe(true);
    expect(draftUnsure({ ...base, mode: 'ask', text: 'short' })).toBe(false);
    const reply = { text: 'x'.repeat(400), turn: 1, toolsRan: true };
    expect(replyUnsure({ ...base, mode: 'ask', reply })).toBe(true);
    expect(replyUnsure({ ...base, mode: 'plan', reply })).toBe(false);
    expect(replyUnsure({ ...base, mode: 'ask', reply, text: 'typing' })).toBe(false);
  });
});
