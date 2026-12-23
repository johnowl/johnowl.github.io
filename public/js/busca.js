// Busca sem backend: baixa /search.json na primeira interação e procura no navegador.
(function () {
  var base = document.documentElement.getAttribute('data-base') || '';
  var input = document.getElementById('busca');
  var painel = document.getElementById('busca-painel');
  var docs = null, vocab = null, tags = null, carregando = null;
  var opcoes = [], ativa = -1;

  var MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  // Palavras comuns que não ajudam no autocomplete
  var VAZIAS = ' que com para uma por como mais dos das nos nas não sao são ser tem esse essa este esta isso pelo pela entre quando onde muito também sobre seu sua seus suas mas pode cada outro outra '.split(' ');

  function norm(s) {
    return (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }
  function esc(s) {
    return s.replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; });
  }
  function data(d) {
    var p = d.split('-');
    return p[2] + ' ' + MESES[+p[1] - 1] + ' ' + p[0];
  }

  // O texto vem do HTML do post: converte &lt; &amp; etc. de volta em caracteres
  var decoder = document.createElement('textarea');
  function texto(s) { decoder.innerHTML = s || ''; return decoder.value; }

  function carregar() {
    if (!carregando) {
      carregando = fetch(base + '/search.json')
        .then(function (r) { return r.json(); })
        .then(function (lista) {
          var freq = {}, tagMap = {};
          docs = lista.map(function (d) {
            d.t = texto(d.t); d.s = texto(d.s); d.c = texto(d.c);
            var x = {
              t: d.t, u: d.u, d: d.d, g: d.g, s: d.s, c: d.c,
              nt: norm(d.t), ng: d.g.map(norm), ns: norm(d.s), nc: norm(d.c)
            };
            d.g.forEach(function (g) { tagMap[norm(g)] = g.toLowerCase(); });
            (x.nt + ' ' + x.ns + ' ' + x.nc).split(/[^a-z0-9]+/).forEach(function (w) {
              if (w.length > 3 && !/^\d+$/.test(w) && VAZIAS.indexOf(w) < 0) freq[w] = (freq[w] || 0) + 1;
            });
            return x;
          });
          vocab = Object.keys(freq).map(function (w) { return [w, freq[w]]; })
            .sort(function (a, b) { return b[1] - a[1]; });
          tags = Object.keys(tagMap).map(function (k) { return [k, tagMap[k]]; });
          return docs;
        });
    }
    return carregando;
  }

  // Conta ocorrências de um termo como início de palavra
  function conta(texto, termo, limite) {
    var n = 0, i = -1;
    while ((i = texto.indexOf(termo, i + 1)) >= 0) {
      if (i === 0 || /[^a-z0-9]/.test(texto[i - 1])) { if (++n >= limite) break; }
    }
    return n;
  }

  function buscar(q) {
    var termos = norm(q).split(/[^a-z0-9]+/).filter(Boolean);
    if (!termos.length) return [];
    var res = [];
    docs.forEach(function (d) {
      var total = 0;
      for (var i = 0; i < termos.length; i++) {
        var t = termos[i];
        var s = conta(d.nt, t, 3) * 12 +
          d.ng.filter(function (g) { return conta(g, t, 1); }).length * 9 +
          conta(d.ns, t, 3) * 4 +
          conta(d.nc, t, 8);
        if (!s) return; // todos os termos precisam aparecer
        total += s;
      }
      res.push({ d: d, s: total, termos: termos });
    });
    return res.sort(function (a, b) { return b.s - a.s || (a.d.d < b.d.d ? 1 : -1); });
  }

  function marcar(texto, termos) {
    var n = norm(texto), out = '', i = 0;
    var re = new RegExp('(^|[^a-z0-9])(' + termos.map(function (t) { return t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }).join('|') + ')', 'g');
    var m;
    while ((m = re.exec(n))) {
      var ini = m.index + m[1].length, fim = ini + m[2].length;
      out += esc(texto.slice(i, ini)) + '<mark>' + esc(texto.slice(ini, fim)) + '</mark>';
      i = fim;
    }
    return out + esc(texto.slice(i));
  }

  function trecho(d, termos) {
    var fonte = d.c, n = d.nc, pos = -1;
    for (var i = 0; i < termos.length && pos < 0; i++) pos = n.indexOf(termos[i]);
    if (pos < 0) return d.s || d.c.slice(0, 140) + '…';
    var ini = Math.max(0, fonte.lastIndexOf(' ', Math.max(0, pos - 60)));
    var fim = fonte.indexOf(' ', Math.min(fonte.length, pos + 100));
    if (fim < 0) fim = fonte.length;
    return (ini > 0 ? '…' : '') + fonte.slice(ini, fim).trim() + (fim < fonte.length ? '…' : '');
  }

  function sugestoes(q) {
    var partes = norm(q).split(/[^a-z0-9]+/);
    var ult = partes[partes.length - 1];
    if (!ult || ult.length < 2) return { tags: [], palavras: [] };
    var ts = tags.filter(function (t) { return t[0].indexOf(ult) >= 0 && t[0] !== norm(q).trim(); }).slice(0, 4);
    var ws = [];
    for (var i = 0; i < vocab.length && ws.length < 5; i++) {
      var w = vocab[i][0];
      if (w !== ult && w.indexOf(ult) === 0) ws.push(w);
    }
    return { tags: ts.map(function (t) { return t[1]; }), palavras: ws, prefixo: partes.slice(0, -1).join(' ') };
  }

  function render() {
    var q = input.value.trim();
    opcoes = []; ativa = -1;
    if (!q) { fechar(); return; }
    var sug = sugestoes(q), res = buscar(q), html = '';

    if (sug.tags.length || sug.palavras.length) {
      html += '<div class="busca-sug">';
      sug.tags.forEach(function (t) {
        html += '<button type="button" class="busca-op chip chip--tag" role="option" data-q="' + esc(t) + '">#' + esc(t) + '</button>';
      });
      sug.palavras.forEach(function (w) {
        var nova = (sug.prefixo ? sug.prefixo + ' ' : '') + w;
        html += '<button type="button" class="busca-op chip" role="option" data-q="' + esc(nova) + '">' + esc(w) + '</button>';
      });
      html += '</div>';
    }

    if (res.length) {
      html += '<ul class="busca-res">';
      res.slice(0, 6).forEach(function (r) {
        html += '<li><a class="busca-op" role="option" href="' + esc(r.d.u) + '">' +
          '<span class="busca-data">' + data(r.d.d) + '</span>' +
          '<strong>' + marcar(r.d.t, r.termos) + '</strong>' +
          '<span class="busca-trecho">' + marcar(trecho(r.d, r.termos), r.termos) + '</span></a></li>';
      });
      html += '</ul>';
      html += '<a class="busca-op busca-todos" role="option" href="' + base + '/busca/?q=' + encodeURIComponent(q) + '">Ver todos os ' + res.length + ' resultados →</a>';
    } else {
      html += '<p class="busca-vazio">Nenhum post encontrado para “' + esc(q) + '”.</p>';
    }

    painel.innerHTML = html;
    painel.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    opcoes = Array.prototype.slice.call(painel.querySelectorAll('.busca-op'));
  }

  function fechar() {
    painel.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    ativa = -1;
  }

  function mover(delta) {
    if (!opcoes.length) return;
    if (ativa >= 0) opcoes[ativa].classList.remove('ativa');
    ativa = (ativa + delta + opcoes.length) % opcoes.length;
    opcoes[ativa].classList.add('ativa');
    opcoes[ativa].scrollIntoView({ block: 'nearest' });
  }

  function usar(op) {
    if (op.dataset.q) {
      input.value = op.dataset.q + (op.classList.contains('chip--tag') ? '' : ' ');
      input.focus();
      render();
    } else {
      location.href = op.href;
    }
  }

  if (input) {
    input.addEventListener('focus', function () { carregar().then(render); });
    input.addEventListener('input', function () { carregar().then(render); });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { e.preventDefault(); mover(1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); mover(-1); }
      else if (e.key === 'Escape') { fechar(); input.blur(); }
      else if (e.key === 'Enter') {
        e.preventDefault();
        if (ativa >= 0) usar(opcoes[ativa]);
        else if (input.value.trim()) location.href = base + '/busca/?q=' + encodeURIComponent(input.value.trim());
      }
    });
    painel.addEventListener('mousedown', function (e) { e.preventDefault(); }); // mantém o foco no campo
    painel.addEventListener('click', function (e) {
      var op = e.target.closest('.busca-op');
      if (op && op.dataset.q) { e.preventDefault(); usar(op); }
    });
    input.addEventListener('blur', function () { setTimeout(fechar, 120); });
    document.addEventListener('keydown', function (e) {
      if (e.key === '/' && !/input|textarea|select/i.test(document.activeElement.tagName)) {
        e.preventDefault(); input.focus();
      }
    });
  }

  // Página /busca/?q=
  var lista = document.getElementById('busca-lista');
  if (lista) {
    var q = new URLSearchParams(location.search).get('q') || '';
    if (input) input.value = q;
    carregar().then(function () {
      var res = buscar(q);
      document.getElementById('busca-titulo').textContent = q ? 'Resultados para “' + q + '”' : 'Buscar no blog';
      document.getElementById('busca-total').textContent = q
        ? (res.length ? res.length + (res.length === 1 ? ' post encontrado' : ' posts encontrados') : 'Nenhum post encontrado.')
        : 'Digite um termo no campo de busca.';
      lista.innerHTML = res.map(function (r) {
        return '<li class="post-row"><span class="date">' + data(r.d.d).toUpperCase() + '</span><div class="post-row-body">' +
          '<h3><a href="' + esc(r.d.u) + '">' + marcar(r.d.t, r.termos) + '</a></h3>' +
          '<p>' + marcar(trecho(r.d, r.termos), r.termos) + '</p></div>' +
          '<ul class="tags">' + r.d.g.slice(0, 2).map(function (g) {
            return '<li><a href="' + base + '/busca/?q=' + encodeURIComponent(g.toLowerCase()) + '">' + esc(g.toLowerCase()) + '</a></li>';
          }).join('') + '</ul></li>';
      }).join('');
    });
  }
})();
