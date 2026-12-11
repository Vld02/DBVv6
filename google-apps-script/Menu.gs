/**
 * МЕНЮ РАБОЧЕЙ ТАБЛИЦЫ ДБВv6
 *
 * В проекте должен оставаться только один обработчик onOpen().
 * Остальные функции этого файла используются пунктами меню.
 */

// ============================================================
// МЕНЮ
// ============================================================
function onOpen() {
  const ui = SpreadsheetApp.getUi();
  ui.createMenu('ДБВv6 Документы')
    .addItem('Сбросить фильтры (Результат)', 'resetFilterFast')
    .addItem('Обработать ответы', 'OfForm')
    .addSeparator()
    .addItem('Обновить тренировочные группы', 'updateTrainingGroups')
    .addSeparator()
    .addItem('Загрузить данные в список групп', 'LoadMenu')
    .addSeparator()
    .addItem('Удалить все примечания (Результат)', 'clearNotesWithPassword')
    .addSeparator()
    .addItem('Сохранить конфигурации', 'publishConfigurationSnapshot')
    .addSeparator()
    .addItem('Показать диагностику связи', 'showLastJournalProtocolDiagnostics')
    .addToUi();
}


// ============================================================
// МЕНЮ: ЗАГРУЗКА ДАННЫХ
// ============================================================
function LoadMenu() {

  const startTime = new Date();
  Logger.log("=== Старт загрузки ===");

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const listSheet = ss.getSheetByName("Список групп");
  const resultSheet = ss.getSheetByName("Результат");

  Logger.log("Чтение листа 'Результат'...");

  const resultData = resultSheet.getDataRange().getValues();

  const headers = resultData[0];
  const rows = resultData.slice(1);

  Logger.log("Строк в 'Результат': " + rows.length);

  // Map заголовков
  const headerMap = new Map();
  headers.forEach((h, i) => {
    if (h) headerMap.set(h.toString().trim(), i);
  });

  // Map ФИО + проверка дублей
  const fioMap = new Map();
  const duplicates = [];

  rows.forEach(row => {

    const fio = row[0]?.toString().trim();
    if (!fio) return;

    if (fioMap.has(fio)) {
      duplicates.push(fio);
    }

    fioMap.set(fio, row);
  });

  if (duplicates.length) {
    Logger.log("Дубли ФИО: " + [...new Set(duplicates)].join(", "));
  }

  Logger.log("Чтение диапазонов 'Список групп' одним блоком...");

  // Берём сразу большой диапазон
  const fullRange = listSheet.getRange("A4:J200");
  const data = fullRange.getValues();

  const missingHeaders = new Set();
  const missingFio = new Set();

  // Описываем соответствие колонок
  const columnPairs = [
    [0,1], // A -> B
    [2,3], // C -> D
    [4,5], // E -> F
    [6,7], // G -> H
    [8,9], // I -> J
  ];

  // Функция обработки блока строк
  function processBlock(headerRowIndex, startRow, endRow){

    columnPairs.forEach(pair => {

      const fioCol = pair[0];
      const outCol = pair[1];

      const headerName = data[headerRowIndex][outCol]?.toString().trim();
      const columnIndex = headerMap.get(headerName);

      if (columnIndex === undefined) {
        missingHeaders.add(headerName || "(пустой заголовок)");

        for (let r = startRow; r <= endRow; r++){
          data[r][outCol] = "";
        }

        return;
      }

      for (let r = startRow; r <= endRow; r++){

        const fio = data[r][fioCol]?.toString().trim();

        if (!fio){
          data[r][outCol] = "";
          continue;
        }

        const found = fioMap.get(fio);

        if (!found){
          missingFio.add(fio);
          data[r][outCol] = "";
          continue;
        }

        data[r][outCol] = found[columnIndex] ?? "";
      }

    });
  }

  Logger.log("Вычисление значений в памяти...");

  // Верхний блок
  processBlock(0, 2, 96);
  // Нижний блок
  processBlock(98, 100, 196);

  Logger.log("Единая запись всех данных в таблицу...");

  fullRange.setValues(data);

  if (missingHeaders.size){
    Logger.log("Не найденные заголовки: " + [...missingHeaders].join(", "));
  }

  if (missingFio.size){
    Logger.log("Не найденные ФИО (" + missingFio.size + "):");
    Logger.log([...missingFio].slice(0,50).join(", "));
  }

  const duration = ((new Date()) - startTime) / 1000;

  Logger.log("=== Завершено за " + duration + " сек ===");

}


