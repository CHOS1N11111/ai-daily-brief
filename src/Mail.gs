function mailAddresses_() {
  const props = PropertiesService.getScriptProperties();
  function read(key) {
    const value = (props.getProperty(key) || '').trim();
    if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(value)) {
      throw new Error('请在脚本属性 ' + key + ' 中设置一个有效的邮箱。');
    }
    return value;
  }
  return { from: read('GMAIL_FROM'), to: read('GMAIL_TO') };
}

function sendReport_({from, to}, message) {
  const utf8 = Utilities.Charset.UTF_8;
  const base64 = text => Utilities.base64Encode(text, utf8);
  const header = text => (text.match(/.{1,14}/gu) || [])
    .map(chunk => '=?UTF-8?B?' + base64(chunk) + '?=').join('\r\n ');
  const boundary = 'brief_' + Utilities.getUuid();
  const lines = [
    'From: ' + header('我的 AI 早报') + ' <' + from + '>',
    'To: ' + to,
    'Subject: ' + header(message.subject),
    'Date: ' + new Date().toUTCString(),
    'MIME-Version: 1.0',
    'Content-Type: multipart/alternative; boundary="' + boundary + '"', ''
  ];
  for (const [type, body] of [['plain', message.body], ['html', message.htmlBody]]) {
    lines.push('--' + boundary, 'Content-Type: text/' + type + '; charset=UTF-8',
      'Content-Transfer-Encoding: base64', '',
      (base64(body.replace(/\r?\n/g, '\r\n')).match(/.{1,76}/g) || []).join('\r\n'));
  }
  lines.push('--' + boundary + '--', '');
  const raw = Utilities.base64EncodeWebSafe(lines.join('\r\n'), utf8);
  const sent = Gmail.Users.Messages.send({raw}, 'me');
  if (!sent || !sent.id) throw new Error('未获得邮件编号，请先检查 Gmail 已发送邮件。');
}

function mailEscape_(value) {
  return String(value == null ? '' : value).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function mailWebLink_(value) {
  return typeof value === 'string' && /^https?:\/\/[^\s<>"'\u0000-\u001f\u007f]+$/i.test(value) ? value : '';
}

function formatReport_(date, edition, selected) {
  const mainCount = selected.filter(entry => !entry.flash).length;
  const flashCount = selected.length - mainCount;
  const counts = [mainCount ? mainCount + ' 条重点' : '', flashCount ? flashCount + ' 条快讯' : '']
    .filter(Boolean).join(' · ');
  const status = counts || '今日暂无值得关注的重要进展';
  const subject = 'AI 早报 · ' + date + ' ｜ ' + status;
  const editionLink = mailWebLink_(edition) || 'https://aihot.news/daily/' + encodeURIComponent(date);
  const plain = [subject, '来源 AIHOT  ' + editionLink];
  const html = [
    '<div style="max-width:620px;margin:0 auto;padding:22px 16px;font:16px/1.7 Arial,sans-serif;color:#172b3a;background:#fff">',
    '<div style="color:#086959;font-size:13px;letter-spacing:1px">AIHOT &nbsp; / &nbsp; ' + mailEscape_(date) + '</div>',
    '<h1 style="margin:3px 0;font-size:28px">AI 早报</h1>',
    '<div style="color:#506372;font-size:14px">' + mailEscape_(status) + '</div>'
  ];
  let previousLabel;
  for (let index = 0; index < selected.length; index++) {
    const {item, label, flash} = selected[index];
    if (index === 0 || label !== previousLabel) {
      plain.push('', '【' + label + '】');
      html.push('<h2 style="margin:24px 0 4px;padding-top:12px;border-top:2px solid #157968;color:#086959;font-size:18px">' + mailEscape_(label) + '</h2>');
    }
    previousLabel = label;
    plain.push('', item.title);
    html.push('<div style="padding:13px 0;border-bottom:1px solid #e4ebef"><strong style="font-size:' + (flash ? 15 : 17) + 'px">' + mailEscape_(item.title) + '</strong>');
    if (item.summary) {
      plain.push(item.summary);
      html.push('<div style="margin:5px 0;color:#354c5d">' + mailEscape_(item.summary) + '</div>');
    }
    const links = [];
    if (item.source && item.source.name) {
      links.push(mailEscape_(item.source.name));
      plain.push(item.source.name);
    }
    for (const [linkLabel, url] of [['原文', mailWebLink_((item.links || {}).original)],
      ['AIHOT', mailWebLink_((item.links || {}).aihot)]]) {
      if (!url) continue;
      links.push('<a style="color:#12609b" href="' + mailEscape_(url) + '">' + linkLabel + '</a>');
      plain.push(linkLabel + '  ' + url);
    }
    if (links.length) html.push('<div style="margin-top:5px;color:#52697a;font-size:13px">' + links.join(' · ') + '</div>');
    html.push('</div>');
  }
  html.push('<p style="font-size:13px;color:#52697a">摘要来自 <a style="color:#12609b" href="' + mailEscape_(editionLink) + '">AIHOT 当期日报</a>。重要信息请核对原文。</p></div>');
  return { subject, body: plain.join('\n'), htmlBody: html.join('') };
}
