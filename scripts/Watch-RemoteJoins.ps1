#Requires -Version 5.1
<#
.SYNOPSIS
  Monitor ao vivo de joins remotos: tickets DB + connects SkyMP.
  Rode enquanto o jogador clica JOGAR.
#>
param(
  [int]$Seconds = 180
)

$ErrorActionPreference = "Continue"
$end = (Get-Date).AddSeconds($Seconds)
Write-Host "Monitorando joins por $Seconds s (Ctrl+C para parar)..."
Write-Host "Esperado em join OK: ticket pending -> consumed em ~15-20s + linha 'connect' no skymp"
Write-Host ""

$seen = @{}
while ((Get-Date) -lt $end) {
  $rows = docker exec skyrp-postgres-1 psql -U skyrp -d skyrp -t -A -F "|" -c @"
SELECT a.username, t.status,
       to_char(t.created_at AT TIME ZONE 'America/Sao_Paulo', 'HH24:MI:SS'),
       COALESCE(to_char(t.consumed_at AT TIME ZONE 'America/Sao_Paulo', 'HH24:MI:SS'), '-'),
       t.id::text
FROM game_tickets t
JOIN accounts a ON a.id = t.account_id
WHERE t.created_at > NOW() - INTERVAL '10 minutes'
ORDER BY t.created_at DESC
LIMIT 8;
"@
  foreach ($line in ($rows -split "`n")) {
    $line = $line.Trim()
    if (-not $line) { continue }
    $key = $line
    if (-not $seen.ContainsKey($key)) {
      $seen[$key] = $true
      $parts = $line -split "\|"
      $user = $parts[0]; $st = $parts[1]; $c = $parts[2]; $cons = $parts[3]
      $tag = if ($st -eq "consumed") { "OK " } else { "WAIT" }
      Write-Host ("[{0}] {1} {2,-14} ticket={3} created={4} consumed={5}" -f (Get-Date -Format HH:mm:ss), $tag, $user, $st, $c, $cons)
    }
  }

  $clog = docker logs skyrp-skymp-server-1 --since 15s 2>&1 |
    Select-String -Pattern "ServerState::Connect|connect \d|Connecting a user|disconnect \d|onLoginAttempt|kick "
  foreach ($m in $clog) {
    $k = "L:" + $m.Line
    if (-not $seen.ContainsKey($k)) {
      $seen[$k] = $true
      Write-Host ("[{0}] SKYMP {1}" -f (Get-Date -Format HH:mm:ss), $m.Line.Trim())
    }
  }

  Start-Sleep -Seconds 2
}

Write-Host ""
Write-Host "Fim do monitor."
