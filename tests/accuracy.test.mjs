import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { assembleOutlook, estimateWind } from "../scripts/build-outlook.mjs";

const HH = 1800000, HOUR = 2 * HH, DAY = 24 * HOUR;
const cut = Date.parse("2026-12-24T12:00Z");
const html = readFileSync(new URL("../index.html",import.meta.url),"utf8");
const extract = (a,b) => html.slice(html.indexOf(a),html.indexOf(b,html.indexOf(a)));
const {sourceLines,outlookPoints} = vm.runInNewContext(extract("  const hiddenFuels","  function sourceControls")+
  extract("  function outlookPoints","  function renderForecast")+"({sourceLines,outlookPoints})",
  {HH,DAY,LABEL:{wind:"Wind",solar:"Solar",gas:"Gas"},col:f=>f});

test("independent generation lines have identical heights at equal outputs and preserve gaps",()=>{
  const pts = [{v:{wind:8,solar:8,gas:13}}, {v:null}, {v:{wind:4,solar:0,gas:7}}];
  const [wind,solar,gas] = sourceLines(pts,["wind","solar","gas"],{segment:{}});
  for(const ds of [wind,solar,gas]){
    assert.equal(ds.yAxisID,"y"); assert.equal(ds.fill,false);
    assert.equal(ds.stack,undefined); assert.equal(ds.data[1],null);
  }
  assert.equal(wind.data[0],8); assert.equal(solar.data[0],8);
  assert.equal(solar.data[2],0); assert.equal(gas.segment,undefined);
  assert.match(extract("  function renderHistory()", "  function lineWithForecast"),/opts.scales.y.stacked = false/);
});

const metered = new Map([[cut-HH,{generation:16000}],[cut-HOUR,{generation:14000}]]);
const run = new Map([[cut-HOUR,{mw:18000}]]);
const future = Array.from({length:15},(_,i)=>[cut+i*HH,17000,1000,400,3]);
test("metered correction fades to zero at six hours and keeps original forecasts accessible",()=>{
  const windEstimate = estimateWind(cut,metered,run,future);
  assert.equal(windEstimate.length,12);
  const f={v:2,windEstimate,fut:future};
  const adjusted=outlookPoints(f,cut,true).slice(96), raw=outlookPoints(f,cut,false).slice(96);
  assert.deepEqual(Array.from([0,6,12],i=>adjusted[i].wind),[15000,16500,18000]);
  assert(raw.every(p=>p.wind===18000));
  assert(adjusted.every(p=>p.solar===400));
});
test("a single reading, missing forecast or stale meter history keeps the original wind",()=>{
  assert.deepEqual(estimateWind(cut,new Map([...metered].slice(0,1)),run,future),[]);
  assert.deepEqual(estimateWind(cut,metered,new Map(),future),[]);
  assert.deepEqual(estimateWind(cut+2*HOUR,metered,run,future),[]);
  assert.deepEqual(estimateWind(cut,metered,run,[[cut,null],[cut+HH,500]]),[[cut+HH,0]]);
});
test("future publication times cannot leak into estimates and stale runs cannot take over",()=>{
  const input={now:cut,windForecast:[{t:cut,pub:new Date(cut-HOUR).toISOString(),mw:2000},
    {t:cut,pub:new Date(cut+HOUR).toISOString(),mw:9000}],
    embeddedForecast:[{t:cut,wind:300,solar:500}]};
  assert.equal(assembleOutlook(input).fut[0][1],2000);
  assert.throws(()=>assembleOutlook({...input,previous:{windPublished:new Date(cut-HH).toISOString()}}),/retained/);
});
