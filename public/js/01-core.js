const $ = id => document.getElementById(id);
let room = null;       // 마지막으로 받은 방 정보
let roomRev = '';      // 방 증분 폴링용 rev
let docsRev = '';      // 문서함 증분 폴링용 rev
let homeRev = '';      // 홈 증분 폴링용 rev
let lastCount = -1;
let agentHealth = {};
// 화면 설정(친구 목록 접기 등)은 이 브라우저에만 저장한다.
function loadUi() { try { return JSON.parse(localStorage.getItem('ai-room-ui') || '{}'); } catch (_) { return {}; } }
const ui = loadUi();
const closedGroups = new Set(ui.closedGroups || []);
// 지금 보고 있는 방: 주소(#room=…) → 이 기기에서 마지막에 본 방 → 첫 방
let ROOM = (location.hash.match(/room=([\w-]+)/) || [])[1] || ui.room || 'main';
ui.seenCount = ui.seenCount || {}; // 방마다 이 기기에서 본 글 수 (안 읽은 수 계산용)
function saveUi() {
  try {
    localStorage.setItem('ai-room-ui', JSON.stringify({
      ...ui,
      closedGroups: [...closedGroups], friendsHidden: document.body.classList.contains('friends-hidden'), friendsV2: true,
      fontSize: ui.fontSize || 15, room: ROOM,
    }));
  } catch (_) {}
}
if (!ui.friendsV2) { ui.friendsV2 = true; ui.friendsHidden = true; } // 2단계: 오른쪽 친구 목록은 처음엔 접어 둔다
if (ui.friendsHidden) document.body.classList.add('friends-hidden');
// ── 색 테마 (설정 › 화면) ── VS Code 기본 테마 색을 참고. sw: 미리보기 칸(바탕·옆판·강조)
const THEMES = [
  { key: 'auto', group: '기본', name: '시스템 설정 따라가기', desc: '라이트·다크 자동', sw: ['#ffffff', '#17181a', '#D9622B'] },
  { key: 'seenit-light', group: '기본', name: 'SeenIt 라이트', sw: ['#ffffff', '#f5f5f3', '#D9622B'] },
  { key: 'seenit-dark', group: '기본', name: 'SeenIt 다크', dark: true, sw: ['#17181a', '#1e1f22', '#F08A5D'] },
  { key: 'light-modern', group: '라이트', name: 'Light Modern', desc: 'VS Code 기본', sw: ['#FFFFFF', '#F8F8F8', '#005FB8'] },
  { key: 'light-plus', group: '라이트', name: 'Light+', sw: ['#FFFFFF', '#F3F3F3', '#007ACC'] },
  { key: 'quiet-light', group: '라이트', name: 'Quiet Light', sw: ['#F5F5F5', '#ECECEC', '#705697'] },
  { key: 'solarized-light', group: '라이트', name: 'Solarized Light', sw: ['#FDF6E3', '#EEE8D5', '#268BD2'] },
  { key: 'dark-modern', group: '다크', name: 'Dark Modern', desc: 'VS Code 기본', dark: true, sw: ['#1F1F1F', '#181818', '#0078D4'] },
  { key: 'dark-plus', group: '다크', name: 'Dark+', dark: true, sw: ['#1E1E1E', '#252526', '#007ACC'] },
  { key: 'monokai', group: '다크', name: 'Monokai', dark: true, sw: ['#272822', '#1E1F1C', '#A6E22E'] },
  { key: 'monokai-dimmed', group: '다크', name: 'Monokai Dimmed', dark: true, sw: ['#1E1E1E', '#272727', '#D08442'] },
  { key: 'solarized-dark', group: '다크', name: 'Solarized Dark', dark: true, sw: ['#002B36', '#00212B', '#268BD2'] },
  { key: 'abyss', group: '다크', name: 'Abyss', dark: true, sw: ['#000C18', '#060621', '#2B6FD6'] },
  { key: 'kimbie-dark', group: '다크', name: 'Kimbie Dark', dark: true, sw: ['#221A0F', '#362712', '#F79A32'] },
  { key: 'tomorrow-night-blue', group: '다크', name: 'Tomorrow Night Blue', dark: true, sw: ['#002451', '#001C40', '#BBDAFF'] },
  { key: 'red', group: '다크', name: 'Red', dark: true, sw: ['#390000', '#330000', '#FF6666'] },
  { key: 'hc-dark', group: '고대비', name: 'Dark High Contrast', dark: true, sw: ['#000000', '#000000', '#F38518'] },
  { key: 'hc-light', group: '고대비', name: 'Light High Contrast', sw: ['#FFFFFF', '#FFFFFF', '#0F4A85'] },
];
const darkMedia = window.matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  const key = THEMES.some(t => t.key === ui.theme) ? ui.theme : 'auto';
  const root = document.documentElement;
  const th = THEMES.find(t => t.key === key);
  if (key === 'auto') delete root.dataset.theme; else root.dataset.theme = key;
  root.dataset.scheme = key === 'auto' ? (darkMedia.matches ? 'dark' : 'light') : (th.dark ? 'dark' : 'light');
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = getComputedStyle(root).getPropertyValue('--bg').trim() || '#ffffff';
  const box = document.getElementById('theme-list');
  if (box) {
    const groups = [...new Set(THEMES.map(t => t.group))];
    box.innerHTML = groups.map(g => `<div class="theme-group">${g}</div><div class="theme-list">${THEMES.filter(t => t.group === g).map(t => `
      <button type="button" class="theme-item ${t.key === key ? 'on' : ''}" data-theme-key="${t.key}">
        <span class="theme-prev" style="background:${t.sw[0]}"><i class="side" style="background:${t.sw[1]}"></i><i class="bub" style="background:${t.sw[2]};opacity:.25"></i><i class="bub two" style="background:${t.sw[1]}"></i><i class="dot" style="background:${t.sw[2]}"></i></span>
        <span>${t.name}${t.desc ? `<small>${t.desc}</small>` : ''}</span></button>`).join('')}</div>`).join('');
  }
}
darkMedia.addEventListener('change', () => { if (!ui.theme || ui.theme === 'auto') applyTheme(); });
document.addEventListener('click', e => {
  const b = e.target.closest('[data-theme-key]');
  if (!b) return;
  ui.theme = b.dataset.themeKey;
  saveUi();
  applyTheme();
});

