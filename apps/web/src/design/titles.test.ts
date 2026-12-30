import { expect, it, vi } from "vitest";
import { createHttpSource } from "../client/http.ts";
import { withoutCode } from "./titles.ts";

it("drops only a generated deploy code from a title", () => {
  expect(withoutCode("Blocked: DEPLOY-D691B90DE9: Deploy: Build the page")).toBe("Blocked: Deploy: Build the page");
  expect(withoutCode("PPN-2: Turn off Workers Logs")).toBe("PPN-2: Turn off Workers Logs");
  expect(withoutCode("DEPLOY-D691B90DE9: ")).toBe("DEPLOY-D691B90DE9: ");
});

it("reads every title from the host without the code, at any depth, and leaves the code itself and other words alone", async () => {
  const project = { title: "Arcadia", tasks: [{ title: "DEPLOY-D691B90DE9: Deploy: Build the page", boardCode: "DEPLOY-D691B90DE9", summary: "DEPLOY-D691B90DE9: sent" }] };
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(project), { status: 200 })));
  try {
    expect(await createHttpSource().project("arcadia")).toEqual({ title: "Arcadia", tasks: [{ ...project.tasks[0], title: "Deploy: Build the page" }] });
  } finally {
    vi.unstubAllGlobals();
  }
});
