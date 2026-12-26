import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {execFileSync} from "node:child_process";
import vm from "node:vm";

const html = readFileSync("index.html","utf8");
const {annualMix} = vm.runInNewContext(html.slice(html.indexOf("  function annualMix"),html.indexOf("  const capCard")) + "({annualMix})");
const {total,renewables} = JSON.parse(readFileSync("data/capacity.json"));

test("annual capacity pie uses a single matching year even when releases differ",()=>{
  const mix = annualMix(total.years,renewables.years);
  assert.equal(mix.year,Math.min(total.years.at(-1)[0],renewables.years.at(-1)[0]));
  assert.ok(Math.abs(mix.values.reduce((s,v)=>s+v,0)-mix.gw)<0.05);
  const later = [mix.year+1,120,70,6,3,34,7];
  const series = renewables.years.filter(row=>row[0]<=mix.year);
  assert.equal(annualMix([...total.years,later],series).year,mix.year);
  assert.equal(annualMix([...total.years,later],[...series,[mix.year+1,17000,18000,23000]]).year,mix.year+1);
});

test("capacity checks skip fresh sources, accept revisions and retain valid data across failures",()=>{
  execFileSync("python3",["-B","-c",`
from scripts import capacity as c
import tempfile
from datetime import timedelta
from unittest.mock import Mock
data = c.json.loads(c.OUT.read_text())
now = c.datetime.now(c.timezone.utc)
for x in data.values():
    x.update(checked=now.isoformat(),attempted=now.isoformat(),failed=False)
c.source = Mock(side_effect=ValueError("missing workbook"))
with tempfile.TemporaryDirectory() as folder:
    c.OUT = c.Path(folder)/"test.json"
    c.OUT.write_text(c.json.dumps(data))
    c.main()
    assert not c.source.called
    data["solar"]["attempted"]=(now-timedelta(hours=13)).isoformat()
    c.OUT.write_text(c.json.dumps(data))
    try:
        c.main()
    except SystemExit as exc:
        assert exc.code==1
    else:
        raise AssertionError("Missing workbook was not detected")
    saved = c.json.loads(c.OUT.read_text())
    assert saved["solar"]["failed"] and saved["solar"]["mw"]==data["solar"]["mw"]
    assert saved["total"]==data["total"]
    c.main()
    assert c.source.call_count==1
    old=data["solar"]
    c.validate("solar",old,dict(old,mw=old["mw"]+10),now.isoformat())
    for bad in [dict(old,period="1990-01"),dict(old,mw=old["mw"]/1000)]:
        try: c.validate("solar",old,bad,now.isoformat())
        except ValueError: pass
        else: raise AssertionError("Invalid replacement")
`],{stdio:"pipe"});
});
