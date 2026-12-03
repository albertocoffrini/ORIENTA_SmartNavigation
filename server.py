#!/usr/bin/env python3
"""Echo Path: serve la pagina, fa da ponte verso Ollama e produce la voce sul Mac.

Uso:
    python3 server.py                       # porta 8000, modello qwen3.5:2b, voce Paola
    python3 server.py --port 8000 --model qwen2.5:3b

- /           la pagina (index.html)
- /api/llm    frasi dette a voce -> Ollama (http://127.0.0.1:11434), che resta sul Mac
- /api/stt    audio (wav 16 kHz) -> testo con Whisper sul Mac: serve all'ascolto continuo
- /api/tts    testo -> audio con la voce neurale Piper (cartella voci/), molto più naturale
              delle voci del telefono. Se Piper non c'è, la pagina usa la voce del telefono.

Piper è installato in .venv-tts: se lanci il server con il python di sistema, si riavvia
da solo con quello dell'ambiente .venv-tts.
"""
import argparse
import collections
import io
import json
import os
import shutil
import subprocess
import sys
import threading
import urllib.error
import urllib.parse
import urllib.request
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

os.environ.setdefault('HF_HUB_DISABLE_IMPLICIT_TOKEN', '1')  # il modello Whisper è pubblico: niente token
HERE = Path(__file__).resolve().parent
VENV_PY = HERE / '.venv-tts' / 'bin' / 'python'
try:
    from piper import PiperVoice
except ImportError:
    PiperVoice = None
    if VENV_PY.exists() and Path(sys.prefix).resolve() != (HERE / '.venv-tts').resolve() and not os.environ.get('GRAFONAV_NO_REEXEC'):
        os.environ['GRAFONAV_NO_REEXEC'] = '1'
        os.execv(str(VENV_PY), [str(VENV_PY), str(Path(__file__).resolve()), *sys.argv[1:]])

try:
    from faster_whisper import WhisperModel
    import numpy as np
except ImportError:
    WhisperModel = None
STT_MODEL = 'small'
stt, stt_lock = None, threading.Lock()
DBG_DIR = HERE / 'debug-voce'
stt_n = 0
BAD_STT = ('sottotitoli', 'amara.org', 'grazie per la visione', 'iscriviti', 'a cura di')

FILES = {'/': 'index.html', '/index.html': 'index.html'}
STATIC_DIRS = ('web', 'dati')          # solo queste cartelle sono servite al telefono
TYPES = {'.html': 'text/html; charset=utf-8', '.json': 'application/json', '.js': 'text/javascript; charset=utf-8',
         '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml'}
OLLAMA = 'http://127.0.0.1:11434'
MODEL = 'qwen3.5:2b'
VOICE_FILE = HERE / 'voci' / 'it_IT-paola-medium.onnx'
MAX_BODY = 160_000

voice, voice_lock = None, threading.Lock()
tts_cache = collections.OrderedDict()
FFMPEG = shutil.which('ffmpeg')


def ollama(path, body=None, timeout=60):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(OLLAMA + path, data, {'Content-Type': 'application/json'})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.load(r)


def load_stt():
    global stt
    try:
        stt = WhisperModel(STT_MODEL, device='cpu', compute_type='int8')
        print(f'Ascolto continuo pronto (Whisper {STT_MODEL})')
    except Exception as e:
        print(f'Whisper non disponibile: {e}')


def dbg(line):
    try:
        DBG_DIR.mkdir(exist_ok=True)
        import time as _t
        with open(DBG_DIR / 'registro.txt', 'a', encoding='utf-8') as f:
            f.write(_t.strftime('%H:%M:%S ') + line + '\n')
    except Exception:
        pass


