import { useEffect, useRef } from "react";
import { mountSky } from "./controller.ts";

/**
 * The Scene layer (DESIGN.md §3 Elevation): Mission Control's sol sky and
 * stars, mounted once in the persistent shell so navigation never restarts it.
 */
export function Sky() {
  const sky = useRef<HTMLCanvasElement>(null);
  const stars = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!sky.current || !stars.current) return;
    return mountSky(document.documentElement, sky.current, stars.current);
  }, []);
  return (
    <>
      <canvas ref={sky} className="scene-sky" aria-hidden="true" />
      <canvas ref={stars} className="scene-stars" aria-hidden="true" />
    </>
  );
}
