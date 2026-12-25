/**
 * Admin Trades tab: the trades every team has accepted, to approve or reject, and voiding an
 * approved trade. The API checks the admin role; this only draws what it returns.
 * The offer card comes from js/trade.js (TradeCards).
 */
(function () {
    const esc = (v) => LeagueAPI.esc(v);

    function message(text, isError) {
        const host = document.getElementById('adminTradesStatus');
        if (host) host.innerHTML = text ? `<div class="league-msg ${isError ? 'error' : 'ok'}" role="status">${esc(text)}</div>` : '';
    }

    function actions(id) {
        return `
            <div class="trade-actions">
                <button type="button" class="league-btn" data-approve="${esc(id)}">Approve</button>
                <button type="button" class="league-btn danger" data-reject-open="${esc(id)}">Reject</button>
            </div>
            <form class="trade-reject" data-reject="${esc(id)}" hidden>
                <input class="league-input" name="reason" maxlength="300" placeholder="Why? (required)" aria-label="Reason for rejecting" required>
                <button class="league-btn danger" type="submit">Reject trade</button>
            </form>`;
    }

    async function loadQueue() {
        const host = document.getElementById('adminTradeQueue');
        if (!host) return;
        try {
            const data = await LeagueAPI.get('/trades/admin/queue');
            host.innerHTML = data.queue.length
                ? data.queue.map((row) => TradeCards.cardHTML(row, null, actions(row.trade.trade_id))).join('')
                : '<p class="league-empty">No trades are waiting.</p>';
        } catch (err) {
            host.innerHTML = `<p class="league-empty">${esc(err.status === 503 ? 'The league database is not switched on yet.' : err.message)}</p>`;
        }
    }

    async function act(fn, done) {
        try {
            await fn();
            message(done, false);
        } catch (err) {
            message(err.message, true);
        }
        await loadQueue();
    }

    document.addEventListener('DOMContentLoaded', () => {
        const tab = document.querySelector('.admin-tab[data-tab="trades"]');
        if (!tab) return;
        tab.addEventListener('click', loadQueue);
        if (location.hash === '#trades') {
            // The Discord admin card links here. The page shows its tabs only after the admin check, so wait for it.
            let tries = 0;
            const timer = setInterval(() => {
                tries += 1;
                const shown = document.getElementById('adminContent')?.style.display === 'block';
                if (!shown && tries < 50) return;
                clearInterval(timer);
                if (!shown) return;
                document.querySelectorAll('.admin-tab, .admin-tab-content').forEach((el) => el.classList.remove('active'));
                tab.classList.add('active');
                document.getElementById('trades-tab').classList.add('active');
                loadQueue();
            }, 200);
        }

        const queue = document.getElementById('adminTradeQueue');
        queue.addEventListener('click', (event) => {
            const el = event.target.closest('button');
            if (!el) return;
            if (el.dataset.approve) {
                act(() => LeagueAPI.post(`/trades/admin/${encodeURIComponent(el.dataset.approve)}/approve`), `Trade ${el.dataset.approve} approved and applied.`);
            } else if (el.dataset.rejectOpen) {
                const form = [...queue.querySelectorAll('form.trade-reject')].find((f) => f.dataset.reject === el.dataset.rejectOpen);
                form.hidden = !form.hidden;
                if (!form.hidden) form.elements.reason.focus();
            }
        });
        queue.addEventListener('submit', (event) => {
            const form = event.target;
            if (!form.dataset.reject) return;
            event.preventDefault();
            act(() => LeagueAPI.post(`/trades/admin/${encodeURIComponent(form.dataset.reject)}/reject`, { reason: form.elements.reason.value }),
                `Trade ${form.dataset.reject} rejected.`);
        });
        document.getElementById('adminTradeVoid').addEventListener('submit', (event) => {
            event.preventDefault();
            const form = event.target;
            const id = form.elements.trade_id.value.trim().toUpperCase();
            act(async () => {
                await LeagueAPI.post(`/trades/admin/${encodeURIComponent(id)}/void`, { reason: form.elements.reason.value });
                form.reset();
            }, `Trade ${id} voided.`);
        });
    });
})();
