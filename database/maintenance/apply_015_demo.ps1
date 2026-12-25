<#
  Apply migration 015 (change records for the budget and for accounts) to the CivicConnect demo
  database, one reviewed step at a time, as the postgres user (the owner of the tables).

  015 adds two new tables, budget_item_changes and user_status_changes. No existing table or row
  is changed. The same step then gives the backend role the few privileges the new features need:
      SELECT, INSERT   on budget_item_changes   (record a change, show who last changed an item)
      INSERT           on user_status_changes   (record a deactivation or reactivation)
      INSERT, UPDATE   on budget_items          (add and edit budget items)
      INSERT           on feedback              (citizens send feedback)
  Nothing gets DELETE. Migration and grants run in one transaction: all of it or none.

  Apply it BEFORE starting the new backend.

  NOTHING here runs by itself. Each -Step is a separate command; read the output of one
  before running the next. The script asks for the postgres password (hidden, kept only in
  this PowerShell process, removed when the step ends). It never writes a password anywhere.

  Order:
    1. Backup        pg_dump (custom format) to a folder OUTSIDE the repository
    2. VerifyBackup  pg_restore -l reads the dump's table of contents; marks the backup verified
    3. Apply         runs migration 015 and the grants. Refuses to run unless there is a backup
                     that this script made for 015, of this database, less than 60 minutes ago,
                     verified, and unchanged since it was verified.
    4. Check         read-only: lists anything the backend still needs and the database lacks
    5. Rollback      (only if needed) undoes 015. Preview only unless -Commit.

  Example (PowerShell, from the repository root):
    .\database\maintenance\apply_015_demo.ps1 -Step Backup
    .\database\maintenance\apply_015_demo.ps1 -Step VerifyBackup
    .\database\maintenance\apply_015_demo.ps1 -Step Apply
    .\database\maintenance\apply_015_demo.ps1 -Step Check

  Defaults: host localhost, port 5432, database civicconnect_demo, admin user postgres,
  backend role civicconnect_demo_app. Override with -Port, -Database and so on.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('Backup', 'VerifyBackup', 'Apply', 'Check', 'Rollback')]
    [string]$Step,

    [string]$HostName = 'localhost',
    [int]$Port = 5432,
    [string]$Database = 'civicconnect_demo',
    [string]$AdminUser = 'postgres',
    [string]$AppRole = 'civicconnect_demo_app',
    [string]$PgBin = 'C:\Program Files\PostgreSQL\17\bin',
    [string]$BackupDir = (Join-Path $env:USERPROFILE 'Documents\civicconnect_db_backups'),
    [string]$BackupFile,
    [switch]$Commit,
    # Only for a local trust-authentication test database, where there is no password to type.
    [switch]$NoPasswordPrompt
)

$ErrorActionPreference = 'Stop'
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$Migration = Join-Path $RepoRoot 'database\migrations\015_change_records.sql'
$CheckSql = Join-Path $PSScriptRoot 'check_demo_schema.sql'

$psql = Join-Path $PgBin 'psql.exe'
$pgDump = Join-Path $PgBin 'pg_dump.exe'
$pgRestore = Join-Path $PgBin 'pg_restore.exe'
foreach ($tool in @($psql, $pgDump, $pgRestore)) {
    if (-not (Test-Path $tool)) { throw "Not found: $tool (use -PgBin to point at your PostgreSQL bin folder)." }
}
if ($AppRole -notmatch '^[a-z_][a-z0-9_]*$') { throw "AppRole must be a plain lower-case role name." }

function Test-InsideRepo([string]$Path) {
    $full = [IO.Path]::GetFullPath($Path)
    return $full.StartsWith($RepoRoot, [StringComparison]::OrdinalIgnoreCase)
}
if (Test-InsideRepo $BackupDir) { throw "BackupDir must be outside the repository ($RepoRoot)." }

