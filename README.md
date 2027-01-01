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
- Warnings for workdays without entries or without a break and for days with a missing timestamp, which a click dismisses
- Reports as Excel and PDF with one page for each month, raw data as CSV
- Backup of everything as JSON, which can be imported again, also from the original timekeeper
- German and English, light and dark
- Links which add a timestamp

> **The entries exist only in this browser.** Clearing its data deletes them. Export them regularly as JSON with the
> period "Everything", which can be imported again.

## Run

The app is at **https://rogerbriggen.github.io/timekeeper-blood/**. Every merge to `main` publishes it there with GitHub Pages, after all tests
have passed. Installed apps offer the new version the next time they are opened.

For Linux there is also a program which brings its own web server, see [Linux](#linux).

To host it yourself, take the artifact `timekeeper-blood` of a successful [CI run](../../actions/workflows/ci.yml). Any web server for
static files can serve it, also in a subfolder. Opening `index.html` as a file does not work, and everything except `localhost` needs HTTPS.

A fork needs *Settings > Pages > Source: GitHub Actions* once, otherwise its publishing job fails.

## Linux

The artifact `timekeeper-blood-linux-x86_64` of a successful [CI run](../../actions/workflows/ci.yml) contains an archive with the app as a
program. It needs no installation, only glibc 2.34 or later, for example Ubuntu 22.04 or Debian 12.

```sh
tar -xzf timekeeper-blood-linux-x86_64.tar.gz
timekeeper-blood-linux-x86_64/timekeeper-blood          # http://localhost:8080/
timekeeper-blood-linux-x86_64/timekeeper-blood 9000     # another port
```

It serves the files in the folder `app` next to it, and only to this computer. The entries stay in the browser, which keeps those of every
address and port apart: use always the same port, and take entries from elsewhere with you as JSON.

Everything which a browser opens at the same address and port can read the entries. So do not use the port for another program, and do not
publish other projects with GitHub Pages under the same `github.io` name.

## Requirements

What the app has to do, beyond what the other sections describe. Changes must keep to it, and new requirements belong here.

### Warnings

- A workday gets a warning if nothing is recorded on it, so neither a timestamp which counts nor hours.
- A workday with a target of more than 5 hours gets a warning if it has only 2 timestamps, because the break is missing.
- A day with an odd number of timestamps which count gets a warning, because one is missing and the last one counts as zero. This holds for every
  day, also for a weekend, vacation or a public holiday.
- The target is that after vacation and public holidays. A day whose target is 0 never gets one of the first two warnings.
- Only past days get one: today is not over yet. Days before the first entry ever recorded do not get one either.
- The day, the week, the month and the PDF show the warnings.
- A click on the warning dismisses it for this day. That can be undone, and the day offers to show it again. A dismissed warning is not in the
  PDF.
- Only this warning is dismissed: if the day later gets another one, it is shown.
- Dismissed warnings are stored like entries, so they are in the JSON backup.

### Several windows

- The app can be open in several windows. A change is only stored if nobody has changed in another one what it is based on: the version of the
  entry, or the settings. Otherwise nothing of it is stored, and the app shows the current data and a message.
- This also holds for an import, which is based on what was there when the file was chosen.
- The dialog only deletes the version which it shows. If there is another one by now, it shows that one first. It does the same instead of saving
  if the entry is of another kind by now, for example vacation instead of a timestamp.
- Undo after adding entries also removes what the same window has changed in them since. It leaves those which another window has changed and
  says how many.

### PDF

- A report which covers more than 31 days, for example "This year" and "Everything", has one page for each month with the total of the month.
  The total of the whole period and the vacation follow on the last page.
- Up to 31 days stay together on one page, also if they belong to two months.
- If a month has many notes, its table is set tighter so that it still fits on its page. Nothing is ever left out: only if a month does not
  fit in the smallest size, it continues on another page.
- The fonts of the PDF have the letters of the languages in Western Europe. Of other letters with accents it shows the plain letter, and
  instead of everything else, for example Cyrillic letters or emoji, a question mark. The app says so after the export if that affects a note.

### Builds

- Every CI run offers the web app and the program for Linux (x86-64) as artifacts.

## Links

| Address | Adds |
| --- | --- |
| `#/add` | a timestamp for now |
| `#/add?date=2026-12-24&time=08:15&note=Office` | a timestamp for this time, with a note |
| `#/add?inactive=true` | an inactive timestamp, which counts only after it was activated |

Links add at most 2 timestamps within 15 minutes without asking, because the app cannot tell a foreign link from one of yours.
For the same reason the app always asks before a link adds an active timestamp for another day than today: it would change the hours of a day at
which you may not look again.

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

The kinds are `Timestamp` (with `timestamp` and `isInactive`), `Duration` (with `durationMinutes`), `Vacation` and `Holiday` (with `days`), and
`NoEntriesDismissed`, `NoBreakDismissed` and `IncompleteDismissed` for the [warnings](#warnings) which are dismissed on this date.
`from` and `to` limit the entries, but the settings are always complete. The `id` of an entry is a UUID, for example
`01a2a83e-87c0-7007-8000-000000010000`; the import leaves out and counts entries with another one as damaged,
and also those whose `modifiedAt` is not after the beginning of 1970. So that the format can grow:

- New fields, settings and kinds of entries do not change `formatVersion`. The import ignores fields which it does not know, and it leaves out and
  counts entries of an unknown kind.
- What is missing in a file changes nothing, so files of older versions can still be imported. A new field needs a default for them.
- A setting which cannot be read changes nothing either: an allowance without `days`, or `workdays` with an unknown name. An empty list of
  `workdays` is valid. Only an entry without `days` is a whole day.
- Names and meanings which exist never change.
- `formatVersion` is only raised if an older app would misunderstand a file. It then refuses the file and asks for an update.

A new setting belongs into `settings_json` and `read_settings` in `core/export.blood`. The storage and the JSON file use both, so it is in the backup
as well. How often the settings were changed is stored next to them, only to notice changes of other windows. It is not in the file.

## Build

Needs Blood in the version of `workspace.blood`, Clang, `wasm-ld` (package `lld`) and Node.js 22 or later. The CI uses Linux; on Windows the same works in WSL.

```sh
blood check && blood lint && blood test   # the Blood code
node build.mjs                            # builds the app into dist/
node build-linux.mjs                      # packs it as a program for Linux into dist-linux/, only on Linux
node --test                               # tests the compiled module and the program for Linux, and which version an update takes
node serve.mjs                            # http://localhost:8080/
```

`node build.mjs --wasm <file>` takes a module which was compiled elsewhere.

### Updates

| What | How it is updated |
| --- | --- |
| Blood and its packages | [`update-blood.yml`](.github/workflows/update-blood.yml) looks every day for a new release which is at least 3 days old, and opens a pull request |
| GitHub Actions | Dependabot opens a pull request |
| Node.js, Clang and `lld` in the CI | Nothing to do: every run takes the latest LTS version of Node.js and the packages of `ubuntu-latest` |
| Bloodshot, only for the video | By hand |

The 3 days are the same as for the GitHub Actions: a release which is broken or withdrawn should not get here. Blood never goes back to an
older version because of them.

`./update-blood.sh` does the same for Blood on your computer, in Linux or WSL. `./update-blood.sh 0` does not wait and takes the latest
release. Blood changes its language before 1.0, so a pull request can fail in the CI and need changes to the code. Its description shows the
result of the CI, which GitHub does not list among its checks. The workflow needs *Settings > Actions > General > Allow GitHub Actions to
create and approve pull requests* once.

CodeQL looks for security problems in the JavaScript and in the workflows. It does not know Blood, so only `blood check`, `blood lint` and the
tests check the Blood code.

The about page shows the version from `core/package.blood`, the build date and the Git commit.

## Structure

| Path | Content |
| --- | --- |
| `core/` | Everything the app does, in Blood and without a browser: calculation, texts, pages, export, state (`app.blood`) |
| `wasm/` | The functions which the module exports, and the time zone which it imports |
| `server/` | The program for Linux, a web server for the files of the app |
| `web/` | The shell in plain JavaScript: storage, updating the page, saving files, service worker |
| `tests/` | Tests of the compiled module, of the program for Linux and of `update-blood.sh` with Node.js |
| `video/` | The video on the about page, its source and what it needs. The app loads it only when it is played |

The browser sends every event as JSON to the module and gets back the page as HTML and what else to do. A change is stored first and shown
only then. Blood has no time zone data in WebAssembly, so the module asks the browser for the offset.

Compared with timekeeper, deleted entries are really deleted, because no other device has to be told, and addresses start with `#/`, so that
every static host works.
