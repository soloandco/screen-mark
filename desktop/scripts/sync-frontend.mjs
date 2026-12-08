// Assembles desktop/dist/ from two sources, so the extension stays the single
// source of truth for the shared editor core:
//   1. ../extension  — reused verbatim (editor core, styles, i18n, icons)
//   2. ./src         — desktop-only files (region overlay, Tauri glue, styles)
// editor.html is taken from the extension and patched here (capture buttons +
// a desktop.css link + the desktop.js bridge) rather than kept as a copy.
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const extension = resolve(here, '../../extension');
const src = resolve(here, '../src');
const dist = resolve(here, '../dist');

// Files reused from the extension unchanged. None of these reference chrome.*.
const SHARED = [
  'editor.css', 'language.css', 'selection.css',
  'editor.js', 'model.js', 'render.js', 'i18n.js', 'translations.js', 'storage.js'
];

await rm(dist, { recursive: true, force: true });
await mkdir(dist, { recursive: true });

for (const file of SHARED) {
  await cp(resolve(extension, file), resolve(dist, file));
}
await cp(resolve(extension, 'icons'), resolve(dist, 'icons'), { recursive: true });

// Desktop-only files.
for (const file of ['desktop.js', 'desktop.css', 'region.html', 'region.js']) {
  await cp(resolve(src, file), resolve(dist, file));
}

// Patch the extension's editor.html for the desktop app.
let html = await readFile(resolve(extension, 'editor.html'), 'utf8');

function inject(marker, snippet, { before = true } = {}) {
  if (!html.includes(marker)) throw new Error(`sync-frontend: marker not found in editor.html: ${marker}`);
  html = html.replace(marker, before ? snippet + marker : marker + snippet);
}

// 1. Load desktop.css alongside the shared editor styles.
inject('<link rel="stylesheet" href="language.css">',
  '<link rel="stylesheet" href="desktop.css">', { before: false });

// 2. Capture buttons in the top bar, before "Open image".
inject('<button id="open-file" class="quiet"',
  '<button id="cap-full-top" class="quiet cap-btn" data-capture="full"><span class="cap-label" data-cap="full"></span></button>' +
  '<button id="cap-region-top" class="quiet cap-btn" data-capture="region"><span class="cap-label" data-cap="region"></span></button>');

// 3. Prominent capture buttons in the empty state, before "Open image file".
inject('<button id="empty-open" class="primary">',
  '<div class="capture-actions">' +
  '<button class="primary cap-btn" data-capture="full"><span class="cap-label" data-cap="full"></span><span aria-hidden="true">⤢</span></button>' +
  '<button class="secondary cap-btn" data-capture="region"><span class="cap-label" data-cap="region"></span></button>' +
  '</div>');

// 4. Load the Tauri bridge before the editor module.
inject('<script type="module" src="editor.js"></script>',
  '<script type="module" src="desktop.js"></script>', { before: true });

await writeFile(resolve(dist, 'editor.html'), html);

console.log(`sync-frontend: wrote ${dist}`);
