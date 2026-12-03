/* Conversazione: luoghi, frasi → osservazioni sulla posizione, assistente con strumenti, chat. */
/* ---------- conversazione: frasi dette a voce → osservazioni sulla posizione ---------- */
const NRM=t=>String(t||'').normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase().replace(/[^a-z0-9 ]+/g,' ').replace(/\s+/g,' ').trim();
const STOPW=new Set('di del della dello dei degli delle il lo la i gli le l un una uno e a al alla allo ai alle in nel nella nello nei negli nelle da dal dalla dallo dai dalle su sul sulla sullo per con verso mio mia porta stanza'.split(' '));
const SYN={cucina:['cucina','cottura','soggiorno'],cottura:['cottura','soggiorno'],salotto:['soggiorno'],sala:['soggiorno'],studio:['ufficio'],matrimoniale:['letto'],
 corridoio:['corridoio','disimpegno'],disimpegno:['disimpegno','corridoio'],terrazza:['terrazzo'],balcone:['terrazzino','loggia'],soffitta:['sottotetto'],
 ripostiglio:['lavanderia'],lavatrice:['lavanderia'],scala:['scale'],ascensore:['ascensore'],entrata:['ingresso']};
const toks=t=>NRM(t).split(' ').filter(w=>w&&!STOPW.has(w));
const expand=ws=>{const o=new Set();for(const w of ws){o.add(w);for(const s of SYN[w]||[])o.add(s);if(w.endsWith('i')||w.endsWith('e'))o.add(w.slice(0,-1)+'o');}return o;};
function places(){const out=[];
 for(const r of graph.plan.rooms)if(r.name)out.push({kind:'room',name:r.name,t:toks(r.name),obj:r});
 for(const n of graph.nodes)if(n.name&&!/^n\d+$/.test(n.name))out.push({kind:'node',name:n.name,t:toks(n.name),obj:n});
 return out.filter(p=>p.t.length);}
/* luoghi citati nel testo: punteggio = parole del luogo presenti nel testo */
function resolvePlace(text){const T=expand(toks(text));let best=0,res=[];
 for(const p of places()){const hit=p.t.filter(w=>T.has(w)).length;if(!hit)continue;const sc=hit/p.t.length+0.01*hit;if(sc>best+1e-9){best=sc;res=[p];}else if(Math.abs(sc-best)<1e-9)res.push(p);}
 return best>=0.5?res:[];}
/* da un luogo al nodo del grafo (stanza: il nodo dentro la stanza, preferibilmente di tipo stanza) */
function placeNode(P,text){const G=Core.build(graph),ok=n=>G.adj.get(n.id)&&G.adj.get(n.id).length,door=/\bport[ae]\b/.test(NRM(text||''));
 const nodes=P.filter(p=>p.kind==='node'&&ok(p.obj)).sort((a,b)=>((a.obj.type==='porta')!==door)-((b.obj.type==='porta')!==door)||(b.obj.type==='stanza')-(a.obj.type==='stanza'));
 if(nodes.length&&(nodes[0].obj.type==='porta')===door)return nodes[0].obj.id;
 if(nodes.length&&!P.some(p=>p.kind==='room'))return nodes[0].obj.id;
 for(const p of P)if(p.kind==='room'){const inn=graph.nodes.filter(n=>ok(n)&&inPoly(n.x,n.y,p.obj.poly)).sort((a,b)=>(b.type==='stanza')-(a.type==='stanza')||generic(a)-generic(b));if(inn.length)return inn[0].id;
  const [lx,ly]=p.obj.label;let best=null,bd=1e9;for(const n of graph.nodes){if(!ok(n))continue;const d=Math.hypot(n.x-lx,n.y-ly);if(d<bd){bd=d;best=n;}}if(best)return best.id;}
 return null;}
const mU=()=>1/graph.scale;
function inPoly(x,y,poly){let c=false;for(let i=0,j=poly.length-1;i<poly.length;j=i++){const [xi,yi]=poly[i],[xj,yj]=poly[j];if((yi>y)!==(yj>y)&&x<(xj-xi)*(y-yi)/(yj-yi)+xi)c=!c;}return c;}
function distSeg(px,py,a,b){const dx=b[0]-a[0],dy=b[1]-a[1],L=dx*dx+dy*dy;let t=L?((px-a[0])*dx+(py-a[1])*dy)/L:0;t=Math.max(0,Math.min(1,t));return Math.hypot(a[0]+t*dx-px,a[1]+t*dy-py);}
function distPoly(x,y,poly){let d=Infinity;for(let i=0;i<poly.length;i++)d=Math.min(d,distSeg(x,y,poly[i],poly[(i+1)%poly.length]));return d;}
const doorPts=()=>graph.plan.doors.map(d=>[(d.a[0]+d.b[0])/2*graph.scale,(d.a[1]+d.b[1])/2*graph.scale]).concat(graph.nodes.filter(n=>n.type==='porta').map(n=>[n.x*graph.scale,n.y*graph.scale]));
function doorsOf(P){const D=[];
 for(const p of P){if(p.kind==='room'){for(const d of graph.plan.doors){const mx=(d.a[0]+d.b[0])/2,my=(d.a[1]+d.b[1])/2;if(distPoly(mx,my,p.obj.poly)<0.5/graph.scale)D.push([mx*graph.scale,my*graph.scale]);}}
  else if(p.obj.type==='porta')D.push([p.obj.x*graph.scale,p.obj.y*graph.scale]);}
 return D;}
