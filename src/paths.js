import path from 'node:path';

/** Raiz do projeto (este arquivo vive em src/). */
export const ROOT = path.resolve(import.meta.dirname, '..');
export const PUBLIC_DIR = path.resolve(ROOT, 'public');
