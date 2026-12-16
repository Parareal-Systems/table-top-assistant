/** "breeze: Warm_Low" with "elder" reads "Warm Low · elder". */
export const voiceName = (voice: string | undefined, fx?: string) => [voice?.replace(/^\w+:\s*/, "").replace(/_/g, " "), fx && fx !== "none" ? fx.replace(/\+/g, " + ") : ""].filter(Boolean).join(" · ");
