
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, Cache-Control, X-API-Key',
};

// Discord ID -> Team Abbreviation
// Keep in sync with fbp-hub/js/auth.js MANAGER_MAPPING
const MANAGER_MAPPING = {
  '347571660230230017': 'HAM',
  '689911142432112657': 'RV',
  '689952988957245578': 'B2J',
  '689887002887454815': 'CFL',
  '1085200118149562419': 'DMN',
  '890059214586773574': 'LFB',
  '814294382529347594': 'JEP',
  '161932197308137473': 'TBB',
  '161967242118955008': 'WIZ',
  '541092942455242754': 'DRO',
  '875750135005597728': 'SAD',
  '664280448788201522': 'WAR',
};

const TRADE_AUTH_CACHE = new Map();
const TRADE_AUTH_CACHE_TTL_MS = 5 * 60 * 1000;

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: corsHeaders });
    }

    const url = new URL(request.url);
    const path = url.pathname;

    try {
      // The admin tools and every write to the UPID database are for league admins with a real Discord
      // login; the 2026 draft's write routes need a login. Before this check anyone who knew a path could call them.
      const adminOnly = path.startsWith('/api/admin/') || (path.startsWith('/api/upid') && request.method !== 'GET');
      const loginOnly = path.startsWith('/api/draft/') && request.method !== 'GET';
      if (adminOnly || loginOnly) {
        const refused = await refuseUnlessTeam(request, adminOnly);
        if (refused) return refused;
      }

      // --- Draft APIs ---
      if (path === '/api/draft/active' && request.method === 'GET') {
        const pathAndQuery = `/api/draft/active${url.search}`;
        return await proxyToBot(pathAndQuery, env);
      }

      if (path === '/api/draft/config' && request.method === 'GET') {
        return await proxyToBot('/api/draft/config', env);
      }

      // --- Draft Pool ---
      if (path === '/api/draft/prospect/pool' && request.method === 'GET') {
        const pathAndQuery = `/api/draft/prospect/pool${url.search}`;
        return await proxyToBot(pathAndQuery, env);
      }

      // --- Draft Boards ---
      if (path.match(/^\/api\/draft\/boards\/[A-Z]{2,4}$/i)) {
        if (request.method === 'GET') {
          return await proxyToBot(path, env);
        }
        if (request.method === 'POST') {
          return await proxyToBot(path, env, request);
        }
      }

      // --- Web-initiated Draft Pick Request ---
      if (path === '/api/draft/prospect/pick-request' && request.method === 'POST') {
        return await proxyToBot('/api/draft/prospect/pick-request', env, request);
      }

      // --- Prospect Draft Validate ---
      if (path === '/api/draft/prospect/validate' && request.method === 'POST') {
        return await proxyToBot('/api/draft/prospect/validate', env, request);
      }

      // --- Prospect Draft Validate Pick & Confirm ---
      if (path === '/api/draft/prospect/validate-pick' && request.method === 'POST') {
        return await proxyToBot('/api/draft/prospect/validate-pick', env, request);
      }

      if (path === '/api/draft/prospect/pick-confirm' && request.method === 'POST') {
        return await proxyToBot('/api/draft/prospect/pick-confirm', env, request);
      }

      // --- Prospect Draft State ---
      if (path === '/api/draft/prospect/state' && request.method === 'GET') {
        return await proxyToBot('/api/draft/prospect/state', env);
      }

      // --- Buy-In APIs (NEW) ---
      if (path === '/api/buyin/purchase' && request.method === 'POST') {
        return await proxyToBot('/api/buyin/purchase', env, request);
      }

      if (path === '/api/buyin/refund' && request.method === 'POST') {
        return await proxyToBot('/api/buyin/refund', env, request);
      }

      // --- PAD submission ---
      if (path === '/api/pad/submit' && request.method === 'POST') {
        return await proxyToBot('/api/pad/submit', env, request);
      }

      // --- KAP submission ---
      if (path === '/api/kap/submit' && request.method === 'POST') {
        return await proxyToBot('/api/kap/submit', env, request);
      }

      // --- Auction APIs ---
      // A bid or a Match/Forfeit is made as a team, so it needs a real Discord login; the bot
      // takes the team from X-FBP-Team, never from the request body (Spec 02, "API").
      if ((path === '/api/auction/bid' || path === '/api/auction/match') && request.method === 'POST') {
        return await proxyToBotAsVerifiedTeam(path, env, request);
      }

      // The board is public (every bid is shown). With a login the bot adds that team's own
      // WizBucks balance, committed and available; without one, or with a login Discord no
      // longer vouches for, the same board comes back with no money on it.
      if (path === '/api/auction/current' && request.method === 'GET') {
        return await proxyToBotWithOptionalTeam('/api/auction/current', env, request);
      }

      // Prospect search for an opening bid (database auction only; the bot answers 404 otherwise).
      if (path === '/api/auction/prospects' && request.method === 'GET') {
        return await proxyToBot(`/api/auction/prospects${url.search}`, env);
      }

      // --- Manager Notes ---
      if (path === '/api/notes' && (request.method === 'GET' || request.method === 'POST')) {
        return await proxyToBotAsManager(`/api/notes${url.search}`, env, request);
      }

      // --- Manager Roster ---
      if (path === '/api/roster' && (request.method === 'GET' || request.method === 'POST')) {
        return await proxyToBotAsManager(`/api/roster${url.search}`, env, request);
      }

      // --- Manager Self-Service APIs ---
      if (path === '/api/manager/contract-purchase' && request.method === 'POST') {
        return await proxyToBot('/api/manager/contract-purchase', env, request);
      }

      if (path === '/api/manager/player-update' && request.method === 'POST') {
        return await proxyToBotAsManager('/api/manager/player-update', env, request);
      }

      if (path === '/api/manager/add-player-request' && request.method === 'POST') {
        return await proxyToBotAsManager('/api/manager/add-player-request', env, request);
      }

      // --- Settings APIs ---
      // Every page is painted with these, so the reads are public. The logo is an image,
      // passed through as bytes with the bot's cache header.
      if (request.method === 'GET' && (path === '/api/settings/teams' || /^\/api\/settings\/team-logo\/[A-Za-z0-9]{2,4}$/.test(path))) {
        return await proxyPublicGet(`${path}${url.search}`, env);
      }

      // Saving a team's colours, theme or logo needs a real Discord login (no dev tokens).
      if (path.startsWith('/api/settings/') && request.method === 'POST') {
        return await proxyToBotAsVerifiedTeam(`${path}${url.search}`, env, request);
      }

      // Other settings reads keep the older manager check.
      if (path.startsWith('/api/settings/') && request.method === 'GET') {
        const pathAndQuery = `${path}${url.search}`;
        return await proxyToBotAsManager(pathAndQuery, env, request);
      }

      // --- Trade APIs ---
      // These endpoints require Authorization so we can map the caller to a team
      // and inject X-Manager-Team for the bot.
      if (path.startsWith('/api/trade/') && (request.method === 'GET' || request.method === 'POST')) {
        const pathAndQuery = `${path}${url.search}`;
        return await proxyToBotAsManager(pathAndQuery, env, request);
      }

      // --- 2027 league: calendar, rules, roster legality, season rollover ---
      // Reads anyone may make (the home-page banner, the public calendar, the rules list).
      if (
        request.method === 'GET' &&
        ['/api/league/calendar', '/api/league/rules', '/api/league/rules/changes/recent'].includes(path)
      ) {
        return await proxyToBot(`${path}${url.search}`, env);
      }

      // Rosters and WizBucks balances as the database has them. Public, like the roster pages themselves.
      if (path === '/api/league/public/rosters' && request.method === 'GET') {
        return await proxyToBot('/api/league/public/rosters', env);
      }

      // Everything else is done as a team, so it needs a real Discord login. The bot decides
      // whether that team is an admin; dev tokens are not accepted here.
      if (path.startsWith('/api/league/')) {
        return await proxyToBotAsVerifiedTeam(`${path}${url.search}`, env, request);
      }

      // --- Admin APIs ---
      if (path === '/api/admin/wizbucks-balances' && request.method === 'GET') {
        return await proxyToBot('/api/admin/wizbucks-balances', env);
      }

      if (path === '/api/admin/player-log' && request.method === 'GET') {
        const pathAndQuery = `/api/admin/player-log${url.search}`;
        return await proxyToBot(pathAndQuery, env);
      }

      if (path === '/api/admin/update-player' && request.method === 'POST') {
        return await proxyToBot('/api/admin/update-player', env, request);
      }

      if (path === '/api/admin/wizbucks-adjustment' && request.method === 'POST') {
        return await proxyToBot('/api/admin/wizbucks-adjustment', env, request);
      }

      if (path === '/api/admin/delete-player' && request.method === 'POST') {
        return await proxyToBot('/api/admin/delete-player', env, request);
      }

      if (path === '/api/admin/merge-players' && request.method === 'POST') {
        return await proxyToBot('/api/admin/merge-players', env, request);
      }

      if (path === '/api/admin/pad-test-discord' && request.method === 'POST') {
        return await proxyToBot('/api/admin/pad-test-discord', env, request);
      }

      if (path.startsWith('/api/admin/pad-retro-discord/') && request.method === 'POST') {
        return await proxyToBot(path, env, request);
      }

      // Auction admin tools. The admin login was checked above; the bot also needs to know which
      // admin is acting (X-FBP-Team) and checks the role itself.
      if (
        (path === '/api/admin/auction/bids' && request.method === 'GET') ||
        ([
          '/api/admin/auction/bids/add',
          '/api/admin/auction/bids/remove',
          '/api/admin/auction/bids/update-amount',
          '/api/admin/auction/resolve-now',
        ].includes(path) && request.method === 'POST')
      ) {
        return await proxyToBotAsVerifiedTeam(path, env, request);
      }

      // --- Bulk Admin Operations ---
      if (path === '/api/admin/bulk-graduate' && request.method === 'POST') {
        return await proxyToBot('/api/admin/bulk-graduate', env, request);
      }

      if (path === '/api/admin/bulk-update-contracts' && request.method === 'POST') {
        return await proxyToBot('/api/admin/bulk-update-contracts', env, request);
      }

      if (path === '/api/admin/bulk-release' && request.method === 'POST') {
        return await proxyToBot('/api/admin/bulk-release', env, request);
      }

      // --- Add Player + Enrich ---
      if (path === '/api/admin/add-player' && request.method === 'POST') {
        return await proxyToBot('/api/admin/add-player', env, request);
      }

      if (path === '/api/admin/enrich-player' && request.method === 'POST') {
        return await proxyToBot('/api/admin/enrich-player', env, request);
      }

      // --- UPID Database APIs ---
      if (path === '/api/upid/search' && request.method === 'GET') {
        const pathAndQuery = `/api/upid/search${url.search}`;
        return await proxyToBot(pathAndQuery, env);
      }

      if (path === '/api/upid' && request.method === 'POST') {
        return await proxyToBot('/api/upid', env, request);
      }

      if (path === '/api/upid/merge' && request.method === 'POST') {
        return await proxyToBot('/api/upid/merge', env, request);
      }

      if (path.match(/^\/api\/upid\/\d+/) && (request.method === 'PUT' || request.method === 'DELETE')) {
        return await proxyToBot(path, env, request);
      }

      // --- Team Planner ---
      if (path.match(/^\/api\/team-planner\/[A-Z]{2,4}$/i) && request.method === 'GET') {
        return await proxyToBot(path, env);
      }

      if (path === '/api/team-planner/save' && request.method === 'POST') {
        return await proxyToBot('/api/team-planner/save', env, request);
      }

      // --- Client-side error logging (fbp-hub JS errors -> bot stdout / Railway logs) ---
      if (path === '/api/log/client-error' && request.method === 'POST') {
        return await proxyToBot('/api/log/client-error', env, request);
      }

      // --- Auth endpoints ---
      if (path === '/token' && request.method === 'POST') {
        return await handleTokenExchange(request, env);
      }

      if (path === '/user' && request.method === 'GET') {
        return await handleUserInfo(request);
      }

      if (path === '/' || path === '/health') {
        return new Response(
          JSON.stringify({
            status: 'ok',
            service: 'FBP Hub Auth',
          }),
          {
            headers: {
              'Content-Type': 'application/json',
              ...corsHeaders,
            },
          },
        );
      }

      return new Response(JSON.stringify({ error: 'Not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json', ...corsHeaders },
      });
    } catch (error) {
      console.error('Error:', error);
      return new Response(JSON.stringify({ error: error.message }), {
        status: 500,
        headers: { 'Content-Type': 'application/json', ...corsHeaders },
      });
    }
  },

  // Cron Handler - Keep Render App Alive
  // Set cron trigger in Cloudflare Dashboard: */5 * * * * (every 5 minutes)
  async scheduled(event, env, ctx) {
    try {
      const botUrl = env.BOT_API_URL;
      if (!botUrl) {
        console.log('⚠️ BOT_API_URL not configured, skipping health check');
        return;
      }

      const response = await fetch(`${botUrl}/health`, {
        method: 'GET',
        headers: {
          'User-Agent': 'Cloudflare-Cron-KeepAlive',
        },
      });

      if (response.ok) {
        console.log(`✅ Health check successful (${response.status})`);
      } else {
        console.log(`⚠️ Health check returned ${response.status}`);
      }
    } catch (error) {
      console.error('❌ Health check failed:', error.message);
    }
  },
};

