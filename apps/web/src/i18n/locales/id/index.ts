import type { Messages } from '../../types';
import type { en } from '../en';
import { branches } from './branches';
import { changelog } from './changelog';
import { cockpit } from './cockpit';
import { deck } from './deck';
import { aiTiers } from './aiTiers';
import { mrCreate } from './mrCreate';
import { mrDetail } from './mrDetail';
import { mrInbox } from './mrInbox';
import { nav } from './nav';
import { overview } from './overview';
import { palette } from './palette';
import { review } from './review';
import { settings } from './settings';
import { showcase } from './showcase';
import { testBench } from './testBench';
import { usage } from './usage';
import { shell } from './shell';

/** Bahasa Indonesia. Same keys as `../en`. */
export const id: Messages<typeof en> = {
  nav,
  shell,
  palette,
  branches,
  changelog,
  cockpit,
  deck,
  aiTiers,
  review,
  testBench,
  usage,
  mrCreate,
  mrInbox,
  mrDetail,
  settings,
  showcase,
  overview,
};
