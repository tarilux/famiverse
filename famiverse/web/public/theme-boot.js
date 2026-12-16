// FAMIVERSE : thème avant l'affichage (évite un éclair) : dernier choix de cet appareil, sinon réglage du téléphone.
(function () {
  try {
    var p = localStorage.getItem('fv.theme') || 'auto';
    var m = p === 'auto' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : p;
    document.documentElement.dataset.theme = m;
  } catch (e) { /* rien */ }
})();
