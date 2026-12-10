// SeenIt 메뉴 막대 앱
// 메뉴 막대에 말풍선 아이콘을 두고, 누르거나 단축키(기본 ⌘⇧Space)를 누르면 단톡방 창이 열린다.
// 서버는 원래 폴더(ai-chat-room)의 server.js를 그대로 켠다. 대화 저장 위치(data/)도 그대로다.
// 이미 start.command로 서버가 켜져 있으면 새로 켜지 않고 그 서버에 붙는다.

const { app, BrowserWindow, Tray, Menu, globalShortcut, nativeImage, shell, screen, dialog } = require('electron');
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT) || 4317;
const URL = `http://127.0.0.1:${PORT}`;
const PROJECT_DIR = findProjectDir();
const LOG_FILE = path.join(PROJECT_DIR, 'data', 'desktop-server.log');
const CONFIG_FILE = path.join(app.getPath('userData'), 'config.json');
const DEFAULT_HOTKEY = 'CommandOrControl+Shift+Space';

let tray = null;
let win = null;
let server = null;        // 이 앱이 직접 켠 서버 (이미 켜져 있던 서버에 붙었으면 null)
let quitting = false;
let config = loadConfig();

// 앱 묶음(.app) 안에는 server.js가 없으니, 빌드할 때 적어 둔 원래 폴더를 쓴다.
function findProjectDir() {
  if (process.env.SEENIT_DIR) return process.env.SEENIT_DIR;
  try {
    return require('./project.json').dir;
  } catch (_) {
    return path.resolve(__dirname, '..');
  }
}

function loadConfig() {
  try {
    return { hotkey: DEFAULT_HOTKEY, pinned: false, ...JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) };
  } catch (_) {
    return { hotkey: DEFAULT_HOTKEY, pinned: false };
  }
}

function saveConfig() {
  fs.mkdirSync(path.dirname(CONFIG_FILE), { recursive: true });
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2));
}

// ---- 서버 ----

function ping() {
  return new Promise(resolve => {
    const req = http.get(URL, { timeout: 1500 }, res => {
      res.resume();
      resolve(true);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
  });
}

async function waitForServer(ms) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (await ping()) return true;
    await new Promise(r => setTimeout(r, 400));
  }
  return false;
}

// start.command와 똑같이 로그인 셸로 켠다. 그래야 nvm의 node, claude·codex·agy를 찾는다.
// (Finder에서 연 앱은 터미널의 PATH를 모른다)
// server.js가 '다시 켜기'를 요청하면 코드 75로 꺼진다 (start.command처럼 바로 다시 켠다).
// 1분 안에 3번 넘게 반복되면 무언가 고장난 것이라 멈추고 알린다.
const RESTART_CODE = 75;
let restartTimes = [];

function startServer({ append = false } = {}) {
  fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
  const log = fs.openSync(LOG_FILE, append ? 'a' : 'w');
  const script = [
    '[ -f "$HOME/.zshrc" ] && source "$HOME/.zshrc" >/dev/null 2>&1',
    'export NVM_DIR="$HOME/.nvm"',
    '[ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh" >/dev/null 2>&1',
    'exec node server.js',
  ].join('\n');
  server = spawn('/bin/zsh', ['-l', '-c', script], {
    cwd: PROJECT_DIR,
    env: { ...process.env, PORT: String(PORT) },
    stdio: ['ignore', log, log],
  });
  const me = server;
  server.on('exit', code => {
    if (server === me) server = null;
    if (!quitting && code === RESTART_CODE && !server) {
      const now = Date.now();
      restartTimes = restartTimes.filter(t => now - t < 60000);
      restartTimes.push(now);
      if (restartTimes.length <= 3) {
        startServer({ append: true });
        waitForServer(20000).then(ok => { if (ok && win) win.loadURL(URL); updateTrayMenu(); });
        return;
      }
      restartTimes = [];
      dialog.showMessageBox({
        type: 'error',
        message: '서버가 1분 안에 여러 번 다시 켜져서 멈췄어요.',
        detail: `기록 파일에서 이유를 확인한 뒤 메뉴의 '서버 켜기'를 눌러 주세요.\n${LOG_FILE}`,
      });
    }
    if (!quitting) {
      updateTrayMenu();
      tray && tray.setToolTip(`SeenIt — 서버가 꺼졌어요 (코드 ${code})`);
    }
  });
  fs.closeSync(log);
}

function stopServer() {
  return new Promise(resolve => {
    if (!server) return resolve();
    const child = server;
    const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 4000);
    child.once('exit', () => { clearTimeout(timer); resolve(); });
    child.kill('SIGTERM'); // server.js가 터널을 정리하고 꺼진다
  });
}

