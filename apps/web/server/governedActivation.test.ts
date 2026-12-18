import type { IncomingMessage } from "node:http";
import { describe, expect, it } from "vitest";
import { authenticatedActivation } from "./governedActivation.ts";
const request = (headers: Record<string, string>, peer = "127.0.0.1", method = "POST") => ({ method, headers, socket: { remoteAddress: peer } }) as IncomingMessage;
const headers = { host: "arcadia.example.ts.net:3031", origin: "https://arcadia.example.ts.net:3031", "tailscale-user-login": "operator@example.test" };
describe("governed activation principal", () => {
 it("requires the allowlisted Serve identity, loopback proxy and exact HTTPS authority", () => {
  expect(authenticatedActivation(request(headers), "operator@example.test")).toBe(true);
  expect(authenticatedActivation(request(headers), undefined)).toBe(false);
  expect(authenticatedActivation(request(headers), "other@example.test")).toBe(false);
  expect(authenticatedActivation(request(headers, "100.64.1.1"), "operator@example.test")).toBe(false);
  for (const origin of ["http://arcadia.example.ts.net:3031", "https://other.ts.net:3031", "https://arcadia.example.ts.net:443", "null", ""]) {
   expect(authenticatedActivation(request({ ...headers, origin }), "operator@example.test")).toBe(false);
  }
  expect(authenticatedActivation(request({ ...headers, origin: "" }, "127.0.0.1", "GET"), "operator@example.test")).toBe(true);
 });
});
describe("governed activation setup words", () => {
 it("names the missing operator login and is quiet once it is set", async () => {
  const { activationSetup } = await import("./governedActivation.ts");
  expect(activationSetup(undefined)).toContain("ARCADIA_OPERATOR_LOGIN");
  expect(activationSetup("  ")).toContain("ARCADIA_OPERATOR_LOGIN");
  expect(activationSetup("operator@example.test")).toBeNull();
 });
});
describe("governed activation run liveness", () => {
 it("treats a missing pid as alive and a gone one as stale", async () => {
  const { alive } = await import("./governedActivation.ts");
  expect(alive(undefined)).toBe(true);
  expect(alive(process.pid)).toBe(true);
  expect(alive(2 ** 22 + 12345)).toBe(false);
 });
});
