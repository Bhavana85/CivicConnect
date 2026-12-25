<#
  Apply migration 013 (Forgot password codes) to the CivicConnect demo database, one reviewed
  step at a time, as the postgres user (the owner of the tables).

  013 changes one CHECK constraint on email_codes.purpose so it also allows 'password_reset'.
  It adds no table, column or privilege, so there is no Grants step. Migration 012 must already
  be applied (the Apply step stops with a clear message if it is not).

  NOTHING here runs by itself. Each -Step is a separate command; read the output of one
  before running the next. The script asks for the postgres password (hidden, kept only in
  this PowerShell process, removed when the step ends). It never writes a password anywhere.

  Order:
    1. Backup        pg_dump (custom format) to a folder OUTSIDE the repository
    2. VerifyBackup  pg_restore -l reads the dump's table of contents; marks the backup verified
    3. Apply         runs migration 013 (one transaction: BEGIN ... COMMIT; any error aborts it).
                     Refuses to run without a verified backup. Prints the new constraint.
    4. Check         read-only: lists anything the backend still needs and the database lacks
                     (this includes the 013 constraint)
    5. Rollback      (only if needed) undoes 013. Preview only unless -Commit.

  Example (PowerShell, from the repository root):
    .\database\maintenance\apply_013_demo.ps1 -Step Backup
    .\database\maintenance\apply_013_demo.ps1 -Step VerifyBackup
    .\database\maintenance\apply_013_demo.ps1 -Step Apply
    .\database\maintenance\apply_013_demo.ps1 -Step Check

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
$Migration = Join-Path $RepoRoot 'database\migrations\013_password_reset_codes.sql'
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

function Get-LatestBackup {
    if ($BackupFile) { return (Resolve-Path $BackupFile).Path }
    $latest = Get-ChildItem -Path $BackupDir -Filter '*.dump' -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if (-not $latest) { throw "No backup found in $BackupDir. Run -Step Backup first." }
    return $latest.FullName
}

try {
    Write-Host "Target: $Database on ${HostName}:$Port as $AdminUser   (backend role: $AppRole)" -ForegroundColor Cyan
    Read-AdminPassword

    switch ($Step) {

        'Backup' {
            New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null
            $file = Join-Path $BackupDir ("{0}_before_013_{1}.dump" -f $Database, (Get-Date -Format 'yyyyMMdd_HHmmss'))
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
            $required = @('TABLE public users', 'TABLE DATA public users', 'TABLE public reports', 'TABLE DATA public reports', 'TABLE public forum_post_upvotes', 'TABLE public email_codes')
            $missing = @($required | Where-Object { $pattern = [regex]::Escape($_); -not ($lines | Select-String -Pattern $pattern -Quiet) })
            Write-Host ("Table of contents: {0} lines, saved to {1}" -f $lines.Count, $toc)
            if ($missing.Count -gt 0) { throw ("The backup is missing expected entries: " + ($missing -join '; ')) }
            Set-Content -Path "$file.verified" -Value (Get-Date -Format o) -Encoding ascii
            Write-Host "Backup verified: $file" -ForegroundColor Green
            Write-Host "Next: -Step Apply"
        }

        'Apply' {
            $file = Get-LatestBackup
            if (-not (Test-Path "$file.verified")) { throw "The newest backup ($file) has not been verified. Run -Step VerifyBackup first." }
            if (-not (Test-Path $Migration)) { throw "Migration file not found: $Migration" }
            Write-Host "Applying 013 (one transaction; any error aborts it entirely)..."
            Invoke-Psql -Arguments @('-f', $Migration)
            Write-Host "Migration 013 applied. The purpose check is now:" -ForegroundColor Green
            $show = @"
SELECT conname, pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE conrelid = 'public.email_codes'::regclass AND contype = 'c';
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
\echo -- Reset codes that would be deleted (they cannot exist under the old check):
SELECT count(*) AS password_reset_rows FROM email_codes WHERE purpose = 'password_reset';
DELETE FROM public.email_codes WHERE purpose = 'password_reset';
ALTER TABLE public.email_codes DROP CONSTRAINT IF EXISTS email_codes_purpose_check;
ALTER TABLE public.email_codes
    ADD CONSTRAINT email_codes_purpose_check CHECK (purpose IN ('verify_email', 'notice'));
\echo -- The purpose check is now:
SELECT conname, pg_get_constraintdef(oid) AS definition
FROM pg_constraint WHERE conrelid = 'public.email_codes'::regclass AND contype = 'c';
$ending
"@
            if (-not $Commit) { Write-Host "PREVIEW: the rollback is itself rolled back. Re-run with -Commit to really undo 013." -ForegroundColor Yellow }
            else { Write-Host "Undoing 013. The backend in this repository needs 013 for Forgot password, so use the previous backend version afterwards." -ForegroundColor Yellow }
            Invoke-Psql -Arguments @() -StdinSql $sql
            Write-Host "To go back further, restore the backup into a NEW database (pg_restore -d <new db> <file>) and compare; do not restore over the live one."
        }
    }
}
finally {
    Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
}
