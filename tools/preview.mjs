#!/usr/bin/env node
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import vm from 'node:vm';

// Uses the same selection and rendering functions as Apps Script; never sends mail.
async function main() {
  if (process.argv.length > 3) throw new Error('用法：node tools/preview.mjs [output.html]');
  const source = new URL('../src/', import.meta.url);
  const config = ['AI_BASE_URL', 'AI_MODEL', 'AI_REASONING_EFFORT', 'AI_API_KEY'];
  const gas = vm.createContext({
    URL,
    console: {log: message => console.error(message)},
    PropertiesService: { getScriptProperties: () => ({
      getProperty: name => config.includes(name) ? process.env[name] || null : null
    }) }
  });
  for (const file of (await readdir(source)).filter(name => name.endsWith('.gs')).sort()) {
    vm.runInContext(await readFile(new URL(file, source), 'utf8'), gas, { filename: file });
  }
  async function request(url, options = {}) {
    if (new URL(url).protocol !== 'https:') throw new Error('请求地址必须使用 HTTPS。');
    const response = await fetch(url, {
      method: options.method || 'get',
      headers: { ...(options.contentType ? { 'Content-Type': options.contentType } : {}), ...options.headers },
      body: options.payload, redirect: 'error', signal: AbortSignal.timeout((options.timeoutSeconds || 30) * 1000)
    });
    if (!response.ok) throw new Error('请求失败，HTTP ' + response.status);
    return response;
  }
  const [daily, topics] = await Promise.all(['dailies/latest', 'hot-topics'].map(async path =>
    (await request('https://aihot.news/api/v1/' + path, {headers: {Accept: 'application/json'}})).json()));
  const report = daily.report;
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(new Date());
  if (!report || report.date !== today) throw new Error('AIHOT 尚未提供北京时间今天的日报。');
  const { entries, input, hot } = gas.prepareNews_(report, topics.items);
  async function decide(originals) {
    const { url, ...options } = gas.modelRequest_(input, originals);
    return gas.decision_(await (await request(url, options)).text(), entries.length, originals === null);
  }
  let decision = entries.length ? await decide(null) : {ids: []};
  if (decision.action === 'read') {
    const originals = await Promise.all(decision.ids.map(async id => {
      let text = '';
      try {
        const response = await request(gas.originalUrl_(entries[id - 1]), { timeoutSeconds: 15 });
        if (/^(text\/(plain|html)|application\/xhtml\+xml)\b/i.test(response.headers.get('content-type') || '')) {
          text = gas.articleText_(await response.text());
        }
      } catch { /* Unavailable originals are explicitly represented by empty text. */ }
      return { id, text };
    }));
    decision = await decide(originals);
  }
  const message = gas.formatReport_(report.date, report.links?.aihot, decision.ids.map(id => entries[id - 1]), hot);
  if (process.argv[2]) {
    await mkdir(dirname(process.argv[2]), { recursive: true });
    const head = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">';
    await writeFile(process.argv[2], head + message.htmlBody, 'utf8');
  }
  console.log(message.body);
}

main().catch(error => { console.error('预览失败：' + error.message); process.exitCode = 1; });
