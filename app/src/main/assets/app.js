let isEditMode = false;
let pendingUpdateUrl = '';
let keyboardBarOpen = false;
let lastTypedValue = '';

let state = JSON.parse(localStorage.getItem('bt_hid_state_v2')) || {
  scrollSpeed: 1.2,
  cursorSpeed: 1.4,
  btnScale: 1.0,
  naturalScroll: true,
  positions: {}
};

// USB/BT HID Usage Table (Report ID 1)
const CHAR_TO_HID = {
  'a': [0, 4],  'b': [0, 5],  'c': [0, 6],  'd': [0, 7],  'e': [0, 8],  'f': [0, 9],
  'g': [0, 10], 'h': [0, 11], 'i': [0, 12], 'j': [0, 13], 'k': [0, 14], 'l': [0, 15],
  'm': [0, 16], 'n': [0, 17], 'o': [0, 18], 'p': [0, 19], 'q': [0, 20], 'r': [0, 21],
  's': [0, 22], 't': [0, 23], 'u': [0, 24], 'v': [0, 25], 'w': [0, 26], 'x': [0, 27],
  'y': [0, 28], 'z': [0, 29],
  '1': [0, 30], '2': [0, 31], '3': [0, 32], '4': [0, 33], '5': [0, 34],
  '6': [0, 35], '7': [0, 36], '8': [0, 37], '9': [0, 38], '0': [0, 39],
  '\n': [0, 40], '\r': [0, 40], ' ': [0, 44],
  '-': [0, 45], '=': [0, 46], '[': [0, 47], ']': [0, 48], '\\': [0, 49],
  ';': [0, 51], "'": [0, 52], '`': [0, 53], ',': [0, 54], '.': [0, 55], '/': [0, 56],
  'A': [2, 4],  'B': [2, 5],  'C': [2, 6],  'D': [2, 7],  'E': [2, 8],  'F': [2, 9],
  'G': [2, 10], 'H': [2, 11], 'I': [2, 12], 'J': [2, 13], 'K': [2, 14], 'L': [2, 15],
  'M': [2, 16], 'N': [2, 17], 'O': [2, 18], 'P': [2, 19], 'Q': [2, 20], 'R': [2, 21],
  'S': [2, 22], 'T': [2, 23], 'U': [2, 24], 'V': [2, 25], 'W': [2, 26], 'X': [2, 27],
  'Y': [2, 28], 'Z': [2, 29],
  '!': [2, 30], '@': [2, 31], '#': [2, 32], '$': [2, 33], '%': [2, 34],
  '^': [2, 35], '&': [2, 36], '*': [2, 37], '(': [2, 38], ')': [2, 39],
  '_': [2, 45], '+': [2, 46], '{': [2, 47], '}': [2, 48], '|': [2, 49],
  ':': [2, 51], '"': [2, 52], '~': [2, 53], '<': [2, 54], '>': [2, 55], '?': [2, 56]
};

function buzz(ms = 12) {
  if (navigator.vibrate) navigator.vibrate(ms);
}

window.onAndroidEventB64 = function(event, b64Payload) {
  let payload = '';
  try {
    payload = decodeURIComponent(escape(atob(b64Payload)));
  } catch (_) {
    payload = atob(b64Payload);
  }

  const led = document.getElementById('btLed');
  const label = document.getElementById('btLabel');

  if (event === 'BT_CONNECTED') {
    led.classList.add('online');
    label.textContent = payload;
    refreshPairedDevices();
  } else if (event === 'BT_DISCONNECTED') {
    led.classList.remove('online');
    label.textContent = 'Disconnected';
    refreshPairedDevices();
  } else if (event === 'BT_STATUS') {
    label.textContent = payload;
  } else if (event === 'UPDATE_AVAILABLE') {
    try {
      const info = JSON.parse(payload);
      pendingUpdateUrl = info.apkUrl;
      document.getElementById('updateTitle').textContent = `Update ${info.versionName} Ready`;
      document.getElementById('updateNotes').textContent = info.notes || 'Tap Update to install';
      document.getElementById('updateBanner').classList.remove('hidden');
      document.getElementById('updateMsg').textContent = `New version ${info.versionName} found!`;
    } catch (_) {}
  } else if (event === 'UPDATE_STATUS') {
    document.getElementById('updateMsg').textContent = payload;
  }
};

