#!/usr/bin/env python3
"""Crea l'ambiente Echo Path "CNR – Edificio B, piano 1" dai file di TRUST-Loc.

Uso:
    python3 strumenti/cnr2echopath.py [percorso/TRUST-Loc]      (default: TRUST-Loc accanto alla cartella del progetto)

Fonti (lette, mai modificate):
  maps/visitor-map/registration-20261102-v0.1/visitor-map/map.svg            mappa del sito (layer "1" = primo piano)
  maps/visitor-map/registration-20261102-v0.1/visitor-map/archive-maps.json  registrazione B1: raster WGS84 -> SVG
  shared_workspace/packages/b1-development-import-v0_1/DEVELOPMENT_GRAPH.json grafo B1 nel frame SVG

Catena delle coordinate (la stessa di TRUST-Loc, README della registrazione):
  [x_svg, y_svg] = [col, riga, 1] @ M          (M = matrice B1)
  lon = tie_x + col*Sx ,  lat = tie_y - riga*Sy
  pianta Echo Path (metri) = (svg - origine) * s, con s = metri per unità SVG ricavato dalla stessa catena
La georeferenziazione Echo Path (punti di controllo + trasformazione) è generata da questa catena.

Scrive dati/cnr-b1.json e dati/cnr-b1.js (il formato caricato dalla pagina). Solo libreria standard.
"""
import json, math, re, sys, hashlib
import xml.etree.ElementTree as ET
from pathlib import Path

PROJ = Path(__file__).resolve().parent.parent   # cartella del progetto
DATI = PROJ / 'dati'
ROOT = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else (PROJ.parent / 'TRUST-Loc')
REG = ROOT / 'maps/visitor-map/registration-20261102-v0.1/visitor-map'
GRAPH = ROOT / 'shared_workspace/packages/b1-development-import-v0_1/DEVELOPMENT_GRAPH.json'
ENV_ID, ENV_NAME = 'cnr-b1', 'CNR · Edificio B · piano 1'
INK = '{http://www.inkscape.org/namespaces/inkscape}label'
R_EARTH = 6378137.0

# ---------------------------------------------------------------- registrazione B1
arch = json.loads((REG / 'archive-maps.json').read_text())
B1 = next(m for m in arch['maps'] if m['key'] == 'B1')
M = B1['registration']['matrix']
SX, SY = B1['pixel_scale'][:2]
TX, TY = B1['tiepoint'][3:5]
(a11, a12), (a21, a22), (e0, f0) = M
DET = a11 * a22 - a12 * a21


def svg2ll(X, Y):
    X, Y = X - e0, Y - f0
    c = (X * a22 - Y * a21) / DET
    r = (-X * a12 + Y * a11) / DET
    return TX + c * SX, TY - r * SY          # lon, lat


# ---------------------------------------------------------------- SVG: percorsi -> poligoni
def parse_transform(t):
    m = [1, 0, 0, 1, 0, 0]
    for name, args in re.findall(r'(\w+)\s*\(([^)]*)\)', t or ''):
        v = [float(x) for x in re.findall(r'[-+]?(?:\d*\.\d+|\d+\.?\d*)(?:[eE][-+]?\d+)?', args)]
        if name == 'translate':
            n = [1, 0, 0, 1, v[0], v[1] if len(v) > 1 else 0]
        elif name == 'matrix':
            n = v
        elif name == 'scale':
            n = [v[0], 0, 0, v[1] if len(v) > 1 else v[0], 0, 0]
        else:
            continue
        m = [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
             m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]]
    return m


def apply(m, p):
    return (m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5])


def path_rings(d):
    tok = re.findall(r'[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?\d*)(?:[eE][-+]?\d+)?', d)
    i, cmd, x, y, start, ring, rings = 0, '', 0.0, 0.0, (0, 0), None, []
    num = lambda: float(tok[i])
    while i < len(tok):
        if re.fullmatch(r'[a-zA-Z]', tok[i]):
            cmd = tok[i]; i += 1
            if cmd in 'zZ':
                if ring and len(ring) >= 3:
                    rings.append(ring)
                ring, (x, y) = None, start
                continue
        rel, c = cmd.islower(), cmd.lower()
        if c in 'ml':
            nx, ny = float(tok[i]), float(tok[i + 1]); i += 2
            x, y = (x + nx, y + ny) if rel else (nx, ny)
            if c == 'm':
                if ring and len(ring) >= 3:
                    rings.append(ring)
                ring, start = [(x, y)], (x, y)
                cmd = 'l' if rel else 'L'
            else:
                ring.append((x, y))
        elif c == 'h':
            v = float(tok[i]); i += 1; x = x + v if rel else v; ring.append((x, y))
        elif c == 'v':
            v = float(tok[i]); i += 1; y = y + v if rel else v; ring.append((x, y))
        elif c == 'c':
            v = [float(t) for t in tok[i:i + 6]]; i += 6
            p1, p2, p3 = ((x + v[0], y + v[1]), (x + v[2], y + v[3]), (x + v[4], y + v[5])) if rel else ((v[0], v[1]), (v[2], v[3]), (v[4], v[5]))
            for k in range(1, 7):
                t = k / 6; u = 1 - t
                ring.append((u ** 3 * x + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t ** 3 * p3[0],
                             u ** 3 * y + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t ** 3 * p3[1]))
            x, y = p3
        else:
            i += 1          # comando non gestito: salta
    if ring and len(ring) >= 3:
        rings.append(ring)
    return rings


