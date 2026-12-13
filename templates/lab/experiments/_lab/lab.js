/*
 * The Lab's store for experiments: `await lab.get(key)`, `await lab.set(key, value)`,
 * `await lab.remove(key)`, `await lab.keys()`. Each experiment has its own store,
 * named after its folder. Values are JSON.
 *
 * The same calls work on the Arcadia Operator app (/lab/<name>/) and once
 * deployed (/<name>/): the store sits at ../_lab/kv/<name>/ beside the page.
 * Writes are plain-text POSTs, so a sandboxed page can make them with no
 * preflight.
 */
(function () {
  "use strict";
  var here = new URL(".", window.location.href);
  var parts = here.pathname.split("/").filter(Boolean);
  var name = parts[parts.length - 1] || "";
  var base = new URL("../_lab/kv/" + encodeURIComponent(name) + "/", here);
  var KEY = /^[A-Za-z0-9._:-]{1,200}$/;

  function check(key) {
    if (typeof key !== "string" || !KEY.test(key)) throw new Error("A Lab key is 1 to 200 letters, numbers or . _ : -");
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
    return reply(await fetch(new URL(key, base), { method: "POST", headers: { "content-type": "text/plain" }, body: JSON.stringify(body) }));
  }

  window.lab = {
    name: name,
    get: async function (key) {
      check(key);
      var value = (await reply(await fetch(new URL(key, base)))).value;
      return value === undefined ? null : value;
    },
    set: function (key, value) {
      return write(key, { value: value === undefined ? null : value }).then(function () {});
    },
    remove: function (key) {
      return write(key, { remove: true }).then(function () {});
    },
    keys: async function () {
      return (await reply(await fetch(base))).keys;
    }
  };
})();
