import type { Messages } from '../../types';
import type { en } from '../en';
import { branches } from './branches';
import { agentBubble } from './agentBubble';
import { builds } from './builds';
import { changelog } from './changelog';
import { chatInput } from './chatInput';
import { chatView } from './chatView';
import { accounts } from './accounts';
import { cockpit } from './cockpit';
import { deck } from './deck';
import { aiTiers } from './aiTiers';
import { aiInfo } from './aiInfo';
import { appearanceLab } from './appearanceLab';
import { mention } from './mention';
import { meetings } from './meetings';
import { notion } from './notion';
import { mrCreate } from './mrCreate';
import { mrDetail } from './mrDetail';
import { mrInbox } from './mrInbox';
import { nav } from './nav';
import { overview } from './overview';
import { palette } from './palette';
import { settings } from './settings';
import { showcase } from './showcase';
import { tour } from './tour';
import { testBench } from './testBench';
import { toast } from './toast';
import { usage } from './usage';
import { viewer } from './viewer';
import { pipelines } from './pipelines';
import { promote } from './promote';
import { review } from './review';
import { release } from './release';
import { relayBuild } from './relayBuild';
import { shell } from './shell';
import { voice } from './voice';

/** Bahasa Indonesia. Same keys as `../en`. */
export const id: Messages<typeof en> = {
  nav,
  shell,
  palette,
  branches,
  builds,
  agentBubble,
  voice,
  changelog,
  chatInput,
  chatView,
  cockpit,
  accounts,
  deck,
  aiTiers,
  aiInfo,
  appearanceLab,
  mention,
  notion,
  meetings,
  review,
  testBench,
  toast,
  usage,
  mrCreate,
  mrInbox,
  mrDetail,
  viewer,
  pipelines,
  promote,
  release,
  relayBuild,
  settings,
  showcase,
  tour,
  overview,
};
