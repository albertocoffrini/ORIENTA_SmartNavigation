/* Sezione Pianta: modifica di nodi e archi, georeferenziazione. */
/* ---------- editor ---------- */
const cv=$('#cv'),cx=cv.getContext('2d');
const HINTS={null:'Tocca un nodo per vederlo. Per cambiare la pianta tocca Modifica',nodo:'Tocca il vuoto per aggiungere un nodo, tocca un nodo per modificarlo',
 arco:'Tocca due nodi per collegarli o scollegarli',sposta:'Trascina un nodo per spostarlo',elimina:'Tocca un nodo o un collegamento per eliminarlo',
 scala:'Solo per correggere: tocca due punti di distanza nota',geo:'Tocca un punto riconoscibile e inserisci le coordinate'};
for(const k of ['nodo','arco','sposta','elimina','scala','geo'])HINTS[k]+=' · tocca il pulsante in alto per uscire';
function setHint(t){$('#hint').textContent=t||HINTS[mode];}
function setMode(m){mode=m||null;arcA=null;sc=[];$('#scaleBox').style.display='none';$('#geoBox').style.display=mode==='geo'?'block':'none';
 $$('#modes [data-m]').forEach(x=>x.classList.toggle('on',x.dataset.m===mode));
 const b=mode&&$(`#modes [data-m="${mode}"]`);$('#bEditLab').textContent=b?b.firstChild.textContent:'Modifica';$('#bEdit').classList.toggle('on',!!mode);
 editMenu(false);if(mode==='geo')renderGeo();setHint();drawEd();}
function editMenu(o){$('#editWrap').classList.toggle('open',o);$('#bEdit').setAttribute('aria-expanded',o);}
/* tocco sul pulsante: con un modo attivo lo spegne, altrimenti apre/chiude l'elenco */
$('#bEdit').onclick=e=>{e.stopPropagation();if(mode){setMode(null);return;}editMenu(!$('#editWrap').classList.contains('open'));};
$$('#modes [data-m]').forEach(b=>b.onclick=e=>{e.stopPropagation();setMode(b.dataset.m);});
document.addEventListener('pointerdown',e=>{if(!e.target.closest('#editWrap'))editMenu(false);});
function sizeEd(){const W=cv.parentElement.clientWidth,H=cv.parentElement.clientHeight,dpr=devicePixelRatio||1;
 if(W&&H&&(cv.width!==Math.round(W*dpr)||cv.height!==Math.round(H*dpr))){cv.width=Math.round(W*dpr);cv.height=Math.round(H*dpr);}cx.setTransform(dpr,0,0,dpr,0,0);return [W,H];}
function fitEd(){const [W,H]=sizeEd();if(!W||!H)return;fitView(view,W,H,{t:70,r:isDesk()?344:64,b:56,l:12});drawEd();}
const toImg=(sx,sy)=>({x:(sx-view.ox)/view.z,y:(sy-view.oy)/view.z});
const toScr=(x,y)=>({x:x*view.z+view.ox,y:y*view.z+view.oy});
const TC={punto:'#0b6bcb',porta:'#b5651d',stanza:'#1d8a4e',incrocio:'#7a3db8',scale:'#c4372c',ascensore:'#c4372c'};
function drawEd(){
 const [W,H]=sizeEd();if(!W||!H)return;cx.clearRect(0,0,W,H);
 drawPlan(cx,view,W,H,true,0.4);
 const byId=new Map(graph.nodes.map(n=>[n.id,n]));
 cx.lineWidth=3;cx.strokeStyle='rgba(11,107,203,.8)';
 for(const [a,b] of graph.edges){const A=byId.get(a),B=byId.get(b);if(!A||!B)continue;const p=toScr(A.x,A.y),q=toScr(B.x,B.y);cx.beginPath();cx.moveTo(p.x,p.y);cx.lineTo(q.x,q.y);cx.stroke();}
 cx.font='600 12px system-ui';
 for(const n of graph.nodes){const p=toScr(n.x,n.y);cx.beginPath();cx.arc(p.x,p.y,7,0,7);cx.fillStyle=TC[n.type]||TC.punto;cx.fill();
  if(n.id===sel||n.id===arcA){cx.lineWidth=3;cx.strokeStyle=n.id===arcA?'#f0a500':'#111';cx.stroke();}
  if(view.z>=25||n.id===sel){cx.lineWidth=3;cx.strokeStyle='rgba(255,255,255,.85)';cx.strokeText(n.name,p.x+9,p.y-8);cx.fillStyle='#111';cx.fillText(n.name,p.x+9,p.y-8);}}
 if(sc.length){cx.strokeStyle='#c4372c';cx.fillStyle='#c4372c';cx.lineWidth=2;const p=toScr(sc[0].x,sc[0].y);cx.beginPath();cx.arc(p.x,p.y,5,0,7);cx.fill();
  if(sc[1]){const q=toScr(sc[1].x,sc[1].y);cx.beginPath();cx.arc(q.x,q.y,5,0,7);cx.fill();cx.beginPath();cx.moveTo(p.x,p.y);cx.lineTo(q.x,q.y);cx.stroke();}}
 if(mode==='geo'||graph.geo.control.length)drawGeo();
 if(FOTO.layer)drawFoto(cx);
 info();
}
function info(){const b=bbox(),T=graph.geo.transform;
 $('#info').innerHTML=`Nodi: <b>${graph.nodes.length}</b> · Archi: <b>${graph.edges.length}</b><br>Stanze: <b>${graph.plan.rooms.filter(r=>r.name).length}</b> · Muri: <b>${graph.plan.walls.length}</b> · Porte: <b>${graph.plan.doors.length}</b><br>`+
 `Ingombro: ${((b.x1-b.x0)*graph.scale).toFixed(1)} × ${((b.y1-b.y0)*graph.scale).toFixed(1)} m`+(graph.scale!==1?` · correzione scala ×${graph.scale.toFixed(4)}`:'')+
 `<br>Georeferenziata: <b>${T?'sì':'no'}</b>`;}
