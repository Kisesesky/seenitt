#!/bin/bash
# Claude Code 상태줄(statusLine)에 끼워 쓰는 작은 도우미.
# 상태줄이 받는 정보(5시간·주간 사용 한도 포함)를 SeenIt이 읽을 수 있게 파일로 남기고,
# 원래 쓰던 상태줄 명령이 있으면 그대로 실행해서 화면은 예전과 똑같이 보이게 한다.
#
# 사용: ~/.claude/settings.json 의 statusLine.command 앞에 붙인다.
#   "command": "bash ~/workspace/ai-chat-room/tools/claude-limits-hook.sh <원래 명령>"
# 원래 명령이 없으면 그냥 이 파일만 적으면 된다(상태줄은 비어 보임).

input=$(cat)
dir="$HOME/workspace/ai-chat-room/data"
if [ -d "$dir" ]; then
  tmp="$dir/.claude-statusline.$$"
  printf '%s' "$input" > "$tmp" && mv -f "$tmp" "$dir/claude-statusline.json"
fi
if [ $# -gt 0 ]; then
  printf '%s' "$input" | eval "$*"
fi
