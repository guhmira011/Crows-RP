# SkyMP Build Troubleshooting

Registro de problemas encontrados na preparação local (workspace `Projeto SKYRP`).

## Ambiente verificado

Ver script: `scripts/Check-SkyMpEnvironment.ps1`

## Problemas

### 1. Yarn ausente

| Campo | Valor |
|-------|--------|
| Erro | `yarn` não reconhecido no PATH |
| Causa provável | CONTRIBUTING exige Yarn; máquina só tinha npm |
| Evidência | `Get-Command yarn` falhou; `npm list -g yarn` vazio |
| Correção aplicada | `npm install -g yarn` no prefixo do usuário (`%AppData%\Roaming\npm`) → Yarn 1.22.22 |
| Resultado | `yarn --version` → `1.22.22` |
| Nota | Tentativa de `corepack enable` falhou com `EPERM` em `C:\Program Files\nodejs\pnpm` |

### 2. Node.js diferente da recomendação

| Campo | Valor |
|-------|--------|
| Erro | N/A (aviso) |
| Causa | CONTRIBUTING recomenda Node 17.x |
| Evidência | `node --version` → v20.5.1 |
| Correção | Nenhuma (seguir com AVISO; CI moderno também usa Node recente) |
| Resultado | Build tentado com Node 20 |

### 3. Python diferente da recomendação

| Campo | Valor |
|-------|--------|
| Erro | N/A (aviso) |
| Causa | CONTRIBUTING recomenda Python 3.9.x |
| Evidência | Python 3.11.9 |
| Correção | Nenhuma por enquanto |
| Resultado | Monitorar falhas de scripts Python no CMake |

### 4. CMake binary dir obrigatório

| Campo | Valor |
|-------|--------|
| Erro potencial | CMake FATAL se binary dir ≠ `<repo>/build` |
| Evidência | `CMakeLists.txt` linhas ~46–56 |
| Correção | Sempre usar `upstream/skymp/build` |
| Resultado | Scripts `Build-SkyMp.ps1` respeitam isso |

### 5. Visual Studio generator

| Campo | Valor |
|-------|--------|
| Erro potencial | `This project requires "Visual Studio 17 2022"` |
| Evidência | `CMakeLists.txt` MSVC check |
| Correção | Gerador `-G "Visual Studio 17 2022" -A x64` |
| Ambiente local | Build Tools 2022 17.11 com VC Tools |

### 7. Pasta `data/` ausente no dist do servidor

| Campo | Valor |
|-------|--------|
| Erro | `ENOENT: ... open 'data\manifest.json'` |
| Causa | `manifestGen` grava em `dataDir` (`./data`); dist inicial nao cria a pasta |
| Evidência | stderr ao iniciar pela primeira vez |
| Correção | `Start-SkyMpServer.ps1` cria `data/`; placeholder `gamemode.js` se ausente |
| Resultado | Servidor permanece ativo (UDP 7777 + TCP UI 3000) |

### 8. Porta 7777 nao aceita TCP

| Campo | Valor |
|-------|--------|
| Erro | N/A (comportamento esperado) |
| Causa | Game port usa UDP (SLikeNet); UI HTTP em TCP 3000 |
| Evidência | `netstat`: `UDP 0.0.0.0:7777` + `TCP 0.0.0.0:3000` no PID do node |
| Correção | Documentar; launcher TCP-only e insuficiente |
| Resultado | Registrado em LAUNCHER_SKYMP_CONFIGURATION.md |

### 9. Parametros switch do Build-SkyMp.ps1 via `powershell -File`

| Campo | Valor |
|-------|--------|
| Erro | Falha ao converter `ServerOnly` para Switch/Boolean |
| Causa | Expansao de `$false` pelo shell pai ao chamar `-File` |
| Evidência | exit 1 imediato do script aninhado |
| Correção | Parametro `-Mode Server|Full` (string) |
| Resultado | Build Full via cmake direto tambem validado |

---

## Testes unitarios

Comando: `upstream/skymp/build/unit/Release/unit.exe -r compact --success`

Resultado: **All tests passed (476968 assertions in 255 test cases)** — exit 0

Integration tests (`ctest` integration_*) **nao executados** nesta etapa (evitam conflito com servidor local em execucao / tempo).

