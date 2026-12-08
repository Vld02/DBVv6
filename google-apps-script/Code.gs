/**
 * Собирает только публичные настройки, необходимые браузерному интерфейсу.
 * Ссылки на закрытые таблицы/папки и серверные параметры в объект не включаются.
 * @returns {{version:number, app:Object, client:Object}}
 */
function buildPublicClientConfig_() {
  const editConfig = getActiveEditConfig_();
  const responsiveConfig = getResponsiveClientConfig_();
  const storageRetention = Object.assign({}, GENERAL_CLIENT_CONFIG.storageRetention);
  if (!Number.isInteger(storageRetention.documentAthleteDirectoryMonths) ||
      storageRetention.documentAthleteDirectoryMonths < 1) {
    throw new Error('Срок хранения справочника спортсменов должен быть целым числом календарных месяцев не меньше 1.');
  }

  const clientConfig = {
    storageKeys: Object.assign({}, GENERAL_CLIENT_CONFIG.storageKeys, TechnicalConfig.storageKeys),
    storageRetention,
    timings: Object.assign({}, GENERAL_CLIENT_CONFIG.timings, TRAINING_CONFIG.client.timings, DOCUMENTS_CONFIG.client.timings),
    urls: {
      ipLookup: GENERAL_CLIENT_CONFIG.urls.ipLookup,
      attendanceTable: TRAINING_CONFIG.client.urls.attendanceTable,
      attendanceForm: TRAINING_CONFIG.client.urls.attendanceForm,
      // Ссылка уже использовалась старой страницей как действие открытия таблицы тренировок.
      trainingSheet: TRAINING_CONFIG.spreadsheetUrl
    },
    authFields: {
      login: CONFIG.AUTH.loginHeader,
      password: CONFIG.AUTH.passwordHeader,
      snils: CONFIG.AUTH.snilsHeader
    },
    ui: TRAINING_CONFIG.client.ui,
    noGroupLabel: TRAINING_CONFIG.noGroupLabel,
    validation: {
      enrollmentYearMin: editConfig.rules.YEAR.min,
      enrollmentYearOffset: editConfig.rules.YEAR.maxOffset
    },
    responsive: responsiveConfig,
    documentSections: DOCUMENTS_CONFIG.client.documentSections
  };

  return {
    version: 1,
    app: {
      title: APP_CONFIG.APP_TITLE,
      themeColor: APP_CONFIG.THEME_COLOR,
      iconUrls: APP_CONFIG.ICON_URLS,
      sectionNames: APP_CONFIG.SECTION_NAMES
    },
    client: clientConfig
  };
}

/**
 * Сохраняет совместимость старой страницы Google Apps Script.
 * @returns {string}
 */
function getClientConfigScript() {
  const clientConfig = buildPublicClientConfig_().client;
  const safeJson = JSON.stringify(clientConfig)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  return `window.CLIENT_CONFIG = ${safeJson};`;
}

/**
 * Отдаёт публичную конфигурацию статической оболочке через JSONP.
 * Маршрут не требует авторизации и не возвращает идентификаторы основной таблицы
 * документов и папки вложений, реквизиты пользователей, административные токены
 * или серверные секреты. Ссылка таблицы тренировок оставлена как действующая
 * пользовательская ссылка, которую старая страница уже передавала браузеру.
 * @param {string} callback
 * @returns {GoogleAppsScript.Content.TextOutput}
 */
function createPublicClientConfigJsonpOutput_(callback) {
  if (!/^window\.__DBV6_PUBLIC_CONFIG_[A-Za-z0-9_]+$/.test(String(callback || ''))) {
    return ContentService
      .createTextOutput('/* Invalid public-config callback */')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }

  let payload;
  try {
    payload = { ok: true, config: buildPublicClientConfig_() };
  } catch (error) {
    payload = {
      ok: false,
      error: 'Не удалось подготовить публичные настройки приложения.'
    };
  }

  const json = JSON.stringify(payload)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');

  return ContentService
    .createTextOutput(`${callback}(${json});`)
    .setMimeType(ContentService.MimeType.JAVASCRIPT);
}

/**
 * Проверяет и возвращает публичные настройки адаптивности.
 * @returns {{pageMaxWidth: number, compactModeWidth: number, compactMinViewportWidth: number, minimumInterfaceScale: number}}
 */
function getResponsiveClientConfig_() {
  const pageMaxWidth = RESPONSIVE_CONFIG.pageMaxWidth;
  const compactModeWidth = RESPONSIVE_CONFIG.compactModeWidth;
  const compactMinViewportWidth = RESPONSIVE_CONFIG.compactMinViewportWidth;
  const minimumInterfaceScale = RESPONSIVE_CONFIG.minimumInterfaceScale;

  if (!Number.isFinite(pageMaxWidth) || !Number.isFinite(compactModeWidth) ||
      !Number.isFinite(compactMinViewportWidth) || !Number.isFinite(minimumInterfaceScale) ||
      pageMaxWidth <= 0 || compactModeWidth <= 0 || compactMinViewportWidth <= 0) {
    throw new Error('Границы адаптивности должны быть положительными числами в пикселях, а minimumInterfaceScale — числом.');
  }
  if (compactModeWidth >= pageMaxWidth) {
    throw new Error('Некорректные настройки адаптивности: compactModeWidth должен быть меньше pageMaxWidth.');
  }
  if (compactMinViewportWidth >= compactModeWidth) {
    throw new Error('Некорректные настройки адаптивности: compactMinViewportWidth должен быть меньше compactModeWidth.');
  }
  if (minimumInterfaceScale <= 0 || minimumInterfaceScale > 1) {
    throw new Error('Некорректные настройки адаптивности: minimumInterfaceScale должен быть больше 0 и не больше 1.');
  }

  return { pageMaxWidth, compactModeWidth, compactMinViewportWidth, minimumInterfaceScale };
}

/*************************************************
 * ИНФРАСТРУКТУРА: ДОСТУП К ТАБЛИЦАМ
 *************************************************/
/** @returns {GoogleAppsScript.Spreadsheet.Spreadsheet} */
function getSpreadsheet() {
  return SpreadsheetApp.openById(extractGoogleResourceId_(CONFIG.SPREADSHEET_URL));
}


/**
 * Извлекает идентификатор Google Sheets или Google Drive из полной ссылки.
 * @param {string} url Ссылка на ресурс Google.
 * @returns {string}
 */
function extractGoogleResourceId_(url) {
  const value = String(url || '').trim();
  const match = value.match(/(?:\/d\/|\/folders\/|[?&]id=)([-\w]{20,})/);
  if (!match) throw new Error('Укажите корректную ссылку на ресурс Google.');
  return match[1];
}

/**
 * Получает лист по имени.
 * @param {string} name Имя листа.
 * @param {boolean} [createIfMissing=false] Создать лист, если его нет.
 * @returns {GoogleAppsScript.Spreadsheet.Sheet | null}
 */
function getSheet(name, createIfMissing = false) {
  const ss = getSpreadsheet();
  return ss.getSheetByName(name) || (createIfMissing ? ss.insertSheet(name) : null);
}

/*************************************************
 * ТОЧКА ВХОДА WEB-APP
 *************************************************/
/** Рендерит интерфейс веб-приложения. */
function doGet(e) {
  const params = e && e.parameter ? e.parameter : {};
  if (params.view === 'publicConfig') {
    return createPublicClientConfigJsonpOutput_(params.callback || '');
  }

  if (params.view === 'localShellBridge') {
    const bridgeNonce = String(params.bridgeNonce || '');
    if (!/^[A-Za-z0-9_-]{20,120}$/.test(bridgeNonce)) {
      return ContentService.createTextOutput('Некорректный параметр соединения.');
    }

    const bridgeTemplate = HtmlService.createTemplateFromFile('LocalShellBridge');
    bridgeTemplate.BRIDGE_NONCE = bridgeNonce;
    return bridgeTemplate
      .evaluate()
      .setTitle('ДБВv6 — серверный мост')
      .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
  }

  // Страница статическая: отдаём HTML напрямую, без обработки шаблона.
  return HtmlService
    .createHtmlOutputFromFile('NewDomainNotice')
    .setTitle('Новый адрес приложения')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/**
 * Возвращает HTML-контент файла.
 * @param {string} name Имя HTML-файла.
 * @returns {string}
 */
function getHtmlFile(name) {
  return HtmlService.createHtmlOutputFromFile(name).getContent();
}

/*************************************************
 * ЛОГИРОВАНИЕ
 *************************************************/
/**
 * Подготавливает лист логов и гарантирует наличие актуальных заголовков.
 * @returns {GoogleAppsScript.Spreadsheet.Sheet | null}
 */
function getLogSheet() {
  const sheet = getSheet(CONFIG.LOG_SHEET_NAME, true);
  if (!sheet) return null;

  if (sheet.getLastRow() === 0) {
    const headerRange = sheet.getRange(1, 1, 1, LOG_COLUMNS.length);
    headerRange.setNumberFormat('@').setValues([LOG_COLUMNS]);
    setLogRowWrapping_(headerRange);
  } else {
    const width = Math.max(sheet.getLastColumn(), LOG_COLUMNS.length);
    const currentHeader = sheet.getRange(1, 1, 1, width).getValues()[0];
    const needsHeaderUpdate = LOG_COLUMNS.some((title, index) => currentHeader[index] !== title);
    if (needsHeaderUpdate) {
      sheet.getRange(1, 1, 1, LOG_COLUMNS.length)
        .setNumberFormat('@')
        .setValues([LOG_COLUMNS]);
    }
  }

  const eventIdColumn = LOG_COLUMNS.indexOf(LOG_CONFIG.EVENT_ID_COLUMN) + 1;
  if (eventIdColumn > 0 && !sheet.isColumnHiddenByUser(eventIdColumn)) {
    sheet.hideColumns(eventIdColumn);
  }

  try {
    normalizeExistingLogSingleValueColumns_(sheet);
  } catch (error) {
    // Ошибка разовой очистки не должна останавливать запись нового события.
    Logger.log('Не удалось нормализовать однократные поля журнала: ' + error.message);
  }

  return sheet;
}

/** Индексы столбцов, которые должны содержать только одно значение на строку. */
function getLogSingleValueColumnIndexes_() {
  return LOG_CONFIG.SINGLE_VALUE_COLUMNS
    .map(name => LOG_COLUMNS.indexOf(name))
    .filter(index => index >= 0);
}

/** Убирает переносы внутри постоянного значения, не теряя непустые части. */
function normalizeLogSingleValue_(value) {
  return String(value ?? '')
    .split(/\r?\n|\r/)
    .map(line => line.trim())
    .filter(Boolean)
    .join(' ');
}

/** Для исторических записей администратора берётся первое непустое значение. */
function normalizeLogFirstSingleValue_(value) {
  return String(value ?? '')
    .split(/\r?\n|\r/)
    .map(line => line.trim())
    .find(Boolean) || '';
}

/**
 * Однократно очищает исторические постоянные поля журнала.
 * Каждая однократная колонка обрабатывается отдельно, чтобы не переписывать
 * соседние событийные ячейки и не сбрасывать их форматирование.
 * Для администратора сохраняется первое непустое значение.
 */
function normalizeExistingLogSingleValueColumns_(sheet) {
  const marker = 'LOG_SINGLE_VALUE_COLUMNS_NORMALIZED_V3_' + sheet.getSheetId();
  const properties = PropertiesService.getScriptProperties();
  if (properties.getProperty(marker) === '1') return;

  const indexes = getLogSingleValueColumnIndexes_();
  const lastRow = sheet.getLastRow();
  if (!indexes.length || lastRow < 1) {
    properties.setProperty(marker, '1');
    return;
  }

  if (lastRow >= 2) {
    indexes.forEach(columnIndex => {
      const range = sheet.getRange(2, columnIndex + 1, lastRow - 1, 1);
      const values = range.getValues();
      let changed = false;

      for (let row = 0; row < values.length; row++) {
        const original = String(values[row][0] ?? '');
        const normalized = LOG_COLUMNS[columnIndex] === 'Администратор'
          ? normalizeLogFirstSingleValue_(original)
          : normalizeLogSingleValue_(original);
        if (original !== normalized) {
          values[row][0] = normalized;
          changed = true;
        }
      }

      if (changed) range.setValues(values);
    });
  }

  indexes.forEach(columnIndex => {
    sheet.getRange(1, columnIndex + 1, lastRow, 1).setWrap(false);
  });
  properties.setProperty(marker, '1');
}

/** Настраивает однострочные поля без переноса, а событийные — с переносом. */
function setLogRowWrapping_(range) {
  range.setWrap(true);
  getLogSingleValueColumnIndexes_().forEach(columnIndex => {
    range.getCell(1, columnIndex + 1).setWrap(false);
  });
}

/** Заполняет однократное поле только если оно ещё пустое. */
function setLogSingleValueIfBlank_(sheet, rowIndex, columnName, value) {
  const columnIndex = LOG_COLUMNS.indexOf(columnName);
  if (!sheet || rowIndex < 2 || columnIndex < 0 ||
      !LOG_CONFIG.SINGLE_VALUE_COLUMNS.includes(columnName)) return;

  const normalized = columnName === 'Администратор'
    ? normalizeLogFirstSingleValue_(value)
    : normalizeLogSingleValue_(value);
  if (!normalized) return;

  const cell = sheet.getRange(rowIndex, columnIndex + 1);
  if (normalizeLogSingleValue_(cell.getValue())) return;

  cell.setNumberFormat('@').setValue(normalized).setWrap(false);
}

/**
 * Возвращает дату и время в текстовом виде для многострочного лога.
 * @param {Date} value Дата.
 * @returns {string}
 */
function formatLogDateTime(value) {
  return Utilities.formatDate(value, CONFIG.TIMEZONE, `${CONFIG.DATE_FORMAT} HH:mm:ss`);
}

/**
 * Форматирует значение ячейки лога.
 * @param {number} col Индекс колонки.
 * @param {*} value Значение ячейки.
 * @returns {string}
 */
function formatLogCellValue(col, value) {
  if (value instanceof Date) {
    return col === 0 ? formatLogDateTime(value) : formatCellValue(value);
  }
  return String(value ?? '');
}

/** Делит строку ячейки лога на отдельные события. */
function splitLogLines(value) {
  const text = String(value ?? '');
  return text === '' ? [] : text.split('\n');
}

/** Предыдущие строки зачёркиваются, последняя остаётся обычной. */
function buildLogRichText(lines) {
  const text = lines.join('\n');
  const builder = SpreadsheetApp.newRichTextValue().setText(text);
  const normalStyle = SpreadsheetApp.newTextStyle().setStrikethrough(false).build();
  const strikeStyle = SpreadsheetApp.newTextStyle().setStrikethrough(true).build();

  if (text.length > 0) builder.setTextStyle(0, text.length, normalStyle);

  if (lines.length > 1) {
    const previousLength = lines.slice(0, -1).join('\n').length;
    if (previousLength > 0) builder.setTextStyle(0, previousLength, strikeStyle);
  }

  return builder.build();
}

/** Ключ кэша для текущей сессии. */
function getLogSessionCacheKey_(sessionId) {
  return `access-log-session:${String(sessionId || '').trim()}`;
}

/** Стабильный идентификатор сессии хранится в заметке первой ячейки строки. */
function getLogSessionNote_(sessionId) {
  return `ДБВv5 session: ${String(sessionId || '').trim()}`;
}

/**
 * Ищет строку текущей сессии по заметке первой ячейки.
 * Номер строки из CacheService используется только как ускоряющий кэш
 * и каждый раз проверяется по заметке. Поэтому вставка строк не ломает
 * существующую сессию.
 */
function findSessionLogRow_(sheet, sessionId) {
  const normalizedSessionId = String(sessionId || '').trim();
  if (!sheet || !normalizedSessionId) return -1;

  const cacheKey = getLogSessionCacheKey_(normalizedSessionId);
  const cachedRow = Number(CacheService.getScriptCache().get(cacheKey));
  const expectedNote = getLogSessionNote_(normalizedSessionId);

  if (Number.isInteger(cachedRow) && cachedRow > 1 && cachedRow <= sheet.getLastRow()) {
    if (sheet.getRange(cachedRow, 1).getNote() === expectedNote) return cachedRow;
  }

  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return -1;

  const notes = sheet.getRange(2, 1, lastRow - 1, 1).getNotes();
  for (let i = 0; i < notes.length; i++) {
    if (notes[i][0] === expectedNote) {
      const rowIndex = i + 2;
      CacheService.getScriptCache().put(cacheKey, String(rowIndex), 21600);
      return rowIndex;
    }
  }

  return -1;
}

/** Номер строки хранится только как оптимизационный кэш. */
function rememberSessionLogRow_(sessionId, rowIndex) {
  const normalizedSessionId = String(sessionId || '').trim();
  if (!normalizedSessionId || !Number.isInteger(rowIndex) || rowIndex < 2) return;
  CacheService.getScriptCache().put(getLogSessionCacheKey_(normalizedSessionId), String(rowIndex), 21600);
}

/**
 * Создаёт одну строку одной сессии.
 * Первоначальные реквизиты записываются один раз и не меняются от последующих запросов.
 */
function appendSessionLogRow_(sheet, payload = {}, addInitialEvent = true, eventId = '') {
  const sessionId = String(payload.sessionId || '').trim();
  const clientInfo = payload.clientInfo || {};
  const rowIndex = sheet.getLastRow() + 1;
  const range = sheet.getRange(rowIndex, 1, 1, LOG_COLUMNS.length);

  const values = [
    addInitialEvent
      ? (payload.occurredAt ? formatClientLogDateTime_(payload.occurredAt) : formatLogDateTime(new Date()))
      : '',
    payload.login || '',
    payload.password || '',
    payload.snils || '',
    clientInfo.ip || '',
    clientInfo.device || '',
    clientInfo.browser || '',
    addInitialEvent ? 'Открыл сайт' : '',
    addInitialEvent ? (payload.initialResult || 'Зашел на сайт') : '',
    '',
    payload.adminFio || '',
    addInitialEvent ? String(eventId || '') : ''
  ];

  getLogSingleValueColumnIndexes_().forEach(columnIndex => {
    values[columnIndex] = LOG_COLUMNS[columnIndex] === 'Администратор'
      ? normalizeLogFirstSingleValue_(values[columnIndex])
      : normalizeLogSingleValue_(values[columnIndex]);
  });
  range.setNumberFormat('@').setValues([values]);
  setLogRowWrapping_(range);

  if (sessionId) {
    range.getCell(1, 1).setNote(getLogSessionNote_(sessionId));
  }

  return rowIndex;
}

/**
 * Гарантирует наличие строки текущей сессии.
 * Более поздние login/password/SNILS не заменяют первоначальные значения строки.
 */
function ensureSessionLogRow_(sheet, payload = {}, sessionId = '', addInitialEvent = true) {
  const normalizedSessionId = String(sessionId || '').trim();
  if (!normalizedSessionId || !sheet) return -1;

  const existingRow = findSessionLogRow_(sheet, normalizedSessionId);
  if (existingRow >= 2) return existingRow;

  const rowIndex = appendSessionLogRow_(sheet, {
    ...payload,
    sessionId: normalizedSessionId
  }, addInitialEvent !== false);

  rememberSessionLogRow_(normalizedSessionId, rowIndex);
  return rowIndex;
}

/**
 * Выполняет запись журнала под общей блокировкой.
 * При занятой таблице ошибка передаётся клиенту для безопасного повтора.
 */
function withLogLock_(callback) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(LOG_CONFIG.lockWaitMs);
  } catch (error) {
    throw new Error('LOG_LOCK_BUSY: не удалось получить блокировку журнала за ' +
      LOG_CONFIG.lockWaitMs + ' мс.');
  }

  try {
    return callback();
  } finally {
    lock.releaseLock();
  }
}

