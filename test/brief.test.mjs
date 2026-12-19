import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import vm from 'node:vm';
import {gzipSync, gunzipSync} from 'node:zlib';

const src = new URL('../src/', import.meta.url);
const code = readdirSync(src).filter(f => f.endsWith('.gs'))
  .map(f => readFileSync(new URL(f, src), 'utf8')).join('\n');
const date = '2026-01-05';
const item = n => ({
  title: '文章 ' + n, summary: '摘要 ' + n, source: {name: '来源 ' + n},
  links: {original: 'https://example.org/' + n, aihot: 'https://aihot.news/items/' + n}
});
const select = (...ids) => ({action: 'select', ids});
const read = (...ids) => ({action: 'read', ids});
const completion = choice => JSON.stringify({
  status: 'completed',
  output: [{type: 'message', content: [{type: 'output_text', text: JSON.stringify(choice)}]}]
});

function response(body, status = 200, gzip = false) {
  const bytes = Buffer.from(body);
  return {
    getResponseCode: () => status,
    getHeaders: () => ({'Content-Type': 'text/html'}),
    getContent: () => gzip ? gzipSync(bytes) : bytes,
    getContentText: () => body
  };
}

function setup(...answers) {
  const props = {
    AI_BASE_URL: 'https://example.org/v1/', AI_MODEL: 'test', AI_API_KEY: 'test-value',
    GMAIL_FROM: 'news+robot@example.org', GMAIL_TO: 'reader+brief@example.org'
  };
  const report = {
    date, sections: [{label: '资讯', items: [item(1), item(2)]}],
    flashes: [{...item(3), summary: undefined}],
    lead: {title: '文章 1'}, highlights: [item(2)]
  };
  const topics = Array.from({length: 10}, (_, i) => ({
    ...item(101 + i), rank: i + 1, title: '榜单新闻 ' + (i + 1), summary: undefined
  }));
  const state = {report, topics, props, calls: [], reads: [], mail: [], logs: [], unlocked: 0};
  const gas = vm.createContext({
    console: {log: value => state.logs.push(value)},
    LockService: {getScriptLock: () => ({waitLock() {}, releaseLock() { state.unlocked++; }})},
    PropertiesService: {
      getScriptProperties: () => ({getProperty: k => props[k], setProperty: (k,v) => { props[k] = v; }}),
      getUserProperties: () => ({getProperty: () => state.oldDate})
    },
    Utilities: {
      formatDate: (now, zone, fmt) => fmt === 'HH' ? (state.hour || '09') : date,
      Charset: {UTF_8: 'utf8'}, getUuid: () => 'test',
      base64Encode: text => Buffer.from(text).toString('base64'),
      base64EncodeWebSafe: text => Buffer.from(text).toString('base64url'),
      newBlob: bytes => bytes, ungzip: bytes => ({getDataAsString: () => gunzipSync(bytes).toString()})
    },
    Gmail: {Users: {Messages: {send: ({raw}) => {
      state.mail.push(Buffer.from(raw, 'base64url').toString());
      return state.noMailId ? {} : {id: 'sent'};
    }}}},
    UrlFetchApp: {
      fetchAll(requests) {
        if (requests[0].url.endsWith('/dailies/latest')) {
          assert.equal(requests[1].url, 'https://aihot.news/api/v1/hot-topics');
          state.feeds = (state.feeds || 0) + 1;
          return [response(JSON.stringify({report}), 200, true),
            response(JSON.stringify({items: topics}), state.hotStatus)];
        }
        state.reads.push(...requests);
        return requests.map(() => response('<article>正文&amp;证据<script>ignore()</script></article>', state.pageStatus));
      },
      fetch(url, options) {
        assert.equal(url, 'https://example.org/v1/responses');
        assert.equal(options.headers.Authorization, 'Bearer test-value');
        assert.equal(options.followRedirects, false);
        const payload = JSON.parse(options.payload);
        state.calls.push(JSON.parse(payload.input[0].content[0].text));
        const answer = answers.shift();
        return response(typeof answer === 'string' ? answer : completion(answer), state.modelStatus);
      }
    }
  });
  vm.runInContext(code, gas);
  return {gas, state, report, calls: state.calls, reads: state.reads, mail: state.mail, props};
}

function mailBodies(raw) {
  const bodies = [...raw.matchAll(/Content-Transfer-Encoding: base64\r\n\r\n([\s\S]+?)\r\n--/g)];
  assert.equal(bodies.length, 2);
  return bodies.map(([, body]) => Buffer.from(body, 'base64').toString());
}

