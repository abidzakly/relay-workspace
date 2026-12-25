import { describe, expect, it } from 'vitest';
import { BARGE_KEYS, pickLine, WAKE_KEYS, withoutAck } from './wakeLines';
import { voice as en } from '@/i18n/locales/en/voice';
import { voice as id } from '@/i18n/locales/id/voice';

describe('pickLine', () => {
  it('never says the same line twice in a row', () => {
    let last = pickLine(WAKE_KEYS, null);
    for (let i = 0; i < 200; i++) {
      const next = pickLine(WAKE_KEYS, last);
      expect(next).not.toBe(last);
      last = next;
    }
  });
  it('reaches every line', () => {
    const seen = new Set([0, 0.34, 0.67, 0.99].map((r) => pickLine(BARGE_KEYS, null, () => r)));
    expect(seen).toEqual(new Set(BARGE_KEYS));
  });
  it('stays in range at the top of the random range', () => {
    expect(BARGE_KEYS).toContain(pickLine(BARGE_KEYS, 'b1', () => 0.9999));
  });
});

describe('wake lines', () => {
  it('has every key in both languages', () => {
    for (const k of WAKE_KEYS) {
      expect(en.wake[k]).toBeTruthy();
      expect(id.wake[k]).toBeTruthy();
    }
    for (const k of BARGE_KEYS) {
      expect(en.wakeBarge[k]).toBeTruthy();
      expect(id.wakeBarge[k]).toBeTruthy();
    }
  });
});

describe('withoutAck', () => {
  it('is empty when only the line came back through the speakers', () => {
    expect(withoutAck("Yes, I'm here.", "Yes, I'm here.", 'Jarvis')).toBe('');
    expect(withoutAck('ya aku di sini', 'Ya, aku di sini.', 'Jarvis')).toBe('');
  });
  it('keeps the request said over the line', () => {
    expect(withoutAck("Yes, I'm here. Buka overview", "Yes, I'm here.", 'Jarvis')).toBe(
      'Buka overview',
    );
    expect(withoutAck('Yes? open the builds page', 'Yes?', 'Jarvis')).toBe('open the builds page');
  });
  it('keeps a request heard with no echo', () => {
    expect(withoutAck('what needs me today', "I'm listening.", 'Jarvis')).toBe(
      'what needs me today',
    );
  });
  it('drops a call by name over the line, keeping its command', () => {
    expect(withoutAck('Yes? Jarvis, stop.', 'Yes?', 'Jarvis')).toBe('stop');
    expect(withoutAck('Hey Jarvis', 'Go ahead.', 'Hey Jarvis')).toBe('');
  });
});
