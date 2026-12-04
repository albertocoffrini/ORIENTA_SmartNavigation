/* Navigazione: avvio/stop, passi → filtro, indicazioni in anticipo, domande. */
/* ---------- navigation ---------- */
let run=null,lastLog=null,gtMode=false;
const nv=$('#nv'),nx=nv.getContext('2d');
let msgT=0;const msg=t=>{const m=$('#msg');clearTimeout(msgT);if(!t){m.classList.remove('show');return;}m.textContent=t;m.classList.add('show');msgT=setTimeout(()=>m.classList.remove('show'),Math.max(4000,t.length*70));};
$('#msg').onclick=()=>msg('');
const picked=new Set();
function fillSelects(){
 const G=Core.build(graph),all=graph.nodes.filter(n=>G.adj.get(n.id).length),keep=[$('#sStart').value,$('#sDest').value];
 const ns=all.filter(n=>!generic(n)||picked.has(n.id)||keep.includes(n.id)).sort((a,b)=>generic(a)-generic(b)||a.name.localeCompare(b.name,'it',{numeric:true}));
 const opt=n=>`<option value="${esc(n.id)}">${esc(labelOf(n))}</option>`;
 $('#sStart').innerHTML=ns.map(opt).join('');$('#sDest').innerHTML='<option value="">Nessuna – segui solo la posizione</option>'+ns.map(opt).join('');
 const has=id=>ns.some(n=>n.id===id);
 if(keep[0]&&has(keep[0]))$('#sStart').value=keep[0];else if(has('ingresso'))$('#sStart').value='ingresso';
 if(keep[1]&&has(keep[1]))$('#sDest').value=keep[1];
 fillFace(false);if(!all.length)msg('Il grafo è vuoto: crealo nella Pianta o importa un grafo.');
}
function fillFace(auto){const G=Core.build(graph),s=$('#sStart').value,d=$('#sDest').value,prev=$('#sFace').value,out=s?G.adj.get(s):[];
 $('#sFace').innerHTML=out.map(e=>`<option value="${esc(e.to)}">${esc(towardName(s,e.to,G))}</option>`).join('');
 let v=!auto&&out.some(e=>e.to===prev)?prev:null;
 if(!v&&d&&d!==s){const r=Core.route(G,s,d);if(r&&r.path.length>1)v=r.path[1];}
 if(v)$('#sFace').value=v;faceText();}
