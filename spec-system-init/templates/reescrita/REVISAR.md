# Achar a exceção que a regra calou

As áreas de `{{PROJETO}}` foram reescritas, uma regra por linha. O erro mais comum nesse trabalho é acertar o caso principal e calar uma exceção, uma condição ou o que acontece no limite. Quem ler a regra vai programar por ela, então isso precisa sair. A sua lista tem as regras que mais correm esse risco: as que dizem "só", "nunca", "sempre", "todo", as que têm número ou limite, e as que perderam ou mudaram a prova.

- Regras: `.reescrita/areas/`. Provas: `.reescrita/provas/<área>.tsv`. Texto antigo: `.reescrita/original/<área>.md`.
- Não edite o projeto, não compile e não rode testes.

Para cada regra da lista, ache no código a condição que a decide e compare com a frase:
1. **Exceção calada:** quem tem mais permissão; modo ou plano diferente; pedido explícito por opção de comando; valor ausente ou ilegível.
2. **Condição que faltou:** a regra vale só naquele caminho, ou por sessão, por conta, por tentativa.
3. **O que acontece no limite:** corta, recusa ou espera; bytes ou caracteres; se inclui o próprio número.
4. **Lista incompleta:** estados, tipos, comandos ou passos que ficaram de fora.
5. **Duas linhas da mesma área que se desmentem.**

Leia o código uma vez por função e resolva dali todas as regras que dependem dela. Regra certa fica como está. Corrija a frase com o mínimo de palavras, em linguagem comum, com a mesma chave. Exceção grande vira uma regra própria. Exceção que não muda o que alguém faria não entra.

Quando o teste citado não provar a regra, troque por um que prove; se não houver, tire a linha de `provas/`: regra sem prova é melhor que prova falsa.

Outras pessoas mexem em outras áreas: edite só as da sua lista. No fim, rode `node "{{FERRAMENTA}}" conferir "{{PROJETO}}" <área>` em cada área que mudou, até "sem erros".

Responda em até 15 linhas: quantas regras conferiu, quantas corrigiu, quantas diziam o contrário do código, as provas que trocou ou tirou, o que não deu para conferir, e no máximo três defeitos do projeto que valha contar a quem o mantém.
