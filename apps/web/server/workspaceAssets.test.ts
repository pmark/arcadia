import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFixtureSource } from "../src/fixtures/source.ts";
import { operatorAppHandler } from "./host.ts";
import { workspaceAssetReader } from "./workspaceAssets.ts";

function store() {
  const root = mkdtempSync(join(tmpdir(), "assets-"));
  const assets = join(root, "assets");
  mkdirSync(join(assets, "arcadia", "design", "x"), { recursive: true });
  writeFileSync(join(assets, "arcadia", "design", "x", "1-shot.png"), "PNGDATA");
  writeFileSync(join(assets, "arcadia", "design", "x", "notes.txt"), "text");
  writeFileSync(join(assets, "arcadia", "design", "x", "README.md"), "# Look\n<script>alert(1)</script>");
  writeFileSync(join(root, "secret.png"), "SECRET");
  symlinkSync(join(root, "secret.png"), join(assets, "arcadia", "design", "x", "link.png"));
  mkdirSync(join(assets, "other"), { recursive: true });
  writeFileSync(join(assets, "other", "private.png"), "OTHER");
  symlinkSync(join(assets, "other", "private.png"), join(assets, "arcadia", "design", "x", "cross.png"));
  return assets;
}

function get(port: number, path: string, host?: string) {
  return new Promise<{ status: number; body: string; type?: string; csp?: string }>((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path, headers: host ? { host } : undefined }, (res) => {
      let body = "";
      res.on("data", (c: Buffer) => (body += c.toString()));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body, type: res.headers["content-type"], csp: res.headers["content-security-policy"] as string | undefined }));
    });
    req.on("error", reject);
    req.end();
  });
}

describe("workspace assets", () => {
  it("serves a Markdown report as plain text, which a browser shows and never runs", () => {
    const found = workspaceAssetReader(store()).read("arcadia", "design/x/README.md");
    expect(found?.type).toBe("text/plain; charset=utf-8");
    expect(found?.bytes.toString()).toContain("# Look");
  });

  it("reads only plain media files inside the store", () => {
    const reader = workspaceAssetReader(store());
    expect(reader.read("arcadia", "design/x/1-shot.png")?.bytes.toString()).toBe("PNGDATA");
    expect(reader.read("arcadia", "design/x/notes.txt")).toBeNull();
    expect(reader.read("arcadia", "design/x/link.png")).toBeNull();
    expect(reader.read("arcadia", "design/../../secret.png")).toBeNull();
    expect(reader.read("arcadia", "design/x/missing.png")).toBeNull();
    expect(reader.read("other", "design/x/1-shot.png")).toBeNull();
    // A link in one project's folder never serves another project's file.
    expect(reader.read("arcadia", "design/x/cross.png")).toBeNull();
    expect(reader.read("other", "private.png")?.bytes.toString()).toBe("OTHER");
  });

  it("serves them at /api/v1/assets/<project>/<key>, and nothing when off", async () => {
    const assets = store();
    for (const on of [true, false]) {
      const server = createServer(operatorAppHandler({ source: createFixtureSource(), distDir: "/nonexistent-dist", assets: on ? workspaceAssetReader(assets) : undefined }));
      await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
      const port = (server.address() as AddressInfo).port;
      try {
        const ok = await get(port, "/api/v1/assets/arcadia/design/x/1-shot.png");
        if (!on) {
          expect(ok.status).toBe(404);
          continue;
        }
        expect(ok.status).toBe(200);
        expect(ok.body).toBe("PNGDATA");
        expect(ok.type).toBe("image/png");
        expect(ok.csp).toContain("sandbox");
        expect((await get(port, "/api/v1/assets/arcadia/design/x/..%2F..%2F..%2Fsecret.png")).status).toBe(404);
        expect((await get(port, "/api/v1/assets/arcadia/design/x/link.png")).status).toBe(404);
        expect((await get(port, "/api/v1/assets/arcadia/design/x/cross.png")).status).toBe(404);
        expect((await get(port, "/api/v1/assets/Arcadia/design/x/1-shot.png")).status).toBe(404);
        expect((await get(port, "/api/v1/assets/arcadia/design/x/1-shot.png", "evil.example")).status).toBe(403);
      } finally {
        server.close();
      }
    }
  });
});
