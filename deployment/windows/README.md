# Windows service installation candidate

`Check_System.cmd` reads the two Windows service states. `service-plan.ps1` prints the build and runtime plan. `Install_System.cmd`, `Update_System.cmd` and `Uninstall_Services.cmd` require an elevated operator, `-Apply`, and a separately approved `-AuthorizationFile`. Use PowerShell 7.

The installer targets the WinSW v3 XML contract and requires a reviewed local wrapper binary. It verifies the wrapper SHA-256 and refuses collisions with unrelated services. Prepare a restricted service directory and grant the approved LocalService account read access to the immutable release and private runtime state, and write access only to runtime storage and log directories. The release contains Node build output, its dependencies and the deployment scripts. Keep credentials out of the manifests and arguments.

## Authorization file

Provide the reviewed values for the exact host and operation. Store the file with restricted ACLs outside the release and web roots.

| Key | Required value |
| --- | --- |
| `scope` | `Sec310-reviewed-service-application` |
| `machine`, `action`, `reference`, `expiresAt` | Host name, exact operation, approval reference and ISO 8601 expiry |
| `wrapper`, `wrapperSha256`, `serviceDirectory` | Absolute wrapper path, reviewed SHA-256 and existing approved configuration/log directory |
| `releaseDirectory`, `nodeExecutable`, `envFile` | Absolute paths for the immutable release, approved Node executable and enrolled private website configuration |
| `postgresService`, `healthUrl` | Existing PostgreSQL service name and loopback Web URL ending in `/health/live` |

Uninstall requires the common authorization and wrapper fields. It removes managed registrations and generated service XML after the service stops. Database, private state and logs are retained.

## Runtime and update

- `IReporterWeb` starts the built React site and API on one origin. It validates the pinned Website database identity before listening. Its current managed User Import Worker remains distinct.
- `IReporterFactorySync` is an independent process. The approved real configuration keeps `FACTORY_SYNC_ENABLED=false` and `FACTORY_SYNC_INTERVAL_MS=15000`. The process waits in disabled mode without opening a source connection. A separate synthetic-only entry mode uses disposable PostgreSQL instances for runtime QA.
- Both manifests use delayed automatic startup, an existing PostgreSQL dependency, automatic restart on failure, and a 45-second graceful stop timeout. The installer preflights the built site and checks PostgreSQL in a READ ONLY transaction. It checks the Web listen port and polls loopback readiness before starting the Sync service.
- Stage an update in a separate release directory. Update stops the old processes, switches both manifests and starts the new release. On failure it restores the old manifests and their prior running/stopped states. Retain the prior release through review. A changed PostgreSQL service dependency requires a separately reviewed reinstall.
- The scripts resolve files relative to their release or from reviewed absolute paths. For relocation, supply the new immutable release path and re-enroll private state and target identity for the destination host.

Isolated process lifecycle and authorization refusal are exercised without SCM registration. Actual wrapper/version interoperability, service-account ACLs, host startup, restart and rollback require the approved host and wrapper. [WinSW XML reference](https://github.com/winsw/winsw/blob/v3/docs/xml-config-file.md)

## Current-host preflight

Run `host-readiness.ps1` in PowerShell 7 for OS, Node, services, ports and resources. Supply `-Wrapper` and `-ExpectedWrapperSha256` once the WinSW binary is reviewed. The command reads its version and SHA without launching it. Supply approved absolute private paths with `-PrivateFiles` to check inheritance and broad access. Confirm the service account can read the release and private runtime state before registration.

The CMD entry points resolve an operator-supplied `CNC_POWERSHELL7_EXE`, the standard PowerShell 7 installation, then the process PATH. Use the full reviewed `pwsh.exe` path in a local command session when PowerShell is available only in the Codex host PATH. The commands return exit code 2 if they cannot find PowerShell 7. [WinSW v3 command reference](https://github.com/winsw/winsw/blob/v3/docs/cli-commands.md)
