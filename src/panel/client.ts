/**
 * The only scripts the panel ever sends to the browser. Each runs inline under the CSP nonce of its response.
 * Neither makes a network call: they only change what is on screen or copy text the owner already sees.
 */

/**
 * "Copiar" on a lead reply. The panel is served over plain http on a Tailscale name, which is not a secure context,
 * so `navigator.clipboard` is missing there: use it only when `window.isSecureContext` says it exists for real,
 * and otherwise copy through a hidden textarea and `document.execCommand("copy")`.
 * Nothing is ever sent from here: the owner pastes the text into the chat by hand.
 */
export const COPY_SCRIPT = `(function () {
  var COPY = "Copiar";
  var DONE = "Copiado";
  var MANUAL = "Selecciona y copia";

  function legacyCopy(text) {
    var temp = document.createElement("textarea");
    temp.value = text;
    temp.setAttribute("readonly", "");
    temp.setAttribute("aria-hidden", "true");
    temp.style.position = "fixed";
    temp.style.top = "0";
    temp.style.left = "0";
    temp.style.opacity = "0";
    temp.style.fontSize = "16px";
    document.body.appendChild(temp);
    temp.focus();
    temp.select();
    try { temp.setSelectionRange(0, text.length); } catch (e) {}
    var ok = false;
    try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
    document.body.removeChild(temp);
    return ok;
  }

  document.addEventListener("click", function (event) {
    var button = event.target && event.target.closest ? event.target.closest("[data-copy]") : null;
    if (!button) return;
    var area = document.getElementById(button.getAttribute("data-copy"));
    if (!area) return;
    var text = area.value;
    var done = function () {
      button.textContent = DONE;
      setTimeout(function () { button.textContent = COPY; }, 2000);
    };
    var manual = function () {
      area.focus();
      area.select();
      try { area.setSelectionRange(0, text.length); } catch (e) {}
      button.textContent = MANUAL;
    };
    var fallback = function () { if (legacyCopy(text)) done(); else manual(); };
    if (window.isSecureContext && navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(done, fallback);
    }
    fallback();
  });
})();`;

/** Teleprompter on /grabar/:id: Anterior / Siguiente (and the parts index on wide screens) move which part is read now (black); the others stay grey. */
export const PROMPTER_SCRIPT = `(function () {
  var lines = document.querySelectorAll(".prompter .line");
  var prev = document.querySelector('[data-prompter="prev"]');
  var next = document.querySelector('[data-prompter="next"]');
  var pos = document.querySelector("[data-prompter-pos]");
  var bar = document.querySelector("[data-prompter-bar]");
  var gotos = document.querySelectorAll("[data-prompter-goto]");
  if (!lines.length || !prev || !next) return;
  var current = 0;
  var reduce = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);

  function show(index, scroll) {
    current = Math.max(0, Math.min(lines.length - 1, index));
    for (var i = 0; i < lines.length; i++) {
      lines[i].classList.remove("now");
      lines[i].classList.remove("next");
      lines[i].classList.add(i === current ? "now" : "next");
    }
    if (pos) pos.textContent = String(current + 1);
    for (var g = 0; g < gotos.length; g++) {
      if (Number(gotos[g].getAttribute("data-prompter-goto")) === current) gotos[g].setAttribute("aria-current", "true");
      else gotos[g].removeAttribute("aria-current");
    }
    prev.disabled = current === 0;
    next.disabled = current === lines.length - 1;
    if (scroll && lines[current].scrollIntoView) {
      lines[current].scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
    }
  }

  prev.addEventListener("click", function () { show(current - 1, true); });
  next.addEventListener("click", function () { show(current + 1, true); });
  function bind(link) {
    link.addEventListener("click", function (event) {
      event.preventDefault();
      show(Number(link.getAttribute("data-prompter-goto")), true);
    });
  }
  for (var k = 0; k < gotos.length; k++) bind(gotos[k]);
  if (bar) bar.hidden = false;
  show(0, false);
})();`;

/**
 * Upload guard on the recording page. A phone video takes a while to send, and leaving the page (for example by
 * tapping "Exportar para edición") aborts the upload and the server discards it. While the upload form is being
 * sent this says so, and disables the upload and export buttons. The form itself is still a plain browser submit.
 */
export const UPLOAD_SCRIPT = `(function () {
  var form = document.querySelector('form[enctype="multipart/form-data"]');
  if (!form) return;
  var send = form.querySelector('button[type="submit"]');
  var exportBtn = document.querySelector('form[action$="/exportar"] button');
  var note = document.createElement("p");
  note.className = "warn";
  note.setAttribute("role", "status");
  note.hidden = true;
  note.textContent = "Subiendo tu video… No cierres ni cambies de página hasta que aparezca en Tus tomas. Puede tardar unos minutos.";
  form.parentNode.insertBefore(note, form.nextSibling);

  function lock(on) {
    note.hidden = !on;
    if (send) { send.disabled = on; send.textContent = on ? "Subiendo…" : "Subir tomas"; }
    if (exportBtn) exportBtn.disabled = on;
  }
  // Disabled after the submit event, so the browser still sends the form.
  form.addEventListener("submit", function () { setTimeout(function () { lock(true); }, 0); });
  // Coming back with the browser's back button restores the page from cache: unlock it.
  window.addEventListener("pageshow", function () { lock(false); });
})();`;
