/* Conversazione sul telefono.
   Il "cervello" (capire la frase, scegliere gli strumenti, Ollama) è sul Mac: orienta/agente.py.
   Qui: si manda la frase con lo stato del telefono, si eseguono le AZIONI ricevute sul filtro a
   particelle e sulla mappa, si mostra la chat. Più il microfono "a tocco" del browser. */

/* ---------- geometria dei luoghi (serve al filtro: "sono in X" diventa un vincolo sulle ipotesi) ---------- */
const mU = () => 1 / graph.scale;

function inPoly(x, y, poly) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

function distSeg(px, py, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy;
  let t = L ? ((px - a[0]) * dx + (py - a[1]) * dy) / L : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(a[0] + t * dx - px, a[1] + t * dy - py);
}

function distPoly(x, y, poly) {
  let d = Infinity;
  for (let i = 0; i < poly.length; i++) d = Math.min(d, distSeg(x, y, poly[i], poly[(i + 1) % poly.length]));
  return d;
}

/* tutte le porte (disegnate nella pianta o nodi di tipo porta), in metri */
const doorPts = () =>
  graph.plan.doors
    .map(d => [((d.a[0] + d.b[0]) / 2) * graph.scale, ((d.a[1] + d.b[1]) / 2) * graph.scale])
    .concat(graph.nodes.filter(n => n.type === 'porta').map(n => [n.x * graph.scale, n.y * graph.scale]));

/* le porte di certi luoghi */
function doorsOf(P) {
  const D = [];
  for (const p of P) {
    if (p.kind === 'room') {
      for (const d of graph.plan.doors) {
        const mx = (d.a[0] + d.b[0]) / 2, my = (d.a[1] + d.b[1]) / 2;
        if (distPoly(mx, my, p.obj.poly) < 0.5 / graph.scale) D.push([mx * graph.scale, my * graph.scale]);
      }
    } else if (p.obj.type === 'porta') D.push([p.obj.x * graph.scale, p.obj.y * graph.scale]);
  }
  return D;
}

function inPlaces(pos, P, margin) {
  const x = pos.x * mU(), y = pos.y * mU();
  return P.some(p =>
    p.kind === 'room'
      ? inPoly(x, y, p.obj.poly) || (margin > 0 && distPoly(x, y, p.obj.poly) * graph.scale < margin)
      : Math.hypot(p.obj.x * graph.scale - pos.x, p.obj.y * graph.scale - pos.y) < 1.5 + margin
  );
}

/* un'osservazione ("esco dalla cucina", "porta a destra") → predicato sulle ipotesi (posizione in metri, direzione dell'arco) */
function predicate(ev) {
  const P = ev.places || [];
  if (ev.tipo === 'sono_in' && P.length) return pos => inPlaces(pos, P, 0);
  if (ev.tipo === 'vicino_a' && P.length) return pos => inPlaces(pos, P, 1.0);
  if (ev.tipo === 'esco_da' || ev.tipo === 'entro_in') {
    const D = P.length ? doorsOf(P) : doorPts();
    if (!D.length) return P.length ? pos => inPlaces(pos, P, 1.0) : null;
    return pos => D.some(d => Math.hypot(d[0] - pos.x, d[1] - pos.y) < 1.7);
  }
  if (ev.tipo === 'porta') {
    const D = doorPts();
    return (pos, hd) =>
      D.some(d => {
        const dx = d[0] - pos.x, dy = d[1] - pos.y;
        if (Math.hypot(dx, dy) > 1.6) return false;
        if (!ev.lato) return true;
        const h = (hd * Math.PI) / 180, cr = Math.cos(h) * dy - Math.sin(h) * dx; // y verso il basso: > 0 = a destra
        return ev.lato === 'destra' ? cr > 0.1 : cr < -0.1;
      });
  }
  return null;
}

