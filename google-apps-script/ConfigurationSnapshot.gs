/**
 * ПУБЛИКАЦИЯ И ХРАНЕНИЕ СНИМКА КОНФИГУРАЦИИ
 *
 * Настройки читаются из трёх листов: «Поля», «Правила» и «Настройки».
 * Этот файл проверяет их согласованность и публикует единый снимок.
 *
 * При обычной работе сайта конфигурационная таблица не читается:
 * сначала используется ScriptCache, при промахе — ScriptProperties.
 * Снимки версии 1 продолжают обслуживать редактирование полей и правил;
 * серверные настройки доступны после публикации снимка версии 2.
 */

const CONFIG_SNAPSHOT_FORMAT_VERSION = 2;
const CONFIG_SNAPSHOT_ACTIVE_PROPERTY = 'dbv6_config_active_snapshot_v1';
const CONFIG_SNAPSHOT_PROPERTY_PREFIX = 'dbv6_config_snapshot_v1_';
const CONFIG_SNAPSHOT_CACHE_KEY = 'dbv6_edit_config_snapshot_v2';
const CONFIG_SNAPSHOT_CACHE_TTL_SECONDS = 21600;
const CONFIG_SNAPSHOT_PROPERTY_CHUNK_LENGTH = 1500;
const CONFIG_SNAPSHOT_MAX_BYTES = 200 * 1024;

/**
 * Читает листы «Поля», «Правила» и «Настройки», проверяет их и публикует
 * единый снимок. При любой ошибке предыдущая версия остаётся активной.
 */
function publishConfigurationSnapshot() {
  const startedAt = Date.now();
  const spreadsheet = getSpreadsheet();
  const fieldsSheet = spreadsheet.getSheetByName(FIELDS_CONFIG_SHEET_NAME);
  const rulesSheet = spreadsheet.getSheetByName(RULES_CONFIG_SHEET_NAME);
  const settingsSheet = spreadsheet.getSheetByName(SETTINGS_CONFIG_SHEET_NAME);

  if (!fieldsSheet) {
    throw new Error('Не найден лист «' + FIELDS_CONFIG_SHEET_NAME + '». Сначала создай его.');
  }
  if (!rulesSheet) {
    throw new Error('Не найден лист «' + RULES_CONFIG_SHEET_NAME + '». Сначала создай его.');
  }
  if (!settingsSheet) {
    throw new Error('Не найден лист «' + SETTINGS_CONFIG_SHEET_NAME + '». Сначала создай его.');
  }

  const rules = readRulesConfigSheet_(rulesSheet);
  validateRulesConfig_(rules);
  const fields = readFieldsConfigSheet_(fieldsSheet);
  validateFieldsConfig_(fields, rules);
  const settings = readSettingsConfigSheet_(settingsSheet);
  validateSettingsConfig_(settings);

  const snapshot = {
    formatVersion: CONFIG_SNAPSHOT_FORMAT_VERSION,
    publishedAt: new Date().toISOString(),
    editConfig: {
      fields: fields,
      rules: rules
    },
    settings: settings
  };

  const serialized = JSON.stringify(snapshot);
  const byteLength = Utilities.newBlob(serialized, 'application/json').getBytes().length;
  if (byteLength > CONFIG_SNAPSHOT_MAX_BYTES) {
    throw new Error(
      'Конфигурация слишком большая для безопасной публикации: ' +
      byteLength + ' байт. Допустимый размер сейчас ' +
      CONFIG_SNAPSHOT_MAX_BYTES + ' байт.'
    );
  }

  storeConfigurationSnapshot_(serialized);
  spreadsheet.toast(
    'Настройки опубликованы. Полей: ' + Object.keys(fields).length +
    ', правил: ' + Object.keys(rules).length +
    ', общих настроек: ' + Object.keys(settings).length + '.',
    'ДБВv6',
    8
  );
  Logger.log(
    'Опубликована конфигурация. Полей: ' + Object.keys(fields).length +
    ', правил: ' + Object.keys(rules).length +
    ', общих настроек: ' + Object.keys(settings).length +
    ', размер: ' + byteLength + ' байт, время подготовки: ' + (Date.now() - startedAt) + ' мс.'
  );
}

