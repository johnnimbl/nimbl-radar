// Documents shown open on a call sheet: used by Radar (screening.js) and the page behind a private link (call.js).
// Each file: { name, sub, url }. Phones can't show a whole PDF inside a page, so there it's a button that opens it.
window.RadarDocs = (function () {
  "use strict";
  function esc(v) { return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function canShow() { return navigator.pdfViewerEnabled !== false && !window.matchMedia("(max-width:640px), (pointer:coarse) and (hover:none)").matches; }
  function view(f) {
    var ext = (/\.([a-z0-9]+)$/i.exec(f.name) || ["", ""])[1].toLowerCase();
    if (/^(png|jpe?g|webp|gif)$/.test(ext)) return '<img class="dv-img" src="' + esc(f.url) + '" alt="' + esc(f.name) + '" loading="lazy">';
    if (ext === "pdf") return canShow() ? '<iframe class="dv-pdf" src="' + esc(f.url) + '#view=FitH&navpanes=0" title="' + esc(f.name) + '" loading="lazy"></iframe>' : "";
    return '<p class="ck-sub">This kind of file can\'t be shown here. Download it to read it.</p>';
  }
  function opens(f) { return /\.(pdf|png|jpe?g|webp|gif|txt)$/i.test(f.name); }
  function render(files) {
    return (files.length > 1 ? '<div class="dv-jump">' + files.map(function (f, i) { return '<button type="button" class="chip" data-dv="' + i + '">' + esc(f.name) + '</button>'; }).join("") + '</div>' : "") +
      files.map(function (f, i) {
        return '<section class="ck-card dv" data-dv-at="' + i + '"><div class="dv-top"><div><strong>' + esc(f.name) + '</strong><span>' + esc(f.sub) + '</span></div><div class="dv-do">' +
          (opens(f) ? '<a class="btn btn-sm" href="' + esc(f.url) + '" target="_blank" rel="noopener noreferrer">Open in a new window</a>' : "") +
          '<a class="btn btn-sm" href="' + esc(f.url) + '?download=1">Download</a></div></div>' + view(f) + '</section>';
      }).join("");
  }
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("[data-dv]"), at = b && document.querySelector('[data-dv-at="' + b.dataset.dv + '"]');
    if (at) at.scrollIntoView({ block: "start" });
  });
  return { render: render };
})();