/* ipotesi nuove distribuite sul grafo dove il predicato è vero (per riposizionare) */
function seedWhere(G, pred, n) {
  const E = [], near = [];
  let tot = 0, tn = 0;
  for (const [a, es] of G.adj)
    for (const e of es) {
      E.push([a, e]);
      tot += e.len;
      const tests = [0, 0.25, 0.5, 0.75, 1].map(f => ({ a, b: e.to, d: e.len * f, k: 1, ho: 0, wait: false, lt: -99, w: 1 }));
      if (tests.some(p => pred(p))) { near.push([a, e]); tn += e.len; }
    }
  const pool = near.length ? near : E, T = near.length ? tn : tot, out = [];
  for (let k = 0; k < n * 40 && out.length < n; k++) {
    let r = Math.random() * T, i = 0;
    while (r > pool[i][1].len && i < pool.length - 1) { r -= pool[i][1].len; i++; }
    const [a, e] = pool[i];
    const p = { a, b: e.to, d: Math.random() * e.len, w: 1, k: 1 + 0.1 * Core.randn(), ho: 4 * Core.randn(), wait: false, lt: -99 };
    if (pred(p)) out.push(p);
  }
  return out;
}

/* osservazioni morbide: pesano le ipotesi compatibili (rel = quanto mi fido) */
function applyEvents(evs, rel) {
  if (!run) return 0;
  const G = run.G;
  let used = 0;
  for (const ev of evs) {
    const pr = predicate(ev);
    if (!pr) continue;
    used++;
    const test = p => { const r = pr(Core.ppos(G, p), Core.E(G, p.a, p.b).hd); return ev.neg ? !r : r; };
    let y = 0;
    for (const p of run.P) if (test(p)) y += p.w;
    if (y < 0.05 && !ev.neg) { // nessuna ipotesi compatibile: ne creo di nuove dove l'osservazione è vera
      const fresh = seedWhere(G, test, Math.round(run.P.length * 0.6));
      if (fresh.length) {
        run.P.sort((a, b) => a.w - b.w);
        run.P.splice(0, fresh.length, ...fresh);
        const w = 1 / run.P.length;
        run.P.forEach(p => (p.w = w));
      }
    }
    for (const p of run.P) p.w *= test(p) ? rel : 1 - rel;
    Core.normalize(run.P);
    run.P = Core.resample(run.P);
    run.log.events.push({ t: nowS(), type: 'osservazione',
      text: JSON.stringify({ tipo: ev.tipo, luogo: (ev.places || []).map(p => p.name), lato: ev.lato || '', neg: !!ev.neg, y: +y.toFixed(2) }) });
  }
  if (used) { run.est = Core.estimate(G, run.P); guide(run.est); drawNav(); status(); }
  return used;
}

/* "sono qui": l'utente è esattamente su quel nodo; con "girato verso Y" anche la direzione */
function edgeToward(G, node, target) {
  if (!target || target === node) return null;
  const A = Core.nodeM(G, node), T = Core.nodeM(G, target), want = (Math.atan2(T.y - A.y, T.x - A.x) * 180) / Math.PI;
  let best = null, bd = 1e9;
  for (const e of G.adj.get(node) || []) { const d = Math.abs(Core.norm(e.hd - want)); if (d < bd) { bd = d; best = e; } }
  return best;
}

function relocate(node, face) {
  if (!run || !node || !(run.G.adj.get(node) || []).length) return null;
  const G = run.G;
  let e = edgeToward(G, node, face);
  const turned = !!e;
  if (!e) { // direzione non detta: tengo quella attuale del telefono
    const h = heading();
    let bd = 1e9;
    for (const x of G.adj.get(node)) { const d = Math.abs(Core.norm(x.hd - h)); if (d < bd) { bd = d; e = x; } }
  }
  if (turned) run.corr += Core.norm(e.hd - heading()); // allineo la direzione del telefono a quella detta
  run.P = Core.init(G, node, e.to);
  run.est = Core.estimate(G, run.P);
  run.ann = new Set();
  run.arrived = false;
  run.lastAsk = run.idx;
  logEv('riposiziona', nameOf(node) + (turned ? ' verso ' + nameOf(face) : ''));
  guide(run.est); nfit = false; drawNav(); status();
  return true;
}

/* "ho l'ufficio alle spalle": le ipotesi vanno sui tratti indicati (cammino da a verso b, tra d0 e d1 metri da a);
   se tutti vanno nello stesso verso, riallineo anche la direzione del telefono */
