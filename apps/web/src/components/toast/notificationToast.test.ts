import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  jobToastId,
  notificationShowsToast,
  notificationToast,
  notificationToastType,
} from './notificationToast';
import { resetToasts, toast, useToastStore } from './store';

const list = () => useToastStore.getState().toasts;
const open = { label: 'Open', onClick: vi.fn() };

describe('notification toasts', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetToasts();
  });
  afterEach(() => {
    resetToasts();
    vi.useRealTimers();
  });

  it('picks the type by what the news means', () => {
    expect(notificationToastType('pipelineFailed')).toBe('error');
    expect(notificationToastType('slaWarn')).toBe('warning');
    expect(notificationToastType('approved')).toBe('success');
    expect(notificationToastType('comment')).toBe('info');
  });

  it('keeps an agent finishing its turn out of the toasts', () => {
    expect(notificationShowsToast('agentDone')).toBe(false);
    expect(notificationShowsToast('comment')).toBe(true);
    expect(notificationShowsToast('chatUnmerged')).toBe(true);
  });

  it('carries the server text and an Open action to its url', () => {
    const t = notificationToast(
      {
        type: 'notification',
        event: 'comment',
        title: 'New comment',
        body: 'on !12',
        repoId: 'app',
        url: '/mrs/app/12',
        tag: 'mr:app:12',
      },
      open,
    );
    expect(t).toMatchObject({ type: 'info', title: 'New comment', description: 'on !12' });
    t.action?.onClick();
    expect(open.onClick).toHaveBeenCalledWith('/mrs/app/12');
    expect(t.id).toBeUndefined();
  });

  it('has no action without a url', () => {
    const t = notificationToast(
      {
        type: 'notification',
        event: 'agentDone',
        title: 'Done',
        body: '',
        repoId: null,
        url: null,
      },
      open,
    );
    expect(t.action).toBeUndefined();
    expect(t.description).toBeUndefined();
  });

  it("turns a build's toast into its upload news in place", () => {
    toast.success('Build finished', { id: jobToastId('j1') });
    const {
      type = 'info',
      title,
      ...rest
    } = notificationToast(
      {
        type: 'notification',
        event: 'buildDone',
        title: 'App v1.2 uploaded',
        body: 'Send to QA',
        repoId: 'app',
        url: '/builds',
        tag: 'uploaded:j1',
      },
      open,
    );
    toast[type](title, rest);
    expect(list()).toHaveLength(1);
    expect(list()[0]).toMatchObject({ id: 'job:j1', title: 'App v1.2 uploaded', count: 1 });
  });
});