function faceText(){const s=$('#sStart').value,f=$('#sFace').value;$('#faceText').innerHTML=s&&f?`Mettiti su <b>${esc(nameOf(s))}</b> e girati verso <b>${esc(towardName(s,f))}</b>.`:'';}
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
$('#sStart').onchange=()=>{fillFace(true);drawNav();};$('#sDest').onchange=()=>{fillFace(true);drawNav();};$('#sFace').onchange=()=>{faceText();drawNav();};
$('#stepLen').value=settings.stepLen;$('#thr').value=settings.thr;$('#thrV').textContent=settings.thr;$('#sim').checked=settings.sim;$('#voice').checked=settings.voice;$('#simRow').style.display=settings.sim?'flex':'none';
$('#stepLen').onchange=e=>{const v=parseFloat(e.target.value);if(v>0.2&&v<1.5){settings.stepLen=v;saveSet();}};
$('#thr').oninput=e=>{settings.thr=parseFloat(e.target.value);$('#thrV').textContent=settings.thr;saveSet();};
$('#sim').onchange=e=>{settings.sim=e.target.checked;$('#simRow').style.display=settings.sim?'flex':'none';saveSet();renderSetup();};
$('#hsrc').value=settings.hsrc;
function syncHsrc(){$$('#hsrcSeg button').forEach(b=>b.classList.toggle('on',b.dataset.v===settings.hsrc));$('#hsrc').value=settings.hsrc;}
$$('#hsrcSeg button').forEach(b=>b.onclick=()=>{settings.hsrc=b.dataset.v;saveSet();syncHsrc();renderSetup();if(run)msg('La nuova scelta vale dalla prossima navigazione.');});syncHsrc();
$('#voice').onchange=e=>{settings.voice=e.target.checked;saveSet();};
$('#macVoice').checked=settings.macVoice!==false;$('#macVoice').onchange=e=>{settings.macVoice=e.target.checked;saveSet();};
const useCompass=()=>settings.hsrc==='compass'&&!settings.sim;
const heading=()=>run.h0+(useCompass()?sens.cYaw-run.c0:settings.sign*sens.yaw)+run.corr;
const nowS=()=>run?+((performance.now()-run.t0)/1000).toFixed(2):0;
function logEv(type,text){run.log.events.push({t:nowS(),type,text});}
let wake=null;
function runBtn(){const b=$('#bRun');if(!b)return;b.lastChild.textContent=run?'Ferma':'Avvia';}
async function startRun(){
 unlockSpeech();
 if(run){stopRun();return;}
 msg('');const G=Core.build(graph),s=$('#sStart').value,f=$('#sFace').value,d=$('#sDest').value||null;
 if(!s){msg('Scegli il nodo di partenza.');return;}
 if(!settings.sim&&!(await ensureSensors()))return;
 try{wake=await navigator.wakeLock.request('screen');}catch(e){}
 const e0=Core.E(G,s,f)||G.adj.get(s)[0];
 sens.yaw=0;
 if(useCompass()&&!sens.nComp){msg('La bussola non risponde su questo telefono/browser: scegli Giroscopio.');return;}
 run={c0:sens.cYaw,G,P:Core.init(G,s,e0.to),idx:0,h0:e0.hd,corr:0,dest:d,ann:new Set(),lastAsk:-99,asked:new Map(),q:null,arrived:false,est:null,t0:performance.now(),
  log:{app:'Orienta',version:1,date:new Date().toLocaleString('it-IT'),graph:graph.name,settings:{...settings},start:s,facing:e0.to,dest:d,steps:[],questions:[],gt:[],events:[],raw:[],rawFormat:'[ms, accelerazione lineare m/s², yaw integrato °]'}};
 run.est=Core.estimate(G,run.P);
 document.body.classList.add('running');nfit=true;SEGUI.on=true;SEGUI.h=null;segBtn();
 let t=`Partenza da ${nameOf(s)}.`;
 if(d){const r=Core.route(G,s,d);if(!r)t+=' Destinazione non raggiungibile nel grafo.';else if(r.path.length<2){t+=' Sei già a destinazione.';}else{const e1=Core.E(G,s,r.path[1]),tt=Core.turnText(Core.norm(e1.hd-e0.hd));
  t+=` Destinazione ${nameOf(d)}, circa ${Math.round(r.len)} metri. `+(tt==='prosegui dritto'?`Vai avanti verso ${towardName(s,r.path[1],G)}.`:`Prima ${tt}, poi vai verso ${towardName(s,r.path[1],G)}.`);}}
 say(t);drawNav();status();
runBtn();
 if(settings.voice&&!IOS&&!HF.on)convStart();else conv.state();
}
function stopRun(){if(!run)return;setTimeout(runBtn,0);convStop();logEv('stop','');lastLog=run.log;run=null;$('#qbox').style.display='none';document.body.classList.remove('running');nfit=true;segBtn();try{wake&&wake.release();}catch(e){}say('Navigazione fermata.');drawNav();}
$('#vStop').onclick=()=>{unlockSpeech();stopRun();};
$('#bRun').onclick=()=>{$('#bRun').classList.remove('pulse');$('#routeLive').style.display='none';if(run){stopRun();return;}startRun();};
function onStep(){
 sens.steps++;if(cal&&cal.on)cal.live++;if(!run){$('#vSteps').textContent=sens.steps;return;}
 run.idx++;const h=heading();
 const L=stepLenNow();run.P=Core.step(run.G,run.P,h,L,run.idx);
 const est=run.est=Core.estimate(run.G,run.P);
 if(est.mass>0.8){const e=Core.E(run.G,est.a,est.b),df=Core.norm(e.hd-h);if(Math.abs(df)<25)run.corr+=0.15*df;}
 run.log.steps.push({t:nowS(),i:run.idx,heading:+Core.norm(h).toFixed(1),x:+est.x.toFixed(2),y:+est.y.toFixed(2),conf:+est.mass.toFixed(2),edge:[est.a,est.b]});
 if(!run.q){guide(est);maybeAsk(est,false);}
 // le ipotesi con il passo giusto sopravvivono: quando la stima è sicura, sposto un po' la lunghezza del passo verso la loro media
 if(!settings.sim&&run.idx%15===0&&est.mass>0.75){let kb=0;for(const p of run.P)kb+=p.w*p.k;const f=1+0.5*(kb-1);
  if(Math.abs(kb-1)>0.02){settings.stepScale=Math.min(1.25,Math.max(0.8,(settings.stepScale||1)*f));for(const p of run.P)p.k/=f;saveSet();logEv('passo-auto',settings.stepScale.toFixed(3));}}
 drawNav();status();
}
function pathLen(from,extra){const r=Core.route(run.G,from,run.dest);return r?r.len+extra:Infinity;}
function maneuvers(G,est){const r=Core.route(G,est.b,run.dest);if(!r)return null;
 const path=[est.a,...r.path],list=[];let d=est.distNext;
 for(let i=1;i<path.length-1;i++){const ein=Core.E(G,path[i-1],path[i]),eo=Core.E(G,path[i],path[i+1]);if(!ein||!eo)break;const df=Core.norm(eo.hd-ein.hd),deg=G.adj.get(path[i]).length;
  if(Math.abs(df)>=30&&Math.abs(df)<=140&&(deg>2||Math.abs(df)>=50))list.push({node:path[i],next:path[i+1],dist:d,tt:Core.turnText(df)});
  d+=eo.len;if(list.length>=2)break;}
 return {list,total:est.distNext+r.len};}
