/**
 * WTab Chrome 扩展每日精确数据同步脚本 (Google Apps Script)
 * ------------------------------------------------------------
 * 适用表格: WTab 插件每日数据跟踪看板
 * API 版本: Chrome Web Store API v2 (chromewebstore.googleapis.com)
 *
 * 使用前请在「项目设置 -> 脚本属性」中添加以下属性:
 *   - CWS_PUBLISHER_ID   : 开发者后台 Publisher > Settings 中的 Publisher ID
 *   - CWS_ITEM_ID        : iiaeekafioihefkcpadipdlkbogcacll
 *   - CWS_CLIENT_ID      : Google Cloud OAuth 2.0 Client ID
 *   - CWS_CLIENT_SECRET  : Google Cloud OAuth 2.0 Client Secret
 *   - CWS_REFRESH_TOKEN  : 授权 scope https://www.googleapis.com/auth/chromewebstore.readonly 获取的 refresh_token
 */

const DEFAULT_ITEM_ID = 'iiaeekafioihefkcpadipdlkbogcacll';
const SHEET_NAME = 'API_精确数据';
const METRICS = [
  'users',
  'users-7d',
  'installs',
  'installs-7d',
  'uninstalls',
  'impressions',
  'page-views',
];

/**
 * 表格打开时自动创建菜单
 */
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('WTab 统计')
    .addItem('立即同步最近 30 天数据', 'syncWTabMetrics')
    .addItem('安装每日定时触发器（每天 10:00）', 'installDailyTrigger')
    .addToUi();
}

/**
 * 安装每日自动同步触发器（先清理旧触发器避免重复）
 */
function installDailyTrigger() {
  const triggers = ScriptApp.getProjectTriggers();
  for (const t of triggers) {
    if (t.getHandlerFunction() === 'syncWTabMetrics') {
      ScriptApp.deleteTrigger(t);
    }
  }
  ScriptApp.newTrigger('syncWTabMetrics')
    .timeBased()
    .everyDays(1)
    .atHour(10)
    .create();
  SpreadsheetApp.getActiveSpreadsheet().toast('已设置每天 10:00 自动同步', 'WTab 统计', 5);
}

/**
 * 读取脚本属性
 */
function getConfig_() {
  const props = PropertiesService.getScriptProperties();
  const cfg = {
    publisherId: props.getProperty('CWS_PUBLISHER_ID'),
    itemId: props.getProperty('CWS_ITEM_ID') || DEFAULT_ITEM_ID,
    clientId: props.getProperty('CWS_CLIENT_ID'),
    clientSecret: props.getProperty('CWS_CLIENT_SECRET'),
    refreshToken: props.getProperty('CWS_REFRESH_TOKEN'),
  };
  for (const [k, v] of Object.entries(cfg)) {
    if (!v) {
      throw new Error(`缺少脚本属性: ${k}，请在「项目设置 -> 脚本属性」中配置。`);
    }
  }
  return cfg;
}

/**
 * 使用 refresh_token 换取 access_token
 */
function getAccessToken_(cfg) {
  const res = UrlFetchApp.fetch('https://oauth2.googleapis.com/token', {
    method: 'post',
    payload: {
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      refresh_token: cfg.refreshToken,
      grant_type: 'refresh_token',
    },
    muteHttpExceptions: true,
  });
  const code = res.getResponseCode();
  const body = JSON.parse(res.getContentText());
  if (code !== 200 || !body.access_token) {
    throw new Error(`获取 access_token 失败 (${code}): ${res.getContentText()}`);
  }
  return body.access_token;
}

/**
 * 格式化 Date 为 API 所需的 { year, month, day } 与 YYYY-MM-DD
 */
function formatDateParts_(date) {
  const tz = Session.getScriptTimeZone() || 'Asia/Tokyo';
  const ymd = Utilities.formatDate(date, tz, 'yyyy-MM-dd');
  const [year, month, day] = ymd.split('-').map(Number);
  return { ymd, year, month, day };
}

/**
 * 调用 Chrome Web Store API v2 :queryMetrics（支持分页）
 */