// --- Proxy to bot API with X-API-Key (handles both GET and POST) ---

async function proxyToBot(pathAndQuery, env, originalRequest = null) {
  const botBase = env.BOT_API_URL;
  const apiKey = env.BOT_API_KEY;

  if (!botBase || !apiKey) {
    return jsonResponse({ error: 'BOT_API_URL or BOT_API_KEY not configured' }, 500);
  }

  const targetUrl = new URL(pathAndQuery, botBase);

  let method = 'GET';
  let body = null;

  if (originalRequest) {
    method = originalRequest.method;
    if (method === 'POST' || method === 'PUT' || method === 'PATCH') {
      body = await originalRequest.text();
    }
  }

  const resp = await fetch(targetUrl.toString(), {
    method: method,
    headers: {
      'X-API-Key': apiKey,
      'Content-Type': 'application/json',
    },
    body: body,
  });

  const responseBody = await resp.text();

  return new Response(responseBody, {
    status: resp.status,
    headers: {
      'Content-Type': resp.headers.get('Content-Type') || 'application/json',
      ...corsHeaders,
    },
  });
}

// A public read passed through untouched: the body as bytes (it may be an image) and the
// bot's own Content-Type and Cache-Control.
async function proxyPublicGet(pathAndQuery, env) {
  const botBase = env.BOT_API_URL;
  const apiKey = env.BOT_API_KEY;

  if (!botBase || !apiKey) {
    return jsonResponse({ error: 'BOT_API_URL or BOT_API_KEY not configured' }, 500);
  }

  const resp = await fetch(new URL(pathAndQuery, botBase).toString(), {
    headers: { 'X-API-Key': apiKey },
  });

  const headers = {
    'Content-Type': resp.headers.get('Content-Type') || 'application/json',
    ...corsHeaders,
  };
  const cache = resp.headers.get('Cache-Control');
  if (cache) headers['Cache-Control'] = cache;

  return new Response(resp.body, { status: resp.status, headers });
}

