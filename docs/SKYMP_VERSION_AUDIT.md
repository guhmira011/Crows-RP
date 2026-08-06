# Auditoria de versão SkyMP — Crows RP

Data da auditoria: **2026-08-05**  
Escopo: somente leitura + `git fetch --prune origin`.  
**Não** foi executado: pull, merge, rebase, reset, checkout de `origin/main`, clean, recompile ou alteração de submódulo.

---

## Respostas diretas

| # | Pergunta | Resposta |
|---|----------|----------|
| 1 | Nosso checkout é o mais recente? | **Sim.** `HEAD` = `origin/main` = tip de `https://github.com/skyrim-multiplayer/skymp` (`main`). |
| 2 | Quantos commits estamos atrás? | **0** (`git rev-list --left-right --count HEAD...origin/main` → `0 0`). |
| 3 | É seguro continuar em `2d1ead30`? | **Sim, do ponto de vista de freshness do upstream.** Não há commits posteriores em `origin/main`. |
| 4 | Houve mudança relevante no cliente depois desse commit? | **Não** — não há commits em `HEAD..origin/main`. |
| 5 | O staging foi gerado pelo mesmo commit? | **Parcial.** DLLs batem com `build/dist` do checkout; `skymp5-client.js` no disco do staging **não** é o mesmo arquivo de `build/dist`. Manifesto do staging ainda aponta para o hash de `build/dist` → **MANIFEST_MISMATCH**. |
| 6 | O pacote do launcher corresponde ao staging? | **Arquivos-chave no disco: sim** (`skymp5-client.js`, `SkyrimPlatform.dll`, `MpClientPlugin.dll`). Manifestos diferem (formato + hash declarado do JS + `skyrp-auth-bootstrap.js` só no oficial). |
| 7 | O arquivo instalado no Skyrim é Crows RP ou outro servidor? | **Crows RP (pacote atual).** Hash idêntico ao staging/oficial. Backup pré-instalação (`runtime/backups/...`) era **FOREIGN_CLIENT** (~3,5 MB). |
| 8 | Atualizar SkyMP agora ou só empacotamento? | **Prioridade: corrigir empacotamento/consistência do cliente.** Atualizar o commit SkyMP **não** é necessário neste momento (já estamos no tip). |

---

## 1. Estado do repositório (`upstream/skymp`)

| Campo | Valor |
|-------|--------|
| toplevel | `C:/Projeto SKYRP/upstream/skymp` |
| remote `origin` | `https://github.com/skyrim-multiplayer/skymp.git` (fetch/push) |
| branch | `main` (tracks `origin/main`) |
| `HEAD` | `2d1ead30a7f1a40b5e0b90cc6f0a0a62dbeeb418` |
| data | `2026-07-21 21:55:41 +0500` |
| subject | `internal: bump axios from 1.16.0 to 1.18.0 in /skymp5-server (#2785)` |
| `git describe` | `sp-v2.6-beta-1297-g2d1ead30` |
| submodule `vcpkg` | `cb2981c4e03d421fa03b9bb5044cd1986180e7e4` |

### Alterações locais (não atualizar)

```
 M build.sh
?? build-linux/
```

- `build.sh`: working tree marcada modificada; diff efetivo parece limitado a **line endings CRLF** (sem alteração de conteúdo substantiva detectada com ignore de CR).
- `build-linux/`: árvore de build local **não rastreada** (sem `dist/client` com `skymp5-client.js` nesta auditoria).

**Regra aplicada:** alterações locais documentadas; nenhuma atualização/merge foi feita.

### Após `git fetch --prune origin`

| Ref | SHA |
|-----|-----|
| `HEAD` | `2d1ead30a7f1a40b5e0b90cc6f0a0a62dbeeb418` |
| `origin/main` | `2d1ead30a7f1a40b5e0b90cc6f0a0a62dbeeb418` |
| GitHub API `commits/main` | `2d1ead30a7f1a40b5e0b90cc6f0a0a62dbeeb418` |
| `git ls-remote origin main` | `2d1ead30a7f1a40b5e0b90cc6f0a0a62dbeeb418` |

```
git rev-list --left-right --count HEAD...origin/main
0       0
```

