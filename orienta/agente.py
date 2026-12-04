"""L'assistente di Orienta: chat libera con Ollama più strumenti (tool calling).

Il telefono manda la frase e una fotografia dello stato (dove pensa che tu sia, destinazione, …).
Qui il modello decide se rispondere e basta o usare uno strumento; gli strumenti non toccano il
telefono direttamente ma producono AZIONI, che il telefono esegue (sul filtro a particelle, sulla
mappa, sui pulsanti). Se Ollama non risponde, si usano le regole fisse di luoghi.py.

Risposta per il telefono:
    {"risposta": testo da mostrare e dire, "parla": bool, "azioni": [...], "fonte": "modello" | "regole"}

Azioni possibili:
    imposta_percorso   {partenza?, destinazione, verso?, avvia}   prima della partenza
    cambia_destinazione {nodo}                                     durante la navigazione
    riposiziona        {nodo, verso?}                              "sono qui": posizione esatta
    riposiziona_ipotesi {ipotesi: [{a, b, d0, d1, w}], direzione?}  "ho l'ufficio alle spalle": tratti di grafo
    imposta_partenza   {nodo, verso?}                              "sono qui" prima di partire
    osservazioni       {eventi: [{tipo, luoghi, lato, neg}], affidabilita}   indizi morbidi
    ferma              {}
    foto               {nota, nodo?}                               "segna questo punto": apre la fotocamera; con un luogo
                                                                   detto ("ostacolo in ufficio") la foto va lì
"""
import json
import re
import urllib.request

from . import relativa
from .luoghi import FACE_RE, describe, expand, nrm, parse_route, parse_rules, side_of, toks

OLLAMA = 'http://127.0.0.1:11434'
MODEL = 'qwen3:8b'        # scelto confrontando 2B, 8B e 9.7B: italiano buono e ~1.7 s per frase su M1 Pro
STORIA = 10             # messaggi ricordati per sessione

def _f(nome, descr, props=None, req=()):
    return {'type': 'function', 'function': {'name': nome, 'description': descr,
            'parameters': {'type': 'object', 'required': list(req), 'properties': props or {}}}}


_S = {'type': 'string'}
# descrizioni brevi: il modello le rilegge a ogni frase, ogni parola costa tempo
TOOLS = [
    _f('best_path', "Porta la persona in un luogo (avvia o cambia la meta). Solo se chiede di andare/essere portata da qualche parte.",
       {'destinazione': _S, 'partenza': _S, 'girato_verso': _S}, ['destinazione']),
    _f('sono_qui', "La persona dice in quale luogo si trova ora (anche una porta). Es: «sono in cucina», «sono alla porta del bagno».",
       {'luogo': _S, 'girato_verso': _S}, ['luogo']),
    _f('posizione_relativa', "Dove si trova rispetto a un luogo: «ho l'ufficio alle spalle», «ho appena passato il bagno a sinistra», "
       "«ho la cucina davanti», «la camera è alla mia destra».",
       {'riferimento': _S, 'relazione': {'type': 'string', 'enum': list(relativa.RELAZIONI)},
        'lato': {'type': 'string', 'enum': ['sinistra', 'destra', '']}, 'zona': _S}, ['riferimento', 'relazione']),
    _f('aggiorna_posizione', "Indizi senza un luogo preciso: «passo una porta a destra», «esco da una stanza».",
       {'eventi': {'type': 'array', 'items': {'type': 'object', 'required': ['tipo'], 'properties': {
           'tipo': {'type': 'string', 'enum': ['sono_in', 'vicino_a', 'esco_da', 'entro_in', 'porta']},
           'luogo': _S, 'lato': {'type': 'string', 'enum': ['destra', 'sinistra', '']}, 'negato': {'type': 'boolean'}}}}},
       ['eventi']),
    _f('ferma_navigazione', 'Ferma la navigazione.'),
    _f('segna_punto', "La persona vuole segnare o ricordare qualcosa qui (si apre la fotocamera). Es: «segna questo gradino», «ricordati di questo quadro».",
       {'nota': _S}),
]

_storie = {}            # sessione → messaggi recenti


def ollama(path, body=None, timeout=60):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(OLLAMA + path, data, {'Content-Type': 'application/json'})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.load(r)


