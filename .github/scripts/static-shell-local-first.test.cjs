'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

const ROOT = path.resolve(__dirname, '../..');
const read = relativePath => fs.readFileSync(path.join(ROOT, relativePath), 'utf8');

test('transport errors use a short message while diagnostics retain the original details', () => {
  const source = read('github/static-shell/app.js');
  const extractFunction = name => {
    const start = Math.max(
      source.indexOf('  function ' + name + '('),
      source.indexOf('  async function ' + name + '(')
    );
    assert.notEqual(start, -1, name + ' must exist');
    const end = source.indexOf(String.fromCharCode(10) + '  }', start);
    assert.notEqual(end, -1, name + ' must have a closing brace');
    return source.slice(start, end + 4);
  };

  const getUserFacingErrorMessage = vm.runInNewContext(
    '(' + extractFunction('getUserFacingErrorMessage') + ')'
  );
  const detailedError = 'Failed to fetch: iframe bridge не установил соединение за 20 секунд. Операции не повторяются автоматически.';
  const shortError = 'Ошибка соединения. Попробуйте ещё раз.';

  assert.equal(getUserFacingErrorMessage(detailedError), shortError);
  assert.equal(
    getUserFacingErrorMessage('Не удалось установить iframe bridge за 20 секунд.'),
    shortError
  );
  assert.equal(getUserFacingErrorMessage('Неверный СНИЛС.'), 'Неверный СНИЛС.');

  const setErrorBlock = extractFunction('setErrorMessage');
  const toastBlock = extractFunction('showToast');
  assert.equal(setErrorBlock.includes('logUserMessage'), false,
    'generic inline errors must not create duplicate journal records');
  assert.equal(toastBlock.includes('logUserMessage'), false,
    'generic toasts must not independently write journal events');
});

test('automatic login waits for a ready bridge, starts once, and yields to manual login', () => {
  const source = read('github/static-shell/app.js');
  const extractFunction = name => {
    const start = source.indexOf('  function ' + name + '(');
    assert.notEqual(start, -1, name + ' must exist');
    const end = source.indexOf(String.fromCharCode(10) + '  }', start);
    assert.notEqual(end, -1, name + ' must have a closing brace');
    return source.slice(start, end + 4);
  };

  const program = [
    'let automaticLoginStarted = false;',
    'let automaticLoginConnectionHandler = null;',
    'const calls = [];',
    'function loginDocs(options) { calls.push(options); }',
    extractFunction('cancelPendingAutomaticLogin'),
    extractFunction('startAutomaticLoginWhenBridgeReady'),
    '({ startAutomaticLoginWhenBridgeReady, cancelPendingAutomaticLogin, calls })'
  ].join('\n');

  const createEnvironment = () => {
    const listeners = new Map();
    const bridge = { ready: false, isConnected() { return this.ready; } };
    const window = {
      DBV6Bridge: bridge,
      addEventListener(type, callback) {
        const entries = listeners.get(type) || [];
        entries.push(callback);
        listeners.set(type, entries);
      },
      removeEventListener(type, callback) {
        listeners.set(type, (listeners.get(type) || []).filter(item => item !== callback));
      },
      dispatch(type) {
        for (const callback of [...(listeners.get(type) || [])]) callback({ type });
      }
    };
    return {
      window,
      api: vm.runInNewContext(program, { window }),
    };
  };

  const normal = createEnvironment();
  normal.api.startAutomaticLoginWhenBridgeReady();
  normal.api.startAutomaticLoginWhenBridgeReady();
  assert.equal(normal.api.calls.length, 0, 'automatic login must not start before the bridge handshake');
  normal.window.dispatch('dbv6:bridge-connected');
  assert.equal(normal.api.calls.length, 0, 'a stale connection event must not start login');
  normal.window.DBV6Bridge.ready = true;
  normal.window.dispatch('dbv6:bridge-connected');
  normal.window.dispatch('dbv6:bridge-connected');
  assert.equal(normal.api.calls.length, 1, 'duplicate ready events must not start a second automatic login');
  assert.equal(normal.api.calls[0].automatic, true);

  const manual = createEnvironment();
  manual.api.startAutomaticLoginWhenBridgeReady();
  manual.api.cancelPendingAutomaticLogin();
  manual.window.DBV6Bridge.ready = true;
  manual.window.dispatch('dbv6:bridge-connected');
  assert.equal(manual.api.calls.length, 0, 'manual login must cancel the pending automatic login');

  const loginFunction = extractFunction('loginDocs');
  assert.ok(
    loginFunction.includes('if (!automatic) cancelPendingAutomaticLogin();'),
    'the real login entry point must cancel a pending automatic attempt when the user submits manually'
  );
});


test('authentication requests are serialized and retry once with the latest changed credentials', () => {
  const source = read('github/static-shell/app.js');
  const extractFunction = name => {
    const start = source.indexOf('  function ' + name + '(');
    assert.notEqual(start, -1, name + ' must exist');
    const end = source.indexOf(String.fromCharCode(10) + '  }', start);
    assert.notEqual(end, -1, name + ' must have a closing brace');
    return source.slice(start, end + 4);
  };

  const loginFunction = extractFunction('loginDocs');
  const activeGuard = loginFunction.indexOf('if (activeAuthRequest) return;');
  const requestStart = loginFunction.indexOf('const requestId = ++authRequestSequence;');
  assert.ok(activeGuard >= 0 && activeGuard < requestStart,
    'a second submit must be ignored before another request ID is allocated');

  const finishFunction = extractFunction('finishAuthRequest');
  const createEnvironment = (currentCandidate = { login: 'Иванов Иван', birthDate: '01.01.2000' }) => {
    const timers = new Map();
    let nextTimerId = 0;
    const initialActiveRequest = {
      requestId: 1,
      candidate: { login: 'Иванов Иван', birthDate: '01.01.2000' }
    };
    let loginCalls = 0;
    let startLoadingCalls = 0;
    let stopLoadingCalls = 0;

    const window = {
      setTimeout(callback, delay) {
        const id = ++nextTimerId;
        timers.set(id, { callback, delay });
        return id;
      },
      clearTimeout(id) {
        timers.delete(id);
      }
    };
    const UI_TIMINGS = { nameMatchDebounceMs: 400 };
    const candidateMatchesSnapshot = candidate =>
      candidate.login === currentCandidate.login &&
      candidate.birthDate === currentCandidate.birthDate;
    const hasCurrentAuthCredentials = () =>
      Boolean(currentCandidate.login && currentCandidate.birthDate);
    const startAuthLoading = () => { startLoadingCalls += 1; };
    const stopAuthLoading = () => { stopLoadingCalls += 1; };
    const loginDocs = () => { loginCalls += 1; };

    const api = vm.runInNewContext([
      'let activeAuthRequest = initialActiveRequest;',
      'let pendingAuthRestartTimer = 0;',
      'const window = testWindow;',
      'const UI_TIMINGS = testTimings;',
      'const candidateMatchesSnapshot = testCandidateMatchesSnapshot;',
      'const hasCurrentAuthCredentials = testHasCurrentAuthCredentials;',
      'const startAuthLoading = testStartAuthLoading;',
      'const stopAuthLoading = testStopAuthLoading;',
      'const loginDocs = testLoginDocs;',
      finishFunction,
      '({ finishAuthRequest, get activeAuthRequest() { return activeAuthRequest; } })'
    ].join('\n'), {
      initialActiveRequest,
      testWindow: window,
      testTimings: UI_TIMINGS,
      testCandidateMatchesSnapshot: candidateMatchesSnapshot,
      testHasCurrentAuthCredentials: hasCurrentAuthCredentials,
      testStartAuthLoading: startAuthLoading,
      testStopAuthLoading: stopAuthLoading,
      testLoginDocs: loginDocs
    });

    return {
      api, timers,
      setCurrentCandidate(value) { currentCandidate = value; },
      get counts() {
        return { loginCalls, startLoadingCalls, stopLoadingCalls };
      }
    };
  };

  const originalCandidate = { login: 'Иванов Иван', birthDate: '01.01.2000' };
  const unchanged = createEnvironment();
  unchanged.api.finishAuthRequest(1, originalCandidate);
  assert.equal(unchanged.api.activeAuthRequest, null);
  assert.equal(unchanged.timers.size, 0, 'unchanged credentials must not trigger another request');
  assert.equal(unchanged.counts.stopLoadingCalls, 1);

  const changed = createEnvironment({ login: 'Петров Пётр', birthDate: '02.02.2002' });
  changed.api.finishAuthRequest(1, originalCandidate);
  assert.equal(changed.timers.size, 1, 'changed credentials must schedule one replacement request');
  assert.equal(changed.counts.startLoadingCalls, 1);
  const scheduled = [...changed.timers.values()][0];
  assert.ok(scheduled.delay >= 500, 'replacement request must wait for a short input-settling pause');

  changed.setCurrentCandidate({ login: 'Сидоров Сергей', birthDate: '03.03.2003' });
  scheduled.callback();
  assert.equal(changed.counts.loginCalls, 1, 'the latest values must be submitted only once');
  assert.equal(changed.api.activeAuthRequest, null);

  const incomplete = createEnvironment({ login: '', birthDate: '' });
  incomplete.api.finishAuthRequest(1, originalCandidate);
  assert.equal(incomplete.timers.size, 0, 'incomplete credentials must not trigger a retry');
  assert.equal(incomplete.counts.stopLoadingCalls, 1);
});


