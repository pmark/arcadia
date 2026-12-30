/**
 * Plugins over HTTP: GET /plugins reads them, POST /plugins changes one (add,
 * on, off, remove) and POST /plugins/start starts work from one. The host's
 * loop does it all (src/loop/plugins.ts); changes and starts are the
 * operator's own press, so no coordinator verb reaches them.
 */
export const PLUGINS_PATH = "/plugins";
export const PLUGINS_START_PATH = "/plugins/start";

export { checkPluginChange, checkPluginStart, type PluginChange, type PluginConnectionView, type PluginsView, type PluginStartRequest, type PluginStartView, type PluginView } from "../../../../src/loop/pluginShape.ts";

/** What a start answers with: the task it made, to link to. */
export interface PluginStarted {
  project: string;
  taskId: string;
  title: string;
}
