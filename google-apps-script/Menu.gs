/**
 * МЕНЮ РАБОЧЕЙ ТАБЛИЦЫ ДБВv6
 *
 * В проекте должен оставаться только один обработчик onOpen().
 * Если прежнее меню находилось в другом файле, удали оттуда старую функцию
 * onOpen(), сохранив остальные функции, на которые ссылаются пункты меню.
 */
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
    .addItem('Сохранить настройки', 'publishConfigurationSnapshot')
    .addToUi();
}
