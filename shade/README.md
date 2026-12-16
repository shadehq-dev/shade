# @shadestack/core

Everything the admin, the API and the site share, organised by feature (`features/<name>/`) on top of `kernel/`,
published at SHADE's version under `@shadestack`.

The package `core` is the whole server package; the **kernel** is the part of it that imports no module. The
[glossary](https://docs.shadehq.dev/start/glossary) says the same. A module imports SHADE through
[`@shadestack/module-sdk`](https://www.npmjs.com/package/@shadestack/module-sdk), never through core's internals.
