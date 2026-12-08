// 아이콘 만들기
//  - assets/trayTemplate.png (+@2x): 메뉴 막대용 말풍선. 검정+투명이라 밝은/어두운 메뉴 막대에 맞춰 색이 바뀐다.
//  - assets/icon.icns: 앱 아이콘. public/icon-512.png를 macOS 기본 도구(sips, iconutil)로 바꾼다.

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { execFileSync } = require('child_process');

const ASSETS = path.join(__dirname, '..', 'assets');
fs.mkdirSync(ASSETS, { recursive: true });

// ---- 메뉴 막대 아이콘 (18pt 기준 좌표) ----

function inRoundRect(x, y, x0, y0, x1, y1, r) {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const cx = Math.min(Math.max(x, x0 + r), x1 - r);
  const cy = Math.min(Math.max(y, y0 + r), y1 - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

function inTriangle(px, py, [ax, ay], [bx, by], [cx, cy]) {
  const s = (p1x, p1y, p2x, p2y, p3x, p3y) => (p1x - p3x) * (p2y - p3y) - (p2x - p3x) * (p1y - p3y);
  const d1 = s(px, py, ax, ay, bx, by), d2 = s(px, py, bx, by, cx, cy), d3 = s(px, py, cx, cy, ax, ay);
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
}

// 말풍선(둥근 사각형 + 꼬리)에서 점 세 개를 뚫는다 → "…" 입력 중 말풍선
function bubble(x, y) {
  const body = inRoundRect(x, y, 1.5, 2.5, 16.5, 13, 4) || inTriangle(x, y, [4, 12], [8, 12], [3.5, 16.5]);
  if (!body) return false;
  for (const dx of [5.5, 9, 12.5]) if ((x - dx) ** 2 + (y - 7.75) ** 2 <= 1.3 ** 2) return false;
  return true;
}

function png(size, scale, shape) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const S = 4; // 계단 현상을 줄이려고 한 픽셀을 4×4로 나눠 본다
  for (let py = 0; py < size; py++) {
    raw[py * (size * 4 + 1)] = 0;
    for (let px = 0; px < size; px++) {
      let hit = 0;
      for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) {
        if (shape((px + (sx + 0.5) / S) / scale, (py + (sy + 0.5) / S) / scale)) hit++;
      }
      const o = py * (size * 4 + 1) + 1 + px * 4;
      raw[o + 3] = Math.round((hit / (S * S)) * 255); // RGB는 0(검정)
    }
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8비트 RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return c ^ 0xffffffff;
}

fs.writeFileSync(path.join(ASSETS, 'trayTemplate.png'), png(18, 1, bubble));
fs.writeFileSync(path.join(ASSETS, 'trayTemplate@2x.png'), png(36, 2, bubble));
console.log('메뉴 막대 아이콘 → assets/trayTemplate.png');

// ---- 앱 아이콘 ----

const source = path.join(__dirname, '..', '..', 'public', 'icon-512.png');
if (process.platform === 'darwin' && fs.existsSync(source)) {
  const set = path.join(ASSETS, 'icon.iconset');
  fs.rmSync(set, { recursive: true, force: true });
  fs.mkdirSync(set);
  for (const s of [16, 32, 128, 256, 512]) {
    for (const [mult, suffix] of [[1, ''], [2, '@2x']]) {
      const px = s * mult;
      if (px > 512) continue;
      execFileSync('sips', ['-z', String(px), String(px), source, '--out', path.join(set, `icon_${s}x${s}${suffix}.png`)], { stdio: 'ignore' });
    }
  }
  execFileSync('iconutil', ['-c', 'icns', set, '-o', path.join(ASSETS, 'icon.icns')]);
  fs.rmSync(set, { recursive: true, force: true });
  console.log('앱 아이콘 → assets/icon.icns');
}
