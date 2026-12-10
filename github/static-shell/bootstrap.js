(() => {
  'use strict';

  const APPS_SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbxOAtF_2KzTs-0ped_0eipE7QjDt7Na4QNGcBafdslQVDNcQFcmw_A3ykHQhKlRwvN1tQ/exec';
  const PUBLIC_CONFIG_STORAGE_KEY = 'dbv6StaticShellPublicConfigV1';
  const STORAGE = {
    savedLogin: 'dbv6_savedLogin',
    savedDate: 'dbv6_savedDate',
    savedSnils: 'dbv6_savedSnils'
  };

  const dom = {
    login: document.getElementById('login'),
    password: document.getElementById('password'),
    snils: document.getElementById('snils'),
    toastContainer: document.getElementById('toastContainer')
  };

  function safeRead(key) {
    try { return localStorage.getItem(key) || ''; } catch (_) { return ''; }
  }

  function safeWrite(key, value) {
    try { localStorage.setItem(key, value); } catch (_) { /* Локальное хранилище может быть недоступно. */ }
  }

  function isValidPublicConfig(config) {
    return Boolean(config &&
      config.version === 1 &&
      config.app && typeof config.app === 'object' &&
      config.client && typeof config.client === 'object' &&
      config.client.storageKeys &&
      config.client.timings &&
      config.client.urls &&
      config.client.documentSections);
  }

  function readStartupConfig() {
    const fallback = window.DBV6_STATIC_CONFIG;
    const cachedText = safeRead(PUBLIC_CONFIG_STORAGE_KEY);

    if (cachedText) {
      try {
        const cached = JSON.parse(cachedText);
        if (isValidPublicConfig(cached)) return cached;
      } catch (_) {}
    }

    if (isValidPublicConfig(fallback)) return fallback;
    throw new Error('Не найдена локальная конфигурация интерфейса ДБВv6.');
  }

  function applyPublicConfigToDocument(config) {
    const app = config.app;
    const client = config.client;

    window.APP_PUBLIC_CONFIG = app;
    window.CLIENT_CONFIG = client;
    document.title = app.title || 'ДБВv6';

    const themeMeta = document.getElementById('appThemeColor');
    if (themeMeta && app.themeColor) themeMeta.content = app.themeColor;

    const iconBindings = [
      ['appIcon32', app.iconUrls && app.iconUrls.icon32],
      ['appIcon72', app.iconUrls && app.iconUrls.icon72],
      ['appIcon192', app.iconUrls && app.iconUrls.icon192],
      ['appIcon512', app.iconUrls && app.iconUrls.icon512],
      ['appAppleIcon180', app.iconUrls && app.iconUrls.icon192],
      ['appAppleIcon512', app.iconUrls && app.iconUrls.icon512]
    ];
    for (const [id, url] of iconBindings) {
      const link = document.getElementById(id);
      if (link && url) link.href = url;
    }

    for (const element of document.querySelectorAll('[data-app-section]')) {
      const key = element.dataset.appSection;
      const label = app.sectionNames && app.sectionNames[key];
      if (label) element.textContent = label;
    }

    const attendanceFrame = document.getElementById('attendanceTableIframe');
    if (attendanceFrame) {
      attendanceFrame.title = client.ui.attendanceIframeTitle || 'Таблица посещаемости';
      attendanceFrame.src = client.urls.attendanceTable || 'about:blank';
    }

    const visibleCount = document.getElementById('trainingVisibleCountInput');
    if (visibleCount && Number.isFinite(Number(client.ui.initialTrainingVisibleCount))) {
      visibleCount.value = String(client.ui.initialTrainingVisibleCount);
    }

    const root = document.documentElement;
    const responsive = client.responsive;
    if (responsive) {
      root.style.setProperty('--page-max-width', String(responsive.pageMaxWidth) + 'px');
      const hoverMedia = window.matchMedia && window.matchMedia('(hover: hover)');
      root.classList.toggle('supports-hover', Boolean(hoverMedia && hoverMedia.matches));

      const updateInterfaceScale = () => {
        const viewportWidth = root.clientWidth || window.innerWidth;
        const compactRange = responsive.compactModeWidth - responsive.compactMinViewportWidth;
        const compactProgress = Math.max(0, Math.min(1,
          (responsive.compactModeWidth - viewportWidth) / compactRange
        ));
        const scale = 1 - (1 - responsive.minimumInterfaceScale) * compactProgress;
        root.style.setProperty('--base-font-size', String(scale) + 'rem');
      };

      updateInterfaceScale();
      window.addEventListener('resize', updateInterfaceScale, { passive: true });
      if (hoverMedia && hoverMedia.addEventListener) {
        hoverMedia.addEventListener('change', event => {
          root.classList.toggle('supports-hover', event.matches);
        });
      }
    }
  }

  function restoreAndPersistEarlyInputs() {
    const values = [
      [dom.login, STORAGE.savedLogin],
      [dom.password, STORAGE.savedDate],
      [dom.snils, STORAGE.savedSnils]
    ];

    for (const [input, key] of values) {
      if (!input) continue;
      if (!input.value) input.value = safeRead(key);
      input.addEventListener('input', () => safeWrite(key, input.value));
    }
  }

  function requestPublicConfig(baseUrl) {
    return new Promise((resolve, reject) => {
      const callbackName = '__DBV6_PUBLIC_CONFIG_' +
        Date.now().toString(36) + '_' +
        Math.random().toString(36).slice(2, 10);
      let endpoint;

      try {
        endpoint = new URL(baseUrl);
      } catch (error) {
        reject(error);
        return;
      }

      const script = document.createElement('script');
      let finished = false;
      let timer = 0;

      function clearCallback() {
        try { delete window[callbackName]; }
        catch (_) { window[callbackName] = undefined; }
      }

      function finish(error, result) {
        if (finished) return;
        finished = true;
        window.clearTimeout(timer);
        script.remove();
        if (error && error.name === 'TimeoutError') {
          // Поздний JSONP-ответ всё ещё может выполнить callback после тайм-аута.
          // Оставляем одноразовую заглушку, которая безопасно удалит себя при вызове.
          window[callbackName] = () => clearCallback();
        } else {
          clearCallback();
        }
        if (error) reject(error);
        else resolve(result);
      }

      window[callbackName] = result => finish(null, result);
      endpoint.searchParams.set('view', 'publicConfig');
      endpoint.searchParams.set('callback', 'window.' + callbackName);

      script.async = true;
      script.src = endpoint.toString();
      script.onerror = () => finish(new Error('Не удалось загрузить публичную конфигурацию Apps Script.'));
      script.onload = () => {
        if (!finished) finish(new Error('Сервер не вернул публичную конфигурацию.'));
      };

      timer = window.setTimeout(() => {
        const error = new Error('Истекло время ожидания публичной конфигурации.');
        error.name = 'TimeoutError';
        finish(error);
      }, 12000);
      document.head.appendChild(script);
    });
  }

  async function refreshPublicConfigCache() {
    if (!APPS_SCRIPT_URL) return;
    try {
      const response = await requestPublicConfig(APPS_SCRIPT_URL);
      if (!response || response.ok !== true || !isValidPublicConfig(response.config)) return;
      safeWrite(PUBLIC_CONFIG_STORAGE_KEY, JSON.stringify(response.config));
    } catch (_) {
      // При отсутствии сети продолжает использоваться локальный снимок конфигурации.
    }
  }

  function loadScript(src, errorMessage) {
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = src;
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => {
        script.remove();
        reject(new Error(errorMessage));
      };
      document.body.appendChild(script);
    });
  }

  let bridgeClientPromise = null;
  let applicationScriptPromise = null;

  function loadBridgeClient() {
    if (window.DBV6Bridge) return Promise.resolve();
    if (bridgeClientPromise) return bridgeClientPromise;

    bridgeClientPromise = loadScript(
      './bridge-client.js',
      'Не удалось загрузить клиентский адаптер серверного моста.'
    ).catch(error => {
      bridgeClientPromise = null;
      throw error;
    });
    return bridgeClientPromise;
  }

  function loadApplicationScript() {
    if (applicationScriptPromise) return applicationScriptPromise;

    applicationScriptPromise = loadScript(
      './edit-rules.js',
      'Не удалось загрузить обработчики правил документов.'
    ).then(() => loadScript(
      './app.js',
      'Не удалось загрузить клиентский код приложения.'
    )).catch(error => {
      applicationScriptPromise = null;
      throw error;
    });
    return applicationScriptPromise;
  }

  function installUnavailableGoogleScriptRun() {
    window.google = window.google || {};
    window.google.script = window.google.script || {};

    const createRunner = handlers => new Proxy(Object.create(null), {
      get(_target, property) {
        if (property === 'withSuccessHandler') {
          return callback => createRunner({ ...handlers, successHandler: callback });
        }
        if (property === 'withFailureHandler') {
          return callback => createRunner({ ...handlers, failureHandler: callback });
        }
        if (property === 'withUserObject') {
          return userObject => createRunner({ ...handlers, userObject });
        }
        if (property === 'then' || property === 'catch' || property === 'finally') return undefined;
        if (typeof property !== 'string') return undefined;

        return () => window.setTimeout(() => {
          if (typeof handlers.failureHandler === 'function') {
            handlers.failureHandler(
              new Error('Серверный мост недоступен. Локальный интерфейс продолжает работать.'),
              handlers.userObject
            );
          }
        }, 0);
      }
    });

    try {
      Object.defineProperty(window.google.script, 'run', {
        configurable: true,
        enumerable: true,
        get: () => createRunner({})
      });
    } catch (_) {}
  }

  function showConnectionError(message = 'Нет связи. Повторяем подключение…') {
    if (!dom.toastContainer) return;

    let toast = document.getElementById('staticShellConnectionError');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'staticShellConnectionError';
      toast.className = 'toast error';
      toast.setAttribute('role', 'status');

      const text = document.createElement('div');
      text.id = 'staticShellConnectionErrorText';
      toast.appendChild(text);
      dom.toastContainer.appendChild(toast);
    }

    const text = document.getElementById('staticShellConnectionErrorText');
    if (text) text.textContent = message;
  }

  function removeConnectionError() {
    const toast = document.getElementById('staticShellConnectionError');
    if (toast) toast.remove();
  }

  function registerServiceWorker() {
    if ('serviceWorker' in navigator && location.protocol === 'https:') {
      return navigator.serviceWorker.register('./sw.js')
        .then(() => navigator.serviceWorker.ready)
        .catch(() => null);
    }
    return Promise.resolve(null);
  }

  let bridgeConnectionPromise = null;
  let bridgeConnectionAttempt = 0;
  let reconnectTimer = 0;
  let reconnectDelayMs = 2000;
  const MAX_RECONNECT_DELAY_MS = 30000;

  function scheduleReconnect(immediate = false) {
    if (!APPS_SCRIPT_URL) return;
    if (window.DBV6Bridge && window.DBV6Bridge.isConnected()) return;

    if (reconnectTimer) {
      if (!immediate) return;
      window.clearTimeout(reconnectTimer);
      reconnectTimer = 0;
    }

    const delay = immediate ? 0 : reconnectDelayMs;
    if (!immediate) {
      reconnectDelayMs = Math.min(MAX_RECONNECT_DELAY_MS, reconnectDelayMs * 2);
    }

    reconnectTimer = window.setTimeout(() => {
      reconnectTimer = 0;
      if (!window.DBV6Bridge || !window.DBV6Bridge.isConnected()) {
        connectToAppsScript();
      }
    }, delay);
  }

  function resetReconnectSchedule() {
    if (reconnectTimer) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = 0;
    }
    reconnectDelayMs = 2000;
  }

  async function connectToAppsScript() {
    if (!APPS_SCRIPT_URL) return false;
    if (bridgeConnectionPromise) return bridgeConnectionPromise;

    const attemptNumber = ++bridgeConnectionAttempt;
    const attempt = (async () => {
      let stage = 'загрузка клиентского адаптера';
      try {
        await loadBridgeClient();
        if (!window.DBV6Bridge) {
          throw new Error('Клиентский адаптер серверного моста не инициализировался.');
        }

        stage = 'установка iframe-соединения с Apps Script';
        await window.DBV6Bridge.connect(APPS_SCRIPT_URL);
        resetReconnectSchedule();
        removeConnectionError();
        refreshPublicConfigCache();
        window.dispatchEvent(new CustomEvent('dbv6:bridge-connected'));
        return true;
      } catch (error) {
        console.error('[DBV6_BRIDGE] Не удалось установить соединение с Apps Script.', {
          attempt: attemptNumber,
          stage,
          errorName: error && error.name ? String(error.name) : 'Error',
          errorMessage: error && error.message ? String(error.message) : String(error || 'Неизвестная ошибка'),
          browserOnline: navigator.onLine,
          timestamp: new Date().toISOString(),
          error
        });
        if (!window.DBV6Bridge) installUnavailableGoogleScriptRun();
        showConnectionError();
        scheduleReconnect();
        return false;
      }
    })();

    bridgeConnectionPromise = attempt;
    try {
      return await attempt;
    } finally {
      if (bridgeConnectionPromise === attempt) bridgeConnectionPromise = null;
    }
  }

  function registerConnectionRecovery() {
    window.addEventListener('offline', () => {
      showConnectionError();
      if (window.DBV6Bridge) {
        // Закрываем и готовое соединение, и незавершённый handshake.
        window.DBV6Bridge.disconnect('браузер сообщил об отсутствии сети');
      }
      scheduleReconnect();
    });

    window.addEventListener('online', () => {
      scheduleReconnect(true);
    });

    window.addEventListener('dbv6:bridge-disconnected', () => {
      showConnectionError();
      scheduleReconnect();
    });
  }

  async function initialize() {
    restoreAndPersistEarlyInputs();

    let initialConfig;
    try {
      initialConfig = readStartupConfig();
      applyPublicConfigToDocument(initialConfig);
    } catch (error) {
      showConnectionError(error.message);
      return;
    }

    // Регистрируем Service Worker как можно раньше, пока загружается интерфейс.
    // Инициализация продолжает выполняться параллельно с precache.
    const serviceWorkerReady = registerServiceWorker();

    if (!APPS_SCRIPT_URL) {
      installUnavailableGoogleScriptRun();
      showConnectionError('Сервер ДБВv6 ещё не подключён.');
      try {
        await loadApplicationScript();
      } catch (error) {
        showConnectionError(error && error.message ? error.message : String(error));
      }
      await serviceWorkerReady;
      return;
    }

    // Обновление публичного снимка не блокирует интерфейс и не требуется для офлайн-запуска.
    refreshPublicConfigCache();
    registerConnectionRecovery();

    try {
      // Сначала загружаем совместимый google.script.run. Сам iframe handshake
      // запускается отдельно и не блокирует загрузку основного интерфейса.
      await loadBridgeClient();
      connectToAppsScript();
    } catch (error) {
      installUnavailableGoogleScriptRun();
      showConnectionError();
      scheduleReconnect();
    }

    try {
      await loadApplicationScript();
    } catch (error) {
      showConnectionError(error && error.message ? error.message : String(error));
    }

    // К моменту завершения первичной инициализации оболочка уже должна
    // иметь активный Service Worker и готовый офлайн-кэш, если браузер позволил регистрацию.
    await serviceWorkerReady;
  }

  initialize();
})();