function manualCheckUpdate() {
  document.getElementById('updateMsg').textContent = 'Checking GitHub...';
  if (window.AndroidBridge) AndroidBridge.checkUpdateNow();
}

function triggerInstallUpdate() {
  if (!pendingUpdateUrl) return;
  buzz(20);
  if (window.AndroidBridge) AndroidBridge.installUpdate(pendingUpdateUrl);
}

// HID Action Wrappers
function cmdMedia(code) {
  if (isEditMode) return;
  buzz(16);
  if (window.AndroidBridge) AndroidBridge.sendMedia(code);
}

function cmdKey(mod, keyCode) {
  if (isEditMode) return;
  buzz(12);
  if (window.AndroidBridge) AndroidBridge.sendKey(mod, keyCode);
}

function cmdClick(mask, isDown) {
  if (isEditMode) return;
  buzz(12);
  if (window.AndroidBridge) AndroidBridge.sendClick(mask, isDown);
}

function releaseAllClicks() {
  if (window.AndroidBridge) {
    AndroidBridge.sendClick(1, false);
    AndroidBridge.sendClick(2, false);
    AndroidBridge.sendClick(4, false);
  }
}

function cmdMouse(dx, dy, wheel) {
  if (window.AndroidBridge) {
    AndroidBridge.sendMouse(dx, dy, wheel);
  }
}

// Phone Native Keyboard Toggle & Live Typing Box
function togglePhoneKeyboardBar() {
  keyboardBarOpen = !keyboardBarOpen;
  const box = document.getElementById('liveTypeBox');
  const btn = document.getElementById('kbToggleBtn');
  const input = document.getElementById('phoneTypeInput');

  box.classList.toggle('hidden', !keyboardBarOpen);
  btn.classList.toggle('btn-cyan', keyboardBarOpen);

  if (keyboardBarOpen) {
    input.focus();
    if (window.AndroidBridge && AndroidBridge.showSystemKeyboard) {
      AndroidBridge.showSystemKeyboard();
    }
  } else {
    if (window.AndroidBridge && AndroidBridge.hideSystemKeyboard) {
      AndroidBridge.hideSystemKeyboard();
    }
  }
}

function sendCharInstant(ch) {
  const mapped = CHAR_TO_HID[ch];
  if (mapped && window.AndroidBridge) {
    AndroidBridge.sendKey(mapped[0], mapped[1]);
  }
}

function sendSpecialKey(mod, code) {
  buzz(12);
  if (window.AndroidBridge) AndroidBridge.sendKey(mod, code);
  const input = document.getElementById('phoneTypeInput');
  if (code === 40) {
    input.value = '';
    lastTypedValue = '';
  }
}

function clearLiveBox() {
  const input = document.getElementById('phoneTypeInput');
  input.value = '';
  lastTypedValue = '';
  input.focus();
}

function initLiveInputListener() {
  const input = document.getElementById('phoneTypeInput');

  input.addEventListener('input', () => {
    const curr = input.value;
    if (curr.length > lastTypedValue.length) {
      const added = curr.slice(lastTypedValue.length);
      for (const ch of added) {
        sendCharInstant(ch);
      }
    } else if (curr.length < lastTypedValue.length) {
      const removedCount = lastTypedValue.length - curr.length;
      for (let i = 0; i < removedCount; i++) {
        if (window.AndroidBridge) AndroidBridge.sendKey(0, 42); // Backspace
      }
    }
    lastTypedValue = curr;
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      sendSpecialKey(0, 40);
    } else if (e.key === 'Backspace' && input.value.length === 0) {
      if (window.AndroidBridge) AndroidBridge.sendKey(0, 42);
    }
  });
}

// Button Layout Drag-and-Drop Adjuster
function toggleEditMode() {
  isEditMode = !isEditMode;
  const deck = document.getElementById('controlDeck');
  const btn = document.getElementById('editBtn');
  deck.classList.toggle('editing', isEditMode);
  btn.textContent = isEditMode ? '💾 Save' : '🎛️ Adjust';
  btn.classList.toggle('btn-cyan', isEditMode);
  if (!isEditMode) persistState();
}

