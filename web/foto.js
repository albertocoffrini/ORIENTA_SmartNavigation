/* Foto segnate a voce: «segna questo punto» apre la fotocamera dentro l'app; lo scatto finisce nel grafo
   (graph.photos) con posizione e direzione di vista, e il file sul Mac (dati/foto/<ambiente>/, /api/foto).
   Nella Pianta sono un livello che si accende e si spegne: icona piccola con il cono di vista,
   trascinabile; il pallino in fondo al cono cambia la direzione. */
const FOTO = { layer: !!settings.photoLayer, sel: null, stream: null, cam: null, notaT: 0 };
const fotoList = () => (graph.photos = graph.photos || []);

/* ---------- archivio sul Mac ---------- */
async function fotoCarica() {
  if (!/^https?:/.test(location.protocol)) return;
  try {
    const r = await (await fetch('api/foto?env=' + encodeURIComponent(envId), { cache: 'no-store' })).json();
    if (Array.isArray(r.foto)) { graph.photos = r.foto; saveGraph(); }
  } catch (e) { /* server spento: resta la copia nel grafo salvato sul telefono */ }
  if (FOTO.sel && !fotoList().some(p => p.id === FOTO.sel)) fotoSel(null);
  else if (FOTO.sel) fotoCard();
  fotoBtn();
  if ($('#ed').classList.contains('on')) drawEd();
}
async function fotoPost(body) {
  const r = await fetch('api/foto', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ env: envId, ...body }) });
  if (!r.ok) throw Error('api/foto ' + r.status);
  return r.json();
}
/* posizione, direzione, nota: il file non cambia */
async function fotoAggiorna(p) {
  saveGraph();
  const { file, ...meta } = p;
  try { await fotoPost({ foto: meta }); } catch (e) { setHint('Non riesco a salvare la modifica sul Mac: controlla che il server sia acceso.'); }
}

/* ---------- dove sono e dove guardo, al momento dello scatto ---------- */
function nodoVicino(x, y) {
  let best = null, bd = Infinity;
  for (const n of graph.nodes) { const d = Math.hypot(n.x - x, n.y - y); if (d < bd) { bd = d; best = n; } }
  return best;
}
function posaAdesso(luogo) {
  const s = graph.scale, L = luogo && graph.nodes.find(n => n.id === luogo);
  if (L) // luogo detto nella frase («ostacolo in ufficio»): la foto va lì; la direzione del telefono vale ancora
    return { x: L.x, y: L.y, dir: run ? Math.round(Core.norm(heading())) : null, sicurezza: null, nodo: L.id, fonte: 'detto' };
  if (run && run.est) {
    const e = run.est, x = e.x / s, y = e.y / s;
    return { x, y, dir: Math.round(Core.norm(heading())), sicurezza: +e.mass.toFixed(2), nodo: (nodoVicino(x, y) || {}).id || null, fonte: 'navigazione' };
  }
  // da fermo: il punto di partenza scelto; la direzione solo se c'è la bussola e la pianta è georeferenziata
  const n = graph.nodes.find(n => n.id === $('#sStart').value) || graph.nodes[0];
  const T = graph.geo.transform;
  const dir = T && sens.comp != null ? Math.round(Core.norm(-90 + sens.comp - T.bearingUp)) : null;
  return { x: n ? n.x : 0, y: n ? n.y : 0, dir, sicurezza: null, nodo: n ? n.id : null, fonte: 'partenza' };
}

