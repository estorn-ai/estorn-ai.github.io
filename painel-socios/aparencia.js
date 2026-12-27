// Roda antes de a página ser desenhada: põe o tema e a fonte que a pessoa escolheu neste aparelho, para a página não
// piscar na aparência do aparelho ao abrir, e pede cedo o arquivo da fonte em uso. O painel (app.js) repete a leitura ao começar, e é ele que troca a escolha.
// Só entram os valores conhecidos: outra página do mesmo endereço pode plantar qualquer coisa no localStorage.
(() => {
  const le = k => { try { return localStorage.getItem(k); } catch { return null; } };   // navegador sem armazenamento: fica a aparência do aparelho
  const raiz = document.documentElement, tema = le('painel.tema'), fonte = le('painel.fonte');
  if (tema === 'claro' || tema === 'escuro') {
    raiz.dataset.tema = tema;
    // a cor da barra do navegador e o fundo que ele usa antes de o estilo chegar acompanham o tema escolhido
    for (const m of document.querySelectorAll('meta[name=theme-color]')) m.content = tema === 'claro' ? '#ffffff' : '#0b1927';
    for (const m of document.querySelectorAll('meta[name=color-scheme]')) m.content = tema === 'claro' ? 'light' : 'dark';
  }
  if (fonte === 'lora' || fonte === 'josefin' || fonte === 'aparelho') raiz.dataset.fonte = fonte;
  // O arquivo da fonte em uso é pedido já, junto do estilo: sem isso o texto aparece primeiro numa fonte reserva e troca
  // quando o arquivo chega. No arquivo único este trecho vai dentro da página, com as fontes embutidas: nada a pedir.
  const arquivo = fonte === 'lora' ? 'lora.woff2' : fonte === 'josefin' ? 'josefin-sans.woff2' : fonte === 'aparelho' ? '' : 'figtree.woff2';
  if (arquivo && document.currentScript && document.currentScript.src) {
    const pede = document.createElement('link'); pede.rel = 'preload'; pede.as = 'font'; pede.type = 'font/woff2'; pede.crossOrigin = 'anonymous'; pede.href = arquivo;
    document.head.append(pede);
  }
})();
