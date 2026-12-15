// Starts everything: the background, the game and the buttons on top.
import Phaser from "phaser";
import { FANCY_BACKGROUND, SKY_TOP, SKY_BOTTOM } from "./game-settings.js";
import { PlayScene } from "./scenes/play.js";
import { startOverlay } from "./overlay.js";
import { loadBest } from "./store.js";

const stage = document.getElementById("stage");
stage.style.setProperty("--sky-top", SKY_TOP);
stage.style.setProperty("--sky-bottom", SKY_BOTTOM);

if (FANCY_BACKGROUND) {
  // Loaded only when it's on, so a plain game never downloads Three.js.
  import("./background.js")
    .then(({ startBackground }) => startBackground(document.getElementById("background")))
    .catch((error) => console.warn("The 3D background didn't start, so the sky stays plain.", error));
}

new Phaser.Game({
  type: Phaser.AUTO,
  parent: "game",
  // See-through, so the background shows behind the game.
  transparent: true,
  scale: { mode: Phaser.Scale.RESIZE, width: "100%", height: "100%" },
  physics: { default: "arcade", arcade: { gravity: { x: 0, y: 0 } } },
  scene: [PlayScene]
});

startOverlay(document.getElementById("overlay"));
void loadBest();
