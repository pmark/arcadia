import { useEffect, useRef, useState } from "react";
import { mountSky } from "./controller.ts";

/**
 * The Scene layer (DESIGN.md §3 Elevation): Mission Control's sol sky and
 * stars, mounted once in the persistent shell so navigation never restarts it.
 *
 * It is decorative and optional: it reads nothing from Arcadia, and the views
 * draw the same with it drawing, absent or failed. If it fails to mount or to
 * draw, it tears itself down and leaves the page's static sky gradient
 * (docs/design/zen/theme-boundary.md).
 */
export function Sky() {
  const sky = useRef<HTMLCanvasElement>(null);
  const stars = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!sky.current || !stars.current) return;
    try {
      return mountSky(document.documentElement, sky.current, stars.current, () => setFailed(true));
    } catch {
      // A throw here comes from getContext or matchMedia, before any listener is added.
      setFailed(true);
    }
  }, []);
  if (failed) return null;
  return (
    <>
      <canvas ref={sky} className="scene-sky" aria-hidden="true" />
      <canvas ref={stars} className="scene-stars" aria-hidden="true" />
    </>
  );
}
