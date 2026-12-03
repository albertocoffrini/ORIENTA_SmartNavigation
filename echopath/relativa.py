"""Posizione relativa a un luogo: «ho l'ufficio alle spalle», «la camera l'ho appena passata a sinistra»,
«ho il bagno davanti», «la cucina è alla mia destra».

Non dice un punto preciso ma un insieme di tratti di grafo, ognuno con il verso di marcia:
    {'a': nodo, 'b': nodo, 'd0': m, 'd1': m, 'w': peso}   = cammino da a verso b, tra d0 e d1 metri da a.
Il telefono ci distribuisce le ipotesi del filtro a particelle; i passi successivi scelgono quella giusta.
"""
import math
import re

from .grafo import norm
from .luoghi import expand, in_poly, nrm, side_of, toks

RELAZIONI = ('alle_spalle', 'appena_passato', 'davanti', 'di_fianco')

PAT = {   # parole che indicano la relazione (testo già normalizzato)
    'alle_spalle': r'\b(lasciat\w*|alle (?:mie )?spalle|dietro (?:di )?me|dietro le spalle|mi allontano|allontanando)\b',
    'appena_passato': r'\b(passat\w*|superat\w*|oltrepassat\w*|sorpassat\w*)\b',
    'davanti': r'\b(davanti a me|di fronte a me|ho (?:\w+ ){0,4}davanti|vedo (?:\w+ ){0,4}davanti|ho (?:\w+ ){0,4}di fronte|sto arrivando|mi sto avvicinando|mi avvicino)\b',
    'di_fianco': r'\b(?:alla|sulla|a) (?:mia )?(?:destra|sinistra)\b',
}
ZONA = re.compile(r'\b(sono|mi trovo|siamo|in mezzo|nel|nella|lungo)\b')

LIMITE = {'alle_spalle': 6.0, 'appena_passato': 3.0, 'davanti': 6.0, 'di_fianco': 1.5}   # metri dal riferimento
MIN_D = 0.3


def parse_relativa(text, L):
    """Regole: {'rif': testo del luogo, 'relazione', 'lato', 'zona'} oppure None."""
    t = nrm(text)
    parti = [p for p in re.split(r',| e (?=(?:ho|l ho|la ho|lo ho|sono|mi|sto|il|la|lo|l)\b)| ma ', t) if p.strip()]
    rel, rif, zona = None, '', ''
    for p in parti:
        trovata = next((r for r in ('alle_spalle', 'appena_passato', 'davanti') if re.search(PAT[r], p)), None)
        if not trovata and re.search(PAT['di_fianco'], p) and not re.search(r'\b(gir\w*|svolt\w*)\b', p):
            trovata = 'di_fianco'
        if trovata and not rel:
            rel, rif = trovata, p          # le parole che non sono nomi di luoghi vengono ignorate da resolve
        elif ZONA.search(p):
            zona = p
    if not rel or not L.resolve(rif):
        return None
    lato = side_of(t)
    if rel == 'di_fianco' and not lato:
        return None
    return {'rif': rif, 'relazione': rel, 'lato': lato, 'zona': zona if zona and L.resolve(zona) else ''}


class Riferimento:
    """Il luogo di riferimento: la sua porta (dove lo si passa) e la sua forma (per capire il lato)."""

    def __init__(self, m, testo):
        L = m.luoghi
        P = L.resolve(testo)
        self.nome = P[0].name if P else testo
        self.room = next((p.obj for p in P if p.kind == 'room'), None)
        if not self.room:          # nodo-stanza: cerco la stanza della pianta che lo contiene
            for p in P:
                if p.kind == 'node':
                    # solo se la stanza ha lo stesso nome (la "cucina" dentro "Soggiorno / cottura" non è quella stanza)
                    self.room = next((r for r in m.rooms if in_poly(p.obj['x'], p.obj['y'], r['poly'])
                                      and set(p.t) & set(toks(r.get('name') or ''))), None)
                    if self.room:
                        break
        # il nodo da cui si "passa" il luogo: la sua porta, se c'è
        self.nodo = L.node_of(P, 'porta ' + testo) if P else None
        if self.room:
            c = self.room.get('label') or self.room['poly'][0]
            self.centro = (c[0] * m.s, c[1] * m.s)
        elif self.nodo:
            n = m.by_id[self.nodo]
            self.centro = (n['x'] * m.s, n['y'] * m.s)
        else:
            self.centro = None

    def dentro(self, m, nid):
        n = m.by_id[nid]
        return bool(self.room) and in_poly(n['x'], n['y'], self.room['poly'])


def _segmenti(m, R, ref, limite, verso):
    """Tratti entro `limite` metri da R, fuori dalla stanza di riferimento.
    verso='via' = ci si allontana da R; verso='verso' = ci si avvicina a R."""
    out, coda, visti = [], [(R, None, 0.0)], {R}
    while coda:
        u, prev, c = coda.pop(0)
        for e in m.adj[u]:
            v = e['to']
            if v == prev or ref.dentro(m, v) or c >= limite:
                continue
            lo, hi = max(MIN_D, c) - c, min(c + e['len'], limite) - c          # distanze da u lungo l'arco
            if hi > lo:
                if verso == 'via':
                    out.append({'a': u, 'b': v, 'd0': lo, 'd1': hi, 'hd': e['hd']})
                else:            # cammino da v verso u: misuro da v
                    out.append({'a': v, 'b': u, 'd0': e['len'] - hi, 'd1': e['len'] - lo, 'hd': norm(e['hd'] + 180)})
            if v not in visti and c + e['len'] < limite:
                visti.add(v)
                coda.append((v, u, c + e['len']))
    return out


