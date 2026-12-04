/* Ascolto continuo a mani libere (microfono sempre aperto + Whisper sul Mac) e pulsanti del microfono. */
/* ===== Ascolto continuo a mani libere: il microfono resta aperto, la pagina capisce da sola
   quando inizi e finisci di parlare (energia della voce rispetto al rumore di fondo) e manda
   ogni frase a Whisper sul Mac. Mentre Orienta parla o pensa, l'ascolto è in pausa. ===== */
const HF={on:false,ok:null,stream:null,ctx:null,proc:null,noise:0.006,act:false,loud:0,quiet:0,buf:[],pre:[],hold:0,sr:48000,busy:false,speaking:false,sayT:-1e9,lastCb:0,sink:null,liveEl:null,busyT:0};
function dbg(t){try{fetch('api/dbg',{method:'POST',body:String(t).slice(0,4000),keepalive:true}).catch(()=>{});}catch(e){}}
function hfWhy(){const tr=HF.stream&&HF.stream.getAudioTracks()[0],now=performance.now();
 return `ctx=${HF.ctx&&HF.ctx.state} traccia=${tr?tr.readyState+(tr.muted?'/muta':''):'—'} cb=${Math.round(now-HF.lastCb)}ms rumore=${HF.noise.toFixed(4)} pausa=${Math.max(0,Math.round(HF.hold-now))}ms parla=${HF.speaking} synth=${speechSynthesis.speaking} audio=${ttsPlaying()} agBusy=${AG.busy} sttBusy=${HF.busy} run=${!!run}`;}
setInterval(()=>{if(HF.on)dbg('stato '+hfWhy());},4000);
async function hfCheck(){try{HF.ok=!!(await (await fetch('api/stt',{cache:'no-store'})).json()).ok;}catch(e){HF.ok=false;}return HF.ok;}
function hfShow(t){const l=HF.liveEl||$('#vLive');if(!l)return;l.textContent=t;l.style.display=t?'block':'none';}
function hfState(){const f=$('#vFab');if(f)f.classList.toggle('on',HF.on);$$('.micbtn').forEach(b=>b.classList.toggle('on',HF.on));hfUi(HF.on?'ascolto':'spento');}
/* stato del pulsante grande, a colpo d'occhio: spento (blu), ascolto / ti sento (rosso), parlo / penso (grigio: il microfono non prende) */
const HF_LAB={spento:'Parla',ascolto:'Ascolto',sento:'Ti sento',parlo:'Parlo…',penso:'Penso…'};
function hfUi(s){const f=$('#vFab');if(!f||f.dataset.s===s)return;f.dataset.s=s;f.querySelector('.vlab').textContent=HF_LAB[s];
 f.setAttribute('aria-label',s==='spento'?'Attiva il microfono':'Microfono: '+HF_LAB[s]+' (tocca per spegnere)');if(s!=='ascolto'&&s!=='sento')f.style.boxShadow='';}
async function hfStart(){
 if(HF.ok===null)await hfCheck();
 if(!HF.ok){msg('Ascolto continuo non disponibile (Whisper non attivo sul Mac): uso il microfono a tocco.');return false;}
 try{try{speechSynthesis.cancel();ttsAudio.pause();}catch(e){}
  HF.ctx=HF.ctx||new (window.AudioContext||window.webkitAudioContext)();await HF.ctx.resume();
  await hfChain();
 }catch(e){msg('Microfono non consentito: in Safari tocca «aA» → Impostazioni sito web → Microfono → Consenti.');return false;}
 dbg('ACCESO '+navigator.userAgent+' sr='+HF.ctx.sampleRate);HF.on=true;HF.hold=0;HF.busy=false;hfState();hfShow('In ascolto… parla quando vuoi');return true;}
