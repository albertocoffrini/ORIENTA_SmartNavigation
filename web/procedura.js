/* Procedura guidata: una calibrazione per pagina, con Salta. */
/* ---------- procedura guidata: una calibrazione per pagina ---------- */
const WZ={i:0,res:{},timers:[]};
const wzT=(f,ms)=>{const t=setInterval(f,ms);WZ.timers.push(t);return t;};
const wzClear=()=>{WZ.timers.forEach(clearInterval);WZ.timers=[];};
const ICON={hi:'<path d="M12 2l7 19-7-4-7 4 7-19z"/>',sens:'<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/>',voice:'<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16 9a3 3 0 0 1 0 6M19 6a7 7 0 0 1 0 12"/>',
 mic:'<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',turn:'<path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/>',step:'<path d="M7 20c-2 0-3-2-2.5-4S7 12 8 12s1.5 2 1 4-1 4-2 4zM16 12c-1 0-2-2-1.5-4s2.5-4 3.5-4 1.5 2 1 4-2 4-3 4z"/>',end:'<path d="M20 6L9 17l-5-5"/>'};
function wzHead(icon,title,text){return `<div class="wz-ic"><svg class="i" viewBox="0 0 24 24">${ICON[icon]}</svg></div><h2>${title}</h2><p class="lead">${text}</p>`;}
function wzOk(t){return `<div class="wz-ok">✓ ${t}</div>`;}
function wzStepCal(id,title,text){return {id,icon:'step',title,needs:true,render(el){
  const G=Core.build(graph),ns=graph.nodes.filter(n=>G.adj.get(n.id).length).sort((a,b)=>a.name.localeCompare(b.name)),o=ns.map(n=>`<option value="${esc(n.id)}">${esc(n.name)}</option>`).join('');
  el.innerHTML=wzHead('step',title,text)+`<div class="row"><label class="field grow"><span>Parto da</span><select id="wA">${o}</select></label><label class="field grow"><span>Arrivo a</span><select id="wB">${o}</select></label></div>
   <div id="wDist" class="small mut" style="margin:8px 0 14px"></div><button class="btn pri xl" id="wGo">Inizia</button><div id="wLive" class="wz-live"></div>`;
  fillCal();$('#wA').value=$('#cA').value;$('#wB').value=$('#cB').value;
  const sync=()=>{$('#cA').value=$('#wA').value;$('#cB').value=$('#wB').value;calDist();$('#wDist').textContent=$('#cDist').textContent;};sync();
  $('#wA').onchange=$('#wB').onchange=sync;const n0=settings.calib.length;
  $('#wGo').onclick=()=>{sync();$('#cGo').click();};
  wzT(()=>{if(!$('#wGo'))return;const going=$('#cGo').textContent!=='Inizia';$('#wGo').textContent=going?'Sono arrivato':'Inizia';$('#wGo').classList.toggle('danger',going);$('#wGo').classList.toggle('pri',!going);
   const live=$('#cLive').textContent;if(settings.calib.length>n0){const c=settings.calib[settings.calib.length-1];$('#wLive').innerHTML=wzOk(`${c.steps} passi → ${(c.len*100).toFixed(0)} cm per passo`)+'<div class="small mut">Puoi ripetere per una misura più precisa, oppure andare avanti.</div>';wzDone();}
   else $('#wLive').textContent=live;},250);}};}
