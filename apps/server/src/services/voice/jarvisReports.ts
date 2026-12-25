import { jarvisQuietKey } from '@relay/shared';
import type { EventBus } from '../../sync/eventBus';
import type { Logger } from '../../util/logger';
import { TtlDedupe } from '../notifier';
import type { Candidate } from '../notificationRules';
import type { VoiceStore } from './voiceStore';

/** The same report inside this window is said once, whatever the notification's own dedupe window is. */
const REPORT_TTL_MS = 10 * 60_000;

export interface JarvisReportsDeps {
  store: Pick<VoiceStore, 'getSettings' | 'quiets'>;
  bus: Pick<EventBus, 'emit'>;
  log?: Pick<Logger, 'debug'>;
  now?: () => number;
}

/**
 * Jarvis's background reports. The Notifier hands it every qualified notification before the notification toggles
 * (`Notifier.offer`); this decides whether Jarvis says it and sends `jarvis.report` to the tabs, where one of them
 * speaks it. Nothing is polled here: what Jarvis can report is what Relay already notifies about.
 *
 * Says nothing when Jarvis is off or not set up, when Settings → Jarvis → Reports is off (all of it or that kind),
 * or when the user asked it to keep quiet about that chat or MR. Jarvis's own chat never gets here: the Cockpit keeps
 * it quiet before it notifies.
 */
export class JarvisReports {
  private readonly now: () => number;
  private readonly dedupe: TtlDedupe;

  constructor(private readonly d: JarvisReportsDeps) {
    this.now = d.now ?? Date.now;
    this.dedupe = new TtlDedupe(this.now, 500);
  }

  hear(c: Candidate): void {
    const s = this.d.store.getSettings();
    if (!s.enabled || !s.setupDone || !s.reports) return;
    const quietKey = jarvisQuietKey(c.subject);
    if (quietKey) {
      // A merged MR's quiet has done its job: it ends here, and the merge itself stays unsaid (it was asked for).
      if (c.event === 'merged' && this.d.store.quiets.remove(quietKey)) return;
      if (this.d.store.quiets.has(quietKey)) {
        this.d.log?.debug({ event: c.event }, 'jarvis report kept quiet');
        return;
      }
    }
    if (s.reportsOff.includes(c.event)) return;
    if (!this.dedupe.claim(c.key, REPORT_TTL_MS)) return;
    this.d.bus.emit({
      type: 'jarvis.report',
      key: c.key.slice(0, 200),
      event: c.event,
      title: c.title.slice(0, 200),
      url: c.url || null,
      ...(c.say ? { say: { ...c.say, name: c.say.name.slice(0, 200) } } : {}),
      at: this.now(),
    });
  }
}
