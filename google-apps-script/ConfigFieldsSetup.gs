/**
 * Создание рабочего листа «Поля» из действующей конфигурации.
 *
 * Запускать вручную один раз из редактора Apps Script:
 * createFieldsSheetFromCurrentConfig — лист «Поля».
 * createRulesSheetFromCurrentConfig — лист «Правила».
 *
 * Скрипт переносит текущий EDIT_CONFIG.fields в табличную структуру,
 * предназначенную для дальнейшего ручного редактирования и публикации
 * конфигурационного снимка.
 *
 * ВАЖНО:
 * - лист создаётся только если листа «Поля» ещё нет;
 * - если лист уже существует, функция останавливается и ничего не меняет;
 * - для пересоздания листа сначала удали старый лист вручную;
 * - до первой публикации сайт продолжает использовать исходные настройки из кода;
 * - после команды «Сохранить конфигурации» единый снимок из Properties/Cache
 *   становится активной конфигурацией полей и правил;
 * - функция не подключается к запуску сайта и не добавляет пунктов меню.
 */

const FIELDS_CONFIG_SHEET_NAME = 'Поля';

/** Создаёт лист «Правила» из начального каталога DocumentRules.gs. */
function createRulesSheetFromCurrentConfig() {
  const spreadsheet = getSpreadsheet();
  if (spreadsheet.getSheetByName(RULES_CONFIG_SHEET_NAME)) {
    throw new Error('Лист «' + RULES_CONFIG_SHEET_NAME + '» уже существует. Скрипт не будет его перезаписывать.');
  }
  const ruleNames = Object.keys(DOCUMENT_RULES_DEFAULTS);
  if (!ruleNames.length) throw new Error('В DOCUMENT_RULES_DEFAULTS нет правил для создания листа.');
  const rows = ruleNames.map(function(name) { return buildRulesConfigRow_(name, DOCUMENT_RULES_DEFAULTS[name]); });
  const sheet = spreadsheet.insertSheet(RULES_CONFIG_SHEET_NAME);
  const output = [RULES_CONFIG_COLUMNS.slice()].concat(rows);
  try {
    sheet.getRange(1, 1, output.length, RULES_CONFIG_COLUMNS.length).setValues(output);
    formatRulesConfigSheet_(sheet, rows.length, ruleNames);
    SpreadsheetApp.flush();
  } catch (error) {
    spreadsheet.deleteSheet(sheet);
    throw error;
  }
  spreadsheet.toast('Создан лист «Правила». Перенесено правил: ' + rows.length + '.', 'ДБВv6', 8);
  Logger.log('Создан лист «Правила». Перенесено правил: ' + rows.length);
}

function buildRulesConfigRow_(ruleName, ruleConfig) {
  if (!ruleConfig || typeof ruleConfig !== 'object' || Array.isArray(ruleConfig)) throw new Error('Некорректная конфигурация правила «' + ruleName + '».');
  const allowedProperties = ['description', 'placeholder', 'regex', 'maxLength'];
  const unknownProperties = Object.keys(ruleConfig).filter(function(property) { return allowedProperties.indexOf(property) === -1; });
  if (unknownProperties.length) throw new Error('У правила «' + ruleName + '» обнаружены неподдерживаемые свойства: ' + unknownProperties.join(', ') + '.');
  if (typeof ruleConfig.description !== 'string' || typeof ruleConfig.placeholder !== 'string' || typeof ruleConfig.regex !== 'string' || !ruleConfig.regex) {
    throw new Error('У правила «' + ruleName + '» должны быть заполнены описание, placeholder и Regex.');
  }
  if (ruleConfig.maxLength !== undefined && (!Number.isInteger(ruleConfig.maxLength) || ruleConfig.maxLength < 1)) {
    throw new Error('Максимальная длина правила «' + ruleName + '» должна быть положительным целым числом.');
  }
  return [ruleName, ruleConfig.description, ruleConfig.placeholder, ruleConfig.regex, ruleConfig.maxLength === undefined ? '' : ruleConfig.maxLength];
}

