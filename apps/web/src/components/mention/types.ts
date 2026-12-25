import type { MentionChangedFile, MrState } from '@relay/shared';
import type { Person } from '@/components/composer/Composer';
import type { SessionStateKey } from '@/lib/mrSessions';

/** One row of the `@` / `!` suggestion list. */
export type MentionItem =
  | { kind: 'person'; key: string; person: Person }
  | {
      kind: 'file';
      key: string;
      /** As inserted after `@`; a folder ends with `/`. */
      path: string;
      section: 'attached' | 'conflict' | 'changed' | 'repo' | 'local';
      dir?: boolean;
      change?: MentionChangedFile;
    }
  /** Another MR of the repo, inserted as `!<iid>` (or `@mr:<iid>` when typed that way). */
  | { kind: 'mr'; key: string; iid: number; title: string; state: MrState; draft: boolean }
  /** Another branch of the repo, inserted as `@branch:<name>`. */
  | { kind: 'branch'; key: string; name: string; remoteOnly: boolean }
  /** A labelled Figma node, inserted as `@figma:<label>`. */
  | { kind: 'figma'; key: string; label: string; url: string; auto: boolean }
  /** A labelled Notion doc, inserted as `@notion:<label>`. */
  | { kind: 'notion'; key: string; label: string; url: string; auto: boolean; title?: string }
  /** Another Relay session (agent or chat), inserted as `@session:<slug>-<id8>`. */
  | ({ kind: 'session'; key: string } & MentionSession);

/** A session `@session:` can suggest: one that has not ended. */
export interface MentionSession {
  id: string;
  title: string;
  /** As inserted, `@session:<slug>-<id8>`. */
  token: string;
  state: SessionStateKey;
  /** Its workspace, or that it is a chat. */
  where: string;
}

/** A Figma node `@figma:` can suggest. */
export interface MentionFigma {
  label: string;
  url: string;
  /** The label was made by Relay. */
  auto: boolean;
}

/** A Notion doc `@notion:` can suggest. */
export interface MentionNotion {
  label: string;
  url: string;
  /** The label was made by Relay. */
  auto: boolean;
  title?: string;
}

/** A branch `@branch:` can suggest. */
export interface MentionBranch {
  name: string;
  /** Only `origin/<name>` exists. */
  remoteOnly: boolean;
}

export type MentionSectionId =
  | 'attached'
  | 'people'
  | 'figma'
  | 'notion'
  | 'conflict'
  | 'changed'
  | 'repo'
  | 'local'
  | 'branches'
  | 'sessions'
  | 'mrs';

export interface MentionSection {
  id: MentionSectionId;
  /** Header text (already translated). */
  label: string;
  items: MentionItem[];
}

/** A line under the rows: loading, nothing found, or why a folder cannot be listed. */
export type MentionStatus =
  | { kind: 'loading' }
  /** `mrs`: nothing in the MR list (default: files). */
  | { kind: 'empty'; query: string; what?: 'mrs' }
  | { kind: 'notAllowed' }
  | { kind: 'notFound' }
  | { kind: 'unsupported'; reason?: string }
  | { kind: 'truncated' };
