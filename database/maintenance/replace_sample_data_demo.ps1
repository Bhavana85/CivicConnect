<#
  Replace the Bengaluru sample rows in the CivicConnect demo database with Bagalkot sample rows,
  one reviewed step at a time, as the postgres user (only it may delete rows).

  The work is in replace_sample_data.sql, in one transaction. It removes only the seed rows of
  database/seed.sql that still match exactly. If any of them has comments, support, feedback,
  notifications, edits or other activity, it lists them and changes nothing. The new complaints,
  alerts and budget items are all marked "Sample" in English and Kannada.

  NOTHING here runs by itself. Each -Step is a separate command; read the output of one
  before running the next. The script asks for the postgres password (hidden, kept only in
  this PowerShell process, removed when the step ends). It never writes a password anywhere.

  Order:
    1. Backup        pg_dump (custom format) to a folder OUTSIDE the repository
    2. VerifyBackup  pg_restore -l reads the dump's table of contents; marks the backup verified
    3. Replace       preview: shows what would be removed and added, then rolls it all back
    4. Replace -Commit   does it. Refuses unless there is a backup that this script made, of this
                     database, less than 60 minutes ago, verified, and unchanged since.

  Example (PowerShell, from the repository root):
    .\database\maintenance\replace_sample_data_demo.ps1 -Step Backup
    .\database\maintenance\replace_sample_data_demo.ps1 -Step VerifyBackup
    .\database\maintenance\replace_sample_data_demo.ps1 -Step Replace
    .\database\maintenance\replace_sample_data_demo.ps1 -Step Replace -Commit

  Defaults: host localhost, port 5432, database civicconnect_demo, admin user postgres.
  Override with -Port, -Database and so on.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('Backup', 'VerifyBackup', 'Replace')]
    [string]$Step,

    [string]$HostName = 'localhost',
    [int]$Port = 5432,
    [string]$Database = 'civicconnect_demo',
    [string]$AdminUser = 'postgres',
    [string]$PgBin = 'C:\Program Files\PostgreSQL\17\bin',
    [string]$BackupDir = (Join-Path $env:USERPROFILE 'Documents\civicconnect_db_backups'),
    [string]$BackupFile,
    [switch]$Commit,
    # Only for a local trust-authentication test database, where there is no password to type.
    [switch]$NoPasswordPrompt
)

$ErrorActionPreference = 'Stop'
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$DataSql = Join-Path $PSScriptRoot 'replace_sample_data.sql'

$psql = Join-Path $PgBin 'psql.exe'
$pgDump = Join-Path $PgBin 'pg_dump.exe'
$pgRestore = Join-Path $PgBin 'pg_restore.exe'
foreach ($tool in @($psql, $pgDump, $pgRestore)) {
    if (-not (Test-Path $tool)) { throw "Not found: $tool (use -PgBin to point at your PostgreSQL bin folder)." }
}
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

# Only files this script made for this step, of this database, count: <database>_before_sample_<time>.dump
$BackupName = '^' + [regex]::Escape($Database) + '_before_sample_(\d{8}_\d{6})\.dump$'
$MaxBackupAgeMinutes = 60

function Get-LatestBackup {
    if ($BackupFile) {
        $item = Get-Item -LiteralPath (Resolve-Path $BackupFile).Path
    } else {
        $item = Get-ChildItem -Path $BackupDir -Filter '*.dump' -ErrorAction SilentlyContinue |
            Where-Object { $_.Name -match $BackupName } |
            Sort-Object Name -Descending | Select-Object -First 1
    }
    if (-not $item) { throw "No sample-data backup of $Database found in $BackupDir. Run -Step Backup first." }
    if ($item.Name -notmatch $BackupName) { throw "$($item.Name) is not a sample-data backup of $Database. Run -Step Backup first." }
    return $item.FullName
}

# Both the time in the name and the file's own time must be within the last hour.
function Assert-FreshVerifiedBackup([string]$File) {
    $null = (Split-Path $File -Leaf) -match $BackupName
    $named = [datetime]::ParseExact($Matches[1], 'yyyyMMdd_HHmmss', [Globalization.CultureInfo]::InvariantCulture)
    foreach ($taken in @($named, (Get-Item -LiteralPath $File).LastWriteTime)) {
        $age = ((Get-Date) - $taken).TotalMinutes
        if ($age -gt $MaxBackupAgeMinutes -or $age -lt -5) {
            throw "The newest sample-data backup ($File) was not made in the last $MaxBackupAgeMinutes minutes. Run -Step Backup and -Step VerifyBackup again."
        }
    }
    if (-not (Test-Path -LiteralPath "$File.verified")) { throw "The newest sample-data backup ($File) has not been verified. Run -Step VerifyBackup first." }
    $recorded = (Get-Content -LiteralPath "$File.verified" -TotalCount 1).Trim()
    if ($recorded -ne (Get-FileHash -LiteralPath $File -Algorithm SHA256).Hash) {
        throw "The backup $File has changed since it was verified. Run -Step Backup and -Step VerifyBackup again."
    }
}

try {
    Write-Host "Target: $Database on ${HostName}:$Port as $AdminUser" -ForegroundColor Cyan
    Read-AdminPassword

    switch ($Step) {

        'Backup' {
            New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null
            $file = Join-Path $BackupDir ("{0}_before_sample_{1}.dump" -f $Database, (Get-Date -Format 'yyyyMMdd_HHmmss'))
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
            Write-Host "Next: -Step Replace (preview)"
        }

        'Replace' {
            if (-not (Test-Path $DataSql)) { throw "SQL file not found: $DataSql" }
            if ($Commit) {
                $file = Get-LatestBackup
                Assert-FreshVerifiedBackup $file
                Write-Host "Using backup: $file"
            } else {
                Write-Host "PREVIEW: nothing is kept. Add -Commit to make the change." -ForegroundColor Yellow
            }
            $doCommit = if ($Commit) { '1' } else { '0' }
            # psql reads the file itself, so the Kannada text is not re-encoded by PowerShell.
            $env:PGCLIENTENCODING = 'UTF8'
            & $psql -X -q -h $HostName -p $Port -U $AdminUser -d $Database -v ON_ERROR_STOP=1 -v "do_commit=$doCommit" -f $DataSql
            if ($LASTEXITCODE -ne 0) { throw "Stopped (psql exit code $LASTEXITCODE). Nothing was changed. Read the list above." }
        }
    }
}
finally {
    Remove-Item Env:PGPASSWORD, Env:PGCLIENTENCODING -ErrorAction SilentlyContinue
}
