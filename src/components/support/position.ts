// Where the support button goes once the assistant button has been dragged somewhere. Pure.

/** Button (48px) plus the gap between the two. */
const STEP = 56

/** To the left of the assistant button, or to its right when there is no room on the left. */
export const besideLauncher = (at: { left: number; top: number }) => ({ left: at.left - STEP >= 8 ? at.left - STEP : at.left + STEP, top: at.top })