function fetchMetricsRows_(cfg, accessToken, daysBack) {
  const end = new Date();
  const start = new Date(end.getTime() - daysBack * 24 * 60 * 60 * 1000);
  const s = formatDateParts_(start);
  const e = formatDateParts_(end);

  const base =
    `https://chromewebstore.googleapis.com/v2/publishers/${encodeURIComponent(cfg.publisherId)}` +
    `/items/${encodeURIComponent(cfg.itemId)}:queryMetrics`;

  const allRows = [];
  let pageToken = '';

  do {
    const params = [
      ...METRICS.map((m) => `metrics=${encodeURIComponent(m)}`),
      `timeSpec.firstDate.year=${s.year}`,
      `timeSpec.firstDate.month=${s.month}`,
      `timeSpec.firstDate.day=${s.day}`,
      `timeSpec.lastDate.year=${e.year}`,
      `timeSpec.lastDate.month=${e.month}`,
      `timeSpec.lastDate.day=${e.day}`,
      'pageSize=1000',
    ];
    if (pageToken) {
      params.push(`pageToken=${encodeURIComponent(pageToken)}`);
    }

    const res = UrlFetchApp.fetch(`${base}?${params.join('&')}`, {
      method: 'get',
      headers: { Authorization: `Bearer ${accessToken}` },
      muteHttpExceptions: true,
    });
    const code = res.getResponseCode();
    const json = JSON.parse(res.getContentText());
    if (code !== 200) {
      throw new Error(`queryMetrics 调用失败 (${code}): ${res.getContentText()}`);
    }
    if (Array.isArray(json.metricRows)) {
      allRows.push(...json.metricRows);
    }
    pageToken = json.nextPageToken || '';
  } while (pageToken);

  return allRows;
}

/**
 * 调用 Chrome Web Store API v2 /ratingSummary
 */
function fetchRatingSummary_(cfg, accessToken) {
  const url =
    `https://chromewebstore.googleapis.com/v2/publishers/${encodeURIComponent(cfg.publisherId)}` +
    `/items/${encodeURIComponent(cfg.itemId)}/ratingSummary`;

  const res = UrlFetchApp.fetch(url, {
    method: 'get',
    headers: { Authorization: `Bearer ${accessToken}` },
    muteHttpExceptions: true,
  });
  const code = res.getResponseCode();
  if (code !== 200) {
    throw new Error(`getRatingSummary 调用失败 (${code}): ${res.getContentText()}`);
  }
  return JSON.parse(res.getContentText());
}

/**
 * 主入口: 同步最近 30 天精确指标与最新评分至工作表 API_精确数据
 * 按日期 Upsert（有则覆盖，无则追加），避免重复行。
 */
function syncWTabMetrics() {
  const cfg = getConfig_();
  const token = getAccessToken_(cfg);
  const metricRows = fetchMetricsRows_(cfg, token, 30);
  const ratingSummary = fetchRatingSummary_(cfg, token);

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAME);
  }

  const headers = [
    '日期',
    '日活用户(users)',
    '7日活跃用户(users-7d)',
    '安装量(installs)',
    '7日安装量(installs-7d)',
    '卸载量(uninstalls)',
    '净安装(installs-uninstalls)',
    '商店展示(impressions)',
    '详情页浏览(page-views)',
    '当前评分',
    '评分人数',
    '同步时间',
  ];

  if (sheet.getLastRow() === 0) {
    sheet.appendRow(headers);
    sheet.setFrozenRows(1);
  }

  // 读取已有日期映射
  const lastRow = sheet.getLastRow();
  const existingMap = new Map();
  if (lastRow > 1) {
    const dates = sheet.getRange(2, 1, lastRow - 1, 1).getDisplayValues();
    dates.forEach((r, idx) => {
      if (r[0]) existingMap.set(r[0].trim(), idx + 2);
    });
  }

  const nowStr = Utilities.formatDate(
    new Date(),
    Session.getScriptTimeZone() || 'Asia/Tokyo',
    'yyyy-MM-dd HH:mm:ss'
  );
  const rating = ratingSummary.rating ?? '';
  const ratingCount = ratingSummary.ratingCount ? Number(ratingSummary.ratingCount) : '';

  // 按日期排序写入
  const parsed = metricRows
    .map((row) => {
      const d = row.date || {};
      const dateStr = `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;
      const valMap = {};
      (row.metricValues || []).forEach((mv) => {
        valMap[mv.metric] = Number(mv.value ?? mv.uniqueUserCount ?? 0);
      });
      const installs = valMap['installs'] ?? 0;
      const uninstalls = valMap['uninstalls'] ?? 0;
      return {
        dateStr,
        values: [
          dateStr,
          valMap['users'] ?? '',
          valMap['users-7d'] ?? '',
          installs,
          valMap['installs-7d'] ?? '',
          uninstalls,
          installs - uninstalls,
          valMap['impressions'] ?? '',
          valMap['page-views'] ?? '',
          rating,
          ratingCount,
          nowStr,
        ],
      };
    })
    .sort((a, b) => a.dateStr.localeCompare(b.dateStr));

  let updated = 0;
  let appended = 0;
  for (const item of parsed) {
    if (existingMap.has(item.dateStr)) {
      const rowNum = existingMap.get(item.dateStr);
      sheet.getRange(rowNum, 1, 1, headers.length).setValues([item.values]);
      updated++;
    } else {
      sheet.appendRow(item.values);
      appended++;
    }
  }

  Logger.log(`同步完成：更新 ${updated} 行，新增 ${appended} 行。`);
  try {
    ss.toast(`同步完成：新增 ${appended} 天，更新 ${updated} 天`, 'WTab 统计', 5);
  } catch (_) {
    // 定时触发器环境下无 UI，忽略 toast 错误
  }
}
