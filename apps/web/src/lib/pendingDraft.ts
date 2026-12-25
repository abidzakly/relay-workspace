/**
 * Text handed to the next Cockpit message box that opens in this tab, e.g. a quote from the Reader's "Ask Claude".
 * Kept in sessionStorage and taken once.
 */
const KEY = 'relay.cockpit.pending-draft';

export function stashPendingDraft(text: string) {
  try {
    sessionStorage.setItem(KEY, text);
  } catch {
    /* no storage: nothing is handed over */
  }
}

export function takePendingDraft(): string {
  try {
    const text = sessionStorage.getItem(KEY) ?? '';
    sessionStorage.removeItem(KEY);
    return text;
  } catch {
    return '';
  }
}