function inPlaces(pos,P,margin){const x=pos.x*mU(),y=pos.y*mU();
 return P.some(p=>p.kind==='room'?(inPoly(x,y,p.obj.poly)||(margin>0&&distPoly(x,y,p.obj.poly)*graph.scale<margin)):Math.hypot(p.obj.x*graph.scale-pos.x,p.obj.y*graph.scale-pos.y)<1.5+margin);}
/* trasforma un evento in un predicato sulle ipotesi (posizione in metri, direzione dell'arco) */
function predicate(ev){
 const P=ev.places||[];
 if(ev.tipo==='sono_in'&&P.length)return (pos)=>inPlaces(pos,P,0);
 if(ev.tipo==='vicino_a'&&P.length)return (pos)=>inPlaces(pos,P,1.0);
 if(ev.tipo==='esco_da'||ev.tipo==='entro_in'){const D=P.length?doorsOf(P):doorPts();
  if(!D.length)return P.length?(pos)=>inPlaces(pos,P,1.0):null;return (pos)=>D.some(d=>Math.hypot(d[0]-pos.x,d[1]-pos.y)<1.7);}
 if(ev.tipo==='porta'){const D=doorPts();return (pos,hd)=>D.some(d=>{const dx=d[0]-pos.x,dy=d[1]-pos.y;if(Math.hypot(dx,dy)>1.6)return false;if(!ev.lato)return true;
  const h=hd*Math.PI/180,cr=Math.cos(h)*dy-Math.sin(h)*dx;return ev.lato==='destra'?cr>0.1:cr<-0.1;});}   // y verso il basso: prodotto vettoriale > 0 = a destra
 return null;}
/* ipotesi nuove distribuite sul grafo dove il predicato è vero (per riposizionare) */
function seedWhere(G,pred,n){const E=[],near=[];let tot=0,tn=0;
 for(const [a,es] of G.adj)for(const e of es){E.push([a,e]);tot+=e.len;
  const tests=[0,0.25,0.5,0.75,1].map(f=>({a,b:e.to,d:e.len*f,k:1,ho:0,wait:false,lt:-99,w:1}));
  if(tests.some(p=>pred(p))){near.push([a,e]);tn+=e.len;}}
 const pool=near.length?near:E,T=near.length?tn:tot,out=[];
 for(let k=0;k<n*40&&out.length<n;k++){let r=Math.random()*T,i=0;while(r>pool[i][1].len&&i<pool.length-1){r-=pool[i][1].len;i++;}
  const [a,e]=pool[i],p={a,b:e.to,d:Math.random()*e.len,w:1,k:1+0.1*Core.randn(),ho:4*Core.randn(),wait:false,lt:-99};if(pred(p))out.push(p);}
 return out;}
function applyEvents(evs,rel){if(!run)return 0;const G=run.G;let used=0;
 for(const ev of evs){const pr=predicate(ev);if(!pr)continue;used++;
  const test=p=>{const r=pr(Core.ppos(G,p),Core.E(G,p.a,p.b).hd);return ev.neg?!r:r;};
  let y=0;for(const p of run.P)if(test(p))y+=p.w;
  if(y<0.05&&!ev.neg){const fresh=seedWhere(G,test,Math.round(run.P.length*0.6));   // nessuna ipotesi compatibile: riposiziono
   if(fresh.length){run.P.sort((a,b)=>a.w-b.w);run.P.splice(0,fresh.length,...fresh);const w=1/run.P.length;run.P.forEach(p=>p.w=w);}}
  for(const p of run.P)p.w*=test(p)?rel:1-rel;Core.normalize(run.P);run.P=Core.resample(run.P);
  run.log.events.push({t:nowS(),type:'osservazione',text:JSON.stringify({tipo:ev.tipo,luogo:(ev.places||[]).map(p=>p.name),lato:ev.lato||'',neg:!!ev.neg,y:+y.toFixed(2)})});}
 if(used){run.est=Core.estimate(G,run.P);guide(run.est);drawNav();status();}
 return used;}
/* "sono qui": metto l'utente esattamente su quel punto; con "girato verso Y" anche la direzione */
function edgeToward(G,node,target){if(!target||target===node)return null;const A=Core.nodeM(G,node),T=Core.nodeM(G,target),want=Math.atan2(T.y-A.y,T.x-A.x)*180/Math.PI;
 let best=null,bd=1e9;for(const e of G.adj.get(node)||[]){const d=Math.abs(Core.norm(e.hd-want));if(d<bd){bd=d;best=e;}}return best;}