// ============================================================
// БЫСТРЫЙ СБРОС ФИЛЬТРОВ НА ЛИСТЕ "РЕЗУЛЬТАТ"
// ============================================================
function resetFilterFast() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Результат');
  if (!sheet) return;

  const filter = sheet.getFilter();
  if (!filter) return;

  const numCols = filter.getRange().getNumColumns();
  for (let i = 1; i <= numCols; i++) {
    if (filter.getColumnFilterCriteria(i)) {
      filter.removeColumnFilterCriteria(i);
    }
  }

  Logger.log('Фильтр на листе "Результат" сброшен');
}

// ============================================================
// ЗАЩИЩЁННОЕ УДАЛЕНИЕ ПРИМЕЧАНИЙ (ПАРОЛЬ)
// ============================================================
function clearNotesWithPassword() {
  const ui = SpreadsheetApp.getUi();
  const response = ui.prompt(
    'Подтверждение действия',
    'Введите пароль для удаления ВСЕХ примечаний на листе "Результат":',
    ui.ButtonSet.OK_CANCEL
  );

  if (response.getSelectedButton() !== ui.Button.OK) return;

  const password = response.getResponseText();
  if (password !== 'CLEAR') {
    ui.alert('Ошибка', 'Неверный пароль. Операция отменена.', ui.ButtonSet.OK);
    return;
  }

  clearAllNotesOnRezultat();
  ui.alert('Готово', 'Все примечания на листе "Результат" удалены.', ui.ButtonSet.OK);
}

// ============================================================
// ФАКТИЧЕСКАЯ ОЧИСТКА ПРИМЕЧАНИЙ
// ============================================================
function clearAllNotesOnRezultat() {
  const ss = SpreadsheetApp.getActive();
  const sheet = ss.getSheetByName('Результат');
  if (!sheet) return;

  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  if (lastRow < 1 || lastCol < 1) return;

  sheet.getRange(1, 1, lastRow, lastCol).clearNote();
  Logger.log('Все примечания на листе "Результат" удалены');
}


/**
 * Показывает последние проверки связи со статической оболочкой.
 * Данные читаются из Script Properties, а не из журнала выполнения.
 */
function showLastJournalProtocolDiagnostics() {
  const ui = SpreadsheetApp.getUi();
  const records = getLastJournalProtocolDiagnostics_();

  if (!records.length) {
    ui.alert(
      'Диагностика связи',
      'Сохранённых проверок пока нет. Откройте веб-приложение и повторите просмотр.',
      ui.ButtonSet.OK
    );
    return;
  }

  const message = records.map(record => {
    const device = [record.browser, record.platform, record.mobile ? 'мобильное' : 'настольное']
      .filter(Boolean).join(' / ');
    const state = [
      'страница: ' + (record.visibilityState || 'неизвестно'),
      'фокус: ' + (record.focused ? 'да' : 'нет'),
      'сеть: ' + (record.online ? 'да' : 'нет')
    ].join('; ');

    return [
      '#' + record.sequence + ' — ' + (record.receivedAt || 'время не указано'),
      'ID клиента: ' + (record.instanceId || 'нет'),
      'Устройство: ' + (device || 'неизвестно'),
      'Открытие страницы: ' + (record.pageStartedAt || 'не указано'),
      'Состояние: ' + state
    ].join('\n');
  }).join('\n\n');

  ui.alert('Последние проверки связи (сначала новые)', message, ui.ButtonSet.OK);
}
