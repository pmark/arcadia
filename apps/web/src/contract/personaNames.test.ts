import { afterEach, describe, expect, it } from "vitest";
import { coordinatorAddresses, coordinatorName, namedCard, personaName, setPersonaNames, withNames } from "./personaNames.ts";
import { parse } from "../voice/grammar.ts";
import { speakable } from "./speech.ts";

const renamed = (rowan: string) => setPersonaNames([{ id: "rowan", name: rowan, defaultName: "Rowan" }]);

afterEach(() => setPersonaNames([]));

describe("the operator's agent names", () => {
  it("shows the shipped names until a rename, and the chosen one after", () => {
    expect(coordinatorName()).toBe("Rowan");
    expect(withNames("Rowan's crew started on it.")).toBe("Rowan's crew started on it.");
    expect(renamed("Relay")).toBe(true);
    expect(renamed("Relay")).toBe(false);
    expect(coordinatorName()).toBe("Relay");
    expect(personaName("rowan")).toBe("Relay");
    expect(personaName("ellis")).toBe("Ellis");
  });

  it("reads old words with the new name, keeping ids, paths, quotes and longer words", () => {
    renamed("Relay");
    expect(withNames("Rowan's crew started on it. Ask Rowan.")).toBe("Relay's crew started on it. Ask Relay.");
    expect(withNames("rowan-off-ppn and docs/Rowan.md and Rowanberry")).toBe("rowan-off-ppn and docs/Rowan.md and Rowanberry");
    expect(withNames("You said “ask Rowan first”, so Rowan did.")).toBe("You said “ask Rowan first”, so Relay did.");
    expect(withNames('Title: "Rename Rowan" by Rowan')).toBe('Title: "Rename Rowan" by Relay');
  });

  it("renames a card's words but never its ids", () => {
    renamed("Relay");
    const card = namedCard({ id: "card_1", title: "Rowan asks", body: "Rowan needs a yes.", options: [{ id: "rowan-go", label: "Let Rowan go", consequence: "Rowan starts it." }] });
    expect(card).toEqual({ id: "card_1", title: "Relay asks", body: "Relay needs a yes.", options: [{ id: "rowan-go", label: "Let Relay go", consequence: "Relay starts it." }] });
  });

  it("is said with the new name when read aloud", () => {
    renamed("Relay");
    expect(speakable("**Rowan** finished.")).toBe("Relay finished.");
  });
});

describe("addressing the coordinator by voice or typing", () => {
  const projects = [{ slug: "ppn", title: "Private Practice Now" }];
  const tell = (words: string) => parse(words, projects).kind === "tell";

  it("hears Relay and still hears Rowan and the role", () => {
    for (const words of ["Tell Relay the build failed", "ask rowan why", "message the coordinator hello", "Say to Signal hi"]) expect(tell(words), words).toBe(true);
    expect(tell("Tell Ellis to stop")).toBe(false);
  });

  it("follows a later rename and keeps the old name working", () => {
    renamed("Robin");
    expect(coordinatorAddresses()).toEqual(expect.arrayContaining(["robin", "rowan", "relay", "coordinator"]));
    expect(tell("Tell Robin to plan the week")).toBe(true);
    expect(tell("Ask Rowan why")).toBe(true);
    expect(tell("Tell Relay hi")).toBe(true);
    expect(tell("Tell Robinson hi")).toBe(false);
  });
});
