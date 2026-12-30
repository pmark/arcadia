/** A title without a generated deploy code nobody can read ("DEPLOY-9CD0DA9035: "). Hand-written codes stay. */
export const withoutCode = (title: string): string => title.replace(/\bDEPLOY-[0-9A-F]{10}:\s*(?=\S)/gi, "");
