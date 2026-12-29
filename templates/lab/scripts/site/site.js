/*
 * The public site's one page script, for its own pages and its embeds
 * (/embed/<piece>/<size>/). Every page reads without it. It does five things:
 * a player starts only when pressed, putting the piece's shell (/play/<piece>/)
 * where its picture was; Copy copies a line from "Put it on your site"; an
 * embed tells the page that framed it its size and title, so /embed.js can fit
 * the frame; and a piece borrowed from another Arcadia site appears, running
 * from that maker's own embed, only while the maker's /lab-site.json still
 * offers it. When the operator lets visitors see what's hot, it reads this
 * site's own /hot.json, puts "Hot now" at the top of the front page and the
 * numbers on each card. Apart from that and the maker's list, without
 * cookies, it reads no other page and sends nothing anywhere.
 *
 * Built into public-site/site.js by scripts/build-site.mjs.
 */
(function () {
  "use strict";
  var players = document.querySelectorAll(".player[data-play]");
  for (var i = 0; i < players.length; i++) press(players[i]);

  function press(box) {
    var go = box.querySelector("[data-press]");
    if (!go) return;
    go.addEventListener("click", function (event) {
      event.preventDefault();
      var frame = document.createElement("iframe");
      frame.src = box.getAttribute("data-play");
      frame.title = box.getAttribute("data-title") || "Piece";
      frame.setAttribute("allow", "autoplay; fullscreen");
      box.replaceChildren(frame);
      box.classList.add("playing");
      frame.focus();
    });
  }

  // "Put it on your site": a site without its address in site.json shows a stand-in; this page knows its own.
  var put = document.querySelector(".put[data-stand-in]");
  if (put) {
    var base = new URL("../", location.href).href;
    var codes = put.querySelectorAll("code");
    for (var c = 0; c < codes.length; c++) codes[c].textContent = codes[c].textContent.split(put.getAttribute("data-stand-in")).join(base);
  }
  var copies = document.querySelectorAll("[data-copy]");
  for (var k = 0; k < copies.length; k++)
    copies[k].addEventListener("click", function (event) {
      var button = event.currentTarget;
      var code = document.getElementById(button.getAttribute("data-copy"));
      var label = button.textContent;
      var said = function (words) {
        button.textContent = words;
        setTimeout(function () {
          button.textContent = label;
        }, 2000);
      };
      if (!code || !navigator.clipboard) return said("Select it and copy");
      navigator.clipboard.writeText(code.textContent).then(
        function () {
          said("Copied");
        },
        function () {
          said("Select it and copy");
        }
      );
    });

  // Borrowed pieces (scripts/site/pages.mjs): each stays hidden until its maker's /lab-site.json still offers it.
  var borrowed = document.querySelectorAll("[data-borrow]");
  var lists = {};
  for (var b = 0; b < borrowed.length; b++) (lists[borrowed[b].getAttribute("data-borrow")] = lists[borrowed[b].getAttribute("data-borrow")] || []).push(borrowed[b]);
  for (var list in lists) ask(list, lists[list]);

  // In a gallery's strip, the stops after the open one.
  var after = [];
  for (var stop_ = document.querySelector('.strip a[aria-current="true"]'); stop_ && (stop_ = stop_.nextElementSibling); ) after.push(stop_);

  // Every element of one borrowed piece leaves together: its card and its gallery stop. `silent`: its maker still
  // offers it, but its frame never said it was there.
  function leave(el, silent) {
    var all = document.querySelectorAll("[data-borrow]");
    for (var n = 0; n < all.length; n++)
      if (all[n].getAttribute("data-borrow") === el.getAttribute("data-borrow") && all[n].getAttribute("data-from") === el.getAttribute("data-from")) {
        if (all[n].tagName === "A") skip(all[n]);
        all[n].remove();
      }
    reopen(silent);
  }

  // Previous and Next pass over a stop that is leaving, or go when there's none beyond it.
  function skip(stop) {
    var steps = document.querySelectorAll(".gallery a.quiet");
    for (var s = 0; s < steps.length; s++) {
      if (steps[s].href !== stop.href) continue;
      var beyond = steps[s].textContent === "Next" ? stop.nextElementSibling : stop.previousElementSibling;
      if (beyond) steps[s].href = beyond.href;
      else steps[s].remove();
    }
  }

  // A gallery whose large piece left opens another stop instead of an empty space: one of this site's own, or a
  // borrowed one its maker is known to offer. After a silent frame only a later one, so two silent ones can't take turns.
  var onlyLater = false;
  function reopen(silent) {
    onlyLater = onlyLater || Boolean(silent);
    var gallery = document.querySelector(".gallery");
    if (!gallery || gallery.querySelector("article")) return;
    var next = document.querySelector(".strip a:not([data-borrow])");
    var offered = document.querySelectorAll(".strip a[data-borrow]:not([hidden])");
    for (var o = 0; o < offered.length && !next; o++) if (!onlyLater || after.indexOf(offered[o]) >= 0) next = offered[o];
    if (next) location.replace(next.href);
  }

  // One read of the maker's list per page, without cookies or referrer; no answer in time is the same as no.
  function ask(at, els) {
    var done = false;
    var stop = typeof AbortController === "function" ? new AbortController() : null;
    var answer = function (json) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      var offered = {};
      var pieces = json && Array.isArray(json.pieces) ? json.pieces : [];
      for (var p = 0; p < pieces.length; p++) if (pieces[p] && typeof pieces[p].id === "string" && pieces[p].embed && typeof pieces[p].embed === "object") offered[pieces[p].id] = pieces[p].embed;
      for (var e = 0; e < els.length; e++) {
        var embed = Object.prototype.hasOwnProperty.call(offered, els[e].getAttribute("data-from")) ? offered[els[e].getAttribute("data-from")] : null;
        if (!embed || typeof embed[els[e].getAttribute("data-show")] !== "string") leave(els[e]);
        else if (els[e].tagName === "ARTICLE") run(els[e]);
        else els[e].hidden = false;
      }
      reopen();
    };
    var timer = setTimeout(function () {
      if (stop) stop.abort();
      answer(null);
    }, 8000);
    if (!/^https:\/\//.test(at) || typeof fetch !== "function") return answer(null);
    fetch(at, { credentials: "omit", referrerPolicy: "no-referrer", cache: "no-cache", signal: stop ? stop.signal : undefined })
      .then(function (res) {
        return res.ok ? res.json() : null;
      })
      .then(answer, function () {
        answer(null);
      });
  }

  // The piece runs from its maker's own embed, in the maker's sandbox; a frame that never says it is there leaves.
  function run(el) {
    var at = new URL(el.getAttribute("data-frame"));
    if (at.protocol !== "https:") return leave(el);
    var show = el.getAttribute("data-show");
    var frame = document.createElement("iframe");
    frame.src = at.href;
    frame.className = "art borrowed";
    frame.title = (el.querySelector("h2") || el).textContent.trim() + " by " + el.getAttribute("data-by");
    frame.setAttribute("allow", "autoplay; fullscreen");
    frame.setAttribute("referrerpolicy", window.origin === "null" ? "no-referrer" : "origin");
    frame.setAttribute("data-show", show);
    var art = el.querySelector(".art");
    if (art) art.replaceWith(frame);
    else el.prepend(frame);
    var heard = false;
    // The operator's Preview is sandboxed, and so is every frame in it: there the maker's page speaks as "null" too.
    var sandboxed = self.origin === "null";
    window.addEventListener("message", function (event) {
      var data = event.data;
      if (event.source !== frame.contentWindow || (event.origin !== at.origin && !(sandboxed && event.origin === "null")) || !data || data.labEmbed !== show) return;
      heard = true;
      if (show === "card" && isFinite(data.height) && data.height > 0) frame.style.height = Math.max(40, Math.min(1200, Math.ceil(data.height))) + "px";
    });
    el.hidden = false;
    setTimeout(function () {
      if (!heard) leave(el, true);
    }, 12000);
  }

  // What's hot: only pieces with enough plays are in the answer, so a quiet site shows nothing at all.
  var hotAt = document.body.getAttribute("data-hot");
  if (hotAt && typeof fetch === "function")
    fetch(hotAt, { credentials: "omit" })
      .then(function (res) {
        return res.ok ? res.json() : null;
      })
      .then(function (json) {
        var rows = json && Array.isArray(json.pieces) ? json.pieces.filter(function (p) { return p && p.plays > 0; }) : [];
        for (var r = 0; r < rows.length; r++) {
          var cards = document.querySelectorAll('article[data-piece="' + rows[r].id + '"]');
          for (var a = 0; a < cards.length; a++) (cards[a].querySelector("h1, h2") || cards[a]).insertAdjacentElement("afterend", line(rows[r], "count"));
        }
        var front = document.querySelector('body[data-layout="front"] .front');
        if (front && rows.length) front.before(hotNow(rows.slice(0, 3)));
      })
      .catch(function () { /* no numbers today */ });

  function many(n, one, more) {
    return n.toLocaleString() + " " + (n === 1 ? one : more);
  }
  function line(p, name) {
    var el = document.createElement("p");
    el.className = name;
    var words = ["About " + many(p.plays, "play", "plays") + " this week"];
    if (p.newcomers > 0) words.push(many(p.newcomers, "new player", "new players"));
    if (p.growth >= 10) words.push("up " + p.growth.toLocaleString() + "% on the week before");
    el.textContent = words.join(", ");
    return el;
  }
  function hotNow(rows) {
    var box = document.createElement("section");
    box.className = "hot";
    box.setAttribute("aria-labelledby", "hot-title");
    var title = document.createElement("h2");
    title.id = "hot-title";
    title.textContent = "Hot now";
    var list = document.createElement("ol");
    for (var h = 0; h < rows.length; h++) {
      var item = document.createElement("li");
      var link = document.createElement("a");
      link.href = new URL(rows[h].id + "/", new URL(hotAt, location.href)).href;
      link.textContent = rows[h].title;
      item.append(link, line(rows[h], "count"));
      list.append(item);
    }
    box.append(title, list);
    return box;
  }

  // An embed: tell the framing page how big it is, so a card or banner never cuts off and a button fits its words.
  var body = document.body;
  if (body.getAttribute("data-layout") !== "embed" || window.parent === window) return;
  var show = body.getAttribute("data-show");
  var main = document.querySelector("main");
  var tell = function () {
    // A button's whole words, even while the frame is still narrower than they are.
    var width = show === "button" ? main.firstElementChild.scrollWidth : main.getBoundingClientRect().width;
    window.parent.postMessage({ labEmbed: show, title: body.getAttribute("data-title"), width: Math.ceil(width), height: Math.ceil(main.getBoundingClientRect().height) }, "*");
  };
  tell();
  if (typeof ResizeObserver === "function") new ResizeObserver(tell).observe(main);
  window.addEventListener("load", tell);
})();