def stato_modello():
    try:
        names = [m['name'] for m in ollama('/api/tags', timeout=3).get('models', [])]
        ok = MODEL in names
        return {'ok': ok, 'model': MODEL, 'error': None if ok else f'modello {MODEL} non scaricato: ollama pull {MODEL}'}
    except Exception:
        return {'ok': False, 'model': MODEL, 'error': 'Ollama non risponde: aprilo sul Mac'}


def prepara_modello():
    """Carica il modello in memoria, così la prima frase è veloce."""
    ollama('/api/chat', {'model': MODEL, 'messages': [{'role': 'user', 'content': 'ok'}], 'stream': False,
                         'think': False, 'keep_alive': '30m', 'options': {'num_predict': 1}}, timeout=120)


class Turno:
    """Una frase dell'utente: esegue gli strumenti e raccoglie le azioni per il telefono."""

    def __init__(self, mondo, stato, testo):
        self.m, self.st, self.said = mondo, dict(stato or {}), testo
        self.azioni, self.parla = [], True

    # ---------- strumenti ----------
    def best_path(self, destinazione='', partenza='', girato_verso='', **_):
        m, st = self.m, self.st
        D = m.luoghi.node(destinazione, self.said)
        if not D:
            return {'ok': False, 'errore': f"luogo «{destinazione}» non trovato: chiedi all'utente di ripeterlo"}
        if st.get('navigazione'):
            self.azioni.append({'tipo': 'cambia_destinazione', 'nodo': D})
            r = m.route(st['nodo'], D) if st.get('nodo') else None
            st['destinazione'] = D
            return {'ok': True, 'avviata': True,
                    'messaggio': f'Nuova destinazione {m.name_of(D)}' + (f", circa {round(r['len'])} metri" if r else '') + '.'}
        S = m.luoghi.node(partenza, self.said) or st.get('partenza')
        if not S:
            return {'ok': False, 'errore': "manca la partenza: chiedi all'utente da dove parte"}
        F = m.luoghi.node(girato_verso, self.said)
        avvia = bool(st.get('sensori_pronti'))
        self.azioni.append({'tipo': 'imposta_percorso', 'partenza': S, 'destinazione': D, 'verso': F, 'avvia': avvia})
        r = m.route(S, D)
        testo = f'Da {m.name_of(S)} a {m.name_of(D)}' + (f", circa {round(r['len'])} metri" if r else ', ma non trovo un percorso nel grafo')
        if avvia:
            self.parla = False      # all'avvio il telefono annuncia già il percorso
            st.update(navigazione=True, destinazione=D, nodo=S)
            return {'ok': True, 'avviata': True, 'percorso': testo}
        return {'ok': True, 'avviata': False, 'percorso': testo,
                'nota': "il telefono deve dare il permesso ai sensori: di' all'utente di toccare il pulsante Avvia"}

    def sono_qui(self, luogo='', girato_verso='', **_):
        m, st = self.m, self.st
        N = m.luoghi.node(luogo, self.said)
        if not N:
            return {'ok': False, 'errore': f"luogo «{luogo}» non trovato: chiedi all'utente di ripeterlo"}
        F = m.luoghi.node(girato_verso, self.said)
        e = m.edge_toward(N, F)
        if not st.get('navigazione'):
            self.azioni.append({'tipo': 'imposta_partenza', 'nodo': N, 'verso': F})
            st['partenza'] = N
            return {'ok': True, 'navigazione': False, 'partenza_impostata': m.name_of(N)}
        self.azioni.append({'tipo': 'riposiziona', 'nodo': N, 'verso': F})
        st.update(nodo=N, stanza=m.name_of(N), sicurezza=1.0)
        out = {'ok': True, 'posizione': m.name_of(N), 'direzione_impostata': bool(e)}
        if e:
            out['girato_verso'] = m.toward_name(N, e['to'])
        return out

    def posizione_relativa(self, riferimento='', relazione='', lato='', zona='', **_):
        m, st = self.m, self.st
        T = expand(toks(self.said))
        if not any(w in T for w in toks(riferimento)):            # il luogo deve essere stato detto davvero
            return {'ok': False, 'errore': f"«{riferimento}» non è nella frase: chiedi all'utente di ripetere"}
        lato = side_of(self.said)                                   # vale il lato detto, non quello del modello
        zona = zona if zona and any(w in T for w in toks(zona)) else ''
        ref, segs = relativa.ipotesi(m, riferimento, relazione, lato, zona)
        if not segs:
            return {'ok': False, 'errore': f'non trovo dove potresti essere rispetto a «{riferimento}»'}
        zona_nome = relativa.nome_zona(m, zona) if zona else ''
        if not st.get('navigazione'):
            best = max(segs, key=lambda s: s['w'])
            self.azioni.append({'tipo': 'imposta_partenza', 'nodo': best['a'], 'verso': best['b']})
            return {'ok': True, 'navigazione': False, 'partenza_impostata': m.name_of(best['a'])}
        self.azioni.append({'tipo': 'riposiziona_ipotesi', 'direzione': relativa.direzione_comune(segs),
                            'ipotesi': [{k: s[k] for k in ('a', 'b', 'd0', 'd1', 'w')} for s in segs]})
        st.update(stanza=zona_nome or st.get('stanza'), sicurezza=0.5)
        return {'ok': True, 'capito': relativa.frase(ref, relazione, lato, zona_nome)}

    def aggiorna_posizione(self, eventi=(), **_):
        if not self.st.get('navigazione'):
            return {'ok': False, 'errore': 'la navigazione non è in corso'}
        # se il modello ha scritto eventi non validi (es. tipo "passo"), uso le regole sulla frase detta
        evs = self._eventi_validi(eventi) or parse_rules(self.said, self.m.luoghi)
        if not evs:
            return {'ok': False, 'errore': 'non ho ricavato niente di utile sulla posizione'}
        self.azioni.append(self._azione_osservazioni(evs, 0.78))
        return {'ok': True, 'capito': [describe(e) for e in evs]}

    def stato(self, **_):
        m, st = self.m, self.st
        if not st.get('navigazione'):
            return {'navigazione': False,
                    'partenza': m.name_of(st['partenza']) if st.get('partenza') else None,
                    'destinazione': m.name_of(st['destinazione']) if st.get('destinazione') else None}
        out = {'navigazione': True, 'stanza': st.get('stanza') or 'corridoio o passaggio',
               'sicurezza': f"{round(100 * (st.get('sicurezza') or 0))}%", 'passi': st.get('passi', 0)}
        if st.get('destinazione'):
            out['destinazione'] = m.name_of(st['destinazione'])
        for k in ('metri_rimanenti', 'prossima_svolta'):
            if st.get(k) is not None:
                out[k] = st[k]
        return out

    def ferma_navigazione(self, **_):
        if not self.st.get('navigazione'):
            return {'ok': False, 'errore': 'nessuna navigazione in corso'}
        self.azioni.append({'tipo': 'ferma'})
        self.st['navigazione'] = False
        return {'ok': True}

    def segna_punto(self, nota='', **_):
        self.azioni.append(azione_foto(self.m, self.said))
        return {'ok': True, 'risposta': risposta_foto(self.azioni[-1]['nodo'], self.m)}

    def esegui(self, nome, args):
        f = getattr(self, nome, None) if nome in {t['function']['name'] for t in TOOLS} else None
        if not f:
            return {'ok': False, 'errore': 'strumento sconosciuto'}
        try:
            return f(**{k: v for k, v in args.items() if isinstance(k, str)})
        except Exception as e:
            return {'ok': False, 'errore': f'errore: {e}'}

    # ---------- utilità ----------
    def _eventi_validi(self, eventi):
        """Il luogo vale solo se le sue parole sono nella frase; lato e negazione solo se detti."""
        T, t = expand(toks(self.said)), nrm(self.said)
        out = []
        for e in eventi or []:
            if not isinstance(e, dict) or not e.get('tipo'):
                continue
            P = [p for p in self.m.luoghi.resolve(e['luogo']) if any(w in T for w in p.t)] if e.get('luogo') else []
            ev = {'tipo': e['tipo'], 'places': P, 'lato': side_of(t),
                  'neg': bool(e.get('negato')) and bool(re.search(r'\bnon\b', t))}
            if ev['tipo'] in ('porta', 'esco_da', 'entro_in') or P:
                out.append(ev)
        return out

    @staticmethod
    def _azione_osservazioni(evs, rel):
        return {'tipo': 'osservazioni', 'affidabilita': rel, 'eventi': [
            {'tipo': e['tipo'], 'luoghi': [p.ref() for p in e['places']], 'lato': e.get('lato', ''),
             'neg': bool(e.get('neg')), 'descrizione': describe(e)} for e in evs]}

    def sistema(self):
        """Istruzioni fisse (uguali a ogni frase: Ollama può riusare il calcolo già fatto)."""
        m = self.m
        stanze = [p.name for p in m.luoghi.list if not (p.kind == 'node' and p.obj.get('type') == 'porta')]
        return f"""Sei Orienta, un'assistente vocale cordiale che accompagna a piedi una persona in un edificio ({m.title}). Parli italiano, in modo naturale, come un'amica che conosce bene il posto.
Le risposte vengono lette ad alta voce mentre la persona cammina: brevi (una o due frasi, al massimo 30 parole), niente elenchi né markdown.
Rispondi a quello che la persona ha appena detto. Se saluta, saluta; se ringrazia, rispondi con naturalezza; se chiede «perché», spiega usando il percorso.
NON ripetere posizione o indicazioni se la persona non le chiede: la guida a voce le dà già da sola al momento giusto. Non ripetere frasi che hai già detto.
Parla alla persona («sei in …», «gira a …»). Usa forme neutre, senza maschile o femminile («ci sei quasi», non «sei arrivato/a»).
Per posizione, distanze, svolte e percorso usa solo la «Situazione adesso»; se un dato manca, dì che non lo sai. Non inventare mai luoghi, distanze o lati.
Non scrivere mai nomi di strumenti, parametri o la Situazione tra parentesi.
Non sai com'è fatto un luogo (mobili, colori, oggetti) perché non lo vedi: se te lo chiedono, dì che non hai ancora una descrizione.
Se la persona dice dove si trova usa sono_qui. Per saluti, domande e chiacchiere non usare strumenti.
Luoghi: {', '.join(dict.fromkeys(stanze))}"""

    def stato_testo(self):
        """Lo stato del momento, rifatto a ogni frase con i dati appena arrivati dal telefono: va in un messaggio a
        parte, subito prima della frase. Sempre completo: senza i dati del percorso
        il modello piccolo le svolte se le inventa."""
        m, st = self.m, self.st
        AGG = 'Situazione adesso (aggiornata ora: vale più di quanto detto prima nella conversazione): '
        if not st.get('navigazione'):
            parti = ['navigazione non in corso']
            if st.get('partenza'):
                parti.append(f"la persona è in: {m.name_of(st['partenza'])}")
            if st.get('destinazione'):
                parti.append(f"destinazione scelta: {m.name_of(st['destinazione'])}")
            return AGG + '; '.join(parti) + '.'
        parti = ['navigazione in corso']
        if st.get('destinazione'):
            parti.append(f"meta: {m.name_of(st['destinazione'])}")
        dove = st.get('stanza') or 'corridoio o passaggio'
        vicino = f", vicino a {m.name_of(st['nodo'])}" if st.get('nodo') and st['nodo'] in m.by_id else ''
        parti.append(f"posizione stimata: {dove}{vicino} (sicurezza {round(100 * (st.get('sicurezza') or 0))}%)")
        if st.get('percorso'):
            parti.append('percorso da qui: ' + ' → '.join(st['percorso']))
        if st.get('metri_rimanenti') is not None:
            parti.append(f"mancano circa {st['metri_rimanenti']} metri")
        if st.get('prossima_svolta'):
            parti.append(f"prossima svolta: {st['prossima_svolta']}")
        return AGG + '; '.join(parti) + '. Le indicazioni le dà già la guida a voce: ripetile solo se te le chiede.'


