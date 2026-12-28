// Kept out of deviceClass.ts, which every page downloads first: only a screen with two trees needs this.
import { useState } from "react";
import { forced, touch, useDevice, type DeviceClass } from "./deviceClass";

/**
 * The class a screen uses to choose between two different component trees (a phone screen or a desk screen).
 * On a touch device it is the class the screen opened with, held until the screen closes: folding, unfolding and
 * rotating change the window, and swapping one tree for the other drops whatever is half done in it. A mouse follows
 * the window as before. Styling (padding, columns, the shell) keeps using useDevice, which always follows.
 */
export function treeClass(atOpen: DeviceClass, now: DeviceClass, isTouch: boolean): DeviceClass {
  return isTouch ? atOpen : now;
}

export function useTreeDevice(): DeviceClass {
  const now = useDevice().cls;
  const [atOpen] = useState(now);
  return treeClass(atOpen, now, touch() && !forced());
}