async function ensureServer() {
  if (await ping()) return true;
  if (!fs.existsSync(path.join(PROJECT_DIR, 'server.js'))) {
    dialog.showErrorBox('SeenIt', `server.js를 찾지 못했어요.\n${PROJECT_DIR}\n\n폴더를 옮겼다면 desktop 폴더에서 npm run install-app을 다시 실행해 주세요.`);
    return false;
  }
  startServer();
  const ok = await waitForServer(20000);
  if (!ok) {
    const again = await dialog.showMessageBox({
      type: 'error',
      message: '단톡방 서버가 켜지지 않았어요.',
      detail: `기록 파일을 열어 이유를 확인해 보세요.\n${LOG_FILE}`,
      buttons: ['기록 열기', '닫기'],
    });
    if (again.response === 0) shell.openPath(LOG_FILE);
  }
  return ok;
}

async function restartServer() {
  await stopServer();
  if (await ping()) {
    dialog.showMessageBox({ message: '다른 곳(start.command 등)에서 켠 서버가 돌고 있어서 다시 켤 수 없어요.', detail: '그 터미널 창을 닫은 뒤 다시 시도해 주세요.' });
    return;
  }
  if (await ensureServer()) win && win.loadURL(URL);
  updateTrayMenu();
}

// ---- 창 ----

function createWindow() {
  win = new BrowserWindow({
    width: config.width || 460,
    height: config.height || 720,
    minWidth: 360,
    minHeight: 480,
    show: false,
    frame: false,
    resizable: true,
    movable: true,
    fullscreenable: false,
    skipTaskbar: true,
    backgroundColor: '#ffffff',
    webPreferences: { contextIsolation: true, sandbox: true },
  });
  // 전체 화면 앱 위에서도, 어느 데스크톱에서도 뜨게
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

  win.loadURL(URL);

  // 새 창 링크(사진, 외부 주소)는 기본 브라우저로 연다
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(URL + '/uploads/')) return { action: 'allow' };
    shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(URL)) { e.preventDefault(); shell.openExternal(url); }
  });

  // Esc로 숨기기
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.key === 'Escape' && !input.meta && !input.control && !input.alt) {
      // 페이지 안의 팝업(메뉴·설정·초대·@자동완성·방 목록)이 열려 있으면 그것만 닫히게 두고,
      // 아무것도 안 열려 있을 때만 창을 숨긴다. (이 검사는 페이지가 Esc를 받기 전에 돈다)
      const busy = `!!(document.querySelector('#menu:not([hidden]), #modal:not([hidden]), #invite-modal:not([hidden]), #settings-modal:not([hidden])')
        || document.body.classList.contains('rooms-open')
        || [...document.querySelectorAll('[id*="pop"], [class*="pop"]')].some(el => !el.hidden && el.offsetParent))`;
      win.webContents.executeJavaScript(busy, true)
        .then(busy => { if (!busy) hideWindow(); })
        .catch(() => {});
    }
  });

  win.on('blur', () => {
    if (!config.pinned && !win.webContents.isDevToolsOpened()) hideWindow();
  });

  win.on('resize', () => {
    const [width, height] = win.getSize();
    config.width = width;
    config.height = height;
    clearTimeout(win._saveTimer);
    win._saveTimer = setTimeout(saveConfig, 500);
  });

  win.on('close', e => {
    if (!quitting) { e.preventDefault(); hideWindow(); }
  });

  // 서버가 늦게 켜졌거나 다시 켜졌으면 다시 불러온다
  win.webContents.on('did-fail-load', (_e, code) => {
    if (code === -3) return; // 사용자가 멈춘 것
    setTimeout(() => win && !win.isDestroyed() && win.loadURL(URL), 1500);
  });
}

// 메뉴 막대 아이콘 바로 아래에 띄운다. 단축키로 열 때는 마우스가 있는 화면의 위쪽 가운데.
function positionWindow(fromTray) {
  const { width, height } = win.getBounds();
  let x, y, display;
  if (fromTray && tray) {
    const t = tray.getBounds();
    display = screen.getDisplayNearestPoint({ x: t.x, y: t.y });
    x = Math.round(t.x + t.width / 2 - width / 2);
    y = Math.round(t.y + t.height + 4);
  } else {
    display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const wa = display.workArea;
    x = Math.round(wa.x + wa.width / 2 - width / 2);
    y = wa.y + 8;
  }
  const wa = display.workArea;
  x = Math.max(wa.x + 8, Math.min(x, wa.x + wa.width - width - 8));
  y = Math.max(wa.y, Math.min(y, wa.y + wa.height - height));
  win.setPosition(x, y, false);
}

function showWindow(fromTray) {
  if (!win || win.isDestroyed()) createWindow();
  // 고정 상태에서 직접 옮긴 창은 그 자리에 둔다
  if (!config.pinned || !win._placed) positionWindow(fromTray);
  win._placed = true;
  win.show();
  win.focus();
  app.focus({ steal: true });
}

function hideWindow() {
  if (win && !win.isDestroyed() && win.isVisible()) {
    win.hide();
    app.hide(); // 이전에 쓰던 앱으로 초점을 돌려준다
  }
}

function toggleWindow(fromTray) {
  if (win && !win.isDestroyed() && win.isVisible() && win.isFocused()) hideWindow();
  else showWindow(fromTray);
}

