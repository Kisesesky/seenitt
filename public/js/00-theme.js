// 고른 색 테마를 화면이 그려지기 전에 먼저 적용 (깜빡임 방지). 자세한 건 js/01-core.js applyTheme
try {
  var t = (JSON.parse(localStorage.getItem('ai-room-ui') || '{}').theme) || 'auto';
  var darkKeys = ['seenit-dark','dark-modern','dark-plus','monokai','monokai-dimmed','solarized-dark','abyss','kimbie-dark','tomorrow-night-blue','red','hc-dark'];
  if (t !== 'auto') document.documentElement.dataset.theme = t;
  document.documentElement.dataset.scheme = t === 'auto' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : (darkKeys.indexOf(t) >= 0 ? 'dark' : 'light');
} catch (e) {}
