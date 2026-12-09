/**
 * Создание конфигурационных листов «Поля», «Правила» и «Настройки».
 *
 * Запускать вручную один раз из редактора Apps Script:
 * createFieldsSheet — лист «Поля».
 * createRulesSheet — лист «Правила».
 * createSettingsSheet — лист «Настройки».
 *
 * Начальные значения полей и общих настроек находятся в этом файле и используются
 * только для первоначального создания конфигурационных листов. После публикации
 * рабочим источником настроек становится таблица.
 *
 * ВАЖНО:
 * - лист создаётся только если листа «Поля» ещё нет;
 * - если лист уже существует, функция останавливается и ничего не меняет;
 * - для пересоздания листа сначала удали старый лист вручную;
 * - до первой публикации конфигурации настройки полей недоступны приложению;
 * - после команды «Сохранить конфигурации» единый снимок из Properties/Cache
 *   становится рабочей конфигурацией полей, правил и общих настроек;
 * - функция не подключается к запуску сайта и не добавляет пунктов меню.
 */

const FIELDS_CONFIG_SHEET_NAME = 'Поля';

/** Создаёт лист «Правила» из начального каталога DocumentRules.gs. */
function createRulesSheet() {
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


const SETTINGS_CONFIG_SHEET_NAME = 'Настройки';
const SETTINGS_CONFIG_COLUMNS = Object.freeze([
  'Код настройки',
  'Значение',
  'Описание'
]);

/** Начальные значения общих настроек, используемые только для создания листа. */
const DOCUMENT_SETTINGS_DEFAULTS = Object.freeze({
  ATTACHMENTS_FOLDER_URL: Object.freeze({
    value: 'https://drive.google.com/drive/folders/1AyjWNspWbBVswPdrSy0M-JEbvZBzsjq1',
    description: 'Папка Google Drive, в которую загружаются файлы спортсменов.'
  }),
  YANDEX_DISK_ROOT: Object.freeze({
    value: 'app:/Пользователи',
    description: 'Корневая папка резервного хранения файлов в Яндекс Диске.'
  }),
  USER_FOLDER_TEMPLATE: Object.freeze({
    value: '{Фамилия Имя Отчество (С)} - {Дата рождения (С)} - {Год набора (С)}',
    description: 'Шаблон имени папки спортсмена. Маркеры в фигурных скобках заменяются значениями одноимённых столбцов листа «Результат».'
  })
});

/** Создаёт лист «Настройки» из начальных значений. Существующий лист не изменяется. */
function createSettingsSheet() {
  const spreadsheet = getSpreadsheet();
  if (spreadsheet.getSheetByName(SETTINGS_CONFIG_SHEET_NAME)) {
    throw new Error('Лист «' + SETTINGS_CONFIG_SHEET_NAME + '» уже существует. Скрипт не будет его перезаписывать.');
  }

  const settingNames = Object.keys(DOCUMENT_SETTINGS_DEFAULTS);
  if (!settingNames.length) throw new Error('В DOCUMENT_SETTINGS_DEFAULTS нет настроек.');
  const rows = settingNames.map(function(name) {
    return buildSettingsConfigRow_(name, DOCUMENT_SETTINGS_DEFAULTS[name]);
  });

  const sheet = spreadsheet.insertSheet(SETTINGS_CONFIG_SHEET_NAME);
  const output = [SETTINGS_CONFIG_COLUMNS.slice()].concat(rows);
  try {
    sheet.getRange(1, 1, output.length, SETTINGS_CONFIG_COLUMNS.length).setValues(output);
    formatSettingsConfigSheet_(sheet, rows.length, settingNames);
    SpreadsheetApp.flush();
  } catch (error) {
    spreadsheet.deleteSheet(sheet);
    throw error;
  }

  spreadsheet.toast('Создан лист «Настройки». Перенесено настроек: ' + rows.length + '.', 'ДБВv6', 8);
  Logger.log('Создан лист «Настройки». Перенесено настроек: ' + rows.length);
}

function buildSettingsConfigRow_(settingName, settingConfig) {
  if (!Object.prototype.hasOwnProperty.call(DOCUMENT_SETTINGS_DEFAULTS, settingName)) {
    throw new Error('Неизвестный код настройки «' + settingName + '».');
  }
  if (!settingConfig || typeof settingConfig !== 'object' ||
      typeof settingConfig.value !== 'string' || !settingConfig.value.trim() ||
      typeof settingConfig.description !== 'string' || !settingConfig.description.trim()) {
    throw new Error('У настройки «' + settingName + '» должны быть текстовые значение и описание.');
  }
  return [settingName, settingConfig.value, settingConfig.description];
}

function formatSettingsConfigSheet_(sheet, settingCount, settingNames) {
  const columnCount = SETTINGS_CONFIG_COLUMNS.length;
  const lastRow = settingCount + 1;
  sheet.setFrozenRows(1);
  sheet.setTabColor('#6aa84f');
  sheet.getRange(1, 1, 1, columnCount)
    .setFontWeight('bold')
    .setFontColor('#ffffff')
    .setBackground('#38761d')
    .setWrap(true)
    .setVerticalAlignment('middle');
  sheet.setRowHeight(1, 42);
  sheet.getRange(2, 1, settingCount, columnCount).setVerticalAlignment('top').setWrap(true);
  sheet.getRange(2, 1, settingCount, 2).setNumberFormat('@');

  const settingValidation = SpreadsheetApp.newDataValidation()
    .requireValueInList(settingNames, true)
    .setAllowInvalid(false)
    .setHelpText('Выберите зарегистрированный код настройки.')
    .build();
  sheet.getRange(2, 1, settingCount, 1).setDataValidation(settingValidation);
  sheet.getRange(1, 1, lastRow, columnCount).createFilter();
  [240, 620, 480].forEach(function(width, index) {
    sheet.setColumnWidth(index + 1, width);
  });

  sheet.getRange(1, 1).setNote('Постоянный код настройки. Не переименовывайте его.');
  sheet.getRange(1, 2).setNote('Значение настройки. Программа проверяет его формат при публикации.');
  sheet.getRange(1, 3).setNote('Справочное описание. Изменение описания не влияет на работу приложения.');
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

/* ============================================================
   НАЧАЛЬНЫЕ ДАННЫЕ ДЛЯ СОЗДАНИЯ ЛИСТА «ПОЛЯ»

   Эти исходные значения используются только для первоначального создания листа «Поля».
   После создания листа и публикации конфигурации рабочие настройки берутся
   из таблицы через ConfigurationSnapshot.gs.
   Каталог правил и программная обработка находятся в DocumentRules.gs.
   ============================================================ */
const INITIAL_FIELDS_CONFIG = Object.freeze({
  fields: Object.freeze({
    // ============================================================
    // СПОРТСМЕН (С)
    // ============================================================
    // Личные данные и контакты
    'Фамилия Имя Отчество (С)': { editable: true, rule: 'FULL_NAME_RU', required: true, isIdentityField: true, description: 'Фамилия, имя и отчество занимающегося.' },
    'Дата рождения (С)': { editable: true, rule: 'DATE_RU', required: true, isIdentityField: true, description: 'Дата рождения занимающегося.' },
    'СНИЛС: номер (С)': { editable: true, rule: 'SNILS', required: false, isIdentityField: true, description: 'Номер СНИЛС. Необходим для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: 000-000-000-00" },
    'Адрес регистрации / Прописка (С)': { editable: true, rule: 'TEXT', required: false, isIdentityField: false, description: 'Адрес регистрации (прописка). Необходим для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: г. Москва, ул. Халтуринская, д. 6, кв. 000" },
    'Телефон +7 (С)': { editable: true, rule: 'PHONE_RU', required: false, isIdentityField: false, description: 'Личный номер телефона занимающегося. Телефон родителей здесь не указывать.' },
    'Электронная почта (С)': { editable: true, rule: 'EMAIL', required: false, isIdentityField: false, description: 'Личная электронная почта занимающегося. Электронную почту родителей здесь не указывать.' },

    // Обучение и спортивная подготовка
    'Год набора (С)': { editable: false, rule: 'YEAR', required: false, isIdentityField: false, description: 'Год набора зачисления секцию.' },
    'Школа (С)': { editable: true, rule: 'SUGGEST_TEXT', required: false, isIdentityField: false, onSave: 'UPDATE_SCHOOL_DATE', description: 'Если школы нет в списке, то укажите полное название школы.', suggestions: { sourceSheet: 'Списки данных', sourceHeader: 'Школы', startRow: 2 } },
    'Класс / курс (С)': { editable: true, rule: 'CLASS_COURSE', required: false, isIdentityField: false, description: 'Курс пишется римскими цифрами' },
    'Литера класса (буква) (С)': { editable: true, rule: 'RU_UPPER_LETTER', required: false, isIdentityField: false},
    'Директор школы: Фамилия Имя Отчество (С)': { editable: true, rule: 'FULL_NAME_RU', required: false, isIdentityField: false},
    'Тренировочная группа (С)': { editable: false, rule: 'SUGGEST_TEXT', required: false, isIdentityField: false, description: 'Произвольный текст с подсказками.', instruction: "Пример заполнения: Значение из списка", suggestions: { sourceSheet: 'Списки данных', sourceHeader: 'Группы тренировки', startRow: 5 } },
    'МГФСО группа (С)': { editable: false, rule: 'SUGGEST_TEXT', required: false, isIdentityField: false, description: 'группа в МГФСО', instruction: "Пример заполнения: Значение из списка", suggestions: { sourceSheet: 'Списки данных', sourceHeader: 'Группы МГФСО', startRow: 2 } },
    'Тренер МГФСО (С)': { editable: false, rule: 'SUGGEST_TEXT', required: false, isIdentityField: false, description: 'Тренер в МГФСО', instruction: "Пример заполнения: Значение из списка", suggestions: { sourceSheet: 'Списки данных', sourceHeader: 'Тренер МГФСО', startRow: 2 } },

    // Свидетельство о рождении
    'Свидетельство: Серия, номер (С)': { editable: true, rule: 'CERTIFICATE_RU', required: false, isIdentityField: false, description: 'Необходимо для зачисления в спортивную школу МГФСО и для покупки билетов в поезд.', instruction: "Пример заполнения: IV-АБ № 123456" },
    'Свидетельство: Кем выдан (С)': { editable: true, rule: 'SUGGEST_TEXT', required: false, isIdentityField: false, description: 'Орган, выдавший свидетельство о рождении. Необходимо для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: Укажите орган, выдавший свидетельство.", suggestions: { sourceSheet: 'Результат', sourceHeader: 'Свидетельство: Кем выдан (С)', startRow: 2 } },
    'Свидетельство: Когда выдан (С)': { editable: true, rule: 'DATE_RU', required: false, isIdentityField: false, description: 'Дата выдачи свидетельства о рождении. Необходима для зачисления в спортивную школу МГФСО.' },
    'Свидетельство: скан (С)': { editable: true, rule: 'FILE', required: false, isIdentityField: false, description: 'Загрузите скан свидетельства о рождении.', file: Object.freeze({ template: 'Свидетельство - {Фамилия Имя Отчество (С)}' }) },

    // Паспорт спортсмена
    'Паспорт: Серия, номер (С)': { editable: true, rule: 'PASSPORT_RU', required: false, isIdentityField: false, description: 'Необходимо для зачисления в спортивную школу МГФСО и для покупки билетов в поезд.', instruction: "Пример заполнения: 12 34 567890" },
    'Паспорт: Кем выдан (С)': { editable: true, rule: 'SUGGEST_TEXT', required: false, isIdentityField: false, description: 'Произвольный текст с подсказками.', instruction: "Пример заполнения: Значение из списка", suggestions: { sourceSheet: 'Результат', sourceHeader: 'Паспорт: Кем выдан (С)', startRow: 2 } },
    'Паспорт: Когда выдан (С)': { editable: true, rule: 'DATE_RU', required: false, isIdentityField: false, description: 'Дата выдачи паспорта. Необходима для зачисления в спортивную школу МГФСО.' },
    'Паспорт: Код подразделения (С)': { editable: true, rule: 'PASSPORT_DIVISION_CODE', required: false, isIdentityField: false, description: 'Код подразделения паспорта. Необходим для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: 123-456" },
    'Паспорт: скан (С)': { editable: true, rule: 'FILE', required: false, isIdentityField: false, description: 'Загрузите скан паспорта занимающегося.', file: Object.freeze({ template: 'Паспорт (С) - {Фамилия Имя Отчество (С)}' }) },

    // СНИЛС и медицинский полис
    'СНИЛС: Скан (С)': { editable: true, rule: 'FILE', required: false, isIdentityField: false, description: 'Загрузите скан СНИЛС.', file: Object.freeze({ template: 'СНИЛС - {Фамилия Имя Отчество (С)}' }) },
    'Полис: Номер (С)': { editable: true, rule: 'MED_POLICY_NUMBER', required: false, isIdentityField: false, description: 'Номер медицинского полиса. Необходим для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: 1234 5678 9012 3456" },
    'Полис: Страховая компания (С)': { editable: true, rule: 'SUGGEST_TEXT', required: false, isIdentityField: false, description: 'Укажите страховую компанию по медицинскому полису. Необходимо для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: Название страховой компании", suggestions: { sourceSheet: 'Результат', sourceHeader: 'Полис: Страховая компания (С)', startRow: 2 } },
    'Полис: Скан (С)': { editable: true, rule: 'FILE', required: false, isIdentityField: false, description: 'Загрузите скан медицинского полиса.', file: Object.freeze({ template: 'Полис - {Фамилия Имя Отчество (С)}' }) },

    // Зачисление, ИАС «Спорт» и спортивный разряд
    'Дата зачисления в МГФСО (С)': { editable: true, rule: 'DATE_RU', required: false, isIdentityField: false, description: 'Дата зачисления в МГФСО.' },
    'ИАС «Спорт» ID (С)': {
      editable: true,
      rule: 'MGFSO_ID',
      required: false,
      isIdentityField: false,
      displayTitle: 'ИАС «Спорт» ID',
      description: 'ID спортсмена в электронной зачетной книжки спортсмена',
      instruction: "Пример заполнения: 1234567",
      link: Object.freeze({
        url: 'https://sportregister.ru/authorizedperson/profile',
        label: 'Профиль ИАС «Спорт»'
      })
    },
    'Регистрация ИАС «Спорт» ID (С)': {
      editable: false,
      rule: 'TEXT',
      required: false,
      isIdentityField: false,
      link: Object.freeze({
        url: 'https://sportregister.ru/',
        label: 'sportregister.ru'
      })
    },
    'Разряд (С)': { editable: true, rule: 'SUGGEST_TEXT', required: false, isIdentityField: false, description: 'Произвольный текст с подсказками.', instruction: "Пример заполнения: Значение из списка", suggestions: { sourceSheet: 'Списки данных', sourceHeader: 'Список разрядов', startRow: 2 } },
    'Дата получения разряда (С)': { editable: true, rule: 'DATE_RU', required: false, isIdentityField: false, description: 'Дата получения спортивного разряда.' },

    // Страхование
    'Страховка: Действительна до (С)': { editable: true, rule: 'DATE_RU', required: false, isIdentityField: false, description: 'Дата, до которой действует страховка.' },
    'Страховка: Номер и компаия (С)': { editable: true, rule: 'TEXT', required: false, isIdentityField: false, description: 'Номер и название страховой компании.' },
    'Страховка: Скан (С)': { editable: true, rule: 'FILE', required: false, isIdentityField: false, description: 'Загрузите скан страховки.', file: Object.freeze({ template: 'Страховка - до{Страховка: Действительна до (С)}' }) },

    // Медицинский допуск и РУСАДА
    'Мед допуск до (С)': { editable: true, rule: 'DATE_RU', required: false, isIdentityField: false, description: 'Дата, до которой действует медицинский допуск.' },
    'Мед допуск: Скан (С)': { editable: true, rule: 'FILE', required: false, isIdentityField: false, description: 'Загрузите скан медицинского допуска.', file: Object.freeze({ template: 'Мед допуск - до {Мед допуск до (С)} - {Фамилия Имя Отчество (С)}' }) },
    'РУСАДА (С)': { editable: true, rule: 'YEAR', required: false, isIdentityField: false, description: 'Год прохождения РУСАДА.' },
    'РУСАДА: Скан (С)': { editable: true, rule: 'FILE', required: false, isIdentityField: false, description: 'Загрузите скан документа РУСАДА.', file: Object.freeze({ template: 'РУСАДА - {Фамилия Имя Отчество (С)}' }) },

    // Прочие документы и фото
    'ЛКО (С)': { editable: true, rule: 'FILE', required: false, isIdentityField: false, description: 'Загрузите скан личной карточки обучающегося.', file: Object.freeze({ template: 'ЛКО - {Фамилия Имя Отчество (С)}' }), link: Object.freeze({ url: 'https://disk.yandex.ru/i/OyMC_fyXzb8d6Q', label: 'Шаблон' }) },
    'ЗнЗвСШ (С)': { editable: true, rule: 'FILE', required: false, isIdentityField: false, description: 'Загрузите заявление на зачисление в спортивную школу.', file: Object.freeze({ template: 'ЗнЗвСШ - {Фамилия Имя Отчество (С)}' }), link: Object.freeze({ url: 'https://disk.yandex.ru/i/0H75ijwxwDvXbQ', label: 'Шаблон' }) },
    'СнОПД (С)': { editable: true, rule: 'FILE', required: false, isIdentityField: false, description: 'Загрузите скан Согласия на обработку персональных данных', file: Object.freeze({ template: 'СнОПД - {Фамилия Имя Отчество (С)}' }), link: Object.freeze({ url: 'https://disk.yandex.ru/i/vJwmv6RohxZt3Q', label: 'Шаблон' }) },
    'СнФиВ (С)': { editable: true, rule: 'FILE', required: false, isIdentityField: false, description: 'Загрузите скан Согласия на фото и видеосъемку', file: Object.freeze({ template: 'СнФиВ - {Фамилия Имя Отчество (С)}' }), link: Object.freeze({ url: 'https://disk.yandex.ru/i/8Z3eDlC8YjFCIg', label: 'Шаблон' }) },
    'Фото (С)': {
      editable: true,
      rule: 'FILE',
      required: false,
      isIdentityField: false,
      description: 'Фотография спортсмена для документов.',
      image: 'https://raw.githubusercontent.com/Vld02/DBVv6/main/github/assets/%D0%A4%D0%BE%D1%82%D0%BE%20(%D0%A1).png',
      instruction: 'Фотография должна соответствовать образцу:\n\n— формат — 35 × 45 мм;\n— расстояние от верхнего края фотографии до макушки — 5 ± 1 мм;\n— высота головы — не более 36 мм.\n\nСнимок должен быть анфас: голова прямо, лицо по центру, взгляд направлен в объектив. Фон — светлый и однотонный.',
      file: Object.freeze({ template: 'Фото - {Фамилия Имя Отчество (С)}' })
    },

    // ============================================================
    // ОТЕЦ (П)
    // ============================================================
    // Личные данные и контакты
    'Фамилия Имя Отчество (П)': { editable: true, rule: 'FULL_NAME_RU', required: false, isIdentityField: false, description: 'Фамилия, имя и отчество отца.' },
    'Дата рождения (П)': { editable: true, rule: 'DATE_RU', required: false, isIdentityField: false, description: 'Дата рождения отца. Необходима для зачисления в спортивную школу МГФСО.' },
    'Телефон +7 (П)': { editable: true, rule: 'PHONE_RU', required: false, isIdentityField: false, description: 'Номер телефона отца для обратной связи. Необходим для зачисления в спортивную школу МГФСО.' },
    'Электронная почта (П)': { editable: true, rule: 'EMAIL', required: false, isIdentityField: false, description: 'Электронная почта отца. Необходима для зачисления в спортивную школу МГФСО.' },

    // Паспорт
    'Паспорт: Серия, номер (П)': { editable: true, rule: 'PASSPORT_RU', required: false, isIdentityField: false, description: 'Серия и номер паспорта отца. Необходимы для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: 12 34 567890" },
    'Паспорт: Кем выдан (П)': { editable: true, rule: 'SUGGEST_TEXT', required: false, isIdentityField: false, description: 'Кем выдан паспорт отца. Необходимо для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: Укажите орган, выдавший паспорт.", suggestions: { sourceSheet: 'Результат', sourceHeader: 'Паспорт: Кем выдан (П)', startRow: 2 } },
    'Паспорт: Когда выдан (П)': { editable: true, rule: 'DATE_RU', required: false, isIdentityField: false, description: 'Дата выдачи паспорта отца. Необходима для зачисления в спортивную школу МГФСО.' },
    'Паспорт: Прописка (П)': { editable: true, rule: 'TEXT', required: false, isIdentityField: false, description: 'Адрес регистрации (прописка) отца. Необходим для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: г. Москва, ул. Халтуринская, д. 6, кв. 1" },
    'Паспорт: Код подразделения (П)': { editable: true, rule: 'PASSPORT_DIVISION_CODE', required: false, isIdentityField: false, description: 'Код подразделения паспорта отца. Необходим для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: 123-456" },
    'Паспорт: Скан (П)': { editable: true, rule: 'FILE', required: false, isIdentityField: false, description: 'Загрузите скан паспорта отца.', file: Object.freeze({ template: 'Паспорт (П) - {Фамилия Имя Отчество (П)}' }) },

    // Автомобиль
    'Марка автомобиля (П)': { editable: true, rule: 'TEXT', required: false, isIdentityField: false, description: 'Необязательно. Нужна для оформления пропуска на спортивные объекты.' },
    'гос. номер автомобиля (П)': { editable: true, rule: 'TEXT', required: false, isIdentityField: false, description: 'Необязательно. Нужен для оформления пропуска на спортивные объекты.' },

    // ============================================================
    // МАТЬ (М)
    // ============================================================
    // Личные данные и контакты
    'Фамилия Имя Отчество (М)': { editable: true, rule: 'FULL_NAME_RU', required: false, isIdentityField: false, description: 'Фамилия, имя и отчество матери.' },
    'Дата рождения (М)': { editable: true, rule: 'DATE_RU', required: false, isIdentityField: false, description: 'Дата рождения матери. Необходима для зачисления в спортивную школу МГФСО.' },
    'Телефон +7 (М)': { editable: true, rule: 'PHONE_RU', required: false, isIdentityField: false, description: 'Номер телефона матери для обратной связи. Необходим для зачисления в спортивную школу МГФСО.' },
    'Электронная почта (М)': { editable: true, rule: 'EMAIL', required: false, isIdentityField: false, description: 'Электронная почта матери. Необходима для зачисления в спортивную школу МГФСО.' },

    // Паспорт
    'Паспорт: Серия, номер (М)': { editable: true, rule: 'PASSPORT_RU', required: false, isIdentityField: false, description: 'Серия и номер паспорта матери. Необходимы для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: 12 34 567890" },
    'Паспорт: Кем выдан (М)': { editable: true, rule: 'SUGGEST_TEXT', required: false, isIdentityField: false, description: 'Кем выдан паспорт матери. Необходимо для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: Укажите орган, выдавший паспорт.", suggestions: { sourceSheet: 'Результат', sourceHeader: 'Паспорт: Кем выдан (М)', startRow: 2 } },
    'Паспорт: Когда выдан (М)': { editable: true, rule: 'DATE_RU', required: false, isIdentityField: false, description: 'Дата выдачи паспорта матери. Необходима для зачисления в спортивную школу МГФСО.' },
    'Паспорт: Прописка (М)': { editable: true, rule: 'TEXT', required: false, isIdentityField: false, description: 'Адрес регистрации (прописка) матери. Необходим для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: г. Москва, ул. Халтуринская, д. 6, кв. 1" },
    'Паспорт: Код подразделения (М)': { editable: true, rule: 'PASSPORT_DIVISION_CODE', required: false, isIdentityField: false, description: 'Код подразделения паспорта матери. Необходим для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: 123-456" },
    'Паспорт: Скан (М)': { editable: true, rule: 'FILE', required: false, isIdentityField: false, description: 'Загрузите скан паспорта матери.', file: Object.freeze({ template: 'Паспорт (М) - {Фамилия Имя Отчество (М)}' }) },

    // Автомобиль
    'Марка автомобиля (М)': { editable: true, rule: 'TEXT', required: false, isIdentityField: false, description: 'Необязательно. Нужна для оформления пропуска на спортивные объекты.' },
    'гос. номер автомобиля (М)': { editable: true, rule: 'TEXT', required: false, isIdentityField: false, description: 'Необязательно. Нужен для оформления пропуска на спортивные объекты.' },

    // ============================================================
    // ДРУГОЙ ЗАКОННЫЙ ПРЕДСТАВИТЕЛЬ (Д)
    // ============================================================
    // Личные данные и контакты
    'Фамилия Имя Отчество (Д)': { editable: true, rule: 'FULL_NAME_RU', required: false, isIdentityField: false, description: 'Фамилия, имя и отчество другого законного представителя.' },
    'Дата рождения (Д)': { editable: true, rule: 'DATE_RU', required: false, isIdentityField: false, description: 'Дата рождения другого законного представителя. Необходима для зачисления в спортивную школу МГФСО.' },
    'Телефон +7 (Д)': { editable: true, rule: 'PHONE_RU', required: false, isIdentityField: false, description: 'Номер телефона другого законного представителя для обратной связи. Необходим для зачисления в спортивную школу МГФСО.' },
    'Электронная почта (Д)': { editable: true, rule: 'EMAIL', required: false, isIdentityField: false, description: 'Электронная почта другого законного представителя. Поле необязательное.' },

    // Паспорт
    'Паспорт: Серия, номер (Д)': { editable: true, rule: 'PASSPORT_RU', required: false, isIdentityField: false, description: 'Серия и номер паспорта другого законного представителя. Необходимы для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: 12 34 567890" },
    'Паспорт: Кем выдан (Д)': { editable: true, rule: 'SUGGEST_TEXT', required: false, isIdentityField: false, description: 'Кем выдан паспорт другого законного представителя. Необходимо для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: Укажите орган, выдавший паспорт.", suggestions: { sourceSheet: 'Результат', sourceHeader: 'Паспорт: Кем выдан (Д)', startRow: 2 } },
    'Паспорт: Когда выдан (Д)': { editable: true, rule: 'DATE_RU', required: false, isIdentityField: false, description: 'Дата выдачи паспорта другого законного представителя. Необходима для зачисления в спортивную школу МГФСО.' },
    'Паспорт: Прописка (Д)': { editable: true, rule: 'TEXT', required: false, isIdentityField: false, description: 'Адрес регистрации (прописка) другого законного представителя. Необходим для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: г. Москва, ул. Халтуринская, д. 6, кв. 1" },
    'Паспорт: Код подразделения (Д)': { editable: true, rule: 'PASSPORT_DIVISION_CODE', required: false, isIdentityField: false, description: 'Код подразделения паспорта другого законного представителя. Необходим для зачисления в спортивную школу МГФСО.', instruction: "Пример заполнения: 123-456" },
    'Паспорт: Скан (Д)': { editable: true, rule: 'FILE', required: false, isIdentityField: false, description: 'Загрузите скан паспорта другого законного представителя.', file: Object.freeze({ template: 'Паспорт (Д) - {Фамилия Имя Отчество (Д)}' }) },

    // Автомобиль
    'Марка автомобиля (Д)': { editable: true, rule: 'TEXT', required: false, isIdentityField: false, description: 'Необязательно. Нужна для оформления пропуска на спортивные объекты.' },
    'гос. номер автомобиля (Д)': { editable: true, rule: 'TEXT', required: false, isIdentityField: false, description: 'Необязательно. Нужен для оформления пропуска на спортивные объекты.' }
  })
});

/**
 * Создаёт лист «Поля» и заполняет его всеми текущими настройками полей.
 * Повторный запуск безопасно останавливается, если лист уже существует.
 */
function createFieldsSheet() {
  const spreadsheet = getSpreadsheet();
  const existingSheet = spreadsheet.getSheetByName(FIELDS_CONFIG_SHEET_NAME);

  if (existingSheet) {
    throw new Error(
      'Лист «' + FIELDS_CONFIG_SHEET_NAME + '» уже существует. ' +
      'Чтобы не потерять внесённые изменения, скрипт не будет его очищать или перезаписывать.'
    );
  }

  const fields = INITIAL_FIELDS_CONFIG && INITIAL_FIELDS_CONFIG.fields;
  const rules = DOCUMENT_RULES_DEFAULTS;

  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) {
    throw new Error('Не найдены начальные значения INITIAL_FIELDS_CONFIG.fields.');
  }
  if (!rules || typeof rules !== 'object' || Array.isArray(rules)) {
    throw new Error('Не найдена конфигурация DOCUMENT_RULES_DEFAULTS.');
  }

  const ruleNames = Object.keys(rules);
  const fieldNames = Object.keys(fields);
  if (fieldNames.length === 0) {
    throw new Error('В INITIAL_FIELDS_CONFIG.fields нет полей для переноса.');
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
 * Преобразует одну запись начальной конфигурации поля в строку нового листа.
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
