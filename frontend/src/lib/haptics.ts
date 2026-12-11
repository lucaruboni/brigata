/** Feedback aptico leggero dove il browser lo supporta (Android/Chrome); altrove non fa nulla. */
export function haptic(kind: "tap" | "success" = "tap"): void {
  try {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function")
      navigator.vibrate(kind === "success" ? [12, 40, 12] : 10);
  } catch {
    /* non supportato */
  }
}
