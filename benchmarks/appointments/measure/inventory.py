"""Account for actual application source and PE imports, excluding dependencies and fixtures."""

import platform
import re
import struct
import sys
import winreg

from common import BASE, BIN, WORK, OUT, digest, json, psutil, subprocess, write_json


def imports(path):
    data = path.read_bytes()
    start = struct.unpack_from("<I", data, 60)[0]
    assert data[start : start + 4] == b"PE\0\0"
    assert struct.unpack_from("<H", data, start + 24)[0] == 0x20B
    section_count = struct.unpack_from("<H", data, start + 6)[0]
    header = start + 24
    section_table = header + struct.unpack_from("<H", data, start + 20)[0]
    sections = [
        struct.unpack_from("<8sIIII", data, section_table + i * 40) for i in range(section_count)
    ]

    def find(rva):
        for _, _, base, size, ptr in sections:
            if base <= rva < base + size:
                return ptr + rva - base
        raise ValueError("missing import")

    pos = find(struct.unpack_from("<I", data, header + 120)[0])
    files = []
    while True:
        name = struct.unpack_from("<I", data, pos + 12)[0]
        if not name:
            break
        files.append(data[find(name) :].split(b"\0", 1)[0].decode("ascii").lower())
        pos += 20
    return sorted(set(files))


def units(name):
    folder = WORK / name
    stack = [folder / "service.eva"]
    found = set()
    while stack:
        src = stack.pop().resolve()
        if src in found:
            continue
        assert src.is_relative_to(folder)
        found.add(src)
        for child in re.findall(r'^\(import\s+"([^"]+)"', src.read_text("utf8"), re.M):
            if child.startswith("std/"):
                continue
            assert child.startswith("./")
            stack.append(src.parent / child)
    return folder, sorted(found), ";"


def verify_controls():
    # Compare the transitive application modules used by the six native
    # builds. Generated package locks intentionally differ between compilers.
    def active(name):
        root, files, _ = units(name)
        return {p.relative_to(root).as_posix(): p.read_bytes() for p in files}

    def configure(tree, replacement):
        service = tree["service.eva"]
        assert service.count(b"(http/options 8794)") == 1
        return {**tree, "service.eva": service.replace(b"(http/options 8794)", replacement)}

    old, current = active("eva30"), active("eva31")
    assert old.keys() == current.keys()
    assert {k for k in current if current[k] != old[k]} == {"service.eva", "repository.eva"}
    widened = configure(old, b"(assoc (http/options 8794) :max-clients 128)")
    assert active("eva30-wide") == active("eva31-wide") == widened
    assert active("eva31-no-reuse") == configure(current, b"(assoc (http/options 8794) :sqlite-reuse false)")
    assert active("eva31-old-sql") == {**current, "repository.eva": old["repository.eva"]}


def sources():
    languages = {name:units(name) for name in ("eva31","eva30")}
    languages.update({
        "go": (BASE / "go",[BASE / "go/main.go"],"//"),
        "rust": (BASE / "rust",sorted((BASE / "rust/src").glob("*.rs")),"//"),
        "py": (BASE / "py",[BASE / "py/booking.py",BASE / "py/server.py"],"#"),
    })
    result = {}
    for name,(root,files,prefix) in languages.items():
        entries = []
        for path in files:
            text = path.read_text("utf8")
            assert "/*" not in text
            lines = text.splitlines()
            code = [line for line in lines if line.strip() and not line.lstrip().startswith(prefix)]
            entries.append(dict(
                file=path.relative_to(root).as_posix(), sha256=digest(path),
                physical=len(lines), lines=len(code), bytes=len(text.encode()),
                nonspace=sum(not c.isspace() for row in code for c in row)))
        result[name] = {"files":entries, **{k:sum(row[k] for row in entries)
                        for k in ("physical","lines","nonspace","bytes")}}
    return result


def inventory():
    verify_controls()
    with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE,
                        r"HARDWARE\DESCRIPTION\System\CentralProcessor\0") as key:
        cpu = winreg.QueryValueEx(key, "ProcessorNameString")[0].strip()
    artifacts = {}
    for path in sorted(BIN.glob("*.exe")):
        dlls = imports(path)
        if path.name in ("go-win.exe","rust.exe") or path.name.startswith("eva"):
            assert "winsqlite3.dll" in dlls, (path.name, dlls)
        if path.stem == "go":
            assert "winsqlite3.dll" not in dlls
        artifacts[path.stem] = dict(bytes=path.stat().st_size, sha256=digest(path), imports=dlls)
    versions = {k:subprocess.check_output(cmd, text=True).strip()
                for k,cmd in {"go":["go","version"],"rust":["rustc","--version"],
                              "cargo":["cargo","--version"]}.items()}
    versions.update(python=platform.python_version(), psutil=psutil.__version__)
    return dict(schema="evascript.appointment-host/v1", os="Windows x64",
                build=sys.getwindowsversion().build, cpu=cpu, logical=psutil.cpu_count(),
                physical=psutil.cpu_count(logical=False), ramGiB=round(psutil.virtual_memory().total / 2**30),
                versions=versions, git30="9bb311ff38840f2cae43980697c4c333ad8d3ea1",
                sources=sources(), binaries=artifacts, engines=json.loads((OUT/"engines.json").read_text("utf8")),
                goLock=digest(BASE/"go/go.sum"), rustLock=digest(BASE/"rust/Cargo.lock"))


if __name__ == "__main__":
    data = inventory()
    if "--check" in sys.argv:
        expected = json.loads((OUT/"inventory.json").read_text("utf8"))
        assert data == expected, "Rebuild and verify after a change of host, code or binaries"
        proof = json.loads((OUT/"compatibility.json").read_text("utf8"))
        from common import ALL
        for name in ALL:
            assert proof[name]["minuteGrid"]["commitsChecked"] == 5764
        assert (OUT/"retirement.json").is_file()
        assert not any((OUT/name).exists() for name in ["starts.jsonl","http.jsonl","plan.json"])
    else:
        write_json(OUT/"inventory.json",data)
    for name,x in data["sources"].items():
        print(name,x["lines"],"lines,",x["nonspace"],"non-space characters")
