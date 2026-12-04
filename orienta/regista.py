"""Il regista: il modello decide sempre, il sistema gli dà strumenti e informazioni.

A ogni frase il modello riceve lo stato della persona (orienta/utente.py) e può chiamare più strumenti di fila
(leggo la mappa → guardo le foto → rispondo), fino a GIRI volte; poi scrive la risposta, che arriva al telefono
una frase alla volta mentre la scrive (così la voce parte subito).

Strumenti per leggere: cerca_luoghi, info_luogo, percorso, cerca_nelle_foto.
Strumenti per agire:   best_path, sono_qui, posizione_relativa, aggiorna_posizione, ferma_navigazione, segna_punto
                       (gli stessi di agente.py), ritrovami (dalle foto salvate), ricorda (memoria della conversazione).
Restano fissi solo «fermati» (deve essere immediato) e, se il modello non risponde, le regole di agente.py.

emetti(evento) riceve, nell'ordine in cui succedono:  {"azioni": [...]}  e  {"frase": "..."}.
"""
import calendar
import json
import math
import re
import time
import urllib.request

from . import agente, utente
from .agente import STOP_RE, STORIA, TOOLS as AZIONI, Turno, _args, _f, _S, pulisci
from .luoghi import expand, in_poly, nrm, toks

GIRI = 4                    # giri di strumenti al massimo per frase
FOTO = lambda env: []       # il server la sostituisce con la funzione che legge le foto di un ambiente

LETTURA = [
    _f('cerca_luoghi', "Cerca luoghi dell'edificio per nome o tipo («bagno», «scale», «uscita»), con la distanza dalla persona.",
       {'cosa': _S}, ['cosa']),
    _f('info_luogo', "Tutto su un luogo: com'è (dalle foto), cosa c'è vicino, quanto dista, cosa è stato segnalato lì.",
       {'luogo': _S}, ['luogo']),
    _f('percorso', "Calcola un percorso senza partire: tappe e metri. Per «quanto è lontano…», «come arrivo a…».",
       {'destinazione': _S, 'partenza': _S}, ['destinazione']),
    _f('cerca_nelle_foto', "Cerca nelle foto e nelle segnalazioni salvate: «dove c'è una macchinetta?», «ci sono ostacoli?».",
       {'testo': _S}, ['testo']),
    _f('ritrovami', "La persona non sa dove si trova e descrive cosa vede: confronta con le foto salvate e la rimette nel punto più probabile.",
       {'descrizione': _S}, ['descrizione']),
    _f('ricorda', "Ricorda per il resto della conversazione un'informazione sulla persona («evito le scale», «ho fretta»).",
       {'fatto': _S}, ['fatto']),
]
TOOLS = AZIONI + LETTURA
NOMI = {t['function']['name'] for t in TOOLS}


def _parole(*testi):
    return expand(set(w for t in testi for w in toks(t) if len(w) > 2))


def _quando(q):
    try:
        return utente.fa(calendar.timegm(time.strptime(str(q)[:19], '%Y-%m-%dT%H:%M:%S')))     # ora del telefono, in UTC
    except (ValueError, OverflowError):
        return ''


