# Self-hosted runner (produção)

## Princípios

- Rodar como usuário dedicado **não-root** (ex.: `github-runner`).
- Labels: `self-hosted`, `linux`, `x64`, `crows-production`.
- **Não** executar workflows de PRs de forks neste runner.
- Operações privilegiadas só via `sudo` mínimo para `deploy-production.sh`.

## Instalação (resumo)

1. Bootstrap do Crows RP já concluído.
2. Crie usuário:

```bash
sudo useradd --system --create-home --shell /bin/bash github-runner
sudo usermod -aG docker github-runner
```

3. Em https://github.com/LucasMagnoSP/Crows-RP/settings/actions/runners adicione runner Linux x64.
4. Extraia em `/opt/crows-rp/runner` e configure com as labels acima.
5. Instale o serviço **sem** root:

```bash
sudo ./svc.sh install github-runner
sudo ./svc.sh start
```

## sudoers mínimo (exemplo)

```text
github-runner ALL=(root) NOPASSWD: /opt/crows-rp/current/scripts/deploy-production.sh, /opt/crows-rp/releases/*/scripts/deploy-production.sh
```

Ajuste paths conforme política do host.

## Environment GitHub

Crie Environment `production` com required reviewers.

## O que o runner NÃO deve fazer

- `upload-artifact` de SkyMP/Skyrim/runtime
- Imprimir secrets
- Checkout de PRs externos não confiáveis
