"""Trusted verifier. Never import Python from the release as root."""
import json
import os
from pathlib import Path
import stat
import subprocess
import sys
import types


def writer_digest(code):
    """Stable across compiler object sharing and interpreter specialization."""
    import hashlib
    import types

    def encode(value):
        if isinstance(value, types.CodeType):
            return (value.co_code.hex(), value.co_names, value.co_varnames,
                    value.co_freevars, value.co_cellvars, value.co_flags,
                    value.co_argcount, value.co_kwonlyargcount, value.co_posonlyargcount,
                    getattr(value, "co_exceptiontable", b"").hex(),
                    tuple(map(encode, value.co_consts)))
        if isinstance(value, frozenset):
            return ("frozenset", sorted(repr(encode(v)) for v in value))
        if isinstance(value, tuple):
            return tuple(map(encode, value))
        return repr(value)

    return hashlib.sha256(repr(encode(code)).encode()).hexdigest()


def require(ok, reason):
    if not ok:
        raise RuntimeError(reason)


def verify(root, state, pid, record):
    require(record["contract"] == "hfm-observed-v1", "HFM contract mismatch")
    require(record["release"] == root.name and record["pid"] == pid and pid > 1, "stale HFM process")
    require(record["database"] == str(state / "observed-revisions.sqlite3"), "wrong HFM store")
    writer = root / "services/mt5-hfm-agent/mt5_control.py"
    require(Path(record["filename"]).resolve() == writer, "unexpected writer path")
    module = compile(writer.read_bytes(), record["filename"], "exec", dont_inherit=True)
    code, = [c for c in module.co_consts if isinstance(c, types.CodeType)
             and c.co_name == "_record_observed_revisions"]
    require(record["writer"] == writer_digest(code), "wrong loaded HFM writer")


def main():
    root = Path(sys.argv[1]).resolve(strict=True)
    pid = int(sys.argv[2])
    state = Path("/var/lib/kwizera-hfm-history")
    require(Path("/opt/kwizera-releases/current").resolve() == root, "wrong release pointer")
    require(Path(f"/proc/{pid}/cwd").resolve() == root / "services/mt5-hfm-agent", "wrong agent cwd")
    require(state.resolve() == state, "unsafe state directory")
    with os.fdopen(os.open(state / "running.json", os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)) as stream:
        require(stat.S_ISREG(os.fstat(stream.fileno()).st_mode), "unsafe identity")
        record = json.loads(stream.read(4096))
    verify(root, state, pid, record)
    for name in ("agent.py", "mt5_control.py", "protocol.py", "mt5_mcp.py", "candle_cache_sync.py"):
        relative = "services/mt5-hfm-agent/" + name
        path = root / relative
        require(path.resolve() == path and path.is_file(), "unsafe HFM source")
        blob = subprocess.check_output(["git", "-C", "/opt/kwizera-releases/source.git",
                                        "show", root.name + ":" + relative])
        require(blob == path.read_bytes(), "release differs from HFM source")
    print(json.dumps(dict(release=root.name, writer=record["writer"], contract=record["contract"])))


if __name__ == "__main__":
    main()
