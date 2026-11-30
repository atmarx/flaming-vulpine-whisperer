// Flaming Vulpine Whisperer — endpoint rules, shared by background and options.
//
// Mozilla Add-on Policies §4: "Add-ons must use encryption when transporting
// data remotely." So: https everywhere; plain http only when the server is
// this machine, where nothing crosses a network.

const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

function isLoopback(hostname) {
    return LOOPBACK_HOSTS.includes(hostname) || hostname.endsWith('.localhost');
}

// Returns { ok: true, base } or { ok: false, error }
function checkEndpoint(raw) {
    const value = (raw || '').trim();
    if (!value) return { ok: false, error: '' };
    let url;
    try {
        url = new URL(value);
    } catch (_) {
        return { ok: false, error: 'Not a valid URL' };
    }
    if (url.protocol === 'https:' || (url.protocol === 'http:' && isLoopback(url.hostname))) {
        return { ok: true, base: value.replace(/\/+$/, '') };
    }
    if (url.protocol === 'http:') {
        return { ok: false, error: 'Use https — plain http is only allowed for localhost' };
    }
    return { ok: false, error: 'Endpoint must start with https://' };
}
