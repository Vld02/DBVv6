/**
 * КЛИЕНТСКИЕ ОБРАБОТЧИКИ ПРАВИЛ ДОКУМЕНТОВ
 *
 * Загружается bootstrap.js до app.js. Поведение выбирается по коду правила.
 * Окончательная проверка всегда повторяется на сервере перед сохранением.
 */
(function(global) {
  'use strict';

  function formatPassportRuInput(value) {
    const digits = String(value || '').replace(/\D/g, '').slice(0, 10);
    const seriesA = digits.slice(0, 2);
    const seriesB = digits.slice(2, 4);
    const number = digits.slice(4, 10);
    let formatted = seriesA;
    if (seriesB) formatted += ' ' + seriesB;
    if (number) formatted += ' ' + number;
    return formatted;
  }

  function formatPassportDivisionCodeInput(value) {
    const digits = String(value || '').replace(/\D/g, '').slice(0, 6);
    const first = digits.slice(0, 3);
    const second = digits.slice(3, 6);
    return second ? first + '-' + second : first;
  }

  function formatMedPolicyNumberInput(value) {
    const digits = String(value || '').replace(/\D/g, '').slice(0, 16);
    return digits.match(/.{1,4}/g)?.join(' ') || '';
  }

  function formatPhoneRuInput(value) {
    const raw = String(value || '').trim();
    const digits = raw.replace(/\D/g, '');
    let normalizedDigits = digits;
    if (raw.startsWith('+')) {
      normalizedDigits = digits.startsWith('7') ? digits.slice(1) : digits;
    } else if (raw.startsWith('8') || raw.startsWith('7')) {
      normalizedDigits = digits.slice(1);
    }
    normalizedDigits = normalizedDigits.slice(0, 11);
    const countryAndBody = ('7' + normalizedDigits).slice(0, 12);
    const body = countryAndBody.slice(1);
    const p1 = body.slice(0, 3);
    const p2 = body.slice(3, 6);
    const p3 = body.slice(6, 8);
    const p4 = body.slice(8, 10);
    let formatted = '+7';
    if (p1) formatted += ' ' + p1;
    if (p2) formatted += ' ' + p2;
    if (p3) formatted += '-' + p3;
    if (p4) formatted += '-' + p4;
    return formatted;
  }

  function formatCertificateInput(value) {
    let raw = String(value || '').toUpperCase().replace(/[^VIXА-ЯЁ0-9№#\\-\\s]/g, '');
    raw = raw.replace(/#/g, '№');
    const roman = (raw.match(/[VIX]/g) || []).join('').slice(0, 4);
    const letters = raw.replace(/[^А-ЯЁ]/g, '').slice(0, 3);
    const digits = raw.replace(/\D/g, '').slice(0, 6);
    let formatted = roman;
    if (roman && letters) formatted += '-' + letters;
    if (roman && letters && digits) formatted += ' № ' + digits;
    return formatted;
  }

  function isValidRuDate(value) {
    const match = String(value || '').match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
    if (!match) return false;
    const day = Number(match[1]);
    const month = Number(match[2]);
    const year = Number(match[3]);
    if (month < 1 || month > 12 || day < 1) return false;
    const daysInMonth = new Date(year, month, 0).getDate();
    return day <= daysInMonth;
  }

  /** Связанные клиентские действия каждого кода правила. */
  const CLIENT_RULE_HANDLERS = Object.freeze({
    YEAR: Object.freeze({
      formatInput: value => value.replace(/\D/g, '').slice(0, 4),
      validateValue: (value, validation) => {
        const year = Number(value);
        if (!validation || !Number.isInteger(Number(validation.enrollmentYearMin)) ||
            !Number.isInteger(Number(validation.enrollmentYearOffset))) return true;
        const minimumYear = Number(validation.enrollmentYearMin);
        const offset = Number(validation.enrollmentYearOffset);
        return Number.isInteger(year) && year >= minimumYear &&
          year <= new Date().getFullYear() + offset;
      }
    }),
    CLASS_COURSE: Object.freeze({
      formatInput: (value, rule) => value.toUpperCase().replace(/[^0-9IV]/g, '')
        .slice(0, Number.isInteger(rule.maxLength) ? rule.maxLength : 2)
    }),
    RU_UPPER_LETTER: Object.freeze({
      formatInput: value => value.toUpperCase().replace(/[^А-ЯЁ]/g, '').slice(0, 1)
    }),
    PHONE_RU: Object.freeze({ formatInput: formatPhoneRuInput }),
    EMAIL: Object.freeze({ formatInput: value => value.replace(/[А-Яа-яЁё]/g, '') }),
    CERTIFICATE_RU: Object.freeze({ formatInput: formatCertificateInput }),
    DATE_RU: Object.freeze({
      formatInput: (value, _rule, helpers) => helpers.formatDateInput(value),
      validateValue: isValidRuDate,
      finalizeOnBlur: true
    }),
    SNILS: Object.freeze({ formatInput: (value, _rule, helpers) => helpers.formatSnilsInput(value) }),
    PASSPORT_RU: Object.freeze({ formatInput: formatPassportRuInput }),
    PASSPORT_DIVISION_CODE: Object.freeze({ formatInput: formatPassportDivisionCodeInput }),
    MED_POLICY_NUMBER: Object.freeze({ formatInput: formatMedPolicyNumberInput }),
    MGFSO_ID: Object.freeze({ formatInput: value => value.replace(/\D/g, '').slice(0, 7) }),
    SUGGEST_TEXT: Object.freeze({ suggestions: true }),
    FILE: Object.freeze({ file: true })
  });

  function formatInput(ruleCode, rawValue, rule, helpers) {
    const value = String(rawValue || '');
    const handler = CLIENT_RULE_HANDLERS[ruleCode];
    return handler && typeof handler.formatInput === 'function'
      ? handler.formatInput(value, rule || {}, helpers || {})
      : value;
  }

  function isValidValue(ruleCode, rawValue, rule, validation) {
    const value = String(rawValue || '');
    const activeRule = rule || {};
    if (value === '') return activeRule.required !== true;
    if (typeof activeRule.regex !== 'string' || !activeRule.regex) return false;
    try {
      if (!new RegExp(activeRule.regex).test(value)) return false;
    } catch (_error) {
      return false;
    }
    const handler = CLIENT_RULE_HANDLERS[ruleCode];
    if (handler && typeof handler.validateValue === 'function') {
      return Boolean(handler.validateValue(value, validation || {}));
    }
    return true;
  }

  function isFileRule(ruleCode) {
    const handler = CLIENT_RULE_HANDLERS[ruleCode];
    return Boolean(handler && handler.file === true);
  }

  function isDateRule(ruleCode) {
    const handler = CLIENT_RULE_HANDLERS[ruleCode];
    return Boolean(handler && handler.finalizeOnBlur === true);
  }

  function getSuggestions(ruleCode, rule) {
    const handler = CLIENT_RULE_HANDLERS[ruleCode];
    return handler && handler.suggestions === true && rule ? rule.suggestions || null : null;
  }

  global.DBV6EditRules = Object.freeze({
    formatInput,
    isValidValue,
    isFileRule,
    isDateRule,
    getSuggestions
  });
})(window);
