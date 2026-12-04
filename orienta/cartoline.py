"""Cartoline: a ogni foto segnata un modello che vede le immagini aggiunge una descrizione strutturata.
Il modello è a parte (--vlm, anche piccolo: lavora in background e nessuno lo aspetta); se manca, si usa quello
dell'assistente quando vede le immagini.

    descrizione = {ambiente, fissi: [...], temporanei: [...], scritte: [...], frase, modello, quando}

- fissi: ciò che resta nel tempo e fa riconoscere il posto (porte, mobili, quadri…), con il lato nell'inquadratura
- temporanei: lo stato del momento (oggetti a terra, ostacoli…), che scade
- frase: breve, da dire a chi cammina

Le descrizioni le fa un filo in background, una foto alla volta. Senza un modello che vede
le foto si salvano lo stesso, senza descrizione: si possono descrivere poi, avviando con un modello che vede.
"""
import base64
import json
import queue
import threading
import time
from datetime import datetime, timezone

from . import agente

MODELLO = None          # il modello delle foto, scelto dal server

PROMPT = """Sei gli occhi di un sistema che guida a piedi una persona dentro un edificio. Descrivi in italiano questa foto, scattata dalla persona.
Nota della persona: «{nota}».
- ambiente: che tipo di spazio è (corridoio, cucina, ingresso…) e com'è (stretto, luminoso, colori di pareti e pavimento).
- fissi: elementi che restano nel tempo e servono a riconoscere il posto: porte (aperta/chiusa, colore, a destra/sinistra/davanti), finestre, mobili, quadri, elettrodomestici, interruttori. Dì sempre la posizione nell'inquadratura.
- temporanei: cose che possono cambiare: oggetti a terra, scatole, sedie spostate, ostacoli, persone, decorazioni stagionali. Lista vuota se non ce ne sono.
- scritte: testi leggibili (targhe, numeri, cartelli). Lista vuota se non ce ne sono.
- frase: una frase breve (massimo 15 parole) da dire a chi cammina per riconoscere il punto, es. «porta bianca a sinistra, quadro blu davanti».
Solo ciò che vedi davvero, niente supposizioni.
Rispondi SOLO con un oggetto JSON con le chiavi ambiente (stringa), fissi (lista di stringhe), temporanei (lista), scritte (lista), frase (stringa)."""


def descrivi(jpg_path, nota=''):
    """Foto → descrizione strutturata (dict). Solleva un'eccezione se il modello non risponde o il JSON non va."""
    img = base64.b64encode(jpg_path.read_bytes()).decode()
    body = {'model': MODELLO, 'stream': False, 'think': False, 'format': 'json', 'keep_alive': '30m',
            'options': {'temperature': 0, 'num_predict': 600},
            'messages': [{'role': 'user', 'content': PROMPT.format(nota=nota or '—'), 'images': [img]}]}
    out = agente.ollama('/api/chat', body, timeout=300)
    testo = out['message'].get('content') or ''
    try:
        d = json.loads(testo)
    except ValueError:
        raise ValueError(f'il modello non ha risposto in JSON ({out.get("done_reason")}): {testo[:200]!r}')
    if not isinstance(d, dict) or not d.get('frase'):
        raise ValueError('descrizione incompleta')
    lista = lambda v: [str(x).strip() for x in v if str(x).strip()] if isinstance(v, list) else ([str(v)] if v else [])
    return {'ambiente': str(d.get('ambiente') or '').strip(), 'fissi': lista(d.get('fissi')),
            'temporanei': lista(d.get('temporanei')), 'scritte': lista(d.get('scritte')),
            'frase': str(d['frase']).strip(), 'modello': MODELLO,
            'quando': datetime.now(timezone.utc).isoformat(timespec='seconds')}


def modello_vede(modello):
    """True se il modello accetta immagini (capacità «vision» secondo Ollama)."""
    try:
        return 'vision' in agente.ollama('/api/show', {'model': modello}, timeout=10).get('capabilities', [])
    except Exception:
        return False


class Descrittore:
    """Coda delle foto da descrivere. leggi(env) e scrivi(env, elenco) sono quelli del server (con il lock)."""

    def __init__(self, cartella, lock, leggi, scrivi, log=print):
        self.dir, self.lock, self.leggi, self.scrivi, self.log = cartella, lock, leggi, scrivi, log
        self.q, self.attesa = queue.Queue(), set()
        threading.Thread(target=self._giro, daemon=True).start()

    def accoda(self, env, fid):
        if (env, fid) not in self.attesa:
            self.attesa.add((env, fid))
            self.q.put((env, fid))
            self.log(f'CARTOLINA {env} {fid} in coda (con {MODELLO})')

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
            try:
                self._una(env, fid)
            except Exception as e:
                self.log(f'CARTOLINA {env} {fid} non riuscita: {e}')
            finally:
                self.attesa.discard((env, fid))

    def _una(self, env, fid):
        with self.lock:
            f = next((x for x in self.leggi(env) if x.get('id') == fid), None)
        jpg = self.dir / env / f'{fid}.jpg'
        if not f or f.get('descrizione') or not jpg.is_file():
            return
        t = time.time()
        self.log(f'CARTOLINA {env} {fid} la descrivo con {MODELLO}…')
        d = descrivi(jpg, f.get('nota', ''))
        with self.lock:                          # rileggo: intanto la foto può essere stata spostata o eliminata
            elenco = self.leggi(env)
            for x in elenco:
                if x.get('id') == fid:
                    x['descrizione'] = d
                    self.scrivi(env, elenco)
                    break
        self.log(f'CARTOLINA {env} {fid} in {time.time() - t:.0f}s: {d["frase"]}')
