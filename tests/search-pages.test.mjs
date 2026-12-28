import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {pages,prices,render} from "../scripts/search-pages.mjs";
import {midnight,HH} from "../scripts/generation-series.mjs";
const home=fs.readFileSync("index.html","utf8"), sitemap=fs.readFileSync("sitemap.xml","utf8");
test("Canonical URLs, sitemap and dashboard links agree",()=>{
  assert.equal(home.match(/<h1\b/g).length,1);
  assert.equal(JSON.parse(home.match(/application\/ld\+json">(.+?)<\/script>/)[1]).url,"https://pylongrid.co.uk/");
  assert.ok(fs.readFileSync("robots.txt","utf8").includes("Sitemap: https://pylongrid.co.uk/sitemap.xml"));
  const t=Date.now(), data={generation:{fuels:["wind"],hh:[[t,1000,1000]]},battery:{units:10,capMW:200,hh:[[t,50,10]]},forecast:{built:t,fut:[[t,50,10,100]]}};
  for(const page of pages){
    const path="/"+page[0]+"/", url="https://pylongrid.co.uk"+path;
    const html=render(page,data,t);
    assert.ok(home.includes('href="'+path+'"'));
    assert.ok(sitemap.includes("<loc>"+url+"</loc>"));
    assert.ok(html.includes('rel="canonical" href="'+url+'"'));
    assert.equal(html.match(/<h1>/g).length,1);
    assert.doesNotMatch(html,/undefined|NaN|Readings unavailable/);
  }
});
test("Agile prices use complete UK days including both clock changes and negative prices",()=>{
  for(const [day,n] of [["2026-03-29",46],["2026-10-25",50],["2026-12-28",48]]){
    const t=midnight(day),hh=Array.from({length:n},(_,i)=>[t+i*HH,t+(i+1)*HH,i===n-1?-2:20]);
    const out=prices({C:{hh},M:{hh:hh.slice(1)}},t);
    assert.match(out,/London/);assert.match(out,/-2.00p/);assert.doesNotMatch(out,/Yorkshire/);
  }
});
test("Agile publication through 23:00 shows provisional figures, never a full-day claim",()=>{
  const t=midnight("2026-12-28"),hh=Array.from({length:46},(_,i)=>[t+i*HH,t+(i+1)*HH,10]);
  const out=prices({C:{hh}},t);
  assert.match(out,/Provisional/);assert.match(out,/London/);assert.match(out,/10.00p/);
  assert.doesNotMatch(prices({C:{hh:hh.slice(1)}},t),/London/);
});
