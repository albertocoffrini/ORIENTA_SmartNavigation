"""Luoghi dell'edificio e frasi tipiche.

Trasforma le parole dette ("sono in cucina", "porta del bagno") in luoghi e nodi del grafo,
e interpreta con regole fisse le frasi più comuni, senza bisogno del modello linguistico.
"""
import re
import unicodedata

STOPW = set('di del della dello dei degli delle il lo la i gli le l un una uno e a al alla allo ai alle in nel nella '
            'nello nei negli nelle da dal dalla dallo dai dalle su sul sulla sullo per con verso mio mia porta stanza'.split())

# parole diverse per lo stesso luogo
SYN = {
    'cucina': ['cucina', 'cottura', 'soggiorno'], 'cottura': ['cottura', 'soggiorno'],
    'salotto': ['soggiorno'], 'sala': ['soggiorno'], 'studio': ['ufficio'], 'matrimoniale': ['letto'],
    'corridoio': ['corridoio', 'disimpegno'], 'disimpegno': ['disimpegno', 'corridoio'], 'terrazza': ['terrazzo'],
    'balcone': ['terrazzino', 'loggia'], 'soffitta': ['sottotetto'], 'ripostiglio': ['lavanderia'],
    'lavatrice': ['lavanderia'], 'scala': ['scale'], 'ascensore': ['ascensore'], 'entrata': ['ingresso'],
}

GENERIC = re.compile(r'^n\d+$')        # nodi senza nome (creati nell'editor): n1, n2, …


def nrm(t):
    """Minuscolo, senza accenti né punteggiatura."""
    t = unicodedata.normalize('NFD', str(t or ''))
    t = ''.join(c for c in t if not unicodedata.combining(c)).lower()
    return re.sub(r'\s+', ' ', re.sub(r'[^a-z0-9 ]+', ' ', t)).strip()


def toks(t):
    return [w for w in nrm(t).split(' ') if w and w not in STOPW]


def expand(words):
    out = set()
    for w in words:
        out.add(w)
        out.update(SYN.get(w, []))
        if w.endswith(('i', 'e')):
            out.add(w[:-1] + 'o')       # plurali/femminili → maschile singolare
    return out


