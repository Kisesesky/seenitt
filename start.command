#!/bin/zsh -l
# 더블클릭하면 SeenIt이 켜지고 브라우저가 열려요. 이 창을 닫으면 꺼져요.

cd "$(dirname "$0")"

# 터미널 설정(PATH, nvm)을 불러와서 node와 claude를 찾을 수 있게 한다.
[ -f "$HOME/.zshrc" ] && source "$HOME/.zshrc" >/dev/null 2>&1
export NVM_DIR="$HOME/.nvm"
[ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh" >/dev/null 2>&1

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js가 설치되어 있지 않아요. https://nodejs.org 에서 LTS 버전을 설치한 뒤 다시 실행해 주세요."
  read -r "?Enter를 누르면 창이 닫혀요."
  exit 1
fi

PORT=${PORT:-4317}
(sleep 1.5 && open "http://127.0.0.1:$PORT") &
# 서버가 "다시 켜기"로 꺼지면(종료 코드 75) 자동으로 다시 켠다. 그 밖의 이유로 꺼지면 멈춘다.
while true; do
  node server.js
  code=$?
  [ $code -eq 75 ] || break
  echo "SeenIt을 다시 켜는 중…"
  sleep 2
done
