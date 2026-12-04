/* Mappa della sezione Naviga: posizione stimata, percorso, tocco sui punti. */
/* nav map */
const nview={z:1,ox:0,oy:0};let nfit=true;
/* durante il cammino la mappa ti segue: tu un po' sotto il centro, la direzione in cui cammini in alto (come un navigatore).
   Se la sposti con le dita smette (e torna col nord in alto); il pulsante «ricentra» la rimette a seguirti. */
const SEGUI={on:true,m:14,h:null};   // m: metri visibili in larghezza
function drawNav(){
 const shh=$('#nav .sheet');if(shh)$('#nav').style.setProperty('--pickb',(shh.offsetHeight+12)+'px');
 const W=nv.parentElement.clientWidth,H=nv.parentElement.clientHeight,dpr=devicePixelRatio||1;if(!W||!H)return;
 if(nv.width!==Math.round(W*dpr)||nv.height!==Math.round(H*dpr)){nv.width=Math.round(W*dpr);nv.height=Math.round(H*dpr);}
 nx.setTransform(dpr,0,0,dpr,0,0);
 nview.rot=null;
 const segui=run&&run.est&&SEGUI.on;
 if(segui){const sh=$('#nav .sheet'),top=$('#routeCard'),tb=top&&top.offsetHeight?top.offsetTop+top.offsetHeight+10:16,bt=isDesk()?20:sh.offsetHeight+10;
  const l=isDesk()?432:0,fw=W-l,fh=Math.max(80,H-tb-bt),cx=l+fw/2,cy=tb+fh*0.68;
  const h=Core.norm(heading());SEGUI.h=SEGUI.h==null?h:Core.norm(SEGUI.h+0.35*Core.norm(h-SEGUI.h));   // gira la mappa con un po' di dolcezza
  nview.z=fw/(SEGUI.m/graph.scale);nview.ox=cx-run.est.x/graph.scale*nview.z;nview.oy=cy-run.est.y/graph.scale*nview.z;
  nview.rot={a:(-90-SEGUI.h)*Math.PI/180,cx,cy,dpr};nfit=false;}
 if(nfit&&!segui){const sh=$('#nav .sheet'),top=$('#routeCard'),tb=top&&top.offsetHeight?top.offsetTop+top.offsetHeight+10:16;fitView(nview,W,H,isDesk()?{t:tb,r:72,b:20,l:432}:{t:tb,r:60,b:sh.offsetHeight+10,l:12});nfit=false;
  if(run&&!run.zoomed&&run.est){run.zoomed=true;const l=isDesk()?432:12,r=isDesk()?72:60,bt=isDesk()?20:sh.offsetHeight+10,fw=W-l-r,fh=H-tb-bt;
   const zt=Math.min(fw,fh)/(18/graph.scale),z=Math.min(nview.z*4,Math.max(nview.z*1.5,zt));
   nview.z=z;nview.ox=l+fw/2-run.est.x/graph.scale*z;nview.oy=tb+fh/2-run.est.y/graph.scale*z;}}nx.clearRect(0,0,W,H);
 nx.save();if(nview.rot){nx.translate(nview.rot.cx,nview.rot.cy);nx.rotate(nview.rot.a);nx.translate(-nview.rot.cx,-nview.rot.cy);}
 drawPlan(nx,nview,W,H,true);
 const m2s=(x,y)=>({x:x/graph.scale*nview.z+nview.ox,y:y/graph.scale*nview.z+nview.oy});
 const G=run?run.G:Core.build(graph);
 nx.lineWidth=2;nx.strokeStyle='rgba(120,130,140,.7)';
 for(const [id,es] of G.adj)for(const e of es){if(id>e.to)continue;const A=Core.nodeM(G,id),B=Core.nodeM(G,e.to),a=m2s(A.x,A.y),b=m2s(B.x,B.y);nx.beginPath();nx.moveTo(a.x,a.y);nx.lineTo(b.x,b.y);nx.stroke();}
 if(run&&run.dest&&run.est&&!run.arrived){const r=Core.route(G,run.est.b,run.dest);if(r){nx.strokeStyle='#1d8a4e';nx.lineWidth=5;nx.beginPath();let p=m2s(run.est.x,run.est.y);nx.moveTo(p.x,p.y);
  for(const id of r.path){const c=Core.nodeM(G,id);p=m2s(c.x,c.y);nx.lineTo(p.x,p.y);}nx.stroke();}}
 if(!run){const s0=$('#sStart').value,d0=$('#sDest').value,r=s0&&d0&&d0!==s0?Core.route(G,s0,d0):null;
  if(r){nx.strokeStyle='#16a34a';nx.lineWidth=5;nx.setLineDash([10,8]);nx.lineCap='round';nx.beginPath();r.path.forEach((id,i)=>{const c=Core.nodeM(G,id),p=m2s(c.x,c.y);i?nx.lineTo(p.x,p.y):nx.moveTo(p.x,p.y);});nx.stroke();nx.setLineDash([]);nx.lineCap='butt';}
  const f0=$('#sFace').value;if(s0&&f0&&G.byId.has(f0)){const A=Core.nodeM(G,s0),B=Core.nodeM(G,f0),a=m2s(A.x,A.y),b=m2s(B.x,B.y),ang=Math.atan2(b.y-a.y,b.x-a.x);
   nx.fillStyle='rgba(37,99,235,.18)';nx.beginPath();nx.moveTo(a.x,a.y);nx.arc(a.x,a.y,46,ang-0.45,ang+0.45);nx.closePath();nx.fill();}
  if(s0&&G.byId.has(s0)){const c=Core.nodeM(G,s0),p=m2s(c.x,c.y);nx.fillStyle='#2563eb';nx.beginPath();nx.arc(p.x,p.y,9,0,7);nx.fill();nx.strokeStyle='#fff';nx.lineWidth=3;nx.stroke();}
  if(d0&&G.byId.has(d0)){const c=Core.nodeM(G,d0),p=m2s(c.x,c.y);nx.fillStyle='#dc2626';nx.beginPath();nx.arc(p.x,p.y-14,9,Math.PI*0.85,Math.PI*0.15);nx.lineTo(p.x,p.y);nx.closePath();nx.fill();nx.fillStyle='#fff';nx.beginPath();nx.arc(p.x,p.y-14,3.5,0,7);nx.fill();}}
 nx.font='600 11px system-ui';
 for(const n of graph.nodes){if(!G.adj.get(n.id)||!G.adj.get(n.id).length||(generic(n)&&n.type==='punto'))continue;const p=m2s(n.x*graph.scale,n.y*graph.scale);nx.fillStyle=TC[n.type]||TC.punto;nx.beginPath();nx.arc(p.x,p.y,4,0,7);nx.fill();
  }
 if(run){
  for(const p of run.P){const q=Core.ppos(G,p),s=m2s(q.x,q.y);nx.fillStyle=`rgba(11,107,203,${Math.min(0.9,0.08+p.w*run.P.length*0.25)})`;nx.fillRect(s.x-1.5,s.y-1.5,3,3);}
  const e=run.est;if(e){if(e.alt){const s=m2s(e.alt.x,e.alt.y);nx.strokeStyle='#0b6bcb';nx.lineWidth=2;nx.setLineDash([4,3]);nx.beginPath();nx.arc(s.x,s.y,9,0,7);nx.stroke();nx.setLineDash([]);}
   const s=m2s(e.x,e.y),h=heading()*Math.PI/180;nx.fillStyle='#0b6bcb';nx.beginPath();nx.arc(s.x,s.y,8,0,7);nx.fill();nx.strokeStyle='#fff';nx.lineWidth=2;nx.stroke();
   nx.strokeStyle='#0b6bcb';nx.lineWidth=3;nx.beginPath();nx.moveTo(s.x,s.y);nx.lineTo(s.x+Math.cos(h)*22,s.y+Math.sin(h)*22);nx.stroke();}
 }
 const L=run?run.log:lastLog;
 if(L)for(const g of L.gt.slice(-6)){const s=m2s(g.x,g.y);nx.strokeStyle='#c4372c';nx.lineWidth=3;nx.beginPath();nx.moveTo(s.x-6,s.y-6);nx.lineTo(s.x+6,s.y+6);nx.moveTo(s.x+6,s.y-6);nx.lineTo(s.x-6,s.y+6);nx.stroke();}
 nx.restore();
}
function pickAt(sx,sy){const G=Core.build(graph);let best=null,bd=28;
 for(const n of graph.nodes){if(!G.adj.get(n.id).length)continue;const x=n.x*nview.z+nview.ox,y=n.y*nview.z+nview.oy,d=Math.hypot(x-sx,y-sy);if(d<bd){bd=d;best=n;}}
 const card=$('#pickCard');if(!best){card.classList.toggle('show',false);return;}
 $('#pickName').textContent=labelOf(best);card.classList.toggle('show',true);
 const set=(sel)=>{picked.add(best.id);fillSelects();$(sel).value=best.id;fillFace(true);card.classList.toggle('show',false);drawNav();};
 $('#pickStart').onclick=()=>set('#sStart');$('#pickDest').onclick=()=>set('#sDest');}