def transcribe(raw, hint=''):
    global stt_n
    with wave.open(io.BytesIO(raw)) as w:
        if w.getsampwidth() != 2 or w.getnchannels() != 1:
            raise ValueError('serve wav mono 16 bit')
        sr = w.getframerate()
        a = np.frombuffer(w.readframes(w.getnframes()), np.int16).astype(np.float32) / 32768
    if sr != 16000:
        a = np.interp(np.arange(0, len(a), sr / 16000), np.arange(len(a)), a).astype(np.float32)
    stt_n += 1
    try:  # conserva le ultime 40 frasi per capire i problemi
        DBG_DIR.mkdir(exist_ok=True)
        (DBG_DIR / f'frase-{stt_n % 40:02d}.wav').write_bytes(raw)
    except Exception:
        pass
    dur, rms = len(a) / 16000, float(np.sqrt(np.mean(a ** 2))) if len(a) else 0
    with stt_lock:
        segs, _ = stt.transcribe(a, language='it', beam_size=1, vad_filter=True, condition_on_previous_text=False,
                                 initial_prompt=(hint[:500] or None))
        segs = list(segs)
    keep = [x for x in segs if x.no_speech_prob < 0.5 and x.avg_logprob > -1.0 and x.compression_ratio < 2.4]
    text = ' '.join(x.text.strip() for x in keep).strip()
    if any(b in text.lower() for b in BAD_STT) or dur < 0.4:
        text = ''
    dbg(f'STT frase-{stt_n % 40:02d} {dur:.1f}s rms={rms:.3f} -> {text!r}  scartati=' +
        repr([(x.text.strip(), round(x.no_speech_prob, 2), round(x.avg_logprob, 2)) for x in segs if x not in keep]))
    return text


def synth(text):
    """Testo -> (audio, mime). mp3 se c'è ffmpeg (10 volte più leggero), altrimenti wav."""
    if text in tts_cache:
        tts_cache.move_to_end(text)
        return tts_cache[text]
    buf = io.BytesIO()
    with voice_lock, wave.open(buf, 'wb') as w:
        voice.synthesize_wav(text, w)
    out = (buf.getvalue(), 'audio/wav')
    if FFMPEG:
        p = subprocess.run([FFMPEG, '-loglevel', 'error', '-i', 'pipe:0', '-codec:a', 'libmp3lame', '-b:a', '64k', '-f', 'mp3', 'pipe:1'],
                           input=out[0], capture_output=True, timeout=20)
        if p.returncode == 0 and p.stdout:
            out = (p.stdout, 'audio/mpeg')
    tts_cache[text] = out
    while len(tts_cache) > 300:
        tts_cache.popitem(last=False)
    return out


