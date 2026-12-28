import test from "node:test";
import assert from "node:assert/strict";
import {tradeHistory, tradeStats, archiveForecast, deadline, demandAtNoon, scoreDay} from "../scripts/grid-insights.mjs";
import {HH, midnight} from "../scripts/generation-series.mjs";

const iso=t=>new Date(t).toISOString();
const day="2026-12-27", t=midnight(day), cutoff=deadline(day);
test("Trade counts complete intervals once, using latest cable revisions and retaining gaps",()=>{
  const row=(n,fuelType,generation,issue=6)=>({startTime:iso(t+n*HH),publishTime:iso(t+issue*HH),fuelType,generation});
  const history=tradeHistory(null,[row(0,"a",3),row(0,"a",-5,5),row(0,"b",-1),
    row(1,"a",1),row(2,"a",-2),row(2,"b",1),row(3,"a",2),row(3,"b",-2)],["a","b"],t+6*HH);
  assert.equal(history.directions.slice(-4),"I-EB");
  assert.equal(history.directions.length,17520);
  assert.deepEqual(tradeStats(history).ranges[0],{hours:24,imports:1,exports:1,balanced:1});
  assert.deepEqual(tradeHistory(history,[],["a","b"],t+7*HH),history);
});
test("Later forecasts cannot leak into the previous noon snapshot",()=>{
  const snap=built=>({built:iso(built),windPublished:iso(built),embeddedPublished:iso(built),fut:[[t,4,2,0]]});
  const first=archiveForecast({},snap(cutoff-1000),cutoff);
  assert.deepEqual(first[day].values,[[t,6,0]]);
  assert.deepEqual(archiveForecast(first,snap(cutoff+1),cutoff+2),first);
  const record=(demand,time)=>({startTime:iso(t),dataset:"NDF",boundary:"N",demand,publishTime:iso(time)});
  assert.deepEqual(demandAtNoon([record(9,cutoff+1),record(5,cutoff),record(2,cutoff-1)],day),[[t,5,cutoff]]);
});
test("Errors use matched readings only, retaining zero solar and excluding forecast substitutions",()=>{
  const g={fuels:["wind","solar"],hh:[[t,10,10,0],[t+HH,30,30,0],[t+2*HH,5,5,0]],estimates:[t+HH]};
  const frozen={values:[[t,7,0],[t+HH,80,10],[t+2*HH,10,null]]};
  const score=scoreDay(day,frozen,g,new Map());
  assert.deepEqual(score.metrics,[{n:2,mae:4,bias:1},{n:1,mae:0,bias:0},null]);
  assert.equal(score.rows[1][2],null);
});
test("UK clock changes give 46 and 50 periods with local noon cutoffs",()=>{
  for(const [date,length,hour] of [["2026-03-29",46,12],["2026-10-25",50,11]]){
    assert.equal(scoreDay(date,null,{fuels:["wind","solar"],hh:[]},new Map()).rows.length,length);
    assert.equal(new Date(deadline(date)).getUTCHours(),hour);
  }
});
