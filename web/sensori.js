/* Sensori del telefono: passi (accelerometro), rotazioni (giroscopio), bussola. */
/* ---------- sensors ---------- */
const sens={on:false,yaw:0,lastT:null,g:[0,-9.8,0],aS:0,above:false,lastStep:0,steps:0,lastRaw:0,lin:0,nMot:0,nRot:0,nOri:0,yA:0,yB:0,absA:0,absB:0,comp:null,cYaw:0,cAcc:null,nComp:0,alpha:null,gz:1,src:'—',rate:0,n0:0,t0:0};
async function ensureSensors(){
 if(sens.on)return true;
 if(!window.isSecureContext){msg('Questa pagina è aperta da un indirizzo http: il telefono non dà accesso ai sensori di movimento. Serve un indirizzo https (per esempio il tunnel cloudflared). Puoi comunque provare con la Simulazione.');return false;}
 try{
  if(typeof DeviceMotionEvent!=='undefined'&&typeof DeviceMotionEvent.requestPermission==='function'){const r=await DeviceMotionEvent.requestPermission();if(r!=='granted'){msg('Permesso ai sensori di movimento negato. Su iPhone: chiudi e riapri la pagina e premi Consenti.');return false;}}
  if(typeof DeviceOrientationEvent!=='undefined'&&typeof DeviceOrientationEvent.requestPermission==='function'){try{await DeviceOrientationEvent.requestPermission();}catch(e){}}
 }catch(e){msg('Non riesco a chiedere il permesso ai sensori: apri la pagina in Safari da un indirizzo https e premi il pulsante, non ricaricare.');return false;}
 window.addEventListener('devicemotion',onMotion);window.addEventListener('deviceorientation',onOrient);window.addEventListener('deviceorientationabsolute',onOrient);sens.on=true;
 setTimeout(()=>{if(!sens.nMot)msg('Nessun dato dai sensori di movimento. Serve un telefono e una pagina https; per provare dal computer usa la Simulazione.');},2000);
 return true;
}
/* ripiego: se il browser non fornisce il giroscopio (rotationRate), uso le variazioni dell'orientamento */
function axesNow(){if(settings.axes!=='auto')return settings.axes;return sens.absB>45&&sens.absB>1.6*sens.absA?'B':'A';}
function onOrient(e){
 let ch=null;if(e.webkitCompassHeading!=null&&e.webkitCompassHeading>=0){ch=e.webkitCompassHeading;sens.cAcc=e.webkitCompassAccuracy;}
 else if(e.absolute&&e.alpha!=null)ch=(360-e.alpha)%360;
 if(ch!=null){if(sens.comp!==null)sens.cYaw+=Core.norm(ch-sens.comp);sens.comp=ch;sens.nComp++;}   // gradi in senso orario: girare a destra = aumento
 if(e.type==='deviceorientationabsolute'||e.alpha==null)return;sens.nOri++;
 if(sens.alpha!==null&&sens.nRot===0&&sens.nMot>15){sens.yaw+=Core.norm(e.alpha-sens.alpha)*Math.sign(sens.gz||1);sens.src='bussola';}
 sens.alpha=e.alpha;}
