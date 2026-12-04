#!/usr/bin/env bash
# Avvia Orienta per il telefono attraverso Tailscale (indirizzo https privato e fisso).
# Va sul Mac e su Linux (es. GX10).   Uso:  ./avvia-telefono.sh        Ctrl+C per fermare
#   ./avvia-telefono.sh qwen3:8b         con quel modello (uno solo per tutto: assistente e foto)
#   ./avvia-telefono.sh                  ti mostra i modelli scaricati e chiede quale usare
cd "$(dirname "$0")" || exit 1
MODEL=""
if [[ -n "$1" && "$1" != -* ]]; then MODEL="$1"; shift; fi
if [[ -z "$MODEL" ]]; then
  if command -v ollama >/dev/null && LIST=$(ollama list 2>/dev/null | awk 'NR>1{print $1}') && [[ -n "$LIST" ]]; then
    echo "Modelli scaricati (uno solo farà tutto: conversazione e descrizione delle foto):"
    mapfile -t MODELS <<< "$LIST" 2>/dev/null || { MODELS=(); while IFS= read -r m; do MODELS+=("$m"); done <<< "$LIST"; }
    for i in "${!MODELS[@]}"; do echo "  $((i+1)))  ${MODELS[$i]}"; done
    read -r -p "Quale usare? numero o nome [qwen3:8b]: " SCELTA
    if [[ "$SCELTA" =~ ^[0-9]+$ ]] && (( SCELTA >= 1 && SCELTA <= ${#MODELS[@]} )); then MODEL="${MODELS[$((SCELTA-1))]}"; else MODEL="${SCELTA:-qwen3:8b}"; fi
  else
    MODEL="qwen3:8b"
  fi
fi
if command -v ollama >/dev/null && ! ollama show "$MODEL" >/dev/null 2>&1; then
  echo "Il modello $MODEL non è scaricato:  ollama pull $MODEL"; exit 1
fi
echo "Modello: $MODEL"
TS=$(command -v tailscale || echo /Applications/Tailscale.app/Contents/MacOS/Tailscale)
if [[ ! -x "$TS" ]]; then
  echo "Tailscale non trovato. Mac: brew install --cask tailscale.  Linux: curl -fsSL https://tailscale.com/install.sh | sh"; exit 1
fi
echo "1/3  Controllo Tailscale…"
if ! "$TS" status >/dev/null 2>&1; then
  echo "     Tailscale non è collegato. Mac: apri l'app e accedi.  Linux: sudo tailscale up.  Poi rilancia."; exit 1
fi
echo "2/3  Attivo l'indirizzo https (se compare un link, aprilo e conferma: serve solo la prima volta)…"
if ! "$TS" serve --bg 8000; then
  echo "     Non riuscito. Su Linux, una volta sola: sudo tailscale set --operator=\$USER"
  echo "     In login.tailscale.com/admin/dns servono MagicDNS e 'Enable HTTPS'. Poi rilancia."; exit 1
fi
URL=$("$TS" serve status 2>/dev/null | grep -o 'https://[^ ]*' | head -1)
echo
echo "     Apri sul telefono:  ${URL:-(vedi 'tailscale serve status')}"
echo "     (sul telefono l'app Tailscale deve essere attiva)"
echo
# un Orienta rimasto acceso userebbe il codice vecchio: lo chiudo
if command -v lsof >/dev/null; then
  OLD=$(lsof -ti tcp:8000 -sTCP:LISTEN 2>/dev/null | head -1)
  if [[ -n "$OLD" ]] && ps -p "$OLD" -o command= | grep -q "server.py"; then
    echo "     Chiudo il server Orienta ancora acceso (codice vecchio)…"; kill "$OLD"; sleep 1
  fi
fi
echo "3/3  Avvio il server (pagina, Ollama, voce)…"
PY=python3; [[ -x .venv-tts/bin/python ]] && PY=.venv-tts/bin/python
PYTHONUNBUFFERED=1 exec "$PY" server.py --port 8000 --model "$MODEL" "$@"
