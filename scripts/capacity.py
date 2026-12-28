"""Refresh DESNZ capacity snapshots independently. No third-party dependencies."""
import io
import json
import re
import subprocess
import sys
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from xml.etree import ElementTree as ET

ROOT = "https://www.gov.uk/government/"
RENEW = ROOT + "statistics/energy-trends-section-6-renewables"
BRIEF = ROOT + "collections/uk-energy-in-brief"
OUT = Path("data/capacity.json")
NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
REL = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"


def check(ok, message):
    if not ok:
        raise ValueError(message)


def download(url):
    check(url.startswith((ROOT, "https://assets.publishing.service.gov.uk/media/")), "Unexpected host")
    return subprocess.check_output(["curl", "-fsSL", "--proto", "=https", "--max-time", "15",
                                    "--max-filesize", "20000000", url], timeout=18)


def sheet_reader(raw):
    """Read cached Excel cell values only. Never run macros or evaluate formulas."""
    z = zipfile.ZipFile(io.BytesIO(raw))
    check(sum(i.file_size for i in z.infolist()) < 120_000_000, "Workbook too large")
    xml = lambda p: ET.fromstring(z.read(p))
    refs = {r.get("Id"): r.get("Target") for r in xml("xl/_rels/workbook.xml.rels")}
    paths = {s.get("name"): refs[s.get(REL)] for s in xml("xl/workbook.xml").iter(NS+"sheet")}
    strings = ["".join(s.itertext()) for s in xml("xl/sharedStrings.xml")]

    def read(name, limit):
        target = paths[name]
        root = xml(target.lstrip("/") if target.startswith("/") else "xl/"+target)
        result = {}
        for row in root.iter(NS+"row"):
            n = int(row.get("r"))
            if n > limit:
                break
            cells = result[n] = {}
            for cell in row.findall(NS+"c"):
                v = cell.findtext(NS+"v")
                if cell.get("t") == "inlineStr":
                    v = "".join(cell.find(NS+"is").itertext())
                if v:
                    cells[re.sub(r"\d", "", cell.get("r"))] = strings[int(v)] if cell.get("t") == "s" else v
        return result
    return read


def text(value):
    return " ".join(value.lower().split())


def number(v, low=0, high=250000):
    f = float(v)
    check(low <= f <= high, "Value outside expected units")
    return round(f, 6)


def annual_columns(row):
    cols = sorted((int(y), c) for c, y in row.items() if re.fullmatch(r"20\d\d|19\d\d", y))
    check(all(b[0] == a[0]+1 for a,b in zip(cols,cols[1:])), "Missing year")
    return cols


def solar(read):
    s = read("Table_1_by_Capacity", 40)
    check(text(s[5]["A"]).startswith("cumulative capacity (mw)") and s[22]["A"] == "UK"
          and s[30]["A"] == "TOTAL" and "pre 2009" in text(s[29]["A"]), "Expected UK solar MW")
    months = [(datetime.strptime(text(v), "%b %Y").strftime("%Y-%m"), c)
              for c,v in s[5].items() if re.fullmatch(r"[a-z]{3} 20\d\d", text(v))]
    period, c = max(months)
    mw = number(s[30][c], 15000)
    check(abs(sum(float(s[n][c]) for n in (13,21,29)) - mw) < 1, "UK solar total mismatch")
    check(s[6]["A"]=="GB" and s[13]["A"]=="TOTAL", "Expected GB solar subtotal")
    return dict(period=period, mw=mw, gbMW=number(s[13][c], 14000, mw))


