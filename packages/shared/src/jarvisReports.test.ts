import { describe, expect, it } from 'vitest';
import { NOTIFICATION_EVENTS } from './config';
import { JARVIS_REPORT_GROUPS, jarvisQuietKey } from './jarvisReports';

describe('Jarvis report switches', () => {
  it('every notification event has exactly one switch group', () => {
    const grouped = Object.values(JARVIS_REPORT_GROUPS).flat();
    expect([...grouped].sort()).toEqual([...NOTIFICATION_EVENTS].sort());
    expect(new Set(grouped).size).toBe(grouped.length);
  });

  it('quiet keys exist for chats and MRs only', () => {
    expect(jarvisQuietKey({ kind: 'session', sessionId: 's1' })).toBe('session:s1');
    expect(jarvisQuietKey({ kind: 'mr', repoId: 'app', iid: 4 })).toBe('mr:app:4');
    expect(jarvisQuietKey({ kind: 'job' })).toBeNull();
    expect(jarvisQuietKey(null)).toBeNull();
  });
});
