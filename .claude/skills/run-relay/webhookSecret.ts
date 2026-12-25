// Prints a repo's GitLab webhook secret from the isolated instance's database (the API never returns it).
// Run from apps/server: MASTER_KEY=… DATA_DIR=… npx tsx ../../.claude/skills/run-relay/webhookSecret.ts <repoId>
import { join } from 'node:path';
import { SecretBox } from '../../../apps/server/src/config/crypto';
import { ConfigStore } from '../../../apps/server/src/config/store';
import { openDatabase } from '../../../apps/server/src/db';

const app = openDatabase(join(process.env.DATA_DIR!, 'app.db'));
const store = new ConfigStore(app, SecretBox.fromEnv(process.env.MASTER_KEY!), Date.now);
process.stdout.write(store.getWebhookSecret(process.argv[2]!) ?? '');
app.close();
