---
layout: post
title: Como assistir Globoplay com Surfshark quando o vídeo não carrega
categories:
    - Redes
    - Android
    - VPN
description: Por que a Globoplay não carrega vídeos com a Surfshark conectada, como confirmar que o problema é o DNS e como contornar no navegador e na Android TV.
destaque: false
---

## Introdução

Ao testar a VPN da Surfshark, percebi um comportamento estranho na Globoplay: o site abre, o login funciona, mas o vídeo não carrega. Outros sites e serviços funcionavam normalmente pela mesma VPN, então o problema parecia ser algo específico entre a Globoplay e a Surfshark.

Trocar de servidor, de protocolo ou de DNS não mudava nada. A causa acabou sendo um detalhe de como a Surfshark trata o DNS dentro do túnel.

Neste artigo vamos ver como investigar esse tipo de problema usando `dig`, `curl` e `adb`, entender por que o vídeo não carrega e como contornar o problema no navegador e na Android TV, sem trocar de VPN.

Os testes foram feitos em dezembro de 2026, com a VPN configurada num roteador TP-Link Deco (WireGuard), no app da Surfshark para macOS com o navegador Brave e em Android TVs com Android 14.

## Por que o vídeo não carrega

Para tocar um vídeo, o player da Globoplay faz uma chamada para `https://playback.video.globo.com/v5/video-session`. É essa chamada que cria a sessão e devolve o endereço do stream. Se ela falhar, o player simplesmente não começa.

O problema está no DNS. Quando a Surfshark está conectada, qualquer consulta DNS comum (porta 53) que passa pelo túnel é respondida pela própria Surfshark, não importa qual servidor você configurou. Para os domínios de vídeo da Globo, como `playback.video.globo.com` e `live.video.globo.com`, a resposta é `92.249.37.141`. Esse endereço é da rede da Surfshark (AS209854) e fica em Amsterdã.

Ou seja, em vez de falar com a Globo, o player fala com um proxy da Surfshark. E esse proxy responde com `405 Not Allowed`, numa página genérica do nginx. A resposta não tem os cabeçalhos que a API da Globo sempre envia (`x-app-version` e `x-request-id`), por isso sabemos que ela foi gerada pelo proxy e não pela Globo.

O endereço real da Globo fica no Google Cloud. No momento dos testes era `35.199.115.113`.

Um detalhe importante: trocar o DNS no roteador, no aparelho ou no arquivo de configuração da VPN para `1.1.1.1` ou `8.8.8.8` não resolve. A consulta é interceptada no meio do caminho, então a resposta continua sendo a do proxy. A Surfshark encerrou o recurso SmartDNS em fevereiro de 2026[^smartdns], e esse proxy pode ser um resto dessa estrutura, mas isso é só uma suspeita.

## Como confirmar que o problema é o DNS

Antes de mudar qualquer configuração, vale confirmar que você está passando pelo mesmo problema. Com a VPN conectada, abra o terminal e consulte o endereço do player da Globo. Veja abaixo:

```bash
dig +short playback.video.globo.com
```

Se a resposta for a que segue, o DNS está sendo interceptado:

```
92.249.37.141
```

Agora vamos perguntar diretamente para o `1.1.1.1`, só para ter certeza de que a interceptação não depende do servidor configurado:

```bash
dig +short @1.1.1.1 playback.video.globo.com
```

No meu caso a resposta foi a mesma: `92.249.37.141`.

Por último, vamos fazer a mesma consulta usando DNS-over-HTTPS, que passa pela porta 443 como qualquer site:

```bash
curl -s -H 'accept: application/dns-json' \
  'https://cloudflare-dns.com/dns-query?name=playback.video.globo.com&type=A'
```

A resposta deve ser parecida com esta:

```json
{"Status":0,"Answer":[{"name":"playback.video.globo.com","type":1,"TTL":25,"data":"35.199.115.113"}]}
```

Repare no campo `data`: o endereço é outro, e esse é o endereço real da Globo. Se você chegou no mesmo resultado, o problema é o DNS e não o IP da VPN.