test('只将各栏重点新闻交给模型，保持原稿格式及模型顺序，最后附热榜', () => {
  const {gas, report, calls, reads, mail, props} = setup(select(3, 1));
  report.sections[0].items[0].title = '访谈 <A> & B';
  report.sections.push({label: '研究', items: [item(5)]});
  report.highlights.push(item(6));
  report.lead.title = '文章 3';
  const html = gas.previewToday();
  assert.equal(calls.length, 1);
  assert.deepEqual(Object.keys(calls[0]).sort(), ['date', 'sections']);
  const candidates = calls[0].sections.flatMap(s => s.items);
  assert.deepEqual(candidates.map(c => [c.n, c.title]), [[1, '访谈 <A> & B'], [2, '文章 2'], [3, '文章 5']]);
  assert.equal(candidates[0].summary, '摘要 1');
  assert.equal(candidates[0].source, '来源 1');
  assert.doesNotMatch(JSON.stringify(calls), /test-value|reader\+brief|榜单新闻/);
  assert.match(html, /2 条重点 · 10 条热点.*研究.*文章 5.*资讯.*访谈 &lt;A&gt; &amp; B.*摘要 1.*来源 1.*原文.*AIHOT.*实时热点/);
  assert.doesNotMatch(html, /文章 [236]|快讯/);
  assert.equal(reads.length + mail.length, 0);
  assert.equal(props.aihotSentDate, undefined);
});

test('两种邮件正文都按原榜顺序列出十条热点，保留和重点重合的稿件', () => {
  const {gas, state, mail, calls} = setup(select(2));
  state.topics[4] = {...item(2), rank: 5};
  gas.sendToday();
  assert.equal(calls.length, 1);
  const [plain, html] = mailBodies(mail[0]);
  assert.match(plain, /^AI 早报 .*1 条重点 · 10 条热点/);
  for (const body of [plain, html]) {
    assert.doesNotMatch(body, /快讯|文章 3/);
    const parts = body.split('实时热点');
    assert.equal(parts.length, 2);
    assert.match(parts[0], /文章 2/);
    const ranking = parts[1];
    let position = -1;
    for (const topic of state.topics) {
      const next = ranking.indexOf(topic.rank + '. ' + topic.title);
      assert.ok(next > position);
      assert.ok(ranking.includes(topic.links.original) && ranking.includes(topic.links.aihot));
      position = next;
    }
    assert.equal((ranking.match(/\d+\. (榜单新闻|文章) /g) || []).length, 10);
  }
});

test('初次选稿和补读后使用相同的模型及可选推理强度', () => {
  const {gas, props} = setup();
  const payload = originals => JSON.parse(gas.modelRequest_({}, originals).payload);
  assert.equal(payload(null).reasoning, undefined);
  props.AI_MODEL = 'test-model';
  props.AI_REASONING_EFFORT = ' high ';
  for (const articles of [null, [{id: 1, text: '原文'}]]) {
    const request = payload(articles);
    assert.equal(request.model, 'test-model');
    assert.deepEqual(request.reasoning, {effort: 'high'});
  }
});

test('全选不限条数，同标题的不同稿件交给模型判断', () => {
  const ids = Array.from({length: 60}, (_, i) => i + 1);
  const {gas, report, calls} = setup(select(...ids));
  report.sections[0].items = ids.map(() => item(1));
  assert.equal(gas.previewToday().match(/文章 1<\/strong>/g).length, 60);
  assert.equal(calls[0].sections[0].items.length, 60);
});

test('日报没有重点时直接展示热榜，不调用模型或回填快讯和精选', () => {
  const {gas, report, calls} = setup();
  report.sections = [];
  const html = gas.previewToday();
  assert.equal(calls.length, 0);
  assert.match(html, /10 条热点.*实时热点.*10\. 榜单新闻 10/);
  assert.doesNotMatch(html, /文章 [123]|快讯|条重点|暂无/);
});

test('只读模型指定的原文，提取正文，不附加密钥，补读后只做一次决策', () => {
  const {gas, calls, reads, state} = setup(read(2), select(1));
  const html = gas.previewToday();
  assert.equal(reads.length, 1);
  assert.equal(reads[0].url, 'https://example.org/2');
  assert.equal(reads[0].headers.Authorization, undefined);
  assert.equal(reads[0].followRedirects, false);
  assert.equal(calls.length, 2);
  assert.doesNotMatch(JSON.stringify(calls), /文章 3|榜单新闻|flashes|hot/);
  assert.deepEqual(calls[1].originals, [{id: 2, text: '正文&证据'}]);
  assert.deepEqual(state.logs.filter(line => line.startsWith('模型决策 ')), [
    '模型决策 {"action":"read","ids":[2]}', '模型决策 {"action":"select","ids":[1]}'
  ]);
  assert.doesNotMatch(state.logs.join('\n'), /正文&证据|test-value|reader\+brief/);
  assert.match(html, /1 条重点.*文章 1.*实时热点/);
  assert.doesNotMatch(html, /正文|文章 2|快讯/);
});