function initDraggableDeck() {
  const deck = document.getElementById('controlDeck');
  document.querySelectorAll('.deck-btn').forEach(btn => {
    const id = btn.dataset.id;
    if (state.positions[id]) {
      btn.style.left = state.positions[id].x + 'px';
      btn.style.top = state.positions[id].y + 'px';
    }

    let startX, startY, origX, origY;
    btn.addEventListener('pointerdown', e => {
      if (!isEditMode) return;
      e.preventDefault();
      btn.setPointerCapture(e.pointerId);
      startX = e.clientX;
      startY = e.clientY;
      origX = btn.offsetLeft;
      origY = btn.offsetTop;
    });

    btn.addEventListener('pointermove', e => {
      if (!isEditMode || !btn.hasPointerCapture(e.pointerId)) return;
      const maxX = deck.clientWidth - btn.offsetWidth - 6;
      const maxY = deck.clientHeight - btn.offsetHeight - 6;
      const nx = Math.max(6, Math.min(maxX, origX + (e.clientX - startX)));
      const ny = Math.max(6, Math.min(maxY, origY + (e.clientY - startY)));
      btn.style.left = nx + 'px';
      btn.style.top = ny + 'px';
      state.positions[id] = { x: nx, y: ny };
    });
  });
}

// Smooth Trackpad Cursor + Tap-to-Click (Sub-pixel Accumulation + rAF Flush)
function initTrackpad() {
  const pad = document.getElementById('trackpad');
  let activePointerId = null;
  let lx = 0, ly = 0, startT = 0, moved = false;
  let accX = 0, accY = 0;
  let rafScheduled = false;

  function flushCursor() {
    rafScheduled = false;
    const stepX = Math.trunc(accX);
    const stepY = Math.trunc(accY);
    if (stepX !== 0 || stepY !== 0) {
      accX -= stepX;
      accY -= stepY;
      cmdMouse(
        Math.max(-127, Math.min(127, stepX)),
        Math.max(-127, Math.min(127, stepY)),
        0
      );
    }
    if (activePointerId !== null && (Math.abs(accX) >= 1 || Math.abs(accY) >= 1)) {
      rafScheduled = true;
      requestAnimationFrame(flushCursor);
    }
  }

  pad.addEventListener('pointerdown', e => {
    if (activePointerId !== null) return;
    activePointerId = e.pointerId;
    pad.setPointerCapture(e.pointerId);
    lx = e.clientX;
    ly = e.clientY;
    startT = Date.now();
    moved = false;
    accX = 0;
    accY = 0;
  });

  pad.addEventListener('pointermove', e => {
    if (e.pointerId !== activePointerId) return;
    const rawDx = e.clientX - lx;
    const rawDy = e.clientY - ly;
    lx = e.clientX;
    ly = e.clientY;

    if (Math.abs(rawDx) > 1.5 || Math.abs(rawDy) > 1.5) moved = true;

    accX += rawDx * state.cursorSpeed;
    accY += rawDy * state.cursorSpeed;

    if (!rafScheduled) {
      rafScheduled = true;
      requestAnimationFrame(flushCursor);
    }
  });

  function endTouch(e) {
    if (e.pointerId !== activePointerId) return;
    activePointerId = null;
    flushCursor();
    if (!moved && (Date.now() - startT) < 220) {
      cmdClick(1, true);
      setTimeout(() => cmdClick(1, false), 35);
    }
  }

  pad.addEventListener('pointerup', endTouch);
  pad.addEventListener('pointercancel', endTouch);
}

