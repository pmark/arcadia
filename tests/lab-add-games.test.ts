// Built games copied into a Lab as experiments (templates/lab/scripts/add-games.mjs).
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { addGames, describe as describePage } from "../templates/lab/scripts/add-games.mjs";
import { buildApp } from "../templates/lab/scripts/build-app.mjs";

const TEMPLATE = path.resolve(import.meta.dirname, "../templates/lab");
const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const page = (title: string, about: string, body = "") => `<!doctype html><head><title>${title}</title><meta property="og:description" content="${about}"></head>${body}`;
function setUp() {
  const root = mkdtempSync(path.join(tmpdir(), "lab-games-"));
  dirs.push(root);
  const lab = path.join(root, "lab");
  const games = path.join(root, "games");
  cpSync(TEMPLATE, lab, { recursive: true });
  const put = (file: string, body: string) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), body);
  };
  put("lab/site/site.json", JSON.stringify({ version: 1, name: "My Lab", hot: false, pieces: [{ id: "tide", shown: false, line: "Mine" }] }));
  put("games/index.html", '<a href="tide/">Tide</a>');
  put("games/play/index.html", page("Play", "Every game", '<a href="../tide/">Tide</a>'));
  put("games/retro/index.html", page("Retro", "Tributes", '<a href="../tide/">Tide</a>'));
  put("games/tide/index.html", page("Tide &amp; Co", "Don’t let the water &quot;win&quot;."));
  put("games/tide/assets/tide.js", "1");
  put("games/tide/picture.jpg", "PICTURE");
  put("games/pond/index.html", page("Pond", "Fish"));
  const read = (file: string) => readFileSync(path.join(root, file), "utf8");
  return { root, lab, games, put, read, json: (file: string) => JSON.parse(read(file)) as Record<string, unknown> };
}