function relocateOn(tratti, direzione) {
  if (!run || !tratti || !tratti.length) return null;
  const G = run.G, ok = tratti.filter(t => Core.E(G, t.a, t.b));
  if (!ok.length) return null;
  const tot = ok.reduce((s, t) => s + Math.max(0.05, t.w), 0), N = run.P.length || 300, P = [];
  for (let i = 0; i < N; i++) {
    let r = Math.random() * tot, t = ok[0];
    for (const x of ok) { r -= Math.max(0.05, x.w); if (r <= 0) { t = x; break; } }
    P.push({ a: t.a, b: t.b, d: t.d0 + Math.random() * (t.d1 - t.d0), w: 1 / N, k: 1 + 0.1 * Core.randn(), ho: 6 * Core.randn(), wait: false, lt: -99 });
  }
  if (direzione != null) run.corr += Core.norm(direzione - heading());
  run.P = P;
  run.est = Core.estimate(G, run.P);
  run.ann = new Set();
  run.arrived = false;
  run.lastAsk = run.idx;
  logEv('riposiziona', `${ok.length} tratti` + (direzione != null ? `, direzione ${Math.round(direzione)}°` : ''));
  guide(run.est); drawNav(); status();
  return true;
}

function roomAt(x, y) {
  const r = graph.plan.rooms.find(r => r.name && inPoly(x * mU(), y * mU(), r.poly));
  return r ? r.name : null;
}

/* nomi dei luoghi (per aiutare Whisper a capirli) */
const nomiLuoghi = () =>
  [...new Set([...graph.plan.rooms.map(r => r.name), ...graph.nodes.filter(n => !generic(n)).map(n => n.name)].filter(Boolean))];

/* ---------- impostazione del percorso nelle tendine in alto ---------- */
function setRoute(S, D, F) {
  [S, D].forEach(id => id && picked.add(id));
  fillSelects();
  if (S) $('#sStart').value = S;
  $('#sDest').value = D;
  fillFace(true);
  const s0 = $('#sStart').value, G = Core.build(graph);
  const e = F && s0 ? edgeToward(G, s0, F) : null;
  if (e) $('#sFace').value = e.to;
  faceText(); drawNav();
  return `Da ${nameOf(s0)}, girato verso ${towardName(s0, $('#sFace').value, G)}, fino a ${nameOf(D)}.`;
}

/* ---------- chat ---------- */
function chatLine(who, text) {
  const c = $('#chat');
  if (!c) return;
  const d = document.createElement('div');
  d.className = who; d.textContent = text; c.append(d);
  while (c.children.length > 6) c.firstChild.remove();
  if (run) run.log.events.push({ t: nowS(), type: who === 'me' ? 'utente' : 'risposta', text });
}

/* ---------- dialogo con il cervello sul Mac (orienta/agente.py) ---------- */
const LLM = { ok: false, model: null, checked: false };
async function llmCheck() {
  LLM.checked = true;
  if (!/^https?:/.test(location.protocol)) { LLM.ok = false; LLM.why = 'pagina aperta come file'; }
  else try { const r = await (await fetch('api/llm', { cache: 'no-store' })).json(); LLM.ok = !!r.ok; LLM.model = r.model; LLM.why = r.error; }
  catch (e) { LLM.ok = false; LLM.why = 'server non attivo (avvia ./avvia-telefono.sh)'; }
  const el = $('#llmInfo');
  if (el) el.innerHTML = LLM.ok ? `Assistente: <b>${esc(LLM.model)}</b> pronto. Capisce anche frasi libere.`
    : `Assistente IA non collegato (${esc(LLM.why || '')}). Uso solo le frasi tipiche.`;
}

const AG = { dopo: [], busy: false, sessione: Math.random().toString(36).slice(2), mondoInviato: null, tm: 0 };
const sensorsReady = () => settings.sim || sens.nMot > 0;

/* il grafo in forma compatta: il server lo tiene in memoria finché non cambia */
function mondo() {
  return {
    id: envId, title: envOf(envId).title, scale: graph.scale,
    nodes: graph.nodes.map(n => ({ id: n.id, name: n.name, type: n.type, x: n.x, y: n.y })),
    edges: graph.edges,
    rooms: graph.plan.rooms.filter(r => r.name).map(r => ({ name: r.name, poly: r.poly, label: r.label }))
  };
}
function impronta(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }

