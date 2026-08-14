<#
.SYNOPSIS
  Prepara runtime/docker/skymp-server com artefatos portáveis + settings Docker.
  NÃO copia scam_native.node Windows (incompatível com o container Linux).
#>
[CmdletBinding()]
param(
  [string]$ServerDist = "",
  [string]$SkyrimDataPath = "C:\Program Files (x86)\Steam\steamapps\common\Skyrim Special Edition\Data"
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
if (-not $ServerDist) {
  $ServerDist = Join-Path $RepoRoot "upstream\skymp\build\dist\server"
}
$Out = Join-Path $RepoRoot "runtime\docker\skymp-server"
$DockerTpl = Join-Path $RepoRoot "docker\skymp-auth"
$DockerServerTpl = Join-Path $RepoRoot "docker\skymp-server"

function Fail([string]$m) { Write-Error $m; exit 1 }

if (-not (Test-Path $ServerDist)) {
  Fail "Dist do servidor nao encontrado: $ServerDist. Compile com scripts/Build-SkyMp.ps1"
}
if (-not (Test-Path (Join-Path $SkyrimDataPath "Skyrim.esm"))) {
  Write-Warning "Skyrim.esm nao encontrado em $SkyrimDataPath - ajuste SKYRIM_DATA_PATH no .env"
}

New-Item -ItemType Directory -Force -Path $Out, (Join-Path $Out "data") | Out-Null

# JS / package (portavel)
$distBackSrc = Join-Path $ServerDist "dist_back"
$distBackDst = Join-Path $Out "dist_back"
if (Test-Path $distBackDst) { Remove-Item $distBackDst -Recurse -Force }
Copy-Item $distBackSrc $distBackDst -Recurse -Force
Copy-Item (Join-Path $ServerDist "package.json") (Join-Path $Out "package.json") -Force
if (Test-Path (Join-Path $ServerDist "yarn.lock")) {
  Copy-Item (Join-Path $ServerDist "yarn.lock") (Join-Path $Out "yarn.lock") -Force
}

# data (manifest etc.)
$dataSrc = Join-Path $ServerDist "data"
if (Test-Path $dataSrc) {
  Copy-Item "$dataSrc\*" (Join-Path $Out "data") -Recurse -Force -ErrorAction SilentlyContinue
}

# settings + run.sh + gamemode
Copy-Item (Join-Path $DockerServerTpl "server-settings.docker.json") (Join-Path $Out "server-settings.json") -Force
Copy-Item (Join-Path $DockerServerTpl "run.sh") (Join-Path $Out "run.sh") -Force
# LF line endings for run.sh
$runPath = Join-Path $Out "run.sh"
$run = [IO.File]::ReadAllText($runPath) -replace "`r`n", "`n" -replace "`r", "`n"
$utf8 = New-Object System.Text.UTF8Encoding $false
[IO.File]::WriteAllText($runPath, $run, $utf8)

Copy-Item (Join-Path $DockerServerTpl "gamemode.js") (Join-Path $Out "gamemode.js") -Force

# HudService (UI) - caminho absoluto /work no container
$hudDist = Join-Path $RepoRoot "integration\skymp-ui\server\dist"
$hudEntry = Join-Path $hudDist "server\src\index.js"
if (Test-Path $hudEntry) {
  $hudOut = Join-Path $Out "skymp-ui-server"
  if (Test-Path $hudOut) { Remove-Item $hudOut -Recurse -Force }
  New-Item -ItemType Directory -Force -Path $hudOut | Out-Null
  Copy-Item "$hudDist\*" $hudOut -Recurse -Force
  Write-Host "OK: HudService copiado para skymp-ui-server/"
} else {
  Write-Warning "HudService ausente ($hudEntry). Rode build em integration/skymp-ui/server"
}

# Monster Encounter PoC - /work/crows-monsters
$monstersRoot = Join-Path $RepoRoot "integration\crows-monsters"
$monstersDistEntry = Join-Path $monstersRoot "dist\src\index.js"
if (Test-Path $monstersDistEntry) {
  $monOut = Join-Path $Out "crows-monsters"
  if (Test-Path $monOut) { Remove-Item $monOut -Recurse -Force }
  New-Item -ItemType Directory -Force -Path (Join-Path $monOut "dist"), (Join-Path $monOut "config") | Out-Null
  Copy-Item (Join-Path $monstersRoot "dist\*") (Join-Path $monOut "dist") -Recurse -Force
  Copy-Item (Join-Path $monstersRoot "config\*") (Join-Path $monOut "config") -Recurse -Force
  Write-Host "OK: crows-monsters copiado para crows-monsters/"
} else {
  Write-Warning "crows-monsters ausente ($monstersDistEntry). Rode: npm run build em integration/crows-monsters"
}

# World clock - /work/crows-world-clock
$clockSrc = Join-Path $RepoRoot "integration\crows-world-clock\attach-world-clock.js"
if (Test-Path $clockSrc) {
  $clockOut = Join-Path $Out "crows-world-clock"
  New-Item -ItemType Directory -Force -Path $clockOut | Out-Null
  Copy-Item $clockSrc (Join-Path $clockOut "attach-world-clock.js") -Force
  Write-Host "OK: crows-world-clock copiado"
} else {
  Write-Warning "crows-world-clock ausente: $clockSrc"
}

# Inventory read/mutate bridge - /work/crows-inventory
$invSrc = Join-Path $RepoRoot "integration\crows-inventory\attach-inventory.js"
if (Test-Path $invSrc) {
  $invOut = Join-Path $Out "crows-inventory"
  New-Item -ItemType Directory -Force -Path $invOut | Out-Null
  Copy-Item $invSrc (Join-Path $invOut "attach-inventory.js") -Force
  Write-Host "OK: crows-inventory copiado"
} else {
  Write-Warning "crows-inventory ausente: $invSrc"
}

# Player trade — autoridade no backend
$tradeSrc = Join-Path $RepoRoot "integration\crows-trade\attach-crows-trade.js"
if (Test-Path $tradeSrc) {
  $tradeOut = Join-Path $Out "crows-trade"
  New-Item -ItemType Directory -Force -Path $tradeOut | Out-Null
  Copy-Item $tradeSrc (Join-Path $tradeOut "attach-crows-trade.js") -Force
  Write-Host "OK: crows-trade copiado"
} else {
  Write-Warning "crows-trade ausente: $tradeSrc"
}

# Player party — autoridade no backend
$partySrc = Join-Path $RepoRoot "integration\crows-party\attach-crows-party.js"
if (Test-Path $partySrc) {
  $partyOut = Join-Path $Out "crows-party"
  New-Item -ItemType Directory -Force -Path $partyOut | Out-Null
  Copy-Item $partySrc (Join-Path $partyOut "attach-crows-party.js") -Force
  Write-Host "OK: crows-party copiado"
} else {
  Write-Warning "crows-party ausente: $partySrc"
}

# Progression sync/apply bridge - /work/crows-progression
$progSrc = Join-Path $RepoRoot "integration\crows-progression\attach-progression.js"
if (Test-Path $progSrc) {
  $progOut = Join-Path $Out "crows-progression"
  New-Item -ItemType Directory -Force -Path $progOut | Out-Null
  Copy-Item $progSrc (Join-Path $progOut "attach-progression.js") -Force
  Write-Host "OK: crows-progression copiado"
} else {
  Write-Warning "crows-progression ausente: $progSrc"
}

# World loot guard - /work/crows-loot
$lootRoot = Join-Path $RepoRoot "integration\crows-loot"
$lootAttach = Join-Path $lootRoot "gamemode\attach-crows-loot.js"
$lootDist = Join-Path $lootRoot "dist\src\index.js"
if ((Test-Path $lootAttach) -and (Test-Path $lootDist)) {
  $lootOut = Join-Path $Out "crows-loot"
  New-Item -ItemType Directory -Force -Path (Join-Path $lootOut "gamemode") | Out-Null
  New-Item -ItemType Directory -Force -Path (Join-Path $lootOut "config") | Out-Null
  New-Item -ItemType Directory -Force -Path (Join-Path $lootOut "dist\src") | Out-Null
  Copy-Item $lootAttach (Join-Path $lootOut "gamemode\attach-crows-loot.js") -Force
  Copy-Item (Join-Path $lootRoot "config\loot-policy.json") (Join-Path $lootOut "config\loot-policy.json") -Force
  Copy-Item (Join-Path $lootRoot "dist\*") (Join-Path $lootOut "dist") -Recurse -Force
  Write-Host "OK: crows-loot copiado"
} else {
  Write-Warning "crows-loot ausente ou sem build (npm run build em integration/crows-loot): $lootRoot"
}

# Global Dungeon System — /work/crows-dungeons (preset + catalog artifact)
$dungeonsRoot = Join-Path $RepoRoot "integration\crows-dungeons"
$dungeonsAttach = Join-Path $dungeonsRoot "gamemode\attach-crows-dungeons.js"
$dungeonsDist = Join-Path $dungeonsRoot "dist\src\index.js"
$dungeonsCatalog = Join-Path $dungeonsRoot "generated\dungeon-catalog.json"
if ((Test-Path $dungeonsAttach) -and (Test-Path $dungeonsDist)) {
  $dungeonsOut = Join-Path $Out "crows-dungeons"
  New-Item -ItemType Directory -Force -Path (Join-Path $dungeonsOut "gamemode") | Out-Null
  New-Item -ItemType Directory -Force -Path (Join-Path $dungeonsOut "config\dungeons") | Out-Null
  New-Item -ItemType Directory -Force -Path (Join-Path $dungeonsOut "config\rewards") | Out-Null
  New-Item -ItemType Directory -Force -Path (Join-Path $dungeonsOut "dist") | Out-Null
  New-Item -ItemType Directory -Force -Path (Join-Path $dungeonsOut "generated") | Out-Null
  Copy-Item $dungeonsAttach (Join-Path $dungeonsOut "gamemode\attach-crows-dungeons.js") -Force
  Copy-Item (Join-Path $dungeonsRoot "config\dungeons\*") (Join-Path $dungeonsOut "config\dungeons") -Force -Recurse
  if (Test-Path (Join-Path $dungeonsRoot "config\rewards")) {
    Copy-Item (Join-Path $dungeonsRoot "config\rewards\*") (Join-Path $dungeonsOut "config\rewards") -Force -Recurse
  }
  Copy-Item (Join-Path $dungeonsRoot "dist\*") (Join-Path $dungeonsOut "dist") -Recurse -Force
  if (Test-Path $dungeonsCatalog) {
    Copy-Item (Join-Path $dungeonsRoot "generated\*") (Join-Path $dungeonsOut "generated") -Force -Recurse
    Write-Host "OK: crows-dungeons + catalog + rewards copiados"
  } else {
    Write-Warning "crows-dungeons sem generated/dungeon-catalog.json — dungeons mode=preset ficarao INVALID. Rode: npm run dungeon:catalog"
    Write-Host "OK: crows-dungeons copiado (sem catalog)"
  }
} else {
  Write-Warning "crows-dungeons ausente ou sem build (npm run build em integration/crows-dungeons): $dungeonsRoot"
}

# Player death/new spawn alignment
$spawnSrc = Join-Path $RepoRoot "integration\crows-spawn\attach-player-spawn.js"
if (Test-Path $spawnSrc) {
  $spawnOut = Join-Path $Out "crows-spawn"
  New-Item -ItemType Directory -Force -Path $spawnOut | Out-Null
  Copy-Item $spawnSrc (Join-Path $spawnOut "attach-player-spawn.js") -Force
  Write-Host "OK: crows-spawn copiado"
} else {
  Write-Warning "crows-spawn ausente: $spawnSrc"
}

# skymp-auth dist se existir
$authDist = Join-Path $RepoRoot "integration\skymp-auth\dist"
$hasAuth = Test-Path (Join-Path $authDist "src\index.js")
if ($hasAuth) {
  $authOut = Join-Path $Out "skymp-auth"
  New-Item -ItemType Directory -Force -Path $authOut | Out-Null
  Copy-Item "$authDist\*" $authOut -Recurse -Force
}

# Gamemode docker: auth + HUD + monsters (requires absolutos - SkyMP copia gamemode para /tmp)
$gm = @'
/**
 * Gamemode Docker Crows RP - skymp-auth + HudService + Monster Encounter PoC.
 * SkyMP copia este arquivo para /tmp; requires devem ser absolutos em /work.
 */
(function crowsRpDockerGamemode() {
  console.log("[skyrp] gamemode docker carregado");

  try {
    if (typeof mp === "undefined") {
      console.warn("[skyrp] mp global ausente - gamemode abort");
      return;
    }

    try {
      const { attachSkyrimRpAuth } = require("/work/skymp-auth/src/index.js");
      global.__crowsAuth = attachSkyrimRpAuth(mp);
      console.log("[skyrp] skymp-auth anexado");
    } catch (e) {
      console.warn("[skyrp] skymp-auth nao carregado:", e && e.message);
    }

    try {
      const hud = require("/work/skymp-ui-server/server/src/index.js");
      const auth = global.__crowsAuth;
      if (auth && auth.registry && typeof hud.attachCrowsHud === "function") {
        global.__crowsHud = hud.attachCrowsHud({
          svr: mp,
          sessions: auth.registry,
          log: (m) => console.log(`[CROWS_HUD] ${m}`),
        });
        console.log("[CROWS_HUD] HudService anexado com auth.registry");
      } else if (typeof hud.attachCrowsHudOffline === "function") {
        global.__crowsHud = hud.attachCrowsHudOffline(mp);
        console.log("[CROWS_HUD] HudService anexado (offline fallback)");
      } else {
        console.warn("[CROWS_HUD] attachCrowsHud* ausente");
      }
    } catch (e) {
      console.warn("[CROWS_HUD] nao carregado:", e && e.message);
    }

    try {
      const monsters = require("/work/crows-monsters/dist/src/index.js");
      if (typeof monsters.attachCrowsMonsters === "function") {
        global.__crowsMonsters = monsters.attachCrowsMonsters({
          mp,
          configRoot: "/work/crows-monsters",
          apiBase: process.env.SKYRPR_API_BASE || "http://backend:8080",
          serviceKey: process.env.SKYRPR_SERVICE_KEY || "",
          log: (m) => console.log(m),
          resolveCharacterId: (userId) => {
            try {
              const auth = global.__crowsAuth;
              const binding = auth && auth.registry && auth.registry.get
                ? auth.registry.get(userId)
                : null;
              return binding && binding.characterId ? String(binding.characterId) : undefined;
            } catch (_) {
              return undefined;
            }
          },
        });
        console.log("[CROWS_ENCOUNTER] MonsterEncounterService anexado (docker) + combat XP");
      } else {
        console.warn("[CROWS_ENCOUNTER] attachCrowsMonsters ausente");
      }
    } catch (e) {
      console.warn("[CROWS_ENCOUNTER] nao carregado:", e && e.message);
    }

    try {
      const attachWorldClock = require("/work/crows-world-clock/attach-world-clock.js");
      global.__crowsWorldClock = attachWorldClock(mp, {
        startHour: 13,
        timeScale: 8,
        broadcastMs: 5000,
        log: (m) => console.log(m),
      });
      console.log("[CROWS_CLOCK] WorldClock anexado (13h)");
    } catch (e) {
      console.warn("[CROWS_CLOCK] nao carregado:", e && e.message);
    }

    try {
      const attachInventory = require("/work/crows-inventory/attach-inventory.js");
      global.__crowsInventory = attachInventory(mp, {
        apiBase: process.env.SKYRPR_API_BASE || "http://backend:8080",
        serviceKey: process.env.SKYRPR_SERVICE_KEY || "",
        pollMs: 1500,
        log: (m) => console.log(m),
      });
      console.log("[CROWS_INV] inventory bridge anexado");
    } catch (e) {
      console.warn("[CROWS_INV] nao carregado:", e && e.message);
    }

    try {
      const attachProgression = require("/work/crows-progression/attach-progression.js");
      global.__crowsProgression = attachProgression(mp, {
        apiBase: process.env.SKYRPR_API_BASE || "http://backend:8080",
        serviceKey: process.env.SKYRPR_SERVICE_KEY || "",
        pollMs: 1500,
        getHud: () => global.__crowsHud || null,
        log: (m) => console.log(m),
      });
      console.log("[CROWS_PROG] progression bridge anexado");
    } catch (e) {
      console.warn("[CROWS_PROG] nao carregado:", e && e.message);
    }

    try {
      const { attachPlayerSpawn } = require("/work/crows-spawn/attach-player-spawn.js");
      global.__crowsPlayerSpawn = attachPlayerSpawn(mp, {
        settingsPath: "/work/server-settings.json",
        log: (m) => console.log(m),
      });
      console.log("[CROWS_SPAWN] player death/new spawn alinhados");
    } catch (e) {
      console.warn("[CROWS_SPAWN] nao carregado:", e && e.message);
    }

    try {
      const attachLoot = require("/work/crows-loot/gamemode/attach-crows-loot.js");
      global.__crowsLoot = attachLoot(mp, {
        configPath: "/work/crows-loot/config/loot-policy.json",
        getHud: () => global.__crowsHud || null,
        getDungeonLootAccess: () => (global.__crowsDungeons && global.__crowsDungeons.lootAccess) || null,
        log: (m) => console.log(m),
      });
      console.log("[CROWS_LOOT] WorldLootGuard anexado");
    } catch (e) {
      console.warn("[CROWS_LOOT] nao carregado:", e && e.message);
    }

    try {
      const attachTrade = require("/work/crows-trade/attach-crows-trade.js");
      global.__crowsTrade = attachTrade(mp, {
        apiBase: process.env.SKYRPR_API_BASE || "http://backend:8080",
        serviceKey: process.env.SKYRPR_SERVICE_KEY || "",
        log: (m) => console.log(m),
        resolveCharacterId: (userId) => {
          try {
            const auth = global.__crowsAuth;
            const binding = auth && auth.registry && auth.registry.get
              ? auth.registry.get(userId)
              : null;
            return binding && binding.characterId ? String(binding.characterId) : undefined;
          } catch (_) {
            return undefined;
          }
        },
      });
      console.log("[CROWS_TRADE] trade bridge anexado");
    } catch (e) {
      console.warn("[CROWS_TRADE] nao carregado:", e && e.message);
    }

    try {
      const attachParty = require("/work/crows-party/attach-crows-party.js");
      global.__crowsParty = attachParty(mp, {
        apiBase: process.env.SKYRPR_API_BASE || "http://backend:8080",
        serviceKey: process.env.SKYRPR_SERVICE_KEY || "",
        log: (m) => console.log(m),
        resolveCharacterId: (userId) => {
          try {
            const auth = global.__crowsAuth;
            const binding = auth && auth.registry && auth.registry.get
              ? auth.registry.get(userId)
              : null;
            return binding && binding.characterId ? String(binding.characterId) : undefined;
          } catch (_) {
            return undefined;
          }
        },
      });
      console.log("[CROWS_PARTY] party bridge anexado");
    } catch (e) {
      console.warn("[CROWS_PARTY] nao carregado:", e && e.message);
    }

    try {
      const attachDungeons = require("/work/crows-dungeons/gamemode/attach-crows-dungeons.js");
      global.__crowsDungeons = attachDungeons(mp, {
        configRoot: "/work/crows-dungeons",
        configPath: "/work/crows-dungeons/config/dungeons/all_catalog_generic_skeever.json",
        log: (m) => console.log(m),
      });
      console.log("[CROWS_DUNGEON] GlobalDungeonManager anexado");
    } catch (e) {
      console.warn("[CROWS_DUNGEON] nao carregado:", e && e.message);
    }

    try {
      const attachAdminTeleport = require("/work/admin-teleport-once.js");
      global.__crowsAdminTp = attachAdminTeleport(mp);
      console.log("[ADMIN_TP] anexado no gamemode");
    } catch (e) {
      console.warn("[ADMIN_TP] nao carregado:", e && e.message);
    }

    try {
      const attachAdminDungeonForceClear = require("/work/admin-dungeon-force-clear.js");
      global.__crowsAdminDungeonClear = attachAdminDungeonForceClear();
      console.log("[ADMIN_DUNGEON_CLEAR] anexado no gamemode");
    } catch (e) {
      console.warn("[ADMIN_DUNGEON_CLEAR] nao carregado:", e && e.message);
    }

    try {
      const attachAdminDungeonForceReset = require("/work/admin-dungeon-force-reset.js");
      global.__crowsAdminDungeonReset = attachAdminDungeonForceReset();
      console.log("[ADMIN_DUNGEON_RESET] anexado no gamemode");
    } catch (e) {
      console.warn("[ADMIN_DUNGEON_RESET] nao carregado:", e && e.message);
    }
  } catch (e) {
    console.error("[skyrp] falha no gamemode:", e && e.stack ? e.stack : e);
  }
})();
'@
[IO.File]::WriteAllText((Join-Path $Out "gamemode.js"), ($gm -replace "`r`n", "`n"), $utf8)

# .env na raiz se nao existir
$envRoot = Join-Path $RepoRoot ".env"
$envExample = Join-Path $RepoRoot ".env.docker.example"
if (-not (Test-Path $envRoot) -and (Test-Path $envExample)) {
  Copy-Item $envExample $envRoot
  Write-Host "Criado .env a partir de .env.docker.example - edite GAME_SERVER_SERVICE_KEY"
}

# backend .env
$beEnv = Join-Path $RepoRoot "backend\SkyrimRP-Backend\.env"
$beEx = Join-Path $RepoRoot "backend\SkyrimRP-Backend\.env.example"
if (-not (Test-Path $beEnv) -and (Test-Path $beEx)) {
  Copy-Item $beEx $beEnv
}

$native = Join-Path $Out "scam_native.node"
if (-not (Test-Path $native)) {
  Write-Host ""
  Write-Host "ATENCAO: scam_native.node Linux ainda nao esta em:"
  Write-Host "  $native"
  Write-Host "Rode: .\scripts\Build-SkyMpServerLinuxDocker.ps1"
  Write-Host "(pode demorar bastante na primeira vez)"
} else {
  Write-Host "OK: scam_native.node presente"
}

Write-Host "Preparacao concluida: $Out"
Write-Host "Skyrim Data (mount): $SkyrimDataPath"
