// Tests of the compiled module. A small stand-in for the browser stores what the app writes.
//
//   node --test        after "node build.mjs"; WASM=<file> tests another module

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { inflateRawSync, inflateSync } from 'node:zlib';
import { createModule } from '../web/js/module.js';
import { entriesOf, isCurrent } from '../web/js/store.js';

const source = await WebAssembly.compile(readFileSync(process.env.WASM ?? new URL('../dist/timekeeper.wasm', import.meta.url)));

// Zurich: summer time from the last Sunday of March to that of October, at 01:00 UTC.
function zurich(minutes) {
    const change = month => {
        const last = new Date(Date.UTC(new Date(minutes * 60_000).getUTCFullYear(), month, 31, 1));
        return last.setUTCDate(31 - last.getUTCDay()) / 60_000;
    };
    return minutes >= change(2) && minutes < change(9) ? 120 : 60;
}

class Browser {
    // Windows of the same browser share it, but each has to be told about changes, see "reload".
    storage = { entries: new Map(), settings: null, settingsRevision: 0, links: [] };
    hash = '#/';
    failing = false;
    now = Date.parse('2026-12-24T14:30:00+01:00');
    #count = 0n;

    static async open({ languages = 'de-CH', hash = '#/', from, build } = {}) {
        const browser = new Browser();
        if (from) {
            Object.assign(browser, { storage: from.storage, now: from.now });
            browser.#count = from.#count + 1000n;
        }
        browser.module = await createModule(source, {
            offset: zurich, now: () => browser.now, // Entries which are added together differ in the lowest bits.
            random: () => [++browser.#count << 16n, 7n],
        });
        browser.hash = hash;
        browser.languages = languages;
        browser.send({ type: 'load', hash, address: 'https://example.org/app/', languages, build, ...browser.data });
        return browser;
    }

    get data() {
        return { ...this.storage, entries: this.list };
    }

    get entries() {
        return this.storage.entries;
    }

    get settings() {
        return this.storage.settings;
    }

    get list() {
        return [...this.entries.values()];
    }

    send(event) {
        const answer = this.module.handle(event);
        this.answer = answer;
        this.html = answer.html;
        if (answer.go) {
            this.hash = answer.go.hash;
        }
        const file = answer.file;
        if (file) {
            this.file = { ...file, content: Buffer.from(this.module.file(file.size)) };
        }
        if (answer.write) {
            const ok = !this.failing && this.#write(answer.write);
            if (!ok && !this.failing) {
                this.reload();
            }
            this.send({ type: 'stored', ok, changed: !ok && !this.failing });
        }
        if (file) {
            this.send({ type: 'saved', name: file.name, ok: true, cancelled: false });
        }
    }

    #write(change) {
        const { entries, settingsRevision, links } = this.storage;
        const times = new Map(this.list.map(entry => [entry.id, Date.parse(entry.modifiedAt)]));
        if (!isCurrent(change, { times, settingsRevision, links })) {
            return false;
        }
        entriesOf(change).forEach(({ id, entry }) => entry ? entries.set(id, entry) : entries.delete(id));
        if (change.settings) {
            this.storage.settings = change.settings;
            this.storage.settingsRevision++;
        }
        this.storage.links = change.links ?? links;
        return true;
    }

    // What the app does after a change in another window.
    reload() {
        this.send({ type: 'data', ...this.data });
    }

    open(hash) {
        this.hash = hash;
        this.send({ type: 'route', hash });
    }

    // Clicks the element with this action, which has to be on the page.
    click(action, index = 0) {
        const found = [...this.html.matchAll(/<button[^>]*data-action='([^']*)'[^>]*>/g)].filter(m => m[1] === action)[index];
        assert.ok(found, `${action} is not on the page`);
        this.send({ type: 'action', name: action, arg: /data-arg='([^']*)'/.exec(found[0])?.[1] ?? '' });
    }

    submit(fields) {
        this.send({ type: 'action', name: /data-submit='([^']*)'/.exec(this.html)[1], fields });
    }

    change(name, value) {
        this.send({ type: 'change', name, value });
    }

    wait(minutes) {
        this.now += minutes * 60_000;
        this.send({ type: 'tick' });
    }

    get text() {
        return this.html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
    }
}

