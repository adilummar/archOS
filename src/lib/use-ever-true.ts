import { useState } from "react";

/**
 * Returns true from the first render in which `value` was true onwards.
 * Used to mount lazily-loaded drawers/dialogs only once they are first needed, while keeping them
 * mounted afterwards so their close/exit animations still run (perf audit F-08).
 */
export function useEverTrue(value: boolean): boolean {
  const [ever, setEver] = useState(value);
  // "Adjusting state while rendering" - the documented React pattern for state derived from props.
  if (value && !ever) setEver(true);
  return ever || value;
}