def in_poly(x, y, poly):
    c, j = False, len(poly) - 1
    for i in range(len(poly)):
        (xi, yi), (xj, yj) = poly[i], poly[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            c = not c
        j = i
    return c


class Luogo:
    """Una stanza (kind='room') o un nodo con nome (kind='node')."""

    def __init__(self, kind, name, obj):
        self.kind, self.name, self.obj, self.t = kind, name, obj, toks(name)

    def ref(self):
        """Come il telefono ritrova il luogo: stanza per nome, nodo per id."""
        return {'kind': 'room', 'name': self.name} if self.kind == 'room' else {'kind': 'node', 'id': self.obj['id']}


class Luoghi:
    def __init__(self, mondo):
        self.m = mondo
        self.list = [Luogo('room', r['name'], r) for r in mondo.rooms if r.get('name')]
        self.list += [Luogo('node', n['name'], n) for n in mondo.nodes if n.get('name') and not GENERIC.match(n['name'])]
        self.list = [p for p in self.list if p.t]

    def names(self):
        return list(dict.fromkeys(p.name for p in self.list))

    def resolve(self, text):
        """Luoghi citati nel testo: punteggio = quota delle parole del luogo presenti nel testo."""
        T0 = set(toks(text))
        T = expand(T0)
        best, res = 0.0, []
        for p in self.list:
            # parola detta esattamente = 1, trovata solo tramite sinonimo = 0.9
            # ("cucina" → nodo cucina, non la stanza "Soggiorno / cottura")
            hit = sum(1 if w in T0 else 0.9 if w in T else 0 for w in p.t)
            if not hit:
                continue
            sc = hit / len(p.t) + 0.01 * hit
            if sc > best + 1e-9:
                best, res = sc, [p]
            elif abs(sc - best) < 1e-9:
                res.append(p)
        return res if best >= 0.5 else []

    def node_of(self, P, text=''):
        """Da luoghi a un nodo del grafo. Porta solo se l'utente dice "porta"; per una stanza, il nodo dentro."""
        m = self.m
        ok = lambda n: bool(m.adj.get(n['id']))
        door = bool(re.search(r'\bport[ae]\b', nrm(text)))
        nodes = [p for p in P if p.kind == 'node' and ok(p.obj)]
        nodes.sort(key=lambda p: ((p.obj.get('type') == 'porta') != door, p.obj.get('type') != 'stanza'))
        if nodes and (nodes[0].obj.get('type') == 'porta') == door:
            return nodes[0].obj['id']
        if nodes and not any(p.kind == 'room' for p in P):
            return nodes[0].obj['id']
        for p in P:
            if p.kind != 'room':
                continue
            inn = [n for n in m.nodes if ok(n) and in_poly(n['x'], n['y'], p.obj['poly'])]
            inn.sort(key=lambda n: (n.get('type') != 'stanza', bool(GENERIC.match(n.get('name') or n['id']))))
            if inn:
                return inn[0]['id']
            lx, ly = p.obj.get('label') or p.obj['poly'][0]
            near = [n for n in m.nodes if ok(n)]
            if near:
                return min(near, key=lambda n: (n['x'] - lx) ** 2 + (n['y'] - ly) ** 2)['id']
        return None

    def node(self, name, said=''):
        """Nome di un luogo (anche detto male) → id del nodo, o None."""
        if not name:
            return None
        P = self.resolve(name)
        return self.node_of(P, f'{said} {name}') if P else None


def side_of(text):
    t = nrm(text)
    return 'destra' if re.search(r'destr', t) else 'sinistra' if re.search(r'sinistr', t) else ''


FACE_RE = re.compile(r'\b(?:girat[oa]|verso|guardando|rivolt[oa]|direzione|guardo)\b')


def parse_rules(text, L):
    """Frasi tipiche → osservazioni sulla posizione. Istantaneo, senza modello."""
    t = f' {nrm(text)} '
    ev = []
    if re.search(r'\b(vado|andando|devo andare|voglio andare|verso)\b', t) and not re.search(r'\b(sono|esco|entro|porta)\b', t):
        return ev
    raw = ' , '.join(nrm(x) for x in re.split(r'[,.;:!?]+', str(text or '')))
    for c in re.split(r',|\bma\b|\bpoi\b|\be (?=(?:sono|esco|entro|sto|ho|passo|mi)\b)', raw):
        if not c or not c.strip():
            continue
        c = f' {c} '
        neg = bool(re.search(r'\bnon\b', c))
        if m := re.search(r'\b(esco|sto uscendo|uscendo|uscito|uscita|esci)\b(.*)', c):
            ev.append({'tipo': 'esco_da', 'luogo': m[2], 'neg': False}); continue
        if m := re.search(r'\b(entro|sto entrando|entrando|entrato|entrata)\b(.*)', c):
            ev.append({'tipo': 'entro_in', 'luogo': m[2], 'neg': False}); continue
        if re.search(r'\bport[ae]\b', FACE_RE.split(c)[0]):    # «girato verso la porta» è una direzione, non una porta passata
            pl = L.resolve(re.sub(r'\bport[ae]\b', '', c))
            # porta con un luogo ("attraverso la porta del bagno", "sono davanti alla porta dell'ufficio"): quella porta
            if pl and (re.search(r'\b(davanti|vicino|accanto|fianco|attravers\w*|sono|qui|qua)\b', c) or re.search(r'\bport[ae] (del|della|dello|dell|di)\b', c)):
                ev.append({'tipo': 'vicino_a', 'luogo': c, 'neg': neg})
            else:
                ev.append({'tipo': 'porta', 'lato': side_of(c), 'neg': False})
            continue
        if m := re.search(r'\b(davanti|vicino|accanto|fianco)\b(.*)', c):
            ev.append({'tipo': 'vicino_a', 'luogo': m[2], 'neg': neg}); continue
        if m := re.search(r'\b(sono|mi trovo|siamo|sto|stiamo|eccomi|eccoci|arrivat[oa]|qui|qua|in mezzo|al centro|adesso|ora|ci sono)\b(.*)', c):
            dove = FACE_RE.split(m[2])[0]          # "sono in cucina girato verso il soggiorno": il luogo è la cucina
            if L.resolve(dove):
                ev.append({'tipo': 'sono_in', 'luogo': dove, 'neg': neg})
            continue
        if re.match(r'^\s*(in|nel|nella|sul|sulla)\b', c) and L.resolve(c):
            ev.append({'tipo': 'sono_in', 'luogo': c, 'neg': neg})
    out = []
    for e in ev:
        e['places'] = L.resolve(e['luogo']) if e.get('luogo') else []
        if e['tipo'] in ('porta', 'esco_da', 'entro_in') or e['places']:
            out.append(e)
    return out


def parse_route(text, L):
    """"da ingresso girato verso soggiorno al bagno" → {start, face, dest} (nomi così come detti)."""
    t = f' {nrm(text)} '
    multi = sorted({nrm(n) for n in L.names() if ' ' in nrm(n)}, key=len, reverse=True)
    for nm in multi:                                  # "camera da letto" non si spezza su "da"
        t = t.replace(f' {nm} ', f" {nm.replace(' ', '_')} ")
    START = {'da', 'dal', 'dalla', 'dallo', 'dall', 'dai', 'dagli', 'dalle', 'parto', 'sono'}
    FACE = {'verso', 'guardando', 'rivolto', 'girato', 'direzione', 'guardo'}
    DEST = {'a', 'al', 'alla', 'allo', 'all', 'ai', 'agli', 'alle', 'in', 'nel', 'nella', 'nello', 'fino', 'portami',
            'andare', 'vado', 'arrivare'}
    R, role = {'start': [], 'face': [], 'dest': []}, None
    for x in t.strip().split(' '):
        if x in START and not (x == 'sono' and role == 'start'):
            role = 'start'; continue
        if x in FACE:
            role = 'face'; continue
        if x in DEST and not (role == 'face' and not R['face']) and not (role == 'start' and not R['start']):
            role = 'dest'; continue
        if role:
            R[role].append(x)
    if not R['dest'] and R['face']:                   # "vado verso il bagno": è la destinazione
        R['dest'], R['face'] = R['face'], []
    j = lambda a: ' '.join(a).replace('_', ' ')
    return {'start': j(R['start']), 'face': j(R['face']), 'dest': j(R['dest'])}


def describe(ev):
    pl = ev['places'][0].name if ev.get('places') else ''
    tipo, neg = ev['tipo'], 'non ' if ev.get('neg') else ''
    if tipo == 'porta':
        return 'porta' + (f" a {ev['lato']}" if ev.get('lato') else '')
    if tipo == 'esco_da':
        return 'esci' + (f' da {pl}' if pl else ' da una stanza')
    if tipo == 'entro_in':
        return 'entri' + (f' in {pl}' if pl else ' in una stanza')
    if tipo == 'vicino_a':
        return f'{neg}vicino a {pl}'
    return f'{neg}in {pl}'
