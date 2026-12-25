import { beforeEach, describe, expect, it } from 'vitest';
import { latestExchange, useVoiceState } from './voiceState';

const st = useVoiceState.getState;

describe('conversation island', () => {
  beforeEach(() => st().startConversation());

  it('keeps every line of the conversation, and peeks on the first', () => {
    expect(st().view).toBe('pill');
    st().addTurn({ who: 'you', text: 'Buka MR Inbox.' });
    st().addTurn({ who: 'jarvis', text: 'Sudah aku buka MR Inbox.' });
    st().addTurn({ who: 'you', text: 'Siapa yang komentar?' });
    expect(st().turns.map((t) => t.who)).toEqual(['you', 'jarvis', 'you']);
    expect(st().view).toBe('peek');
  });

  it('puts a voice failure under the last answer', () => {
    st().addTurn({ who: 'jarvis', text: 'One.' });
    st().addTurn({ who: 'you', text: 'Two?' });
    st().addTurn({ who: 'jarvis', text: 'Three.' });
    st().failLastReply('Edge TTS: NoAudioReceived');
    expect(st().turns[2]!.error).toBe('Edge TTS: NoAudioReceived');
    expect(st().turns[0]!.error).toBeUndefined();
  });

  it('peeks again after a collapse, but keeps the whole conversation open once opened', () => {
    st().addTurn({ who: 'you', text: 'Hi' });
    st().setView('pill');
    expect(st().turns).toHaveLength(1);
    st().addTurn({ who: 'jarvis', text: 'Hello' });
    expect(st().view).toBe('peek');
    st().setView('full');
    st().addTurn({ who: 'you', text: 'More' });
    expect(st().view).toBe('full');
  });

  it('a new wake word starts fresh and collapsed', () => {
    st().addTurn({ who: 'you', text: 'Hi' });
    st().setView('full');
    st().startConversation();
    expect(st().turns).toHaveLength(0);
    expect(st().view).toBe('pill');
  });

  it('the latest exchange is your last line and what came after it', () => {
    const turns = [
      { who: 'you' as const, text: 'a' },
      { who: 'jarvis' as const, text: 'b' },
      { who: 'you' as const, text: 'c' },
      { who: 'jarvis' as const, text: 'd' },
    ];
    expect(latestExchange(turns).map((t) => t.text)).toEqual(['c', 'd']);
    expect(latestExchange(turns.slice(0, 3)).map((t) => t.text)).toEqual(['c']);
    expect(latestExchange([{ who: 'jarvis', text: 'x' }]).map((t) => t.text)).toEqual(['x']);
  });
});
