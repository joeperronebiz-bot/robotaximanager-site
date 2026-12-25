/* Autonomous Miles counter.
   Honest by design: the published baseline is shown exactly as published.
   The ticking figure is a separate ESTIMATED run-rate projection derived from
   published milestones. It is not live OEM telemetry. */
(function () {
  var TESLA_BASE = 19399380145;            // tesla.com/fsd/safety, read Dec 25, 2026
  var TESLA_ANCHOR = Date.UTC(2026, 11, 25, 17, 30, 0); // Dec 25, 2026, 12:30 PM ET
  var TESLA_PER_DAY = 45200000;            // Elonomist: ~45.2M/day, Nov 23 to Dec 21, 2026
  function fmt(n) { return Math.floor(n).toLocaleString("en-US"); }
  function render() {
    var days = Math.max(0, (Date.now() - TESLA_ANCHOR) / 86400000);
    var inc = days * TESLA_PER_DAY;
    document.querySelectorAll("[data-tesla-proj]").forEach(function (el) { el.textContent = fmt(TESLA_BASE + inc); });
    document.querySelectorAll("[data-tesla-inc]").forEach(function (el) { el.textContent = "+" + fmt(inc); });
  }
  render();
  setInterval(render, 1000);

  // Category filters on the news hub
  var btns = document.querySelectorAll(".filters button");
  btns.forEach(function (b) {
    b.addEventListener("click", function () {
      var cat = b.getAttribute("data-filter");
      btns.forEach(function (x) { x.setAttribute("aria-pressed", x === b ? "true" : "false"); });
      document.querySelectorAll("[data-cat]").forEach(function (c) {
        c.hidden = !(cat === "all" || c.getAttribute("data-cat") === cat);
      });
    });
  });
})();