def _lato_ok(m, s, ref, lato):
    """Il riferimento è dal lato detto rispetto al verso di marcia? (y verso il basso: > 0 = destra)"""
    if not lato or not ref.centro:
        return True
    A, B = m.by_id[s['a']], m.by_id[s['b']]
    L = m.edge(s['a'], s['b'])['len'] or 1
    f = (s['d0'] + s['d1']) / 2 / L
    px, py = (A['x'] + (B['x'] - A['x']) * f) * m.s, (A['y'] + (B['y'] - A['y']) * f) * m.s
    h = math.radians(s['hd'])
    cr = math.cos(h) * (ref.centro[1] - py) - math.sin(h) * (ref.centro[0] - px)
    return cr > 0.1 if lato == 'destra' else cr < -0.1


def _in_zona(m, s, zona):
    """Il tratto è nella zona detta ("in mezzo al corridoio")? Entrambi gli estremi devono essere nodi della
    zona (le porte valgono come confine), oppure il tratto sta dentro la stanza con quel nome."""
    if not zona:
        return True
    Z = expand(toks(zona))
    zona_n = lambda n: n.get('type') != 'porta' and any(w in Z for w in toks(n.get('name') or ''))
    A, B = m.by_id[s['a']], m.by_id[s['b']]
    if (zona_n(A) or zona_n(B)) and all(zona_n(n) or n.get('type') == 'porta' for n in (A, B)):
        return True
    for r in m.rooms:            # oppure: entrambi gli estremi dentro la stanza con quel nome
        if r.get('name') and any(w in Z for w in toks(r['name'])):
            if all(n.get('type') == 'porta' or in_poly(n['x'], n['y'], r['poly']) for n in (A, B)):
                return True
    return False


def ipotesi(m, rif, relazione, lato='', zona=''):
    """→ (riferimento, [tratti]) oppure (riferimento, []) se non trovo niente di compatibile."""
    ref = Riferimento(m, rif)
    if not ref.nodo or relazione not in RELAZIONI:
        return ref, []
    lim = LIMITE[relazione]
    if relazione == 'davanti':
        segs = _segmenti(m, ref.nodo, ref, lim, 'verso')
    elif relazione == 'di_fianco':
        segs = _segmenti(m, ref.nodo, ref, lim, 'via') + _segmenti(m, ref.nodo, ref, lim, 'verso')
    else:
        segs = _segmenti(m, ref.nodo, ref, lim, 'via')
    if relazione in ('appena_passato', 'di_fianco') and lato:
        segs = [s for s in segs if _lato_ok(m, s, ref, lato)] or segs
    if zona:
        segs = [s for s in segs if _in_zona(m, s, zona)] or segs
    for s in segs:
        s['w'] = round(s['d1'] - s['d0'], 3)
        s['d0'], s['d1'] = round(s['d0'], 3), round(s['d1'], 3)
    return ref, segs


def direzione_comune(segs):
    """Se tutti i tratti vanno più o meno nello stesso verso, quel verso (per riallineare la bussola)."""
    if not segs:
        return None
    x = sum(s['w'] * math.cos(math.radians(s['hd'])) for s in segs)
    y = sum(s['w'] * math.sin(math.radians(s['hd'])) for s in segs)
    media = math.degrees(math.atan2(y, x))
    return round(media, 1) if all(abs(norm(s['hd'] - media)) < 35 for s in segs) else None


def nome_zona(m, zona):
    """Come chiamare la zona nella risposta: il luogo detto, preferendo una stanza/corridoio a una porta."""
    P = [p for p in m.luoghi.resolve(zona) if not (p.kind == 'node' and p.obj.get('type') == 'porta')]
    return P[0].name if P else ''


def con_articolo(nome):
    """"ufficio" → "l'ufficio", "camera da letto" → "la camera da letto", "bagno" → "il bagno"."""
    n = nome.lower()
    if n[:1] in 'aeiou':
        return "l'" + n
    return ('la ' if n.split(' ')[0].endswith('a') else 'il ') + n


def frase(ref, relazione, lato, zona_nome):
    dove = f'sei in {zona_nome.lower()}, ' if zona_nome else ''
    nome = con_articolo(ref.nome)
    return {
        'alle_spalle': f'Ok: {dove}hai {nome} alle spalle.',
        'appena_passato': f'Ok: {dove}hai appena passato {nome}' + (f' alla tua {lato}' if lato else '') + '.',
        'davanti': f'Ok: {dove}stai andando verso {nome}.',
        'di_fianco': f'Ok: {dove}hai {nome} alla tua {lato}.',
    }[relazione]
