const ZONE = 'Asia/Shanghai';
const AIHOT = 'https://aihot.news/api/v1/';

// 预览不调用 Gmail，也不访问或更新发信记录。
function previewToday() {
  const date = Utilities.formatDate(new Date(), ZONE, 'yyyy-MM-dd');
  const message = buildBrief_(date);
  console.log(message.body);
  return message.htmlBody;
}

function sendToday() {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const now = new Date();
    const date = Utilities.formatDate(now, ZONE, 'yyyy-MM-dd');
    if (Number(Utilities.formatDate(now, ZONE, 'HH')) < 8) return;
    const state = PropertiesService.getScriptProperties();
    const previous = PropertiesService.getUserProperties(); // 兼容已有的发送记录
    const key = 'aihotSentDate';
    if (state.getProperty(key) === date || previous.getProperty(key) === date) {
      console.log('本期已发出。');
      return;
    }
    const addresses = mailAddresses_();
    const message = buildBrief_(date);
    sendReport_(addresses, message);
    state.setProperty(key, date);
    console.log('Gmail 已接收 ' + date + ' 的日报。');
  } finally {
    lock.releaseLock();
  }
}

function responseText_(res, service) {
  const status = res.getResponseCode();
  if (status !== 200) throw new Error(service + ' 请求失败，HTTP ' + status);
  const bytes = res.getContent();
  if (bytes[0] === 31 && (bytes[1] & 255) === 139) {
    return Utilities.ungzip(Utilities.newBlob(bytes, 'application/gzip')).getDataAsString('UTF-8');
  }
  return res.getContentText('UTF-8');
}

function buildBrief_(date) {
  const requests = ['dailies/latest', 'hot-topics'].map(path => ({
    url: AIHOT + path,
    headers: { Accept: 'application/json', 'Accept-Encoding': 'gzip' },
    muteHttpExceptions: true, timeoutSeconds: 30
  }));
  const [daily, topics] = UrlFetchApp.fetchAll(requests)
    .map(res => JSON.parse(responseText_(res, 'AIHOT')));
  const report = daily.report;
  if (!report || report.date !== date) throw new Error('尚未取得当期日报。');
  const {entries, input, hot} = prepareNews_(report, topics.items);

  function ask(originals) {
    const {url, ...options} = modelRequest_(input, originals);
    const raw = responseText_(UrlFetchApp.fetch(url, options), '选稿');
    return decision_(raw, entries.length, originals === null);
  }

  let choice = entries.length ? ask(null) : {ids: []};
  if (choice.action === 'read') {
    choice = ask(readOriginals_(entries, choice.ids));
  }
  const selected = choice.ids.map(id => entries[id - 1]);
  console.log('重点新闻 ' + entries.length + ' 条，入选 ' + selected.length + ' 条。另附热点 ' + hot.length + ' 条。');
  return formatReport_(date, report.links?.aihot, selected, hot);
}