test('timed-out public-config JSONP callback safely absorbs a late response', async () => {
  const source = read('github/static-shell/bootstrap.js');
  const start = source.indexOf('  function requestPublicConfig(baseUrl) {');
  const end = source.indexOf('\n  async function refreshPublicConfigCache()', start);
  assert.ok(start >= 0 && end > start, 'requestPublicConfig must exist');
  const requestSource = source.slice(start, end).trim();

  const timers = new Map();
  let nextTimerId = 0;
  let appendedScript = null;
  const window = {
    setTimeout(callback, ms) {
      const id = ++nextTimerId;
      timers.set(id, { callback, ms });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    }
  };
  const document = {
    createElement() {
      return { remove() { this.removed = true; } };
    },
    head: {
      appendChild(script) { appendedScript = script; }
    }
  };
  const requestPublicConfig = vm.runInNewContext(
    '(' + requestSource + ')',
    { window, document, URL, Promise, Error, Date, Math }
  );

  const request = requestPublicConfig('https://script.google.com/macros/s/test/exec')
    .then(() => null, error => error);
  const timeoutEntry = [...timers.entries()].find(([, timer]) => timer.ms === 12000);
  assert.ok(timeoutEntry, 'the public-config timeout must be registered');
  timers.delete(timeoutEntry[0]);
  timeoutEntry[1].callback();

  const error = await request;
  assert.equal(error.name, 'TimeoutError');
  assert.equal(appendedScript.removed, true);

  const callbackExpression = new URL(appendedScript.src).searchParams.get('callback');
  const callbackName = callbackExpression.replace(/^window\./, '');
  assert.equal(typeof window[callbackName], 'function', 'a guard must remain until a late response arrives');
  assert.doesNotThrow(() => window[callbackName]({ ok: true, config: {} }));
  assert.equal(window[callbackName], undefined, 'the guard must remove itself after absorbing a late response');
});

