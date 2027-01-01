/**
 * A step the operator adds to their own to-do list (docs/design/next-step/README.md,
 * "Adding something"). One line in their words, theirs to do, in no order with
 * the others. Pure: the host and the sample data share it.
 */

/** The group these sit under on the Focus Board. */
export const OWN_GROUP = "Your own list";
export const MAX_OWN_TITLE = 200;
const MAX_MINUTES = 480;

export interface OwnStepInput {
  /** Made on the device for one press: the same one again adds nothing. */
  id: string;
  project: string;
  title: string;
  /** Roughly how long, when they said. */
  minutes?: number;
}

/** Throws, in plain words, on what the board can't hold. */
export function ownStep({ id, project, title, minutes }: OwnStepInput) {
  const words = title.trim();
  if (!/^[a-z0-9]{8,16}$/i.test(id)) throw new Error("The id must be 8 to 16 letters or digits.");
  if (!words) throw new Error("Write what you want to do.");
  if (words.length > MAX_OWN_TITLE) throw new Error("That's too long. Keep it to one line.");
  if (minutes !== undefined && (!Number.isInteger(minutes) || minutes < 1 || minutes > MAX_MINUTES)) throw new Error("The minutes must be a whole number from 1 to 480.");
  return { code: `OWN-${id.toUpperCase()}`, project, group: OWN_GROUP, kind: "you" as const, title: words, detail: "You added this.", instructions: [{ text: words }], own: true as const, ...(minutes ? { minutes } : {}) };
}
