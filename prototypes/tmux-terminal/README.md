# Arcadia Sessions prototype

The Sessions view lists active Arcadia tmux sessions. Open a row to attach an xterm.js terminal over a WebSocket. It runs separately from Mission Control and the Arcadia worker.

## Try the demo

From this directory with Node.js 22 and tmux 3.7, run `npm ci`, then `npm start -- --demo`. Open the private pairing link printed by the server. The demo starts two live sessions on a separate tmux socket and stops automatically after four hours or when the server exits.

1. Open `arcadia-demo-console`. Select **Keyboard**, type `ping`, and press Enter. The pane responds with `pong`.
2. Select **Sessions**, then open `arcadia-demo-monitor`. A heartbeat appears every five seconds. This session is read-only.
3. Disconnect and reconnect. tmux continues running while the browser is disconnected.

For a private phone preview, add `--tailnet-address` followed by this host’s assigned Tailscale IPv4 address. The demo binds only to that address. This mode accepts input only in the built-in demo console. Keep the printed pairing link private. Its token expires when the preview stops.

## Use existing local sessions

Run `npm start` to list active `arcadia-…` sessions from the host’s default tmux socket in read-only mode. Pass `--socket` for a different socket. Repeat `--session arcadia-<name>` to limit the list. To use keyboard input with existing sessions, pass `--interactive` with the exact session names allowed to receive input. Existing-session interaction is loopback-only. An existing private HTTPS proxy may use an exact `--origin` for read-only viewing. It needs to forward `/sessions`, the same-origin assets and API, and WebSocket upgrades at `/terminal`.

Run `npm test` to verify authenticated discovery, session filtering, and live read-only viewing without interfering with native tmux input. The smoke test uses its own tmux socket. The xterm.js package matches the [`6.0.0` tag in the linked fork](https://github.com/nwparker/xterm.js/tree/f447274f430fd22513f6adbf9862d19524471c04).

## Live access through Tailscale Serve

The live bridge supports a bounded operator trial through Tailscale Serve. Use the approved `.ts.net` HTTPS origin, the exact allowed Tailscale login in `--tailscale-login`, and repeat `--session` for each approved, running tmux session. The backend listens on loopback. Serve supplies the verified account, and the per-launch pairing link supplies the second check. Configure a dedicated private Serve route to the loopback port. The bridge expires after 30 minutes.

Adding `--interactive` enables **Take control**. Every remote terminal opens read-only. One browser at a time can send keys to each session. **Release control**, disconnecting, or expiry ends keyboard access. Taking control has the same permissions as attaching locally, including access to the session’s tmux bindings. The session list pins the approved instances at launch. Replacing a tmux session requires a fresh trial.