function hitNode(sx,sy){let best=null,bd=14;for(const n of graph.nodes){const p=toScr(n.x,n.y),d=Math.hypot(p.x-sx,p.y-sy);if(d<bd){bd=d;best=n;}}return best;}
function hitEdge(sx,sy){const byId=new Map(graph.nodes.map(n=>[n.id,n]));let best=-1,bd=9;
 graph.edges.forEach(([a,b],i)=>{const A=byId.get(a),B=byId.get(b);if(!A||!B)return;const p=toScr(A.x,A.y),q=toScr(B.x,B.y);const dx=q.x-p.x,dy=q.y-p.y,L=dx*dx+dy*dy;
  let t=L?((sx-p.x)*dx+(sy-p.y)*dy)/L:0;t=Math.max(0,Math.min(1,t));const d=Math.hypot(p.x+t*dx-sx,p.y+t*dy-sy);if(d<bd){bd=d;best=i;}});return best;}
function selNode(id){if(id&&FOTO.sel)fotoSel(null);sel=id;const n=graph.nodes.find(n=>n.id===id);$('#nodeBox').style.display=n?'block':'none';if(n){$('#nName').value=n.name;$('#nType').value=n.type||'punto';}drawEd();}
function delNode(id){graph.nodes=graph.nodes.filter(n=>n.id!==id);graph.edges=graph.edges.filter(e=>e[0]!==id&&e[1]!==id);if(sel===id)selNode(null);if(arcA===id)arcA=null;saveGraph();drawEd();}
panZoom(cv,view,()=>drawEd(),{
 grab:(sx,sy)=>{const f=fotoGrab(sx,sy);if(f)return f;if(mode==='sposta')return hitNode(sx,sy);if(mode==='geo'){const i=hitGeo(sx,sy);return i>=0?{geo:i}:null;}return null;},
 drag:(n,sx,sy)=>{if(n.foto){fotoDrag(n,sx,sy);return;}const p=toImg(sx,sy);if(n.geo!=null){const c=graph.geo.control[n.geo];c.x=+p.x.toFixed(3);c.y=+p.y.toFixed(3);}else{n.x=+p.x.toFixed(3);n.y=+p.y.toFixed(3);}},
 drop:n=>{if(n.foto){fotoDrop(n);return;}if(n.geo!=null){geoFit();renderGeo();}saveGraph();},
 tap:clickEd});
