import { describe, expect, it } from 'vitest';
import { matchPageIntent } from './pageIntent';

const path = (t: string) => matchPageIntent(t)?.page.path ?? null;

describe('matchPageIntent', () => {
  it('opens a page from a plain command, in either language', () => {
    expect(path('Buka overview.')).toBe('/overview');
    expect(path('tolong buka halaman board dong')).toBe('/board');
    expect(path('bukain overviewnya')).toBe('/overview');
    expect(path('Open the MR inbox')).toBe('/mrs');
    expect(path('go to settings please')).toBe('/settings');
    expect(path('ke halaman rapat')).toBe('/meetings');
    expect(matchPageIntent('buka overview')?.lang).toBe('id');
    expect(matchPageIntent('open overview')?.lang).toBe('en');
  });

  it('leaves anything more to Jarvis', () => {
    expect(path('buka MR 123 di vesmon')).toBeNull();
    expect(path('berapa MR yang terbuka')).toBeNull();
    expect(path('open the pipeline of vesmon')).toBeNull();
    expect(path('buka')).toBeNull();
    expect(path('overview')).toBeNull();
  });
});
