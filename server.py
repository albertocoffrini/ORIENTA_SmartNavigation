#!/usr/bin/env python3
"""Orienta: serve la pagina al telefono e fa da ingresso al "cervello" sul Mac (cartella orienta/).

Uso:
    python3 server.py                                          # porta 8000, modello qwen3:8b, foto senza descrizione
    python3 server.py --model qwen3:30b-a3b --vlm qwen3-vl:8b  # assistente veloce + modello piccolo per le foto
    python3 server.py --classico                               # l'assistente di prima: regole fisse, poi il modello

Indirizzi:
    /, /web/…, /dati/…   la pagina, il suo codice e gli ambienti
    /api/agente          frase + stato del telefono → risposta e azioni (orienta/regista.py; con "stream": true
                         le azioni e le frasi arrivano una riga JSON alla volta, mentre il modello scrive)
    /api/regole          frase → osservazioni con le sole regole fisse (test del microfono)
    /api/llm             stato di Ollama
    /api/stt             audio → testo con Whisper (orienta/voce.py), per l'ascolto continuo
    /api/tts             testo → voce Piper (orienta/voce.py)
    /api/dbg             registro di prova dell'ascolto (finisce in debug-voce/)
    /api/foto            foto segnate a voce: elenco (GET ?env=), nuova, modifica o eliminazione (POST);
                         i file stanno in dati/foto/<ambiente>/ (esclusa da git: sono foto della casa);
                         a ogni foto il modello (se vede le immagini) aggiunge una descrizione (orienta/cartoline.py)

Piper e Whisper sono installati in .venv-tts: se lanci il server con il python di sistema, si
riavvia da solo con quello dell'ambiente .venv-tts.
"""
import argparse
import base64
import collections
import json
import os
import re
import sys
import threading
import time
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
VENV = HERE / '.venv-tts'
try:
    import importlib.util
    if not (importlib.util.find_spec('piper_tts') or importlib.util.find_spec('piper')):   # siamo già nell'ambiente giusto?
        raise ImportError
except ImportError:
    if (VENV / 'bin' / 'python').exists() and Path(sys.prefix).resolve() != VENV.resolve() and not os.environ.get('ORIENTA_NO_REEXEC'):
        os.environ['ORIENTA_NO_REEXEC'] = '1'
        os.execv(str(VENV / 'bin' / 'python'), [str(VENV / 'bin' / 'python'), str(Path(__file__).resolve()), *sys.argv[1:]])

from orienta import agente, cartoline, regista, voce    # noqa: E402
from orienta.grafo import Mondo             # noqa: E402
from orienta.luoghi import describe, parse_rules   # noqa: E402

FILES = {'/': 'index.html', '/index.html': 'index.html'}
STATIC_DIRS = ('web', 'dati')                # solo queste cartelle sono servite al telefono
TYPES = {'.html': 'text/html; charset=utf-8', '.json': 'application/json', '.js': 'text/javascript; charset=utf-8',
         '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg'}
MAX_BODY = 3_000_000                         # il grafo del CNR con le stanze sta sotto 1 MB

FOTO = HERE / 'dati' / 'foto'
NOME_OK = re.compile(r'^[A-Za-z0-9_-]{1,64}$')   # ambiente e id della foto finiscono nei nomi dei file
foto_lock = threading.Lock()


def foto_dir(env):
    if not NOME_OK.match(env or ''):
        raise ValueError('ambiente non valido')
    return FOTO / env


def foto_elenco(env):
    f = foto_dir(env) / 'foto.json'
    return json.loads(f.read_text(encoding='utf-8')) if f.is_file() else []


def foto_scrivi(env, elenco):
    d = foto_dir(env)
    d.mkdir(parents=True, exist_ok=True)
    tmp = d / 'foto.json.tmp'
    tmp.write_text(json.dumps(elenco, ensure_ascii=False, indent=1), encoding='utf-8')
    tmp.replace(d / 'foto.json')


