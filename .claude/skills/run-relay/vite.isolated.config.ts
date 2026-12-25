// The web app's own Vite config, with /api and /apks sent to the isolated server (driver.mjs `up`) instead of :3000,
// where the user's everyday Relay usually runs. Used as: (cd apps/web && npx vite --config <this file>).
import base from '../../../apps/web/vite.config';

const port = process.env.RELAY_RUN_DASHBOARD_PORT ?? '3100';

export default {
  ...base,
  root: new URL('../../../apps/web/', import.meta.url).pathname,
  server: {
    ...base.server,
    proxy: {
      '/api': `http://127.0.0.1:${port}`,
      '/apks': `http://127.0.0.1:${port}`,
    },
  },
};
