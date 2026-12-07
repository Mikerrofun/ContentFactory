// Inline-скрипт для статичного снапшота: в скачанном HTML работает только
// копирование данных блока, всё остальное остаётся статикой.
// Держать синхронным с lib/copy.ts (там та же логика для живого дашборда).
export const COPY_SCRIPT = `(function () {
  var SKIP = "[data-copy-skip]";

  function blockText(step) {
    var closed = [];
    var details = step.querySelectorAll("details");
    for (var i = 0; i < details.length; i++) {
      if (!details[i].open) { closed.push(details[i]); details[i].open = true; }
    }

    var hidden = [];
    var skipped = step.querySelectorAll(SKIP);
    for (var j = 0; j < skipped.length; j++) {
      hidden.push([skipped[j], skipped[j].style.display]);
      skipped[j].style.display = "none";
    }

    var text = step.innerText || step.textContent || "";

    for (var k = 0; k < hidden.length; k++) hidden[k][0].style.display = hidden[k][1];
    for (var m = 0; m < closed.length; m++) closed[m].open = false;

    return text.replace(/[ \\t]+\\n/g, "\\n").replace(/\\n{3,}/g, "\\n\\n").trim();
  }

  function fallbackCopy(text) {
    var area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.top = "-1000px";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    var ok = false;
    try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
    area.remove();
    return ok;
  }

  function copy(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return fallbackCopy(text); });
    }
    return Promise.resolve(fallbackCopy(text));
  }

  function flash(button, label) {
    var original = button.getAttribute("data-copy-label") || button.textContent;
    button.setAttribute("data-copy-label", original);
    button.textContent = label;
    setTimeout(function () { button.textContent = original; }, 1600);
  }

  document.addEventListener("click", function (event) {
    var button = event.target && event.target.closest ? event.target.closest("[data-copy-btn]") : null;
    if (!button) return;
    event.preventDefault();

    var step = button.closest("[data-step]");
    if (!step) return;

    copy(blockText(step)).then(function (ok) {
      flash(button, ok ? "скопировано" : "не удалось");
    });
  });
})();`;
