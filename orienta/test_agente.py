"""Test del cervello di Orienta sulla pianta di casa vera (dati/casa.js) e su quella del CNR.

    python3 -m unittest orienta.test_agente            # regole e luoghi: istantanei, senza Ollama
    ORIENTA_TEST_MODELLO=1 python3 -m unittest orienta.test_agente   # anche le scelte del modello
"""
import json
import os
import re
import unittest
from pathlib import Path

from orienta import agente
from orienta.grafo import Mondo
from orienta.luoghi import parse_route, parse_rules

DATI = Path(__file__).resolve().parent.parent / 'dati'


def carica(nome):
    """Legge dati/<nome>.js e prepara il mondo come lo manda il telefono."""
    s = (DATI / f'{nome}.js').read_text(encoding='utf-8')
    g = json.loads(re.search(r'data: (\{.*\})\}\);', s, re.S).group(1))
    return Mondo({'id': nome, 'title': g.get('title', nome), 'scale': g['scale'], 'nodes': g['nodes'], 'edges': g['edges'],
                  'rooms': [{'name': r['name'], 'poly': r['poly'], 'label': r.get('label')} for r in g['plan']['rooms'] if r.get('name')]})


CASA = carica('casa')
FERMO = {'navigazione': False, 'partenza': 'ingresso', 'sensori_pronti': True}
IN_NAV = {'navigazione': True, 'destinazione': 'cucina', 'nodo': 'soggiorno', 'stanza': 'Soggiorno / cottura', 'sicurezza': 0.7}


class Luoghi(unittest.TestCase):
    def test_nomi(self):
        L = CASA.luoghi
        self.assertEqual(L.node('cucina'), 'cucina')
        self.assertEqual(L.node('camera da letto'), 'log')
        self.assertEqual(L.node('la porta del bagno ospiti', 'la porta del bagno ospiti'), 'pB')   # "porta" detto: la porta
        self.assertEqual(L.node('bagno ospiti'), 'bagno')                                           # non detto: la stanza
        self.assertEqual(L.node('studio'), 'S1')                                                    # sinonimo di ufficio
        self.assertIsNone(L.node('piscina'))

    def test_percorso_detto(self):
        R = parse_route("dall'ingresso girato verso il soggiorno alla camera da letto", CASA.luoghi)
        nodi = tuple(CASA.luoghi.node(R[k], R[k]) for k in ('start', 'face', 'dest'))
        self.assertEqual(nodi, ('ingresso', 'soggiorno', 'log'))

    def test_regole(self):
        ev = parse_rules('passo una porta a destra', CASA.luoghi)
        self.assertEqual([(e['tipo'], e['lato']) for e in ev], [('porta', 'destra')])
        ev = parse_rules('esco dal bagno', CASA.luoghi)
        self.assertEqual(ev[0]['tipo'], 'esco_da')

    def test_dijkstra(self):
        r = CASA.route('ingresso', 'log')
        self.assertEqual(r['path'][0], 'ingresso')
        self.assertEqual(r['path'][-1], 'log')
        self.assertGreater(r['len'], 3)

    def test_cnr(self):
        cnr = carica('cnr-b1')
        self.assertGreater(len(cnr.nodes), 200)
        self.assertIsNotNone(cnr.luoghi.node('stanza 62'))


