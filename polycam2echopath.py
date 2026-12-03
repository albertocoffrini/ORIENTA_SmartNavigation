#!/usr/bin/env python3
"""Converte lo SVG esportato da Polycam nella planimetria vettoriale di Echo Path.

Uso:
    python3 polycam2echopath.py "Floor Plan/[Polycam Floor Plan] 03_12_2026.svg"

Scrive:
  - planimetria.svg      pianta pulita in metri (1 unità = 1 m), a livelli, apribile in Inkscape
  - grafo-casa.json      aggiorna solo il campo "plan" (nodi, archi e georeferenziazione restano)
  - index.html           aggiorna la copia incorporata, così la pagina funziona anche da file://

Solo libreria standard. Coordinate: x verso destra, y verso il basso, in metri.
"""
import hashlib, json, re, sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
PX_PER_M = 100.0                      # Polycam: barra "1 m" = 100 px

WALL = 'rgb(92,95,116)'
ROOM = ('rgb(248,249,247)', 'rgb(237,249,245)')
OPENING = 'rgb(255,255,255)'

# Etichetta Polycam -> (nome, tipo). Tipi: stanza, corridoio, esterno, comune, ascensore, scale
NAMES = {
    'Room 1': ('Terrazzo', 'esterno'),
    'Room 2': ('Soggiorno / cottura', 'stanza'),
    'Room 3': ('Disimpegno comune', 'comune'),
    'Room 4': ('Camera da letto', 'stanza'),
    'Room 5': ('Ufficio', 'stanza'),
    'Room 6': ('Camera 2', 'stanza'),
    'Room 7': ('Lavanderia', 'stanza'),
    'Room 8': ('Terrazzino', 'esterno'),
    'Room 9': ('Bagno ospiti', 'stanza'),
    'Room 10': ('Bagno', 'stanza'),
    'Room 11': ('Ascensore', 'ascensore'),
    'Room 12': ('', 'comune'),
    'Room 13': ('', 'comune'),
    'Room 14': ('', 'comune'),
    'Hallway': ('Disimpegno', 'corridoio'),
}

# Aperture che Polycam non ha riconosciuto (metri, centro della porta nel muro, larghezza, orientamento)
EXTRA_DOORS = [
    dict(name='porta terrazzo', c=(4.44, 12.96), width=0.70, axis='x'),
    dict(name='porta terrazzino', c=(7.08, 3.70), width=0.70, axis='x'),
]
# Elementi aggiunti a mano (metri)
EXTRA_FEATURES = [
    dict(type='scale', name='Scale', poly=[[12.6, 12.5], [13.66, 12.5], [13.66, 16.4], [12.6, 16.4]]),
]


def r(v):
    return round(v / PX_PER_M, 3)


def pts(attr):
    return [tuple(map(float, p.split(','))) for p in attr.split()]


def clean(poly):
    out = []
    for p in poly:
        if not out or abs(p[0] - out[-1][0]) > 1e-6 or abs(p[1] - out[-1][1]) > 1e-6:
            out.append(p)
    if len(out) > 1 and abs(out[0][0] - out[-1][0]) < 1e-6 and abs(out[0][1] - out[-1][1]) < 1e-6:
        out.pop()
    return out


def area(poly):
    return abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(poly, poly[1:] + poly[:1]))) / 2


def inside(p, poly):
    x, y, c = p[0], p[1], False
    for (x1, y1), (x2, y2) in zip(poly, poly[1:] + poly[:1]):
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            c = not c
    return c


def parse(svg):
    polys = [(m.group(2), clean(pts(m.group(1))))
             for m in re.finditer(r'<polyline points="([^"]*)" fill="([^"]*)"', svg)]
    labels = [(m.group(3).strip(), (float(m.group(1)), float(m.group(2))))
              for m in re.finditer(r'<text[^>]*transform="translate\(([-\d.]+),([-\d.]+)\)[^"]*"[^>]*>([^<]*)<', svg)]
    labels = [(t, p) for t, p in labels if t in NAMES]

    rooms = []
    for fill, poly in polys:
        if fill in ROOM:
            rooms.append({'poly': poly, 'label_px': None, 'key': None})
    for key, p in labels:
        cands = [rm for rm in rooms if rm['key'] is None and inside(p, rm['poly'])]
        if cands:
            rm = min(cands, key=lambda rm: area(rm['poly']))
            rm['key'], rm['label_px'] = key, p

    walls = [[[r(x), r(y)] for x, y in poly] for fill, poly in polys if fill == WALL and len(poly) >= 3]

    doors, windows = [], []
    for fill, poly in polys:
        if fill != OPENING:
            continue
        xs, ys = [p[0] for p in poly], [p[1] for p in poly]
        x0, x1, y0, y1 = min(xs), max(xs), min(ys), max(ys)
        cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
        if x1 - x0 >= y1 - y0:
            a, b, t, sides = (x0, cy), (x1, cy), y1 - y0, [(cx, y0 - 12), (cx, y1 + 12)]
        else:
            a, b, t, sides = (cx, y0), (cx, y1), x1 - x0, [(x0 - 12, cy), (x1 + 12, cy)]
        both = all(any(inside(s, rm['poly']) for rm in rooms) for s in sides)
        (doors if both else windows).append({'a': [r(a[0]), r(a[1])], 'b': [r(b[0]), r(b[1])], 'w': r(t)})

    for d in EXTRA_DOORS:
        (cx, cy), h = d['c'], d['width'] / 2
        a, b = ((cx - h, cy), (cx + h, cy)) if d['axis'] == 'x' else ((cx, cy - h), (cx, cy + h))
        doors.append({'a': [round(a[0], 3), round(a[1], 3)], 'b': [round(b[0], 3), round(b[1], 3)], 'w': 0.16, 'added': True})

    out_rooms, features = [], []
    for i, rm in enumerate(rooms):
        name, typ = NAMES.get(rm['key'], ('', 'stanza'))
        poly = [[r(x), r(y)] for x, y in rm['poly']]
        if rm['label_px']:
            label = [r(rm['label_px'][0]), r(rm['label_px'][1])]
        else:
            label = [round(sum(p[0] for p in poly) / len(poly), 3), round(sum(p[1] for p in poly) / len(poly), 3)]
        rid = re.sub(r'\W+', '_', (rm['key'] or f'r{i}').lower())
        if typ in ('ascensore', 'scale'):
            features.append({'type': typ, 'name': name, 'poly': poly})
            typ = 'comune'
            name = ''
        out_rooms.append({'id': rid, 'name': name, 'type': typ, 'poly': poly, 'label': label, 'source': rm['key']})
    features += EXTRA_FEATURES

    return {'version': 2, 'units': 'm', 'source': 'polycam', 'walls': walls, 'rooms': out_rooms,
            'doors': doors, 'windows': windows, 'features': features}


