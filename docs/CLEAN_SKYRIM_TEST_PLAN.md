# Plano: instalação limpa de Skyrim para testes SkyMP

**Não implementar agora.** Apenas planeamento.  
Objetivo: isolar se a tela preta / RaceMenu vêm do **ambiente modado** ou do stack SkyMP mínimo.

## 1. Estrutura sugerida

```text
<Drive>:\SkyRP-Clean\                          # fora da Steam library principal
├── SteamLibrary-Test\steamapps\common\
│   └── Skyrim Special Edition\                # cópia/instância dedicada OU pasta Steam secundária
├── skse\                                      # pacote SKSE (não misturar com mods da main)
└── notes\
    └── CLEAN_INSTALL_CHECKLIST.md             # checklist local (opcional)
```

Alternativas válidas:

| Modelo | Prós | Contras |
|--------|------|---------|
| Segunda library Steam + “Skyrim SE” só com DLC | Updates oficiais fáceis | Cuidado para não misturar saves/mods |
| Cópia portable da pasta do jogo + SKSE | Isolamento total | Compliance/licença Steam; sem Easy Anti-Cheat etc. N/A |
| Prefixo/perfil Mod Organizer 2 vazio apontando para o mesmo jogo | Rápido | Mais fácil “contaminar” com mods acidentais |

Recomendação: **library Steam separada** ou **MO2 perfil vazio** com *nada* ativo excepto SKSE + SkyMP Platform.

## 2. Ordem de instalação

1. Instalar **Skyrim Special Edition** (AE/flatrim alinhado à versão já validada: **1.6.1170** se possível).  
2. Arrancar uma vez o launcher Bethesda/Steam (gera INIs).  
3. Instalar **SKSE64** correspondente a essa versão exacta.  
4. Validar: `skse64_loader.exe` abre o jogo → menu principal.  
5. Instalar **apenas** artefactos SkyMP/Platform do nosso staging (hashes do `runtime/client-staging/manifest.json`).  
6. Criar `Data/Platform/PluginsDev` vazia.  
7. Configurar `skymp5-client-settings.txt` → `127.0.0.1` / `7777` / `profileId`.  
8. Correr servidor local com os scripts do repo.  
9. Testar connect → Loading/Creating character → RaceMenu / mundo.

Não instalar JK’s, SoulsRE, ENB, etc. em nenhum passo.

## 3. Dependências obrigatórias

| Componente | Notas |
|------------|--------|
| Skyrim SE + DLCs mestres usados pelo servidor (`Skyrim/Update/DG/HF/DB`) | Mesmo `loadOrder` conceptual do `server-settings.json` |
| SKSE64 (versão = runtime do EXE) | Loader = bootstrap |
| Visual C++ redistributable (se exigido pelas DLLs) | Sistema |
| `SkyrimPlatform.dll` + distribuição Platform do staging | Do build SkyMP |
| `MpClientPlugin.dll` | Via Platform LoadLibrary |
| `skymp5-client.js` + settings | Entrada do cliente |
| Servidor `dist/server` + Node (como já usado) | No repo `upstream/skymp/build` |

Address Library / CommonLib: só se o **teu** build de Platform/SKSE plugins o exigir; no stack SkyMP oficial do staging, seguir o que o manifesto já inclui — **não** adicionar mods “porque sim”.

## 4. Dependências opcionais (evitar no 1.º teste limpo)

| Evitar | Motivo |
|--------|--------|
| JK's Skyrim / city overhauls | Alteram Tamriel `0x3C` (spawn default) |
| SkyrimSoulsRE | Crash terrain confirmado em ambiente modado |
| ENB / ReShade / community shaders | Overlay/post-process |
| UI overhauls (SkyUI-only se não obrigatório; NirnLab etc.) | CEF/UI conflicts |
| Quest/gameplay/LOD packs | Células/terreno |
| Crash Logger / engine tweaks extras | OK só se necessário para diagnóstico **depois** do baseline verde |

CrashLogger pode ser a **única** excepção de diagnóstico se o limpo ainda falhar.

## 5. Como validar que está realmente limpo

Checklist:

- [ ] `Data/` sem `.esp/.esm/.esl` além dos mestres vanilla (+ CC só se o EXE AE os exigir e estiverem no load order oficial mínimo).  
- [ ] `Data/SKSE/Plugins/` contém **só** o necessário ao SkyMP/Platform (+ SKSE itself files).  
- [ ] Nenhum `enbseries`, `d3d11.dll` wrap de ENB, ReShade.  
- [ ] `plugins.txt` / MO2: lista mínima auditada.  
- [ ] Hash dos ficheiros SkyMP = `manifest.json` do staging.  
- [ ] Teste A: `SkyrimSE.exe` → menu OK.  
- [ ] Teste B: `skse64_loader` **sem** `skymp5-client.js` → menu OK.  
- [ ] Teste C: com SkyMP + servidor → logs sem mods de terceiros no crash dump.

## 6. Reutilizar scripts atuais

| Script | Uso na install limpa |
|--------|----------------------|
| `Install-SkyMpClient.ps1 -SkyrimPath "<limpo>"` | Instalar staging com backup |
| `Start-SkyMpServer.ps1` | Servidor local |
| `Start-SkyMpClient.ps1 -SkyrimPath "<limpo>"` | SKSE na pasta limpa |
| `Test-SkyMpPlayableClient.ps1` | RaceMenu / playable |
| `Set-SkyrimSoulsReState.ps1` | **Não usar** (SoulsRE não instalado) |
| `Uninstall-SkyMpClient.ps1` | Reverter só SkyMP na pasta limpa |

Passar **sempre** `-SkyrimPath` explícito para não apontar à Steam principal por engano.

## 7. Launcher (futuro)

Não implementar agora. Quando existir a pasta limpa:

1. Em `%AppData%\SkyrimRP\Launcher\config.json` (ou UI): `SkyrimPath` = path limpo.  
2. `SkyMpExecutable` = `skse64_loader.exe` nessa pasta.  
3. Working directory = pasta do Skyrim limpo.  
4. Manter perfil/config separado do path “produção” modado (dois profiles ou dois `config` files).  

Ver também `docs/LAUNCHER_SKYMP_CONFIGURATION.md` e `docs/LAUNCHER_CLIENT_INSTALLATION_PLAN.md`.

## Critério de sucesso da próxima etapa

Numa install limpa, sem mods de mundo/UI:

- Sem tela preta persistente após connect; **ou**  
- Evidência clara de falha **só** no stack SkyMP (logs), sem SoulsRE/JK’s no ambiente.

Até lá: instalação Steam actual restaurada dos experimentos; investigação de código SkyMP **pausada**.
