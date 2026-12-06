import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { isPacketOnlyApproval, ReviewCard } from "./dashboard-ui";
import type { DashboardReviewItem } from "../lib/types";

const base = {
  id: "review_pkt", slug: "R438", decisionId: "review_pkt", decisionSlug: "R438", displayId: "0438", workItemId: null, actionId: null,
  projectId: "p", project: "Demo", goal: null, outcome: null, status: "open", statusLabel: "Open", category: "Build packet",
  decisionNeeded: "Approve the build packet?", context: "", recommendation: null, proposedAction: "Build it", missingFields: [],
  options: ["approve", "reject", "defer"], sourceInput: "src", createdAt: "2026-12-05T00:00:00Z", updatedAt: "2026-12-05T00:00:00Z",
  resultingAskRequestId: null, contextJson: null, resolvedIntent: "CodexBuildPacketApproval", packetArtifactId: null,
  codexInvocationId: null, artifactPath: null, promptPath: null, finalMessagePath: null, validationPath: null, planningArtifact: null
} as unknown as DashboardReviewItem;

const noop = () => undefined;

describe("build packet approval on Review (#1759)", () => {
  it("offers a clearly named packet-only approval and no Approve & Execute when the page supplies both handlers", () => {
    const html = renderToStaticMarkup(<ReviewCard item={base} onAction={noop} onApproveAndExecute={noop} />);
    expect(html).toContain("Approve packet only");
    expect(html).not.toContain("Approve &amp; Execute");
    expect(html).toContain("Reject");
    expect(html).toContain("Defer");
  });

  it("identifies a build packet so the pages send noExecute for its approval", () => {
    expect(isPacketOnlyApproval(base)).toBe(true);
  });

  it("keeps Approve & Execute and hides the plain Approve for other Decisions that supply the execute handler", () => {
    const item = { ...base, resolvedIntent: "SomethingElse" };
    const html = renderToStaticMarkup(<ReviewCard item={item} onAction={noop} onApproveAndExecute={noop} />);
    expect(isPacketOnlyApproval(item)).toBe(false);
    expect(html).toContain("Approve &amp; Execute");
    expect(html).not.toContain("Approve packet only");
    expect(html).not.toMatch(/>Approve</);
  });

  it("labels the plain approval for a packet when no execute handler is supplied", () => {
    const html = renderToStaticMarkup(<ReviewCard item={base} onAction={noop} />);
    expect(html).toContain("Approve packet only");
  });
});
