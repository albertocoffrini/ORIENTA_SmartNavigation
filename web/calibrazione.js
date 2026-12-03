/* Calibrazioni: 4 passi, passo da A a B, svolte; stato della sezione Prepara. */
/* ---------- calibrazione con 4 passi ---------- */
/* Rifà il contapassi sul segnale registrato (stessa logica di onMotion) con una soglia e un intervallo minimo dati */
function countSteps(S, thr, refr) {
  let above = false, last = -1e9;
  const T = [];
  for (const [t, a] of S) {
    if (!above && a > thr && t - last > refr) { above = true; last = t; T.push(t); }
    else if (above && a < thr * 0.6) above = false;
  }
  return T;
}
/* La verità è N passi: cerco soglia e intervallo minimo con cui il contapassi ne conta esattamente N.
   Tra le soglie che funzionano scelgo quella al centro dell'intervallo più ampio (la più robusta). */
function tuneDetector(S, N) {
  const out = { N, before: countSteps(S, settings.thr, settings.refr || 330).length };
  for (const refr of [330, 400, 450, 500, 550]) {
    let best = null, run0 = null;
    for (let thr = 0.3; thr <= 4.0001; thr += 0.05) {
      const ok = countSteps(S, thr, refr).length === N;
      if (ok && run0 === null) run0 = thr;
      if ((!ok || thr > 3.99) && run0 !== null) {
        const hi = ok ? thr : thr - 0.05;
        if (!best || hi - run0 > best.hi - best.lo) best = { lo: run0, hi };
        run0 = null;
      }
    }
    if (best) {
      const thr = +((best.lo + best.hi) / 2).toFixed(2), T = countSteps(S, thr, refr);
      return { ...out, ok: true, thr, refr, lo: +best.lo.toFixed(2), hi: +best.hi.toFixed(2), freq: T.length > 1 ? ((T.length - 1) * 1000) / (T[T.length - 1] - T[0]) : 1.7 };
    }
  }
  // nessuna combinazione dà esattamente N: prendo la soglia che ci va più vicino
  let near = { d: 1e9 };
  for (let thr = 0.3; thr <= 4.0001; thr += 0.05) { const n = countSteps(S, thr, 330).length; if (Math.abs(n - N) < near.d) near = { d: Math.abs(n - N), thr: +thr.toFixed(2), n }; }
  return { ...out, ok: false, thr: near.thr, refr: 330, got: near.n };
}
function step4Cal(live){return new Promise(async res=>{unlockSpeech();const show=t=>{if(live)live.innerHTML=t;};
 if(settings.sim)return res({ok:false,text:'Togli la Simulazione per calibrare il passo.'});
 if(run)return res({ok:false,text:'Ferma prima la navigazione.'});
 if(!(await ensureSensors()))return res({ok:false,text:'Sensori non disponibili.'});
 const me={on:false,S:[],live:0,dist:0};cal=me;
 const finish=()=>{me.on=false;if(cal===me)cal=null;
  // i passi veri sono 4 (li hai fatti tu): adatto il contapassi perché ne conti 4, qualunque cosa avesse visto
  const r=me.S.length>30?tuneDetector(me.S,4):null;
  if(!r||(!r.ok&&r.got<2))return res({ok:false,text:'Non ho sentito i passi. Tieni il telefono in mano mentre cammini e riprova.'});
  const h=(settings.height||170)/100,f=Math.min(2.6,Math.max(1.2,r.freq||1.7)),thr0=settings.thr;
  settings.hgait={a:+(0.25*h).toFixed(3),b:+(0.07*h).toFixed(3)};settings.stepLen=+(settings.hgait.a+settings.hgait.b*f).toFixed(3);
  settings.thr=r.thr;settings.refr=r.refr;settings.stepScale=1;
  settings.step4={steps:4,rilevati:r.before,freq:+f.toFixed(2),thr:r.thr,refr:r.refr,ok:r.ok,date:new Date().toISOString()};
  fitGait();saveSet();renderCal();renderSetup();
  const prima=r.before===4?'Il contapassi ne contava già 4.':`Il contapassi ne contava ${r.before}: ho ${r.thr>thr0?'alzato':'abbassato'} la soglia da ${thr0} a ${r.thr}`+(r.refr>330?` e allungato la pausa minima tra due passi a ${r.refr} ms`:'')+(r.ok?', ora ne conta 4.':`, ora ne conta ${r.got} (meglio di così non riesco: riprova camminando con passo regolare).`);
  say(`Fatto. Passo di circa ${Math.round(settings.stepLen*100)} centimetri.`);
  res({ok:true,text:`4 passi in ${(3/f).toFixed(1)} secondi → passo ${(settings.stepLen*100).toFixed(0)} cm. ${prima}`});};
 const go=()=>{if(me.started)return;me.started=true;me.on=true;me.S=[];me.live=0;me.t0=performance.now();say('Via.');
  const iv=setInterval(()=>{const now=performance.now(),rec=me.S.filter(p=>now-p[0]<1300);show(`Cammina: 4 passi, poi fermati. <span class="small mut">(il contapassi ne vede ${me.live})</span>`);
   const still=rec.length>15&&Math.max(...rec.map(p=>p[1]))<Math.max(0.45,0.4*settings.thr);
   if((me.live>=3&&still&&now-me.t0>2500)||now-me.t0>10000){clearInterval(iv);finish();}},200);};
 show('Stai fermo…');say('Stai fermo. Al via, fai quattro passi e fermati.',()=>setTimeout(go,300));setTimeout(go,5500);});}
