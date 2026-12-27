"""Recalculate each median from intact per-process receipts. Never impute missing rows."""

import csv
import math
from statistics import median

from common import ALL, DEFAULT, TUNED, OUT, digest, json, write_json
from schedule import schedule
from trial import check_metrics


def read(name):
    text = (OUT/name).read_text(encoding="utf8")
    if name.endswith(".jsonl"):
        return [json.loads(line) for line in text.splitlines()]
    return json.loads(text)


def start_group(rows):
    ok = [r for r in rows if r["status"] == "passed"]
    data = dict(planned=len(rows), passed=len(ok), complete=len(rows)==len(ok))
    if ok:
        ready = sorted(r["readyMs"] for r in ok)
        for r in ok:
            # The reader may observe the listener before the spawning thread resumes.
            assert 0 <= r["listeningMs"] <= r["readyMs"]
            assert 0 <= r["spawnMs"] <= r["readyMs"]
            assert r["rss"] > 0 and r["private"] > 0
        data.update(p50=median(ready), p95=ready[math.ceil(0.95*len(ok))-1],
                    minMs=ready[0],maxMs=ready[-1],
                    listen=median(r["listeningMs"] for r in ok),
                    private=median(r["private"] for r in ok)/2**20,
                    rss=median(r["rss"] for r in ok)/2**20)
    return data


def http_group(rows):
    ok = [r for r in rows if r["status"] == "passed"]
    data = dict(planned=len(rows), passed=len(ok), complete=len(rows)==len(ok),
                clients=rows[0]["Clients"], mode=rows[0]["Scenario"])
    if not ok:
        return data

    def sample(get):
        values = [get(r) for r in ok if get(r) is not None]
        return median(values) if values else None

    rates = [r["RPS"] for r in ok]
    data.update(rps=median(rates), minRps=min(rates), maxRps=max(rates),
                checked=sum(r["All"]["N"] for r in ok),
                conflicts=sum(r["Expected409"] for r in ok),
                commits=sum(r["Commits"] for r in ok),
                durableRps=sample(lambda r:r["Commits"]*1000/r["ElapsedMs"]) if ok[0]["Commits"] else None,
                sampled=sum(r["memory"]["timedSamples"] > 0 for r in ok),
                p50=sample(lambda r:r["All"]["P50ms"]),
                p95=sample(lambda r:r["All"]["P95ms"]),
                p99=sample(lambda r:r["All"]["P99ms"]),
                maxMs=max(r["All"]["MaxMs"] for r in ok),
                batch95=sample(lambda r:r["Batches"]["P95ms"] if r["Batches"]["N"] else None),
                post95=sample(lambda r:r["Writes"]["P95ms"] if r["Writes"]["N"] else None),
                private=sample(lambda r:r["memory"]["private"])/2**20,
                rss=sample(lambda r:r["memory"]["rss"])/2**20,
                peakPrivate=max(r["memory"]["peakPrivate"] for r in ok)/2**20,
                peakRss=max(r["memory"]["peakRss"] for r in ok)/2**20,
                cores=sample(lambda r:r["memory"]["cores"]),
                driverCores=sample(lambda r:r["memory"]["driverCores"]))
    return data


def calculate():
    proofs = read("compatibility.json")
    for name in ALL:
        row = proofs[name]
        assert row["matchingResponses"] == 56 and all(row[k] for k in ["newDb","legacyUpgrade","busyRetry"])
        assert row["minuteGrid"] == dict(cases=2882,accepted=722,refused=2160,
                                         commitsChecked=5764,afterRestart=True)
    inv = read("inventory.json")
    starts = read("starts.jsonl")
    startup = {}
    errors = []
    names = list(dict.fromkeys(DEFAULT + TUNED))
    assert len(starts) == 36 * 2 * len(names)
    for state in ("fresh","existing"):
        collection = startup[state] = {}
        for name in names:
            matching = [r for r in starts if r["server"] == name and r["database"] == state]
            assert sorted(r["round"] for r in matching) == list(range(1,37))
            assert sorted(r["position"] for r in matching) == sorted(list(range(1,len(names)+1))*4)
            collection[name] = start_group(matching)
            for r in matching:
                if r["status"] != "passed":
                    errors.append(dict(server=name,group=state,round=r["round"],error=r["error"]))

    plan,rows = read("plan.json"),read("http.jsonl")
    assert plan == schedule() and len(plan)==len(rows)
    bins = {}
    for i,(r,spec) in enumerate(zip(rows,plan),1):
        assert r["ordinal"]==i and all(r[k]==v for k,v in spec.items())
        bins.setdefault(r["group"],{}).setdefault(r["server"],[]).append(r)
        if r["status"] != "passed":
            assert r["status"]=="failed"
            errors.append({k:r[k] for k in ["server","group","round","error"]})
            continue
        assert r["diskVerified"]
        assert r["Sockets"] >= r["Clients"] and r["ElapsedMs"] > 0
        assert r["memory"]["peakPrivate"] >= r["memory"]["private"]
        assert r["memory"]["peakRss"] >= r["memory"]["rss"]
        check_metrics(r,r["Scenario"],r["Clients"],r["duration"],r["waves"])
        assert r["eventsAfter"] == {"history":5766,"empty":0,"seed":2}[r["database"]] + r["Commits"]
        assert all(0 <= r[k]["P50ms"] <= r[k]["P95ms"] <= r[k]["P99ms"] <= r[k]["MaxMs"]
                   for k in ("All","Reads","Writes","Batches"))
        assert r["memory"]["private"] > 0 and r["memory"]["rss"] > 0
    results = {label:{name:http_group(samples) for name,samples in group.items()}
               for label,group in bins.items()}
    valid = [r for r in rows if r["status"]=="passed"]
    return dict(schema="evascript.appointment-comparison/v1", inventory=inv,
                started=starts[0]["startUtc"], finished=rows[-1]["endUtc"],
                attempts=len(rows), passed=len(valid),
                total=sum(r["All"]["N"] for r in valid),
                commits=sum(r["Commits"] for r in valid),
                conflicts=sum(r["Expected409"] for r in valid),
                starts=len(starts), failures=errors, startup=startup, workloads=results,
                retirement=read("retirement.json"),
                proofs=proofs, digests={p:digest(OUT/p) for p in ["starts.jsonl","http.jsonl",
                    "plan.json","inventory.json","retirement.json","compatibility.json"]})


