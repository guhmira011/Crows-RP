$ErrorActionPreference = "Stop"

# Close / disable 7777 and old UI 3000
foreach ($name in @("SkyMP Game UDP 7777", "SkyMP UI TCP 3000")) {
  $r = Get-NetFirewallRule -DisplayName $name -EA SilentlyContinue
  if ($r) {
    Disable-NetFirewallRule -DisplayName $name -EA SilentlyContinue
    Remove-NetFirewallRule -DisplayName $name -EA SilentlyContinue
    Write-Host "Removed/disabled: $name"
  }
}

# Open public Crows RP / SkyMP ports
foreach ($rule in @(
  @{ Name="SkyMP Game UDP 4000"; Proto="UDP"; Port=4000 },
  @{ Name="SkyMP UI TCP 4001"; Proto="TCP"; Port=4001 },
  @{ Name="CrowsRP API TCP 8080"; Proto="TCP"; Port=8080 },
  @{ Name="CrowsRP Update Feed TCP 8090"; Proto="TCP"; Port=8090 }
)) {
  if (-not (Get-NetFirewallRule -DisplayName $rule.Name -EA SilentlyContinue)) {
    New-NetFirewallRule -DisplayName $rule.Name -Direction Inbound -Action Allow -Protocol $rule.Proto -LocalPort $rule.Port -Profile Any | Out-Null
    Write-Host "Created $($rule.Name)"
  } else {
    Enable-NetFirewallRule -DisplayName $rule.Name
    Write-Host "Enabled $($rule.Name)"
  }
}

Get-NetFirewallRule -DisplayName "SkyMP*","CrowsRP*" -ErrorAction SilentlyContinue |
  Format-Table DisplayName, Enabled, Direction, Action