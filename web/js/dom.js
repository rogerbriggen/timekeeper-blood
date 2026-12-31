// Turns the page which is shown into the new one and keeps every element which is in both. So the focus, the
// position in a list and what the user is typing survive.

const template = document.createElement('template');

export function show(root, html) {
    template.innerHTML = html;
    updateChildren(root, template.content);
    for (const dialog of root.querySelectorAll('dialog:not([open])')) {
        dialog.showModal();
    }
}

const keyOf = node => node.dataset?.key;

// The class tells paragraphs apart, because messages appear and disappear between them.
const isSame = (a, b) => a.nodeName === b.nodeName && !keyOf(a) && (a.nodeName !== 'P' || a.className === b.className);

function updateChildren(parent, wanted) {
    const keyed = new Map([...parent.children].filter(keyOf).map(child => [keyOf(child), child]));
    const kept = new Set();
    let next = parent.firstChild;

    for (const child of [...wanted.childNodes]) {
        const key = keyOf(child);
        let found = null;
        if (key) {
            found = keyed.get(key) ?? null;
            if (found && found !== next) {
                parent.insertBefore(found, next);
            } else if (found) {
                next = next.nextSibling;
            }
        } else {
            found = next;
            while (found && !isSame(found, child)) {
                found = found.nextSibling;
            }
            if (found) {
                next = found.nextSibling;
            }
        }

        if (found) {
            update(found, child);
        } else {
            parent.insertBefore(child, next);
        }
        kept.add(found ?? child);
    }

    for (const child of [...parent.childNodes]) {
        if (!kept.has(child)) {
            // Closing a dialog gives the focus back to the element which had it before.
            child.close?.();
            child.remove();
        }
    }
}

function update(node, wanted) {
    if (node.nodeType !== Node.ELEMENT_NODE) {
        if (node.data !== wanted.data) {
            node.data = wanted.data;
        }
        return;
    }

    for (const { name, value } of [...wanted.attributes]) {
        if (node.getAttribute(name) !== value) {
            node.setAttribute(name, value);
            setProperty(node, name, value);
        }
    }
    for (const { name } of [...node.attributes]) {
        if (!wanted.hasAttribute(name) && !(node.nodeName === 'DIALOG' && name === 'open')) {
            node.removeAttribute(name);
            setProperty(node, name, null);
        }
    }
    updateChildren(node, wanted);
}

// The attributes of an input are only its initial state.
function setProperty(node, name, value) {
    if (node.nodeName === 'INPUT' && name === 'value') {
        node.value = value ?? '';
    } else if (name === 'checked' || name === 'selected') {
        node[name] = value !== null;
    }
}

// Writes what the user has chosen to the attributes, so that the next page is compared with it.
export function takeOver(input) {
    if (input.nodeName === 'SELECT') {
        for (const option of input.options) {
            option.toggleAttribute('selected', option.selected);
        }
    } else if (input.type === 'radio') {
        for (const radio of input.form.querySelectorAll('input[type="radio"]')) {
            if (radio.name === input.name) {
                radio.toggleAttribute('checked', radio.checked);
            }
        }
    } else {
        input.setAttribute('value', input.value);
    }
}
