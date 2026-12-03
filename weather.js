/* AgriScore live weather via OpenWeatherMap (free plan: current weather + 5-day/3-hour forecast).
   Shown on the Weather Risk page. Does NOT change the demo score.
   Needs: store.js (esc, jget, jset) and app.js (t, tf, metric). */
const WEATHER_CONFIG={
  /* Option A (safest): deploy worker/weather-proxy.js and put its URL here. No key in the page. */
  proxyUrl:"",
  /* Option B: key in the page. Anyone can read it and OpenWeatherMap keys cannot be locked to a domain. */
  apiKey:"e69c0b7fcc5404ddb39173d0c64b3966",
  baseUrl:"https://api.openweathermap.org",
  cacheMinutes:30, timeoutMs:10000, maxDays:5
};
const WX_PATHS={weather:"/data/2.5/weather",forecast:"/data/2.5/forecast",geo:"/geo/1.0/direct"};

async function wxCall(endpoint,params){
  if(!WEATHER_CONFIG.proxyUrl&&!WEATHER_CONFIG.apiKey)throw new Error("NO_KEY");
  const url=new URL(WEATHER_CONFIG.proxyUrl||(WEATHER_CONFIG.baseUrl+WX_PATHS[endpoint]));
  if(WEATHER_CONFIG.proxyUrl)url.searchParams.set("endpoint",endpoint);
  else{url.searchParams.set("appid",WEATHER_CONFIG.apiKey);if(endpoint!=="geo")url.searchParams.set("units","metric");}
  Object.entries(params).forEach(([k,v])=>url.searchParams.set(k,v));
  const ctrl=new AbortController(), timer=setTimeout(()=>ctrl.abort(),WEATHER_CONFIG.timeoutMs);
  try{
    const res=await fetch(url,{signal:ctrl.signal});
    if(!res.ok)throw new Error("HTTP "+res.status);
    return await res.json();
  }finally{clearTimeout(timer)}
}

/* South African provinces: approximate centre points (capital city). Used when a farmer types only a
   province, or when the town they typed cannot be found. */
const SA_PROVINCES=[
  {name:"Limpopo",lat:-23.9045,lng:29.4689,re:/\blimpopo\b/},
  {name:"Gauteng",lat:-26.2041,lng:28.0473,re:/\bgauteng\b/},
  {name:"Mpumalanga",lat:-25.4753,lng:30.9694,re:/\bmpumalanga\b/},
  {name:"North West",lat:-25.8652,lng:25.6442,re:/\b(north ?west|noordwes|nw)\b/},
  {name:"Free State",lat:-29.0852,lng:26.1596,re:/\b(free ?state|vrystaat|fs)\b/},
  {name:"KwaZulu-Natal",lat:-29.6006,lng:30.3794,re:/\b(kwa ?zulu( natal)?|kzn)\b/},
  {name:"Eastern Cape",lat:-32.847,lng:27.442,re:/\b(eastern cape|oos ?kaap|ec)\b/},
  {name:"Western Cape",lat:-33.9249,lng:18.4241,re:/\b(western cape|wes ?kaap|wc)\b/},
  {name:"Northern Cape",lat:-28.7282,lng:24.7499,re:/\b(northern cape|noord ?kaap|nc)\b/}
];
const wxNorm=s=>String(s||"").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-z0-9]+/g," ").trim();
const wxProvince=text=>{const n=wxNorm(text);return SA_PROVINCES.find(p=>p.re.test(n))||null};
/* town candidates from what was typed: "Thohoyandou, Limpopo" -> ["thohoyandou"], "Limpopo" -> [] */
function wxPlaceCandidates(text){
  const seen=new Set(), out=[];
  String(text||"").split(/[,;\/\n]| - /).forEach(part=>{
    let n=wxNorm(part);
    SA_PROVINCES.forEach(p=>{n=wxNorm(n.replace(p.re," "))});
    n=n.replace(/\b(province|municipality|district|local|south africa|za|rsa)\b/g," ").replace(/\s+/g," ").trim();
    if(n.length>=2&&!seen.has(n)){seen.add(n);out.push(n)}
  });
  return out.slice(0,3);
}

/* Coordinates: use lat/lng from data.js. Registered farmers only have what they typed (town and/or
   province), so: try to geocode the town(s) in South Africa; if that finds nothing, or only a province
   was typed, fall back to the province's central point (flagged as approximate). Result is remembered. */