- 1º número (esquerda): commits locais ausentes em `origin/main` → **0**
- 2º número (direita): commits em `origin/main` ausentes localmente → **0**

```
git log --oneline HEAD..origin/main
(vazio)
```

---

## 2. Histórico posterior a `2d1ead30`

**Nenhum commit** em `origin/main` após o checkout.

Classificação por área: N/A.

Impacto em `skymp5-client.js`, `SkyrimPlatform.dll`, `MpClientPlugin.dll`, `scam_native.node`, scripts de servidor ou protocolo: **nenhuma mudança upstream pendente**.

---

## 3. Pin registrado no Crows RP

| Fonte | Commit |
|-------|--------|
| `deploy/versions.env` → `SKYMP_COMMIT` | `2d1ead30a7f1a40b5e0b90cc6f0a0a62dbeeb418` |
| `docs/SKYMP_BUILD_INFO.md` | mesmo SHA + data/subject |
| `README.md` / docs de playable | `2d1ead30…` |
| `runtime/reports/local-client-connection-detailed.json` | `skympCommit`: mesmo SHA |

---

## 4. Artefatos — `skymp5-client.js`

| Camada | Caminho | Tamanho | SHA-256 | mtime (UTC) |
|--------|---------|--------:|---------|-------------|
| build/dist | `upstream/skymp/build/dist/client/Data/Platform/Plugins/skymp5-client.js` | 1 362 222 | `57E9B912D7095966EB808A9AD139BB526AFD42428F898FA3C05C8BA437067080` | 2026-08-05 03:52:25Z |
| staging (disco) | `runtime/client-staging/Data/Platform/Plugins/skymp5-client.js` | 1 354 180 | `FD9E7B56FD6D7DD1C26085C71CD4B14F7F7B28AC86298D485838B9C9B648182C` | 2026-08-05 14:08:29Z |
| staging (manifesto) | `runtime/client-staging/manifest.json` (entrada declarada) | 1 362 222 *(declarado)* | `57E9B912…` *(declarado)* | — |
| pacote launcher | `%LocalAppData%\CrowsRP\ClientProfile\official\current\…\skymp5-client.js` | 1 354 180 | `FD9E7B56…` | 2026-08-05 14:08:29Z |
| instalação Skyrim | `C:\Program Files (x86)\Steam\steamapps\common\Skyrim Special Edition\Data\Platform\Plugins\skymp5-client.js` | 1 354 180 | `FD9E7B56…` | 2026-08-05 14:08:29Z |
| backup pré-Crows | `runtime/backups/client-install/20260805-010328\…\skymp5-client.js` | 3 567 340 | `456CCC7C751AC5659F74D59F9BD7EFAED6C49CE5ABF82F4078FFB32585DFBF69` | 2026-07-19 01:39:10Z |

Delta build/dist ↔ staging disco: **8 042 bytes** (builds distintas do bundle JS).

---

## 5. Artefatos — DLLs nativas

| Arquivo | Camadas comparadas | Tamanho | SHA-256 | Estado |
|---------|--------------------|--------:|---------|--------|
| `Data/SKSE/Plugins/SkyrimPlatform.dll` | build/dist = staging = official = Skyrim | 152 576 | `4A85A9B36BA2B5292D91AF61A4C3CC8D25BF1773A64D21A5857DF6736A7E5BF6` | **IDENTICAL** |
| `Data/SKSE/Plugins/MpClientPlugin.dll` | build/dist = staging = official = Skyrim | 1 461 760 | `033D4EA645185B8E9F8717A823039A4D3070B3F68E510876B873033B06940EDA` | **IDENTICAL** |
| `scam_native.node` | build/dist, staging, official, Skyrim | — | — | **ausente** nestas árvores de cliente |

---

## 6. Manifestos

| Manifesto | Formato | Entradas | `skymp5-client.js` declarado | Observação |
|-----------|---------|---------:|------------------------------|------------|
| `runtime/client-staging/manifest.json` | array legado | 158 | size/hash de **build/dist** (`57E9…` / 1362222) | **Não bate com o arquivo no disco** |
| `official/current/manifest.json` | documento `{ version, packageId, files }` | 159 | disco atual (`FD9E…` / 1354180) | Gerado `2026-08-05` via sync; inclui `skyrp-auth-bootstrap.js` (só no oficial) |