$('#zIn').onclick=()=>{zoomAt(view,cv.clientWidth/2,cv.clientHeight/2,1.3);drawEd();};$('#zOut').onclick=()=>{zoomAt(view,cv.clientWidth/2,cv.clientHeight/2,1/1.3);drawEd();};$('#zFit').onclick=fitEd;
$('#bMenu').onclick=e=>{e.stopPropagation();$('#fileMenu').classList.toggle('show');};
document.addEventListener('click',e=>{if(!e.target.closest('#fileMenu')&&!e.target.closest('#bMenu'))$('#fileMenu').classList.remove('show');});
$$('#fileMenu .mi').forEach(m=>m.addEventListener('click',()=>{if(m.tagName!=='LABEL')$('#fileMenu').classList.remove('show');}));
let lastType='punto';   // il nuovo nodo prende il tipo dell'ultimo creato o cambiato: più veloce mettere tante porte di fila
function clickEd(sx,sy){
 if(fotoTap(sx,sy))return;
 const n=hitNode(sx,sy),p=toImg(sx,sy);
 if(!mode){selNode(n?n.id:null);return;}
 if(mode==='nodo'){if(n){selNode(n.id);return;}const id='n'+(graph.nextId++);graph.nodes.push({id,name:id,x:+p.x.toFixed(3),y:+p.y.toFixed(3),type:lastType});saveGraph();selNode(id);setTimeout(()=>{$('#nName').focus();$('#nName').select();},30);}
 else if(mode==='arco'){if(!n){arcA=null;drawEd();return;}if(!arcA){arcA=n.id;drawEd();return;}if(arcA===n.id){arcA=null;drawEd();return;}
  const i=graph.edges.findIndex(([a,b])=>(a===arcA&&b===n.id)||(b===arcA&&a===n.id));if(i>=0)graph.edges.splice(i,1);else graph.edges.push([arcA,n.id]);arcA=n.id;saveGraph();drawEd();}
 else if(mode==='sposta'){if(n)selNode(n.id);}
 else if(mode==='elimina'){if(n){delNode(n.id);return;}const e=hitEdge(sx,sy);if(e>=0){graph.edges.splice(e,1);saveGraph();drawEd();}}
 else if(mode==='scala'){if(sc.length>=2)sc=[];sc.push(p);if(sc.length===2){$('#scaleBox').style.display='block';$('#scaleM').focus();}drawEd();}
 else if(mode==='geo'){const i=hitGeo(sx,sy);if(i>=0){geoSel=i;renderGeo();drawEd();focusGeo(i);return;}
  graph.geo.control.push({x:+p.x.toFixed(3),y:+p.y.toFixed(3),lat:null,lon:null,name:'Punto '+(graph.geo.control.length+1)});geoSel=graph.geo.control.length-1;saveGraph();renderGeo();drawEd();focusGeo(geoSel);}
}
$('#scaleOk').onclick=()=>{const m=parseFloat($('#scaleM').value),u=sc.length===2?Math.hypot(sc[1].x-sc[0].x,sc[1].y-sc[0].y):0;
 if(!(m>0)||!(u>0.05)){setHint('Scala non valida: tocca due punti distanti e inserisci i metri.');return;}graph.scale=m/u;sc=[];$('#scaleBox').style.display='none';geoFit();saveGraph();setHint(`Scala corretta: fattore ×${graph.scale.toFixed(4)}.`);drawEd();};
$('#scaleNo').onclick=()=>{sc=[];$('#scaleBox').style.display='none';drawEd();};
$('#nName').oninput=e=>{const n=graph.nodes.find(n=>n.id===sel);if(n){n.name=e.target.value.trim()||n.id;saveGraph();drawEd();}};
$('#nName').onkeydown=e=>{if(e.key==='Enter')e.target.blur();};
$('#nType').onchange=e=>{const n=graph.nodes.find(n=>n.id===sel);if(n){n.type=lastType=e.target.value;saveGraph();drawEd();}};
$('#nDel').onclick=()=>sel&&delNode(sel);
$('#fJson').onchange=e=>{const f=e.target.files[0];if(!f)return;f.text().then(t=>useGraph(JSON.parse(t),'Grafo importato.'))
 .catch(()=>setHint('File non valido: serve un JSON esportato da Orienta.'));e.target.value='';};
