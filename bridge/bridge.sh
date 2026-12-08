#!/usr/bin/env bash
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
PIDFILE="$DIR/.bridge.pid"
LOG="$DIR/bridge.log"

running() { [ -f "$PIDFILE" ] && kill -0 "$(cat "$PIDFILE")" 2>/dev/null; }

start() {
  if running; then echo "ponte já em execução (pid $(cat "$PIDFILE"))"; return; fi
  cd "$DIR"
  setsid npx tsx src/main.ts >"$LOG" 2>&1 &
  echo $! >"$PIDFILE"
  for _ in $(seq 1 60); do
    grep -aq "BLP iniciado" "$LOG" && { echo "ponte iniciada (pid $(cat "$PIDFILE"))"; return; }
    running || { echo "a ponte encerrou; veja $LOG"; tail -5 "$LOG"; exit 1; }
    sleep 1
  done
  echo "tempo esgotado aguardando a ponte"; exit 1
}

stop() {
  local sig=${1:-TERM}
  if running; then kill -"$sig" -- -"$(cat "$PIDFILE")" 2>/dev/null || true; fi
  rm -f "$PIDFILE"
  for _ in $(seq 1 20); do ss -ltn | grep -q ':4000 ' || break; sleep 0.5; done
  echo "ponte parada ($sig)"
}

case "${1:-}" in
  start) start ;;
  stop) stop TERM ;;
  kill) stop KILL ;;
  restart) stop TERM; start ;;
  status) running && echo "em execução (pid $(cat "$PIDFILE"))" || echo "parada" ;;
  logs) grep -a -v "Endpoint=" "$LOG" | tail -n "${2:-30}" ;;
  reset) stop TERM; rm -f "$DIR"/bridge.sqlite "$DIR"/bridge.sqlite-wal "$DIR"/bridge.sqlite-shm; echo "estado da ponte apagado" ;;
  *) echo "uso: $0 start|stop|kill|restart|status|logs [n]|reset"; exit 1 ;;
esac