panZoom(nv,nview,()=>{if(run&&SEGUI.on){SEGUI.on=false;nview.rot=null;segBtn();}drawNav();},{tap:(sx,sy)=>{if(nview.rot)[sx,sy]=rotPt(sx,sy,nview.rot,true);if(!run&&!gtMode){pickAt(sx,sy);return;}if(!gtMode)return;if(!run){msg('Prima premi Avvia.');return;}
 const x=(sx-nview.ox)/nview.z*graph.scale,y=(sy-nview.oy)/nview.z*graph.scale;
 let near=null,bd=Infinity;for(const n of graph.nodes){const d=Math.hypot(n.x*graph.scale-x,n.y*graph.scale-y);if(d<bd){bd=d;near=n;}}
 const e=run.est,err=e?Math.hypot(e.x-x,e.y-y):null,ll=toLatLon(x/graph.scale,y/graph.scale);
 run.log.gt.push({t:nowS(),step:run.idx,x:+x.toFixed(2),y:+y.toFixed(2),lon:ll&&+ll[0].toFixed(8),lat:ll&&+ll[1].toFixed(8),nearestNode:near&&near.id,estX:e&&+e.x.toFixed(2),estY:e&&+e.y.toFixed(2),conf:e&&+e.mass.toFixed(2),error:err&&+err.toFixed(2)});
 msg(err!=null?`Posizione reale segnata. Errore della stima: ${err.toFixed(2)} m.`:'Posizione reale segnata.');drawNav();}});
/* + e − durante il cammino cambiano quanto si vede, senza smettere di seguire; «adatta» diventa «ricentra» */
$('#nzIn').onclick=()=>{if(run&&SEGUI.on){SEGUI.m=Math.max(5,SEGUI.m/1.3);drawNav();return;}zoomAt(nview,nv.clientWidth/2,nv.clientHeight/2,1.3);drawNav();};
$('#nzOut').onclick=()=>{if(run&&SEGUI.on){SEGUI.m=Math.min(80,SEGUI.m*1.3);drawNav();return;}zoomAt(nview,nv.clientWidth/2,nv.clientHeight/2,1/1.3);drawNav();};
$('#nzFit').onclick=()=>{if(run){SEGUI.on=true;SEGUI.h=null;segBtn();drawNav();return;}nfit=true;drawNav();};
function segBtn(){const b=$('#nzFit');if(b){b.classList.toggle('ricentra',!!run&&!SEGUI.on);b.setAttribute('aria-label',run&&!SEGUI.on?'Ricentra: la mappa torna a seguirti':'Adatta');}}
addEventListener('resize',()=>{if($('#ed').classList.contains('on'))fitEd();else{nfit=true;drawNav();}});
