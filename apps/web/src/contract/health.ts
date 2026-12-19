export const HEALTH_PATH = "/host-health";
export type HealthLevel = "good" | "attention" | "unknown";
export interface HealthCheck {
  name: string;
  level: HealthLevel;
  message: string;
  detail?: string;
}
export interface HostHealth {
  checkedAt: string;
  resources: HealthCheck[];
  services: HealthCheck[];
  access: HealthCheck[];
}
export function healthSummary(checks: HealthCheck[]): string {
  if (checks.some((c) => c.level === "attention")) return "Something needs attention.";
  if (!checks.length || checks.some((c) => c.level === "unknown")) return "Some checks could not be verified.";
  return "All checked services look healthy.";
}
