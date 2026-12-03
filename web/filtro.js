/* Filtro a particelle sul grafo: percorsi, ipotesi di posizione, stima, domande. Nessun accesso alla pagina. */
const Core=(()=>{
const D=Math.PI/180,SEP='\t';
const norm=a=>{a=((a+180)%360+360)%360-180;return a===-180?180:a;};
const randn=()=>{let u=0,v=0;while(!u)u=Math.random();while(!v)v=Math.random();return Math.sqrt(-2*Math.log(u))*Math.cos(2*Math.PI*v);};
function build(g){
 const byId=new Map(),adj=new Map(),s=g.scale||0.01;
 for(const n of g.nodes){byId.set(n.id,n);adj.set(n.id,[]);}
 for(const [a,b] of g.edges){
  if(a===b||!byId.has(a)||!byId.has(b)||adj.get(a).some(e=>e.to===b))continue;
  const A=byId.get(a),B=byId.get(b),dx=(B.x-A.x)*s,dy=(B.y-A.y)*s,len=Math.hypot(dx,dy),hd=Math.atan2(dy,dx)/D;
  adj.get(a).push({to:b,len,hd});adj.get(b).push({to:a,len,hd:norm(hd+180)});
 }
 return {g,s,byId,adj};
}
const E=(G,a,b)=>G.adj.get(a).find(e=>e.to===b);
const nodeM=(G,id)=>{const n=G.byId.get(id);return {x:n.x*G.s,y:n.y*G.s};};
function ppos(G,p){const A=nodeM(G,p.a),B=nodeM(G,p.b),e=E(G,p.a,p.b);const t=e.len>0?Math.min(1,Math.max(0,p.d/e.len)):0;return {x:A.x+(B.x-A.x)*t,y:A.y+(B.y-A.y)*t};}
function init(G,start,facing,N=300){
 const out=G.adj.get(start)||[];if(!out.length)throw new Error('Il nodo di partenza non ha archi');
 const P=[];
 for(let i=0;i<N;i++){let to=facing;if(!to||!E(G,start,to)||Math.random()<0.15)to=out[Math.floor(Math.random()*out.length)].to;
  P.push({a:start,b:to,d:0,w:1/N,k:1+0.1*randn(),ho:6*randn(),wait:false,lt:-99});}
 return P;
}
function choose(G,node,from,h,waitW){
 const opts=G.adj.get(node),ws=[];let tot=waitW;
 for(const o of opts){const df=norm(h-o.hd);let w=Math.exp(-(df*df)/(2*35*35));if(o.to===from)w*=0.15;ws.push(w);tot+=w;}
 let r=Math.random()*tot;
 for(let i=0;i<opts.length;i++){r-=ws[i];if(r<=0)return opts[i];}
 return null;
}
function normalize(P){let s=0;for(const p of P)s+=p.w;if(!(s>0)){for(const p of P)p.w=1/P.length;return;}for(const p of P)p.w/=s;}
const neff=P=>1/P.reduce((s,p)=>s+p.w*p.w,0);
function resample(P){const N=P.length,out=[];let c=P[0].w,i=0;const u0=Math.random()/N;
 for(let j=0;j<N;j++){const u=u0+j/N;while(u>c&&i<N-1){i++;c+=P[i].w;}out.push({...P[i],w:1/N});}return out;}
function step(G,P,h,L,idx){
 for(const p of P){
  const hp=norm(h+p.ho),adv=Math.max(0,L*p.k*(1+0.12*randn()));
  let e=E(G,p.a,p.b);
  if(p.wait){
   const o=choose(G,p.b,p.a,hp,0.35);
   if(!o){p.w*=0.7;p.ho+=0.5*randn();continue;}
   if(Math.abs(norm(o.hd-e.hd))>45)p.lt=idx;
   p.a=p.b;p.b=o.to;p.d=adv*0.5;p.wait=false;e=o;
  }else{
   if(Math.abs(norm(hp-e.hd))>120&&Math.random()<0.8){p.d=Math.max(0,e.len-p.d);[p.a,p.b]=[p.b,p.a];e=E(G,p.a,p.b);p.lt=idx;}
   p.d+=adv;let g=0;
   while(p.d>=e.len&&g++<20){
    const left=p.d-e.len,o=choose(G,p.b,p.a,hp,0.25);
    if(!o){p.d=e.len;p.wait=true;break;}
    if(Math.abs(norm(o.hd-e.hd))>45)p.lt=idx;
    p.a=p.b;p.b=o.to;p.d=left;e=o;
   }
  }
  const df=norm(hp-e.hd);p.w*=Math.exp(-(df*df)/(2*30*30))+0.02;p.ho+=0.5*randn();
 }
 normalize(P);return neff(P)<P.length/2?resample(P):P;
}
function estimate(G,P){
 const m=new Map(),pos=P.map(p=>ppos(G,p));
 P.forEach((p,i)=>{const k=p.a<p.b?p.a+SEP+p.b:p.b+SEP+p.a;let r=m.get(k);if(!r){r={w:0,x:0,y:0,dir:new Map()};m.set(k,r);}
  r.w+=p.w;r.x+=pos[i].x*p.w;r.y+=pos[i].y*p.w;const dk=p.a+SEP+p.b;r.dir.set(dk,(r.dir.get(dk)||0)+p.w);});
 const arr=[...m.values()].sort((a,b)=>b.w-a.w),t=arr[0];
 let best=null,bw=-1;for(const [k,w] of t.dir)if(w>bw){bw=w;best=k;}
 const [a,b]=best.split(SEP),x=t.x/t.w,y=t.y/t.w,B=nodeM(G,b);
 let near=0;P.forEach((p,i)=>{if(Math.hypot(pos[i].x-x,pos[i].y-y)<2)near+=p.w;});
 let alt=null;for(const r of arr.slice(1)){const ax=r.x/r.w,ay=r.y/r.w;if(Math.hypot(ax-x,ay-y)>2){alt={w:r.w,x:ax,y:ay};break;}}
 return {a,b,x,y,mass:near,distNext:Math.hypot(B.x-x,B.y-y),alt};
}
const TYPEQ={porta:'Sei vicino a una porta?',stanza:'Sei dentro una stanza?',incrocio:'Sei in un punto dove puoi andare in più direzioni?',scale:'Sei vicino a delle scale?',ascensore:'Sei vicino a un ascensore?'};
function questions(G,R=1.5){
 const qs=[];
 for(const n of G.g.nodes){if(!n.name||/^n\d+$/.test(n.name)||!G.adj.get(n.id).length)continue;const c=nodeM(G,n.id);
  qs.push({id:'n:'+n.id,text:`Sei vicino a ${n.name}?`,pred:q=>Math.hypot(q.x-c.x,q.y-c.y)<R});}
 for(const t in TYPEQ){const cs=G.g.nodes.filter(n=>n.type===t&&G.adj.get(n.id).length).map(n=>nodeM(G,n.id));
  if(cs.length)qs.push({id:'t:'+t,text:TYPEQ[t],pred:q=>cs.some(c=>Math.hypot(q.x-c.x,q.y-c.y)<R)});}
 return qs;
}
function bestQuestion(G,P,skip){
 const pos=P.map(p=>ppos(G,p));let best=null;
 for(const q of questions(G)){if(skip&&skip.has(q.id))continue;let y=0;pos.forEach((c,i)=>{if(q.pred(c))y+=P[i].w;});
  if(y<0.1||y>0.9)continue;const H=-(y*Math.log2(y)+(1-y)*Math.log2(1-y));if(!best||H>best.H)best={...q,pYes:y,H};}
 return best;
}
function answer(G,P,q,yes,rel=0.9){for(const p of P){const m=q.pred(ppos(G,p));p.w*=(m===yes)?rel:1-rel;}normalize(P);return resample(P);}
function route(G,src,dst){
 const dist=new Map([[src,0]]),prev=new Map(),Q=new Set([src]),done=new Set();
 while(Q.size){let u=null,bd=Infinity;for(const v of Q){const d=dist.get(v);if(d<bd){bd=d;u=v;}}Q.delete(u);if(u===dst)break;done.add(u);
  for(const e of G.adj.get(u)){if(done.has(e.to))continue;const nd=bd+e.len;if(nd<(dist.has(e.to)?dist.get(e.to):Infinity)){dist.set(e.to,nd);prev.set(e.to,u);Q.add(e.to);}}}
 if(!dist.has(dst))return null;const path=[dst];while(path[0]!==src)path.unshift(prev.get(path[0]));return {path,len:dist.get(dst)};
}
function turnText(dl){const a=Math.abs(dl);if(a<30)return 'prosegui dritto';if(a>140)return 'torna indietro';const s=dl>0?'destra':'sinistra';return a<60?`tieni la ${s}`:`gira a ${s}`;}
return {norm,randn,build,E,nodeM,ppos,init,step,estimate,questions,bestQuestion,answer,route,turnText,normalize,resample};
})();