test('journal outbox persists events across reload and removes them only after an explicit acknowledgement', async () => {
  const source = read('github/static-shell/app.js');
  const extractFunction = name => {
    const candidates = [
      source.indexOf('  function ' + name + '('),
      source.indexOf('  async function ' + name + '(')
    ].filter(index => index >= 0);
    const start = Math.min(...candidates);
    assert.ok(Number.isFinite(start), name + ' must exist');
    const end = source.indexOf(String.fromCharCode(10) + '  }', start);
    assert.notEqual(end, -1, name + ' must have a closing brace');
    return source.slice(start,end + 4);
  };

  const declarations = [
    "const LOG_OUTBOX_PREFIX = 'dbv6_log_outbox:';",
    'let logOutboxDrainRunning = false;',
    'let logOutboxDrainRequested = false;',
    'let logOutboxDrainForceRequested = false;',
    'let logOutboxRetryTimer = null;',
    'let logOutboxLastCreatedAt = 0;',
    "let logOutboxBlockedEventId = '';",
    'const logOutboxWaiters = new Map();'
  ].join('\n');
  const functions = [
    'isLogOutboxTransportReady',
    'isRetryableLogError',
    'calculateLogRetryDelay',
    'pauseLogOutboxDrain',
    'resumeLogOutboxDrain',
    'scheduleLogOutboxDrain',
    'getLogOutboxEntries',
    'persistLogOutboxEntry',
    'removeLogOutboxEntry',
    'sendLogRequestOnce',
    'drainLogOutbox'
  ].map(extractFunction);
  const program = [
    declarations,
    ...functions,
    '({ persistLogOutboxEntry, getLogOutboxEntries, drainLogOutbox, resumeLogOutboxDrain, calculateLogRetryDelay })'
  ].join('\n');

  const stored = new Map();
  const localStorage = {
    get length() { return stored.size; },
    key(index) { return Array.from(stored.keys())[index] || null; },
    getItem(key) { return stored.has(key) ? stored.get(key) : null; },
    setItem(key,value) { stored.set(String(key),String(value)); },
    removeItem(key) { stored.delete(String(key)); }
  };

  const makeContext = ({
    replies = [],
    failures = [],
    visibilityState = 'visible',
    online = true,
    bridgeConnected = true
  } = {}) => {
    const calls = [];
    let replyIndex = 0;
    const runner = {
      success: null,
      failure: null,
      withSuccessHandler(callback) { this.success = callback; return this; },
      withFailureHandler(callback) { this.failure = callback; return this; },
      logUserAction(...args) {
        calls.push(args);
        const failure = failures[Math.min(replyIndex,failures.length - 1)];
        const reply = replies[Math.min(replyIndex,replies.length - 1)];
        replyIndex += 1;
        if (failure) this.failure(new Error(failure));
        else this.success(reply);
      }
    };
    const timers = [];
    const diagnostics = [];
    const document = { visibilityState };
    const navigator = { onLine: online };
    const window = {
      setTimeout(callback,delay) { timers.push({callback,delay}); return timers.length; },
      clearTimeout() {},
      DBV6Bridge: { isConnected: () => bridgeConnected }
    };
    const sandbox = {
      localStorage,
      google: {script:{run:runner}},
      window,
      document,
      navigator,
      console: {
        warn(){},
        error(){},
        info(...args){ diagnostics.push(args); }
      },
      Promise,Map,Date,Math,JSON,String,Number,Object,Error
    };
    const api = vm.runInNewContext(program,sandbox);
    return {api,calls,timers,diagnostics,document,navigator,window};
  };

  const event = {
    eventId:'stable-event-1',
    method:'logUserAction',
    args:['session-1','Нажал: Тест'],
    createdAt:1,
    attempts:0,
    nextAttemptAt:0
  };

  // Journal writes start directly; no separate protocol request is required.
  const directServer = makeContext({replies:[
    {ok:true,eventId:'stable-event-1'}
  ]});
  directServer.api.persistLogOutboxEntry(event);
  await directServer.api.drainLogOutbox(true);
  assert.equal(directServer.calls.length,1,'the journal event must be sent without a protocol preflight');
  assert.deepEqual(Array.from(directServer.calls[0]),['session-1','Нажал: Тест','stable-event-1']);
  assert.equal(directServer.api.getLogOutboxEntries().length,0,'the event is removed after its matching acknowledgement');
  assert.equal(directServer.api.calculateLogRetryDelay(new Error('Failed to fetch'),1),2000,
    'first transient retry must wait two seconds');
  assert.equal(directServer.api.calculateLogRetryDelay(new Error('Failed to fetch'),9),300000,
    'transient retries must be capped at five minutes');
  assert.equal(directServer.api.calculateLogRetryDelay(new Error('Серверный метод не разрешён.'),1),null,
    'permanent errors must not schedule an automatic retry');

  // A hidden page, offline browser, or disconnected bridge must not send requests.
  const hiddenPage = makeContext({visibilityState:'hidden'});
  hiddenPage.api.persistLogOutboxEntry(event);
  await hiddenPage.api.drainLogOutbox(true);
  assert.equal(hiddenPage.calls.length,0,'a hidden page must leave the event in localStorage');
  hiddenPage.document.visibilityState = 'visible';
  hiddenPage.api.resumeLogOutboxDrain();
  assert.equal(hiddenPage.calls.length,1,'returning to the page must resume the queue');

  const offlinePage = makeContext({online:false});
  offlinePage.api.persistLogOutboxEntry(event);
  await offlinePage.api.drainLogOutbox(true);
  assert.equal(offlinePage.calls.length,0,'an offline browser must not send a request');

  const disconnectedPage = makeContext({bridgeConnected:false});
  disconnectedPage.api.persistLogOutboxEntry(event);
  await disconnectedPage.api.drainLogOutbox(true);
  assert.equal(disconnectedPage.calls.length,0,'a disconnected bridge must not receive a journal request');

  // A permanent server error blocks repeated attempts in this page session.
  const blockedPage = makeContext({
    failures:['Серверный метод не разрешён.'],
    replies:[{ok:true,eventId:'stable-event-1'}]
  });
  blockedPage.api.persistLogOutboxEntry(event);
  await blockedPage.api.drainLogOutbox(true);
  assert.equal(blockedPage.calls.length,1,'the permanent error must be attempted once');
  assert.equal(blockedPage.timers.length,0,'a permanent error must not create a retry timer');
  await blockedPage.api.drainLogOutbox(true);
  assert.equal(blockedPage.calls.length,1,'repeated drain requests must not retry a blocked event');
  blockedPage.api.resumeLogOutboxDrain();
  await blockedPage.api.drainLogOutbox(true);
  assert.equal(blockedPage.calls.length,2,'a reconnect/resume event must allow one new attempt');
  assert.equal(blockedPage.api.getLogOutboxEntries().length,0,'the event is removed after the resumed request is acknowledged');

  // A page reload creates a new JS context and sees the same localStorage entry.
  // An ambiguous/missing server reply must leave it queued with the same ID.
  const newServer = makeContext({replies:[
    undefined,
    {ok:true,eventId:'another-event'},
    {ok:true,eventId:'stable-event-1'}
  ]});
  newServer.api.persistLogOutboxEntry(event);
  await newServer.api.drainLogOutbox(true);
  assert.equal(newServer.calls.length,1);
  assert.deepEqual(Array.from(newServer.calls[0]),['session-1','Нажал: Тест','stable-event-1']);
  assert.equal(newServer.api.getLogOutboxEntries().length,1,'missing acknowledgement must not remove the event');

  await newServer.api.drainLogOutbox(true);
  assert.equal(newServer.calls.length,2,'the same event must be retried after an ambiguous reply');
  assert.deepEqual(Array.from(newServer.calls[1]),['session-1','Нажал: Тест','stable-event-1']);
  assert.equal(newServer.api.getLogOutboxEntries().length,1,'an acknowledgement with another eventId must not remove the event');

  await newServer.api.drainLogOutbox(true);
  assert.equal(newServer.calls.length,3,'the same event must be retried after an eventId mismatch');
  assert.deepEqual(Array.from(newServer.calls[2]),['session-1','Нажал: Тест','stable-event-1']);
  assert.equal(newServer.api.getLogOutboxEntries().length,0,'only an acknowledgement for the same eventId may remove the event');
  assert.equal(newServer.diagnostics.length,1,'successful server acknowledgement must appear in diagnostics');
  assert.equal(newServer.diagnostics[0][0],'[DBV6_LOG] Сервер подтвердил событие журнала:');
});

