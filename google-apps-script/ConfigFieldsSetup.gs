/**
 * Первичное создание рабочего листа «Поля» из действующей конфигурации.
 *
 * Запускать вручную один раз из редактора Apps Script:
 * createFieldsSheetFromCurrentConfig
 *
 * Скрипт переносит текущий EDIT_CONFIG.fields в табличную структуру,
 * предназначенную для дальнейшего ручного редактирования и публикации
 * конфигурационного снимка.
 *
 * ВАЖНО:
 * - лист создаётся только если листа «Поля» ещё нет;
 * - существующий лист никогда не очищается и не перезаписывается;
 * - до первой публикации сайт продолжает использовать резервный EDIT_CONFIG из кода;
 * - после команды «Сохранить настройки» опубликованный снимок из Properties/Cache
 *   становится активной конфигурацией полей;
 * - функция не подключается к запуску сайта и не добавляет пунктов меню.
 */

const FIELDS_CONFIG_SHEET_NAME = 'Поля';

const FIELDS_CONFIG_COLUMNS = Object.freeze([
  'Заголовок поля',
  'Редактирование',
  'Обязательное',
  'Правило',
  'Поле идентификации',
  'Название в интерфейсе',
  'Описание',
  'Инструкция',
  'Изображение',
  'Лист-источник подсказок',
  'Столбец подсказок',
  'Первая строка подсказок',
  'Прежние заголовки',
  'Шаблон имени файла',
  'Ссылка на шаблон файла',
  'Ссылка рядом с полем',
  'Текст ссылки',
  'Действие после сохранения'
]);

const FIELDS_CONFIG_ALLOWED_PROPERTIES = Object.freeze([
  'editable',
  'rule',
  'required',
  'isIdentityField',
  'description',
  'instruction',
  'image',
  'suggestions',
  'aliases',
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
  const rules = EDIT_CONFIG && EDIT_CONFIG.rules;

  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) {
    throw new Error('Не найдена действующая конфигурация EDIT_CONFIG.fields.');
  }
  if (!rules || typeof rules !== 'object' || Array.isArray(rules)) {
    throw new Error('Не найдена действующая конфигурация EDIT_CONFIG.rules.');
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

  const suggestions = fieldConfig.suggestions || {};
  const file = fieldConfig.file || {};
  const link = fieldConfig.link || {};

  validateNestedFieldObject_(fieldName, 'suggestions', suggestions, ['sourceSheet', 'sourceHeader', 'startRow']);
  validateNestedFieldObject_(fieldName, 'file', file, ['template', 'templateUrl']);
  validateNestedFieldObject_(fieldName, 'link', link, ['url', 'label']);

  if (fieldConfig.aliases !== undefined &&
      (!Array.isArray(fieldConfig.aliases) ||
       fieldConfig.aliases.some(function(alias) { return typeof alias !== 'string'; }))) {
    throw new Error('Свойство aliases у поля «' + fieldName + '» должно быть массивом строк.');
  }
  if (suggestions.startRow !== undefined &&
      (!Number.isInteger(suggestions.startRow) || suggestions.startRow < 1)) {
    throw new Error('suggestions.startRow у поля «' + fieldName + '» должно быть целым числом от 1.');
  }

  return [
    fieldName,
    editableLabel,
    fieldConfig.required === true,
    fieldConfig.rule,
    fieldConfig.isIdentityField === true,
    fieldConfig.displayTitle || '',
    fieldConfig.description || '',
    fieldConfig.instruction || '',
    fieldConfig.image || '',
    suggestions.sourceSheet || '',
    suggestions.sourceHeader || '',
    suggestions.startRow === undefined ? '' : suggestions.startRow,
    (fieldConfig.aliases || []).join('\n'),
    file.template || '',
    file.templateUrl || '',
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

  // Текстовые столбцы принудительно форматируются как текст, чтобы URL,
  // шаблоны и значения, начинающиеся со знаков, не интерпретировались как формулы.
  [
    1, 2, 4, 6, 7, 8, 9, 10, 11, 13, 14, 15, 16, 17, 18
  ].forEach(function(column) {
    sheet.getRange(2, column, fieldCount, 1).setNumberFormat('@');
  });

  // Человекочитаемый список преобразуется обратно в true / false / 'admin'
  // при последующем создании конфигурационного снимка.
  const editableValidation = SpreadsheetApp.newDataValidation()
    .requireValueInList(['Да', 'Нет', 'Только администратор'], true)
    .setAllowInvalid(false)
    .setHelpText('Да — редактирование разрешено; Нет — запрещено; Только администратор — разрешено только администратору.')
    .build();
  sheet.getRange(2, 2, fieldCount, 1).setDataValidation(editableValidation);

  // Значения true/false сохраняются как обычные флажки Google Sheets.
  const checkboxValidation = SpreadsheetApp.newDataValidation()
    .requireCheckbox()
    .build();
  sheet.getRange(2, 3, fieldCount, 1).setDataValidation(checkboxValidation);
  sheet.getRange(2, 5, fieldCount, 1).setDataValidation(checkboxValidation);

  // Пока лист «Правила» не создан, список допустимых ключей строится из
  // действующего кода. При подключении листа «Правила» источник списка заменим.
  const ruleValidation = SpreadsheetApp.newDataValidation()
    .requireValueInList(ruleNames, true)
    .setAllowInvalid(false)
    .setHelpText('Выберите ключ правила. Список взят из текущего EDIT_CONFIG.rules.')
    .build();
  sheet.getRange(2, 4, fieldCount, 1).setDataValidation(ruleValidation);

  sheet.getRange(1, 1, lastRow, columnCount).createFilter();

  const widths = [
    300, 180, 105, 190, 145, 220, 360, 420, 330,
    190, 240, 145, 260, 360, 330, 330, 220, 210
  ];
  widths.forEach(function(width, index) {
    sheet.setColumnWidth(index + 1, width);
  });

  const notes = [
    'Точный заголовок соответствующего столбца в листе «Результат». Не переименовывайте без одновременного изменения заголовка базы или настройки совместимости.',
    'Выберите: Да, Нет или Только администратор. При публикации преобразуется соответственно в true, false или строку admin.',
    'Флажок. Включён — пустое значение нельзя сохранить.',
    'Ключ правила из будущего листа «Правила». Сейчас список построен по действующим EDIT_CONFIG.rules.',
    'Флажок. Используется для ФИО, даты рождения и СНИЛС: изменение обновляет данные идентификации текущего пользователя.',
    'Необязательное название поля в интерфейсе. Если пусто, используется заголовок поля.',
    'Краткое описание для подсказки поля.',
    'Текст инструкции. Переносы строк сохраняются.',
    'HTTPS-ссылка на изображение для справки.',
    'Для подсказок: точное название листа-источника.',
    'Для подсказок: точный заголовок столбца на листе-источнике.',
    'Для подсказок: номер первой строки с данными.',
    'Прежние заголовки поля. Каждый вариант указывайте с новой строки.',
    'Для поля типа FILE: шаблон имени загружаемого файла.',
    'Для поля типа FILE: необязательная ссылка на исходный шаблон документа.',
    'Необязательная ссылка, отображаемая рядом с названием поля.',
    'Подпись ссылки из предыдущего столбца.',
    'Встроенное действие после сохранения. Сейчас поддерживается UPDATE_SCHOOL_DATE.'
  ];
  notes.forEach(function(note, index) {
    sheet.getRange(1, index + 1).setNote(note);
  });
}
