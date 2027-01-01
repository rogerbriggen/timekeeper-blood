# Instructions for agents

**Read [README.md](README.md) completely before you change anything.** It is the only place where the requirements are written down. This file
does not repeat them.

- The section [Requirements](README.md#requirements) is binding: warnings, the pages of the PDF and the builds. The sections about links,
  vacation and the JSON file describe behaviour which must not change by accident either.
- If a task contradicts a requirement, ask instead of silently breaking it.
- If a task adds or changes a requirement, update that section in the same pull request, and cover it with a test.

## Before you finish

Run what the section [Build](README.md#build) lists: `blood check`, `blood lint`, `blood test`, `node build.mjs` and `node --test`. On Windows,
Blood runs in WSL; `node build.mjs --wasm <file>` takes the module which was compiled there.

Then let Astra 6.3 review the change with medium effort, for every job. Commit first, because this reviews the commits of the branch:

```sh
codex review --base origin/main -c model="gpt-6.3-astra" -c model_reasoning_effort="medium"
```

Fix what it finds, or say in the pull request why not, and run the checks again after a fix. If the review cannot run, say so instead of
skipping it silently. Whoever does this review does not start another one.

Texts of the app are in `core/texts.blood`, always in German and English. Everything else, also comments and the README, is in English.