function download(name,obj,type='application/json'){const b=new Blob([JSON.stringify(obj)],{type}),a=document.createElement('a');a.href=URL.createObjectURL(b);a.download=name;document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove();},1500);}
$('#bExport').onclick=()=>download(`grafo-${graph.name||'casa'}.json`,graph);
let newArm=0;$('#bNew').onclick=()=>{const b=$('#bNew');if(Date.now()-newArm>3000){newArm=Date.now();b.textContent='Tocca ancora per confermare';setTimeout(()=>b.textContent='Svuota grafo',3000);$('#fileMenu').classList.add('show');return;}
 graph.nodes=[];graph.edges=[];graph.nextId=1;saveGraph();selNode(null);fitEd();b.textContent='Svuota grafo';setHint('Nodi e archi cancellati; la planimetria e la georeferenziazione restano.');};

/* ---------- georeferenziazione ---------- */
/* WGS84 → metri locali est/nord attorno al primo punto, poi trasformazione di similitudine (scala, rotazione, traslazione) ai minimi quadrati */
const RAD=Math.PI/180;
function enOf(lat,lon,lat0,lon0){return [(lon-lon0)*RAD*6378137*Math.cos(lat0*RAD),(lat-lat0)*RAD*6378137];}
function geoFit(){const G=graph.geo,C=G.control.filter(c=>Number.isFinite(c.lat)&&Number.isFinite(c.lon));
 if(C.length<2){G.transform=null;return null;}
 const lat0=C[0].lat,lon0=C[0].lon,s=graph.scale;
 const z=C.map(c=>[c.x*s,-c.y*s]),w=C.map(c=>enOf(c.lat,c.lon,lat0,lon0));
 const mean=a=>[a.reduce((t,p)=>t+p[0],0)/a.length,a.reduce((t,p)=>t+p[1],0)/a.length],zm=mean(z),wm=mean(w);
 let nr=0,ni=0,dd=0;z.forEach((p,i)=>{const u=p[0]-zm[0],v=p[1]-zm[1],e=w[i][0]-wm[0],n=w[i][1]-wm[1];nr+=u*e+v*n;ni+=u*n-v*e;dd+=u*u+v*v;});
 if(!(dd>0.01)){G.transform=null;return null;}
 const ar=nr/dd,ai=ni/dd,b=[wm[0]-(ar*zm[0]-ai*zm[1]),wm[1]-(ar*zm[1]+ai*zm[0])];
 const T={method:'similarity',lat0,lon0,a:[ar,ai],b,scale:Math.hypot(ar,ai),bearingUp:((Math.atan2(-ai,ar)/RAD)+360)%360};
 const res=C.map((c,i)=>{const p=z[i],E=ar*p[0]-ai*p[1]+b[0],N=ar*p[1]+ai*p[0]+b[1];return Math.hypot(E-w[i][0],N-w[i][1]);});
 T.rms=Math.sqrt(res.reduce((t,r)=>t+r*r,0)/res.length);T.n=C.length;C.forEach((c,i)=>c.res=+res[i].toFixed(3));
 G.transform=T;return T;}
function toLatLon(x,y){const T=graph.geo.transform;if(!T)return null;const s=graph.scale,u=x*s,v=-y*s,E=T.a[0]*u-T.a[1]*v+T.b[0],N=T.a[0]*v+T.a[1]*u+T.b[1];
 return [T.lon0+E/(6378137*Math.cos(T.lat0*RAD))/RAD,T.lat0+N/6378137/RAD];}
function hitGeo(sx,sy){let best=-1,bd=16;graph.geo.control.forEach((c,i)=>{const p=toScr(c.x,c.y),d=Math.hypot(p.x-sx,p.y-sy);if(d<bd){bd=d;best=i;}});return best;}
function drawGeo(){graph.geo.control.forEach((c,i)=>{const p=toScr(c.x,c.y),ok=Number.isFinite(c.lat);
 cx.strokeStyle=i===geoSel?'#f0a500':ok?'#c4372c':'#888';cx.lineWidth=2;cx.beginPath();cx.moveTo(p.x-10,p.y);cx.lineTo(p.x+10,p.y);cx.moveTo(p.x,p.y-10);cx.lineTo(p.x,p.y+10);cx.stroke();
 cx.beginPath();cx.arc(p.x,p.y,6,0,7);cx.stroke();cx.font='700 12px system-ui';cx.fillStyle=cx.strokeStyle;cx.fillText(String(i+1),p.x+8,p.y+16);});}
function parseLL(t){const m=String(t).replace(/[°NnEe]/g,'').match(/(-?\d+(?:[.,]\d+)?)\s*[,; ]\s*(-?\d+(?:[.,]\d+)?)/);if(!m)return null;
 const lat=parseFloat(m[1].replace(',','.')),lon=parseFloat(m[2].replace(',','.'));return Math.abs(lat)<=90&&Math.abs(lon)<=180?[lat,lon]:null;}
