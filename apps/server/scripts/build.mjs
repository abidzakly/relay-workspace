// Bundles the server with esbuild. Workspace package @relay/shared is bundled in
// (it ships TypeScript source); every other dependency stays external (native modules etc.).
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { build } from 'esbuild';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const external = Object.keys({ ...pkg.dependencies })
  .filter((name) => !name.startsWith('@relay/'))
  .flatMap((name) => [name, `${name}/*`]);

await build({
  entryPoints: ['src/index.ts'],
  outfile: 'dist/index.js',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: true,
  external,
  banner: {
    // some deps are CJS and call require() inside the ESM bundle
    js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);",
  },
  logLevel: 'info',
});

/**
 * What this bundle was built from, read by the "Rebuild Relay" check (src/services/relayBuild): the commit, the branch and
 * every changed or added file by blob hash (deletions left out). Same shape as `takeSnapshot()` in
 * src/services/relayBuild/snapshot.ts; keep the two in step. No git (a tarball build): `commit` is null and the check
 * stays quiet.
 */
function buildInfo() {
  const git = (args, input, cwd) =>
    execFileSync('git', ['-c', 'core.fileMode=false', ...args], {
      cwd,
      encoding: 'utf8',
      input,
      stdio: ['pipe', 'pipe', 'ignore'],
      maxBuffer: 64 * 1024 * 1024,
    });
  try {
    // Status paths are repo-relative, so every later call runs at the top level.
    const root = git(['rev-parse', '--show-toplevel']).trim();
    const at = (args, input) => git(args, input, root);
    const commit = at(['rev-parse', 'HEAD']).trim() || null;
    let branch = null;
    try {
      branch = at(['branch', '--show-current']).trim() || null;
    } catch {
      // detached or old git
    }
    const parts = at(['status', '--porcelain=v1', '-z', '--untracked-files=all']).split('\0');
    const paths = [];
    for (let k = 0; k < parts.length; k++) {
      const e = parts[k];
      if (e.length < 4) continue;
      const xy = e.slice(0, 2);
      if (xy[0] === 'R' || xy[0] === 'C') k++;
      if (xy.includes('D')) continue;
      paths.push(e.slice(3));
    }
    const dirty = {};
    if (paths.length > 0) {
      const hashes = at(['hash-object', '--stdin-paths'], `${paths.join('\n')}\n`)
        .trim()
        .split('\n');
      paths.forEach((p, k) => {
        if (hashes[k]) dirty[p] = hashes[k];
      });
    }
    // The label the web app shows (vite.config.ts reads the same): "Update Relay" offers a rebuild when a newer
    // release tag is out, even if no file changed.
    let version = null;
    try {
      version = process.env.RELAY_VERSION || at(['describe', '--tags', '--always']).trim() || null;
    } catch {
      // no commits
    }
    return { commit, branch, dirty, version, builtAt: new Date().toISOString() };
  } catch {
    return {
      commit: null,
      branch: null,
      dirty: {},
      version: process.env.RELAY_VERSION || null,
      builtAt: new Date().toISOString(),
    };
  }
}

mkdirSync('dist', { recursive: true });
writeFileSync('dist/build-info.json', `${JSON.stringify(buildInfo())}\n`);
