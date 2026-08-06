# Threat Model — Especificação v2

> Documento canônico (não existia versão v1 em arquivo). Alinhado a
> [AUTH_ARCHITECTURE_V2.md](AUTH_ARCHITECTURE_V2.md).

## Premissa

**O cliente não é confiável.** Launcher, cliente SkyMP e qualquer coisa na máquina do
jogador podem ser alterados. O cliente envia intenções; a autoridade é
API + PostgreSQL + servidor SkyMP (via Adapter).

## Ameaças e mitigações

### 1. Cliente alterado

Cliente modificado envia `profileId`, dinheiro, posição ou aparência arbitrários.

- Servidor com `offlineMode: false`: `gameData.profileId` do cliente é **ignorado** —
  a identidade vem do Game Ticket consumido pelo Adapter.
- `profileId` autoritativo sai do mapeamento `engine_profiles` do backend.
- Campos autoritativos (dinheiro, nível, permissões...) nunca são aceitos do cliente.
- Fase 8: validators de movimento/pacote/combate no Adapter.

### 2. Ticket roubado

Malware ou leitura do arquivo provisório captura o ticket antes do uso.

- TTL 30–60 s reduz a janela.
- Uso único: se o ladrão usar primeiro, o jogador legítimo falha e o evento
  `ticket_invalid`/`TICKET_ALREADY_USED` fica na auditoria (sinal de comprometimento).
- Vinculado a `serverId`: inútil em outro servidor.
- Arquivo one-shot com permissões restritas, apagado após leitura
  ([GAME_TICKET_FLOW.md](GAME_TICKET_FLOW.md)); canal em memória planejado.

### 3. Replay

Reenvio do mesmo ticket após consumo.

- Consumo atômico (`GETDEL` / `UPDATE ... RETURNING`) — segunda tentativa sempre falha.
- Registro permanente com `consumed_at` para forense.

### 4. Credential stuffing

Listas de credenciais vazadas testadas contra o login.

- Rate limit por IP e por conta (Redis).
- `INVALID_CREDENTIALS` genérico (não confirma existência de conta).
- `failed_login_attempts` + `locked_until` (lock temporário, sem ban permanente por IP).
- Argon2id encarece verificação em massa.

### 5. Brute force

Força bruta de senha ou de ticket.

- Senha: mínimo 10 caracteres + Argon2id + rate limit + lock progressivo.
- Ticket: 32 bytes CSPRNG (256 bits) — busca inviável dentro do TTL; emissão também é
  rate-limited.

### 6. profileId adulterado

Cliente tenta escolher o personagem enviando outro `profileId`.

- Caminho offline (que confiaria no valor) não é usado em produção.
- O valor enviado não participa da decisão: o Adapter resolve o `profileId` a partir do
  ticket → `characterId` → `engine_profiles`.
- `mp.onLoginAttempt` rejeita profiles sem mapeamento válido.

### 7. Sessão reutilizada

Refresh token vazado ou reusado.

- Rotação obrigatória: cada refresh gera novo par e revoga o anterior.
- Reuso de refresh revogado ⇒ revogação da Refresh Session inteira + auditoria
  `refresh_reuse_detected`.
- Tokens armazenados só como hash; no launcher, refresh protegido por DPAPI, access só
  em memória.

### 8. Servidor falso

Servidor SkyMP não autorizado tenta consumir tickets.

- Internal API exige `X-Service-Key` (env `GAME_SERVER_SERVICE_KEY`) + allowlist de
  rede + HTTPS fora de localhost.
- Ticket vinculado a `serverId`: consumo por servidor errado ⇒
  `SERVER_NOT_AUTHORIZED`.
- Chave de serviço nunca no cliente/launcher; rotação planejada.

### 9. API indisponível

Backend fora do ar durante login de jogo.

- Adapter opera **fail-closed**: sem confirmação da API, nada de spawn
  (`loginFailedSessionNotFound`).
- Timeouts curtos e sem retry infinito no caminho de auth.
- `/ready` monitora PostgreSQL e Redis para detecção precoce.

### 10. Vazamento de logs

Logs contendo segredos expostos.

- Proibido logar: senha, access/refresh completos, ticket completo, chave de serviço.
- Permitido: primeiros caracteres de um **hash**, apenas para diagnóstico.
- IP e user-agent registrados apenas como hash.
- Launcher já mascara argumentos sensíveis (`SensitiveArgumentMasker`).

### 11. Acesso direto ao banco

Atacante lê o PostgreSQL.

- Senhas: Argon2id (custo alto de quebra).
- Tokens/tickets: apenas SHA-256 — valores originais irrecuperáveis.
- Presença/posições em tempo real nem existem no banco (Redis, efêmero).
- Connection string apenas em variável de ambiente do backend; nunca no cliente.

## Resíduos aceitos nesta fase

| Risco residual | Justificativa |
|----------------|---------------|
| Ticket em arquivo local por segundos | Canal provisório documentado; TTL curto + one-shot; substituição planejada (Fase 3+) |
| Sem MFA | Estrutura de elevation pronta; MFA completo ainda não — ver [ADMIN_ELEVATION.md](ADMIN_ELEVATION.md) |
| Sem anti-cheat ativo | Interfaces reservadas — Fase 8 |
| Service key estática | Rotação planejada; escopo local nesta fase |
