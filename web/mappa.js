/* Disegno della planimetria, zoom/spostamento con le dita, menu delle sezioni. */
/* bounding box del disegno (in unità della pianta) */
function bbox(){const pts=[];const P=graph.plan;
 for(const w of P.walls)pts.push(...w);for(const r of P.rooms)pts.push(...r.poly);for(const f of P.features)pts.push(...f.poly);for(const sh of P.shapes||[])pts.push(...sh.poly);
 for(const n of graph.nodes)pts.push([n.x,n.y]);
 if(!pts.length||graph.image)return {x0:0,y0:0,x1:graph.imgW,y1:graph.imgH};
 const xs=pts.map(p=>p[0]),ys=pts.map(p=>p[1]),m=0.6/graph.scale;
 return {x0:Math.min(...xs)-m,y0:Math.min(...ys)-m,x1:Math.max(...xs)+m,y1:Math.max(...ys)+m};}
function fitView(V,W,H,p={}){const t=p.t||0,r=p.r||0,bm=p.b||0,l=p.l||0,w=Math.max(50,W-l-r),h=Math.max(50,H-t-bm),b=bbox(),z=Math.min(w/(b.x1-b.x0),h/(b.y1-b.y0));
 V.z=z;V.ox=l+(w-(b.x1-b.x0)*z)/2-b.x0*z;V.oy=t+(h-(b.y1-b.y0)*z)/2-b.y0*z;}