class Regole(unittest.TestCase):
    """Le risposte senza modello (Ollama spento)."""

    def test_percorso_prima_di_partire(self):
        out = agente.rispondi_con_regole(CASA, FERMO, 'dalla cucina al bagno')
        a = out['azioni'][0]
        self.assertEqual((a['tipo'], a['partenza'], a['destinazione'], a['avvia']), ('imposta_percorso', 'cucina', 'S3', False))

    def test_sono_qui_riposiziona(self):
        out = agente.rispondi_con_regole(CASA, IN_NAV, 'sono in ufficio')
        self.assertEqual(out['azioni'], [{'tipo': 'riposiziona', 'nodo': 'S1', 'verso': None}])

    def test_sono_qui_con_direzione(self):
        out = agente.rispondi_con_regole(CASA, IN_NAV, 'sono in cucina girato verso il soggiorno')
        self.assertEqual(out['azioni'][0]['nodo'], 'cucina')
        self.assertEqual(out['azioni'][0]['verso'], 'soggiorno')

    def test_porta_con_nome(self):
        for frase in ('sto attraversando la porta del bagno ospiti', "sono alla porta dell'ufficio"):
            out = agente.rispondi(CASA, IN_NAV, frase, log=lambda *_: None)
            self.assertEqual(out['azioni'][0]['tipo'], 'riposiziona', frase)
            self.assertIn(out['azioni'][0]['nodo'], ('pB', 'pS1'), frase)

    def test_girato_verso_la_porta_non_e_una_porta_passata(self):
        out = agente.rispondi(CASA, IN_NAV, 'mi trovo nella camera da letto girata verso la porta', log=lambda *_: None)
        self.assertEqual((out['fonte'], out['azioni'][0]['tipo'], out['azioni'][0]['nodo']), ('regole', 'riposiziona', 'log'))

    def test_altri_modi_di_dire_sono_qui(self):
        for frase, nodo in (('adesso sto nel bagno', 'S3'), ('eccomi in cucina', 'cucina')):
            out = agente.rispondi(CASA, IN_NAV, frase, log=lambda *_: None)
            self.assertEqual((out['fonte'], out['azioni'][0]['tipo'], out['azioni'][0]['nodo']), ('regole', 'riposiziona', nodo), frase)

    def test_dove_sono_dalla_posizione_del_telefono(self):
        dopo = dict(IN_NAV, nodo='S1', stanza='Ufficio', sicurezza=1.0)
        for frase in ('dove sono?', 'dove mi trovo adesso?', 'in che stanza sono?'):
            out = agente.rispondi(CASA, dopo, frase, log=lambda *_: None)
            self.assertEqual((out['fonte'], out['azioni']), ('regole', []), frase)
            self.assertIn('Ufficio', out['risposta'], frase)
        out = agente.rispondi(CASA, dict(FERMO, partenza='S1'), 'dove sono?', log=lambda *_: None)
        self.assertIn('ufficio', out['risposta'])

    def test_nuova_meta_in_cammino_senza_ripartire(self):
        arrivata = dict(IN_NAV, destinazione=None, nodo='cucina', arrivato_a='cucina')
        for frase in ('portami in bagno', 'voglio andare in bagno'):
            out = agente.rispondi(CASA, arrivata, frase, log=lambda *_: None)
            self.assertEqual((out['fonte'], out['azioni']), ('regole', [{'tipo': 'cambia_destinazione', 'nodo': 'S3'}]), frase)

    def test_stato_della_persona(self):
        from orienta import utente
        agente.rispondi(CASA, dict(IN_NAV, destinazione=None, arrivato_a='cucina'), 'ciao', sessione='t-stato', log=lambda *_: None)
        self.assertIn('È arrivata in cucina', utente.utente('t-stato').testo())
        agente.rispondi(CASA, dict(IN_NAV, destinazione=None), 'sono in ufficio', sessione='t-stato', log=lambda *_: None)
        agente.rispondi(CASA, dict(IN_NAV, destinazione=None), 'portami in bagno', sessione='t-stato', log=lambda *_: None)
        t = utente.utente('t-stato').testo()
        self.assertIn('Ha detto di essere in ufficio', t)
        self.assertIn('Vuole andare in: bagno', t)

    def test_sono_qui_sempre_senza_modello(self):
        out = agente.rispondi(CASA, IN_NAV, 'sono in ufficio', log=lambda *_: None)
        self.assertEqual((out['fonte'], out['azioni'][0]['nodo']), ('regole', 'S1'))

    def test_fermati_sempre(self):
        for frase in ('fermati', 'ok basta', 'stop', 'annulla la navigazione'):
            self.assertEqual(agente.rispondi(CASA, IN_NAV, frase, log=lambda *_: None)['azioni'], [{'tipo': 'ferma'}], frase)
        self.assertNotEqual(agente.comando_certo(CASA, IN_NAV, 'non fermarti'), {'tipo': 'ferma'})

    def test_indizio_morbido(self):
        out = agente.rispondi_con_regole(CASA, IN_NAV, 'passo una porta a sinistra')
        a = out['azioni'][0]
        self.assertEqual(a['tipo'], 'osservazioni')
        self.assertEqual(a['eventi'][0]['lato'], 'sinistra')


