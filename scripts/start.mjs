import { existsSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const frontendDir = path.join(root, 'frontend');
const frontendNodeModules = path.join(frontendDir, 'node_modules');
const frontendDistIndex = path.join(frontendDir, 'dist', 'sistema-odontologico-frontend', 'browser', 'index.html');

function run(command, args, cwd) {
  const result = spawnSync(command, args, {
    cwd,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

const npmCmd = 'npm';

if (!existsSync(frontendNodeModules)) {
  console.log('[start] Instalando dependencias do frontend...');
  run(npmCmd, ['--prefix', 'frontend', 'install', '--no-audit', '--no-fund'], root);
}

console.log('[start] Gerando build do frontend Angular...');
run(npmCmd, ['--prefix', 'frontend', 'run', 'build'], root);

console.log('[start] Iniciando servidor...');
await import('../server.js');
