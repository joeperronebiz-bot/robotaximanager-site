/* Cybercab scissor-door + drone-fly page transition.
   Click internal link: doors close (~180ms), flag set, navigate.
   Arrival with flag: doors swing up and out (~550ms), content flies in (~600ms). */
(function () {
  var KEY = "rtm-scissor";
  var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var root = document.documentElement;
  var arriving = false;
  try { arriving = sessionStorage.getItem(KEY) === "1"; sessionStorage.removeItem(KEY); } catch (e) {}

  function build() {
    var el = document.getElementById("scissor");
    if (el) return el;
    el = document.createElement("div");
    el.id = "scissor";
    el.setAttribute("aria-hidden", "true");
    el.innerHTML = '<div class="wing l"></div><div class="wing r"></div>';
    document.body.appendChild(el);
    return el;
  }
  function clearAll() {
    var el = document.getElementById("scissor");
    if (el) { el.className = ""; }
    root.classList.remove("scissor-arrive");
    root.classList.remove("drone-pre", "drone-fly");
  }

  function arrive() {
    if (reduce || !arriving) { clearAll(); return; }
    var el = build();
    root.classList.remove("scissor-arrive");
    el.className = "on closed";
    root.classList.remove("drone-pre");
    root.classList.add("drone-fly");
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        el.className = "on open";
      });
    });
    setTimeout(clearAll, 700);
  }

  function isInternal(a) {
    if (!a || !a.href) return false;
    if (a.target && a.target !== "_self") return false;
    if (a.hasAttribute("download")) return false;
    var u;
    try { u = new URL(a.href, location.href); } catch (e) { return false; }
    if (u.origin !== location.origin) return false;
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    if (u.pathname === location.pathname && u.hash) return false;
    var p = u.pathname;
    return p === "/" || p === "/index.html" || p.indexOf("/news/") === 0;
  }

  document.addEventListener("click", function (e) {
    if (reduce || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    var a = e.target && e.target.closest ? e.target.closest("a[href]") : null;
    if (!isInternal(a)) return;
    var dest = a.href;
    e.preventDefault();
    var el = build();
    el.className = "on pre";
    void el.offsetWidth;
    el.className = "on closing";
    try { sessionStorage.setItem(KEY, "1"); } catch (err) {}
    setTimeout(function () { location.href = dest; }, 190);
  }, true);

  window.addEventListener("pageshow", function (e) {
    if (e.persisted) { clearAll(); arriving = false; return; }
    arrive();
  });

  if (document.body) {
    if (arriving && !reduce) build();
  } else {
    document.addEventListener("DOMContentLoaded", function () { if (arriving && !reduce) build(); });
  }
})();