/** Преобразует табличный лист «Поля» в объект настроек полей. */
function readFieldsConfigSheet_(sheet) {
  const lastColumn = sheet.getLastColumn();
  if (lastColumn < FIELDS_CONFIG_COLUMNS.length) {
    throw new Error('На листе «Поля» не хватает столбцов конфигурации.');
  }

  const headers = sheet.getRange(1, 1, 1, lastColumn).getDisplayValues()[0]
    .map(function(value) { return String(value || '').trim(); });
  const headerIndexes = {};

  headers.forEach(function(header, index) {
    if (!header) return;
    if (Object.prototype.hasOwnProperty.call(headerIndexes, header)) {
      throw new Error('На листе «Поля» повторяется заголовок столбца «' + header + '».');
    }
    headerIndexes[header] = index;
  });

  const missingHeaders = FIELDS_CONFIG_COLUMNS.filter(function(header) {
    return !Object.prototype.hasOwnProperty.call(headerIndexes, header);
  });
  const unknownHeaders = headers.filter(function(header) {
    return header && FIELDS_CONFIG_COLUMNS.indexOf(header) === -1;
  });
  if (missingHeaders.length || unknownHeaders.length) {
    const details = [];
    if (missingHeaders.length) details.push('Не найдены столбцы: ' + missingHeaders.join(', '));
    if (unknownHeaders.length) details.push('Неизвестные столбцы: ' + unknownHeaders.join(', '));
    throw new Error('Структура листа «Поля» не соответствует ожидаемой. ' + details.join('. ') + '.');
  }

  const lastRow = sheet.getLastRow();
  if (lastRow < 2) throw new Error('Лист «Поля» не содержит ни одного поля.');

  const rows = sheet.getRange(2, 1, lastRow - 1, lastColumn).getValues();
  const fields = {};

  rows.forEach(function(row, rowOffset) {
    const rowNumber = rowOffset + 2;
    const fieldName = readFieldConfigText_(row, headerIndexes, 'Заголовок поля');

    if (!fieldName) {
      const hasOtherValues = row.some(function(value) {
        return value !== '' && value !== null && value !== false;
      });
      if (hasOtherValues) {
        throw new Error('В строке ' + rowNumber + ' листа «Поля» не заполнен заголовок поля.');
      }
      return;
    }

    if (Object.prototype.hasOwnProperty.call(fields, fieldName)) {
      throw new Error('Поле «' + fieldName + '» повторяется (строка ' + rowNumber + ').');
    }

    const editableLabel = readFieldConfigText_(row, headerIndexes, 'Редактирование');
    const editableMap = {
      'Да': true,
      'Нет': false,
      'Только администратор': 'admin'
    };
    if (!Object.prototype.hasOwnProperty.call(editableMap, editableLabel)) {
      throw new Error(
        'В строке ' + rowNumber + ' поля «' + fieldName +
        '» неверно заполнено «Редактирование». Выбери Да, Нет или Только администратор.'
      );
    }

    const ruleName = readFieldConfigText_(row, headerIndexes, 'Правило');
    if (!ruleName) {
      throw new Error('У поля «' + fieldName + '» не указано правило.');
    }

    const required = readFieldConfigBoolean_(row, headerIndexes, 'Обязательное', rowNumber);
    const isIdentityField = readFieldConfigBoolean_(row, headerIndexes, 'Поле идентификации', rowNumber);
    const config = {
      editable: editableMap[editableLabel],
      rule: ruleName,
      required: required,
      isIdentityField: isIdentityField
    };

    assignOptionalFieldText_(config, 'placeholder', row, headerIndexes, 'Placeholder');
    assignOptionalFieldText_(config, 'displayTitle', row, headerIndexes, 'Название в интерфейсе');
    assignOptionalFieldText_(config, 'description', row, headerIndexes, 'Описание');
    assignOptionalFieldText_(config, 'instruction', row, headerIndexes, 'Инструкция');
    assignOptionalFieldText_(config, 'image', row, headerIndexes, 'Изображение');

    const sourceSheet = readFieldConfigText_(row, headerIndexes, 'Лист-источник подсказок');
    const sourceHeader = readFieldConfigText_(row, headerIndexes, 'Столбец подсказок');
    const startRowValue = row[headerIndexes['Первая строка подсказок']];
    const hasSuggestions = Boolean(sourceSheet || sourceHeader || startRowValue !== '' && startRowValue !== null);
    if (hasSuggestions) {
      const startRow = Number(startRowValue);
      if (!sourceSheet || !sourceHeader || !Number.isInteger(startRow) || startRow < 1) {
        throw new Error('У поля «' + fieldName + '» не полностью заполнены настройки подсказок.');
      }
      config.suggestions = {
        sourceSheet: sourceSheet,
        sourceHeader: sourceHeader,
        startRow: startRow
      };
    }

    const fileTemplate = readFieldConfigText_(row, headerIndexes, 'Шаблон имени файла');
    if (fileTemplate) {
      config.file = { template: fileTemplate };
    }

    const linkUrl = readFieldConfigText_(row, headerIndexes, 'Ссылка');
    const linkLabel = readFieldConfigText_(row, headerIndexes, 'Текст ссылки');
    if (linkUrl || linkLabel) {
      if (!/^https:\/\//i.test(linkUrl) || !linkLabel) {
        throw new Error('У поля «' + fieldName + '» ссылка и её подпись должны быть заполнены вместе; ссылка должна начинаться с https://.');
      }
      config.link = { url: linkUrl, label: linkLabel };
    }

    assignOptionalFieldText_(config, 'onSave', row, headerIndexes, 'Действие после сохранения');
    fields[fieldName] = config;
  });

  if (Object.keys(fields).length === 0) {
    throw new Error('На листе «Поля» нет заполненных полей.');
  }

  return fields;
}

