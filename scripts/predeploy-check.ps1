# Pre-deploy checklist for ARCH OS. READ-ONLY: never deploys, migrates, or touches any server or database.
# Usage (from E:\ARCH NEW\archOS):
#   .\scripts\predeploy-check.ps1                       # tsc + lint on changed files + safety checks
#   .\scripts\predeploy-check.ps1 -Build                # also run `next build`
#   .\scripts\predeploy-check.ps1 -Tests test_task_workload.ts,test_task_grouping.ts
# Exit code 0 = all checks passed, 1 = at least one failed. Review the printed batch summary before asking to deploy.
param(
    [switch]$Build,
    [switch]$StrictLint,
    [string[]]$Tests = @()
)

Set-Location (Split-Path $PSScriptRoot -Parent)
$failed = @()
function Step($name, [scriptblock]$body) {
    Write-Host "`n=== $name ===" -ForegroundColor Cyan
    & $body
    if ($LASTEXITCODE -ne 0) { $script:failed += $name; Write-Host "FAILED: $name" -ForegroundColor Red }
    else { Write-Host "ok: $name" -ForegroundColor Green }
}

Write-Host "Branch : $(git branch --show-current)"
Write-Host "HEAD   : $(git log --oneline -1)"
$dirty = @(git status --porcelain)
Write-Host "Uncommitted files: $($dirty.Count)"
if ($dirty.Count -gt 0) { Write-Host "WARNING: working tree is dirty. A deploy must come from a known commit, not loose edits." -ForegroundColor Yellow }

# Secrets must never be in the batch.
$secrets = @(git ls-files -m -o --exclude-standard | Where-Object { $_ -match '(^|/)\.env($|\.)|\.env\.server|\.pem$|id_rsa' })
if ($secrets.Count -gt 0) { Write-Host "WARNING: secret-like files in the change set (do not commit/ship): $($secrets -join ', ')" -ForegroundColor Red; $failed += "secrets-in-batch" }

# Pending migrations are called out separately: they need a staging DB backup + explicit approval.
$newMig = @(git status --porcelain -- prisma/migrations | ForEach-Object { $_.Substring(3) })
if ($newMig.Count -gt 0) { Write-Host "MIGRATIONS in this batch (need backup + separate approval):" -ForegroundColor Yellow; $newMig | ForEach-Object { "  $_" } }

Step "tsc --noEmit" { npx tsc --noEmit }

$changed = @(git diff --name-only HEAD -- src | Where-Object { $_ -match '\.(ts|tsx)$' -and (Test-Path $_) })
# Lint is informational by default: the codebase carries many legacy `any` errors, so a dirty baseline makes it noisy.
# Use -StrictLint (e.g. on a clean batch commit) to make it block.
if ($changed.Count -gt 0) {
    if ($StrictLint) { Step "eslint (changed files: $($changed.Count))" { npx eslint @changed } }
    else {
        Write-Host "`n=== eslint (informational, $($changed.Count) changed files) ===" -ForegroundColor Cyan
        npx eslint @changed | Select-Object -Last 4
        $global:LASTEXITCODE = 0
    }
}

# Windows PowerShell 5.1 strips bare double quotes when passing args to native exes, so the JSON needs \" escapes.
# moduleResolution=node: tsconfig uses "bundler", which ts-node refuses together with module=CommonJS (TS5095).
$tsNodeOpts = '{\"module\":\"CommonJS\",\"moduleResolution\":\"node\"}'
foreach ($t in $Tests) { Step "test $t" { npx ts-node --compiler-options $tsNodeOpts $t } }
if ($Build) { Step "next build" { npm run build } }

Write-Host "`n--- SUMMARY ---"
if ($failed.Count -eq 0) { Write-Host "All checks passed. This is local verification only, not proof staging works." -ForegroundColor Green; exit 0 }
Write-Host "Failed: $($failed -join ', ')" -ForegroundColor Red; exit 1