/** Проверяет номер события в постоянном скрытом столбце той же строки журнала. */
function isLogEventProcessed_(sheet, rowIndex, eventId) {
  const normalizedId = String(eventId || '').trim();
  const columnIndex = LOG_COLUMNS.indexOf(LOG_CONFIG.EVENT_ID_COLUMN);
  if (!normalizedId || !sheet || rowIndex < 2 || columnIndex < 0) return false;

  const storedIds = splitLogLines(sheet.getRange(rowIndex,columnIndex + 1).getValue());
  return storedIds.includes(normalizedId);
}

/** Однозначное подтверждение, которое клиент принимает как успешную запись. */
function createLogWriteAck_(eventId, duplicate = false) {
  return {
    ok: true,
    eventId: String(eventId || ''),
    duplicate: duplicate === true
  };
}

/**
 * Добавляет событие в указанную колонку и создаёт для него отдельную отметку времени.
 * eventId защищает от дублей, если сервер записал событие, но ответ потерялся.
 */
function appendSessionLogPart_(sheet, rowIndex, columnName, text, eventId = '') {
  const value = String(text || '').trim();
  if (!value) return createLogWriteAck_(eventId);
  if (!sheet || rowIndex < 2) throw new Error('LOG_ROW_INVALID: строка журнала не найдена.');
  if (!LOG_COLUMNS.includes(columnName) || columnName === LOG_CONFIG.EVENT_ID_COLUMN ||
      LOG_CONFIG.SINGLE_VALUE_COLUMNS.includes(columnName)) {
    throw new Error('LOG_COLUMN_INVALID: недопустимый столбец журнала.');
  }
  if (isLogEventProcessed_(sheet,rowIndex,eventId)) {
    return createLogWriteAck_(eventId,true);
  }

  const written = appendSessionLogEvent_(sheet,rowIndex,{[columnName]:value},eventId);
  if (!written) throw new Error('LOG_EVENT_NOT_WRITTEN: событие не добавлено в таблицу.');
  return createLogWriteAck_(eventId);
}

/**
 * Записывает одно событие сразу в несколько колонок журнала.
 * Все значения события получают одну временную отметку и остаются
 * на одной строке многострочных ячеек.
 * @param {GoogleAppsScript.Spreadsheet.Sheet} sheet
 * @param {number} rowIndex
 * @param {Object<string, *>} parts Значения по названиям колонок.
 */
function appendSessionLogEvent_(sheet, rowIndex, parts = {}, eventId = '') {
  if (!sheet || rowIndex < 2 || !parts || typeof parts !== 'object') return false;

  const eventParts = Object.assign({},parts);
  const normalizedEventId = String(eventId || '').trim();
  if (normalizedEventId) eventParts[LOG_CONFIG.EVENT_ID_COLUMN] = normalizedEventId;

  const singleValueColumnIndexes = new Set(getLogSingleValueColumnIndexes_());
  const updates = Object.entries(eventParts)
    .map(([columnName, rawValue]) => ({
      columnIndex: LOG_COLUMNS.indexOf(columnName),
      value: String(rawValue ?? '').trim()
    }))
    // Однократные поля устанавливаются только при создании строки.
    .filter(item => item.columnIndex >= 0 && !singleValueColumnIndexes.has(item.columnIndex));

  if (!updates.length) return false;

  const width = LOG_COLUMNS.length;
  const range = sheet.getRange(rowIndex,1,1,width);
  const values = range.getValues()[0];
  const now = formatLogDateTime(new Date());

  // Событийные столбцы, включая скрытые ID, синхронизируются по общим строкам.
  // Постоянные поля сохраняют своё значение и не участвуют в выравнивании.
  const linesByColumn = values.map((cellValue,index) => {
    if (singleValueColumnIndexes.has(index)) return null;
    const formatted = formatLogCellValue(index,cellValue);
    return formatted === '' ? [] : formatted.split('\n');
  });

  const eventColumns = linesByColumn.filter(lines => Array.isArray(lines));
  const currentLineCount = Math.max(...eventColumns.map(lines => lines.length),0);
  linesByColumn.forEach(lines => {
    if (!Array.isArray(lines)) return;
    while (lines.length < currentLineCount) lines.push('');
    lines.push('');
  });

  const dateTimeColumnIndex = LOG_COLUMNS.indexOf('Дата/время');
  if (dateTimeColumnIndex >= 0) {
    linesByColumn[dateTimeColumnIndex][linesByColumn[dateTimeColumnIndex].length - 1] = now;
  }
  updates.forEach(({columnIndex,value}) => {
    linesByColumn[columnIndex][linesByColumn[columnIndex].length - 1] = value;
  });

  // Данные события и его ID сохраняются одним обновлением строки.
  const richTextValues = linesByColumn.map((lines,index) => {
    if (Array.isArray(lines)) return buildLogRichText(lines);
    return SpreadsheetApp.newRichTextValue()
      .setText(formatLogCellValue(index,values[index]))
      .build();
  });
  range.setRichTextValues([richTextValues]);

  return true;
}


/** Нормализует текст операции: одна логическая запись занимает одну строку ячейки. */
function normalizeLogOperationText_(value) {
  return String(value ?? '').replace(/\r?\n|\r/g, ' ').trim();
}

/** Преобразует время события, полученное от браузера, в формат журнала. */
function formatClientLogDateTime_(value) {
  const text = String(value || '').trim();
  return /^\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}:\d{2}$/.test(text) ? text : '';
}

/** Находит строку операции по скрытому маркеру ID операции#версия. */
function findLogOperationMarker_(lines, operationId) {
  const prefix = String(operationId || '') + '#';
  for (let index = 0; index < lines.length; index++) {
    const marker = String(lines[index] || '');
    if (!marker.startsWith(prefix)) continue;
    const revision = Number(marker.slice(prefix.length));
    if (Number.isInteger(revision) && revision > 0) return { index, revision };
  }
  return null;
}

/**
 * Обновляет одну логическую операцию в трёх событийных столбцах.
 * Повторная отправка той же версии безопасна; запоздавшая старая версия
 * не может перезаписать более новые данные.
 */
function upsertLogOperationInRow_(sheet, rowIndex, payload = {}, requestEventId = '') {
  const operationId = String(payload.operationId || '').trim();
  const revision = Number(payload.revision);
  if (!/^[A-Za-z0-9_-]{8,120}$/.test(operationId) ||
      !Number.isInteger(revision) || revision < 1) {
    throw new Error('LOG_OPERATION_INVALID: некорректный ID или версия операции.');
  }
  if (!sheet || rowIndex < 2) throw new Error('LOG_ROW_INVALID: строка журнала не найдена.');

  const width = LOG_COLUMNS.length;
  const range = sheet.getRange(rowIndex, 1, 1, width);
  const values = range.getValues()[0];
  const singleValueIndexes = new Set(getLogSingleValueColumnIndexes_());
  const linesByColumn = values.map((cellValue, index) => {
    if (singleValueIndexes.has(index)) return null;
    const formatted = formatLogCellValue(index, cellValue);
    return formatted === '' ? [] : formatted.split('\n');
  });

  const idColumnIndex = LOG_COLUMNS.indexOf(LOG_CONFIG.EVENT_ID_COLUMN);
  if (idColumnIndex < 0) throw new Error('LOG_OPERATION_ID_COLUMN_MISSING: скрытый столбец ID события не найден.');
  const existing = findLogOperationMarker_(linesByColumn[idColumnIndex], operationId);
  if (existing && revision <= existing.revision) {
    return createLogWriteAck_(requestEventId, true);
  }

  const targetIndex = existing
    ? existing.index
    : Math.max(0, ...linesByColumn
      .filter(lines => Array.isArray(lines))
      .map(lines => lines.length));

  linesByColumn.forEach(lines => {
    if (!Array.isArray(lines)) return;
    while (lines.length <= targetIndex) lines.push('');
  });

  const dateColumnIndex = LOG_COLUMNS.indexOf('Дата/время');
  if (dateColumnIndex >= 0 && !linesByColumn[dateColumnIndex][targetIndex]) {
    linesByColumn[dateColumnIndex][targetIndex] = formatClientLogDateTime_(payload.occurredAt);
  }

  [
    ['action', 'Действие пользователя'],
    ['result', 'Результат действия'],
    ['localData', 'Локальные данные']
  ].forEach(([property, columnName]) => {
    if (!Object.prototype.hasOwnProperty.call(payload, property)) return;
    const columnIndex = LOG_COLUMNS.indexOf(columnName);
    if (columnIndex < 0) return;
    linesByColumn[columnIndex][targetIndex] = normalizeLogOperationText_(payload[property]);
  });

  linesByColumn[idColumnIndex][targetIndex] = operationId + '#' + revision;

  const richTextValues = linesByColumn.map((lines, index) => {
    if (Array.isArray(lines)) return buildLogRichText(lines);
    return SpreadsheetApp.newRichTextValue()
      .setText(formatLogCellValue(index, values[index]))
      .build();
  });
  range.setRichTextValues([richTextValues]);

  const clientInfo = payload.clientInfo || {};
  setLogSingleValueIfBlank_(sheet, rowIndex, 'Логин', payload.login);
  setLogSingleValueIfBlank_(sheet, rowIndex, 'Дата рождения', payload.password || payload.birthDate);
  setLogSingleValueIfBlank_(sheet, rowIndex, 'СНИЛС', payload.snils);
  setLogSingleValueIfBlank_(sheet, rowIndex, 'IP', clientInfo.ip);
  setLogSingleValueIfBlank_(sheet, rowIndex, 'Устройство', clientInfo.device);
  setLogSingleValueIfBlank_(sheet, rowIndex, 'Браузер', clientInfo.browser);
  setLogSingleValueIfBlank_(sheet, rowIndex, 'Администратор', payload.adminFio);

  return createLogWriteAck_(requestEventId);
}

/** Записывает или обновляет единую операцию по стабильному ID. */
function logOperation(payload = {}, eventId = '') {
  const sessionId = String(payload.sessionId || '').trim();
  const operationId = String(payload.operationId || '').trim();
  const revision = Number(payload.revision);
  const requestEventId = String(eventId || '').trim();
  const expectedEventId = operationId + '#' + revision;
  if (!sessionId) return createLogWriteAck_(requestEventId);
  if (!requestEventId || requestEventId !== expectedEventId) {
    throw new Error('LOG_OPERATION_ACK_ID_INVALID: ID запроса не соответствует версии операции.');
  }

  return withLogLock_(() => {
    const sheet = getLogSheet();
    if (!sheet) throw new Error('LOG_SHEET_MISSING: лист журнала «' + CONFIG.LOG_SHEET_NAME + '» не найден.');
    const rowIndex = ensureSessionLogRow_(sheet, payload, sessionId, false);
    return upsertLogOperationInRow_(sheet, rowIndex, payload, requestEventId);
  });
}

/** Добавляет действие пользователя. */
function logUserAction(sessionId, action, eventId = '') {
  if (!String(sessionId || '').trim()) return createLogWriteAck_(eventId);
  return withLogLock_(() => {
    const sheet = getLogSheet();
    if (!sheet) throw new Error('LOG_SHEET_MISSING: лист журнала «' + CONFIG.LOG_SHEET_NAME + '» не найден.');
    const rowIndex = ensureSessionLogRow_(sheet, {}, sessionId);
    if (rowIndex < 2) throw new Error('LOG_ROW_INVALID: не удалось получить строку журнала.');
    return appendSessionLogPart_(sheet, rowIndex, 'Действие пользователя', action, eventId);
  });
}

/** Добавляет результат действия / серверного ответа. */
function logSessionResult(sessionId, result, eventId = '') {
  if (!String(sessionId || '').trim()) return createLogWriteAck_(eventId);
  return withLogLock_(() => {
    const sheet = getLogSheet();
    if (!sheet) throw new Error('LOG_SHEET_MISSING: лист журнала «' + CONFIG.LOG_SHEET_NAME + '» не найден.');
    const rowIndex = ensureSessionLogRow_(sheet, {}, sessionId);
    if (rowIndex < 2) throw new Error('LOG_ROW_INVALID: не удалось получить строку журнала.');
    return appendSessionLogPart_(sheet, rowIndex, 'Результат действия', result, eventId);
  });
}

/** Добавляет локальное сохранение в отдельную колонку. */
function logLocalData(sessionId, localData, eventId = '') {
  if (!String(sessionId || '').trim()) return createLogWriteAck_(eventId);
  return withLogLock_(() => {
    const sheet = getLogSheet();
    if (!sheet) throw new Error('LOG_SHEET_MISSING: лист журнала «' + CONFIG.LOG_SHEET_NAME + '» не найден.');
    const rowIndex = ensureSessionLogRow_(sheet, {}, sessionId);
    if (rowIndex < 2) throw new Error('LOG_ROW_INVALID: не удалось получить строку журнала.');
    return appendSessionLogPart_(sheet, rowIndex, 'Локальные данные', localData, eventId);
  });
}

/** Создаёт строку только для нового открытия сайта. Повтор с тем же sessionId безопасен. */
function logPageOpen(payload = {}, sessionId = '', addInitialEvent = true, eventId = '') {
  const totalStartedAt = Date.now();
  const normalizedSessionId = String(sessionId || '').trim();
  if (!normalizedSessionId) return createLogWriteAck_(eventId);

  return withLogLock_(() => {
    const sheetStartedAt = Date.now();
    const sheet = getLogSheet();
    logStage('Журнал открытия: подготовка листа', sheetStartedAt);
    if (!sheet) throw new Error('LOG_SHEET_MISSING: лист журнала «' + CONFIG.LOG_SHEET_NAME + '» не найден.');

    const lookupStartedAt = Date.now();
    const existingRow = findSessionLogRow_(sheet, normalizedSessionId);
    logStage('Журнал открытия: поиск существующей строки', lookupStartedAt);
    if (existingRow >= 2) return createLogWriteAck_(eventId,true);

    const appendStartedAt = Date.now();
    const rowIndex = appendSessionLogRow_(sheet, {
      ...payload,
      sessionId: normalizedSessionId
    }, addInitialEvent !== false, addInitialEvent !== false ? eventId : '');
    logStage('Журнал открытия: создание строки', appendStartedAt);

    const cacheStartedAt = Date.now();
    rememberSessionLogRow_(normalizedSessionId, rowIndex);
    logStage('Журнал открытия: сохранение номера строки в кэш', cacheStartedAt);
    logStage('Журнал открытия: всё выполнение', totalStartedAt);
    return createLogWriteAck_(eventId);
  });
}

/**
 * Дописывает IP в уже созданную строку сессии.
 * Вызывается отдельно после фонового получения IP и не участвует в авторизации.
 */
function updateSessionLogIp(sessionId, ip, eventId = '') {
  const normalizedSessionId = String(sessionId || '').trim();
  const normalizedIp = String(ip || '').trim();
  if (!normalizedSessionId || !normalizedIp) return createLogWriteAck_(eventId);

  return withLogLock_(() => {
    // Строка создаётся предыдущим элементом клиентской очереди.
    const sheet = getSheet(CONFIG.LOG_SHEET_NAME, false);
    if (!sheet) throw new Error('LOG_SHEET_MISSING: лист журнала «' + CONFIG.LOG_SHEET_NAME + '» не найден.');
    const rowIndex = findSessionLogRow_(sheet, normalizedSessionId);
    if (rowIndex < 2) throw new Error('LOG_SESSION_NOT_FOUND: строка сессии ещё не создана.');
    setLogSingleValueIfBlank_(sheet, rowIndex, 'IP', normalizedIp);
    return createLogWriteAck_(eventId);
  });
}

