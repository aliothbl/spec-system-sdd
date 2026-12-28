---
name: spec-testar
description: Testa e revisa a SPEC ativa até cada linha do contrato ter prova.
argument-hint: "[arquivos de teste]"
disable-model-invocation: true
allowed-tools:
  - Bash(node scripts/specctl.mjs *)
  - PowerShell(node scripts/specctl.mjs *)
---

Teste da SPEC ativa. $ARGUMENTS

`node scripts/specctl.mjs testar` escolhe o que rodar: provas do contrato, testes das áreas tocadas, testes alterados, tipos e lint ao mesmo tempo. Ele diz o que falta provar.

- **Falhou:** leia a falha até o fim, ache a causa, corrija tudo o que ela explica e só então rode de novo. Mesma falha duas vezes seguidas: pare de tentar variações e reduza a um caso mínimo.
- **Instável:** a ferramenta roda sozinho o que falhou, e diz quando o teste é instável e já existia antes da SPEC. Siga adiante: ele fica registrado no fechamento, e consertá-lo é outra demanda.
- **Falta prova:** escreva o teste. Ele precisa quebrar se alguém violar a regra, e exercitar os limites que ela cita: último instante válido e primeiro inválido, zero, vazio, repetido, ordem trocada, contagem que atravessa mudança de estado, falha no meio. Toda recusa confere que nada mudou.
- **Teste que atrapalha** não se desliga nem se afrouxa. Se ele prova uma regra que mudou, a regra muda no contrato e o teste acompanha.
- **Mudança de tela:** siga [tela.md](tela.md).
- **Revisão independente:** quando a ferramenta pedir, e o revisor ainda não estiver rodando, dispare o subagente `spec-revisor`. Achado que veio com o caso rodado se corrige direto; o que veio só de leitura, confirme no código antes. O que não procede se responde com o motivo.

Não rode a suíte completa aqui: ela é do fechamento. Próxima etapa: `/spec-fechar`.