class Regista(Turno):
    """Un turno del regista: gli strumenti d'azione di Turno più quelli per leggere."""

    # ---------- utilità ----------
    def qui(self):
        st = self.st
        return st.get('nodo') if st.get('navigazione') else st.get('partenza')

    def metri(self, N):
        q = self.qui()
        r = self.m.route(q, N) if q and N else None
        return round(r['len']) if r else None

    def stanza_di(self, x, y):
        r = next((r for r in self.m.rooms if r.get('poly') and in_poly(x, y, r['poly'])), None)
        return r['name'] if r else None

    def dove_foto(self, f):
        return self.stanza_di(f.get('x', 0), f.get('y', 0)) or (self.m.name_of(f['nodo']) if f.get('nodo') in self.m.by_id else '')

    def foto(self):
        try:
            return FOTO(self.m.id) or []
        except Exception:
            return []

    def cartolina(self, f):
        d = f.get('descrizione') or {}
        out = {'luogo': self.dove_foto(f), 'nota': f.get('nota') or '', 'quando': _quando(f.get('quando'))}
        if d:
            out.update(com_e=d.get('frase', ''), ambiente=d.get('ambiente', ''), elementi=d.get('fissi', [])[:5],
                       cose_del_momento=d.get('temporanei', []), scritte=d.get('scritte', []))
        return {k: v for k, v in out.items() if v}

    def testo_foto(self, f):
        d = f.get('descrizione') or {}
        return ' '.join([f.get('nota') or '', d.get('frase', ''), d.get('ambiente', ''),
                         *d.get('fissi', []), *d.get('temporanei', []), *d.get('scritte', [])])

    # ---------- strumenti per leggere ----------
    def cerca_luoghi(self, cosa='', **_):
        m, Q = self.m, _parole(cosa)
        if not Q:
            return {'ok': False, 'errore': 'cosa cerco?'}
        trovati = {}
        for p in m.luoghi.list:
            hit = sum(w in Q for w in p.t)
            if hit:
                N = m.luoghi.node_of([p], cosa)
                trovati.setdefault(p.name, (hit / len(p.t), N, 'stanza' if p.kind == 'room' else p.obj.get('type') or 'punto'))
        for n in m.nodes:                                   # anche per tipo: «scale», «ascensore»
            if n.get('type') in Q and m.adj.get(n['id']):
                trovati.setdefault(m.name_of(n['id']) + ('' if not m.generic(n) else f" ({n['id']})"), (0.6, n['id'], n['type']))
        out = [{'nome': k, 'tipo': t, 'metri_da_te': self.metri(N)} for k, (s, N, t) in trovati.items()]
        out.sort(key=lambda o: (o['metri_da_te'] is None, o['metri_da_te'] or 0))
        if not out:
            return {'ok': True, 'trovati': [], 'nota': 'nessun luogo con quel nome: forse è nelle foto (cerca_nelle_foto)'}
        return {'ok': True, 'trovati': out[:6]}

    def info_luogo(self, luogo='', **_):
        m = self.m
        N = m.luoghi.node(luogo, self.said)
        if not N:
            return {'ok': False, 'errore': f"luogo «{luogo}» non trovato"}
        n = m.by_id[N]
        vicini = sorted({m.toward_name(N, e['to']) for e in m.adj.get(N, [])} - {m.name_of(N)})
        foto = [f for f in self.foto() if f.get('nodo') == N or math.hypot(f.get('x', 0) - n['x'], f.get('y', 0) - n['y']) * m.s < 4]
        out = {'ok': True, 'nome': m.name_of(N), 'tipo': n.get('type') or 'punto', 'dentro': self.stanza_di(n['x'], n['y']),
               'metri_da_te': self.metri(N), 'collegato_a': vicini[:6],
               'foto': [self.cartolina(f) for f in foto[-4:]] or 'nessuna foto qui: non sai com\'è fatto'}
        return {k: v for k, v in out.items() if v is not None}

    def percorso(self, destinazione='', partenza='', **_):
        m = self.m
        D = m.luoghi.node(destinazione, self.said)
        S = m.luoghi.node(partenza, self.said) or self.qui()
        if not D:
            return {'ok': False, 'errore': f"luogo «{destinazione}» non trovato"}
        if not S:
            return {'ok': False, 'errore': 'non so da dove parte la persona: chiediglielo'}
        r = m.route(S, D)
        if not r:
            return {'ok': False, 'errore': 'nel grafo non c\'è un percorso'}
        tappe = list(dict.fromkeys(m.name_of(x) for x in r['path'] if not m.generic(m.by_id[x])))
        avvisi = [self.cartolina(f) for f in self.foto()
                  if f.get('nodo') in r['path'] and (f.get('descrizione') or {}).get('temporanei')]
        out = {'ok': True, 'da': m.name_of(S), 'a': m.name_of(D), 'metri': round(r['len']), 'tappe': tappe,
               'nota': 'le tappe non dicono da che parte girare: non dire destra o sinistra (lo dirà la guida a voce)'}
        if avvisi:
            out['segnalazioni_lungo_il_percorso'] = avvisi[-3:]
        return out

    def cerca_nelle_foto(self, testo='', **_):
        Q, F = _parole(testo), self.foto()
        if not F:
            return {'ok': True, 'trovate': [], 'nota': 'non ci sono ancora foto in questo edificio'}
        punti = [(len(Q & _parole(self.testo_foto(f))), f) for f in F]
        hit = [f for s, f in sorted(punti, key=lambda x: -x[0]) if s]
        if not hit:
            return {'ok': True, 'trovate': [], 'ultime': [self.cartolina(f) for f in F[-3:]],
                    'nota': 'nessuna foto corrisponde: queste sono le ultime salvate'}
        return {'ok': True, 'trovate': [self.cartolina(f) for f in hit[:4]]}

    # ---------- strumenti per agire (oltre a quelli di Turno) ----------
    def ritrovami(self, descrizione='', **_):
        m, st = self.m, self.st
        Q = _parole(descrizione, self.said)
        F = [f for f in self.foto() if f.get('nodo') in m.by_id and m.adj.get(f['nodo'])]
        if not F:
            return {'ok': False, 'errore': 'non ci sono foto con cui confrontare: chiedi il nome di una stanza o di un cartello vicino'}
        P = m.luoghi.resolve(descrizione)
        nomi = {nrm(p.name) for p in P}

        def punti(f):
            d = f.get('descrizione') or {}
            s = len(Q & _parole(f.get('nota') or '', d.get('ambiente', ''), *d.get('temporanei', [])))
            s += 2 * len(Q & _parole(d.get('frase', ''), *d.get('fissi', []), *d.get('scritte', [])))   # quello che resta conta di più
            return s + (3 if nrm(self.dove_foto(f) or '') in nomi else 0)

        ordine = sorted(((punti(f), f) for f in F), key=lambda x: -x[0])
        s, f = ordine[0]
        if s < 2:
            return {'ok': False, 'errore': 'nessuna foto somiglia a quello che descrive: chiedi altri dettagli (cartelli, porte, colori)'}
        secondo = ordine[1][0] if len(ordine) > 1 else 0
        N, verso = f['nodo'], None
        if f.get('dir') is not None:
            from .grafo import norm
            e = min(m.adj[N], key=lambda e: abs(norm(e['hd'] - f['dir'])), default=None)
            verso = e['to'] if e else None
        if st.get('navigazione'):
            self.azioni.append({'tipo': 'riposiziona', 'nodo': N, 'verso': verso})
        else:
            self.azioni.append({'tipo': 'imposta_partenza', 'nodo': N, 'verso': verso})
        return {'ok': True, 'messa_in': self.dove_foto(f) or m.name_of(N),
                'girata_verso': m.toward_name(N, verso) if verso else None,
                'foto_simile': self.cartolina(f), 'sicurezza': 'alta' if s >= secondo + 3 else 'bassa: chiedi conferma'}

    def ricorda(self, fatto='', **_):
        fatto = str(fatto).strip()
        if not fatto or not self.u:
            return {'ok': False}
        self.u.memoria = [x for x in self.u.memoria if x != fatto][-7:] + [fatto]
        return {'ok': True}

    def best_path(self, **k):
        out = super().best_path(**k)
        if out.get('avviata'):
            out['nota'] = 'la guida a voce annuncia già il percorso: rispondi con al massimo tre parole o niente'
        return out

    def esegui(self, nome, args):
        f = getattr(self, nome, None) if nome in NOMI else None
        if not f:
            return {'ok': False, 'errore': 'strumento sconosciuto'}
        try:
            return f(**{k: v for k, v in args.items() if isinstance(k, str)})
        except Exception as e:
            return {'ok': False, 'errore': f'errore: {e}'}

    def sistema(self):
        m = self.m
        stanze = [p.name for p in m.luoghi.list if not (p.kind == 'node' and p.obj.get('type') == 'porta')]
        return f"""Sei Orienta, l'assistente vocale che accompagna a piedi una persona dentro un edificio ({m.title}). Hai il controllo dell'app: con gli strumenti leggi la mappa, le foto e le segnalazioni, calcoli percorsi, guidi la persona, correggi la sua posizione, apri la fotocamera.

Come lavori:
- Per distanze e percorsi usa sempre percorso (o best_path), per com'è fatto un posto info_luogo o cerca_nelle_foto: anche più strumenti di seguito. Numeri e descrizioni che non vengono da uno strumento o dallo Stato sono inventati: non dirli mai.
- Se la persona dice dove si trova: sono_qui (o posizione_relativa). Se vuole andare da qualche parte: best_path. Se vuole segnare qualcosa: segna_punto. Se si è persa: chiedile cosa vede e usa ritrovami.
- Se una richiesta non è chiara, fai una sola domanda breve.
- Se scopri qualcosa che conta per lei (ostacoli lungo il percorso, una preferenza), dillo o ricordalo con ricorda.
- Saluti, ringraziamenti, chiacchiere: rispondi e basta, senza strumenti.

Come parli:
- Le risposte sono lette ad alta voce mentre la persona cammina: una o due frasi brevi (al massimo 30 parole), niente elenchi, simboli o markdown, mai nomi di strumenti.
- Dì solo quello che serve: niente presentazioni e niente offerte di aiuto in fondo («se vuoi…», «basta dirmelo», «chiedi pure»).
- Italiano naturale e cordiale, forme neutre (né maschile né femminile).
- Le svolte le dà già la guida a voce al momento giusto: ripetile solo se te le chiede.

Luoghi: {', '.join(dict.fromkeys(stanze))}

Prima di ogni frase della persona ricevi lo «Stato della persona» aggiornato: vale più della conversazione precedente."""

    def frase(self):
        """Lo stato va con la frase, non nel prompt di sistema: così istruzioni, strumenti e conversazione restano
        uguali da una frase all'altra e Ollama non li rielabora (con lo stato nel sistema, ~2000 token ogni volta)."""
        return (self.u.testo() + '\n\n' if self.u else '') + f'La persona dice: «{self.said}»'


