import type { Report } from './reportQueue';

/** A translator fixed to one language (`i18n.getFixedT(lang)`), as far as the lines need it. */
export type ReportT = (key: string, opts?: Record<string, unknown>) => string;

/** At most this many reports are said one by one; the rest become "and N more updates". */
const SAID_IN_FULL = 3;

/** A notification title as a spoken sentence: no emoji or symbols, the "·" as a pause. */
export function spokenTitle(title: string): string {
  const flat = title
    .replace(/\p{Extended_Pictographic}/gu, '')
    .replace(/\u{FE0F}|\u{200D}/gu, '')
    .replace(/\s*·\s*/g, ', ')
    .replace(/\s+/g, ' ')
    .trim();
  return flat && !/[.!?]$/.test(flat) ? `${flat}.` : flat;
}

/** One report as one short sentence, in the language of `t`. */
export function reportSentence(r: Report, t: ReportT): string {
  const say = r.say;
  if (!say) return spokenTitle(r.title);
  const v = { name: say.name, who: say.who ?? '' };
  const k = (key: string) => t(`voice.report.${key}`, v);
  switch (r.event) {
    case 'agentDone':
      return k(say.outcome === 'needs' ? 'needs' : 'finished');
    case 'chatUnmerged':
      return k('unmerged');
    case 'buildFinished':
      return k(
        say.outcome === 'failed'
          ? 'buildFailed'
          : say.outcome === 'stopped'
            ? 'buildStopped'
            : 'buildPassed',
      );
    case 'buildDone':
      return k(say.outcome === 'passed' ? 'deployed' : 'uploaded');
    case 'pipelineFailed':
      return k('pipelineFailed');
    case 'pipelinePassed':
      return k('pipelinePassed');
    case 'approved':
      return k(say.who ? 'approvedBy' : 'approved');
    case 'merged':
      return k(say.who ? 'mergedBy' : 'merged');
    case 'comment':
      return k('comment');
    case 'reply':
      return k('reply');
    case 'reviewRequested':
      return k(say.who ? 'reviewBy' : 'review');
    case 'meetingStarted':
      return k('meeting');
    default:
      return spokenTitle(r.title);
  }
}

/** Everything waiting as one line: up to three sentences, then a count of the rest. */
export function reportLine(reports: readonly Report[], t: ReportT): string {
  const said = reports.slice(0, SAID_IN_FULL).map((r) => reportSentence(r, t));
  const rest = reports.length - said.length;
  if (rest > 0) said.push(t('voice.report.more', { count: rest }));
  return said.join(' ');
}