function relocate(node,face){if(!run||!node||!(run.G.adj.get(node)||[]).length)return null;const G=run.G;
 let e=edgeToward(G,node,face),turned=!!e;
 if(!e){const h=heading();let bd=1e9;for(const x of G.adj.get(node)){const d=Math.abs(Core.norm(x.hd-h));if(d<bd){bd=d;e=x;}}}   // direzione non detta: tengo quella attuale
 if(turned)run.corr+=Core.norm(e.hd-heading());   // allineo la direzione del telefono a quella detta
 run.P=Core.init(G,node,e.to);run.est=Core.estimate(G,run.P);run.ann=new Set();run.arrived=false;run.lastAsk=run.idx;
 logEv('riposiziona',nameOf(node)+(turned?' verso '+nameOf(face):''));guide(run.est);nfit=false;drawNav();status();
 return {posizione:nameOf(node),girato_verso:towardName(node,e.to,G),direzione_impostata:turned};}
function roomAt(x,y){const r=graph.plan.rooms.find(r=>r.name&&inPoly(x*mU(),y*mU(),r.poly));return r?r.name:null;}
/* interprete a regole: frasi tipiche, istantaneo e senza modello */
function parseRules(text){const t=' '+NRM(text)+' ',ev=[],raw=String(text||'').split(/[,.;:!?]+/).map(x=>NRM(x)).join(' , ');
 if(/\b(vado|andando|devo andare|voglio andare|verso)\b/.test(t)&&!/\b(sono|esco|entro|porta)\b/.test(t))return ev;
 for(let c of raw.split(/,|\bma\b|\bpoi\b|\be (?=(?:sono|esco|entro|sto|ho|passo|mi)\b)/)){if(!c||!c.trim())continue;c=' '+c+' ';const neg=/\bnon\b/.test(c);let m;
  if(m=c.match(/\b(esco|sto uscendo|uscendo|uscito|uscita|esci)\b(.*)/)){ev.push({tipo:'esco_da',luogo:m[2],neg:false});continue;}
  if(m=c.match(/\b(entro|sto entrando|entrando|entrato|entrata)\b(.*)/)){ev.push({tipo:'entro_in',luogo:m[2],neg:false});continue;}
  if(/\bport[ae]\b/.test(c)){const lato=/\bdestr/.test(c)?'destra':/\bsinistr/.test(c)?'sinistra':'';const pl=resolvePlace(c.replace(/\bport[ae]\b/g,''));
   if(pl.length&&/\b(davanti|vicino|accanto|fianco)\b/.test(c))ev.push({tipo:'vicino_a',luogo:c,neg});else ev.push({tipo:'porta',lato,neg:false});continue;}
  if(m=c.match(/\b(davanti|vicino|accanto|fianco)\b(.*)/)){ev.push({tipo:'vicino_a',luogo:m[2],neg});continue;}
  if(m=c.match(/\b(sono|mi trovo|siamo|arrivat[oa]|qui|qua)\b(.*)/)){if(resolvePlace(m[2]).length)ev.push({tipo:'sono_in',luogo:m[2],neg});continue;}
  if(/^\s*(in|nel|nella|sul|sulla)\b/.test(c)&&resolvePlace(c).length)ev.push({tipo:'sono_in',luogo:c,neg});}
 return ev.map(e=>({...e,places:e.luogo?resolvePlace(e.luogo):[]})).filter(e=>e.tipo==='porta'||e.tipo==='esco_da'||e.tipo==='entro_in'||e.places.length);}
/* Ollama, attraverso server.py sullo stesso indirizzo */
const LLM={ok:false,model:null,checked:false};
async function llmCheck(){LLM.checked=true;if(!/^https?:/.test(location.protocol)){LLM.ok=false;LLM.why='pagina aperta come file';return;}
 try{const r=await (await fetch('api/llm',{cache:'no-store'})).json();LLM.ok=!!r.ok;LLM.model=r.model;LLM.why=r.error;}catch(e){LLM.ok=false;LLM.why='server con Ollama non attivo (avvia python3 server.py)';}
 const el=$('#llmInfo');if(el)el.innerHTML=LLM.ok?`Assistente: <b>${esc(LLM.model)}</b> pronto. Capisce anche frasi libere.`:`Assistente IA non collegato (${esc(LLM.why||'')}). Uso solo le frasi tipiche.`;}
const LLM_SCHEMA={type:'object',properties:{eventi:{type:'array',items:{type:'object',properties:{tipo:{type:'string',enum:['sono_in','vicino_a','esco_da','entro_in','porta','nessuno']},
 luogo:{type:'string'},lato:{type:'string',enum:['destra','sinistra','']},negato:{type:'boolean'}},required:['tipo','luogo','lato','negato']}}},required:['eventi']};