/** Читает текстовую ячейку, не преобразуя числовое значение в строку незаметно. */
function readFieldConfigText_(row, headerIndexes, header) {
  const value = row[headerIndexes[header]];
  if (value === '' || value === null || value === undefined) return '';
  if (typeof value !== 'string') {
    throw new Error('В столбце «' + header + '» ожидается текст.');
  }
  return value.trim();
}

/** Читает необязательное текстовое свойство и добавляет его только при заполнении. */
function assignOptionalFieldText_(target, property, row, headerIndexes, header) {
  const value = readFieldConfigText_(row, headerIndexes, header);
  if (value) target[property] = value;
}

/** Флажки Google Sheets должны возвращать true/false. Пустая ячейка считается false. */
function readFieldConfigBoolean_(row, headerIndexes, header, rowNumber) {
  const value = row[headerIndexes[header]];
  if (value === true || value === false) return value;
  if (value === '' || value === null) return false;
  throw new Error('В строке ' + rowNumber + ' столбец «' + header + '» должен содержать флажок.');
}

/** Преобразует лист «Правила» в каталог настроек, связывая строки с кодами правил. */
function readRulesConfigSheet_(sheet) {
  const lastColumn = sheet.getLastColumn();
  if (lastColumn < RULES_CONFIG_COLUMNS.length) {
    throw new Error('На листе «Правила» не хватает столбцов конфигурации.');
  }

  const headers = sheet.getRange(1, 1, 1, lastColumn).getDisplayValues()[0]
    .map(function(value) { return String(value || '').trim(); });
  const headerIndexes = {};
  headers.forEach(function(header, index) {
    if (!header) return;
    if (Object.prototype.hasOwnProperty.call(headerIndexes, header)) {
      throw new Error('На листе «Правила» повторяется заголовок столбца «' + header + '».');
    }
    headerIndexes[header] = index;
  });

  const missingHeaders = RULES_CONFIG_COLUMNS.filter(function(header) {
    return !Object.prototype.hasOwnProperty.call(headerIndexes, header);
  });
  const unknownHeaders = headers.filter(function(header) {
    return header && RULES_CONFIG_COLUMNS.indexOf(header) === -1;
  });
  if (missingHeaders.length || unknownHeaders.length) {
    const details = [];
    if (missingHeaders.length) details.push('Не найдены столбцы: ' + missingHeaders.join(', '));
    if (unknownHeaders.length) details.push('Неизвестные столбцы: ' + unknownHeaders.join(', '));
    throw new Error('Структура листа «Правила» не соответствует ожидаемой. ' + details.join('. ') + '.');
  }

  const lastRow = sheet.getLastRow();
  if (lastRow < 2) throw new Error('Лист «Правила» не содержит правил.');
  const rows = sheet.getRange(2, 1, lastRow - 1, lastColumn).getValues();
  const rules = {};

  rows.forEach(function(row, rowOffset) {
    const rowNumber = rowOffset + 2;
    const ruleName = readRuleConfigText_(row, headerIndexes, 'Код правила');
    if (!ruleName) {
      const hasOtherValues = row.some(function(value) {
        return value !== '' && value !== null && value !== false;
      });
      if (hasOtherValues) throw new Error('В строке ' + rowNumber + ' листа «Правила» не заполнен код правила.');
      return;
    }
    if (Object.prototype.hasOwnProperty.call(rules, ruleName)) {
      throw new Error('На листе «Правила» код «' + ruleName + '» указан повторно.');
    }
    if (!Object.prototype.hasOwnProperty.call(DOCUMENT_RULES_DEFAULTS, ruleName)) {
      throw new Error('В строке ' + rowNumber + ' листа «Правила» указан неизвестный код правила «' + ruleName + '».');
    }

    const description = readRuleConfigText_(row, headerIndexes, 'Описание');
    const placeholder = readRuleConfigText_(row, headerIndexes, 'Placeholder');
    const regex = readRuleConfigText_(row, headerIndexes, 'Regex');
    if (!regex) throw new Error('У правила «' + ruleName + '» не заполнен Regex.');
    try {
      new RegExp(regex);
    } catch (error) {
      throw new Error('У правила «' + ruleName + '» некорректное регулярное выражение: ' + error.message);
    }

    const maxLengthValue = row[headerIndexes['Максимальная длина']];
    const rule = { description: description, placeholder: placeholder, regex: regex };
    if (maxLengthValue !== '' && maxLengthValue !== null && maxLengthValue !== undefined) {
      const maxLength = Number(maxLengthValue);
      if (!Number.isInteger(maxLength) || maxLength < 1) {
        throw new Error('Максимальная длина правила «' + ruleName + '» должна быть положительным целым числом.');
      }
      rule.maxLength = maxLength;
    }
    rules[ruleName] = rule;
  });
  return rules;
}