// ---- 단축키 ----

function hotkeyLabel(accel) {
  return accel
    .replace('CommandOrControl', '⌘').replace('Command', '⌘').replace('Control', '⌃')
    .replace('Shift', '⇧').replace('Alt', '⌥').replace('Option', '⌥')
    .replace(/\+/g, '');
}

function registerHotkey(accel) {
  globalShortcut.unregisterAll();
  let ok = false;
  try { ok = globalShortcut.register(accel, () => toggleWindow(false)); } catch (_) { ok = false; }
  return ok;
}

const HOTKEY_CHOICES = [
  'CommandOrControl+Shift+Space',
  'Alt+Space',
  'Control+Space',
  'CommandOrControl+Shift+K',
  'CommandOrControl+Alt+S',
];

function setHotkey(accel) {
  if (registerHotkey(accel)) {
    config.hotkey = accel;
    saveConfig();
  } else {
    dialog.showMessageBox({ type: 'warning', message: `${hotkeyLabel(accel)}는 다른 앱이 쓰고 있어서 쓸 수 없어요.`, detail: '다른 단축키를 골라 주세요.' });
    registerHotkey(config.hotkey);
  }
  updateTrayMenu();
}

// ---- 메뉴 막대 ----

function trayIcon() {
  const img = nativeImage.createFromPath(path.join(__dirname, 'assets', 'trayTemplate.png'));
  img.setTemplateImage(true);
  return img;
}

function updateTrayMenu() {
  if (!tray) return;
  const loginOn = app.getLoginItemSettings().openAtLogin;
  const menu = Menu.buildFromTemplate([
    { label: `단톡방 열기`, accelerator: config.hotkey, registerAccelerator: false, click: () => showWindow(true) },
    { label: '브라우저에서 열기', click: () => shell.openExternal(URL) },
    { type: 'separator' },
    { label: '창 고정 (다른 곳을 눌러도 안 닫힘)', type: 'checkbox', checked: config.pinned, click: i => { config.pinned = i.checked; saveConfig(); } },
    {
      label: '단축키',
      submenu: HOTKEY_CHOICES.map(a => ({
        label: hotkeyLabel(a), type: 'radio', checked: config.hotkey === a, click: () => setHotkey(a),
      })),
    },
    { label: '로그인할 때 자동으로 켜기', type: 'checkbox', checked: loginOn, enabled: app.isPackaged, click: i => app.setLoginItemSettings({ openAtLogin: i.checked }) },
    { type: 'separator' },
    { label: server ? '서버 다시 켜기' : '서버 켜기', click: restartServer },
    { label: '서버 기록 보기', enabled: fs.existsSync(LOG_FILE), click: () => shell.openPath(LOG_FILE) },
    { label: '단톡방 폴더 열기', click: () => shell.openPath(PROJECT_DIR) },
    { type: 'separator' },
    { label: 'SeenIt 끄기', accelerator: 'Command+Q', click: () => app.quit() },
  ]);
  tray._menu = menu;
}

function createTray() {
  tray = new Tray(trayIcon());
  tray.setToolTip(`SeenIt — ${hotkeyLabel(config.hotkey)}`);
  tray.on('click', () => toggleWindow(true));
  tray.on('right-click', () => { updateTrayMenu(); tray.popUpContextMenu(tray._menu); });
  updateTrayMenu();
}

// 창이 떠 있을 때 ⌘C·⌘V·⌘A·⌘Z가 되게 하려면 편집 메뉴가 있어야 한다 (Dock은 숨겨 둠)
function setAppMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: 'SeenIt',
      submenu: [
        { label: '창 숨기기', accelerator: 'Command+W', click: hideWindow },
        { label: '새로 고침', accelerator: 'Command+R', click: () => win && win.reload() },
        { role: 'toggleDevTools', accelerator: 'Command+Alt+I' },
        { type: 'separator' },
        { label: 'SeenIt 끄기', accelerator: 'Command+Q', click: () => app.quit() },
      ],
    },
    { role: 'editMenu' },
    { role: 'viewMenu', submenu: [{ role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }] },
  ]));
}

// ---- 시작 / 끝 ----

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => showWindow(false));

  app.whenReady().then(async () => {
    if (process.platform === 'darwin') app.dock.hide();
    setAppMenu();
    createTray();
    if (!registerHotkey(config.hotkey)) {
      tray.setToolTip(`SeenIt — 단축키 ${hotkeyLabel(config.hotkey)}를 쓸 수 없어요. 아이콘을 우클릭해 바꿔 주세요.`);
    }
    await ensureServer();
    updateTrayMenu();
    createWindow();
  });

  app.on('window-all-closed', e => e.preventDefault()); // 창을 닫아도 메뉴 막대에 남는다

  app.on('before-quit', async e => {
    if (quitting) return;
    quitting = true;
    globalShortcut.unregisterAll();
    if (server) {
      e.preventDefault();
      await stopServer();
      app.quit();
    }
  });
}
