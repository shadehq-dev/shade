// The visitor's choice to pause animations (`shade:pause-motion`, decision 0017); no imports, for the browser's part
// (`dom/`). The interactions runtime (`@shadestack/interactions/runtime`) reads the same names.

/** Where the pause control keeps the choice: `paused`, or nothing. */
export const MOTION_STORAGE_KEY = 'shade-motion'

/** The event on `document` a press sends, `detail: { paused }`, which the interactions runtime and every pause control follow. */
export const MOTION_EVENT = 'shade:motion'