function readRuleConfigText_(row, headerIndexes, header) {
  const value = row[headerIndexes[header]];
  if (value === '' || value === null || value === undefined) return '';
  if (typeof value !== 'string') {
    throw new Error('В столбце «' + header + '» листа «Правила» ожидается текст.');
  }
  return value.trim();
}


/** Преобразует лист «Настройки» в объект серверных настроек. */
function readSettingsConfigSheet_(sheet) {
  const lastColumn = sheet.getLastColumn();
  if (lastColumn < SETTINGS_CONFIG_COLUMNS.length) {
    throw new Error('На листе «Настройки» не хватает столбцов конфигурации.');
  }

  const headers = sheet.getRange(1, 1, 1, lastColumn).getDisplayValues()[0]
    .map(function(value) { return String(value || '').trim(); });
  const headerIndexes = {};
  headers.forEach(function(header, index) {
    if (!header) return;
    if (Object.prototype.hasOwnProperty.call(headerIndexes, header)) {
      throw new Error('На листе «Настройки» повторяется заголовок столбца «' + header + '».');
    }
    headerIndexes[header] = index;
  });

  const missingHeaders = SETTINGS_CONFIG_COLUMNS.filter(function(header) {
    return !Object.prototype.hasOwnProperty.call(headerIndexes, header);
  });
  const unknownHeaders = headers.filter(function(header) {
    return header && SETTINGS_CONFIG_COLUMNS.indexOf(header) === -1;
  });
  if (missingHeaders.length || unknownHeaders.length) {
    const details = [];
    if (missingHeaders.length) details.push('Не найдены столбцы: ' + missingHeaders.join(', '));
    if (unknownHeaders.length) details.push('Неизвестные столбцы: ' + unknownHeaders.join(', '));
    throw new Error('Структура листа «Настройки» не соответствует ожидаемой. ' + details.join('. ') + '.');
  }

  const lastRow = sheet.getLastRow();
  if (lastRow < 2) throw new Error('Лист «Настройки» не содержит настроек.');
  const rows = sheet.getRange(2, 1, lastRow - 1, lastColumn).getValues();
  const settings = {};

  rows.forEach(function(row, rowOffset) {
    const rowNumber = rowOffset + 2;
    const settingName = readSettingsConfigText_(row, headerIndexes, 'Код настройки');
    if (!settingName) {
      const hasOtherValues = row.some(function(value) {
        return value !== '' && value !== null && value !== false;
      });
      if (hasOtherValues) throw new Error('В строке ' + rowNumber + ' листа «Настройки» не указан код настройки.');
      return;
    }
    if (!Object.prototype.hasOwnProperty.call(DOCUMENT_SETTINGS_DEFAULTS, settingName)) {
      throw new Error('В строке ' + rowNumber + ' листа «Настройки» указан неизвестный код «' + settingName + '».');
    }
    if (Object.prototype.hasOwnProperty.call(settings, settingName)) {
      throw new Error('На листе «Настройки» код «' + settingName + '» указан повторно.');
    }
    const value = readSettingsConfigText_(row, headerIndexes, 'Значение');
    if (!value) throw new Error('У настройки «' + settingName + '» не заполнено значение.');
    settings[settingName] = value;
  });

  return settings;
}

