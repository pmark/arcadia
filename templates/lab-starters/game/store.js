// One small shared state that the game and the buttons both read and change.
// The game calls store.set({ score: 10 }); the overlay re-draws on its own.
const events = new EventTarget();
let state = { screen: "start", score: 0, lives: 0, best: 0, muted: false };

export const store = {
  get: () => state,
  set(patch) {
    state = { ...state, ...patch };
    events.dispatchEvent(new Event("change"));
  },
  subscribe(fn) {
    const handler = () => fn(state);
    events.addEventListener("change", handler);
    return () => events.removeEventListener("change", handler);
  }
};

// The best score is kept in the Lab's store, so it survives a reload and
// follows the game to any device. It never uses localStorage (the Lab's
// pages run in a sandbox where it isn't there).
export async function loadBest() {
  try {
    const best = window.lab ? await window.lab.get("best") : null;
    if (typeof best === "number") store.set({ best });
  } catch {
    // No store (opened as a plain file): the best score lasts until reload.
  }
}

export async function saveBest(score) {
  if (score <= store.get().best) return;
  store.set({ best: score });
  try {
    if (window.lab) await window.lab.set("best", score);
  } catch {
    // Keep playing even if it couldn't be saved.
  }
}