# ---------- la risposta, una frase alla volta ----------
# l'inizio tipico di un ragionamento ad alta voce (modelli che pensano sempre, anche con think=False)
RAGIONA = re.compile(r"\s*(?:<think>|ok(?:ay)?[,.]? (?:so|let|the|i|we|now)\b|alright|let me|let's|hmm|well,|so,? the user|the user|we need|i need|first,|wait\b)", re.I)


class Frasi:
    """Taglia il testo che arriva a pezzi in frasi intere, e le passa a emetti appena sono pronte.
    Se il modello comincia a ragionare ad alta voce, butta tutto fino a </think> (o tutto, se non chiude)."""

    FINE = re.compile(r'[.!?…](?=\s)')

    def __init__(self, emetti, log=print):
        self.buf, self.tutte, self.emetti, self.log = '', [], emetti, log
        self.inizio, self.deciso, self.pensa = '', False, False
        self.scartati = 0

    def aggiungi(self, pezzo):
        if not self.deciso:                       # i primi caratteri: risposta o ragionamento?
            self.inizio += pezzo
            if '</think>' in self.inizio:
                self.scartati += self.inizio.index('</think>')
                pezzo, self.deciso = self.inizio.split('</think>', 1)[1], True
            elif len(self.inizio.strip()) < 20:
                return
            elif RAGIONA.match(self.inizio):
                self.pensa, self.deciso = True, True
                return
            else:
                pezzo, self.deciso = self.inizio, True
        elif self.pensa:
            self.inizio += pezzo
            if '</think>' not in self.inizio:
                return
            self.scartati += self.inizio.index('</think>')
            pezzo, self.pensa = self.inizio.split('</think>', 1)[1], False
        self.buf += pezzo
        while True:
            x = self.FINE.search(self.buf, 12)
            if not x:
                return
            self._fuori(self.buf[:x.end()])
            self.buf = self.buf[x.end():]

    def fine(self):
        if not self.deciso and not RAGIONA.match(self.inizio):
            self.buf += self.inizio               # risposta corta («Ciao!»): non era ragionamento
        elif self.pensa:
            self.scartati += len(self.inizio)
            self.log(f'RAGIONAMENTO scartato, senza risposta: {self.inizio[:300]!r}')
        if self.scartati:
            self.log(f'RAGIONAMENTO scartato ({self.scartati} caratteri): il modello pensa ad alta voce, meglio una versione «instruct»')
            self.scartati = 0
        self.inizio, self.deciso, self.pensa = '', False, False
        self._fuori(self.buf)
        self.buf = ''

    def _fuori(self, s):
        s = pulisci(s)
        if s:
            s = s[:1].upper() + s[1:]
            self.tutte.append(s)
            self.emetti({'frase': s})


