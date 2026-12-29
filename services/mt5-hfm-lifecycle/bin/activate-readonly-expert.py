#!/usr/bin/env python3
"""Controlled replacement of the read-only HFM Expert Advisor with automatic rollback.

Run as root after the compatible application release is active:
  activate-readonly-expert.py activate --ex5 FILE --ex5-sha256 HEX --mq5-sha256 HEX --build-id ID
  activate-readonly-expert.py rollback --backup DIR

Authentication stays inside the existing vault-backed systemd unit. The script never
reads credentials and never changes trading permissions.
"""
import argparse, fcntl, hashlib, json, os, re, shutil, subprocess, sys, time
from pathlib import Path

NAME = "KwizeraReadonlySnapshot"
PREFIX = Path("/home/mt5/.wine-hfm")
TERM = PREFIX / "drive_c/Program Files/HFM Metatrader 5"
COMMON = PREFIX / "drive_c/users/mt5/AppData/Roaming/MetaQuotes/Terminal/Common/Files"
LIFE = Path("/opt/kwizera-ai/services/mt5-hfm-lifecycle/bin")
UNIT, WATCHDOG = "kwizera-mt5-hfm-demo.service", "kwizera-mt5-hfm-watchdog.timer"


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def read_json(path):
    try:
        return json.loads(Path(path).read_bytes())
    except (OSError, ValueError):
        return None


class Systemd:
    def run(self, *cmd, check=True):
        return subprocess.run(cmd, check=check, capture_output=True, text=True)

    def preflight(self):
        out = self.run(str(LIFE / "prepare-demo-login-ini.sh"), "--validate").stdout
        if "prepare_validate_ok" not in out:
            raise RuntimeError("vault-backed login validation failed")
        for unit in ("kwizera-mt5-xvfb", "kwizera-mt5-hfm-agent", "kwizera-ai"):
            self.run("systemctl", "is-active", "--quiet", unit)

    def pids(self):
        return self.run("pgrep", "-u", "mt5", "-f", "HFM Metatrader 5/terminal64.exe", check=False).stdout.split()

    def pause(self):
        self.run("systemctl", "stop", WATCHDOG)

    def resume(self):
        self.run("systemctl", "start", WATCHDOG, check=False)

    def stop(self):
        self.run("systemctl", "stop", UNIT, check=False)
        self.run("sudo", "-u", "mt5", "env", f"WINEPREFIX={PREFIX}", str(LIFE / "stop-mt5-demo.sh"), check=False)
        for _ in range(20):
            if not self.pids():
                return
            time.sleep(1)
        raise RuntimeError("terminal did not stop")

    def start(self):
        self.run("systemctl", "reset-failed", UNIT, check=False)
        self.run("systemctl", "start", UNIT)

    def consumer_accepts(self):
        token = self.run("node", "/usr/local/lib/kwizera-release/read-smoke-token.mjs", "/opt/kwizera-ai/.env").stdout.strip()
        import urllib.request
        req = urllib.request.Request("http://127.0.0.1:5173/api/forex/providers/mt5-hfm/quotes/status",
                                     headers={"x-kwizera-admin-token": token})
        try:
            with urllib.request.urlopen(req, timeout=15) as resp:
                body = json.load(resp)
        except OSError:
            return False
        return body.get("feedFreshness") == "LIVE" or body.get("marketClosed") is True