PERCORSO_RE = re.compile(r'\b(dove|quant\w*|manca\w*|perch\w*|gir\w*|svolt\w*|strada|percorso|destra|sinistra|dritto|arriv\w*|meta|'
                         r'lontan\w*|vicin\w*|metri|passi|prossim\w*|adesso|ora|poi|dopo|qui|qua|indicazion\w*|sbagliat\w*|perso|persa)\b')
TRACCE = re.compile(r'\[?\s*(?:Stato|Situazione adesso)\b[^\]]*\]?|\b(?:girato_verso|best_path|sono_qui|posizione_relativa|aggiorna_posizione|segna_punto|ferma_navigazione)\b[^.]*\.?', re.I)


def pulisci(testo):
    """Toglie quello che il modello piccolo a volte copia dal contesto («[Stato: …]», «girato_verso corridoio»)."""
    t = re.sub(r'\s+', ' ', TRACCE.sub('', testo or '')).strip(' ;')
    return t


def _args(a):
    if isinstance(a, str):
        try:
            return json.loads(a)
        except ValueError:
            return {}
    return a if isinstance(a, dict) else {}


def conferma(nome, res, args):
    """Frase di conferma dopo uno strumento, scritta qui (corretta e breve) invece di richiamare il modello."""
    if not res.get('ok'):
        e = res.get('errore', '')
        if 'partenza' in e:
            return 'Da dove parti?'
        if 'non trovato' in e or 'non è nella frase' in e:
            return 'Non ho capito il luogo, puoi ripeterlo?'
        if 'non è in corso' in e or 'nessuna navigazione' in e:
            return 'Non stiamo navigando: dimmi dove vuoi andare.'
        return 'Non ho capito dove sei, puoi ripetere?'
    if nome == 'best_path':
        if res.get('messaggio'):
            return res['messaggio']
        return f"{res['percorso']}." + ('' if res.get('avviata') else ' Tocca Avvia per partire.')
    if nome == 'sono_qui':
        if res.get('partenza_impostata'):
            return f"Ok, parti da {res['partenza_impostata']}."
        prep = 'alla' if res['posizione'].lower().startswith('porta') else 'in'
        return f"Ok, ti metto {prep} {res['posizione']}" + (f", girato verso {res['girato_verso']}" if res.get('girato_verso') else '') + '.'
    if nome == 'posizione_relativa':
        return res.get('capito') or f"Ok, parti da {res.get('partenza_impostata')}."
    if nome == 'aggiorna_posizione':
        return 'Ok: ' + ', '.join(res.get('capito', [])) + '.'
    if nome == 'ferma_navigazione':
        return 'Ok, mi fermo.'
    if nome == 'segna_punto':
        return res['risposta']
    return 'Fatto.'