/* la fotografia dello stato che il cervello usa per decidere */
function statoTelefono() {
  const s = { navigazione: !!run, sensori_pronti: sensorsReady(), partenza: $('#sStart').value || null,
    destinazione: run ? run.dest : $('#sDest').value || null };
  if (run && run.est) {
    const e = run.est;
    Object.assign(s, { nodo: e.b, stanza: roomAt(e.x, e.y), sicurezza: +e.mass.toFixed(2), passi: run.idx, arrivato_a: run.arrivedAt || null });
    const r = run.dest && Core.route(run.G, e.b, run.dest);
    if (r) s.percorso = [...new Set(r.path.map(id => graph.nodes.find(n => n.id === id)).filter(n => n && !generic(n)).map(n => n.name))];
    const m = run.dest && maneuvers(run.G, e);
    if (m) {
      s.metri_rimanenti = Math.round(m.total);
      if (m.list[0]) s.prossima_svolta = `tra circa ${Math.round(m.list[0].dist)} metri ${m.list[0].tt}`;
    }
  }
  return s;
}

/* manda una frase a /api/agente (o /api/regole); il grafo va solo la prima volta o quando cambia.
   Con onEv la risposta arriva a pezzi (una riga JSON per azione o frase, mentre il modello scrive): onEv riceve ogni pezzo,
   la funzione ritorna la risposta completa. */
async function chiediAlMac(percorso, testo, extra = {}, onEv = null) {
  const M = mondo(), mid = envId + '-' + impronta(JSON.stringify(M));
  const base = { sessione: AG.sessione, testo, mondo_id: mid, ...extra };
  const post = b => fetch(percorso, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b),
    signal: AbortSignal.timeout ? AbortSignal.timeout(60000) : undefined });
  let r = await post(AG.mondoInviato === mid ? base : { ...base, mondo: M });
  if (r.status === 409) r = await post({ ...base, mondo: M }); // il server si era riavviato
  if (!r.ok) throw Error(percorso + ' ' + r.status);
  AG.mondoInviato = mid;
  if (!onEv || !/ndjson/.test(r.headers.get('Content-Type') || '')) {
    const o = await r.json();
    if (onEv) { if (o.azioni && o.azioni.length) await onEv({ azioni: o.azioni }); if (o.parla !== false) await onEv({ frase: o.risposta }); }
    return o;
  }
  const rd = r.body.getReader(), dec = new TextDecoder();
  let buf = '', fine = null;
  for (;;) {
    const { value, done } = await rd.read();
    buf += done ? '' : dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const riga = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!riga) continue;
      const ev = JSON.parse(riga);
      if (ev.fine) fine = ev.fine; else await onEv(ev);
    }
    if (done) break;
  }
  if (!fine) throw Error('risposta interrotta');
  return fine;
}

/* un luogo come lo indica il server → oggetto della pianta */
function luogoDa(ref) {
  if (ref.kind === 'room') { const o = graph.plan.rooms.find(x => x.name === ref.name); return o && { kind: 'room', name: o.name, obj: o }; }
  const n = graph.nodes.find(x => x.id === ref.id);
  return n && { kind: 'node', name: n.name, obj: n };
}

