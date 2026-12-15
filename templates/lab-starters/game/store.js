// One small shared state that the game and the buttons both read and change.
// The game calls store.set({ score: 10 }); the overlay re-draws on its own.
const events = new EventTarget();
let state = { screen: "start", score: 0, lives: 0, best: 0, newBest: false, muted: false };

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
    if (typeof best === "number" && best > store.get().best) store.set({ best });
  } catch {
    // No store (opened as a plain file): the best score lasts until reload.
  }
}

export async function saveBest(score) {
  const newBest = score > store.get().best;
  store.set({ newBest });
  if (!newBest) return;
  store.set({ best: score });
  try {
    if (!window.lab) return;
    // Check the saved best first, in case it didn't load when the game began.
    const saved = await window.lab.get("best");
    if (typeof saved === "number" && saved >= score) {
      // Never lower the best, and only take back this round's "new best" if no later round has finished since.
      store.set({ best: Math.max(saved, store.get().best), ...(store.get().screen === "over" && store.get().score === score ? { newBest: false } : {}) });
      return;
    }
    await window.lab.set("best", score);
  } catch {
    // Keep playing even if it couldn't be saved.
  }
}