$('#hCm').value=settings.height||170;$('#hCm').onchange=e=>{const v=+e.target.value;if(v>=120&&v<=215){settings.height=v;if(settings.step4){const h=v/100;settings.hgait={a:+(0.25*h).toFixed(3),b:+(0.07*h).toFixed(3)};fitGait();}saveSet();renderCal();}};
$('#c4Go').onclick=async()=>{$('#c4Go').disabled=true;const r=await step4Cal($('#c4Live'));$('#c4Go').disabled=false;$('#c4Go').textContent='Rifai';$('#c4Live').innerHTML=r.ok?`<div class="wz-ok">✓ ${r.text}</div>`:r.text;};

/* ---------- preparazione: stato dei passaggi ---------- */
function renderSetup(){
 const st={stSens:sens.nMot>0,stVoice:!!settings.voiceTried,stTurn:settings.axes!=='auto'||settings.hsrc==='compass',stStep:settings.calib.length>0||!!settings.step4};
 for(const k in st){const el=$('#'+k);if(!el)continue;el.classList.toggle('done',st[k]);const b=el.querySelector('.badge');b.classList.toggle('ok',st[k]);
  b.textContent=st[k]?'fatto':'da fare';}
 $('#setupBanner').classList.toggle('show',!settings.sim&&!(st.stTurn&&st.stStep));}
$('#setupBanner').onclick=()=>wzOpen();
setInterval(()=>{if($('#set').classList.contains('on'))renderSetup();},700);

/* ---------- calibrazione passo e andatura ---------- */
let cal=null;
/* lunghezza del passo: costante, oppure in funzione della cadenza se ci sono calibrazioni a velocità diverse */
function stepLenNow(){const G=settings.gait,k=settings.stepScale||1;if(G&&!settings.sim&&sens.f>0.8&&sens.f<3.5)return k*Math.min(1.2,Math.max(0.3,G.a+G.b*sens.f));return k*settings.stepLen;}
function fillCal(){const G=Core.build(graph),ns=graph.nodes.filter(n=>G.adj.get(n.id).length&&!generic(n)).sort((a,b)=>a.name.localeCompare(b.name,'it',{numeric:true}));
 const keep=[$('#cA').value,$('#cB').value],o=ns.map(n=>`<option value="${esc(n.id)}">${esc(n.name)}</option>`).join('');$('#cA').innerHTML=o;$('#cB').innerHTML=o;
 const has=id=>ns.some(n=>n.id===id);
 if(keep[0]&&has(keep[0])&&keep[1]&&has(keep[1])){$('#cA').value=keep[0];$('#cB').value=keep[1];}
 else{let best=null,bs=1e9;const N=ns.filter(n=>!generic(n));
  for(let i=0;i<N.length;i++)for(let j=i+1;j<N.length;j++){const A=Core.nodeM(G,N[i].id),B=Core.nodeM(G,N[j].id),d=Math.hypot(B.x-A.x,B.y-A.y);if(d<4||d>12)continue;
   const r=Core.route(G,N[i].id,N[j].id);if(!r||r.len>d*1.03)continue;const sc=Math.abs(d-6);if(sc<bs){bs=sc;best=[N[i].id,N[j].id];}}
  if(has('corrO')&&has('corrE'))best=['corrO','corrE'];if(best){$('#cA').value=best[0];$('#cB').value=best[1];}}
 calDist();renderCal();}
function calDist(){const G=Core.build(graph),a=$('#cA').value,b=$('#cB').value;if(!a||!b||a===b){$('#cDist').textContent='Scegli due punti diversi.';return null;}
 const A=Core.nodeM(G,a),B=Core.nodeM(G,b),straight=Math.hypot(B.x-A.x,B.y-A.y),r=Core.route(G,a,b),d=r?r.len:straight;
 $('#cDist').textContent=`Distanza: ${d.toFixed(2)} m`+(r&&r.len>straight*1.05?` lungo il grafo (in linea retta ${straight.toFixed(2)} m: segui il percorso)`:'');return d;}
