# Organize TypeScript scripts by job and give each executable a main function

Keep repo-wide commands at the root of `scripts/`. Use `setup/` to configure tools, `commands/` for everyday commands, and `container/` for the container lifecycle. Verification has its own entry point and `scripts/` directory. Both trees keep imported helpers in `lib/`.

Order each executable as imports, types and fixed constants, local helpers, then `main()`. A final `if (import.meta.main)` guard starts the work and handles errors. Keeping the guard local lets the container install individual scripts as standalone commands.

Use named helpers for distinct steps so readers can follow the workflow in `main()`, which has a limit of 40 statements including those in branches and callbacks.

Commands write errors to stderr and return 0 for success or help, 2 for invalid arguments, and 1 for ordinary failure. A launcher can relay its child’s exit status.

Clarification (2026-12-02). Setup and verification return 1 when a required command fails. Image verification records the engine’s build status in `build.exit` for diagnosis and reports signal interruptions separately. The terminal test driver preserves the child’s exit status so tests can assert it. [Image verification tests](../../tests/image.test.ts) · [Terminal driver test](../../tests/bootstrap-secrets.test.ts)

`npm run lint` enforces the layout and entry-point rules. Passing and failing fixtures check the rules when the TypeScript compiler changes. [Checker](../../scripts/lib/script-structure.ts) · [Fixtures](../../tests/script-structure.test.ts)
