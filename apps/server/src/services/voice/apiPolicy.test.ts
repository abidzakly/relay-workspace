import { describe, expect, it } from 'vitest';
import { isDelete, isPreviewRead, redact, refusal } from './apiPolicy';

describe('relay_api policy', () => {
  it('treats POST previews as reads, except the preview build', () => {
    expect(isPreviewRead('POST', '/api/mrs/app/7/merge/preview')).toBe(true);
    expect(isPreviewRead('POST', '/api/cards/c1/status/preview')).toBe(true);
    expect(isPreviewRead('POST', '/api/sync/fix/preview?x=1')).toBe(true);
    expect(isPreviewRead('POST', '/api/builds/preview')).toBe(false);
    expect(isPreviewRead('PUT', '/api/cards/c1/status/preview')).toBe(false);
    expect(isPreviewRead('POST', '/api/cards/c1/status')).toBe(false);
  });

  it('keeps a confirm token visible and sendable, other tokens hidden', () => {
    expect(redact({ confirmToken: 't', token: 'x' })).toEqual({
      confirmToken: 't',
      token: '[hidden]',
    });
    expect(refusal('PATCH', '/api/cards/c1/status', { confirmToken: 't' })).toBeNull();
  });

  it('lets ordinary Relay routes through', () => {
    expect(refusal('GET', '/api/sprints?state=active')).toBeNull();
    expect(refusal('POST', '/api/meetings/abc/notes', { text: 'hi' })).toBeNull();
    expect(refusal('PUT', '/api/settings', { notion: { token: '' }, features: {} })).toBeNull();
  });

  it('refuses secret routes, reading included, and its own routes', () => {
    for (const p of [
      '/api/oauth/status',
      '/api/ai/accounts',
      '/api/ai/accounts/a1/key',
      '/api/builds/signing/app',
      '/api/push/status',
      '/api/backup/db',
      '/api/drive/key',
      '/api/settings/drive-key',
      '/api/settings/test-notion',
      '/api/reviews/token',
      '/api/mrs/app/uploads/s3cr3t/x.png',
      '/api/voice/ask',
      '/api/agent-tools/relay/call',
    ])
      expect(refusal('GET', p)).not.toBeNull();
  });

  it('refuses odd paths and setting a secret', () => {
    for (const p of ['https://x.y/api/a', '/x', '/api/../etc', '/api//a', '/api/a#b'])
      expect(refusal('GET', p)).not.toBeNull();
    expect(refusal('PUT', '/api/settings', { notion: { token: 'secret_abc' } })).toContain(
      'Secrets',
    );
    expect(refusal('POST', '/api/x', { items: [{ apiKey: 'k' }] })).not.toBeNull();
  });

  it('hides secret-looking fields in answers', () => {
    expect(
      redact({ name: 'a', gitlabToken: 'glpat-1', nested: [{ password: 'p', ok: 1 }], key: 'k' }),
    ).toEqual({
      name: 'a',
      gitlabToken: '[hidden]',
      nested: [{ password: '[hidden]', ok: 1 }],
      key: 'k',
    });
  });

  it('counts deleting by method or by path', () => {
    expect(isDelete('DELETE', '/api/cockpit/workspaces/w')).toBe(true);
    expect(isDelete('POST', '/api/mrs/app/7/note/delete')).toBe(true);
    expect(isDelete('POST', '/api/cockpit/chat-storage/x/delete')).toBe(true);
    expect(isDelete('POST', '/api/builds')).toBe(false);
  });
});
