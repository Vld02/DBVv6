'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

const ROOT = path.resolve(__dirname, '../..');
const read = relativePath => fs.readFileSync(path.join(ROOT, relativePath), 'utf8');

function createConfigurationContext() {
  const sources = [
    read('google-apps-script/DocumentRules.gs'),
    read('google-apps-script/ConfigDocuments.gs'),
    read('google-apps-script/ConfigFieldsSetup.gs'),
    read('google-apps-script/ConfigurationSnapshot.gs')
  ].join('\n');

  const context = vm.createContext({
    console,
    Logger: { log() {} },
    Object,
    Array,
    String,
    Number,
    Boolean,
    JSON,
    Math,
    Date,
    RegExp,
    Error,
    Set,
    Map
  });
  vm.runInContext(sources, context, { filename: 'configuration-sources.js' });
  return context;
}

function makeSheetMock(context, rows) {
  const header = vm.runInContext('FIELDS_CONFIG_COLUMNS.slice()', context);
  return {
    getLastColumn() {
      return header.length;
    },
    getLastRow() {
      return rows.length + 1;
    },
    getRange(row, _column, _rowCount, _columnCount) {
      if (row === 1) {
        return { getDisplayValues: () => [header] };
      }
      return { getValues: () => rows };
    }
  };
}

test('all current EDIT_CONFIG.fields survive a full sheet round trip without loss', () => {
  const context = createConfigurationContext();
  const result = vm.runInContext(`
    (function() {
      const fieldNames = Object.keys(EDIT_CONFIG.fields);
      const rows = fieldNames.map(function(name) {
        return buildFieldsConfigRow_(name, EDIT_CONFIG.fields[name], DOCUMENT_RULES_DEFAULTS);
      });
      const sheet = {
        getLastColumn: function() { return FIELDS_CONFIG_COLUMNS.length; },
        getLastRow: function() { return rows.length + 1; },
        getRange: function(row) {
          return row === 1
            ? { getDisplayValues: function() { return [FIELDS_CONFIG_COLUMNS.slice()]; } }
            : { getValues: function() { return rows; } };
        }
      };
      const fields = readFieldsConfigSheet_(sheet);
      const ruleNames = Object.keys(DOCUMENT_RULES_DEFAULTS);
      const ruleRows = ruleNames.map(function(name) { return buildRulesConfigRow_(name, DOCUMENT_RULES_DEFAULTS[name]); });
      const rulesSheet = {
        getLastColumn: function() { return RULES_CONFIG_COLUMNS.length; },
        getLastRow: function() { return ruleRows.length + 1; },
        getRange: function(row) {
          return row === 1
            ? { getDisplayValues: function() { return [RULES_CONFIG_COLUMNS.slice()]; } }
            : { getValues: function() { return ruleRows; } };
        }
      };
      const rules = readRulesConfigSheet_(rulesSheet);
      validateRulesConfig_(rules);
      validateFieldsConfig_(fields, rules);
      return JSON.stringify({
        count: fieldNames.length,
        original: EDIT_CONFIG.fields,
        parsed: fields,
        rules: Object.keys(rules),
        rulesConfig: rules
      });
    })()
  `, context);

  const actual = JSON.parse(result);
  assert.ok(actual.count > 0, 'the current configuration must contain fields');
  assert.deepEqual(actual.parsed, actual.original);
  assert.ok(actual.rules.includes('FILE'));
  assert.ok(actual.rules.includes('SUGGEST_TEXT'));

  const snapshotBytes = Buffer.byteLength(JSON.stringify({
    formatVersion: 1,
    editConfig: { fields: actual.parsed, rules: actual.rulesConfig }
  }), 'utf8');
  assert.ok(snapshotBytes < 100 * 1024,
    'the current snapshot must fit in one CacheService value');
  assert.ok(snapshotBytes < 200 * 1024,
    'the current snapshot must fit in the planned ScriptProperties capacity');
});

test('fields parser ignores empty rows but rejects a row without a field title', () => {
  const context = createConfigurationContext();
  const scenario = vm.runInContext(`
    (function() {
      const headers = FIELDS_CONFIG_COLUMNS.slice();
      const blank = new Array(headers.length).fill('');
      blank[2] = false;
      blank[4] = false;
      const valid = buildFieldsConfigRow_(
        'Тестовое поле',
        { editable: true, rule: 'TEXT', required: false, isIdentityField: false },
        DOCUMENT_RULES_DEFAULTS
      );
      const sheet = {
        getLastColumn: function() { return headers.length; },
        getLastRow: function() { return 3; },
        getRange: function(row) {
          return row === 1
            ? { getDisplayValues: function() { return [headers]; } }
            : { getValues: function() { return [blank, valid]; } };
        }
      };
      const parsed = readFieldsConfigSheet_(sheet);
      const badRow = valid.slice();
      badRow[0] = '';
      const badSheet = {
        getLastColumn: function() { return headers.length; },
        getLastRow: function() { return 2; },
        getRange: function(row) {
          return row === 1
            ? { getDisplayValues: function() { return [headers]; } }
            : { getValues: function() { return [badRow]; } };
        }
      };
      let error = '';
      try { readFieldsConfigSheet_(badSheet); } catch (e) { error = e.message; }
      return JSON.stringify({ names: Object.keys(parsed), error: error });
    })()
  `, context);

  const actual = JSON.parse(scenario);
  assert.deepEqual(actual.names, ['Тестовое поле']);
  assert.match(actual.error, /не заполнен заголовок поля/);
});

