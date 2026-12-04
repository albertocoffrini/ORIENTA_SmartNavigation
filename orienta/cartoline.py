"""Cartoline: a ogni foto segnata un modello che vede (VLM, via Ollama) aggiunge una descrizione strutturata.

    descrizione = {ambiente, fissi: [...], temporanei: [...], scritte: [...], frase, modello, quando}

- fissi: ciò che resta nel tempo e fa riconoscere il posto (porte, mobili, quadri…), con il lato nell'inquadratura
- temporanei: lo stato del momento (oggetti a terra, ostacoli…), che scade
- frase: breve, da dire a chi cammina

Le descrizioni le fa un filo in background, una foto alla volta, solo quando l'assistente è fermo da un po':
sul Mac da 16 GB il VLM e il modello dell'assistente non stanno in memoria insieme, e ogni scambio costa
secondi alla risposta vocale. Finito il lotto, il VLM esce dalla memoria e l'assistente viene ricaricato.
"""
import base64
import json
import os
import queue
import threading
import time
import urllib.request
from datetime import datetime, timezone

from . import agente

VLM = 'qwen3.5'         # 9.7B, vede le immagini; ~15-30 s a foto su M1 Pro
RIPOSO = 90             # secondi senza frasi all'assistente prima di usare il VLM (solo con poca memoria)


def memoria_gb():
    try:
        return os.sysconf('SC_PAGE_SIZE') * os.sysconf('SC_PHYS_PAGES') / 2 ** 30
    except (ValueError, OSError, AttributeError):
        return 0


# con tanta memoria (es. GX10, 128 GB) assistente e VLM stanno caricati insieme: nessuna attesa, nessuno scambio
MEMORIA_AMPIA = memoria_gb() >= 48
CHIAVI = ('ambiente', 'fissi', 'temporanei', 'scritte', 'frase')

PROMPT = """Sei gli occhi di un sistema che guida a piedi una persona dentro un edificio. Descrivi in italiano questa foto, scattata dalla persona.
Nota della persona: «{nota}».
- ambiente: che tipo di spazio è (corridoio, cucina, ingresso…) e com'è (stretto, luminoso, colori di pareti e pavimento).
- fissi: elementi che restano nel tempo e servono a riconoscere il posto: porte (aperta/chiusa, colore, a destra/sinistra/davanti), finestre, mobili, quadri, elettrodomestici, interruttori. Dì sempre la posizione nell'inquadratura.
- temporanei: cose che possono cambiare: oggetti a terra, scatole, sedie spostate, ostacoli, persone, decorazioni stagionali. Lista vuota se non ce ne sono.
- scritte: testi leggibili (targhe, numeri, cartelli). Lista vuota se non ce ne sono.
- frase: una frase breve (massimo 15 parole) da dire a chi cammina per riconoscere il punto, es. «porta bianca a sinistra, quadro blu davanti».
Solo ciò che vedi davvero, niente supposizioni.
Rispondi SOLO con un oggetto JSON con le chiavi ambiente (stringa), fissi (lista di stringhe), temporanei (lista), scritte (lista), frase (stringa)."""


def descrivi(jpg_path, nota='', keep_alive='5m'):
    """Foto → descrizione strutturata (dict). Solleva un'eccezione se il modello non risponde o il JSON non va."""
    img = base64.b64encode(jpg_path.read_bytes()).decode()
    body = {'model': VLM, 'stream': False, 'think': False, 'format': 'json', 'keep_alive': keep_alive,
            'options': {'temperature': 0, 'num_predict': 600},
            'messages': [{'role': 'user', 'content': PROMPT.format(nota=nota or '—'), 'images': [img]}]}
    out = agente.ollama('/api/chat', body, timeout=300)
    d = json.loads(out['message']['content'])
    if not isinstance(d, dict) or not d.get('frase'):
        raise ValueError('descrizione incompleta')
    lista = lambda v: [str(x).strip() for x in v if str(x).strip()] if isinstance(v, list) else ([str(v)] if v else [])
    return {'ambiente': str(d.get('ambiente') or '').strip(), 'fissi': lista(d.get('fissi')),
            'temporanei': lista(d.get('temporanei')), 'scritte': lista(d.get('scritte')),
            'frase': str(d['frase']).strip(), 'modello': VLM,
            'quando': datetime.now(timezone.utc).isoformat(timespec='seconds')}


def vlm_installato():
    try:
        return any(m['name'].split(':')[0] == VLM.split(':')[0] for m in agente.ollama('/api/tags', timeout=3).get('models', []))
    except Exception:
        return False


class Descrittore:
    """Coda delle foto da descrivere. leggi(env) e scrivi(env, elenco) sono quelli del server (con il lock)."""

    def __init__(self, cartella, lock, leggi, scrivi, log=print):
        self.dir, self.lock, self.leggi, self.scrivi, self.log = cartella, lock, leggi, scrivi, log
        self.q, self.attesa = queue.Queue(), set()
        self.ultima_frase = 0.0         # aggiornato dal server a ogni richiesta all'assistente
        threading.Thread(target=self._giro, daemon=True).start()

    @staticmethod
    def scambia():
        """True se VLM e assistente vanno alternati in memoria (modelli diversi su una macchina piccola)."""
        return VLM != agente.MODEL and not MEMORIA_AMPIA

    def accoda(self, env, fid):
        if (env, fid) not in self.attesa:
            self.attesa.add((env, fid))
            self.q.put((env, fid))

    def accoda_mancanti(self):
        """All'avvio: tutte le foto di tutti gli ambienti ancora senza descrizione."""
        n = 0
        if self.dir.is_dir():
            for d in sorted(self.dir.iterdir()):
                if d.is_dir():
                    for f in self.leggi(d.name):
                        if not f.get('descrizione'):
                            self.accoda(d.name, f['id']); n += 1
        return n

    def _giro(self):
        while True:
            env, fid = self.q.get()
            while self.scambia() and time.time() - self.ultima_frase < RIPOSO:   # l'assistente sta lavorando: aspetto
                time.sleep(5)
            ultima = self.q.empty()
            try:
                self._una(env, fid, keep_alive=(0 if ultima else '2m') if self.scambia() else '30m')
            except Exception as e:
                self.log(f'CARTOLINA {env} {fid} non riuscita: {e}')
            finally:
                self.attesa.discard((env, fid))
            if self.q.empty() and self.scambia():
                try:
                    agente.prepara_modello()     # l'assistente torna in memoria prima della prossima frase
                except Exception:
                    pass

    def _una(self, env, fid, keep_alive):
        with self.lock:
            f = next((x for x in self.leggi(env) if x.get('id') == fid), None)
        jpg = self.dir / env / f'{fid}.jpg'
        if not f or f.get('descrizione') or not jpg.is_file():
            return
        t = time.time()
        d = descrivi(jpg, f.get('nota', ''), keep_alive)
        with self.lock:                          # rileggo: intanto la foto può essere stata spostata o eliminata
            elenco = self.leggi(env)
            for x in elenco:
                if x.get('id') == fid:
                    x['descrizione'] = d
                    self.scrivi(env, elenco)
                    break
        self.log(f'CARTOLINA {env} {fid} in {time.time() - t:.0f}s: {d["frase"]}')
