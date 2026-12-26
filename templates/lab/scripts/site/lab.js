/*
 * The Lab's store on the public site: the same `await lab.get(key)`,
 * `await lab.set(key, value)`, `await lab.remove(key)` and `await lab.keys()`
 * as experiments/_lab/lab.js on the Operator app, so a piece runs unchanged.
 *
 * Here the piece runs in a sandboxed frame of its shell (/play/<name>/), and
 * the calls go by message to that shell, which keeps them in the visitor's
 * own browser. Nothing is sent to a server. Opened anywhere but its shell, or
 * where the browser keeps nothing, the piece still runs: lab.get reads null,
 * lab.keys reads [], and lab.set says it could not save.
 *
 * Built into public-site/pieces/_lab/lab.js by scripts/build-site.mjs, in place of
 * experiments/_lab/lab.js.
 */
(function () {
  "use strict";
  // The site's root is the folder above _lab/ (where this script lives); the piece is the page's first folder below it.
  var script = document.currentScript;
  var root = new URL("../", script && script.src ? script.src : new URL("../_lab/lab.js", window.location.href));
  var name = window.location.pathname.slice(root.pathname.length).split("/")[0] || "";
  var KEY = /^[A-Za-z0-9._:-]{1,200}$/;
  var WAIT_MS = 10000;
  var shell = window.parent !== window ? window.parent : null;
  var waiting = {};
  var next = 1;

  function check(key) {
    if (typeof key !== "string" || !KEY.test(key) || /^\.+$/.test(key)) throw new Error("A Lab key is 1 to 200 letters, numbers or . _ : -");
  }

  window.addEventListener("message", function (event) {
    var m = event.data;
    if (!shell || event.source !== shell || !m || m.lab !== 1 || !waiting[m.id]) return;
    var w = waiting[m.id];
    delete waiting[m.id];
    clearTimeout(w.timer);
    if (m.ok) w.resolve(m);
    else w.reject(Object.assign(new Error(m.error || "The site didn't keep that"), { code: m.code }));
  });

  function ask(op, key, value) {
    return new Promise(function (resolve, reject) {
      if (!shell) {
        var none = { ok: true, value: null, keys: [] };
        if (op === "set") reject(Object.assign(new Error("This piece saves only when it plays from its page on the site (play/" + name + "/), so that wasn't saved"), { code: "no-shell" }));
        else resolve(none);
        return;
      }
      var id = next++;
      waiting[id] = {
        resolve: resolve,
        reject: reject,
        timer: setTimeout(function () {
          delete waiting[id];
          reject(Object.assign(new Error("The site didn't answer, so " + (op === "set" ? "that wasn't saved" : "nothing was read")), { code: "no-answer" }));
        }, WAIT_MS)
      };
      var message = { lab: 1, id: id, op: op };
      if (key !== undefined) message.key = key;
      if (value !== undefined) message.value = value;
      // The shell checks that this came from its own frame; "*" because the shell may sit on any site that embeds it.
      shell.postMessage(message, "*");
    });
  }

  window.lab = {
    name: name,
    get: async function (key) {
      check(key);
      var value = (await ask("get", key)).value;
      return value == null ? null : JSON.parse(value);
    },
    set: async function (key, value) {
      check(key);
      await ask("set", key, JSON.stringify(value === undefined ? null : value));
    },
    remove: async function (key) {
      check(key);
      await ask("remove", key);
    },
    keys: async function () {
      return (await ask("keys")).keys;
    }
  };
})();