function focusGeo(i){setTimeout(()=>{const el=$(`#geoList [data-i="${i}"]`);if(el){el.focus();el.select();}},30);}
function renderGeo(){const G=graph.geo,T=geoFit();
 $('#geoList').innerHTML=G.control.map((c,i)=>`<div class="row" style="margin-bottom:4px"><b style="min-width:22px;color:${i===geoSel?'#f0a500':'inherit'}">${i+1}</b>`+
  `<input type="text" data-i="${i}" placeholder="lat, lon" value="${Number.isFinite(c.lat)?c.lat+', '+c.lon:''}" style="flex:1;min-width:150px">`+
  `<button data-del="${i}" title="Rimuovi">✕</button>${c.res!=null&&T?`<small>${(c.res*100).toFixed(0)} cm</small>`:''}</div>`).join('')||'<p class="hint">Nessun punto.</p>';
 $$('#geoList input').forEach(el=>el.onchange=()=>{const i=+el.dataset.i,ll=parseLL(el.value),c=G.control[i];
  if(el.value.trim()&&!ll){setHint('Coordinate non valide: usa il formato 45.4642, 9.1900 (latitudine, longitudine).');return;}
  c.lat=ll?ll[0]:null;c.lon=ll?ll[1]:null;saveGraph();renderGeo();drawEd();});
 $$('#geoList [data-del]').forEach(b=>b.onclick=()=>{G.control.splice(+b.dataset.del,1);geoSel=-1;saveGraph();renderGeo();drawEd();});
 const n=G.control.filter(c=>Number.isFinite(c.lat)).length;
 $('#geoStat').innerHTML=!T?`Punti con coordinate: ${n}. ${n<2?'Ne servono almeno 2.':'I punti sono troppo vicini.'}`:
  `Punti usati: <b>${T.n}</b> · Errore medio: <b>${(T.rms*100).toFixed(0)} cm</b><br>Fattore di scala: <b>${T.scale.toFixed(3)}</b>${Math.abs(T.scale-1)>0.05?' ⚠︎ lontano da 1: controlla punti o coordinate':''}<br>L'alto della pianta punta a <b>${T.bearingUp.toFixed(1)}°</b> (0° = nord, 90° = est)`+
  (T.n===2?'<br>Con 2 punti l\'errore è sempre 0: aggiungine un terzo per verificare.':'');
 info();}
function geojson(){if(!geoFit())return null;const L=(p)=>toLatLon(p[0],p[1]).map(v=>+v.toFixed(8)),ring=poly=>[[...poly.map(L),L(poly[0])]],P=graph.plan,F=[];
 const f=(geometry,properties)=>F.push({type:'Feature',geometry,properties});
 for(const r of P.rooms)f({type:'Polygon',coordinates:ring(r.poly)},{kind:'room',id:r.id,name:r.name,type:r.type});
 for(const w of P.walls)f({type:'Polygon',coordinates:ring(w)},{kind:'wall'});
 for(const x of P.features)f({type:'Polygon',coordinates:ring(x.poly)},{kind:x.type,name:x.name});
 for(const d of P.doors)f({type:'LineString',coordinates:[L(d.a),L(d.b)]},{kind:'door'});
 for(const d of P.windows)f({type:'LineString',coordinates:[L(d.a),L(d.b)]},{kind:'window'});
 const byId=new Map(graph.nodes.map(n=>[n.id,n]));
 for(const n of graph.nodes)f({type:'Point',coordinates:L([n.x,n.y])},{kind:'node',id:n.id,name:n.name,type:n.type});
 for(const [a,b] of graph.edges){const A=byId.get(a),B=byId.get(b);if(A&&B)f({type:'LineString',coordinates:[L([A.x,A.y]),L([B.x,B.y])]},{kind:'edge',from:a,to:b});}
 return {type:'FeatureCollection',name:graph.name,features:F};}
$('#bGeoJson').onclick=()=>{const g=geojson();if(!g){setHint('Prima georeferenzia la pianta: modalità Georeferenzia, almeno 2 punti con coordinate.');return;}download(`planimetria-${graph.name||'casa'}.geojson`,g,'application/geo+json');};