async function getFarmCoords(c){
  if(Number.isFinite(c.lat)&&Number.isFinite(c.lng))return {lat:c.lat,lng:c.lng};
  const key="agriscoreGeo_"+c.id, hit=jget(key,null);
  if(hit&&hit.q===c.location&&Number.isFinite(hit.lat))return hit;
  const prov=wxProvince(c.location);
  let out=null, geoErr=null;
  try{
    for(const cand of wxPlaceCandidates(c.location)){
      const r=await wxCall("geo",{q:cand+",ZA",limit:1});
      const p=Array.isArray(r)?r.find(x=>!x.country||x.country==="ZA"):null;
      if(p){out={q:c.location,lat:p.lat,lng:p.lon,approx:false,label:p.name||cand};break}
    }
  }catch(e){geoErr=e}
  if(!out&&prov){
    out={q:c.location,lat:prov.lat,lng:prov.lng,approx:true,label:prov.name};
    if(!geoErr)jset(key,out);   /* do not remember a fallback that was caused by a temporary error */
    return out;
  }
  if(!out)throw geoErr||new Error("NO_COORDS");
  jset(key,out);
  return out;
}

/* The free forecast is 3-hourly. Group it into local calendar days. */
function groupForecast(list,tzOffset){
  const days={};
  (list||[]).forEach(e=>{
    const date=new Date((e.dt+(tzOffset||0))*1000).toISOString().slice(0,10);
    const d=days[date]||(days[date]={date,min:Infinity,max:-Infinity,rainMm:0,pop:0,conds:{}});
    const m=e.main||{};
    d.min=Math.min(d.min,Number.isFinite(m.temp_min)?m.temp_min:m.temp);
    d.max=Math.max(d.max,Number.isFinite(m.temp_max)?m.temp_max:m.temp);
    d.rainMm+=(e.rain&&e.rain["3h"])||0;
    d.pop=Math.max(d.pop,Math.round((e.pop||0)*100));
    const w=e.weather&&e.weather[0]&&e.weather[0].description;
    if(w)d.conds[w]=(d.conds[w]||0)+1;
  });
  return Object.values(days).sort((a,b)=>a.date<b.date?-1:1).slice(0,WEATHER_CONFIG.maxDays).map(d=>({
    date:d.date,min:d.min,max:d.max,rainMm:Math.round(d.rainMm*10)/10,pop:d.pop,
    cond:Object.entries(d.conds).sort((a,b)=>b[1]-a[1]).map(x=>x[0])[0]||""
  }));
}

async function getLiveWeather(c){
  const ck="agriscoreOwm_"+c.id, hit=jget(ck,null);
  if(hit&&Date.now()-hit.t<WEATHER_CONFIG.cacheMinutes*60000&&hit.loc===c.location)return hit.data;
  const coords=await getFarmCoords(c), lat=coords.lat, lng=coords.lng;
  const [cur,fc]=await Promise.all([wxCall("weather",{lat,lon:lng}),wxCall("forecast",{lat,lon:lng})]);
  if(!cur||!cur.main||!fc||!Array.isArray(fc.list))throw new Error("BAD_RESPONSE");
  const data={current:cur,days:groupForecast(fc.list,fc.city&&fc.city.timezone),fetchedAt:Date.now(),place:{approx:!!coords.approx,label:coords.label||""}};
  jset(ck,{t:Date.now(),loc:c.location,data});
  return data;
}

/* Transparent 0-100 outlook risk from the forecast. Illustrative only; not used in the score. */
function liveWeatherRisk(days){
  if(!days.length)return null;
  const rainMm=days.reduce((s,d)=>s+(d.rainMm||0),0);
  const heatDays=days.filter(d=>d.max>=35).length;
  const frostDays=days.filter(d=>d.min<=2).length;
  const dry=rainMm<3?30:rainMm<10?15:0;
  const risk=Math.min(100,dry+Math.min(40,heatDays*10)+Math.min(20,frostDays*10));
  return {risk,rainMm:Math.round(rainMm*10)/10,heatDays,frostDays};
}

const wxDeg=n=>Number.isFinite(n)?Math.round(n)+"°C":"—";
const wxDay=s=>s?new Date(s+"T12:00:00").toLocaleDateString("en-ZA",{weekday:"short",day:"numeric",month:"short"}):"—";
const wxCap=s=>s?s.charAt(0).toUpperCase()+s.slice(1):"";