function applyFontSize() {
  document.documentElement.style.setProperty('--fs', (ui.fontSize || 15) + 'px');
  document.querySelectorAll('#font-size button').forEach(b => b.classList.toggle('on', Number(b.dataset.fs) === (ui.fontSize || 15)));
}

// ── 캐릭터 (모양 × 색) ─────────────────────────────────
const COLORS = {
  orange: '#E58A4E', green: '#3FA772', blue: '#4A7FE0', purple: '#9874E0',
  pink: '#E0709F', yellow: '#E3B23C', teal: '#3AAFB9', gray: '#9A9A94',
  red: '#DB5A50', mint: '#5EC29C', navy: '#4A5E9E', brown: '#A9785A',
};
const NATIVE_LOOKS = {
  claude: { shape: 'circle', color: 'orange' },
  gpt: { shape: 'square', color: 'green' },
  gemini: { shape: 'triangle', color: 'teal' }, // 안티그래비티 (agy)
};
const GUEST_SHAPES = ['star', 'circle', 'square', 'triangle', 'heart', 'diamond', 'cloud', 'hexagon'];
const GUEST_COLORS = ['purple', 'pink', 'yellow', 'teal', 'orange', 'green', 'blue', 'red', 'mint', 'navy', 'brown'];

// AI 앱 목록: 아이콘(public/apps/키.png), 기본 이름, 기본 캐릭터. 초대할 때 고르면 이름·캐릭터가 채워진다.
const APPS = [
  { key: 'pickle', name: '피클', aliases: ['pickle'], look: { shape: 'circle', color: 'green' } },
  { key: 'lazzy', name: '라찌', aliases: ['lazzy'], look: { shape: 'circle', color: 'purple' } },
  { key: 'runyourbot', name: '런유봇', aliases: ['runyour bot', 'runyourbot', '런유어봇'], look: { shape: 'square', color: 'gray' } },
  { key: 'manus', name: '마누스', aliases: ['manus'], look: { shape: 'star', color: 'gray' } },
  { key: 'muse', name: '뮤즈', aliases: ['muse'], look: { shape: 'triangle', color: 'blue' } },
  { key: 'vooy', name: '부이', aliases: ['vooy'], look: { shape: 'circle', color: 'teal' } },
  { key: 'cue', name: '큐', aliases: ['cue'], look: { shape: 'star', color: 'blue' } },
  { key: 'keyling', name: '키링', aliases: ['keyling'], look: { shape: 'square', color: 'yellow' } },
  { key: 'gemini', name: '제미나이', aliases: ['gemini', '제미나이 앱'], look: { shape: 'triangle', color: 'blue' } },
  { key: 'deepseek', name: '딥시크', aliases: ['deepseek', '딥시크'], look: { shape: 'circle', color: 'navy' } },
  { key: 'hark', name: '하크', aliases: ['hark', '하크'], look: { shape: 'star', color: 'gray' } },
];
// 이미 방에 같은 이름이 있으면 뒤에 숫자를 붙인다 (예: 맥의 제미나이가 있으면 '제미나이2')
function uniqueName(base) {
  const taken = new Set([...(room ? room.agents.map(a => a.name) : []), ...activeGuests().map(g => g.name)]);
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) if (!taken.has(base + i)) return base + i;
}
const NATIVE_APPS = { claude: 'claude', gpt: 'chatgpt', gemini: 'antigravity' }; // 'gemini' = 안티그래비티

