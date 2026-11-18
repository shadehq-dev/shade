// See https://svelte.dev/docs/kit/types#app.d.ts
declare global {
  namespace App {
    interface Locals {
      /** The mode a page made in SHADE starts in (the theme's default), written on `<html>` by `hooks.server.ts`. */
      shadeMode?: 'light' | 'dark' | undefined
    }
  }
}

export {}