WZ.steps=[
 {id:'intro',icon:'hi',skip:false,next:'Inizia',render(el){el.innerHTML=wzHead('hi','Prepariamo il telefono','Ti guido una cosa per volta. Ci vogliono circa 2 minuti e puoi saltare qualsiasi passaggio.')+
  `<ol class="wz-list"><li>Sensori di movimento</li><li>Voce</li><li>Microfono e assistente</li><li>Svolte</li><li>Passo (4 passi)</li></ol>
  <p class="small mut">Ti servono un punto della casa dove camminare dritto per qualche metro e il telefono in mano.</p>`;}},
 {id:'sens',icon:'sens',title:'Sensori',needs:true,render(el){
  el.innerHTML=wzHead('sens','Sensori di movimento','Servono per contare i passi e capire quando giri. Su iPhone, quando compare la richiesta, tocca <b>Consenti</b>.')+
   `<button class="btn pri xl" id="wSens">Attiva i sensori</button><div class="meter" style="margin:18px 0 8px"><i id="wBar" style="width:0"></i></div><div id="wSensT" class="wz-live"></div>`;
  $('#wSens').onclick=async()=>{unlockSpeech();await ensureSensors();};
  wzT(()=>{const b=$('#wBar');if(!b)return;b.style.width=Math.min(100,sens.aS/4*100)+'%';
   if(!window.isSecureContext)$('#wSensT').innerHTML='La pagina è aperta da un indirizzo <b>http</b>: il telefono non dà i sensori. Aprila dal link <b>https</b>.';
   else if(sens.nMot>0){$('#wSensT').innerHTML=wzOk(`Funzionano: ${sens.rate||'…'} letture al secondo`)+'<div class="small mut">Muovi il telefono: la barra si muove.</div>';$('#wSens').textContent='Sensori attivi';wzDone();}},200);}},
 {id:'voice',icon:'voice',title:'Voce',needs:true,render(el){
  el.innerHTML=wzHead('voice','Voce','Le indicazioni ti vengono lette ad alta voce. Togli il silenzioso e alza il volume.')+(TTS.ok?'<p class="small mut">Voce <b>Paola</b>, generata dal Mac: più naturale di quella del telefono.</p>':'')+
   `<button class="btn pri xl" id="wVoice">Fammi sentire la voce</button><div id="wVoiceQ" style="display:none;margin-top:18px"><b>L'hai sentita?</b>
   <div class="row" style="margin-top:10px"><button class="btn grow" id="wvYes">Sì</button><button class="btn grow" id="wvNo">No</button></div></div><div id="wVoiceT" class="wz-live"></div>`;
  $('#wVoice').onclick=()=>{unlockSpeech();say('Ciao! Se mi senti, tocca sì.');settings.voiceTried=true;saveSet();$('#wVoiceQ').style.display='block';};
  $('#wvYes').onclick=()=>{$('#wVoiceT').innerHTML=wzOk('La voce funziona');wzDone();};
  $('#wvNo').onclick=()=>{$('#wVoiceT').innerHTML='Controlla: <b>interruttore del silenzioso</b> sul lato dell\'iPhone, <b>volume</b> con i tasti laterali, nessuna cuffia Bluetooth collegata. Poi riprova. Anche senza voce le indicazioni compaiono scritte.';};}},
 {id:'mic',icon:'mic',title:'Microfono',needs:true,render(el){
  el.innerHTML=wzHead('mic','Parlare con Echo Path','Facoltativo. Mentre cammini puoi dire cosa succede e Echo Path corregge la tua posizione.')+
   `<button class="btn pri xl" id="wMic">Prova: tocca e di' «passo una porta a destra»</button><div id="wMicT" class="wz-live"></div>
   <form id="wMicF" class="row" style="margin-top:12px"><input id="wMicIn" class="grow" placeholder="…oppure detta qui col microfono della tastiera" autocomplete="off" style="min-height:44px;border-radius:12px;border:1px solid var(--line);background:var(--surface2);padding:0 12px;font-size:16px;-webkit-user-select:text;user-select:text"><button class="btn" type="submit">Prova</button></form>
   <label class="switch" style="margin-top:12px">Ascoltami durante la navigazione<input type="checkbox" id="wVoiceOn"></label><div id="wLlm" class="small mut" style="margin-top:8px"></div>`;
  $('#wVoiceOn').checked=settings.voice;$('#wVoiceOn').onchange=e=>{settings.voice=e.target.checked;$('#voice').checked=settings.voice;saveSet();};
  llmCheck().then(()=>{const w=$('#wLlm');if(w)w.innerHTML=$('#llmInfo').innerHTML;});
  const wTry=async t=>{$('#wMicT').innerHTML=`Ho sentito: «${esc(t)}»<br>Controllo…`;let ev=[];
   try{ev=(await chiediAlMac('api/regole',t)).eventi||[];}catch(e){$('#wMicT').innerHTML=`Ho sentito: «${esc(t)}»<br>Il Mac non risponde: controlla che il server sia acceso.`;return;}
   $('#wMicT').innerHTML=`Ho sentito: «${esc(t)}»<br>`+(ev.length?wzOk('Ho capito: '+ev.join(', ')):'Non l\'ho riconosciuta come frase sulla posizione: riprova.');
   if(ev.length){settings.voice=true;$('#voice').checked=true;$('#wVoiceOn').checked=true;saveSet();wzDone();}};
  $('#wMicF').onsubmit=e=>{e.preventDefault();const v=$('#wMicIn').value.trim();if(v)wTry(v);};
  $('#wMic').onclick=async()=>{unlockSpeech();
   if(await hfCheck()){const T=$('#wMicT');if(HF.on&&HF.sink){hfStop();HF.sink=null;HF.liveEl=null;T.textContent='Fermato.';return;}
    if(HF.on)hfStop();HF.liveEl=T;HF.sink=async t=>{T.innerHTML='';await wTry(t);if($('#wMicT').querySelector('.wz-ok')){HF.sink=null;HF.liveEl=null;hfStop();}};
    if(await hfStart()){T.textContent='In ascolto… di\' «passo una porta a destra» (tocca di nuovo per fermare)';return;}HF.sink=null;HF.liveEl=null;}
   if(!SRec){$('#wMicT').textContent='Questo browser non ha il riconoscimento vocale: usa il campo qui sotto con il microfono della tastiera.';return;}
   try{speechSynthesis.cancel();ttsAudio.pause();}catch(e){}
   const r=new SRec();r.lang='it-IT';r.maxAlternatives=1;r.interimResults=true;r.continuous=false;let got=false,last='';
   $('#wMicT').textContent='Attendo il microfono…';
   r.onstart=()=>{$('#wMicT').textContent='Parla ora…';};
   r.onresult=e=>{const res=e.results[e.results.length-1];last=res[0].transcript;$('#wMicT').textContent='«'+last+'»';if(res.isFinal){got=true;wTry(last);}};
   r.onerror=e=>{got=true;$('#wMicT').textContent=recWhy(e.error)+' Puoi anche usare il campo qui sotto.';};
   r.onend=()=>{if(!got){if(last)wTry(last);else $('#wMicT').textContent=recWhy('no-speech')+' Oppure usa il campo qui sotto.';}};
   try{r.start();}catch(e){$('#wMicT').textContent='Non riesco ad avviare il microfono: riprova tra un secondo.';}};}},
 {id:'turn',icon:'turn',title:'Svolte',needs:true,render(el){
  el.innerHTML=wzHead('turn','Svolte','Tieni il telefono davanti a te, come quando cammini. Tocca Inizia e, quando senti «gira», fai un quarto di giro verso <b>destra</b> e fermati.')+
   `<button class="btn pri xl" id="wTurn">Inizia</button><div id="wTurnT" class="wz-live"></div>
   <div id="wSrc" style="display:none;margin-top:14px"><div class="field"><span>Per la direzione usa</span><div class="seg" id="wSeg"><button data-v="gyro">Giroscopio</button><button data-v="compass">Bussola</button></div></div></div>`;
  const seg=()=>$$('#wSeg button').forEach(b=>b.classList.toggle('on',b.dataset.v===settings.hsrc));
  $$('#wSeg button').forEach(b=>b.onclick=()=>{settings.hsrc=b.dataset.v;saveSet();syncHsrc();seg();});
  $('#wTurn').onclick=async()=>{$('#wTurn').disabled=true;$('#wTurnT').textContent='Girati ora…';const r=await turnCal();$('#wTurn').disabled=false;$('#wTurn').textContent='Riprova';
   if(r.ok){const g=r.deg,c=r.comp==null?null:Math.abs(r.comp);
    if(g!=null&&c!=null)settings.hsrc=Math.abs(c-90)+10<Math.abs(g-90)?'compass':'gyro';saveSet();syncHsrc();seg();
    $('#wTurnT').innerHTML=wzOk(r.text)+`<div class="small mut">Consiglio: <b>${settings.hsrc==='compass'?'bussola':'giroscopio'}</b> (il valore più vicino a 90°). In casa la bussola può essere disturbata da ferro ed elettrodomestici.</div>`;
    $('#wSrc').style.display='block';wzDone();}
   else $('#wTurnT').textContent=r.text;};}},
 {id:'step',icon:'step',title:'Passo',needs:true,render(el){
  el.innerHTML=wzHead('step','Passo','Stai fermo con il telefono in mano come quando cammini. Tocca Inizia: al «via» fai <b>4 passi</b> normali e fermati.')+
   `<label class="field" style="max-width:220px;margin-bottom:14px"><span>La tua altezza (cm)</span><input type="number" id="wH" min="120" max="215" step="1"></label><button class="btn pri xl" id="w4">Inizia</button><div id="w4T" class="wz-live"></div>`;
  $('#wH').value=settings.height||170;$('#wH').onchange=e=>{const v=+e.target.value;if(v>=120&&v<=215){settings.height=v;$('#hCm').value=v;saveSet();}};
  $('#w4').onclick=async()=>{$('#w4').disabled=true;const r=await step4Cal($('#w4T'));$('#w4').disabled=false;$('#w4').textContent='Rifai';
   $('#w4T').innerHTML=r.ok?wzOk(r.text)+'<div class="small mut">Durante la navigazione il passo si corregge da solo confrontandolo con la pianta.</div>':r.text;if(r.ok)wzDone();};}},
 {id:'end',icon:'end',skip:false,next:'Vai a navigare',render(el){const L={sens:'Sensori',voice:'Voce',mic:'Microfono',turn:'Svolte',step:'Passo'};
  el.innerHTML=wzHead('end','Tutto pronto','Ecco cosa abbiamo fatto. Puoi ripetere la procedura quando vuoi da <b>Prepara</b>.')+
   `<ul class="wz-sum">${Object.keys(L).map(k=>`<li class="${WZ.res[k]==='fatto'?'ok':''}"><span>${L[k]}</span><b>${WZ.res[k]==='fatto'?'✓ fatto':'saltato'}</b></li>`).join('')}</ul>
   <p class="small mut">Passo: <b>${settings.stepLen.toFixed(2)} m</b> · soglia <b>${settings.thr}</b> · direzione da <b>${settings.hsrc==='compass'?'bussola':'giroscopio'}</b>${settings.gait?' · andatura adattiva attiva':''}</p>`;}}
];
function wzDone(){const s=WZ.steps[WZ.i];if(WZ.res[s.id]!=='fatto'){WZ.res[s.id]='fatto';}$('#wzNext').disabled=false;}
function wzRender(){wzClear();const s=WZ.steps[WZ.i],n=WZ.steps.length;
 $('#wzCount').textContent=WZ.i&&WZ.i<n-1?`Passo ${WZ.i} di ${n-2}`:'';$('#wzProg').style.width=(WZ.i/(n-1)*100)+'%';
 const b=$('#wzBody');b.innerHTML='';b.scrollTop=0;s.render(b);
 $('#wzBack').style.visibility=WZ.i?'visible':'hidden';$('#wzSkip').style.display=s.skip===false?'none':'';
 $('#wzNext').textContent=s.next||'Avanti';$('#wzNext').disabled=!!s.needs&&WZ.res[s.id]!=='fatto';}