Outra forma de ver isso é acessar o site surfshark.com/check[^check] com a VPN ligada. No meu caso, mesmo com o arquivo do WireGuard apontando para `1.1.1.1`, o servidor DNS que apareceu foi da própria Surfshark.

## Como resolver

A ideia é simples: se a Surfshark intercepta o DNS comum, vamos usar um DNS criptografado que ela não consegue interceptar. O tráfego do vídeo continua passando pela VPN, só muda quem responde à consulta DNS.

Nos testes, o resultado foi este:

| Forma de consultar | Porta | Resultado com a Surfshark |
| --- | --- | --- |
| DNS comum (qualquer servidor) | 53 | Interceptado, responde com o proxy |
| DNS-over-TLS (Google, Cloudflare, Quad9) | 853 | Funciona, com uma ressalva |
| DNS-over-HTTPS (Cloudflare) | 443 | Funciona |

### Os testes

Para os testes com DNS criptografado usei o `kdig`, porque o `dig` que vem no macOS não suporta TLS. Ele faz parte do pacote `knot`:

```bash
brew install knot
```

#### DNS comum

Os três servidores públicos mais conhecidos devolvem o endereço do proxy:

```bash
dig +short @1.1.1.1 playback.video.globo.com
dig +short @8.8.8.8 playback.video.globo.com
dig +short @9.9.9.9 playback.video.globo.com
```

A resposta foi a mesma nos três:

```
92.249.37.141
```

#### DNS-over-TLS

O parâmetro `+tls-host` informa o nome do servidor, que é validado no certificado:

```bash
kdig +short +tls-host=dns.google @8.8.8.8 playback.video.globo.com
kdig +short +tls-host=one.one.one.one @1.1.1.1 playback.video.globo.com
kdig +short +tls-host=dns.quad9.net @9.9.9.9 playback.video.globo.com
```

Nos três casos a resposta foi o endereço real da Globo:

```
35.199.115.113
```

Agora a ressalva. Com o `openssl` a conexão com a Cloudflare e a Quad9 na porta 853 é derrubada, mas só quando o cliente usa a troca de chaves pós-quântica (`X25519MLKEM768`), que é o padrão nas versões novas do OpenSSL. Veja abaixo:

```bash
echo | openssl s_client -groups X25519MLKEM768 -connect 1.1.1.1:853 -servername one.one.one.one
```

A resposta é um erro de conexão:

```
write:errno=54
```

Com a troca de chaves clássica a mesma conexão funciona:

```bash
echo | openssl s_client -groups X25519 -connect 1.1.1.1:853 -servername one.one.one.one
```

```
Verify return code: 0 (ok)
```

Com o Google (`8.8.8.8`) as duas formas funcionam, e na porta 443 a Cloudflare também aceita a troca pós-quântica. Ou seja, o problema aparece só na porta 853, com alguns destinos e quando a mensagem inicial do TLS é maior. Não sei se isso é um bloqueio intencional, mas por segurança usei o `dns.google`, que funcionou em todos os testes.

#### DNS-over-HTTPS

```bash
kdig +short +https @1.1.1.1 playback.video.globo.com
```

```
35.199.115.113
```

O DNS-over-HTTPS passa porque usa a mesma porta de qualquer site, então para a VPN parece um acesso comum.

### No navegador

Esse é o caso mais fácil. Nos testes usei o Brave. Acesse *Configurações → Privacidade e segurança → Segurança*, ative “Usar DNS seguro” e escolha Cloudflare. Outros navegadores baseados no Chromium, como o Chrome e o Edge, têm uma opção parecida, mas não foram testados.

Pronto! Feche e abra o navegador de novo e a Globoplay deve funcionar.

### Na Android TV

Na TV não temos DNS-over-HTTPS, mas o Android tem um recurso chamado DNS privado, que usa DNS-over-TLS. Em algumas TVs ele aparece em *Configurações → Rede e Internet → Avançado*. Se aparecer, selecione “Nome do host do provedor de DNS privado” e digite `dns.google`.

Na minha TV essa opção não aparecia, então usei o ADB pela rede. Primeiro, ative o modo desenvolvedor na TV:

