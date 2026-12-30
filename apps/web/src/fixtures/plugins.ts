/** Sample plugins for the fixture app: the built-in one, and one a client's Arcadia might carry. */
import type { PluginsClient } from "../client/plugins.ts";
import type { PluginView } from "../contract/plugins.ts";

const seed = (): PluginView[] => [
  {
    id: "new-product",
    title: "New product",
    summary: "Checks a new product or business idea before you build it, plans a cheap test with real people, and finds a name once the idea holds up.",
    version: "1.0.0",
    source: "built-in",
    state: "on",
    problem: null,
    recorded: true,
    projects: null,
    fingerprint: "a".repeat(64),
    rules: "- A new product idea gets its bar first: what evidence would end it, written before any research.",
    skills: [
      { name: "arcadia-idea-to-mvp", description: "Take a raw product idea through a bar set in advance, validation, a rough market size and a go, change or drop page.", file: "skills/arcadia-idea-to-mvp/SKILL.md", text: "Set the bar before the research starts." },
      { name: "arcadia-product-name", description: "Find a name for a product that has already passed validation.", file: "skills/arcadia-product-name/SKILL.md", text: "Generate widely, then check the finalists." }
    ],
    starts: [
      { id: "check-idea", label: "Check an idea", prompt: "What's the idea, and who is it for?", persona: "mira", title: "Check the idea: {input}", skill: "arcadia-idea-to-mvp", acceptance: ["The bar was written before the first search and is shown unchanged.", "One page leads with go, change or drop."], allowTools: ["WebSearch", "WebFetch"] },
      { id: "real-people-test", label: "Plan a real test", prompt: "Which idea, and what are you least sure of?", persona: "mira", title: "Plan a test with real people: {input}", skill: "arcadia-idea-to-mvp", acceptance: ["The pass number, the fail number and the end day are written down first."], allowTools: ["WebSearch", "WebFetch"] },
      { id: "find-name", label: "Find a name", prompt: "What needs a name, and what should it feel like?", persona: "mira", title: "Find a name: {input}", skill: "arcadia-product-name", acceptance: ["The finalists were checked, with links.", "Nothing was bought or registered."], allowTools: ["WebSearch", "WebFetch"] }
    ],
    connections: [],
    others: []
  },
  {
    id: "bakery-client",
    title: "Bakery client",
    summary: "How the bakery likes its reports, and a look at its task board.",
    version: "0.2.0",
    source: "added",
    state: "off",
    problem: null,
    recorded: false,
    projects: null,
    fingerprint: "b".repeat(64),
    rules: "Write amounts in euros.\nReports are one page, sent on Fridays.",
    skills: [{ name: "weekly-note", description: "Writes the Friday note the way the bakery likes it.", file: "skills/weekly-note/SKILL.md", text: "Start with what sold best." }],
    starts: [{ id: "weekly-note", label: "Write the weekly note", prompt: "What happened this week?", persona: "mira", title: "Weekly note: {input}", skill: "weekly-note", acceptance: ["The note fits on one page"], allowTools: [] }],
    connections: [{ name: "task-board", kind: "program", runs: "node server.mjs", settings: ["BOARD_TOKEN from this computer"], allow: ["list_tasks"], missing: ["BOARD_TOKEN"] }],
    others: ["server.mjs"]
  }
];

export function createFixturePlugins(): PluginsClient {
  let plugins = seed();
  const view = () => ({ plugins: structuredClone(plugins), canStart: true, canChange: true });
  const find = (id: string) => {
    const plugin = plugins.find((item) => item.id === id);
    if (!plugin) throw new Error(`There is no plugin named ${id}.`);
    return plugin;
  };
  return {
    view: async () => view(),
    async change(change) {
      if (change.op === "add") throw new Error("This sample app has no folders to add from.");
      const plugin = find(change.id);
      if (change.op === "on") Object.assign(plugin, { state: "on", recorded: true, projects: change.projects });
      else if (change.op === "off") Object.assign(plugin, { state: "off", recorded: false, projects: null });
      else plugins = plugins.filter((item) => item !== plugin);
      return view();
    },
    async start({ id, start, project, input }) {
      const found = find(id).starts.find((item) => item.id === start)!;
      return { project, taskId: "task_sample", title: `${found.label}: ${input.split("\n")[0]}` };
    }
  };
}
