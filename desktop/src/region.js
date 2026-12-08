// Full-screen overlay for area capture. Shows the frozen primary-monitor
// screenshot (provided by Rust) and lets the user drag a rectangle. On release
// the selection is mapped from on-screen pixels back to the screenshot's
// physical pixels and sent to Rust to crop. Styling is the shared selection.css.
import { initI18n, regionCopy } from './i18n.js';

const invoke = globalThis.__TAURI__?.core?.invoke;
const $ = selector => document.querySelector(selector);
const stage = $('#stage');
const surface = $('#surface');
const img = $('#capture-image');
const selection = $('#selection');
const statusEl = $('#status');
const dimensionsEl = $('#dimensions');

let text = regionCopy().copy;
let start = null;
let committed = false;

function setStatus(message, error = false) {
  statusEl.textContent = message;
  statusEl.className = error ? 'error' : '';
}

function fitImage() {
  img.style.maxWidth = `${Math.max(1, stage.clientWidth - 48)}px`;
  img.style.maxHeight = `${Math.max(1, stage.clientHeight - 48)}px`;
}

function scale() {
  const rect = img.getBoundingClientRect();
  return { rect, factor: img.naturalWidth / rect.width };
}

function resetSelection() {
  start = null;
  selection.hidden = true;
  dimensionsEl.textContent = '';
}

surface.addEventListener('pointerdown', event => {
  if (committed || event.button !== 0) return;
  event.preventDefault();
  surface.setPointerCapture(event.pointerId);
  const { rect } = scale();
  start = {
    x: Math.min(Math.max(event.clientX, rect.left), rect.right),
    y: Math.min(Math.max(event.clientY, rect.top), rect.bottom)
  };
  selection.hidden = false;
});

surface.addEventListener('pointermove', event => {
  if (!start) return;
  const { rect, factor } = scale();
  const x = Math.min(Math.max(event.clientX, rect.left), rect.right);
  const y = Math.min(Math.max(event.clientY, rect.top), rect.bottom);
  const left = Math.min(start.x, x);
  const top = Math.min(start.y, y);
  const width = Math.abs(x - start.x);
  const height = Math.abs(y - start.y);
  selection.style.left = `${left - rect.left}px`;
  selection.style.top = `${top - rect.top}px`;
  selection.style.width = `${width}px`;
  selection.style.height = `${height}px`;
  dimensionsEl.textContent = `${Math.round(width * factor)} × ${Math.round(height * factor)} px`;
});

surface.addEventListener('pointerup', async event => {
  if (!start) return;
  const { rect, factor } = scale();
  const x = Math.min(Math.max(event.clientX, rect.left), rect.right);
  const y = Math.min(Math.max(event.clientY, rect.top), rect.bottom);
  const left = Math.min(start.x, x);
  const top = Math.min(start.y, y);
  const width = Math.abs(x - start.x);
  const height = Math.abs(y - start.y);
  resetSelection();
  if (width < 4 || height < 4) { setStatus(text.tiny, true); return; }
  committed = true;
  setStatus(text.label);
  try {
    await invoke('commit_region', {
      x: Math.round((left - rect.left) * factor),
      y: Math.round((top - rect.top) * factor),
      w: Math.max(1, Math.round(width * factor)),
      h: Math.max(1, Math.round(height * factor))
    });
  } catch (error) {
    committed = false;
    setStatus(text.failure.replace('{error}', error), true);
  }
});

function cancel() {
  if (committed) return;
  committed = true;
  invoke?.('cancel_region').catch(() => {});
}

$('#cancel').addEventListener('click', cancel);
document.addEventListener('keydown', event => { if (event.key === 'Escape') cancel(); });
window.addEventListener('resize', fitImage);

initI18n(() => {
  text = regionCopy().copy;
  $('#guide').textContent = text.guide;
  if (!start && !committed) setStatus(text.guide);
});

async function load() {
  if (!invoke) { setStatus('데스크톱 앱에서만 사용할 수 있음.', true); return; }
  try {
    const shot = await invoke('region_screenshot');
    img.src = shot.data;
    await img.decode().catch(() => {});
    fitImage();
    surface.hidden = false;
    surface.focus();
    setStatus(text.guide);
  } catch (error) {
    setStatus(text.failure.replace('{error}', error), true);
  }
}

load();
