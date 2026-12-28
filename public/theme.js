// Light or dark mode. Loaded in <head>, before anything is drawn, so a dark page never flashes white.
// Light unless this person has switched it on; the choice is kept in this browser only.
window.RadarTheme = (function () {
  "use strict";
  var KEY = "radar-theme", root = document.documentElement;
  function saved() { try { return window.localStorage.getItem(KEY) === "dark"; } catch (e) { return false; } }
  function show(dark) {
    if (dark) root.setAttribute("data-theme", "dark"); else root.removeAttribute("data-theme");
    var b = document.querySelector(".theme-switch");
    if (b) b.setAttribute("aria-checked", String(dark));
  }
  show(saved());
  // Other Radar tabs follow along.
  window.addEventListener("storage", function (e) { if (e.key === KEY || e.key === null) show(saved()); });
  function isDark() { return root.getAttribute("data-theme") === "dark"; }
  return {
    isDark: isDark,
    toggle: function () {
      var dark = !isDark();
      try { window.localStorage.setItem(KEY, dark ? "dark" : "light"); } catch (e) { /* works until the page is closed */ }
      show(dark);
    }
  };
})();
