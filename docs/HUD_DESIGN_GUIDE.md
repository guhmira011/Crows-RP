# Guia visual — HUD Crows RP

## Marca

**CROWS RP** — fantasia medieval sombria.

## Paleta

- Preto `#0a0a0c`
- Cinza / prata `#9aa0a6` / `#c8cdd3`
- Dourado discreto `#b8974a`
- Painéis `rgba(8,8,10,0.55)` + borda fina prata

## Layout

| Canto | Conteúdo |
|-------|----------|
| SE | Marca + status conexão |
| SD | Nome, nível, profissão*, facção* |
| IE | Vida (+ fome se flag) |
| ID | Ouro + ping |

\* Ocultar se `null`.

## Regras

- Sem blur / backdrop-filter / box-shadow pesado
- Sem animações contínuas
- Sem estética GTA RP
- Sem assets proprietários de terceiros
- `uiScale` 0.75–1.5 (default 1.0)
- Safe area CSS: `--safe-top/right/bottom/left` (default 24px)