def clip(poly, x0, y0, x1, y1):
    """Sutherland–Hodgman su rettangolo."""
    def cut(pts, inside, inter):
        out = []
        for k in range(len(pts)):
            a, b = pts[k - 1], pts[k]
            if inside(b):
                if not inside(a):
                    out.append(inter(a, b))
                out.append(b)
            elif inside(a):
                out.append(inter(a, b))
        return out
    lx = lambda X: lambda a, b: (X, a[1] + (b[1] - a[1]) * (X - a[0]) / (b[0] - a[0]))
    ly = lambda Y: lambda a, b: (a[0] + (b[0] - a[0]) * (Y - a[1]) / (b[1] - a[1]), Y)
    for ins, it in ((lambda p: p[0] >= x0, lx(x0)), (lambda p: p[0] <= x1, lx(x1)), (lambda p: p[1] >= y0, ly(y0)), (lambda p: p[1] <= y1, ly(y1))):
        poly = cut(poly, ins, it)
        if not poly:
            return []
    return poly


def inside(p, poly):
    x, y, c = p[0], p[1], False
    for (x1, y1), (x2, y2) in zip(poly, poly[1:] + poly[:1]):
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            c = not c
    return c


svg_raw = (REG / 'map.svg').read_bytes()
root = ET.fromstring(svg_raw)
tag = lambda e: e.tag.split('}')[-1]
region = next(p for p in root.iter() if p.get('id') == 'edificio_B')
nums = [float(v) for v in re.findall(r'[-\d.]+', region.get('d'))]
BX0, BY0, BX1, BY1 = nums[0], nums[1], nums[2], nums[3]       # "M x0,y0 H x1 V y1 H x0 Z"
BX0, BX1 = min(BX0, BX1), max(BX0, BX1)
BY0, BY1 = min(BY0, BY1), max(BY0, BY1)
layer1 = next(c for c in root if c.get('id') == '1')
flat = next(g for g in layer1.iter() if g.get(INK) == '1_flat')

shapes, rooms_svg = [], []


def walk(el, m):
    for ch in el:
        t = tag(ch)
        cm = m
        if ch.get('transform'):
            n = parse_transform(ch.get('transform'))
            cm = [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
                  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]]
        if t == 'g':
            walk(ch, cm); continue
        if t == 'rect':
            x, y, w, h = (float(ch.get(k, 0)) for k in ('x', 'y', 'width', 'height'))
            rings = [[(x, y), (x + w, y), (x + w, y + h), (x, y + h)]]
        elif t == 'path':
            rings = path_rings(ch.get('d', ''))
        else:
            continue
        cls = (ch.get('class') or '').split()
        if 'building_label' in cls:
            continue
        style = ch.get('style', '')
        fill = (re.search(r'fill:([^;]+)', style) or [None, None])[1]
        for ring in rings:
            ring = [apply(cm, p) for p in ring]
            xs, ys = [p[0] for p in ring], [p[1] for p in ring]
            if max(xs) < BX0 or min(xs) > BX1 or max(ys) < BY0 or min(ys) > BY1:
                continue
            c = clip(ring, BX0, BY0, BX1, BY1)
            if len(c) < 3:
                continue
            if 'selectable' in cls:
                rooms_svg.append({'code': ch.get('id', '').split('@')[0], 'poly': c})
            elif fill and fill != 'none':
                shapes.append({'poly': c, 'fill': fill})


walk(flat, [1, 0, 0, 1, 0, 0])

# ---------------------------------------------------------------- frame metrico della pianta
lon0, lat0 = svg2ll((BX0 + BX1) / 2, (BY0 + BY1) / 2)


def en(lon, lat):
    return ((lon - lon0) * math.radians(1) * R_EARTH * math.cos(math.radians(lat0)), (lat - lat0) * math.radians(1) * R_EARTH)


