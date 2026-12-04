#!/usr/bin/env python3
"""
Step 10 final authenticated read-only OD/DTI verification.
Never prints secrets. Never submits orders.
"""
from __future__ import annotations

import json
import subprocess
from datetime import datetime, timezone
from pathlib import Path
import urllib.error
import urllib.request


def load_token() -> str:
    token = ""
    for line in Path("/opt/kwizera-ai/.env").read_text(errors="replace").splitlines():
        if line.startswith("KWIZERA_ADMIN_API_TOKEN="):
            token = line.split("=", 1)[1].strip()
            if len(token) >= 2 and token[0] == token[-1] and token[0] in "\"'":
                token = token[1:-1]
            break
    return token


def call(method: str, url: str, token: str, body=None, timeout: int = 180):
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(
        url,
        data=data,
        method=method,
        headers={"x-kwizera-admin-token": token, "content-type": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status, json.loads(resp.read().decode())
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", "replace")
        try:
            parsed = json.loads(raw)
        except Exception:
            parsed = {"raw": raw[:400]}
        return e.code, parsed
    except Exception as e:
        return 0, {"error": type(e).__name__, "message": str(e)[:240]}


def walk(obj, limit=12000):
    stack = [obj]
    seen = 0
    while stack and seen < limit:
        cur = stack.pop()
        seen += 1
        yield cur
        if isinstance(cur, dict):
            for v in cur.values():
                if isinstance(v, (dict, list)):
                    stack.append(v)
        elif isinstance(cur, list):
            for item in cur[:160]:
                if isinstance(item, (dict, list)):
                    stack.append(item)


def meas_map(evidence_rows, family):
    out = {}
    notes = []
    classes = []
    for row in evidence_rows:
        if not isinstance(row, dict):
            continue
        if row.get("family") != family:
            continue
        if row.get("notes"):
            notes.append(str(row.get("notes"))[:240])
        if row.get("evidenceClass") is not None:
            classes.append(row.get("evidenceClass"))
        for m in row.get("measurements") or []:
            if isinstance(m, dict) and m.get("id") is not None:
                out[str(m["id"])] = m.get("value")
    return {"measurements": out, "notes": notes[:4], "evidenceClasses": classes}


def extract_evidence(payload):
    rows = []
    for cur in walk(payload):
        if isinstance(cur, dict) and cur.get("family") and cur.get("evidenceId"):
            rows.append(cur)
        if isinstance(cur, dict) and isinstance(cur.get("evidence"), list):
            for item in cur["evidence"]:
                if isinstance(item, dict) and item.get("family"):
                    rows.append(item)
    return rows


def safety_scan(payload):
    flags = {
        "placesOrders_true": False,
        "acceptsForExecution_true": False,
        "orderSubmit_keys": [],
    }
    for cur in walk(payload):
        if not isinstance(cur, dict):
            continue
        if cur.get("placesOrders") is True:
            flags["placesOrders_true"] = True
        if cur.get("acceptsForExecution") is True:
            flags["acceptsForExecution_true"] = True
        for k in cur.keys():
            kl = str(k).lower()
            if "ordersubmit" in kl or kl in ("placeorder", "submitorder", "brokerorder"):
                flags["orderSubmit_keys"].append(k)
    return flags


def main() -> int:
    token = load_token()
    report = {
        "ts": datetime.now(timezone.utc).isoformat(),
        "authPresent": bool(token),
    }
    if not token:
        print(json.dumps(report, indent=2))
        return 2

    pid = subprocess.check_output(
        ["systemctl", "show", "kwizera-ai.service", "-p", "MainPID", "--value"],
        text=True,
    ).strip()
    with open(f"/proc/{pid}/cmdline", "rb") as f:
        cmdline = f.read().replace(b"\0", b" ").decode("utf-8", "replace").strip()
    with open(f"/proc/{pid}/environ", "rb") as f:
        env = {
            k.decode("utf-8", "replace"): v.decode("utf-8", "replace")
            for item in f.read().split(b"\0")
            if b"=" in item
            for k, v in [item.split(b"=", 1)]
        }
    head = subprocess.check_output(["git", "-C", "/opt/kwizera-ai", "rev-parse", "HEAD"], text=True).strip()
    report["runtime"] = {
        "pid": pid,
        "cmdline": cmdline,
        "head": head,
        "E4": env.get("KWIZERA_E4_POLICY_ENFORCEMENT"),
    }

    od_status, od = call(
        "POST",
        "http://127.0.0.1:5173/api/forex/providers/mt5-hfm/mif/opportunity-detection",
        token,
        {"symbol": "XAUUSD", "timeframes": ["H1"], "candleLimit": 250},
    )
    dti_status, dti = call(
        "POST",
        "http://127.0.0.1:5173/api/forex/providers/mt5-hfm/mif/deep-technical-intelligence",
        token,
        {"symbol": "XAUUSD", "timeframes": ["H1"], "candleLimit": 250},
    )
    report["http"] = {"od": od_status, "dti": dti_status}

    evidence = extract_evidence(od)
    ms = meas_map(evidence, "MARKET_STRUCTURE")
    sr = meas_map(evidence, "SUPPORT_RESISTANCE")
    lr = meas_map(evidence, "LIQUIDITY_REFERENCE")
    report["od"] = {
        "evidenceCount": len(evidence),
        "MARKET_STRUCTURE": {
            "evidenceClasses": ms["evidenceClasses"],
            "canonicalGraphIdentity": ms["measurements"].get("canonicalGraphIdentity"),
            "canonicalGraphInputIdentity": ms["measurements"].get("canonicalGraphInputIdentity"),
            "primaryConfirmedAtIndex": ms["measurements"].get("primaryConfirmedAtIndex"),
            "primaryClassification": ms["measurements"].get("primaryClassification"),
            "primaryPriorSwingId": ms["measurements"].get("primaryPriorSwingId"),
            "primaryPriorPrice": ms["measurements"].get("primaryPriorPrice"),
            "observedAt": ms["measurements"].get("observedAt"),
            "eventTimeKeys": sorted(k for k in ms["measurements"] if k.startswith("eventTime_")),
            "confirmationTimeKeys": sorted(
                k for k in ms["measurements"] if k.startswith("confirmationTime_")
            ),
            "calculationStatus": ms["measurements"].get("calculationStatus"),
            "evidenceClassMeas": ms["measurements"].get("evidenceClass"),
            "notes": ms["notes"],
        },
        "SUPPORT_RESISTANCE": {
            "derivationMode": sr["measurements"].get("derivationMode"),
            "canonicalGraphIdentity": sr["measurements"].get("canonicalGraphIdentity"),
            "sourceMarketStructureAssessmentId": sr["measurements"].get(
                "sourceMarketStructureAssessmentId"
            ),
            "graphMatchesMarketStructure": sr["measurements"].get("graphMatchesMarketStructure"),
            "assessmentMatchesMarketStructure": sr["measurements"].get(
                "assessmentMatchesMarketStructure"
            ),
            "notes": sr["notes"],
        },
        "LIQUIDITY_REFERENCE": {
            "derivationMode": lr["measurements"].get("derivationMode"),
            "canonicalGraphIdentity": lr["measurements"].get("canonicalGraphIdentity"),
            "sourceMarketStructureAssessmentId": lr["measurements"].get(
                "sourceMarketStructureAssessmentId"
            ),
            "graphMatchesMarketStructure": lr["measurements"].get("graphMatchesMarketStructure"),
            "assessmentMatchesMarketStructure": lr["measurements"].get(
                "assessmentMatchesMarketStructure"
            ),
            "notes": lr["notes"],
        },
        "graphReuseProof": {
            "ms_sr_match": (
                ms["measurements"].get("canonicalGraphIdentity") is not None
                and ms["measurements"].get("canonicalGraphIdentity")
                == sr["measurements"].get("canonicalGraphIdentity")
            ),
            "ms_lr_match": (
                ms["measurements"].get("canonicalGraphIdentity") is not None
                and ms["measurements"].get("canonicalGraphIdentity")
                == lr["measurements"].get("canonicalGraphIdentity")
            ),
            "sr_lr_match": (
                sr["measurements"].get("canonicalGraphIdentity") is not None
                and sr["measurements"].get("canonicalGraphIdentity")
                == lr["measurements"].get("canonicalGraphIdentity")
            ),
            "sr_graphMatches": sr["measurements"].get("graphMatchesMarketStructure") is True,
            "lr_graphMatches": lr["measurements"].get("graphMatchesMarketStructure") is True,
            "sr_mode": sr["measurements"].get("derivationMode"),
            "lr_mode": lr["measurements"].get("derivationMode"),
        },
        "safety": safety_scan(od),
    }

    # DTI lineage: capture assessment ids / derivation where present
    dti_ms_ids = []
    dti_sr_modes = []
    dti_lr_modes = []
    dti_graph_ids = []
    for cur in walk(dti):
        if not isinstance(cur, dict):
            continue
        if cur.get("contractId") == "kwizera.mif.market-structure.v1":
            dti_ms_ids.append(cur.get("assessmentId"))
            g = cur.get("canonicalSwingGraph")
            if isinstance(g, dict):
                dti_graph_ids.append(g.get("graphIdentity"))
        if "derivationMode" in cur and "boundaries" in cur:
            dti_sr_modes.append(cur.get("derivationMode"))
            ref = cur.get("canonicalGraphRef")
            if isinstance(ref, dict):
                dti_graph_ids.append(ref.get("graphIdentity"))
        if "derivationMode" in cur and "references" in cur:
            dti_lr_modes.append(cur.get("derivationMode"))
            ref = cur.get("canonicalGraphRef")
            if isinstance(ref, dict):
                dti_graph_ids.append(ref.get("graphIdentity"))
    report["dti"] = {
        "msAssessmentIds": sorted({x for x in dti_ms_ids if x})[:8],
        "srDerivationModes": sorted({x for x in dti_sr_modes if x}),
        "lrDerivationModes": sorted({x for x in dti_lr_modes if x}),
        "graphIdentities": sorted({x for x in dti_graph_ids if x})[:8],
        "safety": safety_scan(dti),
    }

    out_path = Path("/tmp/ms010-live-final-verify.json")
    out_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))
    print(f"WROTE={out_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