function formatRulesConfigSheet_(sheet, ruleCount, ruleNames) {
  const columnCount = RULES_CONFIG_COLUMNS.length;
  const lastRow = ruleCount + 1;
  sheet.setFrozenRows(1);
  sheet.setTabColor('#6aa84f');
  sheet.getRange(1, 1, 1, columnCount).setFontWeight('bold').setFontColor('#ffffff').setBackground('#38761d').setWrap(true).setVerticalAlignment('middle');
  sheet.setRowHeight(1, 42);
  sheet.getRange(2, 1, ruleCount, columnCount).setVerticalAlignment('top').setWrap(true);
  [1, 2, 3, 4].forEach(function(column) { sheet.getRange(2, column, ruleCount, 1).setNumberFormat('@'); });
  sheet.getRange(2, 5, ruleCount, 1).setNumberFormat('0');
  const ruleValidation = SpreadsheetApp.newDataValidation().requireValueInList(ruleNames, true).setAllowInvalid(false)
    .setHelpText('Код правила связывает настройки из этой строки с программной обработкой.').build();
  sheet.getRange(2, 1, ruleCount, 1).setDataValidation(ruleValidation);
  sheet.getRange(1, 1, lastRow, columnCount).createFilter();
  [190, 420, 220, 420, 150].forEach(function(width, index) { sheet.setColumnWidth(index + 1, width); });
  sheet.getRange(1, 1).setNote('Код должен соответствовать коду, зарегистрированному в DocumentRules.gs и edit-rules.js.');
  sheet.getRange(1, 3).setNote('Общий placeholder. Индивидуальный placeholder из листа «Поля» имеет приоритет.');
  sheet.getRange(1, 4).setNote('Регулярное выражение для основной проверки. Дополнительные проверки выполняются связанными функциями.');
  sheet.getRange(1, 5).setNote('Необязательное ограничение длины. Пустая ячейка означает, что отдельного ограничения нет.');
}

const FIELDS_CONFIG_COLUMNS = Object.freeze([
  'Заголовок поля',
  'Редактирование',
  'Обязательное',
  'Правило',
  'Placeholder',
  'Поле идентификации',
  'Название в интерфейсе',
  'Описание',
  'Инструкция',
  'Изображение',
  'Лист-источник подсказок',
  'Столбец подсказок',
  'Первая строка подсказок',
  'Шаблон имени файла',
  'Ссылка',
  'Текст ссылки',
  'Действие после сохранения'
]);

const FIELDS_CONFIG_ALLOWED_PROPERTIES = Object.freeze([
  'editable',
  'rule',
  'required',
  'isIdentityField',
  'placeholder',
  'description',
  'instruction',
  'image',
  'suggestions',
  'displayTitle',
  'file',
  'link',
  'onSave'
]);

/**
 * Создаёт лист «Поля» и заполняет его всеми текущими настройками полей.
 * Повторный запуск безопасно останавливается, если лист уже существует.
 */
function createFieldsSheetFromCurrentConfig() {
  const spreadsheet = getSpreadsheet();
  const existingSheet = spreadsheet.getSheetByName(FIELDS_CONFIG_SHEET_NAME);

  if (existingSheet) {
    throw new Error(
      'Лист «' + FIELDS_CONFIG_SHEET_NAME + '» уже существует. ' +
      'Чтобы не потерять внесённые изменения, скрипт не будет его очищать или перезаписывать.'
    );
  }

  const fields = EDIT_CONFIG && EDIT_CONFIG.fields;
  const rules = DOCUMENT_RULES_DEFAULTS;

  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) {
    throw new Error('Не найдена действующая конфигурация EDIT_CONFIG.fields.');
  }
  if (!rules || typeof rules !== 'object' || Array.isArray(rules)) {
    throw new Error('Не найдена конфигурация DOCUMENT_RULES_DEFAULTS.');
  }

  const ruleNames = Object.keys(rules);
  const fieldNames = Object.keys(fields);
  if (fieldNames.length === 0) {
    throw new Error('В EDIT_CONFIG.fields нет полей для переноса.');
  }

  // Полностью подготавливаем и проверяем строки до создания листа.
  // Неизвестное свойство нельзя молча потерять при первичном переносе.
  const rows = fieldNames.map(function(fieldName) {
    return buildFieldsConfigRow_(fieldName, fields[fieldName], rules);
  });

  const sheet = spreadsheet.insertSheet(FIELDS_CONFIG_SHEET_NAME);
  const output = [FIELDS_CONFIG_COLUMNS.slice()].concat(rows);

  try {
    sheet.getRange(1, 1, output.length, FIELDS_CONFIG_COLUMNS.length).setValues(output);
    formatFieldsConfigSheet_(sheet, rows.length, ruleNames);
    SpreadsheetApp.flush();
  } catch (error) {
    // При неполном создании удаляем только новый лист, созданный этим запуском.
    spreadsheet.deleteSheet(sheet);
    throw error;
  }

  spreadsheet.toast(
    'Создан лист «Поля». Перенесено полей: ' + rows.length + '.',
    'ДБВv6',
    8
  );
  Logger.log('Создан лист «Поля». Перенесено полей: ' + rows.length);
}