/* ---------- fotocamera ---------- */
function camUI(stato, testo) {
  const c = $('#cam');
  c.dataset.s = stato;
  $('#camMsg').textContent = testo || '';
}
async function apriCamera(nota, luogo) {
  if (FOTO.cam) return;
  FOTO.cam = { nota: nota || '', luogo: luogo || null, posa: null };
  $('#cam').classList.add('show');
  $('#camNota').textContent = nota ? '«' + nota + '»' : '';
  $('#camPrev').removeAttribute('src');
  camUI('apro', 'Apro la fotocamera…');
  try {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw Error('niente getUserMedia');
    FOTO.stream = await navigator.mediaDevices.getUserMedia({ audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } } });
    if (!FOTO.cam) { chiudiCamera(); return; }
    const v = $('#camVideo');
    v.srcObject = FOTO.stream;
    await v.play().catch(() => {});
    camUI('pronta', 'Inquadra e scatta');
  } catch (e) {
    dbg('fotocamera non disponibile: ' + e);
    camUI('file', 'Non riesco ad aprire la fotocamera qui dentro: usa quella del telefono.');
  }
}
function fermaStream() {
  try { FOTO.stream && FOTO.stream.getTracks().forEach(t => t.stop()); } catch (e) {}
  FOTO.stream = null;
  $('#camVideo').srcObject = null;
}
function chiudiCamera() {
  fermaStream();
  FOTO.cam = null;
  $('#cam').classList.remove('show');
}
/* immagine (video o file) → JPEG ridotto; la miniatura resta nel grafo, la foto va sul Mac */
function jpeg(src, w, h, max, q) {
  const k = Math.min(1, max / Math.max(w, h)), c = document.createElement('canvas');
  c.width = Math.round(w * k); c.height = Math.round(h * k);
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', q);
}
async function scatta() {
  if (!FOTO.cam || $('#cam').dataset.s !== 'pronta') return;
  const v = $('#camVideo'), w = v.videoWidth, h = v.videoHeight;
  if (!w || !h) return;
  FOTO.cam.posa = posaAdesso(FOTO.cam.luogo);
  FOTO.cam.jpg = jpeg(v, w, h, 1600, 0.85);
  FOTO.cam.thumb = jpeg(v, w, h, 160, 0.6);
  fermaStream();
  salvaScatto();
}
/* ripiego: la fotocamera del telefono (input file); la posa la prendo al tocco, prima di uscire dall'app */
function scattaDaFile() { if (FOTO.cam) { FOTO.cam.posa = posaAdesso(FOTO.cam.luogo); $('#camFile').click(); } }
$('#camFile').onchange = async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f || !FOTO.cam) return;
  try {
    const b = await createImageBitmap(f);
    FOTO.cam.jpg = jpeg(b, b.width, b.height, 1600, 0.85);
    FOTO.cam.thumb = jpeg(b, b.width, b.height, 160, 0.6);
    salvaScatto();
  } catch (err) { camUI('file', 'Non riesco a leggere la foto, riprova.'); }
};
async function salvaScatto() {
  const C = FOTO.cam;
  if (!C || !C.jpg) return;
  $('#camPrev').src = C.jpg;
  camUI('salvo', 'Salvo la foto…');
  const { fonte, ...posa } = C.posa;
  const p = { id: C.id || (C.id = 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)),
    ...posa, posizione: fonte, nota: C.nota, quando: new Date().toISOString(), thumb: C.thumb };
  try {
    const r = await fotoPost({ foto: p, jpg: C.jpg });
    graph.photos = [...fotoList().filter(x => x.id !== p.id), r.foto || p];
    saveGraph(); fotoBtn();
    if (run) logEv('foto', JSON.stringify({ id: p.id, nota: p.nota, x: +p.x.toFixed(2), y: +p.y.toFixed(2), dir: p.dir }));
    chiudiCamera();
    const dove = fonte === 'navigazione' ? (roomAt(p.x * graph.scale, p.y * graph.scale) || nameOf(p.nodo)) : nameOf(p.nodo);
    const t = (fonte === 'detto' ? `Foto salvata in ${dove}.` : `Foto salvata, vicino a ${dove}.`) + (p.dir == null ? ' La direzione la puoi segnare nella Pianta.' : '');
    chatLine('bot', t); say(t);
    if ($('#ed').classList.contains('on')) drawEd();
  } catch (e) {
    dbg('foto non salvata: ' + e);
    camUI('errore', 'Non riesco a salvare la foto sul Mac: controlla che il server sia acceso.');
  }
}
$('#camShot').onclick = scatta;
$('#camOpen').onclick = scattaDaFile;
$('#camRetry').onclick = salvaScatto;
$('#camClose').onclick = () => { chiudiCamera(); say('Foto annullata.'); };

/* comandi a voce mentre la fotocamera è aperta: rispondo subito, senza il Mac */
function vocePerCamera(text) {
  if (!FOTO.cam) return false;
  const t = text.toLowerCase();
  if (/\b(annulla|lascia stare|lascia perdere|chiudi|niente)\b/.test(t)) { chatLine('me', text); chiudiCamera(); say('Foto annullata.'); return true; }
  if (/\b(scatta|scatto|foto|vai|ok|okay|clic|click|fatto|adesso|ora)\b/.test(t)) {
    chatLine('me', text);
    const s = $('#cam').dataset.s;
    if (s === 'pronta') scatta(); else if (s === 'errore') salvaScatto(); else say('Tocca il pulsante per aprire la fotocamera.');
    return true;
  }
  return false;
}