class Strumenti(unittest.TestCase):
    """Gli strumenti chiamati direttamente (come farebbe il modello)."""

    def test_best_path_parte(self):
        t = agente.Turno(CASA, FERMO, 'portami in cucina')
        res = t.esegui('best_path', {'destinazione': 'cucina'})
        self.assertTrue(res['avviata'])
        self.assertEqual(t.azioni[0]['destinazione'], 'cucina')
        self.assertFalse(t.parla)                           # all'avvio parla già il telefono

    def test_best_path_senza_sensori(self):
        t = agente.Turno(CASA, {**FERMO, 'sensori_pronti': False}, 'portami in cucina')
        res = t.esegui('best_path', {'destinazione': 'cucina'})
        self.assertFalse(res['avviata'])
        self.assertIn('Avvia', res['nota'])

    def test_luogo_inventato(self):
        t = agente.Turno(CASA, FERMO, 'portami in piscina')
        self.assertFalse(t.esegui('best_path', {'destinazione': 'piscina'})['ok'])
        self.assertEqual(t.azioni, [])

    def test_aggiorna_non_inventa_il_luogo(self):
        t = agente.Turno(CASA, IN_NAV, 'passo una porta a destra')
        t.esegui('aggiorna_posizione', {'eventi': [{'tipo': 'porta', 'luogo': 'bagno', 'lato': 'sinistra'}]})
        ev = t.azioni[0]['eventi'][0]
        self.assertEqual(ev['luoghi'], [])                  # "bagno" non è stato detto
        self.assertEqual(ev['lato'], 'destra')              # vale il lato detto, non quello del modello

    def test_ferma(self):
        t = agente.Turno(CASA, IN_NAV, 'fermati')
        t.esegui('ferma_navigazione', {})
        self.assertEqual(t.azioni, [{'tipo': 'ferma'}])


class FrasiVere(unittest.TestCase):
    """Frasi trascritte davvero da Whisper sul telefono (debug-voce/registro.txt)."""

    def test_al_centro_del_corridoio(self):
        out = agente.rispondi(CASA, IN_NAV, 'e al centro del corridoio adesso.', log=lambda *_: None)
        self.assertEqual((out['fonte'], out['azioni'][0]['tipo'], out['azioni'][0]['nodo']), ('regole', 'riposiziona', 'corr'))

    def test_da_fermo_sono_in_portami(self):
        out = agente.rispondi(CASA, FERMO, 'sono in ufficio, porta mi camera da letto', log=lambda *_: None)
        a = out['azioni'][0]
        self.assertEqual((a['tipo'], a['partenza'], a['destinazione'], a['avvia']), ('imposta_percorso', 'S1', 'log', True))

    def test_da_fermo_sono_in(self):
        out = agente.rispondi(CASA, FERMO, 'sono in mezzo al corridoio.', log=lambda *_: None)
        self.assertEqual(out['azioni'], [{'tipo': 'imposta_partenza', 'nodo': 'corr', 'verso': None}])


