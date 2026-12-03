#!/bin/zsh
# Avvia Echo Path per il telefono attraverso Tailscale (indirizzo https privato e fisso).
# Uso:  ./avvia-telefono.sh        Ctrl+C per fermare
cd "${0:A:h}"
TS=$(command -v tailscale || echo /Applications/Tailscale.app/Contents/MacOS/Tailscale)
if [[ ! -x "$TS" ]]; then
  echo "Tailscale non trovato: installalo con  brew install --cask tailscale  e accedi dall'app."; exit 1
fi
echo "1/3  Controllo Tailscale…"
if ! "$TS" status >/dev/null 2>&1; then
  echo "     Tailscale non è collegato: apri l'app Tailscale sul Mac e accedi, poi rilancia."; exit 1
fi
echo "2/3  Attivo l'indirizzo https (se compare un link, aprilo e conferma: serve solo la prima volta)…"
"$TS" serve --bg 8000 || { echo "     Non riuscito: in login.tailscale.com/admin/dns attiva MagicDNS e 'Enable HTTPS', poi rilancia."; exit 1; }
URL=$("$TS" serve status 2>/dev/null | grep -o 'https://[^ ]*' | head -1)
echo
echo "     Apri sul telefono:  ${URL:-(vedi 'tailscale serve status')}"
echo "     (sul telefono l'app Tailscale deve essere attiva)"
echo
# un Echo Path rimasto acceso userebbe il codice vecchio: lo chiudo
OLD=$(lsof -ti tcp:8000 -sTCP:LISTEN 2>/dev/null)
if [[ -n "$OLD" ]] && ps -p $OLD -o command= | grep -q "server.py"; then
  echo "     Chiudo il server Echo Path ancora acceso (codice vecchio)…"; kill $OLD; sleep 1
fi
echo "3/3  Avvio il server (pagina, Ollama, voce)…"
PYTHONUNBUFFERED=1 exec python3 server.py --port 8000