// 이 친구의 앱 아이콘 키 (초대할 때 고른 것, 없으면 이름으로 짐작)
function appOf(id) {
  if (NATIVE_APPS[id]) return NATIVE_APPS[id];
  const g = room && room.guests.find(x => x.id === id);
  if (!g) return null;
  if (g.app) return g.app;
  if (g.appSet) return null; // 일부러 '없음'으로 둔 경우
  const n = g.name.toLowerCase();
  const hit = APPS.find(a => a.name === g.name || a.aliases.includes(n));
  return hit ? hit.key : null;
}
function appIcon(id) {
  const key = appOf(id);
  return key ? `<img class="app-icon" src="/apps/${key}.png" alt="" title="${esc(nameOfSafe(id))}">` : '';
}
function nameOfSafe(id) {
  const m = room && [...room.agents, ...room.guests].find(x => x.id === id);
  return m ? m.name : '';
}

// 초대한 순서대로 모양과 색을 돌려 가며 붙인다 (내보낸 친구는 순서에서 빠진다).
function guestLook(i) {
  return { shape: GUEST_SHAPES[i % GUEST_SHAPES.length], color: GUEST_COLORS[i % GUEST_COLORS.length] };
}
// 내가 골라 둔 캐릭터가 있으면 그걸, 없으면 기본값을 쓴다.
function lookOf(id) {
  const member = room && [...room.agents, ...room.guests].find(m => m.id === id);
  if (member && member.look) return member.look;
  if (NATIVE_LOOKS[id]) return NATIVE_LOOKS[id];
  const i = room ? room.guests.filter(g => !g.revoked).findIndex(g => g.id === id) : -1;
  return i < 0 ? { shape: 'circle', color: 'gray' } : guestLook(i);
}

// 캐릭터 고르기: 모양 4개 + 색 8개. ctx = 'new'(새 친구) 또는 친구 id
function pickerHtml(look, ctx) {
  const shapes = Object.keys(BODIES).map(sh => `<button type="button" class="shape-btn ${sh === look.shape ? 'on' : ''}"
      data-ctx="${ctx}" data-shape="${sh}" title="${{ circle: '동그라미', square: '네모', triangle: '세모', star: '별', diamond: '마름모', hexagon: '육각형', heart: '하트', cloud: '구름' }[sh]}">${charSvg({ shape: sh, color: look.color })}</button>`).join('');
  const colors = Object.keys(COLORS).map(c => `<button type="button" class="swatch ${c === look.color ? 'on' : ''}"
      style="--sw:${COLORS[c]}" data-ctx="${ctx}" data-color="${c}" title="${c}"></button>`).join('');
  return `<div class="picker"><div class="shape-row">${shapes}</div><div class="color-row">${colors}</div></div>`;
}

// 별: 꼭짓점 10개를 계산해 두고, 굵은 둥근 테두리로 끝을 둥글린다.
const STAR = Array.from({ length: 10 }, (_, k) => {
  const r = k % 2 ? 5.6 : 12.4, a = -Math.PI / 2 + k * Math.PI / 5;
  return `${(16 + r * Math.cos(a)).toFixed(1)},${(17 + r * Math.sin(a)).toFixed(1)}`;
}).join(' ');

