// Inline-скрипт для статичного снапшота: в скачанном HTML работает только
// скачивание данных блока файлом, всё остальное остаётся статикой.
// Держать синхронным с lib/download.ts (там та же логика для живого дашборда).
export const DOWNLOAD_SCRIPT = `(function () {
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

    return text.replace(/[ \\\\t]+\\\\n/g, "\\\\n").replace(/\\\\n{3,}/g, "\\\\n\\\\n").trim();
  }

  function safeName(value) {
    return String(value).replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);
  }

  function fileName(scope) {
    var run = scope.getAttribute("data-run");
    if (!run && scope.closest) {
      var host = scope.closest("[data-run]");
      if (host) run = host.getAttribute("data-run");
    }
    var step = scope.getAttribute("data-step");
    var parts = ["contentfactory", run, step]
      .filter(function (p) { return !!p; })
      .map(safeName)
      .filter(function (p) { return !!p; });
    return parts.join("-");
  }

  // Большие дампы не влезают в буфер обмена — сжимаем gzip'ом средствами браузера.
  // Нет CompressionStream — отдаём обычный .txt, файл всё равно скачается.
  function gzip(text) {
    if (typeof CompressionStream === "undefined") return Promise.resolve(null);
    try {
      var stream = new Blob([text], { type: "text/plain;charset=utf-8" })
        .stream()
        .pipeThrough(new CompressionStream("gzip"));
      return new Response(stream).blob().then(
        function (blob) { return blob; },
        function () { return null; },
      );
    } catch (e) {
      return Promise.resolve(null);
    }
  }

  function save(blob, name) {
    var url = URL.createObjectURL(blob);
    var link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.rel = "noopener";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
  }

  // Полный дамп из DumpPayload (JSON-строка в <script data-download-text>);
  // нет дампа (старый снапшот) — читаем видимый текст из DOM.
  function embedded(scope, kind) {
    var el = scope.querySelector('[data-download-text="' + kind + '"]');
    if (!el) return null;
    try {
      var parsed = JSON.parse(el.textContent || "");
      return typeof parsed === "string" ? parsed : null;
    } catch (e) {
      return null;
    }
  }

  function download(scope, kind) {
    var text = embedded(scope, kind);
    if (text == null) text = blockText(scope);
    var base = fileName(scope);
    return gzip(text).then(function (gz) {
      if (gz) save(gz, base + ".txt.gz");
      else save(new Blob([text], { type: "text/plain;charset=utf-8" }), base + ".txt");
      return true;
    }).catch(function () { return false; });
  }

  function flash(button, label) {
    var original = button.getAttribute("data-download-label") || button.textContent;
    button.setAttribute("data-download-label", original);
    button.textContent = label;
    setTimeout(function () { button.textContent = original; }, 1600);
  }

  document.addEventListener("click", function (event) {
    var button = event.target && event.target.closest ? event.target.closest("[data-download-btn]") : null;
    if (!button) return;
    event.preventDefault();

    var target = button.getAttribute("data-download-target") || "[data-step]";
    var kind = button.getAttribute("data-download-kind") || "step";
    var step = button.closest(target);
    if (!step) return;

    download(step, kind).then(function (ok) {
      flash(button, ok ? "скачано" : "не удалось");
    });
  });
})();`;
