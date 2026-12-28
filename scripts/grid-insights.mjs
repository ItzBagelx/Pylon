import {dateKey, midnight, HH, HOUR, DAY} from "./generation-series.mjs";

const shift = (day,n) => new Date(Date.parse(day)+n*DAY).toISOString().slice(0,10);
export const yesterday = now => shift(dateKey(now),-1);
// Local noon is twelve real hours before the next midnight, including clock-change days.
export const deadline = day => midnight(day)-12*HOUR;

// Keep just one direction per half-hour, with separate codes for balance and missing data.
export function tradeHistory(old, rows, cables, now) {
  const slots = new Map(), limit = Math.floor(now/HH)*HH;
  for (const row of rows) {
    const t = Date.parse(row.startTime), issue = Date.parse(row.publishTime);
    if (t < limit-366*DAY || t >= limit || !Number.isFinite(t) || t%HH || !Number.isFinite(issue) || issue>now ||
        !cables.includes(row.fuelType) || !Number.isFinite(row.generation)) continue;
    if (!slots.has(t)) slots.set(t,new Map());
    const m = slots.get(t);
    if (!m.has(row.fuelType) || m.get(row.fuelType).issue < issue) m.set(row.fuelType,{issue,mw:row.generation});
  }
  let end = old ? old.start + old.directions.length*HH : 0;
  for (const [t,m] of slots) if (m.size===cables.length) end=Math.max(end,t+HH);
  const start=end-365*DAY, chars = [];
  for (let t=start; t<end; t+=HH) {
    const m=slots.get(t);
    if (m?.size!==cables.length) {
      chars.push(old?.directions[(t-old.start)/HH] || "-");
      continue;
    }
    const net = [...m.values()].reduce((s,x)=>s+x.mw,0);
    chars.push(net>0?"I":net<0?"E":"B");
  }
  const directions = chars.join("");
  if (!/[IEB]/.test(directions)) throw Error("Missing interconnector history");
  return {start,directions};
}

export function tradeStats(history) {
  const last=history.directions.search(/[IEB]-*$/);
  if (last<0) throw Error("No complete interconnector readings");
  const series=history.directions.slice(0,last+1);
  return {end:history.start+(last+1)*HH, ranges:[24,168,720,8760].map(hours=>{
    const slots=series.slice(-hours*2);
    const count=code=>slots.split(code).length-1;
    return {hours,imports:count("I"),exports:count("E"),balanced:count("B")};
  })};
}

// Freeze the latest available pre-noon outlook. Never rebuild it using later forecasts.
export function archiveForecast(old, snapshot, now) {
  const archive = {...old}, today=dateKey(now), day=shift(today,1);
  for(const k of Object.keys(archive)) if(k<shift(today,-2)||k>day) delete archive[k];
  const built=Date.parse(snapshot?.built), stop=deadline(day);
  if (!Number.isFinite(built) || built>now || built>stop || built<stop-4*HOUR ||
      built<=Date.parse(archive[day]?.built) || ![snapshot.windPublished,snapshot.embeddedPublished].every(x=>Date.parse(x)<=built)) return archive;
  const values=[];
  for (const [t,w,e,s] of snapshot.fut) {
    if (t<midnight(day)||t>=midnight(shift(day,1))||t%HH) continue;
    values.push([t,Number.isFinite(w)&&Number.isFinite(e)?w+e:null,Number.isFinite(s)?s:null]);
  }
  if(values.length) archive[day]={built:snapshot.built,values,...(snapshot.commit?{commit:snapshot.commit}:{})};
  return archive;
}

export function demandAtNoon(records,day) {
  const byTime=new Map(), stop=deadline(day);
  for(const r of records){
    const t=Date.parse(r.startTime), pub=Date.parse(r.publishTime);
    if(r.dataset!=="NDF"||r.boundary!=="N"||!Number.isFinite(r.demand)||r.demand<=0||
       !Number.isFinite(pub)||pub>stop||pub<stop-6*HOUR||!Number.isFinite(t)||t%HH||dateKey(t)!==day)continue;
    if(!byTime.has(t)||byTime.get(t)[2]<pub)byTime.set(t,[t,r.demand,pub]);
  }
  return [...byTime.values()];
}

export function scoreDay(day, frozen, generation, demand) {
  const predicted = new Map((frozen?.values||[]).map(([t,w,s])=>[t,[w,s]]));
  const ndf=new Map(frozen?.ndf||[]);
  const pending=new Set(generation.estimates||[]);
  const measured=new Map(generation.hh.filter(r=>!pending.has(r[0])).map(r=>[r[0],r]));
  const wi=generation.fuels.indexOf("wind")+2, si=generation.fuels.indexOf("solar")+2;
  if(wi<2||si<2)throw Error("Missing wind or solar");
  const rows=[];
  for(let t=midnight(day);t<midnight(shift(day,1));t+=HH){
    const [w,s]=predicted.get(t)||[], a=measured.get(t);
    rows.push([t,w??null,a?.[wi]??null,s??null,a?.[si]??null,ndf.get(t)??null,demand.get(t)??null]);
  }
  const metrics=[1,3,5].map(i=>{
    const errors=rows.filter(r=>Number.isFinite(r[i])&&Number.isFinite(r[i+1])).map(r=>r[i]-r[i+1]);
    if(!errors.length)return null;
    const mean=f=>Math.round(errors.reduce((sum,x)=>sum+f(x),0)/errors.length);
    return {n:errors.length,mae:mean(Math.abs),bias:mean(x=>x)};
  });
  return {day,issued:frozen?.built||null,rows,metrics};
}
