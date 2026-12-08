/**
 * ВРЕМЕННАЯ ИНВЕНТАРИЗАЦИЯ ТЕКУЩИХ КОНФИГУРАЦИЙ ДБВv6
 *
 * Запускать вручную из редактора Apps Script:
 * exportConfigurationInventoryToSheet
 *
 * Функция:
 * - читает уже объявленные конфигурационные объекты текущего проекта;
 * - создаёт лист «Инвентаризация конфигурации» или полностью обновляет его;
 * - записывает вложенные параметры отдельными строками с полным путём;
 * - не меняет рабочие конфигурации и не подключается к запуску сайта;
 * - не создаёт триггеры и не добавляет меню.
 *
 * Лист предназначен только для изучения текущей структуры.
 * Он не является рабочим источником настроек и не участвует в работе сайта.
 */

/** Основная функция ручного запуска. */
function exportConfigurationInventoryToSheet() {
  const spreadsheet = getSpreadsheet();

  // Сначала собираем все данные в памяти. Если какая-либо конфигурация
  // недоступна или публичная конфигурация не проходит проверку, существующий
  // лист инвентаризации останется нетронутым.
  const groups = [
    { source: 'Config.gs', name: 'WEBAPP_FAVICON_URL', value: WEBAPP_FAVICON_URL },
    { source: 'Config.gs', name: 'CONFIG', value: CONFIG },
    { source: 'Config.gs', name: 'APP_CONFIG', value: APP_CONFIG },
    { source: 'Config.gs', name: 'RESPONSIVE_CONFIG', value: RESPONSIVE_CONFIG },
    { source: 'Config.gs', name: 'LOG_CONFIG', value: LOG_CONFIG },
    {
      source: 'Config.gs',
      name: 'LOG_COLUMNS (производное от LOG_CONFIG.COLUMNS)',
      value: LOG_COLUMNS
    },
    { source: 'Config.gs', name: 'GENERAL_CLIENT_CONFIG', value: GENERAL_CLIENT_CONFIG },

    { source: 'ConfigDocuments.gs', name: 'DOCUMENTS_CONFIG', value: DOCUMENTS_CONFIG },
    { source: 'ConfigDocuments.gs', name: 'EDIT_CONFIG.rules', value: EDIT_CONFIG.rules },
    { source: 'ConfigDocuments.gs', name: 'EDIT_CONFIG.fields', value: EDIT_CONFIG.fields },

    { source: 'ConfigTraining.gs', name: 'TRAINING_CONFIG', value: TRAINING_CONFIG },
    { source: 'TechnicalConfig.gs', name: 'TechnicalConfig', value: TechnicalConfig },

    // Показывает итоговый набор публичных параметров, который Code.gs
    // формирует для передачи браузеру из нескольких исходных конфигураций.
    { source: 'Code.gs', name: 'buildPublicClientConfig_() — итог для браузера', value: buildPublicClientConfig_() }
  ];

  const dataRows = [];
  groups.forEach(function(group) {
    appendConfigInventoryRows_(
      dataRows,
      group.source,
      group.name,
      group.name,
      group.value
    );
  });

  const sheetName = 'Инвентаризация конфигурации';
  let sheet = spreadsheet.getSheetByName(sheetName);
  if (!sheet) {
    sheet = spreadsheet.insertSheet(sheetName);
  } else {
    const oldFilter = sheet.getFilter();
    if (oldFilter) oldFilter.remove();
    sheet.clear();
  }

  const generatedAt = new Date();
  const output = [
    ['Временная инвентаризация конфигурации ДБВv6', '', '', '', ''],
    ['Сформировано', generatedAt, '', '', ''],
    ['Назначение', 'Снимок текущих конфигурационных объектов для анализа структуры. Не является рабочим источником настроек.', '', '', ''],
    ['Источники', 'Config.gs, ConfigDocuments.gs, ConfigTraining.gs, TechnicalConfig.gs и итоговая публичная конфигурация из Code.gs.', '', '', ''],
    ['Примечание', 'Статический резервный файл github/static-shell/client-config.js отдельно поддерживает офлайн-запуск и этим скриптом не читается.', '', '', ''],
    ['Файл-источник', 'Объект', 'Путь настройки', 'Тип значения', 'Текущее значение'],
    ...dataRows
  ];

  sheet.getRange(1, 1, output.length, 5).setValues(output);
  sheet.setFrozenRows(6);
  sheet.getRange(1, 1, 1, 5).merge();
  sheet.getRange(1, 1, 1, 5)
    .setFontWeight('bold')
    .setFontSize(14)
    .setBackground('#d9ead3');
  sheet.getRange(2, 1, 4, 1).setFontWeight('bold');
  sheet.getRange(6, 1, 1, 5)
    .setFontWeight('bold')
    .setBackground('#cfe2f3')
    .setWrap(true);

  if (dataRows.length > 0) {
    sheet.getRange(7, 1, dataRows.length, 5).setVerticalAlignment('top');
    sheet.getRange(7, 3, dataRows.length, 1).setWrap(true);
    sheet.getRange(7, 5, dataRows.length, 1).setWrap(true);
    sheet.getRange(6, 1, dataRows.length + 1, 5).createFilter();
  }

  sheet.getRange(2, 2).setNumberFormat('dd.MM.yyyy HH:mm:ss');
  sheet.setColumnWidth(1, 170);
  sheet.setColumnWidth(2, 310);
  sheet.setColumnWidth(3, 560);
  sheet.setColumnWidth(4, 130);
  sheet.setColumnWidth(5, 560);
  sheet.setTabColor('#93c47d');

  SpreadsheetApp.flush();
  spreadsheet.toast(
    'Собрано параметров: ' + dataRows.length + '. Лист «' + sheetName + '» обновлён.',
    'ДБВv6',
    8
  );
  Logger.log('Инвентаризация конфигурации завершена. Строк с параметрами: ' + dataRows.length);
}

/**
 * Разворачивает объект конфигурации в строки вида «путь → тип → значение».
 * Объекты раскрываются по свойствам, массивы сохраняются целиком в JSON,
 * чтобы не терять их структуру и порядок элементов.
 */
function appendConfigInventoryRows_(rows, source, objectName, path, value) {
  if (value !== null && typeof value === 'object' &&
      !Array.isArray(value) && !(value instanceof Date)) {
    const keys = Object.keys(value);
    if (keys.length === 0) {
      rows.push([source, objectName, path, 'Объект', '{}']);
      return;
    }

    keys.forEach(function(key) {
      const childPath = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key)
        ? path + '.' + key
        : path + '[' + JSON.stringify(key) + ']';
      appendConfigInventoryRows_(
        rows,
        source,
        objectName,
        childPath,
        value[key]
      );
    });
    return;
  }

  if (Array.isArray(value)) {
    rows.push([source, objectName, path, 'Массив', JSON.stringify(value)]);
    return;
  }

  if (value === null) {
    rows.push([source, objectName, path, 'null', 'null']);
    return;
  }

  if (value instanceof Date) {
    rows.push([source, objectName, path, 'Дата', value]);
    return;
  }

  rows.push([
    source,
    objectName,
    path,
    typeof value,
    value === undefined ? 'undefined' : value
  ]);
}
