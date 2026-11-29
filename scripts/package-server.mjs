import {
  mkdirSync,
  copyFileSync,
  cpSync,
  readFileSync,
  existsSync,
  readdirSync,
  lstatSync,
} from 'node:fs';
import { resolve, join } from 'node:path';
import { spawnSync } from 'node:child_process';
const withPush = process.argv.includes('--with-push-deps');
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const target = resolve(`release/PartyUp-${version}-Server`);
if (existsSync(target)) throw new Error(`Staging directory already exists: ${target}`);
mkdirSync(join(target, 'scripts'), { recursive: true });
cpSync('server', join(target, 'server'), { recursive: true });
for (const file of [
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  '.env.example',
  '.env.http.example',
  'Start-Server.vbs',
  'Stop-Server.vbs',
  'Configure-Push.cmd',
  'LICENSE',
])
  if (!withPush || !file.startsWith('pnpm-')) copyFileSync(file, join(target, file));
copyFileSync('scripts/backup.mjs', join(target, 'scripts/backup.mjs'));
copyFileSync('scripts/server-windows.ps1', join(target, 'scripts/server-windows.ps1'));
copyFileSync('scripts/configure-push.ps1', join(target, 'scripts/configure-push.ps1'));
copyFileSync('scripts/check-firebase.mjs', join(target, 'scripts/check-firebase.mjs'));
copyFileSync('docs/SERVER.md', join(target, 'SERVER.md'));
copyFileSync('docs/MOBILE-PUSH.md', join(target, 'MOBILE-PUSH.md'));
copyFileSync('docs/FOR-FRIEND.md', join(target, 'READ-ME-FIRST.txt'));
copyFileSync('docs/FOR-FRIEND.md', join(target, 'FOR-FRIEND.md'));
if (withPush) {
  const { writeFileSync } = await import('node:fs');
  const admin = JSON.parse(
    readFileSync(new URL('../node_modules/firebase-admin/package.json', import.meta.url), 'utf8'),
  );
  const manifest = {
    name: 'partyup-server',
    version,
    private: true,
    type: 'module',
    license: 'MIT',
    engines: { node: '>=24.0.0' },
    scripts: { server: 'node --env-file-if-exists=.env server/index.mjs' },
    dependencies: { 'firebase-admin': admin.version },
  };
  writeFileSync(join(target, 'package.json'), JSON.stringify(manifest, null, 2) + '\n');
  // Hoisted + copy produces a portable node_modules tree without links to this PC's store.
  const installed = spawnSync(
    process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm',
    [
      'install',
      '--prod',
      '--ignore-scripts',
      '--ignore-workspace',
      '--node-linker=hoisted',
      '--package-import-method=copy',
    ],
    { cwd: target, stdio: 'inherit', shell: process.platform === 'win32' },
  );
  if (installed.status !== 0) throw new Error('Cannot prepare portable Firebase dependencies');
  function requirePortable(directory) {
    for (const name of readdirSync(directory)) {
      const path = join(directory, name);
      const entry = lstatSync(path);
      if (entry.isSymbolicLink())
        throw new Error('Server package contains a non-portable link: ' + path);
      if (entry.isDirectory()) requirePortable(path);
    }
  }
  requirePortable(join(target, 'node_modules'));
  const android = JSON.parse(readFileSync('android/app/google-services.json', 'utf8'));
  writeFileSync(
    join(target, 'push-project.json'),
    JSON.stringify(
      { projectId: android.project_info.project_id, androidPackage: 'com.partyup.app' },
      null,
      2,
    ) + '\n',
  );
}
console.log(target);
