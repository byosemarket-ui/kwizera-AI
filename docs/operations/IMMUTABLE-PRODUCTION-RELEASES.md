# Production release operations

The production workflow validates the selected full SHA, builds in CI, and sends the SHA and Actions attempt identifiers to a pinned SSH endpoint. The VPS transaction fetches the current main ref into a separate bare repository, archives the exact commit, builds under a dedicated account and verifies a candidate-specific manifest. The service starts from an atomically selected release directory and publishes separate Gateway and Core startup identities.

| Path | Purpose |
| --- | --- |
| /opt/kwizera-ai | Existing operator checkout, legacy recovery distribution and protected .env |
| /opt/kwizera-releases/source.git | Root-owned bare source mirror with authorized read-only upstream access |
| /opt/kwizera-releases/staging | Candidate source and build output |
| /opt/kwizera-releases/releases | Root-owned, read-only managed releases keyed by full SHA |
| /opt/kwizera-releases/current | Atomic active selection |
| /var/lib/kwizera-ai-studio | Existing application state |
| /var/lib/kwizera-release | Activation lock, attempts, legacy recovery digest list and last independently verified record |
| /usr/local/lib/kwizera-release | Root-owned verified transaction, launcher, manifest, status and smoke code |
| /usr/local/sbin/kwizera-release-deploy | Narrow privileged request entrypoint |

## First cutover

1. Recheck GitHub main, service PID, actual unit, its drop-ins, Gateway/Core entrypoints, HFM connectivity and safety. Record the actual data/config roots. Confirm that the existing unit reads the protected external environment and the release launcher will preserve the effective settings.
2. Preserve the legacy checkout and dependency tree in place as recovery material. Create an independently verified SHA-256 list covering the existing server distribution, Studio files and the required dependency files, plus an audited copy of the old unit and the external configuration reference. Store the checksum file at /var/lib/kwizera-release/legacy-artifacts.sha256 with paths relative to /opt/kwizera-ai. Run checksum verification without modifying the legacy tree. Record legacy provenance as unknown.
3. Prepare root-owned release and metadata directories and a root-owned trusted launcher/transaction installation from the reviewed commit. Use separate locked service identities for build and deployment. The build identity needs no production configuration or trading-data access. Verify permissions on every directory, script, and credential before enabling transport.
4. Configure the restricted SSH identity with a forced command pointing at the installed receive script and no forwarding, PTY or interactive shell. Install and validate the supplied sudoers file. Configure VPS_HOST, VPS_PORT, VPS_USER=kwizera-deploy, VPS_SSH_KEY and VPS_KNOWN_HOSTS in GitHub. Pin the owner-verified key for the exact host/port. Preserve workstation access and avoid unverified fallback paths.
5. Independently verify that the workflow credential reaches only the forced receiver and that a wrong host pin fails. Verify the isolated candidate build and rollback fixtures. Only then push the workflow to main. No initial request may invoke the historical updater.
6. The first successful candidate installs the approved systemd drop-in just before activation. On failure the launcher can select the retained legacy distribution and restart it. The legacy digest list, unit and exact configuration paths remain available for recovery. Retention skips the first cutover.

## Operation and recovery

The transaction takes a single stable lock. Do not unlink its file. Only the current main SHA is eligible for automatic deployment. A repeated verified target performs read-only checks and records a no-op. Host-side activation runs in a systemd transient service, so losing SSH transport does not terminate the transaction. Check the journal for that attempt and the atomic attempt records before repeating any request.

The build installs the lockfile with Node 22.22.1 and npm 9.2.0. It builds with one process budget on the existing VPS. Verify adequate temporary disk and memory. Candidate validation hashes the lockfile, all compiled files and Studio output. The boot identity includes the full SHA, digest of the manifest bytes and process PID. Gateway requires Core to present the same SHA and digest and its expected child PID. The smoke checks HFM quote connectivity, OD/DTI status, worker settings, execution locks and independent service state. Market freshness alone does not determine deployment success.

For an activation failure the transaction switches to the captured predecessor and performs the necessary recovery restart. Read the failed and recovery records separately. Do not recompile a predecessor to prove recovery. A recovery failure requires operator intervention under the same lock. Older releases require an explicitly authorized recovery. The ordinary deployment path cannot activate an arbitrary older SHA. Keep the current and rollback releases and at most two additional managed releases after first cutover. Keep failed staging directories for diagnosis and review them before removal. Never prune persistent state or legacy recovery files.