async function hfChain(){
 try{HF.proc&&HF.proc.disconnect();HF.src&&HF.src.disconnect();}catch(e){}try{HF.stream&&HF.stream.getTracks().forEach(t=>t.stop());}catch(e){}
 HF.stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true,channelCount:1}});
 HF.lastCb=performance.now();HF.act=false;HF.buf=[];HF.pre=[];HF.loud=0;
 HF.sr=HF.ctx.sampleRate;const src=HF.ctx.createMediaStreamSource(HF.stream);HF.src=src;
 HF.proc=HF.ctx.createScriptProcessor(2048,1,1);src.connect(HF.proc);HF.proc.connect(HF.ctx.destination);
 const fr=2048/HF.sr,START=3,END=Math.round(0.85/fr),MAX=Math.round(14/fr),PRE=Math.round(0.4/fr);
 HF.proc.onaudioprocess=e=>{e.outputBuffer.getChannelData(0).fill(0);const now=performance.now();HF.lastCb=now;if(!HF.on)return;
  const x=new Float32Array(e.inputBuffer.getChannelData(0));let q=0;for(let i=0;i<x.length;i++)q+=x[i]*x[i];const rms=Math.sqrt(q/x.length);
  const f=$('#vFab');if(f&&now>=HF.hold)f.style.boxShadow=`0 0 0 ${Math.min(18,Math.round(rms/Math.max(HF.noise,0.003)*2))}px rgba(220,38,38,.25)`;
  // pausa mentre Orienta parla o pensa, ma mai bloccata per sempre
  const fresh=now-HF.sayT<20000;
  if(HF.speaking||(fresh&&(speechSynthesis.speaking||speechSynthesis.pending||ttsPlaying()))||((AG.busy||HF.busy)&&now-HF.busyT<30000)){HF.hold=now+600;}
  if(now<HF.hold){HF.act=false;HF.buf=[];HF.pre=[];HF.loud=0;hfUi(AG.busy||HF.busy?'penso':'parlo');return;}
  hfUi(HF.act?'sento':'ascolto');
  if(!HF.act){HF.pre.push(x);if(HF.pre.length>PRE)HF.pre.shift();
   if(rms>Math.max(HF.noise*4,0.015)){if(++HF.loud>=START){HF.act=true;HF.buf=HF.pre.slice();HF.pre=[];HF.quiet=0;hfShow('Ti sento…');dbg('inizio voce rms='+rms.toFixed(4)+' '+hfWhy());}}
   else{HF.loud=0;HF.noise=HF.noise*0.97+Math.min(rms,0.05)*0.03;}
   return;}
  HF.buf.push(x);if(rms<Math.max(HF.noise*2,0.007))HF.quiet++;else HF.quiet=0;
  if(HF.quiet>=END||HF.buf.length>=MAX){const b=HF.buf;HF.act=false;HF.buf=[];HF.loud=0;
   const vd=(b.length-HF.quiet)*fr;dbg('fine voce '+vd.toFixed(1)+'s parlato, '+(b.length*fr).toFixed(1)+'s totali');if(vd>0.5)hfSend(b);else hfShow('In ascolto…');}};
 HF.stream.getAudioTracks().forEach(t=>t.onended=()=>{if(HF.on)setTimeout(hfFix,300);});}
// controllo: se iOS sospende l'audio o chiude il microfono (succede dopo che la pagina parla), lo riapro
let hfFixing=false;
async function hfFix(){if(!HF.on||hfFixing)return;hfFixing=true;dbg('riparo '+hfWhy());try{if(HF.ctx.state!=='running')await HF.ctx.resume();
 const tr=HF.stream&&HF.stream.getAudioTracks()[0];if(!tr||tr.readyState==='ended'||tr.muted||performance.now()-HF.lastCb>2000)await hfChain();}catch(e){}hfFixing=false;}
setInterval(()=>{if(HF.on&&!HF.speaking&&(HF.ctx.state!=='running'||performance.now()-HF.lastCb>2000||(HF.stream&&HF.stream.getAudioTracks().some(t=>t.readyState==='ended'))))hfFix();},800);
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&HF.on)hfFix();});
function hfStop(){if(HF.on)dbg('SPENTO');HF.on=false;const f=$('#vFab');if(f)f.style.boxShadow='';try{HF.proc&&HF.proc.disconnect();HF.src&&HF.src.disconnect();}catch(e){}try{HF.stream&&HF.stream.getTracks().forEach(t=>t.stop());}catch(e){}
 HF.stream=null;HF.proc=null;HF.act=false;HF.buf=[];hfState();hfShow('');}