/* esegue le azioni decise dal cervello; true se ha fatto partire la navigazione (che parla da sé) */
async function eseguiAzioni(azioni) {
  let avviata = false;
  for (const a of azioni || []) {
    if (a.tipo === 'imposta_percorso') {
      const t = setRoute(a.partenza, a.destinazione, a.verso);
      if (a.avvia && sensorsReady() && !run) { await startRun(); avviata = !!run; }
      if (!run) {
        $('#bRun').classList.add('pulse');
        $('#routeLive').innerHTML = `✓ ${esc(t)} <b>Tocca Avvia per partire.</b>`;
        $('#routeLive').style.display = 'block';
      }
    } else if (a.tipo === 'cambia_destinazione' && run) {
      Object.assign(run, { dest: a.nodo, ann: new Set(), arrived: false, arrivedAt: null });
      run.log.dest = a.nodo;
      logEv('nuova_destinazione', nameOf(a.nodo));
      if (![...$('#sDest').options].some(o => o.value === a.nodo)) { picked.add(a.nodo); fillSelects(); }
      $('#sDest').value = a.nodo;
      AG.dopo.push(() => run && guide(run.est)); drawNav();
    } else if (a.tipo === 'riposiziona') {
      relocate(a.nodo, a.verso);
    } else if (a.tipo === 'riposiziona_ipotesi' && run) {
      relocateOn(a.ipotesi, a.direzione);
    } else if (a.tipo === 'imposta_partenza' && !run) {
      fillSelects();
      $('#sStart').value = a.nodo;
      fillFace(true);
      const e = a.verso && edgeToward(Core.build(graph), a.nodo, a.verso);
      if (e) $('#sFace').value = e.to;
      faceText(); drawNav();
    } else if (a.tipo === 'osservazioni' && run) {
      const evs = a.eventi.map(e => ({ tipo: e.tipo, lato: e.lato, neg: e.neg, places: e.luoghi.map(luogoDa).filter(Boolean) }));
      applyEvents(evs, a.affidabilita || 0.8);
    } else if (a.tipo === 'ferma' && run) {
      stopRun();
    } else if (a.tipo === 'foto') {
      apriCamera(a.nota, a.nodo);
    }
  }
  return avviata;
}

/* punto d'ingresso di ogni frase, scritta o detta */
async function handleUtterance(text) {
  text = String(text || '').trim();
  if (!text) return;
  if (vocePerCamera(text)) return; // fotocamera aperta: «scatta», «annulla»
  // risposta a una domanda del sistema ("Sei in cucina?"): immediata, senza il Mac
  if (run && run.q) {
    const t = text.toLowerCase();
    if (/\bnon so\b/.test(t)) { chatLine('me', text); return answerQ('dk'); }
    if (/^(si|sì|certo|esatto|giusto|confermo)\b/.test(t)) { chatLine('me', text); return answerQ('yes'); }
    if (/^no\b/.test(t)) { chatLine('me', text); return answerQ('no'); }
  }
  if (AG.busy) { dbg('ignorato (assistente occupato): ' + text); return; }
  chatLine('me', text);
  AG.busy = true; HF.busyT = performance.now(); conv.state('penso');
  try {
    AG.dopo = [];
    // le azioni si eseguono appena arrivano, le frasi si dicono mentre il modello scrive le successive
    let avviata = false, detto = '';
    const live = $('#vLive');
    const o = await chiediAlMac('api/agente', text, { stato: statoTelefono(), stream: true }, async ev => {
      if (ev.azioni) { if (await eseguiAzioni(ev.azioni)) avviata = true; }
      if (ev.frase) {
        if (!detto) conv.state();
        detto += (detto ? ' ' : '') + ev.frase;
        if (!avviata) say(ev.frase);   // se è partita la guida, il percorso lo annuncia lei
        if (live) { live.textContent = detto; live.style.display = 'block'; clearTimeout(AG.tm); }
      }
    });
    if (run) logEv('assistente', `${o.fonte}: ${JSON.stringify(o.azioni)}`);
    if (detto || o.risposta) chatLine('bot', detto || o.risposta);
    AG.dopo.splice(0).forEach(f => f());   // es. la prima indicazione verso la nuova meta, dopo la risposta
    if (live && detto) AG.tm = setTimeout(() => (live.style.display = 'none'), 7000);
  } catch (e) {
    dbg('errore assistente ' + e);
    const a = 'Non riesco a parlare con Orienta sul Mac: controlla che il server sia acceso.';
    chatLine('bot', a); say(a);
  } finally { AG.busy = false; conv.state(); }
}

/* ---------- microfono "a tocco" del browser (ripiego quando Whisper sul Mac non c'è) ---------- */
const conv = { on: false, rec: null, tap: false, heard: false,
  state(s) {
    const f = $('#vFab'); if (f) f.classList.toggle('on', this.on);
    const b = $('#bMic'); if (!b) return;
    b.classList.toggle('on', this.on);
    b.querySelector('span').textContent = s === 'penso' ? 'Sto pensando…' : this.on ? 'Ti ascolto… (tocca per fermare)' : 'Tocca e parla';
  } };
