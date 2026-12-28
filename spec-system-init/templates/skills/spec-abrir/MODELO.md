---
name: spec-abrir
description: Abre uma SPEC para uma demanda e mostra o que o projeto já sabe sobre ela.
argument-hint: "<o que precisa ser feito>"
disable-model-invocation: true
effort: low
allowed-tools:
  - Bash(node scripts/specctl.mjs *)
  - PowerShell(node scripts/specctl.mjs *)
---

Abertura de SPEC para: $ARGUMENTS

1. Escolha o porte (critério no CLAUDE.md) e as áreas (mapa do início da sessão). Em dúvida sobre as áreas: `node scripts/specctl.mjs contexto "<assunto>"`.
2. `node scripts/specctl.mjs abrir "<título curto>" --porte P|M|G --areas a,b`. Área que ainda não existe leva `+` na frente. O pedido do usuário entra sozinho, com as palavras dele; se a saída disser que ficou em branco, preencha no `main.md`.
3. Se a demanda não cabe numa SPEC G (mais de umas 25 regras), proponha as fatias em vez de abrir uma SPEC gigante.

Pare aqui. Diga ao usuário, em poucas linhas: porte e por quê, regras existentes que a demanda toca, trabalho em outra branch que esbarra nela e o que precisa ser esclarecido no levantamento (`/spec-levantar`).