# metri per unità SVG: media sui due assi della regione dell'edificio
dx = math.dist(en(*svg2ll(BX0, BY0)), en(*svg2ll(BX1, BY0))) / (BX1 - BX0)
dy = math.dist(en(*svg2ll(BX0, BY0)), en(*svg2ll(BX0, BY1))) / (BY1 - BY0)
S = (dx + dy) / 2
OX, OY = BX0, BY0
P = lambda x, y: [round((x - OX) * S, 3), round((y - OY) * S, 3)]

# ---------------------------------------------------------------- grafo
G = json.loads(GRAPH.read_text())
nodes = {n['id']: n for n in G['nodes']}
adj = {k: set() for k in nodes}
for e in G['edges']:
    a, b = e['from'], e['to']
    if a in nodes and b in nodes and a != b and e.get('state', 'open') != 'closed':
        adj[a].add(b); adj[b].add(a)


def keep(nid):
    n = nodes[nid]
    return n.get('kind') or n.get('room_id') or len(adj[nid]) != 2


# semplifica le catene di vertici del rilievo quasi allineati (grado 2, nessun ruolo)
changed = True
while changed:
    changed = False
    for nid in list(adj):
        if nid not in adj or keep(nid):
            continue
        a, b = list(adj[nid])
        A, N, B = nodes[a], nodes[nid], nodes[b]
        h1 = math.atan2(N['y'] - A['y'], N['x'] - A['x']); h2 = math.atan2(B['y'] - N['y'], B['x'] - N['x'])
        turn = abs((math.degrees(h2 - h1) + 180) % 360 - 180)
        if turn < 15 and b not in adj[a]:
            adj[a].discard(nid); adj[b].discard(nid); adj[a].add(b); adj[b].add(a); del adj[nid]; changed = True

# nodi con un ruolo ma senza archi (destinazioni non collegate nel grafo di sviluppo): li collego al nodo vicino, entro 6 m
linked = [nid for nid in adj if adj[nid]]
for nid, n in nodes.items():
    if nid in adj and not adj[nid] and (n.get('kind') or n.get('room_id')):
        best = min(linked, key=lambda o: math.hypot(nodes[o]['x'] - n['x'], nodes[o]['y'] - n['y']), default=None)
        if best and math.hypot(nodes[best]['x'] - n['x'], nodes[best]['y'] - n['y']) * 0.0654 < 6:
            adj[nid].add(best); adj[best].add(nid)
alive = [nid for nid in adj if adj[nid]]

# gruppi staccati dal grafo principale per meno di 2 m (errori di aggancio tra i layer): li collego
bridges = []
while True:
    seen, comps = set(), []
    for k in alive:
        if k in seen:
            continue
        st, c = [k], []
        while st:
            u = st.pop()
            if u in seen:
                continue
            seen.add(u); c.append(u); st += list(adj[u])
        comps.append(c)
    if len(comps) < 2:
        break
    comps.sort(key=len, reverse=True)
    main = comps[0]
    gaps = [min((math.hypot(nodes[a]['x'] - nodes[b]['x'], nodes[a]['y'] - nodes[b]['y']) * 0.0653, a, b) for a in c for b in main) for c in comps[1:]]
    d, a, b = min(gaps)
    if d > 2.0:
        break
    adj[a].add(b); adj[b].add(a); bridges.append([a, b, round(d, 2)])
code_of = lambda x, y: next((r['code'] for r in rooms_svg if inside((x, y), r['poly'])), None)
TYPE = {'room': 'stanza', 'junction': 'incrocio', 'corridor': 'incrocio', 'stairs': 'scale', 'poi': 'punto', 'corner': 'punto'}
ids, out_nodes, used = {}, [], {}
for k, nid in enumerate(alive, 1):
    n = nodes[nid]
    kind, rid = n.get('kind'), n.get('room_id') or ''
    typ = TYPE.get(kind, 'punto')
    code = rid if re.fullmatch(r'[A-Z]\d+\w*', rid) else code_of(n['x'], n['y'])
    m = re.match(r'pilot20-door-(\d+)-front', nid)
    if m:
        name, typ = f'porta {m.group(1)}', 'porta'
    elif kind == 'room':
        name = f'stanza {code}' if code else (f'stanza {re.search(r"c-(\d+)", nid).group(1)}' if re.search(r'c-(\d+)', nid) else None)
    elif kind == 'stairs':
        name = f'scale {n.get("entrance_sign")}' if n.get('entrance_sign') else 'scale'
    elif kind == 'corridor':
        name = f'corridoio {code}' if code else None
    else:
        name = None
    if name:
        used[name] = used.get(name, 0) + 1
        if used[name] > 1:
            name = f'{name} ({used[name]})'
    gid = 'n' + str(k)
    ids[nid] = gid
    out_nodes.append({'id': gid, 'name': name or gid, 'x': P(n['x'], n['y'])[0], 'y': P(n['x'], n['y'])[1], 'type': typ, 'src': nid})