test('server journal stores event IDs permanently and returns explicit acknowledgements', () => {
  const source = read('google-apps-script/Code.gs');
  const config = read('google-apps-script/Config.gs');
  const serverBridge = read('google-apps-script/LocalShellBridge.html');
  const clientBridge = read('github/static-shell/bridge-client.js');
  const appSource = read('github/static-shell/app.js');

  assert.match(config,/SPREADSHEET_URL:\s*'https:\/\/docs\.google\.com\/spreadsheets\/d\/1PITVXQ48g0hwtx4YSWB7OOy37zvujj9hhts-7eGR1aQ\/edit\?gid=956439972#gid=956439972'/,
    'server-side reads and logs must use the active DBVv6 spreadsheet');
  assert.doesNotMatch(config,/1-TCrnFVy6mFtbGcYgLPrUKfgorYSMSCJDhKNF22p4Ro/,
    'the deleted spreadsheet must not remain in the active configuration');
  assert.match(config,/EVENT_ID_COLUMN:\s*'ID события'/);
  assert.match(config,/'Дата рождения'/);
  assert.doesNotMatch(config,/'Пароль'/);
  assert.match(config,/'Администратор',\s*'ID события'/);
  assert.match(source,/sheet\.hideColumns\(eventIdColumn\)/);
  assert.match(source,/function isLogEventProcessed_\(sheet, rowIndex, eventId\)/);
  assert.match(source,/splitLogLines\(sheet\.getRange\(rowIndex,columnIndex \+ 1\)\.getValue\(\)\)/);
  assert.match(source,/range\.setRichTextValues\(\[richTextValues\]\)/);
  assert.match(source,/function createLogWriteAck_\(eventId, duplicate = false\)/);
  assert.match(source,/function logPageOpen\(payload = \{\}, sessionId = '', addInitialEvent = true, eventId = ''\)/);
  assert.doesNotMatch(source,/function getJournalProtocolVersion/);
  assert.doesNotMatch(source,/JOURNAL_PROTOCOL_DIAGNOSTICS_PREFIX_|saveJournalProtocolDiagnostic_|getLastJournalProtocolDiagnostics_/);
  const menuSource = read('google-apps-script/Menu.gs');
  assert.doesNotMatch(menuSource,/Показать диагностику связи|showLastJournalProtocolDiagnostics/);
  assert.doesNotMatch(appSource,/getJournalProtocolVersion|buildLogProtocolDiagnostics|ensureLogServerProtocol/);
  assert.doesNotMatch(serverBridge,/getJournalProtocolVersion/);
  assert.doesNotMatch(clientBridge,/getJournalProtocolVersion/);
  assert.doesNotMatch(source,/function getJournalProtocolVersion/);
  assert.match(source,/function logOperation\(payload = \{\}, eventId = ''\)/);
  assert.match(source,/function upsertLogOperationInRow_\(sheet, rowIndex, payload = \{\}, requestEventId = ''\)/);
  assert.match(source,/formatClientLogDateTime_\(payload\.occurredAt\)/);
  assert.match(source,/findLogOperationMarker_\(linesByColumn\[idColumnIndex\], operationId\)/);
  assert.match(source,/revision <= existing\.revision/);
  assert.doesNotMatch(source,/rememberLogEvent_|getLogEventCacheKey_/);

  for (const name of ['logUserAction','logSessionResult','logLocalData','logPageOpen','updateSessionLogIp','logAuthAttempt']) {
    const start = source.indexOf('function ' + name + '(');
    assert.notEqual(start,-1,name + ' must exist');
    const end = source.indexOf(String.fromCharCode(10) + '}',start);
    assert.notEqual(end,-1,name + ' must have a closing brace');
    const block = source.slice(start,end + 2);
    assert.equal(block.includes('tryLock(LOG_CONFIG.lockWaitMs)'),false,name + ' must not silently drop an event when busy');
  }

  assert.match(appSource,/logUserActionClient\('Открыл сайт', LOG_SESSION_ID\)/,
    'site opening must be queued immediately by the static shell');
  assert.match(appSource,/enqueueLog\('logOperation', \[payload\], false, eventId\)/);
  assert.match(appSource,/result\.ok === true && result\.eventId === entry\.eventId/,
    'client must accept only the acknowledgement for the exact eventId');
  assert.match(appSource,/\[DBV6_LOG\] Сервер подтвердил событие журнала:/,
    'successful journal writes must produce a safe diagnostic');

  for (const name of ['logUserAction','logSessionResult','logLocalData']) {
    const start = source.indexOf('function ' + name + '(');
    const end = source.indexOf(String.fromCharCode(10) + '}',start);
    const block = source.slice(start,end + 2);
    assert.match(block,/return createLogWriteAck_\(eventId\)/,
      name + ' must return a protocol acknowledgement when sessionId is empty');
  }

  assert.doesNotMatch(serverBridge,/getJournalProtocolVersion/);
  assert.match(serverBridge,/logOperation:\s*\(runner, args\)\s*=>\s*runner\.logOperation\(\.\.\.args\)/);
  assert.match(clientBridge,/'logOperation'/);
  assert.doesNotMatch(clientBridge,/'getJournalProtocolVersion'/);
  assert.match(clientBridge,/dbv6:bridge-connected/);
});

test('operation journal records upload phases and attendance values in the same operation', () => {
  const appSource = read('github/static-shell/app.js');
  assert.match(appSource,/logLocalDataClient\('Выбран файл: «' \+ selectedFileName \+ '»', authSnapshot\.logSessionId, uploadLogOperation\)/);
  assert.match(appSource,/recordUploadLogResult\('Выбор файла отменён'\)/);
  assert.match(appSource,/function getAttendanceDraftLogText\(\)/);
  assert.match(appSource,/ATTENDANCE_DRAFT_LOG_DEBOUNCE_MS/);
  assert.match(appSource,/Нажал кнопку «Заполнить форму»/);
  assert.match(appSource,/writeFormLogResult\(values\.join\(', '\)\)/);
  assert.match(appSource,/\.join\(', '\)/);
});

test('initial static shell uses the current title and preloads a same-origin background', () => {
  const html = read('github/static-shell/index.html');
  const bridge = read('github/static-shell/bridge-client.js');

  assert.ok(html.includes('<title>ДБВv6</title>'));
  assert.equal(html.includes('ДБВv5'), false);
  assert.ok(html.includes('rel="preload" as="image" href="./assets/background-water.webp"'));
  assert.ok(html.includes('--app-bg-image: url("./assets/background-water.webp")'));
  assert.equal(
    html.includes('raw.githubusercontent.com/Vld02/DBVv6/main/github/assets/background-water.png'),
    false
  );
  assert.equal(bridge.includes('ДБВv5'), false);

  const converter = read('.github/scripts/convert_background.py');
  assert.ok(converter.includes('format="WEBP"'));
  assert.ok(converter.includes('quality=QUALITY'));
});

test('static fallback configuration contains current DBVv6 labels and public links', () => {
  const window = {};
  vm.runInNewContext(read('github/static-shell/client-config.js'), { window }, {
    filename: 'github/static-shell/client-config.js'
  });

  const config = window.DBV6_STATIC_CONFIG;
  assert.equal(config.app.title, 'ДБВv6');
  assert.equal(config.app.sectionNames.docs, 'ДБВv6 Документы');
  assert.equal(config.app.sectionNames.attendance, 'ДБВv6 Посещаемость');
  assert.equal(config.app.sectionNames.gear, 'ДБВv6 Снаряжение');

  assert.equal(
    config.client.urls.attendanceTable,
    'https://docs.google.com/spreadsheets/d/e/2PACX-1vQAnNOAevcu7f79FGp8ol6XHXki2BUa_zXnujvbk-g3EzvQBXkVqFuK-SKMTfDHhMlRikuu220nf77D/pubhtml?gid=866330013&single=true&widget=true&headers=false'
  );
  assert.equal(
    config.client.urls.attendanceForm,
    'https://docs.google.com/forms/d/e/1FAIpQLSdGwQQhPaY3wXjT90TX2daQx7U-mjnfkoL_7VZ9nJ8NUqbKtw/viewform?entry.286976530'
  );
  assert.equal(
    config.client.urls.trainingSheet,
    'https://docs.google.com/spreadsheets/d/1K1TtjIL2retzFoXBlQaePKbeKIEkMZZedZX-Ans4VjY/edit?usp=sharing'
  );
  assert.equal(JSON.stringify(config).includes('ДБВv5'), false);
});

