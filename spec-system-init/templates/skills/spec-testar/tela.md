# Conferir uma mudança de tela

Teste automático prova a regra; a tela também precisa ser vista. Use o navegador disponível (navegador do app, Playwright ou Chrome) com a aplicação de pé, uma vez, depois que os testes passarem.

1. **Caminho principal** de ponta a ponta, como o usuário faria, com dados parecidos com os reais.
2. **Estados:** vazio, carregando, erro do servidor, sucesso, lista longa, texto comprido.
3. **Entrada ruim:** campo vazio, valor no limite, clique duplo no envio, voltar no meio.
4. **Larguras:** 375 e 1280 px. Nada cortado, sobreposto ou rolando para o lado.
5. **Acessibilidade:** tudo alcançável por teclado, foco visível, campo com rótulo, contraste legível, erro anunciado em texto e não só em cor.
6. **Console e rede:** sem erro e sem chamada repetida.

Achou defeito, corrija antes de registrar. Depois, uma linha por entrega manual do contrato, contando o que viu:

```
node scripts/specctl.mjs provar <entrega> "375 e 1280 px: criei, editei e apaguei; vazio e erro 500 mostram mensagem; teclado ok"
```

Fluxo que não pode quebrar de novo merece um teste e2e, que roda só na suíte completa.