---

## 7. Prova de origem da build → commit `2d1ead30`

| Evidência | Resultado |
|-----------|-----------|
| Checkout git = tip oficial | Sim |
| `deploy/versions.env` / docs fixam o SHA | Sim (documental) |
| Hash do JS embutido no bundle | Não encontrado |
| Metadata de build com SHA no staging | Não encontrada |
| `runtime/reports/*.json` cita o commit | Sim (relato de teste, não hash do artefato) |
| DLLs = `build/dist` do checkout em `2d1ead30` | Sim |
| JS staging/official/Skyrim = JS de `build/dist` | **Não** |

### Classificação

| Escopo | Classificação | Motivo |
|--------|---------------|--------|
| Commit pinado vs upstream | **CONFIRMED** | `HEAD` / `origin/main` / GitHub API / `versions.env` idênticos |
| Stack nativa (DLLs) vs `build/dist` @ `2d1ead30` | **LIKELY** | Hashes idênticos ao dist local do mesmo checkout; sem stamp de build no DLL |
| `skymp5-client.js` distribuído vs `build/dist` | **MISMATCH** / origem **UNCONFIRMED** | Arquivo diferente do dist; sem metadata ligando o bundle ao SHA |

---

## 8. Tabela de consistência

| Camada | Commit esperado | Arquivo | Tamanho | SHA-256 (prefixo) | Estado |
|--------|-----------------|---------|--------:|-------------------|--------|
| checkout | `2d1ead30` | (fonte) | — | — | tip = upstream |
| build/dist | `2d1ead30` (árvore) | `skymp5-client.js` | 1362222 | `57E9B912…` | referência de compile local |
| staging (disco) | `2d1ead30` (docs) | `skymp5-client.js` | 1354180 | `FD9E7B56…` | **DIFFERENT_BUILD** vs dist |
| staging (manifesto) | — | `skymp5-client.js` | 1362222 | `57E9B912…` | **MANIFEST_MISMATCH** vs disco |
| pacote launcher | — | `skymp5-client.js` | 1354180 | `FD9E7B56…` | **IDENTICAL** ao staging disco |
| instalação Skyrim | desconhecido→medido | `skymp5-client.js` | 1354180 | `FD9E7B56…` | **IDENTICAL** ao pacote Crows (não foreign) |
| backup pré-install | — | `skymp5-client.js` | 3567340 | `456CCC7C…` | **FOREIGN_CLIENT** (histórico) |

---

## 9. Conclusão operacional

1. **Não é necessário atualizar o SkyMP upstream agora** — já estamos no commit mais recente de `main`.
2. O problema imediato de distribuição é de **empacotamento/consistência**:
   - manifesto do staging desatualizado em relação ao JS no disco;
   - JS no staging/oficial/Skyrim ≠ JS em `build/dist` (rebuild/cópia divergente).
3. A instalação atual do usuário **pertence ao pacote Crows RP** em uso; o cliente “de outro RP” aparece no backup antigo (~3,5 MB), não no JS atual.
4. Corrigir o sistema de reparo/empacotamento pode seguir em `2d1ead30` sem bump de commit.

---

## 10. Opções (não executadas)

### A. Permanecer no commit atual e corrigir somente o pacote

Re-sincronizar staging a partir de um `build/dist` canônico (ou regenerar manifesto a partir do disco), alinhar pacote oficial do launcher, e só então endurecer o reparo.

### B. Criar branch de teste com `origin/main` e recompilar tudo

Hoje `origin/main` **já é** `2d1ead30`. Esta opção só faria sentido se no futuro `main` avançar, ou para um rebuild limpo no mesmo SHA em ambiente isolado.

### C. Atualizar oficialmente o commit fixado após testes de compatibilidade

Desnecessário enquanto `SKYMP_COMMIT` = tip de `main`. Revisitar quando o GitHub `main` avançar.

---

**Aguardando confirmação explícita antes de executar A, B ou C.**
