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
            // the trade routes answer { message, issues: [{ code, message, team }] }
            const issues = (detail && typeof detail === 'object') ? detail.issues : null;
            if (detail && typeof detail === 'object') detail = detail.message || `Request failed (${res.status})`;
            const error = new Error(detail);
            error.status = res.status;
            error.issues = issues || [];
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

    /** The Eastern calendar parts of an instant: year, month (Mar), day, weekday, hour, minute. */
    etParts(iso) {
        const d = new Date(iso);
        if (Number.isNaN(d.getTime())) return null;
        const parts = {};
        new Intl.DateTimeFormat('en-US', {
            timeZone: 'America/New_York', year: 'numeric', month: 'short', day: 'numeric',
            weekday: 'short', hour: 'numeric', minute: '2-digit', hourCycle: 'h23',
        }).formatToParts(d).forEach((p) => { parts[p.type] = p.value; });
        return {
            year: Number(parts.year), month: parts.month, day: Number(parts.day), weekday: parts.weekday,
            hour: Number(parts.hour) % 24, minute: Number(parts.minute),
        };
    },

    /**
     * A calendar window as schedule text, in Eastern time:
     *   { date: 'Mar 20 – 27' | 'Feb 28 – Mar 1' | 'Apr 1', dow: 'Sat – Sat', time: 'Opens 3:00 PM ET' | '' }
     * The year is left off when it is `season`; a time shows only when it is not midnight.
     * `single` (or a window that opens and closes on the same day) gives one date.
     */
    formatETRange(opensIso, closesIso, { season, single } = {}) {
        const a = this.etParts(opensIso);
        if (!a) return null;
        const b = closesIso ? this.etParts(closesIso) : null;
        const sameDay = (x, y) => x && y && x.year === y.year && x.month === y.month && x.day === y.day;
        const one = single || !b || sameDay(a, b);
        const yr = (p) => (season && p.year === Number(season) ? '' : `, ${p.year}`);
        const clock = (p) => {
            const h12 = p.hour % 12 || 12;
            return `${h12}:${String(p.minute).padStart(2, '0')} ${p.hour < 12 ? 'AM' : 'PM'}`;
        };
        const isMidnight = (p) => p.hour === 0 && p.minute === 0;

        let date;
        let dow;
        if (one) {
            date = `${a.month} ${a.day}${yr(a)}`;
            dow = a.weekday;
        } else {
            const sameYear = a.year === b.year;
            const start = `${a.month} ${a.day}${sameYear ? '' : yr(a)}`;
            const end = (sameYear && a.month === b.month) ? `${b.day}` : `${b.month} ${b.day}`;
            date = `${start} – ${end}${yr(b)}`;
            dow = `${a.weekday} – ${b.weekday}`;
        }

        let time = '';
        const openT = isMidnight(a) ? '' : clock(a);
        const closeT = (one || !b || isMidnight(b)) ? '' : clock(b);
        if (openT && closeT) time = `Opens ${openT}, closes ${closeT} ET`;
        else if (openT) time = one ? `${openT} ET` : `Opens ${openT} ET`;
        else if (closeT) time = `Closes ${closeT} ET`;
        return { date, dow, time };
    },
};

window.LeagueAPI = LeagueAPI;