def renewables(read):
    q, a = read("Main Table", 12), read("Annual", 12)
    for s in (q,a):
        check("installed capacity (mw)" in text(s[7]["A"]), "Expected installed MW")
        for n,label in [(8,"onshore wind"),(9,"offshore wind - seabed"),(10,"offshore wind - floating"),(12,"solar photovoltaics")]:
            check(text(s[n]["A"]).startswith(label), label)
    periods = []
    for c,v in q[7].items():
        match = re.match(r"(20\d\d) ([1-4])(?:st|nd|rd|th) quarter",text(v))
        if match:
            periods.append((f"{match[1]}-{int(match[2])*3:02}", c))
    period,c = max(periods)
    wind = lambda s,k: [number(s[8][k],3000), round(number(s[9][k],1000)+number(s[10][k]),5)]
    years = [[y,*wind(a,k),number(a[12][k],50)] for y,k in annual_columns(a[7]) if y>=2010]
    check(years[0][0]==2010 and years[-1][0]>=2025, "Incomplete annual renewables")
    ni = read("Northern Ireland - Quarter", 10)
    check("installed capacity (mw)" in text(ni[7]["A"]) and
          all(text(ni[n]["A"]).startswith(label) for n,label in
              [(8,"onshore wind"),(9,"offshore wind - seabed"),(10,"offshore wind - floating")]), "NI wind table")
    quarter = text(q[7][c]).split("[")[0].strip()
    col, = [k for k,v in ni[7].items() if text(v).split("[")[0].strip()==quarter]
    uk = wind(q,c)
    north = sum(number(ni[n][col]) for n in (8,9,10))
    return dict(period=period, wind=uk, gbWindMW=number(sum(uk)-north,20000,sum(uk)), years=years)


def total(read):
    s = read("Electricity capacity",10)
    check("GW" in s[3].values(), "Expected GW")
    for i,label in enumerate(["conventional steam","ccgt","nuclear","pumped storage","renewable","total"],5):
        check(text(s[i]["A"]).startswith(label),label)
    years = []
    for y,c in annual_columns(s[4]):
        values = [number(s[n][c],0,500) for n in (10,9,7,8,6,5)]
        check(abs(values[0]-sum(values[1:]))<0.05 and values[0]>60, "Fuel totals disagree")
        years.append([y,*values])
    check(years[0][0]==1996 and years[-1][0]>=2025,"Incomplete UK history")
    return dict(period=f"{years[-1][0]}-12",years=years)


def validate(key, old, new, now):
    check(old.get("period","") <= new["period"] <= now[:7], "Older or future data")
    if "years" in new:
        check(new["years"][-1][0] >= old.get("years",[[2025]])[-1][0], "Annual series regressed")
        check(str(new["years"][-1][0])+"-12" <= new["period"], "Invalid annual period")
    if old:
        metric = lambda d: d["mw"] if key=="solar" else sum(d["wind"]) if key=="renewables" else d["years"][-1][1]
        check(.8 <= metric(new)/metric(old) <= 1.3, "Large change needs review")


def source(key, pages):
    def page(url):
        if url not in pages:
            pages[url] = download(url).decode()
        return pages[url]
    url = RENEW
    if key=="total":
        path = max(re.findall(r'/government/statistics/uk-energy-in-brief-20\d\d',page(BRIEF)))
        url = "https://www.gov.uk"+path
    pattern = {"total":r"uk.energy.in.brief.*dataset", "solar":r"et[ _-]*6[._]3", "renewables":r"et[ _-]*6[._]1(?!\d)"}[key]
    files = set(re.findall(r'https://assets\.publishing\.service\.gov\.uk/media/[^"<>\s]+\.xlsx',page(url)))
    links = [x for x in files if re.search(pattern,x.split("/")[-1],re.I)]
    check(len(links)==1,"Expected one official workbook")
    return links[0]


def main():
    now = datetime.now(timezone.utc).replace(microsecond=0)
    stamp = now.isoformat()
    snapshot = json.loads(OUT.read_text()) if OUT.exists() else {}
    pages, errors = {}, []
    for key,parse in [("solar",solar),("renewables",renewables),("total",total)]:
        old = snapshot.get(key,{})
        if old and "--force" not in sys.argv and (now-datetime.fromisoformat(old["attempted"])).total_seconds() < (7200 if old.get("failed") else 43200):
            continue
        try:
            link = source(key,pages)
            data = parse(sheet_reader(download(link)))
            validate(key,old,data,stamp)
            snapshot[key] = dict(data, source=link, checked=stamp, attempted=stamp)
            print(key,data["period"],link)
        except Exception as exc:
            errors.append(key)
            print(f"::warning::Capacity {key} retained previous values. {exc}",file=sys.stderr)
            if old:
                old.update(attempted=stamp,failed=True)
    if len(snapshot)==3:
        tmp = OUT.with_suffix(".tmp")
        tmp.write_text(json.dumps(snapshot,indent=2)+"\n")
        tmp.replace(OUT)
    if errors:
        sys.exit(1)


if __name__=="__main__":
    main()
