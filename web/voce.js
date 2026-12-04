/* Voce in uscita: Piper sul Mac (api/tts) oppure la voce del telefono. */
/* ---------- speech ---------- */
/* iPhone: la voce va sbloccata dentro il tocco, prima di qualsiasi attesa (permessi, ecc.) */
let voiceIt=null,speechOk=false,lastUtt=null;
function pickVoice(){try{const v=speechSynthesis.getVoices();voiceIt=v.find(x=>/^it[-_]IT/i.test(x.lang)&&x.localService)||v.find(x=>/^it/i.test(x.lang))||null;}catch(e){}}
try{pickVoice();speechSynthesis.addEventListener('voiceschanged',pickVoice);}catch(e){}
const TTS={ok:false,voice:null},ttsAudio=new Audio();ttsAudio.preload='auto';ttsAudio.setAttribute('playsinline','');
const SILENT='data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';
async function ttsCheck(){if(!/^https?:/.test(location.protocol))return;try{const r=await (await fetch('api/tts?status=1',{cache:'no-store'})).json();TTS.ok=!!r.ok;TTS.voice=r.voice;}catch(e){TTS.ok=false;}
 const el=$('#ttsInfo');if(el)el.innerHTML=TTS.ok?'Voce: <b>Paola</b>, generata dal Mac (alta qualità).':'Voce del telefono (il Mac non è collegato).';}
const ttsPlaying=()=>!ttsAudio.paused&&!ttsAudio.ended;
let audioOk=false;
function unlockSpeech(){if(!audioOk){audioOk=true;try{ttsAudio.src=SILENT;const pr=ttsAudio.play();if(pr)pr.catch(()=>{});}catch(e){}}
 try{if(speechOk)return;const u=new SpeechSynthesisUtterance(' ');u.volume=0;speechSynthesis.speak(u);speechOk=true;}catch(e){}}
let instrT=0;function setInstr(t){$('#instr').textContent=t||'';const on=!!t;
 clearTimeout(instrT);if(on&&!run)instrT=setTimeout(()=>{if(!run)setInstr('');},7000);}
function sayPhone(text,onend){
 try{if(!('speechSynthesis' in window))throw 0;
  const u=new SpeechSynthesisUtterance(text);u.lang='it-IT';if(voiceIt)u.voice=voiceIt;u.rate=1.05;u.volume=1;if(onend){u.onend=onend;u.onerror=onend;}
  lastUtt=u;   // tiene vivo l'oggetto: alcuni browser lo perdono e non chiamano onend
  if(speechSynthesis.speaking||speechSynthesis.pending){speechSynthesis.cancel();setTimeout(()=>speechSynthesis.speak(u),80);}else speechSynthesis.speak(u);
 }catch(e){onend&&onend();}}
/* in fila: se arrivano due frasi insieme (risposta + indicazione), la seconda aspetta la fine della prima */
let hfCoda=Promise.resolve();
function hfSay(text,onend){hfCoda=hfCoda.then(()=>new Promise(fine=>{let ok=false;hfSay1(text,()=>{if(ok)return;ok=true;fine();onend&&onend();});}));}
function hfSay1(text,onend){dbg('parla: '+text);HF.speaking=true;HF.sayT=performance.now();const fin=()=>{HF.speaking=false;HF.hold=performance.now()+500;onend&&onend();};
 try{HF.src2&&HF.src2.stop();}catch(e){}
 fetch('api/tts?t='+encodeURIComponent(text)).then(r=>{if(!r.ok)throw 0;return r.arrayBuffer();})
  .then(ab=>new Promise((ok,ko)=>HF.ctx.decodeAudioData(ab,ok,ko)))
  .then(buf=>{const src=HF.ctx.createBufferSource();src.buffer=buf;src.connect(HF.ctx.destination);HF.src2=src;src.onended=fin;src.start();
   setTimeout(()=>{if(HF.speaking&&HF.src2===src)fin();},buf.duration*1000+1500);})
  .catch(e=>{dbg('voce via audiocontext fallita '+e);HF.speaking=false;sayPhone(text,onend);setTimeout(()=>onend&&onend(),15000);});}
/* tutte le frasi in fila, qualunque voce si usi: la seconda aspetta la fine della prima (prima si sovrapponevano o si tagliavano);
   ogni frase ha un tempo massimo, perché alcuni browser non avvisano quando hanno finito */
let sayCoda=Promise.resolve();
function say(text,onend){setInstr(text);if(run)logEv('voce',text);
 sayCoda=sayCoda.then(()=>new Promise(fine=>{let ok=false;const f=()=>{if(ok)return;ok=true;clearTimeout(t);fine();onend&&onend();};
  const t=setTimeout(f,4000+String(text).length*110);say1(text,f);}));}
function say1(text,onend){pauseRec();if(typeof HF!=='undefined')HF.sayT=performance.now();
 if(typeof HF!=='undefined'&&HF.on&&HF.ctx&&TTS.ok&&settings.macVoice!==false){try{speechSynthesis.cancel();ttsAudio.pause();}catch(e){}hfSay(text,onend);return;}
 if(TTS.ok&&settings.macVoice!==false){let done=false;const fin=()=>{if(done)return;done=true;ttsAudio.onended=ttsAudio.onerror=null;onend&&onend();};
  try{speechSynthesis.cancel();}catch(e){}
  ttsAudio.onended=fin;ttsAudio.onerror=()=>{if(done)return;done=true;sayPhone(text,onend);};
  ttsAudio.src='api/tts?t='+encodeURIComponent(text);const pr=ttsAudio.play();if(pr)pr.catch(()=>{if(!done){done=true;sayPhone(text,onend);}});return;}
 sayPhone(text,onend);}
function listen(){if(conv.on)return;const SR=window.SpeechRecognition||window.webkitSpeechRecognition;if(!SR||!settings.voice||!run||!run.q)return;
 try{const r=new SR();r.lang='it-IT';r.maxAlternatives=3;r.onresult=e=>{const t=[...e.results[0]].map(x=>x.transcript.toLowerCase()).join(' ');
  if(/non so/.test(t))answerQ('dk');else if(/(^|\s)s[iì](\s|$)|certo|esatto|giusto/.test(t))answerQ('yes');else if(/(^|\s)no(\s|$)/.test(t))answerQ('no');};r.start();}catch(e){}}
