#!/usr/bin/env bash
# Avvia Orienta per il telefono attraverso Tailscale (indirizzo https privato e fisso).
# Va sul Mac e su Linux (es. GX10).   Ctrl+C per fermare.
#   ./avvia-telefono.sh qwen3:8b                      assistente con qwen3:8b, foto senza descrizione
#   ./avvia-telefono.sh qwen3:30b-a3b qwen3-vl:8b     assistente + un modello (piccolo) che descrive le foto
#   ./avvia-telefono.sh                               ti mostra i modelli scaricati e chiede quali usare
cd "$(dirname "$0")" || exit 1
MODEL=""; VLM=""
if [[ -n "$1" && "$1" != -* ]]; then MODEL="$1"; shift; fi
if [[ -n "$MODEL" && -n "$1" && "$1" != -* ]]; then VLM="$1"; shift; fi
MODELS=()
if command -v ollama >/dev/null && LIST=$(ollama list 2>/dev/null | awk 'NR>1{print $1}') && [[ -n "$LIST" ]]; then
  while IFS= read -r m; do MODELS+=("$m"); done <<< "$LIST"
fi
scegli() {   # $1 domanda, $2 risposta se si preme invio
  local s; read -r -p "$1" s
  if [[ "$s" =~ ^[0-9]+$ ]] && (( s >= 1 && s <= ${#MODELS[@]} )); then echo "${MODELS[$((s-1))]}"; else echo "${s:-$2}"; fi
}
if [[ -z "$MODEL" ]]; then
  if (( ${#MODELS[@]} )); then
    echo "Modelli scaricati:"
    for i in "${!MODELS[@]}"; do echo "  $((i+1)))  ${MODELS[$i]}"; done
    MODEL=$(scegli "Assistente (conversazione e strumenti)? numero o nome [qwen3:8b]: " qwen3:8b)
    VLM=$(scegli "Descrizione delle foto (che vede le immagini)? numero o nome [invio = nessuno]: " "")
  else
    MODEL="qwen3:8b"
  fi
fi
for M in "$MODEL" $VLM; do
  if command -v ollama >/dev/null && ! ollama show "$M" >/dev/null 2>&1; then
    echo "Il modello $M non è scaricato:  ollama pull $M"; exit 1
  fi
done
echo "Assistente: $MODEL    Foto: ${VLM:-nessun modello (le foto si salvano senza descrizione)}"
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
PYTHONUNBUFFERED=1 exec "$PY" server.py --port 8000 --model "$MODEL" ${VLM:+--vlm "$VLM"} "$@"