function llmSystem(){const names=[...new Set(places().map(p=>p.name))];
 return `Sei il modulo che capisce le frasi di una persona che cammina in casa con un navigatore vocale.
Trasforma la frase in osservazioni sulla sua posizione. Tipi:
- sono_in: è dentro un luogo ("sono in bagno")
- vicino_a: è vicino o davanti a un luogo ("sono davanti al bagno")
- esco_da: sta uscendo da una stanza ("esco dalla cucina")
- entro_in: sta entrando in una stanza ("entro in soggiorno")
- porta: sta passando accanto o attraverso una porta; lato = destra o sinistra se lo dice, altrimenti ""
- nessuno: la frase non dice niente sulla posizione
"luogo" deve essere copiato esattamente da questo elenco, oppure "" se la frase non nomina un luogo: ${JSON.stringify(names)}
negato = true solo se dice di NON essere lì ("non sono in bagno").
Esempi:
"sto passando una porta a destra" -> {"eventi":[{"tipo":"porta","luogo":"","lato":"destra","negato":false}]}
"esco dal bagno e vado in corridoio" -> {"eventi":[{"tipo":"esco_da","luogo":"Bagno","lato":"","negato":false},{"tipo":"entro_in","luogo":"corridoio","lato":"","negato":false}]}
"ok va bene" -> {"eventi":[]}
Rispondi solo con il JSON.`;}
async function llmParse(text){
 const r=await fetch('api/llm',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({messages:[{role:'system',content:llmSystem()},{role:'user',content:text}],format:LLM_SCHEMA})});
 if(!r.ok)throw Error('llm '+r.status);const out=JSON.parse((await r.json()).content.trim().replace(/"\s*$/,''));
 const T=expand(toks(text)),t=NRM(text);
 return (out.eventi||[]).filter(e=>e&&e.tipo&&e.tipo!=='nessuno').map(e=>{
  // controllo: il luogo vale solo se le sue parole sono nella frase; lato e negazione solo se detti
  let P=e.luogo?resolvePlace(e.luogo).filter(p=>p.t.some(w=>T.has(w))):[];
  return {tipo:e.tipo,places:P,lato:/destr/.test(t)?(e.lato==='sinistra'?'':'destra'):/sinistr/.test(t)?'sinistra':'',neg:!!e.negato&&/\bnon\b/.test(t)};})
  .filter(e=>e.tipo==='porta'||e.tipo==='esco_da'||e.tipo==='entro_in'||e.places.length);}
/* chat visibile */
function chatLine(who,text){const c=$('#chat');if(!c)return;const d=document.createElement('div');d.className=who;d.textContent=text;c.append(d);while(c.children.length>6)c.firstChild.remove();
 if(run)run.log.events.push({t:nowS(),type:who==='me'?'utente':'risposta',text});}
function describe(ev){const pl=(ev.places||[]).map(p=>p.name)[0];
 return ev.tipo==='porta'?`porta${ev.lato?' a '+ev.lato:''}`:ev.tipo==='esco_da'?`esci${pl?' da '+pl:' da una stanza'}`:ev.tipo==='entro_in'?`entri${pl?' in '+pl:' in una stanza'}`:
  ev.tipo==='vicino_a'?`${ev.neg?'non ':''}vicino a ${pl}`:`${ev.neg?'non ':''}in ${pl}`;}
/* "da ingresso girato verso soggiorno al bagno" -> {start, face, dest} (nomi così come detti) */
function parseRoute(text){let t=' '+NRM(text)+' ';
 for(const nm of [...new Set(places().map(p=>NRM(p.name)))].filter(n=>n.includes(' ')).sort((a,b)=>b.length-a.length))t=t.split(' '+nm+' ').join(' '+nm.replace(/ /g,'_')+' ');
 const w=t.trim().split(' ');const R={start:[],face:[],dest:[]};let role=null;
 const START=new Set(['da','dal','dalla','dallo','dall','dai','dagli','dalle','parto','sono']),FACE=new Set(['verso','guardando','rivolto','girato','direzione','guardo']),
  DEST=new Set(['a','al','alla','allo','all','ai','agli','alle','in','nel','nella','nello','fino','portami','andare','vado','arrivare']);
 for(let i=0;i<w.length;i++){const x=w[i];
  if(START.has(x)&&!(x==='sono'&&role==='start')){role='start';continue;}
  if(FACE.has(x)){role='face';continue;}
  if(DEST.has(x)&&!(role==='face'&&R.face.length===0)&&!(role==='start'&&R.start.length===0)){role='dest';continue;}
  if(role)R[role].push(x);}
 // "vado verso il bagno": se c'è solo la direzione, è la destinazione
 if(!R.dest.length&&R.face.length){R.dest=R.face;R.face=[];}
 const j=a=>a.join(' ').replace(/_/g,' ');return {start:j(R.start),face:j(R.face),dest:j(R.dest)};}
async function llmRoute(text){const names=[...new Set(places().map(p=>p.name))];
 const sys=`Estrai da una frase un percorso dentro casa. Rispondi in JSON {"partenza":"","direzione":"","destinazione":""}. Ogni valore va copiato esattamente da questo elenco o lasciato "": ${JSON.stringify(names)}. "direzione" è il luogo verso cui la persona è girata alla partenza.`;
 const r=await fetch('api/llm',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({messages:[{role:'system',content:sys},{role:'user',content:text}],
  format:{type:'object',properties:{partenza:{type:'string'},direzione:{type:'string'},destinazione:{type:'string'}},required:['partenza','direzione','destinazione']}})});
 const o=JSON.parse((await r.json()).content);return {start:o.partenza||'',face:o.direzione||'',dest:o.destinazione||''};}
