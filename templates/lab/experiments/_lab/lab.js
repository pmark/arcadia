/*
 * The Lab's store for experiments: `await lab.get(key)`, `await lab.set(key, value)`,
 * `await lab.remove(key)`, `await lab.keys()`. Each experiment has its own store,
 * named after its folder. Values are JSON.
 *
 * The same calls work on the Arcadia Operator app (/lab/<name>/) and once
 * deployed (/<name>/): the store sits at ../_lab/kv/<name>/ beside the page.
 * Writes are plain-text POSTs, so a sandboxed page can make them with no
 * preflight.
 *
 * To read one of the experiment's own files (JSON, text, a module), use
 * `lab.fetch("data.json")` or `import(lab.file("part.js"))`: on the Operator
 * app a page may read only its own files, and these add its token.
 */
(function () {
  "use strict";
  // The Lab's root is the folder above _lab/ (where this script lives); the experiment is the page's first folder below it.
  var script = document.currentScript;
  var root = new URL("../", script && script.src ? script.src : new URL("../_lab/lab.js", window.location.href));
  var name = window.location.pathname.slice(root.pathname.length).split("/")[0] || "";
  var base = new URL("_lab/kv/" + encodeURIComponent(name) + "/", root);
  // On the Arcadia Operator app each page carries its store's token; the deployed Lab needs none.
  var meta = document.querySelector('meta[name="arcadia-lab-token"]');
  var token = meta ? meta.getAttribute("content") : "";
  var at = function (key) {
    // Encoded, so a key like "a:b" is a key and never read as an address.
    var url = new URL(encodeURIComponent(key), base);
    if (token) url.searchParams.set("t", token);
    return url;
  };
  var KEY = /^[A-Za-z0-9._:-]{1,200}$/;

  function check(key) {
    if (typeof key !== "string" || !KEY.test(key) || /^\.+$/.test(key)) throw new Error("A Lab key is 1 to 200 letters, numbers or . _ : -");
  }

  async function reply(res) {
    var body = await res.json().catch(function () {
      return {};
    });
    if (!res.ok) throw new Error(body.message || "The Lab store said " + res.status);
    return body;
  }

  async function write(key, body) {
    check(key);
    return reply(await fetch(at(key), { method: "POST", headers: { "content-type": "text/plain" }, body: JSON.stringify(body) }));
  }

  var file = function (path) {
    var url = new URL(path, window.location.href);
    if (token) url.searchParams.set("t", token);
    return url.href;
  };

  window.lab = {
    name: name,
    file: file,
    fetch: function (path, init) {
      return fetch(file(path), init);
    },
    get: async function (key) {
      check(key);
      var value = (await reply(await fetch(at(key)))).value;
      return value === undefined ? null : value;
    },
    set: function (key, value) {
      return write(key, { value: value === undefined ? null : value }).then(function () {});
    },
    remove: function (key) {
      return write(key, { remove: true }).then(function () {});
    },
    keys: async function () {
      var url = new URL(base);
      if (token) url.searchParams.set("t", token);
      return (await reply(await fetch(url))).keys;
    }
  };
})();
