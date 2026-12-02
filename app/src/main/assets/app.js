let isEditMode = false;
let pendingUpdateUrl = '';

let state = JSON.parse(localStorage.getItem('bt_hid_state_v1')) || {
  scrollSpeed: 1.2,
  cursorSpeed: 1.3,
  btnScale: 1.0,
  naturalScroll: true,
  positions: {}
};

const HID_KEYS = {
  Q:20, W:26, E:8, R:21, T:23, Y:28, U:24, I:12, O:18, P:19,
  A:4, S:22, D:7, F:9, G:10, H:11, J:13, K:14, L:15,
  Z:29, X:27, C:6, V:25, B:5, N:17, M:16, DEL:42
};

function buzz(ms = 15) {
  if (navigator.vibrate) navigator.vibrate(ms);
}

// Decode Base64 payload sent by MainActivity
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

// Bridge Wrappers
function cmdMedia(code) {
  if (isEditMode) return;
  buzz(18);
  if (window.AndroidBridge) AndroidBridge.sendMedia(code);
}

function cmdKey(mod, keyCode) {
  if (isEditMode) return;
  buzz(14);
  if (window.AndroidBridge) AndroidBridge.sendKey(mod, keyCode);
}

function cmdClick(mask, isDown) {
  buzz(14);
  if (window.AndroidBridge) AndroidBridge.sendClick(mask, isDown);
}

function cmdMouse(dx, dy, wheel) {
  if (window.AndroidBridge) {
    AndroidBridge.sendMouse(Math.round(dx), Math.round(dy), Math.round(wheel));
  }
}

function buildKeyboard() {
  const rows = [
    ['Q','W','E','R','T','Y','U','I','O','P'],
    ['A','S','D','F','G','H','J','K','L'],
    ['Z','X','C','V','B','N','M','DEL']
  ];
  rows.forEach((letters, idx) => {
    const rowEl = document.getElementById('kbRow' + (idx + 1));
    letters.forEach(ch => {
      const btn = document.createElement('button');
      btn.className = 'btn-3d key-btn';
      btn.textContent = ch === 'DEL' ? '⌫' : ch;
      btn.onclick = () => cmdKey(0, HID_KEYS[ch]);
      rowEl.appendChild(btn);
    });
  });
}

function toggleKeyboard() {
  document.getElementById('keyboardDrawer').classList.toggle('open');
}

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

function initTrackpad() {
  const pad = document.getElementById('trackpad');
  let lx = 0, ly = 0, startT = 0, moved = false;

  pad.addEventListener('pointerdown', e => {
    pad.setPointerCapture(e.pointerId);
    lx = e.clientX;
    ly = e.clientY;
    startT = Date.now();
    moved = false;
  });

  pad.addEventListener('pointermove', e => {
    if (!pad.hasPointerCapture(e.pointerId)) return;
    const dx = e.clientX - lx;
    const dy = e.clientY - ly;
    if (Math.abs(dx) > 2 || Math.abs(dy) > 2) moved = true;
    lx = e.clientX;
    ly = e.clientY;
    cmdMouse(dx * state.cursorSpeed, dy * state.cursorSpeed, 0);
  });

  pad.addEventListener('pointerup', () => {
    if (!moved && (Date.now() - startT) < 220) {
      cmdClick(1, true);
      setTimeout(() => cmdClick(1, false), 30);
    }
  });
}

function initScrollStrip() {
  const strip = document.getElementById('scrollStrip');
  let sy = 0, acc = 0;

  strip.addEventListener('pointerdown', e => {
    strip.setPointerCapture(e.pointerId);
    sy = e.clientY;
    acc = 0;
  });

  strip.addEventListener('pointermove', e => {
    if (!strip.hasPointerCapture(e.pointerId)) return;
    const dy = e.clientY - sy;
    sy = e.clientY;
    acc += dy * state.scrollSpeed;

    if (Math.abs(acc) >= 20) {
      const dir = state.naturalScroll ? -1 : 1;
      const step = Math.trunc((acc / 20)) * dir;
      cmdMouse(0, 0, step);
      buzz(8);
      acc %= 20;
    }
  });
}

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
  localStorage.setItem('bt_hid_state_v1', JSON.stringify(state));
}

function resetAllLayout() {
  localStorage.removeItem('bt_hid_state_v1');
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

buildKeyboard();
initDraggableDeck();
initTrackpad();
initScrollStrip();
updateLabels();
