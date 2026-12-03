/* Base comune: utilità, salvataggio, ambienti (casa, CNR), impostazioni, colori della mappa. */
const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)];
const LS={get(k,d){try{const v=localStorage.getItem(k);return v?JSON.parse(v):d}catch(e){return d}},set(k,v){try{localStorage.setItem(k,JSON.stringify(v));return true}catch(e){return false}}};
const clone=o=>JSON.parse(JSON.stringify(o));
function blank(){return {name:'casa',units:'m',scale:1,image:null,imgW:20,imgH:15,plan:{version:1,walls:[],rooms:[],doors:[],windows:[],features:[]},geo:{crs:'EPSG:4326',control:[]},nodes:[],edges:[],nextId:1};}
function fixGraph(g){g=Object.assign(blank(),g);g.plan=Object.assign(blank().plan,g.plan||{});g.geo=Object.assign(blank().geo,g.geo||{});
 g.nextId=Math.max(g.nextId||1,...g.nodes.map(n=>+(String(n.id).match(/^n(\d+)$/)||[0,0])[1]+1));return g;}
/* all'avvio: grafo salvato solo se ha già la planimetria vettoriale, altrimenti la casa predefinita (niente PNG) */
/* ambienti: quelli caricati dai file in dati/ (casa.js, cnr-b1.js, …) */
const ENVS=(window.ORIENTA_AMBIENTI||[]).map(a=>({id:a.id,title:a.id==='casa'?'Casa':(a.data.title||a.id),data:()=>a.data}));
let envId=LS.get('gn.env','casa');if(!ENVS.some(e=>e.id===envId))envId='casa';
const envKey=id=>id==='casa'?'gn.graph':'gn.graph.'+id,envOf=id=>ENVS.find(e=>e.id===id);
function envGraph(id){const s=LS.get(envKey(id),null),d=clone(envOf(id).data());
 if(s&&s.plan&&s.plan.stamp&&s.plan.stamp===d.plan.stamp)return fixGraph(s);          // stessa pianta: tengo le modifiche
 return fixGraph(d);}                                                                  // primo avvio o grafo vecchio
let graph=envGraph(envId);
const settings=Object.assign({stepLen:0.65,thr:1.2,refr:330,sign:1,axes:'auto',hsrc:'gyro',calib:[],gait:null,voice:false,sim:false,height:170,stepScale:1,step4:null,hgait:null},LS.get('gn.set',{}));
let img=null,mode='nodo',sel=null,arcA=null,sc=[],geoSel=-1,view={z:1,ox:0,oy:0};
const DARK=matchMedia('(prefers-color-scheme: dark)').matches;
const PAL=DARK?{wall:'#d3dce1',grid:'rgba(255,255,255,.06)',label:'#aebbc3',door:'#e09a5a',win:'#6fbaff',feat:'#8796a0',
  room:{stanza:'#1c262d',corridoio:'#19232a',esterno:'#16291d',comune:'#20262a'}}
 :{wall:'#24313a',grid:'rgba(0,0,0,.06)',label:'#4a5862',door:'#b5651d',win:'#3a8fd6',feat:'#7d8a93',
  room:{stanza:'#ffffff',corridoio:'#f5f2ea',esterno:'#e5f1e2',comune:'#eceff1'}};
