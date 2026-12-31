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
    const data = { entries: [], settings: null, links: [] };
    result(data);
    tx.objectStore('entries').getAll().onsuccess = event => data.entries = event.target.result;
    tx.objectStore('meta').get('settings').onsuccess = event => data.settings = event.target.result ?? null;
    tx.objectStore('meta').get('links').onsuccess = event => data.links = event.target.result ?? [];
});

// Stores a change completely or not at all. Returns false without storing it if another window has changed what it
// is based on: "expected" is the time of the stored version of the entry, 0 if there must not be one.
export const write = change => transaction('readwrite', (tx, result) => {
    const entries = tx.objectStore('entries');
    const meta = tx.objectStore('meta');
    // What a newer version has stored next to the known settings stays.
    const putSettings = settings => meta.get('settings').onsuccess = ({ target: { result: stored } }) =>
        meta.put({ ...stored, ...settings }, 'settings');

    if (change.entries) {
        entries.getAll().onsuccess = ({ target: { result: stored } }) => {
            const times = new Map(stored.map(entry => [entry.id, Date.parse(entry.modifiedAt)]));
            const isCurrent = change.entries.every(({ id, expected }) => (times.get(id) ?? 0) === expected);
            result(isCurrent);
            if (isCurrent) {
                change.entries.forEach(({ id, entry }) => entry ? entries.put(entry) : entries.delete(id));
                if (change.settings) {
                    putSettings(change.settings);
                }
            }
        };
        return;
    }
    if (change.settings) {
        putSettings(change.settings);
        result(true);
        return;
    }

    entries.get(change.id).onsuccess = ({ target: { result: stored } }) => {
        meta.get('links').onsuccess = ({ target: { result: links } }) => {
            const isCurrent = (stored ? Date.parse(stored.modifiedAt) : 0) === change.expected
                && (!change.links || JSON.stringify(links ?? []) === JSON.stringify(change.linksBefore));
            result(isCurrent);
            if (!isCurrent) {
                return;
            }
            if (change.entry) {
                entries.put(change.entry);
            } else {
                entries.delete(change.id);
            }
            if (change.links) {
                meta.put(change.links, 'links');
            }
        };
    };
});