async function proxyToBotAsManager(pathAndQuery, env, originalRequest) {
  const botBase = env.BOT_API_URL;
  const apiKey = env.BOT_API_KEY;

  if (!botBase || !apiKey) {
    return jsonResponse({ error: 'BOT_API_URL or BOT_API_KEY not configured' }, 500);
  }

  const authHeader = originalRequest.headers.get('Authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return jsonResponse({ error: 'Missing Authorization' }, 401);
  }

  const token = authHeader.substring(7);
  const teamAbbr = await getManagerTeamForToken(token);
  if (!teamAbbr) {
    return jsonResponse({ error: 'Not an FBP manager' }, 403);
  }

  const targetUrl = new URL(pathAndQuery, botBase);

  let method = originalRequest.method;
  let body = null;

  if (method === 'POST' || method === 'PUT' || method === 'PATCH') {
    body = await originalRequest.text();
  }

  const resp = await fetch(targetUrl.toString(), {
    method,
    headers: {
      'X-API-Key': apiKey,
      'X-Manager-Team': teamAbbr,
      'Content-Type': 'application/json',
    },
    body,
  });

  const responseBody = await resp.text();

  return new Response(responseBody, {
    status: resp.status,
    headers: {
      'Content-Type': resp.headers.get('Content-Type') || 'application/json',
      ...corsHeaders,
    },
  });
}