def rispondi_con_modello(mondo, stato, testo, sessione='', log=print):
    turno = Turno(mondo, stato, testo)
    storia = _storie.setdefault(sessione, [])
    storia.append({'role': 'user', 'content': testo})
    # la storia contiene le frasi così come dette; lo stato va solo sull'ultima (il resto resta identico)
    # istruzioni e storia restano identiche da una frase all'altra (Ollama riusa il calcolo); la situazione va subito prima della frase
    msgs = [{'role': 'system', 'content': turno.sistema()}, *storia[-STORIA:-1],
            {'role': 'system', 'content': turno.stato_testo()}, {'role': 'user', 'content': testo}]
    out = ollama('/api/chat', {'model': MODEL, 'messages': msgs, 'tools': TOOLS, 'stream': False, 'think': False,
                               'keep_alive': '30m', 'options': {'temperature': 0.2, 'top_p': 0.9, 'repeat_penalty': 1.15,
                                                                'num_predict': 150}}, timeout=45)
    msg = out.get('message', {})
    frasi = []
    for c in msg.get('tool_calls') or []:
        f = c.get('function', {})
        args = _args(f.get('arguments'))
        res = turno.esegui(f.get('name'), args)
        log(f"strumento {f.get('name')} {json.dumps(args, ensure_ascii=False)} -> {json.dumps(res, ensure_ascii=False)}")
        frasi.append(conferma(f.get('name'), res, args))
    risposta = ' '.join(frasi) if frasi else pulisci(msg.get('content')) or 'Scusa, non ho capito: puoi ripetere?'
    risposta = risposta[:1].upper() + risposta[1:]
    storia.append({'role': 'assistant', 'content': risposta})
    del storia[:-STORIA]
    return {'risposta': risposta, 'parla': turno.parla, 'azioni': turno.azioni, 'fonte': 'modello'}


