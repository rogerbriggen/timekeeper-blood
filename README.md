# timekeeper-blood

Can be used to track your time... usually for work... but mainly to try out [Blood](https://github.com/anomalyco/blood).

This is the web app of [timekeeper](https://github.com/rogerbriggen/timekeeper) rewritten in Blood and compiled to WebAssembly. It is
standalone: there is no server, no account and no synchronization. All entries stay in the browser (IndexedDB), and after the first
visit the app also works offline and can be installed.

[![Video about timekeeper-blood](video/preview.jpg)](video/timekeeper-blood.mp4)

*A short video about the app (in German, with sound). The video is written in Blood as well, with
[Bloodshot](https://github.com/anomalyco/bloodshot): [source](video/timekeeper_blood.blood).*

- Stamp in and out, add or edit timestamps and hours, with undo
- Day, week and month with target and difference
- Vacation and public holidays, as whole or half days, with a vacation allowance per year and its balance
- Reports as Excel and PDF, raw data as CSV
- Backup of everything as JSON, which can be imported again, also from the original timekeeper
- German and English, light and dark
- Links which add a timestamp

> **The entries exist only in this browser.** Clearing its data deletes them. Export them regularly as JSON with the
> period "Everything", which can be imported again.

## Run

The app is at **https://rogerbriggen.github.io/timekeeper-blood/**. Every merge to `main` publishes it there with GitHub Pages, after all tests
have passed. Installed apps offer the new version the next time they are opened.

To host it yourself, take the artifact `timekeeper-blood` of a successful [CI run](../../actions/workflows/ci.yml). Any web server for
static files can serve it, also in a subfolder. Opening `index.html` as a file does not work, and everything except `localhost` needs HTTPS.

A fork needs *Settings > Pages > Source: GitHub Actions* once, otherwise its publishing job fails.

## Links

| Address | Adds |
| --- | --- |
| `#/add` | a timestamp for now |
| `#/add?date=2026-12-24&time=08:15&note=Office` | a timestamp for this time, with a note |
| `#/add?inactive=true` | an inactive timestamp, which counts only after it was activated |

Links add at most 2 timestamps within 15 minutes without asking, because the app cannot tell a foreign link from one of yours.

## Vacation and public holidays

Both lower the target of a day. Vacation counts only on workdays, and a public holiday goes before vacation. The balance of a report is that at the
end of its period. What is left at the end of a year does not move to the next one by itself.

## JSON file

```json
{
  "formatVersion": 1,
  "createdBy": "timekeeper-blood 0.3.0",
  "exportedAt": "2026-12-24T13:30:00.000+00:00",
  "from": "2026-01-01",
  "to": "2026-12-31",
  "settings": {
    "work": { "workdayMinutes": 480, "workdays": ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"] },
    "vacation": [{ "year": 2026, "days": 25 }],
    "language": ""
  },
  "entries": [
    { "id": "…", "kind": "Vacation", "date": "2026-07-01", "days": 0.5, "note": null, "modifiedAt": "2026-06-01T08:00:00.000+00:00" }
  ]
}
```

The kinds are `Timestamp` (with `timestamp` and `isInactive`), `Duration` (with `durationMinutes`), `Vacation` and `Holiday` (with `days`).
`from` and `to` limit the entries, but the settings are always complete. So that the format can grow:

- New fields, settings and kinds of entries do not change `formatVersion`. The import ignores fields which it does not know, and it leaves out and
  counts entries of an unknown kind.
- What is missing in a file changes nothing, so files of older versions can still be imported. A new field needs a default for them.
- Names and meanings which exist never change.
- `formatVersion` is only raised if an older app would misunderstand a file. It then refuses the file and asks for an update.

A new setting belongs into `settings_json` and `read_settings` in `core/export.blood`. The storage and the JSON file use both, so it is in the backup
as well.

## Build

Needs Blood 0.0.28, Clang, `wasm-ld` (package `lld`) and Node.js 22 or later. The CI uses Linux; on Windows the same works in WSL.

```sh
blood check && blood lint && blood test   # the Blood code
node build.mjs                            # builds the app into dist/
node --test                               # tests the compiled module
node serve.mjs                            # http://localhost:8080/
```

`node build.mjs --wasm <file>` takes a module which was compiled elsewhere.

The about page shows the version from `core/package.blood`, the build date and the Git commit.

## Structure

| Path | Content |
| --- | --- |
| `core/` | Everything the app does, in Blood and without a browser: calculation, texts, pages, export, state (`app.blood`) |
| `wasm/` | The functions which the module exports, and the time zone which it imports |
| `web/` | The shell in plain JavaScript: storage, updating the page, saving files, service worker |
| `tests/` | Tests of the compiled module with Node.js |
| `video/` | The video on the about page, its source and what it needs. The app loads it only when it is played |

The browser sends every event as JSON to the module and gets back the page as HTML and what else to do. A change is stored first and shown
only then. Blood has no time zone data in WebAssembly, so the module asks the browser for the offset.

Compared with timekeeper, deleted entries are really deleted, because no other device has to be told, and addresses start with `#/`, so that
every static host works.