/* arrivata: la meta si chiude ma Orienta continua a seguire la persona; una nuova meta riparte da qui, senza perdere la direzione */
function arrivo(){const d=run.dest;run.arrived=true;run.arrivedAt=d;run.dest=null;run.ann=new Set();run.log.events.push({t:nowS(),type:'arrivo',text:nameOf(d)});
 $('#sDest').value='';say(`Ci sei: ${nameOf(d)}. Dimmi se vuoi andare da un'altra parte, oppure tocca Ferma.`);drawNav();status();}
function guide(est){
 if(!run.dest||run.arrived||est.mass<0.45)return;
 const G=run.G,D=Core.nodeM(G,run.dest),once=(k,t)=>{if(run.ann.has(k))return false;run.ann.add(k);say(t);return true;};
 if(Math.hypot(D.x-est.x,D.y-est.y)<1){arrivo();return;}
 const A=Core.nodeM(G,est.a),dA=Math.hypot(A.x-est.x,A.y-est.y);
 const viaB=pathLen(est.b,est.distNext),viaA=est.a===run.dest?dA:pathLen(est.a,dA);
 if(viaA+0.5<viaB){once('back'+est.a+'>'+est.b,`Stai andando nella direzione sbagliata: torna indietro verso ${nameOf(est.a)}.`);return;}
 const M=maneuvers(G,est);if(!M)return;
 const steps=m=>Math.max(1,Math.round(m/stepLenNow())),cap=t=>t[0].toUpperCase()+t.slice(1),early=Math.max(4.5,6*stepLenNow());
 const m=M.list[0];
 if(!m||m.dist>=M.total-0.05){   // nessuna svolta prima della destinazione
  if(M.total<=early)once('arr-near',`${cap(nameOf(run.dest))} tra circa ${steps(M.total)} passi.`);
  else if(M.total>8)once('arr-str'+est.a,`Prosegui dritto per circa ${Math.round(M.total)} metri, fino a ${nameOf(run.dest)}.`);
  return;}
 const m2=M.list[1],then=m2&&m2.dist-m.dist<4?`, poi subito ${m2.tt.replace('gira a ','a ').replace('tieni la ','a ')}`:'',tw=towardName(m.node,m.next,G);
 if(m.dist<=1.3){run.ann.add('pre'+m.node);once('now'+m.node,`${cap(m.tt)} ora${then}, verso ${tw}.`);}
 else if(m.dist<=early)once('pre'+m.node,`Tra circa ${steps(m.dist)} passi ${m.tt}${then}, verso ${tw}.`);
 else if(m.dist>8)once('str'+m.node,`Prosegui dritto per circa ${Math.round(m.dist)} metri, poi ${m.tt}.`);
}
function maybeAsk(est,force){
 if(!run||run.q)return false;
 if(!force&&(est.mass>=0.6||run.idx-run.lastAsk<6))return false;
 const skip=new Set([...run.asked].filter(([,i])=>run.idx-i<10).map(([id])=>id));
 const q=Core.bestQuestion(run.G,run.P,force?null:skip);if(!q)return false;
 run.q=q;run.lastAsk=run.idx;run.asked.set(q.id,run.idx);$('#qtext').textContent=q.text;$('#qbox').style.display='block';say(q.text,listen);return true;
}
function answerQ(a){
 if(!run||!run.q)return;const q=run.q;run.q=null;$('#qbox').style.display='none';
 run.log.questions.push({t:nowS(),step:run.idx,text:q.text,answer:a,pYesBefore:+q.pYes.toFixed(2)});
 if(a!=='dk'){run.P=Core.answer(run.G,run.P,q,a==='yes');run.est=Core.estimate(run.G,run.P);}
 setInstr('Grazie.');guide(run.est);drawNav();status();
}
$('#qYes').onclick=()=>answerQ('yes');$('#qNo').onclick=()=>answerQ('no');$('#qDk').onclick=()=>answerQ('dk');
$('#bAsk').onclick=()=>{if(!run){msg('Prima premi Avvia.');return;}if(!maybeAsk(run.est,true))say('Non ho domande utili: le ipotesi sono già concentrate, oppure il grafo non ha nomi o tipi che le distinguono.');};
$('#bGt').onclick=()=>{gtMode=!gtMode;$('#bGt').classList.toggle('on',gtMode);$('#bGt').textContent=gtMode?'Tocca la mappa…':'Segna dove sono';};