/** Логирует результат авторизации, но не silent-проверки. */
function logAuthAttempt(payload = {}, eventId = '') {
  if (payload.clientInfo && payload.clientInfo.silent) {
    return createLogWriteAck_(eventId || payload.eventId, true);
  }

  const requestEventId = String(eventId || payload.eventId || '').trim();
  const operationId = String(payload.operationId || '').trim();

  // Внутренние вызовы из серверной проверки СНИЛС пока не принадлежат клиентской очереди.
  // Сохраняем для них прежний формат записи результата авторизации.
  if (!operationId) {
    const totalStartedAt = Date.now();
    return withLogLock_(() => {
      const sheetStartedAt = Date.now();
      const sheet = getLogSheet();
      logStage('Журнал результата авторизации: подготовка листа', sheetStartedAt);
      if (!sheet) throw new Error('LOG_SHEET_MISSING: лист журнала «' + CONFIG.LOG_SHEET_NAME + '» не найден.');

      const rowLookupStartedAt = Date.now();
      const rowIndex = ensureSessionLogRow_(sheet, payload, payload.sessionId, payload.createOpening === true);
      logStage('Журнал результата авторизации: поиск строки сессии', rowLookupStartedAt);
      if (rowIndex < 2) throw new Error('LOG_ROW_INVALID: не удалось получить строку журнала.');

      const duplicate = isLogEventProcessed_(sheet, rowIndex, requestEventId);
      if (!duplicate) {
        setLogSingleValueIfBlank_(sheet, rowIndex, 'Администратор', payload.adminFio);
        const written = appendSessionLogEvent_(sheet, rowIndex, {
          'Результат действия': payload.status
        }, requestEventId);
        if (!written) throw new Error('LOG_EVENT_NOT_WRITTEN: результат авторизации не записан.');
      }
      logStage('Журнал результата авторизации: всё выполнение', totalStartedAt);
      return createLogWriteAck_(requestEventId, duplicate);
    });
  }

  const operationPayload = Object.assign({}, payload, {
    revision: Number(payload.revision) || 1,
    action: payload.action || 'Проверка авторизации',
    result: payload.status || '',
    occurredAt: payload.occurredAt || ''
  });

  return withLogLock_(() => {
    const sheet = getLogSheet();
    if (!sheet) throw new Error('LOG_SHEET_MISSING: лист журнала «' + CONFIG.LOG_SHEET_NAME + '» не найден.');
    const rowIndex = ensureSessionLogRow_(sheet, operationPayload, operationPayload.sessionId, false);
    return upsertLogOperationInRow_(sheet, rowIndex, operationPayload, requestEventId);
  });
}
/** Совместимый серверный вход для событий навигации. */
function logSectionVisit(sessionId, section, eventId = '') {
  const sectionName = APP_CONFIG.SECTION_NAMES[section] || section;
  return logUserAction(sessionId, `Перешёл в раздел ${sectionName}`, eventId);
}

/** Версия протокола нужна клиенту, чтобы не отправлять очередь старому серверу. */
function getJournalProtocolVersion() {
  return { version: 3 };
}

function logFillFormClick(sessionId) {
  logUserAction(sessionId, 'Нажал: Заполнить форму');
}

function getSectionNameForLog(section) {
  return APP_CONFIG.SECTION_NAMES[section] || section;
}

/*************************************************
 * ДОКУМЕНТЫ: АВТОРИЗАЦИЯ И ПОДГОТОВКА ДАННЫХ
 *************************************************/
/**
 * Находит индексы колонок, доступных к показу (желтые заголовки).
 * @param {string[]} headerColors Цвета заголовков.
 * @returns {number[]}
 */
function getAllowedColumnIndexes(headerColors) {
  const result = [];
  for (let i = 0; i < headerColors.length; i++) {
    if (headerColors[i] === CONFIG.YELLOW) result.push(i);
  }
  return result;
}

/**
 * Возвращает индексы колонок логина и пароля.
 * @param {string[]} header Заголовки таблицы.
 * @returns {{loginCol:number, passCol:number}}
 */
function getAuthColumnIndexes(header) {
  const loginCol = header.indexOf(CONFIG.AUTH.loginHeader);
  const passCol = header.indexOf(CONFIG.AUTH.passwordHeader);

  if (loginCol === -1 || passCol === -1) {
    throw new Error('AUTH_COLUMNS_NOT_FOUND');
  }

  return { loginCol, passCol };
}


/**
 * Возвращает индекс колонки СНИЛС.
 * @param {string[]} header Заголовки таблицы.
 * @returns {number}
 */
function getSnilsColumnIndex(header) {
  return header.indexOf(CONFIG.AUTH.snilsHeader);
}

/**
 * Пакетно загружает колонки авторизации из минимального диапазона.
 * Это снижает число обращений к Spreadsheet API.
 * @param {GoogleAppsScript.Spreadsheet.Sheet} sheet
 * @param {number} rowCount
 * @param {{loginCol:number,passCol:number}} authCols
 * @param {number} snilsCol
 * @returns {{logins:Array<Array<*>>,passwords:Array<Array<*>>,snilsValues:Array<Array<*>>|null}}
 */
function loadAuthColumns(sheet, rowCount, authCols, snilsCol) {
  const requestedCols = [authCols.loginCol, authCols.passCol];
  if (snilsCol >= 0) requestedCols.push(snilsCol);

  const minCol = Math.min(...requestedCols);
  const maxCol = Math.max(...requestedCols);
  const width = maxCol - minCol + 1;
  const block = sheet.getRange(2, minCol + 1, rowCount, width).getValues();

  const rel = col => col - minCol;
  const logins = block.map(row => [row[rel(authCols.loginCol)]]);
  const passwords = block.map(row => [row[rel(authCols.passCol)]]);
  const snilsValues = snilsCol >= 0 ? block.map(row => [row[rel(snilsCol)]]) : null;

  return { logins, passwords, snilsValues };
}

/**
 * Нормализует СНИЛС к формату 000-000-000-00.
 * @param {*} value Исходный СНИЛС.
 * @returns {string}
 */
