# crows-revive

Sistema de reanimação (downed/bleedout) do Crows RP — tipo "knocked down" do
Free Fire: HP nunca chega a 0, o jogador fica preso numa animação com uma
pool de "vida" (60 por default) que desce 1/segundo e leva dano extra se
apanhar hits enquanto caído.

## Arquitetura (com histórico das correções que levaram até aqui)

Três tentativas antes de chegar aqui, cada uma corrigindo um erro real
encontrado em produção:

1. **`onPlayerChangeValue`** (hook "antes do dano") — **não existe** no
   SkyMP. Descoberto lendo o código-fonte; a v1 não fazia nada.
2. **`onDeath` + bloquear respawn** — funciona, mas a morte nativa já
   aconteceu (ragdoll do motor) antes do JS agir; a animação customizada não
   tem efeito visual depois disso. Além disso, o critério "formId >=
   0xff000000 = jogador" também capturava **mobs dinâmicos** (`mp.place`),
   derrubando o servidor em produção com uma enxurrada de erros.
3. **Patch no C++ do SkyMP** (esta versão, definitiva): o projeto já
   compila o SkyMP a partir do código-fonte num commit fixo
   (`scripts/build-skymp-linux.sh`), então dá pra mexer no motor de verdade.

### O patch nativo

Em `MpActor::SetPercentage`/`SetPercentages` (`skymp5-server/cpp/server_guest_lib/MpActor.cpp`):

```cpp
if (av == espm::ActorValue::Health && percentage <= 0.f) {
  if (pImpl->minHealthPercentage > 0.f) {
    const float shortfallPercentage = pImpl->minHealthPercentage - percentage;
    if (shortfallPercentage > 0.f) {
      const float maxHealth = GetMaximumValues().GetValue(espm::ActorValue::Health);
      pImpl->downedDamageAccum += shortfallPercentage * maxHealth; // em pontos de HP
    }
    percentage = pImpl->minHealthPercentage; // trava aqui, NUNCA mata
  } else {
    Kill(nullptr); // comportamento vanilla se ninguém setou o clamp
    return;
  }
}
```

Duas propriedades novas expostas ao JS (`mp.get`/`mp.set`):

- **`minHealthPercentage`** (0-1): quando setado por ator, o motor nunca
  chama `Kill()` por ele — trava o HP nesse valor. `1% = quase morto`.
- **`downedDamageAccum`**: leitura **consome** (zera) o valor — quanto dano
  (em pontos de HP, já convertido do percentual pelo máximo do ator) foi
  tentado aplicar *além* do clamp desde a última leitura. É como sabemos
  que "levou mais uma facada enquanto caído" sem precisar de um hook de
  hit (que não existe).

