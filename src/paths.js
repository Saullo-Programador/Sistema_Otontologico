import fs from 'node:fs';
import path from 'node:path';

/** Raiz do projeto (este arquivo vive em src/). */
export const ROOT = path.resolve(import.meta.dirname, '..');

// Em desenvolvimento o painel Angular e gerado em frontend/dist pelo `npm start`.
const angularDist = path.resolve(ROOT, 'frontend', 'dist', 'sistema-odontologico-frontend', 'browser');
// No pacote portatil (build:dist) apenas o build pronto e copiado para ui/.
const packagedUi = path.resolve(ROOT, 'ui');

const candidates = process.env.PUBLIC_DIR
  ? [path.resolve(process.env.PUBLIC_DIR), angularDist, packagedUi]
  : [angularDist, packagedUi];

// Usa a primeira pasta que realmente contenha o index do painel.
export const PUBLIC_DIR = candidates.find((dir) => fs.existsSync(path.join(dir, 'index.html'))) || angularDist;
