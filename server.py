#!/usr/bin/env python3
"""Echo Path: serve la pagina al telefono e fa da ingresso al "cervello" sul Mac (cartella echopath/).

Uso:
    python3 server.py                       # porta 8000, modello qwen3:8b
    python3 server.py --port 8000 --model qwen3.5:2b    # più leggero, meno preciso

Indirizzi:
    /, /web/…, /dati/…   la pagina, il suo codice e gli ambienti
    /api/agente          frase + stato del telefono → risposta e azioni (echopath/agente.py)
    /api/regole          frase → osservazioni con le sole regole fisse (test del microfono)
    /api/llm             stato di Ollama
    /api/stt             audio → testo con Whisper (echopath/voce.py), per l'ascolto continuo
    /api/tts             testo → voce Piper (echopath/voce.py)
    /api/dbg             registro di prova dell'ascolto (finisce in debug-voce/)

Piper e Whisper sono installati in .venv-tts: se lanci il server con il python di sistema, si
riavvia da solo con quello dell'ambiente .venv-tts.
"""
import argparse
import collections
import json
import os
import sys
import threading
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
VENV = HERE / '.venv-tts'
try:
    import piper  # noqa: F401  (solo per sapere se siamo già nell'ambiente giusto)
except ImportError:
    if (VENV / 'bin' / 'python').exists() and Path(sys.prefix).resolve() != VENV.resolve() and not os.environ.get('ECHOPATH_NO_REEXEC'):
        os.environ['ECHOPATH_NO_REEXEC'] = '1'
        os.execv(str(VENV / 'bin' / 'python'), [str(VENV / 'bin' / 'python'), str(Path(__file__).resolve()), *sys.argv[1:]])

from echopath import agente, voce            # noqa: E402
from echopath.grafo import Mondo             # noqa: E402
from echopath.luoghi import describe, parse_rules   # noqa: E402

FILES = {'/': 'index.html', '/index.html': 'index.html'}
STATIC_DIRS = ('web', 'dati')                # solo queste cartelle sono servite al telefono
TYPES = {'.html': 'text/html; charset=utf-8', '.json': 'application/json', '.js': 'text/javascript; charset=utf-8',
         '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml'}
MAX_BODY = 3_000_000                         # il grafo del CNR con le stanze sta sotto 1 MB

mondi = collections.OrderedDict()            # id del grafo (impronta calcolata dal telefono) → Mondo
mondi_lock = threading.Lock()