/**
 * Преобразует одну запись EDIT_CONFIG.fields в строку нового листа.
 * Структурированные свойства разнесены по отдельным колонкам.
 */
function buildFieldsConfigRow_(fieldName, fieldConfig, rules) {
  if (!fieldConfig || typeof fieldConfig !== 'object' || Array.isArray(fieldConfig)) {
    throw new Error('Некорректная конфигурация поля «' + fieldName + '».');
  }

  const unknownProperties = Object.keys(fieldConfig).filter(function(property) {
    return FIELDS_CONFIG_ALLOWED_PROPERTIES.indexOf(property) === -1;
  });
  if (unknownProperties.length > 0) {
    throw new Error(
      'У поля «' + fieldName + '» обнаружены неподдерживаемые свойства: ' +
      unknownProperties.join(', ') + '. Добавьте для них отдельные колонки перед переносом.'
    );
  }

  const editableValue = fieldConfig.editable;
  let editableLabel;
  if (editableValue === true) {
    editableLabel = 'Да';
  } else if (editableValue === false) {
    editableLabel = 'Нет';
  } else if (editableValue === 'admin') {
    editableLabel = 'Только администратор';
  } else {
    throw new Error(
      'У поля «' + fieldName + '» некорректное значение editable: ' +
      String(editableValue)
    );
  }

  if (typeof fieldConfig.rule !== 'string' || !Object.prototype.hasOwnProperty.call(rules, fieldConfig.rule)) {
    throw new Error(
      'У поля «' + fieldName + '» указано неизвестное правило: ' +
      String(fieldConfig.rule)
    );
  }

  if (fieldConfig.required !== undefined && typeof fieldConfig.required !== 'boolean') {
    throw new Error('Свойство required у поля «' + fieldName + '» должно быть логическим.');
  }
  if (fieldConfig.isIdentityField !== undefined && typeof fieldConfig.isIdentityField !== 'boolean') {
    throw new Error('Свойство isIdentityField у поля «' + fieldName + '» должно быть логическим.');
  }
  if (fieldConfig.placeholder !== undefined && typeof fieldConfig.placeholder !== 'string') {
    throw new Error('Свойство placeholder у поля «' + fieldName + '» должно быть строкой.');
  }

  const suggestions = fieldConfig.suggestions || {};
  const file = fieldConfig.file || {};
  const link = fieldConfig.link || {};

  validateNestedFieldObject_(fieldName, 'suggestions', suggestions, ['sourceSheet', 'sourceHeader', 'startRow']);
  validateNestedFieldObject_(fieldName, 'file', file, ['template']);
  validateNestedFieldObject_(fieldName, 'link', link, ['url', 'label']);

  if (suggestions.startRow !== undefined &&
      (!Number.isInteger(suggestions.startRow) || suggestions.startRow < 1)) {
    throw new Error('suggestions.startRow у поля «' + fieldName + '» должно быть целым числом от 1.');
  }

  if (link.url !== undefined && link.url !== '' && !/^https:\/\//i.test(String(link.url))) {
    throw new Error('Ссылка у поля «' + fieldName + '» должна начинаться с https://.');
  }
  if (!link.url && link.label) {
    throw new Error('У поля «' + fieldName + '» заполнен текст ссылки, но отсутствует URL.');
  }

  return [
    fieldName,
    editableLabel,
    fieldConfig.required === true,
    fieldConfig.rule,
    fieldConfig.placeholder || '',
    fieldConfig.isIdentityField === true,
    fieldConfig.displayTitle || '',
    fieldConfig.description || '',
    fieldConfig.instruction || '',
    fieldConfig.image || '',
    suggestions.sourceSheet || '',
    suggestions.sourceHeader || '',
    suggestions.startRow === undefined ? '' : suggestions.startRow,
    file.template || '',
    link.url || '',
    link.label || '',
    fieldConfig.onSave || ''
  ];
}

/** Проверяет вложенные объекты, чтобы не потерять неизвестное свойство. */
function validateNestedFieldObject_(fieldName, propertyName, value, allowedProperties) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Свойство ' + propertyName + ' у поля «' + fieldName + '» должно быть объектом.');
  }

  const unknownProperties = Object.keys(value).filter(function(property) {
    return allowedProperties.indexOf(property) === -1;
  });
  if (unknownProperties.length > 0) {
    throw new Error(
      'У поля «' + fieldName + '» в свойстве ' + propertyName +
      ' обнаружены неизвестные параметры: ' + unknownProperties.join(', ')
    );
  }
}

