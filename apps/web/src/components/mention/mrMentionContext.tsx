import { createContext, useContext } from 'react';
import type { MentionMr } from './mrTone';

/** MRs of the repo a chat is about, by iid: lets sent `!<iid>` chips show the MR's state. */
export const MrMentionContext = createContext<ReadonlyMap<number, MentionMr> | null>(null);

export const useMrMentionLookup = () => useContext(MrMentionContext);
