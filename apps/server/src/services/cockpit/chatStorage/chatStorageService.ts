import type {
  ChatBreakdown,
  ChatSlimResult,
  ChatStorageItem,
  ChatStorageReport,
  SessionSearchResult,
} from '@relay/shared';
import type { AuditWriter } from '../../../audit/auditLog';
import type { ConfigStore } from '../../../config/store';
import type { EventBus } from '../../../sync/eventBus';
import { suggestChats } from '../../cleanup/chatRules';
import { CockpitHostError, type CockpitHost } from '../host';

/**
 * Chat storage on the server: asks the host for sizes, adds the suggestion lists and the badge limit, and logs Slim and
 * Delete in the audit log. The files themselves are only touched on the host (`chatStorageHost.ts`).
 */

export interface ChatStorageServiceDeps {
  host: CockpitHost;
  config: Pick<ConfigStore, 'getGlobalStored'>;
  audit: AuditWriter;
  bus?: EventBus;
  now?: () => number;
}

export class ChatStorageService {
  constructor(private readonly d: ChatStorageServiceDeps) {}

  private call<T>(op: Parameters<NonNullable<CockpitHost['chatStorage']>>[0]): Promise<T> {
    if (!this.d.host.chatStorage) {
      throw new CockpitHostError(
        'host_agent_outdated',
        'Update the host agent (restart `pnpm agent`) to see chat storage.',
        501,
      );
    }
    return this.d.host.chatStorage(op) as Promise<T>;
  }

  async report(): Promise<ChatStorageReport> {
    const now = (this.d.now ?? Date.now)();
    const { chats } = await this.call<{ chats: ChatStorageItem[] }>({ op: 'sizes' });
    const mb = this.d.config.getGlobalStored().storageCleanup.chatBadgeMb;
    return {
      chats: [...chats].sort((a, b) => b.bytes - a.bytes),
      ...suggestChats(chats, now),
      badgeBytes: mb * 1024 * 1024,
      at: now,
    };
  }

  /** "Search messages": a host agent from before the search turns down the op, which reads as "update the agent". */
  async search(q: string): Promise<SessionSearchResult> {
    try {
      return await this.call<SessionSearchResult>({ op: 'search', q });
    } catch (e) {
      if (e instanceof CockpitHostError && e.code === 'validation') {
        throw new CockpitHostError(
          'host_agent_outdated',
          'Update the host agent (restart `pnpm agent`) to search messages.',
          501,
        );
      }
      throw e;
    }
  }

  breakdown(id: string): Promise<ChatBreakdown> {
    return this.call<ChatBreakdown>({ op: 'breakdown', id });
  }

  async slim(id: string): Promise<ChatSlimResult> {
    const r = await this.call<ChatSlimResult>({ op: 'slim', id });
    this.d.audit.write({
      actor: 'user',
      action: 'storage.chat.slim',
      targetType: 'session',
      targetId: id,
      after: { bytesBefore: r.bytesBefore, bytesAfter: r.bytesAfter, images: r.images },
    });
    return r;
  }

  async remove(id: string): Promise<{ id: string; bytes: number }> {
    const r = await this.call<{ id: string; bytes: number }>({ op: 'delete', id });
    this.d.audit.write({
      actor: 'user',
      action: 'storage.chat.delete',
      targetType: 'session',
      targetId: id,
      after: { bytes: r.bytes },
    });
    try {
      this.d.bus?.emit({ type: 'cockpit.changed', what: 'sessions', id });
    } catch {
      /* cosmetic */
    }
    return r;
  }
}
