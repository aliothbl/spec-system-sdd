# Demanda grande: do pedido ao desenho

Um documento só, o `main.md` da SPEC. O que antes eram PRD, techspec e lista de tarefas vira três seções que não se repetem: o contrato diz **o quê**, o desenho diz **como as peças se encaixam**, as tarefas dizem **quem mexe onde**.

## 1. Fatie antes de detalhar

Uma SPEC G é o que uma pessoa consegue revisar de uma vez: até umas 25 linhas de contrato e 10 tarefas. Passou disso, corte em fatias verticais, cada uma entregando algo que já se usa. Guarde todas num programa, na ordem, e abra a primeira:

```
node scripts/specctl.mjs save <slug> --program <nome> --order 2 --depends <slug-anterior> - <<'FIM'
o que esta fatia entrega, para quem, e o que o pedido diz sobre ela
FIM
```

O programa é um arquivo curto, `docs/programs/<nome>.md`, que a ferramenta mantém em dia: o que fechou, o que falta e o que cada fatia espera. Escreva nele, acima da lista, o objetivo e as decisões que valem para todas. Para saber o que vem depois, leia esse arquivo ou o `status`, não as demandas.

## 2. Entenda o problema

Responda antes de pensar em solução: para quem é, o que muda no dia da pessoa, que número mostra que deu certo, o que ela poderia esperar e não vai ter. As respostas viram linhas de contrato e a seção `## Fora`.

Regra que vem de fora (lei, norma, meio de pagamento, API de terceiros): confirme na fonte oficial, na versão em uso, e cite a fonte na linha do contrato. Biblioteca que você não domina: leia a documentação da versão instalada antes de desenhar em cima dela.

## 3. Mapeie o código antes de desenhar

Medido num projeto de 1,4 milhão de linhas, sem esta etapa: o contexto encheu a cada 10 minutos, e 60% do código lido já tinha sido lido antes. O mapa evita isso. Ele fica na pasta da SPEC, para você, para quem fizer as tarefas e para a próxima demanda.

1. Ache os módulos sem ler arquivo inteiro: os trechos que o `open` apontou, `grep -rln` dos nomes do pedido, `wc -l` dos candidatos.
2. Um subagente por módulo, com uns 3 a 8 mil linhas cada, todos na mesma mensagem; 3 costumam bastar. O pedido de cada um é uma linha, sem perguntas suas a mais: "Na pasta <projeto>, rode `node scripts/specctl.mjs map <módulo> --read <arquivos>` e siga o que ele disser." Medido: com oito perguntas acrescentadas, cada leitor leu sete vezes o que recebeu, e os cinco juntos custaram mais que o resto do levantamento.
3. Enquanto eles leem, não leia os mesmos arquivos: adiante o contrato com o que o pedido já diz.
4. `node scripts/specctl.mjs map` mostra todos. Faltou uma resposta? Pergunte a quem leu, ou abra só o trecho.

Projeto pequeno, em que o código da demanda cabe com folga no seu contexto: pule esta etapa e leia você mesmo.

## 4. Desenho (até umas 60 linhas)

- **Módulos:** o que entra, o que muda, o que se reaproveita.
- **Interfaces:** a assinatura exata de cada função, rota ou evento que outra tarefa vai usar, com entrada, saída e erros. É isso que permite trabalhar em paralelo sem retrabalho.
- **Dados:** campos e índices novos, migração, como voltar atrás, o que acontece com o que já existe.
- **Entrada em produção:** ordem, e o que vê quem está usando durante a troca.
- **Riscos:** o que pode dar errado, como se percebe, o que se faz.
- **Caminhos que perderam:** uma linha cada, com o motivo. Vão para a memória no fechamento.

## 5. Tarefas

`- T2 título | arquivos: src/a.js, test/a.test.js | regras: area/x, area/y | depende: T1`

- Cada tarefa cumpre regras inteiras e traz os testes delas. Quem escreve o código escreve o teste.
- T1 costuma ser o que as outras usam: tipos, contratos, esqueleto. Faça você mesmo, commite e só então dispare as outras.
- Tarefas da mesma onda não dividem arquivo; a ferramenta separa as que dividirem. O arquivo que todas tocariam (rotas, registro de módulos) fica numa tarefa final de costura, sua.
- Linguagem compilada: uma tarefa por pacote. Duas no mesmo pacote compilam juntas, e o arquivo pela metade de uma para a outra.
- Paralelo só compensa com tarefa grande, porque cada subagente relê regras e código antes de escrever. Medido: três tarefas de umas 300 linhas, contando os testes, demoraram mais em ondas do que em sequência, e gastaram mais. Divida a partir de 3 tarefas independentes de umas 500 linhas ou mais, ou quando o código não couber inteiro no seu contexto. Fora disso, não escreva `## Tarefas`: siga em sequência, um módulo por vez, com os testes dele, antes de abrir o código do próximo.
- Quem recebe uma tarefa recebe junto o que o mapa diz sobre os arquivos dela.

## 6. Leitor de fora, quando o pedido era vago

Se o contrato nasceu mais das suas suposições do que do pedido, peça antes de lacrar que um subagente leia só o `main.md` e responda em 10 linhas: o que dá para entender de dois jeitos, e o que falta para começar. Pedido já detalhado não precisa disso.