function createBridgeEnvironment() {
  const windowListeners = new Map();
  const postedMessages = [];
  const timers = new Map();
  let nextTimerId = 0;
  let iframe = null;
  let id = 0;

  function setFakeTimeout(callback, ms) {
    const timerId = ++nextTimerId;
    timers.set(timerId, { callback, ms });
    return timerId;
  }

  function clearFakeTimeout(timerId) {
    timers.delete(timerId);
  }

  const fakeWindow = {
    crypto: { randomUUID: () => 'request-' + (++id) },
    setTimeout: setFakeTimeout,
    clearTimeout: clearFakeTimeout,
    addEventListener(type, callback) {
      const callbacks = windowListeners.get(type) || [];
      callbacks.push(callback);
      windowListeners.set(type, callbacks);
    },
    removeEventListener(type, callback) {
      const callbacks = windowListeners.get(type) || [];
      windowListeners.set(type, callbacks.filter(item => item !== callback));
    },
    dispatchEvent(event) {
      if (!event || !event.type) return;
      for (const callback of windowListeners.get(event.type) || []) callback(event);
    },
    google: {}
  };

  const fakeDocument = {
    createElement(tagName) {
      return {
        tagName: String(tagName).toUpperCase(),
        style: {},
        listeners: new Map(),
        isConnected: false,
        addEventListener(type, callback) {
          this.listeners.set(type, callback);
        },
        setAttribute() {},
        remove() {
          this.isConnected = false;
        }
      };
    },
    body: {
      appendChild(element) {
        iframe = element;
        element.isConnected = true;
      }
    }
  };

  const context = {
    window: fakeWindow,
    document: fakeDocument,
    URL,
    Map,
    Set,
    Promise,
    Error,
    Object,
    Array,
    String,
    Math,
    Date,
    JSON,
    Number,
    Boolean,
    RegExp,
    Uint8Array,
    HTMLFormElement: class HTMLFormElement {},
    FileReader: class FileReader {},
    CustomEvent: class CustomEvent { constructor(type) { this.type = type; } },
    console,
    setTimeout,
    clearTimeout
  };

  vm.runInNewContext(read('github/static-shell/bridge-client.js'), context, {
    filename: 'github/static-shell/bridge-client.js'
  });

  return {
    window: fakeWindow,
    get iframe() { return iframe; },
    postedMessages,
    dispatchMessage(event) {
      for (const callback of windowListeners.get('message') || []) callback(event);
    },
    runTimer(ms) {
      const entry = [...timers.entries()].find(([, timer]) => timer.ms === ms);
      if (!entry) throw new Error('Не найден таймер ' + ms + ' мс');
      timers.delete(entry[0]);
      entry[1].callback();
    },
    hasTimer(ms) {
      return [...timers.values()].some(timer => timer.ms === ms);
    },
    createSource() {
      return {
        postMessage(message, origin) {
          postedMessages.push({ message, origin });
        }
      };
    }
  };
}

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function delay(ms = 0) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function createServiceWorkerEnvironment() {
  const listeners = new Map();
  const cachedAssets = [];
  const fetchedUrls = [];
  const deletedCaches = [];
  const openedCacheNames = [];
  const matchedCacheUrls = [];
  const redirects = [];
  let existingCaches = [];
  let clientsClaimed = false;
  const cache = {
    addAll(urls) {
      cachedAssets.push(...urls);
      return Promise.resolve();
    },
    put() {
      return Promise.resolve();
    }
  };
  const self = {
    location: { origin: 'https://vld02.github.io' },
    registration: { scope: 'https://vld02.github.io/DBVv6/' },
    clients: {
      claim() {
        clientsClaimed = true;
        return Promise.resolve();
      }
    },
    skipWaiting: () => Promise.resolve(),
    addEventListener(type, callback) {
      listeners.set(type, callback);
    }
  };
  const context = {
    self,
    URL,
    Set,
    Promise,
    caches: {
      open: name => {
        openedCacheNames.push(name);
        return Promise.resolve(cache);
      },
      match: url => {
        matchedCacheUrls.push(typeof url === 'string' ? url : url.url);
        return Promise.resolve({ cached: true });
      },
      keys: () => Promise.resolve(existingCaches.slice()),
      delete: key => {
        deletedCaches.push(key);
        return Promise.resolve(true);
      }
    },
    Response: {
      redirect(url, status) {
        redirects.push({ url: String(url), status });
        return { redirected: true, url: String(url), status };
      }
    },
    fetch: async request => {
      fetchedUrls.push(typeof request === 'string' ? request : request.url);
      return { ok: true, clone() { return this; } };
    }
  };

  vm.runInNewContext(read('github/static-shell/sw.js'), context, {
    filename: 'github/static-shell/sw.js'
  });

  return {
    cachedAssets,
    fetchedUrls,
    deletedCaches,
    openedCacheNames,
    matchedCacheUrls,
    redirects,
    get clientsClaimed() { return clientsClaimed; },
    async install() {
      const waits = [];
      listeners.get('install')({ waitUntil: promise => waits.push(promise) });
      await Promise.all(waits);
    },
    async activate(cacheKeys) {
      existingCaches = cacheKeys.slice();
      const waits = [];
      listeners.get('activate')({ waitUntil: promise => waits.push(promise) });
      await Promise.all(waits);
    },
    async fetchRequest(url, mode = 'cors') {
      const waits = [];
      let responsePromise = null;
      listeners.get('fetch')({
        request: { method: 'GET', url, mode },
        waitUntil: promise => waits.push(promise),
        respondWith: promise => { responsePromise = promise; }
      });
      await Promise.all(waits);
      if (responsePromise) await responsePromise;
      return Boolean(responsePromise);
    }
  };
}

test('service worker caches only the exact static shell files', async () => {
  const env = createServiceWorkerEnvironment();
  await env.install();

  assert.deepEqual(Array.from(env.openedCacheNames), ['dbv6-static-shell-v6']);
  assert.deepEqual(Array.from(env.cachedAssets), [
    './index.html',
    './client-config.js',
    './bootstrap.js',
    './bridge-client.js',
    './edit-rules.js',
    './app.js',
    './assets/background-water.webp',
    './sw.js'
  ]);

  const trailingSlashNavigationHandled = await env.fetchRequest(
    'https://vld02.github.io/DBVv6/',
    'navigate'
  );
  const indexNavigationHandled = await env.fetchRequest(
    'https://vld02.github.io/DBVv6/index.html',
    'navigate'
  );
  const queryNavigationHandled = await env.fetchRequest(
    'https://vld02.github.io/DBVv6/?source=shortcut',
    'navigate'
  );
  const nestedNavigationHandled = await env.fetchRequest(
    'https://vld02.github.io/DBVv6/unknown-route',
    'navigate'
  );
  const shellAssetHandled = await env.fetchRequest(
    'https://vld02.github.io/DBVv6/app.js'
  );
  const backgroundAssetHandled = await env.fetchRequest(
    'https://vld02.github.io/DBVv6/assets/background-water.webp'
  );
  const legacyNavigationHandled = await env.fetchRequest(
    'https://vld02.github.io/DBVv6/static-shell/',
    'navigate'
  );
  const unknownSameOriginHandled = await env.fetchRequest(
    'https://vld02.github.io/DBVv6/user-data.json'
  );
  const queryUrlHandled = await env.fetchRequest(
    'https://vld02.github.io/DBVv6/app.js?user=example'
  );
  const appsScriptHandled = await env.fetchRequest(
    'https://script.google.com/macros/s/test/exec?view=publicConfig'
  );

  assert.equal(trailingSlashNavigationHandled, true);
  assert.equal(indexNavigationHandled, true);
  assert.ok(
    env.matchedCacheUrls.includes('https://vld02.github.io/DBVv6/index.html'),
    'navigation must read the precached index.html regardless of the address format'
  );
  assert.equal(queryNavigationHandled, true, 'query navigation must still load the cached shell without caching the query URL');
  assert.equal(nestedNavigationHandled, true, 'navigation inside the shell scope must use the cached index');
  assert.equal(shellAssetHandled, true);
  assert.equal(backgroundAssetHandled, true, 'the same-origin background must be handled by the service worker');
  assert.equal(legacyNavigationHandled, true);
  assert.deepEqual(Array.from(env.redirects), [
    { url: 'https://vld02.github.io/DBVv6/', status: 302 }
  ]);
  assert.equal(unknownSameOriginHandled, false);
  assert.equal(queryUrlHandled, false);
  assert.equal(appsScriptHandled, false);
  assert.equal(env.fetchedUrls.includes('https://script.google.com/macros/s/test/exec?view=publicConfig'), false);
});