class Relativa(unittest.TestCase):
    """«ho l'ufficio alle spalle», «la camera l'ho appena passata a sinistra»: tratti e verso giusti."""

    def tratti(self, frase):
        out = agente.rispondi(CASA, IN_NAV, frase, log=lambda *_: None)
        self.assertEqual(out['fonte'], 'regole', frase)
        self.assertEqual(out['azioni'][0]['tipo'], 'riposiziona_ipotesi', frase)
        return {(h['a'], h['b']) for h in out['azioni'][0]['ipotesi']}

    def test_ufficio_alle_spalle_in_corridoio(self):
        T = self.tratti("sono in mezzo al corridoio e ho lasciato l'ufficio alle spalle")
        self.assertIn(('pS1', 'corrO'), T)                   # si esce dalla porta dell'ufficio verso il corridoio
        self.assertIn(('corrO', 'corr'), T)                  # e si prosegue lungo il corridoio
        self.assertNotIn(('corrO', 'S3'), T)                 # non dentro il bagno: non è corridoio
        self.assertFalse(any(b == 'S1' for _, b in T))       # mai verso l'ufficio

    def test_camera_appena_passata_a_sinistra(self):
        T = self.tratti("la camera da letto l'ho appena passata alla mia sinistra")
        self.assertIn(('pLog', 'corrE'), T)
        self.assertFalse(any(b == 'log' for _, b in T))

    def test_davanti(self):
        T = self.tratti('ho il bagno ospiti davanti')
        self.assertTrue(all(b != 'bagno' for _, b in T))
        self.assertIn(('soggiorno', 'pB'), T)                # ci si va incontro

    def test_non_confonde_sono_in(self):
        out = agente.rispondi(CASA, IN_NAV, 'sono in cucina', log=lambda *_: None)
        self.assertEqual(out['azioni'][0]['tipo'], 'riposiziona')


class Foto(unittest.TestCase):
    def test_segna_apre_la_fotocamera(self):
        for stato in (IN_NAV, FERMO):
            for frase, nota in (("segna che qui c'è un gradino", "Qui c'è un gradino"), ('memorizza questo punto', ''),
                                ('ricordati di questo quadro', 'Questo quadro'), ('fai una foto', ''),
                                ('voglio segnalare un ostacolo in questo punto', 'Un ostacolo in questo punto'),
                                ('ho trovato un ostacolo in questo punto', 'Ho trovato un ostacolo in questo punto')):
                out = agente.rispondi(CASA, stato, frase, log=lambda *_: None)
                self.assertEqual(out['azioni'], [{'tipo': 'foto', 'nota': nota, 'nodo': None}], frase)

    def test_luogo_detto_decide_dove_va_la_foto(self):
        for frase, nodo in (("c'è un ostacolo in ufficio", 'S1'), ('segna un gradino davanti alla porta del bagno ospiti', 'pB'),
                            ('ho trovato un ostacolo in cucina', 'cucina')):
            out = agente.rispondi(CASA, IN_NAV, frase, log=lambda *_: None)
            self.assertEqual(out['azioni'][0]['tipo'], 'foto', frase)
            self.assertEqual(out['azioni'][0]['nodo'], nodo, frase)
        self.assertIn('ufficio', agente.rispondi(CASA, IN_NAV, "c'è un ostacolo in ufficio", log=lambda *_: None)['risposta'])

    def test_frasi_di_posizione_non_aprono_la_fotocamera(self):
        for frase in ('sono in cucina', 'passo una porta a destra', "ho l'ufficio alle spalle"):
            out = agente.rispondi(CASA, IN_NAV, frase, log=lambda *_: None)
            self.assertNotIn('foto', [a['tipo'] for a in out['azioni']], frase)


@unittest.skipUnless(os.environ.get('ORIENTA_TEST_MODELLO'), 'serve Ollama: ORIENTA_TEST_MODELLO=1')
class Modello(unittest.TestCase):
    """Il modello sceglie lo strumento giusto (richiede Ollama acceso)."""

    def chiedi(self, testo, stato):
        return agente.rispondi_con_modello(CASA, stato, testo, sessione=f'test-{testo}', log=lambda *_: None)

    def test_portami(self):
        self.assertEqual([a['tipo'] for a in self.chiedi('portami in cucina', FERMO)['azioni']], ['imposta_percorso'])

    def test_sono_qui(self):
        self.assertEqual([a['tipo'] for a in self.chiedi('mi trovo nella camera da letto girata verso la porta', IN_NAV)['azioni']], ['riposiziona'])

    def test_chiacchiera(self):
        self.assertEqual(self.chiedi('ciao, come stai?', FERMO)['azioni'], [])


if __name__ == '__main__':
    unittest.main()