function renderLiveWeather(c,data){
  const cur=data.current||{}, m=cur.main||{}, r=liveWeatherRisk(data.days);
  const cond=wxCap(cur.weather&&cur.weather[0]&&cur.weather[0].description)||"—";
  const rainNow=(cur.rain&&(cur.rain["1h"]||cur.rain["3h"]))||0;
  const windKmh=cur.wind&&Number.isFinite(cur.wind.speed)?Math.round(cur.wind.speed*3.6):null; /* m/s -> km/h */
  const time=new Date(data.fetchedAt).toLocaleTimeString("en-ZA",{hour:"2-digit",minute:"2-digit"});
  const rows=data.days.map(d=>`<div class="factor-row"><div class="factor-row-head"><span>${esc(wxDay(d.date))}${d.cond?" · "+esc(wxCap(d.cond)):""}</span><span>${wxDeg(d.min)} – ${wxDeg(d.max)}</span></div><div class="progress"><span style="width:${d.pop}%"></span></div><p class="small muted">${tf('wx_rain_line',{pct:d.pop,mm:d.rainMm})}</p></div>`).join("");
  const approx=data.place&&data.place.approx?`<div class="note">${tf('wx_approx',{place:esc(data.place.label)})}</div>`:"";
  const risk=r?`<div class="note">${tf('wx_risk_line',{risk:r.risk,profile:(c.baseWeatherRisk!==undefined?c.baseWeatherRisk:c.weatherRisk),mm:r.rainMm,heat:r.heatDays,frost:r.frostDays})}</div>`:"";
  return `<section class="panel" style="margin-bottom:22px"><div class="panel-header"><h2>${t('wx_live_title')} · ${esc(c.location)}</h2><span class="small muted">${tf('wx_updated',{time})} · ${t('wx_source')}</span></div>
<div class="metrics">${metric(t('wx_temp'),wxDeg(m.temp),esc(cond))}${metric(t('wx_humidity'),Number.isFinite(m.humidity)?m.humidity+"%":"—","")}${metric(t('wx_rain_now'),rainNow+" mm","")}${windKmh!==null?metric(t('wx_wind'),windKmh+" km/h",""):""}</div>
${approx}${risk}<h3 style="margin:20px 0 4px">${t('wx_outlook')}</h3>${rows}</section>`;
}


/* =====================================================================================
   Long-term climate record (feeds the weather part of the score)
   Source: Open-Meteo Historical Weather API (free, no key, CC BY 4.0 attribution).
   Compares rainfall over the last ~5 months with the average for the same dates in the
   previous 5 years, then blends it with the live outlook and the farm profile indicator.
   ===================================================================================== */
const CLIMATE_CONFIG={
  enabled:true,
  archiveUrl:"https://archive-api.open-meteo.com/v1/archive",
  windowDays:150, blockDays:30, normalYears:5, endLagDays:7, cacheHours:24, timeoutMs:20000,
  profileWeight:0.4,   /* share of the final weather risk from the farm profile indicator */
  liveWeight:0.25      /* share of the climate part that comes from the live 5-day outlook */
};
const cxIso=d=>d.toISOString().slice(0,10);
const cxAdd=(s,n)=>cxIso(new Date(Date.parse(s+"T00:00:00Z")+n*864e5));
const cxYears=(s,k)=>{const d=new Date(Date.parse(s+"T00:00:00Z"));d.setUTCFullYear(d.getUTCFullYear()+k);return cxIso(d)};

async function cxFetchHistory(lat,lng,from,to){
  const url=new URL(CLIMATE_CONFIG.archiveUrl);
  const p={latitude:lat.toFixed(4),longitude:lng.toFixed(4),start_date:from,end_date:to,daily:"precipitation_sum,temperature_2m_max",timezone:"Africa/Johannesburg"};
  Object.entries(p).forEach(([k,v])=>url.searchParams.set(k,v));
  const ctrl=new AbortController(), timer=setTimeout(()=>ctrl.abort(),CLIMATE_CONFIG.timeoutMs);
  try{
    const res=await fetch(url,{signal:ctrl.signal});
    if(!res.ok)throw new Error("HTTP "+res.status);
    const j=await res.json();
    if(!j.daily||!Array.isArray(j.daily.time))throw new Error("BAD_HISTORY");
    return {time:j.daily.time,rain:j.daily.precipitation_sum||[],tmax:j.daily.temperature_2m_max||[]};
  }finally{clearTimeout(timer)}
}

