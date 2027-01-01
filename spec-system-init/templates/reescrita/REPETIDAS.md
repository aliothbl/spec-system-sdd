# Tirar regras repetidas entre áreas

As áreas de `{{PROJETO}}` foram reescritas por várias pessoas ao mesmo tempo, uma regra por linha, e algumas regras ficaram em duas áreas. Na forma certa, cada regra mora numa área só: a dona do código que a cumpre.

- `.reescrita/pares.txt`: os pares parecidos, do mais ao menos (o número é quanto das palavras coincide). Os de cima quase sempre são repetição; os de baixo, regras diferentes sobre assuntos vizinhos. Julgue pelo sentido.
- `.reescrita/areas/`, `provas/` e `destinos/`: o que você edita. O código, só para decidir onde a regra mora ou qual versão está certa.

Para cada par que é a mesma regra:
1. Escolha a casa: a área cujos "Arquivos principais" contêm o código que a cumpre. Na dúvida, a mais específica.
2. Junte na casa o que só a outra dizia (número, limite, exceção, SPEC de origem), numa frase curta, e tire a linha da outra área.
3. Leve as provas da retirada para a casa, sem repetir. Nos destinos da área que perdeu a regra, tire a chave (se era a única, ponha `-`); a casa do trecho fica como está.

Se uma versão desmente a outra, confira no código, deixe só a certa e anote. Regra que cada lado vê do seu ângulo (quem chama e quem cumpre) pode ficar nas duas, se cada uma diz algo que a outra não diz.

No fim, rode `node "{{FERRAMENTA}}" conferir "{{PROJETO}}" <área>` nas áreas que mudou, até "sem erros". Responda em até 12 linhas: quantos pares eram a mesma regra, quantas linhas saíram, contradições achadas e como resolveu.