def rispondi_con_regole(mondo, stato, testo):
    """Senza modello: frasi tipiche (percorso prima di partire, posizione durante la navigazione)."""
    m, L, st = mondo, mondo.luoghi, stato or {}
    t = Turno(mondo, st, testo)
    if not st.get('navigazione'):
        R = parse_route(testo, L)
        S, D, F = (L.node(R[k], R[k]) for k in ('start', 'dest', 'face'))
        if not D:
            return {'risposta': 'Non ho capito dove vuoi andare. Prova: «dall\'ingresso girato verso il soggiorno al bagno».',
                    'parla': True, 'azioni': [], 'fonte': 'regole'}
        S = S or st.get('partenza')
        t.azioni.append({'tipo': 'imposta_percorso', 'partenza': S, 'destinazione': D, 'verso': F, 'avvia': False})
        return {'risposta': f'Ho impostato: da {m.name_of(S) if S else "la partenza scelta"} a {m.name_of(D)}. Tocca Avvia per partire.',
                'parla': True, 'azioni': t.azioni, 'fonte': 'regole'}
    n = nrm(testo)
    if re.search(r'\b(dove sono|mi sono perso|non so dove)\b', n):
        r = st.get('stanza')
        return {'risposta': f'Credo che tu sia in {r}.' if r else 'Non ne sono sicuro.', 'parla': True, 'azioni': [], 'fonte': 'regole'}
    evs = parse_rules(testo, L)
    if not evs:
        return {'risposta': 'Non ho capito, puoi ripetere?', 'parla': True, 'azioni': [], 'fonte': 'regole'}
    hard = next((e for e in evs if e['tipo'] in ('sono_in', 'vicino_a', 'entro_in') and not e['neg'] and e['places']), None)
    if hard:
        N = L.node_of(hard['places'], FACE_RE.split(nrm(testo))[0])   # «girato verso la porta»: la porta è la direzione
        parti = FACE_RE.split(nrm(testo), maxsplit=1)      # "… girato verso il soggiorno"
        F = L.node(parti[1], parti[1]) if len(parti) > 1 else None
        if N:
            t.azioni.append({'tipo': 'riposiziona', 'nodo': N, 'verso': F})
            e = m.edge_toward(N, F)
            prep = 'alla' if (m.by_id[N].get('type') == 'porta') else 'in'
            return {'risposta': f'Ok, ti metto {prep} {m.name_of(N)}' + (f', girato verso {m.toward_name(N, e["to"])}' if e else '') + '.',
                    'parla': True, 'azioni': t.azioni, 'fonte': 'regole'}
    t.azioni.append(Turno._azione_osservazioni(evs, 0.85))
    return {'risposta': 'Capito: ' + ', '.join(describe(e) for e in evs) + '.', 'parla': True, 'azioni': t.azioni, 'fonte': 'regole'}