1. Acesse *Configurações → Sistema → Sobre*.
2. Clique 7 vezes em “Build”.
3. Volte e acesse *Opções do desenvolvedor*.
4. Ative a “Depuração por Wi-Fi”.
5. Selecione “Parear o dispositivo com um código de pareamento”.

A TV vai mostrar um código de 6 dígitos e um endereço com porta. No computador, instale o ADB e faça o pareamento. Veja abaixo:

```bash
brew install android-platform-tools
adb pair 192.168.68.70:44891 123456
```

Troque o endereço, a porta e o código pelos que aparecem na sua TV. Se der certo, a resposta será parecida com esta:

```
Successfully paired to 192.168.68.70:44891
```

Agora conecte usando o endereço e a porta da tela anterior, a de “Depuração por Wi-Fi” (a porta é diferente da porta de pareamento):

```bash
adb connect 192.168.68.70:38513
```

Com a TV conectada, vamos ativar o DNS privado:

```bash
adb shell settings put global private_dns_specifier dns.google
adb shell settings put global private_dns_mode hostname
```

Para conferir se a TV já está resolvendo o endereço certo, use o `ping` da própria TV:

```bash
adb shell ping -c1 playback.video.globo.com
```

A primeira linha deve mostrar o endereço real da Globo:

```
PING playback.video.globo.com (35.199.115.113) 56(84) bytes of data.
```

Pronto! Abra a Globoplay e dê play. Depois disso, você pode desligar a depuração por Wi-Fi: o DNS privado continua configurado.

Na primeira tentativa de pareamento recebi o erro `protocol fault (couldn't read status message)`. Reiniciar o servidor do ADB com `adb kill-server` e tentar de novo resolveu.

### No celular Android

No celular é mais fácil, porque a opção aparece nas configurações. Acesse *Configurações → Rede e Internet → DNS privado*, selecione “Nome do host do provedor de DNS privado” e digite `dns.google`.

## O que não funciona

Antes de chegar nessa solução, testei várias outras coisas. Nenhuma delas resolveu, então fica aqui a lista para você não perder tempo:

- Trocar o DNS do roteador para `1.1.1.1` e `1.0.0.1`.
- Trocar o DNS no arquivo de configuração do WireGuard.
- Usar os DNS da Surfshark no roteador (`162.252.172.57` e `149.154.159.92`), como o suporte sugeriu.
- Baixar um arquivo de configuração novo e importá-lo sem nenhuma alteração.
- Usar um IP dedicado da Surfshark em vez de um servidor compartilhado.

Todas essas opções continuam usando DNS comum, por isso a resposta continua sendo o proxy.

## Cuidados

Essa solução funciona hoje, mas pode parar de funcionar a qualquer momento. Algumas conexões DNS-over-TLS já falham dentro do túnel, então nada impede que o `dns.google` também passe a ser bloqueado.

Se isso acontecer, a TV fica sem internet. No modo `hostname`, o Android não volta sozinho para o DNS comum quando o DNS privado falha. Para desfazer a configuração, use o comando abaixo:

```bash
adb shell settings put global private_dns_mode opportunistic
```

Também vale abrir um chamado na Surfshark explicando o problema. Por isso, guarde a saída dos comandos `dig`, que mostram a interceptação, e o resultado do surfshark.com/check. Não envie o arquivo de configuração do WireGuard, porque ele tem a sua chave privada.

## Conclusão

Neste artigo vimos que o problema da Globoplay com a Surfshark não é o IP da VPN, e sim o DNS interceptado dentro do túnel, que leva o player para um proxy que recusa a chamada do vídeo. Usando DNS-over-HTTPS no navegador e DNS privado com `dns.google` nas Android TVs, conseguimos falar com os servidores reais da Globo sem trocar de VPN.

O ideal é que a Surfshark corrija isso do lado dela. Até lá, essa é uma forma simples de continuar assistindo.

## Referências

[^smartdns]: [Surfshark SmartDNS feature has been discontinued](https://support.surfshark.com/hc/en-us/articles/360012825360), artigo de suporte da Surfshark (fevereiro de 2026).
[^check]: [surfshark.com/check](https://surfshark.com/check), página da Surfshark que mostra o IP e o DNS em uso.