function Read-AdminPassword {
    if ($NoPasswordPrompt) { return }
    $secure = Read-Host "Password for PostgreSQL user '$AdminUser'" -AsSecureString
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try { $env:PGPASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
}

function Invoke-Psql {
    param([string[]]$Arguments, [string]$StdinSql)
    $common = @('-X', '-h', $HostName, '-p', "$Port", '-U', $AdminUser, '-d', $Database, '-v', 'ON_ERROR_STOP=1')
    if ($PSBoundParameters.ContainsKey('StdinSql')) {
        $StdinSql | & $psql @common @Arguments -f -
    } else {
        & $psql @common @Arguments
    }
    if ($LASTEXITCODE -ne 0) { throw "psql failed (exit code $LASTEXITCODE). Nothing further was run." }
}

# Only files this script made for 015, of this database, count: <database>_before_015_<time>.dump
$BackupName = '^' + [regex]::Escape($Database) + '_before_015_(\d{8}_\d{6})\.dump$'
$MaxBackupAgeMinutes = 60

function Get-LatestBackup {
    if ($BackupFile) {
        $item = Get-Item -LiteralPath (Resolve-Path $BackupFile).Path
    } else {
        $item = Get-ChildItem -Path $BackupDir -Filter '*.dump' -ErrorAction SilentlyContinue |
            Where-Object { $_.Name -match $BackupName } |
            Sort-Object Name -Descending | Select-Object -First 1
    }
    if (-not $item) { throw "No 015 backup of $Database found in $BackupDir. Run -Step Backup first." }
    if ($item.Name -notmatch $BackupName) { throw "$($item.Name) is not a 015 backup of $Database. Run -Step Backup first." }
    return $item.FullName
}

# Both the time in the name and the file's own time must be within the last hour.
function Assert-FreshVerifiedBackup([string]$File) {
    $null = (Split-Path $File -Leaf) -match $BackupName
    $named = [datetime]::ParseExact($Matches[1], 'yyyyMMdd_HHmmss', [Globalization.CultureInfo]::InvariantCulture)
    foreach ($taken in @($named, (Get-Item -LiteralPath $File).LastWriteTime)) {
        $age = ((Get-Date) - $taken).TotalMinutes
        if ($age -gt $MaxBackupAgeMinutes -or $age -lt -5) {
            throw "The newest 015 backup ($File) was not made in the last $MaxBackupAgeMinutes minutes. Run -Step Backup and -Step VerifyBackup again."
        }
    }
    if (-not (Test-Path -LiteralPath "$File.verified")) { throw "The newest 015 backup ($File) has not been verified. Run -Step VerifyBackup first." }
    $recorded = (Get-Content -LiteralPath "$File.verified" -TotalCount 1).Trim()
    if ($recorded -ne (Get-FileHash -LiteralPath $File -Algorithm SHA256).Hash) {
        throw "The backup $File has changed since it was verified. Run -Step Backup and -Step VerifyBackup again."
    }
}

try {
    Write-Host "Target: $Database on ${HostName}:$Port as $AdminUser   (backend role: $AppRole)" -ForegroundColor Cyan
    Read-AdminPassword

    switch ($Step) {

        'Backup' {
            New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null
            $file = Join-Path $BackupDir ("{0}_before_015_{1}.dump" -f $Database, (Get-Date -Format 'yyyyMMdd_HHmmss'))
            & $pgDump -h $HostName -p $Port -U $AdminUser -d $Database -Fc -f $file
            if ($LASTEXITCODE -ne 0) { throw "pg_dump failed (exit code $LASTEXITCODE)." }
            $item = Get-Item $file
            Write-Host ("Backup written: {0}  ({1:N0} bytes)" -f $item.FullName, $item.Length) -ForegroundColor Green
            Write-Host ("SHA256: " + (Get-FileHash $file -Algorithm SHA256).Hash)
            Write-Host "Next: -Step VerifyBackup"
        }

        'VerifyBackup' {
            $file = Get-LatestBackup
            $toc = "$file.toc.txt"
            & $pgRestore -l $file | Out-File -FilePath $toc -Encoding ascii
            if ($LASTEXITCODE -ne 0) { throw "pg_restore -l could not read $file (exit code $LASTEXITCODE). The backup is NOT usable." }
            $lines = Get-Content $toc
            $required = @('TABLE public users', 'TABLE DATA public users', 'TABLE public reports', 'TABLE DATA public reports', 'TABLE public budget_items', 'TABLE DATA public budget_items', 'TABLE public feedback', 'TABLE public alerts')
            $missing = @($required | Where-Object { $pattern = [regex]::Escape($_); -not ($lines | Select-String -Pattern $pattern -Quiet) })
            Write-Host ("Table of contents: {0} lines, saved to {1}" -f $lines.Count, $toc)
            if ($missing.Count -gt 0) { throw ("The backup is missing expected entries: " + ($missing -join '; ')) }
            Set-Content -Path "$file.verified" -Value (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -Encoding ascii
            Write-Host "Backup verified: $file" -ForegroundColor Green
            Write-Host "Next: -Step Apply"
        }

        'Apply' {
            $file = Get-LatestBackup
            Assert-FreshVerifiedBackup $file
            if (-not (Test-Path $Migration)) { throw "Migration file not found: $Migration" }
            Write-Host "Using backup: $file"
            Write-Host "Applying 015 and the grants (one transaction; any error aborts all of it)..."
            # The migration has its own BEGIN/COMMIT; they are removed here so that the grants
            # join the same transaction.
            $body = (Get-Content -LiteralPath $Migration -Encoding UTF8 | Where-Object { $_ -notmatch '^\s*(BEGIN|COMMIT);\s*$' }) -join "`n"
            $sql = @"
BEGIN;
SET LOCAL client_min_messages = warning;
$body
GRANT SELECT, INSERT ON TABLE public.budget_item_changes TO "$AppRole";
GRANT INSERT ON TABLE public.user_status_changes TO "$AppRole";
GRANT INSERT, UPDATE ON TABLE public.budget_items TO "$AppRole";
GRANT INSERT ON TABLE public.feedback TO "$AppRole";
COMMIT;
"@
            Invoke-Psql -Arguments @() -StdinSql $sql
            Write-Host "Migration 015 applied. What the backend role may do on these tables:" -ForegroundColor Green
            $show = @"
SELECT table_name, string_agg(privilege_type, ', ' ORDER BY privilege_type) AS privileges
FROM information_schema.role_table_grants
WHERE grantee = '$AppRole' AND table_schema = 'public'
  AND table_name IN ('budget_item_changes', 'user_status_changes', 'budget_items', 'feedback')
GROUP BY table_name ORDER BY table_name;
"@
            Invoke-Psql -Arguments @() -StdinSql $show
            Write-Host "Next: -Step Check"
        }

        'Check' {
            Invoke-Psql -Arguments @('-v', "app_role=$AppRole", '-f', $CheckSql)
        }

        'Rollback' {
            $ending = if ($Commit) { 'COMMIT;' } else { 'ROLLBACK;' }
            $sql = @"
BEGIN;
\echo -- History that would be lost:
SELECT 'budget_item_changes' AS table_name, count(*) AS rows FROM budget_item_changes
UNION ALL SELECT 'user_status_changes', count(*) FROM user_status_changes;
DROP TABLE IF EXISTS public.budget_item_changes;
DROP TABLE IF EXISTS public.user_status_changes;
REVOKE INSERT, UPDATE ON TABLE public.budget_items FROM "$AppRole";
REVOKE INSERT ON TABLE public.feedback FROM "$AppRole";
$ending
"@
            if (-not $Commit) { Write-Host "PREVIEW: the rollback is itself rolled back. Re-run with -Commit to really undo 015." -ForegroundColor Yellow }
            else { Write-Host "Undoing 015. Use the previous backend version afterwards." -ForegroundColor Yellow }
            Invoke-Psql -Arguments @() -StdinSql $sql
            Write-Host "Budget items, feedback, alerts and account states saved by the new version stay. To go back further, restore the backup into a NEW database and compare; do not restore over the live one."
        }
    }
}
finally {
    Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
}