def posizione_certa(mondo, stato, testo):
    """Durante la navigazione, "sono in X" / "sono alla porta di X" con un luogo riconosciuto:
    riposiziono sempre, subito, senza chiedere al modello (che a volte non usa lo strumento)."""
    if not (stato or {}).get('navigazione'):
        return None
    evs = parse_rules(testo, mondo.luoghi)
    if any(e['tipo'] in ('sono_in', 'vicino_a', 'entro_in') and not e['neg'] and e['places'] for e in evs):
        out = rispondi_con_regole(mondo, stato, testo)
        if out['azioni'] and out['azioni'][0]['tipo'] == 'riposiziona':
            return out
    return None


STOP_RE = re.compile(r'^\s*(?:(?:ok|va bene|dai|allora)\s+)?(?:ferma(?:ti)?|fermiamoci|stop|basta|annulla|interrompi|smetti)\b')


def relativa_certa(mondo, stato, testo):
    """«ho lasciato l'ufficio alle spalle», «la camera l'ho appena passata a sinistra»: riconosciute dalle regole."""
    r = relativa.parse_relativa(testo, mondo.luoghi)
    if not r:
        return None
    t = Turno(mondo, stato, testo)
    res = t.posizione_relativa(r['rif'], r['relazione'], r['lato'], r['zona'])
    if not res.get('ok'):
        return None
    msg = res.get('capito') or f"Ok, parti da {res.get('partenza_impostata')}."
    return {'risposta': msg, 'parla': True, 'azioni': t.azioni, 'fonte': 'regole'}