def selected(row, fields):
    return {key:round(row[key], 4) if isinstance(row[key], float) else row[key]
            for key in fields.split() if key in row}


def public_report(stats):
    """Aggregate only. Keep logs, individual samples and local metadata outside Git."""
    inv = stats["inventory"]
    report = dict(schema="evascript.appointment-benchmark/v1", baseline=inv["git30"],
                  attempts=stats["attempts"], passed=stats["passed"], starts=stats["starts"],
                  total=stats["total"], commits=stats["commits"], conflicts=stats["conflicts"],
                  failures=[selected(r,"server group round error") for r in stats["failures"]])
    report["sources"] = {name:selected(row, "lines physical nonspace bytes")
                         for name,row in inv["sources"].items()}
    report["images"] = {key:selected(inv["binaries"][key],"sha256 bytes")
                        for key in ("compiler30","compiler31","eva30","eva30-wide","eva31",
                                    "eva31-wide","eva31-no-reuse","eva31-old-sql","load")}
    report["sqlite"] = {key:values[0] for key,values in inv["engines"].items()}
    report["acceptance"] = dict(configurations=len(stats["proofs"]), matchingResponses=56,
                                minuteCases=2882, accepted=722, refused=2160, commits=5764)
    report["retirement"] = {}
    for key,count in [("eva31",30720),("eva31-no-reuse",1536)]:
        row = stats["retirement"][key]
        assert row["normalExit"] and row["unchanged"]
        assert row["opened"] == row["closed"] and row["opened"]+row["reused"] == count == row["requests"]
        assert row["connections"] == row["peakClients"] == 128
        assert row["expired"] == row["handlerErrors"] == row["busy"] == row["arenaGrowth"] == 0
        report["retirement"][key] = selected(row, "requests connections opened closed reused busy expired "
                                            "handlerErrors arenaGrowth workers peakClients normalExit unchanged")
    for key,extra in [
        ("startup","listen minMs maxMs"),
        ("workloads","clients mode rps minRps maxRps conflicts checked commits durableRps sampled "
                     "p99 maxMs post95 batch95 peakPrivate peakRss cores driverCores"),
    ]:
        report[key] = {group:{name:selected(row, "planned passed complete p50 p95 private rss " + extra)
                              for name,row in values.items()} for group,values in stats[key].items()}
    return report


def export(stats):
    output = OUT / "summary.csv"
    with output.open("w",newline="",encoding="utf-8-sig") as f:
        writer = csv.writer(f)
        writer.writerow(["group","server","passed","planned","clients","requestsPerSecond",
                         "p50Ms","p95Ms","p99Ms","workingSetMiB","privateCommitMiB","verified",
                         "expected409","durableWrites","writesPerSecond","postP95Ms","batchP95Ms"])
        for label,group in {**stats["startup"],**stats["workloads"]}.items():
            for name,r in sorted(group.items()):
                writer.writerow([label,name]+[r.get(k) for k in ["passed","planned","clients",
                    "rps","p50","p95","p99","rss","private","checked","conflicts","commits","durableRps",
                    "post95","batch95"]])


if __name__ == "__main__":
    data = calculate()
    write_json(OUT/"summary.json",data)
    write_json(OUT/"comparison.json",public_report(data))
    export(data)
    print("Validated",data["passed"],"of",data["attempts"],"HTTP rounds,",
          data["starts"],"startups,",data["total"],"checked responses")
    for failure in data["failures"]:
        print("Failed round retained",failure)
