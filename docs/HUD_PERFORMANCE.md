# Performance do HUD

## Metas

- Sem update React por frame
- Nenhum intervalo < 100 ms (health poll = 200 ms)
- Ping a cada 5 s
- Evitar filtros CSS pesados, blur, sombras grandes, animações infinitas

## Diagnóstico (somente DEV)

Contador em `import.meta.env.DEV`: events / gold / ping.

## FPS

Medir in-game (checklist `HUD_LOCAL_TEST.md`):

1. Baseline sem plugin `crows-ui-client.js`
2. Com HUD ligado
3. Comparar média em área idêntica (Whiterun exterior, etc.)

Impacto esperado: baixo (UI DOM estática + updates event-driven).