INTENTO = re.compile(r'\b(portami|porta mi|accompagnami|guidami|vorrei andare|voglio andare|devo andare|andiamo|vado|vorrei arrivare)\b')


def da_fermo_certo(mondo, stato, testo):
    """Prima di partire: «sono in X» imposta la partenza; «(sono in X,) portami in Y» imposta e avvia il percorso."""
    st, L, m = stato or {}, mondo.luoghi, mondo
    if st.get('navigazione'):
        return None
    t = nrm(testo).replace('porta mi', 'portami')
    if INTENTO.search(t):
        R = parse_route(t, L)
        D = L.node(R['dest'], R['dest'])
        if not D:
            return None                     # destinazione non chiara: decide il modello
        S = L.node(R['start'], R['start']) or st.get('partenza')
        F = L.node(R['face'], R['face']) if R['face'] else None
        if not S:
            return None
        avvia = bool(st.get('sensori_pronti'))
        r = m.route(S, D)
        msg = f'Da {m.name_of(S)} a {m.name_of(D)}' + (f", circa {round(r['len'])} metri." if r else '.')
        return {'risposta': msg + ('' if avvia else ' Tocca Avvia per partire.'), 'parla': not avvia, 'fonte': 'regole',
                'azioni': [{'tipo': 'imposta_percorso', 'partenza': S, 'destinazione': D, 'verso': F, 'avvia': avvia}]}
    hard = next((e for e in parse_rules(testo, L) if e['tipo'] in ('sono_in', 'vicino_a') and not e['neg'] and e['places']), None)
    if hard:
        N = L.node_of(hard['places'], FACE_RE.split(nrm(testo))[0])   # «girato verso la porta»: la porta è la direzione
        parti = FACE_RE.split(nrm(testo), maxsplit=1)
        F = L.node(parti[1], parti[1]) if len(parti) > 1 else None
        if N:
            return {'risposta': f'Ok, parti da {m.name_of(N)}.', 'parla': True, 'fonte': 'regole',
                    'azioni': [{'tipo': 'imposta_partenza', 'nodo': N, 'verso': F}]}
    return None


COMANDO_FOTO = (r'segna(?:la|lo|mi|re|lare)?|segnalo|memorizza(?:lo|la|re)?|ricorda(?:ti|melo|lo|re)?|annota(?:lo|re)?|salva(?:lo|la|re)?'
                r'|fotografa(?:lo|la|re)?|fai una foto|scatta una foto|fare una foto|prendi nota')
OSTACOLI = r'ostacol\w*|gradin\w*|scalin\w*|buc\w*|pericol\w*|inciampo|sporgen\w*'
SEGNA_RE = re.compile(rf'\b(?:{COMANDO_FOTO})\b|\bho trovato\b|\b(?:{OSTACOLI})\b')
FOTO_RISPOSTA = 'Ok, inquadra e tocca il pulsante, oppure di\' «scatta».'


def nota_da(testo):
    """La frase detta, senza il comando: «segna che qui c'è un gradino» → «qui c'è un gradino»; «memorizza questo punto» → ''."""
    t = re.sub(r"^\s*(?:(?:ok|ehi|allora|dai|ciao)\s+)?(?:orienta\s+)?", '', testo.strip(), flags=re.I)
    t = re.sub(r'^(?:(?:voglio|vorrei|devo|puoi|potresti)\s+)?(?:' + COMANDO_FOTO + r')\b\s*(?:(?:che|di)\b\s*)?', '', t, flags=re.I).strip(' ,.:;')
    if re.fullmatch(r"(?:(?:questo|questa|il|un)\s+)?(?:punto|posto|luogo|cosa)?\s*(?:qui|qua)?", t, flags=re.I):
        return ''
    return t[:1].upper() + t[1:]


def azione_foto(mondo, testo):
    """Il luogo detto nella frase, se c'è, decide dove va la foto; altrimenti il telefono usa la posizione attuale."""
    P = mondo.luoghi.resolve(testo)
    N = mondo.luoghi.node_of(P, testo) if P else None
    return {'tipo': 'foto', 'nota': nota_da(testo), 'nodo': N}


