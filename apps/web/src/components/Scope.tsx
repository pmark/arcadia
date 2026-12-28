import type { ReactNode } from "react";
import type { Brand } from "../contract/operator.ts";
import { brandStyle } from "../design/brand.ts";

/**
 * A brand scope (DESIGN.md §4): portfolio, then Project. Nested views inherit
 * the nearest brand and nothing else.
 */
export function Scope({ kind, brand, children, className, as = "div" }: { kind: "portfolio" | "project"; brand: Brand | null; children: ReactNode; className?: string; as?: "div" | "section" | "header" | "li" | "tr" }) {
  const Tag = as;
  return (
    <Tag data-scope={kind} data-room-sky={brand ? brand.sky ?? "mars-sol" : undefined} data-branded={brand ? "" : undefined} style={brandStyle(brand)} className={className}>
      {children}
    </Tag>
  );
}