async function handleRoute(text){text=String(text||'').trim();if(!text)return;const live=$('#routeLive');
 let R=parseRoute(text),pn=t=>t?placeNode(resolvePlace(t),t):null,S=pn(R.start),D=pn(R.dest),F=pn(R.face);
 if(!D&&LLM.ok){live.textContent='Sto pensando…';live.style.display='block';try{R=await llmRoute(text);S=pn(R.start)||S;D=pn(R.dest);F=pn(R.face)||F;}catch(e){}}
 if(!D){live.textContent=`Non ho capito la destinazione in «${text}». Prova: «dall'ingresso girato verso il soggiorno al bagno».`;live.style.display='block';say('Non ho capito dove vuoi andare.');return;}
 const t=setRoute(S,D,F);
 live.innerHTML=`✓ ${esc(t)} <b>Tocca Avvia per partire.</b>`;live.style.display='block';$('#bRun').classList.add('pulse');
 say(`Ho impostato: ${t} Tocca Avvia per partire.`);}
function setRoute(S,D,F){
 [S,D].forEach(id=>id&&picked.add(id));fillSelects();
 if(S)$('#sStart').value=S;$('#sDest').value=D;fillFace(true);
 const s0=$('#sStart').value,G=Core.build(graph);
 if(F&&s0){const A=Core.nodeM(G,s0),T=Core.nodeM(G,F),want=Math.atan2(T.y-A.y,T.x-A.x)*180/Math.PI;let best=null,bd=1e9;
  for(const e of G.adj.get(s0)||[]){const d=Math.abs(Core.norm(e.hd-want));if(d<bd){bd=d;best=e.to;}}if(best)$('#sFace').value=best;}
 faceText();drawNav();
 return `Da ${nameOf(s0)}, girato verso ${towardName(s0,$('#sFace').value,G)}, fino a ${nameOf(D)}.`;}
/* ===== Assistente: chat libera con Ollama + strumenti (tool calling) ===== */
const AG={hist:[],busy:false};
const TOOLS=[
 {type:'function',function:{name:'best_path',description:"Calcola il percorso migliore e AVVIA la navigazione verso un luogo. Chiamala SOLO quando l'utente chiede esplicitamente di andare, essere portato o guidato da qualche parte (es. «portami in cucina», «voglio andare in bagno», «andiamo all'ufficio»). NON chiamarla per domande generiche o se chiede solo informazioni su un luogo.",
  parameters:{type:'object',properties:{destinazione:{type:'string',description:'Luogo di arrivo, copiato dall\'elenco dei luoghi'},partenza:{type:'string',description:'Luogo di partenza se l\'utente lo dice, altrimenti stringa vuota'},girato_verso:{type:'string',description:'Luogo verso cui l\'utente è girato alla partenza, se lo dice, altrimenti stringa vuota'}},required:['destinazione']}}},
 {type:'function',function:{name:'sono_qui',description:"L'utente dice DOVE SI TROVA ADESSO nominando un luogo: lo mette esattamente lì. Es. «sono in cucina», «sono qui alla porta del bagno», «sto attraversando la porta dell'ufficio», «sono all'ingresso girato verso il soggiorno», «mi trovo davanti alla scala». Se dice anche verso cosa è girato, riempi girato_verso.",
  parameters:{type:'object',properties:{luogo:{type:'string',description:'Dove si trova, copiato dall\'elenco dei luoghi (se parla di una porta, la porta)'},girato_verso:{type:'string',description:'Luogo verso cui è girato, se lo dice, altrimenti stringa vuota'}},required:['luogo']}}},
 {type:'function',function:{name:'aggiorna_posizione',description:"Durante la navigazione, per indizi SENZA un luogo preciso: «passo una porta a destra», «esco da una stanza», «non sono in cucina». Se l'utente nomina dove si trova usa invece sono_qui.",
  parameters:{type:'object',properties:{eventi:{type:'array',items:{type:'object',properties:{tipo:{type:'string',enum:['sono_in','vicino_a','esco_da','entro_in','porta']},luogo:{type:'string'},lato:{type:'string',enum:['destra','sinistra','']},negato:{type:'boolean'}},required:['tipo']}}},required:['eventi']}}},
 {type:'function',function:{name:'stato',description:"Dice dove si trova ora l'utente secondo i sensori, quanto è sicura la stima, la destinazione, i metri che mancano e la prossima svolta. Usala per domande come «dove sono?», «quanto manca?», «cosa devo fare adesso?».",
  parameters:{type:'object',properties:{}}}},
 {type:'function',function:{name:'ferma_navigazione',description:"Ferma la navigazione in corso. Solo se l'utente chiede di fermarsi, smettere o annullare.",parameters:{type:'object',properties:{}}}}];
