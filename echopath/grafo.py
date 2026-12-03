"""Il grafo dei percorsi dell'ambiente: nodi, archi, percorso più breve, nomi dei punti.

Il telefono manda il suo grafo (può essere stato modificato nella sezione Pianta) una volta per
sessione; qui viene tenuto in memoria e riusato finché non cambia.
"""
import heapq
import math

from .luoghi import GENERIC, Luoghi


def norm(a):
    """Angolo in gradi tra -180 e 180."""
    a = ((a + 180) % 360 + 360) % 360 - 180
    return 180 if a == -180 else a


class Mondo:
    def __init__(self, data):
        self.id = data.get('id', '')
        self.title = data.get('title', '')
        self.s = data.get('scale') or 0.01
        self.nodes = data.get('nodes', [])
        self.rooms = data.get('rooms', [])
        self.by_id = {n['id']: n for n in self.nodes}
        self.adj = {n['id']: [] for n in self.nodes}
        for a, b in data.get('edges', []):
            if a == b or a not in self.by_id or b not in self.by_id or any(e['to'] == b for e in self.adj[a]):
                continue
            A, B = self.by_id[a], self.by_id[b]
            dx, dy = (B['x'] - A['x']) * self.s, (B['y'] - A['y']) * self.s
            ln, hd = math.hypot(dx, dy), math.degrees(math.atan2(dy, dx))
            self.adj[a].append({'to': b, 'len': ln, 'hd': hd})
            self.adj[b].append({'to': a, 'len': ln, 'hd': norm(hd + 180)})
        self.luoghi = Luoghi(self)

    def edge(self, a, b):
        return next((e for e in self.adj.get(a, []) if e['to'] == b), None)

    def route(self, src, dst):
        """Percorso più breve (Dijkstra): {'path': [...], 'len': metri} oppure None."""
        if src not in self.adj or dst not in self.adj:
            return None
        dist, prev, q = {src: 0.0}, {}, [(0.0, src)]
        while q:
            d, u = heapq.heappop(q)
            if u == dst:
                break
            if d > dist[u]:
                continue
            for e in self.adj[u]:
                nd = d + e['len']
                if nd < dist.get(e['to'], math.inf):
                    dist[e['to']], prev[e['to']] = nd, u
                    heapq.heappush(q, (nd, e['to']))
        if dst not in dist:
            return None
        path = [dst]
        while path[0] != src:
            path.insert(0, prev[path[0]])
        return {'path': path, 'len': dist[dst]}

    def generic(self, n):
        return bool(GENERIC.match(n.get('name') or n['id']))

    def name_of(self, nid):
        n = self.by_id.get(nid)
        if not n:
            return str(nid)
        if not self.generic(n):
            return n['name']
        return {'porta': 'la porta', 'scale': 'le scale', 'ascensore': "l'ascensore", 'stanza': 'la stanza',
                'incrocio': "l'incrocio"}.get(n.get('type'), 'il prossimo punto')

    def edge_toward(self, node, target):
        """L'arco che parte da node e punta più verso target (per "girato verso …")."""
        if not target or target == node or node not in self.by_id or target not in self.by_id:
            return None
        A, T = self.by_id[node], self.by_id[target]
        want = math.degrees(math.atan2((T['y'] - A['y']) * self.s, (T['x'] - A['x']) * self.s))
        return min(self.adj[node], key=lambda e: abs(norm(e['hd'] - want)), default=None)

    def toward_name(self, frm, to):
        """Come chiamare la direzione frm→to: il primo punto con un nome lungo quella strada."""
        prev, cur, ln = frm, to, 0.0
        for i in range(60):
            n = self.by_id.get(cur)
            if not n:
                break
            if not self.generic(n):
                return n['name']
            out = [e for e in self.adj[cur] if e['to'] != prev]
            if len(out) != 1:
                return f"l'incrocio a {round(ln + self.edge(prev, cur)['len'])} m" if i else self.name_of(cur)
            ln += self.edge(prev, cur)['len']
            prev, cur = cur, out[0]['to']
        return self.name_of(to)