def _flusso(body, timeout=90):
    req = urllib.request.Request(agente.OLLAMA + '/api/chat', json.dumps(body).encode(), {'Content-Type': 'application/json'})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        for riga in r:
            if riga.strip():
                yield json.loads(riga)


def rispondi(mondo, stato, testo, sessione='', log=print, emetti=None):
    """Punto d'ingresso. Ritorna {risposta, parla, azioni, fonte}; durante, se c'è, emetti() riceve azioni e frasi."""
    emesso = []
    fuori = lambda e: (emesso.append(e), emetti and emetti(e))
    stato = stato or {}
    u = utente.utente(sessione)
    u.dal_telefono(mondo, stato)
    storia = agente._storie.setdefault(sessione, [])

    if stato.get('navigazione') and STOP_RE.search(nrm(testo)):           # «fermati»: subito, senza modello
        out = {'risposta': 'Ok, mi fermo.', 'parla': True, 'azioni': [{'tipo': 'ferma'}], 'fonte': 'regole'}
    else:
        try:
            out = _regista(mondo, stato, testo, u, storia, log, fuori)
        except Exception as e:
            if any('frase' in x for x in emesso):
                raise
            log(f'modello non disponibile ({e}): uso le regole')
            out = agente.comando_certo(mondo, stato, testo) or agente.rispondi_con_regole(mondo, stato, testo)
    if not emesso:                                                       # risposte fisse: le mando tutte insieme
        if out.get('azioni'):
            fuori({'azioni': out['azioni']})
        if out.get('parla', True):
            fuori({'frase': out['risposta']})
    storia += [{'role': 'user', 'content': testo}, {'role': 'assistant', 'content': out['risposta']}]
    del storia[:-STORIA]
    u.dalle_azioni(mondo, out.get('azioni'))
    return out


