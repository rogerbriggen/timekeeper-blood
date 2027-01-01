// Runs the app: sends events to the module and does what it answers.

import { build } from './build.js';
import { show, takeOver } from './dom.js';
import { createModule } from './module.js';
import { saveFile, watchUpdates } from './platform.js';
import { loadAll, write } from './store.js';

const TICK = 15_000;
const TOAST = 8_000;

// An export of ten years with four timestamps a day has about 6 MB.
const MAX_IMPORT = 64 * 1024 * 1024;

const root = document.getElementById('app');
const others = 'BroadcastChannel' in window ? new BroadcastChannel('timekeeper-blood') : null;

let module = null;
let applyUpdate = null;
let toast = { id: null, timer: 0 };
let queue = Promise.resolve();
let busy = 0;

function fail(error) {
    // The state of the module is unknown now. Everything which was confirmed is stored.
    console.error(error);
    module = null;
    document.getElementById('failure').hidden = false;
}

// One event after the other, each with everything that follows from it.
function send(event) {
    busy++;
    queue = queue
        .then(async () => module && await handle(typeof event === 'function' ? await event() : event))
        .catch(fail)
        .finally(() => busy--);
}

// A click while another one is still being processed is a double click or belongs to a page which is out of date.
function sendAction(event) {
    if (busy === 0) {
        send(event);
    }
}

async function handle(event) {
    const answer = module.handle(event);
    const file = answer.file && module.file(answer.file.size);

    if (answer.go) {
        history[answer.go.replace ? 'replaceState' : 'pushState'](null, '', answer.go.hash);
    }
    document.title = answer.title;
    document.documentElement.lang = answer.lang;
    show(root, answer.html);
    if (answer.focus) {
        root.querySelector('h1')?.focus({ preventScroll: true });
        scrollTo(0, 0);
    }
    startToast(answer.toast);

    if (answer.write) {
        await store(answer.write);
    }
    if (file) {
        await handle(await save(answer.file, file));
    }
    if (answer.copy) {
        await handle({ type: 'copied', ok: await navigator.clipboard.writeText(answer.copy).then(() => true, () => false) });
    }
    if (answer.update) {
        applyUpdate();
    }
}

async function store(change) {
    let ok = false;
    let changed = false;
    try {
        ok = await write(change);
        changed = !ok;
    } catch (error) {
        console.warn('The change could not be stored', error);
    }
    if (changed) {
        await handle({ type: 'data', ...await loadAll() });
    }
    await handle({ type: 'stored', ok, changed });
    if (ok) {
        others?.postMessage('changed');
        protectStorage();
    }
}

let isProtected = false;

// Otherwise the browser may delete the entries if the device runs out of space.
function protectStorage() {
    if (!isProtected) {
        isProtected = true;
        navigator.storage?.persist?.().catch(() => { });
    }
}

async function save({ name, type }, content) {
    try {
        const ok = await saveFile(name, type, content);
        return { type: 'saved', name, ok, cancelled: !ok };
    } catch (error) {
        console.warn('The file could not be saved', error);
        return { type: 'saved', name, ok: false, cancelled: false };
    }
}

// A file which cannot be read is treated like one which is not an export.
async function readFile(file) {
    const tooLarge = file.size > MAX_IMPORT;
    const text = tooLarge ? '' : await file.text().catch(() => '');
    return { type: 'import', text, tooLarge };
}

function startToast(id) {
    if (id !== toast.id) {
        clearTimeout(toast.timer);
        toast = { id, timer: id ? setTimeout(() => send({ type: 'toast-end', id }), TOAST) : 0 };
    }
}

const reload = async () => ({ type: 'data', ...await loadAll() });

function listen() {
    root.addEventListener('click', event => {
        const colon = event.target.closest('[data-colon]');
        if (colon) {
            const input = document.getElementById(colon.dataset.colon);
            if (!input.value.includes(':')) {
                input.value += ':';
            }
            input.focus();
            return;
        }
        const chooser = event.target.closest('[data-file]');
        if (chooser) {
            document.getElementById(chooser.dataset.file).click();
            return;
        }
        const { action, arg = '' } = event.target.closest('[data-action]')?.dataset ?? {};
        if (action) {
            sendAction({ type: 'action', name: action, arg });
        }
    });

    root.addEventListener('submit', event => {
        event.preventDefault();
        const fields = {};
        for (const [name, value] of new FormData(event.target)) {
            fields[name] = value.normalize('NFC');
        }
        sendAction({ type: 'action', name: event.target.dataset.submit, fields });
    });

    root.addEventListener('change', event => {
        const input = event.target;
        if (input.type === 'file') {
            const [file] = input.files;
            if (file) {
                send(() => readFile(file));
            }
            // Otherwise the same file could not be chosen again.
            input.value = '';
            return;
        }
        if (input.dataset.change) {
            // The input for the date to jump to has no name. It keeps an incomplete date, which the app ignores.
            if (input.name) {
                takeOver(input);
            }
            send({ type: 'change', name: input.dataset.change, value: input.value });
        }
    });

    // For example with the escape key. The event does not bubble.
    root.addEventListener('close', event => {
        const { close, arg } = event.target.dataset;
        if (event.target.isConnected && close) {
            send({ type: 'action', name: close, arg });
        }
    }, true);

    addEventListener('hashchange', () => send({ type: 'route', hash: location.hash }));
    addEventListener('pageshow', event => event.persisted && send(reload));
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
            send({ type: 'tick' });
        }
    });
    others?.addEventListener('message', () => send(reload));
    setInterval(() => {
        if (document.visibilityState === 'visible') {
            send({ type: 'tick' });
        }
    }, TICK);
}

export async function start() {
    document.querySelector('#failure .reload').addEventListener('click', () => location.reload());
    try {
        const [source, data] = await Promise.all([
            fetch('timekeeper.wasm').then(response => {
                if (!response.ok) {
                    throw new Error(`timekeeper.wasm: ${response.status}`);
                }
                return response.arrayBuffer();
            }).then(bytes => WebAssembly.compile(bytes)),
            loadAll(),
        ]);
        module = await createModule(source);
        listen();
        send({
            type: 'load',
            hash: location.hash,
            address: location.href.split(/[?#]/)[0],
            languages: (navigator.languages?.length ? navigator.languages : [navigator.language]).join(','),
            build,
            ...data,
        });
    } catch (error) {
        fail(error);
    }
    applyUpdate = watchUpdates(() => send({ type: 'update-available' }));
}
