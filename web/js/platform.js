// What the app needs from the device.

function isInstalledIosApp() {
    const ios = /iPad|iPhone|iPod/.test(navigator.userAgent)
        || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    return ios && (navigator.standalone === true || matchMedia('(display-mode: standalone)').matches);
}

// Returns false if the user has closed the share sheet without choosing anything. A download cannot report that.
export async function saveFile(name, type, content) {
    const blob = new Blob([content], { type });

    // A download does not work well in an installed iOS app, the share sheet does.
    if (isInstalledIosApp() && navigator.canShare) {
        const files = [new File([blob], name, { type })];
        if (navigator.canShare({ files })) {
            try {
                await navigator.share({ files });
                return true;
            } catch (error) {
                if (error.name === 'AbortError') {
                    return false;
                }
            }
        }
    }

    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();

    // The download may start after the click has returned.
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return true;
}

// Registers the service worker and calls "found" if a new version is waiting. Installed iOS apps are rarely closed
// completely, so without this a new version would not become active for a long time. Returns a function which
// activates it.
export function watchUpdates(found) {
    let waiting = null;
    let requested = false;

    const report = worker => {
        waiting = worker;
        found();
    };

    if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register('service-worker.js', { updateViaCache: 'none' }).then(registration => {
            const track = worker => worker?.addEventListener('statechange', () => {
                if (worker.state === 'installed' && navigator.serviceWorker.controller) {
                    report(worker);
                }
            });

            if (registration.waiting && navigator.serviceWorker.controller) {
                report(registration.waiting);
            }

            track(registration.installing);
            registration.addEventListener('updatefound', () => track(registration.installing));
            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState === 'visible') {
                    registration.update().catch(() => { });
                }
            });
        }).catch(error => console.warn('Service worker registration failed', error));

        navigator.serviceWorker.addEventListener('controllerchange', () => {
            if (requested) {
                requested = false;
                location.reload();
            }
        });
    }

    return () => {
        // Another tab may have activated the new version already.
        if (waiting?.state !== 'installed') {
            location.reload();
            return;
        }
        requested = true;
        waiting.postMessage('skipWaiting');
    };
}
