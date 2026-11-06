// The mode a visitor chose (`shade:mode-switch`, decision 0017); no imports, for the browser's part (`dom/`).

/** The attribute a chosen mode sets on `<html>`: `@shadestack/styles`' `MODE_ATTRIBUTE`. */
export const MODE_ATTRIBUTE = 'data-shade-mode'

/** Where the switch keeps the visitor's choice (`light` or `dark`); none follows their setting. */
export const MODE_STORAGE_KEY = 'shade-mode'

/**
 * A page's first script, in its `<head>` before its styles, for a site with dark colours: the visitor's choice of mode
 * on `<html>` (`data-shade-mode`) before the page draws, so a page never flashes in the other mode. A fixed text, so a
 * Content-Security-Policy allows it by its hash; storage that refuses leaves the visitor's setting in charge.
 */
export const MODE_SCRIPT = `try{var m=localStorage.getItem('${MODE_STORAGE_KEY}');if(m==='light'||m==='dark')document.documentElement.setAttribute('${MODE_ATTRIBUTE}',m)}catch(e){}`