// 2027 league routes: the caller's team comes only from a Discord token that Discord
// itself vouches for, and is sent to the bot as X-FBP-Team (Spec 02, "API").
async function proxyToBotAsVerifiedTeam(pathAndQuery, env, originalRequest) {
  const botBase = env.BOT_API_URL;
  const apiKey = env.BOT_API_KEY;

  if (!botBase || !apiKey) {
    return jsonResponse({ error: 'BOT_API_URL or BOT_API_KEY not configured' }, 500);
  }

  const authHeader = originalRequest.headers.get('Authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return jsonResponse({ error: 'Log in to do that' }, 401);
  }

  const teamAbbr = await getVerifiedTeamForToken(authHeader.substring(7));
  if (!teamAbbr) {
    return jsonResponse({ error: 'Not an FBP manager' }, 403);
  }

  const method = originalRequest.method;
  const body = method === 'POST' || method === 'PUT' ? await originalRequest.text() : null;

  const resp = await fetch(new URL(pathAndQuery, botBase).toString(), {
    method,
    headers: {
      'X-API-Key': apiKey,
      'X-FBP-Team': teamAbbr,
      'X-Manager-Team': teamAbbr, // the settings routes still read the older header
      'Content-Type': 'application/json',
    },
    body,
  });

  return new Response(await resp.text(), {
    status: resp.status,
    headers: {
      'Content-Type': resp.headers.get('Content-Type') || 'application/json',
      ...corsHeaders,
    },
  });
}

