# Local Encounter Test (PoC)

## Pré-requisitos

- Node 20+
- Build do módulo (não precisa do cliente Skyrim para os testes unitários)

## Testes automatizados

```powershell
cd "integration/crows-monsters"
npm install
npm test
```

Cobertura:

1. Jogador entra → cria encontro  
2. 2º e 3º jogador → mesmo encontro  
3. Todos saem → 30s → despawn  
4. Retorno antes de 30s → cancela despawn  
5. Cooldown 180s no spawn point  
6. `maxAlive` ≤ 6 e `maxEncounters` = 1  
7. Níveis derivados do maior nível do grupo  
8. Comandos debug  

## Teste manual no servidor (opcional)

1. `npm run build` em `integration/crows-monsters`
2. Garantir que o gamemode Crows carrega `attach-crows-monsters.js` (já referenciado em `integration/skymp-ui/gamemode/crows-rp-gamemode.js`)
3. Subir o servidor SkyMP local com **`npcEnabled: true`** e `npcSettings` limitando a **interiores** (`spawnInExterior: false`). Ver `docs/VANILLA_NPC_XP.md`.  
   Histórico: com `npcEnabled: true` **sem** filtro (exteriores Tamriel), o runtime Linux podia segfault (~15–20s, `exit=139`) — mitigado por (1) filtro interior-only, (2) limpeza de `hosters` em `DestroyActor`.
4. Spawnar personagem em Tamriel próximo a Whiterun. O start Docker `[15232, -8337, -4128]` fica **dentro** da zona (`center` ~`17000,-10500`, `activationRadius` 5000).
5. Observar logs `[CROWS_ZONE]` / `[CROWS_ENCOUNTER]` / `[CROWS_SPAWN]` — spawn real usa `mp.place` + `locationalData` (não `pos` sozinho). Fauna: Skeever / Mudcrab médio / Wolf (packs ≤3).
6. No REPL do processo (se disponível): `global.__crowsMonsters.debug.execute("list")`

### Comandos debug úteis

```js
__crowsMonsters.debug.execute("list zones")
__crowsMonsters.debug.execute("list players")
__crowsMonsters.debug.execute("list")
__crowsMonsters.debug.execute("list monsters")
__crowsMonsters.debug.execute("despawn")
__crowsMonsters.debug.execute("reset all")
```

## Critérios de sucesso da PoC

- [x] Zona funcional configurada em JSON  
- [x] Jogadores compartilham o mesmo encontro  
- [x] 1–6 monstros com distribuição ponderada  
- [x] Nível pelo maior do grupo ±2  
- [x] Despawn 30s / cancelamento / cooldown 180s  
- [x] Logs prefixados corretos  
- [x] Testes passando  
- [x] Sem alteração em `upstream/skymp`  