function agSys(){const names=[...new Set(places().map(p=>p.name))],env=envOf(envId);
 let st='Navigazione NON in corso.';
 if(run){const e=run.est,r=e&&roomAt(e.x,e.y);st=`Navigazione in corso${run.dest?' verso '+nameOf(run.dest):''}. Posizione stimata: ${r||'non sicura'} (sicurezza ${e?Math.round(e.mass*100):0}%).`;}
 else if($('#sStart').value)st+=` Partenza impostata: ${nameOf($('#sStart').value)}.`;
 return `Sei Echo Path, un assistente vocale di navigazione a piedi in un edificio (${env?env.title:''}). Parli italiano, in modo naturale e cordiale.
Le tue risposte vengono lette ad alta voce: massimo due frasi brevi, niente elenchi, niente emoji, niente markdown.
Puoi chiacchierare e rispondere a qualsiasi domanda. Usa gli strumenti solo quando servono:
- best_path solo se l'utente vuole davvero essere portato in un luogo;
- sono_qui ogni volta che l'utente dice dove si trova nominando un luogo (anche una porta): lo riposiziona lì;
- aggiorna_posizione per indizi senza un luogo preciso (una porta a destra, esco da una stanza);
- stato per domande sulla posizione o su quanto manca;
- ferma_navigazione se chiede di fermarsi.
Luoghi dell'edificio (usa solo questi nomi, non inventarne): ${JSON.stringify(names)}
Stato attuale: ${st}`;}
function agArgs(a){if(typeof a==='string'){try{return JSON.parse(a);}catch(e){return {};}}return a||{};}
function agPlace(name,said){if(!name)return null;const P=resolvePlace(name);if(!P.length)return null;return placeNode(P,said+' '+name);}
function sensorsReady(){return settings.sim||sens.nMot>0;}
async function agTool(name,a,said){
 if(name==='best_path'){const D=agPlace(a.destinazione,said);if(!D)return {ok:false,errore:`luogo «${a.destinazione||''}» non trovato: chiedi all'utente di ripeterlo`};
  if(run){run.dest=D;run.ann=new Set();run.arrived=false;run.log.dest=D;logEv('nuova_destinazione',nameOf(D));
   const r=run.est&&Core.route(run.G,run.est.b,D);return {ok:true,avviata:true,messaggio:`Nuova destinazione ${nameOf(D)}${r?', circa '+Math.round(r.len)+' metri':''}.`};}
  const S=agPlace(a.partenza,said),F=agPlace(a.girato_verso,said);
  if(!S&&!$('#sStart').value)return {ok:false,errore:"manca la partenza: chiedi all'utente da dove parte"};
  const t=setRoute(S,D,F);
  if(sensorsReady()){await startRun();return {ok:true,avviata:!!run,percorso:t};}
  $('#bRun').classList.add('pulse');$('#routeLive').innerHTML=`✓ ${esc(t)} <b>Tocca Avvia per partire.</b>`;$('#routeLive').style.display='block';
  return {ok:true,avviata:false,percorso:t,nota:"il telefono deve dare il permesso ai sensori: di' all'utente di toccare il pulsante Avvia"};}
 if(name==='sono_qui'){const N=agPlace(a.luogo,said);if(!N)return {ok:false,errore:`luogo «${a.luogo||''}» non trovato: chiedi all'utente di ripeterlo`};
  const F=agPlace(a.girato_verso,said);
  if(!run){fillSelects();$('#sStart').value=N;fillFace(true);if(F){const e=edgeToward(Core.build(graph),N,F);if(e)$('#sFace').value=e.to;}faceText();drawNav();
   return {ok:true,navigazione:false,partenza_impostata:nameOf(N)};}
  return {ok:true,...relocate(N,F)};}
 if(name==='aggiorna_posizione'){if(!run)return {ok:false,errore:'la navigazione non è in corso'};
  const T=expand(toks(said)),t=NRM(said);
  const evs=(a.eventi||[]).filter(e=>e&&e.tipo).map(e=>({tipo:e.tipo,places:e.luogo?resolvePlace(e.luogo).filter(p=>p.t.some(w=>T.has(w))):[],
   lato:/destr/.test(t)?'destra':/sinistr/.test(t)?'sinistra':'',neg:!!e.negato&&/\bnon\b/.test(t)})).filter(e=>e.tipo==='porta'||e.tipo==='esco_da'||e.tipo==='entro_in'||e.places.length);
  if(!evs.length)return {ok:false,errore:'non ho ricavato niente di utile sulla posizione'};
  applyEvents(evs,0.78);const e=run.est;return {ok:true,capito:evs.map(describe),ora_in:e&&e.mass>0.45?roomAt(e.x,e.y):'non ancora sicuro'};}
 if(name==='stato'){if(!run)return {navigazione:false,partenza:$('#sStart').value?nameOf($('#sStart').value):null,destinazione:$('#sDest').value?nameOf($('#sDest').value):null};
  const e=run.est,out={navigazione:true,stanza:e?roomAt(e.x,e.y)||'corridoio o passaggio':null,sicurezza:e?Math.round(e.mass*100)+'%':'0%',passi:run.idx};
  if(run.dest&&e){out.destinazione=nameOf(run.dest);const m=maneuvers(run.G,e);if(m){out.metri_rimanenti=Math.round(m.total);if(m.list[0])out.prossima_svolta=`tra circa ${Math.round(m.list[0].dist)} metri ${m.list[0].tt}`;}}
  return out;}
 if(name==='ferma_navigazione'){if(!run)return {ok:false,errore:'nessuna navigazione in corso'};stopRun();return {ok:true};}
 return {ok:false,errore:'strumento sconosciuto'};}