class Handler(BaseHTTPRequestHandler):
    server_version = 'EchoPath'

    # ---------- risposte ----------
    def send_bytes(self, code, raw, ctype, cache='no-store'):
        self.send_response(code)
        self.send_header('Content-Type', ctype)
        self.send_header('Cache-Control', cache)
        self.send_header('Content-Length', str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def send_json(self, code, obj):
        self.send_bytes(code, json.dumps(obj, ensure_ascii=False).encode(), 'application/json')

    def body(self, limit=MAX_BODY):
        n = int(self.headers.get('Content-Length') or 0)
        if n <= 0 or n > limit:
            raise ValueError('richiesta vuota o troppo grande')
        return self.rfile.read(n)

    # ---------- GET ----------
    def do_GET(self):
        url = urllib.parse.urlsplit(self.path)
        path, q = url.path, urllib.parse.parse_qs(url.query)
        if path == '/api/llm':
            return self.send_json(200, agente.stato_modello())
        if path == '/api/stt':
            return self.send_json(200, {'ok': voce.ascolto_pronto(), 'model': voce.STT_MODEL if voce.ascolto_pronto() else None})
        if path == '/api/tts':
            if 'status' in q:
                return self.send_json(200, {'ok': voce.voce_pronta(), 'voice': voce.nome_voce()})
            text = (q.get('t') or [''])[0].strip()[:400]
            if not voce.voce_pronta() or not text:
                return self.send_error(404)
            try:
                raw, mime = voce.sintetizza(text)
            except Exception:
                return self.send_error(500)
            return self.send_bytes(200, raw, mime, 'private, max-age=86400')
        return self.static(path)

    def static(self, path):
        name = FILES.get(path)
        if not name:
            rel = urllib.parse.unquote(path).lstrip('/')
            f = (HERE / rel).resolve()
            if rel.split('/')[0] in STATIC_DIRS and f.is_relative_to(HERE) and f.suffix in TYPES:
                name = str(f.relative_to(HERE))
        if not name or not (HERE / name).is_file():
            return self.send_error(404)
        self.send_bytes(200, (HERE / name).read_bytes(), TYPES.get(Path(name).suffix, 'application/octet-stream'))

    # ---------- POST ----------
    def do_POST(self):
        path = self.path.split('?')[0]
        try:
            if path in ('/api/agente', '/api/regole'):
                return self.agente(solo_regole=path == '/api/regole')
            if path == '/api/stt':
                return self.stt()
            if path == '/api/dbg':
                voce.dbg('TEL ' + self.body(20000).decode('utf-8', 'replace').replace('\n', ' '))
                return self.send_json(200, {'ok': True})
        except ValueError as e:
            return self.send_json(400, {'error': str(e)[:200]})
        return self.send_error(404)

    def agente(self, solo_regole=False):
        req = json.loads(self.body())
        mid, testo = str(req.get('mondo_id') or ''), str(req.get('testo') or '').strip()[:500]
        if not testo:
            raise ValueError('frase vuota')
        with mondi_lock:
            if isinstance(req.get('mondo'), dict):
                mondi[mid] = Mondo(req['mondo'])
                while len(mondi) > 8:
                    mondi.popitem(last=False)
            m = mondi.get(mid)
        if m is None:            # il telefono rimanda la richiesta con il grafo completo
            return self.send_json(409, {'serve_mondo': True})
        if solo_regole:
            evs = parse_rules(testo, m.luoghi)
            return self.send_json(200, {'eventi': [describe(e) for e in evs]})
        out = agente.rispondi(m, req.get('stato') or {}, testo, str(req.get('sessione') or ''), log=voce.dbg)
        voce.dbg(f'AGENTE «{testo}» -> {json.dumps(out, ensure_ascii=False)}')
        return self.send_json(200, out)

    def stt(self):
        if not voce.ascolto_pronto():
            return self.send_json(503, {'error': 'Whisper non disponibile'})
        raw = self.body(2_000_000)
        if len(raw) <= 44:
            raise ValueError('audio non valido')
        hint = urllib.parse.unquote(self.headers.get('X-Hint') or '')
        try:
            return self.send_json(200, {'text': voce.trascrivi(raw, hint)})
        except Exception as e:
            return self.send_json(400, {'error': str(e)[:200]})

    def log_message(self, fmt, *args):
        if args and isinstance(args[0], str) and '/api/' in args[0]:
            return
        super().log_message(fmt, *args)


def main():
    ap = argparse.ArgumentParser(description='Echo Path: pagina + assistente + voce')
    ap.add_argument('--port', type=int, default=8000)
    ap.add_argument('--model', default=agente.MODEL)
    a = ap.parse_args()
    agente.MODEL = a.model
    print(voce.carica_voce())
    threading.Thread(target=lambda: print(voce.carica_ascolto()), daemon=True).start()
    try:
        agente.prepara_modello()
        print(f'Ollama pronto con {agente.MODEL}')
    except Exception:
        print(f"Attenzione: Ollama non risponde o manca il modello {agente.MODEL}. L'assistente userà solo le regole.")
    print(f'Echo Path su http://localhost:{a.port}  (Ctrl+C per fermare)')
    ThreadingHTTPServer(('0.0.0.0', a.port), Handler).serve_forever()


if __name__ == '__main__':
    main()
