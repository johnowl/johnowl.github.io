---
layout: post
title: Busca por texto em um site estático com Roaring bitmaps
categories:
    - Estruturas de dados
    - Performance
    - JavaScript
description: Como o catálogo de 100.000 carros faz busca por texto no navegador, sem backend, usando um índice invertido de Roaring bitmaps.
image: /public/images/2026-12-23/lupa.jpg
cover: /public/images/2026-12-23/lupa.jpg
cover_small: /public/images/2026-12-23/lupa-800.jpg
cover_credit: Foto de <a href="https://unsplash.com/photos/d9ILr-dbEdg">Agence Olloweb</a> no Unsplash
---

## Introdução

No [primeiro artigo]({{ site.baseurl }}/filtros-em-um-site-estatico-com-roaring-bitmaps/) vimos como um catálogo de 100.000 carros consegue ter filtros e contagens de facetas em um site 100% estático, usando Roaring bitmaps no navegador. Cada valor de cada faceta vira um bitmap com os ids dos carros, e filtrar vira uma combinação de `AND` e `OR` entre bitmaps.

Neste artigo vamos ver a segunda peça: a busca por texto. A pessoa digita "golf tdi" ou "<span style="white-space:nowrap">c-hr</span>" e o site encontra os carros, sugere filtros enquanto ela digita e combina tudo com os filtros que já estão marcados. Sem backend.

