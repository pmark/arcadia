// ─────────────────────────────────────────────────────────────
//  GAME SETTINGS: change anything here, save, and reload!
//  Every line is one thing about the game. Try a new emoji,
//  a faster speed or a new colour, and see what happens.
// ─────────────────────────────────────────────────────────────

// The game's name, shown on the start screen.
export const GAME_NAME = "Star Catcher";

// Who you are. Any emoji works: 🐸 🚀 🦄 🐱 🤖 🐙
export const PLAYER = "🐸";
export const PLAYER_SIZE = 72;
// How fast you move (try 200 for slow, 900 for super fast).
export const PLAYER_SPEED = 500;

// Things to CATCH. You get points for each one.
export const GOODIES = ["⭐", "🍓", "💎"];
export const POINTS_PER_GOODY = 10;

// Things to DODGE. Touch one and you lose a life.
export const BADDIES = ["☄️", "👾"];

// How many lives you start with.
export const LIVES = 3;

// How fast things fall at the start, and how much faster they get.
export const FALL_SPEED = 180;
export const SPEED_UP = 8;
// A new thing drops every this many milliseconds (1000 = one second).
export const DROP_EVERY = 700;
// How many things out of 10 are baddies (0 = none, 10 = all of them!).
export const BADDIES_OUT_OF_10 = 3;

// Colours, as #RRGGBB.
export const SKY_TOP = "#1b1446";
export const SKY_BOTTOM = "#3a7bd5";
export const BUTTON_COLOR = "#ffcc33";

// The moving 3D background. false turns it off (plain sky).
export const FANCY_BACKGROUND = true;
// What floats in the background: "stars" or "bubbles".
export const BACKGROUND_STYLE = "stars";

// Sounds. Make new ones at https://killedbyapixel.github.io/ZzFX/
// and paste the numbers here, between [ and ].
export const SOUND_CATCH = [1.2, , 880, 0.01, 0.05, 0.15, 1, 1.8, , , 300, 0.05];
export const SOUND_OUCH = [1.5, , 150, 0.02, 0.1, 0.3, 3, 2, -4, , , , , 1];
export const SOUND_GAME_OVER = [1.4, , 300, 0.05, 0.4, 0.6, 2, 1.5, -2, -0.5];
