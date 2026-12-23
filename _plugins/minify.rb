# Minifica HTML, CSS e JS do site gerado, tanto no `jekyll build` quanto no `jekyll serve`.
# Usa scripts/minify.mjs (Node). Para pular: JEKYLL_NO_MINIFY=1 bundle exec jekyll serve
Jekyll::Hooks.register :site, :post_write do |site|
  next if ENV["JEKYLL_NO_MINIFY"]

  script = File.join(site.source, "scripts", "minify.mjs")
  unless system("node", script, site.dest)
    raise "Falha ao minificar o site (rode `npm install` antes do build)"
  end
end
