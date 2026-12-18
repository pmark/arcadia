// Context exists only inside this dedicated child, never the app or ordinary helpers.
import { loadActivation } from "./governedActivation.ts";
import { runPlanAmendment } from "../../../src/operatorActions/planAmendment.js";
const [library, id, digest] = process.argv.slice(2);
const loaded = loadActivation(library, id);
if (loaded.view.digest !== digest) throw new Error("Reviewed descriptor changed before execution");
process.env.ARCADIA_OPERATOR_SCRIPT_ID = id;
process.env.ARCADIA_OPERATOR_SCRIPT_DESCRIPTOR = loaded.file;
const result = runPlanAmendment(loaded.file, digest);
process.stdout.write(JSON.stringify(result) + "\n");