def _regista(m, stato, testo, u, storia, log, fuori):
    t = Regista(m, stato, testo, u)
    msgs = [{'role': 'system', 'content': t.sistema()}, *storia[-STORIA:], {'role': 'user', 'content': t.frase()}]
    frasi = Frasi(fuori, log)
    for giro in range(GIRI):
        body = {'model': agente.MODEL, 'messages': msgs, 'stream': True, 'think': False, 'keep_alive': '30m',
                'options': {'temperature': 0.3, 'top_p': 0.9, 'repeat_penalty': 1.1, 'num_predict': 200}}
        if giro < GIRI - 1:
            body['tools'] = TOOLS                                        # all'ultimo giro deve rispondere
        chiamate = []
        for pezzo in _flusso(body):
            msg = pezzo.get('message') or {}
            if msg.get('content'):
                frasi.aggiungi(msg['content'])
            chiamate += msg.get('tool_calls') or []
        if not chiamate:
            break
        frasi.fine()
        msgs.append({'role': 'assistant', 'content': '', 'tool_calls': chiamate})
        for c in chiamate:
            f = c.get('function', {})
            args, n0 = _args(f.get('arguments')), len(t.azioni)
            res = t.esegui(f.get('name'), args)
            log(f"strumento {f.get('name')} {json.dumps(args, ensure_ascii=False)} -> {json.dumps(res, ensure_ascii=False)[:600]}")
            if len(t.azioni) > n0:
                fuori({'azioni': t.azioni[n0:]})
            msgs.append({'role': 'tool', 'tool_name': f.get('name'), 'content': json.dumps(res, ensure_ascii=False)})
    frasi.fine()
    risposta = ' '.join(frasi.tutte)
    if not risposta:
        risposta = 'Fatto.' if t.azioni else 'Scusa, non ho capito: puoi ripetere?'
        if not t.azioni or t.parla:
            fuori({'frase': risposta})
    return {'risposta': risposta, 'parla': t.parla, 'azioni': t.azioni, 'fonte': 'modello'}
