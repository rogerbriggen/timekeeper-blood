// The bridge to the WebAssembly module, see wasm/exports.blood.

const encoder = new TextEncoder();
const decoder = new TextDecoder();

// Minutes which local time is ahead of UTC. Historical offsets can have seconds, they are rounded.
export const zoneOffset = utcMinutes => Math.round(-new Date(utcMinutes * 60_000).getTimezoneOffset());

// "source" is a compiled module. The functions are replaced by the tests.
export async function createModule(source, { offset = zoneOffset, now = Date.now, random = randomNumbers } = {}) {
    const { exports } = await WebAssembly.instantiate(source, { env: { tk_zone_offset: offset } });
    exports.__wasm_call_ctors?.();
    const app = exports.tk_new();

    // The memory can grow with every call, which replaces its buffer.
    const bytes = (pointer, length) => new Uint8Array(exports.memory.buffer, pointer, length);

    const withBuffer = (length, use) => {
        const pointer = exports.blood_alloc(Math.max(length, 1), 16) >>> 0;
        if (pointer === 0) {
            throw new Error('Out of memory');
        }
        const result = use(pointer);
        exports.blood_free(pointer, Math.max(length, 1));
        return result;
    };

    const read = (copy, length) => withBuffer(length, pointer => {
        copy(app, pointer, length);
        return bytes(pointer, length).slice();
    });

    return {
        handle(event) {
            const input = encoder.encode(JSON.stringify(event));
            const length = withBuffer(input.length, pointer => {
                bytes(pointer, input.length).set(input);
                return exports.tk_event(app, pointer, input.length, BigInt(now()), ...random()) >>> 0;
            });
            return JSON.parse(decoder.decode(read(exports.tk_output, length)));
        },

        // The file of the last answer.
        file: size => read(exports.tk_file, size),
    };
}

const randomNumbers = () => crypto.getRandomValues(new BigUint64Array(2));
