import { isSafeBranchName, suggestBranchName, type StateCard } from '@relay/shared';

/**
 * What a card start keeps while it is not done yet: the instructions typed for the card (so a failed start or a closed
 * dialog does not lose them) and a corrected branch name when the card's own is not a valid git branch name.
 */

const draftKey = (cardId: string) => `relay.cardBrief.draft.${cardId}`;

export function readDraft(cardId: string): string {
  try {
    return localStorage.getItem(draftKey(cardId)) ?? '';
  } catch {
    return '';
  }
}

/** Saves the text, or forgets it when empty (also once the card has started). */
export function writeDraft(cardId: string, text: string): void {
  try {
    if (text.trim()) localStorage.setItem(draftKey(cardId), text);
    else localStorage.removeItem(draftKey(cardId));
  } catch {
    // Storage full or blocked: the draft is only a convenience.
  }
}

/**
 * The branch to start on in place of the card's own (a Notion formula ending in ".", say): the closest valid name, or
 * '' when none is left. null = the card's name is fine.
 */
export function branchOverrideFor(card: StateCard | null | undefined): string | null {
  const name = card?.branchName?.trim();
  if (!name || isSafeBranchName(name)) return null;
  return suggestBranchName(name) ?? '';
}