test('fields parser rejects missing rules and validates the new placeholder/link columns', () => {
  const context = createConfigurationContext();
  const result = vm.runInContext(`
    (function() {
      const headers = FIELDS_CONFIG_COLUMNS.slice();
      function makeSheet(rows) {
        return {
          getLastColumn: function() { return headers.length; },
          getLastRow: function() { return rows.length + 1; },
          getRange: function(row) {
            return row === 1
              ? { getDisplayValues: function() { return [headers]; } }
              : { getValues: function() { return rows; } };
          }
        };
      }

      const unknownRule = buildFieldsConfigRow_(
        'Неизвестное правило',
        { editable: true, rule: 'TEXT', required: false, isIdentityField: false },
        DOCUMENT_RULES_DEFAULTS
      );
      unknownRule[3] = 'NO_SUCH_RULE';
      let unknownRuleError = '';
      try {
        const fields = readFieldsConfigSheet_(makeSheet([unknownRule]));
        validateFieldsConfig_(fields, DOCUMENT_RULES_DEFAULTS);
      } catch (e) { unknownRuleError = e.message; }

      const custom = buildFieldsConfigRow_(
        'Поле с переопределением',
        {
          editable: true,
          rule: 'TEXT',
          required: false,
          isIdentityField: false,
          placeholder: 'Введите индивидуальное значение',
          link: { url: 'https://example.com/help', label: 'Инструкция' }
        },
        DOCUMENT_RULES_DEFAULTS
      );
      const parsed = readFieldsConfigSheet_(makeSheet([custom]));

      let removedLegacyPropertyError = '';
      try {
        buildFieldsConfigRow_(
          'Поле с aliases',
          { editable: true, rule: 'TEXT', required: false, isIdentityField: false, aliases: ['Старое имя'] },
          DOCUMENT_RULES_DEFAULTS
        );
      } catch (e) { removedLegacyPropertyError = e.message; }

      let invalidLinkError = '';
      try {
        buildFieldsConfigRow_(
          'Поле с небезопасной ссылкой',
          {
            editable: true,
            rule: 'TEXT',
            required: false,
            isIdentityField: false,
            link: { url: 'javascript:alert(1)', label: 'Ссылка' }
          },
          DOCUMENT_RULES_DEFAULTS
        );
      } catch (e) { invalidLinkError = e.message; }

      return JSON.stringify({
        unknownRuleError,
        parsed,
        removedLegacyPropertyError,
        invalidLinkError,
        columns: FIELDS_CONFIG_COLUMNS
      });
    })()
  `, context);

  const actual = JSON.parse(result);
  assert.match(actual.unknownRuleError, /отсутствующее правило/);
  assert.equal(actual.parsed['Поле с переопределением'].placeholder, 'Введите индивидуальное значение');
  assert.deepEqual(actual.parsed['Поле с переопределением'].link, {
    url: 'https://example.com/help',
    label: 'Инструкция'
  });
  assert.match(actual.removedLegacyPropertyError, /неподдерживаемые свойства/);
  assert.match(actual.invalidLinkError, /https/);
  assert.ok(actual.columns.includes('Placeholder'));
  assert.ok(actual.columns.includes('Ссылка'));
  assert.ok(!actual.columns.includes('Прежние заголовки'));
  assert.ok(!actual.columns.includes('Ссылка на шаблон файла'));
  assert.equal(actual.columns.length, 17);
});

test('rules sheet uses the five approved columns and supports reordered columns', () => {
  const context = createConfigurationContext();
  const canonical = Array.from(vm.runInContext('RULES_CONFIG_COLUMNS', context));
  const reordered = [canonical[3], canonical[0], canonical[4], canonical[2], canonical[1]];
  const defaults = vm.runInContext('DOCUMENT_RULES_DEFAULTS', context);
  const names = Object.keys(defaults);
  const rows = names.map(name => {
    const source = Array.from(context.buildRulesConfigRow_(name, defaults[name]));
    const values = Object.fromEntries(canonical.map((header, index) => [header, source[index]]));
    return reordered.map(header => values[header]);
  });
  const sheet = {
    getLastColumn: () => reordered.length,
    getLastRow: () => rows.length + 1,
    getRange(row) {
      return row === 1 ? { getDisplayValues: () => [reordered] } : { getValues: () => rows };
    }
  };
  const rules = context.readRulesConfigSheet_(sheet);
  context.validateRulesConfig_(rules);
  const actual = JSON.parse(JSON.stringify(rules));
  assert.deepEqual(canonical, ['Код правила', 'Описание', 'Placeholder', 'Regex', 'Максимальная длина']);
  assert.equal(actual.CLASS_COURSE.maxLength, 2);
  assert.equal(actual.YEAR.maxLength, undefined);
  assert.equal(actual.YEAR.placeholder, '2024');
  assert.equal(actual.YEAR.regex, '^\\d{4}$');
  assert.ok(!JSON.stringify(actual).includes('maxOffset'));
  assert.ok(!JSON.stringify(actual).includes('"special"'));
});

