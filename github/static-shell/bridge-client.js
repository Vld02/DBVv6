(() => {
  'use strict';

  const CHANNEL = 'DBV6_STATIC_SHELL_BRIDGE';
  const MAX_CONCURRENT_CALLS = 10;
  const MAX_QUEUED_CALLS = 250;

  const ALLOWED_METHODS = new Set([
    'checkLogin',
    'loadAthleteDirectoryForClient',
    'getJournalProtocolVersion',
    'logOperation',
    'logPageOpen',
    'logAuthAttempt',
    'updateSessionLogIp',
    'logUserAction',
    'logSessionResult',
    'logLocalData',
    'logSectionVisit',
    'getFieldSuggestions',
    'getDocumentAttachmentContent',
    'getAttachmentUploadRequestStatus',
    'updateResultCell',
    'getTrainingHistory',
    'findNames',
    'uploadDocumentAttachment'
  ]);

  const METHOD_TIMEOUTS = Object.freeze({
    checkLogin: 60000,
    loadAthleteDirectoryForClient: 90000,
    getJournalProtocolVersion: 10000,
    logOperation: 45000,
    getDocumentAttachmentContent: 90000,
    uploadDocumentAttachment: 180000,
    getAttachmentUploadRequestStatus: 60000,
    updateResultCell: 90000,
    getTrainingHistory: 90000,
    findNames: 60000,
    getFieldSuggestions: 60000,
    logPageOpen: 45000,
    logAuthAttempt: 45000,
    updateSessionLogIp: 45000,
    logUserAction: 45000,
    logSessionResult: 45000,
    logLocalData: 45000,
    logSectionVisit: 45000
  });

  let connection = null;
  let requestCounter = 0;
  let activeCalls = 0;
  const pending = new Map();
  const queue = [];

  function createError(message, name) {
    const error = new Error(String(message || 'Ошибка связи с сервером.'));
    error.name = name || 'Error';
    return error;
  }

  function isAppsScriptOrigin(origin) {
    try {
      const url = new URL(origin);
      const host = url.hostname.toLowerCase();
      return url.protocol === 'https:' &&
        (host === 'script.google.com' || host.endsWith('.googleusercontent.com'));
    } catch (_) {
      return false;
    }
  }

  function makeRequestId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
    requestCounter += 1;
    return 'dbv6_' + Date.now().toString(36) + '_' +
      requestCounter.toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  }

  function getTimeout(method) {
    return METHOD_TIMEOUTS[method] || 60000;
  }

  function readUploadForm(form) {
    return new Promise((resolve, reject) => {
      try {
        if (!(form instanceof HTMLFormElement)) {
          throw createError('Для загрузки файла требуется HTML-форма.', 'TypeError');
        }
        const fileInput = form.querySelector('input[type="file"][name="attachmentFile"]') ||
          form.querySelector('input[type="file"]');
        if (!fileInput || !fileInput.files || fileInput.files.length !== 1) {
          throw createError('Выберите один файл для прикрепления.', 'TypeError');
        }
        const file = fileInput.files[0];
        const payload = {};
        Array.from(form.elements)
          .filter(element => element.name && !element.disabled && element.type !== 'file')
          .forEach(element => {
            payload[String(element.name)] = String(element.value == null ? '' : element.value);
          });
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = String(reader.result || '');
          const separator = dataUrl.indexOf(',');
          if (separator < 0) {
            reject(createError('Не удалось прочитать содержимое выбранного файла.', 'FileReadError'));
            return;
          }
          payload.attachmentFileName = String(file.name || 'document');
          payload.attachmentFileMimeType = String(file.type || 'application/octet-stream');
          payload.attachmentFileBase64 = dataUrl.slice(separator + 1);
          resolve([payload]);
        };
        reader.onerror = () => reject(createError(
          reader.error && reader.error.message
            ? reader.error.message
            : 'Браузер не смог прочитать выбранный файл.',
          'FileReadError'
        ));
        reader.onabort = () => reject(createError('Чтение файла было прервано.', 'AbortError'));
        reader.readAsDataURL(file);
      } catch (error) {
        reject(error);
      }
    });
  }

  function callFailure(item, error) {
    if (typeof item.failureHandler !== 'function') return;
    try {
      item.failureHandler(error, item.userObject);
    } catch (_) {
      // Ошибка пользовательского callback не должна останавливать очередь bridge.
    }
  }

  function callSuccess(item, result) {
    if (typeof item.successHandler !== 'function') return;
    try {
      item.successHandler(result, item.userObject);
    } catch (_) {
      // Ошибка пользовательского callback не должна останавливать очередь bridge.
    }
  }

  function settleRequest(requestId, result, error) {
    const item = pending.get(requestId);
    if (!item) return;

    pending.delete(requestId);
    if (item.timer) window.clearTimeout(item.timer);
    if (item.active) activeCalls = Math.max(0, activeCalls - 1);

    if (error) callFailure(item, error);
    else callSuccess(item, result);

    dispatchQueue();
  }

  function dispatchQueue() {
    if (!connection || !connection.ready) return;

    while (activeCalls < MAX_CONCURRENT_CALLS && queue.length) {
      const item = queue.shift();
      if (!pending.has(item.requestId)) continue;

      item.active = true;
      activeCalls += 1;
      item.timer = window.setTimeout(() => {
        if (connection) {
          // Ответ не пришёл. Операцию нельзя безопасно отправлять повторно:
          // сервер мог выполнить её до потери ответа. Закрываем канал и
          // запускаем только восстановление соединения.
          disconnect('Apps Script не вернул ответ на запрос');
          return;
        }

        settleRequest(
          item.requestId,
          null,
          createError(
            'Истекло время ожидания ответа Apps Script. Операция не отправляется повторно автоматически.',
            'TimeoutError'
          )
        );
      }, getTimeout(item.method));

      const message = {
        channel: CHANNEL,
        type: 'call',
        requestId: item.requestId,
        method: item.method,
        args: item.args
      };

      try {
        connection.source.postMessage(
          Object.assign({ nonce: connection.nonce }, message),
          connection.origin
        );
      } catch (_) {
        settleRequest(
          item.requestId,
          null,
          createError('Failed to fetch: не удалось передать запрос в iframe Apps Script.', 'NetworkError')
        );
      }
    }
  }

  function onBridgeMessage(state, event) {
    if (connection !== state) return;
    if (!isAppsScriptOrigin(event.origin)) return;

    const message = event.data;
    if (!message || message.channel !== CHANNEL || message.nonce !== state.nonce) return;

    if (message.type === 'ready') {
      if (state.ready || !event.source ||
          typeof event.source.postMessage !== 'function') return;
      // HTML Service может отправлять postMessage из вложенного sandbox-окна,
      // а не из внешнего WindowProxy iframe. Сохраняем точный источник handshake.
      state.source = event.source;
      state.ready = true;
      state.origin = event.origin;
      window.clearTimeout(state.handshakeTimer);
      console.info('[DBV6_BRIDGE] Получен сигнал ready от Apps Script.', {
        elapsedMs: Date.now() - state.startedAt,
        frameLoaded: state.frameLoaded,
        origin: event.origin
      });
      state.resolveReady();
      window.dispatchEvent(new CustomEvent('dbv6:bridge-connected'));
      dispatchQueue();
      return;
    }

    if (!state.ready || event.source !== state.source || event.origin !== state.origin) return;
    if (typeof message.requestId !== 'string') return;

    if (message.type === 'result') {
      settleRequest(message.requestId, message.result, null);
    } else if (message.type === 'error') {
      settleRequest(
        message.requestId,
        null,
        createError(message.error || 'Apps Script вернул ошибку.', message.name || 'Error')
      );
    }
  }

  function failAllPending(message) {
    const error = createError(
      'Failed to fetch: ' + message + '. Операции не повторяются автоматически.',
      'NetworkError'
    );
    for (const [requestId, item] of pending) {
      if (item.timer) window.clearTimeout(item.timer);
      callFailure(item, error);
      pending.delete(requestId);
    }
    queue.length = 0;
    activeCalls = 0;
  }

  function disconnect(message) {
    const current = connection;
    if (!current) return;

    connection = null;
    window.removeEventListener('message', current.onMessage);
    window.clearTimeout(current.handshakeTimer);
    if (!current.ready && typeof current.rejectReady === 'function') {
      current.rejectReady(createError(
        'Failed to fetch: ' + (message || 'соединение с iframe завершено') + '.',
        'NetworkError'
      ));
    }
    failAllPending(message || 'соединение с iframe завершено');
    if (current.frame && current.frame.isConnected) current.frame.remove();
    window.dispatchEvent(new CustomEvent('dbv6:bridge-disconnected'));
  }

  function connect(baseUrl) {
    disconnect('повторное подключение bridge');

    return new Promise((resolve, reject) => {
      let endpoint;
      try {
        endpoint = new URL(baseUrl);
        if (endpoint.protocol !== 'https:' || endpoint.hostname !== 'script.google.com' ||
            !/^\/macros\/s\/[^/]+\/exec\/?$/.test(endpoint.pathname)) {
          throw new Error('Некорректный URL Apps Script для iframe bridge.');
        }
        endpoint.searchParams.set('view', 'localShellBridge');
      } catch (error) {
        reject(error);
        return;
      }

      const frame = document.createElement('iframe');
      frame.title = 'Скрытый серверный канал ДБВv6';
      frame.setAttribute('aria-hidden', 'true');
      frame.tabIndex = -1;
      frame.style.cssText = [
        'position:fixed',
        'width:1px',
        'height:1px',
        'left:-10000px',
        'top:-10000px',
        'opacity:0',
        'border:0',
        'pointer-events:none'
      ].join(';');

      const nonce = makeRequestId();
      endpoint.searchParams.set('bridgeNonce', nonce);

      // В поддерживаемых браузерах загружаем Apps Script без cookies
      // основного профиля Chrome. Это обход ошибки маршрутизации Google
      // при нескольких авторизованных аккаунтах.
      const credentiallessSupported = 'credentialless' in frame;
      if (credentiallessSupported) {
        frame.credentialless = true;
      }
      console.info('[DBV6_BRIDGE] Режим credentialless для iframe Apps Script.', {
        supported: credentiallessSupported,
        enabled: credentiallessSupported && frame.credentialless === true
      });

      const state = {
        frame,
        nonce,
        source: null,
        ready: false,
        frameLoaded: false,
        credentialless: credentiallessSupported && frame.credentialless === true,
        startedAt: Date.now(),
        origin: '',
        handshakeTimer: 0,
        onMessage: null,
        resolveReady: null,
        rejectReady: null
      };
      connection = state;

      state.onMessage = event => onBridgeMessage(state, event);
      state.resolveReady = () => resolve();
      state.rejectReady = error => reject(error);

      window.addEventListener('message', state.onMessage);
      state.handshakeTimer = window.setTimeout(() => {
        if (connection !== state || state.ready) return;
        const frameConnectedToDomAtTimeout = Boolean(state.frame && state.frame.isConnected);
        connection = null;
        window.removeEventListener('message', state.onMessage);
        if (state.frame && state.frame.isConnected) state.frame.remove();
        console.error('[DBV6_BRIDGE] Истекло ожидание сигнала ready от Apps Script.', {
          elapsedMs: Date.now() - state.startedAt,
          frameLoaded: state.frameLoaded,
          frameConnectedToDomAtTimeout,
          browserOnline: typeof navigator !== 'undefined' ? navigator.onLine : null
        });
        const error = createError(
          'Не удалось установить iframe bridge за 20 секунд. Проверьте загрузку LocalShellBridge.html и ответ Apps Script.',
          'TimeoutError'
        );
        state.rejectReady(error);
        failAllPending('iframe bridge не установил соединение за 20 секунд');
      }, 20000);

      frame.addEventListener('load', () => {
        if (connection !== state) return;
        state.frameLoaded = true;
        console.info('[DBV6_BRIDGE] iframe Apps Script загрузился; ожидается сигнал ready.', {
          elapsedMs: Date.now() - state.startedAt
        });
      }, { once: true });

      frame.addEventListener('error', () => {
        if (connection !== state) return;
        console.error('[DBV6_BRIDGE] Браузер сообщил об ошибке загрузки iframe Apps Script.', {
          elapsedMs: Date.now() - state.startedAt,
          browserOnline: navigator.onLine
        });
        disconnect('браузер не смог загрузить iframe Apps Script');
        state.rejectReady(createError('Не удалось загрузить iframe Apps Script.', 'NetworkError'));
      }, { once: true });

      // Сначала подключаем iframe к документу и только затем запускаем навигацию
      // на Apps Script. Так браузер не начинает загрузку detached-элемента.
      document.body.appendChild(frame);
      frame.src = endpoint.toString();
    });
  }

  function invoke(method, args, handlers) {
    const failAsync = error => window.setTimeout(() => callFailure({
      failureHandler: handlers.failureHandler,
      userObject: handlers.userObject
    }, error), 0);
    if (!ALLOWED_METHODS.has(method)) {
      failAsync(createError('Метод не разрешён в клиентском bridge: ' + method, 'TypeError'));
      return;
    }
    if (!connection) {
      failAsync(createError('Failed to fetch: подключение к Apps Script не запущено или завершено.', 'NetworkError'));
      return;
    }
    if (pending.size >= MAX_QUEUED_CALLS) {
      failAsync(createError('Очередь запросов к Apps Script переполнена.', 'QuotaExceededError'));
      return;
    }
    if (method === 'uploadDocumentAttachment' && (!Array.isArray(args) || args.length !== 1)) {
      failAsync(createError('Неверные аргументы загрузки файла.', 'TypeError'));
      return;
    }
    const requestId = makeRequestId();
    const item = {
      requestId,
      method,
      args,
      successHandler: handlers.successHandler,
      failureHandler: handlers.failureHandler,
      userObject: handlers.userObject,
      active: false,
      timer: 0
    };
    // Сначала резервируем место в очереди. Так параллельные чтения файлов
    // тоже учитываются в общем лимите ожидающих запросов.
    pending.set(requestId, item);
    if (method === 'uploadDocumentAttachment') {
      readUploadForm(args[0])
        .then(uploadArgs => {
          if (!pending.has(requestId)) return;
          // Обычный объект с Base64 проходит через postMessage и google.script.run
          // без передачи input[type="file"] через сериализацию HTML-формы.
          item.args = uploadArgs;
          queue.push(item);
          dispatchQueue();
        })
        .catch(error => settleRequest(requestId, null, error));
      return;
    }
    queue.push(item);
    dispatchQueue();
  }


  function createRunner(handlers) {
    const current = {
      successHandler: handlers.successHandler || null,
      failureHandler: handlers.failureHandler || null,
      userObject: handlers.userObject
    };

    return new Proxy(Object.create(null), {
      get(_target, property) {
        if (property === 'withSuccessHandler') {
          return callback => createRunner({
            successHandler: typeof callback === 'function' ? callback : null,
            failureHandler: current.failureHandler,
            userObject: current.userObject
          });
        }
        if (property === 'withFailureHandler') {
          return callback => createRunner({
            successHandler: current.successHandler,
            failureHandler: typeof callback === 'function' ? callback : null,
            userObject: current.userObject
          });
        }
        if (property === 'withUserObject') {
          return userObject => createRunner({
            successHandler: current.successHandler,
            failureHandler: current.failureHandler,
            userObject
          });
        }
        if (property === 'then' || property === 'catch' || property === 'finally') return undefined;
        if (typeof property !== 'string') return undefined;

        return (...args) => invoke(property, args, current);
      }
    });
  }

  window.google = window.google || {};
  window.google.script = window.google.script || {};
  Object.defineProperty(window.google.script, 'run', {
    configurable: true,
    enumerable: true,
    get() {
      return createRunner({});
    }
  });

  window.DBV6Bridge = Object.freeze({
    connect,
    disconnect,
    isConnected: () => Boolean(connection && connection.ready)
  });
})();