O site de demonstração está em [static-motors.johnowl.com](https://static-motors.johnowl.com).

## Um índice invertido de palavras

A ideia é a mesma de qualquer motor de busca: um **índice invertido**. Para cada palavra, a lista dos documentos em que ela aparece. A diferença é que a lista é um Roaring bitmap, exatamente como nos filtros. Assim, o resultado de uma busca é só mais um bitmap, que entra no mesmo `AND` dos filtros.

No build, o título e a versão de cada carro são quebrados em palavras, e cada palavra recebe um bitmap. Uma consulta com várias palavras é a interseção dos bitmaps de cada palavra: "golf tdi" são os carros que têm "golf" **e** "tdi".

## Normalizar antes de indexar

Para "Škoda" encontrar "skoda" e "Citroën" encontrar "citroen", o texto é normalizado do mesmo jeito no build e na consulta. O arquivo `src/text.js` é usado nos dois lados, justamente para isso:

```js
/** Lowercase, strip accents (Škoda → skoda, Citroën → citroen). */
export function normalize(text) {
  return String(text)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/ß/g, "ss")
    .replace(/[øœæ]/g, (c) => ({ ø: "o", œ: "oe", æ: "ae" })[c]);
}
```

Nomes de carros têm muita pontuação: "C-HR", "ID.3", "2.0 TDI". A pessoa pode digitar "chr", "c-hr" ou "c hr". Para cobrir todos os casos, cada palavra com pontuação gera as partes **e** a forma junta:

```js
/**
 * "C-HR" → c, hr, chr · "ID.3" → id, 3, id3 · "2.0" → 2, 0, 20.
 */
export function indexTokens(text) {
  const out = new Set();
  for (const word of normalize(text).split(/\s+/)) {
    const parts = word.split(/[^a-z0-9]+/).filter(Boolean);
    for (const p of parts) out.add(p);
    if (parts.length > 1) out.add(parts.join(""));
  }
  return [...out];
}
```

## Reaproveitando os bitmaps das facetas

Boa parte do que as pessoas digitam já é valor de faceta: "bmw", "diesel", "automático", "golf". Esses carros já têm um bitmap no índice dos filtros. Por isso, no arquivo de busca, uma palavra pode apontar para bitmaps de facetas (as `refs`) além da sua própria lista (os `posts`), que só existe para o texto livre, como a versão "Highline". O bitmap de uma palavra é a união dessas partes, calculada uma vez e guardada em cache:

```js
termBitmap(i) {
  const s = this.search;
  let bm = s.cache.get(i);
  if (!bm) {
    const parts = [];
    const refs = s.refs[i];
    for (let k = 0; k < refs.length; k += 2) parts.push(this.facets[refs[k]].values[refs[k + 1]].bitmap);
    if (s.posts[i] >= 0) parts.push(RoaringBitmap.deserialize(s.buffer, s.base + s.posts[i]));
    bm = RoaringBitmap.orMany(parts);
    s.cache.set(i, bm);
  }
  return bm;
}
```

Isso evita guardar duas vezes os mesmos ids e deixa o arquivo de busca menor.

## Enquanto a pessoa digita

Quem está digitando "volks" ainda não terminou a palavra. Por isso a última palavra da consulta é tratada como **prefixo**, a não ser que a consulta termine com espaço. Como o vocabulário é guardado em ordem alfabética, achar todas as palavras que começam com "volks" é uma busca binária seguida de uma varredura curta:

```js
let lo = 0;
let hi = terms.length;
while (lo < hi) {
  const m = (lo + hi) >>> 1;
  if (terms[m] < token) lo = m + 1;
  else hi = m;
}
for (let j = lo; j < terms.length && terms[j].startsWith(token); j++) found.set(j, 2);
```

Cada palavra da consulta pode então representar várias palavras do vocabulário. A regra final é: `OR` entre as palavras que cada termo digitado representa, e `AND` entre os termos digitados.

## E quando a palavra não existe?

Se uma palavra não existe no vocabulário nem como prefixo, ainda resta uma chance: ela pode ter um erro de digitação, como "porshe" no lugar de "porsche". A correção usa uma medida chamada distância de edição e merece um artigo só para ela, que é o próximo da série. Por enquanto, basta saber que ela devolve as palavras do vocabulário mais parecidas com a digitada, e essas palavras entram na busca com o mesmo `OR` dos prefixos.

## Palavras desconhecidas não zeram a busca

Um detalhe que só apareceu com uso real: alguém procurou "golf gti", e o catálogo não tinha nenhum carro com "gti" na descrição. Com a regra do `AND`, o resultado era zero carros, e parecia que o site estava quebrado.

A regra agora é: uma palavra que não existe de jeito nenhum (nem exata, nem prefixo, nem com correção) é deixada de fora, e a página avisa: "No listing mentions “gti”, so it was left out: showing results for “golf”." Assim "golf gti" mostra os 2.005 Golf em vez de uma página vazia. Se **todas** as palavras forem desconhecidas, aí sim o resultado é vazio.

## Sugestões que viram filtros

Enquanto a pessoa digita, a caixa de busca sugere valores de facetas que combinam com o texto, em uma seção "Add a filter", já com a contagem considerando os filtros marcados. Digitando "porsch", aparecem a marca Porsche (759), o modelo Porsche 911 (197) e o modelo Porsche Cayenne (176). Escolher uma sugestão marca o filtro correspondente em vez de fazer uma busca por texto, o que é mais preciso. Quando o texto é um nome exato ("vw") ou foi corrigido de um erro de digitação, a sugestão de filtro já vem pré-selecionada.

A contagem de cada sugestão é o mesmo `andCardinality` das facetas, contra o resultado atual sem a própria faceta.

## Os números

Tempos medidos no catálogo de 100.000 carros, em um MacBook com Node 20, sem cache entre as execuções:

| Busca | Resultados | Observação | p50 |
|---|---|---|---|
| golf | 2.005 | | 1,75 ms |
| vw golf tdi | 516 | "vw" é sinônimo de volkswagen | 0,83 ms |
| 2.0 tdi highline | 270 | | 0,66 ms |
| c-hr | 492 | | 0,80 ms |
| golf gti | 2.005 | "gti" ignorado | 1,81 ms |
| sugestões para "porsch" | 4 sugestões | | 0,10 ms |

O arquivo de busca (`search/index.bin`) tem 526 KB, ou 385 KB comprimido, e só é baixado quando a pessoa começa a digitar.

## Os desafios

### Não existe ranking por relevância

Essa é a maior diferença para um Elasticsearch. A busca aqui responde **quais** carros combinam, e o resultado aparece na ordem escolhida (mais recentes, mais baratos...). Não existe uma nota de relevância como o BM25, que colocaria primeiro o carro em que "golf" aparece no título e não só na descrição. Para um catálogo com campos curtos e bem definidos isso funciona bem. Para buscar em textos longos, como descrições ou artigos, faz falta.

### O vocabulário é específico do idioma

Não existe stemming (reduzir "automáticos" a "automático") nem tratamento de sinônimos além de uma lista feita à mão. Isso é aceitável para nomes de marcas e modelos, mas não para texto livre em português.

### Carros novos

Carros criados depois do build trazem palavras novas. Elas ficam no segmento delta (que veremos no último artigo da série) e são juntadas ao vocabulário na hora de carregar a busca.

## Conclusão

Como vimos, a busca por texto pode usar a mesma estrutura dos filtros: um índice invertido em que cada palavra é um Roaring bitmap. Com normalização, prefixo para quem está digitando e sugestões, cada busca leva de 1 a 2 milissegundos no navegador. A vantagem é que busca e filtros se combinam de graça, porque tudo é bitmap. A desvantagem é a falta de ranking por relevância, que um motor de busca de verdade oferece.

{% assign erros = site.posts | where: "slug", "corrigindo-erros-de-digitacao-com-a-distancia-de-levenshtein" | first %}No {% if erros %}[próximo artigo]({{ site.baseurl }}{{ erros.url }}){% else %}próximo artigo{% endif %} vamos ver como a busca corrige erros de digitação, começando pelo que é a distância de Levenshtein e por que vale a pena contar a troca de duas letras vizinhas como um erro só.