/* disegna la planimetria vettoriale con la trasformazione V (unità pianta → pixel schermo) */
function drawPlan(c,V,W,H,dim,labelA=1){
 const S=(x,y)=>[x*V.z+V.ox,y*V.z+V.oy],poly=pts=>{c.beginPath();pts.forEach((p,i)=>{const [x,y]=S(p[0],p[1]);i?c.lineTo(x,y):c.moveTo(x,y);});c.closePath();};
 const P=graph.plan,mU=1/graph.scale;
 if(img){c.globalAlpha=dim?0.55:1;c.drawImage(img,V.ox,V.oy,graph.imgW*V.z,graph.imgH*V.z);c.globalAlpha=1;}
 /* griglia 1 m */
 if(V.z*mU>=8){c.strokeStyle=PAL.grid;c.lineWidth=1;const pd=V.rot?Math.hypot(W,H):0;   // mappa ruotata: la griglia deve coprire anche gli angoli
  const x0=Math.floor((-pd-V.ox)/V.z/mU),x1=Math.ceil((W+pd-V.ox)/V.z/mU),y0=Math.floor((-pd-V.oy)/V.z/mU),y1=Math.ceil((H+pd-V.oy)/V.z/mU);
  c.beginPath();for(let i=x0;i<=x1;i++){const x=i*mU*V.z+V.ox;c.moveTo(x,-pd);c.lineTo(x,H+pd);}for(let j=y0;j<=y1;j++){const y=j*mU*V.z+V.oy;c.moveTo(-pd,y);c.lineTo(W+pd,y);}c.stroke();}
 if(P.shapes){c.globalAlpha=DARK?0.55:1;for(const sh of P.shapes){poly(sh.poly);c.fillStyle=sh.fill;c.fill();}c.globalAlpha=1;}
 for(const r of P.rooms){if(r.fill===false){poly(r.poly);c.strokeStyle=DARK?'rgba(255,255,255,.18)':'rgba(0,0,0,.18)';c.lineWidth=1;c.stroke();continue;}poly(r.poly);c.fillStyle=PAL.room[r.type]||PAL.room.stanza;c.fill();}
 c.strokeStyle=PAL.feat;c.lineWidth=1;
 for(const f of P.features){poly(f.poly);c.stroke();const xs=f.poly.map(p=>p[0]),ys=f.poly.map(p=>p[1]),bx0=Math.min(...xs),bx1=Math.max(...xs),by0=Math.min(...ys),by1=Math.max(...ys);
  c.beginPath();if(f.type==='ascensore'){let [a,b]=S(bx0,by0),[d,e]=S(bx1,by1);c.moveTo(a,b);c.lineTo(d,e);[a,b]=S(bx1,by0);[d,e]=S(bx0,by1);c.moveTo(a,b);c.lineTo(d,e);}
  else if(f.type==='scale'){for(let y=by0+0.28*mU;y<by1;y+=0.28*mU){const [a,b]=S(bx0,y),[d]=S(bx1,y);c.moveTo(a,b);c.lineTo(d,b);}}c.stroke();}
 c.fillStyle=PAL.wall;for(const w of P.walls){poly(w);c.fill();}
 c.lineCap='round';
 for(const w of P.windows){const [a,b]=S(...w.a),[d,e]=S(...w.b);c.strokeStyle=PAL.win;c.lineWidth=Math.max(2,0.08*mU*V.z);c.beginPath();c.moveTo(a,b);c.lineTo(d,e);c.stroke();}
 for(const o of P.doors){const [a,b]=S(...o.a),[d,e]=S(...o.b);
  if(o.w){c.lineCap='butt';c.strokeStyle=PAL.room.stanza;c.lineWidth=(o.w+0.02)*mU*V.z;c.beginPath();c.moveTo(a,b);c.lineTo(d,e);c.stroke();c.lineCap='round';}
  c.strokeStyle=PAL.door;c.lineWidth=Math.max(2,0.05*mU*V.z);c.setLineDash([6,4]);c.beginPath();c.moveTo(a,b);c.lineTo(d,e);c.stroke();c.setLineDash([]);}
 c.lineCap='butt';
 const fs=Math.min(18,0.32*mU*V.z);
 if(fs>=9){const Rt=V.rot,L=(x,y)=>{const [a,b]=S(x,y);return Rt?rotPt(a,b,Rt):[a,b];};
  if(Rt){c.save();c.setTransform(Rt.dpr,0,0,Rt.dpr,0,0);}   // mappa ruotata: le scritte restano dritte
  c.globalAlpha=labelA;c.font=`600 ${fs}px system-ui`;c.textAlign='center';c.textBaseline='middle';c.fillStyle=PAL.label;
  c.lineJoin='round';c.lineWidth=4;
  for(const r of P.rooms){if(!r.name)continue;const [x,y]=L(...r.label);c.strokeStyle=PAL.room[r.type]||PAL.room.stanza;c.strokeText(r.name,x,y);c.fillText(r.name,x,y);}
  for(const f of P.features){if(!f.name)continue;const xs=f.poly.map(p=>p[0]),ys=f.poly.map(p=>p[1]);const [x,y]=L((Math.min(...xs)+Math.max(...xs))/2,(Math.min(...ys)+Math.max(...ys))/2);c.fillText(f.name,x,y);}
  c.textAlign='start';c.textBaseline='alphabetic';c.globalAlpha=1;if(Rt)c.restore();}
}
/* punto dello schermo ruotato attorno a (cx,cy) di a radianti (vista ruotata della navigazione) */
function rotPt(x,y,R,inv){const a=inv?-R.a:R.a,dx=x-R.cx,dy=y-R.cy;return [R.cx+dx*Math.cos(a)-dy*Math.sin(a),R.cy+dx*Math.sin(a)+dy*Math.cos(a)];}
/* pan / zoom / pizzico condiviso tra editor e navigazione */
function panZoom(c,V,redraw,h={}){
 const pts=new Map();let g=null;
 const pos=ev=>{const r=c.getBoundingClientRect();return {x:ev.clientX-r.left,y:ev.clientY-r.top};};
 const pinch=()=>{const [a,b]=[...pts.values()],cx=(a.x+b.x)/2,cy=(a.y+b.y)/2;return {pinch:true,d0:Math.hypot(a.x-b.x,a.y-b.y)||1,z0:V.z,wx:(cx-V.ox)/V.z,wy:(cy-V.oy)/V.z};};
 c.addEventListener('pointerdown',ev=>{c.setPointerCapture(ev.pointerId);const p=pos(ev);pts.set(ev.pointerId,p);
  if(pts.size===1)g={x0:p.x,y0:p.y,ox:V.ox,oy:V.oy,moved:false,node:h.grab?h.grab(p.x,p.y):null};else if(pts.size===2)g=pinch();});
 c.addEventListener('pointermove',ev=>{if(!pts.has(ev.pointerId)||!g)return;const p=pos(ev);pts.set(ev.pointerId,p);
  if(g.pinch){if(pts.size<2)return;const [a,b]=[...pts.values()],cx=(a.x+b.x)/2,cy=(a.y+b.y)/2;V.z=Math.min(800,Math.max(2,g.z0*Math.hypot(a.x-b.x,a.y-b.y)/g.d0));V.ox=cx-g.wx*V.z;V.oy=cy-g.wy*V.z;redraw();return;}
  if(g.done)return;if(Math.hypot(p.x-g.x0,p.y-g.y0)>5)g.moved=true;if(!g.moved)return;
  if(g.node)h.drag(g.node,p.x,p.y);else{V.ox=g.ox+p.x-g.x0;V.oy=g.oy+p.y-g.y0;}redraw();});
 const up=ev=>{if(!pts.has(ev.pointerId))return;pts.delete(ev.pointerId);if(!g)return;
  if(g.pinch){g=pts.size?{done:true}:null;return;}
  const d=g;if(!pts.size)g=null;if(d.done)return;if(d.moved){if(d.node&&h.drop)h.drop(d.node);return;}if(ev.type==='pointerup'&&h.tap)h.tap(d.x0,d.y0);};
 c.addEventListener('pointerup',up);c.addEventListener('pointercancel',up);
 c.addEventListener('wheel',ev=>{ev.preventDefault();const p=pos(ev);zoomAt(V,p.x,p.y,ev.deltaY<0?1.15:1/1.15);redraw();},{passive:false});
}
function zoomAt(V,sx,sy,f){const wx=(sx-V.ox)/V.z,wy=(sy-V.oy)/V.z;V.z=Math.min(800,Math.max(2,V.z*f));V.ox=sx-wx*V.z;V.oy=sy-wy*V.z;}
function saveGraph(){if(!LS.set(envKey(envId),graph))setHint('Attenzione: memoria del browser piena, esporta il grafo per non perderlo.');}
function saveSet(){LS.set('gn.set',settings);}
function loadImg(cb){img=null;if(!graph.image){cb&&cb();return;}const i=new Image();i.onload=()=>{img=i;cb&&cb();};i.src=graph.image;}
const generic=n=>/^n\d+$/.test(n.name||n.id);
const nameOf=id=>{const n=graph.nodes.find(n=>n.id===id);if(!n)return id;if(!generic(n))return n.name;
 return {porta:'la porta',scale:'le scale',ascensore:"l'ascensore",stanza:'la stanza',incrocio:"l'incrocio"}[n.type]||'il prossimo punto';};