function wzOpen(){if(run){msg('Ferma prima la navigazione.');return;}WZ.i=0;WZ.res={};$('#wiz').classList.add('show');wzRender();}
function wzClose(){if(HF.sink){hfStop();HF.sink=null;HF.liveEl=null;}wzClear();$('#wiz').classList.remove('show');renderSetup();renderCal();}
$('#wzBack').onclick=()=>{if(WZ.i>0){WZ.i--;wzRender();}};
$('#wzSkip').onclick=()=>{const s=WZ.steps[WZ.i];if(WZ.res[s.id]!=='fatto')WZ.res[s.id]='saltato';WZ.i++;wzRender();};
$('#wzNext').onclick=()=>{if(WZ.i>=WZ.steps.length-1){wzClose();showTab('nav');return;}WZ.i++;wzRender();};
$('#wzX').onclick=wzClose;
$('#bWizard').onclick=wzOpen;
$$('#simRow [data-s]').forEach(b=>b.onclick=()=>{if(!run){msg('Prima premi Avvia.');return;}for(let i=0;i<+b.dataset.s;i++)onStep();});
$$('#simRow [data-t]').forEach(b=>b.onclick=()=>{sens.yaw+=settings.sign*(+b.dataset.t+4*Core.randn());if(run)logEv('sim-svolta',b.dataset.t);status();});
function status(){
 $('#vSteps').textContent=run?run.idx:sens.steps;
 if(!run){$('#vConf').textContent='—';$('#vPos').textContent='—';return;}
 $('#vHead').textContent=Math.round(Core.norm(heading()))+'°';const e=run.est;
 $('#vConf').textContent=Math.round(e.mass*100)+'%';
 {const s=graph.scale;let nn=null,bd=4;for(const n of graph.nodes){if(generic(n))continue;const d=Math.hypot(n.x*s-e.x,n.y*s-e.y);if(d<bd){bd=d;nn=n;}}
  const room=roomAt(e.x,e.y);$('#vPos').textContent=nn?`vicino a ${nn.name}`:room?`in ${room}`:`verso ${towardName(e.a,e.b,run.G)}`;}
}
