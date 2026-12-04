# Orienta

Navigazione a piedi al chiuso, guidata dalla voce. Il telefono conta i passi e le svolte e stima la
posizione sul grafo dei percorsi; tu puoi parlargli ("portami in cucina", "sono in ufficio",
"passo una porta a destra") e lui ti riposiziona e ti guida.

## Avvio

```
./avvia-telefono.sh          # Tailscale (https privato) + server; apri sul telefono l'indirizzo stampato
./avvia-telefono.sh qwen3:8b             # con quel modello Ollama, unico per tutto (sul Mac)
./avvia-telefono.sh qwen3-vl:32b         # es. sul GX10: un modello grande che vede anche le foto
./avvia-telefono.sh                      # senza nome: mostra i modelli scaricati e chiede quale usare
```

Prima volta (Mac o Linux): `python3 -m venv .venv-tts && .venv-tts/bin/pip install -r requirements.txt`, e la voce
Piper in `voci/it_IT-paola-medium.onnx` (non è in git). Whisper usa la GPU NVIDIA se c'è, altrimenti quella del Mac, altrimenti la CPU.

Serve: Tailscale sul computer e sul telefono, Ollama con il modello che vuoi usare (`ollama pull qwen3:8b`). Un solo
modello fa tutto; se vede le immagini (es. `qwen3-vl:32b`) descrive anche le foto, l'ambiente `.venv-tts` con Piper e
faster-whisper (voce e ascolto).

## Come è fatto

| Dove | Cosa | Gira su |
|---|---|---|
| `index.html` | solo la struttura della pagina | telefono |
| `web/stile.css` | la grafica | telefono |
| `web/filtro.js` | filtro a particelle sul grafo, percorsi, stima della posizione | telefono |
| `web/sensori.js`, `web/calibrazione.js` | passi, giroscopio, bussola, calibrazioni | telefono |
| `web/navigazione.js`, `web/naviga-mappa.js` | guida, indicazioni in anticipo, mappa di Naviga | telefono |
| `web/conversazione.js` | manda la frase al Mac ed esegue le azioni ricevute; chat | telefono |
| `web/foto.js` | «segna questo punto» → fotocamera nell'app; foto con posizione e direzione, livello Foto nella Pianta | telefono |
| `web/ascolto.js`, `web/voce.js` | microfono sempre aperto, voce in uscita | telefono |
| `web/mappa.js`, `web/editor.js`, `web/procedura.js`, `web/base.js`, `web/avvio.js` | disegno, sezione Pianta, procedura guidata, avvio | telefono |
| `orienta/agente.py` | **l'assistente**: Ollama + strumenti (`best_path`, `sono_qui`, …) → azioni | Mac |
| `orienta/utente.py` | stato della persona (dov'è, dove vuole andare, dov'è arrivata, cosa ha segnalato), aggiornato a ogni frase e messo nel system prompt | Mac |
| `orienta/luoghi.py` | nomi dei luoghi, regole fisse per le frasi tipiche | Mac |
| `orienta/grafo.py` | grafo, percorso più breve, nomi dei punti | Mac |
| `orienta/relativa.py` | «ho l'ufficio alle spalle», «appena passato a sinistra» → tratti di grafo con il verso | Mac |
| `orienta/cartoline.py` | descrizione di ogni foto (fissi, del momento, scritte, frase da dire), in background, se il modello vede le immagini | Mac |
| `orienta/voce.py` | Whisper (ascolto) e Piper (voce) | Mac |
| `server.py` | serve la pagina e gli indirizzi `/api/…` | Mac |
| `dati/` | ambienti: casa (`casa.js`) e CNR (`cnr-b1.js`), più i JSON e la planimetria | — |
| `strumenti/` | convertitori: Polycam → casa, TRUST-Loc → CNR | Mac |

Sensori e filtro restano sul telefono perché devono reagire a ogni passo senza aspettare la rete.

## Test

```
python3 -m unittest orienta.test_agente                              # regole e luoghi, istantanei
ORIENTA_TEST_MODELLO=1 python3 -m unittest orienta.test_agente      # anche le scelte del modello (serve Ollama)
```

## Dati privati

Le mappe del CNR vengono da TRUST-Loc e non vanno pubblicate. La pagina è raggiungibile solo dalla
tua rete Tailscale. `debug-voce/` contiene registrazioni della tua voce ed è escluso da git, come
`dati/foto/` (le foto segnate a voce: `foto.json` con posizione e direzione, i JPEG, e `cestino/` per quelle eliminate).
