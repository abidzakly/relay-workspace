import { describe, expect, it } from 'vitest';
import { coreName, echoesReply, matchesName, splitAddress } from './voiceAddress';

describe('splitAddress', () => {
  it('hears every way of calling: "Hey", "Ok" and the name alone', () => {
    for (const t of ['Hey Jarvis.', 'Ok Jarvis', 'oke jarvis', 'Jarvis!', 'Hai, Jarvis.'])
      expect(splitAddress(t, 'Jarvis')).toEqual({ rest: '' });
  });
  it('returns what was said after the name', () => {
    expect(splitAddress('Ok Jarvis, stop.', 'Jarvis')).toEqual({ rest: 'stop' });
    expect(splitAddress('Jarvis lanjut', 'Jarvis')).toEqual({ rest: 'lanjut' });
    expect(splitAddress('Hey Jarvis, buka overview.', 'Jarvis')).toEqual({
      rest: 'buka overview',
    });
  });
  it('allows for how the speech model spells the name', () => {
    expect(splitAddress('Hey Jarvi, stop', 'Jarvis')).toEqual({ rest: 'stop' });
    expect(splitAddress('Ok Jar vis tunggu', 'Jarvis')).toEqual({ rest: 'tunggu' });
  });
  it('takes a phrase that has its own "Hey" as the bare name too', () => {
    expect(coreName('Hey Jarvis')).toBe('Jarvis');
    expect(splitAddress('Jarvis, stop', 'Hey Jarvis')).toEqual({ rest: 'stop' });
    expect(splitAddress('Ok Mang Jarwis lanjut', 'Mang Jarwis')).toEqual({ rest: 'lanjut' });
  });
  it("lets a few of Jarvis's own words come before the call in the clip", () => {
    expect(splitAddress('the pipeline. Hey Jarvis, stop', 'Jarvis')).toEqual({ rest: 'stop' });
  });
  it('is not a call without the name, or when the name is deep in a sentence', () => {
    expect(splitAddress('stop', 'Jarvis')).toBeNull();
    expect(splitAddress('lanjut aja', 'Jarvis')).toBeNull();
    expect(
      splitAddress('I already told the team that Jarvis can read pipelines', 'Jarvis'),
    ).toBeNull();
    expect(splitAddress('', 'Jarvis')).toBeNull();
  });
});

describe('matchesName', () => {
  it('still matches the spellings the wake check relies on', () => {
    for (const t of ['Jarvis', 'jarvis.', 'Hey Jarvis', 'Jervis', 'Jar vis'])
      expect(matchesName(t, 'Jarvis')).toBe(true);
    expect(matchesName('Travis Scott', 'Jarvis')).toBe(false);
  });
});

describe('echoesReply', () => {
  const reply = "I'm Jarvis, your assistant. The pipeline passed.";
  it('a reply without the name has no echo of it', () => {
    expect(echoesReply('Jarvis', 'The pipeline passed.', 'Jarvis')).toBe(false);
  });
  it("drops the reply's own words coming back through the speakers", () => {
    expect(echoesReply("I'm Jarvis", reply, 'Jarvis')).toBe(true);
    expect(echoesReply('Jarvis your assistant', reply, 'Jarvis')).toBe(true);
  });
  it('never drops a real call', () => {
    expect(echoesReply('Hey Jarvis', reply, 'Jarvis')).toBe(false);
    expect(echoesReply('Ok Jarvis, stop', reply, 'Jarvis')).toBe(false);
    expect(echoesReply('Jarvis, buka overview', reply, 'Jarvis')).toBe(false);
  });
});
