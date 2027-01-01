// Applica la preferenza di tema prima del primo disegno (nessun lampo bianco).
// File esterno e non inline: la Content Security Policy di produzione vieta gli script inline.
(function () {
  try {
    var pref = localStorage.getItem("brigata-theme");
    if (pref === "light" || pref === "dark") {
      document.documentElement.setAttribute("data-theme", pref);
      var color = pref === "dark" ? "#000000" : "#ffffff";
      var metas = document.querySelectorAll('meta[name="theme-color"]');
      for (var i = 0; i < metas.length; i++) {
        metas[i].setAttribute("content", color);
        metas[i].removeAttribute("media");
      }
    }
  } catch (e) {
    /* storage non disponibile: resta il tema di sistema */
  }
})();
