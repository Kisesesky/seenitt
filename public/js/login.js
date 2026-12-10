document.getElementById('f').addEventListener('submit', async e => {
  e.preventDefault();
  const pin = document.getElementById('pin').value.trim();
  const res = await fetch('/api/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin }),
  });
  const data = await res.json().catch(() => ({}));
  if (res.ok) location.href = '/';
  else document.getElementById('err').textContent = data.error || '로그인하지 못했어요.';
});