function cxCompute(h,start,end){
  const idx=new Map(h.time.map((d,i)=>[d,i]));
  const sumRange=(s,e)=>{let sum=0,n=0,exp=0;for(let d=s;d<=e;d=cxAdd(d,1)){exp++;const i=idx.get(d),v=i===undefined?null:h.rain[i];if(v!=null){sum+=v;n++}}return {sum,n,exp}};
  const avg=a=>a.length>=2?a.reduce((x,y)=>x+y,0)/a.length:null;
  const cur=sumRange(start,end);
  if(cur.n<cur.exp*0.8)throw new Error("BAD_HISTORY");
  const yearsOf=(s,e)=>{const out=[];for(let k=1;k<=CLIMATE_CONFIG.normalYears;k++){const r=sumRange(cxYears(s,-k),cxYears(e,-k));if(r.n>=r.exp*0.9)out.push(r.sum)}return out};
  const normal=avg(yearsOf(start,end));
  const blocks=[];
  for(let b=0;b<Math.floor(CLIMATE_CONFIG.windowDays/CLIMATE_CONFIG.blockDays);b++){
    const bs=cxAdd(start,b*CLIMATE_CONFIG.blockDays), be=cxAdd(bs,CLIMATE_CONFIG.blockDays-1);
    const a=sumRange(bs,be), nm=avg(yearsOf(bs,be));
    blocks.push({from:bs,to:be,actual:Math.round(a.sum),normal:nm==null?null:Math.round(nm)});
  }
  let run=0,longestDry=0,heatDays=0,rainyDays=0;
  for(let d=start;d<=end;d=cxAdd(d,1)){
    const i=idx.get(d); if(i===undefined)continue;
    const r=h.rain[i],tx=h.tmax[i];
    if(r!=null){if(r<1){run++;longestDry=Math.max(longestDry,run)}else{run=0;rainyDays++}}
    if(tx!=null&&tx>=35)heatDays++;
  }
  const pct=normal>0?cur.sum/normal*100:null;
  /* transparent 0-100 long-term risk: rainfall shortfall (or excess), a dry last month, hot days */
  let pts=0;
  if(pct!=null)pts+=pct<50?50:pct<70?35:pct<85?20:pct<100?8:pct>150?10:0;
  const last=blocks[blocks.length-1];
  if(last&&last.normal>0){const lp=last.actual/last.normal*100;pts+=lp<50?15:lp<75?8:0}
  pts+=heatDays>=15?15:heatDays>=5?8:0;
  return {start,end,total:Math.round(cur.sum),normal:normal==null?null:Math.round(normal),pct:pct==null?null:Math.round(pct),
    blocks,longestDry,heatDays,rainyDays,longRisk:Math.min(100,pts),fetchedAt:Date.now()};
}

async function getClimate(c){
  const coords=await getFarmCoords(c), sig=coords.lat.toFixed(2)+","+coords.lng.toFixed(2);
  const ck="agriscoreClimate_"+c.id, hit=jget(ck,null);
  if(hit&&hit.sig===sig&&Date.now()-hit.t<CLIMATE_CONFIG.cacheHours*3600000)return hit.data;
  const end=cxAdd(cxIso(new Date()),-CLIMATE_CONFIG.endLagDays), start=cxAdd(end,-(CLIMATE_CONFIG.windowDays-1));
  const h=await cxFetchHistory(coords.lat,coords.lng,cxYears(start,-CLIMATE_CONFIG.normalYears),end);
  const data=cxCompute(h,start,end);
  jset(ck,{t:Date.now(),sig,data});
  return data;
}

/* The score reads c.weatherRisk everywhere, so the blended value is written there; the original
   profile value is kept in c.baseWeatherRisk. */
function cxApply(c,risk){if(c.baseWeatherRisk===undefined)c.baseWeatherRisk=c.weatherRisk;c.weatherRisk=risk}
(function(){ /* at load: reuse the last computed risk (up to 7 days old) so scores are right immediately */
  if(!CLIMATE_CONFIG.enabled||typeof clients==="undefined")return;
  clients.forEach(c=>{
    const st=jget("agriscoreRisk_"+c.id,null);
    if(c.baseWeatherRisk===undefined)c.baseWeatherRisk=c.weatherRisk;
    if(st&&Number.isFinite(st.risk)&&st.base===c.baseWeatherRisk&&Date.now()-st.t<7*864e5)c.weatherRisk=st.risk;
  });
})();

