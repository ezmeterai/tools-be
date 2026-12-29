(function () {
  try {
    var stored = localStorage.getItem('ezm-recon-theme');
    var theme = stored === 'dark' ? 'dark' : 'light';
    var meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) {
      meta.setAttribute('content', theme);
    }
    document.documentElement.setAttribute('data-theme', theme);
  } catch (_err) {
    document.documentElement.setAttribute('data-theme', 'light');
  }
})();