// Dedicated Side Scroll Strip
function initScrollStrip() {
  const strip = document.getElementById('scrollStrip');
  let activeId = null;
  let sy = 0, acc = 0;

  strip.addEventListener('pointerdown', e => {
    if (activeId !== null) return;
    activeId = e.pointerId;
    strip.setPointerCapture(e.pointerId);
    sy = e.clientY;
    acc = 0;
  });

  strip.addEventListener('pointermove', e => {
    if (e.pointerId !== activeId) return;
    const dy = e.clientY - sy;
    sy = e.clientY;
    acc += dy * state.scrollSpeed;

    if (Math.abs(acc) >= 18) {
      const dir = state.naturalScroll ? -1 : 1;
      const step = Math.trunc(acc / 18) * dir;
      acc %= 18;
      cmdMouse(0, 0, Math.max(-127, Math.min(127, step)));
      buzz(7);
    }
  });

  function endScroll(e) {
    if (e.pointerId === activeId) activeId = null;
  }

  strip.addEventListener('pointerup', endScroll);
  strip.addEventListener('pointercancel', endScroll);
}

// Settings & Bluetooth Connection Manager
function openSettings(tab = 'general') {
  document.getElementById('rngScrollSpeed').value = state.scrollSpeed;
  document.getElementById('rngCursorSpeed').value = state.cursorSpeed;
  document.getElementById('rngBtnScale').value = state.btnScale;
  document.getElementById('chkNaturalScroll').checked = state.naturalScroll;
  updateLabels();
  switchTab(tab);
  document.getElementById('settingsModal').classList.add('open');
  if (tab === 'bt') refreshPairedDevices();
}

function closeSettings() {
  document.getElementById('settingsModal').classList.remove('open');
}

function switchTab(tab) {
  const isBt = tab === 'bt';
  document.getElementById('tabGeneral').classList.toggle('active', !isBt);
  document.getElementById('tabBt').classList.toggle('active', isBt);
  document.getElementById('panelGeneral').classList.toggle('hidden', isBt);
  document.getElementById('panelBt').classList.toggle('hidden', !isBt);
  if (isBt) refreshPairedDevices();
}

function updateLabels() {
  document.getElementById('lblScrollSpeed').textContent = state.scrollSpeed.toFixed(1) + 'x';
  document.getElementById('lblCursorSpeed').textContent = state.cursorSpeed.toFixed(1) + 'x';
  document.getElementById('lblBtnScale').textContent = Math.round(state.btnScale * 100) + '%';
  document.querySelectorAll('.deck-btn').forEach(b => {
    b.style.transform = `scale(${state.btnScale})`;
  });
}

function saveSettings() {
  state.scrollSpeed = parseFloat(document.getElementById('rngScrollSpeed').value);
  state.cursorSpeed = parseFloat(document.getElementById('rngCursorSpeed').value);
  state.btnScale = parseFloat(document.getElementById('rngBtnScale').value);
  state.naturalScroll = document.getElementById('chkNaturalScroll').checked;
  updateLabels();
  persistState();
}

function persistState() {
  localStorage.setItem('bt_hid_state_v2', JSON.stringify(state));
}

function resetAllLayout() {
  localStorage.removeItem('bt_hid_state_v2');
  location.reload();
}

function btDiscoverable() {
  if (window.AndroidBridge) AndroidBridge.makeDiscoverable();
}
function btSystemSettings() {
  if (window.AndroidBridge) AndroidBridge.openSystemBluetoothSettings();
}
function btDisconnect() {
  if (window.AndroidBridge) AndroidBridge.disconnectDevice();
}

function refreshPairedDevices() {
  const listEl = document.getElementById('pairedList');
  if (!window.AndroidBridge) return;
  try {
    const devices = JSON.parse(AndroidBridge.getPairedDevices());
    if (!devices.length) {
      listEl.innerHTML = '<div class="empty-msg">No paired devices found. Tap "Pair New Device" first.</div>';
      return;
    }
    listEl.innerHTML = devices.map(d => `
      <div class="device-card">
        <div>
          <div style="font-weight:700; font-size:13.5px;">${d.name}</div>
          <div style="font-size:11px; color:#94a3b8;">${d.address}</div>
        </div>
        <button class="btn-3d ${d.connected ? 'btn-cyan' : ''}" onclick="AndroidBridge.connectDevice('${d.address}')">
          ${d.connected ? 'Connected' : 'Connect'}
        </button>
      </div>
    `).join('');
  } catch (e) {
    listEl.innerHTML = '<div class="empty-msg">Grant Bluetooth permissions first.</div>';
  }
}

initLiveInputListener();
initDraggableDeck();
initTrackpad();
initScrollStrip();
updateLabels();