# campi della foto che il telefono può scrivere (posizione e direzione in unità della pianta, come i nodi)
CAMPI_FOTO = ('x', 'y', 'dir', 'nodo', 'nota', 'quando', 'sicurezza', 'posizione', 'thumb')

descrittore = None                           # coda delle descrizioni delle foto (orienta/cartoline.py), se c'è un modello che vede
CLASSICO = False                             # --classico: l'assistente di prima (orienta/agente.py)

mondi = collections.OrderedDict()            # id del grafo (impronta calcolata dal telefono) → Mondo
mondi_lock = threading.Lock()


class Handler(BaseHTTPRequestHandler):
    server_version = 'Orienta'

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
        if path == '/api/foto':
            try:
                return self.send_json(200, {'foto': foto_elenco((q.get('env') or [''])[0])})
            except ValueError as e:
                return self.send_json(400, {'error': str(e)})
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
            if path == '/api/foto':
                return self.foto()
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
        t0, args = time.time(), (m, req.get('stato') or {}, testo, str(req.get('sessione') or ''))
        if CLASSICO:
            out = agente.rispondi(*args, log=voce.dbg)
        elif req.get('stream'):
            return self.agente_flusso(args, t0, testo)
        else:
            out = regista.rispondi(*args, log=voce.dbg)
        voce.dbg(f'AGENTE {time.time() - t0:.1f}s ({out.get("fonte")}, {agente.MODEL}) «{testo}» -> {json.dumps(out, ensure_ascii=False)}')
        return self.send_json(200, out)

    def agente_flusso(self, args, t0, testo):
        """Una riga JSON per evento ({"azioni"} o {"frase"}), mentre il modello scrive; in fondo {"fine": risposta completa}."""
        self.send_response(200)
        self.send_header('Content-Type', 'application/x-ndjson; charset=utf-8')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Connection', 'close')
        self.end_headers()
        self.close_connection = True
        prima = []

        def riga(o):
            if 'frase' in o and not prima:
                prima.append(time.time() - t0)
            try:
                self.wfile.write((json.dumps(o, ensure_ascii=False) + '\n').encode())
                self.wfile.flush()
            except OSError:
                pass                     # il telefono ha chiuso: il modello finisce lo stesso, lo stato resta giusto
        try:
            out = regista.rispondi(*args, log=voce.dbg, emetti=riga)
        except Exception as e:
            voce.dbg(f'AGENTE errore {e}')
            out = {'risposta': '', 'parla': False, 'azioni': [], 'fonte': 'errore'}
        riga({'fine': out})
        voce.dbg(f'AGENTE {time.time() - t0:.1f}s, prima frase {prima[0] if prima else 0:.1f}s ({out.get("fonte")}, {agente.MODEL}) '
                 f'«{testo}» -> {json.dumps(out, ensure_ascii=False)}')

    def foto(self):
        """{env, foto: {id, x, y, dir, …}, jpg?: base64} salva o modifica; {env, id, elimina: true} la sposta nel cestino;
        {env, id, rifai: true} cancella la descrizione e la rimette in coda."""
        req = json.loads(self.body(6_000_000))
        env = str(req.get('env') or '')
        d = foto_dir(env)
        with foto_lock:
            elenco = foto_elenco(env)
            if req.get('elimina'):
                fid = str(req.get('id') or '')
                if not NOME_OK.match(fid):
                    raise ValueError('id non valido')
                elenco = [f for f in elenco if f.get('id') != fid]
                if (d / f'{fid}.jpg').is_file():
                    (d / 'cestino').mkdir(exist_ok=True)
                    (d / f'{fid}.jpg').replace(d / 'cestino' / f'{fid}.jpg')
                foto_scrivi(env, elenco)
                return self.send_json(200, {'ok': True, 'foto': elenco})
            if req.get('rifai'):
                fid = str(req.get('id') or '')
                x = next((f for f in elenco if f.get('id') == fid), None)
                if not x or not descrittore:
                    return self.send_json(404, {'error': 'foto non trovata o descrizioni non disponibili'})
                x.pop('descrizione', None)
                foto_scrivi(env, elenco)
                descrittore.accoda(env, fid)
                return self.send_json(200, {'ok': True, 'foto': x})
            f = req.get('foto') or {}
            fid = str(f.get('id') or '')
            if not NOME_OK.match(fid):
                raise ValueError('id non valido')
            vecchia = next((x for x in elenco if x.get('id') == fid), None)
            if req.get('jpg'):
                raw = base64.b64decode(str(req['jpg']).split(',')[-1])
                if raw[:3] != b'\xff\xd8\xff':
                    raise ValueError('la foto non è un JPEG')
                d.mkdir(parents=True, exist_ok=True)
                (d / f'{fid}.jpg').write_bytes(raw)
            elif vecchia is None:
                raise ValueError('foto nuova senza immagine')
            nuova = dict(vecchia or {}, id=fid, file=f'dati/foto/{env}/{fid}.jpg')
            nuova.update({k: f[k] for k in CAMPI_FOTO if k in f})
            elenco = [x for x in elenco if x.get('id') != fid] + [nuova]
            foto_scrivi(env, elenco)
        voce.dbg(f"FOTO {env} {fid} {'nuova' if vecchia is None else 'modificata'}")
        if descrittore and not nuova.get('descrizione'):
            descrittore.accoda(env, fid)
        return self.send_json(200, {'ok': True, 'foto': nuova})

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
    ap = argparse.ArgumentParser(description='Orienta: pagina + assistente + voce')
    ap.add_argument('--port', type=int, default=8000)
    ap.add_argument('--model', default=agente.MODEL, help="il modello Ollama dell'assistente (conversazione e strumenti)")
    ap.add_argument('--vlm', default='', help='il modello Ollama che descrive le foto (che vede le immagini); se manca, quello '
                    "dell'assistente se vede le immagini")
    ap.add_argument('--classico', action='store_true', help="l'assistente di prima: regole fisse, poi il modello")
    a = ap.parse_args()
    global CLASSICO
    agente.MODEL, CLASSICO = a.model, a.classico
    regista.FOTO = lambda env: foto_elenco(env) if NOME_OK.match(env or '') else []
    print(voce.carica_voce())
    threading.Thread(target=lambda: print(voce.carica_ascolto()), daemon=True).start()
    try:
        agente.prepara_modello()
        print(f'Ollama pronto con {agente.MODEL}')
    except Exception:
        print(f"Attenzione: Ollama non risponde o manca il modello {agente.MODEL}. L'assistente userà solo le regole.")
    global descrittore
    vlm = a.vlm or agente.MODEL
    if cartoline.modello_vede(vlm):
        cartoline.MODELLO = vlm
        descrittore = cartoline.Descrittore(FOTO, foto_lock, foto_elenco, foto_scrivi, log=voce.dbg)
        n = descrittore.accoda_mancanti()
        print(f'Descrizioni delle foto con {vlm}' + (f': {n} da fare' if n else ''))
    elif a.vlm:
        print(f'Descrizioni delle foto spente: {a.vlm} non vede le immagini o non è scaricato (ollama pull {a.vlm})')
    else:
        print(f'Descrizioni delle foto spente: {agente.MODEL} non vede le immagini; per descriverle avvia con --vlm (es. qwen3-vl:8b)')
    print('Assistente: ' + ('classico (regole fisse, poi il modello)' if CLASSICO else f'regista ({agente.MODEL} decide e usa gli strumenti)'))
    print(f'Orienta su http://localhost:{a.port}  (Ctrl+C per fermare)')
    ThreadingHTTPServer(('0.0.0.0', a.port), Handler).serve_forever()


if __name__ == '__main__':
    main()