async function agent(text){
 AG.hist.push({role:'user',content:text});AG.hist=AG.hist.slice(-10);
 const msgs=[{role:'system',content:agSys()},...AG.hist];let reply='',spoke=false;
 for(let i=0;i<4;i++){
  const ac=new AbortController(),to=setTimeout(()=>ac.abort(),30000);const r=await fetch('api/llm',{method:'POST',signal:ac.signal,headers:{'Content-Type':'application/json'},body:JSON.stringify({messages:msgs,tools:TOOLS})});clearTimeout(to);
  if(!r.ok)throw Error('llm '+r.status);const o=await r.json();
  if(o.tool_calls&&o.tool_calls.length){msgs.push({role:'assistant',content:o.content||'',tool_calls:o.tool_calls});
   for(const tc of o.tool_calls){const f=tc.function||{},res=await agTool(f.name,agArgs(f.arguments),text);
    if(run)logEv('strumento',f.name+' '+JSON.stringify(agArgs(f.arguments))+' → '+JSON.stringify(res));
    if(f.name==='best_path'&&res.avviata&&!res.messaggio)spoke=true; // startRun parla già
    msgs.push({role:'tool',tool_name:f.name,content:JSON.stringify(res)});}
   continue;}
  reply=(o.content||'').trim();break;}
 if(!reply)reply='Fatto.';
 AG.hist.push({role:'assistant',content:reply});dbg('assistente: '+reply);return {reply,spoke};}
async function handleUtterance(text){text=String(text||'').trim();if(!text)return;
 if(run&&run.q){const t=NRM(text);if(/\bnon so\b/.test(t)){chatLine('me',text);return answerQ('dk');}if(/^(si|sì|certo|esatto|giusto|confermo)\b/.test(t)){chatLine('me',text);return answerQ('yes');}if(/^no\b/.test(t)){chatLine('me',text);return answerQ('no');}}
 if(!LLM.checked)await llmCheck();
 if(LLM.ok&&AG.busy){dbg('ignorato (assistente occupato): '+text);return;}
 if(LLM.ok){chatLine('me',text);AG.busy=true;HF.busyT=performance.now();conv.state('penso');const live=$('#vLive');
  try{const {reply,spoke}=await agent(text);chatLine('bot',reply);if(!spoke)say(reply);
   if(live){live.textContent=reply;live.style.display='block';clearTimeout(AG.tm);AG.tm=setTimeout(()=>{live.style.display='none';},7000);}}
  catch(e){dbg('errore assistente '+e);const a='Non riesco a parlare con l\'assistente sul Mac. Riprova.';chatLine('bot',a);say(a);}
  finally{AG.busy=false;conv.state();}
  return;}
 return handleUtteranceRules(text);}
async function handleUtteranceRules(text){text=String(text||'').trim();if(!text)return;
 if(!run){return handleRoute(text);}
 chatLine('me',text);
 const t=NRM(text);
 if(run.q){if(/\bnon so\b/.test(t))return answerQ('dk');if(/^(si|sì|certo|esatto|giusto|confermo)\b/.test(t)||/^\s*si\s*$/.test(t))return answerQ('yes');if(/^no\b/.test(t))return answerQ('no');}
 if(/\b(dove sono|mi sono perso|non so dove)\b/.test(t)){const e=run.est,r=e&&roomAt(e.x,e.y);const a=r?`Credo che tu sia in ${r}.`:'Non ne sono sicuro.';chatLine('bot',a);say(a);if(e&&e.mass<0.6)maybeAsk(e,true);return;}
 let evs=parseRules(text),src='regole',rel=0.85;
 if(!evs.length&&LLM.ok){conv.state('penso');try{evs=await llmParse(text);src=LLM.model;rel=0.78;}catch(e){evs=[];}}
 conv.state();
 if(!evs.length){const a='Non ho capito, puoi ripetere?';chatLine('bot',a);say(a);return;}
 const hard=evs.find(e=>(e.tipo==='sono_in'||e.tipo==='vicino_a'||e.tipo==='entro_in')&&!e.neg&&e.places.length);
 if(hard){const R=parseRoute(text),F=R.face?placeNode(resolvePlace(R.face),R.face):null,N=placeNode(hard.places,text);const res=N&&relocate(N,F);
  if(res){const a=`Ok, ti metto ${/^porta/.test(res.posizione)?'alla':'in'} ${res.posizione}${res.direzione_impostata?', girato verso '+res.girato_verso:''}.`;chatLine('bot',a);say(a);return;}}
 const before=run.est&&roomAt(run.est.x,run.est.y);applyEvents(evs,rel);const e=run.est,now=e&&e.mass>0.45?roomAt(e.x,e.y):null;
 const a=`Capito: ${evs.map(describe).join(', ')}.`+(now&&now!==before?` Ora ti vedo in ${now}.`:'');chatLine('bot',a+(src!=='regole'?` (${src})`:''));say(a);}
