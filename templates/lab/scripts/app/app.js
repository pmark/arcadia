/*
 * The phone app's one page script: the wall of pieces, one of them playing at a time,
 * and what they save. On a phone, saves are kept in the app's own settings store
 * (Capacitor Preferences), which the system doesn't clear when space runs low and which
 * a backup of the phone includes. Opened in a browser, to try it, they stay in the browser.
 *
 * Capacitor puts window.Capacitor and its plugins in the page itself, so there is nothing
 * to bundle. Built into app/www/app.js by scripts/build-app.mjs.
 */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var wall = $("wall");
  var playing = $("playing");
  var stage = $("stage");
  var native = window.Capacitor && window.Capacitor.isNativePlatform() ? window.Capacitor.Plugins : null;
  var kept = native && native.Preferences;
  var LOCAL = "local:";
  var frame = null;
  var opener = null;
  var listener = null;

  /** One piece's lab.get, lab.set, lab.remove and lab.keys, in the app's settings store. */
  function store(piece) {
    if (!kept) {
      var idb = null;
      try { idb = window.indexedDB; } catch { /* a browser that keeps nothing for this page */ }
      return window.LabShell.idbStore(idb, piece);
    }
    var mine = "lab:" + piece + ":";
    return {
      get: function (key) { return kept.get({ key: mine + key }).then(function (r) { return r.value; }); },
      set: function (key, value) { return kept.set({ key: mine + key, value: value }); },
      remove: function (key) { return kept.remove({ key: mine + key }); },
      keys: function () {
        return kept.keys().then(function (r) {
          return r.keys.filter(function (k) { return k.indexOf(mine) === 0; }).map(function (k) { return k.slice(mine.length); });
        });
      }
    };
  }

  /** Puts back what pieces kept in localStorage and the system has since cleared. */
  function restore() {
    if (!kept) return Promise.resolve();
    return kept.keys().then(function (r) {
      return Promise.all(r.keys.filter(function (k) { return k.indexOf(LOCAL) === 0; }).map(function (k) {
        return kept.get({ key: k }).then(function (saved) {
          var key = k.slice(LOCAL.length);
          if (saved.value !== null && localStorage.getItem(key) === null) localStorage.setItem(key, saved.value);
        }).catch(function () { /* one that can't be put back doesn't hold up the others */ });
      }));
    }).catch(function () { /* the pieces still play, from what the web view kept */ });
  }

  // A piece writes localStorage in its own frame; the browser tells this page about each change.
  if (kept)
    window.addEventListener("storage", function (event) {
      if (event.storageArea !== localStorage) return;
      if (event.key === null)
        kept.keys().then(function (r) {
          r.keys.forEach(function (k) { if (k.indexOf(LOCAL) === 0) kept.remove({ key: k }); });
        });
      else if (event.newValue === null) kept.remove({ key: LOCAL + event.key });
      else kept.set({ key: LOCAL + event.key, value: event.newValue });
    });

  function open(card) {
    var piece = card.getAttribute("data-piece");
    close();
    opener = card;
    frame = document.createElement("iframe");
    frame.title = card.getAttribute("data-title");
    frame.setAttribute("allow", "autoplay; fullscreen; gamepad");
    listener = window.LabShell.createShell(piece, function () { return frame; }, store(piece));
    window.addEventListener("message", listener);
    var own = frame;
    frame.addEventListener("load", function () {
      // A link out of the piece (or to a folder, which a phone answers with this page) leads back to the wall.
      var inside = false;
      try {
        inside = own.contentWindow.location.pathname.indexOf("/pieces/" + piece + "/") >= 0 && !own.contentDocument.querySelector('meta[name="lab-arcade"]');
      } catch { /* another site's page: not the piece */ }
      if (!inside && own === frame) close();
      else own.focus();
    });
    frame.src = "pieces/" + piece + "/index.html";
    $("now").textContent = frame.title;
    stage.replaceChildren(frame);
    playing.hidden = false;
    wall.inert = true;
  }

  /** Taking the frame away stops its sound and its loop too. */
  function close() {
    if (!frame) return;
    window.removeEventListener("message", listener);
    frame = null;
    stage.replaceChildren();
    playing.hidden = true;
    wall.inert = false;
    opener.focus();
  }

  $("back").addEventListener("click", close);
  if (native && native.App)
    native.App.addListener("backButton", function () {
      if (frame) close();
      else native.App.exitApp();
    });

  restore().then(function () {
    wall.addEventListener("click", function (event) {
      var card = event.target.closest("[data-piece]");
      if (card) open(card);
    });
    document.documentElement.setAttribute("data-ready", "");
  });
})();