test('client rule handlers format values and run rule-specific validation', () => {
  const window = {};
  vm.runInNewContext(read('github/static-shell/edit-rules.js'), { window }, { filename: 'github/static-shell/edit-rules.js' });
  const rules = window.DBV6EditRules;
  assert.equal(rules.formatInput('YEAR', '20a26', {}, {}), '2026');
  assert.equal(rules.formatInput('PHONE_RU', '89991234567', {}, {}), '+7 999 123-45-67');
  assert.equal(rules.formatInput('PASSPORT_DIVISION_CODE', '123456', {}, {}), '123-456');
  assert.equal(rules.isValidValue('YEAR', '2026', { regex: '^\\d{4}
  const context = createConfigurationContext();
  const headers = Array.from(vm.runInContext('RULES_CONFIG_COLUMNS', context));
  const defaults = vm.runInContext('DOCUMENT_RULES_DEFAULTS', context);
  const names = Object.keys(defaults);
  const rows = names.map(name => Array.from(context.buildRulesConfigRow_(name, defaults[name])));
  const makeSheet = values => ({
    getLastColumn: () => headers.length,
    getLastRow: () => values.length + 1,
    getRange(row) {
      return row === 1 ? { getDisplayValues: () => [headers] } : { getValues: () => values };
    }
  });
  const invalidRegexRows = rows.map(row => row.slice());
  invalidRegexRows[0][3] = '[';
  assert.throws(() => context.readRulesConfigSheet_(makeSheet(invalidRegexRows)), /некорректное регулярное выражение/);
  const duplicateRows = rows.concat([rows[0].slice()]);
  assert.throws(() => context.readRulesConfigSheet_(makeSheet(duplicateRows)), /указан повторно/);
  assert.throws(() => context.validateRulesConfig_(context.readRulesConfigSheet_(makeSheet(rows.slice(1)))), /неполный/);
});

test('production server reads edit fields and rules from the published snapshot', () => {
  const source = read('google-apps-script/Code.gs');
  const snapshot = read('google-apps-script/ConfigurationSnapshot.gs');
  const fieldsSetup = read('google-apps-script/ConfigFieldsSetup.gs');
  const documentsConfig = read('google-apps-script/ConfigDocuments.gs');
  const documentRules = read('google-apps-script/DocumentRules.gs');
  const clientRules = read('github/static-shell/edit-rules.js');
  const app = read('github/static-shell/app.js');
  const staticClientConfig = read('github/static-shell/client-config.js');
  const bootstrap = read('github/static-shell/bootstrap.js');
  const serviceWorker = read('github/static-shell/sw.js');

  assert.doesNotMatch(source, /EDIT_CONFIG\.(fields|rules)/);
  assert.doesNotMatch(documentsConfig, /rules\s*:\s*Object\.freeze/);
  assert.doesNotMatch(documentRules, /special\s*:|maxOffset\s*:|min\s*:/);
  assert.match(documentRules, /const minimumYear = 1950;/);
  assert.match(documentRules, /const maximumYearOffset = 1;/);
  assert.doesNotMatch(staticClientConfig, /enrollmentYearMin|enrollmentYearOffset/);
  assert.match(documentRules, /DOCUMENT_RULE_HANDLERS[\s\S]*?YEAR[\s\S]*?validateEnrollmentYearRule_/);
  assert.match(documentRules, /validateDocumentRuleValue_/);
  assert.match(clientRules, /CLIENT_RULE_HANDLERS/);
  assert.doesNotMatch(clientRules, /special\s*:/);
  assert.doesNotMatch(app, /\.special\b/);
  assert.match(bootstrap, /\.\/edit-rules\.js[\s\S]*?\.\/app\.js/);
  assert.ok(serviceWorker.includes("'./edit-rules.js'"));
  assert.match(source, /function getEditConfig\(\)\s*\{\s*return getActiveEditConfig_\(\);/);
  assert.match(fieldsSetup, /function createFieldsSheetFromCurrentConfig\(\)/);
  assert.match(fieldsSetup, /function createRulesSheetFromCurrentConfig\(\)/);
  assert.doesNotMatch(fieldsSetup, /function migrateFieldsConfigSheetToCurrentLayout\(\)/);
  assert.doesNotMatch(documentsConfig, /LEGACY_DOCUMENT_FIELD_HEADER_MAP|aliases/);
  assert.doesNotMatch(source, /LEGACY_DOCUMENT_FIELD_HEADER_MAP|fieldConfig\.aliases/);
  assert.doesNotMatch(source, /migrateSportRegisterDocumentColumns|ID номер МГФСО \(С\)/);
  assert.match(source, /function validateEditableFieldValue_\([\s\S]*?const editConfig = getActiveEditConfig_\(\);/);
  assert.match(source, /function prepareRowForClient\([\s\S]*?const editConfig = getActiveEditConfig_\(\);/);
  assert.match(snapshot, /getSheetByName\(FIELDS_CONFIG_SHEET_NAME\)/);
  assert.match(snapshot, /getSheetByName\(RULES_CONFIG_SHEET_NAME\)/);
  assert.match(snapshot, /PropertiesService\.getScriptProperties\(\)/);
  assert.match(snapshot, /CacheService\.getScriptCache\(\)/);
  assert.match(snapshot, /properties\.setProperty\(CONFIG_SNAPSHOT_ACTIVE_PROPERTY, snapshotId\)/);
  assert.doesNotMatch(snapshot, /function onOpen\(\)/, 'the existing spreadsheet menu must remain the only onOpen handler');
});
test('the spreadsheet menu is defined once and publishes the active configuration', () => {
  const menu = read('google-apps-script/Menu.gs');
  const snapshot = read('google-apps-script/ConfigurationSnapshot.gs');
  const scriptDirectory = path.join(ROOT, 'google-apps-script');
  const scriptFiles = fs.readdirSync(scriptDirectory).filter(name => name.endsWith('.gs'));
  const onOpenDefinitions = scriptFiles.reduce((count, name) => {
    const source = fs.readFileSync(path.join(scriptDirectory, name), 'utf8');
    return count + source.split('function onOpen()').length - 1;
  }, 0);

  assert.equal(onOpenDefinitions, 1, 'the Apps Script project must define exactly one onOpen handler');
  assert.ok(menu.includes("createMenu('ДБВv6 Документы')"));
  assert.ok(menu.includes(".addItem('Сохранить конфигурации', 'publishConfigurationSnapshot')"));
  assert.ok(menu.includes(".addItem('Сбросить фильтры (Результат)', 'resetFilterFast')"));
  assert.ok(snapshot.includes('function publishConfigurationSnapshot()'));
});
, required: true }, { enrollmentYearMin: 1950, enrollmentYearOffset: 1 }), true);
  assert.equal(rules.isValidValue('YEAR', '1949', { regex: '^\\d{4}
  const context = createConfigurationContext();
  const headers = Array.from(vm.runInContext('RULES_CONFIG_COLUMNS', context));
  const defaults = vm.runInContext('DOCUMENT_RULES_DEFAULTS', context);
  const names = Object.keys(defaults);
  const rows = names.map(name => Array.from(context.buildRulesConfigRow_(name, defaults[name])));
  const makeSheet = values => ({
    getLastColumn: () => headers.length,
    getLastRow: () => values.length + 1,
    getRange(row) {
      return row === 1 ? { getDisplayValues: () => [headers] } : { getValues: () => values };
    }
  });
  const invalidRegexRows = rows.map(row => row.slice());
  invalidRegexRows[0][3] = '[';
  assert.throws(() => context.readRulesConfigSheet_(makeSheet(invalidRegexRows)), /некорректное регулярное выражение/);
  const duplicateRows = rows.concat([rows[0].slice()]);
  assert.throws(() => context.readRulesConfigSheet_(makeSheet(duplicateRows)), /указан повторно/);
  assert.throws(() => context.validateRulesConfig_(context.readRulesConfigSheet_(makeSheet(rows.slice(1)))), /неполный/);
});

test('production server reads edit fields and rules from the published snapshot', () => {
  const source = read('google-apps-script/Code.gs');
  const snapshot = read('google-apps-script/ConfigurationSnapshot.gs');
  const fieldsSetup = read('google-apps-script/ConfigFieldsSetup.gs');
  const documentsConfig = read('google-apps-script/ConfigDocuments.gs');
  const documentRules = read('google-apps-script/DocumentRules.gs');
  const clientRules = read('github/static-shell/edit-rules.js');
  const app = read('github/static-shell/app.js');
  const staticClientConfig = read('github/static-shell/client-config.js');
  const bootstrap = read('github/static-shell/bootstrap.js');
  const serviceWorker = read('github/static-shell/sw.js');

  assert.doesNotMatch(source, /EDIT_CONFIG\.(fields|rules)/);
  assert.doesNotMatch(documentsConfig, /rules\s*:\s*Object\.freeze/);
  assert.doesNotMatch(documentRules, /special\s*:|maxOffset\s*:|min\s*:/);
  assert.match(documentRules, /const minimumYear = 1950;/);
  assert.match(documentRules, /const maximumYearOffset = 1;/);
  assert.doesNotMatch(staticClientConfig, /enrollmentYearMin|enrollmentYearOffset/);
  assert.match(documentRules, /DOCUMENT_RULE_HANDLERS[\s\S]*?YEAR[\s\S]*?validateEnrollmentYearRule_/);
  assert.match(documentRules, /validateDocumentRuleValue_/);
  assert.match(clientRules, /CLIENT_RULE_HANDLERS/);
  assert.doesNotMatch(clientRules, /special\s*:/);
  assert.doesNotMatch(app, /\.special\b/);
  assert.match(bootstrap, /\.\/edit-rules\.js[\s\S]*?\.\/app\.js/);
  assert.ok(serviceWorker.includes("'./edit-rules.js'"));
  assert.match(source, /function getEditConfig\(\)\s*\{\s*return getActiveEditConfig_\(\);/);
  assert.match(fieldsSetup, /function createFieldsSheetFromCurrentConfig\(\)/);
  assert.match(fieldsSetup, /function createRulesSheetFromCurrentConfig\(\)/);
  assert.doesNotMatch(fieldsSetup, /function migrateFieldsConfigSheetToCurrentLayout\(\)/);
  assert.doesNotMatch(documentsConfig, /LEGACY_DOCUMENT_FIELD_HEADER_MAP|aliases/);
  assert.doesNotMatch(source, /LEGACY_DOCUMENT_FIELD_HEADER_MAP|fieldConfig\.aliases/);
  assert.doesNotMatch(source, /migrateSportRegisterDocumentColumns|ID номер МГФСО \(С\)/);
  assert.match(source, /function validateEditableFieldValue_\([\s\S]*?const editConfig = getActiveEditConfig_\(\);/);
  assert.match(source, /function prepareRowForClient\([\s\S]*?const editConfig = getActiveEditConfig_\(\);/);
  assert.match(snapshot, /getSheetByName\(FIELDS_CONFIG_SHEET_NAME\)/);
  assert.match(snapshot, /getSheetByName\(RULES_CONFIG_SHEET_NAME\)/);
  assert.match(snapshot, /PropertiesService\.getScriptProperties\(\)/);
  assert.match(snapshot, /CacheService\.getScriptCache\(\)/);
  assert.match(snapshot, /properties\.setProperty\(CONFIG_SNAPSHOT_ACTIVE_PROPERTY, snapshotId\)/);
  assert.doesNotMatch(snapshot, /function onOpen\(\)/, 'the existing spreadsheet menu must remain the only onOpen handler');
});
test('the spreadsheet menu is defined once and publishes the active configuration', () => {
  const menu = read('google-apps-script/Menu.gs');
  const snapshot = read('google-apps-script/ConfigurationSnapshot.gs');
  const scriptDirectory = path.join(ROOT, 'google-apps-script');
  const scriptFiles = fs.readdirSync(scriptDirectory).filter(name => name.endsWith('.gs'));
  const onOpenDefinitions = scriptFiles.reduce((count, name) => {
    const source = fs.readFileSync(path.join(scriptDirectory, name), 'utf8');
    return count + source.split('function onOpen()').length - 1;
  }, 0);

  assert.equal(onOpenDefinitions, 1, 'the Apps Script project must define exactly one onOpen handler');
  assert.ok(menu.includes("createMenu('ДБВv6 Документы')"));
  assert.ok(menu.includes(".addItem('Сохранить конфигурации', 'publishConfigurationSnapshot')"));
  assert.ok(menu.includes(".addItem('Сбросить фильтры (Результат)', 'resetFilterFast')"));
  assert.ok(snapshot.includes('function publishConfigurationSnapshot()'));
});
, required: true }, { enrollmentYearMin: 1950, enrollmentYearOffset: 1 }), false);
  assert.equal(rules.isValidValue('YEAR', '2026', { regex: '^\\d{4}
  const context = createConfigurationContext();
  const headers = Array.from(vm.runInContext('RULES_CONFIG_COLUMNS', context));
  const defaults = vm.runInContext('DOCUMENT_RULES_DEFAULTS', context);
  const names = Object.keys(defaults);
  const rows = names.map(name => Array.from(context.buildRulesConfigRow_(name, defaults[name])));
  const makeSheet = values => ({
    getLastColumn: () => headers.length,
    getLastRow: () => values.length + 1,
    getRange(row) {
      return row === 1 ? { getDisplayValues: () => [headers] } : { getValues: () => values };
    }
  });
  const invalidRegexRows = rows.map(row => row.slice());
  invalidRegexRows[0][3] = '[';
  assert.throws(() => context.readRulesConfigSheet_(makeSheet(invalidRegexRows)), /некорректное регулярное выражение/);
  const duplicateRows = rows.concat([rows[0].slice()]);
  assert.throws(() => context.readRulesConfigSheet_(makeSheet(duplicateRows)), /указан повторно/);
  assert.throws(() => context.validateRulesConfig_(context.readRulesConfigSheet_(makeSheet(rows.slice(1)))), /неполный/);
});

test('production server reads edit fields and rules from the published snapshot', () => {
  const source = read('google-apps-script/Code.gs');
  const snapshot = read('google-apps-script/ConfigurationSnapshot.gs');
  const fieldsSetup = read('google-apps-script/ConfigFieldsSetup.gs');
  const documentsConfig = read('google-apps-script/ConfigDocuments.gs');
  const documentRules = read('google-apps-script/DocumentRules.gs');
  const clientRules = read('github/static-shell/edit-rules.js');
  const app = read('github/static-shell/app.js');
  const staticClientConfig = read('github/static-shell/client-config.js');
  const bootstrap = read('github/static-shell/bootstrap.js');
  const serviceWorker = read('github/static-shell/sw.js');

  assert.doesNotMatch(source, /EDIT_CONFIG\.(fields|rules)/);
  assert.doesNotMatch(documentsConfig, /rules\s*:\s*Object\.freeze/);
  assert.doesNotMatch(documentRules, /special\s*:|maxOffset\s*:|min\s*:/);
  assert.match(documentRules, /const minimumYear = 1950;/);
  assert.match(documentRules, /const maximumYearOffset = 1;/);
  assert.doesNotMatch(staticClientConfig, /enrollmentYearMin|enrollmentYearOffset/);
  assert.match(documentRules, /DOCUMENT_RULE_HANDLERS[\s\S]*?YEAR[\s\S]*?validateEnrollmentYearRule_/);
  assert.match(documentRules, /validateDocumentRuleValue_/);
  assert.match(clientRules, /CLIENT_RULE_HANDLERS/);
  assert.doesNotMatch(clientRules, /special\s*:/);
  assert.doesNotMatch(app, /\.special\b/);
  assert.match(bootstrap, /\.\/edit-rules\.js[\s\S]*?\.\/app\.js/);
  assert.ok(serviceWorker.includes("'./edit-rules.js'"));
  assert.match(source, /function getEditConfig\(\)\s*\{\s*return getActiveEditConfig_\(\);/);
  assert.match(fieldsSetup, /function createFieldsSheetFromCurrentConfig\(\)/);
  assert.match(fieldsSetup, /function createRulesSheetFromCurrentConfig\(\)/);
  assert.doesNotMatch(fieldsSetup, /function migrateFieldsConfigSheetToCurrentLayout\(\)/);
  assert.doesNotMatch(documentsConfig, /LEGACY_DOCUMENT_FIELD_HEADER_MAP|aliases/);
  assert.doesNotMatch(source, /LEGACY_DOCUMENT_FIELD_HEADER_MAP|fieldConfig\.aliases/);
  assert.doesNotMatch(source, /migrateSportRegisterDocumentColumns|ID номер МГФСО \(С\)/);
  assert.match(source, /function validateEditableFieldValue_\([\s\S]*?const editConfig = getActiveEditConfig_\(\);/);
  assert.match(source, /function prepareRowForClient\([\s\S]*?const editConfig = getActiveEditConfig_\(\);/);
  assert.match(snapshot, /getSheetByName\(FIELDS_CONFIG_SHEET_NAME\)/);
  assert.match(snapshot, /getSheetByName\(RULES_CONFIG_SHEET_NAME\)/);
  assert.match(snapshot, /PropertiesService\.getScriptProperties\(\)/);
  assert.match(snapshot, /CacheService\.getScriptCache\(\)/);
  assert.match(snapshot, /properties\.setProperty\(CONFIG_SNAPSHOT_ACTIVE_PROPERTY, snapshotId\)/);
  assert.doesNotMatch(snapshot, /function onOpen\(\)/, 'the existing spreadsheet menu must remain the only onOpen handler');
});
test('the spreadsheet menu is defined once and publishes the active configuration', () => {
  const menu = read('google-apps-script/Menu.gs');
  const snapshot = read('google-apps-script/ConfigurationSnapshot.gs');
  const scriptDirectory = path.join(ROOT, 'google-apps-script');
  const scriptFiles = fs.readdirSync(scriptDirectory).filter(name => name.endsWith('.gs'));
  const onOpenDefinitions = scriptFiles.reduce((count, name) => {
    const source = fs.readFileSync(path.join(scriptDirectory, name), 'utf8');
    return count + source.split('function onOpen()').length - 1;
  }, 0);

  assert.equal(onOpenDefinitions, 1, 'the Apps Script project must define exactly one onOpen handler');
  assert.ok(menu.includes("createMenu('ДБВv6 Документы')"));
  assert.ok(menu.includes(".addItem('Сохранить конфигурации', 'publishConfigurationSnapshot')"));
  assert.ok(menu.includes(".addItem('Сбросить фильтры (Результат)', 'resetFilterFast')"));
  assert.ok(snapshot.includes('function publishConfigurationSnapshot()'));
});
, required: true }, undefined), true, 'missing offline range metadata must not block input');
  const dateRule = { regex: '^\\d{2}\\.\\d{2}\\.\\d{4}
  const context = createConfigurationContext();
  const headers = Array.from(vm.runInContext('RULES_CONFIG_COLUMNS', context));
  const defaults = vm.runInContext('DOCUMENT_RULES_DEFAULTS', context);
  const names = Object.keys(defaults);
  const rows = names.map(name => Array.from(context.buildRulesConfigRow_(name, defaults[name])));
  const makeSheet = values => ({
    getLastColumn: () => headers.length,
    getLastRow: () => values.length + 1,
    getRange(row) {
      return row === 1 ? { getDisplayValues: () => [headers] } : { getValues: () => values };
    }
  });
  const invalidRegexRows = rows.map(row => row.slice());
  invalidRegexRows[0][3] = '[';
  assert.throws(() => context.readRulesConfigSheet_(makeSheet(invalidRegexRows)), /некорректное регулярное выражение/);
  const duplicateRows = rows.concat([rows[0].slice()]);
  assert.throws(() => context.readRulesConfigSheet_(makeSheet(duplicateRows)), /указан повторно/);
  assert.throws(() => context.validateRulesConfig_(context.readRulesConfigSheet_(makeSheet(rows.slice(1)))), /неполный/);
});

test('production server reads edit fields and rules from the published snapshot', () => {
  const source = read('google-apps-script/Code.gs');
  const snapshot = read('google-apps-script/ConfigurationSnapshot.gs');
  const fieldsSetup = read('google-apps-script/ConfigFieldsSetup.gs');
  const documentsConfig = read('google-apps-script/ConfigDocuments.gs');
  const documentRules = read('google-apps-script/DocumentRules.gs');
  const clientRules = read('github/static-shell/edit-rules.js');
  const app = read('github/static-shell/app.js');
  const staticClientConfig = read('github/static-shell/client-config.js');
  const bootstrap = read('github/static-shell/bootstrap.js');
  const serviceWorker = read('github/static-shell/sw.js');

  assert.doesNotMatch(source, /EDIT_CONFIG\.(fields|rules)/);
  assert.doesNotMatch(documentsConfig, /rules\s*:\s*Object\.freeze/);
  assert.doesNotMatch(documentRules, /special\s*:|maxOffset\s*:|min\s*:/);
  assert.match(documentRules, /const minimumYear = 1950;/);
  assert.match(documentRules, /const maximumYearOffset = 1;/);
  assert.doesNotMatch(staticClientConfig, /enrollmentYearMin|enrollmentYearOffset/);
  assert.match(documentRules, /DOCUMENT_RULE_HANDLERS[\s\S]*?YEAR[\s\S]*?validateEnrollmentYearRule_/);
  assert.match(documentRules, /validateDocumentRuleValue_/);
  assert.match(clientRules, /CLIENT_RULE_HANDLERS/);
  assert.doesNotMatch(clientRules, /special\s*:/);
  assert.doesNotMatch(app, /\.special\b/);
  assert.match(bootstrap, /\.\/edit-rules\.js[\s\S]*?\.\/app\.js/);
  assert.ok(serviceWorker.includes("'./edit-rules.js'"));
  assert.match(source, /function getEditConfig\(\)\s*\{\s*return getActiveEditConfig_\(\);/);
  assert.match(fieldsSetup, /function createFieldsSheetFromCurrentConfig\(\)/);
  assert.match(fieldsSetup, /function createRulesSheetFromCurrentConfig\(\)/);
  assert.doesNotMatch(fieldsSetup, /function migrateFieldsConfigSheetToCurrentLayout\(\)/);
  assert.doesNotMatch(documentsConfig, /LEGACY_DOCUMENT_FIELD_HEADER_MAP|aliases/);
  assert.doesNotMatch(source, /LEGACY_DOCUMENT_FIELD_HEADER_MAP|fieldConfig\.aliases/);
  assert.doesNotMatch(source, /migrateSportRegisterDocumentColumns|ID номер МГФСО \(С\)/);
  assert.match(source, /function validateEditableFieldValue_\([\s\S]*?const editConfig = getActiveEditConfig_\(\);/);
  assert.match(source, /function prepareRowForClient\([\s\S]*?const editConfig = getActiveEditConfig_\(\);/);
  assert.match(snapshot, /getSheetByName\(FIELDS_CONFIG_SHEET_NAME\)/);
  assert.match(snapshot, /getSheetByName\(RULES_CONFIG_SHEET_NAME\)/);
  assert.match(snapshot, /PropertiesService\.getScriptProperties\(\)/);
  assert.match(snapshot, /CacheService\.getScriptCache\(\)/);
  assert.match(snapshot, /properties\.setProperty\(CONFIG_SNAPSHOT_ACTIVE_PROPERTY, snapshotId\)/);
  assert.doesNotMatch(snapshot, /function onOpen\(\)/, 'the existing spreadsheet menu must remain the only onOpen handler');
});
test('the spreadsheet menu is defined once and publishes the active configuration', () => {
  const menu = read('google-apps-script/Menu.gs');
  const snapshot = read('google-apps-script/ConfigurationSnapshot.gs');
  const scriptDirectory = path.join(ROOT, 'google-apps-script');
  const scriptFiles = fs.readdirSync(scriptDirectory).filter(name => name.endsWith('.gs'));
  const onOpenDefinitions = scriptFiles.reduce((count, name) => {
    const source = fs.readFileSync(path.join(scriptDirectory, name), 'utf8');
    return count + source.split('function onOpen()').length - 1;
  }, 0);

  assert.equal(onOpenDefinitions, 1, 'the Apps Script project must define exactly one onOpen handler');
  assert.ok(menu.includes("createMenu('ДБВv6 Документы')"));
  assert.ok(menu.includes(".addItem('Сохранить конфигурации', 'publishConfigurationSnapshot')"));
  assert.ok(menu.includes(".addItem('Сбросить фильтры (Результат)', 'resetFilterFast')"));
  assert.ok(snapshot.includes('function publishConfigurationSnapshot()'));
});
, required: true };
  assert.equal(rules.isValidValue('DATE_RU', '29.02.2024', dateRule, {}), true);
  assert.equal(rules.isValidValue('DATE_RU', '29.02.2023', dateRule, {}), false);
  assert.equal(rules.isDateRule('DATE_RU'), true);
  assert.equal(rules.isFileRule('FILE'), true);
  assert.equal(rules.getSuggestions('SUGGEST_TEXT', { suggestions: { sourceSheet: 'Группы' } }).sourceSheet, 'Группы');
});
test('rules parser rejects invalid regex, duplicate codes and missing registered rules', () => {
  const context = createConfigurationContext();
  const headers = Array.from(vm.runInContext('RULES_CONFIG_COLUMNS', context));
  const defaults = vm.runInContext('DOCUMENT_RULES_DEFAULTS', context);
  const names = Object.keys(defaults);
  const rows = names.map(name => Array.from(context.buildRulesConfigRow_(name, defaults[name])));
  const makeSheet = values => ({
    getLastColumn: () => headers.length,
    getLastRow: () => values.length + 1,
    getRange(row) {
      return row === 1 ? { getDisplayValues: () => [headers] } : { getValues: () => values };
    }
  });
  const invalidRegexRows = rows.map(row => row.slice());
  invalidRegexRows[0][3] = '[';
  assert.throws(() => context.readRulesConfigSheet_(makeSheet(invalidRegexRows)), /некорректное регулярное выражение/);
  const duplicateRows = rows.concat([rows[0].slice()]);
  assert.throws(() => context.readRulesConfigSheet_(makeSheet(duplicateRows)), /указан повторно/);
  assert.throws(() => context.validateRulesConfig_(context.readRulesConfigSheet_(makeSheet(rows.slice(1)))), /неполный/);
});

test('production server reads edit fields and rules from the published snapshot', () => {
  const source = read('google-apps-script/Code.gs');
  const snapshot = read('google-apps-script/ConfigurationSnapshot.gs');
  const fieldsSetup = read('google-apps-script/ConfigFieldsSetup.gs');
  const documentsConfig = read('google-apps-script/ConfigDocuments.gs');
  const documentRules = read('google-apps-script/DocumentRules.gs');
  const clientRules = read('github/static-shell/edit-rules.js');
  const app = read('github/static-shell/app.js');
  const staticClientConfig = read('github/static-shell/client-config.js');
  const bootstrap = read('github/static-shell/bootstrap.js');
  const serviceWorker = read('github/static-shell/sw.js');

  assert.doesNotMatch(source, /EDIT_CONFIG\.(fields|rules)/);
  assert.doesNotMatch(documentsConfig, /rules\s*:\s*Object\.freeze/);
  assert.doesNotMatch(documentRules, /special\s*:|maxOffset\s*:|min\s*:/);
  assert.match(documentRules, /const minimumYear = 1950;/);
  assert.match(documentRules, /const maximumYearOffset = 1;/);
  assert.doesNotMatch(staticClientConfig, /enrollmentYearMin|enrollmentYearOffset/);
  assert.match(documentRules, /DOCUMENT_RULE_HANDLERS[\s\S]*?YEAR[\s\S]*?validateEnrollmentYearRule_/);
  assert.match(documentRules, /validateDocumentRuleValue_/);
  assert.match(clientRules, /CLIENT_RULE_HANDLERS/);
  assert.doesNotMatch(clientRules, /special\s*:/);
  assert.doesNotMatch(app, /\.special\b/);
  assert.match(bootstrap, /\.\/edit-rules\.js[\s\S]*?\.\/app\.js/);
  assert.ok(serviceWorker.includes("'./edit-rules.js'"));
  assert.match(source, /function getEditConfig\(\)\s*\{\s*return getActiveEditConfig_\(\);/);
  assert.match(fieldsSetup, /function createFieldsSheetFromCurrentConfig\(\)/);
  assert.match(fieldsSetup, /function createRulesSheetFromCurrentConfig\(\)/);
  assert.doesNotMatch(fieldsSetup, /function migrateFieldsConfigSheetToCurrentLayout\(\)/);
  assert.doesNotMatch(documentsConfig, /LEGACY_DOCUMENT_FIELD_HEADER_MAP|aliases/);
  assert.doesNotMatch(source, /LEGACY_DOCUMENT_FIELD_HEADER_MAP|fieldConfig\.aliases/);
  assert.doesNotMatch(source, /migrateSportRegisterDocumentColumns|ID номер МГФСО \(С\)/);
  assert.match(source, /function validateEditableFieldValue_\([\s\S]*?const editConfig = getActiveEditConfig_\(\);/);
  assert.match(source, /function prepareRowForClient\([\s\S]*?const editConfig = getActiveEditConfig_\(\);/);
  assert.match(snapshot, /getSheetByName\(FIELDS_CONFIG_SHEET_NAME\)/);
  assert.match(snapshot, /getSheetByName\(RULES_CONFIG_SHEET_NAME\)/);
  assert.match(snapshot, /PropertiesService\.getScriptProperties\(\)/);
  assert.match(snapshot, /CacheService\.getScriptCache\(\)/);
  assert.match(snapshot, /properties\.setProperty\(CONFIG_SNAPSHOT_ACTIVE_PROPERTY, snapshotId\)/);
  assert.doesNotMatch(snapshot, /function onOpen\(\)/, 'the existing spreadsheet menu must remain the only onOpen handler');
});
test('the spreadsheet menu is defined once and publishes the active configuration', () => {
  const menu = read('google-apps-script/Menu.gs');
  const snapshot = read('google-apps-script/ConfigurationSnapshot.gs');
  const scriptDirectory = path.join(ROOT, 'google-apps-script');
  const scriptFiles = fs.readdirSync(scriptDirectory).filter(name => name.endsWith('.gs'));
  const onOpenDefinitions = scriptFiles.reduce((count, name) => {
    const source = fs.readFileSync(path.join(scriptDirectory, name), 'utf8');
    return count + source.split('function onOpen()').length - 1;
  }, 0);

  assert.equal(onOpenDefinitions, 1, 'the Apps Script project must define exactly one onOpen handler');
  assert.ok(menu.includes("createMenu('ДБВv6 Документы')"));
  assert.ok(menu.includes(".addItem('Сохранить конфигурации', 'publishConfigurationSnapshot')"));
  assert.ok(menu.includes(".addItem('Сбросить фильтры (Результат)', 'resetFilterFast')"));
  assert.ok(snapshot.includes('function publishConfigurationSnapshot()'));
});
