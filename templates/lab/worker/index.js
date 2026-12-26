/*
 * The Lab's one Worker. The public site is static assets (public-site/, built
 * from only the shown pieces), served by Cloudflare with the headers in
 * public-site/_headers before this code runs; the Worker answers only what no
 * file matches. The site keeps no data on a server: what a piece saves stays
 * in the visitor's own browser (public-site/play/shell.js).
 */
export default {
  async fetch(request, env) {
    return env.ASSETS.fetch(request);
  }
};
