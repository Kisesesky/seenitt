// SeenIt.app 만들기
//   node scripts/build.js            → dist/ 에 SeenIt.app을 만든다
//   node scripts/build.js --install  → 만든 앱을 ~/Applications 로 옮긴다
//
// 앱 안에는 화면 껍데기만 들어가고, 서버와 대화(data/)는 원래 폴더에 그대로 있다.
// 그래서 원래 폴더 위치를 project.json에 적어 앱에 같이 넣는다. 폴더를 옮기면 다시 빌드해야 한다.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const DESKTOP = path.join(__dirname, '..');
const DIST = path.join(DESKTOP, 'dist');
const APP_NAME = 'SeenIt';

function findBuiltApp() {
  if (!fs.existsSync(DIST)) return null;
  for (const dir of fs.readdirSync(DIST)) {
    const app = path.join(DIST, dir, `${APP_NAME}.app`);
    if (fs.existsSync(app)) return app;
  }
  return null;
}

async function build() {
  const { packager } = require('@electron/packager');
  fs.writeFileSync(path.join(DESKTOP, 'project.json'), JSON.stringify({ dir: path.resolve(DESKTOP, '..') }, null, 2));

  const [out] = await packager({
    dir: DESKTOP,
    out: DIST,
    name: APP_NAME,
    platform: 'darwin',
    arch: process.arch,
    overwrite: true,
    asar: true,
    icon: path.join(DESKTOP, 'assets', 'icon.icns'),
    appBundleId: 'local.seenit.menubar',
    appCategoryType: 'public.app-category.social-networking',
    extendInfo: { LSUIElement: true }, // Dock에 안 뜨고 메뉴 막대에만 있는 앱
    ignore: [/^\/dist($|\/)/, /^\/scripts($|\/)/, /^\/\.gitignore$/],
  });

  const app = path.join(out, `${APP_NAME}.app`);
  // Info.plist를 바꿨으니 이 맥에서 실행되도록 다시 서명한다 (애드혹 서명, 배포용 아님)
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', app]);
  console.log(`\n만들었어요 → ${app}`);
  return app;
}

function install() {
  const app = findBuiltApp();
  if (!app) throw new Error('먼저 npm run build 를 실행해 주세요.');
  const dest = path.join(os.homedir(), 'Applications', `${APP_NAME}.app`);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  try { execFileSync('osascript', ['-e', `quit app "${APP_NAME}"`], { stdio: 'ignore' }); } catch (_) {}
  fs.rmSync(dest, { recursive: true, force: true });
  execFileSync('ditto', [app, dest]);
  console.log(`설치했어요 → ${dest}`);
  console.log('Finder의 응용 프로그램(내 홈) 폴더나 Spotlight에서 SeenIt을 열면 메뉴 막대에 아이콘이 생겨요.');
}

(async () => {
  if (process.argv.includes('--install')) install();
  else await build();
})().catch(err => {
  console.error(err.message || err);
  process.exit(1);
});
