/*
 * The public site's shell for one piece: /play/<name>/ runs the piece in a
 * sandboxed frame (no allow-same-origin, so the piece has an opaque origin and
 * can't touch the site, another piece or this shell) and keeps what the piece
 * saves in the visitor's own browser (IndexedDB), one database per piece.
 *
 * The piece's ../_lab/lab.js asks by message: { lab: 1, id, op, key, value }.
 * The shell answers only its own frame, and only for its own piece: a message
 * from anywhere else gets no answer, and one naming another piece is refused.
 * The piece's name comes from this page (<meta name="lab-piece">), never from
 * a message. Saves stay local. Only aggregate play signals go to the Worker.
 *
 * Built into public-site/play/shell.js by scripts/build-site.mjs.
 */
(function (root) {
  "use strict";
  var NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;
  var KEY = /^[A-Za-z0-9._:-]{1,200}$/;
  var OPS = { get: 1, set: 1, remove: 1, keys: 1 };
  var MAX_VALUE = 64 * 1024;
  var MAX_KEYS = 1000;
  var NO_ROOM = "This browser has no room left for this piece's saves, so that wasn't saved";
  var NO_STORE = "This browser isn't keeping saves for this site, so that wasn't saved";
  var keyOk = function (key) {
    return typeof key === "string" && KEY.test(key) && !/^\.+$/.test(key);
  };
  var bytes = function (text) {
    return new TextEncoder().encode(text).length;
  };

  /** Why a write failed, in the visitor's words: the browser is full, or keeps nothing here. */
  function failure(error) {
    var name = error && error.name;
    if (name === "QuotaExceededError" || name === "NS_ERROR_DOM_QUOTA_REACHED") return { error: NO_ROOM, code: "no-room" };
    return { error: NO_STORE, code: "no-store" };
  }

  /** One piece's saves in IndexedDB: database "lab-piece:<name>", one object store of JSON texts. */
  function idbStore(idb, piece) {
    var opened = null;
    function open() {
      if (!opened) {
        opened = new Promise(function (resolve, reject) {
          var req;
          try {
            req = idb.open("lab-piece:" + piece, 1);
          } catch (error) {
            reject(error);
            return;
          }
          req.onupgradeneeded = function () {
            req.result.createObjectStore("saves");
          };
          req.onsuccess = function () {
            resolve(req.result);
          };
          req.onerror = function () {
            reject(req.error);
          };
          req.onblocked = function () {
            reject(new Error("blocked"));
          };
        });
        // A refusal isn't kept: the next call asks the browser again.
        opened.catch(function () {
          opened = null;
        });
      }
      return opened;
    }
    function run(mode, work) {
      return open().then(function (db) {
        return new Promise(function (resolve, reject) {
          var tx = db.transaction("saves", mode);
          var out = { value: undefined };
          work(tx.objectStore("saves"), out, tx);
          tx.oncomplete = function () {
            if (out.refused) reject(out.refused);
            else resolve(out.value);
          };
          tx.onabort = tx.onerror = function () {
            reject(out.refused || tx.error || new Error("aborted"));
          };
        });
      });
    }
    return {
      get: function (key) {
        return run("readonly", function (s, out) {
          var r = s.get(key);
          r.onsuccess = function () {
            out.value = typeof r.result === "string" ? r.result : null;
          };
        });
      },
      set: function (key, text) {
        return run("readwrite", function (s, out, tx) {
          var has = s.getKey(key);
          has.onsuccess = function () {
            if (has.result !== undefined) return void s.put(text, key);
            var count = s.count();
            count.onsuccess = function () {
              if (count.result >= MAX_KEYS) {
                out.refused = { error: "A piece keeps up to 1,000 saves", code: "too-many" };
                tx.abort();
              } else s.put(text, key);
            };
          };
        });
      },
      remove: function (key) {
        return run("readwrite", function (s) {
          s.delete(key);
        });
      },
      keys: function () {
        return run("readonly", function (s, out) {
          var r = s.getAllKeys();
          r.onsuccess = function () {
            out.value = r.result.map(String);
          };
        });
      }
    };
  }

  /**
   * The shell's answer to one message. `frame()` is the piece's iframe; `store`
   * is this piece's saves. Returns a promise of the reply sent, or null when
   * the message was ignored (not from the frame, or not a Lab message).
   */
  function createShell(piece, frame, store) {
    if (!NAME.test(piece)) throw new Error("The shell needs its piece's name");
    return function onMessage(event) {
      var own = frame();
      if (!own || !event || event.source == null || event.source !== own.contentWindow) return null;
      var m = event.data;
      if (!m || typeof m !== "object" || m.lab !== 1 || typeof m.id !== "number" || !OPS[m.op]) return null;
      var source = event.source;
      var answer = function (body) {
        body.lab = 1;
        body.id = m.id;
        // The piece's origin is opaque, so "*" is the only target there is; the reply goes to the frame alone.
        source.postMessage(body, "*");
        return body;
      };
      var work;
      if ("piece" in m && m.piece !== piece) work = Promise.resolve({ ok: false, error: "A piece reads and saves only its own data", code: "not-yours" });
      else if (m.op !== "keys" && !keyOk(m.key)) work = Promise.resolve({ ok: false, error: "A Lab key is 1 to 200 letters, numbers or . _ : -", code: "bad-key" });
      else if (m.op === "set" && typeof m.value !== "string") work = Promise.resolve({ ok: false, error: "Send the value as JSON text", code: "bad-value" });
      else if (m.op === "set" && bytes(m.value) > MAX_VALUE) work = Promise.resolve({ ok: false, error: "Values are up to 64 KB", code: "too-big" });
      else if (m.op === "get")
        work = store.get(m.key).then(
          function (value) {
            return { ok: true, value: value == null ? null : value };
          },
          function () {
            // Nothing can have been saved where the browser keeps nothing.
            return { ok: true, value: null };
          }
        );
      else if (m.op === "keys")
        work = store.keys().then(
          function (keys) {
            return { ok: true, keys: keys };
          },
          function () {
            return { ok: true, keys: [] };
          }
        );
      else if (m.op === "remove")
        work = store.remove(m.key).then(
          function () {
            return { ok: true };
          },
          function () {
            return { ok: true };
          }
        );
      else
        work = store.set(m.key, m.value).then(
          function () {
            return { ok: true };
          },
          function (error) {
            // The shell's own refusals carry words and a code; anything the browser threw is read by its name.
            var why = error && typeof error.error === "string" && typeof error.code === "string" ? error : failure(error);
            return { ok: false, error: why.error, code: why.code };
          }
        );
      return work.then(answer);
    };
  }

  /** Saves kept only in this page: what a shell with an opaque origin (the Operator app's Preview) keeps. */
  function memoryStore() {
    var saves = new Map();
    return {
      get: function (key) {
        return Promise.resolve(saves.has(key) ? saves.get(key) : null);
      },
      set: function (key, text) {
        if (!saves.has(key) && saves.size >= MAX_KEYS) return Promise.reject({ error: "A piece keeps up to 1,000 saves", code: "too-many" });
        saves.set(key, text);
        return Promise.resolve();
      },
      remove: function (key) {
        saves.delete(key);
        return Promise.resolve();
      },
      keys: function () {
        return Promise.resolve(Array.from(saves.keys()));
      }
    };
  }

  var IN_PAGE = "Preview: what this piece saves lasts only while this page is open.";
  root.LabShell = { createShell: createShell, idbStore: idbStore, memoryStore: memoryStore, NO_ROOM: NO_ROOM, NO_STORE: NO_STORE, IN_PAGE: IN_PAGE };

  var doc = root.document;
  var meta = doc && doc.querySelector('meta[name="lab-piece"]');
  if (!meta) return;
  var piece = meta.getAttribute("content") || "";
  // The published shell has its site's origin. An opaque one (a preview, or a frame sandboxed without
  // allow-same-origin) can keep nothing past the page, so it keeps saves in the page and says so.
  var opaque = root.origin === "null";
  if (!opaque && typeof root.fetch === "function") {
    root.addEventListener("load", function () {
      var host = "unknown";
      try {
        var ancestors = root.location.ancestorOrigins;
        var outer = ancestors && ancestors[ancestors.length - 1];
        // Embed and shell share an origin, so the embed's origin-only referrer
        // also works in browsers without ancestorOrigins.
        if (!outer || outer === "null") {
          try {
            if (root.top === root.parent) outer = root.parent.location.origin;
            else outer = root.parent.document.referrer;
          } catch { /* cross-origin parent */ }
        }
        var at = new URL(outer || doc.referrer || "about:blank");
        if (/^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*$/.test(at.hostname)) host = at.hostname;
      } catch { /* attribution is optional */ }
      // Has this browser played the piece before? It alone remembers, as a plain "1" with no date or name, and only
      // the yes or no is sent. A browser that keeps nothing can't say, so it never counts as new.
      function firstTime() {
        try {
          var key = "lab-played:" + piece;
          if (root.localStorage.getItem(key) !== null) return 0;
          root.localStorage.setItem(key, "1");
          return 1;
        } catch {
          return 0;
        }
      }
      function count(plays, seconds, isNew) {
        var fields = new URLSearchParams({ piece: piece, host: host, plays: plays, seconds: seconds, new: isNew });
        void root.fetch("/_lab/plays?" + fields, {
          method: "POST", headers: { "x-lab-play": "1" }, mode: "same-origin",
          credentials: "omit", referrerPolicy: "no-referrer", keepalive: true
        }).catch(function () {});
      }
      // One play per shell document, even if its game reloads. Measure
      // foreground time only, and never retry a failed signal.
      count(1, 0, firstTime());
      var started = doc.hidden ? null : performance.now();
      function flush() {
        if (started === null) return;
        var elapsed = Math.floor((performance.now() - started) / 1000);
        if (elapsed > 0) count(0, Math.min(60, elapsed), 0);
        started += elapsed * 1000;
      }
      root.setInterval(flush, 15000);
      doc.addEventListener("visibilitychange", function () {
        if (doc.hidden) flush();
        started = doc.hidden ? null : performance.now();
      });
      root.addEventListener("pagehide", function () {
        flush();
        started = null;
      });
      root.addEventListener("pageshow", function () {
        if (!doc.hidden && started === null) started = performance.now();
      });
    }, { once: true });
  }
  var idb;
  try {
    idb = opaque ? null : root.indexedDB || null;
  } catch {
    // A browser that keeps no data for this site may refuse even to name IndexedDB.
    idb = null;
  }
  if (opaque)
    doc.addEventListener("DOMContentLoaded", function () {
      var note = doc.createElement("p");
      note.className = "lab-in-page";
      note.setAttribute("role", "status");
      note.textContent = IN_PAGE;
      doc.body.insertBefore(note, doc.body.firstChild);
    });
  var store = opaque
    ? memoryStore()
    : idb
    ? idbStore(idb, piece)
    : {
        get: function () {
          return Promise.reject(new Error("no store"));
        },
        set: function () {
          return Promise.reject(new Error("no store"));
        },
        remove: function () {
          return Promise.reject(new Error("no store"));
        },
        keys: function () {
          return Promise.reject(new Error("no store"));
        }
      };
  // Listening before the frame's page can ask: this script runs from the shell's <head>.
  root.addEventListener(
    "message",
    createShell(
      piece,
      function () {
        return doc.querySelector("iframe[data-piece]");
      },
      store
    )
  );
})(this);
