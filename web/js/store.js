// All data is in IndexedDB. The entries have the same form as in the JSON export.

const NAME = 'timekeeper-blood';

let opening = null;

const open = () => opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(NAME, 1);
    request.onupgradeneeded = () => {
        request.result.createObjectStore('entries', { keyPath: 'id' });
        request.result.createObjectStore('meta');
    };
    request.onerror = () => {
        opening = null;
        reject(request.error);
    };
    request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => db.close();
        db.onclose = () => opening = null;
        resolve(db);
    };
});

// "run" gets the transaction and a function which sets the result.
async function transaction(mode, run) {
    let tx;
    try {
        tx = (await open()).transaction(['entries', 'meta'], mode, { durability: 'strict' });
    } catch {
        // iOS closes the connection of a suspended page without telling it.
        opening = null;
        tx = (await open()).transaction(['entries', 'meta'], mode, { durability: 'strict' });
    }
    return new Promise((resolve, reject) => {
        let result;
        tx.oncomplete = () => resolve(result);
        tx.onabort = () => reject(tx.error ?? new Error('The transaction was aborted'));
        run(tx, value => result = value);
    });
}

export const loadAll = () => transaction('readonly', (tx, result) => {
    const data = { entries: [], settings: null, settingsRevision: 0, links: [] };
    result(data);
    tx.objectStore('entries').getAll().onsuccess = event => data.entries = event.target.result;
    tx.objectStore('meta').get('settings').onsuccess = event => data.settings = event.target.result ?? null;
    tx.objectStore('meta').get('settingsRevision').onsuccess = event => data.settingsRevision = event.target.result ?? 0;
    tx.objectStore('meta').get('links').onsuccess = event => data.links = event.target.result ?? [];
});

// A change has one entry, several of them or none.
export const entriesOf = change => change.entries ?? ('id' in change ? [change] : []);

// Whether what the change is based on is still stored, so that it does not undo what another window has done since:
// "expected" is the time of the stored version of an entry, 0 if there must not be one, and "settingsExpected" the
// number of changes of the settings. "stored" has the times by id, this number and the links.
export const isCurrent = (change, stored) => entriesOf(change).every(({ id, expected }) => (stored.times.get(id) ?? 0) === expected)
    && (!change.settings || stored.settingsRevision === change.settingsExpected)
    && (!change.links || JSON.stringify(stored.links) === JSON.stringify(change.linksBefore));

// Stores a change completely or not at all. Returns false without storing it if it is not current.
export const write = change => transaction('readwrite', (tx, result) => {
    const entries = tx.objectStore('entries');
    const meta = tx.objectStore('meta');
    const found = {};
    const read = (name, request) => request.onsuccess = event => found[name] = event.target.result;
    if (change.entries) {
        read('entries', entries.getAll());
    } else if ('id' in change) {
        read('entry', entries.get(change.id));
    }
    read('settings', meta.get('settings'));
    read('settingsRevision', meta.get('settingsRevision'));

    // The requests are answered in this order, so this is the last one.
    meta.get('links').onsuccess = ({ target: { result: links = [] } }) => {
        const { settings, settingsRevision = 0 } = found;
        const stored = found.entries ?? (found.entry ? [found.entry] : []);
        const times = new Map(stored.map(entry => [entry.id, Date.parse(entry.modifiedAt)]));
        const current = isCurrent(change, { times, settingsRevision, links });
        result(current);
        if (!current) {
            return;
        }
        for (const { id, entry } of entriesOf(change)) {
            if (entry) {
                entries.put(entry);
            } else {
                entries.delete(id);
            }
        }
        if (change.settings) {
            // What a newer version has stored next to the known settings stays.
            meta.put({ ...settings, ...change.settings }, 'settings');
            meta.put(settingsRevision + 1, 'settingsRevision');
        }
        if (change.links) {
            meta.put(change.links, 'links');
        }
    };
});