$('#cA').onchange=$('#cB').onchange=()=>calDist();
/* conta i picchi dell'accelerazione registrata: indipendente dalla soglia attuale */
function analyse(S){if(S.length<30)return null;const v=S.map(x=>x[1]).sort((a,b)=>a-b),p90=v[Math.floor(v.length*0.9)],floor=Math.max(0.25,0.35*p90),P=[];
 for(let i=1;i<S.length-1;i++){const [t,a]=S[i];if(a<floor||a<S[i-1][1]||a<S[i+1][1])continue;const last=P[P.length-1];
  if(last&&t-last[0]<300){if(a>last[1])P[P.length-1]=[t,a];}else P.push([t,a]);}
 if(P.length<3)return null;const amps=P.map(p=>p[1]).sort((a,b)=>a-b),med=amps[Math.floor(amps.length/2)];
 return {steps:P.length,freq:(P.length-1)*1000/(P[P.length-1][0]-P[0][0]),thr:Math.min(4,Math.max(0.3,+(0.6*med).toFixed(1))),dur:(S[S.length-1][0]-S[0][0])/1000};}
function fitGait(){const C=settings.calib.filter(c=>c.freq>0.8&&c.freq<3.5);settings.gait=settings.hgait||null;if(!C.length)return;
 settings.stepLen=+(C.reduce((t,c)=>t+c.len,0)/C.length).toFixed(3);
 const fs=C.map(c=>c.freq);if(C.length<2||Math.max(...fs)-Math.min(...fs)<0.2)return;
 const n=C.length,mf=fs.reduce((a,b)=>a+b)/n,ml=C.reduce((t,c)=>t+c.len,0)/n;let sxy=0,sxx=0;C.forEach(c=>{sxy+=(c.freq-mf)*(c.len-ml);sxx+=(c.freq-mf)**2;});
 const b=sxy/sxx;if(b<0||b>0.6)return;settings.gait={a:+(ml-b*mf).toFixed(3),b:+b.toFixed(3)};}
function renderCal(){const C=settings.calib,G=settings.gait;
 $('#cRes').innerHTML=(C.length?C.map((c,i)=>`${i+1}. ${c.dist.toFixed(1)} m in ${c.steps} passi → <b>${c.len.toFixed(2)} m/passo</b> · ${c.freq.toFixed(2)} passi/s`).join('<br>')+'<br>':'Nessuna calibrazione.<br>')+
  `In uso: passo <b>${settings.stepLen.toFixed(2)} m</b>${(settings.stepScale||1)!==1?` (corretto in navigazione ×${(settings.stepScale).toFixed(2)})`:''}, soglia <b>${settings.thr}</b>`+(G?` · andatura: passo = ${G.a.toFixed(2)} + ${G.b.toFixed(2)} × passi/s (lento ${(G.a+G.b*1.5).toFixed(2)} m, veloce ${(G.a+G.b*2.2).toFixed(2)} m)`:(C.length>=2?' · per adattarsi all\'andatura ripeti a una velocità diversa':''));
 $('#stepLen').value=settings.stepLen;$('#thr').value=settings.thr;$('#thrV').textContent=settings.thr;}
