# =============================================================================
#  Qweenie Game -> reiiigns.github.io/site deploy script
# -----------------------------------------------------------------------------
#  What it does:
#    1. Builds the Vite game (this repo).
#    2. Creates a temporary git worktree of origin/main of the site repo.
#    3. Replaces public/case-studies/browser-game/play/ with the fresh build.
#    4. Commits + pushes the worktree's branch to origin/main.
#    5. Removes the temp worktree.
#
#  Run from anywhere:
#    pwsh -File tools/deploy-to-site.ps1
#  Or skip the build step (if you already have a fresh dist/):
#    pwsh -File tools/deploy-to-site.ps1 -SkipBuild
#  Or stop before push (preview the commit, push manually later):
#    pwsh -File tools/deploy-to-site.ps1 -DryRun
# =============================================================================

[CmdletBinding()]
param(
    [string] $GameRepo  = '',
    [string] $SiteRepo  = 'I:\Github-webpage\site',
    [string] $WorktreeDir = 'I:\Github-webpage\site-deploy',
    [string] $RemoteBranch = 'main',
    [string] $PlayPath = 'public/case-studies/browser-game/play',
    [string] $CommitMessage = "Update playable browser game build ($(Get-Date -Format 'yyyy-MM-dd HH:mm'))",
    [switch] $SkipBuild,
    [switch] $DryRun
)

$ErrorActionPreference = 'Stop'

if (-not $GameRepo) {
    $GameRepo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
}

function Write-Step($msg) { Write-Host "`n>>> $msg" -ForegroundColor Cyan }
function Write-Info($msg) { Write-Host "    $msg" -ForegroundColor DarkGray }

# Run a git command and silently ignore non-zero exits / stderr.
function Invoke-GitQuiet {
    $prev = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        & git @args 2>&1 | Out-Null
    } catch {
        # ignore
    } finally {
        $ErrorActionPreference = $prev
        $global:LASTEXITCODE = 0
    }
}

# ---- 1. Build the game ------------------------------------------------------
if (-not $SkipBuild) {
    Write-Step "Building game in $GameRepo"
    Push-Location $GameRepo
    try {
        npm run build
        if ($LASTEXITCODE -ne 0) { throw "vite build failed (exit $LASTEXITCODE)" }
    } finally {
        Pop-Location
    }
} else {
    Write-Step "Skipping build (using existing dist/)"
}

$dist = Join-Path $GameRepo 'dist'
if (-not (Test-Path $dist)) { throw "dist/ not found at $dist - run without -SkipBuild" }
Write-Info "dist/ ready at $dist"

# ---- 2. Worktree of origin/main --------------------------------------------
Write-Step "Preparing worktree at $WorktreeDir"

# If a previous run left a worktree, remove it first
if (Test-Path $WorktreeDir) {
    Write-Info "Removing existing worktree dir"
    Invoke-GitQuiet -C $SiteRepo worktree remove --force $WorktreeDir
    if (Test-Path $WorktreeDir) {
        Remove-Item -Recurse -Force $WorktreeDir -ErrorAction SilentlyContinue
    }
    Invoke-GitQuiet -C $SiteRepo worktree prune
}

# Stale local branch from a prior run?
Invoke-GitQuiet -C $SiteRepo branch -D deploy-game-tmp

Write-Info "Fetching origin/$RemoteBranch"
git -C $SiteRepo fetch origin $RemoteBranch | Out-Null

Write-Info "Creating worktree on temp branch deploy-game-tmp"
git -C $SiteRepo worktree add -b deploy-game-tmp $WorktreeDir "origin/$RemoteBranch"
if ($LASTEXITCODE -ne 0) { throw "worktree add failed" }

# ---- 3. Sync game build into public/case-studies/browser-game/play/ --------
$playDir = Join-Path $WorktreeDir $PlayPath
Write-Step "Syncing build -> $playDir"

if (Test-Path $playDir) {
    Remove-Item -Recurse -Force $playDir
}
New-Item -ItemType Directory -Force -Path $playDir | Out-Null
Copy-Item -Recurse -Force "$dist\*" $playDir
Write-Info "$(((Get-ChildItem -Recurse $playDir -File) | Measure-Object).Count) files copied"

# ---- 4. Commit + push -------------------------------------------------------
Write-Step "Staging changes"
git -C $WorktreeDir add $PlayPath

$staged = git -C $WorktreeDir diff --cached --stat
if (-not $staged) {
    Write-Info "No changes - site already up to date with this build."
    Write-Step "Cleaning up worktree"
    Invoke-GitQuiet -C $SiteRepo worktree remove --force $WorktreeDir
    Invoke-GitQuiet -C $SiteRepo branch -D deploy-game-tmp
    return
}

Write-Info "Staged:"
$staged | ForEach-Object { Write-Info "  $_" }

if ($DryRun) {
    Write-Step "DryRun: stopping before commit/push"
    Write-Info "Worktree left at $WorktreeDir for inspection"
    return
}

Write-Step "Committing"
git -C $WorktreeDir `
    -c "user.name=reiiigns" `
    -c "user.email=reiiigns@users.noreply.github.com" `
    commit -m $CommitMessage
if ($LASTEXITCODE -ne 0) { throw "commit failed" }

Write-Step "Pushing deploy-game-tmp -> origin/$RemoteBranch"
git -C $WorktreeDir push origin "HEAD:$RemoteBranch"
if ($LASTEXITCODE -ne 0) { throw "push failed (resolve auth or conflicts and rerun)" }

# ---- 5. Cleanup -------------------------------------------------------------
Write-Step "Cleaning up worktree"
# Drop the symlinked node_modules if a prior local build linked it in
$tmpNm = Join-Path $WorktreeDir 'node_modules'
if (Test-Path $tmpNm) { cmd /c rmdir $tmpNm 2>&1 | Out-Null }
Invoke-GitQuiet -C $SiteRepo worktree remove --force $WorktreeDir
Invoke-GitQuiet -C $SiteRepo branch -D deploy-game-tmp
Invoke-GitQuiet -C $SiteRepo worktree prune
if (Test-Path $WorktreeDir) {
    # Windows sometimes holds the dir open briefly - try a couple times
    1..3 | ForEach-Object {
        Start-Sleep -Milliseconds 500
        cmd /c rmdir $WorktreeDir 2>&1 | Out-Null
        if (-not (Test-Path $WorktreeDir)) { break }
    }
}

Write-Step "Done"
Write-Host "Live in ~1-2 minutes:" -ForegroundColor Green
Write-Host "  https://reiiigns.github.io/site/" -ForegroundColor Green
Write-Host "  https://reiiigns.github.io/site/case-studies/browser-game/play/" -ForegroundColor Green
Write-Host "Watch deploy progress: https://github.com/reiiigns/site/actions" -ForegroundColor DarkGray
