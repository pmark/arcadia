/**
 * The app's side of the operator's agent names (contract/personaNames.ts):
 * <PersonaNamesSync> feeds every /personas read into the one registry, so a
 * rename saved on another screen shows here on the next refresh, and
 * usePersonaNames() redraws a view when a shown name changes.
 */
import { useEffect, useSyncExternalStore } from "react";
import { useRead } from "./data.tsx";
import { namesVersion, setPersonaNames, subscribeNames } from "../contract/personaNames.ts";

/** Subscribes the calling view to name changes; returns the registry's version. */
export function usePersonaNames(): number {
  return useSyncExternalStore(subscribeNames, namesVersion, namesVersion);
}

/** Reads /personas with every refresh and saves its names in the registry. Draws nothing. */
export function PersonaNamesSync() {
  const people = useRead("personas", (s) => s.personas());
  useEffect(() => {
    if (people.data) setPersonaNames(people.data);
  }, [people.data]);
  return null;
}