const cxInflight={};
function ensureRisk(c){
  if(!CLIMATE_CONFIG.enabled)return Promise.resolve(null);
  if(cxInflight[c.id])return cxInflight[c.id];
  cxInflight[c.id]=(async()=>{
    try{
      if(c.baseWeatherRisk===undefined)c.baseWeatherRisk=c.weatherRisk;
      const base=c.baseWeatherRisk;
      let clim=null,live=null;
      try{clim=await getClimate(c)}catch(e){}
      try{const d=await getLiveWeather(c);const r=liveWeatherRisk(d.days);live=r?r.risk:null}catch(e){}
      if(!clim&&live===null)return {ok:false,changed:false};
      const lw=CLIMATE_CONFIG.liveWeight, pw=CLIMATE_CONFIG.profileWeight;
      const long=clim?clim.longRisk:null;
      const climateRisk=long!==null&&live!==null?(1-lw)*long+lw*live:long!==null?long:live;
      const eff=Math.round(Math.max(0,Math.min(100,base*pw+climateRisk*(1-pw))));
      const before=c.weatherRisk;
      cxApply(c,eff);
      jset("agriscoreRisk_"+c.id,{t:Date.now(),risk:eff,base,long,live});
      return {ok:true,changed:before!==eff,info:{clim,long,live,base,risk:eff}};
    }finally{delete cxInflight[c.id]}
  })();
  return cxInflight[c.id];
}

/* Called from boot() in app.js: refresh in the background, then repaint once if a score changed. */
let cxBusy=false;
async function climateKick(){
  if(cxBusy||!CLIMATE_CONFIG.enabled)return;
  cxBusy=true;
  try{
    const lender=typeof getRole==="function"&&getRole()==="lender";
    const list=lender?clients.slice():[typeof currentClient==="function"?currentClient():null].filter(Boolean);
    let changed=false;
    for(const c of list){const r=await ensureRisk(c).catch(()=>null);if(r&&r.changed)changed=true}
    if(changed){
      const a=document.activeElement;
      if(a&&/^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName))return;
      if(!lender&&location.hash==="#records")return;
      try{lender?renderLender():renderPage()}catch(e){}
    }
  }finally{cxBusy=false}
}

function renderClimate(c,res){
  const info=res&&res.info, cl=info&&info.clim;
  const box=inner=>`<section class="panel" style="margin-bottom:22px">${inner}</section>`;
  if(!cl)return box(`<div class="note">${t('cl_error')}</div>`);
  const d=s=>new Date(s+"T12:00:00").toLocaleDateString("en-ZA",{day:"numeric",month:"short"});
  const rows=cl.blocks.map(b=>{
    const top=Math.max(b.actual,b.normal||0,1);
    return `<div class="factor-row"><div class="factor-row-head"><span>${d(b.from)} – ${d(b.to)}</span><span>${b.actual} mm${b.normal==null?"":" · "+tf('cl_normal_short',{mm:b.normal})}</span></div><div class="progress"><span style="width:${Math.round(b.actual/top*100)}%"></span></div></div>`;
  }).join("");
  const pw=Math.round(CLIMATE_CONFIG.profileWeight*100), lw=Math.round((1-CLIMATE_CONFIG.profileWeight)*CLIMATE_CONFIG.liveWeight*100), rw=100-pw-lw;
  const mix=tf('cl_mix',{risk:info.risk,base:info.base,pw,rw,lw,long:info.long==null?"—":Math.round(info.long),live:info.live==null?"—":info.live});
  return box(`<div class="panel-header"><h2>${t('cl_title')}</h2><span class="small muted">${d(cl.start)} – ${d(cl.end)} · ${t('cl_source')}</span></div>
<div class="metrics">${metric(t('cl_total'),cl.total+" mm",cl.normal==null?"":tf('cl_normal',{mm:cl.normal}))}${metric(t('cl_pct_label'),cl.pct==null?"—":cl.pct+"%","")}${metric(t('cl_dry'),cl.longestDry+" "+t('cl_days'),"")}${metric(t('cl_heat'),cl.heatDays+" "+t('cl_days'),"")}</div>
<h3 style="margin:18px 0 4px">${t('cl_blocks')}</h3>${rows}<div class="note" style="margin-top:14px">${mix}</div>`);
}

async function initLiveWeather(c){
  const box=document.getElementById("live-weather");
  if(!box)return;
  box.innerHTML=`<section class="panel" style="margin-bottom:22px"><p class="muted">${t('wx_loading')}</p></section>`;
  const riskP=ensureRisk(c).catch(()=>null);
  let liveHtml;
  try{
    liveHtml=renderLiveWeather(c,await getLiveWeather(c));
  }catch(e){
    const msg=e.message==="NO_KEY"?t('wx_nokey'):e.message==="NO_COORDS"?t('wx_no_coords'):t('wx_error');
    liveHtml=`<section class="panel" style="margin-bottom:22px"><div class="note">${msg}</div></section>`;
  }
  const res=await riskP;
  if(document.getElementById("live-weather")!==box)return; /* user navigated away */
  if(res&&res.changed&&typeof renderPage==="function"){renderPage();return}  /* score changed: repaint (cached, so no loop) */
  box.innerHTML=renderClimate(c,res)+liveHtml;
}
