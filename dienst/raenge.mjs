// Holt einmal pro Woche die Rangliste der Frauen von DoubleTakeout.com und legt sie in Firestore ab (raenge/frauen).
// Aufruf: node raenge.mjs            holt den neusten Stand und fehlende Wochen dieser Saison
// Das Konto des Dienstes darf laut Regeln nur dieses eine Dokument lesen und schreiben.
import {readFileSync} from "node:fs";
import {pathToFileURL} from "node:url";
export const QUELLE={n:"DoubleTakeout.com",u:"https://doubletakeout.com/women"};
const MAIL="raenge@curling-statistik.firebaseapp.com",WARTEN=5000,BEHALTEN=60;

// Läuft in der Seite: liest Stand und Zeilen aus der Tabelle
export const lesen=()=>{
  const T=[...document.querySelectorAll("table")].find(t=>/As of\s+\d/.test(t.textContent));if(!T)return null;
  const m=/As of\s+(\d{1,2})\/(\d{1,2})\/(\d{2})/.exec(T.textContent),d=`20${m[3]}-${m[1].padStart(2,"0")}-${m[2].padStart(2,"0")}`;
  // Flaggen oben auf der Seite tragen das Länderkürzel, darüber lässt sich ein Bild einem Land zuordnen
  const bild=e=>{const b=e?.querySelector?.("img,image,use");return(b?.getAttribute("src")||b?.getAttribute("href")||b?.getAttribute("xlink:href")||"").split("/").pop().toLowerCase()},land=new Map();
  for(const e of document.querySelectorAll("[title],g,a,span,div")){if(T.contains(e))continue;const k=(e.getAttribute("title")||e.querySelector(":scope > title")?.textContent||"").trim();if(/^[A-Z]{3}$/.test(k)&&bild(e))land.set(bild(e),k)}
  const L=[];for(const r of T.querySelectorAll("tr")){const z=[...r.querySelectorAll("td")];if(z.length<6||!/^\d{1,3}$/.test(z[0].textContent.trim()))continue;
    const n=z[1].textContent.replace(/\s+/g," ").trim(),f=z.slice(2,6).find(c=>bild(c)),b=f?bild(f):"",prov=z.slice(2,6).map(c=>c.textContent.trim()).find(t=>/^[A-Z]{2}$/.test(t)),k=/^([a-z]{3})\.(svg|png|gif|webp)/.exec(b)?.[1]?.toUpperCase();
    L.push([+z[0].textContent.trim(),n,land.get(b)||k||(prov?"CAN":"")])}
  return{d,L}};

export function pruefen(x,soll){
  if(!x)throw Error("Keine Rangliste auf der Seite gefunden");
  if(soll&&x.d!==soll)return null; // diese Woche gibt es nicht
  if(x.L.length<90||x.L.length>400)throw Error(`Unerwartete Anzahl Teams: ${x.L.length}`);
  x.L.forEach(([r,n],i)=>{if(r<1||r>x.L.length||i&&r<x.L[i-1][0]||!/\p{L}{2}/u.test(n)||n.length>60)throw Error(`Zeile ${i+1} ist nicht lesbar`)});
  if(Date.parse(x.d)>Date.now()+864e5)throw Error("Der Stand liegt in der Zukunft");
  return{d:x.d,l:x.L.map(z=>z.map(t=>String(t).replace(/[|\n]/g," ")).join("|")).join("\n")}}

// Montage seit Saisonbeginn (1. August) bis zum neusten Stand
export function montage(bis){const e=new Date(bis+"T12:00Z"),j=e.getUTCMonth()>=7?e.getUTCFullYear():e.getUTCFullYear()-1,t=new Date(Date.UTC(j,7,1,12)),L=[];while(t.getUTCDay()!==1)t.setUTCDate(t.getUTCDate()+1);for(;t<e;t.setUTCDate(t.getUTCDate()+7))L.push(t.toISOString().slice(0,10));return L}

const api=async(url,o={})=>{const r=await fetch(url,o),j=await r.json().catch(()=>({}));if(!r.ok){const e=Error(`${r.status} ${j.error?.message||""}`.trim());e.status=r.status;throw e}return j};
async function speicher(){
  const K=Object.fromEntries([...readFileSync(new URL(process.env.KONFIG||"../config.js",import.meta.url),"utf8").matchAll(/(\w+):"([^"]*)"/g)].map(m=>[m[1],m[2]]));
  if(!process.env.RAENGE_PASSWORT)throw Error("Das Geheimnis RAENGE_PASSWORT fehlt in den Einstellungen des Projekts");
  const a=await api(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${K.apiKey}`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({email:MAIL,password:process.env.RAENGE_PASSWORT,returnSecureToken:true})}).catch(e=>{throw Error("Anmeldung bei Firebase nicht möglich: "+e.message)});
  const u=`https://firestore.googleapis.com/v1/projects/${K.projectId}/databases/(default)/documents/raenge/frauen`,h={authorization:"Bearer "+a.idToken,"content-type":"application/json"};
  return{lies:()=>api(u,{headers:h}).then(x=>(x.fields?.wochen?.arrayValue?.values||[]).map(v=>({d:v.mapValue.fields.d.stringValue,l:v.mapValue.fields.l.stringValue})),e=>{if(e.status===404)return[];throw e}),
    schreib:W=>api(u,{method:"PATCH",headers:h,body:JSON.stringify({fields:{um:{integerValue:String(Date.now())},q:{mapValue:{fields:{n:{stringValue:QUELLE.n},u:{stringValue:QUELLE.u}}}},wochen:{arrayValue:{values:W.map(w=>({mapValue:{fields:{d:{stringValue:w.d},l:{stringValue:w.l}}}}))}}}})})}}

async function los(){
  const db=await speicher(),da=new Map((await db.lies()).map(w=>[w.d,w])),{chromium}=await import("playwright"),b=await chromium.launch();
  try{const c=await b.newContext(),ua=await(await c.newPage()).evaluate(()=>navigator.userAgent),s=await(await b.newContext({userAgent:ua+" Curling-Statistik (+https://mazelaboum.github.io/curling/)"})).newPage();
    const hol=async(u,soll)=>{const r=await s.goto(u,{waitUntil:"domcontentloaded",timeout:60000});if(!r?.ok())throw Error(`Die Seite antwortet mit ${r?.status()}`);await s.waitForFunction(()=>/As of\s+\d/.test(document.body.innerText)&&document.querySelectorAll("table tr").length>20,null,{timeout:60000});return pruefen(await s.evaluate(lesen),soll)};
    const neu=await hol(QUELLE.u);let n=da.has(neu.d)?0:1;da.set(neu.d,neu);
    for(const d of montage(neu.d).filter(d=>!da.has(d))){await s.waitForTimeout(WARTEN);const w=await hol(`${QUELLE.u}/${d}`,d).catch(e=>(console.log(`${d}: ausgelassen, ${e.message}`),null));if(w){da.set(d,w);n++}}
    await db.schreib([...da.values()].sort((a,b)=>a.d<b.d?-1:1).slice(-BEHALTEN));console.log(`Stand ${neu.d}, ${n} neue Wochen, ${da.size} insgesamt`)
  }finally{await b.close()}}
if(import.meta.url===pathToFileURL(process.argv[1]||"").href)los().catch(e=>{console.error("Nicht geklappt:",e.message);process.exit(1)});