// A public read that says more to a logged-in manager: X-FBP-Team is sent only when the request
// carries a Discord login for an FBP manager. No login, or a stale one, is still served.
async function proxyToBotWithOptionalTeam(pathAndQuery, env, originalRequest) {
  const botBase = env.BOT_API_URL;
  const apiKey = env.BOT_API_KEY;

  if (!botBase || !apiKey) {
    return jsonResponse({ error: 'BOT_API_URL or BOT_API_KEY not configured' }, 500);
  }

  const headers = { 'X-API-Key': apiKey };
  const authHeader = originalRequest.headers.get('Authorization') || '';
  if (authHeader.startsWith('Bearer ')) {
    const teamAbbr = await getVerifiedTeamForToken(authHeader.substring(7));
    if (teamAbbr) headers['X-FBP-Team'] = teamAbbr;
  }

  const resp = await fetch(new URL(pathAndQuery, botBase).toString(), { headers });

  return new Response(await resp.text(), {
    status: resp.status,
    headers: {
      'Content-Type': resp.headers.get('Content-Type') || 'application/json',
      ...corsHeaders,
    },
  });
}

// The league's admin teams (role 'admin' in the bot's config/managers.json and in the teams table).
const ADMIN_TEAMS = new Set(['WIZ', 'SAD', 'WAR', 'TBB']);

