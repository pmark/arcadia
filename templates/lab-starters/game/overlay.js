// The buttons and words on top of the game: start screen, score, game over.
// Written with Preact + htm, which reads like React but needs no build step.
import { h, render } from "preact";
import { useEffect, useState } from "preact/hooks";
import htm from "htm";
import { store } from "./store.js";
import { unlockSound } from "./sounds.js";
import { GAME_NAME, PLAYER, BUTTON_COLOR } from "./game-settings.js";

const html = htm.bind(h);

function useStore() {
  const [state, setState] = useState(store.get());
  useEffect(() => {
    const unsubscribe = store.subscribe(setState);
    // Catch up on anything that changed before this subscribed.
    setState(store.get());
    return unsubscribe;
  }, []);
  return state;
}

function play() {
  unlockSound();
  store.set({ screen: "play" });
}

function Overlay() {
  const s = useStore();
  return html`
    <div class="hud">
      ${s.screen === "play" && html`<span class="pill">⭐ ${s.score}</span><span class="pill">${"❤️".repeat(Math.max(0, s.lives))}</span>`}
      <span class="grow"></span>
      <button class="pill tap" onClick=${() => store.set({ muted: !s.muted })} aria-label=${s.muted ? "Sound on" : "Sound off"}>${s.muted ? "🔇" : "🔊"}</button>
    </div>
    ${s.screen === "start" &&
    html`<div class="panel tap">
      <div class="big">${PLAYER}</div>
      <h1>${GAME_NAME}</h1>
      <p>Catch the good things. Dodge the bad ones!</p>
      <button class="go" style=${{ background: BUTTON_COLOR }} onClick=${play}>Tap to play</button>
      ${s.best > 0 && html`<p>Best: ${s.best}</p>`}
    </div>`}
    ${s.screen === "over" &&
    html`<div class="panel tap">
      <h1>Game over</h1>
      <p class="score">⭐ ${s.score}</p>
      <p>${s.newBest ? "A new best score! 🎉" : `Best: ${s.best}`}</p>
      <button class="go" style=${{ background: BUTTON_COLOR }} onClick=${play}>Play again</button>
    </div>`}
  `;
}

export function startOverlay(holder) {
  render(html`<${Overlay} />`, holder);
}
