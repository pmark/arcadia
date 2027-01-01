import { useEffect, useState } from "react";

/** Whether something has gone on long enough to be worth words. A moment's wait says nothing, so a screen doesn't flicker as it opens. */
export function useLong(on: boolean, ms = 2000): boolean {
  const [long, setLong] = useState(false);
  useEffect(() => {
    if (!on) return;
    const timer = setTimeout(() => setLong(true), ms);
    return () => {
      clearTimeout(timer);
      setLong(false);
    };
  }, [on, ms]);
  return on && long;
}