// null when the request carries a Discord login for an FBP manager (an admin, when adminOnly); otherwise
// the response to send back. The admin pages send the token as a Bearer token; the older UPID tab sends
// it in X-API-Key.
async function refuseUnlessTeam(request, adminOnly) {
  const auth = request.headers.get('Authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.substring(7) : (request.headers.get('X-API-Key') || '');
  if (!token) {
    return jsonResponse({ error: 'Log in to do that' }, 401);
  }
  const team = await getVerifiedTeamForToken(token);
  if (!team) {
    return jsonResponse({ error: 'Not an FBP manager' }, 403);
  }
  if (adminOnly && !ADMIN_TEAMS.has(team)) {
    return jsonResponse({ error: 'Admins only' }, 403);
  }
  return null;
}

async function getManagerTeamForToken(token) {
  // The dev_token_<TEAM> bypass was removed (Spec 05, Security): every team
  // identity comes from a verified Discord login.
  return await getVerifiedTeamForToken(token);
}

async function getVerifiedTeamForToken(token) {
  const cached = TRADE_AUTH_CACHE.get(token);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.team;
  }

  const userResp = await fetch('https://discord.com/api/users/@me', {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!userResp.ok) {
    return null;
  }

  const userData = await userResp.json();
  const discordId = userData?.id;
  if (!discordId) {
    return null;
  }

  const team = MANAGER_MAPPING[discordId] || null;
  if (!team) {
    return null;
  }

  TRADE_AUTH_CACHE.set(token, {
    team,
    expiresAt: Date.now() + TRADE_AUTH_CACHE_TTL_MS,
  });

  return team;
}

// --- Auth handlers ---

async function handleTokenExchange(request, env) {
  try {
    const body = await request.json();
    const { code, redirect_uri } = body;

    if (!code) {
      return jsonResponse({ error: 'Missing code' }, 400);
    }

    const clientId = env.DISCORD_CLIENT_ID_ENV;
    const clientSecret = env.DISCORD_CLIENT_SECRET_ENV;
    const redirectUri = redirect_uri || env.REDIRECT_URI_ENV || env.REDIRECT_URL_ENV;

    if (!clientId || !clientSecret || !redirectUri) {
      return jsonResponse({ error: 'Missing environment variables' }, 500);
    }

    const tokenResponse = await fetch('https://discord.com/api/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: 'authorization_code',
        code: code,
        redirect_uri: redirectUri,
      }),
    });

    if (!tokenResponse.ok) {
      const errorText = await tokenResponse.text();
      console.error('Discord error:', errorText);
      return jsonResponse({ error: 'Discord exchange failed' }, 400);
    }

    const tokenData = await tokenResponse.json();

    return jsonResponse({
      access_token: tokenData.access_token,
      refresh_token: tokenData.refresh_token,
      expires_in: tokenData.expires_in,
      token_type: tokenData.token_type,
    });
  } catch (error) {
    return jsonResponse({ error: error.message }, 500);
  }
}

async function handleUserInfo(request) {
  try {
    const authHeader = request.headers.get('Authorization');

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return jsonResponse({ error: 'Missing auth' }, 401);
    }

    const token = authHeader.substring(7);

    const userResponse = await fetch('https://discord.com/api/users/@me', {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (!userResponse.ok) {
      return jsonResponse({ error: 'Failed to get user' }, 401);
    }

    const userData = await userResponse.json();

    return jsonResponse({
      id: userData.id,
      username: userData.username,
      discriminator: userData.discriminator,
      avatar: userData.avatar,
    });
  } catch (error) {
    return jsonResponse({ error: error.message }, 500);
  }
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status: status,
    headers: {
      'Content-Type': 'application/json',
      ...corsHeaders,
    },
  });
}