class Transaction:
    def __init__(self, life, experts, common, backups, timeout=240, poll=2.0, log=print):
        self.life, self.experts, self.common, self.backups = life, Path(experts), Path(common), Path(backups)
        self.timeout, self.poll, self.log = timeout, poll, log
        self.mq5, self.ex5 = self.experts / f"{NAME}.mq5", self.experts / f"{NAME}.ex5"
        self.quotes, self.candles = self.common / "kwizera_readonly_snapshot.json", self.common / "kwizera_readonly_candles.json"

    def install(self, src, dst, like):
        staged = dst.with_name(dst.name + ".staged")
        shutil.copyfile(src, staged)
        os.chmod(staged, like["mode"])
        if os.geteuid() == 0:
            os.chown(staged, like["uid"], like["gid"])
        staged.replace(dst)

    def preserve(self):
        folder = self.backups / time.strftime("%Y%m%dT%H%M%SZ", time.gmtime())
        folder.mkdir(parents=True, mode=0o700)
        record = {}
        for path in (self.mq5, self.ex5):
            st = path.stat()
            shutil.copy2(path, folder / path.name)
            record[path.name] = dict(sha256=sha(path), mode=st.st_mode & 0o777, uid=st.st_uid, gid=st.st_gid,
                                     size=st.st_size, mtime=st.st_mtime)
            if sha(folder / path.name) != record[path.name]["sha256"]:
                raise RuntimeError("backup verification failed")
        previous = read_json(self.quotes) or {}
        record["expertVersion"] = previous.get("expertVersion")
        record["buildId"] = (previous.get("transport") or {}).get("buildId")
        (folder / "backup.json").write_text(json.dumps(record, indent=1))
        return folder, record

    def swap(self, mq5, ex5, record):
        self.life.stop()
        if self.life.pids():
            raise RuntimeError("terminal still running")
        for path in (self.quotes, self.candles):
            path.unlink(missing_ok=True)
        self.install(mq5, self.mq5, record[self.mq5.name])
        self.install(ex5, self.ex5, record[self.ex5.name])
        if sha(self.mq5) != sha(mq5) or sha(self.ex5) != sha(ex5):
            raise RuntimeError("installed artifact mismatch")
        self.life.start()

    def verify(self, version, build_id):
        """Require advancing quotes from one instance and, for contract builds, a complete generation."""
        end, first, reason = time.time() + self.timeout, None, "no publication"
        while time.time() < end:
            time.sleep(self.poll)
            if len(self.life.pids()) > 1:
                raise RuntimeError("more than one terminal")
            q = read_json(self.quotes)
            if not q:
                continue
            env = q.get("transport") or {}
            if q.get("expertVersion") != version or env.get("buildId") != build_id:
                raise RuntimeError(f"unexpected producer {q.get('expertVersion')} {env.get('buildId')}")
            if first is None:
                first = q
                continue
            if (first.get("transport") or {}).get("instanceId") != env.get("instanceId") or q["seq"] < first["seq"]:
                raise RuntimeError("competing or restarting producer")
            if q["seq"] < first["seq"] + 3:
                reason = "quotes not advancing"
                continue
            if build_id:
                c = (read_json(self.candles) or {}).get("transport") or {}
                if c.get("instanceId") != env.get("instanceId") or c.get("completeness") != "COMPLETE":
                    reason = f"no complete candle generation ({env.get('candleGenerationState')})"
                    continue
            if not self.life.consumer_accepts():
                reason = "consumer does not report a usable feed"
                continue
            return {"expertVersion": version, "buildId": build_id, "instanceId": env.get("instanceId"),
                    "compiledAt": env.get("compiledAt"), "seq": q["seq"]}
        raise RuntimeError(f"verification timed out: {reason}")

    def restore(self, folder):
        folder = Path(folder)
        record = json.loads((folder / "backup.json").read_text())
        for path in (self.mq5, self.ex5):
            if sha(folder / path.name) != record[path.name]["sha256"]:
                raise RuntimeError("backup is corrupt")
        self.swap(folder / self.mq5.name, folder / self.ex5.name, record)
        return self.verify(record["expertVersion"], record["buildId"])

    def activate(self, mq5, ex5, mq5_sha, ex5_sha, build_id):
        if sha(mq5) != mq5_sha or sha(ex5) != ex5_sha:
            raise RuntimeError("candidate artifact mismatch")
        text = Path(mq5).read_text(encoding="utf-8")
        version = re.search(r'#define KWIZERA_EXPERT_VERSION "([\d.]+)"', text)
        if not version or not re.search(rf'#define KWIZERA_BUILD_ID\s+"{re.escape(build_id)}"', text):
            raise RuntimeError("candidate source does not declare this build")
        if len(self.life.pids()) != 1:
            raise RuntimeError("expected exactly one running terminal")
        self.life.preflight()
        folder, record = self.preserve()
        result = {"backup": str(folder), "previous": record, "candidate": {"mq5": mq5_sha, "ex5": ex5_sha}}
        self.life.pause()
        try:
            try:
                self.swap(mq5, ex5, record)
                result.update(status="ACTIVATED", loaded=self.verify(version.group(1), build_id))
            except Exception as exc:
                self.log(f"activation failed: {exc}; restoring predecessor")
                result["error"] = str(exc)
                try:
                    result.update(status="ROLLED_BACK", loaded=self.restore(folder))
                except Exception as again:
                    result.update(status="ROLLBACK_FAILED", rollbackError=str(again))
        finally:
            self.life.resume()
        (folder / "result.json").write_text(json.dumps(result, indent=1))
        return result


def main():
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    a = sub.add_parser("activate")
    for flag in ("--ex5", "--ex5-sha256", "--mq5-sha256", "--build-id"):
        a.add_argument(flag, required=True)
    sub.add_parser("rollback").add_argument("--backup", required=True)
    args = ap.parse_args()
    if os.geteuid() != 0:
        raise SystemExit("must run as root")
    backups = Path("/var/lib/kwizera-mt5-expert")
    backups.mkdir(mode=0o700, exist_ok=True)
    lock = open(backups / "lock", "w")
    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    tx = Transaction(Systemd(), TERM / "MQL5/Experts", COMMON, backups)
    if args.cmd == "rollback":
        tx.life.pause()
        try:
            print(json.dumps({"status": "ROLLED_BACK", "loaded": tx.restore(args.backup)}))
        finally:
            tx.life.resume()
        return 0
    release = Path("/opt/kwizera-releases/current").resolve() / "services/mt5-hfm-agent"
    if 'TRANSPORT_CONTRACT = "hfm-snapshot-transport-v1"' not in (release / "mt5_control.py").read_text():
        raise SystemExit("deploy the compatible consumer release first")
    result = tx.activate(release / f"mql5/{NAME}.mq5", args.ex5, args.mq5_sha256, args.ex5_sha256, args.build_id)
    print(json.dumps(result, indent=1))
    return 0 if result["status"] == "ACTIVATED" else 1


if __name__ == "__main__":
    sys.exit(main())
