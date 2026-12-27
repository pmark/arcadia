/*
 * The public site's one page script, for its own pages and its embeds
 * (/embed/<piece>/<size>/). Every page reads without it. It does three things:
 * a player starts only when pressed, putting the piece's shell (/play/<piece>/)
 * where its picture was; Copy copies a line from "Put it on your site"; and an
 * embed tells the page that framed it its size and title, so /embed.js can fit
 * the frame. It reads no other page and sends nothing anywhere.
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
