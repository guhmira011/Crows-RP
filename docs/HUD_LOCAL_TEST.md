# Teste local do HUD no Skyrim

## Preparação

```powershell
.\integration\skymp-ui\scripts\Build-SkyMpUi.ps1
.\integration\skymp-ui\scripts\Deploy-SkyMpUi.ps1 -Destination .\runtime\client-staging
# Instalar/reparar cliente via launcher ou Install-SkyMpClient
```

Gamemode: `attachCrowsHud` com registry do auth.

## Checklist

1. Skyrim inicia **sem tela preta**
2. HUD aparece (CROWS RP)
3. Background transparente (mundo 3D visível)
4. Nome = personagem autenticado (não Steam/Discord)
5. Nível = valor do servidor (v1: 1)
6. Ping atualiza
7. Cliente não altera ouro/nível no servidor
8. F2 (toggle browser) não corrompe o HUD após reexibir
9. Abrir menu Skyrim não trava
10. FPS on/off
11. Disconnect → OFFLINE
12. Reconnect → novo `hud:init`

## FPS

Registrar em `runtime/reports/` data, resolução, HUD on/off, FPS médio.
Nesta entrega automatizada **não** há medição in-engine — preencher após playtest.