function onMotion(e){
 const t=performance.now(),ai=e.accelerationIncludingGravity,a=e.acceleration,r=e.rotationRate;if(!ai||ai.x==null)return;sens.nMot++;
 const hasA=a&&a.x!=null;let gx,gy,gz;
 if(hasA){gx=ai.x-a.x;gy=ai.y-a.y;gz=ai.z-a.z;}else{const g=sens.g;g[0]=0.9*g[0]+0.1*ai.x;g[1]=0.9*g[1]+0.1*ai.y;g[2]=0.9*g[2]+0.1*ai.z;[gx,gy,gz]=g;}
 const gn=Math.hypot(gx,gy,gz)||1;sens.gz=gz;
 if(r&&r.alpha!=null&&r.beta!=null&&r.gamma!=null){sens.nRot++;sens.src='giroscopio';
  if(sens.lastT!==null){const dt=(t-sens.lastT)/1000;
   if(dt>0&&dt<0.2){
    /* i browser non concordano su quale asse sia alpha/beta/gamma: calcolo entrambe le convenzioni */
    const rA=(r.beta*gx+r.gamma*gy+r.alpha*gz)/gn,   // specifica W3C: alpha=Z, beta=X, gamma=Y
          rB=(r.alpha*gx+r.beta*gy+r.gamma*gz)/gn;   // alternativa: alpha=X, beta=Y, gamma=Z
    sens.yA+=rA*dt;sens.yB+=rB*dt;sens.absA+=Math.abs(rA)*dt;sens.absB+=Math.abs(rB)*dt;
    sens.yaw+=(axesNow()==='B'?rB:rA)*dt;}}}
 sens.lastT=t;
 const lin=hasA?Math.hypot(a.x,a.y,a.z):Math.abs(Math.hypot(ai.x,ai.y,ai.z)-9.81);
 sens.aS=0.75*sens.aS+0.25*lin;sens.lin=lin;
 const thr=settings.thr;
 if(cal&&cal.on&&cal.S.length<20000)cal.S.push([t,sens.aS]);
 if(!sens.above&&sens.aS>thr&&t-sens.lastStep>(settings.refr||330)){sens.above=true;const d=t-sens.lastStep;if(d>250&&d<1500)sens.f=sens.f?0.7*sens.f+0.3*1000/d:1000/d;sens.lastStep=t;onStep();}
 else if(sens.above&&sens.aS<thr*0.6)sens.above=false;
 if(run&&t-sens.lastRaw>=50&&run.log.raw.length<72000){sens.lastRaw=t;run.log.raw.push([Math.round(t-run.t0),+lin.toFixed(2),+sens.yaw.toFixed(1)]);}
}
let lastDrawnH=null;
setInterval(()=>{$('#mBar').style.width=Math.min(100,sens.aS/4*100)+'%';$('#mThr').style.left=Math.min(100,settings.thr/4*100)+'%';
 const h=run?Core.norm(heading()):useCompass()?(sens.comp??0):Core.norm(settings.sign*sens.yaw);$('#vHead').textContent=Math.round(h)+'°';
 if(run&&(lastDrawnH===null||Math.abs(Core.norm(h-lastDrawnH))>3)){lastDrawnH=h;drawNav();}
 const now=performance.now();if(now-sens.t0>=1000){sens.rate=Math.round((sens.nMot-sens.n0)*1000/(now-sens.t0));sens.n0=sens.nMot;sens.t0=now;}
 $('#sensInfo').textContent=!window.isSecureContext?'Sensori: non disponibili (pagina su http, serve https).':
  !sens.on?(settings.sim?'Simulazione attiva: i sensori non servono.':'Sensori non ancora attivi: premi Prova sensori.'):
  `Sensori: movimento ${sens.rate}/s · rotazione da ${sens.nRot?'giroscopio '+axesNow()+(settings.axes==='auto'?' (auto)':''):sens.nOri?'bussola (ripiego)':'— nessuna'} · girato di ${Math.round(settings.sign*sens.yaw)}° · bussola ${sens.comp==null?'non disponibile':Math.round(sens.comp)+'°'+(sens.cAcc>0?' (±'+Math.round(sens.cAcc)+'°)':'')} · passi ${sens.steps}`;
},150);
$('#bVoice').onclick=()=>{unlockSpeech();settings.voiceTried=true;saveSet();renderSetup();if(!('speechSynthesis' in window)){msg('Questo browser non supporta la voce.');return;}
 say(voiceIt?'Prova voce. Se mi senti, la voce funziona.':'Prova voce. Non trovo una voce italiana, uso quella predefinita.');
 msg('Se non senti nulla: togli il silenzioso (interruttore laterale dell\'iPhone) e alza il volume.');};
$('#bSens').onclick=async()=>{unlockSpeech();if(await ensureSensors()){msg('');$('#bSens').textContent='Sensori attivi';say('Sensori attivi. Ruota il telefono: la direzione deve cambiare.');}};
