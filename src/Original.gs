// 仅允许请求本期稿件自带的公开 HTTPS 地址，不接收模型生成的 URL。
function originalUrl_(entry) {
  const url = entry.item.links?.original;
  if (typeof url !== 'string' || url.length > 2082) return '';
  const match = /^https:\/\/((?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63})(?:[/?#][^\s\\<>"']*)?$/i.exec(url);
  if (!match || /(?:^|\.)(?:localhost|local|internal|home|lan|localdomain)$/i.test(match[1])) return '';
  return url;
}

function articleText_(raw) {
  const page = raw.slice(0, 1000000)
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|svg|noscript|nav|header|footer|aside|form)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ');
  const main = page.match(/<(article|main)\b[^>]*>([\s\S]*?)<\/\1\s*>/i);
  const entities = {nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'"};
  return (main ? main[2] : page).replace(/<[^>]+>/g, ' ')
    .replace(/&(nbsp|amp|lt|gt|quot|apos);/g, (_, key) => entities[key])
    .replace(/&#(x[\da-f]+|\d+);/gi, (_, key) => {
      const code = /^x/i.test(key) ? parseInt(key.slice(1), 16) : Number(key);
      return code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
    })
    .replace(/\s+/g, ' ').trim().slice(0, 5000);
}

function readOriginals_(entries, ids) {
  const results = ids.map(id => ({id, text: ''}));
  const requests = [];
  const targets = [];
  for (const target of results) {
    const url = originalUrl_(entries[target.id - 1]);
    if (!url) continue;
    targets.push(target);
    requests.push({
      url, headers: {Accept: 'text/html, text/plain, application/xhtml+xml'},
      followRedirects: false, muteHttpExceptions: true, timeoutSeconds: 15
    });
  }
  if (!requests.length) return results;
  try {
    const responses = UrlFetchApp.fetchAll(requests);
    responses.forEach((res, index) => {
      const headers = res.getHeaders();
      const type = headers['Content-Type'] || headers['content-type'] || '';
      if (res.getResponseCode() === 200 && /^(text\/(plain|html)|application\/xhtml\+xml)\b/i.test(type)) {
        targets[index].text = articleText_(res.getContentText());
      }
    });
  } catch {
    console.log('部分原文无法访问，交由编辑结合现有材料判断。');
  }
  return results;
}
