/*************************************************
 * ОБЩИЕ НАСТРОЙКИ САЙТА
 *
 * Меняйте значения в конфигурации, не меняя названия свойств.
 *************************************************/

// Ссылка на иконку сайта:
const WEBAPP_FAVICON_URL = 'https://raw.githubusercontent.com/Vld02/DBVv6/main/github/assets/512.ico';

// Основные настройки сайта:
const CONFIG = Object.freeze({
  // Ссылка на основную таблицу Google Sheets:
  SPREADSHEET_URL: 'https://docs.google.com/spreadsheets/d/1PITVXQ48g0hwtx4YSWB7OOy37zvujj9hhts-7eGR1aQ/edit?gid=956439972#gid=956439972',
  // Название листа с персональными данными:
  RESULT_SHEET_NAME: 'Результат',
  // Название листа журнала входов на сайт:
  LOG_SHEET_NAME: 'Входы',
  // Цвет показываемого столбца:
  YELLOW: '#ffff00',
  // Часовой пояс приложения:
  TIMEZONE: 'GMT+3',
  // Формат даты:
  DATE_FORMAT: 'dd.MM.yyyy',
  // Общая авторизация:
  AUTH: Object.freeze({
    // Столбец с ФИО для входа:
    loginHeader: 'Фамилия Имя Отчество (С)',
    // Столбец с датой рождения для входа:
    passwordHeader: 'Дата рождения (С)',
    // Столбец со СНИЛС:
    snilsHeader: 'СНИЛС: номер (С)',

    // ФИО пользователей, которым разрешена загрузка полного справочника
    // спортсменов в локальную память браузера. Сравнение не учитывает регистр
    // и различие между «ё» и «е».
    athleteDirectoryAccessFios: Object.freeze([
      'Ванин Владислав Сергеевич',
      'Тезиков Андрей Николаевич',
      'Тезикова Елена Николаевна'
    ])
  })
});

// Настройки приложения:
const APP_CONFIG = Object.freeze({
  // Название сайта:
  APP_TITLE: 'ДБВv6',
  // Цвет темы сайта:
  THEME_COLOR: '#179bcf',
  // Ссылки на иконки сайта:
  ICON_URLS: Object.freeze({
    // Иконка 32×32:
    icon32: 'https://raw.githubusercontent.com/Vld02/DBVv6/main/github/assets/32.png',
    // Иконка 72×72:
    icon72: 'https://raw.githubusercontent.com/Vld02/DBVv6/main/github/assets/72.png',
    // Иконка 192×192:
    icon192: 'https://raw.githubusercontent.com/Vld02/DBVv6/main/github/assets/192.png',
    // Иконка 512×512:
    icon512: 'https://raw.githubusercontent.com/Vld02/DBVv6/main/github/assets/512.png'
  }),
  // Названия разделов сайта:
  SECTION_NAMES: Object.freeze({
    // Раздел документов:
    docs: 'ДБВv6 Документы',
    // Раздел посещаемости:
    attendance: 'ДБВv6 Посещаемость',
    // Раздел снаряжения:
    gear: 'ДБВv6 Снаряжение'
  })
});

// Адаптивность основного блока сайта:
const RESPONSIVE_CONFIG = Object.freeze({
  // Максимальная ширина сайта, px. При большей ширине экран сайт дальше не расширяется.
  pageMaxWidth: 1088,
  // Граница компактного режима в реальных CSS-пикселях viewport.
  // При большей ширине масштаб интерфейса всегда равен 100%. НЕ РАБОТАЕТ
  compactModeWidth: 1080,
  // Ширина viewport, при которой достигается минимальный масштаб интерфейса, px. НЕ РАБОТАЕТ
  compactMinViewportWidth: 1020,
  // Минимальный допустимый масштаб интерфейса (1 = 100%).
  minimumInterfaceScale: 1.00
});

// Журнал:
const LOG_CONFIG = Object.freeze({
  // Скрытый служебный столбец для постоянной защиты от повторной записи.
  EVENT_ID_COLUMN: 'ID события',
  // Столбцы журнала:
  COLUMNS: Object.freeze([
    'Дата/время', 'Логин', 'Дата рождения', 'СНИЛС', 'IP', 'Устройство', 'Браузер',
    'Действие пользователя', 'Результат действия', 'Локальные данные', 'Администратор', 'ID события'
  ]),
  // Эти столбцы хранят одно значение на строку и не участвуют в выравнивании событий.
  // Администратор может быть установлен после проверки входа, только если ячейка пуста.
  SINGLE_VALUE_COLUMNS: Object.freeze([
    'Логин', 'Дата рождения', 'СНИЛС', 'IP', 'Устройство', 'Браузер', 'Администратор'
  ]),
  // Ожидание записи журнала, миллисекунд:
  lockWaitMs: 10000
});
const LOG_COLUMNS = LOG_CONFIG.COLUMNS;

// Общие настройки интерфейса браузера:
const GENERAL_CLIENT_CONFIG = Object.freeze({
  // Уникальные ключи для сохранения данных сайта в браузере:
  storageKeys: Object.freeze({
    savedLogin: 'dbv6_savedLogin',
    savedDate: 'dbv6_savedDate',
    savedSnils: 'dbv6_savedSnils',
    documentAthletes: 'dbv6_documentAthletesV1',
    isLoggedIn: 'dbv6_isLoggedIn',
    activeTab: 'dbv6_activeTab'
  }),
  // Сроки хранения локальных данных (не в миллисекундах).
  storageRetention: Object.freeze({
    // Сколько календарных месяцев хранить справочник спортсменов,
    // полученный после входа администратора.
    documentAthleteDirectoryMonths: 1
  }),
  // Общие интервалы интерфейса, миллисекунд:
  timings: Object.freeze({
    // Через сколько скрывать обычное уведомление:
    toastAutoHideMs: 3500,
    // Скорость анимации загрузки при входе:
    authLoadingAnimationMs: 450,
    // Пауза перед закрытием списка подсказок, миллисекунд:
    suggestionBlurDelayMs: 120,
    // Задержка перед возвратом увеличенного изображения справки после ухода курсора, миллисекунд:
    fieldHelpImageResetDelayMs: 1000,
    // Время жизни временной ссылки на открываемое вложение, миллисекунд:
    attachmentObjectUrlLifetimeMs: 60 * 1000,
    // Задержка перед сохранением черновика редактирования документов, миллисекунд:
    documentDraftSaveDebounceMs: 400
  }),
  // Общие ссылки сайта:
  urls: Object.freeze({
    // Сервис определения IP-адреса пользователя:
    ipLookup: 'https://api.ipify.org?format=json'
  }),
  // Группы полей карточки документов по маркерам в конце заголовков столбцов:
  documentSections: Object.freeze({
    groups: Object.freeze({
      '(С)': Object.freeze({ id: 'athlete', title: 'Спортсмен' }),
      '(П)': Object.freeze({ id: 'father', title: 'Отец' }),
      '(М)': Object.freeze({ id: 'mother', title: 'Мать' }),
      '(Д)': Object.freeze({ id: 'otherGuardian', title: 'Другой законный представитель' })
    })
  })
});