const SRec = window.SpeechRecognition || window.webkitSpeechRecognition;
const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
function setMic(on) { $$('.micbtn').forEach(b => b.classList.toggle('on', on)); const f = $('#vFab'); if (f) f.classList.toggle('on', !!on || conv.on); }

/* un ascolto per tocco: mostra le parole mentre parli, poi passa il testo a cb */
function listenOnce(cb, live) {
  const show = t => { if (live) { live.textContent = t; live.style.display = t ? 'block' : 'none'; } };
  if (!SRec) { msg('Questo browser non riconosce la voce: usa il campo di testo con il microfono della tastiera.'); return; }
  if (conv.rec) { try { conv.rec.abort(); } catch (e) {} conv.rec = null; }
  try { speechSynthesis.cancel(); ttsAudio.pause(); } catch (e) {}
  const r = new SRec();
  r.lang = 'it-IT'; r.interimResults = true; r.continuous = false; r.maxAlternatives = 1;
  let done = false, last = '';
  r.onstart = () => show('Parla ora…');
  r.onresult = e => { const res = e.results[e.results.length - 1]; last = res[0].transcript; show('«' + last + '»'); if (res.isFinal && !done) { done = true; show(''); cb(last); } };
  r.onerror = e => { if (done) return; done = true; show(''); if (e.error !== 'aborted') msg(recWhy(e.error)); };
  r.onend = () => { conv.rec = null; setMic(false); if (!done) { done = true; show(''); if (last) cb(last); else msg(recWhy('no-speech')); } };
  conv.rec = r; setMic(true); show('Attendo il microfono…');
  try { r.start(); } catch (e) { conv.rec = null; setMic(false); show(''); msg('Non riesco ad avviare il microfono, riprova.'); }
}
const STANDALONE = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
function recWhy(err) {
  return ({
    'service-not-allowed': 'Riconoscimento vocale non disponibile: su iPhone attiva Impostazioni → Generali → Tastiera → Abilita dettatura' +
      (STANDALONE ? ", e apri la pagina in Safari, non dall'icona sulla Home" : '') + '.',
    'not-allowed': 'Microfono non consentito: in Safari tocca «aA» → Impostazioni sito web → Microfono → Consenti.',
    'audio-capture': "Il microfono è occupato da un'altra app.",
    network: 'Il riconoscimento vocale non raggiunge internet.',
    'no-speech': 'Non ho sentito niente: parla subito dopo il tocco, vicino al telefono.'
  })[err] || 'Riconoscimento vocale non riuscito (' + err + ').';
}
/* ascolto continuo col riconoscimento del browser (solo dove il browser lo permette, non su iPhone) */
function recOnce() {
  if (!SRec || conv.rec) return;
  const r = new SRec();
  r.lang = 'it-IT'; r.interimResults = false; r.maxAlternatives = 1; r.continuous = false;
  r.onresult = e => { conv.heard = true; handleUtterance(e.results[0][0].transcript); };
  r.onerror = e => {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
      if (conv.heard) { conv.tap = true; conv.state(); } else { conv.on = false; conv.state(); msg(recWhy(e.error)); }
    } else if (e.error === 'audio-capture' || e.error === 'network') msg(recWhy(e.error));
  };
  r.onend = () => { conv.rec = null; if (conv.on && !conv.tap && run) setTimeout(recLoop, 250); };
  conv.rec = r;
  try { r.start(); } catch (e) { conv.rec = null; }
}
function recLoop() {
  if (!conv.on || !run || conv.tap) return;
  if (speechSynthesis.speaking || speechSynthesis.pending || ttsPlaying()) { setTimeout(recLoop, 300); return; }
  recOnce();
}
function convStart() { if (!SRec) { msg('Questo browser non riconosce la voce: scrivi nel campo qui sotto.'); return; } conv.on = true; conv.tap = false; conv.state(); recOnce(); }
function convStop() { conv.on = false; try { conv.rec && conv.rec.abort(); } catch (e) {} conv.rec = null; conv.state(); }
function pauseRec() { if (conv.rec) { try { conv.rec.abort(); } catch (e) {} } }
