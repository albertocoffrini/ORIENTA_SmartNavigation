"""Voce sul Mac: Whisper per capire quello che dici, Piper per far parlare Orienta.

Entrambi sono facoltativi: se mancano, la pagina usa il microfono a tocco e la voce del telefono.
Sono installati in .venv-tts (vedi server.py, che si riavvia da solo con quel Python).
"""
import collections
import io
import re
import os
import shutil
import subprocess
import threading
import time
import wave
from pathlib import Path

os.environ.setdefault('HF_HUB_DISABLE_IMPLICIT_TOKEN', '1')   # il modello Whisper è pubblico: niente token

try:
    from piper_tts import PiperVoice          # piper-tts 1.9 e successive
except ImportError:
    try:
        from piper import PiperVoice          # piper-tts fino alla 1.8
    except ImportError:
        PiperVoice = None
try:
    from faster_whisper import WhisperModel
    import numpy as np
except ImportError:
    WhisperModel = None

ROOT = Path(__file__).resolve().parent.parent
VOICE_FILE = ROOT / 'voci' / 'it_IT-paola-medium.onnx'
STT_MODEL = 'large-v3-turbo'   # su 10 frasi vere: molto meno errori di 'small'; ~1,5 s a frase con la GPU (MPS) di un M1 Pro
DBG_DIR = ROOT / 'debug-voce'          # registro di prova dell'ascolto (ignorato da git)
BAD_STT = ('sottotitoli', 'amara.org', 'grazie per la visione', 'iscriviti', 'a cura di')   # frasi inventate tipiche di Whisper
FFMPEG = shutil.which('ffmpeg')

_voice, _voice_lock = None, threading.Lock()
_stt, _stt_lock, _stt_n = None, threading.Lock(), 0
_tts_cache = collections.OrderedDict()


def dbg(line):
    try:
        DBG_DIR.mkdir(exist_ok=True)
        with open(DBG_DIR / 'registro.txt', 'a', encoding='utf-8') as f:
            f.write(time.strftime('%H:%M:%S ') + line + '\n')
    except OSError:
        pass


# ---------- voce in uscita (Piper) ----------
def carica_voce():
    global _voice
    if PiperVoice and VOICE_FILE.exists():
        _voice = PiperVoice.load(str(VOICE_FILE))
        return f'Voce pronta: {VOICE_FILE.stem}' + ('' if FFMPEG else ' (senza ffmpeg: audio wav)')
    if not PiperVoice:
        why = 'Piper non si importa (.venv-tts/bin/pip install -r requirements.txt)'
    else:
        why = f'manca il file {VOICE_FILE.relative_to(ROOT)} (non è in git: copialo da un altro computer)'
    return f'Voce neurale non disponibile, {why}: la pagina userà la voce del telefono.'


def voce_pronta():
    return _voice is not None


def nome_voce():
    return VOICE_FILE.stem if _voice else None


def sintetizza(text):
    """Testo → (audio, mime). mp3 se c'è ffmpeg (10 volte più leggero), altrimenti wav."""
    if text in _tts_cache:
        _tts_cache.move_to_end(text)
        return _tts_cache[text]
    buf = io.BytesIO()
    with _voice_lock, wave.open(buf, 'wb') as w:
        _voice.synthesize_wav(text, w)
    out = (buf.getvalue(), 'audio/wav')
    if FFMPEG:
        p = subprocess.run([FFMPEG, '-loglevel', 'error', '-i', 'pipe:0', '-codec:a', 'libmp3lame', '-b:a', '64k', '-f', 'mp3', 'pipe:1'],
                           input=out[0], capture_output=True, timeout=20)
        if p.returncode == 0 and p.stdout:
            out = (p.stdout, 'audio/mpeg')
    _tts_cache[text] = out
    while len(_tts_cache) > 300:
        _tts_cache.popitem(last=False)
    return out


# ---------- ascolto (Whisper) ----------
def carica_ascolto():
    global _stt
    if not WhisperModel:
        return 'Ascolto continuo non disponibile: manca faster-whisper in .venv-tts'
    try:
        # GPU NVIDIA (CUDA, es. GX10), poi GPU del Mac (MPS, sperimentale), poi CPU (~4 s a frase su M1 Pro)
        _stt = dove = None
        for device, tipo, nome in (('cuda', 'float16', 'GPU NVIDIA'), ('mps', 'float16', 'GPU del Mac'), ('cpu', 'int8', 'CPU')):
            try:
                _stt, dove = WhisperModel(STT_MODEL, device=device, compute_type=tipo), nome
                break
            except Exception:
                continue
        if _stt is None:
            return 'Whisper non disponibile su nessun dispositivo'
        return f'Ascolto continuo pronto (Whisper {STT_MODEL}, {dove})'
    except Exception as e:
        return f'Whisper non disponibile: {e}'


def ascolto_pronto():
    return _stt is not None


def trascrivi(raw, hint=''):
    """wav mono 16 bit → testo. Scarta i pezzi su cui Whisper non è sicuro (rumore, eco)."""
    global _stt_n
    with wave.open(io.BytesIO(raw)) as w:
        if w.getsampwidth() != 2 or w.getnchannels() != 1:
            raise ValueError('serve wav mono 16 bit')
        sr = w.getframerate()
        a = np.frombuffer(w.readframes(w.getnframes()), np.int16).astype(np.float32) / 32768
    if sr != 16000:
        a = np.interp(np.arange(0, len(a), sr / 16000), np.arange(len(a)), a).astype(np.float32)
    _stt_n += 1
    try:
        DBG_DIR.mkdir(exist_ok=True)
        (DBG_DIR / f'frase-{_stt_n % 40:02d}.wav').write_bytes(raw)      # le ultime 40 frasi, per capire i problemi
    except OSError:
        pass
    dur = len(a) / 16000
    rms = float(np.sqrt(np.mean(a ** 2))) if len(a) else 0.0
    t0 = time.time()
    with _stt_lock:
        segs, _ = _stt.transcribe(a, language='it', beam_size=1, vad_filter=True, condition_on_previous_text=False,
                                  initial_prompt=(hint[:500] or None),
                                  temperature=0)   # niente nuovi tentativi: sulla GPU (MPS) a volte duravano 30-70 s
        segs = list(segs)
    keep = [x for x in segs if x.no_speech_prob < 0.5 and x.avg_logprob > -1.0 and x.compression_ratio < 2.4]
    text = ' '.join(x.text.strip() for x in keep).strip()
    text = re.sub(r'^(?:(?:luoghi|comandi)\b[\s,:.]*)+', '', text, flags=re.I)   # a volte ripete l'inizio del suggerimento
    if any(b in text.lower() for b in BAD_STT) or dur < 0.4:
        text = ''
    dbg(f'STT frase-{_stt_n % 40:02d} {dur:.1f}s, trascritta in {time.time() - t0:.1f}s, rms={rms:.3f} -> {text!r}  scartati=' +
        repr([(x.text.strip(), round(x.no_speech_prob, 2), round(x.avg_logprob, 2)) for x in segs if x not in keep]))
    return text