def bbox(plan):
    P = [p for w in plan['walls'] for p in w] + [p for rm in plan['rooms'] for p in rm['poly']]
    xs, ys = [p[0] for p in P], [p[1] for p in P]
    return min(xs), min(ys), max(xs), max(ys)


def to_svg(plan):
    x0, y0, x1, y1 = bbox(plan)
    m = 0.5
    vb = f'{x0 - m:.2f} {y0 - m:.2f} {x1 - x0 + 2 * m:.2f} {y1 - y0 + 2 * m:.2f}'
    pp = lambda poly: ' '.join(f'{x},{y}' for x, y in poly)
    fills = {'stanza': '#ffffff', 'corridoio': '#f5f2ea', 'esterno': '#e5f1e2', 'comune': '#eceff1'}
    L = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{vb}" width="{(x1 - x0 + 2 * m) * 50:.0f}" height="{(y1 - y0 + 2 * m) * 50:.0f}" data-units="m">',
         '<g id="stanze">']
    for rm in plan['rooms']:
        L.append(f'<polygon id="{rm["id"]}" data-name="{rm["name"]}" data-type="{rm["type"]}" points="{pp(rm["poly"])}" fill="{fills.get(rm["type"], "#fff")}"/>')
    L.append('</g><g id="elementi" fill="none" stroke="#7d8a93" stroke-width="0.03">')
    for f in plan['features']:
        L.append(f'<polygon data-type="{f["type"]}" data-name="{f["name"]}" points="{pp(f["poly"])}"/>')
    L.append('</g><g id="muri" fill="#24313a">')
    for w in plan['walls']:
        L.append(f'<polygon points="{pp(w)}"/>')
    L.append('</g><g id="porte" stroke="#b5651d" stroke-width="0.06" stroke-dasharray="0.12 0.08">')
    for d in plan['doors']:
        L.append(f'<line x1="{d["a"][0]}" y1="{d["a"][1]}" x2="{d["b"][0]}" y2="{d["b"][1]}"/>')
    L.append('</g><g id="finestre" stroke="#3a8fd6" stroke-width="0.08">')
    for d in plan['windows']:
        L.append(f'<line x1="{d["a"][0]}" y1="{d["a"][1]}" x2="{d["b"][0]}" y2="{d["b"][1]}"/>')
    L.append('</g><g id="etichette" font-family="system-ui,sans-serif" font-size="0.3" text-anchor="middle" fill="#4a5862">')
    for rm in plan['rooms']:
        if rm['name']:
            L.append(f'<text x="{rm["label"][0]}" y="{rm["label"][1]}">{rm["name"]}</text>')
    L.append('</g></svg>')
    return '\n'.join(L) + '\n'


def embed(graph):
    page = HERE / 'index.html'
    html = page.read_text(encoding='utf-8')
    data = json.dumps(graph, separators=(',', ':'), ensure_ascii=False).replace('</', '<\\/')
    new, n = re.subn(r'const DEFAULT_GRAPH=.*?;\n', lambda _: f'const DEFAULT_GRAPH={data};\n', html, count=1, flags=re.S)
    if n != 1:
        sys.exit('index.html: riga "const DEFAULT_GRAPH=" non trovata')
    page.write_text(new, encoding='utf-8')


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    src = Path(sys.argv[1]).read_text(encoding='utf-8')
    plan = parse(src)
    plan['stamp'] = hashlib.sha256((src + json.dumps(NAMES) + json.dumps(EXTRA_DOORS)).encode()).hexdigest()[:16]
    (HERE / 'planimetria.svg').write_text(to_svg(plan), encoding='utf-8')
    gpath = HERE / 'grafo-casa.json'
    graph = json.loads(gpath.read_text(encoding='utf-8')) if gpath.exists() else {}
    graph.update({'units': 'm', 'scale': 1, 'image': None, 'plan': plan})
    x0, y0, x1, y1 = bbox(plan)
    graph['imgW'], graph['imgH'] = round(x1 + 0.5, 2), round(y1 + 0.5, 2)
    graph.setdefault('geo', {'crs': 'EPSG:4326', 'control': []})
    graph.setdefault('nodes', []); graph.setdefault('edges', []); graph.setdefault('name', 'casa')
    gpath.write_text(json.dumps(graph, separators=(',', ':'), ensure_ascii=False), encoding='utf-8')
    embed(graph)
    named = [rm['name'] for rm in plan['rooms'] if rm['name']]
    print(f"Stanze {len(plan['rooms'])} ({', '.join(named)}), muri {len(plan['walls'])}, "
          f"porte {len(plan['doors'])}, finestre {len(plan['windows'])}, elementi {len(plan['features'])}")


if __name__ == '__main__':
    main()
