// Desktop bridge for the Screen Mark editor running inside a Tauri WebView2
// window. The editor UI (editor.js and its modules) is reused unchanged; this
// file adds the three things the browser extension got from Chrome APIs:
//   1. OS-level screen / area capture (Rust commands).
//   2. Reliable image copy to the Windows clipboard (Rust, via arboard).
//   3. A native Save dialog for PNG export (Rust, via rfd).
import { putCapture, cleanOldCaptures } from './storage.js';
import { getLanguage } from './i18n.js';

const TAURI = globalThis.__TAURI__;
const invoke = TAURI?.core?.invoke;

// Capture-button labels. The editor's shared translations.js is not edited, so
// these desktop-only strings live here and follow the same four languages.
const LABELS = {
  full: { en: 'Capture screen', ko: '전체 화면 캡처', ja: '画面全体をキャプチャ', es: 'Capturar pantalla' },
  region: { en: 'Capture area', ko: '영역 선택 캡처', ja: '範囲を選択', es: 'Capturar área' }
};

function applyLabels() {
  const lang = getLanguage();
  for (const node of document.querySelectorAll('.cap-label[data-cap]')) {
    node.textContent = LABELS[node.dataset.cap]?.[lang] ?? LABELS[node.dataset.cap]?.en ?? '';
  }
}

function setStatus(message, error = false) {
  const status = document.getElementById('status');
  if (!status) return;
  status.textContent = message;
  status.className = error ? 'error' : '';
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(reader.error || new Error('Could not read image.'));
    reader.readAsDataURL(blob);
  });
}

function captureTitle() {
  const now = new Date();
  const pad = value => String(value).padStart(2, '0');
  return `ScreenMark-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}.png`;
}

// Stores a freshly captured image, then reopens the editor on it. The editor's
// own ?id= load path (already tested in the extension) displays it and, with
// &copy, copies it to the clipboard right away.
async function openCapture(dataUrl) {
  try {
    const blob = await (await fetch(dataUrl)).blob();
    const id = crypto.randomUUID();
    await putCapture({ id, blob, title: captureTitle(), createdAt: Date.now(), document: { shapes: [], crop: null, nextNumber: 1 } });
    cleanOldCaptures().catch(() => {});
    location.href = `editor.html?id=${encodeURIComponent(id)}&copy`;
  } catch (error) {
    setStatus(`캡처를 열지 못함: ${error.message}`, true);
  }
}

function wireCaptureButtons() {
  for (const button of document.querySelectorAll('[data-capture]')) {
    button.addEventListener('click', async () => {
      if (!invoke) { setStatus('데스크톱 앱에서만 캡처할 수 있음.', true); return; }
      try {
        if (button.dataset.capture === 'full') openCapture(await invoke('capture_fullscreen'));
        else await invoke('begin_region_capture'); // result arrives via the capture-ready event
      } catch (error) {
        setStatus(`캡처 실패: ${error}`, true);
      }
    });
  }
}

// WebView2 will not reliably write an image with navigator.clipboard.write, so
// route image/png writes through the Rust clipboard command. The editor's copy
// code is left untouched and keeps calling navigator.clipboard.write.
function installClipboardBridge() {
  if (!invoke || !navigator.clipboard) return;
  const original = navigator.clipboard.write?.bind(navigator.clipboard);
  navigator.clipboard.write = async items => {
    for (const item of items) {
      if (item.types?.includes('image/png')) {
        const blob = await item.getType('image/png');
        await invoke('copy_png_to_clipboard', { data: await blobToBase64(blob) });
        return;
      }
    }
    if (original) return original(items);
    throw new Error('Unsupported clipboard content.');
  };
}

// The editor saves a PNG by clicking a detached <a download>. Intercept that
// click and hand the bytes to the native Save dialog.
function installSaveBridge() {
  if (!invoke) return;
  const originalClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (!this.hasAttribute('download')) return originalClick.apply(this, arguments);
    const href = this.href;
    const name = this.getAttribute('download') || 'capture.png';
    (async () => {
      try {
        const blob = await (await fetch(href)).blob();
        const saved = await invoke('save_png', { data: await blobToBase64(blob), name });
        if (saved) setStatus(`PNG 저장됨: ${saved}`);
      } catch (error) {
        setStatus(`파일 저장 실패: ${error}`, true);
      }
    })();
  };
}

installClipboardBridge();
installSaveBridge();
wireCaptureButtons();
applyLabels();

// Keep the capture-button labels in step with the editor's language picker.
for (const select of document.querySelectorAll('[data-language-picker]')) {
  select.addEventListener('change', applyLabels);
}
window.addEventListener('storage', event => { if (event.key === 'screen-mark.language' || event.key === null) applyLabels(); });

TAURI?.event?.listen('capture-ready', event => openCapture(event.payload.data));
