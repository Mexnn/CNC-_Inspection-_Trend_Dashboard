# Windows service installation candidate

`Check_System.cmd` reads the two Windows service states. `service-plan.ps1` prints the build and runtime plan. `Install_System.cmd`, `Update_System.cmd` and `Uninstall_Services.cmd` require an elevated operator, `-Apply`, and a separately approved `-AuthorizationFile`. Use PowerShell 7.

The installer targets the WinSW v3 XML contract and requires a reviewed local wrapper binary. It verifies the wrapper SHA-256 and refuses collisions with unrelated services. Prepare a restricted service directory and distinct private configuration for the Web and Sync identities. The release contains Node build output, its dependencies and the deployment scripts. Keep credentials out of the manifests and arguments.

## Authorization file

Provide the reviewed values for the exact host and operation. Store the file with restricted ACLs outside the release and web roots.

| Key | Required value |
| --- | --- |
| `scope` | `Sec310-reviewed-service-application` |
| `machine`, `action`, `reference`, `expiresAt` | Host name, exact operation, approval reference and ISO 8601 expiry |
| `wrapper`, `wrapperSha256`, `serviceDirectory` | Absolute wrapper path, reviewed SHA-256 and existing approved configuration/log directory |
| `releaseDirectory`, `nodeExecutable`, `envFile`, `syncEnvFile` | Absolute paths for the immutable release, approved Node executable, private Web configuration and separate private Sync configuration |
| `postgresService`, `healthUrl` | Existing PostgreSQL service name and loopback Web URL ending in `/health/live` |

Uninstall requires the common authorization and wrapper fields. It removes managed registrations and generated service XML after the service stops. Database, private state and logs are retained.

## Runtime and update

- `IReporterWeb` starts the built React site and API on one origin. It validates the pinned Website database identity before listening. Its current managed User Import Worker remains distinct.
- `IReporterFactorySync` is an independent process. The approved real configuration keeps `FACTORY_SYNC_ENABLED=false` and `FACTORY_SYNC_INTERVAL_MS=15000`. The process waits in disabled mode without opening a source connection. A separate synthetic-only entry mode uses disposable PostgreSQL instances for runtime QA.
- Both manifests use delayed automatic startup, an existing PostgreSQL dependency, automatic restart on failure, and a 45-second graceful stop timeout. The installer preflights the built site and checks PostgreSQL in a READ ONLY transaction. It checks the Web listen port and polls loopback readiness before starting the Sync service. The Sync registration uses the virtual account `NT SERVICE\IReporterFactorySync`, assigned through SCM before startup. Web and its managed User Import Worker use LocalService.
- Stage an update in a separate release directory. Update stops the old processes, switches both manifests and starts the new release. On failure it restores the old manifests and their prior running/stopped states. Retain the prior release through review. A changed PostgreSQL service dependency requires a separately reviewed reinstall.
- The scripts resolve files relative to their release or from reviewed absolute paths. For relocation, supply the new immutable release path and re-enroll private state and target identity for the destination host.

