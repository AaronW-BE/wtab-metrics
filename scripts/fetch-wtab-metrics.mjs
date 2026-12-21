import fs from 'node:fs/promises';
import path from 'node:path';

const REQUIRED = [
  'CWS_PUBLISHER_ID',
  'CWS_CLIENT_ID',
  'CWS_CLIENT_SECRET',
  'CWS_REFRESH_TOKEN',
];
for (const key of REQUIRED) {
  if (!process.env[key]) {
    throw new Error(`Missing required env var: ${key}`);
  }
}

const publisherId = process.env.CWS_PUBLISHER_ID;
const itemId = process.env.CWS_ITEM_ID || 'iiaeekafioihefkcpadipdlkbogcacll';
const daysBack = Number(process.env.CWS_DAYS_BACK || 30);

const METRICS = [
  'users',
  'users-7d',
  'installs',
  'installs-7d',
  'uninstalls',
  'impressions',
  'page-views',
];

async function getAccessToken() {
  const body = new URLSearchParams({
    client_id: process.env.CWS_CLIENT_ID,
    client_secret: process.env.CWS_CLIENT_SECRET,
    refresh_token: process.env.CWS_REFRESH_TOKEN,
    grant_type: 'refresh_token',
  });
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const json = await res.json();
  if (!res.ok || !json.access_token) {
    throw new Error(`OAuth token refresh failed (${res.status}): ${JSON.stringify(json)}`);
  }
  return json.access_token;
}

function toParts(date) {
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  };
}

async function queryMetrics(token) {
  const end = new Date();
  const start = new Date(end.getTime() - daysBack * 86400000);
  const s = toParts(start);
  const e = toParts(end);

  const base = `https://chromewebstore.googleapis.com/v2/publishers/${encodeURIComponent(publisherId)}/items/${encodeURIComponent(itemId)}:queryMetrics`;
  const rows = [];
  let pageToken = '';

  do {
    const params = new URLSearchParams();
    for (const m of METRICS) params.append('metrics', m);
    params.set('timeSpec.firstDate.year', String(s.year));
    params.set('timeSpec.firstDate.month', String(s.month));
    params.set('timeSpec.firstDate.day', String(s.day));
    params.set('timeSpec.lastDate.year', String(e.year));
    params.set('timeSpec.lastDate.month', String(e.month));
    params.set('timeSpec.lastDate.day', String(e.day));
    params.set('pageSize', '1000');
    if (pageToken) params.set('pageToken', pageToken);

    const res = await fetch(`${base}?${params.toString()}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const json = await res.json();
    if (!res.ok) {
      throw new Error(`queryMetrics failed (${res.status}): ${JSON.stringify(json)}`);
    }
    if (Array.isArray(json.metricRows)) rows.push(...json.metricRows);
    pageToken = json.nextPageToken || '';
  } while (pageToken);

  return rows;
}

async function getRatingSummary(token) {
  const url = `https://chromewebstore.googleapis.com/v2/publishers/${encodeURIComponent(publisherId)}/items/${encodeURIComponent(itemId)}/ratingSummary`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const json = await res.json();
  if (!res.ok) {
    throw new Error(`getRatingSummary failed (${res.status}): ${JSON.stringify(json)}`);
  }
  return json;
}

async function main() {
  const token = await getAccessToken();
  const [metricRows, ratingSummary] = await Promise.all([
    queryMetrics(token),
    getRatingSummary(token),
  ]);

  const jsonPath = path.resolve('data/metrics.json');
  const csvPath = path.resolve('data/metrics.csv');

  let existing = {
    updatedAt: '',
    baselineUsers: 495,
    version: '0.6.33',
    rating: { score: 5.0, count: 5 },
    rows: [],
  };
  try {
    existing = JSON.parse(await fs.readFile(jsonPath, 'utf8'));
  } catch (_) {}

  const byDate = new Map(existing.rows.map((r) => [r.date, r]));
  const ratingScore = Number(ratingSummary.rating ?? existing.rating?.score ?? 5.0);
  const ratingCount = Number(ratingSummary.ratingCount ?? existing.rating?.count ?? 0);

  for (const row of metricRows) {
    const d = row.date;
    const dateStr = `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;
    const map = {};
    for (const mv of row.metricValues || []) {
      map[mv.metric] = Number(mv.value ?? mv.uniqueUserCount ?? 0);
    }
    const prev = byDate.get(dateStr) || {};
    const installs = map['installs'] ?? 0;
    const uninstalls = map['uninstalls'] ?? 0;
    byDate.set(dateStr, {
      ...prev,
      date: dateStr,
      exactUsers: map['users'] ?? prev.exactUsers ?? null,
      users7d: map['users-7d'] ?? prev.users7d ?? null,
      publicUsers: prev.publicUsers ?? 1000,
      installs,
      installs7d: map['installs-7d'] ?? null,
      uninstalls,
      netInstalls: installs - uninstalls,
      impressions: map['impressions'] ?? null,
      pageViews: map['page-views'] ?? null,
      rating: ratingScore,
      ratingCount,
      version: prev.version || existing.version || '',
      source: 'api_v2',
    });
  }

  const rows = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  // Compute delta from exactUsers (fallback publicUsers)
  for (let i = 0; i < rows.length; i++) {
    if (i === 0) {
      rows[i].delta = 0;
    } else {
      const cur = rows[i].exactUsers ?? rows[i].publicUsers ?? 0;
      const prev = rows[i - 1].exactUsers ?? rows[i - 1].publicUsers ?? 0;
      rows[i].delta = cur - prev;
    }
  }

  const updated = {
    updatedAt: new Date().toISOString().slice(0, 10),
    baselineUsers: existing.baselineUsers || 495,
    version: existing.version || '',
    rating: {
      score: ratingScore,
      count: ratingCount,
      nonEmptyReviewCount: Number(ratingSummary.nonEmptyReviewCount ?? 0),
    },
    rows,
  };

  await fs.mkdir(path.dirname(jsonPath), { recursive: true });
  await fs.writeFile(jsonPath, JSON.stringify(updated, null, 2) + '\n', 'utf8');

  const csvHeader = [
    'date', 'exactUsers', 'users7d', 'publicUsers', 'delta',
    'installs', 'installs7d', 'uninstalls', 'netInstalls',
    'impressions', 'pageViews', 'rating', 'ratingCount', 'version', 'source',
  ];
  const csvLines = [
    csvHeader.join(','),
    ...rows.map((r) => csvHeader.map((k) => r[k] ?? '').join(',')),
  ];
  await fs.writeFile(csvPath, csvLines.join('\n') + '\n', 'utf8');
  console.log(`Updated ${rows.length} rows (latest: ${rows[rows.length - 1]?.date})`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
