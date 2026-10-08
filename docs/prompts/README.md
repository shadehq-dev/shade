# SHADE CMS — scaffold prompts

These prompts make Claude Code set up **structure only**: folders, types, Zod schemas, Drizzle tables, function signatures, route files and UI shells. The actual logic is left for you to write.

How to use:

1. Create an empty repo, `git init`, copy `CLAUDE.md` into its root.
2. Start Claude Code in the repo (`claude`).
3. Run the prompts in order. Use plan mode (Shift+Tab) so you can adjust the structure before files are created.
4. After each phase, Claude leaves a checklist in `docs/todo/` with every function you need to implement.
5. Implement the functions yourself, commit, then run the next prompt.

You can scaffold several phases ahead, but it's usually better to implement a phase before scaffolding the next one, so the structure can follow what you learned.
