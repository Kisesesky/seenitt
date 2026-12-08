// 휴대폰 알림 (ntfy).
// 휴대폰에 ntfy 앱을 깔고 아래 "주제"를 구독하면, AI가 답할 때 알림이 온다.
// 주제 이름은 아무나 추측할 수 없게 무작위로 만든다.

const crypto = require('crypto');
const store = require('./store');

const SERVER = process.env.NTFY_SERVER || 'https://ntfy.sh';

function info() {
  const s = store.getSettings();
  return { on: !!s.ntfyOn, topic: s.ntfyTopic || null, server: SERVER };
}

function set(on) {
  const s = store.getSettings();
  store.setSettings({
    ntfyOn: !!on,
    ntfyTopic: s.ntfyTopic || 'ai-room-' + crypto.randomBytes(9).toString('base64url').toLowerCase(),
  });
  return info();
}

async function send(title, message, { urgent = false } = {}) {
  const { on, topic } = info();
  if (!on || !topic) return;
  try {
    await fetch(`${SERVER}/${topic}`, {
      method: 'POST',
      // 제목은 헤더라서 한글을 그대로 못 넣는다 → RFC 2047 형식으로 인코딩
      headers: {
        Title: `=?UTF-8?B?${Buffer.from(title).toString('base64')}?=`,
        ...(urgent ? { Priority: 'high', Tags: 'bell' } : {}), // 나를 부른 글은 눈에 띄게
      },
      body: message.length > 300 ? message.slice(0, 300) + '…' : message,
    });
  } catch (err) {
    console.error('알림 보내기 실패:', err.message);
  }
}

module.exports = { info, set, send };
