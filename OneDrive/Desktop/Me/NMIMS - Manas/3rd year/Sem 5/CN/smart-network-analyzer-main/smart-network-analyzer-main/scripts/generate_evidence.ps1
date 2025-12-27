#!/usr/bin/env pwsh
<#
  generate_evidence.ps1
  Collects git logs, blame, branches, remotes and test outputs into evidence/
  Run from repository root: .\scripts\generate_evidence.ps1
#>

try {
  $root = Split-Path -Parent $MyInvocation.MyCommand.Definition
} catch {
  $root = Get-Location
}
Set-Location $root

$evid = Join-Path $root 'evidence'
New-Item -ItemType Directory -Path $evid -Force | Out-Null

"Collecting git user" | Out-File (Join-Path $evid 'run_log.txt') -Append
git config user.name 2>&1 | Out-File (Join-Path $evid 'git_user.txt')
git config user.email 2>&1 | Out-File (Join-Path $evid 'git_email.txt')
git branch -v 2>&1 | Out-File (Join-Path $evid 'git_branches.txt')
git remote -v 2>&1 | Out-File (Join-Path $evid 'git_remotes.txt')
git status --porcelain 2>&1 | Out-File (Join-Path $evid 'git_status.txt')
git log --pretty=format:"%h %ad %an %s" --date=iso -n 200 2>&1 | Out-File (Join-Path $evid 'git_log.txt')
git log --name-status -n 50 2>&1 | Out-File (Join-Path $evid 'git_changes.txt')
git show HEAD 2>&1 | Out-File (Join-Path $evid 'last_commit.patch')

if (Test-Path 'src/components/Chatbot.tsx') {
  git blame --line-porcelain src/components/Chatbot.tsx 2>&1 | Out-File (Join-Path $evid 'blame_chatbot.txt')
}

# Backend tests (pytest)
if (Test-Path 'network-ai-backend') {
  Set-Location (Join-Path $root 'network-ai-backend')
  if (Get-Command pytest -ErrorAction SilentlyContinue) {
    pytest -q 2>&1 | Out-File (Join-Path $root 'evidence' 'tests_backend.txt')
  } else {
    'pytest not found; skipping backend tests' | Out-File (Join-Path $root 'evidence' 'tests_backend.txt')
  }
  Set-Location $root
} else {
  'network-ai-backend folder not found; skipping backend tests' | Out-File (Join-Path $evid 'tests_backend.txt')
}

# Frontend tests (jest via npx)
if (Get-Command npx -ErrorAction SilentlyContinue) {
  try {
    npx jest --color --runInBand 2>&1 | Out-File (Join-Path $evid 'tests_frontend.txt')
  } catch {
    'jest run failed or no tests configured' | Out-File (Join-Path $evid 'tests_frontend.txt')
  }
} else {
  'npx not found; skipping frontend tests' | Out-File (Join-Path $evid 'tests_frontend.txt')
}

# Summary and listing
"Generated evidence files in: $evid" | Out-File (Join-Path $evid 'summary.txt')
Get-ChildItem -Path $evid | Select-Object Name,Length | Format-Table | Out-File (Join-Path $evid 'summary_list.txt')

Write-Host "Evidence collected in: $evid"