class Handler(BaseHTTPRequestHandler):
    server_version = 'EchoPath'

    def send_bytes(self, code, raw, ctype, cache='no-store'):
        self.send_response(code)
        self.send_header('Content-Type', ctype)
        self.send_header('Cache-Control', cache)
        self.send_header('Content-Length', str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def send_json(self, code, obj):
        self.send_bytes(code, json.dumps(obj, ensure_ascii=False).encode(), 'application/json')

    def do_GET(self):
        url = urllib.parse.urlsplit(self.path)
        path, q = url.path, urllib.parse.parse_qs(url.query)
        if path == '/api/llm':
            try:
                names = [m['name'] for m in ollama('/api/tags', timeout=3).get('models', [])]
                return self.send_json(200, {'ok': MODEL in names, 'model': MODEL,
                                            'error': None if MODEL in names else f'modello {MODEL} non scaricato: ollama pull {MODEL}'})
            except Exception:
                return self.send_json(200, {'ok': False, 'model': MODEL, 'error': 'Ollama non risponde: aprilo sul Mac'})
        if path == '/api/stt':
            return self.send_json(200, {'ok': stt is not None, 'model': STT_MODEL if stt else None})
        if path == '/api/tts':
            if 'status' in q:
                return self.send_json(200, {'ok': voice is not None, 'voice': VOICE_FILE.stem if voice else None})
            text = (q.get('t') or [''])[0].strip()[:400]
            if voice is None or not text:
                return self.send_error(404)
            try:
                raw, mime = synth(text)
            except Exception:
                return self.send_error(500)
            return self.send_bytes(200, raw, mime, 'private, max-age=86400')
        name = FILES.get(path)
        if not name:
            rel = urllib.parse.unquote(path).lstrip('/')
            f = (HERE / rel).resolve()
            if rel.split('/')[0] in STATIC_DIRS and f.is_relative_to(HERE) and f.suffix in TYPES:
                name = str(f.relative_to(HERE))
        if not name or not (HERE / name).is_file():
            return self.send_error(404)
        self.send_bytes(200, (HERE / name).read_bytes(), TYPES.get(Path(name).suffix, 'application/octet-stream'))

    def do_POST(self):
        if self.path.split('?')[0] == '/api/dbg':
            n = int(self.headers.get('Content-Length') or 0)
            if 0 < n < 20000:
                dbg('TEL ' + self.rfile.read(n).decode('utf-8', 'replace').replace('\n', ' '))
            return self.send_json(200, {'ok': True})
        if self.path.split('?')[0] == '/api/stt':
            n = int(self.headers.get('Content-Length') or 0)
            if stt is None:
                return self.send_json(503, {'error': 'Whisper non disponibile'})
            if n <= 44 or n > 2_000_000:
                return self.send_json(413, {'error': 'audio non valido'})
            raw = self.rfile.read(n)
            try:
                hint = urllib.parse.unquote(self.headers.get('X-Hint') or '')
                return self.send_json(200, {'text': transcribe(raw, hint)})
            except Exception as e:
                return self.send_json(400, {'error': str(e)[:200]})
        if self.path.split('?')[0] != '/api/llm':
            return self.send_error(404)
        n = int(self.headers.get('Content-Length') or 0)
        if n <= 0 or n > MAX_BODY:
            return self.send_json(413, {'error': 'richiesta troppo grande'})
        try:
            body = json.loads(self.rfile.read(n))
            msgs = []
            for m in body.get('messages', [])[:24]:
                if m.get('role') not in ('system', 'user', 'assistant', 'tool'):
                    continue
                x = {'role': m['role'], 'content': str(m.get('content') or '')[:12000]}
                if m['role'] == 'assistant' and isinstance(m.get('tool_calls'), list):
                    x['tool_calls'] = m['tool_calls'][:6]
                if m['role'] == 'tool' and m.get('tool_name'):
                    x['tool_name'] = str(m['tool_name'])[:64]
                msgs.append(x)
            if not msgs:
                raise ValueError
        except Exception:
            return self.send_json(400, {'error': 'richiesta non valida'})
        req = {'model': MODEL, 'messages': msgs, 'stream': False, 'think': False, 'keep_alive': '30m',
               'options': {'temperature': 0, 'num_predict': 300}}
        if isinstance(body.get('format'), dict):
            req['format'] = body['format']
        if isinstance(body.get('tools'), list):
            req['tools'] = body['tools'][:12]
        try:
            out = ollama('/api/chat', req)
            m = out.get('message', {})
            return self.send_json(200, {'content': m.get('content', ''), 'tool_calls': m.get('tool_calls') or [], 'model': MODEL})
        except urllib.error.URLError:
            return self.send_json(502, {'error': 'Ollama non risponde'})
        except Exception as e:
            return self.send_json(502, {'error': str(e)[:200]})

    def log_message(self, fmt, *args):
        if args and isinstance(args[0], str) and '/api/' in args[0]:
            return
        super().log_message(fmt, *args)


def main():
    global MODEL, voice
    ap = argparse.ArgumentParser(description='Echo Path: pagina + Ollama + voce')
    ap.add_argument('--port', type=int, default=8000)
    ap.add_argument('--model', default=MODEL)
    a = ap.parse_args()
    MODEL = a.model
    if PiperVoice and VOICE_FILE.exists():
        voice = PiperVoice.load(str(VOICE_FILE))
        print(f'Voce pronta: {VOICE_FILE.stem}' + ('' if FFMPEG else ' (senza ffmpeg: audio wav)'))
    else:
        print('Voce neurale non disponibile: la pagina userà la voce del telefono.')
    if WhisperModel:
        threading.Thread(target=load_stt, daemon=True).start()
    else:
        print('Ascolto continuo non disponibile: manca faster-whisper in .venv-tts')
    try:  # carica il modello in memoria subito, così la prima frase è veloce
        ollama('/api/chat', {'model': MODEL, 'messages': [{'role': 'user', 'content': 'ok'}], 'stream': False,
                             'think': False, 'keep_alive': '30m', 'options': {'num_predict': 1}}, timeout=120)
        print(f'Ollama pronto con {MODEL}')
    except Exception:
        print(f'Attenzione: Ollama non risponde o manca il modello {MODEL}. La pagina userà solo le regole.')
    print(f'Echo Path su http://localhost:{a.port}  (Ctrl+C per fermare)')
    ThreadingHTTPServer(('0.0.0.0', a.port), Handler).serve_forever()


if __name__ == '__main__':
    main()
