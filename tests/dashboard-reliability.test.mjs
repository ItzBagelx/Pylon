import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const snippet = (from, to) => html.slice(html.indexOf(from), html.indexOf(to, html.indexOf(from)));
const HH = 1800000, DAY = 48 * HH;
const now = new Date("2026-12-26T11:35Z");
const ctx = vm.createContext({HH, DAY, Date, slot: d => new Date(Math.floor(+d / HH) * HH)});
vm.runInContext(snippet("  function nationalForecast", "  async function loadDemand") +
  snippet("  const bucketKey", "  const tipTime") + "const WEEK=7*DAY;", ctx);

test("NDF keeps the newest valid national reading for each slot, in time order", () => {
  const r = {dataset:"NDF",boundary:"N",startTime:"2026-12-26T12:00Z",publishTime:"2026-12-26T11:13Z",demand:24260};
  const pts = ctx.nationalForecast([r,{...r,demand:null},{...r,demand:20000,publishTime:"2026-12-26T10:45Z"},
    {...r,startTime:"2026-12-26T11:30Z",demand:23601},{...r,startTime:"2026-12-26T11:00Z"},
    {...r,demand:25000,publishTime:"2026-12-26T11:27Z"}],now);
  assert.deepEqual(Array.from(pts,p=>p.v),[23601,25000]);
});
test("transmission-only forecasts and missing national values are never zero demand", () => {
  const r = {dataset:"NDF",boundary:"N",startTime:"2026-12-26T12:00Z",publishTime:"2026-12-26T11:13Z",demand:null};
  assert.equal(ctx.nationalForecast([r,{...r,dataset:"TSDF",demand:28000},{...r,demand:""},{...r,boundary:"S",demand:10}],now).length,0);
  const pts = ctx.resample([{t:now,v:null},{t:new Date(+now+6*HH),v:null},{t:new Date(+now+6*HH),v:24000}],6*HH);
  assert.equal(pts[0].v,null);
  assert.equal(pts[1].v,24000);
});
test("slow and failed earlier range loads cannot replace a newer selection",async()=>{
  const S = {data:{},live:{}}, renders=[];
  const c=vm.createContext({S,updateStatus(){}});
  vm.runInContext(snippet("  const pendingLoads", "  async function refreshNow"),c);
  let finish, fail;
  const render = ()=>renders.push(S.data.dem);
  const a=c.run("dem",()=>new Promise(r=>finish=r),render);
  const b=c.run("dem",()=>new Promise((_,r)=>fail=r),render);
  await c.run("dem",async()=>168,render);
  finish(24); fail(new Error("timeout")); await Promise.all([a,b]);
  assert.deepEqual(renders,[168]); assert.equal(S.live.dem,true);
});
test("battery windows include all 48 half-hours even between updates",()=>{
  const B={hh:Array.from({length:336},(_,i)=>[Math.floor(+now/HH)*HH-(335-i)*HH,10,3])};
  for(const h of [24,72,168]){
    const c=vm.createContext({B,h,HH,slot:()=>new Date(+now-5*60000)});
    vm.runInContext(snippet("    const end = Math.min(+slot", "    if (!pts.length)")+"globalThis.count=pts.length;",c);
    assert.equal(c.count,h*2);
  }
});