Sem isso, HP nunca chega a 0 → **nunca há ragdoll, nunca há morte real**.
Detectamos a entrada em downed via *poll* de `onlinePlayers` (só jogadores
reais — mobs nunca aparecem nessa lista, resolvendo o bug #2 de vez).

## Fluxo

1. No boot, todo jogador online recebe o clamp (`ensureClamp`, idempotente).
2. *Poll* a cada `pollIntervalMs` (default 300ms) lê `percentages.health` de
   cada jogador; se bateu no clamp (`downedHealthFraction`, default 1%),
   entra em `DOWNED`: toca `downedAnimEvent` (`"BleedoutStart"`) e cria a
   pool de vida (`downedLifeMax`, default 60).
3. A cada tick, pra quem está downed:
   - Desconta `elapsedSeconds` (decaimento natural, 1/seg).
   - Lê e desconta `downedDamageAccum` (dano extra levado enquanto caído —
     ex.: 20 de espada = -20 na pool, exatamente como pedido).
   - Notifica `revive_life_update` (usado pra alimentar a **barra de vida
     do HUD atual** via `HudService.updateVitals(userId, {health:
     lifeRemaining, maxHealth: lifeMax})` — reaproveita a barra que já
     existe, não cria UI nova).
   - Chegou a 0 → `finalizeDeath`: revive com `bleedoutFailHealthFraction`
     (default 100%) e teleporta pro spawn point (lê a propriedade
     `spawnPoint` que o `crows-spawn` já configura).
4. Outro jogador segura a interação (`onActivate` repetido) por
   `reviveHoldSeconds` (default 3s): toca `reviverStartAnimEvent`
   (`"IdleWarmHandsCrouched"`) nele. Ao completar: `percentages.health =
   reviveHealthFraction` (default 25%) no downed + `reviveAnimEvent`
   (`"BleedoutStop"`) + `reviverStopAnimEvent` (`"IdleStop_Loose"`) no
   reanimador.

## Como as animações são chamadas

Não existe `sendAnimationEvent` direto no `mp` — só `callPapyrusFunction`,
que chama `Debug.SendAnimationEvent(akActor, sEventName)` de verdade:

```js
mp.callPapyrusFunction("global", "Debug", "SendAnimationEvent", null, [
  { desc: mp.getDescFromId(actorId), type: "form" },
  "BleedoutStart",
]);
```

## Sobre `percentages` (não existe propriedade "health" isolada)

`mp.set(actorId, "health", X)` **lança exceção** — propriedades custom não
registradas via `mp.makeProperty` sempre falham. A propriedade real é
`"percentages"`, um objeto com os 3 campos juntos (0-1 cada):

```js
mp.set(actorId, "percentages", { health: 0.25, magicka: 0.7, stamina: 0.5 });
```

Por isso `setPercentages()` sempre lê o valor atual primeiro e só
sobrescreve o campo que muda (magicka/stamina preservados).

## Rebuild do SkyMP

Sempre que o patch em `MpActor.cpp`/`PropertyBindingFactory.cpp` mudar:

```bash
cd /home/crowsrp/Desktop/Crows-RP
bash scripts/build-skymp-linux.sh --force --yes-dirty   # como root — precisa ler /opt/crows-rp/secrets
bash scripts/prepare-skymp-runtime.sh
docker compose restart skymp-server
```

O `--yes-dirty` é necessário porque o working tree do SkyMP em
`/opt/crows-rp/external/skymp` fica permanentemente modificado (patch
nosso + outras customizações locais pré-existentes, não commitadas). Isso
significa: **o patch não sobrevive a um `git clean`/reclone** desse
diretório — documentar isso é obrigação de quem mexer nisso depois.

## Uso

```js
const { attachCrowsRevive } = require("./dist/src/index.js");

const revive = attachCrowsRevive({
  mp,
  log: (m) => console.log(`[CROWS_REVIVE] ${m}`),
  resolveCharacterId: (userId) => /* ... */ undefined,
  notify: (n) => {
    // n.event: "revive_downed" | "revive_life_update" | "revive_progress"
    //        | "revive_completed" | "revive_bleedout_death"
    // n.lifeRemaining / n.lifeMax presentes em downed/life_update
  },
});

revive.stop(); // shutdown/reload
```

Config por env (todas opcionais):

| Env | Config |
|---|---|
| `CROWS_REVIVE_DOWNED_ANIM` | `downedAnimEvent` |
| `CROWS_REVIVE_REVIVE_ANIM` | `reviveAnimEvent` |
| `CROWS_REVIVE_REVIVER_START_ANIM` | `reviverStartAnimEvent` |
| `CROWS_REVIVE_REVIVER_STOP_ANIM` | `reviverStopAnimEvent` |
| `CROWS_REVIVE_DOWNED_LIFE_MAX` | `downedLifeMax` (pool de vida — segundos E pontos de dano) |
| `CROWS_REVIVE_HOLD_SECONDS` | `reviveHoldSeconds` |
| `CROWS_REVIVE_HEALTH_FRACTION` | `reviveHealthFraction` |
| `CROWS_REVIVE_BLEEDOUT_FAIL_HEALTH_FRACTION` | `bleedoutFailHealthFraction` |
| `CROWS_REVIVE_DOWNED_HEALTH_FRACTION` | `downedHealthFraction` (o clamp, default 1%) |
| `CROWS_REVIVE_POLL_INTERVAL_MS` | `pollIntervalMs` |

## Próximos passos sugeridos

- **HUD**: a barra de vida já reflete a pool de downed via
  `HudService.updateVitals` — falta só validar visualmente no client se o
  React (`PlayerHud.tsx`) precisa de algum estado extra (ex.: cor
  diferente/ícone de "downed") pra deixar claro que não é HP normal.
- **Cancelamento por distância/desconexão do reanimador** —
  `cancelReviveAttempt` já existe, falta o gatilho.