function normalizeSnils(value) {
  const digits = String(value || '').replace(/\D/g, '').slice(0, 11);
  if (digits.length !== 11) return '';
  return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6, 9)}-${digits.slice(9, 11)}`;
}

/**
 * Нормализует логин/ФИО для корректного сравнения.
 * @param {*} value Исходное значение.
 * @returns {string}
 */
function normalizeLogin(value) {
  return String(value || '').trim().toLowerCase().replace(/ё/g, 'е');
}

/**
 * Приводит значение ячейки к строке (включая дату).
 * @param {*} value Значение ячейки.
 * @returns {string}
 */
function formatCellValue(value) {
  if (value instanceof Date) {
    return Utilities.formatDate(value, CONFIG.TIMEZONE, CONFIG.DATE_FORMAT);
  }
  return String(value ?? '');
}


/**
 * Форматирует значение пароля для авторизации по правилу ввода DATE_RU.
 * Формат отображения CONFIG.DATE_FORMAT не влияет на вход в приложение.
 * @param {*} value Значение ячейки с датой рождения.
 * @returns {string}
 */
function formatAuthPasswordValue_(value) {
  if (value instanceof Date) {
    return Utilities.formatDate(value, CONFIG.TIMEZONE, 'dd.MM.yyyy');
  }
  return String(value ?? '');
}


/**
 * Проверяет право вошедшего пользователя получить полный локальный справочник.
 * Список разрешённых ФИО остаётся только в серверной конфигурации.
 * @param {string} fio ФИО из подтверждённой строки листа «Результат».
 * @returns {boolean}
 */
function canLoadAthleteDirectory_(fio) {
  const normalizedFio = normalizeLogin(fio);
  if (!normalizedFio) return false;

  const allowedFios = Array.isArray(CONFIG.AUTH.athleteDirectoryAccessFios)
    ? CONFIG.AUTH.athleteDirectoryAccessFios
    : [];

  return allowedFios.some(allowedFio => normalizeLogin(allowedFio) === normalizedFio);
}

/**
 * Проверяет обычное серверное разрешение на заполнение тренировки по ФИО/группе.
 * ФИО и группа берутся только из строки, повторно найденной сервером по реквизитам входа.
 * Административный доступ подтверждается отдельным подписанным серверным пропуском;
 * локальная метка adminFio сама по себе полномочий не даёт.
 * @param {string} fio Подтверждённое ФИО пользователя.
 * @param {string} group Подтверждённая тренировочная группа пользователя.
 * @returns {boolean}
 */
function canFillTraining_(fio, group) {
  const access = TRAINING_CONFIG.fillAccess || {};
  const normalizedFio = normalizeTrainingName(fio);
  const normalizedGroup = normalizeTrainingName(group);
  const allowedFios = Array.isArray(access.fios) ? access.fios : [];
  const allowedGroups = Array.isArray(access.groups) ? access.groups : [];

  const fioAllowed = Boolean(normalizedFio) && allowedFios.some(value =>
    normalizeTrainingName(value) === normalizedFio
  );
  const groupAllowed = Boolean(normalizedGroup) && allowedGroups.some(value =>
    normalizeTrainingName(value) === normalizedGroup
  );

  return fioAllowed || groupAllowed;
}

/**
 * Возвращает только три поля, необходимые для автоподсказок.
 * Другие столбцы листа «Результат» клиенту не передаются.
 * @returns {Array<{fio:string,birthDate:string,snils:string}>}
 */
function getAthleteDirectoryForClient_() {
  const sheet = getSheet(CONFIG.RESULT_SHEET_NAME);
  if (!sheet) throw new Error('Лист с результатами не найден.');

  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  if (lastRow < 2 || lastCol < 1) return [];

  const header = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(String);
  const loginCol = header.indexOf(CONFIG.AUTH.loginHeader);
  const birthDateCol = header.indexOf(CONFIG.AUTH.passwordHeader);
  const snilsCol = header.indexOf(CONFIG.AUTH.snilsHeader);

  if (loginCol < 0 || birthDateCol < 0 || snilsCol < 0) {
    throw new Error('Не найдены все колонки ФИО, даты рождения и СНИЛС.');
  }

  const rowCount = lastRow - 1;
  const fioValues = sheet.getRange(2, loginCol + 1, rowCount, 1).getValues();
  const birthDateValues = sheet.getRange(2, birthDateCol + 1, rowCount, 1).getValues();
  const snilsValues = sheet.getRange(2, snilsCol + 1, rowCount, 1).getValues();

  const records = [];
  const seen = new Set();

  for (let i = 0; i < rowCount; i++) {
    const fio = formatCellValue(fioValues[i][0]).trim();
    const birthDate = formatAuthPasswordValue_(birthDateValues[i][0]).trim();
    const snils = normalizeSnils(snilsValues[i][0]);

    if (!fio || !birthDate) continue;

    // checkLogin также выбирает первую строку для совпадающих ФИО и даты.
    const key = normalizeLogin(fio) + '|' + birthDate;
    if (seen.has(key)) continue;
    seen.add(key);
    records.push({ fio, birthDate, snils });
  }

  return records;
}

/**
 * Создаёт короткоживущий пропуск на получение полного справочника.
 * Пропуск привязан к ФИО, дате рождения и СНИЛС подтверждённой строки.
 * @param {{fio:string,birthDate:string,snils:string}} adminIdentity
 * @returns {string}
 */
function createAthleteDirectoryAccessToken_(adminIdentity) {
  const authIdentity = {
    fio: String(adminIdentity && adminIdentity.fio || '').trim(),
    birthDate: formatAuthPasswordValue_(adminIdentity && adminIdentity.birthDate).trim(),
    snils: normalizeSnils(adminIdentity && adminIdentity.snils)
  };
  if (!authIdentity.fio || !authIdentity.birthDate ||
      !canLoadAthleteDirectory_(authIdentity.fio)) return '';

  const token = Utilities.getUuid();
  const cacheKey = 'document-athlete-directory-access:' + token;
  CacheService.getScriptCache().put(cacheKey, JSON.stringify({
    authIdentity
  }), 600);
  return token;
}

/**
 * Возвращает секрет подписи административных полномочий.
 * Секрет создаётся один раз и хранится только в ScriptProperties.
 * @returns {string}
 */
function getAdminAccessTokenSecret_() {
  const properties = PropertiesService.getScriptProperties();
  const propertyKey = 'DBV6_ADMIN_ACCESS_TOKEN_SECRET_V1';
  let secret = properties.getProperty(propertyKey);
  if (secret) return secret;

  const lock = LockService.getScriptLock();
  lock.waitLock(5000);
  try {
    secret = properties.getProperty(propertyKey);
    if (!secret) {
      secret = Utilities.getUuid() + Utilities.getUuid();
      properties.setProperty(propertyKey, secret);
    }
    return secret;
  } finally {
    lock.releaseLock();
  }
}

/**
 * Рассчитывает срок административного доступа в календарных месяцах
 * и часовом поясе приложения.
 * @returns {number} Время истечения в миллисекундах Unix.
 */
function getAdminAccessTokenExpiry_() {
  const months = Number(GENERAL_CLIENT_CONFIG.storageRetention.documentAthleteDirectoryMonths);
  if (!Number.isInteger(months) || months < 1) {
    throw new Error('Некорректный срок хранения справочника спортсменов.');
  }

  const timeZone = CONFIG.TIMEZONE;
  const now = new Date();
  const parts = Utilities.formatDate(now, timeZone, 'yyyy|M|d|H|m|s')
    .split('|')
    .map(Number);
  const offsetText = Utilities.formatDate(now, timeZone, 'Z');
  const offsetMatch = String(offsetText).match(/^([+-])(\d{2})(\d{2})$/);
  if (parts.length !== 6 || !offsetMatch || parts.some(value => !Number.isFinite(value))) {
    throw new Error('Не удалось рассчитать срок административного доступа.');
  }

  const totalMonths = parts[0] * 12 + (parts[1] - 1) + months;
  const year = Math.floor(totalMonths / 12);
  const month = totalMonths % 12;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const day = Math.min(parts[2], lastDay);
  const localTimeAsUtc = Date.UTC(year, month, day, parts[3], parts[4], parts[5]);
  const offsetSign = offsetMatch[1] === '-' ? -1 : 1;
  const offsetMinutes = offsetSign * (Number(offsetMatch[2]) * 60 + Number(offsetMatch[3]));

  return localTimeAsUtc - offsetMinutes * 60 * 1000;
}

/**
 * Создаёт подписанный сервером пропуск на административные операции.
 * Полномочия привязаны к подтверждённым ФИО, дате рождения и СНИЛС.
 * @param {{fio:string,birthDate:string,snils:string}} adminIdentity
 * @returns {{token:string,expiresAt:number}|null}
 */
function createAdminAccessToken_(adminIdentity) {
  const authIdentity = {
    fio: String(adminIdentity && adminIdentity.fio || '').trim(),
    birthDate: formatAuthPasswordValue_(adminIdentity && adminIdentity.birthDate).trim(),
    snils: normalizeSnils(adminIdentity && adminIdentity.snils)
  };
  if (!authIdentity.fio || !authIdentity.birthDate ||
      !canLoadAthleteDirectory_(authIdentity.fio)) return null;

  const expiresAt = getAdminAccessTokenExpiry_();
  const payload = Utilities.base64EncodeWebSafe(JSON.stringify({
    version: 2,
    adminFio: authIdentity.fio,
    birthDate: authIdentity.birthDate,
    snils: authIdentity.snils,
    expiresAt,
    nonce: Utilities.getUuid()
  }), Utilities.Charset.UTF_8);
  const signature = Utilities.base64EncodeWebSafe(
    Utilities.computeHmacSha256Signature(payload, getAdminAccessTokenSecret_())
  );

  return { token: payload + '.' + signature, expiresAt };
}

/**
 * Проверяет подписанный административный пропуск.
 * @param {string} token Пропуск из локального хранилища браузера.
 * @returns {{adminFio:string,expiresAt:number}|null}
 */
function verifyAdminAccessToken_(token, authenticatedIdentity) {
  try {
    const parts = String(token || '').trim().split('.');
    if (parts.length !== 2 || !parts[0] || !parts[1]) return null;

    const expectedSignature = Utilities.base64EncodeWebSafe(
      Utilities.computeHmacSha256Signature(parts[0], getAdminAccessTokenSecret_())
    );
    if (!constantTimeStringEquals_(expectedSignature, parts[1])) return null;

    const payloadText = Utilities.newBlob(
      Utilities.base64DecodeWebSafe(parts[0])
    ).getDataAsString('UTF-8');
    const payload = JSON.parse(payloadText);
    const adminFio = String(payload && payload.adminFio || '').trim();
    const adminBirthDate = formatAuthPasswordValue_(payload && payload.birthDate).trim();
    const adminSnils = normalizeSnils(payload && payload.snils);
    const expiresAt = Number(payload && payload.expiresAt);

    const identityFio = String(authenticatedIdentity && authenticatedIdentity.fio || '').trim();
    const identityBirthDate = formatAuthPasswordValue_(
      authenticatedIdentity && authenticatedIdentity.birthDate
    ).trim();
    const identitySnils = normalizeSnils(authenticatedIdentity && authenticatedIdentity.snils);

    if (payload.version !== 2 ||
        !adminFio ||
        !adminBirthDate ||
        !identityFio ||
        !identityBirthDate ||
        normalizeLogin(adminFio) !== normalizeLogin(identityFio) ||
        adminBirthDate !== identityBirthDate ||
        adminSnils !== identitySnils ||
        !Number.isFinite(expiresAt) ||
        expiresAt <= Date.now() ||
        !canLoadAthleteDirectory_(adminFio)) {
      return null;
    }

    return { adminFio, expiresAt };
  } catch (_error) {
    return null;
  }
}

/**
 * Сравнивает подписи без досрочного выхода по несовпадающему символу.
 * @param {string} first
 * @param {string} second
 * @returns {boolean}
 */
function constantTimeStringEquals_(first, second) {
  const a = String(first || '');
  const b = String(second || '');
  if (a.length !== b.length) return false;

  let difference = 0;
  for (let i = 0; i < a.length; i++) {
    difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return difference === 0;
}

/**
 * Отдельно загружает полный список для уже авторизованного администратора.
 * Пропуск и текущая сессия должны принадлежать одной подтверждённой записи.
 * @param {string} accessToken Короткоживущий пропуск, выданный при успешном входе.
 * @param {string} login ФИО из текущей подтверждаемой сессии.
 * @param {string} password Дата рождения из текущей подтверждаемой сессии.
 * @param {string} snils СНИЛС из текущей подтверждаемой сессии.
 * @returns {{athleteDirectory?: Array, error?: string}}
 */
function loadAthleteDirectoryForClient(accessToken, login, password, snils) {
  const token = String(accessToken || '').trim();
  if (!token) return { error: 'Не передан доступ к справочнику спортсменов.' };

  const authenticatedIdentity = findAuthenticatedResultRowForAccess_(login, password, snils);
  if (!authenticatedIdentity) {
    return { error: 'Для загрузки справочника необходимо подтвердить вход.' };
  }

  const cacheKey = 'document-athlete-directory-access:' + token;
  const cachedTicket = CacheService.getScriptCache().get(cacheKey);
  if (!cachedTicket) return { error: 'Срок доступа к справочнику истёк. Выполните вход повторно.' };

  let ticket;
  try {
    ticket = JSON.parse(cachedTicket);
  } catch (_error) {
    return { error: 'Не удалось проверить доступ к справочнику спортсменов.' };
  }

  const ticketIdentity = ticket && ticket.authIdentity;
  const authIdentity = ticketIdentity && {
    fio: String(ticketIdentity.fio || '').trim(),
    birthDate: formatAuthPasswordValue_(ticketIdentity.birthDate).trim(),
    snils: normalizeSnils(ticketIdentity.snils)
  };
  const adminFio = authIdentity && authIdentity.fio || '';
  const sameIdentity = Boolean(authIdentity && authIdentity.birthDate &&
    normalizeLogin(authIdentity.fio) === normalizeLogin(authenticatedIdentity.fio) &&
    authIdentity.birthDate === authenticatedIdentity.birthDate &&
    authIdentity.snils === authenticatedIdentity.snils);
  if (!sameIdentity || !canLoadAthleteDirectory_(adminFio)) {
    return { error: 'Нет разрешения на получение полного справочника спортсменов.' };
  }

  const startedAt = Date.now();
  try {
    const athleteDirectory = getAthleteDirectoryForClient_();
    const adminAccess = createAdminAccessToken_(authIdentity);
    if (!adminAccess) throw new Error('Не удалось выдать административный доступ.');
    logStage('Фоновая загрузка полного справочника спортсменов', startedAt);
    return {
      athleteDirectory,
      adminFio,
      adminAccessToken: adminAccess.token,
      adminAccessExpiresAt: adminAccess.expiresAt
    };
  } catch (error) {
    Logger.log('Не удалось загрузить полный справочник спортсменов: ' + error.message);
    logStage('Фоновая загрузка полного справочника спортсменов завершилась ошибкой', startedAt);
    return { error: 'Не удалось обновить полный список спортсменов.' };
  }
}

/**
 * Возвращает конфигурацию поля по текущему или прежнему заголовку таблицы.
 * aliases позволяют переименовать поле в интерфейсе, не теряя совместимость
 * с существующим заголовком листа «Результат».
 * @param {string} columnName
 * @returns {Object|null}
 */
function getDocumentFieldConfig_(columnName, editConfig = null) {
  const name = String(columnName || '');
  const activeConfig = editConfig || getActiveEditConfig_();
  if (!name) return null;

  if (Object.prototype.hasOwnProperty.call(activeConfig.fields, name)) {
    return activeConfig.fields[name];
  }

  for (const fieldConfig of Object.values(activeConfig.fields)) {
    if (Array.isArray(fieldConfig.aliases) && fieldConfig.aliases.includes(name)) {
      return fieldConfig;
    }
  }

  return null;
}

/**
 * Однократно приводит заголовки полей ИАС «Спорт» в листе «Результат».
 *
 * Запускать вручную после публикации обновления. Функция:
 * - переименовывает старый заголовок ID без изменения значений столбца;
 * - добавляет рядом пустой столбец регистрации, если его ещё нет;
 * - выделяет заголовки жёлтым цветом, чтобы оба поля попали в интерфейс.
 *
 * Повторный запуск безопасен: существующие столбцы и их значения не дублируются.
 * @returns {{idColumn:number,registrationColumn:number,renamed:boolean,created:boolean}}
 */
function migrateSportRegisterDocumentColumns() {
  const sheet = getSheet(CONFIG.RESULT_SHEET_NAME);
  if (!sheet) throw new Error('Лист «Результат» не найден.');

  const lastCol = sheet.getLastColumn();
  if (lastCol < 1) throw new Error('На листе «Результат» нет заголовков.');

  const header = sheet.getRange(1, 1, 1, lastCol).getDisplayValues()[0]
    .map(value => String(value || '').trim());
  const oldIdName = 'ID номер МГФСО (С)';
  const idName = 'ИАС «Спорт» ID (С)';
  const registrationName = 'Регистрация ИАС «Спорт» ID (С)';

  let oldIdIndex = header.indexOf(oldIdName);
  let idIndex = header.indexOf(idName);
  let registrationIndex = header.indexOf(registrationName);
  let renamed = false;
  let created = false;

  if (oldIdIndex >= 0 && idIndex >= 0 && oldIdIndex !== idIndex) {
    throw new Error('Найдены оба столбца ID: старый и новый. Автоматическое объединение не выполняется, чтобы не потерять данные.');
  }

  const resolvedIdIndex = idIndex >= 0 ? idIndex : oldIdIndex;
  if (registrationIndex >= 0 && resolvedIdIndex >= 0 &&
      registrationIndex !== resolvedIdIndex + 1) {
    throw new Error('Столбец «Регистрация ИАС «Спорт» ID (С)» уже существует, но находится не рядом с ID. Переместите его сразу после столбца ID вручную.');
  }

  if (idIndex < 0 && oldIdIndex >= 0) {
    idIndex = oldIdIndex;
    sheet.getRange(1, idIndex + 1).setValue(idName).setBackground(CONFIG.YELLOW);
    renamed = true;
  } else if (idIndex >= 0) {
    sheet.getRange(1, idIndex + 1).setBackground(CONFIG.YELLOW);
  } else {
    throw new Error('Не найден столбец «ID номер МГФСО (С)» или «ИАС «Спорт» ID (С)».');
  }

  if (registrationIndex < 0) {
    sheet.insertColumnAfter(idIndex + 1);
    registrationIndex = idIndex + 1;
    sheet.getRange(1, registrationIndex + 1)
      .setNumberFormat('@')
      .setValue(registrationName)
      .setBackground(CONFIG.YELLOW);
    created = true;
  } else {
    sheet.getRange(1, registrationIndex + 1).setBackground(CONFIG.YELLOW);
  }

  return {
    idColumn: idIndex + 1,
    registrationColumn: registrationIndex + 1,
    renamed,
    created
  };
}

/**
 * Собирает данные строки только по разрешенным колонкам.
 * @param {Array<*>} row Значения строки.
 * @param {string[]} header Заголовки.
 * @param {string[]} backgrounds Цвета ячеек строки.
 * @param {number[]} allowedCols Индексы разрешенных колонок.
 */
function prepareRowForClient(row, header, backgrounds, allowedCols, sourceRowIndex = null, options = {}) {
  const totalStartedAt = Date.now();
  const editConfig = getActiveEditConfig_();
  const loginCol = header.indexOf(CONFIG.AUTH.loginHeader);
  const birthDateCol = header.indexOf(CONFIG.AUTH.passwordHeader);
  const snilsCol = header.indexOf(CONFIG.AUTH.snilsHeader);
  const authIdentity = {
    fio: loginCol >= 0 ? formatCellValue(row[loginCol]).trim() : '',
    birthDate: birthDateCol >= 0 ? formatAuthPasswordValue_(row[birthDateCol]).trim() : '',
    snils: snilsCol >= 0 ? normalizeSnils(row[snilsCol]) : ''
  };
  const trainingGroupCol = header.indexOf(TRAINING_CONFIG.athleteGroupHeader);
  const trainingGroup = trainingGroupCol >= 0
    ? formatCellValue(row[trainingGroupCol]).trim()
    : '';

  const baseResponseStartedAt = Date.now();
  const response = {
    sourceRowIndex,
    authIdentity,
    canFillTraining: canFillTraining_(authIdentity.fio, trainingGroup),
    header: allowedCols.map(i => header[i]),
    row: allowedCols.map(i => formatCellValue(row[i])),
    colors: allowedCols.map(i => backgrounds[i]),
    // FILE-поля хранят URL только на сервере. Клиент получает признак наличия,
    // а содержимое файла выдаётся отдельным авторизованным запросом.
    fileStates: allowedCols.map(i => {
      const fieldConfig = getDocumentFieldConfig_(header[i], editConfig);
      return fieldConfig && fieldConfig.rule === 'FILE'
        ? { hasFile: Boolean(formatCellValue(row[i]).trim()) }
        : null;
    })
  };

  logStage('Подготовка ответа: базовые данные спортсмена', baseResponseStartedAt);

  // Конфигурация редактирования передаётся вместе с успешным входом,
  // чтобы браузеру не требовался отдельный запрос getEditConfig().
  const editConfigStartedAt = Date.now();
  if (options.includeEditConfig === true) response.editConfig = editConfig;
  logStage('Подготовка ответа: добавление конфигурации полей', editConfigStartedAt);

  // Для администратора выдаётся короткоживущий пропуск на отдельную
  // фоновую загрузку полного справочника. Сам список в ответ входа не включается.
  if (options.includeAthleteDirectory === true && canLoadAthleteDirectory_(authIdentity.fio)) {
    const directoryTicketStartedAt = Date.now();
    try {
      response.athleteDirectoryToken = createAthleteDirectoryAccessToken_(authIdentity);
      if (!response.athleteDirectoryToken) response.athleteDirectoryLoadFailed = true;
    } catch (error) {
      // Неудача выдачи пропуска не должна отменять успешный вход.
      Logger.log('Не удалось выдать доступ к фоновому справочнику спортсменов: ' + error.message);
      response.athleteDirectoryLoadFailed = true;
    }
    logStage('Подготовка ответа: выдача доступа к справочнику', directoryTicketStartedAt);
  }

  logStage('Подготовка ответа: общая длительность', totalStartedAt);
  return response;
}

/**
 * Техническое логирование этапов выполнения (для поиска зависаний).
 * @param {string} stage
 * @param {number} startedAt
 */
function logStage(stage, startedAt) {
  const elapsed = Date.now() - startedAt;
  Logger.log(`[AUTH][${elapsed}ms] ${stage}`);
}

/**
 * Проверяет логин/дату рождения и возвращает персональные данные для UI.
 * @param {string} login ФИО.
 * @param {string} password Дата рождения в формате ДД.ММ.ГГГГ.
 * @param {Object} [clientInfo={}] Данные об устройстве.
 * @returns {Object}
 */
/**
 * Прикрепляет к ответу событие для отдельной фоновой записи журнала.
 * Тихие проверки не должны создавать записи.
 */
function attachAuthLogEvent_(response, clientInfo, status, adminFio = '') {
  if (clientInfo && clientInfo.silent) return response;
  return Object.assign({}, response, {
    logEvent: {
      status: String(status || ''),
      adminFio: String(adminFio || '').trim()
    }
  });
}

/**
 * Проверяет реквизиты и возвращает данные спортсмена.
 * Запись результата в журнал выполняется браузером отдельным фоновым вызовом
 * после получения этого ответа и не задерживает авторизацию.
 */
function checkLogin(login, password, clientInfo = {}, snils = '', sessionId = '', adminFio = '') {
  const startedAt = Date.now();
  logStage('Начало checkLogin', startedAt);

  const sheetOpenStartedAt = Date.now();
  const sheet = getSheet(CONFIG.RESULT_SHEET_NAME);
  logStage('checkLogin: получение листа «Результат»', sheetOpenStartedAt);

  if (!sheet) {
    return attachAuthLogEvent_(
      { error: 'Лист с результатами не найден.' },
      clientInfo, 'Лист не найден', adminFio
    );
  }

  const boundsStartedAt = Date.now();
  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  logStage(`checkLogin: границы листа rows=${lastRow}, cols=${lastCol}`, boundsStartedAt);

  if (lastRow < 2 || lastCol < 1) {
    return attachAuthLogEvent_(
      { error: 'Таблица пуста.' },
      clientInfo, 'Таблица пуста', adminFio
    );
  }

  const headerStartedAt = Date.now();
  const header = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(String);
  logStage('checkLogin: чтение заголовков', headerStartedAt);

  const headerColorsStartedAt = Date.now();
  const headerColors = sheet.getRange(1, 1, 1, lastCol).getBackgrounds()[0];
  logStage('checkLogin: чтение цветов заголовков', headerColorsStartedAt);

  let authCols;
  let allowedCols;

  try {
    authCols = getAuthColumnIndexes(header);
    allowedCols = getAllowedColumnIndexes(headerColors);
  } catch (_error) {
    return attachAuthLogEvent_(
      { error: 'Ошибка структуры таблицы.' },
      clientInfo, 'Ошибка конфигурации столбцов', adminFio
    );
  }

  const rowCount = lastRow - 1;
  const normalizedLogin = normalizeLogin(login);
  const snilsCol = getSnilsColumnIndex(header);
  const authColumnsStartedAt = Date.now();
  const { logins, passwords, snilsValues } = loadAuthColumns(sheet, rowCount, authCols, snilsCol);
  const expectedSnils = normalizeSnils(snils);
  logStage('checkLogin: загрузка столбцов ФИО/даты/СНИЛС', authColumnsStartedAt);

  const searchStartedAt = Date.now();
  for (let i = 0; i < rowCount; i++) {
    const rowLogin = normalizeLogin(logins[i][0]);
    const rowPassword = formatAuthPasswordValue_(passwords[i][0]).trim();

    if (rowLogin === normalizedLogin && rowPassword === password) {
      const rowSnils = snilsValues ? normalizeSnils(snilsValues[i][0]) : '';
      const matchedFio = formatCellValue(logins[i][0]).trim();
      const logAdminFio = canLoadAthleteDirectory_(matchedFio) ? matchedFio : adminFio;
      logStage(`checkLogin: найдено совпадение на строке ${i + 2}`, searchStartedAt);

      if (rowSnils && rowSnils !== expectedSnils) {
        const snilsVisible = Boolean(clientInfo.snilsVisible);
        const snilsStatus = expectedSnils && snilsVisible ? 'Неверный СНИЛС' : 'Требуется ввод СНИЛС';
        logStage(
          expectedSnils && snilsVisible
            ? 'Совпадение найдено, СНИЛС неверный'
            : 'Совпадение найдено, требуется СНИЛС',
          startedAt
        );
        return attachAuthLogEvent_({
          requiresSnils: true,
          snilsError: expectedSnils && snilsVisible ? 'invalid' : 'required'
        }, clientInfo, snilsStatus, logAdminFio);
      }

      const rowIndex = i + 2;

      const rowValuesStartedAt = Date.now();
      const row = sheet.getRange(rowIndex, 1, 1, lastCol).getValues()[0];
      logStage('checkLogin: чтение найденной строки (' + lastCol + ' столбцов)', rowValuesStartedAt);

      const rowColorsStartedAt = Date.now();
      const rowBackgrounds = sheet.getRange(rowIndex, 1, 1, lastCol).getBackgrounds()[0];
      logStage('checkLogin: чтение цветов найденной строки', rowColorsStartedAt);

      const responseStartedAt = Date.now();
      const response = prepareRowForClient(row, header, rowBackgrounds, allowedCols, rowIndex, {
        includeAthleteDirectory: clientInfo.silent !== true,
        includeEditConfig: clientInfo.silent !== true
      });
      logStage('checkLogin: полная подготовка ответа после совпадения', responseStartedAt);
      logStage('checkLogin: полное выполнение', startedAt);
      return attachAuthLogEvent_(response, clientInfo, 'Удачный вход', logAdminFio);
    }
  }

  logStage('checkLogin: перебор строк без совпадения', searchStartedAt);
  logStage('Совпадение не найдено', startedAt);
  return attachAuthLogEvent_(
    { error: 'Неправильно введены ФИО или дата рождения.' },
    clientInfo, 'Неудачный вход: ФИО/дата', adminFio
  );
}

/**
 * Второй фактор: проверка СНИЛС после успешного совпадения ФИО и даты рождения.
 * @param {string} login ФИО.
 * @param {string} password Дата рождения.
 * @param {string} snils СНИЛС из формы.
 * @param {Object} [clientInfo={}] Данные клиента.
 * @returns {Object}
 */
function verifySnils(login, password, snils, clientInfo = {}, sessionId = '', adminFio = '') {
  const startedAt = Date.now();
  logStage('Начало verifySnils', startedAt);

  const sheet = getSheet(CONFIG.RESULT_SHEET_NAME);
  if (!sheet) {
    return { error: 'Лист с результатами не найден.' };
  }

  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();

  if (lastRow < 2 || lastCol < 1) {
    return { error: 'Таблица пуста.' };
  }

  const header = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(String);
  const headerColors = sheet.getRange(1, 1, 1, lastCol).getBackgrounds()[0];

  let authCols;
  let allowedCols;
  try {
    authCols = getAuthColumnIndexes(header);
    allowedCols = getAllowedColumnIndexes(headerColors);
  } catch (_error) {
    return { error: 'Ошибка структуры таблицы.' };
  }

  const snilsCol = getSnilsColumnIndex(header);
  if (snilsCol === -1) {
    return { error: 'Ошибка структуры таблицы.' };
  }

  const rowCount = lastRow - 1;
  const { logins, passwords, snilsValues } = loadAuthColumns(sheet, rowCount, authCols, snilsCol);
  logStage('Загружены колонки для проверки СНИЛС', startedAt);

  const normalizedLogin = normalizeLogin(login);
  const expectedSnils = normalizeSnils(snils);

  for (let i = 0; i < rowCount; i++) {
    const rowLogin = normalizeLogin(logins[i][0]);
    const rowPassword = formatAuthPasswordValue_(passwords[i][0]).trim();

    if (rowLogin === normalizedLogin && rowPassword === password) {
      const rowSnils = normalizeSnils(snilsValues[i][0]);
      if (!rowSnils) {
        const rowIndex = i + 2;
        const row = sheet.getRange(rowIndex, 1, 1, lastCol).getValues()[0];
        const rowBackgrounds = sheet.getRange(rowIndex, 1, 1, lastCol).getBackgrounds()[0];
        const authenticatedFio = formatCellValue(row[authCols.loginCol]).trim();
        const logAdminFio = canLoadAthleteDirectory_(authenticatedFio) ? authenticatedFio : adminFio;
        logAuthAttempt({ login, password, snils, clientInfo, sessionId, adminFio: logAdminFio, status: 'Удачный вход без СНИЛС' });
        return prepareRowForClient(row, header, rowBackgrounds, allowedCols, rowIndex, {
          includeAthleteDirectory: clientInfo.silent !== true,
          includeEditConfig: clientInfo.silent !== true
        });
      }

      if (rowSnils !== expectedSnils) {
        const matchedFio = formatCellValue(logins[i][0]).trim();
        const logAdminFio = canLoadAthleteDirectory_(matchedFio) ? matchedFio : adminFio;
        logAuthAttempt({ login, password, snils, clientInfo, sessionId, adminFio: logAdminFio, status: 'Неверный СНИЛС' });
        return { error: 'Неверный СНИЛС.' };
      }

      const rowIndex = i + 2;
      const row = sheet.getRange(rowIndex, 1, 1, lastCol).getValues()[0];
      const rowBackgrounds = sheet.getRange(rowIndex, 1, 1, lastCol).getBackgrounds()[0];
      const authenticatedFio = formatCellValue(row[authCols.loginCol]).trim();
      const logAdminFio = canLoadAthleteDirectory_(authenticatedFio) ? authenticatedFio : adminFio;
      logAuthAttempt({ login, password, snils, clientInfo, sessionId, adminFio: logAdminFio, status: 'Удачный вход по СНИЛС' });
      logStage('СНИЛС подтвержден, данные строки загружены', startedAt);
      return prepareRowForClient(row, header, rowBackgrounds, allowedCols, rowIndex, {
          includeAthleteDirectory: clientInfo.silent !== true,
          includeEditConfig: clientInfo.silent !== true
        });
    }
  }

  return { error: 'Неправильно введены ФИО или дата рождения.' };
}

/*************************************************
 * ПОСЕЩАЕМОСТЬ: ПОДБОР ФИО
 *************************************************/
/**
 * Подбирает полные ФИО по списку сокращенных записей.
 * @param {string[]} inputs Введенные сокращенные ФИО.
 * @returns {Array<Object|null>}
 */
function findAuthenticatedResultRowForAccess_(login, password, snils) {
  const normalizedLogin = normalizeLogin(login);
  const normalizedPassword = String(password || '').trim();
  if (!normalizedLogin || !normalizedPassword) return null;

  const sheet = getSheet(CONFIG.RESULT_SHEET_NAME);
  if (!sheet) return null;

  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  if (lastRow < 2 || lastCol < 1) return null;

  const header = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(String);
  const authCols = getAuthColumnIndexes(header);
  const snilsCol = getSnilsColumnIndex(header);
  const rowCount = lastRow - 1;
  const { logins, passwords, snilsValues } = loadAuthColumns(sheet, rowCount, authCols, snilsCol);
  const normalizedSnils = normalizeSnils(snils);
  const groupCol = header.indexOf(TRAINING_CONFIG.athleteGroupHeader);

  for (let i = 0; i < rowCount; i++) {
    const rowLogin = normalizeLogin(logins[i][0]);
    const rowPassword = formatAuthPasswordValue_(passwords[i][0]).trim();
    if (rowLogin !== normalizedLogin || rowPassword !== normalizedPassword) continue;

    const rowSnils = snilsValues ? normalizeSnils(snilsValues[i][0]) : '';
    if (rowSnils && (!normalizedSnils || rowSnils !== normalizedSnils)) return null;

    const fio = formatCellValue(logins[i][0]).trim();
    const group = groupCol >= 0
      ? formatCellValue(sheet.getRange(i + 2, groupCol + 1).getValue()).trim()
      : '';
    return {
      fio,
      birthDate: rowPassword,
      snils: rowSnils,
      group,
      rowIndex: i + 2
    };
  }

  return null;
}

/**
 * Подбирает ФИО только после серверной проверки права на заполнение.
 * @param {string[]} inputs Введённые сокращённые ФИО.
 * @param {string} login Подтверждаемое ФИО пользователя.
 * @param {string} password Дата рождения.
 * @param {string} snils СНИЛС, если он указан в карточке.
 * @param {string} adminAccessToken Подписанный сервером административный пропуск.
 * @returns {Array<Object|null>}
 */
function findNames(inputs, login, password, snils, adminAccessToken = '') {
  const authenticatedRow = findAuthenticatedResultRowForAccess_(login, password, snils);
  if (!authenticatedRow) {
    throw new Error('Для подбора ФИО необходимо повторно подтвердить вход.');
  }

  const hasAdminAccess = Boolean(verifyAdminAccessToken_(adminAccessToken, authenticatedRow));
  if (!canFillTraining_(authenticatedRow.fio, authenticatedRow.group) && !hasAdminAccess) {
    throw new Error('Нет права на подбор ФИО для заполнения посещаемости.');
  }

  const values = Array.isArray(inputs) ? inputs : [];
  const fullNames = loadFullNames();
  return values.map(input => processInput(input, fullNames));
}

/**
 * Возвращает ключ кэша ФИО с учётом настроенного столбца.
 * @returns {string}
 */
function getFullNamesCacheKey_() {
  // Новая схема разбора ФИО несовместима с объектами, сохранёнными старой версией.
  return `${TechnicalConfig.NAMES_CACHE_KEY}:v3:${TRAINING_CONFIG.athleteNameHeader}`;
}

/**
 * Загружает полные ФИО из настроенного столбца листа результатов.
 * Для ускорения используется краткоживущий кэш ScriptCache.
 * @returns {Array<{original:string,last:string,first:string,middle:string}>}
 */
function loadFullNames() {
  const cache = CacheService.getScriptCache();
  const cacheKey = getFullNamesCacheKey_();
  const cached = cache.get(cacheKey);
  if (cached) {
    return JSON.parse(cached);
  }

  const sheet = getSheet(CONFIG.RESULT_SHEET_NAME);
  if (!sheet || sheet.getLastRow() < 2 || sheet.getLastColumn() < 1) return [];

  const header = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(String);
  const fioCol = header.indexOf(TRAINING_CONFIG.athleteNameHeader);
  if (fioCol === -1) {
    throw new Error(`В листе «${CONFIG.RESULT_SHEET_NAME}» нет столбца ФИО «${TRAINING_CONFIG.athleteNameHeader}».`);
  }

  const values = sheet
    .getRange(2, fioCol + 1, sheet.getLastRow() - 1, 1)
    .getValues()
    .flat()
    .filter(String)
    .map(normalizeFullName);

  cache.put(cacheKey, JSON.stringify(values), TRAINING_CONFIG.NAMES_CACHE_TTL_SECONDS);
  return values;
}


/**
 * Подбирает лучшие варианты полного ФИО для одного ввода.
 * @param {string} input Сокращенное ФИО.
 * @param {Array<Object>} fullNames Полный справочник ФИО.
 * @returns {{selected:string,options:string[]}|null}
 */
function processInput(input, fullNames) {
  const short = normalizeShortName(input);
  if (!short) return null;

  const maxErrors = TRAINING_CONFIG.maxNameMatchErrors;
  const matches = fullNames
    .map(full => calculateMatch(short, full, maxErrors))
    .filter(Boolean)
    .sort((a, b) => a.totalCost - b.totalCost);

  if (!matches.length) return null;

  const exactLast = matches.filter(m => m.lastCost === 0);
  const selected = exactLast.length === 1 ? exactLast[0].original : matches[0].original;

  const top = matches.slice(0, TRAINING_CONFIG.nameMatchOptionsLimit);
  if (!top.some(m => m.original === selected)) {
    const selectedMatch = matches.find(m => m.original === selected);
    if (selectedMatch) {
      top.pop();
      top.unshift(selectedMatch);
    }
  }

  const bestCost = top.length ? top[0].totalCost : null;
  const sameBestCount = bestCost === null ? 0 : top.filter(m => m.totalCost === bestCost).length;
  const shouldAutoSelect = sameBestCount <= 1;

  return {
    selected: shouldAutoSelect ? selected : '',
    options: top.map(m => m.original)
  };
}


/**
 * Возвращает список последних тренировок из внешней таблицы ответов.
 * Порядок: в таблице сверху-вниз, на сайте снизу-вверх.
 * @returns {Array<{timestamp:string,date:string,coach:string,place:string,fio:string,fioGroups:Array<{group:string,names:string[]}>}>}
 */
function getTrainingHistory() {
  const trainingSpreadsheetUrl = String(TRAINING_CONFIG.spreadsheetUrl || '').trim();
  if (!trainingSpreadsheetUrl) return [];
  const ss = SpreadsheetApp.openById(extractGoogleResourceId_(trainingSpreadsheetUrl));
  const sheet = ss.getSheetByName(TRAINING_CONFIG.responseSheetName);
  if (!sheet) return [];

  const values = sheet.getDataRange().getValues();
  if (values.length < 2) return [];

  const header = values[0].map(String);
  const tsCol = header.indexOf(TRAINING_CONFIG.headers.timestamp);
  const dateCol = header.indexOf(TRAINING_CONFIG.headers.date);
  const coachCol = header.indexOf(TRAINING_CONFIG.headers.coach);
  const placeCol = header.indexOf(TRAINING_CONFIG.headers.place);

  if (tsCol === -1 || dateCol === -1 || coachCol === -1 || placeCol === -1) return [];

  const fioGroupMap = loadTrainingGroupMap();
  const startCol = TRAINING_CONFIG.responseFioStartColumn;
  const endCol = TRAINING_CONFIG.responseFioEndColumn;

  const rows = values.slice(1)
    .filter(row => row.some(cell => String(cell || '').trim() !== ''))
    .map(row => {
      const fioNames = extractFioNamesFromRow(row, startCol, endCol);
      const fioGroups = buildFioGroups(fioNames, fioGroupMap);
      const fioMerged = fioNames.join('\n');

      return {
        timestamp: formatTrainingCell(row[tsCol]),
        date: formatTrainingCell(row[dateCol]),
        coach: formatTrainingCell(row[coachCol]),
        place: formatTrainingCell(row[placeCol]),
        fio: fioMerged,
        fioGroups
      };
    })
    .reverse();

  return rows;
}

/**
 * Загружает соответствие ФИО -> тренировочная группа.
 * @returns {Object<string,string>}
 */
function loadTrainingGroupMap() {
  const ss = getSpreadsheet();
  const sheet = ss.getSheetByName(CONFIG.RESULT_SHEET_NAME);
  if (!sheet) return {};

  const values = sheet.getDataRange().getValues();
  if (values.length < 2) return {};

  const header = values[0].map(String);
  const fioCol = header.indexOf(TRAINING_CONFIG.athleteNameHeader);
  const groupCol = header.indexOf(TRAINING_CONFIG.athleteGroupHeader);
  if (fioCol === -1 || groupCol === -1) return {};

  const map = {};
  values.slice(1).forEach(row => {
    const fio = String(row[fioCol] || '').trim();
    const group = String(row[groupCol] || '').trim();
    if (!fio) return;
    map[normalizeTrainingName(fio)] = group || TRAINING_CONFIG.noGroupLabel;
  });

  return map;
}

/**
 * Извлекает ФИО из диапазона столбцов строки ответа.
 * @param {Array<*>} row
 * @param {number} startCol
 * @param {number} endCol
 * @returns {string[]}
 */
function extractFioNamesFromRow(row, startCol, endCol) {
  const names = [];

  row.slice(startCol, endCol + 1).forEach(value => {
    const parts = String(value || '')
      .replace(/\r/g, '\n')
      .replace(/,\s*/g, '\n')
      .split(/\n+/)
      .map(s => s.trim())
      .filter(Boolean);

    parts.forEach(name => names.push(name));
  });

  return names;
}

/**
 * Группирует ФИО по тренировочным группам.
 * @param {string[]} fioNames
 * @param {Object<string,string>} fioGroupMap
 * @returns {Array<{group:string,names:string[]}>}
 */
function buildFioGroups(fioNames, fioGroupMap) {
  const groups = {};
  const order = [];

  fioNames.forEach(name => {
    const normalized = normalizeTrainingName(name);
    const group = fioGroupMap[normalized] || TRAINING_CONFIG.noGroupLabel;
    if (!groups[group]) {
      groups[group] = [];
      order.push(group);
    }
    groups[group].push(name);
  });

  return order.map(group => ({ group, names: groups[group] }));
}

/**
 * Нормализация ФИО для сопоставления тренировочной группы.
 * @param {string} value
 * @returns {string}
 */
function normalizeTrainingName(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Форматирует значение ячейки для блока истории тренировок.
 * @param {*} value
 * @returns {string}
 */
function formatTrainingCell(value) {
  if (value instanceof Date) {
    const hasTime = value.getHours() !== 0 || value.getMinutes() !== 0 || value.getSeconds() !== 0;
    const pattern = hasTime ? `${CONFIG.DATE_FORMAT} HH:mm:ss` : CONFIG.DATE_FORMAT;
    return Utilities.formatDate(value, CONFIG.TIMEZONE, pattern);
  }
  return String(value ?? '');
}

/**
 * Базовая нормализация текстового ввода.
 * @param {*} text Исходный текст.
 * @returns {string}
 */
function normalize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/\./g, '')
    .replace(/\s+/g, '');
}

/**
 * Делит полное ФИО на части: фамилия, имя, отчество.
 * @param {string} text Полное ФИО.
 */
function normalizeFullName(text) {
  const clean = normalize(text);
  const m = clean.match(/^([а-я]+)([а-я]+)?([а-я]+)?$/) || [];

  return {
    original: text,
    last: m[1] || '',
    first: m[2] || '',
    middle: m[3] || ''
  };
}

/**
 * Нормализует сокращенный ввод вида "ФамилияИ".
 * @param {string} text Ввод пользователя.
 * @returns {{last:string, tail:string}|null}
 */
function normalizeShortName(text) {
  if (!text) return null;

  const clean = normalize(text);
  const m = clean.match(/^([а-я]+)([а-я]*)$/);
  if (!m) return null;

  return { last: m[1], tail: m[2] };
}

/**
 * Стоимость fuzzy-сопоставления префикса (Левенштейн) в пределах maxErrors.
 * @param {string} text Эталонный текст.
 * @param {string} pattern Шаблон.
 * @param {number} maxErrors Допустимый бюджет ошибок.
 * @returns {number}
 */
function fuzzyPrefixCost(text, pattern, maxErrors) {
  if (!pattern) return 0;
  if (!text) return Infinity;

  let min = Infinity;
  const minLen = Math.max(1, pattern.length - maxErrors);
  const maxLen = Math.min(text.length, pattern.length + maxErrors);

  for (let len = minLen; len <= maxLen; len++) {
    const d = levenshtein(text.slice(0, len), pattern);
    if (d < min) min = d;
  }

  return min;
}

/**
 * Расстояние Левенштейна между строками.
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));

  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
    }
  }

  return dp[m][n];
}

/**
 * Считает качество совпадения сокращенного ФИО с полным.
 * @param {{last:string,tail:string}} short Сокращенный ввод.
 * @param {{original:string,last:string,first:string,middle:string}} full Полное ФИО.
 * @param {number} maxErrors Бюджет ошибок.
 * @returns {{original:string,lastCost:number,totalCost:number}|null}
 */
function calculateMatch(short, full, maxErrors) {
  let budget = maxErrors;

  const lastCost = fuzzyPrefixCost(full.last, short.last, budget);
  if (lastCost > budget) return null;
  budget -= lastCost;

  let tailCost = 0;
  if (short.tail) {
    const costs = [
      fuzzyPrefixCost(full.first, short.tail, budget),
      fuzzyPrefixCost(full.middle, short.tail, budget),
      fuzzyPrefixCost(full.first + full.middle, short.tail, budget)
    ];
    tailCost = Math.min(...costs);
    if (tailCost > budget) return null;
  }

  return {
    original: full.original,
    lastCost,
    totalCost: lastCost + tailCost
  };
}


/**
 * Возвращает браузеру конфигурацию редактирования из единственного
 * серверного источника истины. Клиент использует её только для UI/UX;
 * updateResultCell() всё равно проверяет права по опубликованному серверному снимку.
 * @returns {{rules:Object, fields:Object}}
 */
function getEditConfig() {
  return getActiveEditConfig_();
}

function getMaxEnrollmentYear_(editConfig = null) {
  const activeConfig = editConfig || getActiveEditConfig_();
  return new Date().getFullYear() + activeConfig.rules.YEAR.maxOffset;
}

function isEnrollmentYearInRange_(value, editConfig = null) {
  const activeConfig = editConfig || getActiveEditConfig_();
  const year = Number(value);
  return Number.isInteger(year) && year >= activeConfig.rules.YEAR.min && year <= getMaxEnrollmentYear_(activeConfig);
}

function isValidRuDate_(value) {
  const match = String(value || '').match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  if (!match) return false;

  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);

  if (month < 1 || month > 12) return false;
  if (day < 1) return false;

  const daysInMonth = new Date(year, month, 0).getDate();
  return day <= daysInMonth;
}

function canEditDocumentField_(fieldConfig, adminAccessToken = '', authenticatedIdentity = null) {
  if (!fieldConfig) return false;
  if (fieldConfig.editable === true) return true;
  return fieldConfig.editable === 'admin' &&
    Boolean(verifyAdminAccessToken_(adminAccessToken, authenticatedIdentity));
}

function validateEditableFieldValue_(columnName, value, adminAccessToken = '', authenticatedIdentity = null) {
  const editConfig = getActiveEditConfig_();
  const fieldConfig = getDocumentFieldConfig_(columnName, editConfig);
  if (!fieldConfig) throw new Error('Поле не настроено для редактирования.');
  if (!canEditDocumentField_(fieldConfig, adminAccessToken, authenticatedIdentity)) throw new Error('Изменение этого поля запрещено.');

  const rule = editConfig.rules[fieldConfig.rule];
  if (!rule) throw new Error('Для поля не найдено правило проверки.');

  if (rule.special === 'file') {
    throw new Error('Файл можно изменить только через прикрепление.');
  }

  const normalizedValue = String(value ?? '').trim();
  if (normalizedValue === '') {
    if (fieldConfig.required) throw new Error('Обязательное поле нельзя оставить пустым.');
    return { fieldConfig, rule, value: normalizedValue };
  }

  if (!new RegExp(rule.regex).test(normalizedValue)) {
    throw new Error(`Значение поля "${columnName}" не соответствует правилу: ${fieldConfig.rule}.`);
  }

  if (rule.special === 'year' && !isEnrollmentYearInRange_(normalizedValue, editConfig)) {
    throw new Error(`Год должен быть в диапазоне ${editConfig.rules.YEAR.min}-${getMaxEnrollmentYear_(editConfig)}.`);
  }

  if (rule.special === 'date' && !isValidRuDate_(normalizedValue)) {
    throw new Error(`Значение поля "${columnName}" не является корректной календарной датой.`);
  }

  return { fieldConfig, rule, value: normalizedValue };
}

function buildSiteEditNote_(existingNote, historyTimestamp, newValue) {
  const note = String(existingNote || '');
  const historyLine = `С: ${historyTimestamp}, ${newValue}`;
  return note ? `${historyLine}\n${note}` : historyLine;
}

function prependSiteEditNote_(cell, historyTimestamp, newValue) {
  cell.setNote(buildSiteEditNote_(cell.getNote(), historyTimestamp, newValue));
}

function parseRuDateToDate_(value) {
  const match = String(value || '').match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  if (!match) return null;

  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);

  return new Date(year, month - 1, day);
}

function setValueWithSiteEditNote_(cell, newValue, historyTimestamp, options = {}) {
  const oldValue = formatCellValue(cell.getValue()).trim();
  if (oldValue === newValue) return false;

  let valueToSet = newValue;

  if (options.isDate) {
    valueToSet = parseRuDateToDate_(newValue);

    if (!valueToSet) {
      throw new Error('Не удалось преобразовать дату.');
    }
  }

  cell.setValue(valueToSet);
  prependSiteEditNote_(cell, historyTimestamp, newValue);

  return true;
}

function runFieldOnSaveAction_(fieldConfig, sheet, header, rowIndex, historyTimestamp) {
  if (fieldConfig.onSave !== 'UPDATE_SCHOOL_DATE') return false;
  const schoolUpdatedCol = header.indexOf(DOCUMENTS_CONFIG.schoolInfoUpdatedHeader);
  if (schoolUpdatedCol === -1) return false;
  const timestamp = historyTimestamp;
  const cell = sheet.getRange(rowIndex, schoolUpdatedCol + 1);
  return setValueWithSiteEditNote_(cell, timestamp, historyTimestamp);
}

/**
 * Обновляет одну ячейку на листе "Результат" по названию колонки для авторизованной строки.
 * @param {string} login
 * @param {string} password
 * @param {string} snils
 * @param {string} columnName
 * @param {string} value
 * @param {string} [adminAccessToken] Подписанный сервером административный пропуск.
 * @returns {{ok:boolean}}
 */
function updateResultCell(login, password, snils, columnName, value, adminAccessToken = '') {
  const sheet = getSheet(CONFIG.RESULT_SHEET_NAME);
  if (!sheet) throw new Error('Лист с результатами не найден.');

  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  if (lastRow < 2 || lastCol < 1) throw new Error('Таблица пуста.');

  const header = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(String);
  const targetCol = header.indexOf(String(columnName || ''));
  if (targetCol === -1) throw new Error('Колонка не найдена.');

  const authCols = getAuthColumnIndexes(header);
  const snilsCol = getSnilsColumnIndex(header);
  const rowCount = lastRow - 1;
  const { logins, passwords, snilsValues } = loadAuthColumns(sheet, rowCount, authCols, snilsCol);

  const normalizedLogin = normalizeLogin(login);
  const normalizedSnils = normalizeSnils(snils);

  for (let i = 0; i < rowCount; i++) {
    const rowLogin = normalizeLogin(logins[i][0]);
    const rowPassword = formatAuthPasswordValue_(passwords[i][0]).trim();
    if (rowLogin !== normalizedLogin || rowPassword !== String(password || '').trim()) continue;

    const rowSnils = snilsValues ? normalizeSnils(snilsValues[i][0]) : '';
    if (rowSnils && (!normalizedSnils || rowSnils !== normalizedSnils)) continue;

    const authenticatedIdentity = {
      fio: formatCellValue(logins[i][0]).trim(),
      birthDate: rowPassword,
      snils: rowSnils
    };
    const validation = validateEditableFieldValue_(
      columnName, value, adminAccessToken, authenticatedIdentity
    );

    const rowIndex = i + 2;
    const cell = sheet.getRange(rowIndex, targetCol + 1);
    const oldValue = formatCellValue(cell.getValue()).trim();
    const identityChanged = Boolean(validation.fieldConfig.isIdentityField && oldValue !== validation.value);
    const historyTimestamp = Utilities.formatDate(new Date(), CONFIG.TIMEZONE, `${CONFIG.DATE_FORMAT} HH:mm:ss`);
    const changed = setValueWithSiteEditNote_(cell, validation.value, historyTimestamp, {
      isDate: validation.rule.special === 'date'
    });
    const onSaveChanged = changed
      ? runFieldOnSaveAction_(validation.fieldConfig, sheet, header, rowIndex, historyTimestamp)
      : false;

    const response = { ok: true, identityChanged: changed && identityChanged, changed, onSaveChanged };
    if (identityChanged && changed) {
      // Возвращаем именно сохранённые сервером реквизиты и повторно вычисленное
      // право заполнения посещаемости для той же строки.
      const updatedRow = sheet.getRange(rowIndex, 1, 1, lastCol).getValues()[0];
      const loginCol = authCols.loginCol;
      const birthDateCol = authCols.passCol;
      const updatedSnilsCol = getSnilsColumnIndex(header);
      const groupCol = header.indexOf(TRAINING_CONFIG.athleteGroupHeader);
      const updatedFio = formatCellValue(updatedRow[loginCol]).trim();
      const updatedBirthDate = formatAuthPasswordValue_(updatedRow[birthDateCol]).trim();
      const updatedSnils = updatedSnilsCol >= 0 ? normalizeSnils(updatedRow[updatedSnilsCol]) : '';
      const updatedGroup = groupCol >= 0 ? formatCellValue(updatedRow[groupCol]).trim() : '';

      response.authIdentity = {
        fio: updatedFio,
        birthDate: updatedBirthDate,
        snils: updatedSnils
      };
      response.canFillTraining = canFillTraining_(updatedFio, updatedGroup);
    }
    return response;
  }

  throw new Error('Строка для обновления не найдена.');
}

/**
 * Подставляет значения указанной строки в шаблон имени.
 * Заголовки таблицы указываются в шаблоне маркерами `{Название столбца}`.
 * @param {{template:string}} namingConfig Конфигурация шаблона.
 * @param {string[]} header Заголовки листа «Результат».
 * @param {Array<*>} row Значения строки пользователя.
 * @returns {string}
 */
function renderAttachmentTemplate_(namingConfig, header, row) {
  if (!namingConfig || !String(namingConfig.template || '').trim()) {
    throw new Error('Шаблон имени вложения не настроен.');
  }

  const result = String(namingConfig.template).replace(/\{([^{}]*)\}/g, (_, marker) => {
    const columnName = String(marker).trim();
    if (!columnName) {
      throw new Error('В шаблоне имени указан пустой маркер столбца.');
    }
    const columnIndex = header.indexOf(columnName);
    if (columnIndex === -1) {
      throw new Error(`В листе «${CONFIG.RESULT_SHEET_NAME}» нет столбца «${columnName}» из шаблона.`);
    }
    const value = formatCellValue(row[columnIndex]).trim();
    // Пустая ячейка — допустимая часть имени. Это отличается от отсутствующего
    // заголовка, который проверяется выше и по-прежнему является ошибкой
    // настройки шаблона.
    return value;
  });

  return sanitizeDriveName_(result);
}

/**
 * Удаляет символы, недопустимые в имени объекта Google Drive, и лишние пробелы.
 * @param {string} value Исходное имя.
 * @returns {string}
 */
function sanitizeDriveName_(value) {
  const name = String(value || '').replace(/[\\/\u0000]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!name) throw new Error('После обработки шаблона получилось пустое имя.');
  return name;
}

/**
 * Возвращает расширение исходного файла, включая точку, либо пустую строку.
 * @param {string} fileName Имя исходного файла.
 * @returns {string}
 */
function getFileExtension_(fileName) {
  const baseName = String(fileName || '').trim();
  const dotIndex = baseName.lastIndexOf('.');
  return dotIndex > 0 && dotIndex < baseName.length - 1 ? baseName.slice(dotIndex) : '';
}

/**
 * Находит или создаёт папку пользователя в корневой папке вложений.
 * @param {GoogleAppsScript.Drive.Folder} rootFolder Корневая папка «Пользователи».
 * @param {string} folderName Имя папки пользователя.
 * @returns {GoogleAppsScript.Drive.Folder}
 */
function getOrCreateUserAttachmentsFolder_(rootFolder, folderName) {
  const folders = rootFolder.getFoldersByName(folderName);
  return folders.hasNext() ? folders.next() : rootFolder.createFolder(folderName);
}


function logAttachmentStage_(operation, stage, startedAt) {
  Logger.log(`[ATTACHMENT][${operation}][${Date.now() - startedAt}ms] ${stage}`);
}

/**
 * Возвращает серверный OAuth-токен Яндекс Диска.
 * Токен хранится только в свойствах скрипта и не передаётся браузеру.
 * @returns {string}
 */
function getYandexDiskOAuthToken_() {
  const token = String(PropertiesService.getScriptProperties().getProperty('YANDEX_DISK_OAUTH_TOKEN') || '').trim();
  if (!token) throw new Error('Не настроен OAuth-токен Яндекс Диска в свойствах скрипта.');
  return token;
}

/**
 * Формирует понятную ошибку по HTTP-ответу Яндекс Диска.
 * @param {GoogleAppsScript.URL_Fetch.HTTPResponse} response
 * @param {string} action
 * @returns {Error}
 */
function yandexDiskResponseError_(response, action) {
  const status = response.getResponseCode();
  let detail = '';
  try {
    const data = JSON.parse(response.getContentText());
    detail = String(data.description || data.message || data.error_description || data.error || '');
  } catch (_error) {}
  return new Error('Яндекс Диск: ' + action + ' — ' + (detail || ('HTTP ' + status)) + '.');
}

/**
 * Подготавливает безопасный компонент пути Яндекс Диска.
 * @param {*} value
 * @returns {string}
 */
function sanitizeYandexDiskPathPart_(value) {
  const part = String(value || '')
    .replace(/[\/\\|\u0000-\u001f]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/g, '')
    .trim()
    .slice(0, 200);
  if (!part || part === '.' || part === '..') {
    throw new Error('Не удалось сформировать имя файла или папки для Яндекс Диска.');
  }
  return part;
}

/**
 * Создаёт папку приложения или пользовательскую папку на Яндекс Диске.
 * Ответ 409 означает, что такая папка уже существует.
 * @param {string} path
 * @param {string} token
 */
function ensureYandexDiskFolder_(path, token) {
  const url = 'https://cloud-api.yandex.net/v1/disk/resources?path=' + encodeURIComponent(path);
  const response = UrlFetchApp.fetch(url, {
    method: 'put',
    headers: { Authorization: 'OAuth ' + token },
    muteHttpExceptions: true
  });
  const status = response.getResponseCode();
  if (status === 201 || status === 409) return;
  throw yandexDiskResponseError_(response, 'создание папки');
}

/**
 * Загружает резервную копию файла в папку приложения Яндекс Диска.
 * @param {GoogleAppsScript.Base.Blob} blob
 * @param {string} userFolderName
 * @param {string} fileName
 * @returns {string} Путь app:/..., который записывается в ячейку.
 */
function uploadAttachmentToYandexDisk_(blob, userFolderName, fileName, fileBytes) {
  const token = getYandexDiskOAuthToken_();
  const rootPath = String(DOCUMENTS_CONFIG.yandexDisk.folderRoot || 'app:/Пользователи ДБВv6');
  const userFolder = sanitizeYandexDiskPathPart_(userFolderName);
  const safeFileName = sanitizeYandexDiskPathPart_(fileName);
  const userPath = rootPath + '/' + userFolder;
  const filePath = userPath + '/' + safeFileName;

  const rootCache = CacheService.getScriptCache();
  const rootCacheKey = 'YANDEX_DISK_ROOT_' + Utilities.base64EncodeWebSafe(rootPath).replace(/=+$/g, '');
  if (rootCache.get(rootCacheKey) !== '1') {
    ensureYandexDiskFolder_(rootPath, token);
    rootCache.put(rootCacheKey, '1', 21600);
  }
  const userFolderStartedAt = Date.now();
  try {
    ensureYandexDiskFolder_(userPath, token);
  } catch (error) {
    // Если корневая папка была удалена при действующем cache-маркере,
    // один раз восстанавливаем её и повторяем создание папки пользователя.
    if (rootCache.get(rootCacheKey) !== '1') throw error;
    rootCache.remove(rootCacheKey);
    ensureYandexDiskFolder_(rootPath, token);
    rootCache.put(rootCacheKey, '1', 21600);
    ensureYandexDiskFolder_(userPath, token);
  }
  logAttachmentStage_('UPLOAD', 'Проверка папки пользователя на Яндекс Диске', userFolderStartedAt);

  // Сначала API выдаёт временный адрес для PUT-загрузки.
  const linkUrl = 'https://cloud-api.yandex.net/v1/disk/resources/upload?path=' +
    encodeURIComponent(filePath) + '&overwrite=true';
  const uploadLinkStartedAt = Date.now();
  const linkResponse = UrlFetchApp.fetch(linkUrl, {
    method: 'get',
    headers: { Authorization: 'OAuth ' + token },
    muteHttpExceptions: true
  });
  logAttachmentStage_('UPLOAD', 'Получение временного адреса Яндекс Диска', uploadLinkStartedAt);
  if (linkResponse.getResponseCode() !== 200) {
    throw yandexDiskResponseError_(linkResponse, 'получение адреса загрузки');
  }

  let uploadInfo;
  try {
    uploadInfo = JSON.parse(linkResponse.getContentText());
  } catch (_error) {
    throw new Error('Яндекс Диск вернул некорректный адрес загрузки.');
  }
  if (!uploadInfo || !uploadInfo.href) {
    throw new Error('Яндекс Диск не вернул адрес загрузки файла.');
  }

  const uploadBytesStartedAt = Date.now();
  const uploadResponse = UrlFetchApp.fetch(uploadInfo.href, {
    method: 'put',
    contentType: blob.getContentType() || 'application/octet-stream',
    payload: fileBytes || blob.getBytes(),
    muteHttpExceptions: true,
    timeoutSeconds: 300
  });
  logAttachmentStage_('UPLOAD', 'Передача файла на Яндекс Диск', uploadBytesStartedAt);
  const uploadStatus = uploadResponse.getResponseCode();
  if (uploadStatus === 201) return filePath;
  if (uploadStatus !== 202) {
    throw yandexDiskResponseError_(uploadResponse, 'загрузка резервной копии');
  }

  // При 202 Яндекс принял файл, но ещё не обязательно поместил его в папку.
  // Проверяем появление файла, чтобы не записать неподтверждённую резервную копию.
  const metadataUrl = 'https://cloud-api.yandex.net/v1/disk/resources?path=' + encodeURIComponent(filePath);
  let lastMetadataStatus = 404;
  for (let attempt = 0; attempt < 6; attempt++) {
    Utilities.sleep(400);
    const metadataResponse = UrlFetchApp.fetch(metadataUrl, {
      method: 'get',
      headers: { Authorization: 'OAuth ' + token },
      muteHttpExceptions: true
    });
    lastMetadataStatus = metadataResponse.getResponseCode();
    if (lastMetadataStatus === 200) return filePath;
    if (lastMetadataStatus !== 404 && lastMetadataStatus !== 429 && lastMetadataStatus !== 503) {
      throw yandexDiskResponseError_(metadataResponse, 'проверка сохранения резервной копии');
    }
  }
  throw new Error('Яндекс Диск принял файл, но не подтвердил его появление в хранилище (HTTP ' + lastMetadataStatus + ').');
}

/**
 * Получает временную ссылку Яндекс Диска для прямого скачивания в браузере.
 * Ссылка выдаётся API заново для каждого запроса, не сохраняется и не журналируется.
 * @param {string} filePath
 * @returns {{downloadUrl:string,fileName:string}}
 */

function getAttachmentFromYandexDisk_(filePath) {
  const token = getYandexDiskOAuthToken_();
  const url = 'https://cloud-api.yandex.net/v1/disk/resources/download?path=' + encodeURIComponent(filePath);
  const linkResponse = UrlFetchApp.fetch(url, {
    method: 'get',
    headers: { Authorization: 'OAuth ' + token },
    muteHttpExceptions: true
  });
  if (linkResponse.getResponseCode() !== 200) {
    throw yandexDiskResponseError_(linkResponse, 'получение адреса скачивания');
  }

  let downloadInfo;
  try {
    downloadInfo = JSON.parse(linkResponse.getContentText());
  } catch (_error) {
    throw new Error('Яндекс Диск вернул некорректный адрес скачивания.');
  }
  if (!downloadInfo || !downloadInfo.href) {
    throw new Error('Яндекс Диск не вернул адрес скачивания файла.');
  }

  const fileResponse = UrlFetchApp.fetch(downloadInfo.href, {
    method: 'get',
    headers: { Authorization: 'OAuth ' + token },
    muteHttpExceptions: true,
    followRedirects: true,
    timeoutSeconds: 300
  });
  if (fileResponse.getResponseCode() !== 200) {
    throw yandexDiskResponseError_(fileResponse, 'скачивание файла');
  }

  let fileName = String(filePath).split('/').pop() || 'document';
  try { fileName = decodeURIComponent(fileName); } catch (_error) {}
  const blob = fileResponse.getBlob();
  return {
    fileName,
    mimeType: blob.getContentType() || 'application/octet-stream',
    base64: Utilities.base64Encode(fileResponse.getContent())
  };
}

/**
 * Удаляет прежнюю копию файла на Яндекс Диске в корзину.
 * @param {string} filePath
 */
function moveYandexAttachmentToTrash_(filePath) {
  const token = getYandexDiskOAuthToken_();
  const url = 'https://cloud-api.yandex.net/v1/disk/resources?path=' + encodeURIComponent(filePath);
  const response = UrlFetchApp.fetch(url, {
    method: 'delete',
    headers: { Authorization: 'OAuth ' + token },
    muteHttpExceptions: true
  });
  const status = response.getResponseCode();
  if (status === 204 || status === 202 || status === 200 || status === 404) return;
  throw yandexDiskResponseError_(response, 'удаление прежней резервной копии');
}

/**
 * Проверяет OAuth-токен и доступ к папке приложения.
 * Запускается вручную из редактора Apps Script; файлы не загружает.
 * @returns {{ok:boolean,folder:string}}
 */
function testYandexDiskConnection() {
  const token = getYandexDiskOAuthToken_();
  const rootPath = String(DOCUMENTS_CONFIG.yandexDisk.folderRoot || 'app:/Пользователи ДБВv6');
  ensureYandexDiskFolder_(rootPath, token);
  const rootCache = CacheService.getScriptCache();
  const rootCacheKey = 'YANDEX_DISK_ROOT_' + Utilities.base64EncodeWebSafe(rootPath).replace(/=+$/g, '');
  rootCache.put(rootCacheKey, '1', 21600);
  const url = 'https://cloud-api.yandex.net/v1/disk/resources?path=' + encodeURIComponent('app:/');
  const response = UrlFetchApp.fetch(url, {
    method: 'get',
    headers: { Authorization: 'OAuth ' + token },
    muteHttpExceptions: true
  });
  if (response.getResponseCode() !== 200) {
    throw yandexDiskResponseError_(response, 'проверка доступа к папке приложения');
  }
  Logger.log('Подключение к Яндекс Диску успешно. Папка: ' + rootPath);
  return { ok: true, folder: rootPath };
}

/**
 * Метки служебного блока в примечании FILE-ячейки.
 * В примечании также остаётся обычная история изменений, созданная сайтом.
 */
const ATTACHMENT_STORAGE_NOTE_START = '[DBVv6_ATTACHMENT_STORAGE_V1]';
const ATTACHMENT_STORAGE_NOTE_END = '[/DBVv6_ATTACHMENT_STORAGE_V1]';
const LEGACY_ATTACHMENT_STORAGE_NOTE_START = '[DBVv5_ATTACHMENT_STORAGE_V1]';
const LEGACY_ATTACHMENT_STORAGE_NOTE_END = '[/DBVv5_ATTACHMENT_STORAGE_V1]';

/**
 * Находит служебный блок ссылок в примечании ячейки.
 * Чтение поддерживает копию таблицы v5; новые записи сохраняются только в формате v6.
 */
function findAttachmentStorageBlockInNote_(note) {
  const text = String(note || '');
  const formats = [
    { startMarker: ATTACHMENT_STORAGE_NOTE_START, endMarker: ATTACHMENT_STORAGE_NOTE_END },
    { startMarker: LEGACY_ATTACHMENT_STORAGE_NOTE_START, endMarker: LEGACY_ATTACHMENT_STORAGE_NOTE_END }
  ];

  for (const format of formats) {
    const start = text.indexOf(format.startMarker);
    if (start < 0) continue;

    const contentStart = start + format.startMarker.length;
    const end = text.indexOf(format.endMarker, contentStart);
    if (end < 0) continue;

    return {
      start,
      contentStart,
      end,
      endWithMarker: end + format.endMarker.length
    };
  }

  return null;
}

/** Извлекает машинные ссылки из служебного блока примечания v5 или v6. */
function extractAttachmentStorageValueFromNote_(note) {
  const text = String(note || '');
  const block = findAttachmentStorageBlockInNote_(text);
  return block ? text.slice(block.contentStart, block.end).trim() : '';
}

/** Убирает только служебный блок ссылок, не затрагивая историю изменений в примечании. */
function removeAttachmentStorageBlockFromNote_(note) {
  const text = String(note || '');
  const block = findAttachmentStorageBlockInNote_(text);
  if (!block) return text.trim();

  const before = text.slice(0, block.start);
  const after = text.slice(block.endWithMarker);
  return (before + '\\n' + after).replace(/^\\s+|\\s+$/g, '').replace(/\\n{3,}/g, '\\n\\n');
}

/**
 * Быстро находит строку пользователя для операций с файлами.
 * Номер строки из браузера используется только как подсказка и обязательно
 * перепроверяется по ФИО, дате рождения и СНИЛС; при устаревании выполняется
 * прежний полный поиск по таблице.
 * @returns {{rowIndex:number,row:Array<*>}|null}
 */
function findAuthenticatedAttachmentRow_(sheet, header, lastRow, lastCol, login, password, snils, preferredRowIndex) {
  const authCols = getAuthColumnIndexes(header);
  const snilsCol = getSnilsColumnIndex(header);
  const normalizedLogin = normalizeLogin(login);
  const expectedPassword = String(password || '').trim();
  const normalizedSnils = normalizeSnils(snils);
  const matches = row => {
    if (!row || normalizeLogin(row[authCols.loginCol]) !== normalizedLogin) return false;
    if (formatAuthPasswordValue_(row[authCols.passCol]).trim() !== expectedPassword) return false;
    const rowSnils = snilsCol >= 0 ? normalizeSnils(row[snilsCol]) : '';
    return !rowSnils || rowSnils === normalizedSnils;
  };

  const hintedRow = Number(preferredRowIndex);
  if (Number.isInteger(hintedRow) && hintedRow >= 2 && hintedRow <= lastRow) {
    const row = sheet.getRange(hintedRow, 1, 1, lastCol).getValues()[0];
    if (matches(row)) return { rowIndex: hintedRow, row };
  }

  const { logins, passwords, snilsValues } = loadAuthColumns(sheet, lastRow - 1, authCols, snilsCol);
  for (let i = 0; i < lastRow - 1; i++) {
    if (normalizeLogin(logins[i][0]) !== normalizedLogin) continue;
    if (formatAuthPasswordValue_(passwords[i][0]).trim() !== expectedPassword) continue;
    const rowSnils = snilsValues ? normalizeSnils(snilsValues[i][0]) : '';
    if (rowSnils && rowSnils !== normalizedSnils) continue;
    const rowIndex = i + 2;
    const row = sheet.getRange(rowIndex, 1, 1, lastCol).getValues()[0];
    if (matches(row)) return { rowIndex, row };
  }
  return null;
}

/** Читает адреса из примечания нового формата либо из старого значения ячейки. */
function getAttachmentStorageValueFromParts_(cellValue, note) {
  return extractAttachmentStorageValueFromNote_(note) || formatCellValue(cellValue).trim();
}

/** Возвращает адреса хранения файла с учётом примечания ячейки. */
function getAttachmentStorageValueFromCell_(cell) {
  if (!cell) return '';
  return getAttachmentStorageValueFromParts_(cell.getValue(), cell.getNote());
}

/**
 * Формирует примечание FILE-ячейки без отдельной записи в таблицу.
 * Запись истории «С: ...» строится тем же помощником, что и обычные изменения.
 */
function buildAttachmentStorageNote_(cell, storageValue, historyTimestamp) {
  const previousAuditNote = removeAttachmentStorageBlockFromNote_(cell.getNote());
  const auditNote = buildSiteEditNote_(previousAuditNote, historyTimestamp, storageValue);
  return ATTACHMENT_STORAGE_NOTE_START + '\n' +
    storageValue + '\n' +
    ATTACHMENT_STORAGE_NOTE_END + '\n' +
    auditNote;
}

/**
 * Сохраняет адреса хранения в примечании и обычную ссылку с именем файла.
 * Специальные файловые чипы Google Таблиц не используются.
 * @returns {boolean}
 */
function saveAttachmentStorageCell_(sheet, rowIndex, columnIndex, storageValue, historyTimestamp, fileName) {
  const storage = parseAttachmentStorageValue_(storageValue);
  if (!storage.googleUrl) throw new Error('Для прикреплённого файла отсутствует ссылка Google Drive.');
  const cell = sheet.getRange(rowIndex, columnIndex);
  const note = buildAttachmentStorageNote_(cell, storageValue, historyTimestamp);
  const linkText = String(fileName || 'Открыть файл');
  const linkValue = SpreadsheetApp.newRichTextValue()
    .setText(linkText)
    .setLinkUrl(storage.googleUrl)
    .build();

  cell.setRichTextValue(linkValue);
  cell.setNote(note);
  return true;
}

/**
 * Разбирает поле FILE, поддерживая прежние ячейки с одной ссылкой Google.
 * Формат прежних составных записей: YANDEX:<app-путь>||GOOGLE:<ссылка>.
 * @param {*} value
 * @returns {{yandexPath:string,googleUrl:string}}
 */
function parseAttachmentStorageValue_(value) {
  const raw = String(value || '').trim();
  const result = { yandexPath: '', googleUrl: '' };
  if (!raw) return result;

  raw.split('||').forEach(part => {
    const item = String(part || '').trim();
    if (item.indexOf('YANDEX:') === 0) {
      result.yandexPath = item.slice('YANDEX:'.length).trim();
    } else if (item.indexOf('GOOGLE:') === 0) {
      result.googleUrl = item.slice('GOOGLE:'.length).trim();
    } else if (!result.googleUrl && /drive\.google\.com/i.test(item)) {
      // Совместимость с прежним форматом, где в ячейке лежал только URL.
      result.googleUrl = item;
    }
  });
  return result;
}

/**
 * Собирает значение одной ячейки из двух независимых адресов хранения.
 * @param {string} yandexPath
 * @param {string} googleUrl
 * @returns {string}
 */
function buildAttachmentStorageValue_(yandexPath, googleUrl) {
  const parts = [];
  if (yandexPath) parts.push('YANDEX:' + yandexPath);
  if (googleUrl) parts.push('GOOGLE:' + googleUrl);
  return parts.join('||');
}

/**
 * Удаляет прежние копии вложения после успешной записи новых ссылок.
 * Старую копию Яндекса сохраняем, если новая резервная копия не создана.
 * @param {*} value
 * @param {{deleteYandex?:boolean,keepYandexPath?:string}} [options]
 */
function movePreviousAttachmentToTrash_(value, options = {}) {
  const refs = parseAttachmentStorageValue_(value);
  if (refs.yandexPath &&
      options.deleteYandex !== false &&
      refs.yandexPath !== String(options.keepYandexPath || '')) {
    try {
      moveYandexAttachmentToTrash_(refs.yandexPath);
    } catch (error) {
      Logger.log('Не удалось переместить прежнюю копию Яндекс Диска в корзину: ' + error.message);
    }
  }

  const match = String(refs.googleUrl || '').match(/(?:\/d\/|[?&]id=)([-\w]{20,})/);
  if (!match) return;
  try {
    DriveApp.getFileById(match[1]).setTrashed(true);
  } catch (error) {
    // Старый файл уже мог быть удалён или быть недоступным; новый файл остаётся валидным.
    Logger.log('Не удалось переместить прежнее вложение Google Диска в корзину: ' + error.message);
  }
}


/**
 * Загружает основной файл в Google Drive и пытается создать резервную копию на Яндекс Диске.
 * В ячейке хранится единая запись с двумя адресами; ошибка Яндекса не отменяет Google-загрузку.
 * @param {{login:string,password:string,snils:string,adminAccessToken?:string,columnName:string,attachmentFile:GoogleAppsScript.Base.Blob}} formData
 * @returns {{ok:boolean,fileName:string,fileState:{hasFile:boolean},yandexBackupOk:boolean,yandexBackupError?:string}}
 */
/**
 * Создаёт короткий ключ для идемпотентной загрузки вложения.
 * Идентификатор генерируется браузером для одной выбранной операции.
 */
function getAttachmentUploadRequestCacheKey_(requestId, login, password, snils) {
  const id = String(requestId || '').trim();
  const normalizedLogin = normalizeLogin(login);
  const normalizedPassword = String(password || '').trim();
  const normalizedSnils = normalizeSnils(snils);
  if (!/^[a-z0-9_-]{12,100}$/i.test(id) || !normalizedLogin || !normalizedPassword) return '';

  const ownerHash = Utilities.base64EncodeWebSafe(
    Utilities.computeDigest(
      Utilities.DigestAlgorithm.SHA_256,
      normalizedLogin + '\u001f' + normalizedPassword + '\u001f' + normalizedSnils
    )
  ).replace(/=+$/g, '');

  return 'ATTACH_UPLOAD_' + ownerHash + '_' + id;
}

/**
 * Резервирует идентификатор загрузки. Повторный запрос с тем же ID
 * не запускает второе сохранение, пока первая операция выполняется.
 */
function beginAttachmentUploadRequest_(requestId, login, password, snils) {
  const key = getAttachmentUploadRequestCacheKey_(requestId, login, password, snils);
  if (!key) throw new Error('Не удалось определить идентификатор загрузки.');

  const cache = CacheService.getScriptCache();
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const raw = cache.get(key);
    if (raw) {
      try {
        const saved = JSON.parse(raw);
        if (saved.status === 'complete') return { status: 'complete', result: saved.result };
        if (saved.status === 'failed') return { status: 'failed', message: saved.message };
        if (saved.status === 'pending') return { status: 'pending' };
      } catch (_error) {
        cache.remove(key);
      }
    }

    cache.put(key, JSON.stringify({
      status: 'pending',
      startedAt: Date.now(),
      copies: 0
    }), 420);
    return { status: 'started', key };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Возвращает состояние загрузки без повторной передачи файла в Apps Script.
 * @returns {{status:'missing'|'pending'|'complete'|'failed',result?:Object,message?:string}}
 */
function getAttachmentUploadRequestStatus(requestId, login, password, snils) {
  if (!findAuthenticatedResultRowForAccess_(login, password, snils)) {
    throw new Error('Для проверки состояния загрузки необходимо подтвердить вход.');
  }

  const key = getAttachmentUploadRequestCacheKey_(requestId, login, password, snils);
  if (!key) return { status: 'missing' };

  const cache = CacheService.getScriptCache();
  const raw = cache.get(key);
  if (!raw) return { status: 'missing' };

  try {
    const saved = JSON.parse(raw);
    if (saved.status === 'complete') return { status: 'complete', result: saved.result };
    if (saved.status === 'failed') return {
      status: 'failed',
      message: saved.message || 'Не удалось сохранить файл.',
      copies: Number(saved.copies) || 0
    };
    if (saved.status === 'pending') return {
      status: 'pending',
      copies: Number(saved.copies) || 0
    };
  } catch (_error) {
    cache.remove(key);
  }
  return { status: 'missing' };
}

/**
 * Обновляет число подтверждённых копий во время загрузки.
 * Ошибка кэширования не должна прерывать само сохранение файла.
 */
function updateAttachmentUploadCopies_(requestId, copies, login, password, snils) {
  const key = getAttachmentUploadRequestCacheKey_(requestId, login, password, snils);
  if (!key) return;
  try {
    const cache = CacheService.getScriptCache();
    const raw = cache.get(key);
    if (!raw) return;
    const saved = JSON.parse(raw);
    if (saved.status !== 'pending') return;
    saved.copies = Math.max(Number(saved.copies) || 0, Math.min(2, Math.max(0, Number(copies) || 0)));
    cache.put(key, JSON.stringify(saved), 420);
  } catch (error) {
    Logger.log('Не удалось обновить состояние копий вложения: ' + error.message);
  }
}

/**
 * Выполняет одну операцию загрузки. Повтор с тем же requestId либо вернёт
 * готовый результат первой операции, либо сообщит, что она ещё выполняется.
 */
/**
 * Преобразует Base64-вложение статической оболочки в Apps Script Blob.
 * Старый вызов с уже готовым attachmentFile из HTML-формы остаётся без изменений.
 * @param {Object} payload
 * @returns {Object}
 */
function materializeAttachmentUploadPayload_(payload) {
  const source = payload || {};
  const existingFile = source.attachmentFile;
  if (existingFile && typeof existingFile.getBytes === 'function') return source;
  if (typeof source.attachmentFileBase64 !== 'string') return source;

  const base64 = source.attachmentFileBase64.trim();
  const fileName = String(source.attachmentFileName || '').trim();
  const mimeType = String(source.attachmentFileMimeType || 'application/octet-stream').trim()
    || 'application/octet-stream';
  if (!base64 || !fileName) {
    throw new Error('Не удалось получить имя или содержимое выбранного файла.');
  }

  let bytes;
  try {
    bytes = Utilities.base64Decode(base64);
  } catch (error) {
    throw new Error('Не удалось восстановить содержимое файла: ' +
      String(error && error.message || error || 'ошибка Base64'));
  }
  if (!bytes || !bytes.length) throw new Error('Выбранный файл пуст.');

  const result = Object.assign({}, source, {
    attachmentFile: Utilities.newBlob(bytes, mimeType, fileName)
  });
  // Не держим рядом вторую, Base64-кодированную копию файла при записи в хранилища.
  delete result.attachmentFileBase64;
  delete result.attachmentFileName;
  delete result.attachmentFileMimeType;
  return result;
}

function uploadDocumentAttachment(formData) {
  const payload = formData || {};
  if (!findAuthenticatedResultRowForAccess_(payload.login, payload.password, payload.snils)) {
    throw new Error('Для загрузки файла необходимо подтвердить вход.');
  }

  const requestId = String(payload.uploadRequestId || '').trim();

  // Совместимость со старой страницей: готовый Blob из HTML-формы
  // продолжает обрабатываться без изменений. Статическая оболочка передаёт
  // обычный объект с Base64, который преобразуется в Blob только после авторизации.
  if (!requestId) {
    return uploadDocumentAttachmentInternal_(materializeAttachmentUploadPayload_(payload));
  }

  const request = beginAttachmentUploadRequest_(requestId, payload.login, payload.password, payload.snils);
  if (request.status === 'complete') return request.result;
  if (request.status === 'pending') return { pending: true };
  if (request.status === 'failed') throw new Error(request.message || 'Не удалось сохранить файл.');

  const cache = CacheService.getScriptCache();
  try {
    const uploadPayload = materializeAttachmentUploadPayload_(payload);
    const result = uploadDocumentAttachmentInternal_(uploadPayload);
    try {
      cache.put(request.key, JSON.stringify({ status: 'complete', result }), 21600);
    } catch (cacheError) {
      Logger.log('Не удалось сохранить результат идентификатора загрузки: ' + cacheError.message);
    }
    return result;
  } catch (error) {
    let confirmedCopies = 0;
    try {
      const currentState = cache.get(request.key);
      if (currentState) confirmedCopies = Number(JSON.parse(currentState).copies) || 0;
    } catch (_stateError) {}
    try {
      cache.put(request.key, JSON.stringify({
        status: 'failed',
        message: String(error && error.message || error || 'Не удалось сохранить файл.'),
        copies: confirmedCopies
      }), 21600);
    } catch (cacheError) {
      Logger.log('Не удалось сохранить ошибку идентификатора загрузки: ' + cacheError.message);
    }
    throw error;
  }
}

function uploadDocumentAttachmentInternal_(formData) {
  const totalStartedAt = Date.now();
  const attachmentsFolderUrl = String(DOCUMENTS_CONFIG.attachmentsFolderUrl || '').trim();
  if (!attachmentsFolderUrl) {
    throw new Error('В ДБВv6 ещё не настроена папка Google Drive для прикреплённых файлов.');
  }
  const payload = formData || {};
  const columnName = String(payload.columnName || '');
  const fieldConfig = getDocumentFieldConfig_(columnName);
  if (!fieldConfig || fieldConfig.rule !== 'FILE') {
    throw new Error('Для этого поля прикрепление файла не настроено.');
  }

  const file = payload.attachmentFile;
  if (!file || typeof file.getBytes !== 'function') throw new Error('Выберите файл для загрузки.');

  const sheet = getSheet(CONFIG.RESULT_SHEET_NAME);
  if (!sheet) throw new Error('Лист с результатами не найден.');
  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  if (lastRow < 2 || lastCol < 1) throw new Error('Таблица пуста.');

  const header = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(String);
  const targetCol = header.indexOf(columnName);
  if (targetCol === -1) throw new Error('Колонка не найдена.');

  const rowSearchStartedAt = Date.now();
  const authenticatedRow = findAuthenticatedAttachmentRow_(
    sheet, header, lastRow, lastCol,
    payload.login, payload.password, payload.snils, payload.sourceRowIndex
  );
  logAttachmentStage_('UPLOAD', 'Проверка пользователя и получение строки таблицы', rowSearchStartedAt);
  if (!authenticatedRow) throw new Error('Не удалось подтвердить пользователя для загрузки файла.');

  const rowIndex = authenticatedRow.rowIndex;
  const row = authenticatedRow.row;
  const authCols = getAuthColumnIndexes(header);
  const snilsCol = getSnilsColumnIndex(header);
  const authenticatedIdentity = {
    fio: formatCellValue(row[authCols.loginCol]).trim(),
    birthDate: formatAuthPasswordValue_(row[authCols.passCol]).trim(),
    snils: snilsCol >= 0 ? normalizeSnils(row[snilsCol]) : ''
  };
  if (!canEditDocumentField_(fieldConfig, payload.adminAccessToken, authenticatedIdentity)) {
    throw new Error('Для этого поля прикрепление файла не настроено.');
  }

  const fileBytes = file.getBytes();
  if (!fileBytes.length) throw new Error('Выберите файл для загрузки.');
  Logger.log(`[ATTACHMENT][UPLOAD] Размер файла: ${fileBytes.length} байт`);

  const targetCell = sheet.getRange(rowIndex, targetCol + 1);
    const previousStorageValue = getAttachmentStorageValueFromCell_(targetCell);
    const folderName = renderAttachmentTemplate_(DOCUMENTS_CONFIG.userFolder, header, row);
    const fileTemplate = fieldConfig.file;
    if (!fileTemplate || typeof fileTemplate.template !== 'string' || !fileTemplate.template) {
      throw new Error('Для FILE-поля «' + columnName + '» не настроен шаблон имени.');
    }

    const fileBaseName = renderAttachmentTemplate_(fileTemplate, header, row);
    const extension = getFileExtension_(file.getName());
    const finalFileName = fileBaseName + extension;
    const googleFolderStartedAt = Date.now();
    const destinationFolder = getOrCreateUserAttachmentsFolder_(
      DriveApp.getFolderById(extractGoogleResourceId_(attachmentsFolderUrl)),
      folderName
    );
    logAttachmentStage_('UPLOAD', 'Поиск папки пользователя на Google Диске', googleFolderStartedAt);

    // Google остаётся основной копией: пока она не создана, ячейка и старая копия не меняются.
    const googleStartedAt = Date.now();
    // Имя задаём Blob до создания файла, чтобы не выполнять отдельное переименование на Drive.
    file.setName(finalFileName);
    const uploadedGoogleFile = destinationFolder.createFile(file);
    const googleUrl = uploadedGoogleFile.getUrl();
    updateAttachmentUploadCopies_(payload.uploadRequestId, 1, payload.login, payload.password, payload.snils);
    logAttachmentStage_('UPLOAD', 'Сохранение на Google Диск', googleStartedAt);

    let yandexPath = '';
    let yandexBackupError = '';
    try {
      // Используем то же имя, что и для документа: Яндекс Диск перезаписывает прежнюю копию.
      // Если запись нового пути в таблицу не удастся, прежний путь всё равно будет указывать на актуальный файл.
      const yandexStartedAt = Date.now();
      yandexPath = uploadAttachmentToYandexDisk_(file, folderName, finalFileName, fileBytes);
      if (yandexPath) updateAttachmentUploadCopies_(payload.uploadRequestId, 2, payload.login, payload.password, payload.snils);
      logAttachmentStage_('UPLOAD', 'Сохранение на Яндекс Диск', yandexStartedAt);
    } catch (error) {
      yandexBackupError = String(error && error.message || error || 'Неизвестная ошибка Яндекс Диска');
      Logger.log('Резервная копия вложения на Яндекс Диске не создана: ' + yandexBackupError);
    }

    const newStorageValue = buildAttachmentStorageValue_(yandexPath, googleUrl);
    const historyTimestamp = Utilities.formatDate(new Date(), CONFIG.TIMEZONE, CONFIG.DATE_FORMAT + ' HH:mm:ss');
    const tableStartedAt = Date.now();
    saveAttachmentStorageCell_(
      sheet, rowIndex, targetCol + 1, newStorageValue, historyTimestamp, uploadedGoogleFile.getName()
    );
    logAttachmentStage_('UPLOAD', 'Запись адресов и ссылки в таблицу', tableStartedAt);

    // Удаляем предыдущие копии только после того, как новая запись сохранена.
    // Если Яндекс не создал новую копию, старую резервную копию не трогаем.
    const cleanupStartedAt = Date.now();
    movePreviousAttachmentToTrash_(previousStorageValue, {
      deleteYandex: Boolean(yandexPath),
      keepYandexPath: yandexPath
    });
    logAttachmentStage_('UPLOAD', 'Удаление прежних копий', cleanupStartedAt);

    logAttachmentStage_('UPLOAD', 'Общая длительность загрузки файла', totalStartedAt);
    return {
      ok: true,
      fileName: uploadedGoogleFile.getName(),
      fileState: { hasFile: true },
      yandexBackupOk: Boolean(yandexPath),
      yandexBackupError: yandexBackupError
    };
}


/**
 * Однократно отзывает общий доступ по ссылке у уже загруженных FILE-вложений.
 * Запустите вручную из редактора Apps Script после развёртывания изменения.
 * @returns {{checked:number,revoked:number,errors:number}}
 */
function revokeExistingAttachmentLinkSharing() {
  const sheet = getSheet(CONFIG.RESULT_SHEET_NAME);
  if (!sheet || sheet.getLastRow() < 2 || sheet.getLastColumn() < 1) return { checked: 0, revoked: 0, errors: 0 };
  const lastCol = sheet.getLastColumn();
  const header = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(String);
  const editConfig = getActiveEditConfig_();
  const fileColumns = header.map((name, index) => getDocumentFieldConfig_(name, editConfig)?.rule === 'FILE' ? index : -1).filter(index => index >= 0);
  const dataRange = sheet.getRange(2, 1, sheet.getLastRow() - 1, lastCol);
  const values = dataRange.getValues();
  const notes = dataRange.getNotes();
  const result = { checked: 0, revoked: 0, errors: 0 };

  values.forEach((row, rowOffset) => fileColumns.forEach(columnIndex => {
    const storageValue = getAttachmentStorageValueFromParts_(row[columnIndex], notes[rowOffset][columnIndex]);
    const storage = parseAttachmentStorageValue_(storageValue);
    let fileId = '';
    try {
      if (storage.googleUrl) fileId = extractGoogleResourceId_(storage.googleUrl);
    } catch (_error) {
      return;
    }
    if (!fileId) return;

    result.checked++;
    try {
      DriveApp.getFileById(fileId).setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
      result.revoked++;
    } catch (error) {
      result.errors++;
      Logger.log(`Не удалось отозвать доступ по ссылке к вложению: ${error.message}`);
    }
  }));
  return result;
}

/**
 * Возвращает содержимое прикреплённого файла только после проверки пользователя.
 * Сначала пробует Яндекс Диск; при ошибке автоматически использует Google Drive.
 * @param {string} login
 * @param {string} password
 * @param {string} snils
 * @param {string} columnName
 * @param {number|string} [sourceRowIndex] Номер строки из ответа авторизации; используется только после повторной проверки реквизитов.
 * @returns {{fileName:string,mimeType:string,base64:string,storageSource:'yandex'|'google'}}
 */
function getDocumentAttachmentContent(login, password, snils, columnName) {
  const fieldConfig = getDocumentFieldConfig_(columnName);
  if (!fieldConfig || fieldConfig.rule !== 'FILE') throw new Error('Для этого поля нет прикреплённого файла.');
  const sheet = getSheet(CONFIG.RESULT_SHEET_NAME);
  if (!sheet) throw new Error('Лист с результатами не найден.');
  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  if (lastRow < 2 || lastCol < 1) throw new Error('Таблица пуста.');
  const header = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(String);
  const targetCol = header.indexOf(String(columnName));
  if (targetCol === -1) throw new Error('Колонка не найдена.');
  const authCols = getAuthColumnIndexes(header);
  const snilsCol = getSnilsColumnIndex(header);
  const { logins, passwords, snilsValues } = loadAuthColumns(sheet, lastRow - 1, authCols, snilsCol);
  const normalizedLogin = normalizeLogin(login);
  const normalizedSnils = normalizeSnils(snils);
  for (let i = 0; i < lastRow - 1; i++) {
    if (normalizeLogin(logins[i][0]) !== normalizedLogin || formatAuthPasswordValue_(passwords[i][0]).trim() !== String(password || '').trim()) continue;
    const rowSnils = snilsValues ? normalizeSnils(snilsValues[i][0]) : '';
    if (rowSnils && rowSnils !== normalizedSnils) continue;

    const attachmentCell = sheet.getRange(i + 2, targetCol + 1);
    const storageValue = getAttachmentStorageValueFromCell_(attachmentCell);
    const storage = parseAttachmentStorageValue_(storageValue);
    let yandexError = null;
    if (storage.yandexPath) {
      try {
        return getAttachmentFromYandexDisk_(storage.yandexPath);
      } catch (error) {
        yandexError = error;
        Logger.log('Не удалось открыть вложение с Яндекс Диска; выполняется переход к Google Drive: ' + error.message);
      }
    }

    let googleError = null;
    if (storage.googleUrl) {
      const match = storage.googleUrl.match(/(?:\/d\/|[?&]id=)([-\w]{20,})/);
      if (match) {
        try {
          const file = DriveApp.getFileById(match[1]);
          const blob = file.getBlob();
          return {
            fileName: file.getName(),
            mimeType: blob.getContentType() || 'application/octet-stream',
            base64: Utilities.base64Encode(blob.getBytes())
          };
        } catch (error) {
          googleError = error;
          Logger.log('Не удалось открыть резервную копию Google Drive: ' + error.message);
        }
      } else {
        googleError = new Error('Ссылка Google Drive в ячейке имеет неверный формат.');
      }
    }

    if (yandexError || googleError) {
      throw new Error(
        'Не удалось открыть файл ни с Яндекс Диска, ни с Google Диска. ' +
        'Яндекс: ' + (yandexError ? yandexError.message : 'ссылка отсутствует') +
        '; Google: ' + (googleError ? googleError.message : 'ссылка отсутствует')
      );
    }
    throw new Error('Прикреплённый файл не найден.');
  }
  throw new Error('Не удалось подтвердить пользователя для открытия файла.');
}


/**
 * Возвращает уникальные варианты подсказок для настроенного поля.
 * Источник данных определяется конфигурацией конкретного поля, а не клиентом.
 * Доступ разрешается только после повторной проверки реквизитов входа.
 * @param {string} login Подтверждаемое ФИО.
 * @param {string} password Дата рождения.
 * @param {string} snils СНИЛС, если он указан в карточке.
 * @param {string} columnName Заголовок редактируемого столбца.
 * @param {string} [adminAccessToken] Подписанный сервером административный пропуск.
 * @returns {string[]}
 */

function getFieldSuggestions(login, password, snils, columnName, adminAccessToken = '') {
  const authenticatedRow = findAuthenticatedResultRowForAccess_(login, password, snils);
  if (!authenticatedRow) {
    throw new Error('Для загрузки подсказок необходимо выполнить вход.');
  }

  const fieldConfig = getDocumentFieldConfig_(columnName);
  if (!fieldConfig || fieldConfig.rule !== 'SUGGEST_TEXT') return [];
  if (!canEditDocumentField_(fieldConfig, adminAccessToken, authenticatedRow)) {
    throw new Error('Нет права для получения подсказок этого поля.');
  }

  const suggestions = fieldConfig.suggestions;
  if (!suggestions || typeof suggestions !== 'object') return [];

  const { sourceSheet, sourceHeader, startRow } = suggestions;
  if (!sourceSheet || !sourceHeader || !Number.isFinite(Number(startRow)) || Number(startRow) < 1) return [];

  const sheet = getSheet(String(sourceSheet));
  if (!sheet) return [];

  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  if (lastRow < 2 || lastCol < 1) return [];

  const header = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(String);
  const colIndex = header.indexOf(String(sourceHeader));
  if (colIndex === -1) return [];

  const fromRow = Math.max(2, Number(startRow));
  if (fromRow > lastRow) return [];

  const values = sheet.getRange(fromRow, colIndex + 1, lastRow - fromRow + 1, 1).getValues()
    .flat()
    .map(value => String(value || '').trim())
    .filter(Boolean);

  const uniq = [];
  const seen = new Set();
  values.forEach(value => {
    if (seen.has(value)) return;
    seen.add(value);
    uniq.push(value);
  });

  return uniq;
}
