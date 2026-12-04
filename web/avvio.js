/* Registro della sessione, cambio di ambiente e avvio della pagina. */
/* ---------- log ---------- */
function renderLog(){
 const L=run?run.log:lastLog;
 if(!L){$('#lStats').innerHTML='<div><small>Nessuna sessione</small><b>—</b></div>';$('#lEv').textContent='Avvia una navigazione nella scheda Naviga.';return;}
 const errs=L.gt.map(g=>g.error).filter(x=>x!=null).sort((a,b)=>a-b),mean=errs.length?errs.reduce((a,b)=>a+b,0)/errs.length:null,med=errs.length?errs[Math.floor(errs.length/2)]:null;
 const qa=L.questions.length,qy=L.questions.filter(q=>q.answer==='yes').length;
 const cell=(k,v)=>`<div><small>${k}</small><b>${v}</b></div>`;
 $('#lStats').innerHTML=cell('Passi',L.steps.length)+cell('Domande',`${qa} (${qy} sì)`)+cell('Posizioni reali',L.gt.length)+cell('Errore medio',mean==null?'—':mean.toFixed(2)+' m')+cell('Errore mediano',med==null?'—':med.toFixed(2)+' m')+cell('Errore massimo',errs.length?errs[errs.length-1].toFixed(2)+' m':'—');
 $('#lEv').textContent=[...L.events.map(e=>`${e.t}s  ${e.type}  ${e.text}`),...L.questions.map(q=>`${q.t}s  domanda  ${q.text} → ${q.answer}`)].sort((a,b)=>parseFloat(a)-parseFloat(b)).join('\n')||'Nessun evento.';
}
$('#lExp').onclick=()=>{const L=run?run.log:lastLog;if(L)download(`sessione-${Date.now()}.json`,L);};
$('#lCopy').onclick=async()=>{const L=run?run.log:lastLog;if(!L)return;try{await navigator.clipboard.writeText(JSON.stringify(L));$('#lCopy').textContent='Copiato';setTimeout(()=>$('#lCopy').textContent='Copia log',1500);}catch(e){$('#lCopy').textContent='Copia non riuscita';}};

function useGraph(g,note){if(!Array.isArray(g.nodes)||!Array.isArray(g.edges))throw 0;graph=fixGraph(g);geoFit();
 saveGraph();selNode(null);nfit=true;loadImg(()=>{fitEd();fillSelects();fillCal();drawNav();if(mode==='geo')renderGeo();});setHint(note);fotoCarica();}
$('#bSite').onclick=()=>{useGraph(clone(envOf(envId).data()),`${envOf(envId).title}: pianta e grafo originali ripristinati.`);};
function fillEnv(){for(const sel of $$('.envSel')){sel.innerHTML=ENVS.map(e=>`<option value="${esc(e.id)}">${esc(e.title)}</option>`).join('');sel.value=envId;}}
function switchEnv(id){if(id===envId||!envOf(id))return;if(run)stopRun();envId=id;LS.set('gn.env',id);graph=envGraph(id);img=null;picked.clear();
 $('#sStart').innerHTML='';$('#sDest').innerHTML='';$('#cA').innerHTML='';$('#cB').innerHTML='';
 geoFit();selNode(null);nfit=true;fillEnv();fillSelects();fillCal();fitEd();drawNav();if(mode==='geo')renderGeo();fotoSel(null);fotoCarica();msg(`Ambiente: ${envOf(id).title}`);}
$$('.envSel').forEach(sel=>sel.onchange=()=>switchEnv(sel.value));fillEnv();
geoFit();setHint();renderSetup();llmCheck();ttsCheck();fotoCarica();loadImg(()=>{fillSelects();showTab(matchMedia('(pointer:coarse)').matches||!isDesk()?'nav':'ed');});