/* ascolto continuo durante la navigazione (si ferma mentre la pagina parla) */
const conv={on:false,rec:null,tap:false,heard:false,
 state(s){const f=$('#vFab');if(f)f.classList.toggle('on',this.on);const b=$('#bMic');if(!b)return;b.classList.toggle('on',this.on);b.querySelector('span').textContent=s==='penso'?'Sto pensando…':this.on?'Ti ascolto… (tocca per fermare)':'Tocca e parla';}};
const SRec=window.SpeechRecognition||window.webkitSpeechRecognition;
const IOS=/iP(hone|ad|od)/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
function setMic(on){$$('.micbtn').forEach(b=>b.classList.toggle('on',on));const f=$('#vFab');if(f)f.classList.toggle('on',!!on||conv.on);}
/* un'ascolto per tocco: mostra le parole mentre parli, poi passa il testo a cb */
function listenOnce(cb,live){
 const show=t=>{if(live){live.textContent=t;live.style.display=t?'block':'none';}};
 if(!SRec){msg('Questo browser non riconosce la voce: usa il campo di testo con il microfono della tastiera.');return;}
 if(conv.rec){try{conv.rec.abort();}catch(e){}conv.rec=null;}
 try{speechSynthesis.cancel();ttsAudio.pause();}catch(e){}
 const r=new SRec();r.lang='it-IT';r.interimResults=true;r.continuous=false;r.maxAlternatives=1;let done=false,last='';
 r.onstart=()=>show('Parla ora…');
 r.onresult=e=>{const res=e.results[e.results.length-1];last=res[0].transcript;show('«'+last+'»');if(res.isFinal&&!done){done=true;show('');cb(last);}};
 r.onerror=e=>{if(done)return;done=true;show('');if(e.error!=='aborted')msg(recWhy(e.error));};
 r.onend=()=>{conv.rec=null;setMic(false);if(!done){done=true;show('');if(last)cb(last);else msg(recWhy('no-speech'));}};
 conv.rec=r;setMic(true);show('Attendo il microfono…');
 try{r.start();}catch(e){conv.rec=null;setMic(false);show('');msg('Non riesco ad avviare il microfono, riprova.');}}
const STANDALONE=matchMedia('(display-mode: standalone)').matches||navigator.standalone;
function recWhy(err){return {'service-not-allowed':'Riconoscimento vocale non disponibile: su iPhone attiva Impostazioni → Generali → Tastiera → Abilita dettatura'+(STANDALONE?', e apri la pagina in Safari, non dall\'icona sulla Home':'')+'.',
 'not-allowed':'Microfono non consentito: in Safari tocca «aA» → Impostazioni sito web → Microfono → Consenti.','audio-capture':'Il microfono è occupato da un\'altra app.',
 'network':'Il riconoscimento vocale non raggiunge internet.','no-speech':'Non ho sentito niente: parla subito dopo il tocco, vicino al telefono.'}[err]||('Riconoscimento vocale non riuscito ('+err+').');}
function recOnce(){if(!SRec||conv.rec)return;const r=new SRec();r.lang='it-IT';r.interimResults=false;r.maxAlternatives=1;r.continuous=false;
 r.onresult=e=>{conv.heard=true;handleUtterance(e.results[0][0].transcript);};
 r.onerror=e=>{if(e.error==='not-allowed'||e.error==='service-not-allowed'){if(conv.heard){conv.tap=true;conv.state();}else{conv.on=false;conv.state();msg(recWhy(e.error));}}else if(e.error==='audio-capture'||e.error==='network')msg(recWhy(e.error));};
 r.onend=()=>{conv.rec=null;if(conv.on&&!conv.tap&&run)setTimeout(recLoop,250);};
 conv.rec=r;try{r.start();}catch(e){conv.rec=null;}}
function recLoop(){if(!conv.on||!run||conv.tap)return;if(speechSynthesis.speaking||speechSynthesis.pending||ttsPlaying()){setTimeout(recLoop,300);return;}recOnce();}
function convStart(){if(!SRec){msg('Questo browser non riconosce la voce: scrivi nel campo qui sotto.');return;}conv.on=true;conv.tap=false;conv.state();recOnce();}
function convStop(){conv.on=false;try{conv.rec&&conv.rec.abort();}catch(e){}conv.rec=null;conv.state();}
function pauseRec(){if(conv.rec){try{conv.rec.abort();}catch(e){}}}
