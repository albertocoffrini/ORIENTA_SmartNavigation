"""L'assistente di Echo Path: chat libera con Ollama più strumenti (tool calling).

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
    imposta_partenza   {nodo, verso?}                              "sono qui" prima di partire
    osservazioni       {eventi: [{tipo, luoghi, lato, neg}], affidabilita}   indizi morbidi
    ferma              {}
"""
import json
import re
import urllib.request

from .luoghi import FACE_RE, describe, expand, nrm, parse_route, parse_rules, side_of, toks

OLLAMA = 'http://127.0.0.1:11434'
MODEL = 'qwen3.5:2b'
MAX_GIRI = 4            # chiamate al modello per frase (strumenti + risposta)
STORIA = 10             # messaggi ricordati per sessione

TOOLS = [
    {'type': 'function', 'function': {
        'name': 'best_path',
        'description': "Calcola il percorso migliore e AVVIA la navigazione verso un luogo. Chiamala SOLO quando l'utente "
                       "chiede esplicitamente di andare, essere portato o guidato da qualche parte (es. «portami in cucina», "
                       "«voglio andare in bagno», «andiamo all'ufficio»). NON chiamarla per domande generiche o se chiede solo "
                       "informazioni su un luogo.",
        'parameters': {'type': 'object', 'required': ['destinazione'], 'properties': {
            'destinazione': {'type': 'string', 'description': "Luogo di arrivo, copiato dall'elenco dei luoghi"},
            'partenza': {'type': 'string', 'description': "Luogo di partenza se l'utente lo dice, altrimenti stringa vuota"},
            'girato_verso': {'type': 'string', 'description': "Luogo verso cui l'utente è girato alla partenza, se lo dice, altrimenti stringa vuota"}}}}},
    {'type': 'function', 'function': {
        'name': 'sono_qui',
        'description': "L'utente dice DOVE SI TROVA ADESSO nominando un luogo: lo mette esattamente lì. Es. «sono in cucina», "
                       "«sono qui alla porta del bagno», «sto attraversando la porta dell'ufficio», «sono all'ingresso girato "
                       "verso il soggiorno», «mi trovo davanti alla scala». Se dice anche verso cosa è girato, riempi girato_verso.",
        'parameters': {'type': 'object', 'required': ['luogo'], 'properties': {
            'luogo': {'type': 'string', 'description': "Dove si trova, copiato dall'elenco dei luoghi (se parla di una porta, la porta)"},
            'girato_verso': {'type': 'string', 'description': 'Luogo verso cui è girato, se lo dice, altrimenti stringa vuota'}}}}},
    {'type': 'function', 'function': {
        'name': 'aggiorna_posizione',
        'description': "Durante la navigazione, per indizi SENZA un luogo preciso: «passo una porta a destra», «esco da una "
                       "stanza», «non sono in cucina». Se l'utente nomina dove si trova usa invece sono_qui.",
        'parameters': {'type': 'object', 'required': ['eventi'], 'properties': {'eventi': {'type': 'array', 'items': {
            'type': 'object', 'required': ['tipo'], 'properties': {
                'tipo': {'type': 'string', 'enum': ['sono_in', 'vicino_a', 'esco_da', 'entro_in', 'porta']},
                'luogo': {'type': 'string'}, 'lato': {'type': 'string', 'enum': ['destra', 'sinistra', '']},
                'negato': {'type': 'boolean'}}}}}}}},
    {'type': 'function', 'function': {
        'name': 'stato',
        'description': "Dice dove si trova ora l'utente secondo i sensori, quanto è sicura la stima, la destinazione, i metri "
                       "che mancano e la prossima svolta. Usala per domande come «dove sono?», «quanto manca?», «cosa devo fare adesso?».",
        'parameters': {'type': 'object', 'properties': {}}}},
    {'type': 'function', 'function': {
        'name': 'ferma_navigazione',
        'description': "Ferma la navigazione in corso. Solo se l'utente chiede di fermarsi, smettere o annullare.",
        'parameters': {'type': 'object', 'properties': {}}}},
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

    def aggiorna_posizione(self, eventi=(), **_):
        if not self.st.get('navigazione'):
            return {'ok': False, 'errore': 'la navigazione non è in corso'}
        evs = self._eventi_validi(eventi)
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
        m, st = self.m, self.st
        if st.get('navigazione'):
            s = ('Navigazione in corso' + (f" verso {m.name_of(st['destinazione'])}" if st.get('destinazione') else '') +
                 f". Posizione stimata: {st.get('stanza') or 'non sicura'} (sicurezza {round(100 * (st.get('sicurezza') or 0))}%).")
        else:
            s = 'Navigazione NON in corso.' + (f" Partenza impostata: {m.name_of(st['partenza'])}." if st.get('partenza') else '')
        return f"""Sei Echo Path, un assistente vocale di navigazione a piedi in un edificio ({m.title}). Parli italiano, in modo naturale e cordiale.
Le tue risposte vengono lette ad alta voce: massimo due frasi brevi, niente elenchi, niente emoji, niente markdown.
Puoi chiacchierare e rispondere a qualsiasi domanda. Usa gli strumenti solo quando servono:
- best_path solo se l'utente vuole davvero essere portato in un luogo;
- sono_qui ogni volta che l'utente dice dove si trova nominando un luogo (anche una porta): lo riposiziona lì;
- aggiorna_posizione per indizi senza un luogo preciso (una porta a destra, esco da una stanza);
- stato per domande sulla posizione o su quanto manca;
- ferma_navigazione se chiede di fermarsi.
Luoghi dell'edificio (usa solo questi nomi, non inventarne): {json.dumps(m.luoghi.names(), ensure_ascii=False)}
Stato attuale: {s}"""


def _args(a):
    if isinstance(a, str):
        try:
            return json.loads(a)
        except ValueError:
            return {}
    return a if isinstance(a, dict) else {}


def rispondi_con_modello(mondo, stato, testo, sessione='', log=print):
    turno = Turno(mondo, stato, testo)
    storia = _storie.setdefault(sessione, [])
    storia.append({'role': 'user', 'content': testo})
    msgs = [{'role': 'system', 'content': turno.sistema()}, *storia[-STORIA:]]
    risposta = ''
    for _ in range(MAX_GIRI):
        out = ollama('/api/chat', {'model': MODEL, 'messages': msgs, 'tools': TOOLS, 'stream': False, 'think': False,
                                   'keep_alive': '30m', 'options': {'temperature': 0, 'num_predict': 300}}, timeout=45)
        msg = out.get('message', {})
        calls = msg.get('tool_calls') or []
        if not calls:
            risposta = (msg.get('content') or '').strip()
            break
        msgs.append({'role': 'assistant', 'content': msg.get('content') or '', 'tool_calls': calls})
        for c in calls:
            f = c.get('function', {})
            res = turno.esegui(f.get('name'), _args(f.get('arguments')))
            log(f"strumento {f.get('name')} {json.dumps(_args(f.get('arguments')), ensure_ascii=False)} -> {json.dumps(res, ensure_ascii=False)}")
            msgs.append({'role': 'tool', 'tool_name': f.get('name', ''), 'content': json.dumps(res, ensure_ascii=False)})
    risposta = risposta or 'Fatto.'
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
        N = L.node_of(hard['places'], testo)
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


def comando_certo(mondo, stato, testo):
    """Comandi che vanno eseguiti sempre, senza lasciarli al modello: fermarsi e "sono qui"."""
    if (stato or {}).get('navigazione') and STOP_RE.search(nrm(testo)):
        return {'risposta': 'Ok, mi fermo.', 'parla': True, 'azioni': [{'tipo': 'ferma'}], 'fonte': 'regole'}
    return posizione_certa(mondo, stato, testo)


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