def risposta_foto(nodo, mondo):
    if not nodo or not mondo:
        return FOTO_RISPOSTA
    nome = mondo.name_of(nodo)
    prep = 'alla' if (mondo.by_id[nodo].get('type') == 'porta') else 'in'
    return f'Ok, la metto {prep} {nome}. ' + FOTO_RISPOSTA[4:]


DOVE_RE = re.compile(r'\b(dove (?:sono|mi trovo|siamo|ci troviamo)|in che (?:stanza|posto|punto) (?:sono|siamo|mi trovo)|'
                     r'che (?:stanza|posto) [eè]|mi sono pers[oa]|non so dove)\b')


def dove_sono(mondo, stato):
    """La posizione come la sa il telefono adesso, detta senza passare dal modello (che a volte la inventa)."""
    st, m = stato or {}, mondo
    if not st.get('navigazione'):
        return f"Mi hai detto che sei in {m.name_of(st['partenza'])}." if st.get('partenza') else 'Non lo so ancora: dimmi dove sei.'
    dove = st.get('stanza')
    vicino = m.name_of(st['nodo']) if st.get('nodo') in m.by_id and not m.generic(m.by_id[st['nodo']]) else None
    sic = st.get('sicurezza') or 0
    if not dove and not vicino:
        return 'Non ne sono sicura: dimmi dove sei, o cosa vedi.'
    t = f"Sei in {dove}" if dove else 'Sei in un passaggio'
    if vicino and (not dove or nrm(vicino) not in nrm(dove)):
        t += f', vicino a {vicino}'
    return t + ('.' if sic >= 0.6 else ', ma non ne sono sicura: se è sbagliato dimmi dove sei.')


def comando_certo(mondo, stato, testo):
    """Comandi che vanno eseguiti sempre, senza lasciarli al modello: fermarsi, foto, «dove sono», posizione relativa, "sono qui"."""
    if DOVE_RE.search(nrm(testo)) and not parse_rules(testo, mondo.luoghi):
        return {'risposta': dove_sono(mondo, stato), 'parla': True, 'azioni': [], 'fonte': 'regole'}
    if (stato or {}).get('navigazione') and STOP_RE.search(nrm(testo)):
        return {'risposta': 'Ok, mi fermo.', 'parla': True, 'azioni': [{'tipo': 'ferma'}], 'fonte': 'regole'}
    if SEGNA_RE.search(nrm(testo)):
        a = azione_foto(mondo, testo)
        return {'risposta': risposta_foto(a['nodo'], mondo), 'parla': True, 'azioni': [a], 'fonte': 'regole'}
    return (relativa_certa(mondo, stato, testo) or posizione_certa(mondo, stato, testo) or indizi_certi(mondo, stato, testo)
            or da_fermo_certo(mondo, stato, testo))


def indizi_certi(mondo, stato, testo):
    """Durante la navigazione, le frasi tipiche ("passo una porta a destra", "esco dalla lavanderia") le capiscono
    meglio le regole del modello piccolo: le eseguo subito."""
    if not (stato or {}).get('navigazione') or not parse_rules(testo, mondo.luoghi):
        return None
    out = rispondi_con_regole(mondo, stato, testo)
    return out if out['azioni'] else None


def rispondi(mondo, stato, testo, sessione='', log=print):
    """Punto d'ingresso: comando certo → subito; altrimenti il modello; se non risponde, le regole."""
    certo = comando_certo(mondo, stato, testo)
    if certo:
        storia = _storie.setdefault(sessione, [])
        storia += [{'role': 'user', 'content': testo}, {'role': 'assistant', 'content': certo['risposta']}]
        del storia[:-STORIA]
        return certo
    try:
        return rispondi_con_modello(mondo, stato, testo, sessione, log)
    except Exception as e:
        storia = _storie.get(sessione, [])
        if storia and storia[-1] == {'role': 'user', 'content': testo}:
            storia.pop()        # la frase non ha avuto risposta dal modello: non resta a metà nella storia
        log(f'modello non disponibile ({e}): uso le regole')
        return rispondi_con_regole(mondo, stato, testo)
