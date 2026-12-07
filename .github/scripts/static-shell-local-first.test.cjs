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
  assert.ok(
    setErrorBlock.indexOf('logUserMessage(text, type, sessionId)') <
      setErrorBlock.indexOf('getUserFacingErrorMessage(text)'),
    'the full error must be logged before simplifying the visible message'
  );
  assert.ok(
    toastBlock.includes("logUserMessage(text, 'error')"),
    'toast diagnostics must keep the original error text'
  );
});
test('journal retries transient failures with the same event id', async () => {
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

  let calls = 0;
  const fakeRun = {
    withSuccessHandler(success) {
      return {
        withFailureHandler(failure) {
          return new Proxy({}, {
            get(_target, method) {
              return (...args) => {
                calls += 1;
                assert.equal(method, 'logUserAction');
                assert.equal(JSON.stringify(args), JSON.stringify(['session-1', 'Нажал: Тест', 'event-stable']));
                if (calls === 1) {
                  const error = new Error('LOG_LOCK_BUSY: lock is busy');
                  error.name = 'ScriptError';
                  failure(error);
                } else {
                  success(true);
                }
              };
            }
          });
        }
      };
    }
  };

  const sandbox = {
    google: { script: { run: fakeRun } },
    window: { setTimeout(callback) { callback(); return 1; } },
    console: { warn() {}, error() {} },
    Promise,
    Error,
    String,
    Math
  };
  const sourceText = [
    extractFunction('isRetryableLogError'),
    extractFunction('waitForLogRetry'),
    extractFunction('sendLogRequestWithRetry'),
    'sendLogRequestWithRetry;'
  ].join('\n');
  const sendLogRequestWithRetry = vm.runInNewContext(sourceText, sandbox);
  await sendLogRequestWithRetry('logUserAction', ['session-1', 'Нажал: Тест'], 'event-stable');

  assert.equal(calls, 2, 'a temporary lock failure must be retried once the server is ready');
});

test('server journal writes wait for the lock, confirm success, and support idempotent retries', () => {
  const source = read('google-apps-script/Code.gs');
  const config = read('google-apps-script/Config.gs');
  assert.match(config, /lockWaitMs:\s*10000/);
  assert.match(source, /function withLogLock_\(callback\)[\s\S]*?lock\.waitLock\(LOG_CONFIG\.lockWaitMs\)/);
  assert.match(source, /function isLogEventProcessed_\(eventId\)/);
  assert.match(source, /function rememberLogEvent_\(eventId\)/);
  assert.match(source, /function logUserAction\(sessionId, action, eventId = ''\)/);
  assert.match(source, /function logSessionResult\(sessionId, result, eventId = ''\)/);
  assert.match(source, /function logLocalData\(sessionId, localData, eventId = ''\)/);
  assert.match(source, /headerRange\.setNumberFormat\('@'\)\.setValues\(\[LOG_COLUMNS\]\)/);

  for (const name of ['logUserAction', 'logSessionResult', 'logLocalData', 'logPageOpen', 'updateSessionLogIp', 'logAuthAttempt']) {
    const start = source.indexOf('function ' + name + '(');
    assert.notEqual(start, -1, name + ' must exist');
    const end = source.indexOf(String.fromCharCode(10) + '}', start);
    assert.notEqual(end, -1, name + ' must have a closing brace');
    const block = source.slice(start, end + 2);
    assert.equal(block.includes('tryLock(LOG_CONFIG.lockWaitMs)'), false, name + ' must not silently drop an event when busy');
  }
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

  assert.deepEqual(Array.from(env.openedCacheNames), ['dbv6-static-shell-v1']);
  assert.deepEqual(Array.from(env.cachedAssets), [
    './index.html',
    './client-config.js',
    './bootstrap.js',
    './bridge-client.js',
    './app.js',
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
    'unrelated-cache'
  ]);

  assert.deepEqual(Array.from(env.deletedCaches), [
    'dbv6-static-shell-v0',
    'dbv6-static-shell-v2'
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
    if (element.src === './app.js') {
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