The historical updater, bootstrap, online provider checks and restart tools remain in source for operator reference. They predate the new production gate. Audit and retire any live permissions or workflow routes that still invoke them before certifying migration. Do not use them as fallbacks for missing host trust or an unverified predecessor.

## Fixture fault matrix

Isolated regression coverage for release transactions must never target `kwizera-ai.service`, `/opt/kwizera-releases`, `/var/lib/kwizera-release`, or live storage. Set `KWIZERA_RELEASE_FIXTURE=1` with a root-owned/fixture `.fixture-mode` marker and non-production path overrides. Run:

```bash
node --test \
  tests/deploy/immutable-release.test.mjs \
  tests/deploy/ci-release-authorization.test.mjs \
  tests/deploy/release-smoke-safety.test.mjs \
  tests/deploy/release-transaction-fault.test.mjs
```

The fault suite exercises dependency/build/static failures, authorization replay, superseded tips, lock contention, activation/HFM mismatches, no-op verification and legacy-pointer rollback without rebuilding. Production defaults remain unchanged when fixture mode is unset.

## CI authorization and legacy gates

The deploy receiver verifies the signature of the short-lived Actions OIDC proof. It binds repository, workflow, main push, SHA, run and attempt, then independently checks the validation and deploy jobs in GitHub. The host stores only a root-owned one-use receipt. Repository and CI bearer tokens are never saved.

The historical standalone SSH restart workflow is retired. Managed-mode legacy guard checks require the protected managed-production marker. Audit permissions and remote entrypoints from the retained legacy checkout before cutover, because old copies do not gain the source guards automatically.

## Local-first authorized implementation workflow

Authorized Master Plan code changes follow this sequence. This standard governs how implementation is performed; it does not authorize new phases by itself.

1. Identify the owner-visible local project and confirm it matches the coding-agent workspace (same Git worktree/clone, branch, and HEAD). Linked worktrees are allowed when operator-dirty files block checkout on the original clone; the worktree path must be explicit and opened in the coding application.
2. Edit source only in that local workspace. Do not implement exclusively on GitHub or inside the active VPS release tree.
3. Before each scoped commit, verify `git status` / `git diff` shows the intended modified, added, and deleted files. A clean Changes panel after commit is normal; it does not mean the Desktop clone is synchronized.
4. Create a scoped local candidate commit. Distinguish uncommitted working-tree changes from committed-but-unpushed revisions (`ahead` of upstream).
5. Transfer the exact candidate SHA to an isolated VPS verification workspace. Run heavy regression and production builds on the VPS — not on the owner Windows machine.
6. Push the implementation branch only after local diff review. Verify the remote branch SHA with `git ls-remote`.
7. Obtain fresh authenticated pre-promotion safety evidence. Integrate to `main` only through the approved procedure. Mandatory GitHub Actions CI and immutable deployment remain required.
8. Confirm ACTIVE_VERIFIED receipt, active release pointer, and Gateway/Core boot SHA/digest match the certified revision.
9. Reconcile the owner-visible workspace to the certified main SHA. Do not `git reset --hard` / `git clean` over unrelated operator files. If the original Desktop clone remains dirty or behind, report preserved divergence explicitly.

Common Changes-visibility cause: the agent commits inside a linked Codex worktree while the owner inspects an older Desktop clone on `main`. Both share one Git object store via worktrees, but each has its own working tree and checked-out commit.

### Permanent prohibition of graphical GitHub Connector (agent workflow)

For this project's coding-agent workflow, the graphical **Connect GitHub** / IDE SCM connector path (`ConnectScm`, `connectScmRequestQuery`, interactive OAuth/device-code connector waits) is **prohibited**.

- Do not invoke, request, retry, or wait for the graphical GitHub connector.
- Primary remote route: official absolute-path GitHub CLI (`C:/Users/Mrk/bin/gh.exe` on the owner Windows host) with existing noninteractive authentication, or authorized Git Terminal commands (`git push` / `git ls-remote`) using existing credentials.
- If local `gh` authentication is unavailable, use an already authorized VPS CLI/`gh api` path or report remote promotion BLOCKED — never fall back to the graphical connector.
- Heavy tests, builds, and resource-intensive verification run through isolated VPS workspaces (`ssh kwizera-vps`) or approved GitHub Actions CI — not via the connector and not as concurrent heavy Windows workloads.
- This restriction applies to every Master Plan step unless the owner explicitly changes it. It does not authorize bypassing repository protection, required approvals, CI, immutable deployment, or trading safeguards.
