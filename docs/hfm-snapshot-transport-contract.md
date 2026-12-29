# HFM snapshot transport contract `hfm-snapshot-transport-v1`

Producer: `services/mt5-hfm-agent/mql5/KwizeraReadonlySnapshot.mq5` 1.50 (build `kwz-f039-r2`).
Consumer: `services/mt5-hfm-agent/mt5_control.py`.

## Scheduling

One MQL program has one event queue. The producer uses a single 500 ms timer:

1. Publish quotes when the 3 s interval is due.
2. Serve at most one on-demand request, or run one candle slice of at most 54 series or 200 ms.
3. On quote cycles, run one catalog batch bounded to about 500 ms.

A candle generation starts every 6 s. The period is capped at 6 s whatever the inputs, because a generation is aged from its start and served until its successor is published; the cap keeps that age inside the unchanged 15 s LIVE limit in normal operation. Each generation visits all 108 series (9 symbols x 12 timeframes, 64 bars) in fixed order. Unsynchronized series are deferred for up to 6 s and then tried once. A series that answers promptly without the flag is not deferred again; a slow failure is skipped for 60 s. A generation is abandoned on disconnection, server change, or after 60 s. A single `CopyRates` call cannot be interrupted, so the budget is checked between calls.

## Publications

| File | Schema | Producer bound | Consumer bound |
| --- | --- | --- | --- |
| `kwizera_readonly_snapshot.json` | 2, quotes only | 65,536 B | 65,536 B (512,000 B legacy) |
| `kwizera_readonly_candles.json` | 1 | 1,500,000 B, 80 bars per series | 1,500,000 B |
| on-demand responses, chart tick, watch status | unchanged | 262,144 B | 1,500,000 B |
| catalog meta / NDJSON | unchanged | - | 65,536 B / 16,000,000 B |

Each file is written to the fixed name `<file>.tmp`, checked for length, and moved over the target with `FileMove(..., FILE_REWRITE)`. A failed publication leaves the previous file in place. An exclusive handle on `kwizera_producer.lock` admits one producer.

## Envelope

The top-level legacy fields are unchanged. `transport` adds:

| Field | Meaning |
| --- | --- |
| `contract`, `kind` | Contract id; `quotes` or `candles` |
| `producer`, `producerVersion`, `buildId`, `compiledAt`, `terminalBuild`, `provider` | Source identity |
| `instanceId`, `instanceStartedAt` | One producer run |
| `generationId`, `seq`, `generation` | Publication identity and ordering |
| `brokerServer` | Must be an allowlisted demo server |
| `observedAt` | GMT when collection began; equals `gmtTime` |
| `heartbeatAt` | GMT of the producer cycle (quotes) |
| `publishedAt` | GMT when assembly finished, just before the write |
| `brokerTime`, `tickTime`, `tickTimeMs` | Broker-domain times, passed through unchanged |
| `brokerUnchangedSince`, `brokerAdvanceObserved` | Whether `TimeCurrent` has moved |
| `recordCount`, `completeness`, `generationComplete`, `error`, `provenance` | Content state |
| `series[]` | Per symbol and timeframe: counts, state, `brokerTime`, `observedAt`, bar range |

The file ends with `,"integrity":{"algorithm":"sha256","payloadBytes":N,"sha256":"..."}}`, covering every byte before that member.

## Consumer rules

- Age is measured from the earlier of `observedAt` and the file mtime. The 15 s LIVE and 180 s STALE limits are unchanged.
- Within an instance, sequence numbers must increase. An identical repeat keeps its original age. A new instance is accepted only if it is not older.
- After a rejected publication the last verified one is served with its original age and the rejection is reported. Identity, schema and server failures are not masked.
- `terminalConnected=false` turns feed `LIVE` into `STALE`. `brokerProgress` (`ADVANCING`, `UNCONFIRMED`, `DELAYED`, `STALLED`, `MARKET_CLOSED`, `TERMINAL_DISCONNECTED`) is reported separately; per-symbol tick freshness remains in Core.
- Each candle series is served and recorded with the clocks sampled before its own `CopyRates`. The document-level pair is the earliest of the generation.
- The cache holds exactly one generation. Series missing from a `PARTIAL` generation fall through to on-demand retrieval.

## Compatibility and rollout

Files without an envelope from producers before 1.50 use the legacy path. Legacy consumers ignore the envelope. Deploy the consumer first, then install the producer with `services/mt5-hfm-lifecycle/bin/activate-readonly-expert.py`, which restores the predecessor if verification fails.

CI runs `tests/test_f039_transport.py` and `tests/test_f039_activation.py`. Compiled execution is verified separately on the VPS with `mql5/gate/run_gate.py`.
