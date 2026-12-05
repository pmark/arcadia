# Arcadia tmux terminal prototype

A standalone browser terminal for one existing Arcadia tmux session. xterm.js renders the live tmux client over a WebSocket, including ANSI output and screen redraws. The prototype runs separately from Mission Control and the Arcadia worker.

## Run

Use Node.js 22, npm, and tmux 3.7. Install with `npm ci` in this directory. The xterm.js package is the published build of commit [`f447274`](https://github.com/nwparker/xterm.js/tree/f447274f430fd22513f6adbf9862d19524471c04), the `6.0.0` tag in the linked fork.

1. Start a disposable Arcadia-named session on its own tmux socket with `tmux -L arcadia-terminal-demo new-session -d -s arcadia-terminal-demo /bin/sh`.
2. Start the viewer with `npm start -- --session arcadia-terminal-demo --socket "$(tmux -L arcadia-terminal-demo display-message -p '#{socket_path}')"`. Open the private pairing link printed by the server on the same host. For an existing session on the default socket, pass only its exact `arcadia-…` name.
3. From another terminal, run `tmux -L arcadia-terminal-demo send-keys -t '=arcadia-terminal-demo:' 'echo LIVE_FROM_TMUX' Enter`. `LIVE_FROM_TMUX` appears in the browser. Resize the browser, then disconnect and reconnect. The same session stays alive.
4. To test keyboard input, stop the viewer and restart it with `--interactive` on the same disposable session. Open the new pairing link, focus the terminal and run `echo FROM_BROWSER`. Verify the output in the browser and with `tmux -L arcadia-terminal-demo capture-pane -p -t '=arcadia-terminal-demo:'`.
5. Stop the viewer with Ctrl+C. Clean up the session you created with `tmux -L arcadia-terminal-demo kill-session -t '=arcadia-terminal-demo'`.

Run `npm test` to check that a read-only browser can see live output without interfering with native tmux input. The test starts and stops its own session.

The listener binds to loopback. The printed pairing link grants access until the server stops and should stay private. By default the browser cannot send keystrokes, and its tmux client does not participate in window sizing. Interactive mode is loopback-only. To use an existing, separately authorized private HTTPS proxy, pass its exact origin with `--origin` in read-only mode. A proxy needs to forward `/` and support WebSocket upgrades at `/terminal`.
