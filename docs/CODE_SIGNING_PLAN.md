# Plano de assinatura de código (futuro)

Sem certificado Authenticode, o Windows SmartScreen pode alertar em instaladores novos.

## O que faremos depois

1. Adquirir certificado EV ou OV Code Signing.
2. Assinar o Setup e binários no pipeline (`signtool` / Azure Sign).
3. Publicar apenas artefatos assinados.

## O que não fazer

- Não desativar SmartScreen.
- Não pedir aos usuários para “ignorar sempre” avisos.
- Não inventar certificado autoassinado como solução de produção.
