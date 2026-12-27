/**
 * The operator app's bundle keeps 3D in one place (docs/design/zen/
 * theme-boundary.md, REQ-13; docs/design/zen/rover-world.md). The operator
 * asked for the rover world on 2026-12-24 and chose "Yes, build it switched
 * off". So three.js, and nothing else 3D, may ship, only in the one chunk that
 * the switched-on world loads for itself. This builds apps/web with its own
 * Vite config into a scratch folder and checks every module, asset and line of
 * output: the rest of the app has no 3D library, no WebGL or WebGPU context
 * and no 3D model or texture file.
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Rollup } from "vite";

type RollupOutput = Rollup.RollupOutput;

const WEB = path.resolve(import.meta.dirname, "..");

/** 3D engines and their usual companions, by package name. */
const THREE_D_PACKAGE = /^(three|three-stdlib|@react-three\/.*|@babylonjs\/.*|babylonjs.*|playcanvas|aframe.*|ogl|regl|twgl\.js|@luma\.gl\/.*|deck\.gl|@deck\.gl\/.*|cesium|resium|@google\/model-viewer|model-viewer|@needle-tools\/.*|troika-.*|postprocessing|@pixiv\/three-vrm|filament|@splinetool\/.*|spline.*|gl-matrix|cannon.*|@dimforge\/rapier3d.*|ammo\.js)$/;
/** 3D model, scene and environment-map formats. */
const THREE_D_FILE = /\.(glb|gltf|obj|mtl|fbx|usdz?|usda|usdc|stl|ply|dae|3ds|3mf|blend|ktx2|basis|drc|hdr|exr|vrm|splat)$/i;
/** What a 3D renderer leaves in minified output. */
const THREE_D_CODE = [/webgl/i, /WebGLRenderingContext/, /navigator\.gpu/, /GPUDevice/, /THREE\./, /BABYLON\./, /gltf/i, /\.glb\b/];

/** The scene, and all of three.js with it. */
const WORLD_MODULE = path.join(WEB, "src/world/scene.ts");
/** A generous ceiling for that chunk, so a second library or a model never slips in unseen. */
const WORLD_KB = 800;

let out: string;
let result: RollupOutput;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? files(full) : [full];
  });
}

/** The package a module id comes from, or null for the app's own files. */
function packageOf(id: string): string | null {
  const at = id.lastIndexOf("node_modules/");
  if (at < 0) return null;
  const [scope, name] = id.slice(at + "node_modules/".length).split("/");
  return scope.startsWith("@") ? `${scope}/${name}` : scope;
}

beforeAll(async () => {
  const { build } = await import("vite");
  out = mkdtempSync(path.join(tmpdir(), "arcadia-web-bundle-"));
  const built = await build({
    root: WEB,
    configFile: path.join(WEB, "vite.config.ts"),
    logLevel: "silent",
    build: { outDir: out, emptyOutDir: true }
  });
  result = (Array.isArray(built) ? built[0] : built) as RollupOutput;
});

const chunks = () => result.output.flatMap((o) => (o.type === "chunk" ? [o] : []));
const worldChunk = () => chunks().find((chunk) => chunk.moduleIds.includes(WORLD_MODULE))!;

afterAll(() => {
  if (out) rmSync(out, { recursive: true, force: true });
});

describe("the operator app's bundle", () => {
  it("declares three.js for this app and no other 3D dependency", () => {
    for (const [manifest, allowed] of [[path.join(WEB, "package.json"), ["three"]], [path.resolve(WEB, "../../package.json"), []]] as const) {
      const pkg = JSON.parse(readFileSync(manifest, "utf8")) as Record<string, Record<string, string> | undefined>;
      const names = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"].flatMap((k) => Object.keys(pkg[k] ?? {}));
      expect(names.filter((n) => THREE_D_PACKAGE.test(n)), manifest).toEqual(allowed);
    }
  });

  it("loads 3D only when the rover world asks for it", () => {
    const world = worldChunk();
    expect(world.isDynamicEntry).toBe(true);
    expect(world.isEntry).toBe(false);
    expect(chunks().filter((chunk) => chunk.imports.includes(world.fileName)).map(({ fileName }) => fileName)).toEqual([]);
    expect(chunks().filter((chunk) => chunk.dynamicImports.includes(world.fileName))).toHaveLength(1);
    expect(Buffer.byteLength(world.code) / 1024).toBeLessThan(WORLD_KB);
    expect(readFileSync(path.join(out, "index.html"), "utf8")).not.toContain(path.basename(world.fileName));
  });

  it("bundles no 3D module anywhere else", () => {
    const world = worldChunk();
    expect([...new Set(world.moduleIds.map(packageOf).filter((p) => p && THREE_D_PACKAGE.test(p)))]).toEqual(["three"]);
    const ids = chunks().filter((chunk) => chunk !== world).flatMap((chunk) => chunk.moduleIds);
    expect(ids.length).toBeGreaterThan(50);
    const packages = [...new Set(ids.map(packageOf).filter((p): p is string => !!p))];
    expect(packages).toContain("react-dom");
    expect(packages.filter((p) => THREE_D_PACKAGE.test(p))).toEqual([]);
    expect(ids.filter((id) => THREE_D_FILE.test(id))).toEqual([]);
  });

  it("ships no 3D model or texture, and no 3D renderer code outside the world's chunk", () => {
    const shipped = files(out);
    expect(shipped.some((f) => f.endsWith(".js"))).toBe(true);
    expect(shipped.filter((f) => THREE_D_FILE.test(f)).map((f) => path.relative(out, f))).toEqual([]);
    for (const file of shipped.filter((f) => /\.(js|css|html|svg|json)$/.test(f) && f !== path.join(out, worldChunk().fileName))) {
      const text = readFileSync(file, "utf8");
      expect(THREE_D_CODE.filter((pattern) => pattern.test(text)).map(String), path.relative(out, file)).toEqual([]);
    }
  });
});