test('service worker activation removes stale shell caches and claims clients', async () => {
  const env = createServiceWorkerEnvironment();
  await env.activate([
    'dbv6-static-shell-v0',
    'dbv6-static-shell-v1',
    'dbv6-static-shell-v2',
    'dbv6-static-shell-v3',
    'dbv6-static-shell-v4',
    'unrelated-cache'
  ]);

  assert.deepEqual(Array.from(env.deletedCaches), [
    'dbv6-static-shell-v0',
    'dbv6-static-shell-v1',
    'dbv6-static-shell-v2',
    'dbv6-static-shell-v3',
    'dbv6-static-shell-v4'
  ]);
  assert.equal(env.clientsClaimed, true);
});

test('bridge queues a server call until iframe handshake and routes its response', async () => {
  const env = createBridgeEnvironment();
  const source = env.createSource();
  const connected = env.window.DBV6Bridge.connect(
    'https://script.google.com/macros/s/test-deployment/exec'
  );

  const resultPromise = new Promise((resolve, reject) => {
    env.window.google.script.run
      .withSuccessHandler(resolve)
      .withFailureHandler(reject)
      .getTrainingHistory();
  });

  assert.equal(env.postedMessages.length, 0, 'request must wait for the handshake');
  const nonce = new URL(env.iframe.src).searchParams.get('bridgeNonce');

  env.dispatchMessage({
    origin: 'https://script.google.com',
    source,
    data: {
      channel: 'DBV6_STATIC_SHELL_BRIDGE',
      type: 'ready',
      nonce
    }
  });

  await connected;
  assert.equal(env.window.DBV6Bridge.isConnected(), true);
  assert.equal(env.postedMessages.length, 1);

  const sent = env.postedMessages[0];
  assert.equal(sent.message.method, 'getTrainingHistory');
  assert.equal(sent.origin, 'https://script.google.com');

  env.dispatchMessage({
    origin: 'https://script.google.com',
    source,
    data: {
      channel: 'DBV6_STATIC_SHELL_BRIDGE',
      type: 'result',
      nonce,
      requestId: sent.message.requestId,
      result: [{ date: '06.12.2026' }]
    }
  });

  const result = await resultPromise;
  assert.equal(result.length, 1);
  assert.equal(result[0].date, '06.12.2026');
});

test('bridge reconnect signal fires on a missing server response without replaying the operation', async () => {
  const env = createBridgeEnvironment();
  const source = env.createSource();
  let disconnectedEvents = 0;
  const failures = [];

  env.window.addEventListener('dbv6:bridge-disconnected', () => {
    disconnectedEvents += 1;
  });

  const connected = env.window.DBV6Bridge.connect(
    'https://script.google.com/macros/s/test-deployment/exec'
  );
  const nonce = new URL(env.iframe.src).searchParams.get('bridgeNonce');

  env.dispatchMessage({
    origin: 'https://script.google.com',
    source,
    data: {
      channel: 'DBV6_STATIC_SHELL_BRIDGE',
      type: 'ready',
      nonce
    }
  });
  await connected;

  env.window.google.script.run
    .withFailureHandler(error => failures.push(error))
    .updateResultCell({ field: 'test', value: 'synthetic' });

  assert.equal(env.postedMessages.length, 1);
  assert.ok(env.hasTimer(90000), 'the server response timeout should be active');

  env.runTimer(90000);
  await delay();

  assert.equal(failures.length, 1, 'the ambiguous operation must fail once');
  assert.match(failures[0].message, /Операции не повторяются автоматически/);
  assert.equal(env.postedMessages.length, 1, 'the operation must not be replayed');
  assert.equal(env.window.DBV6Bridge.isConnected(), false);
  assert.equal(disconnectedEvents, 1, 'bootstrap must receive a reconnect signal');
});

