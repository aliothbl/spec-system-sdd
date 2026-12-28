---
name: spec-desenvolver
description: Desenvolve o contrato da SPEC ativa, com subagentes em paralelo quando há tarefas independentes.
argument-hint: "[número da tarefa]"
disable-model-invocation: true
allowed-tools:
  - Bash(node scripts/specctl.mjs *)
  - PowerShell(node scripts/specctl.mjs *)
---

Desenvolvimento da SPEC ativa. $ARGUMENTS

Rode `node scripts/specctl.mjs status`: ele mostra o contrato, o que falta e, se houver tarefas, a onda da vez.

**Sem tarefas:** leia o que vai mudar, escreva testes e código do contrato inteiro, e rode `node scripts/specctl.mjs testar` uma vez no fim. Se a ferramenta avisou que haverá revisão independente, dispare o revisor em segundo plano assim que o código ficar de pé, e escreva os testes enquanto ele lê.

**Com tarefas:** siga as ondas. Onda com duas ou mais tarefas: um subagente por tarefa, todos na mesma mensagem, com o pedido curto que a ferramenta mostra. O recorte de cada um já traz regras, interfaces e limites; não repita isso no pedido. Quando voltarem, leia o diff (o relato não basta), faça a costura, rode `testar` e commite a onda.

Como escrever:

- Há mapa do código (`node scripts/specctl.mjs mapa`)? Abra só o trecho que vai mudar, pelas linhas dele, na hora de mudar. Termine um módulo, com os testes, antes de abrir o próximo.
- A menor mudança que cumpre o contrato inteiro. Reuse o que existe, siga o estilo do arquivo e não prepare terreno para o que ninguém pediu.
- Valide tudo antes do primeiro efeito, inclusive a entrada que falta ou vem com outro tipo. Operação recusada não deixa rastro.
- Função que não cabe numa tela se divide: conferir, calcular, aplicar. A curta fica inteira.
- Correção de erro: primeiro o teste que cita a regra e falha pelo motivo certo, depois a causa. Procure o mesmo erro nos vizinhos.
- O contrato estava errado ou incompleto? Corrija a linha e registre: `contrato --motivo "<por quê>"`. Linha a menos, só com a palavra do usuário.
- Surgiu decisão, armadilha ou caminho rejeitado que vale para a área? Anote na seção `## Memória` do `main.md` na hora, no formato `- area decisão nome-curto: ...`.
- Escolheu entre caminhos, tentou algo que falhou ou descobriu o que mudou o rumo? `node scripts/specctl.mjs anotar "tentativa: <o quê, e por que não serviu>"`, na mesma chamada do próximo comando. É a história da SPEC, e responde depois por que ficou assim.

Próxima etapa: `/spec-testar`.