/* ---------- livello Foto nella Pianta ---------- */
function fotoBtn() {
  const b = $('#bFoto');
  if (!b) return;
  b.classList.toggle('on', FOTO.layer);
  $('#bFotoSt').textContent = (FOTO.layer ? 'acceso' : 'spento') + (fotoList().length ? ` · ${fotoList().length}` : '');
}
$('#bFoto').onclick = () => {
  FOTO.layer = !FOTO.layer;
  settings.photoLayer = FOTO.layer; saveSet();
  if (!FOTO.layer) fotoSel(null);
  fotoBtn();
  setHint(FOTO.layer ? (fotoList().length ? 'Foto: tocca per vederla, trascinala per spostarla, trascina il pallino per la direzione.'
    : "Nessuna foto ancora: durante il giro di' «segna questo punto».") : '');
  drawEd();
};
const CONO = 26, FOV = 0.38; // lunghezza del cono (px) e mezza apertura (rad)
const fotoScr = p => toScr(p.x, p.y);
const maniglia = p => { const s = fotoScr(p), a = (p.dir || 0) * Math.PI / 180; return { x: s.x + Math.cos(a) * CONO, y: s.y + Math.sin(a) * CONO }; };
function drawFoto(c) {
  for (const p of fotoList()) {
    const s = fotoScr(p), on = p.id === FOTO.sel, col = on ? '#f0a500' : '#d6336c';
    if (p.dir != null) {
      const a = p.dir * Math.PI / 180;
      c.fillStyle = on ? 'rgba(240,165,0,.28)' : 'rgba(214,51,108,.22)';
      c.beginPath(); c.moveTo(s.x, s.y); c.arc(s.x, s.y, CONO, a - FOV, a + FOV); c.closePath(); c.fill();
    }
    // icona: corpo della macchina con l'obiettivo
    c.fillStyle = col; c.strokeStyle = '#fff'; c.lineWidth = 1.5;
    c.beginPath(); c.roundRect ? c.roundRect(s.x - 6, s.y - 4.5, 12, 9, 2) : c.rect(s.x - 6, s.y - 4.5, 12, 9); c.fill(); c.stroke();
    c.fillRect(s.x - 2.5, s.y - 6.5, 5, 2.5);
    c.beginPath(); c.arc(s.x, s.y, 2.4, 0, 7); c.fillStyle = '#fff'; c.fill();
    if (on) {
      const m = maniglia(p);
      c.beginPath(); c.arc(m.x, m.y, 6, 0, 7); c.fillStyle = p.dir == null ? '#999' : '#f0a500'; c.fill(); c.strokeStyle = '#fff'; c.lineWidth = 2; c.stroke();
    }
  }
}
function hitFoto(sx, sy) {
  let best = null, bd = 12;
  for (const p of fotoList()) { const s = fotoScr(p), d = Math.hypot(s.x - sx, s.y - sy); if (d < bd) { bd = d; best = p; } }
  return best;
}
const selFoto = () => fotoList().find(p => p.id === FOTO.sel) || null;
/* aggancio per il trascinamento (editor.js): prima la maniglia della foto scelta, poi le icone */
function fotoGrab(sx, sy) {
  if (!FOTO.layer) return null;
  const s = selFoto();
  if (s) { const m = maniglia(s); if (Math.hypot(m.x - sx, m.y - sy) < 14) return { foto: s, ruota: true }; }
  const p = hitFoto(sx, sy);
  return p ? { foto: p } : null;
}
function fotoDrag(g, sx, sy) {
  const p = g.foto;
  if (g.ruota) { const s = fotoScr(p); p.dir = Math.round(Math.atan2(sy - s.y, sx - s.x) * 180 / Math.PI); }
  else { const q = toImg(sx, sy); p.x = +q.x.toFixed(3); p.y = +q.y.toFixed(3); p.nodo = (nodoVicino(p.x, p.y) || {}).id || null; }
  if (FOTO.sel !== p.id) fotoSel(p); else fotoCard();
}
function fotoDrop(g) { fotoAggiorna(g.foto); }
/* tocco nella Pianta: true se ha preso una foto */
function fotoTap(sx, sy) {
  if (!FOTO.layer) return false;
  const p = hitFoto(sx, sy);
  if (!p) { if (!FOTO.sel) return false; fotoSel(null); drawEd(); return true; } // il primo tocco nel vuoto chiude solo la foto
  if (mode === 'elimina') { fotoElimina(p); return true; }
  fotoSel(p); drawEd();
  return true;
}
function fotoSel(p) {
  FOTO.sel = p ? p.id : null;
  if (p && sel) selNode(null);
  $('#fotoBox').style.display = p ? 'block' : 'none';
  if (p) {
    $('#fImg').src = p.file || p.thumb || '';
    $('#fImgA').href = p.file || p.thumb || '#';
    $('#fNota').value = p.nota || '';
    fotoCard();
  }
}
function fotoCard() {
  const p = selFoto();
  if (!p) return;
  const q = new Date(p.quando);
  $('#fDir').textContent = p.dir == null ? 'Direzione non segnata' : `Guarda verso ${Math.round(((p.dir % 360) + 360) % 360)}°`;
  $('#fInfo').textContent = [isNaN(q) ? '' : q.toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' }),
    p.nodo ? 'vicino a ' + nameOf(p.nodo) : '', p.posizione === 'detto' ? 'posizione detta a voce' : p.sicurezza != null ? `posizione sicura al ${Math.round(p.sicurezza * 100)}%` : 'posizione dal punto di partenza'].filter(Boolean).join(' · ');
  const d = p.descrizione, li = (t, a) => a && a.length ? `<span class="mut">${t}</span><ul>${a.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '';
  $('#fDesc').innerHTML = d
    ? `<b>«${esc(d.frase)}»</b>${d.ambiente ? `<div class="mut" style="margin-bottom:4px">${esc(d.ambiente)}</div>` : ''}` +
      li('Fissi', d.fissi) + li('Del momento', d.temporanei) + li('Scritte', d.scritte)
    : '<span class="mut">Descrizione in arrivo: la fa il Mac quando l\'assistente è libero (circa mezzo minuto a foto).</span>';
  $('#fRifai').style.display = d ? 'block' : 'none';
  clearTimeout(FOTO.attesaT);
  if (!d) FOTO.attesaT = setTimeout(() => { if (selFoto() === p && !p.descrizione && $('#ed').classList.contains('on')) fotoCarica(); }, 10000);
}
$('#fRifai').onclick = async () => {
  const p = selFoto();
  if (!p) return;
  try { await fotoPost({ id: p.id, rifai: true }); delete p.descrizione; saveGraph(); fotoCard(); setHint('Descrizione rimessa in coda.'); }
  catch (e) { setHint('Non riesco a chiedere la descrizione al Mac.'); }
};
async function fotoElimina(p) {
  graph.photos = fotoList().filter(x => x.id !== p.id);
  fotoSel(null); saveGraph(); fotoBtn(); drawEd();
  try { await fotoPost({ id: p.id, elimina: true }); setHint('Foto eliminata (sul Mac resta nel cestino di dati/foto).'); }
  catch (e) { setHint('Foto tolta dal telefono, ma non riesco a eliminarla sul Mac.'); }
}
const ruota = d => { const p = selFoto(); if (!p) return; p.dir = Math.round(Core.norm((p.dir == null ? 0 : p.dir) + d)); fotoCard(); drawEd(); fotoAggiorna(p); };
$('#fRotL').onclick = () => ruota(-15);
$('#fRotR').onclick = () => ruota(15);
$('#fNota').oninput = e => { const p = selFoto(); if (!p) return; p.nota = e.target.value; clearTimeout(FOTO.notaT); FOTO.notaT = setTimeout(() => fotoAggiorna(p), 600); };
$('#fNota').onkeydown = e => { if (e.key === 'Enter') e.target.blur(); };
let delArm = 0;
$('#fDel').onclick = () => {
  const p = selFoto(), b = $('#fDel');
  if (!p) return;
  if (Date.now() - delArm > 3000) { delArm = Date.now(); b.textContent = 'Tocca ancora per eliminare'; setTimeout(() => (b.textContent = 'Elimina foto'), 3000); return; }
  b.textContent = 'Elimina foto'; fotoElimina(p);
};
fotoBtn();
