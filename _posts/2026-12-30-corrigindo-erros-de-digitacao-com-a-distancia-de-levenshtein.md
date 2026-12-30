---
layout: post
title: Corrigindo erros de digitação com a distância de Levenshtein
categories:
    - Estruturas de dados
    - Algoritmos
    - JavaScript
description: O que é a distância de Levenshtein, por que contar a troca de duas letras vizinhas como um erro só e como a busca do catálogo corrige erros de digitação no navegador.
image: /public/images/2026-12-30/distancia.jpg
cover: /public/images/2026-12-30/distancia.jpg
cover_small: /public/images/2026-12-30/distancia-800.jpg
cover_credit: Foto de <a href="https://unsplash.com/@jcyapsf">Jessica Yap</a> no Unsplash
---

## Introdução

No [artigo anterior]({{ site.baseurl }}/busca-por-texto-em-um-site-estatico-com-roaring-bitmaps/) vimos como o catálogo de 100.000 carros faz busca por texto em um site estático: cada palavra do vocabulário tem um Roaring bitmap, e a busca é uma combinação de `AND` e `OR` entre esses bitmaps. Isso funciona quando a pessoa digita uma palavra que existe. Mas quem digita rápido escreve "porshe", "volkswagn" ou "adui", e nenhuma dessas palavras está no vocabulário.

Neste artigo vamos ver como a busca encontra a palavra certa mesmo com erro. Para isso precisamos de uma forma de medir o quanto duas palavras são parecidas, e é aí que entra a **distância de Levenshtein**, com um ajuste para um dos erros mais comuns de quem digita: trocar duas letras vizinhas de lugar.

