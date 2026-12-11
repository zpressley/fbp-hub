/**
 * Client for the 2027 league routes (/api/league/*).
 *
 * The browser talks to the Cloudflare Worker, which checks the Discord login and tells the
 * bot's API which team is asking. Nothing here decides what a manager or an admin may do:
 * the API does, and its refusals come back as the Error's message, ready to show.
 *
 * Until the league database is switched on the API answers 503; callers treat any failed
 * read as "nothing to show".
 */
const LeagueAPI = {
    base() {
        // Local development: localStorage.setItem('fbp_api_base', 'http://localhost:8787')
        if (typeof IS_DEV_MODE !== 'undefined' && IS_DEV_MODE) {
            const local = localStorage.getItem('fbp_api_base');
            if (local) return local;
        }
        return AUTH_CONFIG.workerUrl;
    },

    async call(method, path, body) {
        const headers = { 'Content-Type': 'application/json' };
        if (typeof authManager !== 'undefined' && authManager.isAuthenticated()) {
            headers.Authorization = `Bearer ${authManager.getSession().token}`;
        }
        const res = await fetch(`${this.base()}/api/league${path}`, {
            method,
            headers,
            body: body ? JSON.stringify(body) : undefined,
        });
        let payload = {};
        try {
            payload = await res.json();
        } catch (err) {
            payload = {};
        }
        if (!res.ok) {
            let detail = payload.detail || payload.error || `Request failed (${res.status})`;
            if (Array.isArray(detail)) detail = detail.map((d) => d.msg).join('; ');
            const error = new Error(detail);
            error.status = res.status;
            throw error;
        }
        return payload;
    },

    get(path) { return this.call('GET', path); },
    post(path, body) { return this.call('POST', path, body); },
    put(path, body) { return this.call('PUT', path, body); },
    del(path) { return this.call('DELETE', path); },

    esc(value) {
        return String(value ?? '').replace(/[&<>"']/g, (c) => (
            { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
        ));
    },

    /** League deadlines are Eastern time, whatever the browser's time zone is. */
    formatET(iso, withTime = true) {
        const options = { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' };
        if (withTime) Object.assign(options, { hour: 'numeric', minute: '2-digit' });
        return new Date(iso).toLocaleString('en-US', options) + (withTime ? ' ET' : '');
    },
};

window.LeagueAPI = LeagueAPI;
