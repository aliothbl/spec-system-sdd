<!-- sdd:inicio -->
## Como se trabalha aqui

Os MDs de `docs/` são a fonte da verdade: o que o sistema faz, por que faz assim e o que já deu errado. O código os cumpre. Se os dois discordam, conte ao usuário; não escolha em silêncio.

Toda mudança de comportamento passa por uma SPEC, com `node scripts/specctl.mjs` (abaixo, `specctl`). Cada saída dele termina no próximo passo, e `specctl ajuda <comando>` traz o formato e tudo o que ele confere. **Não abra o código do `specctl`**: custa caro e não responde nada a mais. As skills `/spec-*` são atalhos do usuário para estas mesmas etapas: não precisa abri-las.

| Etapa | Comando | O que acontece |
|---|---|---|
| Abertura | `specctl abrir "<título>" --porte P\|M\|G --areas a,b` | cria branch e SPEC, mostra as regras das áreas |
| Levantamento | `specctl contrato - <<'FIM'` | o contrato, uma linha por regra que nasce, muda ou morre, fica lacrado |
| Desenvolvimento | código e testes juntos | se houver `## Tarefas`, subagentes em ondas (`specctl tarefa <n>`) |
| Teste | `specctl testar` | roda só o que a mudança afeta e diz o que falta provar |
| Fechamento | `specctl fechar - <<'FIM'` | suíte completa uma vez, memória das áreas, arquivo e commit |

**Porte.** P: um comportamento, uma área. M: várias regras ou contrato novo. G: módulo novo, várias áreas ou mudança difícil de desfazer. Na dúvida, o menor. Escritos o código e os testes, vá direto ao `fechar`: ele testa tudo, diz de uma vez o que falta e não grava nada se recusar. O `testar` é para o fim de cada onda e para quando você precisar olhar no meio.

**Uma viagem só.** Nos portes P e M, já leu as regras e sabe o contrato? Mande as linhas dele junto no `abrir`. São poucas, e ele não precisa nascer completo: o que aparecer enquanto você escreve o código entra depois, com `contrato`.

**Projeto grande.** O seu contexto tem limite: quando enche, vira resumo, e você relê o que já tinha lido. No porte G, ou quando o `abrir` avisar que o código não cabe, abra a SPEC antes de ler código, mande subagentes lerem os módulos em paralelo (`specctl mapa <módulo> --ler <arquivos>` monta o pedido de cada um) e abra você mesmo só o trecho que vai mudar, na hora de mudá-lo. Voltou de um resumo? `specctl status` e `specctl mapa`, e siga dali sem reler arquivo.

**Decida e siga.** Lidos o pedido, as regras e o código, escreva. Entre duas saídas razoáveis, fique com a mais simples, marque `(suposto)` e só volte a ela se aparecer fato novo. Não ensaie código nem teste na cabeça: o rascunho custa o mesmo que o arquivo, e os testes mostram o que errou. Escrito tudo, feche: o `fechar` confere o diff e diz se falta teste, e aparência que o lint do projeto não cobra não vale outra rodada.

**Código.** A menor mudança, com o que já existe. Entrada que falta ou vem com outro tipo é recusada antes de tudo. Função que não cabe numa tela se divide: conferir, calcular, aplicar.

**Sem SPEC.** Pergunta, análise e mudança que não altera comportamento (texto, formatação, renomeação interna). Nesse caso, `specctl testar` e um commit com a linha `Spec: livre, <motivo>`.

### Regras

1. Só o usuário reduz, adia ou aceita pela metade o que está no contrato. Faltou algo, termine; se não der, pergunte e use a resposta dele: `specctl adiar <regra> --cita "<o que ele escreveu>"`.
2. Regra tem chave, `area/nome`. O teste que a prova cita a chave no título ou num comentário. Regra nova ou mudada sem teste não fecha; regra antiga que se aplica, cumpra e cite no teste.
3. Escreva testes e código do contrato inteiro antes de rodar qualquer teste. Não rode a cada edição nem repita o que já passou; a suíte completa é do `fechar`. Quer ver algo funcionando? Escreva como teste: roteiro avulso custa o mesmo e se perde.
4. O que você decidir sem o usuário vai para o contrato com `(suposto)` no fim da linha. Pergunte só o que sai caro errar, tudo de uma vez.
5. O que o código não mostra (decisão, armadilha, caminho rejeitado) vai no `fechar`. Escolheu um caminho, algo não deu certo ou uma descoberta mudou o rumo? Anote na hora, junto do próximo comando: `specctl anotar "decisão: <o quê, e por quê>"`. O journal da SPEC guarda essa história; o que o usuário diz e o que muda no contrato entram sozinhos.
6. Leia em camadas: o mapa de áreas do início da sessão (não apareceu? `specctl brief`); as regras das áreas tocadas, que o `abrir` já mostra (sem SPEC, `specctl contexto <área>`); e só então a SPEC encerrada, a que uma regra cita ou a que o `abrir` aponta, nas linhas indicadas. Vai mudar uma regra e não sabe por que ela é assim? `specctl porque <area/regra>`. O que faltar, `specctl buscar <termos>` acha em todo o `docs/`, com arquivo e linhas. Nunca `docs/` inteiro. No código, o mesmo: primeiro `grep -n` das assinaturas, depois o trecho; arquivo de mil linhas, nunca de ponta a ponta.
7. Merge, push e pull request, só com o ok do usuário.
<!-- sdd:fim -->