function hfWav(chunks,sr){let n=0;for(const c of chunks)n+=c.length;const step=sr/16000,m=Math.floor(n/step),out=new DataView(new ArrayBuffer(44+m*2));
 const all=new Float32Array(n);let o=0;for(const c of chunks){all.set(c,o);o+=c.length;}
 const W=(p,str)=>{for(let i=0;i<str.length;i++)out.setUint8(p+i,str.charCodeAt(i));};
 W(0,'RIFF');out.setUint32(4,36+m*2,true);W(8,'WAVE');W(12,'fmt ');out.setUint32(16,16,true);out.setUint16(20,1,true);out.setUint16(22,1,true);
 out.setUint32(24,16000,true);out.setUint32(28,32000,true);out.setUint16(32,2,true);out.setUint16(34,16,true);W(36,'data');out.setUint32(40,m*2,true);
 for(let i=0;i<m;i++){const a=Math.floor(i*step),b2=Math.max(a+1,Math.floor((i+1)*step));let v=0;for(let j=a;j<b2&&j<n;j++)v+=all[j];v/=(b2-a);out.setInt16(44+i*2,Math.max(-1,Math.min(1,v))*32767,true);}
 return new Blob([out],{type:'audio/wav'});}
async function hfSend(chunks){HF.busy=true;HF.busyT=performance.now();hfShow('Trascrivo…');
 try{const hint=nomiLuoghi().join(', '),ac=new AbortController(),to=setTimeout(()=>ac.abort(),15000);
  const r=await fetch('api/stt',{method:'POST',signal:ac.signal,headers:{'Content-Type':'audio/wav','X-Hint':encodeURIComponent('Orienta, navigazione. Comandi: portami, sono in, ho alle spalle, passo una porta, segna questo punto, segnala un ostacolo, gradino, scatta, annulla, fermati. Luoghi: '+hint).slice(0,1500)},body:hfWav(chunks,HF.sr)});
  clearTimeout(to);const t=((await r.json()).text||'').trim();dbg('trascritto: '+JSON.stringify(t));
  if(t.replace(/[\s.,!?…]/g,'').length<2){hfShow('In ascolto…');return;}
  hfShow('«'+t+'»');HF.busy=false;if(HF.sink)HF.sink(t);else await handleUtterance(t);}
 catch(e){dbg('errore stt '+e);hfShow('Non riesco a trascrivere: riprovo.');}
 finally{HF.busy=false;if(HF.on&&!HF.sink&&!$('#vLive').textContent)hfShow('In ascolto…');}}   // nella procedura guidata il risultato resta visibile
/* tasto rapido voce: tocca per attivare/disattivare l'ascolto continuo (se Whisper non c'è, ascolta una frase) */
$('#vFab').onclick=async()=>{unlockSpeech();if(HF.on){hfStop();return;}if(conv.on)convStop();
 if(await hfStart())return;listenOnce(handleUtterance,$('#vLive'));};
{const sh=$('#nav .sheet'),rc=$('#routeCard'),upd=()=>{document.documentElement.style.setProperty('--sheetH',sh.offsetHeight+'px');document.documentElement.style.setProperty('--routeH',rc.offsetHeight+'px');};try{const ro=new ResizeObserver(upd);ro.observe(sh);ro.observe(rc);let lastH=0;new ResizeObserver(()=>{if(Math.abs(rc.offsetHeight-lastH)>4&&rc.offsetHeight&&$('#nav').classList.contains('on')){lastH=rc.offsetHeight;nfit=true;drawNav();}}).observe(rc);}catch(e){}addEventListener('resize',upd);upd();}
$('#bMic').onclick=()=>{if(conv.on){convStop();return;}if(settings.voice&&!IOS){convStart();return;}listenOnce(handleUtterance,$('#chatLive'));};
$('#chatForm').onsubmit=e=>{e.preventDefault();const v=$('#chatIn').value;$('#chatIn').value='';handleUtterance(v);};$('#bStop').onclick=()=>stopRun();