Isolated process lifecycle and authorization refusal are exercised without SCM registration. Actual wrapper/version interoperability, service-account ACLs, host startup, restart and rollback require the approved host and wrapper. [WinSW XML reference](https://github.com/winsw/winsw/blob/v3/docs/xml-config-file.md)

## Current-host preflight

Run `host-readiness.ps1` in PowerShell 7 for OS, Node, services, ports and resources. Supply `-Wrapper` and `-ExpectedWrapperSha256` once the WinSW binary is reviewed. The command reads its version and SHA without launching it. Supply approved absolute private paths with `-PrivateFiles` to check inheritance and broad access. Confirm the service account can read the release and private runtime state before registration.

The CMD entry points resolve an operator-supplied `CNC_POWERSHELL7_EXE`, the standard PowerShell 7 installation, then the process PATH. Use the full reviewed `pwsh.exe` path in a local command session when PowerShell is available only in the Codex host PATH. The commands return exit code 2 if they cannot find PowerShell 7. [WinSW v3 command reference](https://github.com/winsw/winsw/blob/v3/docs/cli-commands.md)

## Sec320 runtime integration and operator preflight

The existing Web and independent Worker manifests are retained. The install/update preflight deliberately requires disabled Factory Sync; do not use service installation to activate reading. The current real configuration remains `false/15000`. In an approved later activation, the compiled `factory-sync-worker.js --service` reads the existing protected native Registry64 FactoryAudit enrollment, not a caller-selected approval file. The new `RecurringRuntime` value is an extension of that same administrator-controlled enrollment. It binds the approved recurring policy and source pin, separate append-only recurring journal in the exact audit journal directory, activation/historical/migration evidence references, destination OID/owner/marker/role/TLS, source ID, and reviewed Mapping/Coverage release digests. It needs an administrator-reviewed writer password file path and file identity; the secret is not in Registry JSON, command arguments, WinSW XML, or Git. Verify journal/secret/ancestor ACLs and the exact execution identity before provisioning. Do not populate these values from fixture receipts.

The runtime shares `.factory-reader.lock` with Phase01 Audit and never consumes its finite budget. The recurring journal charges approved maximum statements/rows before each connection, enforces spacing and any rolling window, and retains a stale lock on ambiguous process death/connection closure. The existing reviewed stale-lock recovery procedure applies. Do not silently delete locks or reset counters. One host/enrollment only; separate cross-host coordination remains mandatory.

The current executable real-mode candidate scans historical Forms in CENTER → ARM → BOOM order through the accepted Reader/Processor/Writer and durable checkpoint. Historical scan completion is not verified snapshot completeness or catch-up. No real incremental/deletion feed has been certified; the worker parks at awaiting-evidence without opening another source round. Production dashboard cutover remains separately reviewed; fixture browser flags require the existing isolated identity gate. Do not activate full live Sync until the missing source evidence and all approval/readiness gates are complete.

### PowerShell 7 / WinSW

If the host shell does not find PowerShell 7, set `CNC_POWERSHELL7_EXE` to the administrator-reviewed absolute `pwsh.exe` path for the operator session and run `Check_System.cmd`. From that PowerShell, run `host-readiness.ps1 -Wrapper <reviewed WinSW path> -ExpectedWrapperSha256 <reviewed SHA256> -PrivateFiles <approved private paths>`. The administrator verifies WinSW interoperability, exact SCM identity, ACLs, boot, restart and rollback under the reviewed host authorization.


## Sec321 completion corrections

Web's Prisma pool is bounded to 3 sessions; the serial User Import Worker uses 1, with separate advisory-lock connections and the independent Factory writer pool. This fixed P2037 in the 12-connection isolated PostgreSQL test without raising its cap. Actual deployment capacity must be measured with DBA-approved connection headroom, including PostgreSQL reserved slots and other clients.

Normal built-Web startup can consume the reviewed station release from the **existing** protected native Registry64 FactoryAudit key, REG_SZ `DashboardRelease`. This is the deployment input for the previously accepted `factory-dashboard-cutover` contract, not a separate approval system. The value binds scope, sourceId, sourceDigest (factory_v2.source_system.source_key), reference, ordered stations, and exact destination {db, username, owner, marker, host, port, oid}. The Web checks the actual destination identity and source digest through the read-only view. A missing release keeps the existing route; a malformed present release refuses startup. Do not use fixture flags or fixture values for a real release. The candidate runtime_health view now exposes source_key to support exact scoping; the revised 20-table/7-view migration body SHA must be reviewed before actual application.

Application runtime parsing can now accept true/15000 after configuration, but parsing alone is not activation authority. Setup/audit remain strict false. The independent --service Worker must still pass the existing protected RecurringRuntime enrollment, exact source/destination and evidence gates. Actual incremental evidence is still absent; do not set true or install/activate the real worker on the basis of these fixture tests. On a protected station release, the Web can serve the approved cohort independently of the worker's current availability.

One-time authorized administrator action (run from Code root; variables contain reviewed absolute paths, not literal placeholders):
```powershell
$env:CNC_POWERSHELL7_EXE = $reviewedPwshPath
& .\deployment\windows\Check_System.cmd
& $env:CNC_POWERSHELL7_EXE -NoProfile -File .\deployment\windows\host-readiness.ps1 -Wrapper $reviewedWinSW -ExpectedWrapperSha256 $reviewedWinSWSha -PrivateFiles $approvedPrivatePaths
& .\deployment\windows\Install_System.cmd -Apply -AuthorizationFile $reviewedInstallAuthorization
```
Only execute the final command after the existing Sec310 host/application approval and administrator prerequisites pass. Use the corresponding reviewed authorization for Update_System.cmd and Uninstall_Services.cmd.

## Sec322 credential separation

Provision `logs-web` and `logs-sync` in the approved service directory. Give each identity write access to its own log and runtime locations. Keep the manifests and immutable release administrator-controlled. The Web configuration retains its enrolled Website and authentication settings. Keep Factory credentials in the Sync configuration. Its `DATABASE_URL` carries only the matching Website endpoint, database and login for identity checks, with an empty password. The Writer credential stays in the existing Registry64-enrolled private file for the Sync identity. Preflight requires `false/15000` in both configurations and rejects shared credentials. Before activation, verify that the installed Web identity cannot read the Sync configuration or Writer secret. An existing shared-account Sync service requires an approved reinstall to change its SCM identity. [Windows virtual service accounts](https://learn.microsoft.com/windows/security/identity-protection/access-control/service-accounts) · [SCM account configuration](https://learn.microsoft.com/en-us/windows/win32/api/winsvc/nf-winsvc-changeserviceconfigw)

For an approved pre-activation historical backfill, use the protected Sync configuration and existing `RecurringRuntime` enrollment with the compiled `factory-sync-worker.js --backfill` entry. This invocation requires `false/15000` and no caller-supplied enrollment path. It reuses source admission, the station order and the Writer fence, then exits at the historical scan boundary. Verify completeness and reconcile the observed snapshot separately before advancing to service installation or activation.