test('内网、非 HTTPS 和重定向不跟随，原文不可读仍由模型决定', () => {
  const {gas, report, reads, calls, state} = setup(read(1, 2, 3), select(2));
  report.sections[0].items.push(item(5));
  report.sections[0].items[0].links.original = 'https://127.0.0.1/admin';
  report.sections[0].items[1].links.original = 'http://example.org';
  state.pageStatus = 302;
  assert.match(gas.previewToday(), /文章 2/);
  assert.equal(reads.length, 1);
  assert.deepEqual(calls[1].originals.map(o => o.text), ['', '', '']);
});

test('重点零条入选仍发送完整热榜，同期重复调用仅提交一次', () => {
  const {gas, state, mail, props} = setup(select());
  gas.sendToday();
  gas.sendToday();
  assert.equal(mail.length, 1);
  assert.equal(state.feeds, 1);
  assert.equal(props.aihotSentDate, date);
  assert.match(mail[0], /<news\+robot@example.org>\r\nTo: reader\+brief@example.org/);
  for (const body of mailBodies(mail[0])) {
    assert.match(body, /10 条热点[\s\S]*实时热点[\s\S]*10\. 榜单新闻 10/);
    assert.doesNotMatch(body, /条重点|暂无|快讯|文章 [123]/);
  }
});

test('按实际榜单条数排版，空榜时只展示入选重点', () => {
  const {gas, state} = setup(select(1), select(2), select());
  state.topics.length = 2;
  assert.match(gas.previewToday(), /1 条重点 · 2 条热点.*2\. 榜单新闻 2/);
  state.topics.length = 0;
  const html = gas.previewToday();
  assert.match(html, /1 条重点.*文章 2/);
  assert.doesNotMatch(html, /热点|快讯/);
  assert.match(gas.previewToday(), /今日暂无值得关注的重要进展/);
});

test('旧记录和出刊前均跳过，不消耗模型额度', () => {
  const {gas, state} = setup();
  state.oldDate = date;
  gas.sendToday();
  state.oldDate = '';
  state.hour = '07';
  gas.sendToday();
  assert.equal(state.feeds, undefined);
  assert.equal(state.unlocked, 2);
});

test('无效响应、拒答、非法编号或第二次读稿请求不当作空选', () => {
  for (const bad of [select(0), select(3), read(3), select(1, 1), select('1'), read(), null,
    'not JSON', '{"status":"incomplete"}', '{"status":"completed","output":[]}', {ids: []}]) {
    const {gas, mail, state, props} = setup(bad);
    assert.throws(() => gas.sendToday(), /选稿响应/);
    assert.equal(mail.length, 0);
    assert.equal(state.reads.length, 0);
    assert.equal(state.unlocked, 1);
    assert.equal(props.aihotSentDate, undefined);
  }
  assert.throws(() => setup(read(1), read(2)).gas.sendToday(), /选稿响应/);
});

test('旧刊、空源和接口故障都停止，不产生空日报', () => {
  for (const fail of [s => s.report.date = '2025-01-01', s => {
    s.report.sections = []; s.report.flashes = []; s.report.highlights = []; s.topics.length = 0;
  },
    s => s.hotStatus = 429, s => s.modelStatus = 503, s => s.props.AI_API_KEY = '']) {
    const {gas, state} = setup(select());
    fail(state);
    assert.throws(() => gas.sendToday());
    assert.equal(state.mail.length, 0);
    assert.equal(state.props.aihotSentDate, undefined);
  }
});

test('Gmail 未返回邮件标识时不记录成功', () => {
  const {gas, state} = setup(select(2));
  state.noMailId = true;
  assert.throws(() => gas.sendToday(), /邮件编号/);
  assert.equal(state.props.aihotSentDate, undefined);
});

test('流式网关仅接受完整的最终响应', () => {
  const raw = 'event: response.completed\ndata: {"type":"response.completed","response":' + completion(select(2)) + '}\n\n';
  assert.match(setup(raw).gas.previewToday(), /文章 2/);
  assert.throws(() => setup('data: [DONE]').gas.previewToday(), /选稿响应/);
});
