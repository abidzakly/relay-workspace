import { describe, expect, it } from 'vitest';
import { DEFAULT_COMMAND_WORDS } from '@relay/shared';
import type { ConfigStore } from '../../config/store';
import { VoiceSettingsPatchSchema, VoiceSettingsSchema, VoiceStore } from './voiceStore';

/** Just the settings rows VoiceStore reads and writes. */
function fakeConfig(rows: Record<string, unknown> = {}) {
  return {
    rows,
    getState: (name: string) => rows[name],
    setState: (name: string, value: unknown) => void (rows[name] = value),
  };
}

describe('voice settings patch', () => {
  it('keeps omitted fields out of the patch', () => {
    expect(VoiceSettingsPatchSchema.parse({ enabled: true })).toEqual({ enabled: true });
  });
  it('applied on top of saved settings, only the patched field changes', () => {
    const saved = VoiceSettingsSchema.parse({ setupDone: true, wakePhrase: 'Mang Jarwis' });
    const next = VoiceSettingsSchema.parse({
      ...saved,
      ...VoiceSettingsPatchSchema.parse({ enabled: true }),
    });
    expect(next).toMatchObject({ enabled: true, setupDone: true, wakePhrase: 'Mang Jarwis' });
  });
  it('still rejects unknown keys and bad values', () => {
    expect(() => VoiceSettingsPatchSchema.parse({ bogus: 1 })).toThrow();
    expect(() => VoiceSettingsPatchSchema.parse({ followUpSeconds: 99 })).toThrow();
  });
});

describe('retired command words', () => {
  it('drops the old built-in words from saved lists once, and keeps the words the user typed', () => {
    const config = fakeConfig({
      'voice.settings': {
        enabled: true,
        stopWords: ['stop', 'berhenti', 'cukup', 'sudah', 'diam'],
        pauseWords: ['pause', 'jeda', 'tunggu', 'sebentar', 'bentar', 'tahan dulu'],
        continueWords: ['lanjut', 'lanjutkan', 'terus', 'continue', 'go on', 'resume'],
        skipWords: ['skip', 'lewati', 'giliran saya', 'my turn'],
      },
    });
    const store = new VoiceStore('/tmp/relay-test', config as unknown as ConfigStore);
    const s = store.getSettings();
    expect(s).toMatchObject({
      enabled: true,
      commandWordsVersion: 2,
      stopWords: ['stop', 'berhenti'],
      pauseWords: ['pause', 'tunggu', 'sebentar', 'bentar', 'tahan dulu'],
      continueWords: ['lanjut', 'lanjutkan', 'continue', 'go on'],
      skipWords: ['skip', 'giliran saya', 'my turn'],
    });
    expect(config.rows['voice.settings']).toMatchObject({ commandWordsVersion: 2 });
  });
  it('leaves lists alone once cleaned, so a retired word typed back stays', () => {
    const config = fakeConfig({
      'voice.settings': { commandWordsVersion: 2, stopWords: ['stop', 'cukup'] },
    });
    const store = new VoiceStore('/tmp/relay-test', config as unknown as ConfigStore);
    expect(store.getSettings().stopWords).toEqual(['stop', 'cukup']);
  });
  it('gives a new install the current defaults without writing anything', () => {
    const config = fakeConfig();
    const s = new VoiceStore('/tmp/relay-test', config as unknown as ConfigStore).getSettings();
    expect(s.stopWords).toEqual([...DEFAULT_COMMAND_WORDS.stop]);
    expect(s.commandWordsVersion).toBe(2);
    expect(config.rows['voice.settings']).toBeUndefined();
  });
});

describe('fast wake word default', () => {
  it('is on for a new install', () => {
    const s = new VoiceStore(
      '/tmp/relay-test',
      fakeConfig() as unknown as ConfigStore,
    ).getSettings();
    expect(s.neuralWake).toBe(true);
  });
  it('is turned on once for a setup saved with it off', () => {
    const config = fakeConfig({
      'voice.settings': { commandWordsVersion: 2, neuralWake: false, wakePhrase: 'Jarvis' },
    });
    const s = new VoiceStore('/tmp/relay-test', config as unknown as ConfigStore).getSettings();
    expect(s).toMatchObject({ neuralWake: true, neuralWakeVersion: 2, wakePhrase: 'Jarvis' });
    expect(config.rows['voice.settings']).toMatchObject({ neuralWake: true, neuralWakeVersion: 2 });
  });
  it('stays off once the user turns it off again', () => {
    const config = fakeConfig({
      'voice.settings': { commandWordsVersion: 2, neuralWakeVersion: 2, neuralWake: false },
    });
    const s = new VoiceStore('/tmp/relay-test', config as unknown as ConfigStore).getSettings();
    expect(s.neuralWake).toBe(false);
  });
  it('drops the retired talk-over setting from saved settings', () => {
    const config = fakeConfig({ 'voice.settings': { talkOver: true } });
    const s = new VoiceStore('/tmp/relay-test', config as unknown as ConfigStore).getSettings();
    expect(s).not.toHaveProperty('talkOver');
  });
});

describe('answer when called', () => {
  it('is on for a new install and for saved settings without it', () => {
    for (const rows of [{}, { 'voice.settings': { commandWordsVersion: 2 } }]) {
      const s = new VoiceStore(
        '/tmp/relay-test',
        fakeConfig(rows) as unknown as ConfigStore,
      ).getSettings();
      expect(s.wakeReply).toBe(true);
    }
  });
  it('can be turned off', () => {
    const config = fakeConfig({ 'voice.settings': { commandWordsVersion: 2, wakeReply: false } });
    const s = new VoiceStore('/tmp/relay-test', config as unknown as ConfigStore).getSettings();
    expect(s.wakeReply).toBe(false);
  });
});