function readSettingsConfigText_(row, headerIndexes, header) {
  const value = row[headerIndexes[header]];
  if (value === '' || value === null || value === undefined) return '';
  if (typeof value !== 'string') {
    throw new Error('В столбце «' + header + '» листа «Настройки» ожидается текст.');
  }
  return value.trim();
}

/** Проверяет наличие и допустимый формат всех зарегистрированных общих настроек. */
function validateSettingsConfig_(settings) {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    throw new Error('Не найдена конфигурация из листа «Настройки».');
  }

  const expectedNames = Object.keys(DOCUMENT_SETTINGS_DEFAULTS);
  const missingNames = expectedNames.filter(function(name) {
    return !Object.prototype.hasOwnProperty.call(settings, name);
  });
  const unknownNames = Object.keys(settings).filter(function(name) {
    return !Object.prototype.hasOwnProperty.call(DOCUMENT_SETTINGS_DEFAULTS, name);
  });
  if (missingNames.length || unknownNames.length) {
    const details = [];
    if (missingNames.length) details.push('Не найдены настройки: ' + missingNames.join(', '));
    if (unknownNames.length) details.push('Неизвестные коды: ' + unknownNames.join(', '));
    throw new Error('Лист «Настройки» неполный или содержит неподдерживаемые коды. ' + details.join('. ') + '.');
  }

  const attachmentsFolderUrl = settings.ATTACHMENTS_FOLDER_URL;
  if (typeof attachmentsFolderUrl !== 'string' ||
      !/^https:\/\/drive\.google\.com\/drive\/folders\/[-\w]+(?:[/?#][^\s]*)?$/i.test(attachmentsFolderUrl)) {
    throw new Error('Настройка ATTACHMENTS_FOLDER_URL должна содержать ссылку на папку Google Drive.');
  }

  const yandexDiskRoot = settings.YANDEX_DISK_ROOT;
  if (typeof yandexDiskRoot !== 'string' ||
      !/^app:\/[^\u0000-\u001f]+$/.test(yandexDiskRoot) ||
      yandexDiskRoot.split('/').some(function(part) { return part === '..'; })) {
    throw new Error('Настройка YANDEX_DISK_ROOT должна содержать путь внутри папки приложения Яндекс Диска (app:/...).');
  }

  const userFolderTemplate = settings.USER_FOLDER_TEMPLATE;
  if (typeof userFolderTemplate !== 'string' || !userFolderTemplate.trim() ||
      !/\{[^{}]+\}/.test(userFolderTemplate)) {
    throw new Error('Настройка USER_FOLDER_TEMPLATE должна содержать шаблон имени папки с маркерами в фигурных скобках.');
  }
}

/** Проверяет полноту и корректность каталога правил перед публикацией. */
function validateRulesConfig_(rules) {
  if (!rules || typeof rules !== 'object' || Array.isArray(rules)) {
    throw new Error('Не найдена конфигурация правил из листа «Правила».');
  }
  const expectedNames = Object.keys(DOCUMENT_RULES_DEFAULTS);
  const missingNames = expectedNames.filter(function(name) {
    return !Object.prototype.hasOwnProperty.call(rules, name);
  });
  const unknownNames = Object.keys(rules).filter(function(name) {
    return !Object.prototype.hasOwnProperty.call(DOCUMENT_RULES_DEFAULTS, name);
  });
  if (missingNames.length || unknownNames.length) {
    const details = [];
    if (missingNames.length) details.push('Не найдены правила: ' + missingNames.join(', '));
    if (unknownNames.length) details.push('Неизвестные правила: ' + unknownNames.join(', '));
    throw new Error('Каталог листа «Правила» неполный или содержит неподдерживаемые коды. ' + details.join('. ') + '.');
  }
  Object.keys(rules).forEach(function(name) {
    const rule = rules[name];
    if (!rule || typeof rule !== 'object' || Array.isArray(rule)) {
      throw new Error('Настройки правила «' + name + '» имеют некорректный формат.');
    }
    if (typeof rule.description !== 'string' || typeof rule.placeholder !== 'string' ||
        typeof rule.regex !== 'string' || !rule.regex) {
      throw new Error('У правила «' + name + '» должны быть заполнены описание, placeholder и Regex.');
    }
    try { new RegExp(rule.regex); }
    catch (error) { throw new Error('У правила «' + name + '» некорректный Regex: ' + error.message); }
    if (rule.maxLength !== undefined && (!Number.isInteger(rule.maxLength) || rule.maxLength < 1)) {
      throw new Error('Максимальная длина правила «' + name + '» должна быть положительным целым числом.');
    }
  });
}

/** Проверяет связи листа «Поля» с текущим каталогом правил. */
function validateFieldsConfig_(fields, rules) {
  if (!rules || typeof rules !== 'object') {
    throw new Error('Не найдена конфигурация правил из листа «Правила».');
  }

  Object.keys(fields).forEach(function(fieldName) {
    const field = fields[fieldName];
    if (!Object.prototype.hasOwnProperty.call(rules, field.rule)) {
      throw new Error('Поле «' + fieldName + '» ссылается на отсутствующее правило «' + field.rule + '».');
    }
    if (field.onSave && field.onSave !== 'UPDATE_SCHOOL_DATE') {
      throw new Error('У поля «' + fieldName + '» указано неподдерживаемое действие «' + field.onSave + '».');
    }
    if (field.placeholder !== undefined && typeof field.placeholder !== 'string') {
      throw new Error('Placeholder поля «' + fieldName + '» должен быть текстом.');
    }
    if (field.link) {
      if (!/^https:\/\//i.test(field.link.url || '') || !field.link.label) {
        throw new Error('У поля «' + fieldName + '» некорректно настроена ссылка.');
      }
    }
  });
}

/**
 * Возвращает активный опубликованный снимок.
 * Сначала проверяется CacheService; при промахе используется ScriptProperties.
 * Снимки версии 1 сохраняют доступ к полям и правилам до публикации листа «Настройки».
 */
function getActiveConfigurationSnapshot_() {
  const cache = CacheService.getScriptCache();
  let cached = null;
  try {
    cached = cache.get(CONFIG_SNAPSHOT_CACHE_KEY);
  } catch (cacheError) {
    Logger.log('CacheService недоступен; читаю постоянную конфигурацию: ' + cacheError.message);
  }
  if (cached) {
    try {
      return parseConfigurationSnapshot_(cached, 'ScriptCache');
    } catch (error) {
      Logger.log('Кэш конфигурации повреждён; восстанавливаю из постоянного хранилища: ' + error.message);
      cache.remove(CONFIG_SNAPSHOT_CACHE_KEY);
    }
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    let cachedAfterLock = null;
    try {
      cachedAfterLock = cache.get(CONFIG_SNAPSHOT_CACHE_KEY);
    } catch (cacheError) {
      Logger.log('CacheService недоступен после блокировки; читаю ScriptProperties: ' + cacheError.message);
    }
    if (cachedAfterLock) {
      try {
        return parseConfigurationSnapshot_(cachedAfterLock, 'ScriptCache');
      } catch (error) {
        Logger.log('Кэш конфигурации повреждён после блокировки; восстанавливаю из постоянного хранилища: ' + error.message);
        cache.remove(CONFIG_SNAPSHOT_CACHE_KEY);
      }
    }

    const properties = PropertiesService.getScriptProperties();
    const snapshotId = properties.getProperty(CONFIG_SNAPSHOT_ACTIVE_PROPERTY);
    if (!snapshotId) {
      throw new Error('Конфигурация документов ещё не опубликована. Создайте листы «Поля», «Правила» и «Настройки», затем выполните команду «Сохранить конфигурации».');
    }

    const serialized = readConfigurationSnapshotFromProperties_(properties, snapshotId);
    const snapshot = parseConfigurationSnapshot_(serialized, 'ScriptProperties');
    try {
      cache.put(CONFIG_SNAPSHOT_CACHE_KEY, serialized, CONFIG_SNAPSHOT_CACHE_TTL_SECONDS);
    } catch (cacheError) {
      Logger.log('Не удалось восстановить кэш конфигурации; текущий запрос использует PropertiesService: ' + cacheError.message);
    }
    return snapshot;
  } finally {
    lock.releaseLock();
  }
}

/** Возвращает опубликованные настройки полей и правил. */
function getActiveEditConfig_() {
  return getActiveConfigurationSnapshot_().editConfig;
}

/** Возвращает серверные настройки из опубликованного листа «Настройки». */
function getActiveSettings_() {
  const snapshot = getActiveConfigurationSnapshot_();
  if (!snapshot.settings) {
    throw new Error('Серверные настройки ещё не опубликованы. Создайте лист «Настройки» функцией createSettingsSheet(), затем выполните команду «Сохранить конфигурации».');
  }
  return snapshot.settings;
}

/** Проверяет JSON и версию сохранённого снимка. */
function parseConfigurationSnapshot_(serialized, source) {
  let snapshot;
  try {
    snapshot = JSON.parse(serialized);
  } catch (error) {
    throw new Error('Повреждён снимок конфигурации в ' + source + ': некорректный JSON.');
  }

  if (!snapshot ||
      (snapshot.formatVersion !== 1 && snapshot.formatVersion !== CONFIG_SNAPSHOT_FORMAT_VERSION) ||
      !snapshot.editConfig ||
      !snapshot.editConfig.fields ||
      !snapshot.editConfig.rules ||
      typeof snapshot.editConfig.fields !== 'object' ||
      typeof snapshot.editConfig.rules !== 'object' ||
      (snapshot.formatVersion >= 2 && (!snapshot.settings || typeof snapshot.settings !== 'object' || Array.isArray(snapshot.settings)))) {
    throw new Error('Снимок конфигурации в ' + source + ' имеет неподдерживаемую структуру.');
  }
  return snapshot;
}

/** Собирает все части постоянного снимка из ScriptProperties. */
function readConfigurationSnapshotFromProperties_(properties, snapshotId) {
  const prefix = CONFIG_SNAPSHOT_PROPERTY_PREFIX + snapshotId + '_';
  const countValue = properties.getProperty(prefix + 'count');
  const count = Number(countValue);
  if (!Number.isInteger(count) || count < 1) {
    throw new Error('Не найдены части опубликованной конфигурации. Повторно сохрани настройки.');
  }

  const parts = [];
  for (let index = 0; index < count; index += 1) {
    const part = properties.getProperty(prefix + index);
    if (part === null) {
      throw new Error('Отсутствует часть ' + (index + 1) + ' опубликованной конфигурации.');
    }
    parts.push(part);
  }
  return parts.join('');
}

/**
 * Сохраняет новую версию. Все части записываются до смены активного указателя.
 * При ошибке старый указатель и предыдущая рабочая конфигурация сохраняются.
 */
function storeConfigurationSnapshot_(serialized) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);

  const properties = PropertiesService.getScriptProperties();
  const cache = CacheService.getScriptCache();
  const snapshotId = Utilities.getUuid();
  const prefix = CONFIG_SNAPSHOT_PROPERTY_PREFIX + snapshotId + '_';
  const chunks = [];
  for (let offset = 0; offset < serialized.length; offset += CONFIG_SNAPSHOT_PROPERTY_CHUNK_LENGTH) {
    chunks.push(serialized.slice(offset, offset + CONFIG_SNAPSHOT_PROPERTY_CHUNK_LENGTH));
  }

  let activated = false;
  try {
    const values = {};
    values[prefix + 'count'] = String(chunks.length);
    chunks.forEach(function(chunk, index) {
      values[prefix + index] = chunk;
    });
    properties.setProperties(values, false);

    const verification = readConfigurationSnapshotFromProperties_(properties, snapshotId);
    if (verification !== serialized) {
      throw new Error('Контрольное чтение новой конфигурации не совпало с исходными данными.');
    }

    // Переключение выполняется последним: до него опубликованной остаётся старая версия.
    properties.setProperty(CONFIG_SNAPSHOT_ACTIVE_PROPERTY, snapshotId);
    activated = true;

    // Кэш ускоряет чтение, но его недоступность не отменяет успешную
    // постоянную публикацию. При промахе данные будут восстановлены из Properties.
    try {
      cache.remove(CONFIG_SNAPSHOT_CACHE_KEY);
      cache.put(CONFIG_SNAPSHOT_CACHE_KEY, serialized, CONFIG_SNAPSHOT_CACHE_TTL_SECONDS);
    } catch (cacheError) {
      Logger.log('Не удалось обновить кэш конфигурации; будет использоваться PropertiesService: ' + cacheError.message);
    }

    // Старые части удаляем только после переключения активного указателя.
    try {
      const allProperties = properties.getProperties();
      Object.keys(allProperties).forEach(function(key) {
        if (key.indexOf(CONFIG_SNAPSHOT_PROPERTY_PREFIX) === 0 &&
            key.indexOf(prefix) !== 0) {
          properties.deleteProperty(key);
        }
      });
    } catch (cleanupError) {
      // Неудачная очистка старых частей не отменяет уже опубликованную версию.
      Logger.log('Не удалось удалить старые части снимка конфигурации: ' + cleanupError.message);
    }
  } catch (error) {
    // Если активный указатель ещё не переключён, удаляем незавершённые части.
    // После переключения новый снимок уже является рабочей версией и удалять его нельзя.
    if (!activated) {
      const allProperties = properties.getProperties();
      Object.keys(allProperties).forEach(function(key) {
        if (key.indexOf(prefix) === 0) properties.deleteProperty(key);
      });
    }
    throw error;
  } finally {
    lock.releaseLock();
  }
}