O site de demonstração está em [static-motors.johnowl.com](https://static-motors.johnowl.com).

## O que é distância de edição

A distância de edição entre duas palavras é o menor número de operações necessárias para transformar uma na outra. A distância de Levenshtein, proposta por Vladimir Levenshtein em 1965, aceita três operações, e cada uma custa 1:

- **inserção** de uma letra: "porshe" → "porsche" (insere o "c");
- **remoção** de uma letra: "golff" → "golf" (remove um "f");
- **substituição** de uma letra por outra: "golv" → "golf" (troca "v" por "f").

Então a distância entre "porshe" e "porsche" é 1, e entre "volkswagn" e "volkswagen" também é 1. Quanto menor a distância, mais parecidas são as palavras. Palavras iguais têm distância 0.

## Como calcular

Testar todas as combinações de operações seria caro demais. O truque é calcular a distância aos poucos, usando a distância entre os **começos** das duas palavras. Montamos uma tabela em que a linha `i` representa as primeiras `i` letras da palavra digitada e a coluna `j` as primeiras `j` letras da palavra do vocabulário. Cada célula guarda a distância entre esses dois começos.

A primeira linha e a primeira coluna são fáceis: transformar uma palavra vazia em uma palavra de `j` letras custa `j` inserções, e o contrário custa `i` remoções. Cada uma das outras células é o menor entre três caminhos:

- a célula de **cima** + 1: remover a letra da palavra digitada;
- a célula da **esquerda** + 1: inserir a letra da palavra do vocabulário;
- a célula da **diagonal** + 0 se as duas letras forem iguais, ou + 1 se forem diferentes (substituição).

Veja a tabela para "adui", digitado no lugar de "audi":

|       | ""  | a | u | d | i |
|-------|-----|---|---|---|---|
| ""    | 0   | 1 | 2 | 3 | 4 |
| **a** | 1   | 0 | 1 | 2 | 3 |
| **d** | 2   | 1 | 1 | 1 | 2 |
| **u** | 3   | 2 | 1 | 2 | 2 |
| **i** | 4   | 3 | 2 | 2 | **2** |

A resposta fica na última célula: a distância de Levenshtein entre "adui" e "audi" é **2**. As duas palavras têm as mesmas letras, mas para o Levenshtein o "d" e o "u" estão errados e cada um precisa de uma substituição.

## Trocar duas letras vizinhas

Esse resultado não combina com a forma como as pessoas erram. Quem digitou "adui" não errou duas letras: apertou as teclas certas na ordem errada. O mesmo vale para "porshce" (distância 2 de "porsche") e "bwm" (distância 2 de "bmw").

Por isso a busca usa uma variação que aceita uma quarta operação, também com custo 1:

- **transposição** de duas letras vizinhas: "adui" → "audi" (troca "d" e "u" de lugar).

Na tabela, isso vira mais um caminho possível para cada célula: se as duas últimas letras dos começos são as mesmas, só que invertidas, podemos vir da célula **duas linhas acima e duas colunas à esquerda** + 1. Com essa regra, a distância entre "adui" e "audi" cai para 1, igual a qualquer outro erro de uma letra.

Essa variação tem um nome comprido: **Optimal String Alignment** (OSA). Ela é uma versão simplificada da distância de Damerau-Levenshtein. A diferença é que a OSA não deixa editar de novo um trecho que já foi transposto. Por exemplo, para transformar "ca" em "abc", a Damerau-Levenshtein completa faz "ca" → "ac" → "abc" e encontra distância 2, enquanto a OSA não pode inserir o "b" entre duas letras que acabou de trocar e encontra 3. Para erros de digitação essa diferença quase nunca aparece, e a OSA é bem mais simples de implementar.

## O código

O código é curto, mas pode parecer complexo à primeira vista. Ele só aplica o que vimos em [Como calcular](#como-calcular): cada célula é o menor valor entre cima + 1, esquerda + 1 e diagonal + custo, com a transposição como quarto caminho. A implementação fica em `src/text.js`. Em vez de guardar a tabela inteira, ela guarda só as linhas de que precisa: a linha atual, a anterior e a de duas linhas atrás, que é usada pela transposição.

```js
/**
 * Optimal string alignment distance (Levenshtein + adjacent transpositions),
 * giving up early once it is certainly above `max`.
 */
export function editDistance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev2 = null;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        v = Math.min(v, prev2[j - 2] + 1);
      }
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    prev2 = prev;
    prev = cur;
  }
  return prev[b.length];
}
```

A linha do `Math.min` com três valores é o Levenshtein: cima, esquerda e diagonal. O `if` logo abaixo é a transposição.

O parâmetro `max` é o que deixa a função rápida. Como a busca só aceita palavras com poucos erros, ela pode desistir cedo de duas formas:

1. se as palavras têm tamanhos muito diferentes, a distância é no mínimo essa diferença, então nem vale começar;
2. se o menor valor de uma linha inteira já passou do limite, nenhuma célula das próximas linhas pode ficar abaixo dele, porque os valores nunca diminuem ao descer na tabela.

Na prática, a maioria das palavras do vocabulário é descartada nas primeiras letras.

## Quantos erros aceitar

Aceitar um erro em uma palavra curta muda demais o sentido: em uma palavra de 3 letras, um erro já é um terço dela, e "kia" está a uma letra de "kit" e de "via". Por isso a tolerância depende do tamanho da palavra digitada:

```js
/** Edits allowed for a typo, by token length. */
export function maxEdits(length) {
  return length < 4 ? 0 : length < 8 ? 1 : 2;
}
```

Palavras com até 3 letras precisam estar certas, de 4 a 7 letras aceitam um erro, e a partir de 8 letras aceitam dois.

## Procurando no vocabulário

A correção só entra quando a palavra não existe no vocabulário, nem inteira nem como começo de outra palavra. Nesse caso, a busca calcula a distância entre a palavra digitada e cada palavra do vocabulário, e fica com as que tiveram a **menor** distância encontrada. Se "volkswagn" está a 1 de "volkswagen" e a 2 de alguma outra palavra, só "volkswagen" entra.

Enquanto a pessoa ainda está digitando, a última palavra é comparada também com o começo das palavras maiores. Assim "porshc" encontra "porsche": ela é comparada com "porsch", as 6 primeiras letras de "porsche", e as duas estão a uma transposição de distância.

Se mais de uma palavra empatar, todas entram na busca, unidas com `OR`, como já acontecia com os prefixos no artigo anterior. Para mostrar a correção para a pessoa, usamos a palavra que aparece em mais carros. A caixa de busca oferece "Search “porsche 911”", com a observação de que ela digitou "porshe 911".

## Os números

Tempos medidos no catálogo de 100.000 carros, em um MacBook com Node 20, sem cache entre as execuções:

| Busca | Resultados | Observação | p50 |
|---|---|---|---|
| volkswagn | 11.518 | corrigido para "volkswagen" | 2,35 ms |
| porshe 911 | 197 | corrigido para "porsche 911" | 0,69 ms |

## Os desafios

### Palavras curtas não são corrigidas

Com a regra atual, "bwm" não vira "bmw", porque palavras de até 3 letras não aceitam erros. Para marcas curtas, uma lista de correções conhecidas resolveria melhor do que aumentar a tolerância.

### O teclado não conta

Para a distância, trocar "o" por "p" custa o mesmo que trocar "o" por "z". Num teclado, "o" e "p" são vizinhos e o primeiro erro é muito mais provável. Dar custos menores para teclas próximas deixaria as correções mais precisas.

### O tamanho do vocabulário

O catálogo de demonstração tem dados sintéticos e um vocabulário de 801 palavras, e comparar a palavra digitada com todas elas é barato. Um catálogo real, com descrições escritas por pessoas, teria dezenas de milhares de palavras, e essa comparação deixaria de ser barata. Existem estruturas feitas para isso, como índices de n-gramas, BK-trees e autômatos de Levenshtein, que encontram as palavras próximas sem comparar com o vocabulário inteiro. Ficou para o futuro.

## Conclusão

A distância de Levenshtein mede quantas inserções, remoções e substituições separam duas palavras, e pode ser calculada com uma tabela em que cada célula depende só das vizinhas. Somando a transposição de letras vizinhas, que é um dos erros mais comuns de quem digita, "adui" passa a ficar a um erro de "audi", como deveria. Com um limite de erros por tamanho de palavra e a desistência antecipada, a correção cabe em poucos milissegundos no navegador, sem backend.

No próximo artigo vamos ver a ordenação: como mostrar os mais baratos ou os mais potentes primeiro, se bitmaps não sabem nada de ordem.
