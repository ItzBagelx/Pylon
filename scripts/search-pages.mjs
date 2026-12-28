import fs from "node:fs/promises";
import {dateKey, midnight, HH, DAY} from "./generation-series.mjs";

const base="https://pylongrid.co.uk/";
const fmt=new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/London",day:"numeric",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit",timeZoneName:"short"});
const clock=new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/London",hour:"2-digit",minute:"2-digit",timeZoneName:"short"});
const stamp=t=>fmt.format(new Date(t)), gw=mw=>(mw/1000).toFixed(2)+" GW";
const regions={A:"East England",B:"East Midlands",C:"London",D:"Merseyside &amp; North Wales",E:"West Midlands",F:"North East England",G:"North West England",H:"Southern England",J:"South East England",K:"South Wales",L:"South West England",M:"Yorkshire",N:"South Scotland",P:"North Scotland"};
const sources={wind:"Wind",solar:"Solar",nuclear:"Nuclear",gas:"Gas",biomass:"Biomass",hydro:"Hydro",storage:"Pumped storage",other:"Other"};
const elexon='<a href="https://bmrs.elexon.co.uk/">Elexon</a>', neso='<a href="https://www.neso.energy/data-portal">NESO</a>';
function table(headers,rows){
  return '<table><thead><tr>'+headers.map(h=>'<th scope="col">'+h+'</th>').join("")+'</tr></thead><tbody>'+rows.map(([label,...cells])=>'<tr><th scope="row">'+label+'</th>'+cells.map(v=>'<td>'+v+'</td>').join("")+'</tr>').join("")+'</tbody></table>';
}
function mix(g){
  const [t,total,...values]=g.hh.at(-1);
  const fuels=g.fuels.map((key,i)=>[sources[key],values[i]]).sort((a,b)=>b[1]-a[1]);
  return `<p class="stamp">Half-hour starting ${stamp(t)}</p><h2>${gw(total)} generated in Great Britain</h2>
  <p>${fuels[0][0]} was the largest source, providing ${(100*fuels[0][1]/total).toFixed(1)}% of domestic output. ${g.estimates?.includes(t)?"This interval uses forecasts for small wind farms and solar.":""}</p>
  ${table(["Source","Output","Share"],fuels.map(([name,mw])=>[name,gw(mw),(100*mw/total).toFixed(1)+"%"]))}
  <h2>Why does generation differ from demand?</h2><p>The table counts electricity produced in England, Scotland and Wales. Imports add to the supply available here. Exports and charging storage take power off the grid. Northern Ireland is part of a separate electricity market.</p>
  <p>Output is average power over half an hour. A source producing 2 GW for that interval supplies 1 GWh of energy. Pylon combines ${elexon} generation readings with ${neso} estimates for solar panels and smaller wind farms.</p>`;
}
export function prices(data,now){
  const day=dateKey(now), start=midnight(day), end=midnight(new Date(Date.parse(day)+DAY).toISOString().slice(0,10));
  const rows=[];
  // The latest published batch can end at 23:00 UK time. Compare like-for-like windows.
  const cutoff=Object.keys(regions).some(code=>data[code]?.hh?.some(([t,to])=>t===end-HH&&to===end))?end:end-2*HH;
  const partial=cutoff<end;
  for(const [code,name] of Object.entries(regions)){
    const slots=data[code]?.hh?.filter(([t])=>t>=start&&t<cutoff)||[];
    if(slots.length!==(cutoff-start)/HH||!slots.every(([t,to,p],i)=>t===start+i*HH&&to===t+HH&&Number.isFinite(p)))continue;
    const best=slots.reduce((a,b)=>a[2]<=b[2]?a:b);
    rows.push([name,best[2].toFixed(2)+"p",clock.format(best[0]),(slots.reduce((s,r)=>s+r[2],0)/slots.length).toFixed(2)+"p"]);
  }
  return `<p class="stamp">UK delivery day · ${stamp(start).split(",")[0]}</p><h2>Cheapest published half-hour by region</h2>
  ${partial?"<p><strong>Provisional · 00:00 to 23:00 UK time.</strong> The final hour is excluded until its prices are published. The lowest price and average may change.</p>":""}
  <p>Compare the lowest unit rate and the average for the period shown in pence per kWh, including VAT. The time shown is the start of the first cheapest slot. Standing charges are excluded.</p>
  ${rows.length?table(["Region","Low","Starts","Mean"],rows):"<p>Waiting for complete regional prices.</p>"}
  <p>Only regions with every price in the stated period are included. The mean weights each half-hour equally. Your own average depends on when you use electricity.</p>
  <h2>How do Agile and Tracker differ?</h2><p>Agile prices change every half-hour. Tracker has one electricity rate for each day. Choose your region in the dashboard settings to compare the charts and see tomorrow’s Agile prices when published.</p>
  <p>For example, a 2 kW heater running for half an hour uses 1 kWh. At 12p per kWh that costs 12p. At 30p it costs 30p.</p><p>Source · <a href="https://developer.octopus.energy/docs/api/">Octopus Energy API</a>. Check the tariff version on your agreement.</p>`;
}
function outlook(f){
  const adj=new Map(f.windEstimate||[]);
  const rows=f.fut.filter(r=>r.slice(1,4).every(Number.isFinite)).slice(0,48).map(([t,w,e,s])=>[t,(adj.get(t)??w)+e,s]);
  if(!rows.length)throw Error("No forecast");
  const peak=i=>rows.reduce((a,b)=>a[i]>=b[i]?a:b);
  return `<p class="stamp">Forecast built ${stamp(f.built)}</p><h2>When will wind and solar output peak?</h2>
  <p>Across the ${rows.length} half-hours shown, wind is forecast to reach ${gw(peak(1)[1])} at ${stamp(peak(1)[0])}. Solar is forecast to reach ${gw(peak(2)[2])} at ${stamp(peak(2)[0])}.</p>
  <p>These are forecasts for Great Britain. Weather changes and limits on grid transfers can affect how much power reaches the grid.</p>
  ${table(["Half-hour from","Wind","Solar"],rows.map(([t,w,s])=>[stamp(t),gw(w),gw(s)]))}
  <h2>How does Pylon calculate the forecast?</h2><p>Pylon adds the ${neso} estimate for smaller wind farms to the large wind farm forecast from ${elexon}. When recent readings are available, a correction for the difference between predicted and measured wind output fades out over six hours. Solar includes rooftop panels.</p>`;
}
function batteries(b,now){
  const rows=b.hh.filter(r=>r[0]<=now).slice(-48);
  const [t,out,input]=rows.at(-1);
  return `<p class="stamp">Plans for the half-hour starting ${stamp(t)}</p><h2>${gw(Math.abs(out-input))} net ${out>=input?"discharge":"charging"}</h2>
  <p>Pylon follows ${b.units} Balancing Mechanism units with ${gw(b.capMW)} of registered export capacity. These are operating plans reported to ${elexon}. Actual dispatch can differ. Pylon does not scale this sample up to the whole fleet.</p>
  ${table(["Latest interval","Planned power"],[["Supplying the grid",gw(out)],["Charging",gw(input)]])}
  <h2>How much energy can Britain’s batteries store?</h2><p>The <a href="https://www.gov.uk/government/publications/statutory-security-of-supply-report-2026/statutory-security-of-supply-report-2026-accessible-webpage">December 2026 government report</a> puts Great Britain’s grid battery fleet at 9.2 GW of power and 16.3 GWh of energy storage. Dividing the two gives about 1 hour 46 minutes of discharge at full power, assuming all batteries start full.</p>
  <p>Individual sites can charge and discharge at different times. Net output subtracts charging from supply, so a small net figure can hide substantial activity in both directions.</p>`;
}
export const pages=[
 ["electricity-generation","GB electricity generation by source","See Great Britain’s electricity generation mix by fuel, including wind, gas, solar and nuclear output in GW and as a share of total generation.","generation",d=>mix(d.generation)],
 ["octopus-agile-prices","Octopus Agile prices today by region","Compare the cheapest half-hour and average electricity price for each Octopus Agile region across Great Britain. Prices include VAT.","prices",prices],
 ["wind-solar-forecast","GB wind and solar power forecast","Find expected peak times and half-hourly wind and solar generation forecasts in GW for Great Britain using Elexon and NESO data.","outlook",d=>outlook(d.forecast)],
 ["grid-batteries","GB grid battery storage and activity","See planned battery charging and discharge across Great Britain, tracked export power and the difference between GW and GWh.","batteries",(d,now)=>batteries(d.battery,now)]
];
export function render(page,data,now){
  const [slug,title,desc,section,content]=page, url=base+slug+"/";
  let body;
  try{body=content(data,now)}catch(err){console.warn(slug,err);body="<p>Readings unavailable. Check the interactive dashboard for updates.</p>"}
  return `<!doctype html><html lang="en-GB"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} | Pylon</title><meta name="description" content="${desc}">
<link rel="canonical" href="${url}"><link rel="icon" href="/favicon.svg">
<meta property="og:title" content="${title}"><meta property="og:description" content="${desc}"><meta property="og:url" content="${url}"><meta property="og:type" content="website">
<style>
:root{color-scheme:light dark;--bg:#eceff3;--paper:white;--ink:#0f1c2a;--accent:#1849be;--line:#ccd5de}
@media(prefers-color-scheme:dark){:root{--bg:#0a1016;--paper:#111a23;--ink:#e3edf6;--accent:#8cb4ff;--line:#273747}}
body{margin:auto;max-width:780px;background:var(--bg);color:var(--ink);padding:0 4vw 40px;font:16px/1.55 system-ui,sans-serif}
a{color:var(--accent);text-underline-offset:3px}header,nav{display:flex;flex-wrap:wrap;align-items:center;gap:12px;padding:20px 0}
header{justify-content:space-between;border-bottom:2px solid}header a:first-child{display:flex;align-items:center;gap:8px;letter-spacing:.04em;font-size:20px;color:inherit;text-decoration:none;font-weight:900}
h1,h2{line-height:1.14;letter-spacing:-.035em;text-wrap:balance}h1{font-size:clamp(30px,5vw,46px)}h2{font-size:clamp(22px,3vw,28px);margin-top:1.2em}
.stamp{font-size:14px;font-weight:650;color:var(--accent)}table{border-collapse:collapse;width:100%;background:var(--paper);font-size:clamp(12px,2.8vw,16px);font-variant-numeric:tabular-nums}
th,td{text-align:right;padding:10px clamp(4px,1.5vw,14px);border-bottom:1px solid var(--line)}th:first-child{text-align:left}thead{color:var(--accent)}td{white-space:nowrap}
nav{border-top:1px solid var(--line);margin-top:32px;flex-direction:column;align-items:start}
</style></head><body><header><a href="/"><img src="/favicon.svg" width="28" height="28" alt="">PYLON</a><a href="/#${section}">Interactive charts →</a></header>
<main><h1>${title}</h1>${body}</main><nav aria-label="More grid data">${pages.filter(p=>p!==page).map(([path,name])=>`<a href="/${path}/">${name}</a>`).join("")}<a href="/">Live electricity grid dashboard</a></nav></body></html>`;
}
export async function buildSearchPages(now,root="."){
  const data={};
  await Promise.all(["generation","forecast","battery",...Object.keys(regions)].map(async key=>{
    try{data[key]=JSON.parse(await fs.readFile(root+"/data/"+(key.length===1?"agile-":"")+key+".json","utf8"))}
    catch(err){if(err.code!=="ENOENT")console.warn(err)}
  }));
  for(const page of pages){
    const dir=root+"/"+page[0];
    await fs.mkdir(dir,{recursive:true});
    await fs.writeFile(dir+"/index.html",render(page,data,now));
  }
}