edges = sorted({tuple(sorted((ids[a], ids[b]))) for a in alive for b in adj[a] if b in ids})

# punti del pilota TRUST-Loc (C01…C06 calibrazione, T01…T03 valutazione): danno il nome al vertice del grafo coincidente
CAND = ROOT / 'maps/pisa_b1/v0.1/derived/pilot_candidates_wgs84.geojson'
if CAND.exists():
    def ll2svg(lon, lat):
        c, r = (lon - TX) / SX, (TY - lat) / SY
        return c * a11 + r * a21 + e0, c * a12 + r * a22 + f0
    for f in json.loads(CAND.read_text())['features']:
        x, y = P(*ll2svg(*f['geometry']['coordinates']))
        n = min(out_nodes, key=lambda n: math.hypot(n['x'] - x, n['y'] - y))
        if math.hypot(n['x'] - x, n['y'] - y) < 0.3 and re.fullmatch(r'n\d+', n['name']):
            n['name'] = 'punto ' + f['properties']['id']

# ---------------------------------------------------------------- pianta Echo Path
plan_rooms = []
for r in rooms_svg:
    poly = [P(*p) for p in r['poly']]
    cx = sum(p[0] for p in poly) / len(poly); cy = sum(p[1] for p in poly) / len(poly)
    plan_rooms.append({'id': r['code'], 'name': r['code'], 'type': 'stanza', 'fill': False, 'poly': poly, 'label': [round(cx, 2), round(cy, 2)]})
plan = {'version': 2, 'units': 'm', 'source': 'trust-loc map.svg layer 1 (edificio B)',
        'stamp': hashlib.sha256(svg_raw + GRAPH.read_bytes()).hexdigest()[:16],
        'shapes': [{'poly': [P(*p) for p in s['poly']], 'fill': s['fill']} for s in shapes],
        'walls': [], 'rooms': plan_rooms, 'doors': [], 'windows': [], 'features': []}

# punti di controllo dalla registrazione (angoli e centro della regione dell'edificio)
ctrl = []
for i, (X, Y) in enumerate([(BX0, BY0), (BX1, BY0), (BX1, BY1), (BX0, BY1), ((BX0 + BX1) / 2, (BY0 + BY1) / 2)], 1):
    lon, lat = svg2ll(X, Y)
    ctrl.append({'x': P(X, Y)[0], 'y': P(X, Y)[1], 'lat': round(lat, 8), 'lon': round(lon, 8), 'name': f'Registrazione B1 #{i}'})

W, H = (BX1 - BX0) * S, (BY1 - BY0) * S
graph = {'name': ENV_ID, 'title': ENV_NAME, 'units': 'm', 'scale': 1, 'image': None, 'imgW': round(W, 2), 'imgH': round(H, 2),
         'plan': plan, 'geo': {'crs': 'EPSG:4326', 'control': ctrl, 'source': 'TRUST-Loc archive-maps.json B1 (edificioBp1.wgs84.tif -> map.svg)'},
         'nodes': out_nodes, 'edges': [list(e) for e in edges], 'nextId': len(out_nodes) + 1,
         'provenance': {'map_svg_sha256': hashlib.sha256(svg_raw).hexdigest(), 'graph': GRAPH.name, 'graph_revision': G.get('base_revision'),
                        'meters_per_svg_unit': round(S, 6), 'origin_svg': [OX, OY], 'bridged_gaps_m': [b[2] for b in bridges],
                        'note': 'Grafo di sviluppo TRUST-Loc (live_navigation=false): completezza fisica non verificata.'}}
(DATI / f'{ENV_ID}.json').write_text(json.dumps(graph, separators=(',', ':'), ensure_ascii=False))

data = json.dumps(graph, separators=(',', ':'), ensure_ascii=False)
(DATI / f'{ENV_ID}.js').write_text('/* Generato da strumenti/cnr2echopath.py: non modificare a mano. */\n'
                                  f'(window.ECHO_AMBIENTI = window.ECHO_AMBIENTI || []).push({{id: "{ENV_ID}", data: {data}}});\n', encoding='utf-8')
# la pagina carica dati/*.js con un <script> in index.html: se l'ambiente è nuovo, va aggiunto lì
if f'dati/{ENV_ID}.js' not in (PROJ / 'index.html').read_text(encoding='utf-8'):
    print(f'Aggiungi in index.html:  <script src="dati/{ENV_ID}.js"></script>')

named = sum(1 for n in out_nodes if not re.fullmatch(r'n\d+', n['name']))
print(f'{ENV_NAME}: {W:.0f} x {H:.0f} m, {S*100:.2f} cm per unità SVG')
print(f'forme {len(shapes)}, stanze {len(plan_rooms)}, nodi {len(out_nodes)} (con nome {named}, originali {len(nodes)}), archi {len(edges)}')
