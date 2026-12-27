// One piece's use of the Lab's store, run unchanged on the Operator app (its
// lab.js asks the host's store) and on the public site (its lab.js asks the
// piece's shell). Kept free of outside names so it can be put into a page as
// text: `(${labPieceScenario})(lab)`.
export const labPieceScenario = async (lab) => {
  const seen = [];
  seen.push(await lab.get("count"));
  await lab.set("count", 1);
  await lab.set("deck", { cards: ["a", "b"], n: 2 });
  seen.push(await lab.get("count"));
  seen.push(await lab.get("deck"));
  seen.push((await lab.keys()).slice().sort());
  await lab.remove("deck");
  seen.push(await lab.get("deck"));
  seen.push(await lab.keys());
  try {
    await lab.set("bad key", 1);
    seen.push("kept a bad key");
  } catch {
    seen.push("bad key refused");
  }
  await lab.remove("count");
  seen.push(await lab.keys());
  return seen;
};

export const labPieceScenarioSeen = [null, 1, { cards: ["a", "b"], n: 2 }, ["count", "deck"], null, ["count"], "bad key refused", []];
