import fs from 'node:fs';
import path from 'node:path';

/** Raiz do projeto (este arquivo vive em src/). */
export const ROOT = path.resolve(import.meta.dirname, '..');

const angularDist = path.resolve(ROOT, 'frontend', 'dist', 'sistema-odontologico-frontend', 'browser');
const legacyPublic = path.resolve(ROOT, 'public');

// Prefere o build Angular quando existir; fallback para o frontend legado.
export const PUBLIC_DIR = fs.existsSync(angularDist) ? angularDist : legacyPublic;