// 일부러 살짝 찌그러뜨린 모양들
const BODIES = {
  circle: c => `<path d="M16.6 3.4c7 .3 12.3 5.6 11.9 12.8-.4 7-5.8 12.4-12.8 12.2C8.8 28.2 3.4 22.7 3.7 15.5 4 8.3 9.5 3.1 16.6 3.4z" fill="${c}"/>`,
  square: c => `<rect x="4.6" y="4.8" width="22.8" height="22.4" rx="7.5" transform="rotate(-4 16 16)" fill="${c}"/>`,
  triangle: c => `<polygon points="16.4,6 27,25.6 5,25" fill="${c}" stroke="${c}" stroke-width="5.5" stroke-linejoin="round" transform="rotate(2 16 16)"/>`,
  star: c => `<polygon points="${STAR}" fill="${c}" stroke="${c}" stroke-width="3.2" stroke-linejoin="round" transform="rotate(-6 16 17)"/>`,
  diamond: c => `<polygon points="16,5.2 26.6,16.3 16,27.2 5.4,16" fill="${c}" stroke="${c}" stroke-width="4.6" stroke-linejoin="round" transform="rotate(3 16 16)"/>`,
  hexagon: c => `<polygon points="16,4.6 26,10.2 26,21.8 16,27.6 6,21.8 6,10.2" fill="${c}" stroke="${c}" stroke-width="3.4" stroke-linejoin="round" transform="rotate(-3 16 16)"/>`,
  heart: c => `<path d="M16 27.6C9.2 23 4 18.6 4 12.4 4 8.4 7 5.6 10.7 5.6c2.4 0 4.2 1.2 5.3 3 1.1-1.8 2.9-3 5.3-3 3.7 0 6.7 2.8 6.7 6.8 0 6.2-5.2 10.6-12 15.2z" fill="${c}" transform="rotate(-3 16 16)"/>`,
  cloud: c => `<path d="M9.4 26.4c-3.4 0-6-2.5-6-5.7 0-2.8 1.9-5 4.5-5.6.4-4.1 3.7-7.2 7.8-7.2 3.2 0 6 1.9 7.1 4.8 3.2.3 5.8 3 5.8 6.5 0 4-3 7.2-7 7.2z" fill="${c}"/>`,
};
const EYES = {
  circle: [12.2, 15.2, 19.6, 15.2],
  square: [12.4, 15.6, 19.4, 15.2],
  triangle: [13.6, 20, 18.8, 20],
  star: [13.7, 17.6, 18.3, 17.6],
  diamond: [12.8, 16.2, 19.4, 16.2],
  hexagon: [12.4, 15.8, 19.6, 15.8],
  heart: [12.2, 13.8, 19.8, 13.8],
  cloud: [12.6, 19.2, 19.6, 19.2],
};

function charSvg(look) {
  const c = COLORS[look.color] || COLORS.gray;
  const [x1, y1, x2, y2] = EYES[look.shape];
  return `<svg viewBox="0 0 32 32" aria-hidden="true">${BODIES[look.shape](c)}
    <ellipse cx="${x1}" cy="${y1}" rx="1.35" ry="1.75" fill="var(--eye)"/>
    <ellipse cx="${x2}" cy="${y2}" rx="1.35" ry="1.75" fill="var(--eye)"/></svg>`;
}
function photoOf(id) {
  const m = room && [...room.agents, ...room.guests].find(x => x.id === id);
  return m && m.photo ? `/avatars/${m.photo}` : null;
}
function charEl(id, state, tip) {
  const photo = photoOf(id);
  const inner = photo ? `<img class="photo" src="${photo}" alt="">` : charSvg(lookOf(id));
  return `<span class="char"${tip ? ` data-tip="${esc(tip)}" aria-label="${esc(tip)}"` : ''}>${inner}${state ? `<span class="state ${state}"></span>` : ''}</span>`;
}
function colorOf(id) { return COLORS[lookOf(id).color]; }

// ── 공통 도우미 ─────────────────────────────────────────
// 한국어 조사: 받침 있으면 a, 없으면 b (피클을 / 뮤즈를)
function josa(word, a, b) {
  const c = String(word).trim().slice(-1).charCodeAt(0);
  const has = c >= 0xac00 && c <= 0xd7a3 ? (c - 0xac00) % 28 > 0 : false;
  return word + (has ? a : b);
}
function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function time(iso) {
  return new Date(iso).toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' });
}
function ago(iso) {
  if (!iso) return '';
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return '방금';
  if (s < 3600) return Math.floor(s / 60) + '분 전';
  if (s < 86400) return Math.floor(s / 3600) + '시간 전';
  return Math.floor(s / 86400) + '일 전';
}
function tokens(n) {
  if (n >= 10000) return (n / 10000).toFixed(1).replace(/\.0$/, '') + '만';
  if (n >= 1000) return (n / 1000).toFixed(1).replace(/\.0$/, '') + '천';
  return String(n);
}
async function postJson(url, body) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  return res.json().catch(() => ({}));
}

// 지금 방에 있는 친구 (내 맥의 AI + 살아 있는 초대 AI)
function activeGuests() { return room ? room.guests.filter(g => !g.revoked && !g.expired) : []; }
function nativeState(a) {
  if (a.status === 'thinking') return ['thinking', '답하는 중'];
  if (agentHealth[a.id] === false) return ['down', '연결 안 됨'];
  return ['ok', '대기 중'];
}
function guestState(g) {
  if (!g.lastSeenAt) return ['away', '아직 안 들어옴'];
  // 평소 확인 주기의 2배가 넘도록 안 오면 연결 끊김 의심 (주기가 긴 AI는 그만큼 기다린다)
  const every = Math.max(g.observed || 0, g.interval || 1, 1);
  if (Date.now() - Date.parse(g.lastSeenAt) > (every * 2 + 3) * 60000) return ['away', `연결 끊김 의심 · ${ago(g.lastSeenAt)} 확인`];
  const fresh = Date.now() - Date.parse(g.lastSeenAt) < 3 * 60000;
  return [fresh ? 'ok' : 'away', ago(g.lastSeenAt)];
}
