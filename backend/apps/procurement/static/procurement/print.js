// Pulsante «Stampa» della pagina dell'ordine: file statico invece di onclick inline (la CSP vieta gli script inline).
document.addEventListener("DOMContentLoaded", function () {
  var button = document.getElementById("print-button");
  if (button) button.addEventListener("click", function () { window.print(); });
});
