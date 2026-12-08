/**
 * КАТАЛОГ ПРАВИЛ ДОКУМЕНТОВ И СЕРВЕРНЫЕ ОБРАБОТЧИКИ
 *
 * Табличные настройки правил редактируются на листе «Правила».
 * Код правила связывает эти настройки с серверной проверкой и клиентской
 * обработкой ввода. Здесь остаётся программная логика, которую нельзя
 * безопасно или удобно хранить в таблице.
 */

const RULES_CONFIG_SHEET_NAME = 'Правила';

const RULES_CONFIG_COLUMNS = Object.freeze([
  'Код правила',
  'Описание',
  'Placeholder',
  'Regex',
  'Максимальная длина'
]);

/** Начальные значения для первого создания листа «Правила». */
const DOCUMENT_RULES_DEFAULTS = Object.freeze({
  TEXT: Object.freeze({ description: 'Любая последовательность символов, включая цифры и пробелы.', placeholder: '', regex: '^.*$' }),
  SUGGEST_TEXT: Object.freeze({ description: 'Текст можно ввести вручную или выбрать из списка подсказок.', placeholder: '', regex: '^.*$' }),
  FULL_NAME_RU: Object.freeze({ description: 'Три русских слова: фамилия, имя и отчество.', placeholder: 'Иванов Иван Иванович', regex: '^\\s*[А-ЯЁ][а-яё]+\\s+[А-ЯЁ][а-яё]+\\s+[А-ЯЁ][а-яё]+\\s*$' }),
  YEAR: Object.freeze({ description: 'Год набора — четыре цифры.', placeholder: '2024', regex: '^\\d{4}$' }),
  CLASS_COURSE: Object.freeze({ description: 'Класс от 0 до 11 или римское обозначение от I до VI.', placeholder: '7', regex: '^(?:[0-9]|1[01]|I|II|III|IV|V|VI)$', maxLength: 2 }),
  RU_UPPER_LETTER: Object.freeze({ description: 'Одна заглавная русская буква, включая Ё.', placeholder: 'А', regex: '^[А-ЯЁ]$' }),
  PHONE_RU: Object.freeze({ description: 'Телефон в формате +7 999 123-45-67.', placeholder: '+7 999 123-45-67', regex: '^\\+7\\s\\d{3}\\s\\d{3}-\\d{2}-\\d{2}$' }),
  EMAIL: Object.freeze({ description: 'Адрес электронной почты с доменной частью.', placeholder: 'name@example.ru', regex: '^[A-Za-z0-9.!#$%&\'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\\.[A-Za-z0-9-]+)+$' }),
  CERTIFICATE_RU: Object.freeze({ description: 'Серия и номер свидетельства: IV-АБ № 123456.', placeholder: 'IV-АБ № 123456', regex: '^([VIX]{1,4}-[А-ЯЁ]{1,3}\\s*№\\s*\\d{6})$' }),
  DATE_RU: Object.freeze({ description: 'Дата в формате ДД.ММ.ГГГГ; проверяется существование даты.', placeholder: 'ДД.ММ.ГГГГ', regex: '^\\d{2}\\.\\d{2}\\.\\d{4}$' }),
  SNILS: Object.freeze({ description: 'СНИЛС из 11 цифр; разделители между группами необязательны.', placeholder: '000-000-000-00', regex: '^\\d{3}[-\\s]?\\d{3}[-\\s]?\\d{3}[-\\s]?\\d{2}$' }),
  PASSPORT_RU: Object.freeze({ description: 'Серия и номер паспорта: две цифры, две цифры и шесть цифр.', placeholder: '12 34 567890', regex: '^\\d{2}\\s\\d{2}\\s\\d{6}$' }),
  PASSPORT_DIVISION_CODE: Object.freeze({ description: 'Код подразделения паспорта в формате 123-456.', placeholder: '123-456', regex: '^\\d{3}-\\d{3}$' }),
  MED_POLICY_NUMBER: Object.freeze({ description: 'Номер медицинского полиса: четыре группы по четыре цифры.', placeholder: '1234 5678 9012 3456', regex: '^\\d{4}\\s\\d{4}\\s\\d{4}\\s\\d{4}$' }),
  MGFSO_ID: Object.freeze({ description: 'Семизначный ID спортсмена в ИАС «Спорт».', placeholder: '1234567', regex: '^\\d{7}$' }),
  FILE: Object.freeze({ description: 'Вместо текста к полю прикрепляется файл.', placeholder: '', regex: '^$' })
});

/**
 * Настройки диапазона относятся только к правилу YEAR и хранятся в коде.
 * Значения также передаются браузеру для предварительной проверки ввода.
 */
function getEnrollmentYearValidationConfig_() {
  const minimumYear = 1950;
  const maximumYearOffset = 1;
  return { enrollmentYearMin: minimumYear, enrollmentYearOffset: maximumYearOffset };
}

/** Реестр дополнительных серверных проверок по коду правила. */
const DOCUMENT_RULE_HANDLERS = Object.freeze({
  YEAR: Object.freeze({ validate: validateEnrollmentYearRule_ }),
  DATE_RU: Object.freeze({ validate: validateRuDateRule_ }),
  FILE: Object.freeze({ validate: rejectManualFileValue_, validateEmpty: true })
});

/** Вызывает серверную функцию, связанную с кодом правила. */
function validateDocumentRuleValue_(ruleCode, value, fieldName, ruleConfig) {
  const handler = DOCUMENT_RULE_HANDLERS[ruleCode];
  if (!handler || typeof handler.validate !== 'function') return;
  const normalizedValue = String(value === null || value === undefined ? '' : value).trim();
  if (!normalizedValue && handler.validateEmpty !== true) return;
  handler.validate(normalizedValue, fieldName, ruleConfig || {});
}

/** YEAR: диапазон от заданного минимума до текущего года со смещением. */
function validateEnrollmentYearRule_(value, _fieldName, ruleConfig) {
  if (ruleConfig.regex && !new RegExp(ruleConfig.regex).test(value)) return;
  const validation = getEnrollmentYearValidationConfig_();
  const minimumYear = validation.enrollmentYearMin;
  const maximumYear = new Date().getFullYear() + validation.enrollmentYearOffset;
  const year = Number(value);
  if (!Number.isInteger(year) || year < minimumYear || year > maximumYear) {
    throw new Error('Год должен быть в диапазоне ' + minimumYear + '-' + maximumYear + '.');
  }
}

/** DATE_RU: проверяет, что дата существует в календаре. */
function validateRuDateRule_(value, fieldName, ruleConfig) {
  if (ruleConfig.regex && !new RegExp(ruleConfig.regex).test(value)) return;
  if (isValidRuDateRuleValue_(value)) return;
  throw new Error('Значение поля "' + fieldName + '" не является корректной календарной датой.');
}

function isValidRuDateRuleValue_(value) {
  const match = String(value || '').match(/^(\\d{2})\\.(\\d{2})\\.(\\d{4})$/);
  if (!match) return false;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  if (month < 1 || month > 12 || day < 1) return false;
  const daysInMonth = new Date(year, month, 0).getDate();
  return day <= daysInMonth;
}

/** FILE: текстовое значение нельзя сохранять вместо загрузки файла. */
function rejectManualFileValue_() {
  throw new Error('Файл можно изменить только через прикрепление.');
}