/** Настраивает лист для удобного просмотра и ручного редактирования. */
function formatFieldsConfigSheet_(sheet, fieldCount, ruleNames) {
  const columnCount = FIELDS_CONFIG_COLUMNS.length;
  const lastRow = fieldCount + 1;

  sheet.setFrozenRows(1);
  sheet.setTabColor('#6aa84f');

  const header = sheet.getRange(1, 1, 1, columnCount);
  header
    .setFontWeight('bold')
    .setFontColor('#ffffff')
    .setBackground('#38761d')
    .setWrap(true)
    .setVerticalAlignment('middle');
  sheet.setRowHeight(1, 42);

  const data = sheet.getRange(2, 1, fieldCount, columnCount);
  data.setVerticalAlignment('top');
  data.setWrap(true);

  // Текстовые столбцы форматируются как текст, чтобы URL, шаблоны и regex
  // не интерпретировались Google Sheets как формулы или числа.
  [1, 2, 4, 5, 7, 8, 9, 10, 11, 12, 14, 15, 16, 17].forEach(function(column) {
    sheet.getRange(2, column, fieldCount, 1).setNumberFormat('@');
  });

  const editableValidation = SpreadsheetApp.newDataValidation()
    .requireValueInList(['Да', 'Нет', 'Только администратор'], true)
    .setAllowInvalid(false)
    .setHelpText('Да — редактирование разрешено; Нет — запрещено; Только администратор — разрешено только администратору.')
    .build();
  sheet.getRange(2, 2, fieldCount, 1).setDataValidation(editableValidation);

  const checkboxValidation = SpreadsheetApp.newDataValidation()
    .requireCheckbox()
    .build();
  sheet.getRange(2, 3, fieldCount, 1).setDataValidation(checkboxValidation);
  sheet.getRange(2, 6, fieldCount, 1).setDataValidation(checkboxValidation);

  const ruleValidation = SpreadsheetApp.newDataValidation()
    .requireValueInList(ruleNames, true)
    .setAllowInvalid(false)
    .setHelpText('Выберите код правила из действующего каталога правил.')
    .build();
  sheet.getRange(2, 4, fieldCount, 1).setDataValidation(ruleValidation);

  sheet.getRange(1, 1, lastRow, columnCount).createFilter();

  const widths = [
    300, 180, 105, 190, 240, 145, 220, 360, 420,
    330, 190, 240, 145, 360, 330, 220, 210
  ];
  widths.forEach(function(width, index) {
    sheet.setColumnWidth(index + 1, width);
  });

  const notes = [
    'Точный заголовок соответствующего столбца в листе «Результат».',
    'Выберите: Да, Нет или Только администратор.',
    'Флажок. Включён — пустое значение нельзя сохранить.',
    'Код правила из листа «Правила».',
    'Необязательный placeholder только для этого поля. Если пусто, используется placeholder выбранного правила из листа «Правила».',
    'Флажок. Используется для ФИО, даты рождения и СНИЛС: изменение обновляет данные идентификации текущего пользователя.',
    'Необязательное название поля в интерфейсе. Если пусто, используется заголовок поля.',
    'Краткое описание для подсказки поля.',
    'Текст инструкции. Переносы строк сохраняются.',
    'HTTPS-ссылка на изображение для справки.',
    'Для подсказок: точное название листа-источника.',
    'Для подсказок: точный заголовок столбца на листе-источнике.',
    'Для подсказок: номер первой строки с данными.',
    'Шаблон имени прикрепляемого файла. Текст в фигурных скобках заменяется значением соответствующего столбца листа «Результат». Например: «Документ - {Фамилия Имя Отчество (С)}». Названия внутри скобок должны точно совпадать с заголовками столбцов. Если ячейка пустая, соответствующий фрагмент имени будет пустым.',
    'Необязательная HTTPS-ссылка, отображаемая рядом с названием поля. Можно указать ссылку на шаблон, инструкцию или другой ресурс.',
    'Подпись ссылки из предыдущего столбца. Например: «Шаблон» или «Профиль ИАС «Спорт»».',
    'Встроенное действие после сохранения. Сейчас поддерживается UPDATE_SCHOOL_DATE.'
  ];
  notes.forEach(function(note, index) {
    sheet.getRange(1, index + 1).setNote(note);
  });
}
