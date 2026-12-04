"""Stato della persona: dov'è, cosa vuole, cosa è successo. Uno per conversazione (sessione del telefono).

Si aggiorna a ogni frase da due fonti:
- il telefono, che manda la sua stima (posizione, meta, percorso, arrivo);
- le azioni appena decise (dalle regole o dal modello): «sono in ufficio», «portami in cucina», una foto, «fermati».

Il testo che ne esce va nel system prompt dell'assistente, così il modello risponde sempre con la situazione di adesso
e non con quella ricordata dalla conversazione.
"""
import time

_utenti = {}            # sessione → StatoUtente


def utente(sessione):
    u = _utenti.get(sessione)
    if u is None:
        u = _utenti[sessione] = StatoUtente()
        while len(_utenti) > 50:
            _utenti.pop(next(iter(_utenti)))
    return u


def fa(t):
    """Da quanto tempo, a parole."""
    s = time.time() - t
    if s < 60:
        return 'adesso'
    m = round(s / 60)
    return f'{m} minut{"o" if m == 1 else "i"} fa' if m < 60 else f'{round(m / 60)} ore fa'


class StatoUtente:
    def __init__(self):
        self.navigazione = False
        self.posizione = None       # {'stanza', 'vicino', 'sicurezza'}: la stima del telefono durante la navigazione
        self.detta = None           # (luogo, quando): l'ultima volta che la persona ha detto dov'è
        self.partenza = None        # da ferma: il punto di partenza scelto (o detto)
        self.meta = None            # nome del luogo dove vuole andare
        self.arrivata = None        # (luogo, quando)
        self.percorso = {}          # percorso, metri_rimanenti, prossima_svolta
        self.segnalazioni = []      # [(nota, luogo, quando)], le ultime
        self.memoria = []           # cose da ricordare sulla persona, scritte dal modello (strumento «ricorda»)

    # ---------- aggiornamenti ----------
    def dal_telefono(self, m, st):
        st = st or {}
        self.navigazione = bool(st.get('navigazione'))
        self.meta = m.name_of(st['destinazione']) if st.get('destinazione') else None
        self.partenza = m.name_of(st['partenza']) if st.get('partenza') and not self.navigazione else None
        if self.navigazione:
            vicino = m.name_of(st['nodo']) if st.get('nodo') in m.by_id and not m.generic(m.by_id[st['nodo']]) else None
            self.posizione = {'stanza': st.get('stanza'), 'vicino': vicino, 'sicurezza': st.get('sicurezza') or 0}
            self.percorso = {k: st[k] for k in ('percorso', 'metri_rimanenti', 'prossima_svolta') if st.get(k) is not None}
        else:
            self.posizione, self.percorso = None, {}
        if st.get('arrivato_a'):
            a = m.name_of(st['arrivato_a'])
            if not self.arrivata or self.arrivata[0] != a:
                self.arrivata = (a, time.time())

    def dalle_azioni(self, m, azioni):
        for a in azioni or []:
            t = a.get('tipo')
            if t in ('riposiziona', 'imposta_partenza') and a.get('nodo'):
                self.detta = (m.name_of(a['nodo']), time.time())
            elif t in ('imposta_percorso', 'cambia_destinazione'):
                d = a.get('destinazione') or a.get('nodo')
                if d:
                    self.meta, self.arrivata = m.name_of(d), None
            elif t == 'ferma':
                self.navigazione, self.meta, self.percorso = False, None, {}
            elif t == 'foto':
                luogo = m.name_of(a['nodo']) if a.get('nodo') else (self.posizione or {}).get('stanza') or self.partenza
                self.segnalazioni = (self.segnalazioni + [(a.get('nota') or 'una foto', luogo, time.time())])[-5:]

    # ---------- per il system prompt ----------
    def testo(self):
        r = ['Stato della persona (aggiornato adesso: vale più di quanto detto prima nella conversazione):']
        if self.navigazione:
            p = self.posizione or {}
            dove = p.get('stanza') or 'un corridoio o passaggio'
            if p.get('vicino') and p['vicino'].lower() not in dove.lower():
                dove += f", vicino a {p['vicino']}"
            sic = round(100 * p.get('sicurezza', 0))
            r.append(f'- Orienta la sta seguendo. Dov\'è secondo i sensori: {dove} (sicurezza {sic}%' +
                     (', bassa: se serve chiedile dove si trova' if sic < 60 else '') + ').')
        else:
            r.append('- Orienta non la sta ancora seguendo (si parte con «Avvia» o chiedendo di andare da qualche parte).')
            if self.partenza:
                r.append(f'- Dov\'è: {self.partenza}.')
        if self.detta:
            r.append(f'- Ha detto di essere in {self.detta[0]} ({fa(self.detta[1])}).')
        if self.arrivata and not self.meta:
            r.append(f'- È arrivata in {self.arrivata[0]} ({fa(self.arrivata[1])}).')
        if self.meta:
            r.append(f'- Vuole andare in: {self.meta}.')
            c = self.percorso
            if c.get('percorso'):
                r.append('- Percorso da qui: ' + ' → '.join(c['percorso']) + '.')
            if c.get('metri_rimanenti') is not None:
                r.append(f"- Mancano circa {c['metri_rimanenti']} metri.")
            if c.get('prossima_svolta'):
                r.append(f"- Prossima svolta: {c['prossima_svolta']}. (Le indicazioni le dà già la guida a voce: ripetile solo se te le chiede.)")
        else:
            r.append('- Nessuna meta: se vuole andare da qualche parte, chiedile dove.')
        for nota, luogo, quando in self.segnalazioni[-3:]:
            r.append(f'- Ha segnalato: «{nota}»' + (f' in {luogo}' if luogo else '') + f' ({fa(quando)}).')
        for x in self.memoria:
            r.append(f'- Da ricordare: {x}')
        return '\n'.join(r)