$('#cGo').onclick=async()=>{unlockSpeech();
 if(cal&&cal.on){cal.on=false;const r=analyse(cal.S),d=cal.dist;$('#cGo').textContent='Inizia';$('#cGo').classList.add('pri');
  if(!r){$('#cLive').textContent='';say('Non ho riconosciuto abbastanza passi. Riprova tenendo il telefono in mano mentre cammini.');return;}
  const len=d/r.steps;
  if(len<0.3||len>1.2){$('#cLive').textContent='';say(`Risultato strano: ${r.steps} passi per ${d.toFixed(1)} metri. Controlla di essere partito e arrivato nei punti giusti e riprova.`);return;}
  settings.calib.push({dist:+d.toFixed(2),steps:r.steps,len:+len.toFixed(3),freq:+r.freq.toFixed(2),thr:r.thr,live:cal.live,date:new Date().toISOString()});
  if(settings.calib.length>8)settings.calib.shift();
  settings.thr=+(settings.calib.slice(-3).reduce((t,c)=>t+c.thr,0)/Math.min(3,settings.calib.length)).toFixed(1);
  fitGait();saveSet();renderCal();renderSetup();
  $('#cLive').textContent=`${r.steps} passi in ${r.dur.toFixed(1)} s → ${len.toFixed(2)} m per passo`;
  say(`Fatto. ${r.steps} passi, ${(len*100).toFixed(0)} centimetri per passo.`);return;}
 if(run){msg('Ferma prima la navigazione.');return;}
 if(settings.sim){msg('Togli la Simulazione per calibrare il passo.');return;}
 const d=calDist();if(!d)return;
 if(!(await ensureSensors()))return;
 cal={on:false,S:[],live:0,dist:d};$('#cGo').textContent='Sono arrivato';$('#cGo').classList.remove('pri');
 const me=cal,go=()=>{if(cal!==me||me.on||me.started)return;me.started=true;me.on=true;me.S=[];me.live=0;say('Via.');};
 say(`Mettiti fermo su ${nameOf($('#cA').value)}. Quando senti via, cammina fino a ${nameOf($('#cB').value)}.`,()=>setTimeout(go,400));
 setTimeout(go,6000);   // se la voce non funziona, parte comunque
 const tick=setInterval(()=>{if(!cal||!cal.on){if(!cal||$('#cGo').textContent==='Inizia')clearInterval(tick);return;}$('#cLive').textContent=`In corso… passi: ${cal.live}`;},250);};
$('#cReset').onclick=()=>{settings.calib=[];settings.gait=null;saveSet();renderCal();$('#cLive').textContent='';};
const CAL_DEF={stepLen:0.65,thr:1.2,refr:330,sign:1,axes:'auto',hsrc:'gyro',calib:[],gait:null,stepScale:1,step4:null,hgait:null};
$('#bResetCal').onclick=()=>{if(!confirm('Azzerare tutte le calibrazioni (passo, svolte, soglia, direzione)?'))return;
 if(typeof run!=='undefined'&&run)stopRun();Object.assign(settings,JSON.parse(JSON.stringify(CAL_DEF)));saveSet();
 try{localStorage.removeItem('gn.wz');}catch(e){}msg('Calibrazioni azzerate.');setTimeout(()=>location.reload(),600);};
$('#bResetPerm').onclick=()=>{if(!confirm('Azzerare i permessi salvati nell\'app e ricaricare la pagina?'))return;
 try{if(typeof run!=='undefined'&&run)stopRun();}catch(e){}try{if(conv.on)convStop();}catch(e){}
 settings.voice=false;saveSet();try{Object.keys(localStorage).filter(k=>/^gn\.(perm|wz|mic|sens)/.test(k)).forEach(k=>localStorage.removeItem(k));}catch(e){}
 location.reload();};

/* ---------- calibrazione svolte (usata da Prepara e dalla procedura guidata) ---------- */
function turnCal(){return new Promise(async res=>{unlockSpeech();
 if(settings.sim)return res({ok:false,text:'In simulazione la calibrazione non serve.'});
 if(!(await ensureSensors()))return res({ok:false,text:'Sensori non disponibili.'});
 const a0=sens.yA,b0=sens.yB,c0=sens.cYaw;say('Gira a destra di novanta gradi.');
 setTimeout(()=>{const dA=sens.yA-a0,dB=sens.yB-b0,useB=Math.abs(dB)>Math.abs(dA),d=useB?dB:dA,dc=sens.nComp?sens.cYaw-c0:null;
  const ctxt=dc==null?'Bussola: non disponibile':`Bussola: ${Math.round(Math.abs(dc))}°`;
  if(!sens.nRot){if(dc!=null&&Math.abs(dc)>45){settings.hsrc='compass';syncHsrc();saveSet();say('Uso la bussola.');return res({ok:true,deg:null,comp:dc,text:`Giroscopio non disponibile, uso la bussola (${Math.round(Math.abs(dc))}°).`});}
   return res({ok:false,text:'Il browser non fornisce né giroscopio né bussola.'});}
  if(Math.abs(d)<45){say('Ho sentito una rotazione troppo piccola. Riprova.');return res({ok:false,deg:d,comp:dc,text:`Giroscopio: solo ${Math.round(Math.abs(d))}°. Riprova girando di un quarto di giro pieno. · ${ctxt}`});}
  settings.axes=useB?'B':'A';settings.sign=d>0?1:-1;saveSet();say(`Fatto. Ho misurato ${Math.round(Math.abs(d))} gradi.`);
  res({ok:true,deg:Math.abs(d),comp:dc,text:`Giroscopio: ${Math.round(Math.abs(d))}° · ${ctxt}`});},4500);});}
$('#bCal').onclick=async()=>{const r=await turnCal();msg(r.text);renderSetup();};