test('stamping in and out gives the working time, and undo takes it back', async () => {
    const b = await Browser.open();
    assert.match(b.html, /Donnerstag, 24\. Dezember 2026/);
    assert.equal(b.answer.lang, 'de-CH');
    b.click('stamp');
    assert.equal(b.list[0].timestamp, '2026-12-24T14:30:00+01:00');
    assert.match(b.list[0].id, /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    b.wait(90);
    assert.match(b.html, /<dd class='worked'>1:30/);
    b.click('stamp');
    assert.match(b.html, /<span class='slice'>1:30/);
    b.click('toast-undo');
    assert.equal(b.entries.size, 1);
    b.send({ type: 'stored', ok: true });
    assert.equal(b.entries.size, 1);
});

test('nothing is shown as recorded unless it is stored', async () => {
    const b = await Browser.open({ languages: 'en-US' });
    b.failing = true;
    b.click('stamp');
    assert.match(b.html, /role='alert'/);
    assert.match(b.html, /No entries/i);
    b.failing = false;
    b.click('stamp');
    assert.doesNotMatch(b.html, /role='alert'/);
    assert.match(b.html, /2:30 PM/);
});

test('an entry is added, edited, deleted and restored in the dialog', async () => {
    const b = await Browser.open();
    b.click('add-timestamp');
    b.submit({ date: '2026-12-24', time: '', note: '' });
    assert.match(b.html, /<dialog[\s\S]*role='alert'/);
    b.submit({ date: '2026-12-24', time: '08:15', note: ' <b>\'"&  ' });
    assert.doesNotMatch(b.html, /<dialog|<b>/);
    assert.match(b.html, /&lt;b&gt;&#39;&quot;&amp;/);

    b.click('edit');
    b.now += 1000;
    b.submit({ date: '2026-12-23', time: '09:00', note: 'x' });
    assert.equal(b.list[0].timestamp, '2026-12-23T09:00:00+01:00');
    assert.match(b.html, /23\.12\.2026/);

    b.open('#/day/2026-12-23');
    b.click('edit');
    b.click('dialog-delete');
    assert.equal(b.entries.size, 0);
    b.click('toast-undo');
    assert.equal(b.list[0].note, 'x');
});

test('hours can be added and subtracted', async () => {
    const b = await Browser.open();
    b.click('add-hours');
    b.submit({ date: '2026-12-24', duration: '1h 30m', sign: 'minus', note: '' });
    assert.equal(b.list[0].durationMinutes, -90);
    assert.match(b.html, /<dd class='worked'>-1:30/);
    for (const duration of ['', '0', '25', 'abc']) {
        b.click('add-hours');
        b.submit({ date: '2026-12-24', duration, sign: 'plus', note: '' });
        assert.match(b.html, /role='alert'/);
        b.click('dialog-close');
    }
    assert.equal(b.entries.size, 1);
});

test('a change in another window is neither overwritten nor lost', async () => {
    const a = await Browser.open();
    a.click('stamp');
    const b = await Browser.open({ from: a });
    a.click('edit');
    b.wait(1);
    b.click('edit');
    b.submit({ date: '2026-12-24', time: '14:30', note: 'from b' });
    a.submit({ date: '2026-12-24', time: '14:00', note: '' });
    assert.match(a.html, /anderen Fenster/);
    assert.equal(a.list[0].note, 'from b');

    a.send({ type: 'data', ...a.data });
    a.submit({ date: '2026-12-24', time: '14:00', note: '' });
    assert.deepEqual([a.list[0].note, a.list[0].timestamp], ['from b', '2026-12-24T14:00:00+01:00']);
});

test('settings of another window are not reverted', async () => {
    const a = await Browser.open({ hash: '#/settings', languages: 'en' });
    const b = await Browser.open({ from: a, hash: '#/settings', languages: 'en' });
    a.change('vacation-2026', '25');
    b.change('workday', '7:00');
    assert.match(b.html, /role='alert'>The settings were changed in another window/);
    assert.deepEqual([b.settings.vacation, b.settings.work.workdayMinutes], [[{ year: 2026, days: 25 }], 480]);
    assert.match(b.html, /value='8:00' data-change='workday'/);
    b.change('workday', '7:00');
    assert.doesNotMatch(b.html, /role='alert'/);
    b.click('workday', 4);
    assert.deepEqual([b.settings.vacation, b.settings.work.workdayMinutes, b.settings.work.workdays.length], [[{ year: 2026, days: 25 }], 420, 4]);
    a.reload();
    a.change('language', 'de');
    assert.deepEqual([a.settings.language, a.settings.work.workdayMinutes], ['de', 420]);
});

test('an import does not revert settings which were changed in another window after the file was chosen', async () => {
    const entry = { ...stamp('2026-12-23', '08:00') };
    const text = JSON.stringify({ formatVersion: 1, entries: [entry], settings: { language: 'en' } });
    const a = await Browser.open({ hash: '#/export' });
    const b = await Browser.open({ from: a, hash: '#/settings' });
    a.send({ type: 'import', text });
    b.change('vacation-2027', '20');
    a.reload();
    a.click('import');
    assert.match(a.html, /role='alert'>In einem anderen Fenster/);
    assert.deepEqual([a.entries.size, a.settings.vacation, a.settings.language], [0, [{ year: 2027, days: 20 }], '']);

    // Without the settings of the file there is no conflict.
    a.send({ type: 'import', text });
    b.change('vacation-2026', '25');
    a.reload();
    a.click('import-settings');
    a.click('import');
    assert.deepEqual([a.entries.size, a.settings.vacation.length, a.settings.language], [1, 2, '']);
    a.send({ type: 'import', text });
    a.click('import');
    assert.deepEqual([a.settings.vacation.length, a.settings.language], [2, 'en']);
    a.open('#/settings');
    a.change('workday', '7:00');
    assert.equal(a.settings.work.workdayMinutes, 420);
});

test('only the version which the dialog shows is deleted', async () => {
    for (const isTold of [true, false]) {
        const a = await Browser.open();
        a.click('stamp');
        const b = await Browser.open({ from: a });
        a.click('edit');
        b.wait(1);
        b.click('edit');
        b.submit({ date: '2026-12-24', time: '10:00', note: 'from b' });
        if (isTold) {
            a.reload();
        }
        a.click('dialog-delete');
        assert.match(a.html, /<dialog[\s\S]*value='10:00'[\s\S]*value='from b'[\s\S]*role='alert'>[^<]*anderen Fenster/);
        assert.equal(a.entries.size, 1);
        a.click('dialog-delete');
        assert.equal(a.entries.size, 0);
        a.now = b.now;
        a.click('toast-undo');
        assert.equal(a.list[0].note, 'from b');

        b.reload();
        a.click('edit');
        b.click('edit');
        b.click('dialog-delete');
        if (isTold) {
            a.reload();
        }
        a.click('dialog-delete');
        assert.equal(a.entries.size, 0);
        assert.doesNotMatch(a.html, /<dialog|role='alert'/);
    }
});

test('the dialog does not change an entry which an import in another window has made something else of', async () => {
    const entry = { ...stamp('2026-12-24', '08:00'), id: '01a2a83e-87c0-7007-8000-000000000001' };
    const kinds = {
        Timestamp: entry,
        Duration: { ...entry, kind: 'Duration', timestamp: null, durationMinutes: 60 },
        Vacation: { ...entry, kind: 'Vacation', timestamp: null, days: 1 },
        NoEntriesDismissed: { ...entry, kind: 'NoEntriesDismissed', timestamp: null },
    };
    const fields = {
        Timestamp: { date: '2026-12-23', time: '09:00', note: 'x' },
        Duration: { date: '2026-12-23', duration: '2:00', sign: 'plus', note: 'x' },
        Vacation: { date: '2026-12-23', kind: 'vacation', part: 'half', note: 'x' },
    };
    for (const before of Object.keys(fields)) {
        for (const after of Object.keys(kinds).filter(kind => kind !== before)) {
            const b = await Browser.open();
            b.entries.set(entry.id, kinds[before]);
            b.reload();
            b.click('edit');
            const imported = { ...kinds[after], modifiedAt: '2026-12-24T13:00:00.000+00:00' };
            b.entries.set(entry.id, imported);
            b.reload();
            b.submit(fields[before]);
            assert.deepEqual(b.list, [imported], `${before} to ${after}`);
            assert.match(b.html, /role='alert'>[^<]*anderen Fenster/);
            if (fields[after]) {
                // The dialog is that of the new kind now.
                b.submit(fields[after]);
                assert.deepEqual([b.list[0].kind, b.list[0].date, b.list[0].note], [after, '2026-12-23', 'x']);
            } else {
                assert.doesNotMatch(b.html, /<dialog/);
            }
        }
    }
});

test('undo removes what this window has changed, but not what another one has', async () => {
    for (const isTold of [true, false]) {
        const a = await Browser.open({ languages: 'en' });
        a.click('stamp');
        a.now += 1000;
        a.click('edit');
        a.submit({ date: '2026-12-24', time: '14:30', note: 'from a' });
        const b = await Browser.open({ from: a });
        a.click('toast-undo');
        assert.equal(a.entries.size, 0);

        a.click('add-absence');
        a.submit({ kind: 'vacation', date: '2026-12-24', until: '2026-12-30', part: 'full', note: '' });
        b.reload();
        b.now += 2000;
        b.click('edit');
        b.submit({ kind: 'vacation', date: '2026-12-24', part: 'half', note: 'from b' });
        b.open('#/day/2026-12-25');
        b.click('edit');
        b.click('dialog-delete');
        if (isTold) {
            a.reload();
            // A change on top of that of the other window does not make it one of this window.
            a.now += 3000;
            a.click('edit');
            a.submit({ kind: 'vacation', date: '2026-12-24', part: 'half', note: 'from b and a' });
        }
        a.click('toast-undo');
        assert.deepEqual(a.list.map(e => [e.date, e.days]), [['2026-12-24', 0.5]]);
        assert.match(a.html, /class='toast'[^>]*><span>Changed in the meantime and therefore not removed: 1</);
        assert.doesNotMatch(a.html, /role='alert'/);
    }
});

test('undo counts all kept entries, also if another one is changed at the same moment', async () => {
    const a = await Browser.open({ languages: 'en' });
    a.click('add-absence');
    a.submit({ kind: 'vacation', date: '2026-12-24', until: '2026-12-30', part: 'full', note: '' });
    const b = await Browser.open({ from: a });
    const change = date => {
        b.open(`#/day/${date}`);
        b.now += 1000;
        b.click('edit');
        b.submit({ kind: 'vacation', date, part: 'half', note: '' });
    };
    change('2026-12-24');
    a.reload();
    change('2026-12-25');
    a.click('toast-undo');
    assert.deepEqual(a.list.map(e => e.date), ['2026-12-24', '2026-12-25']);
    assert.match(a.html, /not removed: 2</);
});

test('links add two timestamps and then ask', async () => {
    let b = await Browser.open({ hash: '#/add?time=08:15&note=a%20b' });
    assert.equal(b.list[0].timestamp, '2026-12-24T08:15:00+01:00');
    assert.equal(b.list[0].note, 'a b');
    assert.equal(b.hash, '#/');
    b = await Browser.open({ from: b, hash: '#/add' });
    b = await Browser.open({ from: b, hash: '#/add?date=2026-12-01&time=07:00&inactive=true' });
    assert.equal(b.entries.size, 2);
    assert.match(b.html, /data-action='confirm'/);
    assert.match(b.hash, /confirm=true$/);
    b.click('confirm');
    assert.equal(b.entries.size, 3);
    assert.equal(b.hash, '#/day/2026-12-01');
    b.now += 16 * 60_000;
    b = await Browser.open({ from: b, hash: '#/add' });
    assert.equal(b.entries.size, 4);
});

test('a link only adds a timestamp for another day without asking if it is inactive', async () => {
    for (const [query, asks] of [['date=2026-12-23&time=09:00', true], ['date=2026-12-25&time=09:00', true], ['date=2026-12-23&time=09:00&inactive=false', true],
        ['date=2026-12-23&time=09:00&inactive=true', false], ['date=2026-12-24&time=09:00', false], ['time=09:00', false], ['', false]]) {
        const b = await Browser.open({ hash: `#/add?${query}`, languages: 'en' });
        assert.equal(b.entries.size, asks ? 0 : 1, query);
        assert.equal(/data-action='confirm'/.test(b.html), asks, query);
        if (asks) {
            assert.match(b.hash, /confirm=true$/);
            // It does not count as one which was added without asking.
            assert.deepEqual(b.storage.links, []);
            b.click('confirm');
            assert.equal(b.entries.size, 1);
            assert.equal(b.hash, `#/day/${b.list[0].date}`);
        }
    }
});

test('a link which asks already, or which is wrong, adds nothing', async () => {
    for (const query of ['confirm=true', 'date=2026-12-24', 'time=25:00', 'date=x&time=08:00', 'inactive=maybe', 'note=%ff', 'tim%zz=1',
        `note=${'x'.repeat(501)}`]) {
        const b = await Browser.open({ hash: `#/add?${query}` });
        assert.equal(b.entries.size, 0, query);
    }
});

test('an inactive timestamp counts once it is activated', async () => {
    const b = await Browser.open({ hash: '#/add?time=08:00&inactive=true' });
    assert.match(b.html, /<dd class='worked'>0:00/);
    b.click('activate');
    assert.equal(b.list[0].isInactive, false);
    assert.match(b.html, /<dd class='worked'>6:30/);
    b.click('toast-undo');
    assert.equal(b.list[0].isInactive, true);
});

test('week, month and unknown pages', async () => {
    const b = await Browser.open();
    b.click('stamp');
    b.wait(60);
    b.open('#/week/2026-12-24');
    assert.match(b.text, /52.*21\.12\.2026.*27\.12\.2026/);
    assert.equal(b.html.match(/<tr class/g).length, 7);
    b.open('#/month/2026-12-24');
    assert.match(b.html, /<h1 tabindex='-1'>Dezember 2026/);
    assert.equal(b.html.match(/<tr class/g).length, 31);
    b.open('#/month/2027-01-31');
    assert.match(b.html, /class='button icon next' href='#\/month\/2027-02-28'/);
    b.change('jump', '0002-01-01');
    assert.equal(b.hash, '#/month/2027-01-31');
    b.change('jump', '2026-02-03');
    assert.equal(b.hash, '#/month/2026-02-03');
    b.open('#/nowhere');
    assert.match(b.html, /<h1/);
});

test('settings are stored and used', async () => {
    let b = await Browser.open({ hash: '#/settings' });
    b.change('workday', '8.4');
    assert.match(b.html, /value='8:24' data-change='workday'/);
    b.change('workday', 'x');
    assert.match(b.html, /aria-invalid='true'/);
    b.click('workday', 3);
    b.change('language', 'en');
    assert.equal(b.answer.lang, 'en-GB');
    assert.deepEqual(b.settings, {
        work: { workdayMinutes: 504, workdays: ['Monday', 'Tuesday', 'Wednesday', 'Friday'] }, vacation: [], language: 'en',
    });
    b = await Browser.open({ from: b });
    assert.match(b.html, /<dd class='target'>0:00/);
    b.open('#/day/2026-12-23');
    assert.match(b.html, /<dd class='target'>8:24/);
});

test('damaged data in the storage is left out', async () => {
    const b = await Browser.open();
    const good = { id: 'a', kind: 'Duration', date: '2026-12-24', timestamp: null, durationMinutes: 60, note: null, modifiedAt: '2026-12-24T08:00:00.000+00:00', isInactive: false };
    b.send({
        type: 'data', settings: { work: 5 }, links: 'x',
        entries: [null, 7, { id: 'x' }, { ...good, id: 'b', durationMinutes: 'x' }, { ...good, id: 'c', durationMinutes: 99999 }, good],
    });
    assert.equal(b.html.match(/<li/g).length, 1);
    assert.match(b.html, /<dd class='worked'>1:00/);
});

// --- Export ---

async function withData() {
    const b = await Browser.open();
    for (const [time, note] of [['08:00', '=1+1'], ['12:00', 'Zürich; "x"'], ['13:00', ''], ['17:30', 'Ω Łódź (a\\b)']]) {
        b.click('add-timestamp');
        b.submit({ date: '2026-12-23', time, note });
    }
    b.click('add-hours');
    b.submit({ date: '2026-12-22', duration: '0:45', sign: 'minus', note: 'a < b & c' });
    return b;
}

function exportAs(b, format) {
    b.open('#/export');
    b.change('format', format);
    b.submit({});
    assert.match(b.html, /class='success'/);
    return b.file.content;
}

test('CSV', async () => {
    const text = exportAs(await withData(), 'csv').toString('utf8');
    const lines = text.split('\r\n');
    assert.equal(lines[0], '\ufeffid;kind;date;time;utcOffset;durationMinutes;note;modifiedAt;inactive;days');
    assert.match(lines[1], /;Duration;2026-12-22;;;-45;a < b & c;2026-12-24T13:30:00\.000Z;false;$/);
    assert.match(lines[2], /;Timestamp;2026-12-23;08:00;\+01:00;;'=1\+1;/);
    assert.match(lines[3], /;"Zürich; ""x""";/);
    assert.equal(lines.length, 7);
});

test('JSON', async () => {
    const b = await withData();
    const data = JSON.parse(exportAs(b, 'json').toString('utf8'));
    assert.deepEqual([data.formatVersion, data.from, data.to, data.entries.length], [1, '2026-12-22', '2026-12-23', 5]);
    assert.deepEqual(data.entries[1], b.list.find(e => e.id === data.entries[1].id));
});

// Reads the files of a ZIP archive through its central directory.
function unzip(content) {
    const files = {};
    let at = content.readUInt32LE(content.lastIndexOf('PK\x05\x06', undefined, 'latin1') + 16);
    while (content.readUInt32LE(at) === 0x02014b50) {
        const [size, , nameLength, extra, comment] = [20, 24, 28, 30, 32].map(o => o < 28 ? content.readUInt32LE(at + o) : content.readUInt16LE(at + o));
        const local = content.readUInt32LE(at + 42);
        const start = local + 30 + content.readUInt16LE(local + 26) + content.readUInt16LE(local + 28);
        const raw = content.subarray(start, start + size);
        files[content.toString('utf8', at + 46, at + 46 + nameLength)] = (content.readUInt16LE(at + 10) ? inflateRawSync(raw) : raw).toString('utf8');
        at += 46 + nameLength + extra + comment;
    }
    return files;
}

test('Excel', async () => {
    const b = await withData();
    const files = unzip(exportAs(b, 'xlsx'));
    assert.deepEqual(Object.keys(files).sort(), [
        '[Content_Types].xml', '_rels/.rels', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/workbook.xml',
        'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml',
    ]);
    const days = files['xl/worksheets/sheet1.xml'];
    assert.match(days, /<c r="A24" s="2"><v>46379\.0<\/v><\/c><c r="B24" s="3"><v>46379\.0<\/v><\/c><c r="C24" s="4"><v>8\.5<\/v>/);
    assert.match(days, /<f>SUM\(C2:C32\)<\/f><v>7\.75<\/v>/);
    assert.match(days, /<autoFilter ref="A1:K32"\/>/);
    assert.equal(b.file.name, 'timekeeper_2026-12-01_2026-12-31.xlsx');
    assert.match(files['xl/worksheets/sheet2.xml'], /a &lt; b &amp; c/);
    assert.match(files['xl/workbook.xml'], /!\$A\$1:\$K\$32</);
});

// The text operators of all pages.
function pdfPages(pdf) {
    return [...pdf.toString('latin1').matchAll(/\/Length (\d+) \/Filter \/FlateDecode >>\nstream\n/g)].map(m =>
        inflateSync(pdf.subarray(m.index + m[0].length, m.index + m[0].length + Number(m[1]))).toString('latin1'));
}

test('PDF', async () => {
    const b = await withData();
    b.open('#/month/2026-12-24');
    b.click('month-pdf');
    const pdf = b.file.content;
    const text = pdf.toString('latin1');
    assert.match(text, /^%PDF-1\.7\n/);
    const table = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(text)[1]);
    assert.ok(text.startsWith('xref\n', table));
    [...text.slice(table).matchAll(/^(\d{10}) 00000 n/gm)].forEach((entry, i) =>
        assert.ok(text.startsWith(`${i + 1} 0 obj\n`, Number(entry[1]))));
    const pages = pdfPages(pdf);
    assert.ok(pages.length >= 1);
    assert.ok(pages[0].includes('08:00\x9612:00') && pages[0].includes('Z\xfcrich;'));
    assert.ok(pages.join('').includes('? L\xf3dz \\(a\\\\b\\)'));
    assert.match(b.html, /class='toast'/);
});

test('the app says if the PDF does not have all characters of the notes', async () => {
    const hint = /PDF kann einige Zeichen/;
    const b = await Browser.open();
    b.click('add-timestamp');
    b.submit({ date: '2026-12-23', time: '08:00', note: 'Zu\u0308rich 12 €' });
    b.click('add-timestamp');
    b.submit({ date: '2026-11-23', time: '08:00', note: 'Привет' });
    for (const [month, expected] of [['12', false], ['11', true], ['12', false]]) {
        b.open(`#/month/2026-${month}-23`);
        b.click('month-pdf');
        assert.match(b.html, /class='toast'/);
        assert.equal(hint.test(b.html), expected, month);
    }
    assert.match(pdfPages(b.file.content).join(''), /Z\xfcrich 12 \x80/);

    b.open('#/export');
    b.change('from', '2026-11-01');
    for (const [format, expected] of [['pdf', true], ['xlsx', false], ['pdf', true], ['csv', false], ['json', false]]) {
        b.change('format', format);
        b.submit({});
        assert.match(b.html, /class='success'/);
        assert.equal(hint.test(b.html), expected, format);
    }
});

// --- Import ---

test('a JSON export can be imported in an empty browser', async () => {
    const a = await withData();
    a.open('#/day/2026-12-23');
    a.click('edit');
    a.submit({ date: '2026-12-23', time: '08:00', note: 'Zürich "\u{1f600}"' });
    const text = exportAs(a, 'json').toString('utf8');

    const b = await Browser.open({ languages: 'en' });
    b.open('#/export');
    b.send({ type: 'import', text });
    assert.match(b.html, /New: 5, changed: 0, unchanged: 0/);
    assert.equal(b.entries.size, 0);
    b.click('import');
    assert.match(b.html, /Imported: 5 new, 0 changed/);
    const sorted = x => x.list.sort((p, q) => p.id < q.id ? -1 : 1);
    assert.deepEqual(sorted(b), sorted(a));
    b.open('#/day/2026-12-23');
    assert.match(b.html, /<dd class='worked'>8:30/);

    b.open('#/export');
    b.send({ type: 'import', text });
    assert.match(b.html, /New: 0, changed: 0, unchanged: 5[\s\S]*nothing to import/);
    assert.doesNotMatch(b.html, /data-action='import'/);
});

test('of two versions the newer one stays, and entries which are only here as well', async () => {
    const b = await Browser.open();
    b.click('stamp');
    const old = structuredClone(b.list[0]);
    b.now += 60_000;
    b.click('edit');
    b.submit({ date: '2026-12-24', time: '14:00', note: 'newer' });
    b.click('stamp');
    b.open('#/export');
    b.send({ type: 'import', text: JSON.stringify({ formatVersion: 1, entries: [old] }) });
    assert.match(b.html, /Neu: 0, geändert: 0, unverändert: 1/);

    const newest = { ...old, note: 'newest', modifiedAt: '2026-12-31T00:00:00+00:00' };
    b.send({ type: 'import', text: JSON.stringify({ formatVersion: 1, entries: [newest, old, newest] }) });
    b.click('import-cancel');
    assert.equal(b.entries.get(old.id).note, 'newer');
    b.send({ type: 'import', text: JSON.stringify({ formatVersion: 1, entries: [newest, old, newest] }) });
    b.click('import');
    assert.equal(b.entries.get(old.id).note, 'newest');
    assert.equal(b.entries.size, 2);
});

test('only entries with a UUID are imported, and an entry has the same one in every spelling', async () => {
    const b = await Browser.open({ hash: '#/export' });
    const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
    const entry = {
        id, kind: 'Duration', date: '2026-07-01', timestamp: null, durationMinutes: 60, note: null,
        modifiedAt: '2026-07-01T06:15:03.123+00:00', isInactive: false,
    };
    const bad = ['', '=1+1', 'a";b\r\n=2', `{${id}}`, id.replaceAll('-', ''), `${id}0`, id.replace('0f', '0g')];
    b.send({ type: 'import', text: JSON.stringify({ formatVersion: 1, entries: [entry, ...bad.map(id => ({ ...entry, id }))] }) });
    assert.match(b.html, /Neu: 1,/);
    assert.match(b.html, new RegExp(`ausgelassen werden: ${bad.length}<`));
    b.click('import');
    assert.deepEqual(b.list.map(e => e.id), [id]);
    b.send({ type: 'import', text: JSON.stringify({ formatVersion: 1, entries: [{ ...entry, id: id.toUpperCase() }] }) });
    assert.match(b.html, /Neu: 0, geändert: 0, unverändert: 1/);

    // Earlier versions have stored capital letters as they were.
    const old = { ...entry, id: id.toUpperCase() };
    const c = await Browser.open();
    c.entries.set(old.id, old);
    c.send({ type: 'data', ...c.data });
    c.open('#/export');
    c.send({ type: 'import', text: JSON.stringify({ formatVersion: 1, entries: [old, entry] }) });
    assert.match(c.html, /Neu: 0, geändert: 0, unverändert: 2/);
    c.send({ type: 'import', text: JSON.stringify({ formatVersion: 1, entries: [{ ...old, note: 'x', modifiedAt: '2026-07-02T00:00:00+00:00' }] }) });
    assert.match(c.html, /Neu: 0, geändert: 1, unverändert: 0/);
    c.click('import');
    assert.deepEqual(c.list.map(e => [e.id, e.note]), [[old.id, 'x']]);
});

test('an entry with another id which is stored already stays', async () => {
    const b = await Browser.open();
    b.entries.set('old', { ...stamp('2026-12-24', '08:00'), id: 'old' });
    b.send({ type: 'data', ...b.data });
    b.click('edit');
    b.submit({ date: '2026-12-24', time: '09:00', note: '' });
    assert.deepEqual([b.list[0].id, b.list[0].timestamp], ['old', '2026-12-24T09:00:00+01:00']);
});

test('an entry which was changed before 1970 is damaged, and not taken for one which is here already', async () => {
    const b = await Browser.open({ hash: '#/export' });
    const times = ['1970-01-01T00:00:00.001+00:00', '1970-01-01T00:00:00.000+00:00', '1969-12-31T23:59:59.999+00:00', '1950-01-01T00:00:00+00:00'];
    const entries = times.map((modifiedAt, i) => ({ ...stamp('2026-12-24', '08:00'), id: `01a2a83e-87c0-7007-8000-00000000000${i}`, modifiedAt }));
    b.send({ type: 'import', text: JSON.stringify({ formatVersion: 1, entries }) });
    assert.match(b.html, /Neu: 1, geändert: 0, unverändert: 0/);
    assert.match(b.html, /ausgelassen werden: 3</);
    b.click('import');
    assert.deepEqual(b.list.map(e => e.modifiedAt), times.slice(0, 1));
});

test('settings in a file which cannot be read change nothing', async () => {
    const b = await Browser.open({ hash: '#/settings' });
    b.change('vacation-2026', '25');
    b.open('#/export');
    for (const settings of [{ vacation: [{ year: 2026 }] }, { work: { workdays: ['Montag'] } }, { work: { workdays: ['Monday', 'Tusday'] } }]) {
        b.send({ type: 'import', text: JSON.stringify({ formatVersion: 1, entries: [], settings }) });
        assert.doesNotMatch(b.html, /data-action='import/, JSON.stringify(settings));
    }
});

test('an export of the original Timekeeper is imported without deleted and damaged entries', async () => {
    const b = await Browser.open({ hash: '#/export' });
    const entry = {
        id: '0f8fad5b-d9cb-469f-a165-70867728950e', kind: 'Timestamp', date: '2026-07-01', timestamp: '2026-07-01T08:15:00+02:00',
        durationMinutes: null, note: null, modifiedAt: '2026-07-01T06:15:03.123+00:00', isDeleted: false, isInactive: false,
    };
    b.send({ type: 'import', text: JSON.stringify({ formatVersion: 1, exportedAt: '2026-07-02T06:15:03.1234567+00:00', from: '2026-07-01', to: '2026-07-31', entries: [
        entry, ...[{ isDeleted: true }, { date: '2026-07-02' }, { note: 'x'.repeat(501) }]
            .map((change, i) => ({ ...entry, id: entry.id.replace(/.$/, i), ...change })), null,
    ] }, null, 2) });
    assert.match(b.html, /Neu: 1,/);
    assert.match(b.html, /ausgelassen werden: 3/);
    b.click('import');
    assert.deepEqual(b.list, [entry]);
});

test('other files are rejected, and nothing is shown as imported unless it is stored', async () => {
    const b = await Browser.open({ hash: '#/export' });
    for (const text of ['', 'x', '[]', '{}', '{"formatVersion":1}', '{"formatVersion":1,"entries":7}', '{"formatVersion":1,"entries":[{}']) {
        b.send({ type: 'import', text });
        assert.match(b.html, /role='alert'>Diese Datei/, text);
    }
    b.send({ type: 'import', text: '', tooLarge: true });
    assert.match(b.html, /role='alert'>Diese Datei ist zu gross/);
    const text = exportAs(await withData(), 'json').toString('utf8');
    b.send({ type: 'import', text });
    b.failing = true;
    b.click('import');
    assert.match(b.html, /role='alert'/);
    assert.equal(b.entries.size, 0);
    b.open('#/week/2026-12-23');
    assert.match(b.html, /<dd class='worked'>0:00/);
});

// --- Vacation and public holidays ---

async function withVacation() {
    const b = await Browser.open({ hash: '#/settings' });
    b.change('vacation-2026', '25,5');
    b.open('#/day/2026-12-21');
    b.click('add-absence');
    b.submit({ kind: 'holiday', date: '2026-12-25', until: '2026-12-26', part: 'full', note: 'Weihnachten' });
    b.click('add-absence');
    b.submit({ kind: 'vacation', date: '2026-12-21', until: '2026-12-31', part: 'full', note: '' });
    return b;
}

test('vacation is entered for the workdays of a range and can be taken back at once', async () => {
    const b = await withVacation();
    const days = kind => b.list.filter(e => e.kind === kind).map(e => e.date.slice(8)).join();
    assert.equal(days('Holiday'), '25,26');
    assert.equal(days('Vacation'), '21,22,23,24,28,29,30,31');
    assert.equal(new Set(b.list.map(e => e.id)).size, 10);
    assert.match(b.html, /Ferien: 8 Tage eingetragen/);
    assert.match(b.html, /<dd class='target'>0:00/);
    b.click('edit');
    b.now += 1000;
    b.submit({ kind: 'vacation', date: '2026-12-21', part: 'half', note: '' });
    b.open('#/day/2026-12-22');
    b.click('edit');
    b.click('dialog-delete');
    b.open('#/day/2026-12-28');
    b.click('add-absence');
    b.submit({ kind: 'vacation', date: '2027-01-04', until: '2027-01-05', part: 'full', note: '' });
    b.open('#/day/2027-01-04');
    b.click('edit');
    b.now += 1000;
    b.submit({ kind: 'vacation', date: '2027-01-04', part: 'half', note: '' });
    assert.equal(b.entries.size, 11);
    b.click('toast-undo');
    assert.equal(b.entries.size, 9);
});

test('an absence is edited and deleted, and an impossible one is refused', async () => {
    const b = await withVacation();
    b.click('edit');
    b.now += 1000;
    b.submit({ kind: 'vacation', date: '2026-12-21', part: 'half', note: 'Zahnarzt' });
    const entry = b.list.find(e => e.date === '2026-12-21');
    assert.deepEqual([entry.days, entry.note], [0.5, 'Zahnarzt']);
    assert.match(b.html, /<dd class='target'>4:00/);
    b.click('edit');
    b.click('dialog-delete');
    assert.equal(b.entries.size, 9);
    b.click('toast-undo');
    assert.equal(b.entries.size, 10);
    for (const [date, until, message] of [['2026-12-22', '2026-12-31', 'keinen Tag'], ['2026-12-05', '2026-12-06', 'keinen Tag'],
        ['2026-12-05', '2026-12-04', 'höchstens ein Jahr'], ['2026-01-01', '2027-01-02', 'höchstens ein Jahr'], ['', '', 'gültiges Datum']]) {
        b.click('add-absence');
        b.submit({ kind: 'vacation', date, until, part: 'full', note: '' });
        assert.match(b.html, new RegExp(`role='alert'>[^<]*${message}`));
        b.click('dialog-close');
    }
    assert.equal(b.entries.size, 10);
});

test('month and settings show the balance', async () => {
    const b = await withVacation();
    b.open('#/month/2026-12-01');
    assert.match(b.text, /Feiertage in diesem Zeitraum 2 Tage Ferien in diesem Zeitraum 8 Tage Ferienanspruch 2026 25\.5 Tage Ferien bezogen bis 31\.12\.2026 8 Tage Feriensaldo 2026 17\.5 Tage/);
    b.open('#/settings');
    assert.match(b.text, /Eingetragen: 8 Tage, übrig: 17\.5 Tage/);
    b.change('vacation-2026', 'x');
    assert.match(b.html, /value='x' data-change='vacation-2026'><span class='error'/);
    assert.deepEqual(b.settings.vacation, [{ year: 2026, days: 25.5 }]);
    b.change('vacation-2026', '');
    assert.deepEqual(b.settings.vacation, []);
});

test('the reports contain vacation and holidays, and the balance at the end', async () => {
    const b = await withVacation();
    b.open('#/month/2026-12-01');
    b.click('month-pdf');
    const pages = pdfPages(b.file.content).join('');
    for (const text of ['(Ferien)', '(Feiertag)', '(Weihnachten)', '(Feriensaldo 2026)', '(17.5 Tage)']) {
        assert.ok(pages.includes(text), text);
    }
    assert.ok(pages.lastIndexOf('(Feriensaldo 2026)') > pages.lastIndexOf('(Total)'));

    const files = unzip(exportAs(b, 'xlsx'));
    const days = files['xl/worksheets/sheet1.xml'];
    assert.match(days, /<f>SUM\(J2:J32\)<\/f><v>8\.0<\/v>.*<f>SUM\(K2:K32\)<\/f><v>2\.0<\/v>/);
    assert.match(days, /Feriensaldo 2026<\/t><\/is><\/c><c r="D\d+" s="1"><v>17\.5<\/v>/);
    assert.match(files['xl/worksheets/sheet2.xml'], />Feiertag<.*>Weihnachten</);
    const csv = exportAs(b, 'csv').toString('utf8');
    assert.match(csv, /;Vacation;2026-12-21;;;;;[^;]*;false;1\r\n/);
    assert.match(csv, /;Holiday;2026-12-25;;;;Weihnachten;[^;]*;false;1\r\n/);
});

// --- Warnings ---

// A UUID which ends with the date and the time.
const idOf = (date, time) => `00000000-0000-7000-8000-${`${date}${time}`.replace(/\D/g, '')}`;

const stamp = (date, time) => ({
    id: idOf(date, time), kind: 'Timestamp', date, timestamp: `${date}T${time}:00+01:00`, durationMinutes: null, note: null,
    modifiedAt: `${date}T18:00:00.000+00:00`, isInactive: false,
});

// Monday is complete, Tuesday has no break, nothing is recorded on Wednesday, and today is Thursday.
async function withWarnings() {
    const b = await Browser.open();
    for (const [date, ...times] of [['2026-12-21', '08:00', '12:00', '13:00', '17:00'], ['2026-12-22', '08:00', '17:00']]) {
        times.forEach(time => b.entries.set(idOf(date, time), stamp(date, time)));
    }
    b.send({ type: 'data', ...b.data });
    return b;
}

const warnings = b => [...b.html.matchAll(/data-action='warning-dismiss' data-arg='([^']*)'.*?<span>([^<]*)</g)].map(m => `${m[1]} ${m[2]}`);

test('a workday without entries or with only two timestamps shows a warning, which a click dismisses', async () => {
    const b = await withWarnings();
    const both = ['2026-12-22 Nur 2 Stempelungen', '2026-12-23 Nichts eingetragen'];
    assert.deepEqual(warnings(b), []);
    b.open('#/month/2026-12-01');
    assert.deepEqual(warnings(b), both);
    b.open('#/week/2026-12-24');
    assert.deepEqual(warnings(b), both);

    b.click('warning-dismiss', 1);
    assert.deepEqual(warnings(b), both.slice(0, 1));
    assert.match(b.html, /class='toast'.*Warnung ausgeblendet/);
    b.click('toast-undo');
    assert.deepEqual(warnings(b), both);

    b.open('#/day/2026-12-23');
    b.click('warning-dismiss');
    assert.deepEqual(warnings(b), []);
    assert.match(b.html, /Keine Einträge/);
    const again = await Browser.open({ from: b, hash: '#/day/2026-12-23' });
    assert.deepEqual(warnings(again), []);
    again.click('warning-restore');
    assert.deepEqual(warnings(again), both.slice(1));
});

test('the PDF contains the warnings which are not dismissed', async () => {
    const b = await withWarnings();
    const pdf = () => {
        b.open('#/month/2026-12-01');
        b.click('month-pdf');
        return pdfPages(b.file.content).join('');
    };
    const before = pdf();
    assert.ok(before.includes('(! Nur 2 Stempelungen)') && before.includes('(! Nichts eingetragen)'));
    b.click('warning-dismiss', 0);
    const after = pdf();
    assert.ok(!after.includes('Stempelungen') && after.includes('(! Nichts eingetragen)'));
});

test('a day with a missing timestamp shows a warning on every page and in the PDF, also at the weekend', async () => {
    const b = await Browser.open();
    // A Saturday, a Monday with three timestamps, and today, which is not over yet.
    const days = [['2026-12-19', '08:00'], ['2026-12-21', '08:00', '12:00', '13:00'], ['2026-12-22', '08:00', '12:00', '13:00', '17:00'],
        ['2026-12-23', '08:00', '12:00', '13:00', '17:00'], ['2026-12-24', '08:00']];
    for (const [date, ...times] of days) {
        times.forEach(time => b.entries.set(idOf(date, time), stamp(date, time)));
    }
    b.reload();
    const both = ['2026-12-19 Stempelung fehlt', '2026-12-21 Stempelung fehlt'];
    const count = () => {
        b.open('#/month/2026-12-24');
        b.click('month-pdf');
        return pdfPages(b.file.content).join('').split('(! Stempelung fehlt)').length - 1;
    };
    assert.equal(count(), 2);
    assert.deepEqual(warnings(b), both);
    b.open('#/week/2026-12-19');
    assert.deepEqual(warnings(b), both.slice(0, 1));
    b.open('#/day/2026-12-19');
    assert.deepEqual(warnings(b), both.slice(0, 1));

    b.click('warning-dismiss');
    assert.deepEqual(warnings(b), []);
    assert.match(b.html, /Ausgeblendet: Stempelung fehlt/);
    assert.equal(count(), 1);
    const text = exportAs(b, 'json').toString('utf8');
    assert.ok(text.includes('"IncompleteDismissed"'));
    const other = await Browser.open({ hash: '#/export' });
    other.send({ type: 'import', text });
    other.click('import');
    other.open('#/month/2026-12-24');
    assert.deepEqual(warnings(other), both.slice(1));

    // The missing timestamp makes the day complete.
    other.open('#/day/2026-12-21');
    // At the same time both browsers would give the same id.
    other.wait(1);
    other.click('add-timestamp');
    other.submit({ date: '2026-12-21', time: '17:00', note: '' });
    assert.deepEqual(warnings(other), []);
    b.open('#/day/2026-12-19');
    b.click('warning-restore');
    assert.deepEqual(warnings(b), both.slice(0, 1));
});

test('a dismissed warning is in the backup but not in the Excel file', async () => {
    const a = await withWarnings();
    a.open('#/week/2026-12-24');
    a.click('warning-dismiss', 1);
    a.click('warning-dismiss', 0);
    const text = exportAs(a, 'json').toString('utf8');
    assert.deepEqual(JSON.parse(text).entries.map(e => e.kind).filter(kind => kind !== 'Timestamp'), ['NoBreakDismissed', 'NoEntriesDismissed']);
    const b = await Browser.open({ hash: '#/export' });
    b.send({ type: 'import', text });
    b.click('import');
    b.open('#/week/2026-12-24');
    assert.deepEqual(warnings(b), []);
    assert.equal(unzip(exportAs(a, 'xlsx'))['xl/worksheets/sheet2.xml'].match(/<row /g).length, 7);
});

// --- One page for each month ---

// Entries for every workday of a year, whose notes have this length.
function yearOf(year, noteLength) {
    const entries = [];
    for (let at = Date.UTC(year, 0, 1); new Date(at).getUTCFullYear() === year; at += 86_400_000) {
        const date = new Date(at).toISOString().slice(0, 10);
        if (new Date(at).getUTCDay() % 6 !== 0) {
            ['08:00', '12:00', '13:00', '17:30'].forEach((time, i) =>
                entries.push({ ...stamp(date, time), note: i === 0 ? 'Projekt '.repeat(99).slice(0, noteLength) : null }));
        }
    }
    return entries;
}

function pagesOf(b, from, to) {
    b.open('#/export');
    b.change('format', 'pdf');
    b.change('from', from);
    b.change('to', to);
    b.submit({});
    return pdfPages(b.file.content);
}

const MONTHS = ['Januar', 'Februar', 'M\xe4rz', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

test('the PDF of a year has one page for each month, also with notes', async () => {
    for (const noteLength of [0, 20, 60, 110]) {
        const b = await Browser.open({ hash: '#/settings' });
        b.change('vacation-2026', '25');
        b.now = Date.parse('2027-01-05T08:00:00+01:00');
        b.send({ type: 'data', entries: yearOf(2026, noteLength), settings: b.settings, links: [] });
        const pages = pagesOf(b, '2026-01-01', '2026-12-31');
        assert.equal(pages.length, 12, `notes of ${noteLength} characters`);
        pages.forEach((page, i) => {
            assert.ok(page.includes(`(Arbeitszeit ${MONTHS[i]} 2026)`), MONTHS[i]);
            assert.equal(page.match(/\(Monatstotal\)/g).length, 1);
            assert.ok(page.includes(`(Seite ${i + 1} von 12)`));
        });
        assert.ok(pages[11].includes('(Total 01.01.2026 \x96 31.12.2026)') && pages[11].includes('(Feriensaldo 2026)'));
    }
});

test('the PDF of everything begins a page with each month, and a short period stays together', async () => {
    const b = await Browser.open();
    const entries = [stamp('2026-10-20', '08:00'), stamp('2026-10-20', '12:00'), stamp('2026-12-23', '08:00')];
    b.send({ type: 'data', entries, settings: null, links: [] });
    b.open('#/export');
    b.change('format', 'pdf');
    b.click('preset', 4);
    b.submit({});
    assert.equal(pdfPages(b.file.content).length, 3);
    assert.equal(pagesOf(b, '2026-11-30', '2026-12-06').length, 1);
    assert.equal(pagesOf(b, '2026-11-30', '2027-01-02').length, 3);
});

test('no note is lost if a month is too long for one page', async () => {
    const b = await Browser.open();
    const entries = yearOf(2026, 480).filter(e => e.date < '2026-02-01');
    entries.filter(e => e.note).forEach((e, i) => e.note += ` Ende${i}.`);
    b.send({ type: 'data', entries, settings: null, links: [] });
    const text = pagesOf(b, '2026-01-01', '2026-01-31').join('');
    for (let i = 0; i < 22; i++) {
        assert.ok(text.includes(`Ende${i}.`), `${i}`);
    }
});

// --- The JSON file as a backup ---

test('JSON takes everything with it: all entries and the settings', async () => {
    const a = await withVacation();
    a.open('#/add?date=2014-03-03&time=08:00&inactive=true&note=alt');
    a.open('#/settings');
    a.change('workday', '8:24');
    a.click('workday', 4);
    a.change('language', 'en');
    const text = exportAs(a, 'json').toString('utf8');
    assert.equal(a.file.name, 'timekeeper_2014-03-03_2026-12-31.json');

    const b = await Browser.open({ hash: '#/export' });
    b.send({ type: 'import', text });
    assert.match(b.html, /Neu: 11, .*aria-pressed='true' data-action='import-settings'/s);
    b.click('import');
    assert.match(b.html, /Settings taken over/);
    assert.deepEqual(b.settings, a.settings);
    const sorted = x => x.list.sort((p, q) => p.id < q.id ? -1 : 1);
    assert.deepEqual(sorted(b), sorted(a));
    // Nothing is lost on the way through the other browser.
    b.now = a.now;
    assert.equal(exportAs(b, 'json').toString('utf8'), text);
});

test('the settings of a file can be refused, and a file without them changes none', async () => {
    const text = exportAs(await withVacation(), 'json').toString('utf8');
    const b = await Browser.open({ hash: '#/settings' });
    b.change('vacation-2027', '20');
    b.open('#/export');
    b.send({ type: 'import', text });
    b.click('import-settings');
    b.click('import');
    assert.deepEqual(b.settings.vacation, [{ year: 2027, days: 20 }]);
    b.send({ type: 'import', text });
    b.click('import');
    assert.deepEqual(b.settings.vacation, [{ year: 2026, days: 25.5 }, { year: 2027, days: 20 }]);
    const { settings, ...rest } = JSON.parse(text);
    b.send({ type: 'import', text: JSON.stringify(rest) });
    assert.doesNotMatch(b.html, /import-settings/);
});

test('a chosen period stays when the format changes', async () => {
    const b = await withVacation();
    b.open('#/export');
    b.click('preset', 0);
    b.change('format', 'json');
    assert.match(b.html, /name='from' value='2026-12-21'/);
    assert.match(b.html, /name='to' value='2026-12-27'/);
});

test('a file of a later version is read as far as possible, or refused with the reason', async () => {
    const file = JSON.parse(exportAs(await withVacation(), 'json').toString('utf8'));
    file.projects = [{ id: 1 }];
    file.settings.theme = { dark: true };
    file.settings.vacation[0].carryOver = 3;
    file.entries.forEach(e => e.project = 1);
    file.entries.push({ ...file.entries[0], id: 'new', kind: 'Overtime' });
    const b = await Browser.open({ hash: '#/export' });
    b.send({ type: 'import', text: JSON.stringify(file) });
    assert.match(b.html, /Neu: 10, /);
    assert.match(b.html, /neuere Version der App brauchen und ausgelassen werden: 1/);
    b.click('import');
    assert.equal(b.entries.size, 10);
    assert.deepEqual(b.settings.vacation, [{ year: 2026, days: 25.5 }]);
    b.send({ type: 'import', text: JSON.stringify({ ...file, formatVersion: 2 }) });
    assert.match(b.html, /role='alert'>Diese Datei stammt von einer neueren Version/);
});

test('the about page shows the version, the date and the commit', async () => {
    const commit = '0123456789abcdef0123456789abcdef01234567';
    const b = await Browser.open({ hash: '#/about', build: { version: '1.2.3', commit, isChanged: false, time: Date.parse('2026-12-31T19:05:00Z') } });
    assert.match(b.text, /Copyright © 2026 Roger Briggen/);
    assert.match(b.text, /Version 1\.2\.3 /);
    assert.match(b.text, /31\.12\.2026 20:05/);
    assert.match(b.html, new RegExp(`/commit/${commit}'[^>]*><code title='${commit}'>0123456</code>`));
    assert.match(b.html, /<img class='logo' src='favicon\.svg'/);
    assert.match(b.html, /<a href='#\/about' aria-current='page'>/);
    assert.match(b.html, /Erstellt mit<\/span> <img src='blood\.svg'[^>]* alt='Blood'>/);
    assert.match(b.html, /<video [^>]*src='video\/timekeeper-blood\.mp4'[^>]* preload='none' controls/);
    const plain = await Browser.open({ hash: '#/about', languages: 'en' });
    assert.equal(plain.text.match(/unknown/g).length, 3);
});

test('ten years with many entries are exported and shown in time', async () => {
    const b = await Browser.open();
    const entries = [];
    for (let day = 0; day < 3650; day++) {
        const date = new Date(Date.UTC(2017, 0, 1 + day)).toISOString().slice(0, 10);
        for (const hour of ['08', '12', '13', '17']) {
            entries.push({ id: idOf(date, `${hour}:00`), kind: 'Timestamp', date, timestamp: `${date}T${hour}:00:00+01:00`, durationMinutes: null, note: 'work', modifiedAt: `${date}T18:00:00.000+00:00`, isInactive: false });
        }
    }
    b.send({ type: 'data', entries, settings: null, links: [] });
    b.open('#/export');
    b.change('from', '2017-01-01');
    b.change('to', '2026-12-31');
    for (const format of ['xlsx', 'pdf', 'csv', 'json']) {
        b.change('format', format);
        const start = performance.now();
        b.submit({});
        assert.match(b.html, /class='success'/, format);
        assert.ok(performance.now() - start < 20_000, format);
    }
    const other = await Browser.open({ hash: '#/export' });
    other.send({ type: 'import', text: b.file.content.toString('utf8') });
    other.click('import');
    assert.equal(other.entries.size, entries.length);
    const start = performance.now();
    b.send({ type: 'tick' });
    assert.ok(performance.now() - start < 1000);
});
