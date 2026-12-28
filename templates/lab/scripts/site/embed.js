/*
 * /embed.js: one pasted line on any web page becomes a piece of this site, as
 * a player, card, banner or button:
 *
 *   <script src="https://<site>/embed.js" data-piece="<name>" data-show="player|card|banner|button" async></script>
 *
 * It reads only its own tag (data-piece, data-show and its own address), puts
 * one frame of /embed/<piece>/<size>/ right after it, and sizes that frame
 * with !important inline styles so the page's own styles can't bend it. The
 * frame tells it the card's or banner's height and the button's width; a
 * message from any other window is ignored. It reads nothing else on the page,
 * sets no cookie and stores nothing. Each line is its own: two on one page
 * never share a frame.
 *
 * Built into public-site/embed.js by scripts/build-site.mjs, which fills in SIZES.
 */
(function () {
  "use strict";
  var SIZES = /* SIZES */ {};
  var tag = document.currentScript;
  if (!tag || !tag.src) return;
  var piece = tag.getAttribute("data-piece") || "";
  var show = tag.getAttribute("data-show") || "card";
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(piece) || !Object.prototype.hasOwnProperty.call(SIZES, show)) return;
  var at = new URL("embed/" + piece + "/" + show + "/", tag.src);
  var frame = document.createElement("iframe");
  var set = function (name, value) {
    frame.style.setProperty(name, value, "important");
  };
  var base = { border: "0", margin: "0", padding: "0", "box-sizing": "border-box", "min-width": "0", "min-height": "0", "max-height": "none", background: "transparent", "color-scheme": "normal", float: "none", position: "static", transform: "none", opacity: "1", visibility: "visible" };
  var css = SIZES[show].css;
  for (var name in base) set(name, base[name]);
  for (var key in css) set(key, css[key]);
  frame.src = at.href;
  frame.title = piece;
  frame.setAttribute("referrerpolicy", "origin");
  frame.setAttribute("allow", "autoplay; fullscreen");
  frame.setAttribute("data-lab-embed", show);
  tag.parentNode.insertBefore(frame, tag.nextSibling);
  var clamp = function (n, low, high) {
    return Math.max(low, Math.min(high, Math.ceil(n)));
  };
  window.addEventListener("message", function (event) {
    var data = event.data;
    if (event.source !== frame.contentWindow || event.origin !== at.origin || !data || data.labEmbed !== show) return;
    if (typeof data.title === "string" && data.title) frame.title = data.title.slice(0, 120);
    if ((show === "card" || show === "banner") && isFinite(data.height) && data.height > 0) set("height", clamp(data.height, 40, 1200) + "px");
    if (show === "button" && isFinite(data.width) && data.width > 0) set("width", clamp(data.width + 2, 44, 480) + "px");
  });
})();