describe("adding built games to a Lab", () => {
  it("adds every game but not the lists of games, hidden until switched on", () => {
    const { root, lab, games, read, json } = setUp();
    const before = read("lab/site/site.json");
    expect(addGames(lab, games)).toEqual({ added: ["pond", "tide"], kept: [], lists: ["play", "retro"], unpublished: [], on: [] });
    expect(json("lab/experiments/tide/experiment.json")).toMatchObject({ title: "Tide & Co", about: 'Don’t let the water "win".' });
    expect(read("lab/experiments/tide/assets/tide.js")).toBe("1");
    expect(read("lab/site/covers/tide.jpg")).toBe("PICTURE");
    expect(existsSync(path.join(root, "lab/experiments/tide/picture.jpg"))).toBe(false);
    expect(read("lab/site/site.json")).toBe(before);
  });

  it("never touches an experiment it didn't add, or one changed since", () => {
    const { lab, games, put, read } = setUp();
    put("lab/experiments/pond/index.html", "MY POND");
    put("lab/experiments/pond/experiment.json", '{"title":"My pond"}');
    expect(addGames(lab, games)).toMatchObject({ added: ["tide"], kept: ["pond is already an experiment here that this command didn't add"] });
    expect(read("lab/experiments/pond/index.html")).toBe("MY POND");
    put("lab/experiments/tide/assets/tide.js", "mine");
    expect(addGames(lab, games, ["tide"])).toMatchObject({ added: [], kept: ["tide was changed here since it was added"] });
    expect(read("lab/experiments/tide/assets/tide.js")).toBe("mine");
    put("lab/experiments/tide/assets/tide.js", "1");
    put("lab/experiments/tide/.dev.vars", "MINE");
    expect(addGames(lab, games, ["tide"]).added).toEqual([]);
    expect(read("lab/experiments/tide/.dev.vars")).toBe("MINE");
  });

  it("brings a game up to date, dropping old files and keeping a reworded title and a chosen cover", () => {
    const { root, lab, games, put, read, json } = setUp();
    addGames(lab, games, ["tide"]);
    put("lab/experiments/tide/experiment.json", JSON.stringify({ ...json("lab/experiments/tide/experiment.json"), title: "High Tide" }));
    put("lab/site/covers/tide.jpg", "MY COVER");
    put("lab/experiments/tide/.DS_Store", "Finder");
    rmSync(path.join(games, "tide/assets"), { recursive: true });
    put("games/tide/index.html", page("Tide 2", "New"));
    expect(addGames(lab, games, ["tide"]).added).toEqual(["tide"]);
    expect(addGames(lab, games, ["tide"]).added).toEqual(["tide"]);
    expect(json("lab/experiments/tide/experiment.json")).toMatchObject({ title: "High Tide", about: "New" });
    expect(read("lab/experiments/tide/index.html")).toContain("Tide 2");
    expect(read("lab/site/covers/tide.jpg")).toBe("MY COVER");
    expect(existsSync(path.join(root, "lab/experiments/tide/assets"))).toBe(false);
  });

  it("follows a new title and picture when neither was changed in the Lab", () => {
    const { lab, games, put, read, json } = setUp();
    addGames(lab, games, ["tide"]);
    put("games/tide/index.html", page("Tide 2", "New"));
    put("games/tide/picture.jpg", "NEW PICTURE");
    addGames(lab, games, ["tide"]);
    expect(json("lab/experiments/tide/experiment.json").title).toBe("Tide 2");
    expect(read("lab/site/covers/tide.jpg")).toBe("NEW PICTURE");
    rmSync(path.join(lab, "site/covers/tide.jpg"));
    addGames(lab, games, ["tide"]);
    expect(existsSync(path.join(lab, "site/covers/tide.jpg"))).toBe(false);
  });

  it("never switches on a post, or takes a page's address, that has a game's name", () => {
    const { lab, games, put, read } = setUp();
    put("lab/site/site.json", JSON.stringify({ pages: [{ id: "front" }, { id: "tide" }], pieces: [{ id: "pond", kind: "post", shown: false }] }));
    const before = read("lab/site/site.json");
    expect(addGames(lab, games, [], { show: true })).toMatchObject({ added: [], kept: ["pond has the name of a post on your site", "tide has the name of a page on your site"] });
    expect(read("lab/site/site.json")).toBe(before);
  });

  it("copies only the built game, and says which games are already on the site", () => {
    const { root, lab, games, put } = setUp();
    put("games/tide/.env", "KEY");
    put("games/tide/node_modules/a/index.js", "1");
    put("games/pond/index.html", page("Pond &#1114112;", "Fish", '<img src="picture.jpg">'));
    put("games/pond/picture.jpg", "POND");
    addGames(lab, games, ["tide"], { show: true });
    expect(addGames(lab, games).on).toEqual(["tide"]);
    const at = (file: string) => existsSync(path.join(root, "lab/experiments", file));
    expect([at("tide/assets/tide.js"), at("tide/.env"), at("tide/node_modules"), at("pond/picture.jpg")]).toEqual([true, false, false, true]);
  });

  it("switches the added games on when asked, so the phone app holds them", () => {
    const { lab, games, put, json } = setUp();
    addGames(lab, games, [], { show: true });
    expect(json("lab/site/site.json")).toEqual({ version: 1, name: "My Lab", hot: false, pieces: [{ id: "tide", shown: true, line: "Mine" }, { id: "pond", kind: "experiment", shown: true, type: "game" }] });
    put("lab/site/app.json", JSON.stringify({ name: "Arcade", id: "com.example.arcade" }));
    expect(buildApp(lab).pieces).toEqual(["tide", "pond"]);
  });

  it("names what it can't add, and says what is wrong with the folder", () => {
    const { root, lab, games, put } = setUp();
    put("games/play-dead/index.html", "<p>No title</p>");
    put("games/leaky/index.html", page("Leaky", ""));
    symlinkSync(path.join(root, "lab/lab.json"), path.join(games, "leaky/lab.json"));
    expect(addGames(lab, games, ["play-dead", "leaky", "../lab", "_lab", "gone"])).toMatchObject({
      added: [],
      kept: ["play-dead has no title on its page", "leaky holds a link to another file", "../lab isn't a name an experiment can have", "_lab isn't a name an experiment can have", "gone has no gone/index.html there"]
    });
    expect(() => addGames(lab, path.join(root, "none"))).toThrow(/isn't a folder/);
    rmSync(path.join(lab, "site/site.json"));
    expect(() => addGames(lab, games, [], { show: true })).toThrow(/Your site/);
    expect(existsSync(path.join(lab, "experiments/tide"))).toBe(false);
  });

  it("puts back what a stopped run had moved aside, and deletes no other folder", () => {
    const { root, lab, games, put, json } = setUp();
    addGames(lab, games, ["tide"]);
    put("lab/experiments/tide/experiment.json", JSON.stringify({ ...json("lab/experiments/tide/experiment.json"), title: "High Tide" }));
    renameSync(path.join(lab, "experiments/tide"), path.join(lab, "experiments/.replaced-tide"));
    put("lab/experiments/tide.adding/mine.txt", "MINE");
    addGames(lab, games, ["tide"]);
    expect(json("lab/experiments/tide/experiment.json").title).toBe("High Tide");
    expect(readdirSync(path.join(root, "lab/experiments")).filter((name) => name.includes("tide") || name.startsWith("."))).toEqual(["tide", "tide.adding"]);
  });

  it("finishes a cover that a stopped run had placed, and tries the other games when one can't be copied", () => {
    const { root, lab, games, put, read } = setUp();
    addGames(lab, games);
    put("games/tide/picture.jpg", "NEW");
    put("lab/site/covers/tide.jpg", "NEW");
    addGames(lab, games);
    put("games/tide/picture.jpg", "NEWER");
    // A folder where the picture should be can't be read as one, whoever runs the test.
    rmSync(path.join(root, "games/pond/picture.jpg"), { force: true });
    mkdirSync(path.join(games, "pond/picture.jpg"));
    const { added, kept } = addGames(lab, games);
    expect(added).toEqual(["tide"]);
    expect(kept).toEqual([expect.stringMatching(/^pond couldn't be copied \(EISDIR/)]);
    expect(read("lab/site/covers/tide.jpg")).toBe("NEWER");
  });

  it("goes on past a game it can't read, and names files the site won't take", () => {
    const { lab, games, put, json } = setUp();
    addGames(lab, games);
    symlinkSync("nowhere", path.join(lab, "experiments/pond/link"));
    mkdirSync(path.join(games, "odd/index.html"), { recursive: true });
    put("games/tide/level.bin", "1");
    put("games/tide/notes/c4.mp3", "1");
    put("games/tide/play.js", "draw('picture.jpg')");
    const { added, kept, unpublished } = addGames(lab, games, [], { show: true });
    expect([added, kept, unpublished]).toEqual([["tide"], ["pond was changed here since it was added"], ["tide: level.bin, notes/c4.mp3"]]);
    expect(existsSync(path.join(lab, "experiments/tide/picture.jpg"))).toBe(true);
    expect(json("lab/site/site.json").pieces).toMatchObject([{ id: "tide", shown: true }]);
  });

  it("reads a page's words from either kind of description", () => {
    expect(describePage("<title>\n A &#8217; B </title><meta name='description' content='It > that'>")).toEqual({ title: "A ’ B", about: "It > that" });
    expect(describePage('<title>A</title><meta name="description" content="right"><meta name="description-long" content="wrong">').about).toBe("right");
  });
});