const labelOf=n=>generic(n)?`Punto sulla mappa (${n.id})`:n.name;
function towardName(from,to,G){G=G||Core.build(graph);let prev=from,cur=to,len=0;
 for(let i=0;i<60;i++){const n=graph.nodes.find(x=>x.id===cur);if(!n)break;if(!generic(n))return n.name;const out=G.adj.get(cur).filter(e=>e.to!==prev);
  if(out.length!==1)return i?`l'incrocio a ${Math.round(len+Core.E(G,prev,cur).len)} m`:nameOf(cur);len+=Core.E(G,prev,cur).len;prev=cur;cur=out[0].to;}
 return nameOf(to);}

/* ---------- tabs ---------- */
const isDesk=()=>innerWidth>=900;
function showTab(t){$$('.tab').forEach(x=>x.classList.toggle('on',x.dataset.tab===t));$$('main>section').forEach(x=>x.classList.toggle('on',x.id===t));$('#fileMenu').classList.remove('show');
 if(t==='ed'){fitEd();fotoCarica();}if(t==='nav'){fillSelects();nfit=true;drawNav();}if(t==='set'){fillCal();renderLog();renderSetup();}}
const menu=o=>document.body.classList.toggle('menu',o);
$$('.tab').forEach(b=>b.onclick=()=>{showTab(b.dataset.tab);menu(false);});
$('#menuBtn').onclick=()=>menu(!document.body.classList.contains('menu'));$('#menuBg').onclick=()=>menu(false);
addEventListener('keydown',e=>{if(e.key==='Escape')menu(false);});
{let x0=null;$('#tabs').addEventListener('touchstart',e=>{x0=e.touches[0].clientX;},{passive:true});$('#tabs').addEventListener('touchend',e=>{if(x0!=null&&e.changedTouches[0].clientX-x0<-50)menu(false);x0=null;});}