test('bridge rejects queued operations when the handshake times out', async () => {
  const timers = new Map();
  let nextTimerId = 0;
  let iframe = null;
  const listeners = new Map();
  const failures = [];

  const fakeWindow = {
    crypto: { randomUUID: () => 'timeout-' + (++nextTimerId) },
    setTimeout(callback, ms) {
      const id = ++nextTimerId;
      timers.set(id, { callback, ms });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    addEventListener(type, callback) {
      const callbacks = listeners.get(type) || [];
      callbacks.push(callback);
      listeners.set(type, callbacks);
    },
    removeEventListener(type, callback) {
      listeners.set(type, (listeners.get(type) || []).filter(item => item !== callback));
    },
    dispatchEvent() {},
    google: {}
  };
  const fakeDocument = {
    createElement() {
      return {
        style: {},
        isConnected: false,
        addEventListener() {},
        setAttribute() {},
        remove() { this.isConnected = false; }
      };
    },
    body: {
      appendChild(element) {
        iframe = element;
        element.isConnected = true;
      }
    }
  };

  vm.runInNewContext(read('github/static-shell/bridge-client.js'), {
    window: fakeWindow,
    document: fakeDocument,
    URL,
    Map,
    Set,
    Promise,
    Error,
    Object,
    Array,
    String,
    Math,
    Date,
    JSON,
    Number,
    Boolean,
    RegExp,
    Uint8Array,
    HTMLFormElement: class HTMLFormElement {},
    FileReader: class FileReader {},
    CustomEvent: class CustomEvent { constructor(type) { this.type = type; } },
    console
  }, { filename: 'github/static-shell/bridge-client.js' });

  const connected = fakeWindow.DBV6Bridge.connect(
    'https://script.google.com/macros/s/test-deployment/exec'
  );
  const connectionOutcome = connected.then(
    () => null,
    error => error
  );

  fakeWindow.google.script.run
    .withFailureHandler(error => failures.push(error))
    .getTrainingHistory();

  const handshakeTimer = [...timers.entries()].find(([, timer]) => timer.ms === 20000);
  assert.ok(handshakeTimer, 'handshake timeout must be registered');
  timers.delete(handshakeTimer[0]);
  handshakeTimer[1].callback();

  const connectionError = await connectionOutcome;
  await delay();
  assert.ok(connectionError instanceof Error ||
    (connectionError && connectionError.name === 'TimeoutError'));
  assert.equal(iframe.isConnected, false);
  assert.equal(failures.length, 1);
  assert.match(failures[0].message, /Failed to fetch/);
  assert.equal(fakeWindow.DBV6Bridge.isConnected(), false);
});

function createBootstrapEnvironment() {
  const elements = new Map();
  const eventListeners = new Map();
  const scripts = [];
  const bootstrapOrder = [];
  const connectionAttempts = [];
  const storage = new Map();
  const scheduledTimers = new Map();
  let nextTimerId = 0;

  function setFakeTimeout(callback, ms) {
    const timerId = ++nextTimerId;
    scheduledTimers.set(timerId, { callback, ms });
    return timerId;
  }

  function clearFakeTimeout(timerId) {
    scheduledTimers.delete(timerId);
  }

  class MockElement {
    constructor(tagName = 'div') {
      this.tagName = String(tagName).toUpperCase();
      this.children = [];
      this.listeners = new Map();
      this.style = { setProperty() {} };
      this.classList = { toggle() {}, add() {}, remove() {} };
      this.dataset = {};
      this.value = '';
      this.isConnected = true;
      this.disabled = false;
    }
    appendChild(child) {
      child.parentNode = this;
      child.isConnected = true;
      this.children.push(child);
      if (child.id) elements.set(child.id, child);
      return child;
    }
    addEventListener(type, callback) {
      const callbacks = this.listeners.get(type) || [];
      callbacks.push(callback);
      this.listeners.set(type, callbacks);
    }
    setAttribute() {}
    remove() {
      this.isConnected = false;
      if (this.parentNode) {
        this.parentNode.children = this.parentNode.children.filter(item => item !== this);
      }
      if (this.id) elements.delete(this.id);
      for (const child of this.children) {
        child.isConnected = false;
        if (child.id) elements.delete(child.id);
      }
    }
    click() {
      for (const callback of this.listeners.get('click') || []) callback({ target: this });
    }
  }

  for (const id of ['login', 'password', 'snils', 'toastContainer', 'appThemeColor', 'trainingVisibleCountInput']) {
    elements.set(id, new MockElement(id === 'toastContainer' ? 'div' : 'input'));
  }
  const root = new MockElement('html');
  root.clientWidth = 1200;

  const document = {
    title: '',
    documentElement: root,
    head: new MockElement('head'),
    body: new MockElement('body'),
    readyState: 'complete',
    createElement: tagName => new MockElement(tagName),
    getElementById: id => elements.get(id) || null,
    querySelectorAll: () => []
  };

  document.head.appendChild = element => {
    element.parentNode = document.head;
    element.isConnected = true;
    scripts.push(element.src);
    setTimeout(() => {
      if (typeof element.onerror === 'function') element.onerror(new Error('offline'));
    }, 0);
  };
  document.body.appendChild = element => {
    element.parentNode = document.body;
    element.isConnected = true;
    scripts.push(element.src);
    bootstrapOrder.push('script:' + element.src);
    if (element.src === './edit-rules.js' || element.src === './app.js') {
      setTimeout(() => {
        if (typeof element.onload === 'function') element.onload();
      }, 0);
    }
  };

  const bridge = {
    connect() {
      const deferred = createDeferred();
      connectionAttempts.push(deferred);
      return deferred.promise;
    },
    isConnected: () => false,
    disconnect() {}
  };

  const window = {
    DBV6_STATIC_CONFIG: {
      version: 1,
      app: { title: 'ДБВv6', themeColor: '#179bcf', iconUrls: {}, sectionNames: {} },
      client: {
        storageKeys: {},
        timings: {},
        urls: {},
        ui: {},
        responsive: null,
        documentSections: { groups: {} }
      }
    },
    DBV6Bridge: bridge,
    matchMedia: () => ({ matches: true, addEventListener() {} }),
    setTimeout: setFakeTimeout,
    clearTimeout: clearFakeTimeout,
    addEventListener(type, callback) {
      const callbacks = eventListeners.get(type) || [];
      callbacks.push(callback);
      eventListeners.set(type, callbacks);
    },
    dispatchEvent() {}
  };

  const context = {
    window,
    document,
    navigator: {
      serviceWorker: {
        register: () => {
          bootstrapOrder.push('register-service-worker');
          return Promise.resolve({ active: { state: 'activated' } });
        },
        ready: Promise.resolve({ active: { state: 'activated' } })
      }
    },
    location: { protocol: 'https:' },
    localStorage: {
      getItem: key => storage.has(key) ? storage.get(key) : null,
      setItem: (key, value) => storage.set(key, String(value))
    },
    URL,
    Promise,
    Error,
    Object,
    Array,
    String,
    Math,
    Date,
    JSON,
    Number,
    Boolean,
    RegExp,
    CustomEvent: class CustomEvent { constructor(type) { this.type = type; } },
    setTimeout,
    clearTimeout,
    console
  };

  const bootstrapSource = read('github/static-shell/bootstrap.js').replace(
    "const APPS_SCRIPT_URL = '';",
    "const APPS_SCRIPT_URL = 'https://script.google.com/macros/s/test/exec';"
  );
  vm.runInNewContext(bootstrapSource, context, {
    filename: 'github/static-shell/bootstrap.js'
  });

  return {
    elements,
    scripts,
    bootstrapOrder,
    connectionAttempts,
    timerDelays() {
      return [...scheduledTimers.values()].map(timer => timer.ms).sort((a, b) => a - b);
    },
    runTimer(ms) {
      const entry = [...scheduledTimers.entries()].find(([, timer]) => timer.ms === ms);
      if (!entry) throw new Error('Не найден таймер переподключения ' + ms + ' мс');
      scheduledTimers.delete(entry[0]);
      entry[1].callback();
    },
    fire(type) {
      for (const callback of eventListeners.get(type) || []) callback({ type });
    }
  };
}

test('bootstrap retries forever with a short message and increasing capped intervals', async () => {
  const env = createBootstrapEnvironment();

  await delay(20);
  assert.ok(env.scripts.includes('./app.js'), 'app.js must load without waiting for the iframe handshake');
  assert.ok(env.scripts.includes('./edit-rules.js'), 'document rule handlers must load before app.js');
  assert.ok(env.scripts.indexOf('./edit-rules.js') < env.scripts.indexOf('./app.js'),
    'edit-rules.js must load before app.js');
  assert.ok(
    env.bootstrapOrder.indexOf('register-service-worker') <
      env.bootstrapOrder.indexOf('script:./app.js'),
    'Service Worker registration must start before app.js is loaded'
  );
  assert.equal(env.connectionAttempts.length, 1);

  env.connectionAttempts[0].reject(new Error('offline'));
  await delay(10);

  assert.equal(
    env.elements.get('staticShellConnectionErrorText')?.textContent,
    'Нет связи. Повторяем подключение…'
  );
  assert.equal(env.elements.has('staticShellConnectionRetry'), false);

  const retryDelays = [2000, 4000, 8000, 16000, 30000, 30000];
  for (let i = 0; i < retryDelays.length; i += 1) {
    assert.deepEqual(env.timerDelays(), [retryDelays[i]]);
    env.runTimer(retryDelays[i]);
    await delay(10);
    assert.equal(env.connectionAttempts.length, i + 2);

    if (i < retryDelays.length - 1) {
      env.connectionAttempts[i + 1].reject(new Error('still offline'));
      await delay(10);
    } else {
      env.connectionAttempts[i + 1].resolve();
      await delay(10);
    }
  }

  assert.equal(env.elements.has('staticShellConnectionError'), false);
  assert.deepEqual(env.timerDelays(), []);
});
test('bootstrap retries immediately when the browser comes back online', async () => {
  const env = createBootstrapEnvironment();

  await delay(20);
  env.connectionAttempts[0].reject(new Error('offline'));
  await delay(10);
  assert.deepEqual(env.timerDelays(), [2000]);

  env.fire('online');
  assert.deepEqual(env.timerDelays(), [0]);
  env.runTimer(0);
  await delay(10);

  assert.equal(env.connectionAttempts.length, 2, 'online event should start a new connection attempt immediately');
});
test('repeated offline and online events do not create parallel connection attempts', async () => {
  const env = createBootstrapEnvironment();

  await delay(20);
  env.connectionAttempts[0].reject(new Error('offline'));
  await delay(10);

  for (let i = 0; i < 10; i += 1) env.fire('offline');
  assert.deepEqual(env.timerDelays(), [2000]);

  for (let i = 0; i < 10; i += 1) env.fire('online');
  assert.deepEqual(env.timerDelays(), [0]);

  env.runTimer(0);
  await delay(10);
  assert.equal(env.connectionAttempts.length, 2);

  for (let i = 0; i < 10; i += 1) env.fire('online');
  assert.deepEqual(env.timerDelays(), [0]);

  env.runTimer(0);
  await delay(10);
  assert.equal(env.connectionAttempts.length, 2, 'ongoing handshake must not be duplicated');

  env.connectionAttempts[1].resolve();
  await delay(10);
  assert.deepEqual(env.timerDelays(), []);
});



function createWebAppEntryEnvironment() {
  const source = read('google-apps-script/Code.gs');
  const start = source.indexOf('function doGet(e) {');
  const endMarker = '\n}\n\n/**\n * Возвращает HTML-контент файла.';
  const end = source.indexOf(endMarker, start);
  assert.ok(start >= 0 && end >= 0, 'Code.gs должен содержать одну точку входа doGet');

  let requestedTemplate = null;
  let requestedHtmlFile = null;
  let pageTitle = null;
  let frameMode = null;
  let faviconUrl = null;
  const metaTags = [];
  let assignedBridgeNonce = null;
  const output = {
    setTitle(value) { pageTitle = value; return this; },
    setXFrameOptionsMode(value) { frameMode = value; return this; },
    addMetaTag(name, content) { metaTags.push([name, content]); return this; },
    setFaviconUrl(value) { faviconUrl = value; return this; }
  };

  const context = {
    APP_CONFIG: { APP_TITLE: 'ДБВv6' },
    WEBAPP_FAVICON_URL: 'https://example.test/favicon.png',
    HtmlService: {
      XFrameOptionsMode: { ALLOWALL: 'ALLOWALL' },
      createHtmlOutputFromFile(name) {
        requestedHtmlFile = name;
        return output;
      },
      createTemplateFromFile(name) {
        requestedTemplate = name;
        const template = {
          BRIDGE_NONCE: null,
          evaluate() { assignedBridgeNonce = this.BRIDGE_NONCE; return output; }
        };
        return template;
      }
    },
    ContentService: {
      createTextOutput(value) { return { kind: 'text', content: value }; }
    },
    createPublicClientConfigJsonpOutput_(callback) {
      return { kind: 'public-config', callback };
    }
  };

  vm.runInNewContext(source.slice(start, end + 2), context, {
    filename: 'google-apps-script/Code.gs#doGet'
  });

  return {
    invoke: parameters => context.doGet({ parameter: parameters || {} }),
    get requestedTemplate() { return requestedTemplate; },
    get requestedHtmlFile() { return requestedHtmlFile; },
    get pageTitle() { return pageTitle; },
    get frameMode() { return frameMode; },
    get faviconUrl() { return faviconUrl; },
    get metaTags() { return metaTags; },
    get assignedBridgeNonce() { return assignedBridgeNonce; }
  };
}

test('обычное открытие Apps Script показывает уведомление о новом адресе', () => {
  const env = createWebAppEntryEnvironment();
  env.invoke({});

  assert.equal(env.requestedHtmlFile, 'NewDomainNotice');
  assert.equal(env.requestedTemplate, null, 'статическое уведомление не должно обрабатываться как шаблон');
  assert.equal(env.pageTitle, 'Новый адрес приложения');
  assert.equal(env.frameMode, 'ALLOWALL');
});

test('старый параметр legacy больше не открывает прежний интерфейс', () => {
  const env = createWebAppEntryEnvironment();
  env.invoke({ view: 'legacy' });

  assert.equal(env.requestedHtmlFile, 'NewDomainNotice');
  assert.equal(env.requestedTemplate, null, 'статическое уведомление не должно обрабатываться как шаблон');
  assert.equal(env.pageTitle, 'Новый адрес приложения');
  assert.equal(env.frameMode, 'ALLOWALL');
  assert.equal(env.faviconUrl, null);
});

test('маршрут публичной конфигурации не попадает на уведомление', () => {
  const env = createWebAppEntryEnvironment();
  const result = env.invoke({
    view: 'publicConfig',
    callback: 'window.__DBV6_PUBLIC_CONFIG_test'
  });

  assert.equal(result.kind, 'public-config');
  assert.equal(result.callback, 'window.__DBV6_PUBLIC_CONFIG_test');
  assert.equal(env.requestedTemplate, null);
});

test('iframe bridge остаётся отдельным серверным маршрутом', () => {
  const env = createWebAppEntryEnvironment();
  env.invoke({
    view: 'localShellBridge',
    bridgeNonce: 'abcdefghijklmnopqrstuvwxyz123456'
  });

  assert.equal(env.requestedTemplate, 'LocalShellBridge');
  assert.equal(env.assignedBridgeNonce, 'abcdefghijklmnopqrstuvwxyz123456');
  assert.equal(env.pageTitle, 'ДБВv6 — серверный мост');
  assert.equal(env.frameMode, 'ALLOWALL');
});

test('iframe bridge по-прежнему отклоняет некорректный nonce', () => {
  const env = createWebAppEntryEnvironment();
  const result = env.invoke({
    view: 'localShellBridge',
    bridgeNonce: 'invalid'
  });

  assert.equal(result.content, 'Некорректный параметр соединения.');
  assert.equal(env.requestedTemplate, null);
});

test('уведомление содержит переход на новый адрес в верхнем окне браузера', () => {
  const notice = read('google-apps-script/NewDomainNotice.html');

  assert.match(notice, /Новый адрес приложения/);
  assert.match(notice, /Для продолжения работы перейдите по новой ссылке/);
  assert.ok(notice.includes('href="https://vld02.github.io/DBVv6/"'));
  assert.match(notice, />Перейти<\/a>/);
  assert.match(notice, /target="_top"/);
  assert.equal(notice.includes('Сохраните'), false);
  assert.equal(notice.includes('Google Apps Script продолжает'), false);
  assert.equal(notice.includes('Новый адрес приложения</p>'), false);
});
