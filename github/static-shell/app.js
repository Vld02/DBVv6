/*************************************************
   * ОБЩИЕ DOM-ССЫЛКИ И НАВИГАЦИЯ ПО ВКЛАДКАМ
   *************************************************/
  const dom = {
    error: document.getElementById('error'),
    loading: document.getElementById('loading'),
    login: document.getElementById('login'),
    loginSuggestions: document.getElementById('athleteSuggestions'),
    password: document.getElementById('password'),
    snils: document.getElementById('snils'),
    snilsWrap: document.getElementById('snilsWrap'),
    toastContainer: document.getElementById('toastContainer')
  };
  const attendanceEntryPanel = document.getElementById('attendanceEntryPanel');

  const topbarTabs = [...document.querySelectorAll('.topbar-tab')];

  const tabPanels = {
    docs: document.getElementById('tab-docs'),
    attendance: document.getElementById('tab-attendance'),
    gear: document.getElementById('tab-gear')
  };
  const AUTH_STORAGE_KEYS = CLIENT_CONFIG.storageKeys;
  const TRAINING_FILL_ACCESS_STORAGE_KEY = AUTH_STORAGE_KEYS.trainingFillAccess;
  const DOCUMENT_ATHLETE_DIRECTORY_EXPIRY_STORAGE_KEY = `${AUTH_STORAGE_KEYS.documentAthletes}:expiresAt`;
  const DOCUMENT_ATHLETE_DIRECTORY_VERSION_STORAGE_KEY = `${AUTH_STORAGE_KEYS.documentAthletes}:version`;
  const DOCUMENT_ATHLETE_DIRECTORY_ACCESS_TOKEN_STORAGE_KEY = `${AUTH_STORAGE_KEYS.documentAthletes}:adminAccessToken`;
  const DOCUMENT_ATHLETE_DIRECTORY_VERSION = '3';

  // Поля формы — только кандидат на вход. Рабочие операции используют
  // исключительно данные отдельной, успешно подтверждённой сессии.
  let currentAuthSession = null;
  let authRequestSequence = 0;
  let activeAuthRequest = null;
  let pendingAuthRestartTimer = 0;
  let automaticLoginStarted = false;
  let automaticLoginConnectionHandler = null;
  let selectedAthleteAdminFio = '';

  function clearExpiredDocumentAthleteDirectory() {
    const raw = localStorage.getItem(AUTH_STORAGE_KEYS.documentAthletes);
    const storedVersion = localStorage.getItem(DOCUMENT_ATHLETE_DIRECTORY_VERSION_STORAGE_KEY);
    const expirationValue = localStorage.getItem(DOCUMENT_ATHLETE_DIRECTORY_EXPIRY_STORAGE_KEY);
    const adminAccessToken = String(localStorage.getItem(DOCUMENT_ATHLETE_DIRECTORY_ACCESS_TOKEN_STORAGE_KEY) || '').trim();
    let records = [];
    try { records = raw ? JSON.parse(raw) : []; } catch (_error) {}
    if (!Array.isArray(records)) records = [];

    const hasAdminMarkedRecords = records.some(item =>
      item && String(item.adminFio || '').trim()
    );
    const hasExpiration = expirationValue !== null;
    const expirationTime = Number(expirationValue);
    // Старое хранилище очищается один раз целиком: в нём ещё нет метки версии
    // и срока действия, поэтому нельзя надёжно отличить полный справочник от одиночных записей.
    const isLegacyCache = storedVersion !== DOCUMENT_ATHLETE_DIRECTORY_VERSION && raw !== null;
    const isExpired = hasExpiration &&
      (!Number.isFinite(expirationTime) || expirationTime <= Date.now());
    // Административные записи без срока действия или серверного пропуска
    // не дают полномочий и считаются устаревшими.
    const isUntrackedAdminDirectory = hasAdminMarkedRecords && (!hasExpiration || !adminAccessToken);
    if (!isLegacyCache && !isExpired && !isUntrackedAdminDirectory) {
      if (storedVersion !== DOCUMENT_ATHLETE_DIRECTORY_VERSION) {
        try {
          localStorage.setItem(
            DOCUMENT_ATHLETE_DIRECTORY_VERSION_STORAGE_KEY,
            DOCUMENT_ATHLETE_DIRECTORY_VERSION
          );
        } catch (_error) {}
      }
      return false;
    }

    // Удаляется только локальный справочник спортсменов и его срок действия.
    // Реквизиты входа, черновики, посещаемость и остальные ключи не затрагиваются.
    localStorage.removeItem(AUTH_STORAGE_KEYS.documentAthletes);
    localStorage.removeItem(DOCUMENT_ATHLETE_DIRECTORY_EXPIRY_STORAGE_KEY);
    localStorage.removeItem(DOCUMENT_ATHLETE_DIRECTORY_ACCESS_TOKEN_STORAGE_KEY);
    try {
      localStorage.setItem(
        DOCUMENT_ATHLETE_DIRECTORY_VERSION_STORAGE_KEY,
        DOCUMENT_ATHLETE_DIRECTORY_VERSION
      );
    } catch (_error) {}
    selectedAthleteAdminFio = '';
    if (currentAuthSession) {
      currentAuthSession.adminFio = '';
      currentAuthSession.canFillTraining = currentAuthSession.serverCanFillTraining === true;
      const identityKey = getLogIdentityKey(
        currentAuthSession.identity.fio,
        currentAuthSession.identity.birthDate
      );
      if (identityKey) {
        try {
          localStorage.setItem(TRAINING_FILL_ACCESS_STORAGE_KEY, JSON.stringify({
            identityKey,
            allowed: currentAuthSession.canFillTraining,
            serverAllowed: currentAuthSession.serverCanFillTraining === true
          }));
        } catch (_error) {}
      }
      setAttendanceEntryPanelVisible(currentAuthSession.canFillTraining);
    }
    return true;
  }
  function getActiveDocumentAthleteAdminFio(adminFio = '') {
    clearExpiredDocumentAthleteDirectory();
    const marker = String(adminFio || '').trim();
    const accessToken = String(localStorage.getItem(DOCUMENT_ATHLETE_DIRECTORY_ACCESS_TOKEN_STORAGE_KEY) || '').trim();
    const expirationTime = Number(localStorage.getItem(DOCUMENT_ATHLETE_DIRECTORY_EXPIRY_STORAGE_KEY) || 0);
    return marker && accessToken && Number.isFinite(expirationTime) && expirationTime > Date.now()
      ? marker
      : '';
  }

  function getCurrentAuthCredentials() {
    if (!currentAuthSession || !currentAuthSession.identity) throw new Error('Сначала необходимо выполнить вход.');
    const identity = currentAuthSession.identity;
    const adminFio = getActiveDocumentAthleteAdminFio(currentAuthSession.adminFio);
    if (!adminFio) currentAuthSession.adminFio = '';
    return {
      login: identity.fio,
      password: identity.birthDate,
      snils: formatSnilsInput(identity.snils || ''),
      adminFio,
      adminAccessToken: adminFio
        ? String(localStorage.getItem(DOCUMENT_ATHLETE_DIRECTORY_ACCESS_TOKEN_STORAGE_KEY) || '').trim()
        : '',
      sessionToken: currentAuthSession.sessionToken,
      generation: currentAuthSession.generation,
      logSessionId: LOG_SESSION_ID
    };
  }

  function isCurrentAuthSnapshotActive(snapshot) {
    return Boolean(snapshot && currentAuthSession
      && snapshot.sessionToken === currentAuthSession.sessionToken
      && snapshot.generation === currentAuthSession.generation);
  }

  function getSavedAuthIdentity() {
    return {
      fio: String(localStorage.getItem(AUTH_STORAGE_KEYS.savedLogin) || '').trim(),
      birthDate: toServerDate(localStorage.getItem(AUTH_STORAGE_KEYS.savedDate) || '')
    };
  }

  function candidateMatchesIdentity(identity) {
    if (!identity) return false;
    return normalizeAthleteSearchValue(dom.login.value) === normalizeAthleteSearchValue(identity.fio)
      && toServerDate(formatDateInput(dom.password.value, { finalizeYear: true })) === toServerDate(identity.birthDate)
      && String(dom.snils.value || '').replace(/\D/g, '') === String(identity.snils || '').replace(/\D/g, '');
  }

  function candidateMatchesSnapshot(snapshot) {
    if (!snapshot) return false;
    return normalizeAthleteSearchValue(dom.login.value) === normalizeAthleteSearchValue(snapshot.login)
      && toServerDate(formatDateInput(dom.password.value, { finalizeYear: true })) === snapshot.password
      && String(dom.snils.value || '').replace(/\D/g, '') === String(snapshot.snils || '').replace(/\D/g, '')
      && selectedAthleteAdminFio === String(snapshot.adminFio || '');
  }
  // Идентификатор текущей пары «ФИО + дата рождения» в журнале.
  // При переходе к другому пользователю создаётся новый идентификатор.
  function createLogSessionId() {
    return window.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }
  let LOG_SESSION_ID = createLogSessionId();
  let LOG_SESSION_IDENTITY_KEY = null;
  const UI_TIMINGS = CLIENT_CONFIG.timings;
  const NO_GROUP_LABEL = CLIENT_CONFIG.noGroupLabel;
  const ACTIVE_TAB_STORAGE_KEY = AUTH_STORAGE_KEYS.activeTab;
  const ATTENDANCE_ROWS_STORAGE_KEY = CLIENT_CONFIG.storageKeys.attendanceRows;
  const ATTENDANCE_DRAFT_DELETE_AFTER_KEY = CLIENT_CONFIG.storageKeys.attendanceDraftDeleteAfter;
  const ATTENDANCE_DRAFT_TTL_MS = CLIENT_CONFIG.timings.attendanceDraftTtlMs;
  const LAST_SILENT_SYNC_KEY = CLIENT_CONFIG.storageKeys.lastSilentSync;
  const SILENT_SYNC_INTERVAL_MS = CLIENT_CONFIG.timings.silentSyncIntervalMs;
  const TRAINING_HISTORY_STORAGE_KEY = CLIENT_CONFIG.storageKeys.trainingHistory;
  const DOCUMENT_EDIT_DRAFTS_STORAGE_KEY = CLIENT_CONFIG.storageKeys.documentEditDrafts;
  const DOCUMENT_DRAFT_SAVE_DEBOUNCE_MS = CLIENT_CONFIG.timings.documentDraftSaveDebounceMs;
  const TRAINING_SHEET_URL = CLIENT_CONFIG.urls.trainingSheet;

  /* ============================================================
   КОНФИГУРАЦИЯ РЕДАКТИРОВАНИЯ НА КЛИЕНТЕ

   Единственный источник истины находится на сервере в Code.gs:
   EDIT_CONFIG.rules и EDIT_CONFIG.fields. Браузер хранит только
   полученную копию в editConfig, чтобы построить интерфейс, подсказки,
   плейсхолдеры и клиентскую проверку для удобства пользователя.

   ВАЖНО: эту копию можно изменить через DevTools, поэтому она не
   является защитой. updateResultCell() всегда заново проверяет
   поле и значение по серверному EDIT_CONFIG.
   ============================================================ */
  let editConfig = null;

  function setEditConfigFromResponse(config) {
    // Полная конфигурация приходит вместе с успешным ответом авторизации.
    // Отдельный сетевой запрос за ней больше не выполняется.
    if (!config || !config.rules || !config.fields || !config.rules.FILE) return false;
    editConfig = config;
    return true;
  }

  function loadEditConfig() {
    return editConfig
      ? Promise.resolve(editConfig)
      : Promise.reject(new Error('Сервер не передал конфигурацию редактирования вместе с данными спортсмена.'));
  }

  let currentDocsRow = { header: [], serverRow: [], sourceRowIndex: null, colors: [], fileStates: [], attachmentUploads: {}, draftValues: {}, draftKey: '' };
  const documentDraftSaveTimers = new Map();

  function getFieldEditRule(headerTitle) {
    // showDocsResult() ожидает loadEditConfig(), поэтому отсутствие конфигурации
    // здесь — ошибка порядка выполнения, а не повод подменять FILE на TEXT.
    if (!editConfig) throw new Error('Конфигурация редактирования ещё не загружена.');

    const legacyHeaderMap = {
      'ID номер МГФСО (С)': 'ИАС «Спорт» ID (С)'
    };
    const canonicalHeader = legacyHeaderMap[headerTitle] || headerTitle;
    const fieldConfig = editConfig.fields[headerTitle] ||
      editConfig.fields[canonicalHeader] ||
      { editable: false, rule: 'TEXT', required: false, isIdentityField: false };
    const editRule = editConfig.rules[fieldConfig.rule] || editConfig.rules.TEXT || { regex: '^.*;
    return { ...editRule, ...fieldConfig, ruleKey: fieldConfig.rule };
  }

  function isDocumentFieldEditable(rule) {
    if (!rule) return false;
    if (rule.editable === true) return true;
    if (rule.editable !== 'admin' || !currentAuthSession) return false;
    return Boolean(getActiveDocumentAthleteAdminFio(currentAuthSession.adminFio));
  }

  function getDocumentDraftKey() {
    if (!currentAuthSession || !currentAuthSession.identity) return '';
    const identity = currentAuthSession.identity;
    return [identity.fio, identity.birthDate, formatSnilsInput(identity.snils || '')].join('\u001f');
  }

  function readDocumentDrafts() {
    try {
      const drafts = JSON.parse(localStorage.getItem(DOCUMENT_EDIT_DRAFTS_STORAGE_KEY) || '{}');
      return drafts && typeof drafts === 'object' ? drafts : {};
    } catch (_) {
      return {};
    }
  }

  function writeDocumentDraft(draftKey, draftValues) {
    if (!draftKey) return;
    const drafts = readDocumentDrafts();
    if (Object.keys(draftValues).length) {
      drafts[draftKey] = { values: draftValues };
    } else {
      delete drafts[draftKey];
    }
    try {
      localStorage.setItem(DOCUMENT_EDIT_DRAFTS_STORAGE_KEY, JSON.stringify(drafts));
    } catch (_) {}
  }

  function flushDocumentDraftSave(draftKey) {
    if (!draftKey) return;
    const pending = documentDraftSaveTimers.get(draftKey);
    if (!pending) return;
    clearTimeout(pending.timer);
    documentDraftSaveTimers.delete(draftKey);
    writeDocumentDraft(draftKey, pending.draftValues);
  }

  function flushAllDocumentDraftSaves() {
    [...documentDraftSaveTimers.keys()].forEach(flushDocumentDraftSave);
  }

  function writeCurrentDocumentDraft(docsRow = currentDocsRow) {
    flushDocumentDraftSave(docsRow.draftKey);
    writeDocumentDraft(docsRow.draftKey, docsRow.draftValues);
  }

  function scheduleDocumentDraftSave(docsRow = currentDocsRow) {
    const draftKey = docsRow.draftKey;
    if (!draftKey) return;
    flushDocumentDraftSave(draftKey);
    const draftValues = { ...docsRow.draftValues };
    const timer = setTimeout(() => {
      const pending = documentDraftSaveTimers.get(draftKey);
      if (!pending || pending.timer !== timer) return;
      documentDraftSaveTimers.delete(draftKey);
      writeDocumentDraft(draftKey, draftValues);
    }, DOCUMENT_DRAFT_SAVE_DEBOUNCE_MS);
    documentDraftSaveTimers.set(draftKey, { timer, draftValues });
  }

  function setDocumentDraftValue(colIndex, value, docsRow = currentDocsRow) {
    const columnName = docsRow.header[colIndex];
    if (!columnName) return;

    const normalizedValue = String(value ?? '');
    const serverValue = String(docsRow.serverRow[colIndex] ?? '');
    if (normalizedValue === serverValue) {
      delete docsRow.draftValues[columnName];
    } else {
      docsRow.draftValues[columnName] = normalizedValue;
    }
    scheduleDocumentDraftSave(docsRow);
  }

  function removeDocumentDraftValue(colIndex, docsRow = currentDocsRow) {
    const columnName = docsRow.header[colIndex];
    if (!columnName) return;
    delete docsRow.draftValues[columnName];
    writeCurrentDocumentDraft(docsRow);
  }

  function moveCurrentDocumentDraftToCurrentIdentity(previousDraftKey) {
    const nextDraftKey = getDocumentDraftKey();
    if (!previousDraftKey || previousDraftKey === nextDraftKey) return;

    flushDocumentDraftSave(previousDraftKey);
    writeDocumentDraft(previousDraftKey, {});
    currentDocsRow.draftKey = nextDraftKey;
    writeCurrentDocumentDraft();
  }

  window.addEventListener('pagehide', () => {
    flushAllDocumentDraftSaves();
    writeCurrentDocumentDraft();
    flushAttendanceDraftJournalUpdate();
  });

  function applyInputSpecial(rawValue, rule) {
    return window.DBV6EditRules.formatInput(
      rule.ruleKey,
      rawValue,
      rule,
      { formatDateInput, formatSnilsInput }
    );
  }

  function isValidFieldValue(trimmedValue, rule) {
    return window.DBV6EditRules.isValidValue(
      rule.ruleKey,
      trimmedValue,
      rule,
      CLIENT_CONFIG.validation
    );
  }

  function getUserFacingErrorMessage(message) {
    const text = String(message || '').trim();
    const isConnectionError = /failed to fetch|networkerror|network error|network request failed|iframe bridge.*(?:соедин|20 секунд)|не удалось установить iframe bridge/i.test(text);
    return isConnectionError
      ? 'Ошибка соединения. Попробуйте ещё раз.'
      : text;
  }

  function setErrorMessage(message, type = 'warning', sessionId = LOG_SESSION_ID) {
    const text = String(message || '').trim();
    dom.error.textContent = getUserFacingErrorMessage(text);
  }

  function getAuthMessageType(message) {
    return /(?:СНИЛС|введите ФИО|дату рождения)/i.test(String(message || '')) ? 'warning' : 'error';
  }

  function showToast(message, type = 'success', autoHide = true) {
    const text = String(message || '').trim();
    const toast = document.createElement('div');
    toast.className = `toast ${type === 'error' ? 'error' : type === 'warning' ? 'warning' : type === 'loading' ? 'loading' : 'success'}`;
    toast.textContent = type === 'error' ? getUserFacingErrorMessage(text) : text;
    dom.toastContainer.appendChild(toast);
    if (autoHide) setTimeout(() => toast.remove(), CLIENT_CONFIG.timings.toastAutoHideMs);
    return toast;
  }

  function closeToast(toast) {
    if (toast && toast.isConnected) toast.remove();
  }

  function updateCurrentIdentityAfterSave(columnName, value, response = {}) {
    if (!currentAuthSession || !currentAuthSession.identity) return false;
    const identity = currentAuthSession.identity;
    const previousIdentity = { fio: identity.fio, birthDate: identity.birthDate };
    const candidateWasCurrentUser = candidateMatchesIdentity(identity);

    if (response.authIdentity && typeof response.authIdentity === 'object') {
      identity.fio = String(response.authIdentity.fio || '').trim();
      identity.birthDate = toServerDate(response.authIdentity.birthDate) || '';
      identity.snils = String(response.authIdentity.snils || '').replace(/\D/g, '');
    } else if (columnName === CLIENT_CONFIG.authFields.login) {
      identity.fio = String(value || '').trim();
    } else if (columnName === CLIENT_CONFIG.authFields.password) {
      identity.birthDate = toServerDate(value) || String(value || '').trim();
    } else if (columnName === CLIENT_CONFIG.authFields.snils) {
      identity.snils = String(value || '').replace(/\D/g, '');
    }

    if (!identity.fio || !identity.birthDate) return false;
    if (typeof response.canFillTraining === 'boolean') {
      currentAuthSession.serverCanFillTraining = response.canFillTraining === true;
    }
    const adminAllowed = Boolean(getActiveDocumentAthleteAdminFio(currentAuthSession.adminFio));
    currentAuthSession.canFillTraining = currentAuthSession.serverCanFillTraining === true || adminAllowed;
    currentAuthSession.generation += 1;
    saveAuthInputs(identity.fio, identity.birthDate, formatSnilsInput(identity.snils || ''));
    // При изменении ФИО/даты/СНИЛС обновляем локальную запись, сохраняя
    // действующую пометку администратора и не продлевая срок справочника.
    saveConfirmedDocumentAthlete(identity, currentAuthSession.adminFio, previousIdentity);

    const nextIdentityKey = getLogIdentityKey(identity.fio, identity.birthDate);
    LOG_SESSION_IDENTITY_KEY = nextIdentityKey;
    const permissionRecord = {
      identityKey: nextIdentityKey,
      allowed: currentAuthSession.canFillTraining === true,
      serverAllowed: currentAuthSession.serverCanFillTraining === true
    };
    try { localStorage.setItem(TRAINING_FILL_ACCESS_STORAGE_KEY, JSON.stringify(permissionRecord)); } catch (_error) {}
    setAttendanceEntryPanelVisible(permissionRecord.allowed);

    // Поля обновляются только если они всё ещё показывали текущего пользователя.
    if (candidateWasCurrentUser) {
      dom.login.value = identity.fio;
      dom.password.value = formatDateInput(identity.birthDate);
      dom.snils.value = formatSnilsInput(identity.snils || '');
    }
    return true;
  }

  const fieldSuggestionsRequestCache = new Map();

  function loadFieldSuggestionsOnce(columnName, authSnapshot) {
    const fieldName = String(columnName || '').trim();
    if (!fieldName) return Promise.resolve([]);
    if (!authSnapshot || !authSnapshot.login || !authSnapshot.password) {
      return Promise.reject(new Error('Для загрузки подсказок необходимо выполнить вход.'));
    }

    const cacheKey = [
      authSnapshot.sessionToken,
      authSnapshot.generation,
      fieldName
    ].join(':');
    if (fieldSuggestionsRequestCache.has(cacheKey)) return fieldSuggestionsRequestCache.get(cacheKey);

    const request = new Promise((resolve, reject) => {
      google.script.run
        .withSuccessHandler(options => resolve(Array.isArray(options) ? options : []))
        .withFailureHandler(reject)
        .getFieldSuggestions(
          authSnapshot.login,
          authSnapshot.password,
          authSnapshot.snils,
          fieldName,
          authSnapshot.adminAccessToken
        );
    });
    fieldSuggestionsRequestCache.set(cacheKey, request);
    request.catch(() => {
      if (fieldSuggestionsRequestCache.get(cacheKey) === request) fieldSuggestionsRequestCache.delete(cacheKey);
    });
    return request;
  }

  function filterSuggestions(query, options) {
    const normalizedQuery = String(query || '').trim().toLowerCase().replace(/ё/g, 'е');
    if (!normalizedQuery) return [];
    const uniq = [...new Set((options || []).map(v => String(v || '').trim()).filter(Boolean))];
    const starts = [];
    const includes = [];
    uniq.forEach(value => {
      const normalizedValue = value.toLowerCase().replace(/ё/g, 'е');
      if (normalizedValue.startsWith(normalizedQuery)) {
        starts.push({ value, pos: 0, len: normalizedValue.length });
      } else {
        const pos = normalizedValue.indexOf(normalizedQuery);
        if (pos >= 0) includes.push({ value, pos, len: normalizedValue.length });
      }
    });
    includes.sort((a, b) => a.pos - b.pos || a.len - b.len || a.value.localeCompare(b.value, 'ru'));
    starts.sort((a, b) => a.len - b.len || a.value.localeCompare(b.value, 'ru'));
    return starts.concat(includes).map(item => item.value);
  }

  let activeCellSuggestionPopup = null;

  function positionCellSuggestionPopup(input, list) {
    if (!input || !input.isConnected || !list || !list.isConnected) return;
    const rect = input.getBoundingClientRect();
    const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight;
    const rootFontSize = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const maxHeight = Math.min(rootFontSize * 12, viewportHeight * 0.4);
    const desiredHeight = Math.min(list.scrollHeight || maxHeight, maxHeight);
    const spaceBelow = Math.max(0, viewportHeight - rect.bottom - 8);
    const spaceAbove = Math.max(0, rect.top - 8);
    const openUp = spaceBelow < desiredHeight && spaceAbove > spaceBelow;
    const availableSpace = openUp ? spaceAbove : spaceBelow;
    const actualHeight = Math.min(desiredHeight, availableSpace);
    const width = Math.min(rect.width, Math.max(0, viewportWidth - 16));
    const left = Math.max(8, Math.min(rect.left, viewportWidth - width - 8));
    list.classList.toggle('opens-up', openUp);
    input.classList.toggle('has-suggest-open-up', openUp);
    list.style.left = `${left}px`;
    list.style.width = `${width}px`;
    list.style.maxHeight = `${actualHeight}px`;
    list.style.top = openUp
      ? `${Math.max(8, rect.top - actualHeight + 1)}px`
      : `${Math.max(8, rect.bottom - 1)}px`;
  }

  function repositionActiveCellSuggestionPopup() {
    if (!activeCellSuggestionPopup) return;
    const { input, list } = activeCellSuggestionPopup;
    if (!input.isConnected || !list.isConnected) {
      input?._closeSuggestionList?.();
      return;
    }
    positionCellSuggestionPopup(input, list);
  }

  window.addEventListener('resize', repositionActiveCellSuggestionPopup, { passive: true });
  document.addEventListener('scroll', repositionActiveCellSuggestionPopup, true);

  function switchTab(key) {
    if (!tabPanels[key]) return;
    const currentTab = localStorage.getItem(ACTIVE_TAB_STORAGE_KEY);
    if (currentTab !== key) logSectionVisitClient(key);
    topbarTabs.forEach(btn => {
      const isActive = btn.dataset.tab === key;
      btn.classList.toggle('active', isActive);
      btn.toggleAttribute('aria-current', isActive);
    });
    Object.entries(tabPanels).forEach(([name, panel]) => {
      panel.classList.toggle('active', name === key);
    });
    localStorage.setItem(ACTIVE_TAB_STORAGE_KEY, key);
  }


  topbarTabs.forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  const savedTab = localStorage.getItem(ACTIVE_TAB_STORAGE_KEY);
  if (savedTab && tabPanels[savedTab]) {
    switchTab(savedTab);
  }

  /*************************************************
   * ДОКУМЕНТЫ: РАБОТА С ДАТОЙ И АВТОРИЗАЦИЯ
   *************************************************/
  let authLoadingTimer = null;
  let authLoadingBaseText = '';

  function startAuthLoading(baseText) {
    stopAuthLoading();
    authLoadingBaseText = baseText;
    let dots = 0;
    dom.loading.innerText = authLoadingBaseText;
    authLoadingTimer = setInterval(() => {
      dots = (dots + 1) % 4;
      dom.loading.innerText = authLoadingBaseText + '.'.repeat(dots);
    }, UI_TIMINGS.authLoadingAnimationMs);
  }

  function stopAuthLoading() {
    if (authLoadingTimer) {
      clearInterval(authLoadingTimer);
      authLoadingTimer = null;
    }
    dom.loading.innerText = '';
  }

  function formatSnilsInput(value) {
    const digits = String(value || '').replace(/\D/g, '').slice(0, 11);
    if (digits.length <= 3) return digits;
    if (digits.length <= 6) return digits.slice(0, 3) + '-' + digits.slice(3);
    if (digits.length <= 9) return digits.slice(0, 3) + '-' + digits.slice(3, 6) + '-' + digits.slice(6);
    return digits.slice(0, 3) + '-' + digits.slice(3, 6) + '-' + digits.slice(6, 9) + '-' + digits.slice(9);
  }

  function normalizeAthleteSearchValue(value) {
    return String(value || '').trim().toLocaleLowerCase('ru-RU').replace(/ё/g, 'е').replace(/\s+/g, ' ');
  }

  function readDocumentAthletes() {
    clearExpiredDocumentAthleteDirectory();
    try {
      const raw = localStorage.getItem(AUTH_STORAGE_KEYS.documentAthletes);
      const parsed = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter(item => item && typeof item.fio === 'string' && typeof item.birthDate === 'string')
        .map(item => ({
          fio: item.fio.trim(),
          birthDate: toServerDate(item.birthDate) || item.birthDate.trim(),
          snils: formatSnilsInput(item.snils || ''),
          adminFio: String(item.adminFio || '').trim()
        }))
        .filter(item => item.fio && item.birthDate);
    } catch (_error) {
      return [];
    }
  }

  function getDocumentAthleteAdminFioForIdentity(identity) {
    if (!identity || !identity.fio || !identity.birthDate) return '';
    const identityKey = normalizeAthleteSearchValue(identity.fio) + '|' +
      (toServerDate(identity.birthDate) || String(identity.birthDate).trim());
    const record = readDocumentAthletes().find(item =>
      normalizeAthleteSearchValue(item.fio) + '|' + item.birthDate === identityKey
    );
    return record ? getActiveDocumentAthleteAdminFio(record.adminFio) : '';
  }

  function saveConfirmedDocumentAthlete(identity, adminFio = '', previousIdentity = null) {
    if (!identity || typeof identity !== 'object') return;
    const fio = String(identity.fio || '').trim();
    const birthDate = toServerDate(String(identity.birthDate || ''));
    if (!fio || !birthDate) return;

    const records = readDocumentAthletes();
    const record = {
      fio,
      birthDate,
      snils: formatSnilsInput(identity.snils || ''),
      adminFio: getActiveDocumentAthleteAdminFio(adminFio || identity.adminFio)
    };
    const recordKey = normalizeAthleteSearchValue(record.fio) + '|' + record.birthDate;
    const previousKey = previousIdentity && previousIdentity.fio && previousIdentity.birthDate
      ? normalizeAthleteSearchValue(previousIdentity.fio) + '|' + (toServerDate(previousIdentity.birthDate) || previousIdentity.birthDate)
      : '';
    const filteredRecords = records.filter(item => {
      const itemKey = normalizeAthleteSearchValue(item.fio) + '|' + item.birthDate;
      return itemKey !== recordKey && (!previousKey || itemKey !== previousKey);
    });
    filteredRecords.push(record);
    try {
      localStorage.setItem(AUTH_STORAGE_KEYS.documentAthletes, JSON.stringify(filteredRecords));
      localStorage.setItem(DOCUMENT_ATHLETE_DIRECTORY_VERSION_STORAGE_KEY, DOCUMENT_ATHLETE_DIRECTORY_VERSION);
    } catch (error) {
      console.warn('Не удалось сохранить локальный список спортсменов:', error);
    }
  }

  function replaceDocumentAthleteDirectory(records, adminFio = '', adminAccessToken = '', adminAccessExpiresAt = 0) {
    const normalizedAdminFio = String(adminFio || '').trim();
    const accessToken = String(adminAccessToken || '').trim();
    const expiresAt = Number(adminAccessExpiresAt);
    if (!Array.isArray(records) || !normalizedAdminFio || !accessToken ||
        !Number.isFinite(expiresAt) || expiresAt <= Date.now()) return false;

    const uniqueRecords = new Map();
    records.forEach(item => {
      if (!item || typeof item.fio !== 'string' || typeof item.birthDate !== 'string') return;
      const fio = item.fio.trim();
      const birthDate = toServerDate(item.birthDate) || item.birthDate.trim();
      if (!fio || !birthDate) return;

      const record = {
        fio,
        birthDate,
        snils: formatSnilsInput(item.snils || ''),
        adminFio: normalizedAdminFio
      };
      const key = normalizeAthleteSearchValue(record.fio) + '|' + record.birthDate;
      uniqueRecords.set(key, record);
    });

    try {
      localStorage.setItem(
        AUTH_STORAGE_KEYS.documentAthletes,
        JSON.stringify([...uniqueRecords.values()])
      );
      // Срок запускается только после успешного получения полного справочника администратором.
      localStorage.setItem(
        DOCUMENT_ATHLETE_DIRECTORY_EXPIRY_STORAGE_KEY,
        String(expiresAt)
      );
      localStorage.setItem(
        DOCUMENT_ATHLETE_DIRECTORY_ACCESS_TOKEN_STORAGE_KEY,
        accessToken
      );
      localStorage.setItem(
        DOCUMENT_ATHLETE_DIRECTORY_VERSION_STORAGE_KEY,
        DOCUMENT_ATHLETE_DIRECTORY_VERSION
      );
      return true;
    } catch (error) {
      console.warn('Не удалось обновить локальный справочник спортсменов:', error);
      return false;
    }
  }

  function updateDocumentAthleteStoreFromAuthResponse(response, selectedAdminFio = '') {
    if (response && Array.isArray(response.athleteDirectory)) {
      // Метка полного справочника формируется только из ФИО администратора,
      // для которого сервер вернул полный список спортсменов.
      const adminFio = response.authIdentity && response.authIdentity.fio
        ? response.authIdentity.fio
        : '';
      if (!replaceDocumentAthleteDirectory(
        response.athleteDirectory,
        adminFio,
        response.adminAccessToken,
        response.adminAccessExpiresAt
      )) {
        console.warn('Не удалось сохранить локальный справочник администратора и его срок действия.');
      }
      return;
    }
    const activeAdminFio = getActiveDocumentAthleteAdminFio(selectedAdminFio);
    saveConfirmedDocumentAthlete(response && response.authIdentity, activeAdminFio);
  }

  // Полный справочник загружается после успешного входа отдельным запросом.
  // Результат применяется только к той же неизменённой сессии, для которой
  // сервер выдал пропуск: поздний ответ старого пользователя ничего не перезапишет.
  function loadDocumentAthleteDirectoryInBackground(accessToken, adminFio, sessionToken, identitySnapshot, sessionGeneration) {
    const token = String(accessToken || '').trim();
    const authorizedAdminFio = String(adminFio || '').trim();
    if (!token || !authorizedAdminFio || !sessionToken || !identitySnapshot) return;

    const startedAt = performance.now();
    const fail = () => {
      console.info(`[AUTH_CLIENT][${Math.round(performance.now() - startedAt)}ms] Фоновая загрузка справочника не выполнена`);
      if (!currentAuthSession ||
          currentAuthSession.sessionToken !== sessionToken ||
          currentAuthSession.generation !== sessionGeneration ||
          getLogIdentityKey(currentAuthSession.identity.fio, currentAuthSession.identity.birthDate) !==
            getLogIdentityKey(identitySnapshot.fio, identitySnapshot.birthDate)) return;

      if (candidateMatchesIdentity(currentAuthSession.identity)) {
        setErrorMessage('Вход выполнен, но полный список спортсменов не удалось обновить.', 'warning');
      }
    };

    google.script.run
      .withSuccessHandler(result => {
        console.info(`[AUTH_CLIENT][${Math.round(performance.now() - startedAt)}ms] Получен полный справочник спортсменов`);
        if (!currentAuthSession ||
            currentAuthSession.sessionToken !== sessionToken ||
            currentAuthSession.generation !== sessionGeneration ||
            getLogIdentityKey(currentAuthSession.identity.fio, currentAuthSession.identity.birthDate) !==
              getLogIdentityKey(identitySnapshot.fio, identitySnapshot.birthDate)) return;

        if (!result || !Array.isArray(result.athleteDirectory) ||
            !replaceDocumentAthleteDirectory(
              result.athleteDirectory,
              authorizedAdminFio,
              result.adminAccessToken,
              result.adminAccessExpiresAt
            )) {
          fail();
          return;
        }

        // Только после успешного сохранения полного списка активируем
        // административную пометку и пересчитываем связанные права.
        currentAuthSession.adminFio = authorizedAdminFio;
        updateTrainingFillAccessFromAuth({
          canFillTraining: currentAuthSession.serverCanFillTraining === true
        });
        refreshAdminEditableDocumentCells(sessionToken, sessionGeneration);
      })
      .withFailureHandler(fail)
      .loadAthleteDirectoryForClient(
        token,
        identitySnapshot.fio,
        identitySnapshot.birthDate,
        identitySnapshot.snils || ''
      );
  }

  // Обновляет только административные ячейки уже показанной карточки.
  // Активные поля редактирования не трогаем, чтобы не потерять ввод пользователя.
  function refreshAdminEditableDocumentCells(sessionToken, sessionGeneration) {
    if (!currentAuthSession ||
        currentAuthSession.sessionToken !== sessionToken ||
        currentAuthSession.generation !== sessionGeneration) return;

    const resultContainer = document.getElementById('result');
    if (!resultContainer || currentDocsRow.draftKey !== getDocumentDraftKey()) return;

    resultContainer.querySelectorAll('.item-value[data-col-index]').forEach(cell => {
      if (cell.querySelector('.cell-value-input')) return;

      const colIndex = Number(cell.dataset.colIndex);
      if (!Number.isInteger(colIndex) || colIndex < 0 || !currentDocsRow.header[colIndex]) return;

      const rule = getFieldEditRule(currentDocsRow.header[colIndex]);
      if (rule.editable !== 'admin') return;

      renderCellDisplay(cell, colIndex, currentDocsRow.serverRow[colIndex] ?? '');
    });
  }

  // Проверка выполняется и при загрузке страницы: старый справочник без срока
  // действия очищается один раз, не затрагивая другие локальные данные.
  clearExpiredDocumentAthleteDirectory();

  let athleteSuggestionRecords = [];
  let athleteSuggestionActiveIndex = -1;

  function hideDocumentAthleteSuggestions() {
    athleteSuggestionRecords = [];
    athleteSuggestionActiveIndex = -1;
    dom.loginSuggestions.innerHTML = '';
    dom.loginSuggestions.hidden = true;
    dom.login.setAttribute('aria-expanded', 'false');
  }

  function renderDocumentAthleteSuggestions() {
    const query = normalizeAthleteSearchValue(dom.login.value);
    if (query.length < 2) {
      hideDocumentAthleteSuggestions();
      return;
    }
    athleteSuggestionRecords = readDocumentAthletes()
      .filter(item => normalizeAthleteSearchValue(item.fio).includes(query))
      .slice(0, 10);
    if (!athleteSuggestionRecords.length) {
      hideDocumentAthleteSuggestions();
      return;
    }

    athleteSuggestionActiveIndex = -1;
    dom.loginSuggestions.innerHTML = athleteSuggestionRecords.map((item, index) =>
      '<div class="auth-athlete-suggestion" role="option" aria-selected="false" data-athlete-index="' + index + '">' +
        '<span class="auth-athlete-suggestion-name">' + escapeHtml(item.fio) + '</span>' +
        '<span class="auth-athlete-suggestion-date">' + escapeHtml(item.birthDate) + '</span>' +
      '</div>'
    ).join('');
    dom.loginSuggestions.hidden = false;
    dom.login.setAttribute('aria-expanded', 'true');
  }

  function setActiveAthleteSuggestion(index) {
    const options = [...dom.loginSuggestions.querySelectorAll('[data-athlete-index]')];
    if (!options.length) return;
    athleteSuggestionActiveIndex = Math.max(0, Math.min(index, options.length - 1));
    options.forEach((option, optionIndex) => {
      const active = optionIndex === athleteSuggestionActiveIndex;
      option.classList.toggle('active', active);
      option.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    options[athleteSuggestionActiveIndex].scrollIntoView({ block: 'nearest' });
  }

  function selectDocumentAthlete(index) {
    const athlete = athleteSuggestionRecords[index];
    if (!athlete) return;
    dom.login.value = athlete.fio;
    dom.password.value = formatDateInput(athlete.birthDate, { finalizeYear: true });
    dom.snils.value = formatSnilsInput(athlete.snils);
    hideDocumentAthleteSuggestions();
    selectedAthleteAdminFio = String(athlete.adminFio || '').trim();
    dom.error.textContent = '';
    dom.password.focus();
  }

  function showSnilsStep() {
    dom.snilsWrap.style.display = 'block';
    dom.snils.focus();
    stopAuthLoading();
  }

  function hideSnilsStep() {
    dom.snilsWrap.style.display = 'none';
  }

  function saveAuthInputs(loginVal, dateVal, snilsVal) {
    localStorage.setItem(AUTH_STORAGE_KEYS.savedLogin, loginVal);
    localStorage.setItem(AUTH_STORAGE_KEYS.savedDate, dateVal);
    localStorage.setItem(AUTH_STORAGE_KEYS.savedSnils, snilsVal);
  }

  function parseDateString(value) {
    if (!value) return null;
    value = value.trim();
    const isoMatch = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (isoMatch) return { year: isoMatch[1], month: String(Number(isoMatch[2])), day: String(Number(isoMatch[3])) };
    const dotMatch = value.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
    if (dotMatch) return { year: dotMatch[3], month: String(Number(dotMatch[2])), day: String(Number(dotMatch[1])) };
    return null;
  }

  function expandShortYear(yearToken) {
    if (!/^\d{2}$/.test(yearToken)) return yearToken;
    const yearNumber = Number(yearToken);
    return String(yearNumber >= 50 ? 1900 + yearNumber : 2000 + yearNumber);
  }

  function formatDateInput(value, { finalizeYear = false } = {}) {
    const raw = String(value || '').trim();
    const hasTrailingSeparator = /[\s.,-]$/.test(raw);
    const parts = raw
      .split(/[\s.,-]+/)
      .filter(Boolean)
      .slice(0, 3)
      .map(part => part.replace(/\D/g, ''));

    let day = parts[0] || '';
    let month = parts[1] || '';
    let year = parts[2] || '';

    if (day.length > 2) {
      month = (day.slice(2) + month).slice(0, 2);
      day = day.slice(0, 2);
    }

    if (month.length > 2) {
      year = (month.slice(2) + year).slice(0, 4);
      month = month.slice(0, 2);
    }

    if (year.length > 4) year = year.slice(0, 4);

    if (day.length === 1 && (month || hasTrailingSeparator)) day = day.padStart(2, '0');
    if (month.length === 1 && (year || hasTrailingSeparator)) month = month.padStart(2, '0');

    if ((finalizeYear && year.length === 2) || (hasTrailingSeparator && year.length === 2)) {
      year = expandShortYear(year);
    }

    return [day, month, year].filter(Boolean).join('.');
  }

  const DATE_MASK_DIGIT_POSITIONS = Object.freeze([0, 1, 3, 4, 6, 7, 8, 9]);

  function renderMaskedDateSection(chars, positions, minLength = 0) {
    let lastVisibleOffset = minLength - 1;
    positions.forEach((position, offset) => {
      if (chars[position] !== ' ') lastVisibleOffset = Math.max(lastVisibleOffset, offset);
    });
    return lastVisibleOffset < 0
      ? ''
      : positions.slice(0, lastVisibleOffset + 1).map(position => chars[position]).join('');
  }

  function normalizeMaskedDateValue(value) {
    const raw = String(value || '');
    const chars = Array(10).fill(' ');
    const dayPositions = DATE_MASK_DIGIT_POSITIONS.slice(0, 2);
    const monthPositions = DATE_MASK_DIGIT_POSITIONS.slice(2, 4);
    const yearPositions = DATE_MASK_DIGIT_POSITIONS.slice(4);

    if (!raw.includes('.')) {
      const digits = raw.replace(/\D/g, '').slice(0, DATE_MASK_DIGIT_POSITIONS.length);
      digits.split('').forEach((digit, index) => {
        chars[DATE_MASK_DIGIT_POSITIONS[index]] = digit;
      });
      const day = renderMaskedDateSection(chars, dayPositions);
      const month = renderMaskedDateSection(chars, monthPositions);
      const year = renderMaskedDateSection(chars, yearPositions);
      if (year) return `${day}.${month}.${year}`;
      if (month) return `${day}.${month}`;
      return day;
    }

    const parts = raw.split('.').slice(0, 3);
    const fillSection = (part, positions) => {
      String(part || '').slice(0, positions.length).split('').forEach((char, index) => {
        chars[positions[index]] = /\d/.test(char) ? char : ' ';
      });
    };
    fillSection(parts[0], dayPositions);
    fillSection(parts[1], monthPositions);
    fillSection(parts[2], yearPositions);

    const hasFirstSeparator = raw.includes('.');
    const hasSecondSeparator = (raw.match(/\./g) || []).length > 1;
    const getSectionMinLength = (part, positions, keepSeparator) => {
      if (!keepSeparator) return 0;
      const sectionText = String(part || '').slice(0, positions.length);
      return sectionText.replace(/\s/g, '') ? Math.min(sectionText.length, positions.length) : 0;
    };
    const day = renderMaskedDateSection(chars, dayPositions, getSectionMinLength(parts[0], dayPositions, hasFirstSeparator));
    const month = renderMaskedDateSection(chars, monthPositions, getSectionMinLength(parts[1], monthPositions, hasSecondSeparator));
    const year = renderMaskedDateSection(chars, yearPositions, getSectionMinLength(parts[2], yearPositions, true));

    if (year) return `${day}.${month}.${year}`;
    if (hasSecondSeparator && month) return `${day}.${month}.`;
    if (month) return `${day}.${month}`;
    if (hasFirstSeparator && day) return `${day}.`;
    return day;
  }

  function getMaskedDateChars(value) {
    const normalized = normalizeMaskedDateValue(value);
    const chars = Array(10).fill(' ');
    const parts = normalized.split('.').slice(0, 3);
    const sections = [
      DATE_MASK_DIGIT_POSITIONS.slice(0, 2),
      DATE_MASK_DIGIT_POSITIONS.slice(2, 4),
      DATE_MASK_DIGIT_POSITIONS.slice(4)
    ];
    parts.forEach((part, sectionIndex) => {
      String(part || '').slice(0, sections[sectionIndex].length).split('').forEach((char, index) => {
        chars[sections[sectionIndex][index]] = /\d/.test(char) ? char : ' ';
      });
    });
    if (parts.length > 1) chars[2] = '.';
    if (parts.length > 2) chars[5] = '.';
    return chars;
  }


  function getMaskedDateDigitIndex(cursorPosition, { backward = false } = {}) {
    if (backward) {
      for (let i = DATE_MASK_DIGIT_POSITIONS.length - 1; i >= 0; i--) {
        if (DATE_MASK_DIGIT_POSITIONS[i] < cursorPosition) return DATE_MASK_DIGIT_POSITIONS[i];
      }
      return -1;
    }

    return DATE_MASK_DIGIT_POSITIONS.find(position => position >= cursorPosition) ?? -1;
  }

  function getNextMaskedDateCursorPosition(digitPosition) {
    const index = DATE_MASK_DIGIT_POSITIONS.indexOf(digitPosition);
    if (index < 0) return digitPosition;
    return DATE_MASK_DIGIT_POSITIONS[index + 1] ?? 10;
  }

  function setMaskedDateSelection(inputEl, position) {
    requestAnimationFrame(() => inputEl.setSelectionRange(position, position));
  }

  function toMaskedDateDigits(value) {
    const normalized = normalizeMaskedDateValue(value).padEnd(10, ' ');
    if (!normalized.trim()) return '';
    return DATE_MASK_DIGIT_POSITIONS.map(position => normalized[position]).join('');
  }

  function toServerDate(value) {
    const maskedDigits = toMaskedDateDigits(value);
    if (/^\d{8}$/.test(maskedDigits)) {
      return `${maskedDigits.slice(0, 2)}.${maskedDigits.slice(2, 4)}.${maskedDigits.slice(4)}`;
    }

    const parsed = parseDateString(value);
    if (!parsed) return '';
    const day = String(parsed.day).padStart(2, '0');
    const month = String(parsed.month).padStart(2, '0');
    return `${day}.${month}.${parsed.year}`;
  }

  function handleDocsRequestFailure(error, sessionId = LOG_SESSION_ID) {
    const message = error && error.message ? error.message : 'Не удалось выполнить аутентификацию.';
    setErrorMessage(`Ошибка: ${message}`, 'error', sessionId);
    stopAuthLoading();
  }

  function invalidateCurrentAuthSession() {
    currentAuthSession = null;
    localStorage.removeItem(AUTH_STORAGE_KEYS.isLoggedIn);
    clearTrainingFillAccessCache();
    flushAllDocumentDraftSaves();
    writeCurrentDocumentDraft();
    currentDocsRow = {
      header: [], serverRow: [], sourceRowIndex: null, colors: [],
      fileStates: [], attachmentUploads: {}, draftValues: {}, draftKey: ''
    };
    const resultContainer = document.getElementById('result');
    if (resultContainer) resultContainer.replaceChildren();
  }

  function cancelPendingAutomaticLogin() {
    if (automaticLoginConnectionHandler) {
      window.removeEventListener('dbv6:bridge-connected', automaticLoginConnectionHandler);
      automaticLoginConnectionHandler = null;
    }
    automaticLoginStarted = true;
  }

  function startAutomaticLoginWhenBridgeReady() {
    if (automaticLoginStarted || automaticLoginConnectionHandler) return;

    const startWhenReady = () => {
      const bridge = window.DBV6Bridge;
      if (!bridge || typeof bridge.isConnected !== 'function' || !bridge.isConnected()) return;

      if (automaticLoginConnectionHandler) {
        window.removeEventListener('dbv6:bridge-connected', automaticLoginConnectionHandler);
        automaticLoginConnectionHandler = null;
      }
      if (automaticLoginStarted) return;

      automaticLoginStarted = true;
      loginDocs({ automatic: true });
    };

    if (window.DBV6Bridge &&
        typeof window.DBV6Bridge.isConnected === 'function' &&
        window.DBV6Bridge.isConnected()) {
      startWhenReady();
      return;
    }

    automaticLoginConnectionHandler = startWhenReady;
    window.addEventListener('dbv6:bridge-connected', startWhenReady);
  }

  function hasCurrentAuthCredentials() {
    const loginVal = String(dom.login.value || '').trim();
    const dateValue = formatDateInput(dom.password.value, { finalizeYear: true });
    return Boolean(loginVal && toServerDate(dateValue));
  }

  function finishAuthRequest(requestId, candidate) {
    if (!activeAuthRequest || activeAuthRequest.requestId !== requestId) return;

    activeAuthRequest = null;

    if (pendingAuthRestartTimer) {
      window.clearTimeout(pendingAuthRestartTimer);
      pendingAuthRestartTimer = 0;
    }

    // Если поля изменились во время проверки, запускаем одну повторную
    // проверку с последними введёнными значениями после короткой паузы.
    if (!candidateMatchesSnapshot(candidate) && hasCurrentAuthCredentials()) {
      startAuthLoading('Аутентификация');
      const restartDelay = Math.max(500, Number(UI_TIMINGS.nameMatchDebounceMs) || 0);
      pendingAuthRestartTimer = window.setTimeout(() => {
        pendingAuthRestartTimer = 0;
        if (activeAuthRequest) return;

        // За время ожидания пользователь мог вернуть исходные данные
        // или очистить поля. В таком случае повторный запрос не нужен.
        if (candidateMatchesSnapshot(candidate) || !hasCurrentAuthCredentials()) {
          stopAuthLoading();
          return;
        }

        loginDocs();
      }, restartDelay);
      return;
    }

    stopAuthLoading();
  }

  function loginDocs(options = {}) {
    // Пока проверка выполняется, повторные нажатия не создают параллельный запрос.
    // Если реквизиты изменились, завершение текущей проверки запустит одну новую.
    if (activeAuthRequest) return;

    if (pendingAuthRestartTimer) {
      window.clearTimeout(pendingAuthRestartTimer);
      pendingAuthRestartTimer = 0;
    }

    clearExpiredDocumentAthleteDirectory();
    const automatic = options.automatic === true;
    if (!automatic) cancelPendingAutomaticLogin();
    const requestId = ++authRequestSequence;
    dom.error.textContent = '';
    stopAuthLoading();

    // Фиксируем значения только для текущего запроса. Для следующей попытки
    // ФИО, дата и СНИЛС каждый раз считываются заново из полей.
    const loginVal = dom.login.value.trim();
    const dateInput = dom.password;
    dateInput.value = formatDateInput(dateInput.value, { finalizeYear: true });
    const passwordForServer = toServerDate(dateInput.value);
    const snilsFormatted = formatSnilsInput(dom.snils.value);
    dom.snils.value = snilsFormatted;

    // При автоматическом входе восстанавливаем администратора из локальной
    // записи, созданной при выборе этого спортсмена из справочника.
    // Сопоставление строгое: нормализованное ФИО и дата рождения.
    if (automatic && loginVal && passwordForServer && !selectedAthleteAdminFio) {
      const identityKey = normalizeAthleteSearchValue(loginVal) + '|' + passwordForServer;
      const savedAthlete = readDocumentAthletes().find(item =>
        normalizeAthleteSearchValue(item.fio) + '|' + (toServerDate(item.birthDate) || item.birthDate) === identityKey
      );
      if (savedAthlete && savedAthlete.adminFio) {
        selectedAthleteAdminFio = String(savedAthlete.adminFio).trim();
      }
    }

    const adminFio = selectedAthleteAdminFio;
    const snilsVisible = dom.snilsWrap.style.display !== 'none';

    const hasAuthCredentials = Boolean(loginVal && passwordForServer);
    if (!hasAuthCredentials && !automatic) {
      setErrorMessage('Введите ФИО и дату рождения в формате ДД.ММ.ГГГГ.');
      return;
    }

    const candidate = { login: loginVal, password: passwordForServer, snils: snilsFormatted, snilsVisible, adminFio };
    // IP определяется независимо от входа; этот запрос не ожидается.
    startClientIpLookup();
    const clientInfo = getClientInfo();
    if (requestId !== authRequestSequence && !automatic) return;
    clientInfo.snilsVisible = candidate.snilsVisible;

    if (requestId !== authRequestSequence) return;

    const candidateIdentityKey = hasAuthCredentials ? getLogIdentityKey(loginVal, passwordForServer) : '';
    const currentIdentityKey = currentAuthSession
      ? getLogIdentityKey(currentAuthSession.identity.fio, currentAuthSession.identity.birthDate)
      : '';
    // Автоматическое открытие и его результат используют одну строку.
    // Ручные попытки других пользователей получают отдельные строки.
    const attemptSessionId = automatic || !currentAuthSession || candidateIdentityKey === currentIdentityKey
      ? LOG_SESSION_ID
      : createLogSessionId();
    const authAttemptOperationId = createLogSessionId();
    const authAttemptOccurredAt = getClientLogTimestamp();
    registerLogSessionIpTracking(attemptSessionId, clientInfo.ip);

    // Открытие уже записано в локальную очередь при загрузке страницы.
    // При пустых сохранённых реквизитах авторизацию не запускаем.
    if (automatic && !hasAuthCredentials) {
      finishLogSessionIpTracking(attemptSessionId);
      return;
    }

    activeAuthRequest = { requestId, candidate };
    if (!automatic) startAuthLoading('Аутентификация');

    let authRequestStartedAt = 0;
    const loginRunner = google.script.run
      .withSuccessHandler(response => {
        const responseReceivedAt = performance.now();
        console.info(`[AUTH_CLIENT][${Math.round(responseReceivedAt - authRequestStartedAt)}ms] Получен ответ основного запроса Apps Script`);
        const authLogEvent = response && response.logEvent
          ? response.logEvent
          : { status: response && response.error ? String(response.error) : 'Ответ авторизации без результата', adminFio };
        sendAuthAttemptLogInBackground({
          login: loginVal,
          password: passwordForServer,
          snils: snilsFormatted,
          clientInfo,
          sessionId: attemptSessionId,
          operationId: authAttemptOperationId,
          occurredAt: authAttemptOccurredAt,
          adminFio: authLogEvent.adminFio || adminFio,
          status: authLogEvent.status,
          createOpening: automatic,
          initialResult: 'Автоматический вход запущен'
        });
        // Служебные данные для журнала не передаются дальше в логику интерфейса.
        if (response && response.logEvent) delete response.logEvent;
        if (requestId !== authRequestSequence) return;
        if (!candidateMatchesSnapshot(candidate)) {
          finishAuthRequest(requestId, candidate);
          return;
        }

        if (response && response.skipped === true) {
          finishAuthRequest(requestId, candidate);
          return;
        }

        if (response && response.error) {
          if (automatic && !currentAuthSession) {
            clearTrainingFillAccessCache();
            localStorage.removeItem(AUTH_STORAGE_KEYS.isLoggedIn);
          }
          if (!candidateMatchesSnapshot(candidate)) {
            stopAuthLoading();
            return;
          }
          setErrorMessage(response.error, getAuthMessageType(response.error), attemptSessionId);
          finishAuthRequest(requestId, candidate);
          return;
        }

        if (response && response.requiresSnils) {
          if (automatic && !currentAuthSession) {
            clearTrainingFillAccessCache();
            localStorage.removeItem(AUTH_STORAGE_KEYS.isLoggedIn);
          }
          if (!candidateMatchesSnapshot(candidate)) {
            stopAuthLoading();
            return;
          }
          if (automatic) switchTab('docs');
          showSnilsStep();
          setErrorMessage(response.snilsError === 'invalid' ? 'Неверный СНИЛС.' : 'Для входа введите СНИЛС.', 'warning', attemptSessionId);
          finishAuthRequest(requestId, candidate);
          return;
        }

        const candidateStillInFields = candidateMatchesSnapshot(candidate);
        const authIdentity = response && response.authIdentity;
        if (!authIdentity || !String(authIdentity.fio || '').trim() || !toServerDate(authIdentity.birthDate)) {
          setErrorMessage('Сервер не вернул подтверждённые данные пользователя.', 'error');
          finishAuthRequest(requestId, candidate);
          return;
        }
        if (!setEditConfigFromResponse(response.editConfig)) {
          setErrorMessage('Сервер не передал правила редактирования вместе с данными спортсмена.', 'error');
          finishAuthRequest(requestId, candidate);
          return;
        }

        const athleteDirectoryToken = String(response.athleteDirectoryToken || '').trim();
        const athleteDirectoryLoadFailed = response.athleteDirectoryLoadFailed === true;
        // Токен нужен только для отдельного фонового запроса и не должен
        // попадать в карточку документов или другие клиентские обработчики.
        if (response.athleteDirectoryToken) delete response.athleteDirectoryToken;
        updateDocumentAthleteStoreFromAuthResponse(response, candidate.adminFio);
        const sessionAdminFio = Array.isArray(response.athleteDirectory)
          ? String(authIdentity.fio || '').trim()
          : getActiveDocumentAthleteAdminFio(candidate.adminFio);
        const identity = {
          fio: String(authIdentity.fio).trim(),
          birthDate: toServerDate(authIdentity.birthDate),
          snils: String(authIdentity.snils || snilsFormatted || '').replace(/\D/g, '')
        };
        const nextIdentityKey = getLogIdentityKey(identity.fio, identity.birthDate);
        const previousIdentityKey = currentAuthSession
          ? getLogIdentityKey(currentAuthSession.identity.fio, currentAuthSession.identity.birthDate)
          : LOG_SESSION_IDENTITY_KEY;

        currentAuthSession = {
          identity,
          adminFio: sessionAdminFio,
          sourceRowIndex: response.sourceRowIndex || null,
          serverCanFillTraining: response.canFillTraining === true,
          canFillTraining: response.canFillTraining === true || Boolean(sessionAdminFio),
          sessionToken: createLogSessionId(),
          generation: 0
        };

        // Журнал текущей сессии меняется только после успешного входа.
        // Каждая незавершённая/неудачная попытка имеет отдельный идентификатор.
        if (!previousIdentityKey || previousIdentityKey !== nextIdentityKey) {
          // Перед сменой документов скрываем старую карточку: новый пользователь
          // не должен выполнять операции с её DOM под своими реквизитами.
          if (currentAuthSession && previousIdentityKey !== nextIdentityKey) {
            flushAllDocumentDraftSaves();
            writeCurrentDocumentDraft();
            currentDocsRow = {
              header: [], serverRow: [], sourceRowIndex: null, colors: [],
              fileStates: [], attachmentUploads: {}, draftValues: {}, draftKey: ''
            };
            const resultContainer = document.getElementById('result');
            if (resultContainer) resultContainer.replaceChildren();
          }
          LOG_SESSION_ID = attemptSessionId;
          LOG_SESSION_IDENTITY_KEY = nextIdentityKey;
        }

        saveAuthInputs(identity.fio, identity.birthDate, formatSnilsInput(identity.snils));
        localStorage.setItem(AUTH_STORAGE_KEYS.isLoggedIn, '1');
        updateTrainingFillAccessFromAuth(response);

        // Не перезаписываем реквизиты кандидата, если во время запроса пользователь
        // уже начал вводить другие значения.
        if (candidateStillInFields) {
          dom.login.value = identity.fio;
          dom.password.value = formatDateInput(identity.birthDate);
          dom.snils.value = formatSnilsInput(identity.snils);
          hideSnilsStep();
          dom.error.textContent = '';
        }

        if (athleteDirectoryLoadFailed && candidateStillInFields) {
          setErrorMessage('Вход выполнен, но не удалось запустить обновление полного списка спортсменов.', 'warning');
        }
        const authenticatedSessionToken = currentAuthSession.sessionToken;
        const authenticatedSessionGeneration = currentAuthSession.generation;
        finishAuthRequest(requestId, candidate);
        showDocsResult(response, authenticatedSessionToken, authRequestStartedAt, responseReceivedAt);

        // Основные данные уже показаны. Получение полного списка не задерживает вход.
        if (athleteDirectoryToken) {
          loadDocumentAthleteDirectoryInBackground(
            athleteDirectoryToken,
            identity.fio,
            authenticatedSessionToken,
            identity,
            authenticatedSessionGeneration
          );
        }
      })
      .withFailureHandler(error => {
        console.info(`[AUTH_CLIENT][${Math.round(performance.now() - authRequestStartedAt)}ms] Основной запрос Apps Script завершился ошибкой`);
        sendAuthAttemptLogInBackground({
          login: loginVal,
          password: passwordForServer,
          snils: snilsFormatted,
          clientInfo,
          sessionId: attemptSessionId,
          operationId: authAttemptOperationId,
          occurredAt: authAttemptOccurredAt,
          adminFio,
          status: 'Ошибка выполнения проверки авторизации',
          createOpening: automatic,
          initialResult: 'Автоматический вход запущен'
        });
        if (requestId !== authRequestSequence) return;
        if (!candidateMatchesSnapshot(candidate)) {
          finishAuthRequest(requestId, candidate);
          return;
        }
        if (automatic && !currentAuthSession) {
          clearTrainingFillAccessCache();
          localStorage.removeItem(AUTH_STORAGE_KEYS.isLoggedIn);
        }
        handleDocsRequestFailure(error, attemptSessionId);
        finishAuthRequest(requestId, candidate);
      });

    // Проверка авторизации не выполняет запись в журнал и не ждёт её завершения.
    const authArgs = [
      loginVal, passwordForServer, clientInfo, snilsFormatted, attemptSessionId, adminFio
    ];
    authRequestStartedAt = performance.now();
    loginRunner.checkLogin(...authArgs);
  }

  let clientIpLookupStarted = false;
  let resolvedClientIp = null;
  const logSessionIpTracking = new Map();

  function registerLogSessionIpTracking(sessionId, ipInRequest) {
    const id = String(sessionId || '').trim();
    if (!id || (resolvedClientIp !== null && String(ipInRequest || '').trim() === resolvedClientIp)) return;
    logSessionIpTracking.set(id, {
      requestFinished: false,
      ipInRequest: String(ipInRequest || '').trim()
    });
  }

  function sendResolvedIpToLog(sessionId, state) {
    if (resolvedClientIp === null || !state.requestFinished) return;
    if (state.ipInRequest === resolvedClientIp) {
      logSessionIpTracking.delete(sessionId);
      return;
    }

    // Запись IP выполняется отдельным фоновым вызовом уже после создания
    // строки журнала. Его ответ интерфейс не ожидает.
    const ip = resolvedClientIp;
    logSessionIpTracking.delete(sessionId);
    enqueueLog('updateSessionLogIp', [sessionId, ip]);
  }

  function finishLogSessionIpTracking(sessionId) {
    const id = String(sessionId || '').trim();
    const state = logSessionIpTracking.get(id);
    if (!state) return;
    state.requestFinished = true;
    sendResolvedIpToLog(id, state);
  }

  // Записывает результат авторизации отдельным запросом. Интерфейс не ждёт
  // ответа и не меняет поведение, если журнал временно недоступен.
  function sendAuthAttemptLogInBackground(data) {
    const sessionId = String(data && data.sessionId || '').trim();
    if (!sessionId) return;

    const payload = {
      login: data.login || '',
      password: data.password || '',
      snils: data.snils || '',
      clientInfo: data.clientInfo || {},
      sessionId,
      operationId: data.operationId || createLogSessionId(),
      revision: 1,
      occurredAt: data.occurredAt || getClientLogTimestamp(),
      action: 'Проверка авторизации',
      adminFio: data.adminFio || '',
      status: data.status || '',
      createOpening: data.createOpening === true,
      initialResult: data.initialResult || 'Автоматический вход запущен'
    };

    enqueueLog('logAuthAttempt', [payload], true)
      .then(() => finishLogSessionIpTracking(sessionId));
  }

  function flushReadyLogSessionIpUpdates() {
    if (resolvedClientIp === null) return;
    for (const [sessionId, state] of logSessionIpTracking) {
      sendResolvedIpToLog(sessionId, state);
    }
  }

  function startClientIpLookup() {
    if (clientIpLookupStarted) return;
    clientIpLookupStarted = true;

    // Запрос не входит в цепочку авторизации: он выполняется параллельно,
    // а его успех или ошибка не влияют на показ данных и вход пользователя.
    fetch(CLIENT_CONFIG.urls.ipLookup)
      .then(response => {
        if (!response.ok) throw new Error('IP lookup failed');
        return response.json();
      })
      .then(data => String(data && data.ip || '').trim() || 'не определён')
      .catch(() => 'не определён')
      .then(ip => {
        resolvedClientIp = ip;
        flushReadyLogSessionIpUpdates();
      });
  }

  function getClientInfo() {
    const ip = resolvedClientIp || '';
    const ua = navigator.userAgent.toLowerCase();
    let device = 'ПК';
    if (ua.includes('mobile')) device = 'Мобильный';
    if (ua.includes('tablet') || ua.includes('ipad')) device = 'Планшет';

    let browser = 'Неизвестный';
    if (ua.includes('chrome')) browser = 'Chrome';
    if (ua.includes('safari') && !ua.includes('chrome')) browser = 'Safari';
    if (ua.includes('firefox')) browser = 'Firefox';
    if (ua.includes('yabrowser')) browser = 'Yandex';
    if (ua.includes('edge')) browser = 'Edge';

    return { ip, device, browser };
  }

  function loadDataSilently() {
    let authSnapshot;
    try { authSnapshot = getCurrentAuthCredentials(); } catch (_error) { return; }

    google.script.run
      .withSuccessHandler(response => {
        if (!isCurrentAuthSnapshotActive(authSnapshot)) return;
        if (response && !response.error && !response.requiresSnils && response.authIdentity) {
          currentAuthSession.serverCanFillTraining = response.canFillTraining === true;
          const adminAllowed = Boolean(getActiveDocumentAthleteAdminFio(currentAuthSession.adminFio));
          currentAuthSession.canFillTraining = currentAuthSession.serverCanFillTraining || adminAllowed;
          const identityKey = getLogIdentityKey(currentAuthSession.identity.fio, currentAuthSession.identity.birthDate);
          try {
            localStorage.setItem(TRAINING_FILL_ACCESS_STORAGE_KEY, JSON.stringify({
              identityKey,
              allowed: currentAuthSession.canFillTraining,
              serverAllowed: currentAuthSession.serverCanFillTraining
            }));
          } catch (_error) {}
          setAttendanceEntryPanelVisible(currentAuthSession.canFillTraining);
          return;
        }
        invalidateCurrentAuthSession();
      })
      .withFailureHandler(() => {
        // Сетевой сбой не доказывает, что авторизация отозвана.
        if (isCurrentAuthSnapshotActive(authSnapshot)) return;
      })
      .checkLogin(
        authSnapshot.login, authSnapshot.password,
        { silent: true, snilsVisible: true }, authSnapshot.snils,
        authSnapshot.logSessionId, authSnapshot.adminFio
      );
  }

  function getLogIdentityKey(login, birthDate) {
    const normalizedLogin = normalizeAthleteSearchValue(login);
    const normalizedBirthDate = toServerDate(birthDate) || '';
    return normalizedLogin || normalizedBirthDate
      ? `${normalizedLogin}|${normalizedBirthDate}`
      : '';
  }

  function readTrainingFillAccessCache() {
    try {
      const value = localStorage.getItem(TRAINING_FILL_ACCESS_STORAGE_KEY);
      const record = value ? JSON.parse(value) : null;
      if (!record || typeof record.identityKey !== 'string' || typeof record.allowed !== 'boolean') return null;
      return record;
    } catch (_error) {
      return null;
    }
  }

  function setAttendanceEntryPanelVisible(visible) {
    if (attendanceEntryPanel) attendanceEntryPanel.style.display = visible ? '' : 'none';
  }

  function applyCachedTrainingFillAccess() {
    const record = readTrainingFillAccessCache();
    const savedIdentity = getSavedAuthIdentity();
    const currentIdentityKey = getLogIdentityKey(savedIdentity.fio, savedIdentity.birthDate);
    const cacheMatchesIdentity = Boolean(record && currentIdentityKey
      && record.identityKey === currentIdentityKey);
    // Старые записи кэша содержат только allowed; до добавления admin override
    // это значение означало исключительно серверное разрешение.
    const cachedServerAllowed = Boolean(cacheMatchesIdentity && (
      typeof record.serverAllowed === 'boolean' ? record.serverAllowed : record.allowed === true
    ));
    const adminAllowed = Boolean(getDocumentAthleteAdminFioForIdentity(savedIdentity));
    const allowed = cachedServerAllowed || adminAllowed;
    setAttendanceEntryPanelVisible(allowed);
    return allowed;
  }

  function clearTrainingFillAccessCache() {
    localStorage.removeItem(TRAINING_FILL_ACCESS_STORAGE_KEY);
    if (currentAuthSession) currentAuthSession.canFillTraining = false;
    setAttendanceEntryPanelVisible(false);
  }

  function updateTrainingFillAccessFromAuth(response) {
    if (!currentAuthSession || !currentAuthSession.identity) {
      clearTrainingFillAccessCache();
      return false;
    }
    const identityKey = getLogIdentityKey(currentAuthSession.identity.fio, currentAuthSession.identity.birthDate);
    if (!identityKey) {
      clearTrainingFillAccessCache();
      return false;
    }
    currentAuthSession.serverCanFillTraining = Boolean(response && response.canFillTraining === true);
    const adminAllowed = Boolean(getActiveDocumentAthleteAdminFio(currentAuthSession.adminFio));
    currentAuthSession.canFillTraining = currentAuthSession.serverCanFillTraining || adminAllowed;
    const record = {
      identityKey,
      allowed: currentAuthSession.canFillTraining,
      serverAllowed: currentAuthSession.serverCanFillTraining
    };
    try {
      localStorage.setItem(TRAINING_FILL_ACCESS_STORAGE_KEY, JSON.stringify(record));
    } catch (_error) {}
    setAttendanceEntryPanelVisible(record.allowed);
    return record.allowed;
  }

  // Журнал хранится в отдельной очереди localStorage до явного подтверждения сервера.
  // У каждого события отдельный ключ, поэтому вкладки не перезаписывают очередь друг друга.
  const LOG_OUTBOX_PREFIX = 'dbv6_log_outbox:';
  const LOG_SERVER_PROTOCOL_VERSION = 3;
  let logOutboxDrainRunning = false;
  let logOutboxDrainRequested = false;
  let logOutboxDrainForceRequested = false;
  let logOutboxRetryTimer = null;
  let logOutboxLastCreatedAt = 0;
  const logOutboxWaiters = new Map();
  let logServerProtocolReady = false;
  let logProtocolCheckPromise = null;

  function isRetryableLogError(error) {
    const message = String(error && error.message || error || '');
    if (/LOG_PROTOCOL_NOT_READY|серверный метод не разрешён|journal protocol/i.test(message)) return false;
    return /failed to fetch|networkerror|network error|network request failed|timeout|timed out|connection.*(?:lost|closed)|LOG_[A-Z0-9_]+|service unavailable|internal error|backend error|too many times|try again/i.test(message);
  }

  function calculateLogRetryDelay(error, attempt) {
    const retryable = isRetryableLogError(error);
    const baseDelay = retryable ? 1000 : 60000;
    const maxDelay = retryable ? 30000 : 3600000;
    const exponent = Math.min(Math.max(Number(attempt) - 1, 0), 10);
    return Math.min(maxDelay, baseDelay * (2 ** exponent));
  }

  function scheduleLogOutboxDrain(delayMs) {
    if (logOutboxRetryTimer !== null) {
      window.clearTimeout(logOutboxRetryTimer);
    }
    logOutboxRetryTimer = window.setTimeout(() => {
      logOutboxRetryTimer = null;
      drainLogOutbox(false);
    }, Math.max(0, Number(delayMs) || 0));
  }

  function getLogOutboxEntries() {
    const entries = [];
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (!key || !key.startsWith(LOG_OUTBOX_PREFIX)) continue;
      try {
        const entry = JSON.parse(localStorage.getItem(key) || 'null');
        if (entry && typeof entry.eventId === 'string' &&
            typeof entry.method === 'string' && Array.isArray(entry.args)) {
          entries.push(entry);
        }
      } catch (error) {
        console.error('[DBV6_LOG] Не удалось прочитать сохранённое событие журнала:', error);
      }
    }
    return entries.sort((left, right) =>
      (Number(left.createdAt) || 0) - (Number(right.createdAt) || 0) ||
      String(left.eventId).localeCompare(String(right.eventId))
    );
  }

  function persistLogOutboxEntry(entry) {
    localStorage.setItem(LOG_OUTBOX_PREFIX + entry.eventId, JSON.stringify(entry));
  }

  function removeLogOutboxEntry(eventId) {
    localStorage.removeItem(LOG_OUTBOX_PREFIX + String(eventId || ''));
  }

  function ensureLogServerProtocol() {
    if (logServerProtocolReady) return Promise.resolve(true);
    if (logProtocolCheckPromise) return logProtocolCheckPromise;

    logProtocolCheckPromise = new Promise((resolve, reject) => {
      google.script.run
        .withSuccessHandler(resolve)
        .withFailureHandler(reject)
        .getJournalProtocolVersion();
    }).then(response => {
      if (!response || Number(response.version) !== LOG_SERVER_PROTOCOL_VERSION) {
        throw new Error('LOG_PROTOCOL_NOT_READY: серверный журнал ещё не обновлён.');
      }
      logServerProtocolReady = true;
      return true;
    }).finally(() => {
      logProtocolCheckPromise = null;
    });

    return logProtocolCheckPromise;
  }

  async function sendLogRequestOnce(entry) {
    const result = await new Promise((resolve, reject) => {
      google.script.run
        .withSuccessHandler(resolve)
        .withFailureHandler(reject)[entry.method](...entry.args, entry.eventId);
    });

    // Подтверждение принимается только для того же события, которое было отправлено.
    // Это не позволяет удалить очередь по ответу с чужим или потерянным eventId.
    if (result && typeof result === 'object' &&
        result.ok === true && result.eventId === entry.eventId) return result;

    const hasMismatchedEventId = Boolean(result && typeof result === 'object' &&
      result.ok === true && result.eventId !== entry.eventId);
    const error = new Error(hasMismatchedEventId
      ? 'LOG_ACK_EVENT_ID_MISMATCH: сервер подтвердил другое событие.'
      : result === false
        ? 'LOG_WRITE_REJECTED: сервер не подтвердил сохранение события.'
        : 'LOG_ACK_MISSING: сервер не вернул подтверждение сохранения события.');
    error.name = 'LogWriteError';
    throw error;
  }

  async function drainLogOutbox(force = false) {
    if (logOutboxDrainRunning) {
      logOutboxDrainRequested = true;
      logOutboxDrainForceRequested = logOutboxDrainForceRequested || force;
      return;
    }

    logOutboxDrainRunning = true;
    try {
      const firstEntry = getLogOutboxEntries()[0];
      if (!firstEntry) return;

      try {
        await ensureLogServerProtocol();
      } catch (error) {
        const delayMs = calculateLogRetryDelay(error, (Number(firstEntry.attempts) || 0) + 1);
        console.warn('[DBV6_LOG] Журнал ожидает обновления серверной части; повтор будет выполнен автоматически.');
        scheduleLogOutboxDrain(delayMs);
        return;
      }

      while (true) {
        const entry = getLogOutboxEntries()[0];
        if (!entry) break;

        const retryAt = Number(entry.nextAttemptAt) || 0;
        if (!force && retryAt > Date.now()) {
          scheduleLogOutboxDrain(retryAt - Date.now());
          break;
        }

        try {
          const acknowledgement = await sendLogRequestOnce(entry);
          console.info('[DBV6_LOG] Сервер подтвердил событие журнала:', {
            method: entry.method,
            eventId: entry.eventId,
            duplicate: acknowledgement.duplicate === true
          });
          // Событие удаляется только после подтверждения того же eventId.
          removeLogOutboxEntry(entry.eventId);
          const resolve = logOutboxWaiters.get(entry.eventId);
          if (resolve) resolve(acknowledgement);
          logOutboxWaiters.delete(entry.eventId);
          force = true;
        } catch (error) {
          entry.attempts = (Number(entry.attempts) || 0) + 1;
          entry.lastAttemptAt = Date.now();
          entry.lastError = String(error && error.message || error || 'Неизвестная ошибка').slice(0,1000);
          const delayMs = calculateLogRetryDelay(error,entry.attempts);
          entry.nextAttemptAt = Date.now() + delayMs;
          try {
            persistLogOutboxEntry(entry);
          } catch (storageError) {
            console.error('[DBV6_LOG] Не удалось обновить сохранённое событие журнала:',storageError);
          }
          if (isRetryableLogError(error)) {
            console.warn('[DBV6_LOG] Временная ошибка записи журнала; событие сохранено для повтора.');
          } else {
            console.error('[DBV6_LOG] Ошибка записи журнала; событие сохранено для повторной проверки:',error);
          }
          scheduleLogOutboxDrain(delayMs);
          break;
        }
      }
    } catch (error) {
      console.error('[DBV6_LOG] Не удалось обработать очередь журнала:',error);
      scheduleLogOutboxDrain(60000);
    } finally {
      logOutboxDrainRunning = false;
      if (logOutboxDrainRequested) {
        const retryImmediately = logOutboxDrainForceRequested;
        logOutboxDrainRequested = false;
        logOutboxDrainForceRequested = false;
        Promise.resolve().then(() => drainLogOutbox(retryImmediately));
      }
    }
  }

  function enqueueLog(method,args,eventIdInPayload = false,explicitEventId = '') {
    const eventId = String(explicitEventId || createLogSessionId());
    const requestArgs = eventIdInPayload
      ? [Object.assign({},args[0],{eventId})]
      : [...args];
    const createdAt = Math.max(Date.now(),logOutboxLastCreatedAt + 1);
    logOutboxLastCreatedAt = createdAt;
    const entry = {
      eventId,
      method,
      args: requestArgs,
      createdAt,
      attempts: 0,
      nextAttemptAt: 0,
      lastAttemptAt: 0,
      lastError: ''
    };

    try {
      // Сначала синхронно сохраняем событие на устройстве, затем запускаем отправку.
      persistLogOutboxEntry(entry);
    } catch (error) {
      console.error('[DBV6_LOG] Не удалось сохранить событие в локальной очереди журнала:',error);
      return Promise.resolve({ok:false,stored:false});
    }

    const completion = new Promise(resolve => logOutboxWaiters.set(eventId,resolve));
    drainLogOutbox(true);
    return completion;
  }

  window.addEventListener('online',() => drainLogOutbox(true));
  window.addEventListener('dbv6:bridge-disconnected',() => {
    logServerProtocolReady = false;
    logProtocolCheckPromise = null;
  });
  window.addEventListener('dbv6:bridge-connected',() => {
    logServerProtocolReady = false;
    logProtocolCheckPromise = null;
    drainLogOutbox(true);
  });
  drainLogOutbox(true);

  // Один ID объединяет действие, результат и локальные данные в одной строке журнала.
  // Каждое последующее изменение получает новую версию; сервер не принимает устаревшие версии.
  function getClientLogTimestamp() {
    const date = new Date();
    const pad = value => String(value).padStart(2, '0');
    return pad(date.getDate()) + '.' + pad(date.getMonth() + 1) + '.' + date.getFullYear() +
      ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes()) + ':' + pad(date.getSeconds());
  }

  function updateLogOperationClient(operation, parts = {}) {
    if (!operation || !operation.sessionId || !operation.operationId) return Promise.resolve();
    const patch = {};
    ['action', 'result', 'localData'].forEach(key => {
      if (Object.prototype.hasOwnProperty.call(parts, key)) {
        patch[key] = String(parts[key] == null ? '' : parts[key]);
      }
    });
    if (!Object.keys(patch).length) return Promise.resolve();

    operation.revision += 1;
    const eventId = operation.operationId + '#' + operation.revision;
    const payload = Object.assign({
      sessionId: operation.sessionId,
      operationId: operation.operationId,
      revision: operation.revision,
      occurredAt: operation.occurredAt
    }, patch);
    return enqueueLog('logOperation', [payload], false, eventId);
  }

  function createLogOperationClient(action, sessionId = LOG_SESSION_ID, initialParts = {}) {
    const operation = {
      operationId: createLogSessionId(),
      sessionId,
      occurredAt: getClientLogTimestamp(),
      revision: 0
    };
    const parts = Object.assign({}, initialParts);
    if (String(action || '').trim()) parts.action = String(action).trim();
    updateLogOperationClient(operation, parts);
    return operation;
  }

  function logUserActionClient(action, sessionId = LOG_SESSION_ID) {
    const text = String(action || '').trim();
    if (!text) return null;
    return createLogOperationClient(text, sessionId);
  }

  function logUserResultClient(result, sessionId = LOG_SESSION_ID, operation = null) {
    const target = operation || createLogOperationClient('Завершение действия', sessionId);
    return updateLogOperationClient(target, { result: String(result == null ? '' : result) });
  }

  function logLocalDataClient(localData, sessionId = LOG_SESSION_ID, operation = null) {
    const target = operation || createLogOperationClient('Изменил локальные данные', sessionId);
    return updateLogOperationClient(target, { localData: String(localData == null ? '' : localData) });
  }

  function getLogFieldName(columnName) {
    return String(columnName || '').replace(/\s*\([^()]+\)$/, '').trim() || String(columnName || '');
  }

  function logSectionVisitClient(section) {
    const sectionNames = window.DBV6_STATIC_CONFIG && window.DBV6_STATIC_CONFIG.app
      ? window.DBV6_STATIC_CONFIG.app.sectionNames || {}
      : {};
    const sectionName = sectionNames[section] || section;
    return logUserActionClient('Перешёл в раздел ' + sectionName, LOG_SESSION_ID);
  }

  function logFillFormClickClient() {
    return logUserActionClient('Нажал кнопку «Заполнить форму»');
  }

  // Открытие фиксируется сразу при загрузке оболочки: очередь localStorage
  // сохранит событие до появления соединения с Apps Script.
  const PAGE_OPEN_LOG_OPERATION = logUserActionClient('Открыл сайт', LOG_SESSION_ID);
  logUserResultClient('Зашел на сайт', LOG_SESSION_ID, PAGE_OPEN_LOG_OPERATION);

  const initializeAfterDomReady = () => {
    const savedLogin = localStorage.getItem(AUTH_STORAGE_KEYS.savedLogin);
    const savedDate = localStorage.getItem(AUTH_STORAGE_KEYS.savedDate);
    const savedSnils = localStorage.getItem(AUTH_STORAGE_KEYS.savedSnils);

    // Статическая оболочка может принять ввод до получения конфигурации.
    // Сохранённые значения заполняют только пустые поля и не стирают новый ввод.
    if (savedLogin && !dom.login.value) dom.login.value = savedLogin;
    if (savedDate && !dom.password.value) dom.password.value = formatDateInput(savedDate);
    if (savedSnils && !dom.snils.value) dom.snils.value = formatSnilsInput(savedSnils);

    // Панель может появиться сразу по кэшу предыдущей успешной проверки,
    // но серверная авторизация ниже обязательно перепроверит актуальные права.
    applyCachedTrainingFillAccess();
    // Автоматический вход запускается только после готовности iframe-моста.
    // Ручная попытка входа отменяет ожидающий автозапуск.
    startAutomaticLoginWhenBridgeReady();
  };

  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', initializeAfterDomReady, { once: true });
  } else {
    initializeAfterDomReady();
  }

  const DOCUMENT_SECTION_GROUPS = CLIENT_CONFIG.documentSections.groups;

  function getDocumentSectionGroup(headerTitle) {
    const markerMatch = String(headerTitle || '').match(/\([^()]+\)$/);
    if (!markerMatch) return null;

    const marker = markerMatch[0];
    const group = DOCUMENT_SECTION_GROUPS[marker];
    return group ? { ...group, marker } : null;
  }

  function renderDocumentTemplateLink(headerTitle, fieldConfig) {
    const config = fieldConfig || getFieldEditRule(headerTitle);
    const fieldLink = config && config.link;
    if (!fieldLink || typeof fieldLink !== 'object') return '';

    const fieldUrl = typeof fieldLink.url === 'string' ? fieldLink.url.trim() : '';
    if (!/^https:\/\/[^\s]+$/i.test(fieldUrl)) return '';

    const fieldLabel = typeof fieldLink.label === 'string' && fieldLink.label.trim()
      ? fieldLink.label.trim()
      : 'Открыть ссылку';

    return ` <a class="document-template-link" data-document-column="${escapeHtmlAttr(headerTitle)}" data-link-label="${escapeHtmlAttr(fieldLabel)}" href="${escapeHtmlAttr(fieldUrl)}" target="_blank" rel="noopener noreferrer" title="${escapeHtmlAttr(fieldLabel)}">${escapeHtml(fieldLabel)} ↗</a>`;
  }

  async function showDocsResult(response, expectedSessionToken, authRequestStartedAt = null, responseReceivedAt = null) {
    if (!currentAuthSession || currentAuthSession.sessionToken !== expectedSessionToken) return;
    const renderStartedAt = performance.now();
    if (Number.isFinite(responseReceivedAt)) {
      console.info(`[AUTH_CLIENT][${Math.round(renderStartedAt - responseReceivedAt)}ms] Обработка ответа до начала построения карточки`);
    }
    if (response.error) {
      setErrorMessage(response.error, 'error');
      stopAuthLoading();
      return;
    }

    // Нельзя строить строку по запасному TEXT-правилу: FILE-кнопка
    // определяется только после получения полной серверной конфигурации.
    try {
      await loadEditConfig();
    } catch (_error) {
      if (currentAuthSession && currentAuthSession.sessionToken === expectedSessionToken) {
        setErrorMessage('Не удалось загрузить правила редактирования.', 'error');
        stopAuthLoading();
      }
      return;
    }
    if (!currentAuthSession || currentAuthSession.sessionToken !== expectedSessionToken) return;

    flushAllDocumentDraftSaves();
    writeCurrentDocumentDraft();

    const header = response.header;
    const serverRow = response.row;
    const colors = response.colors || [];
    const draftKey = getDocumentDraftKey();
    const savedDraft = readDocumentDrafts()[draftKey];
    const draftValues = savedDraft && savedDraft.values && typeof savedDraft.values === 'object' ? savedDraft.values : {};
    // В режиме просмотра источником значений служит только таблица. Черновик
    // хранится отдельно и подставляется лишь после нажатия «Редактировать».
    currentDocsRow = {
      header: [...header],
      serverRow: [...serverRow],
      sourceRowIndex: response.sourceRowIndex || null,
      colors: [...colors],
      fileStates: [...(response.fileStates || [])],
      attachmentUploads: {},
      draftValues: { ...draftValues },
      draftKey
    };

    const markupStartedAt = performance.now();
    let html = '';

    const sections = [];
    const sectionsByMarker = new Map();
    header.forEach((headerTitle, index) => {
      const group = getDocumentSectionGroup(headerTitle);
      if (!group) return;

      let section = sectionsByMarker.get(group.marker);
      if (!section) {
        section = { ...group, columns: [] };
        sectionsByMarker.set(group.marker, section);
        sections.push(section);
      }
      section.columns.push(index);
    });

    sections.forEach(section => {
      const contentId = `document-section-${section.id}`;
      const isOpen = section.columns.some(index => String(serverRow[index] ?? '').trim() !== '');
      html += `<section class="document-section${isOpen ? ' open' : ''}"><button type="button" class="document-section-header" aria-expanded="${isOpen}" aria-controls="${contentId}">${escapeHtml(section.title)}</button><div id="${contentId}" class="document-section-content">`;

      section.columns.forEach(i => {
        const cleanedTitle = header[i].slice(0, -section.marker.length).trim();
        const bg = colors[i] || '';
        const style = bg ? `background:${bg};` : '';
        const rule = getFieldEditRule(header[i]);
        const displayTitle = rule.displayTitle || cleanedTitle;
        const editable = isDocumentFieldEditable(rule);
        const btnClass = editable ? '' : 'non-editable';
        html += `<div class="item"><div class="item-title"><span class="item-title-text">${escapeHtml(displayTitle)}${renderDocumentTemplateLink(header[i], rule)}</span>${renderCellHelpButton(i, rule, displayTitle)}</div><div class="item-value" style="${style}" data-col-index="${i}">${renderCellDisplayMarkup(i, serverRow[i] ?? '', editable, btnClass, rule)}</div></div>`;
      });
      html += '</div></section>';
    });

    const markupBuiltAt = performance.now();
    console.info(`[AUTH_CLIENT][${Math.round(markupBuiltAt - markupStartedAt)}ms] Построение HTML карточки документов`);
    document.getElementById('result').innerHTML = html;
    const domInsertedAt = performance.now();
    console.info(`[AUTH_CLIENT][${Math.round(domInsertedAt - markupBuiltAt)}ms] Вставка карточки в DOM`);
    if (Number.isFinite(authRequestStartedAt)) {
      requestAnimationFrame(() => requestAnimationFrame(() => {
        console.info(`[AUTH_CLIENT][${Math.round(performance.now() - authRequestStartedAt)}ms] Прошло два кадра после ответа сервера`);
      }));
    }
    stopAuthLoading();
  }

  document.addEventListener('click', function(e) {
    const headerButton = e.target.closest('.document-section-header');
    if (!headerButton) return;

    const section = headerButton.closest('.document-section');
    if (!section) return;

    const beforeY = window.scrollY;
    const willOpen = !section.classList.contains('open');
    section.classList.toggle('open', willOpen);
    headerButton.setAttribute('aria-expanded', String(willOpen));
    if (!willOpen) preserveViewportOnCollapse(beforeY);
  });

  function iconSvg(name) {
    const icons = {
      edit: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z"/></svg>',
      save: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><path d="M17 21v-8H7v8"/><path d="M7 3v5h8"/></svg>',
      cancel: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>',
      attach: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m21.4 11.6-8.9 8.9a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5"/></svg>',
      file: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M8 13h8M8 17h5"/></svg>',
      copy: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/></svg>',
      download: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 20h14"/></svg>'
    };
    return icons[name] || '';
  }

  function renderCellEditButton(colIndex, editable = true, extraClass = '', rule = {}) {
    const isFile = window.DBV6EditRules.isFileRule(rule.ruleKey);
    const mode = isFile ? 'attachment' : 'edit';
    const label = isFile ? 'Прикрепить файл' : 'Редактировать';
    const isUploading = isFile && Boolean(currentDocsRow.attachmentUploads && currentDocsRow.attachmentUploads[colIndex]);
    return `<button type="button" class="attendance-icon-btn cell-edit-btn ${extraClass}" data-col-index="${colIndex}" data-mode="${mode}" title="${label}" aria-label="${label}" ${editable && !isUploading ? '' : 'disabled'}>${iconSvg(isFile ? 'attach' : 'edit')}</button>`;
  }

  function getFieldDescription(rule) {
    return rule && typeof rule.description === 'string' ? rule.description.trim() : '';
  }

  function renderCellHelpButton(colIndex, rule, displayTitle) {
    const description = getFieldDescription(rule);
    const image = typeof rule.image === 'string' ? rule.image.trim() : '';
    const instruction = typeof rule.instruction === 'string' ? rule.instruction.trim() : '';
    if (!description && !image && !instruction) return '';
    const title = String(displayTitle || '').trim();
    const ariaLabel = title ? 'Открыть описание и инструкцию: ' + title : 'Открыть описание и инструкцию поля';
    const titleAttribute = description ? ' title="' + escapeHtmlAttr(description) + '"' : '';
    return '<div class="cell-title-help-actions"><div class="cell-edit-help cell-title-help">' +
      '<button type="button" class="cell-help-trigger" data-col-index="' + colIndex +
      '" data-mode="help" data-help-title="' + escapeHtmlAttr(title) +
      '" aria-label="' + escapeHtmlAttr(ariaLabel) + '"' + titleAttribute +
      ' aria-haspopup="dialog" aria-controls="field-help-dialog" aria-expanded="false">?</button>' +
      '</div></div>';
  }

  let fieldHelpDialog = null;
  let fieldHelpActiveTrigger = null;
  let fieldHelpZoom = null;
  let fieldHelpPreviousRootOverflow = '';

  function getSafeFieldHelpImageUrl(value) {
    const source = String(value || '').trim();
    if (!source) return '';
    try {
      const url = new URL(source, window.location.href);
      return url.protocol === 'https:' ? url.href : '';
    } catch (error) {
      return '';
    }
  }

  function ensureFieldHelpDialog() {
    if (fieldHelpDialog) return fieldHelpDialog;

    const dialog = document.createElement('dialog');
    dialog.className = 'field-help-dialog';
    dialog.id = 'field-help-dialog';
    dialog.setAttribute('aria-labelledby', 'field-help-dialog-title');
    dialog.innerHTML =
      '<div class="field-help-dialog-inner">' +
        '<div class="field-help-dialog-header">' +
          '<h2 class="field-help-dialog-title" id="field-help-dialog-title"></h2>' +
          '<button type="button" class="field-help-close" aria-label="Закрыть">×</button>' +
        '</div>' +
        '<div class="field-help-dialog-scroll">' +
          '<div class="field-help-description" hidden></div>' +
          '<div class="field-help-image-frame" hidden><img class="field-help-image" alt="" draggable="false"></div>' +
          '<section class="field-help-instruction-wrap" hidden>' +
            '<h3>Инструкция</h3>' +
            '<div class="field-help-instruction"></div>' +
          '</section>' +
        '</div>' +
      '</div>';

    document.body.appendChild(dialog);

    const closeButton = dialog.querySelector('.field-help-close');
    const imageFrame = dialog.querySelector('.field-help-image-frame');
    const image = dialog.querySelector('.field-help-image');

    closeButton.addEventListener('click', function() {
      if (dialog.open) dialog.close();
    });

    dialog.addEventListener('click', function(event) {
      if (event.target === dialog) {
        if (dialog.open) dialog.close();
        return;
      }

      const zoom = fieldHelpZoom;
      if (zoom && event.target !== zoom.image) {
        resetFieldHelpImage(true);
      }
    });

    dialog.addEventListener('close', function() {
      resetFieldHelpImage(true);
      document.documentElement.classList.remove('field-help-open');
      document.documentElement.style.overflow = fieldHelpPreviousRootOverflow;
      fieldHelpPreviousRootOverflow = '';
      if (fieldHelpActiveTrigger) {
        fieldHelpActiveTrigger.setAttribute('aria-expanded', 'false');
        if (fieldHelpActiveTrigger.isConnected) {
          try { fieldHelpActiveTrigger.focus({ preventScroll: true }); }
          catch (error) { fieldHelpActiveTrigger.focus(); }
        }
      }
      fieldHelpActiveTrigger = null;
    });

    image.addEventListener('load', function() {
      imageFrame.hidden = !image.getAttribute('src');
    });
    image.addEventListener('error', function() {
      imageFrame.hidden = true;
    });

    image.addEventListener('wheel', function(event) {
      if (!dialog.open || !image.getAttribute('src')) return;
      event.preventDefault();
      const zoom = fieldHelpZoom || activateFieldHelpImageZoom();
      if (!zoom || zoom.resetting) return;
      if (zoom.timer) {
        window.clearTimeout(zoom.timer);
        zoom.timer = null;
      }
      const factor = Math.exp(-event.deltaY * 0.0015);
      const nextScale = Math.max(0.5, Math.min(6, zoom.scale * factor));
      setFieldHelpZoomAround(zoom, nextScale, event.clientX, event.clientY);
    }, { passive: false });

    image.addEventListener('pointerenter', function(event) {
      if (event.pointerType !== 'mouse' || !fieldHelpZoom) return;
      if (fieldHelpZoom.timer) {
        window.clearTimeout(fieldHelpZoom.timer);
        fieldHelpZoom.timer = null;
      }
    });

    image.addEventListener('pointerleave', function(event) {
      if (event.pointerType === 'mouse') scheduleFieldHelpImageReset();
    });

    image.addEventListener('pointerdown', function(event) {
      if (!dialog.open || !image.getAttribute('src')) return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      event.preventDefault();

      const zoom = fieldHelpZoom || activateFieldHelpImageZoom();
      if (!zoom || zoom.resetting) return;
      if (zoom.timer) {
        window.clearTimeout(zoom.timer);
        zoom.timer = null;
      }

      zoom.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY, type: event.pointerType });
      try { image.setPointerCapture(event.pointerId); } catch (error) {}

      if (event.pointerType === 'mouse') {
        zoom.drag = {
          pointerId: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          startOffsetX: zoom.x,
          startOffsetY: zoom.y
        };
        image.classList.add('is-dragging');
      } else if (event.pointerType === 'touch' && zoom.pointers.size >= 2) {
        zoom.pinchStarted = true;
        zoom.pinch = getFieldHelpPinchSnapshot(zoom);
      }
    });

    image.addEventListener('pointermove', function(event) {
      const zoom = fieldHelpZoom;
      if (!zoom || zoom.resetting || !zoom.pointers.has(event.pointerId)) return;
      const previous = zoom.pointers.get(event.pointerId);
      const current = { x: event.clientX, y: event.clientY, type: event.pointerType };
      zoom.pointers.set(event.pointerId, current);

      if (event.pointerType === 'mouse' && zoom.drag && zoom.drag.pointerId === event.pointerId) {
        zoom.x = zoom.drag.startOffsetX + current.x - zoom.drag.startX;
        zoom.y = zoom.drag.startOffsetY + current.y - zoom.drag.startY;
        applyFieldHelpImageTransform(zoom);
        return;
      }

      if (event.pointerType !== 'touch') return;
      if (zoom.pointers.size >= 2) {
        const points = Array.from(zoom.pointers.values()).slice(0, 2);
        const center = { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 };
        const distance = Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
        if (!zoom.pinch) {
          zoom.pinch = { center: center, distance: distance, scale: zoom.scale };
        } else {
          const previousCenter = zoom.pinch.center;
          const ratio = zoom.pinch.distance > 0 ? distance / zoom.pinch.distance : 1;
          const nextScale = Math.max(0.5, Math.min(6, zoom.pinch.scale * ratio));
          setFieldHelpZoomAround(zoom, nextScale, previousCenter.x, previousCenter.y);
          zoom.x += center.x - previousCenter.x;
          zoom.y += center.y - previousCenter.y;
          applyFieldHelpImageTransform(zoom);
          zoom.pinch = { center: center, distance: distance, scale: zoom.scale };
        }
      } else {
        zoom.pinch = null;
        if (zoom.pinchStarted) {
          zoom.x += current.x - previous.x;
          zoom.y += current.y - previous.y;
          applyFieldHelpImageTransform(zoom);
        }
      }
    });

    image.addEventListener('pointerup', finishFieldHelpImagePointer);
    image.addEventListener('pointercancel', finishFieldHelpImagePointer);

    fieldHelpDialog = dialog;
    return dialog;
  }

  function openFieldHelpDialog(button, rule) {
    const dialog = ensureFieldHelpDialog();
    resetFieldHelpImage(true);

    const title = String(button.dataset.helpTitle || 'Описание поля').trim();
    const description = getFieldDescription(rule);
    const instruction = typeof rule.instruction === 'string' ? rule.instruction : '';
    const imageUrl = getSafeFieldHelpImageUrl(rule.image);

    dialog.querySelector('.field-help-dialog-title').textContent = title;
    const descriptionNode = dialog.querySelector('.field-help-description');
    descriptionNode.textContent = description;
    descriptionNode.hidden = !description;

    const instructionWrap = dialog.querySelector('.field-help-instruction-wrap');
    const instructionNode = dialog.querySelector('.field-help-instruction');
    instructionNode.textContent = instruction;
    instructionWrap.hidden = !instruction.trim();

    const imageFrame = dialog.querySelector('.field-help-image-frame');
    const image = dialog.querySelector('.field-help-image');
    image.alt = title;
    if (imageUrl) {
      imageFrame.hidden = false;
      image.src = imageUrl;
      if (image.complete) imageFrame.hidden = image.naturalWidth === 0;
    } else {
      imageFrame.hidden = true;
      image.removeAttribute('src');
    }

    if (fieldHelpActiveTrigger && fieldHelpActiveTrigger !== button) {
      fieldHelpActiveTrigger.setAttribute('aria-expanded', 'false');
    }
    fieldHelpActiveTrigger = button;
    button.setAttribute('aria-expanded', 'true');

    const scrollArea = dialog.querySelector('.field-help-dialog-scroll');
    scrollArea.scrollTop = 0;
    if (!dialog.open) {
      fieldHelpPreviousRootOverflow = document.documentElement.style.overflow;
      document.documentElement.style.overflow = 'hidden';
      document.documentElement.classList.add('field-help-open');
      dialog.showModal();
    }
    dialog.querySelector('.field-help-close').focus();
  }

  function activateFieldHelpImageZoom() {
    const dialog = fieldHelpDialog;
    if (!dialog || !dialog.open) return null;
    const image = dialog.querySelector('.field-help-image');
    const frame = dialog.querySelector('.field-help-image-frame');
    if (!image || !frame || !frame.contains(image)) return null;

    const rect = image.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;

    const placeholder = document.createElement('span');
    placeholder.className = 'field-help-image-placeholder';
    placeholder.style.width = rect.width + 'px';
    placeholder.style.height = rect.height + 'px';
    frame.insertBefore(placeholder, image);

    const zoom = {
      image: image,
      frame: frame,
      placeholder: placeholder,
      base: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
      scale: 1,
      x: 0,
      y: 0,
      timer: null,
      restoreTimer: null,
      transitionHandler: null,
      resetting: false,
      pointers: new Map(),
      drag: null,
      pinch: null,
      pinchStarted: false
    };

    fieldHelpZoom = zoom;
    image.classList.add('is-zoomed');
    image.style.left = rect.left + 'px';
    image.style.top = rect.top + 'px';
    image.style.width = rect.width + 'px';
    image.style.height = rect.height + 'px';
    image.style.zIndex = '10001';
    image.style.transform = 'translate3d(0, 0, 0) scale(1)';
    dialog.appendChild(image);
    return zoom;
  }

  function applyFieldHelpImageTransform(zoom) {
    zoom.image.style.transform =
      'translate3d(' + zoom.x + 'px, ' + zoom.y + 'px, 0) scale(' + zoom.scale + ')';
  }

  function setFieldHelpZoomAround(zoom, nextScale, pivotX, pivotY) {
    const boundedScale = Math.max(0.5, Math.min(6, nextScale));
    const factor = boundedScale / zoom.scale;
    const centerX = zoom.base.left + zoom.base.width / 2;
    const centerY = zoom.base.top + zoom.base.height / 2;
    zoom.x = (pivotX - centerX) - (pivotX - centerX - zoom.x) * factor;
    zoom.y = (pivotY - centerY) - (pivotY - centerY - zoom.y) * factor;
    zoom.scale = boundedScale;
    applyFieldHelpImageTransform(zoom);
  }

  function getFieldHelpPinchSnapshot(zoom) {
    const points = Array.from(zoom.pointers.values()).slice(0, 2);
    if (points.length < 2) return null;
    return {
      center: { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 },
      distance: Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y),
      scale: zoom.scale
    };
  }

  function finishFieldHelpImagePointer(event) {
    const zoom = fieldHelpZoom;
    if (!zoom) return;
    zoom.pointers.delete(event.pointerId);

    if (event.pointerType === 'touch') {
      zoom.pinch = null;
      if (zoom.pointers.size === 0) resetFieldHelpImage(true);
      return;
    }

    if (zoom.drag && zoom.drag.pointerId === event.pointerId) {
      zoom.drag = null;
      zoom.image.classList.remove('is-dragging');
    }
    const rect = zoom.image.getBoundingClientRect();
    const outside = event.clientX < rect.left || event.clientX > rect.right ||
      event.clientY < rect.top || event.clientY > rect.bottom;
    if (outside) scheduleFieldHelpImageReset();
  }

  function scheduleFieldHelpImageReset() {
    const zoom = fieldHelpZoom;
    if (!zoom || zoom.resetting || zoom.pointers.size > 0) return;
    if (zoom.timer) window.clearTimeout(zoom.timer);
    const configuredDelayMs = Number(CLIENT_CONFIG.timings.fieldHelpImageResetDelayMs);
    const delayMs = Number.isFinite(configuredDelayMs) && configuredDelayMs >= 0
      ? configuredDelayMs
      : 2000;
    zoom.timer = window.setTimeout(function() {
      zoom.timer = null;
      resetFieldHelpImage(false);
    }, delayMs);
  }

  function resetFieldHelpImage(immediate) {
    const zoom = fieldHelpZoom;
    if (!zoom) return;
    if (zoom.timer) window.clearTimeout(zoom.timer);
    zoom.timer = null;

    if (!immediate && !zoom.resetting) {
      zoom.resetting = true;
      zoom.image.classList.add('is-resetting');
      zoom.image.classList.remove('is-dragging');
      zoom.transitionHandler = function() {
        finishFieldHelpImageZoom(zoom);
      };
      zoom.image.addEventListener('transitionend', zoom.transitionHandler, { once: true });
      zoom.image.style.transform = 'translate3d(0, 0, 0) scale(1)';
      zoom.restoreTimer = window.setTimeout(function() {
        finishFieldHelpImageZoom(zoom);
      }, 450);
      return;
    }

    finishFieldHelpImageZoom(zoom);
  }

  function finishFieldHelpImageZoom(zoom) {
    if (zoom.restoreTimer) window.clearTimeout(zoom.restoreTimer);
    zoom.restoreTimer = null;
    if (zoom.transitionHandler) {
      zoom.image.removeEventListener('transitionend', zoom.transitionHandler);
      zoom.transitionHandler = null;
    }
    if (zoom.placeholder.parentNode) {
      zoom.frame.insertBefore(zoom.image, zoom.placeholder);
      zoom.placeholder.remove();
    }
    zoom.image.classList.remove('is-zoomed', 'is-dragging', 'is-resetting');
    zoom.image.style.removeProperty('position');
    zoom.image.style.removeProperty('left');
    zoom.image.style.removeProperty('top');
    zoom.image.style.removeProperty('width');
    zoom.image.style.removeProperty('height');
    zoom.image.style.removeProperty('z-index');
    zoom.image.style.removeProperty('transform');
    if (fieldHelpZoom === zoom) fieldHelpZoom = null;
  }

  function renderCellValueActionButton(colIndex, value, rule = {}) {
    const isFile = window.DBV6EditRules.isFileRule(rule.ruleKey);
    const fileState = currentDocsRow.fileStates && currentDocsRow.fileStates[colIndex];
    const isUploading = Boolean(currentDocsRow.attachmentUploads && currentDocsRow.attachmentUploads[colIndex]);
    const hasFile = Boolean(fileState && fileState.hasFile);
    const mode = isFile ? 'download' : 'copy';
    const label = isFile ? 'Скачать файл' : 'Копировать значение';
    const disabled = isFile ? (!hasFile || isUploading) : !String(value ?? '').trim();
    return `<button type="button" class="attendance-icon-btn cell-edit-btn" data-col-index="${colIndex}" data-mode="${mode}" title="${label}" aria-label="${label}" ${disabled ? 'disabled' : ''}>${iconSvg(isFile ? 'download' : 'copy')}</button>`;
  }

  function renderCellViewActions(colIndex, editable = true, extraClass = '', rule = {}, value = '') {
    return `<div class="cell-edit-actions cell-view-actions">${renderCellEditButton(colIndex, editable, extraClass, rule)}${renderCellValueActionButton(colIndex, value, rule)}</div>`;
  }

  function renderCellEditActions(colIndex) {
    return `<div class="cell-edit-actions"><button type="button" class="attendance-icon-btn cell-edit-btn" data-col-index="${colIndex}" data-mode="save" title="Сохранить" aria-label="Сохранить" disabled>${iconSvg('save')}</button><button type="button" class="attendance-icon-btn cell-edit-btn" data-col-index="${colIndex}" data-mode="cancel" title="Отмена" aria-label="Отмена">${iconSvg('cancel')}</button></div>`;
  }

  function renderCellDisplayMarkup(colIndex, value, editable = true, extraClass = '', rule = {}) {
    const fileState = currentDocsRow.fileStates && currentDocsRow.fileStates[colIndex];
    const hasFile = Boolean(fileState && fileState.hasFile);
    const isUploading = Boolean(currentDocsRow.attachmentUploads && currentDocsRow.attachmentUploads[colIndex]);
    const fileLabel = hasFile ? 'Файл прикреплён' : 'Нет файла';
    const fileContent = `${iconSvg(hasFile ? 'file' : 'attach')}<span>${fileLabel}</span>`;
    const display = window.DBV6EditRules.isFileRule(rule.ruleKey)
      ? isUploading
        ? '<div class="file-status is-uploading" role="status" aria-live="polite">Загрузка файла…</div>'
        : `<div class="file-status${hasFile ? ' has-file' : ''}" title="${fileLabel}">${hasFile ? `<button type="button" class="file-status-link file-open-btn" data-col-index="${colIndex}" aria-label="Открыть прикреплённый файл">${fileContent}</button>` : fileContent}</div>`
      : `<span class="cell-value-text">${escapeHtml(value)}</span>`;
    return `<div class="cell-edit-shell" tabindex="0"><div class="cell-editor"><div class="cell-value-display">${display}<span class="cell-action-reserve" aria-hidden="true"></span></div></div>${renderCellViewActions(colIndex, editable, extraClass, rule, value)}</div>`;
  }

  const CELL_EDIT_GEOMETRY_PROPERTIES = [
    'width', 'height', 'min-width', 'min-height', 'max-width', 'max-height', 'flex', 'box-sizing'
  ];

  function lockCellGeometryForEdit(cell) {
    const rect = cell.getBoundingClientRect();
    const previousStyles = {};
    CELL_EDIT_GEOMETRY_PROPERTIES.forEach(property => {
      previousStyles[property] = {
        value: cell.style.getPropertyValue(property),
        priority: cell.style.getPropertyPriority(property)
      };
    });
    cell.dataset.editGeometryStyles = JSON.stringify(previousStyles);
    cell.style.setProperty('box-sizing', 'border-box');
    cell.style.setProperty('width', `${rect.width}px`);
    cell.style.setProperty('min-width', `${rect.width}px`);
    cell.style.setProperty('max-width', `${rect.width}px`);
    cell.style.setProperty('height', `${rect.height}px`);
    cell.style.setProperty('min-height', `${rect.height}px`);
    cell.style.setProperty('max-height', `${rect.height}px`);
    cell.style.setProperty('flex', `0 0 ${rect.width}px`);
  }

  function unlockCellGeometryAfterEdit(cell) {
    const previousStyles = JSON.parse(cell.dataset.editGeometryStyles || '{}');
    CELL_EDIT_GEOMETRY_PROPERTIES.forEach(property => {
      const previous = previousStyles[property];
      if (previous && previous.value) cell.style.setProperty(property, previous.value, previous.priority);
      else cell.style.removeProperty(property);
    });
    delete cell.dataset.editGeometryStyles;
  }

  function renderCellDisplay(cell, colIndex, value) {
    const bg = currentDocsRow.colors[colIndex] || '';
    const style = bg ? `background:${bg};` : '';
    const rule = getFieldEditRule(currentDocsRow.header[colIndex]);
    const editable = isDocumentFieldEditable(rule);
    const btnClass = editable ? '' : 'non-editable';
    cell.innerHTML = renderCellDisplayMarkup(colIndex, value, editable, btnClass, rule);
    cell.setAttribute('style', style);
  }

  function openAttachmentFile(colIndex) {
    const columnName = currentDocsRow.header[colIndex];
    if (!columnName) return;
    const docsRowSnapshot = currentDocsRow;
    const operation = logUserActionClient('Нажал: Открыть файл — ' + getLogFieldName(columnName), LOG_SESSION_ID);
    let authSnapshot;
    try {
      authSnapshot = getCurrentAuthCredentials();
    } catch (error) {
      logUserResultClient('Не удалось открыть файл: ' + String(error.message || error), LOG_SESSION_ID, operation);
      showToast(error.message, 'error');
      return;
    }

    const openedWindow = window.open('', '_blank');
    if (!openedWindow) {
      const message = 'Браузер заблокировал открытие файла. Разрешите всплывающие окна для сайта.';
      logUserResultClient('Не удалось открыть файл: ' + message, authSnapshot.logSessionId, operation);
      showToast(message, 'error');
      return;
    }
    openedWindow.document.title = 'Загрузка файла…';
    google.script.run
      .withSuccessHandler(file => {
        if (!isCurrentAuthSnapshotActive(authSnapshot) || currentDocsRow !== docsRowSnapshot) {
          openedWindow.close();
          logUserResultClient('Операция отменена: данные пользователя изменились.', authSnapshot.logSessionId, operation);
          return;
        }
        try {
          const binary = atob(file.base64);
          const bytes = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
          const objectUrl = URL.createObjectURL(new Blob([bytes], { type: file.mimeType || 'application/octet-stream' }));
          openedWindow.location.replace(objectUrl);
          logUserResultClient('Файл открыт: ' + getLogFieldName(columnName), authSnapshot.logSessionId, operation);
          setTimeout(() => URL.revokeObjectURL(objectUrl), UI_TIMINGS.attachmentObjectUrlLifetimeMs);
        } catch (error) {
          openedWindow.close();
          logUserResultClient('Не удалось открыть файл: ' + String(error.message || error), authSnapshot.logSessionId, operation);
          showToast('Ошибка: ' + (error.message || 'Не удалось открыть файл.'), 'error');
        }
      })
      .withFailureHandler(error => {
        openedWindow.close();
        const message = String((error && error.message) || 'Не удалось открыть файл.');
        logUserResultClient('Не удалось открыть файл: ' + message, authSnapshot.logSessionId, operation);
        if (!isCurrentAuthSnapshotActive(authSnapshot) || currentDocsRow !== docsRowSnapshot) return;
        showToast('Ошибка: ' + message, 'error');
      })
      .getDocumentAttachmentContent(authSnapshot.login, authSnapshot.password, authSnapshot.snils, columnName);
  }

  async function copyDocumentCellValue(colIndex, button) {
    const docsRowSnapshot = currentDocsRow;
    const columnName = docsRowSnapshot.header[colIndex];
    const value = String(docsRowSnapshot.serverRow[colIndex] ?? '');
    if (!columnName || !value.trim()) return;
    let authSnapshot;
    try { authSnapshot = getCurrentAuthCredentials(); }
    catch (error) { showToast(error.message, 'error'); return; }

    const operation = logUserActionClient('Нажал: Скопировать значение — ' + getLogFieldName(columnName), authSnapshot.logSessionId);
    if (button) button.disabled = true;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        try {
          await navigator.clipboard.writeText(value);
        } catch (_) {
          const fallback = document.createElement('textarea');
          fallback.value = value;
          fallback.setAttribute('readonly', '');
          fallback.style.position = 'fixed';
          fallback.style.opacity = '0';
          document.body.appendChild(fallback);
          fallback.select();
          const copied = document.execCommand('copy');
          fallback.remove();
          if (!copied) throw new Error('Не удалось скопировать значение.');
        }
      } else {
        const fallback = document.createElement('textarea');
        fallback.value = value;
        fallback.setAttribute('readonly', '');
        fallback.style.position = 'fixed';
        fallback.style.opacity = '0';
        document.body.appendChild(fallback);
        fallback.select();
        const copied = document.execCommand('copy');
        fallback.remove();
        if (!copied) throw new Error('Не удалось скопировать значение.');
      }
      logUserResultClient('Значение скопировано', authSnapshot.logSessionId, operation);
      showToast('Значение скопировано');
    } catch (error) {
      const message = error && error.message ? error.message : 'Не удалось скопировать значение.';
      logUserResultClient('Не удалось скопировать значение: ' + message, authSnapshot.logSessionId, operation);
      showToast('Ошибка: ' + message, 'error');
    } finally {
      if (button && button.isConnected) button.disabled = false;
    }
  }

  function downloadAttachmentFile(colIndex, button) {
    const columnName = currentDocsRow.header[colIndex];
    const fileState = currentDocsRow.fileStates && currentDocsRow.fileStates[colIndex];
    const isUploading = Boolean(currentDocsRow.attachmentUploads && currentDocsRow.attachmentUploads[colIndex]);
    if (!columnName || !fileState || !fileState.hasFile || isUploading) return;
    let authSnapshot;
    try { authSnapshot = getCurrentAuthCredentials(); }
    catch (error) { showToast(error.message, 'error'); return; }
    const docsRowSnapshot = currentDocsRow;

    if (button) button.disabled = true;
    const downloadOperation = logUserActionClient(`Нажал: Скачать файл — ${getLogFieldName(columnName)}`, authSnapshot.logSessionId);
    google.script.run
      .withSuccessHandler(file => {
        if (!isCurrentAuthSnapshotActive(authSnapshot) || currentDocsRow !== docsRowSnapshot) {
          if (button && button.isConnected) button.disabled = false;
          return;
        }
        try {
          if (!file || !file.base64) throw new Error('Содержимое файла не получено.');
          const binary = atob(file.base64);
          const bytes = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
          const blob = new Blob([bytes], { type: file.mimeType || 'application/octet-stream' });
          const objectUrl = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = objectUrl;
          link.download = String(file.fileName || 'document');
          link.style.display = 'none';
          document.body.appendChild(link);
          link.click();
          link.remove();
          setTimeout(() => URL.revokeObjectURL(objectUrl), UI_TIMINGS.attachmentObjectUrlLifetimeMs);
          logUserResultClient(`Скачивание начато: ${getLogFieldName(columnName)}`, authSnapshot.logSessionId, downloadOperation);
          showToast(`Скачивание файла «${file.fileName || 'документ'}» начато.`);
        } catch (error) {
          logUserResultClient(`Ошибка скачивания: ${getLogFieldName(columnName)}`, authSnapshot.logSessionId, downloadOperation);
          showToast(`Ошибка: ${error && error.message ? error.message : 'Не удалось скачать файл.'}`, 'error');
        } finally {
          if (button && button.isConnected) button.disabled = false;
        }
      })
      .withFailureHandler(error => {
        if (button && button.isConnected) button.disabled = false;
        if (!isCurrentAuthSnapshotActive(authSnapshot) || currentDocsRow !== docsRowSnapshot) return;
        const message = error && error.message ? error.message : 'Не удалось скачать файл.';
        logUserResultClient(`Ошибка скачивания: ${getLogFieldName(columnName)}`, authSnapshot.logSessionId, downloadOperation);
        showToast(`Ошибка: ${message}`, 'error');
      })
      .getDocumentAttachmentContent(authSnapshot.login, authSnapshot.password, authSnapshot.snils, columnName);
  }

  function showAttachmentReplacementDialog(onConfirm, onCancel = () => {}) {
    const backdrop = document.createElement('div');
    backdrop.className = 'attachment-confirm-backdrop';
    backdrop.innerHTML = `<section class="attachment-confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="attachmentConfirmTitle"><h2 id="attachmentConfirmTitle">Заменить прикреплённый файл?</h2><p>При загрузке нового файла предыдущий будет перемещён в корзину.</p><div class="attachment-confirm-actions"><button type="button" data-action="cancel">Отмена</button><button type="button" class="attachment-confirm-primary" data-action="confirm">Продолжить</button></div></section>`;
    const close = () => backdrop.remove();
    backdrop.addEventListener('click', event => {
      if (event.target === backdrop || event.target.closest('[data-action="cancel"]')) {
        close();
        onCancel();
        return;
      }
      if (event.target.closest('[data-action="confirm"]')) {
        close();
        // Нажатие этой кнопки — пользовательский жест, поэтому браузер разрешит
        // сразу открыть системный выбор файла даже после долгого ожидания.
        onConfirm();
      }
    });
    document.body.appendChild(backdrop);
    backdrop.querySelector('[data-action="confirm"]').focus();
  }

  function handleAttachmentClick(colIndex) {
    const columnName = currentDocsRow.header[colIndex];
    if (!columnName) return;
    let authSnapshot;
    try { authSnapshot = getCurrentAuthCredentials(); }
    catch (error) { showToast(error.message, 'error'); return; }
    const docsRowSnapshot = currentDocsRow;
    const fieldRule = getFieldEditRule(columnName);

    const uploadLogOperation = logUserActionClient(`Нажал: Прикрепить файл — ${getLogFieldName(columnName)}`, authSnapshot.logSessionId);
    let uploadLogResultRecorded = false;
    const recordUploadLogResult = message => {
      if (uploadLogResultRecorded) return;
      uploadLogResultRecorded = true;
      logUserResultClient(message, authSnapshot.logSessionId, uploadLogOperation);
    };
    const openFileSelector = () => {
      const form = document.createElement('form');
      form.style.display = 'none';
      const addHiddenField = (name, value) => {
        const input = document.createElement('input');
        input.type = 'hidden';
        input.name = name;
        input.value = value;
        form.appendChild(input);
      };
      addHiddenField('login', authSnapshot.login);
      addHiddenField('password', authSnapshot.password);
      addHiddenField('snils', authSnapshot.snils);
      addHiddenField('adminAccessToken', authSnapshot.adminAccessToken || '');
      addHiddenField('columnName', columnName);
      addHiddenField('sourceRowIndex', docsRowSnapshot.sourceRowIndex || '');

      // Один ID связывает исходную отправку и все её сетевые повторы.
      const uploadRequestId = 'att_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 12);
      addHiddenField('uploadRequestId', uploadRequestId);

      const fileInput = document.createElement('input');
      fileInput.type = 'file';
      fileInput.name = 'attachmentFile';
      form.appendChild(fileInput);
      document.body.appendChild(form);

      let fileSelectionSettled = false;
      const handleFileSelectionCancelled = () => {
        if (fileSelectionSettled) return;
        fileSelectionSettled = true;
        form.remove();
        recordUploadLogResult('Выбор файла отменён');
      };
      fileInput.addEventListener('cancel', handleFileSelectionCancelled, { once: true });
      fileInput.addEventListener('change', () => {
        if (!fileInput.files.length) {
          handleFileSelectionCancelled();
          return;
        }
        if (fileSelectionSettled) return;
        fileSelectionSettled = true;
        const selectedFileName = String(fileInput.files[0] && fileInput.files[0].name || 'документ');
        logLocalDataClient('Выбран файл: «' + selectedFileName + '»', authSnapshot.logSessionId, uploadLogOperation);
        // Срок может истечь, пока открыто системное окно выбора файла.
        // Повторно проверяем пометку непосредственно перед отправкой.
        if (!isCurrentAuthSnapshotActive(authSnapshot) || currentDocsRow !== docsRowSnapshot) {
          form.remove();
          recordUploadLogResult('Не удалось прикрепить выбранный файл: активная сессия пользователя изменилась.');
          return;
        }
        const activeAdminFio = getActiveDocumentAthleteAdminFio(authSnapshot.adminFio);
        if (fieldRule.editable === 'admin' && !activeAdminFio) {
          form.remove();
          const resultCell = document.querySelector('.item-value[data-col-index="' + colIndex + '"]');
          if (resultCell) renderCellDisplay(resultCell, colIndex, currentDocsRow.serverRow[colIndex] ?? '');
          recordUploadLogResult('Не удалось прикрепить выбранный файл: срок административного доступа истёк.');
          showToast('Срок административного доступа истёк. Войдите через администратора заново.', 'error');
          return;
        }
        const adminAccessToken = activeAdminFio
          ? String(localStorage.getItem(DOCUMENT_ATHLETE_DIRECTORY_ACCESS_TOKEN_STORAGE_KEY) || '').trim()
          : '';
        const adminAccessTokenInput = form.querySelector('input[name="adminAccessToken"]');
        if (adminAccessTokenInput) adminAccessTokenInput.value = adminAccessToken;
        if (!docsRowSnapshot.attachmentUploads) docsRowSnapshot.attachmentUploads = {};
        docsRowSnapshot.attachmentUploads[colIndex] = true;
        const cell = document.querySelector('.item-value[data-col-index="' + colIndex + '"]');
        if (cell) renderCellDisplay(cell, colIndex, currentDocsRow.serverRow[colIndex] ?? '');

        let finished = false;
        let uploadCallCount = 0;
        let networkFailureCount = 0;
        let statusFailureCount = 0;
        let pendingCheckCount = 0;

        const isTransportFailure = error => {
          const message = String(error && error.message || error || '');
          return /failed to fetch|networkerror|network request failed|connection.*lost/i.test(message);
        };

        let networkToast = null;
        let latestConfirmedCopies = 0;
        const getUploadFileName = response => String((response && response.fileName) || selectedFileName || 'документ');

        const closeNetworkToast = () => {
          if (networkToast) closeToast(networkToast);
          networkToast = null;
        };

        const finishFailure = error => {
          if (finished) return;
          finished = true;
          closeNetworkToast();
          form.remove();
          delete docsRowSnapshot.attachmentUploads[colIndex];
          const copies = Math.max(0, Math.min(2, Number(error && error.attachmentCopies) || 0));
          const reason = String(error && error.message || '').trim();
          const message = 'Не удалось прикрепить файл «' + getUploadFileName() + '». (' + copies + '/2)' +
            (reason ? ' Причина: ' + reason : '');
          recordUploadLogResult(message);
          if (!isCurrentAuthSnapshotActive(authSnapshot) || currentDocsRow !== docsRowSnapshot) return;
          const resultCell = document.querySelector('.item-value[data-col-index="' + colIndex + '"]');
          if (resultCell) renderCellDisplay(resultCell, colIndex, currentDocsRow.serverRow[colIndex] ?? '');
          showToast(message, 'error');
        };

        const finishStillProcessing = () => {
          if (finished) return;
          finished = true;
          closeNetworkToast();
          form.remove();
          delete docsRowSnapshot.attachmentUploads[colIndex];
          const message = 'Файл «' + getUploadFileName() + '» ещё обрабатывается (' + latestConfirmedCopies + '/2).';
          recordUploadLogResult(message);
          if (!isCurrentAuthSnapshotActive(authSnapshot) || currentDocsRow !== docsRowSnapshot) return;
          const resultCell = document.querySelector('.item-value[data-col-index="' + colIndex + '"]');
          if (resultCell) renderCellDisplay(resultCell, colIndex, currentDocsRow.serverRow[colIndex] ?? '');
          showToast(message, 'warning');
        };

        const finishSuccess = response => {
          if (finished) return;
          finished = true;
          closeNetworkToast();
          form.remove();
          delete docsRowSnapshot.attachmentUploads[colIndex];
          const copies = response && response.yandexBackupOk === false ? 1 : 2;
          const message = 'Файл «' + getUploadFileName(response) + '»' +
            (copies === 2 ? ' успешно прикреплён. ' : ' прикреплён. ') +
            '(' + copies + '/2)';
          recordUploadLogResult(message);
          if (!isCurrentAuthSnapshotActive(authSnapshot) || currentDocsRow !== docsRowSnapshot) return;

          if (currentDocsRow.fileStates) {
            currentDocsRow.fileStates[colIndex] = (response && response.fileState) || { hasFile: true };
          }
          const resultCell = document.querySelector('.item-value[data-col-index="' + colIndex + '"]');
          if (resultCell) renderCellDisplay(resultCell, colIndex, currentDocsRow.serverRow[colIndex] ?? '');

          showToast(message, copies === 2 ? 'success' : 'warning');
        };

        const checkUploadStatus = () => {
          if (finished) return;
          google.script.run
            .withSuccessHandler(status => {
              statusFailureCount = 0;
              if (status && status.status === 'complete') {
                finishSuccess(status.result);
                return;
              }
              if (status && status.status === 'failed') {
                finishFailure({
                  message: status.message || 'Не удалось сохранить файл.',
                  attachmentCopies: status.copies
                });
                return;
              }
              if (status && status.status === 'pending') {
                latestConfirmedCopies = Math.max(latestConfirmedCopies, Number(status.copies) || 0);
                pendingCheckCount++;
                if (pendingCheckCount <= 30) {
                  setTimeout(checkUploadStatus, 2000);
                } else {
                  finishStillProcessing();
                }
                return;
              }

              if (status && status.status === 'missing') {
                // Сервер не получил предыдущий запрос. Повторяем передачу того же выбранного файла.
                if (uploadCallCount < 3) {
                  setTimeout(startUpload, 500);
                } else {
                  finishFailure({ message: 'Запрос не дошёл до сервера.', attachmentCopies: 0 });
                }
                return;
              }

              finishStillProcessing();
            })
            .withFailureHandler(error => {
              if (isTransportFailure(error) && statusFailureCount < 5) {
                statusFailureCount++;
                setTimeout(checkUploadStatus, 1200);
                return;
              }
              finishStillProcessing();
            })
            .getAttachmentUploadRequestStatus(
              uploadRequestId,
              authSnapshot.login,
              authSnapshot.password,
              authSnapshot.snils
            );
        };

        const startUpload = () => {
          if (finished) return;
          uploadCallCount++;
          google.script.run
            .withSuccessHandler(response => {
              if (response && response.pending) {
                setTimeout(checkUploadStatus, 900);
                return;
              }
              finishSuccess(response);
            })
            .withFailureHandler(error => {
              if (isTransportFailure(error)) {
                networkFailureCount++;
                if (networkFailureCount === 1) {
                  networkToast = showToast('Проверяю результат прикрепления файла…', 'loading', false);
                }
                // Даже после последней повторной отправки сначала проверяем,
                // не успел ли сервер сохранить файл без возврата ответа.
                setTimeout(checkUploadStatus, Math.min(1000 * networkFailureCount, 3000));
                return;
              }
              // Сервер мог сохранить одну или обе копии до возникновения ошибки.
              // Получаем подтверждённый счётчик из записи операции.
              setTimeout(checkUploadStatus, 0);
            })
            .uploadDocumentAttachment(form);
        };

        startUpload();
      }, { once: true });
      fileInput.click();
    };

    const fileState = currentDocsRow.fileStates && currentDocsRow.fileStates[colIndex];
    if (fileState && fileState.hasFile) {
      showAttachmentReplacementDialog(openFileSelector, () => recordUploadLogResult('Загрузка отменена пользователем.'));
    } else {
      openFileSelector();
    }
  }

  document.addEventListener('click', function(e) {
    const supportsHover = window.matchMedia && window.matchMedia('(hover: hover)').matches;
    if (!supportsHover) {
      const row = e.target.closest('.item');
      document.querySelectorAll('.item.is-actions-active').forEach(node => {
        if (node !== row) node.classList.remove('is-actions-active');
      });
      if (row && row.querySelector('.cell-title-help-actions, .cell-view-actions')) {
        row.classList.add('is-actions-active');
      }
    }

    // Переход к внешнему шаблону — тоже действие текущей авторизованной сессии.
    // Ссылка остаётся обычным target="_blank": запись в журнал не блокирует открытие вкладки.
    const templateLink = e.target.closest('.document-template-link');
    if (templateLink) {
      let authSnapshot = null;
      try {
        authSnapshot = getCurrentAuthCredentials();
      } catch (error) {
        // Не мешаем открыть публичный шаблон, даже если активная сессия уже недоступна.
      }
      const columnName = String(templateLink.dataset.documentColumn || '').trim();
      const linkLabel = String(templateLink.dataset.linkLabel || 'Открыть шаблон документа').trim();
      if (authSnapshot && authSnapshot.logSessionId && columnName) {
        logUserActionClient(
          `Нажал: ${linkLabel} — ${getLogFieldName(columnName)}`,
          authSnapshot.logSessionId
        );
      }
      return;
    }

    const fileOpenButton = e.target.closest('.file-open-btn');
    if (fileOpenButton) {
      e.preventDefault();
      openAttachmentFile(Number(fileOpenButton.dataset.colIndex));
      return;
    }
    const btn = e.target.closest('.cell-edit-btn, .cell-help-trigger');
    if (!btn) return;
    const colIndex = Number(btn.dataset.colIndex);
    const rule = getFieldEditRule(currentDocsRow.header[colIndex]);
    if (Number.isNaN(colIndex)) return;
    const mode = btn.dataset.mode || 'edit';
    if (mode === 'edit' || mode === 'attachment') {
      if (!isDocumentFieldEditable(rule)) {
        btn.disabled = true;
        btn.classList.add('non-editable');
        if (rule.editable === 'admin') {
          showToast('Срок административного доступа истёк. Войдите через администратора заново.', 'warning');
        }
        return;
      }
    }
    if (mode === 'attachment') {
      e.preventDefault();
      e.stopPropagation();
      btn.closest('.item-value')?.classList.remove('is-actions-active');
      handleAttachmentClick(colIndex);
      return;
    }
    const cell = btn.closest('.item-value');
    if (mode === 'help') {
      e.preventDefault();
      e.stopPropagation();
      openFieldHelpDialog(btn, rule);
      return;
    }
    if (mode === 'copy') {
      e.preventDefault();
      e.stopPropagation();
      copyDocumentCellValue(colIndex, btn);
      return;
    }
    if (mode === 'download') {
      e.preventDefault();
      e.stopPropagation();
      downloadAttachmentFile(colIndex, btn);
      return;
    }
    if (mode === 'edit') {
      const docsRowSnapshot = currentDocsRow;
      let editAuthSnapshot;
      try { editAuthSnapshot = getCurrentAuthCredentials(); }
      catch (error) { showToast(error.message, 'error'); return; }
      const columnName = docsRowSnapshot.header[colIndex];
      const editLogOperation = logUserActionClient(`Нажал: Редактировать — ${getLogFieldName(columnName)}`, editAuthSnapshot.logSessionId);
      cell._editLogOperation = editLogOperation;
      cell.classList.remove('is-actions-active');
      lockCellGeometryForEdit(cell);
      const serverValue = String(docsRowSnapshot.serverRow[colIndex] ?? '');
      // Продолжаем незавершённое редактирование, но не используем черновик
      // как значение карточки до входа в режим редактирования.
      const value = Object.hasOwn(docsRowSnapshot.draftValues, columnName)
        ? docsRowSnapshot.draftValues[columnName]
        : serverValue;
      cell.dataset.originalValue = serverValue;
      cell.innerHTML = `<div class="cell-edit-shell"><div class="cell-editor"><div class="cell-edit-inline"><input class="cell-value-input" data-col-index="${colIndex}" value="${escapeHtmlAttr(value)}" /></div></div>${renderCellEditActions(colIndex)}</div>`;
      const input = cell.querySelector('input');
      const valueBeforeEdit = input.value;
      let lastLoggedDraftValue = valueBeforeEdit;
      const suggestConfig = window.DBV6EditRules.getSuggestions(rule.ruleKey, rule);
      let suggestionOptions = [];
      let suggestionOptionsLoaded = false;
      let suggestionLoadError = false;
      let suggestionListRequested = false;
      let suggestionList = null;
      let activeSuggestionIndex = -1;
      const removeSuggestionList = () => {
        if (suggestionList) suggestionList.remove();
        suggestionList = null;
        input.classList.remove('has-suggest-open', 'has-suggest-open-up');
        if (activeCellSuggestionPopup && activeCellSuggestionPopup.input === input) {
          activeCellSuggestionPopup = null;
        }
        activeSuggestionIndex = -1;
      };
      const closeSuggestionList = () => {
        suggestionListRequested = false;
        removeSuggestionList();
      };
      const applySuggestion = value => {
        input.value = value;
        validate();
        closeSuggestionList();
        input.focus();
      };
      input._closeSuggestionList = closeSuggestionList;
      const renderSuggestionList = () => {
        const query = input.value.trim();
        if (!suggestConfig || !suggestionListRequested || !query) {
          removeSuggestionList();
          return;
        }
        const list = suggestionOptionsLoaded ? filterSuggestions(query, suggestionOptions) : [];
        const previousScrollTop = suggestionList ? suggestionList.scrollTop : 0;
        if (!suggestionList) {
          if (activeCellSuggestionPopup && activeCellSuggestionPopup.input !== input) {
            activeCellSuggestionPopup.input._closeSuggestionList?.();
          }
          suggestionList = document.createElement('div');
          suggestionList.className = 'cell-suggest-list';
          suggestionList.setAttribute('role', 'listbox');
          document.body.appendChild(suggestionList);
          input.classList.add('has-suggest-open');
          activeCellSuggestionPopup = { input, list: suggestionList };
        } else {
          suggestionList.replaceChildren();
        }
        activeSuggestionIndex = -1;
        if (!suggestionOptionsLoaded || suggestionLoadError) {
          const status = document.createElement('div');
          status.className = 'cell-suggest-status';
          status.setAttribute('role', 'status');
          status.textContent = suggestionLoadError ? 'Не удалось загрузить варианты. Повторно откройте редактирование поля.' : 'Загрузка списка…';
          suggestionList.appendChild(status);
        } else if (!list.length) {
          const status = document.createElement('div');
          status.className = 'cell-suggest-status';
          status.setAttribute('role', 'status');
          status.textContent = 'Совпадений нет';
          suggestionList.appendChild(status);
        } else {
          list.forEach((item, idx) => {
            const opt = document.createElement('div');
            opt.className = 'cell-suggest-item';
            opt.dataset.index = String(idx);
            opt.setAttribute('role', 'option');
            opt.setAttribute('aria-selected', 'false');
            opt.textContent = item;
            opt.addEventListener('pointerdown', event => {
              event.preventDefault();
              applySuggestion(item);
            });
            suggestionList.appendChild(opt);
          });
        }
        suggestionList.scrollTop = Math.min(previousScrollTop, Math.max(0, suggestionList.scrollHeight - suggestionList.clientHeight));
        positionCellSuggestionPopup(input, suggestionList);
      };
      if (rule.placeholder) input.placeholder = rule.placeholder;
      if (Number.isInteger(rule.maxLength)) input.maxLength = rule.maxLength;
      if (window.DBV6EditRules.isDateRule(rule.ruleKey)) input.placeholder = 'ДД.ММ.ГГГГ';
      if (window.DBV6EditRules.isDateRule(rule.ruleKey)) input.addEventListener('blur', function() {
        const formatted = formatDateInput(input.value, { finalizeYear: true });
        if (formatted !== input.value) input.value = formatted;
        validate();
      });
      input.focus();
      input.select();
      const validate = () => {
        const saveBtn = cell.querySelector('.cell-edit-btn[data-mode="save"]');
        if (!saveBtn) return;
        const trimmed = input.value.trim();
        const ok = isValidFieldValue(trimmed, rule);
        saveBtn.disabled = !ok;
        saveBtn.classList.toggle('save-ready', ok);
      };
      input.addEventListener('input', () => {
        const prepared = applyInputSpecial(input.value, rule);
        if (prepared !== input.value) input.value = prepared;
        suggestionListRequested = Boolean(suggestConfig && input.value.trim());
        validate();
        renderSuggestionList();
      });
      input.addEventListener('keydown', event => {
        const items = suggestionList ? [...suggestionList.querySelectorAll('.cell-suggest-item')] : [];
        const listIsOpen = Boolean(suggestionList && suggestionList.isConnected);
        if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && items.length) {
          event.preventDefault();
          activeSuggestionIndex = event.key === 'ArrowDown'
            ? Math.min(activeSuggestionIndex + 1, items.length - 1)
            : Math.max(activeSuggestionIndex - 1, 0);
          items.forEach((node, idx) => {
            const active = idx === activeSuggestionIndex;
            node.classList.toggle('active', active);
            node.setAttribute('aria-selected', active ? 'true' : 'false');
          });
          items[activeSuggestionIndex].scrollIntoView({ block: 'nearest' });
          return;
        }
        if (event.key === 'Escape') {
          if (listIsOpen || suggestionListRequested) {
            event.preventDefault();
            closeSuggestionList();
          }
          return;
        }
        if (event.key !== 'Enter') return;
        event.preventDefault();
        if (listIsOpen && items.length) {
          const selectedIndex = activeSuggestionIndex >= 0 ? activeSuggestionIndex : 0;
          applySuggestion(items[selectedIndex].textContent || '');
          return;
        }
        if (listIsOpen) closeSuggestionList();
        input.blur();
        setTimeout(() => {
          const saveBtn = cell.querySelector('.cell-edit-btn[data-mode="save"]');
          validate();
          if (!saveBtn || saveBtn.disabled) return;
          saveBtn.click();
        }, 0);
      });
      const saveLocalDraftAfterEdit = () => {
        if (input.value !== lastLoggedDraftValue) {
          lastLoggedDraftValue = input.value;
          setDocumentDraftValue(colIndex, input.value, docsRowSnapshot);
          writeCurrentDocumentDraft(docsRowSnapshot);
          logLocalDataClient(`Локально сохранено: ${getLogFieldName(columnName)} → ${input.value}`, editAuthSnapshot.logSessionId, editLogOperation);
        }
      };
      input._saveLocalDraftAfterEdit = saveLocalDraftAfterEdit;
      input.addEventListener('blur', () => {
        saveLocalDraftAfterEdit();
        closeSuggestionList();
      });
      validate();
      if (suggestConfig) {
        loadFieldSuggestionsOnce(docsRowSnapshot.header[colIndex], editAuthSnapshot)
          .then(options => {
            if (!isCurrentAuthSnapshotActive(editAuthSnapshot) || currentDocsRow !== docsRowSnapshot || !input.isConnected) return;
            suggestionOptions = options;
            suggestionOptionsLoaded = true;
            renderSuggestionList();
          })
          .catch(() => {
            if (!isCurrentAuthSnapshotActive(editAuthSnapshot) || currentDocsRow !== docsRowSnapshot || !input.isConnected) return;
            suggestionOptionsLoaded = true;
            suggestionLoadError = true;
            renderSuggestionList();
          });
      }
      return;
    }
    if (mode === 'cancel') {
      const editLogOperation = cell._editLogOperation;
      const editInput = cell.querySelector('input');
      editInput?._saveLocalDraftAfterEdit?.();
      logUserResultClient('Редактирование отменено', LOG_SESSION_ID, editLogOperation);
      delete cell._editLogOperation;
      const draftValue = editInput?.value ?? cell.dataset.originalValue ?? '';
      editInput?._closeSuggestionList?.();
      delete cell.dataset.originalValue;
      setDocumentDraftValue(colIndex, draftValue, currentDocsRow);
      // После выхода из редактирования снова показываем значение из таблицы.
      unlockCellGeometryAfterEdit(cell);
      renderCellDisplay(cell, colIndex, currentDocsRow.serverRow[colIndex] ?? '');
      return;
    }
    const editLogOperation = cell._editLogOperation;
    const input = cell.querySelector('input');
    const saveValue = (input?.value || '').trim();
    let authSnapshot;
    try { authSnapshot = getCurrentAuthCredentials(); }
    catch (error) {
      logUserResultClient('Не удалось сохранить изменения: ' + String(error.message || error), LOG_SESSION_ID, editLogOperation);
      showToast(error.message, 'error');
      return;
    }
    const docsRowSnapshot = currentDocsRow;
    const oldValue = String(currentDocsRow.serverRow[colIndex] ?? '').trim();
    const identityChanged = Boolean(rule.isIdentityField && saveValue !== oldValue);
    if (!isValidFieldValue(saveValue, rule)) return;
    if (identityChanged && !confirm('Вы изменяете данные, используемые для идентификации пользователя.\n\nПосле успешного сохранения следующие запросы будут использовать новое значение.\n\nПродолжить?')) return;
    btn.disabled = true;
    const cancelBtn = cell.querySelector('.cell-edit-btn[data-mode="cancel"]');
    if (cancelBtn) cancelBtn.disabled = true;
    btn.classList.add('is-saving');
    btn.setAttribute('aria-label', 'Сохранение');
    google.script.run
      .withSuccessHandler(response => {
        logUserResultClient(`Сохранено на сервере: ${getLogFieldName(docsRowSnapshot.header[colIndex])} → ${saveValue}`, authSnapshot.logSessionId, editLogOperation);
        if (!isCurrentAuthSnapshotActive(authSnapshot) || currentDocsRow !== docsRowSnapshot) return;
        currentDocsRow.serverRow[colIndex] = saveValue;
        delete cell.dataset.originalValue;
        removeDocumentDraftValue(colIndex);
        unlockCellGeometryAfterEdit(cell);
        renderCellDisplay(cell, colIndex, saveValue);
        if (identityChanged || (response && response.identityChanged)) {
          const previousDraftKey = currentDocsRow.draftKey;
          updateCurrentIdentityAfterSave(currentDocsRow.header[colIndex], saveValue, response);
          moveCurrentDocumentDraftToCurrentIdentity(previousDraftKey);
        }
        delete cell._editLogOperation;
        showToast('Сохранено');
      })
      .withFailureHandler(error => {
        const message = error && error.message ? error.message : 'Не удалось сохранить изменения.';
        logUserResultClient(`Ошибка сохранения: ${getLogFieldName(docsRowSnapshot.header[colIndex])}: ${message}`, authSnapshot.logSessionId, editLogOperation);
        if (!isCurrentAuthSnapshotActive(authSnapshot) || currentDocsRow !== docsRowSnapshot) return;
        btn.disabled = false;
        const cancelBtn = cell.querySelector('.cell-edit-btn[data-mode="cancel"]');
        if (cancelBtn) cancelBtn.disabled = false;
        btn.classList.remove('is-saving');
        btn.setAttribute('aria-label', 'Сохранить');
        showToast(`Ошибка: ${message}`, 'error');
      })
      .updateResultCell(authSnapshot.login, authSnapshot.password, authSnapshot.snils, currentDocsRow.header[colIndex], saveValue, authSnapshot.adminAccessToken);
  });

  document.addEventListener('pointerdown', function(event) {
    if (!activeCellSuggestionPopup) return;
    const { input, list } = activeCellSuggestionPopup;
    if (input.contains(event.target) || list.contains(event.target)) return;
    input._closeSuggestionList?.();
  });


  function escapeHtmlAttr(s) {
    return escapeHtml(s).replace(/`/g, '&#096;');
  }

  function escapeHtml(s) {
    if (s === undefined || s === null) return '';
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  dom.login.addEventListener('focus', function() {
    renderDocumentAthleteSuggestions();
  });

  dom.login.addEventListener('input', function() {
    selectedAthleteAdminFio = '';
    dom.error.textContent = '';
    renderDocumentAthleteSuggestions();
  });

  dom.login.addEventListener('blur', function() {
    setTimeout(hideDocumentAthleteSuggestions, UI_TIMINGS.suggestionBlurDelayMs);
  });

  dom.login.addEventListener('keydown', function(e) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (dom.loginSuggestions.hidden) renderDocumentAthleteSuggestions();
      if (!athleteSuggestionRecords.length) return;
      e.preventDefault();
      const nextIndex = e.key === 'ArrowDown'
        ? athleteSuggestionActiveIndex + 1
        : (athleteSuggestionActiveIndex < 0 ? athleteSuggestionRecords.length - 1 : athleteSuggestionActiveIndex - 1);
      setActiveAthleteSuggestion(nextIndex);
      return;
    }
    if (e.key === 'Escape') {
      hideDocumentAthleteSuggestions();
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (!dom.loginSuggestions.hidden && athleteSuggestionActiveIndex >= 0) {
        selectDocumentAthlete(athleteSuggestionActiveIndex);
      } else {
        hideDocumentAthleteSuggestions();
        dom.password.focus();
      }
    }
  });

  dom.loginSuggestions.addEventListener('pointerdown', function(e) {
    const option = e.target.closest('[data-athlete-index]');
    if (!option) return;
    e.preventDefault();
    selectDocumentAthlete(Number(option.dataset.athleteIndex));
  });

  dom.password.addEventListener('keydown', function(e) {
    if (!/^\d$/.test(e.key) && e.key !== 'Backspace' && e.key !== 'Delete') return;

    const input = e.target;
    const start = input.selectionStart || 0;
    const end = input.selectionEnd || start;
    let value = normalizeMaskedDateValue(input.value);

    if (/^\d$/.test(e.key)) {
      const position = getMaskedDateDigitIndex(start);
      if (position < 0) return;
      e.preventDefault();
      const chars = getMaskedDateChars(value || e.key);
      DATE_MASK_DIGIT_POSITIONS.forEach(pos => {
        if (!/\d/.test(chars[pos])) chars[pos] = ' ';
      });
      if (end > start) {
        DATE_MASK_DIGIT_POSITIONS.forEach(pos => {
          if (pos >= start && pos < end) chars[pos] = ' ';
        });
      }
      chars[position] = e.key;
      if (position >= 3) chars[2] = '.';
      if (position >= 6) chars[5] = '.';
      input.value = normalizeMaskedDateValue(chars.join(''));
      selectedAthleteAdminFio = '';
      setMaskedDateSelection(input, getNextMaskedDateCursorPosition(position));
      return;
    }

    const position = e.key === 'Backspace'
      ? getMaskedDateDigitIndex(start, { backward: start === end })
      : getMaskedDateDigitIndex(start);
    if (position < 0 && start === end) return;
    e.preventDefault();
    const chars = getMaskedDateChars(value);
    if (end > start) {
      DATE_MASK_DIGIT_POSITIONS.forEach(pos => {
        if (pos >= start && pos < end) chars[pos] = ' ';
      });
    } else {
      chars[position] = ' ';
    }
    input.value = normalizeMaskedDateValue(chars.join(''));
    setMaskedDateSelection(input, end > start ? start : (e.key === 'Backspace' ? position : start));
    selectedAthleteAdminFio = '';
  });

  dom.password.addEventListener('input', function(e) {
    selectedAthleteAdminFio = '';
    const normalized = normalizeMaskedDateValue(e.target.value);
    if (normalized !== e.target.value) e.target.value = normalized;
  });


  dom.password.addEventListener('blur', function(e) {
    const serverDate = toServerDate(e.target.value);
    e.target.value = serverDate || normalizeMaskedDateValue(e.target.value);
  });

  dom.password.addEventListener('keydown', function(e) {
    if (e.key === 'Enter') {
      e.preventDefault();
      loginDocs();
    }
  });

  dom.snils.addEventListener('input', function(e) {
    const formatted = formatSnilsInput(e.target.value);
    if (formatted !== e.target.value) e.target.value = formatted;
  });

  dom.snils.addEventListener('keydown', function(e) {
    if (e.key === 'Enter') {
      e.preventDefault();
      loginDocs();
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    if (localStorage.getItem(AUTH_STORAGE_KEYS.isLoggedIn) !== '1') return;
    const now = Date.now();
    const lastSyncAt = Number(localStorage.getItem(LAST_SILENT_SYNC_KEY) || 0);
    if (now - lastSyncAt < SILENT_SYNC_INTERVAL_MS) return;
    localStorage.setItem(LAST_SILENT_SYNC_KEY, String(now));
    loadDataSilently();
  });

  /*************************************************
   * ПОСЕЩАЕМОСТЬ: РЕДАКТИРУЕМАЯ ТАБЛИЦА И ПОДБОР ФИО
   *************************************************/
  const tbody = document.querySelector('#fioTable tbody');
  const trainingList = document.getElementById('trainingList');
  const trainingSyncButton = document.getElementById('trainingSyncButton');
  const trainingVisibleCountInput = document.getElementById('trainingVisibleCountInput');
  const trainingVisibleCountWrap = document.getElementById('trainingVisibleCountWrap');
  const trainingListView = document.getElementById('trainingListView');
  const trainingTableView = document.getElementById('trainingTableView');
  const trainingViewListBtn = document.getElementById('trainingViewListBtn');
  const trainingViewTableBtn = document.getElementById('trainingViewTableBtn');
  const trainingSortButtons = [...document.querySelectorAll('.training-sort')];
  const trainingFilterMenu = document.getElementById('trainingFilterMenu');
  let debounceTimer = null;
  const attendanceState = {
    nextId: 1,
    rows: new Map()
  };
  let matchInFlight = false;
  let latestMatchPromise = Promise.resolve();
  let attendanceNoticeTimer = null;

  function normalizeAttendanceInput(value) {
    return String(value || '')
      .replace(/ /g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function ensureAttendanceState(rowId) {
    if (!attendanceState.rows.has(rowId)) {
      attendanceState.rows.set(rowId, {
        lastMatchedInput: '',
        selectedFio: '',
        selectionMode: 'auto',
        options: []
      });
    }
    return attendanceState.rows.get(rowId);
  }

  function getRowId(row) {
    if (!row.dataset.rowId) {
      row.dataset.rowId = String(attendanceState.nextId++);
    }
    return row.dataset.rowId;
  }

  function createRow(left = '') {
    const tr = document.createElement('tr');
    tr.innerHTML = `<td class="input" contenteditable="true">${left}</td><td class="result"></td>`;
    const rowId = getRowId(tr);
    ensureAttendanceState(rowId);
    return tr;
  }

  const ATTENDANCE_DRAFT_LOG_DEBOUNCE_MS = 900;
  let attendanceDraftLogOperation = null;
  let attendanceDraftLogTimer = null;
  let attendanceDraftLogPendingText = '';

  function getAttendanceDraftLogText() {
    return [...tbody.rows]
      .map(row => normalizeAttendanceInput(row.cells[0].innerText))
      .filter(Boolean)
      .join(', ');
  }

  function flushAttendanceDraftJournalUpdate() {
    if (attendanceDraftLogTimer !== null) {
      clearTimeout(attendanceDraftLogTimer);
      attendanceDraftLogTimer = null;
    }
    if (!attendanceDraftLogOperation) return;
    updateLogOperationClient(attendanceDraftLogOperation, {
      localData: attendanceDraftLogPendingText,
      result: 'Черновик сохранён на устройстве'
    });
  }

  function saveAttendanceDraft() {
    const rows = [...tbody.rows].map(row => normalizeAttendanceInput(row.cells[0].innerText));
    localStorage.setItem(ATTENDANCE_ROWS_STORAGE_KEY, JSON.stringify(rows));

    attendanceDraftLogPendingText = rows.filter(Boolean).join(', ');
    if (!attendanceDraftLogOperation) {
      attendanceDraftLogOperation = logUserActionClient('Изменил черновик посещаемости', LOG_SESSION_ID);
    }
    if (attendanceDraftLogTimer !== null) clearTimeout(attendanceDraftLogTimer);
    attendanceDraftLogTimer = setTimeout(
      flushAttendanceDraftJournalUpdate,
      ATTENDANCE_DRAFT_LOG_DEBOUNCE_MS
    );
  }

  function restoreAttendanceDraft() {
    const deleteAfterAt = Number(localStorage.getItem(ATTENDANCE_DRAFT_DELETE_AFTER_KEY) || 0);
    if (deleteAfterAt && Date.now() >= deleteAfterAt) {
      localStorage.removeItem(ATTENDANCE_ROWS_STORAGE_KEY);
      localStorage.removeItem(ATTENDANCE_DRAFT_DELETE_AFTER_KEY);
      return false;
    }

    let rows = [];
    try {
      rows = JSON.parse(localStorage.getItem(ATTENDANCE_ROWS_STORAGE_KEY) || '[]');
    } catch (_) {
      rows = [];
    }
    if (!Array.isArray(rows) || !rows.length) return false;
    tbody.innerHTML = '';
    rows
      .map(value => normalizeAttendanceInput(value))
      .forEach(value => tbody.appendChild(createRow(value)));
    return true;
  }

  function hydrateExistingRows() {
    if (restoreAttendanceDraft()) {
      const lastRestored = tbody.lastElementChild;
      if (lastRestored && lastRestored.cells[0].innerText.trim()) {
        tbody.appendChild(createRow());
      }
      scheduleMatch();
      return;
    }
    const rows = [...tbody.rows];
    rows.forEach(row => {
      const rowId = getRowId(row);
      ensureAttendanceState(rowId);
    });

    if (!rows.length) {
      tbody.appendChild(createRow());
      return;
    }

    const last = rows[rows.length - 1];
    if (last && last.cells[0].innerText.trim()) {
      tbody.appendChild(createRow());
    }
  }

  function removeRowAndState(row) {
    const rowId = row.dataset.rowId;
    row.remove();
    if (rowId) attendanceState.rows.delete(rowId);
  }

  function caretPos(el) {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0) return 0;

    const range = selection.getRangeAt(0).cloneRange();
    range.selectNodeContents(el);
    range.setEnd(selection.focusNode, selection.focusOffset);
    return range.toString().length;
  }

  function setCaret(el, pos) {
    const r = document.createRange();
    const s = window.getSelection();
    r.selectNodeContents(el);
    r.collapse(true);

    const textNode = el.firstChild;
    const maxPos = (textNode ? textNode.textContent : el.textContent || '').length;
    const safePos = Math.min(Math.max(pos, 0), maxPos);

    r.setStart(textNode || el, safePos);
    s.removeAllRanges();
    s.addRange(r);
    el.focus();
  }

  function extractLinesFromCell(cell) {
    const html = cell.innerHTML
      .replace(/<div>/gi, '\n')
      .replace(/<\/div>/gi, '')
      .replace(/<br\s*\/?>/gi, '\n');

    return html
      .split(/\n+/)
      .map(s => s.replace(/&nbsp;/g, ' ').trim())
      .filter(Boolean);
  }

  tbody.addEventListener('keydown', e => {
    if (!e.target.classList.contains('input')) return;

    const cell = e.target;
    const row = cell.parentElement;
    const pos = caretPos(cell);
    const text = cell.innerText;

    if (e.key === 'Enter') {
      e.preventDefault();
      cell.innerText = text.slice(0, pos);
      const r = createRow(text.slice(pos));
      row.after(r);
      setCaret(r.cells[0], 0);
      saveAttendanceDraft();
      scheduleMatch();
    }

    if (e.key === 'Backspace' && pos === 0) {
      const prev = row.previousElementSibling;
      if (!prev) return;
      e.preventDefault();
      const p = prev.cells[0];
      const len = p.innerText.length;
      p.innerText += text;
      removeRowAndState(row);
      setCaret(p, len);
      saveAttendanceDraft();
      scheduleMatch();
    }

    if (e.key === 'Delete' && pos === text.length) {
      const next = row.nextElementSibling;
      if (!next) return;
      e.preventDefault();
      const n = next.cells[0];
      const len = text.length;
      cell.innerText += n.innerText;
      removeRowAndState(next);
      setCaret(cell, len);
      saveAttendanceDraft();
      scheduleMatch();
    }

    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const targetRow = e.key === 'ArrowUp' ? row.previousElementSibling : row.nextElementSibling;
      if (!targetRow) return;
      const targetCell = targetRow.cells[0];
      const targetPos = Math.min(pos, targetCell.innerText.length);
      setCaret(targetCell, targetPos);
    }
  });

  tbody.addEventListener('input', e => {
    if (!e.target.classList.contains('input')) return;

    const cell = e.target;
    const row = cell.parentElement;
    const lines = extractLinesFromCell(cell);

    if (lines.length <= 1) {
      const last = tbody.lastElementChild;
      if (last && last.cells[0].innerText.trim()) tbody.appendChild(createRow());
      saveAttendanceDraft();
      scheduleMatch();
      return;
    }

    cell.innerText = lines[0];
    let currentRow = row;
    for (let i = 1; i < lines.length; i++) {
      const r = createRow(lines[i]);
      currentRow.after(r);
      currentRow = r;
    }

    setCaret(currentRow.cells[0], currentRow.cells[0].innerText.length);
    saveAttendanceDraft();
    scheduleMatch();
  });

  tbody.addEventListener('paste', e => {
    if (!e.target.classList.contains('input')) return;
    e.preventDefault();

    const lines = e.clipboardData.getData('text').split(/\r?\n/).filter(Boolean);
    let row = e.target.parentElement;

    lines.forEach((line, i) => {
      if (i === 0) {
        e.target.innerText = line;
      } else {
        const r = createRow(line);
        row.after(r);
        row = r;
      }
    });

    saveAttendanceDraft();
    scheduleMatch();
  });


  function getAttendanceSelectedValues() {
    return [...tbody.rows]
      .map(row => {
        const rowState = ensureAttendanceState(getRowId(row));
        return rowState.selectedFio && rowState.options.includes(rowState.selectedFio)
          ? rowState.selectedFio
          : '';
      })
      .filter(Boolean);
  }

  async function pasteAttendanceToLastCell() {
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) return;

      let targetRow = tbody.lastElementChild;
      if (!targetRow || targetRow.cells[0].innerText.trim()) {
        targetRow = createRow();
        tbody.appendChild(targetRow);
      }

      const lines = text.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
      if (!lines.length) return;

      targetRow.cells[0].innerText = lines[0];
      let row = targetRow;
      for (let i = 1; i < lines.length; i++) {
        const r = createRow(lines[i]);
        row.after(r);
        row = r;
      }

      saveAttendanceDraft();
      scheduleMatch();
    } catch (_) {
      showAttendanceNotice('Не удалось вставить из буфера');
    }
  }

  function clearAttendanceTable() {
    attendanceState.rows.clear();
    attendanceState.nextId = 1;
    tbody.innerHTML = '';
    tbody.appendChild(createRow());
    saveAttendanceDraft();
    localStorage.removeItem(ATTENDANCE_DRAFT_DELETE_AFTER_KEY);
    showAttendanceNotice('Таблица очищена');
  }

  async function copyAttendanceFullFio() {
    const values = getAttendanceSelectedValues();
    if (!values.length) {
      showAttendanceNotice('Нет выбранных ФИО для копирования');
      return;
    }

    try {
      await navigator.clipboard.writeText(values.join('\n'));
      showAttendanceNotice('Полные ФИО скопированы');
    } catch (_) {
      showAttendanceNotice('Не удалось скопировать в буфер');
    }
  }

  function scheduleMatch() {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      latestMatchPromise = runMatch();
    }, UI_TIMINGS.nameMatchDebounceMs);
  }


  function showAttendanceNotice(message) {
    let notice = document.getElementById('attendanceNotice');
    if (!notice) {
      notice = document.createElement('div');
      notice.id = 'attendanceNotice';
      notice.className = 'attendance-notice';
      document.body.appendChild(notice);
    }

    notice.textContent = message;
    notice.classList.add('show');

    if (attendanceNoticeTimer) clearTimeout(attendanceNoticeTimer);
    attendanceNoticeTimer = setTimeout(() => {
      notice.classList.remove('show');
    }, UI_TIMINGS.attendanceNoticeMs);
  }

  const trainingState = {
    items: [],
    isLoaded: false,
    requestId: 0,
    syncState: 'loading',
    syncStateTimer: null,
    view: 'list',
    sortKey: '',
    sortDir: 0,
    opened: new Set(),
    filters: { timestamp: null, date: null, coach: null, place: null },
    activeFilterKey: '',
    visibleCount: CLIENT_CONFIG.ui.initialTrainingVisibleCount,
    filterDrafts: {}
  };
  let collectActiveFilterDraft = null;


  function renderTrainingActionButton() {
    const isTableView = trainingState.view === 'table';
    const state = isTableView ? 'table' : trainingState.syncState;

    trainingSyncButton.classList.toggle('is-loading', state === 'loading');
    trainingSyncButton.classList.toggle('is-success', state === 'success');
    trainingSyncButton.classList.toggle('is-idle', state === 'idle');
    trainingSyncButton.classList.toggle('is-table', state === 'table');
    trainingSyncButton.disabled = !isTableView && state === 'loading';

    if (isTableView) {
      trainingSyncButton.setAttribute('aria-label', 'Открыть таблицу тренировок');
      trainingSyncButton.title = 'Открыть таблицу';
      return;
    }

    if (state === 'loading') {
      trainingSyncButton.setAttribute('aria-label', 'Загружается список тренировок');
      trainingSyncButton.title = 'Загружается список тренировок';
      return;
    }

    if (state === 'success') {
      trainingSyncButton.setAttribute('aria-label', 'Список тренировок загружен');
      trainingSyncButton.title = 'Список тренировок загружен';
      return;
    }

    trainingSyncButton.setAttribute('aria-label', 'Синхронизировать список тренировок');
    trainingSyncButton.title = 'Синхронизировать';
  }

  function setTrainingSyncState(state) {
    if (trainingState.syncStateTimer) {
      clearTimeout(trainingState.syncStateTimer);
      trainingState.syncStateTimer = null;
    }

    trainingState.syncState = state;
    renderTrainingActionButton();

    if (state === 'success') {
      trainingState.syncStateTimer = setTimeout(() => setTrainingSyncState('idle'), UI_TIMINGS.trainingSyncSuccessMs);
    }
  }

  function saveTrainingHistoryCache(items) {
    try {
      localStorage.setItem(TRAINING_HISTORY_STORAGE_KEY, JSON.stringify(items || []));
    } catch (_) {}
  }

  function restoreTrainingHistoryCache() {
    let items = [];
    try {
      items = JSON.parse(localStorage.getItem(TRAINING_HISTORY_STORAGE_KEY) || '[]');
    } catch (_) {
      items = [];
    }

    if (!Array.isArray(items) || !items.length) return false;
    trainingState.items = items;
    trainingState.isLoaded = true;
    renderTrainingHistory(trainingState.items);
    return true;
  }

  function getTrainingItemKey(item) {
    return [item.timestamp || '', item.date || '', item.coach || '', item.place || '', item.fio || ''].join('|');
  }

  function getDistinctFilterValues(key) {
    if (isDateFilterKey(key)) {
      const set = new Set();
      trainingState.items.forEach(item => {
        const value = String(item[key] || '—').trim() || '—';
        set.add(value);
      });
      return [...set].sort((a, b) => a.localeCompare(b, 'ru'));
    }

    const counts = new Map();
    trainingState.items.forEach(item => {
      const values = getItemValuesForFilter(item, key);
      values.forEach(value => {
        counts.set(value, (counts.get(value) || 0) + 1);
      });
    });

    return [...counts.entries()]
      .sort((a, b) => {
        if (b[1] !== a[1]) return b[1] - a[1];
        return a[0].localeCompare(b[0], 'ru');
      })
      .map(([value]) => value);
  }

  function splitCoachValues(raw) {
    const value = String(raw || '').trim();
    if (!value) return ['—'];
    const parts = value.split(',').map(x => x.trim()).filter(Boolean);
    return parts.length ? parts : ['—'];
  }

  function getItemValuesForFilter(item, key) {
    if (key === 'coach') return splitCoachValues(item.coach);
    const value = String(item[key] || '—').trim() || '—';
    return [value];
  }

  function closeTrainingFilterMenu() {
    trainingState.activeFilterKey = '';
    collectActiveFilterDraft = null;
    trainingFilterMenu.classList.remove('show');
  }

  function isDateFilterKey(key) {
    return key === 'timestamp' || key === 'date';
  }

  function hasActiveFilter(key) {
    const filter = trainingState.filters[key];
    if (Array.isArray(filter)) return filter.length > 0;
    if (filter && typeof filter === 'object') {
      const hasRange = filter.start !== null || filter.end !== null;
      const hasValues = Array.isArray(filter.values);
      return hasRange || hasValues;
    }
    return false;
  }

  function getDistinctYearsForKey(key) {
    const years = new Set();
    trainingState.items.forEach(item => {
      const ts = parseRuDateTime(item[key]);
      if (ts === null) return;
      years.add(new Date(ts).getFullYear());
    });
    return [...years].sort((a, b) => a - b);
  }

  function getDateBoundsForKey(key) {
    let min = null;
    let max = null;
    trainingState.items.forEach(item => {
      const ts = parseRuDateTime(item[key]);
      if (ts === null) return;
      if (min === null || ts < min) min = ts;
      if (max === null || ts > max) max = ts;
    });
    return { min, max };
  }

  function formatDateInputFromTs(ts) {
    if (ts === null) return '';
    const d = new Date(ts);
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const yyyy = String(d.getFullYear());
    return `${dd}.${mm}.${yyyy}`;
  }

  function parseDateFilterInput(value, isEnd) {
    const parsed = parseDateString(value);
    if (!parsed) return null;
    return buildDateTimestamp(parsed.year, parsed.month, parsed.day, isEnd);
  }

  function wireMaskedDateInput(inputEl) {
    inputEl.addEventListener('input', e => {
      const prevLen = e.target.value.length;
      const prevPos = e.target.selectionStart || 0;
      const digitsBefore = e.target.value.slice(0, prevPos).replace(/\D/g, '').length;
      const formatted = formatDateInput(e.target.value);
      e.target.value = formatted;

      let nextPos = formatted.length;
      let seenDigits = 0;
      for (let i = 0; i < formatted.length; i++) {
        if (/\d/.test(formatted[i])) seenDigits++;
        if (seenDigits >= digitsBefore) {
          nextPos = i + 1;
          break;
        }
      }

      if (formatted.length > prevLen && (formatted.length === 3 || formatted.length === 6)) {
        nextPos = formatted.length;
      }

      e.target.setSelectionRange(nextPos, nextPos);
    });
  }

  function buildDateTimestamp(year, month, day, isEnd) {
    if (!year) return null;
    const y = Number(year);
    const m = month ? Number(month) : (isEnd ? 12 : 1);
    const maxDay = new Date(y, m, 0).getDate();
    const d = day ? Number(day) : (isEnd ? maxDay : 1);
    const hh = isEnd ? 23 : 0;
    const mi = isEnd ? 59 : 0;
    const ss = isEnd ? 59 : 0;
    return new Date(y, m - 1, d, hh, mi, ss).getTime();
  }

  function setFilterMenuPosition(buttonEl) {
    const rect = buttonEl.getBoundingClientRect();
    const pageRect = document.querySelector('.page')?.getBoundingClientRect();

    trainingFilterMenu.classList.add('show');
    const menuRect = trainingFilterMenu.getBoundingClientRect();

    const minLeft = pageRect ? Math.max(8, pageRect.left + 4) : 8;
    const maxRight = pageRect ? pageRect.right - 4 : (document.documentElement.clientWidth - 8);
    const maxLeft = Math.max(minLeft, maxRight - menuRect.width);
    const preferredLeft = rect.left - 12;

    const minTop = 8;
    const maxBottom = pageRect ? Math.min(pageRect.bottom - 4, window.innerHeight - 8) : (window.innerHeight - 8);
    const openDownTop = rect.bottom + 4;
    const openUpTop = rect.top - menuRect.height - 4;
    let finalTop = openDownTop;
    if (openDownTop + menuRect.height > maxBottom && openUpTop >= minTop) {
      finalTop = openUpTop;
    }
    finalTop = Math.min(Math.max(finalTop, minTop), Math.max(minTop, maxBottom - menuRect.height));

    trainingFilterMenu.style.top = `${finalTop}px`;
    trainingFilterMenu.style.left = `${Math.min(Math.max(preferredLeft, minLeft), maxLeft)}px`;
  }

  function openTrainingFilterMenu(key, buttonEl) {
    const draft = trainingState.filterDrafts[key] || null;
    const allValues = getDistinctFilterValues(key);
    const baseFilter = draft ? draft.filter : trainingState.filters[key];
    const selected = Array.isArray(baseFilter)
      ? new Set(baseFilter)
      : (baseFilter && typeof baseFilter === 'object' && Array.isArray(baseFilter.values) && !isDateFilterKey(key)
        ? new Set(baseFilter.values)
        : new Set(allValues));

    trainingState.activeFilterKey = key;

    let localSortDir = typeof draft?.sortDir === 'number'
      ? draft.sortDir
      : (trainingState.sortKey === key ? trainingState.sortDir : 0);
    const sortAscActive = localSortDir === 1;
    const sortDescActive = localSortDir === -1;

    function saveDraft(filterValue) {
      const filterCopy = Array.isArray(filterValue)
        ? [...filterValue]
        : (filterValue && typeof filterValue === 'object'
          ? { ...filterValue, values: Array.isArray(filterValue.values) ? [...filterValue.values] : filterValue.values }
          : filterValue);
      trainingState.filterDrafts[key] = {
        filter: filterCopy,
        sortDir: localSortDir
      };
    }

    function toggleLocalSort(nextDir) {
      localSortDir = localSortDir === nextDir ? 0 : nextDir;
    }

    if (isDateFilterKey(key)) {
      const dateBounds = getDateBoundsForKey(key);
      const dateFilter = baseFilter && typeof baseFilter === 'object'
        ? baseFilter
        : { start: null, end: null, values: null };

      const selected = Array.isArray(dateFilter.values)
        ? new Set(dateFilter.values)
        : new Set(allValues);

      const defaultStartTs = dateBounds.min;
      const defaultEndTs = dateBounds.max;
      const startInputValue = formatDateInputFromTs(dateFilter.start !== null ? dateFilter.start : defaultStartTs);
      const endInputValue = formatDateInputFromTs(dateFilter.end !== null ? dateFilter.end : defaultEndTs);

      trainingFilterMenu.innerHTML = `
        <div class="training-filter-actions" style="margin-bottom:0.35rem;">
          <button type="button" data-action="sort-asc" class="${sortAscActive ? 'active' : ''}">А > Я</button>
          <button type="button" data-action="sort-desc" class="${sortDescActive ? 'active' : ''}">Я < А</button>
        </div>
        <div style="font-size:0.85rem;margin-bottom:0.25rem;">Дата начала</div>
        <input id="startDateInput" class="training-filter-search" type="text" inputmode="numeric" maxlength="10" placeholder="ДД.ММ.ГГГГ" value="${escapeHtml(startInputValue)}" />
        <div style="font-size:0.85rem;margin:0.35rem 0 0.25rem;">Дата конца</div>
        <input id="endDateInput" class="training-filter-search" type="text" inputmode="numeric" maxlength="10" placeholder="ДД.ММ.ГГГГ" value="${escapeHtml(endInputValue)}" />
        <div class="training-filter-actions" style="margin-top:0.35rem;">
          <button type="button" data-action="all">Все даты</button>
          <button type="button" data-action="reset">Сбросить</button>
        </div>
        <input class="training-filter-search" id="dateSearchInput" type="text" placeholder="Поиск дат..." />
        <div class="training-filter-options" id="dateOptions"></div>
        <div class="training-filter-actions" style="margin-top:0.35rem;">
          <button type="button" data-action="apply">Применить</button>
        </div>
      `;

      const startDateInput = trainingFilterMenu.querySelector('#startDateInput');
      const endDateInput = trainingFilterMenu.querySelector('#endDateInput');
      const dateSearchInput = trainingFilterMenu.querySelector('#dateSearchInput');
      const dateOptions = trainingFilterMenu.querySelector('#dateOptions');

      wireMaskedDateInput(startDateInput);
      wireMaskedDateInput(endDateInput);

      function getRangeFilteredValues() {
        const startTs = parseDateFilterInput(startDateInput.value, false);
        const endTs = parseDateFilterInput(endDateInput.value, true);
        const effectiveStart = startTs !== null ? startTs : defaultStartTs;
        const effectiveEnd = endTs !== null ? endTs : defaultEndTs;

        return allValues.filter(value => {
          const ts = parseRuDateTime(value);
          if (ts === null) return false;
          if (effectiveStart !== null && ts < effectiveStart) return false;
          if (effectiveEnd !== null && ts > effectiveEnd) return false;
          return true;
        });
      }

      function normalizeSelectedByRange() {
        const available = new Set(getRangeFilteredValues());
        [...selected].forEach(v => {
          if (!available.has(v)) selected.delete(v);
        });
      }

      function drawDateOptions(filterText = '') {
        const q = filterText.trim().toLowerCase();
        const rangeValues = getRangeFilteredValues();
        normalizeSelectedByRange();
        dateOptions.innerHTML = '';
        rangeValues
          .filter(v => !q || v.toLowerCase().includes(q))
          .forEach(v => {
            const id = `opt_${key}_${Math.random().toString(36).slice(2)}`;
            const label = document.createElement('label');
            label.className = 'training-filter-option';
            label.htmlFor = id;
            label.innerHTML = `<input id="${id}" type="checkbox" ${selected.has(v) ? 'checked' : ''}> ${escapeHtml(v)}`;
            const cb = label.querySelector('input');
            cb.addEventListener('change', () => {
              if (cb.checked) selected.add(v);
              else selected.delete(v);
              saveDraft({
                start: parseDateFilterInput(startDateInput.value, false),
                end: parseDateFilterInput(endDateInput.value, true),
                values: [...selected]
              });
            });
            dateOptions.appendChild(label);
          });
      }

      drawDateOptions();
      dateSearchInput.addEventListener('input', () => drawDateOptions(dateSearchInput.value));
      startDateInput.addEventListener('input', () => {
        selected.clear();
        getRangeFilteredValues().forEach(v => selected.add(v));
        drawDateOptions(dateSearchInput.value);
        saveDraft({
          start: parseDateFilterInput(startDateInput.value, false),
          end: parseDateFilterInput(endDateInput.value, true),
          values: [...selected]
        });
      });
      endDateInput.addEventListener('input', () => {
        selected.clear();
        getRangeFilteredValues().forEach(v => selected.add(v));
        drawDateOptions(dateSearchInput.value);
        saveDraft({
          start: parseDateFilterInput(startDateInput.value, false),
          end: parseDateFilterInput(endDateInput.value, true),
          values: [...selected]
        });
      });

      collectActiveFilterDraft = () => {
        saveDraft({
          start: parseDateFilterInput(startDateInput.value, false),
          end: parseDateFilterInput(endDateInput.value, true),
          values: [...selected]
        });
      };

      function applyDateFilter() {
        const startTs = parseDateFilterInput(startDateInput.value, false);
        const endTs = parseDateFilterInput(endDateInput.value, true);
        const rangeValues = getRangeFilteredValues();
        const selectedValues = (rangeValues.length > 0 && selected.size === rangeValues.length) ? null : [...selected];

        const effectiveStart = startTs !== null ? startTs : defaultStartTs;
        const effectiveEnd = endTs !== null ? endTs : defaultEndTs;
        const isDefaultRange = effectiveStart === defaultStartTs && effectiveEnd === defaultEndTs;

        if (isDefaultRange && !selectedValues) {
          trainingState.filters[key] = null;
        } else {
          trainingState.filters[key] = { start: effectiveStart, end: effectiveEnd, values: selectedValues };
        }
        if (localSortDir !== 0) {
          trainingState.sortKey = key;
          trainingState.sortDir = localSortDir;
        } else if (trainingState.sortKey === key) {
          trainingState.sortKey = '';
          trainingState.sortDir = 0;
        }
        delete trainingState.filterDrafts[key];
        closeTrainingFilterMenu();
        renderTrainingHistory(trainingState.items);
      }

      trainingFilterMenu.addEventListener('keydown', e => {
        if (e.key !== 'Enter') return;
        const target = e.target;
        if (!(target instanceof HTMLElement)) return;
        if (!target.closest('#startDateInput, #endDateInput, #dateSearchInput')) return;
        e.preventDefault();
        applyDateFilter();
      });

      trainingFilterMenu.querySelectorAll('button[data-action]').forEach(btn => {
        btn.addEventListener('click', () => {
          const action = btn.dataset.action;
          if (action === 'sort-asc') {
            toggleLocalSort(1);
            saveDraft({
              start: parseDateFilterInput(startDateInput.value, false),
              end: parseDateFilterInput(endDateInput.value, true),
              values: [...selected]
            });
            openTrainingFilterMenu(key, buttonEl);
          } else if (action === 'sort-desc') {
            toggleLocalSort(-1);
            saveDraft({
              start: parseDateFilterInput(startDateInput.value, false),
              end: parseDateFilterInput(endDateInput.value, true),
              values: [...selected]
            });
            openTrainingFilterMenu(key, buttonEl);
          } else if (action === 'all') {
            const rangeValues = getRangeFilteredValues();
            const isAllSelected = rangeValues.length > 0 && rangeValues.every(v => selected.has(v));
            if (isAllSelected) {
              rangeValues.forEach(v => selected.delete(v));
            } else {
              rangeValues.forEach(v => selected.add(v));
            }
            drawDateOptions(dateSearchInput.value);
            saveDraft({
              start: parseDateFilterInput(startDateInput.value, false),
              end: parseDateFilterInput(endDateInput.value, true),
              values: [...selected]
            });
          } else if (action === 'reset') {
            trainingState.filters[key] = null;
            delete trainingState.filterDrafts[key];
            openTrainingFilterMenu(key, buttonEl);
            renderTrainingHistory(trainingState.items);
          } else if (action === 'apply') {
            applyDateFilter();
          }
        });
      });
    } else {
      const isCoachFilter = key === 'coach';
      const initialMatchMode = (baseFilter && typeof baseFilter === 'object' && baseFilter.matchMode === 'and') ? 'and' : 'or';
      let localMatchMode = initialMatchMode;

      trainingFilterMenu.innerHTML = `
        <div class="training-filter-actions" style="margin-bottom:0.35rem;">
          <button type="button" data-action="sort-asc" class="${sortAscActive ? 'active' : ''}">А > Я</button>
          <button type="button" data-action="sort-desc" class="${sortDescActive ? 'active' : ''}">Я < А</button>
        </div>
        ${isCoachFilter ? `<div class="training-filter-actions" style="margin-bottom:0.35rem;"><button type="button" data-action="match-mode" class="active">${localMatchMode === 'and' ? 'И' : 'Или'}</button></div>` : ''}
        <input class="training-filter-search" type="text" placeholder="Поиск..." />
        <div class="training-filter-actions">
          <button type="button" data-action="all">Все</button>
          <button type="button" data-action="reset">Сбросить</button>
        </div>
        <div class="training-filter-options"></div>
        <div class="training-filter-actions" style="margin-top:0.35rem;">
          <button type="button" data-action="apply">Применить</button>
        </div>
      `;

      const search = trainingFilterMenu.querySelector('.training-filter-search');
      const optionsBox = trainingFilterMenu.querySelector('.training-filter-options');
      const matchModeBtn = trainingFilterMenu.querySelector('button[data-action="match-mode"]');

      function getFilterPayload() {
        const values = [...selected];
        if (!isCoachFilter) return values;
        return { values, matchMode: localMatchMode };
      }

      function drawOptions(filterText = '') {
        const q = filterText.trim().toLowerCase();
        optionsBox.innerHTML = '';
        allValues
          .filter(v => !q || v.toLowerCase().includes(q))
          .forEach(v => {
            const id = `opt_${key}_${Math.random().toString(36).slice(2)}`;
            const label = document.createElement('label');
            label.className = 'training-filter-option';
            label.htmlFor = id;
            label.innerHTML = `<input id="${id}" type="checkbox" ${selected.has(v) ? 'checked' : ''}> ${escapeHtml(v)}`;
            const cb = label.querySelector('input');
            cb.addEventListener('change', () => {
              if (cb.checked) selected.add(v);
              else selected.delete(v);
              saveDraft(getFilterPayload());
            });
            optionsBox.appendChild(label);
          });
      }

      drawOptions();
      search.addEventListener('input', () => drawOptions(search.value));
      trainingFilterMenu.addEventListener('keydown', e => {
        if (e.key !== 'Enter') return;
        const target = e.target;
        if (!(target instanceof HTMLElement)) return;
        if (!target.closest('.training-filter-search')) return;
        e.preventDefault();
        const applyBtn = trainingFilterMenu.querySelector('button[data-action="apply"]');
        if (applyBtn) applyBtn.click();
      });
      collectActiveFilterDraft = () => saveDraft(getFilterPayload());

      trainingFilterMenu.querySelectorAll('button[data-action]').forEach(btn => {
        btn.addEventListener('click', () => {
          const action = btn.dataset.action;
          if (action === 'sort-asc') {
            toggleLocalSort(1);
            saveDraft(getFilterPayload());
            openTrainingFilterMenu(key, buttonEl);
          } else if (action === 'sort-desc') {
            toggleLocalSort(-1);
            saveDraft(getFilterPayload());
            openTrainingFilterMenu(key, buttonEl);
          } else if (action === 'match-mode') {
            localMatchMode = localMatchMode === 'and' ? 'or' : 'and';
            if (matchModeBtn) {
              matchModeBtn.textContent = localMatchMode === 'and' ? 'И' : 'Или';
            }
            saveDraft(getFilterPayload());
          } else if (action === 'all') {
            const isAllSelected = allValues.length > 0 && allValues.every(v => selected.has(v));
            if (isAllSelected) selected.clear();
            else allValues.forEach(v => selected.add(v));
            drawOptions(search.value);
            saveDraft(getFilterPayload());
          } else if (action === 'reset') {
            selected.clear();
            drawOptions(search.value);
            saveDraft(getFilterPayload());
          } else if (action === 'apply') {
            const allSelected = selected.size === allValues.length;
            if (allSelected && (!isCoachFilter || localMatchMode === 'or')) {
              trainingState.filters[key] = null;
            } else if (isCoachFilter) {
              trainingState.filters[key] = { values: [...selected], matchMode: localMatchMode };
            } else {
              trainingState.filters[key] = [...selected];
            }
            if (localSortDir !== 0) {
              trainingState.sortKey = key;
              trainingState.sortDir = localSortDir;
            } else if (trainingState.sortKey === key) {
              trainingState.sortKey = '';
              trainingState.sortDir = 0;
            }
            delete trainingState.filterDrafts[key];
            closeTrainingFilterMenu();
            renderTrainingHistory(trainingState.items);
          }
        });
      });
    }

    setFilterMenuPosition(buttonEl);
  }

  function parseRuDateTime(value) {
    const str = String(value || '').trim();
    const m = str.match(/^(\d{2})\.(\d{2})\.(\d{4})(?:\s+(\d{2}):(\d{2}):(\d{2}))?$/);
    if (!m) return null;
    const dd = Number(m[1]);
    const mm = Number(m[2]) - 1;
    const yyyy = Number(m[3]);
    const hh = Number(m[4] || 0);
    const mi = Number(m[5] || 0);
    const ss = Number(m[6] || 0);
    return new Date(yyyy, mm, dd, hh, mi, ss).getTime();
  }

  function getSortedTrainingItems(items) {
    const filtered = items.filter(item => {
      return ['timestamp', 'date', 'coach', 'place'].every(key => {
        const filter = trainingState.filters[key];
        if (!filter) return true;

        if (Array.isArray(filter)) {
          const values = getItemValuesForFilter(item, key);
          return values.some(v => filter.includes(v));
        }

        if (key === 'coach' && filter && typeof filter === 'object' && Array.isArray(filter.values)) {
          const values = getItemValuesForFilter(item, key);
          const selectedValues = filter.values;
          if (!selectedValues.length) return false;
          if (filter.matchMode === 'and') {
            return selectedValues.every(v => values.includes(v));
          }
          return selectedValues.some(v => values.includes(v));
        }

        if (isDateFilterKey(key) && typeof filter === 'object') {
          const value = String(item[key] || '—').trim() || '—';
          if (Array.isArray(filter.values) && !filter.values.includes(value)) return false;

          const ts = parseRuDateTime(item[key]);
          if (ts === null) return false;
          if (filter.start !== null && ts < filter.start) return false;
          if (filter.end !== null && ts > filter.end) return false;
          return true;
        }

        return true;
      });
    });

    if (!trainingState.sortKey || trainingState.sortDir === 0) return [...filtered];

    const dir = trainingState.sortDir;
    const key = trainingState.sortKey;

    return [...filtered].sort((a, b) => {
      if (key === 'timestamp' || key === 'date') {
        const at = parseRuDateTime(a[key]);
        const bt = parseRuDateTime(b[key]);
        if (at !== null && bt !== null && at !== bt) return at > bt ? dir : -dir;
      }

      const av = String(a[key] || '').toLowerCase();
      const bv = String(b[key] || '').toLowerCase();
      if (av === bv) return 0;
      return av > bv ? dir : -dir;
    });
  }

  function updateTrainingSortUi() {
    trainingSortButtons.forEach(btn => {
      const active = btn.dataset.sortKey === trainingState.sortKey && trainingState.sortDir !== 0;
      btn.classList.toggle('active', active);
      let mark = '';
      if (active) mark = trainingState.sortDir === 1 ? '↑' : '↓';
      btn.setAttribute('data-sort-mark', mark);
    });

  }

  function preserveViewportOnCollapse(beforeY) {
    requestAnimationFrame(() => {
      const afterY = window.scrollY;
      if (afterY < beforeY) {
        window.scrollTo(0, beforeY);
      }
    });
  }

  function renderTrainingHistory(items) {
    trainingList.innerHTML = '';

    const maxCount = getMaxVisibleCount();
    trainingVisibleCountInput.max = String(maxCount);
    if (trainingState.visibleCount > maxCount) {
      trainingState.visibleCount = maxCount;
      trainingVisibleCountInput.value = String(maxCount);
    }

    if (!items || !items.length) {
      trainingList.innerHTML = '<div class="placeholder" style="padding:0.75rem 0.6rem;font-size:1rem;">История тренировок не найдена.</div>';
      updateTrainingSortUi();
      return;
    }

    const sorted = getSortedTrainingItems(items);

    if (!sorted.length) {
      trainingList.innerHTML = '<div class="placeholder" style="padding:0.75rem 0.6rem;font-size:1rem;">История тренировок не найдена.</div>';
      updateTrainingSortUi();
      return;
    }

    const limitedItems = sorted.slice(0, trainingState.visibleCount);

    limitedItems.forEach(item => {
      const card = document.createElement('div');
      card.className = 'training-item';

      const itemKey = getTrainingItemKey(item);

      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'training-toggle';
      const coachLinesHtml = splitCoachValues(item.coach)
        .map(v => escapeHtml(v))
        .join('<br>');
      toggle.innerHTML = `<span>${escapeHtml(item.date || '')}</span><span>${coachLinesHtml}</span><span>${escapeHtml(item.place || '')}</span>`;

      const isOpen = trainingState.opened.has(itemKey);
      card.classList.toggle('open', isOpen);
      toggle.setAttribute('aria-expanded', String(isOpen));

      const fio = document.createElement('div');
      fio.className = 'training-fio-list';

      const groupsWrap = document.createElement('div');
      groupsWrap.className = 'training-fio-groups';

      const groups = Array.isArray(item.fioGroups) ? item.fioGroups : [];
      if (!groups.length) {
        groupsWrap.textContent = item.fio || '—';
      } else {
        groups.forEach(groupItem => {
          const col = document.createElement('div');
          col.className = 'training-fio-group';

          const title = document.createElement('div');
          title.className = 'training-fio-group-title';
          title.textContent = groupItem.group || NO_GROUP_LABEL;

          col.appendChild(title);

          (groupItem.names || []).forEach(name => {
            const row = document.createElement('div');
            row.className = 'training-fio-name';
            row.textContent = name;
            col.appendChild(row);
          });

          groupsWrap.appendChild(col);
        });
      }

      const timestampMeta = document.createElement('div');
      timestampMeta.className = 'training-meta-timestamp';
      timestampMeta.textContent = `Отметка времени: ${item.timestamp || '—'}`;

      fio.appendChild(timestampMeta);
      fio.appendChild(groupsWrap);

      card.appendChild(toggle);
      card.appendChild(fio);

      toggle.addEventListener('click', () => {
        const beforeY = window.scrollY;
        const willOpen = !card.classList.contains('open');
        card.classList.toggle('open', willOpen);
        toggle.setAttribute('aria-expanded', String(willOpen));
        if (willOpen) trainingState.opened.add(itemKey);
        else {
          trainingState.opened.delete(itemKey);
          preserveViewportOnCollapse(beforeY);
        }
      });

      trainingList.appendChild(card);
    });

    updateTrainingSortUi();
  }

  function loadTrainingHistory(force = false) {
    if (!force && trainingState.isLoaded) {
      setTrainingSyncState('idle');
      return;
    }

    const requestId = ++trainingState.requestId;
    setTrainingSyncState('loading');

    google.script.run
      .withSuccessHandler(items => {
        if (requestId !== trainingState.requestId) return;
        trainingState.items = Array.isArray(items) ? items : [];
        trainingState.isLoaded = true;
        saveTrainingHistoryCache(trainingState.items);
        renderTrainingHistory(trainingState.items);
        setTrainingSyncState('success');
      })
      .withFailureHandler(() => {
        if (requestId !== trainingState.requestId) return;
        setTrainingSyncState('idle');
      })
      .getTrainingHistory();
  }

  trainingSortButtons.forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      const key = btn.dataset.sortKey;
      if (trainingState.activeFilterKey === key && trainingFilterMenu.classList.contains('show')) {
        closeTrainingFilterMenu();
        return;
      }
      openTrainingFilterMenu(key, btn);
    });
  });

  document.addEventListener('mousedown', e => {
    if (!trainingFilterMenu.classList.contains('show')) return;
    if (trainingFilterMenu.contains(e.target)) return;
    if (e.target instanceof Element && e.target.closest('.training-sort')) return;
    if (typeof collectActiveFilterDraft === 'function') {
      collectActiveFilterDraft();
    }
    closeTrainingFilterMenu();
  });

  function getMaxVisibleCount() {
    return Math.max(1, trainingState.items.length || 1);
  }

  function applyVisibleCountFromInput() {
    const maxCount = getMaxVisibleCount();
    trainingVisibleCountInput.max = String(maxCount);
    const parsed = Number.parseInt(trainingVisibleCountInput.value, 10);
    const fallback = Math.min(5, maxCount);
    const safeValue = Number.isFinite(parsed)
      ? Math.min(Math.max(parsed, 1), maxCount)
      : fallback;
    trainingState.visibleCount = safeValue;
    trainingVisibleCountInput.value = String(safeValue);
    renderTrainingHistory(trainingState.items);
  }

  trainingVisibleCountInput.addEventListener('blur', applyVisibleCountFromInput);
  trainingVisibleCountInput.addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    trainingVisibleCountInput.blur();
  });

  function setTrainingView(view) {
    const isTable = view === 'table';
    trainingState.view = isTable ? 'table' : 'list';
    trainingListView.classList.toggle('hidden', isTable);
    trainingTableView.classList.toggle('hidden', !isTable);
    trainingViewListBtn.classList.toggle('active', !isTable);
    trainingViewTableBtn.classList.toggle('active', isTable);
    trainingVisibleCountWrap.classList.toggle('hidden', isTable);
    renderTrainingActionButton();
  }

  trainingViewListBtn.addEventListener('click', () => setTrainingView('list'));
  trainingViewTableBtn.addEventListener('click', () => setTrainingView('table'));
  trainingSyncButton.addEventListener('click', () => {
    if (trainingState.view === 'table') {
      if (!TRAINING_SHEET_URL) {
        showToast('Таблица ответов на тренировки ДБВv6 ещё не подключена.', 'warning');
        return;
      }
      window.open(TRAINING_SHEET_URL, '_blank', 'noopener');
      return;
    }

    loadTrainingHistory(true);
  });

  function renderResult(row, data) {
    const rowId = getRowId(row);
    const rowState = ensureAttendanceState(rowId);
    const cell = row.cells[1];
    cell.innerHTML = '';

    if (!data || !data.options || data.options.length === 0 || data.options.length > 3) {
      rowState.options = [];
      rowState.selectedFio = '';
      rowState.selectionMode = 'auto';
      cell.innerText = '—';
      return;
    }

    rowState.options = [...data.options];

    const hasManualSelection = rowState.selectionMode === 'manual'
      && rowState.options.includes(rowState.selectedFio);
    const selectedValue = hasManualSelection
      ? rowState.selectedFio
      : (rowState.options.includes(data.selected) ? data.selected : '');

    rowState.selectedFio = selectedValue;
    rowState.selectionMode = hasManualSelection ? 'manual' : 'auto';

    const wrap = document.createElement('div');
    wrap.className = 'fio-list';

    rowState.options.forEach(fio => {
      const btn = document.createElement('div');
      btn.className = 'fio-option';
      btn.innerText = fio;
      if (fio === selectedValue) btn.classList.add('selected');

      btn.addEventListener('click', () => {
        [...wrap.children].forEach(b => b.classList.remove('selected'));
        btn.classList.add('selected');
        rowState.selectedFio = fio;
        rowState.selectionMode = 'manual';
      });

      wrap.appendChild(btn);
    });

    cell.appendChild(wrap);
  }

  function runMatch() {
    const rows = [...tbody.rows];
    const changedRows = [];

    rows.forEach(row => {
      const rowId = getRowId(row);
      const rowState = ensureAttendanceState(rowId);
      const input = normalizeAttendanceInput(row.cells[0].innerText);
      if (rowState.lastMatchedInput !== input) {
        changedRows.push({ row, rowState, input });
      }
    });

    if (!changedRows.length) return Promise.resolve();

    const inputs = changedRows.map(item => item.input);
    let authSnapshot;
    try {
      authSnapshot = getCurrentAuthCredentials();
    } catch (_error) {
      matchInFlight = false;
      return Promise.resolve();
    }

    matchInFlight = true;

    return new Promise(resolve => {
      google.script.run
        .withSuccessHandler(results => {
          if (!Array.isArray(results) || results.length !== changedRows.length) {
            matchInFlight = false;
            showAttendanceNotice('Сервер вернул некорректный ответ при подборе ФИО');
            resolve();
            return;
          }
          let hasUnmatchedNames = false;
          results.forEach((data, i) => {
            const changed = changedRows[i];
            if (!changed || !changed.row.isConnected) return;
            if (changed.input && (!data || !Array.isArray(data.options) || !data.options.length)) {
              hasUnmatchedNames = true;
            }
            renderResult(changed.row, data);
            changed.rowState.lastMatchedInput = changed.input;
          });
          matchInFlight = false;
          if (hasUnmatchedNames) {
            showAttendanceNotice('Не удалось подобрать полное ФИО для одной или нескольких строк');
          }
          resolve();
        })
        .withFailureHandler(error => {
          matchInFlight = false;
          const message = String(error && error.message || error || '').trim();
          showAttendanceNotice(message
            ? 'Не удалось подобрать полные ФИО: ' + message
            : 'Не удалось подобрать полные ФИО. Проверьте доступ и данные спортсменов.');
          resolve();
        })
        .findNames(
          inputs,
          authSnapshot.login,
          authSnapshot.password,
          authSnapshot.snils,
          authSnapshot.adminAccessToken
        );
    });
  }

  hydrateExistingRows();
  const hasCachedTrainingHistory = restoreTrainingHistoryCache();
  loadTrainingHistory(hasCachedTrainingHistory);

  // История тренировок запрашивается повторно после восстановления bridge.
  // Если первый запрос ещё ожидает handshake, второй не создаётся.
  window.addEventListener('dbv6:bridge-connected', () => {
    if (trainingState.syncState !== 'loading') {
      loadTrainingHistory(true);
    }
  });
  if (window.DBV6Bridge && window.DBV6Bridge.isConnected() &&
      trainingState.syncState !== 'loading') {
    loadTrainingHistory(true);
  }

  async function openAttendanceForm() {
    // Редактирование черновика и отправка формы — отдельные операции.
    flushAttendanceDraftJournalUpdate();
    attendanceDraftLogOperation = null;
    const formLogSessionId = LOG_SESSION_ID;
    const formLogOperation = logUserActionClient('Нажал кнопку «Заполнить форму»', formLogSessionId);
    logLocalDataClient(getAttendanceDraftLogText(), formLogSessionId, formLogOperation);
    const writeFormLogResult = value => updateLogOperationClient(formLogOperation, { result: value });
    const accessAllowed = currentAuthSession
      ? updateTrainingFillAccessFromAuth({ canFillTraining: currentAuthSession.serverCanFillTraining === true })
      : applyCachedTrainingFillAccess();
    if (!accessAllowed) {
      const message = 'Доступ к отметкам тренировок отсутствует или срок административного доступа истёк.';
      writeFormLogResult('Не удалось открыть форму: ' + message);
      showAttendanceNotice(message);
      return;
    }
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
      latestMatchPromise = runMatch();
    }

    if (matchInFlight) {
      await latestMatchPromise;
    }

    const rows = [...tbody.rows];
    const hasUnselectedRows = rows.some(r => {
      const options = r.querySelectorAll('.fio-option');
      if (!options.length) return false;
      return !r.querySelector('.fio-option.selected');
    });

    if (hasUnselectedRows) {
      const message = 'Выберите все ФИО';
      writeFormLogResult('Не удалось открыть форму: ' + message + '. Выбрано: ' + getAttendanceSelectedValues().join(', '));
      showAttendanceNotice(message);
      return;
    }

    if (!CLIENT_CONFIG.urls.attendanceForm) {
      const message = 'Форма посещаемости ДБВv6 ещё не подключена.';
      writeFormLogResult('Не удалось открыть форму: ' + message + '. Выбрано: ' + getAttendanceSelectedValues().join(', '));
      showAttendanceNotice(message);
      return;
    }

    const values = getAttendanceSelectedValues();

    const prefillValue = encodeURIComponent(values.join('\n'));
    const url = `${CLIENT_CONFIG.urls.attendanceForm}=${prefillValue}`;
    const openedWindow = window.open(url, '_blank');
    if (!openedWindow) {
      const message = 'Браузер заблокировал открытие формы.';
      writeFormLogResult('Не удалось открыть форму: ' + message + ' Выбрано: ' + values.join(', '));
      showAttendanceNotice(message);
      return;
    }
    localStorage.setItem(ATTENDANCE_DRAFT_DELETE_AFTER_KEY, String(Date.now() + ATTENDANCE_DRAFT_TTL_MS));
    writeFormLogResult(values.join(', '));
  }
, placeholder: '' };
    return { ...editRule, ...fieldConfig, ruleKey: fieldConfig.rule };
  }

  function isDocumentFieldEditable(rule) {
    if (!rule) return false;
    if (rule.editable === true) return true;
    if (rule.editable !== 'admin' || !currentAuthSession) return false;
    return Boolean(getActiveDocumentAthleteAdminFio(currentAuthSession.adminFio));
  }

  function getDocumentDraftKey() {
    if (!currentAuthSession || !currentAuthSession.identity) return '';
    const identity = currentAuthSession.identity;
    return [identity.fio, identity.birthDate, formatSnilsInput(identity.snils || '')].join('\u001f');
  }

  function readDocumentDrafts() {
    try {
      const drafts = JSON.parse(localStorage.getItem(DOCUMENT_EDIT_DRAFTS_STORAGE_KEY) || '{}');
      return drafts && typeof drafts === 'object' ? drafts : {};
    } catch (_) {
      return {};
    }
  }

  function writeDocumentDraft(draftKey, draftValues) {
    if (!draftKey) return;
    const drafts = readDocumentDrafts();
    if (Object.keys(draftValues).length) {
      drafts[draftKey] = { values: draftValues };
    } else {
      delete drafts[draftKey];
    }
    try {
      localStorage.setItem(DOCUMENT_EDIT_DRAFTS_STORAGE_KEY, JSON.stringify(drafts));
    } catch (_) {}
  }

  function flushDocumentDraftSave(draftKey) {
    if (!draftKey) return;
    const pending = documentDraftSaveTimers.get(draftKey);
    if (!pending) return;
    clearTimeout(pending.timer);
    documentDraftSaveTimers.delete(draftKey);
    writeDocumentDraft(draftKey, pending.draftValues);
  }

  function flushAllDocumentDraftSaves() {
    [...documentDraftSaveTimers.keys()].forEach(flushDocumentDraftSave);
  }

  function writeCurrentDocumentDraft(docsRow = currentDocsRow) {
    flushDocumentDraftSave(docsRow.draftKey);
    writeDocumentDraft(docsRow.draftKey, docsRow.draftValues);
  }

  function scheduleDocumentDraftSave(docsRow = currentDocsRow) {
    const draftKey = docsRow.draftKey;
    if (!draftKey) return;
    flushDocumentDraftSave(draftKey);
    const draftValues = { ...docsRow.draftValues };
    const timer = setTimeout(() => {
      const pending = documentDraftSaveTimers.get(draftKey);
      if (!pending || pending.timer !== timer) return;
      documentDraftSaveTimers.delete(draftKey);
      writeDocumentDraft(draftKey, draftValues);
    }, DOCUMENT_DRAFT_SAVE_DEBOUNCE_MS);
    documentDraftSaveTimers.set(draftKey, { timer, draftValues });
  }

  function setDocumentDraftValue(colIndex, value, docsRow = currentDocsRow) {
    const columnName = docsRow.header[colIndex];
    if (!columnName) return;

    const normalizedValue = String(value ?? '');
    const serverValue = String(docsRow.serverRow[colIndex] ?? '');
    if (normalizedValue === serverValue) {
      delete docsRow.draftValues[columnName];
    } else {
      docsRow.draftValues[columnName] = normalizedValue;
    }
    scheduleDocumentDraftSave(docsRow);
  }

  function removeDocumentDraftValue(colIndex, docsRow = currentDocsRow) {
    const columnName = docsRow.header[colIndex];
    if (!columnName) return;
    delete docsRow.draftValues[columnName];
    writeCurrentDocumentDraft(docsRow);
  }

  function moveCurrentDocumentDraftToCurrentIdentity(previousDraftKey) {
    const nextDraftKey = getDocumentDraftKey();
    if (!previousDraftKey || previousDraftKey === nextDraftKey) return;

    flushDocumentDraftSave(previousDraftKey);
    writeDocumentDraft(previousDraftKey, {});
    currentDocsRow.draftKey = nextDraftKey;
    writeCurrentDocumentDraft();
  }

  window.addEventListener('pagehide', () => {
    flushAllDocumentDraftSaves();
    writeCurrentDocumentDraft();
    flushAttendanceDraftJournalUpdate();
  });

  function applyInputSpecial(rawValue, rule) {
    return window.DBV6EditRules.formatInput(
      rule.ruleKey,
      rawValue,
      rule,
      { formatDateInput, formatSnilsInput }
    );
  }

  function isValidFieldValue(trimmedValue, rule) {
    return window.DBV6EditRules.isValidValue(
      rule.ruleKey,
      trimmedValue,
      rule,
      CLIENT_CONFIG.validation
    );
  }

  function getUserFacingErrorMessage(message) {
    const text = String(message || '').trim();
    const isConnectionError = /failed to fetch|networkerror|network error|network request failed|iframe bridge.*(?:соедин|20 секунд)|не удалось установить iframe bridge/i.test(text);
    return isConnectionError
      ? 'Ошибка соединения. Попробуйте ещё раз.'
      : text;
  }

  function setErrorMessage(message, type = 'warning', sessionId = LOG_SESSION_ID) {
    const text = String(message || '').trim();
    dom.error.textContent = getUserFacingErrorMessage(text);
  }

  function getAuthMessageType(message) {
    return /(?:СНИЛС|введите ФИО|дату рождения)/i.test(String(message || '')) ? 'warning' : 'error';
  }

  function showToast(message, type = 'success', autoHide = true) {
    const text = String(message || '').trim();
    const toast = document.createElement('div');
    toast.className = `toast ${type === 'error' ? 'error' : type === 'warning' ? 'warning' : type === 'loading' ? 'loading' : 'success'}`;
    toast.textContent = type === 'error' ? getUserFacingErrorMessage(text) : text;
    dom.toastContainer.appendChild(toast);
    if (autoHide) setTimeout(() => toast.remove(), CLIENT_CONFIG.timings.toastAutoHideMs);
    return toast;
  }

  function closeToast(toast) {
    if (toast && toast.isConnected) toast.remove();
  }

  function updateCurrentIdentityAfterSave(columnName, value, response = {}) {
    if (!currentAuthSession || !currentAuthSession.identity) return false;
    const identity = currentAuthSession.identity;
    const previousIdentity = { fio: identity.fio, birthDate: identity.birthDate };
    const candidateWasCurrentUser = candidateMatchesIdentity(identity);

    if (response.authIdentity && typeof response.authIdentity === 'object') {
      identity.fio = String(response.authIdentity.fio || '').trim();
      identity.birthDate = toServerDate(response.authIdentity.birthDate) || '';
      identity.snils = String(response.authIdentity.snils || '').replace(/\D/g, '');
    } else if (columnName === CLIENT_CONFIG.authFields.login) {
      identity.fio = String(value || '').trim();
    } else if (columnName === CLIENT_CONFIG.authFields.password) {
      identity.birthDate = toServerDate(value) || String(value || '').trim();
    } else if (columnName === CLIENT_CONFIG.authFields.snils) {
      identity.snils = String(value || '').replace(/\D/g, '');
    }

    if (!identity.fio || !identity.birthDate) return false;
    if (typeof response.canFillTraining === 'boolean') {
      currentAuthSession.serverCanFillTraining = response.canFillTraining === true;
    }
    const adminAllowed = Boolean(getActiveDocumentAthleteAdminFio(currentAuthSession.adminFio));
    currentAuthSession.canFillTraining = currentAuthSession.serverCanFillTraining === true || adminAllowed;
    currentAuthSession.generation += 1;
    saveAuthInputs(identity.fio, identity.birthDate, formatSnilsInput(identity.snils || ''));
    // При изменении ФИО/даты/СНИЛС обновляем локальную запись, сохраняя
    // действующую пометку администратора и не продлевая срок справочника.
    saveConfirmedDocumentAthlete(identity, currentAuthSession.adminFio, previousIdentity);

    const nextIdentityKey = getLogIdentityKey(identity.fio, identity.birthDate);
    LOG_SESSION_IDENTITY_KEY = nextIdentityKey;
    const permissionRecord = {
      identityKey: nextIdentityKey,
      allowed: currentAuthSession.canFillTraining === true,
      serverAllowed: currentAuthSession.serverCanFillTraining === true
    };
    try { localStorage.setItem(TRAINING_FILL_ACCESS_STORAGE_KEY, JSON.stringify(permissionRecord)); } catch (_error) {}
    setAttendanceEntryPanelVisible(permissionRecord.allowed);

    // Поля обновляются только если они всё ещё показывали текущего пользователя.
    if (candidateWasCurrentUser) {
      dom.login.value = identity.fio;
      dom.password.value = formatDateInput(identity.birthDate);
      dom.snils.value = formatSnilsInput(identity.snils || '');
    }
    return true;
  }

  const fieldSuggestionsRequestCache = new Map();

  function loadFieldSuggestionsOnce(columnName, authSnapshot) {
    const fieldName = String(columnName || '').trim();
    if (!fieldName) return Promise.resolve([]);
    if (!authSnapshot || !authSnapshot.login || !authSnapshot.password) {
      return Promise.reject(new Error('Для загрузки подсказок необходимо выполнить вход.'));
    }

    const cacheKey = [
      authSnapshot.sessionToken,
      authSnapshot.generation,
      fieldName
    ].join(':');
    if (fieldSuggestionsRequestCache.has(cacheKey)) return fieldSuggestionsRequestCache.get(cacheKey);

    const request = new Promise((resolve, reject) => {
      google.script.run
        .withSuccessHandler(options => resolve(Array.isArray(options) ? options : []))
        .withFailureHandler(reject)
        .getFieldSuggestions(
          authSnapshot.login,
          authSnapshot.password,
          authSnapshot.snils,
          fieldName,
          authSnapshot.adminAccessToken
        );
    });
    fieldSuggestionsRequestCache.set(cacheKey, request);
    request.catch(() => {
      if (fieldSuggestionsRequestCache.get(cacheKey) === request) fieldSuggestionsRequestCache.delete(cacheKey);
    });
    return request;
  }

  function filterSuggestions(query, options) {
    const normalizedQuery = String(query || '').trim().toLowerCase().replace(/ё/g, 'е');
    if (!normalizedQuery) return [];
    const uniq = [...new Set((options || []).map(v => String(v || '').trim()).filter(Boolean))];
    const starts = [];
    const includes = [];
    uniq.forEach(value => {
      const normalizedValue = value.toLowerCase().replace(/ё/g, 'е');
      if (normalizedValue.startsWith(normalizedQuery)) {
        starts.push({ value, pos: 0, len: normalizedValue.length });
      } else {
        const pos = normalizedValue.indexOf(normalizedQuery);
        if (pos >= 0) includes.push({ value, pos, len: normalizedValue.length });
      }
    });
    includes.sort((a, b) => a.pos - b.pos || a.len - b.len || a.value.localeCompare(b.value, 'ru'));
    starts.sort((a, b) => a.len - b.len || a.value.localeCompare(b.value, 'ru'));
    return starts.concat(includes).map(item => item.value);
  }

  let activeCellSuggestionPopup = null;

  function positionCellSuggestionPopup(input, list) {
    if (!input || !input.isConnected || !list || !list.isConnected) return;
    const rect = input.getBoundingClientRect();
    const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight;
    const rootFontSize = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const maxHeight = Math.min(rootFontSize * 12, viewportHeight * 0.4);
    const desiredHeight = Math.min(list.scrollHeight || maxHeight, maxHeight);
    const spaceBelow = Math.max(0, viewportHeight - rect.bottom - 8);
    const spaceAbove = Math.max(0, rect.top - 8);
    const openUp = spaceBelow < desiredHeight && spaceAbove > spaceBelow;
    const availableSpace = openUp ? spaceAbove : spaceBelow;
    const actualHeight = Math.min(desiredHeight, availableSpace);
    const width = Math.min(rect.width, Math.max(0, viewportWidth - 16));
    const left = Math.max(8, Math.min(rect.left, viewportWidth - width - 8));
    list.classList.toggle('opens-up', openUp);
    input.classList.toggle('has-suggest-open-up', openUp);
    list.style.left = `${left}px`;
    list.style.width = `${width}px`;
    list.style.maxHeight = `${actualHeight}px`;
    list.style.top = openUp
      ? `${Math.max(8, rect.top - actualHeight + 1)}px`
      : `${Math.max(8, rect.bottom - 1)}px`;
  }

  function repositionActiveCellSuggestionPopup() {
    if (!activeCellSuggestionPopup) return;
    const { input, list } = activeCellSuggestionPopup;
    if (!input.isConnected || !list.isConnected) {
      input?._closeSuggestionList?.();
      return;
    }
    positionCellSuggestionPopup(input, list);
  }

  window.addEventListener('resize', repositionActiveCellSuggestionPopup, { passive: true });
  document.addEventListener('scroll', repositionActiveCellSuggestionPopup, true);

  function switchTab(key) {
    if (!tabPanels[key]) return;
    const currentTab = localStorage.getItem(ACTIVE_TAB_STORAGE_KEY);
    if (currentTab !== key) logSectionVisitClient(key);
    topbarTabs.forEach(btn => {
      const isActive = btn.dataset.tab === key;
      btn.classList.toggle('active', isActive);
      btn.toggleAttribute('aria-current', isActive);
    });
    Object.entries(tabPanels).forEach(([name, panel]) => {
      panel.classList.toggle('active', name === key);
    });
    localStorage.setItem(ACTIVE_TAB_STORAGE_KEY, key);
  }


  topbarTabs.forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  const savedTab = localStorage.getItem(ACTIVE_TAB_STORAGE_KEY);
  if (savedTab && tabPanels[savedTab]) {
    switchTab(savedTab);
  }

  /*************************************************
   * ДОКУМЕНТЫ: РАБОТА С ДАТОЙ И АВТОРИЗАЦИЯ
   *************************************************/
  let authLoadingTimer = null;
  let authLoadingBaseText = '';

  function startAuthLoading(baseText) {
    stopAuthLoading();
    authLoadingBaseText = baseText;
    let dots = 0;
    dom.loading.innerText = authLoadingBaseText;
    authLoadingTimer = setInterval(() => {
      dots = (dots + 1) % 4;
      dom.loading.innerText = authLoadingBaseText + '.'.repeat(dots);
    }, UI_TIMINGS.authLoadingAnimationMs);
  }

  function stopAuthLoading() {
    if (authLoadingTimer) {
      clearInterval(authLoadingTimer);
      authLoadingTimer = null;
    }
    dom.loading.innerText = '';
  }

  function formatSnilsInput(value) {
    const digits = String(value || '').replace(/\D/g, '').slice(0, 11);
    if (digits.length <= 3) return digits;
    if (digits.length <= 6) return digits.slice(0, 3) + '-' + digits.slice(3);
    if (digits.length <= 9) return digits.slice(0, 3) + '-' + digits.slice(3, 6) + '-' + digits.slice(6);
    return digits.slice(0, 3) + '-' + digits.slice(3, 6) + '-' + digits.slice(6, 9) + '-' + digits.slice(9);
  }

  function normalizeAthleteSearchValue(value) {
    return String(value || '').trim().toLocaleLowerCase('ru-RU').replace(/ё/g, 'е').replace(/\s+/g, ' ');
  }

  function readDocumentAthletes() {
    clearExpiredDocumentAthleteDirectory();
    try {
      const raw = localStorage.getItem(AUTH_STORAGE_KEYS.documentAthletes);
      const parsed = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter(item => item && typeof item.fio === 'string' && typeof item.birthDate === 'string')
        .map(item => ({
          fio: item.fio.trim(),
          birthDate: toServerDate(item.birthDate) || item.birthDate.trim(),
          snils: formatSnilsInput(item.snils || ''),
          adminFio: String(item.adminFio || '').trim()
        }))
        .filter(item => item.fio && item.birthDate);
    } catch (_error) {
      return [];
    }
  }

  function getDocumentAthleteAdminFioForIdentity(identity) {
    if (!identity || !identity.fio || !identity.birthDate) return '';
    const identityKey = normalizeAthleteSearchValue(identity.fio) + '|' +
      (toServerDate(identity.birthDate) || String(identity.birthDate).trim());
    const record = readDocumentAthletes().find(item =>
      normalizeAthleteSearchValue(item.fio) + '|' + item.birthDate === identityKey
    );
    return record ? getActiveDocumentAthleteAdminFio(record.adminFio) : '';
  }

  function saveConfirmedDocumentAthlete(identity, adminFio = '', previousIdentity = null) {
    if (!identity || typeof identity !== 'object') return;
    const fio = String(identity.fio || '').trim();
    const birthDate = toServerDate(String(identity.birthDate || ''));
    if (!fio || !birthDate) return;

    const records = readDocumentAthletes();
    const record = {
      fio,
      birthDate,
      snils: formatSnilsInput(identity.snils || ''),
      adminFio: getActiveDocumentAthleteAdminFio(adminFio || identity.adminFio)
    };
    const recordKey = normalizeAthleteSearchValue(record.fio) + '|' + record.birthDate;
    const previousKey = previousIdentity && previousIdentity.fio && previousIdentity.birthDate
      ? normalizeAthleteSearchValue(previousIdentity.fio) + '|' + (toServerDate(previousIdentity.birthDate) || previousIdentity.birthDate)
      : '';
    const filteredRecords = records.filter(item => {
      const itemKey = normalizeAthleteSearchValue(item.fio) + '|' + item.birthDate;
      return itemKey !== recordKey && (!previousKey || itemKey !== previousKey);
    });
    filteredRecords.push(record);
    try {
      localStorage.setItem(AUTH_STORAGE_KEYS.documentAthletes, JSON.stringify(filteredRecords));
      localStorage.setItem(DOCUMENT_ATHLETE_DIRECTORY_VERSION_STORAGE_KEY, DOCUMENT_ATHLETE_DIRECTORY_VERSION);
    } catch (error) {
      console.warn('Не удалось сохранить локальный список спортсменов:', error);
    }
  }

  function replaceDocumentAthleteDirectory(records, adminFio = '', adminAccessToken = '', adminAccessExpiresAt = 0) {
    const normalizedAdminFio = String(adminFio || '').trim();
    const accessToken = String(adminAccessToken || '').trim();
    const expiresAt = Number(adminAccessExpiresAt);
    if (!Array.isArray(records) || !normalizedAdminFio || !accessToken ||
        !Number.isFinite(expiresAt) || expiresAt <= Date.now()) return false;

    const uniqueRecords = new Map();
    records.forEach(item => {
      if (!item || typeof item.fio !== 'string' || typeof item.birthDate !== 'string') return;
      const fio = item.fio.trim();
      const birthDate = toServerDate(item.birthDate) || item.birthDate.trim();
      if (!fio || !birthDate) return;

      const record = {
        fio,
        birthDate,
        snils: formatSnilsInput(item.snils || ''),
        adminFio: normalizedAdminFio
      };
      const key = normalizeAthleteSearchValue(record.fio) + '|' + record.birthDate;
      uniqueRecords.set(key, record);
    });

    try {
      localStorage.setItem(
        AUTH_STORAGE_KEYS.documentAthletes,
        JSON.stringify([...uniqueRecords.values()])
      );
      // Срок запускается только после успешного получения полного справочника администратором.
      localStorage.setItem(
        DOCUMENT_ATHLETE_DIRECTORY_EXPIRY_STORAGE_KEY,
        String(expiresAt)
      );
      localStorage.setItem(
        DOCUMENT_ATHLETE_DIRECTORY_ACCESS_TOKEN_STORAGE_KEY,
        accessToken
      );
      localStorage.setItem(
        DOCUMENT_ATHLETE_DIRECTORY_VERSION_STORAGE_KEY,
        DOCUMENT_ATHLETE_DIRECTORY_VERSION
      );
      return true;
    } catch (error) {
      console.warn('Не удалось обновить локальный справочник спортсменов:', error);
      return false;
    }
  }

  function updateDocumentAthleteStoreFromAuthResponse(response, selectedAdminFio = '') {
    if (response && Array.isArray(response.athleteDirectory)) {
      // Метка полного справочника формируется только из ФИО администратора,
      // для которого сервер вернул полный список спортсменов.
      const adminFio = response.authIdentity && response.authIdentity.fio
        ? response.authIdentity.fio
        : '';
      if (!replaceDocumentAthleteDirectory(
        response.athleteDirectory,
        adminFio,
        response.adminAccessToken,
        response.adminAccessExpiresAt
      )) {
        console.warn('Не удалось сохранить локальный справочник администратора и его срок действия.');
      }
      return;
    }
    const activeAdminFio = getActiveDocumentAthleteAdminFio(selectedAdminFio);
    saveConfirmedDocumentAthlete(response && response.authIdentity, activeAdminFio);
  }

  // Полный справочник загружается после успешного входа отдельным запросом.
  // Результат применяется только к той же неизменённой сессии, для которой
  // сервер выдал пропуск: поздний ответ старого пользователя ничего не перезапишет.
  function loadDocumentAthleteDirectoryInBackground(accessToken, adminFio, sessionToken, identitySnapshot, sessionGeneration) {
    const token = String(accessToken || '').trim();
    const authorizedAdminFio = String(adminFio || '').trim();
    if (!token || !authorizedAdminFio || !sessionToken || !identitySnapshot) return;

    const startedAt = performance.now();
    const fail = () => {
      console.info(`[AUTH_CLIENT][${Math.round(performance.now() - startedAt)}ms] Фоновая загрузка справочника не выполнена`);
      if (!currentAuthSession ||
          currentAuthSession.sessionToken !== sessionToken ||
          currentAuthSession.generation !== sessionGeneration ||
          getLogIdentityKey(currentAuthSession.identity.fio, currentAuthSession.identity.birthDate) !==
            getLogIdentityKey(identitySnapshot.fio, identitySnapshot.birthDate)) return;

      if (candidateMatchesIdentity(currentAuthSession.identity)) {
        setErrorMessage('Вход выполнен, но полный список спортсменов не удалось обновить.', 'warning');
      }
    };

    google.script.run
      .withSuccessHandler(result => {
        console.info(`[AUTH_CLIENT][${Math.round(performance.now() - startedAt)}ms] Получен полный справочник спортсменов`);
        if (!currentAuthSession ||
            currentAuthSession.sessionToken !== sessionToken ||
            currentAuthSession.generation !== sessionGeneration ||
            getLogIdentityKey(currentAuthSession.identity.fio, currentAuthSession.identity.birthDate) !==
              getLogIdentityKey(identitySnapshot.fio, identitySnapshot.birthDate)) return;

        if (!result || !Array.isArray(result.athleteDirectory) ||
            !replaceDocumentAthleteDirectory(
              result.athleteDirectory,
              authorizedAdminFio,
              result.adminAccessToken,
              result.adminAccessExpiresAt
            )) {
          fail();
          return;
        }

        // Только после успешного сохранения полного списка активируем
        // административную пометку и пересчитываем связанные права.
        currentAuthSession.adminFio = authorizedAdminFio;
        updateTrainingFillAccessFromAuth({
          canFillTraining: currentAuthSession.serverCanFillTraining === true
        });
        refreshAdminEditableDocumentCells(sessionToken, sessionGeneration);
      })
      .withFailureHandler(fail)
      .loadAthleteDirectoryForClient(
        token,
        identitySnapshot.fio,
        identitySnapshot.birthDate,
        identitySnapshot.snils || ''
      );
  }

  // Обновляет только административные ячейки уже показанной карточки.
  // Активные поля редактирования не трогаем, чтобы не потерять ввод пользователя.
  function refreshAdminEditableDocumentCells(sessionToken, sessionGeneration) {
    if (!currentAuthSession ||
        currentAuthSession.sessionToken !== sessionToken ||
        currentAuthSession.generation !== sessionGeneration) return;

    const resultContainer = document.getElementById('result');
    if (!resultContainer || currentDocsRow.draftKey !== getDocumentDraftKey()) return;

    resultContainer.querySelectorAll('.item-value[data-col-index]').forEach(cell => {
      if (cell.querySelector('.cell-value-input')) return;

      const colIndex = Number(cell.dataset.colIndex);
      if (!Number.isInteger(colIndex) || colIndex < 0 || !currentDocsRow.header[colIndex]) return;

      const rule = getFieldEditRule(currentDocsRow.header[colIndex]);
      if (rule.editable !== 'admin') return;

      renderCellDisplay(cell, colIndex, currentDocsRow.serverRow[colIndex] ?? '');
    });
  }

  // Проверка выполняется и при загрузке страницы: старый справочник без срока
  // действия очищается один раз, не затрагивая другие локальные данные.
  clearExpiredDocumentAthleteDirectory();

  let athleteSuggestionRecords = [];
  let athleteSuggestionActiveIndex = -1;

  function hideDocumentAthleteSuggestions() {
    athleteSuggestionRecords = [];
    athleteSuggestionActiveIndex = -1;
    dom.loginSuggestions.innerHTML = '';
    dom.loginSuggestions.hidden = true;
    dom.login.setAttribute('aria-expanded', 'false');
  }

  function renderDocumentAthleteSuggestions() {
    const query = normalizeAthleteSearchValue(dom.login.value);
    if (query.length < 2) {
      hideDocumentAthleteSuggestions();
      return;
    }
    athleteSuggestionRecords = readDocumentAthletes()
      .filter(item => normalizeAthleteSearchValue(item.fio).includes(query))
      .slice(0, 10);
    if (!athleteSuggestionRecords.length) {
      hideDocumentAthleteSuggestions();
      return;
    }

    athleteSuggestionActiveIndex = -1;
    dom.loginSuggestions.innerHTML = athleteSuggestionRecords.map((item, index) =>
      '<div class="auth-athlete-suggestion" role="option" aria-selected="false" data-athlete-index="' + index + '">' +
        '<span class="auth-athlete-suggestion-name">' + escapeHtml(item.fio) + '</span>' +
        '<span class="auth-athlete-suggestion-date">' + escapeHtml(item.birthDate) + '</span>' +
      '</div>'
    ).join('');
    dom.loginSuggestions.hidden = false;
    dom.login.setAttribute('aria-expanded', 'true');
  }

  function setActiveAthleteSuggestion(index) {
    const options = [...dom.loginSuggestions.querySelectorAll('[data-athlete-index]')];
    if (!options.length) return;
    athleteSuggestionActiveIndex = Math.max(0, Math.min(index, options.length - 1));
    options.forEach((option, optionIndex) => {
      const active = optionIndex === athleteSuggestionActiveIndex;
      option.classList.toggle('active', active);
      option.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    options[athleteSuggestionActiveIndex].scrollIntoView({ block: 'nearest' });
  }

  function selectDocumentAthlete(index) {
    const athlete = athleteSuggestionRecords[index];
    if (!athlete) return;
    dom.login.value = athlete.fio;
    dom.password.value = formatDateInput(athlete.birthDate, { finalizeYear: true });
    dom.snils.value = formatSnilsInput(athlete.snils);
    hideDocumentAthleteSuggestions();
    selectedAthleteAdminFio = String(athlete.adminFio || '').trim();
    dom.error.textContent = '';
    dom.password.focus();
  }

  function showSnilsStep() {
    dom.snilsWrap.style.display = 'block';
    dom.snils.focus();
    stopAuthLoading();
  }

  function hideSnilsStep() {
    dom.snilsWrap.style.display = 'none';
  }

  function saveAuthInputs(loginVal, dateVal, snilsVal) {
    localStorage.setItem(AUTH_STORAGE_KEYS.savedLogin, loginVal);
    localStorage.setItem(AUTH_STORAGE_KEYS.savedDate, dateVal);
    localStorage.setItem(AUTH_STORAGE_KEYS.savedSnils, snilsVal);
  }

  function parseDateString(value) {
    if (!value) return null;
    value = value.trim();
    const isoMatch = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (isoMatch) return { year: isoMatch[1], month: String(Number(isoMatch[2])), day: String(Number(isoMatch[3])) };
    const dotMatch = value.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
    if (dotMatch) return { year: dotMatch[3], month: String(Number(dotMatch[2])), day: String(Number(dotMatch[1])) };
    return null;
  }

  function expandShortYear(yearToken) {
    if (!/^\d{2}$/.test(yearToken)) return yearToken;
    const yearNumber = Number(yearToken);
    return String(yearNumber >= 50 ? 1900 + yearNumber : 2000 + yearNumber);
  }

  function formatDateInput(value, { finalizeYear = false } = {}) {
    const raw = String(value || '').trim();
    const hasTrailingSeparator = /[\s.,-]$/.test(raw);
    const parts = raw
      .split(/[\s.,-]+/)
      .filter(Boolean)
      .slice(0, 3)
      .map(part => part.replace(/\D/g, ''));

    let day = parts[0] || '';
    let month = parts[1] || '';
    let year = parts[2] || '';

    if (day.length > 2) {
      month = (day.slice(2) + month).slice(0, 2);
      day = day.slice(0, 2);
    }

    if (month.length > 2) {
      year = (month.slice(2) + year).slice(0, 4);
      month = month.slice(0, 2);
    }

    if (year.length > 4) year = year.slice(0, 4);

    if (day.length === 1 && (month || hasTrailingSeparator)) day = day.padStart(2, '0');
    if (month.length === 1 && (year || hasTrailingSeparator)) month = month.padStart(2, '0');

    if ((finalizeYear && year.length === 2) || (hasTrailingSeparator && year.length === 2)) {
      year = expandShortYear(year);
    }

    return [day, month, year].filter(Boolean).join('.');
  }

  const DATE_MASK_DIGIT_POSITIONS = Object.freeze([0, 1, 3, 4, 6, 7, 8, 9]);

  function renderMaskedDateSection(chars, positions, minLength = 0) {
    let lastVisibleOffset = minLength - 1;
    positions.forEach((position, offset) => {
      if (chars[position] !== ' ') lastVisibleOffset = Math.max(lastVisibleOffset, offset);
    });
    return lastVisibleOffset < 0
      ? ''
      : positions.slice(0, lastVisibleOffset + 1).map(position => chars[position]).join('');
  }

  function normalizeMaskedDateValue(value) {
    const raw = String(value || '');
    const chars = Array(10).fill(' ');
    const dayPositions = DATE_MASK_DIGIT_POSITIONS.slice(0, 2);
    const monthPositions = DATE_MASK_DIGIT_POSITIONS.slice(2, 4);
    const yearPositions = DATE_MASK_DIGIT_POSITIONS.slice(4);

    if (!raw.includes('.')) {
      const digits = raw.replace(/\D/g, '').slice(0, DATE_MASK_DIGIT_POSITIONS.length);
      digits.split('').forEach((digit, index) => {
        chars[DATE_MASK_DIGIT_POSITIONS[index]] = digit;
      });
      const day = renderMaskedDateSection(chars, dayPositions);
      const month = renderMaskedDateSection(chars, monthPositions);
      const year = renderMaskedDateSection(chars, yearPositions);
      if (year) return `${day}.${month}.${year}`;
      if (month) return `${day}.${month}`;
      return day;
    }

    const parts = raw.split('.').slice(0, 3);
    const fillSection = (part, positions) => {
      String(part || '').slice(0, positions.length).split('').forEach((char, index) => {
        chars[positions[index]] = /\d/.test(char) ? char : ' ';
      });
    };
    fillSection(parts[0], dayPositions);
    fillSection(parts[1], monthPositions);
    fillSection(parts[2], yearPositions);

    const hasFirstSeparator = raw.includes('.');
    const hasSecondSeparator = (raw.match(/\./g) || []).length > 1;
    const getSectionMinLength = (part, positions, keepSeparator) => {
      if (!keepSeparator) return 0;
      const sectionText = String(part || '').slice(0, positions.length);
      return sectionText.replace(/\s/g, '') ? Math.min(sectionText.length, positions.length) : 0;
    };
    const day = renderMaskedDateSection(chars, dayPositions, getSectionMinLength(parts[0], dayPositions, hasFirstSeparator));
    const month = renderMaskedDateSection(chars, monthPositions, getSectionMinLength(parts[1], monthPositions, hasSecondSeparator));
    const year = renderMaskedDateSection(chars, yearPositions, getSectionMinLength(parts[2], yearPositions, true));

    if (year) return `${day}.${month}.${year}`;
    if (hasSecondSeparator && month) return `${day}.${month}.`;
    if (month) return `${day}.${month}`;
    if (hasFirstSeparator && day) return `${day}.`;
    return day;
  }

  function getMaskedDateChars(value) {
    const normalized = normalizeMaskedDateValue(value);
    const chars = Array(10).fill(' ');
    const parts = normalized.split('.').slice(0, 3);
    const sections = [
      DATE_MASK_DIGIT_POSITIONS.slice(0, 2),
      DATE_MASK_DIGIT_POSITIONS.slice(2, 4),
      DATE_MASK_DIGIT_POSITIONS.slice(4)
    ];
    parts.forEach((part, sectionIndex) => {
      String(part || '').slice(0, sections[sectionIndex].length).split('').forEach((char, index) => {
        chars[sections[sectionIndex][index]] = /\d/.test(char) ? char : ' ';
      });
    });
    if (parts.length > 1) chars[2] = '.';
    if (parts.length > 2) chars[5] = '.';
    return chars;
  }


  function getMaskedDateDigitIndex(cursorPosition, { backward = false } = {}) {
    if (backward) {
      for (let i = DATE_MASK_DIGIT_POSITIONS.length - 1; i >= 0; i--) {
        if (DATE_MASK_DIGIT_POSITIONS[i] < cursorPosition) return DATE_MASK_DIGIT_POSITIONS[i];
      }
      return -1;
    }

    return DATE_MASK_DIGIT_POSITIONS.find(position => position >= cursorPosition) ?? -1;
  }

  function getNextMaskedDateCursorPosition(digitPosition) {
    const index = DATE_MASK_DIGIT_POSITIONS.indexOf(digitPosition);
    if (index < 0) return digitPosition;
    return DATE_MASK_DIGIT_POSITIONS[index + 1] ?? 10;
  }

  function setMaskedDateSelection(inputEl, position) {
    requestAnimationFrame(() => inputEl.setSelectionRange(position, position));
  }

  function toMaskedDateDigits(value) {
    const normalized = normalizeMaskedDateValue(value).padEnd(10, ' ');
    if (!normalized.trim()) return '';
    return DATE_MASK_DIGIT_POSITIONS.map(position => normalized[position]).join('');
  }

  function toServerDate(value) {
    const maskedDigits = toMaskedDateDigits(value);
    if (/^\d{8}$/.test(maskedDigits)) {
      return `${maskedDigits.slice(0, 2)}.${maskedDigits.slice(2, 4)}.${maskedDigits.slice(4)}`;
    }

    const parsed = parseDateString(value);
    if (!parsed) return '';
    const day = String(parsed.day).padStart(2, '0');
    const month = String(parsed.month).padStart(2, '0');
    return `${day}.${month}.${parsed.year}`;
  }

  function handleDocsRequestFailure(error, sessionId = LOG_SESSION_ID) {
    const message = error && error.message ? error.message : 'Не удалось выполнить аутентификацию.';
    setErrorMessage(`Ошибка: ${message}`, 'error', sessionId);
    stopAuthLoading();
  }

  function invalidateCurrentAuthSession() {
    currentAuthSession = null;
    localStorage.removeItem(AUTH_STORAGE_KEYS.isLoggedIn);
    clearTrainingFillAccessCache();
    flushAllDocumentDraftSaves();
    writeCurrentDocumentDraft();
    currentDocsRow = {
      header: [], serverRow: [], sourceRowIndex: null, colors: [],
      fileStates: [], attachmentUploads: {}, draftValues: {}, draftKey: ''
    };
    const resultContainer = document.getElementById('result');
    if (resultContainer) resultContainer.replaceChildren();
  }

  function cancelPendingAutomaticLogin() {
    if (automaticLoginConnectionHandler) {
      window.removeEventListener('dbv6:bridge-connected', automaticLoginConnectionHandler);
      automaticLoginConnectionHandler = null;
    }
    automaticLoginStarted = true;
  }

  function startAutomaticLoginWhenBridgeReady() {
    if (automaticLoginStarted || automaticLoginConnectionHandler) return;

    const startWhenReady = () => {
      const bridge = window.DBV6Bridge;
      if (!bridge || typeof bridge.isConnected !== 'function' || !bridge.isConnected()) return;

      if (automaticLoginConnectionHandler) {
        window.removeEventListener('dbv6:bridge-connected', automaticLoginConnectionHandler);
        automaticLoginConnectionHandler = null;
      }
      if (automaticLoginStarted) return;

      automaticLoginStarted = true;
      loginDocs({ automatic: true });
    };

    if (window.DBV6Bridge &&
        typeof window.DBV6Bridge.isConnected === 'function' &&
        window.DBV6Bridge.isConnected()) {
      startWhenReady();
      return;
    }

    automaticLoginConnectionHandler = startWhenReady;
    window.addEventListener('dbv6:bridge-connected', startWhenReady);
  }

  function hasCurrentAuthCredentials() {
    const loginVal = String(dom.login.value || '').trim();
    const dateValue = formatDateInput(dom.password.value, { finalizeYear: true });
    return Boolean(loginVal && toServerDate(dateValue));
  }

  function finishAuthRequest(requestId, candidate) {
    if (!activeAuthRequest || activeAuthRequest.requestId !== requestId) return;

    activeAuthRequest = null;

    if (pendingAuthRestartTimer) {
      window.clearTimeout(pendingAuthRestartTimer);
      pendingAuthRestartTimer = 0;
    }

    // Если поля изменились во время проверки, запускаем одну повторную
    // проверку с последними введёнными значениями после короткой паузы.
    if (!candidateMatchesSnapshot(candidate) && hasCurrentAuthCredentials()) {
      startAuthLoading('Аутентификация');
      const restartDelay = Math.max(500, Number(UI_TIMINGS.nameMatchDebounceMs) || 0);
      pendingAuthRestartTimer = window.setTimeout(() => {
        pendingAuthRestartTimer = 0;
        if (activeAuthRequest) return;

        // За время ожидания пользователь мог вернуть исходные данные
        // или очистить поля. В таком случае повторный запрос не нужен.
        if (candidateMatchesSnapshot(candidate) || !hasCurrentAuthCredentials()) {
          stopAuthLoading();
          return;
        }

        loginDocs();
      }, restartDelay);
      return;
    }

    stopAuthLoading();
  }

  function loginDocs(options = {}) {
    // Пока проверка выполняется, повторные нажатия не создают параллельный запрос.
    // Если реквизиты изменились, завершение текущей проверки запустит одну новую.
    if (activeAuthRequest) return;

    if (pendingAuthRestartTimer) {
      window.clearTimeout(pendingAuthRestartTimer);
      pendingAuthRestartTimer = 0;
    }

    clearExpiredDocumentAthleteDirectory();
    const automatic = options.automatic === true;
    if (!automatic) cancelPendingAutomaticLogin();
    const requestId = ++authRequestSequence;
    dom.error.textContent = '';
    stopAuthLoading();

    // Фиксируем значения только для текущего запроса. Для следующей попытки
    // ФИО, дата и СНИЛС каждый раз считываются заново из полей.
    const loginVal = dom.login.value.trim();
    const dateInput = dom.password;
    dateInput.value = formatDateInput(dateInput.value, { finalizeYear: true });
    const passwordForServer = toServerDate(dateInput.value);
    const snilsFormatted = formatSnilsInput(dom.snils.value);
    dom.snils.value = snilsFormatted;

    // При автоматическом входе восстанавливаем администратора из локальной
    // записи, созданной при выборе этого спортсмена из справочника.
    // Сопоставление строгое: нормализованное ФИО и дата рождения.
    if (automatic && loginVal && passwordForServer && !selectedAthleteAdminFio) {
      const identityKey = normalizeAthleteSearchValue(loginVal) + '|' + passwordForServer;
      const savedAthlete = readDocumentAthletes().find(item =>
        normalizeAthleteSearchValue(item.fio) + '|' + (toServerDate(item.birthDate) || item.birthDate) === identityKey
      );
      if (savedAthlete && savedAthlete.adminFio) {
        selectedAthleteAdminFio = String(savedAthlete.adminFio).trim();
      }
    }

    const adminFio = selectedAthleteAdminFio;
    const snilsVisible = dom.snilsWrap.style.display !== 'none';

    const hasAuthCredentials = Boolean(loginVal && passwordForServer);
    if (!hasAuthCredentials && !automatic) {
      setErrorMessage('Введите ФИО и дату рождения в формате ДД.ММ.ГГГГ.');
      return;
    }

    const candidate = { login: loginVal, password: passwordForServer, snils: snilsFormatted, snilsVisible, adminFio };
    // IP определяется независимо от входа; этот запрос не ожидается.
    startClientIpLookup();
    const clientInfo = getClientInfo();
    if (requestId !== authRequestSequence && !automatic) return;
    clientInfo.snilsVisible = candidate.snilsVisible;

    if (requestId !== authRequestSequence) return;

    const candidateIdentityKey = hasAuthCredentials ? getLogIdentityKey(loginVal, passwordForServer) : '';
    const currentIdentityKey = currentAuthSession
      ? getLogIdentityKey(currentAuthSession.identity.fio, currentAuthSession.identity.birthDate)
      : '';
    // Автоматическое открытие и его результат используют одну строку.
    // Ручные попытки других пользователей получают отдельные строки.
    const attemptSessionId = automatic || !currentAuthSession || candidateIdentityKey === currentIdentityKey
      ? LOG_SESSION_ID
      : createLogSessionId();
    const authAttemptOperationId = createLogSessionId();
    const authAttemptOccurredAt = getClientLogTimestamp();
    registerLogSessionIpTracking(attemptSessionId, clientInfo.ip);

    // Открытие уже записано в локальную очередь при загрузке страницы.
    // При пустых сохранённых реквизитах авторизацию не запускаем.
    if (automatic && !hasAuthCredentials) {
      finishLogSessionIpTracking(attemptSessionId);
      return;
    }

    activeAuthRequest = { requestId, candidate };
    if (!automatic) startAuthLoading('Аутентификация');

    let authRequestStartedAt = 0;
    const loginRunner = google.script.run
      .withSuccessHandler(response => {
        const responseReceivedAt = performance.now();
        console.info(`[AUTH_CLIENT][${Math.round(responseReceivedAt - authRequestStartedAt)}ms] Получен ответ основного запроса Apps Script`);
        const authLogEvent = response && response.logEvent
          ? response.logEvent
          : { status: response && response.error ? String(response.error) : 'Ответ авторизации без результата', adminFio };
        sendAuthAttemptLogInBackground({
          login: loginVal,
          password: passwordForServer,
          snils: snilsFormatted,
          clientInfo,
          sessionId: attemptSessionId,
          operationId: authAttemptOperationId,
          occurredAt: authAttemptOccurredAt,
          adminFio: authLogEvent.adminFio || adminFio,
          status: authLogEvent.status,
          createOpening: automatic,
          initialResult: 'Автоматический вход запущен'
        });
        // Служебные данные для журнала не передаются дальше в логику интерфейса.
        if (response && response.logEvent) delete response.logEvent;
        if (requestId !== authRequestSequence) return;
        if (!candidateMatchesSnapshot(candidate)) {
          finishAuthRequest(requestId, candidate);
          return;
        }

        if (response && response.skipped === true) {
          finishAuthRequest(requestId, candidate);
          return;
        }

        if (response && response.error) {
          if (automatic && !currentAuthSession) {
            clearTrainingFillAccessCache();
            localStorage.removeItem(AUTH_STORAGE_KEYS.isLoggedIn);
          }
          if (!candidateMatchesSnapshot(candidate)) {
            stopAuthLoading();
            return;
          }
          setErrorMessage(response.error, getAuthMessageType(response.error), attemptSessionId);
          finishAuthRequest(requestId, candidate);
          return;
        }

        if (response && response.requiresSnils) {
          if (automatic && !currentAuthSession) {
            clearTrainingFillAccessCache();
            localStorage.removeItem(AUTH_STORAGE_KEYS.isLoggedIn);
          }
          if (!candidateMatchesSnapshot(candidate)) {
            stopAuthLoading();
            return;
          }
          if (automatic) switchTab('docs');
          showSnilsStep();
          setErrorMessage(response.snilsError === 'invalid' ? 'Неверный СНИЛС.' : 'Для входа введите СНИЛС.', 'warning', attemptSessionId);
          finishAuthRequest(requestId, candidate);
          return;
        }

        const candidateStillInFields = candidateMatchesSnapshot(candidate);
        const authIdentity = response && response.authIdentity;
        if (!authIdentity || !String(authIdentity.fio || '').trim() || !toServerDate(authIdentity.birthDate)) {
          setErrorMessage('Сервер не вернул подтверждённые данные пользователя.', 'error');
          finishAuthRequest(requestId, candidate);
          return;
        }
        if (!setEditConfigFromResponse(response.editConfig)) {
          setErrorMessage('Сервер не передал правила редактирования вместе с данными спортсмена.', 'error');
          finishAuthRequest(requestId, candidate);
          return;
        }

        const athleteDirectoryToken = String(response.athleteDirectoryToken || '').trim();
        const athleteDirectoryLoadFailed = response.athleteDirectoryLoadFailed === true;
        // Токен нужен только для отдельного фонового запроса и не должен
        // попадать в карточку документов или другие клиентские обработчики.
        if (response.athleteDirectoryToken) delete response.athleteDirectoryToken;
        updateDocumentAthleteStoreFromAuthResponse(response, candidate.adminFio);
        const sessionAdminFio = Array.isArray(response.athleteDirectory)
          ? String(authIdentity.fio || '').trim()
          : getActiveDocumentAthleteAdminFio(candidate.adminFio);
        const identity = {
          fio: String(authIdentity.fio).trim(),
          birthDate: toServerDate(authIdentity.birthDate),
          snils: String(authIdentity.snils || snilsFormatted || '').replace(/\D/g, '')
        };
        const nextIdentityKey = getLogIdentityKey(identity.fio, identity.birthDate);
        const previousIdentityKey = currentAuthSession
          ? getLogIdentityKey(currentAuthSession.identity.fio, currentAuthSession.identity.birthDate)
          : LOG_SESSION_IDENTITY_KEY;

        currentAuthSession = {
          identity,
          adminFio: sessionAdminFio,
          sourceRowIndex: response.sourceRowIndex || null,
          serverCanFillTraining: response.canFillTraining === true,
          canFillTraining: response.canFillTraining === true || Boolean(sessionAdminFio),
          sessionToken: createLogSessionId(),
          generation: 0
        };

        // Журнал текущей сессии меняется только после успешного входа.
        // Каждая незавершённая/неудачная попытка имеет отдельный идентификатор.
        if (!previousIdentityKey || previousIdentityKey !== nextIdentityKey) {
          // Перед сменой документов скрываем старую карточку: новый пользователь
          // не должен выполнять операции с её DOM под своими реквизитами.
          if (currentAuthSession && previousIdentityKey !== nextIdentityKey) {
            flushAllDocumentDraftSaves();
            writeCurrentDocumentDraft();
            currentDocsRow = {
              header: [], serverRow: [], sourceRowIndex: null, colors: [],
              fileStates: [], attachmentUploads: {}, draftValues: {}, draftKey: ''
            };
            const resultContainer = document.getElementById('result');
            if (resultContainer) resultContainer.replaceChildren();
          }
          LOG_SESSION_ID = attemptSessionId;
          LOG_SESSION_IDENTITY_KEY = nextIdentityKey;
        }

        saveAuthInputs(identity.fio, identity.birthDate, formatSnilsInput(identity.snils));
        localStorage.setItem(AUTH_STORAGE_KEYS.isLoggedIn, '1');
        updateTrainingFillAccessFromAuth(response);

        // Не перезаписываем реквизиты кандидата, если во время запроса пользователь
        // уже начал вводить другие значения.
        if (candidateStillInFields) {
          dom.login.value = identity.fio;
          dom.password.value = formatDateInput(identity.birthDate);
          dom.snils.value = formatSnilsInput(identity.snils);
          hideSnilsStep();
          dom.error.textContent = '';
        }

        if (athleteDirectoryLoadFailed && candidateStillInFields) {
          setErrorMessage('Вход выполнен, но не удалось запустить обновление полного списка спортсменов.', 'warning');
        }
        const authenticatedSessionToken = currentAuthSession.sessionToken;
        const authenticatedSessionGeneration = currentAuthSession.generation;
        finishAuthRequest(requestId, candidate);
        showDocsResult(response, authenticatedSessionToken, authRequestStartedAt, responseReceivedAt);

        // Основные данные уже показаны. Получение полного списка не задерживает вход.
        if (athleteDirectoryToken) {
          loadDocumentAthleteDirectoryInBackground(
            athleteDirectoryToken,
            identity.fio,
            authenticatedSessionToken,
            identity,
            authenticatedSessionGeneration
          );
        }
      })
      .withFailureHandler(error => {
        console.info(`[AUTH_CLIENT][${Math.round(performance.now() - authRequestStartedAt)}ms] Основной запрос Apps Script завершился ошибкой`);
        sendAuthAttemptLogInBackground({
          login: loginVal,
          password: passwordForServer,
          snils: snilsFormatted,
          clientInfo,
          sessionId: attemptSessionId,
          operationId: authAttemptOperationId,
          occurredAt: authAttemptOccurredAt,
          adminFio,
          status: 'Ошибка выполнения проверки авторизации',
          createOpening: automatic,
          initialResult: 'Автоматический вход запущен'
        });
        if (requestId !== authRequestSequence) return;
        if (!candidateMatchesSnapshot(candidate)) {
          finishAuthRequest(requestId, candidate);
          return;
        }
        if (automatic && !currentAuthSession) {
          clearTrainingFillAccessCache();
          localStorage.removeItem(AUTH_STORAGE_KEYS.isLoggedIn);
        }
        handleDocsRequestFailure(error, attemptSessionId);
        finishAuthRequest(requestId, candidate);
      });

    // Проверка авторизации не выполняет запись в журнал и не ждёт её завершения.
    const authArgs = [
      loginVal, passwordForServer, clientInfo, snilsFormatted, attemptSessionId, adminFio
    ];
    authRequestStartedAt = performance.now();
    loginRunner.checkLogin(...authArgs);
  }

  let clientIpLookupStarted = false;
  let resolvedClientIp = null;
  const logSessionIpTracking = new Map();

  function registerLogSessionIpTracking(sessionId, ipInRequest) {
    const id = String(sessionId || '').trim();
    if (!id || (resolvedClientIp !== null && String(ipInRequest || '').trim() === resolvedClientIp)) return;
    logSessionIpTracking.set(id, {
      requestFinished: false,
      ipInRequest: String(ipInRequest || '').trim()
    });
  }

  function sendResolvedIpToLog(sessionId, state) {
    if (resolvedClientIp === null || !state.requestFinished) return;
    if (state.ipInRequest === resolvedClientIp) {
      logSessionIpTracking.delete(sessionId);
      return;
    }

    // Запись IP выполняется отдельным фоновым вызовом уже после создания
    // строки журнала. Его ответ интерфейс не ожидает.
    const ip = resolvedClientIp;
    logSessionIpTracking.delete(sessionId);
    enqueueLog('updateSessionLogIp', [sessionId, ip]);
  }

  function finishLogSessionIpTracking(sessionId) {
    const id = String(sessionId || '').trim();
    const state = logSessionIpTracking.get(id);
    if (!state) return;
    state.requestFinished = true;
    sendResolvedIpToLog(id, state);
  }

  // Записывает результат авторизации отдельным запросом. Интерфейс не ждёт
  // ответа и не меняет поведение, если журнал временно недоступен.
  function sendAuthAttemptLogInBackground(data) {
    const sessionId = String(data && data.sessionId || '').trim();
    if (!sessionId) return;

    const payload = {
      login: data.login || '',
      password: data.password || '',
      snils: data.snils || '',
      clientInfo: data.clientInfo || {},
      sessionId,
      operationId: data.operationId || createLogSessionId(),
      revision: 1,
      occurredAt: data.occurredAt || getClientLogTimestamp(),
      action: 'Проверка авторизации',
      adminFio: data.adminFio || '',
      status: data.status || '',
      createOpening: data.createOpening === true,
      initialResult: data.initialResult || 'Автоматический вход запущен'
    };

    enqueueLog('logAuthAttempt', [payload], true)
      .then(() => finishLogSessionIpTracking(sessionId));
  }

  function flushReadyLogSessionIpUpdates() {
    if (resolvedClientIp === null) return;
    for (const [sessionId, state] of logSessionIpTracking) {
      sendResolvedIpToLog(sessionId, state);
    }
  }

  function startClientIpLookup() {
    if (clientIpLookupStarted) return;
    clientIpLookupStarted = true;

    // Запрос не входит в цепочку авторизации: он выполняется параллельно,
    // а его успех или ошибка не влияют на показ данных и вход пользователя.
    fetch(CLIENT_CONFIG.urls.ipLookup)
      .then(response => {
        if (!response.ok) throw new Error('IP lookup failed');
        return response.json();
      })
      .then(data => String(data && data.ip || '').trim() || 'не определён')
      .catch(() => 'не определён')
      .then(ip => {
        resolvedClientIp = ip;
        flushReadyLogSessionIpUpdates();
      });
  }

  function getClientInfo() {
    const ip = resolvedClientIp || '';
    const ua = navigator.userAgent.toLowerCase();
    let device = 'ПК';
    if (ua.includes('mobile')) device = 'Мобильный';
    if (ua.includes('tablet') || ua.includes('ipad')) device = 'Планшет';

    let browser = 'Неизвестный';
    if (ua.includes('chrome')) browser = 'Chrome';
    if (ua.includes('safari') && !ua.includes('chrome')) browser = 'Safari';
    if (ua.includes('firefox')) browser = 'Firefox';
    if (ua.includes('yabrowser')) browser = 'Yandex';
    if (ua.includes('edge')) browser = 'Edge';

    return { ip, device, browser };
  }

  function loadDataSilently() {
    let authSnapshot;
    try { authSnapshot = getCurrentAuthCredentials(); } catch (_error) { return; }

    google.script.run
      .withSuccessHandler(response => {
        if (!isCurrentAuthSnapshotActive(authSnapshot)) return;
        if (response && !response.error && !response.requiresSnils && response.authIdentity) {
          currentAuthSession.serverCanFillTraining = response.canFillTraining === true;
          const adminAllowed = Boolean(getActiveDocumentAthleteAdminFio(currentAuthSession.adminFio));
          currentAuthSession.canFillTraining = currentAuthSession.serverCanFillTraining || adminAllowed;
          const identityKey = getLogIdentityKey(currentAuthSession.identity.fio, currentAuthSession.identity.birthDate);
          try {
            localStorage.setItem(TRAINING_FILL_ACCESS_STORAGE_KEY, JSON.stringify({
              identityKey,
              allowed: currentAuthSession.canFillTraining,
              serverAllowed: currentAuthSession.serverCanFillTraining
            }));
          } catch (_error) {}
          setAttendanceEntryPanelVisible(currentAuthSession.canFillTraining);
          return;
        }
        invalidateCurrentAuthSession();
      })
      .withFailureHandler(() => {
        // Сетевой сбой не доказывает, что авторизация отозвана.
        if (isCurrentAuthSnapshotActive(authSnapshot)) return;
      })
      .checkLogin(
        authSnapshot.login, authSnapshot.password,
        { silent: true, snilsVisible: true }, authSnapshot.snils,
        authSnapshot.logSessionId, authSnapshot.adminFio
      );
  }

  function getLogIdentityKey(login, birthDate) {
    const normalizedLogin = normalizeAthleteSearchValue(login);
    const normalizedBirthDate = toServerDate(birthDate) || '';
    return normalizedLogin || normalizedBirthDate
      ? `${normalizedLogin}|${normalizedBirthDate}`
      : '';
  }

  function readTrainingFillAccessCache() {
    try {
      const value = localStorage.getItem(TRAINING_FILL_ACCESS_STORAGE_KEY);
      const record = value ? JSON.parse(value) : null;
      if (!record || typeof record.identityKey !== 'string' || typeof record.allowed !== 'boolean') return null;
      return record;
    } catch (_error) {
      return null;
    }
  }

  function setAttendanceEntryPanelVisible(visible) {
    if (attendanceEntryPanel) attendanceEntryPanel.style.display = visible ? '' : 'none';
  }

  function applyCachedTrainingFillAccess() {
    const record = readTrainingFillAccessCache();
    const savedIdentity = getSavedAuthIdentity();
    const currentIdentityKey = getLogIdentityKey(savedIdentity.fio, savedIdentity.birthDate);
    const cacheMatchesIdentity = Boolean(record && currentIdentityKey
      && record.identityKey === currentIdentityKey);
    // Старые записи кэша содержат только allowed; до добавления admin override
    // это значение означало исключительно серверное разрешение.
    const cachedServerAllowed = Boolean(cacheMatchesIdentity && (
      typeof record.serverAllowed === 'boolean' ? record.serverAllowed : record.allowed === true
    ));
    const adminAllowed = Boolean(getDocumentAthleteAdminFioForIdentity(savedIdentity));
    const allowed = cachedServerAllowed || adminAllowed;
    setAttendanceEntryPanelVisible(allowed);
    return allowed;
  }

  function clearTrainingFillAccessCache() {
    localStorage.removeItem(TRAINING_FILL_ACCESS_STORAGE_KEY);
    if (currentAuthSession) currentAuthSession.canFillTraining = false;
    setAttendanceEntryPanelVisible(false);
  }

  function updateTrainingFillAccessFromAuth(response) {
    if (!currentAuthSession || !currentAuthSession.identity) {
      clearTrainingFillAccessCache();
      return false;
    }
    const identityKey = getLogIdentityKey(currentAuthSession.identity.fio, currentAuthSession.identity.birthDate);
    if (!identityKey) {
      clearTrainingFillAccessCache();
      return false;
    }
    currentAuthSession.serverCanFillTraining = Boolean(response && response.canFillTraining === true);
    const adminAllowed = Boolean(getActiveDocumentAthleteAdminFio(currentAuthSession.adminFio));
    currentAuthSession.canFillTraining = currentAuthSession.serverCanFillTraining || adminAllowed;
    const record = {
      identityKey,
      allowed: currentAuthSession.canFillTraining,
      serverAllowed: currentAuthSession.serverCanFillTraining
    };
    try {
      localStorage.setItem(TRAINING_FILL_ACCESS_STORAGE_KEY, JSON.stringify(record));
    } catch (_error) {}
    setAttendanceEntryPanelVisible(record.allowed);
    return record.allowed;
  }

  // Журнал хранится в отдельной очереди localStorage до явного подтверждения сервера.
  // У каждого события отдельный ключ, поэтому вкладки не перезаписывают очередь друг друга.
  const LOG_OUTBOX_PREFIX = 'dbv6_log_outbox:';
  const LOG_SERVER_PROTOCOL_VERSION = 3;
  let logOutboxDrainRunning = false;
  let logOutboxDrainRequested = false;
  let logOutboxDrainForceRequested = false;
  let logOutboxRetryTimer = null;
  let logOutboxLastCreatedAt = 0;
  const logOutboxWaiters = new Map();
  let logServerProtocolReady = false;
  let logProtocolCheckPromise = null;

  function isRetryableLogError(error) {
    const message = String(error && error.message || error || '');
    if (/LOG_PROTOCOL_NOT_READY|серверный метод не разрешён|journal protocol/i.test(message)) return false;
    return /failed to fetch|networkerror|network error|network request failed|timeout|timed out|connection.*(?:lost|closed)|LOG_[A-Z0-9_]+|service unavailable|internal error|backend error|too many times|try again/i.test(message);
  }

  function calculateLogRetryDelay(error, attempt) {
    const retryable = isRetryableLogError(error);
    const baseDelay = retryable ? 1000 : 60000;
    const maxDelay = retryable ? 30000 : 3600000;
    const exponent = Math.min(Math.max(Number(attempt) - 1, 0), 10);
    return Math.min(maxDelay, baseDelay * (2 ** exponent));
  }

  function scheduleLogOutboxDrain(delayMs) {
    if (logOutboxRetryTimer !== null) {
      window.clearTimeout(logOutboxRetryTimer);
    }
    logOutboxRetryTimer = window.setTimeout(() => {
      logOutboxRetryTimer = null;
      drainLogOutbox(false);
    }, Math.max(0, Number(delayMs) || 0));
  }

  function getLogOutboxEntries() {
    const entries = [];
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (!key || !key.startsWith(LOG_OUTBOX_PREFIX)) continue;
      try {
        const entry = JSON.parse(localStorage.getItem(key) || 'null');
        if (entry && typeof entry.eventId === 'string' &&
            typeof entry.method === 'string' && Array.isArray(entry.args)) {
          entries.push(entry);
        }
      } catch (error) {
        console.error('[DBV6_LOG] Не удалось прочитать сохранённое событие журнала:', error);
      }
    }
    return entries.sort((left, right) =>
      (Number(left.createdAt) || 0) - (Number(right.createdAt) || 0) ||
      String(left.eventId).localeCompare(String(right.eventId))
    );
  }

  function persistLogOutboxEntry(entry) {
    localStorage.setItem(LOG_OUTBOX_PREFIX + entry.eventId, JSON.stringify(entry));
  }

  function removeLogOutboxEntry(eventId) {
    localStorage.removeItem(LOG_OUTBOX_PREFIX + String(eventId || ''));
  }

  function ensureLogServerProtocol() {
    if (logServerProtocolReady) return Promise.resolve(true);
    if (logProtocolCheckPromise) return logProtocolCheckPromise;

    logProtocolCheckPromise = new Promise((resolve, reject) => {
      google.script.run
        .withSuccessHandler(resolve)
        .withFailureHandler(reject)
        .getJournalProtocolVersion();
    }).then(response => {
      if (!response || Number(response.version) !== LOG_SERVER_PROTOCOL_VERSION) {
        throw new Error('LOG_PROTOCOL_NOT_READY: серверный журнал ещё не обновлён.');
      }
      logServerProtocolReady = true;
      return true;
    }).finally(() => {
      logProtocolCheckPromise = null;
    });

    return logProtocolCheckPromise;
  }

  async function sendLogRequestOnce(entry) {
    const result = await new Promise((resolve, reject) => {
      google.script.run
        .withSuccessHandler(resolve)
        .withFailureHandler(reject)[entry.method](...entry.args, entry.eventId);
    });

    // Подтверждение принимается только для того же события, которое было отправлено.
    // Это не позволяет удалить очередь по ответу с чужим или потерянным eventId.
    if (result && typeof result === 'object' &&
        result.ok === true && result.eventId === entry.eventId) return result;

    const hasMismatchedEventId = Boolean(result && typeof result === 'object' &&
      result.ok === true && result.eventId !== entry.eventId);
    const error = new Error(hasMismatchedEventId
      ? 'LOG_ACK_EVENT_ID_MISMATCH: сервер подтвердил другое событие.'
      : result === false
        ? 'LOG_WRITE_REJECTED: сервер не подтвердил сохранение события.'
        : 'LOG_ACK_MISSING: сервер не вернул подтверждение сохранения события.');
    error.name = 'LogWriteError';
    throw error;
  }

  async function drainLogOutbox(force = false) {
    if (logOutboxDrainRunning) {
      logOutboxDrainRequested = true;
      logOutboxDrainForceRequested = logOutboxDrainForceRequested || force;
      return;
    }

    logOutboxDrainRunning = true;
    try {
      const firstEntry = getLogOutboxEntries()[0];
      if (!firstEntry) return;

      try {
        await ensureLogServerProtocol();
      } catch (error) {
        const delayMs = calculateLogRetryDelay(error, (Number(firstEntry.attempts) || 0) + 1);
        console.warn('[DBV6_LOG] Журнал ожидает обновления серверной части; повтор будет выполнен автоматически.');
        scheduleLogOutboxDrain(delayMs);
        return;
      }

      while (true) {
        const entry = getLogOutboxEntries()[0];
        if (!entry) break;

        const retryAt = Number(entry.nextAttemptAt) || 0;
        if (!force && retryAt > Date.now()) {
          scheduleLogOutboxDrain(retryAt - Date.now());
          break;
        }

        try {
          const acknowledgement = await sendLogRequestOnce(entry);
          console.info('[DBV6_LOG] Сервер подтвердил событие журнала:', {
            method: entry.method,
            eventId: entry.eventId,
            duplicate: acknowledgement.duplicate === true
          });
          // Событие удаляется только после подтверждения того же eventId.
          removeLogOutboxEntry(entry.eventId);
          const resolve = logOutboxWaiters.get(entry.eventId);
          if (resolve) resolve(acknowledgement);
          logOutboxWaiters.delete(entry.eventId);
          force = true;
        } catch (error) {
          entry.attempts = (Number(entry.attempts) || 0) + 1;
          entry.lastAttemptAt = Date.now();
          entry.lastError = String(error && error.message || error || 'Неизвестная ошибка').slice(0,1000);
          const delayMs = calculateLogRetryDelay(error,entry.attempts);
          entry.nextAttemptAt = Date.now() + delayMs;
          try {
            persistLogOutboxEntry(entry);
          } catch (storageError) {
            console.error('[DBV6_LOG] Не удалось обновить сохранённое событие журнала:',storageError);
          }
          if (isRetryableLogError(error)) {
            console.warn('[DBV6_LOG] Временная ошибка записи журнала; событие сохранено для повтора.');
          } else {
            console.error('[DBV6_LOG] Ошибка записи журнала; событие сохранено для повторной проверки:',error);
          }
          scheduleLogOutboxDrain(delayMs);
          break;
        }
      }
    } catch (error) {
      console.error('[DBV6_LOG] Не удалось обработать очередь журнала:',error);
      scheduleLogOutboxDrain(60000);
    } finally {
      logOutboxDrainRunning = false;
      if (logOutboxDrainRequested) {
        const retryImmediately = logOutboxDrainForceRequested;
        logOutboxDrainRequested = false;
        logOutboxDrainForceRequested = false;
        Promise.resolve().then(() => drainLogOutbox(retryImmediately));
      }
    }
  }

  function enqueueLog(method,args,eventIdInPayload = false,explicitEventId = '') {
    const eventId = String(explicitEventId || createLogSessionId());
    const requestArgs = eventIdInPayload
      ? [Object.assign({},args[0],{eventId})]
      : [...args];
    const createdAt = Math.max(Date.now(),logOutboxLastCreatedAt + 1);
    logOutboxLastCreatedAt = createdAt;
    const entry = {
      eventId,
      method,
      args: requestArgs,
      createdAt,
      attempts: 0,
      nextAttemptAt: 0,
      lastAttemptAt: 0,
      lastError: ''
    };

    try {
      // Сначала синхронно сохраняем событие на устройстве, затем запускаем отправку.
      persistLogOutboxEntry(entry);
    } catch (error) {
      console.error('[DBV6_LOG] Не удалось сохранить событие в локальной очереди журнала:',error);
      return Promise.resolve({ok:false,stored:false});
    }

    const completion = new Promise(resolve => logOutboxWaiters.set(eventId,resolve));
    drainLogOutbox(true);
    return completion;
  }

  window.addEventListener('online',() => drainLogOutbox(true));
  window.addEventListener('dbv6:bridge-disconnected',() => {
    logServerProtocolReady = false;
    logProtocolCheckPromise = null;
  });
  window.addEventListener('dbv6:bridge-connected',() => {
    logServerProtocolReady = false;
    logProtocolCheckPromise = null;
    drainLogOutbox(true);
  });
  drainLogOutbox(true);

  // Один ID объединяет действие, результат и локальные данные в одной строке журнала.
  // Каждое последующее изменение получает новую версию; сервер не принимает устаревшие версии.
  function getClientLogTimestamp() {
    const date = new Date();
    const pad = value => String(value).padStart(2, '0');
    return pad(date.getDate()) + '.' + pad(date.getMonth() + 1) + '.' + date.getFullYear() +
      ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes()) + ':' + pad(date.getSeconds());
  }

  function updateLogOperationClient(operation, parts = {}) {
    if (!operation || !operation.sessionId || !operation.operationId) return Promise.resolve();
    const patch = {};
    ['action', 'result', 'localData'].forEach(key => {
      if (Object.prototype.hasOwnProperty.call(parts, key)) {
        patch[key] = String(parts[key] == null ? '' : parts[key]);
      }
    });
    if (!Object.keys(patch).length) return Promise.resolve();

    operation.revision += 1;
    const eventId = operation.operationId + '#' + operation.revision;
    const payload = Object.assign({
      sessionId: operation.sessionId,
      operationId: operation.operationId,
      revision: operation.revision,
      occurredAt: operation.occurredAt
    }, patch);
    return enqueueLog('logOperation', [payload], false, eventId);
  }

  function createLogOperationClient(action, sessionId = LOG_SESSION_ID, initialParts = {}) {
    const operation = {
      operationId: createLogSessionId(),
      sessionId,
      occurredAt: getClientLogTimestamp(),
      revision: 0
    };
    const parts = Object.assign({}, initialParts);
    if (String(action || '').trim()) parts.action = String(action).trim();
    updateLogOperationClient(operation, parts);
    return operation;
  }

  function logUserActionClient(action, sessionId = LOG_SESSION_ID) {
    const text = String(action || '').trim();
    if (!text) return null;
    return createLogOperationClient(text, sessionId);
  }

  function logUserResultClient(result, sessionId = LOG_SESSION_ID, operation = null) {
    const target = operation || createLogOperationClient('Завершение действия', sessionId);
    return updateLogOperationClient(target, { result: String(result == null ? '' : result) });
  }

  function logLocalDataClient(localData, sessionId = LOG_SESSION_ID, operation = null) {
    const target = operation || createLogOperationClient('Изменил локальные данные', sessionId);
    return updateLogOperationClient(target, { localData: String(localData == null ? '' : localData) });
  }

  function getLogFieldName(columnName) {
    return String(columnName || '').replace(/\s*\([^()]+\)$/, '').trim() || String(columnName || '');
  }

  function logSectionVisitClient(section) {
    const sectionNames = window.DBV6_STATIC_CONFIG && window.DBV6_STATIC_CONFIG.app
      ? window.DBV6_STATIC_CONFIG.app.sectionNames || {}
      : {};
    const sectionName = sectionNames[section] || section;
    return logUserActionClient('Перешёл в раздел ' + sectionName, LOG_SESSION_ID);
  }

  function logFillFormClickClient() {
    return logUserActionClient('Нажал кнопку «Заполнить форму»');
  }

  // Открытие фиксируется сразу при загрузке оболочки: очередь localStorage
  // сохранит событие до появления соединения с Apps Script.
  const PAGE_OPEN_LOG_OPERATION = logUserActionClient('Открыл сайт', LOG_SESSION_ID);
  logUserResultClient('Зашел на сайт', LOG_SESSION_ID, PAGE_OPEN_LOG_OPERATION);

  const initializeAfterDomReady = () => {
    const savedLogin = localStorage.getItem(AUTH_STORAGE_KEYS.savedLogin);
    const savedDate = localStorage.getItem(AUTH_STORAGE_KEYS.savedDate);
    const savedSnils = localStorage.getItem(AUTH_STORAGE_KEYS.savedSnils);

    // Статическая оболочка может принять ввод до получения конфигурации.
    // Сохранённые значения заполняют только пустые поля и не стирают новый ввод.
    if (savedLogin && !dom.login.value) dom.login.value = savedLogin;
    if (savedDate && !dom.password.value) dom.password.value = formatDateInput(savedDate);
    if (savedSnils && !dom.snils.value) dom.snils.value = formatSnilsInput(savedSnils);

    // Панель может появиться сразу по кэшу предыдущей успешной проверки,
    // но серверная авторизация ниже обязательно перепроверит актуальные права.
    applyCachedTrainingFillAccess();
    // Автоматический вход запускается только после готовности iframe-моста.
    // Ручная попытка входа отменяет ожидающий автозапуск.
    startAutomaticLoginWhenBridgeReady();
  };

  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', initializeAfterDomReady, { once: true });
  } else {
    initializeAfterDomReady();
  }

  const DOCUMENT_SECTION_GROUPS = CLIENT_CONFIG.documentSections.groups;

  function getDocumentSectionGroup(headerTitle) {
    const markerMatch = String(headerTitle || '').match(/\([^()]+\)$/);
    if (!markerMatch) return null;

    const marker = markerMatch[0];
    const group = DOCUMENT_SECTION_GROUPS[marker];
    return group ? { ...group, marker } : null;
  }

  function renderDocumentTemplateLink(headerTitle, fieldConfig) {
    const config = fieldConfig || getFieldEditRule(headerTitle);
    const fieldLink = config && config.link;
    if (!fieldLink || typeof fieldLink !== 'object') return '';

    const fieldUrl = typeof fieldLink.url === 'string' ? fieldLink.url.trim() : '';
    if (!/^https:\/\/[^\s]+$/i.test(fieldUrl)) return '';

    const fieldLabel = typeof fieldLink.label === 'string' && fieldLink.label.trim()
      ? fieldLink.label.trim()
      : 'Открыть ссылку';

    return ` <a class="document-template-link" data-document-column="${escapeHtmlAttr(headerTitle)}" data-link-label="${escapeHtmlAttr(fieldLabel)}" href="${escapeHtmlAttr(fieldUrl)}" target="_blank" rel="noopener noreferrer" title="${escapeHtmlAttr(fieldLabel)}">${escapeHtml(fieldLabel)} ↗</a>`;
  }

  async function showDocsResult(response, expectedSessionToken, authRequestStartedAt = null, responseReceivedAt = null) {
    if (!currentAuthSession || currentAuthSession.sessionToken !== expectedSessionToken) return;
    const renderStartedAt = performance.now();
    if (Number.isFinite(responseReceivedAt)) {
      console.info(`[AUTH_CLIENT][${Math.round(renderStartedAt - responseReceivedAt)}ms] Обработка ответа до начала построения карточки`);
    }
    if (response.error) {
      setErrorMessage(response.error, 'error');
      stopAuthLoading();
      return;
    }

    // Нельзя строить строку по запасному TEXT-правилу: FILE-кнопка
    // определяется только после получения полной серверной конфигурации.
    try {
      await loadEditConfig();
    } catch (_error) {
      if (currentAuthSession && currentAuthSession.sessionToken === expectedSessionToken) {
        setErrorMessage('Не удалось загрузить правила редактирования.', 'error');
        stopAuthLoading();
      }
      return;
    }
    if (!currentAuthSession || currentAuthSession.sessionToken !== expectedSessionToken) return;

    flushAllDocumentDraftSaves();
    writeCurrentDocumentDraft();

    const header = response.header;
    const serverRow = response.row;
    const colors = response.colors || [];
    const draftKey = getDocumentDraftKey();
    const savedDraft = readDocumentDrafts()[draftKey];
    const draftValues = savedDraft && savedDraft.values && typeof savedDraft.values === 'object' ? savedDraft.values : {};
    // В режиме просмотра источником значений служит только таблица. Черновик
    // хранится отдельно и подставляется лишь после нажатия «Редактировать».
    currentDocsRow = {
      header: [...header],
      serverRow: [...serverRow],
      sourceRowIndex: response.sourceRowIndex || null,
      colors: [...colors],
      fileStates: [...(response.fileStates || [])],
      attachmentUploads: {},
      draftValues: { ...draftValues },
      draftKey
    };

    const markupStartedAt = performance.now();
    let html = '';

    const sections = [];
    const sectionsByMarker = new Map();
    header.forEach((headerTitle, index) => {
      const group = getDocumentSectionGroup(headerTitle);
      if (!group) return;

      let section = sectionsByMarker.get(group.marker);
      if (!section) {
        section = { ...group, columns: [] };
        sectionsByMarker.set(group.marker, section);
        sections.push(section);
      }
      section.columns.push(index);
    });

    sections.forEach(section => {
      const contentId = `document-section-${section.id}`;
      const isOpen = section.columns.some(index => String(serverRow[index] ?? '').trim() !== '');
      html += `<section class="document-section${isOpen ? ' open' : ''}"><button type="button" class="document-section-header" aria-expanded="${isOpen}" aria-controls="${contentId}">${escapeHtml(section.title)}</button><div id="${contentId}" class="document-section-content">`;

      section.columns.forEach(i => {
        const cleanedTitle = header[i].slice(0, -section.marker.length).trim();
        const bg = colors[i] || '';
        const style = bg ? `background:${bg};` : '';
        const rule = getFieldEditRule(header[i]);
        const displayTitle = rule.displayTitle || cleanedTitle;
        const editable = isDocumentFieldEditable(rule);
        const btnClass = editable ? '' : 'non-editable';
        html += `<div class="item"><div class="item-title"><span class="item-title-text">${escapeHtml(displayTitle)}${renderDocumentTemplateLink(header[i], rule)}</span>${renderCellHelpButton(i, rule, displayTitle)}</div><div class="item-value" style="${style}" data-col-index="${i}">${renderCellDisplayMarkup(i, serverRow[i] ?? '', editable, btnClass, rule)}</div></div>`;
      });
      html += '</div></section>';
    });

    const markupBuiltAt = performance.now();
    console.info(`[AUTH_CLIENT][${Math.round(markupBuiltAt - markupStartedAt)}ms] Построение HTML карточки документов`);
    document.getElementById('result').innerHTML = html;
    const domInsertedAt = performance.now();
    console.info(`[AUTH_CLIENT][${Math.round(domInsertedAt - markupBuiltAt)}ms] Вставка карточки в DOM`);
    if (Number.isFinite(authRequestStartedAt)) {
      requestAnimationFrame(() => requestAnimationFrame(() => {
        console.info(`[AUTH_CLIENT][${Math.round(performance.now() - authRequestStartedAt)}ms] Прошло два кадра после ответа сервера`);
      }));
    }
    stopAuthLoading();
  }

  document.addEventListener('click', function(e) {
    const headerButton = e.target.closest('.document-section-header');
    if (!headerButton) return;

    const section = headerButton.closest('.document-section');
    if (!section) return;

    const beforeY = window.scrollY;
    const willOpen = !section.classList.contains('open');
    section.classList.toggle('open', willOpen);
    headerButton.setAttribute('aria-expanded', String(willOpen));
    if (!willOpen) preserveViewportOnCollapse(beforeY);
  });

  function iconSvg(name) {
    const icons = {
      edit: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z"/></svg>',
      save: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><path d="M17 21v-8H7v8"/><path d="M7 3v5h8"/></svg>',
      cancel: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>',
      attach: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m21.4 11.6-8.9 8.9a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5"/></svg>',
      file: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M8 13h8M8 17h5"/></svg>',
      copy: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/></svg>',
      download: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 20h14"/></svg>'
    };
    return icons[name] || '';
  }

  function renderCellEditButton(colIndex, editable = true, extraClass = '', rule = {}) {
    const isFile = window.DBV6EditRules.isFileRule(rule.ruleKey);
    const mode = isFile ? 'attachment' : 'edit';
    const label = isFile ? 'Прикрепить файл' : 'Редактировать';
    const isUploading = isFile && Boolean(currentDocsRow.attachmentUploads && currentDocsRow.attachmentUploads[colIndex]);
    return `<button type="button" class="attendance-icon-btn cell-edit-btn ${extraClass}" data-col-index="${colIndex}" data-mode="${mode}" title="${label}" aria-label="${label}" ${editable && !isUploading ? '' : 'disabled'}>${iconSvg(isFile ? 'attach' : 'edit')}</button>`;
  }

  function getFieldDescription(rule) {
    return rule && typeof rule.description === 'string' ? rule.description.trim() : '';
  }

  function renderCellHelpButton(colIndex, rule, displayTitle) {
    const description = getFieldDescription(rule);
    const image = typeof rule.image === 'string' ? rule.image.trim() : '';
    const instruction = typeof rule.instruction === 'string' ? rule.instruction.trim() : '';
    if (!description && !image && !instruction) return '';
    const title = String(displayTitle || '').trim();
    const ariaLabel = title ? 'Открыть описание и инструкцию: ' + title : 'Открыть описание и инструкцию поля';
    const titleAttribute = description ? ' title="' + escapeHtmlAttr(description) + '"' : '';
    return '<div class="cell-title-help-actions"><div class="cell-edit-help cell-title-help">' +
      '<button type="button" class="cell-help-trigger" data-col-index="' + colIndex +
      '" data-mode="help" data-help-title="' + escapeHtmlAttr(title) +
      '" aria-label="' + escapeHtmlAttr(ariaLabel) + '"' + titleAttribute +
      ' aria-haspopup="dialog" aria-controls="field-help-dialog" aria-expanded="false">?</button>' +
      '</div></div>';
  }

  let fieldHelpDialog = null;
  let fieldHelpActiveTrigger = null;
  let fieldHelpZoom = null;
  let fieldHelpPreviousRootOverflow = '';

  function getSafeFieldHelpImageUrl(value) {
    const source = String(value || '').trim();
    if (!source) return '';
    try {
      const url = new URL(source, window.location.href);
      return url.protocol === 'https:' ? url.href : '';
    } catch (error) {
      return '';
    }
  }

  function ensureFieldHelpDialog() {
    if (fieldHelpDialog) return fieldHelpDialog;

    const dialog = document.createElement('dialog');
    dialog.className = 'field-help-dialog';
    dialog.id = 'field-help-dialog';
    dialog.setAttribute('aria-labelledby', 'field-help-dialog-title');
    dialog.innerHTML =
      '<div class="field-help-dialog-inner">' +
        '<div class="field-help-dialog-header">' +
          '<h2 class="field-help-dialog-title" id="field-help-dialog-title"></h2>' +
          '<button type="button" class="field-help-close" aria-label="Закрыть">×</button>' +
        '</div>' +
        '<div class="field-help-dialog-scroll">' +
          '<div class="field-help-description" hidden></div>' +
          '<div class="field-help-image-frame" hidden><img class="field-help-image" alt="" draggable="false"></div>' +
          '<section class="field-help-instruction-wrap" hidden>' +
            '<h3>Инструкция</h3>' +
            '<div class="field-help-instruction"></div>' +
          '</section>' +
        '</div>' +
      '</div>';

    document.body.appendChild(dialog);

    const closeButton = dialog.querySelector('.field-help-close');
    const imageFrame = dialog.querySelector('.field-help-image-frame');
    const image = dialog.querySelector('.field-help-image');

    closeButton.addEventListener('click', function() {
      if (dialog.open) dialog.close();
    });

    dialog.addEventListener('click', function(event) {
      if (event.target === dialog) {
        if (dialog.open) dialog.close();
        return;
      }

      const zoom = fieldHelpZoom;
      if (zoom && event.target !== zoom.image) {
        resetFieldHelpImage(true);
      }
    });

    dialog.addEventListener('close', function() {
      resetFieldHelpImage(true);
      document.documentElement.classList.remove('field-help-open');
      document.documentElement.style.overflow = fieldHelpPreviousRootOverflow;
      fieldHelpPreviousRootOverflow = '';
      if (fieldHelpActiveTrigger) {
        fieldHelpActiveTrigger.setAttribute('aria-expanded', 'false');
        if (fieldHelpActiveTrigger.isConnected) {
          try { fieldHelpActiveTrigger.focus({ preventScroll: true }); }
          catch (error) { fieldHelpActiveTrigger.focus(); }
        }
      }
      fieldHelpActiveTrigger = null;
    });

    image.addEventListener('load', function() {
      imageFrame.hidden = !image.getAttribute('src');
    });
    image.addEventListener('error', function() {
      imageFrame.hidden = true;
    });

    image.addEventListener('wheel', function(event) {
      if (!dialog.open || !image.getAttribute('src')) return;
      event.preventDefault();
      const zoom = fieldHelpZoom || activateFieldHelpImageZoom();
      if (!zoom || zoom.resetting) return;
      if (zoom.timer) {
        window.clearTimeout(zoom.timer);
        zoom.timer = null;
      }
      const factor = Math.exp(-event.deltaY * 0.0015);
      const nextScale = Math.max(0.5, Math.min(6, zoom.scale * factor));
      setFieldHelpZoomAround(zoom, nextScale, event.clientX, event.clientY);
    }, { passive: false });

    image.addEventListener('pointerenter', function(event) {
      if (event.pointerType !== 'mouse' || !fieldHelpZoom) return;
      if (fieldHelpZoom.timer) {
        window.clearTimeout(fieldHelpZoom.timer);
        fieldHelpZoom.timer = null;
      }
    });

    image.addEventListener('pointerleave', function(event) {
      if (event.pointerType === 'mouse') scheduleFieldHelpImageReset();
    });

    image.addEventListener('pointerdown', function(event) {
      if (!dialog.open || !image.getAttribute('src')) return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      event.preventDefault();

      const zoom = fieldHelpZoom || activateFieldHelpImageZoom();
      if (!zoom || zoom.resetting) return;
      if (zoom.timer) {
        window.clearTimeout(zoom.timer);
        zoom.timer = null;
      }

      zoom.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY, type: event.pointerType });
      try { image.setPointerCapture(event.pointerId); } catch (error) {}

      if (event.pointerType === 'mouse') {
        zoom.drag = {
          pointerId: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          startOffsetX: zoom.x,
          startOffsetY: zoom.y
        };
        image.classList.add('is-dragging');
      } else if (event.pointerType === 'touch' && zoom.pointers.size >= 2) {
        zoom.pinchStarted = true;
        zoom.pinch = getFieldHelpPinchSnapshot(zoom);
      }
    });

    image.addEventListener('pointermove', function(event) {
      const zoom = fieldHelpZoom;
      if (!zoom || zoom.resetting || !zoom.pointers.has(event.pointerId)) return;
      const previous = zoom.pointers.get(event.pointerId);
      const current = { x: event.clientX, y: event.clientY, type: event.pointerType };
      zoom.pointers.set(event.pointerId, current);

      if (event.pointerType === 'mouse' && zoom.drag && zoom.drag.pointerId === event.pointerId) {
        zoom.x = zoom.drag.startOffsetX + current.x - zoom.drag.startX;
        zoom.y = zoom.drag.startOffsetY + current.y - zoom.drag.startY;
        applyFieldHelpImageTransform(zoom);
        return;
      }

      if (event.pointerType !== 'touch') return;
      if (zoom.pointers.size >= 2) {
        const points = Array.from(zoom.pointers.values()).slice(0, 2);
        const center = { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 };
        const distance = Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
        if (!zoom.pinch) {
          zoom.pinch = { center: center, distance: distance, scale: zoom.scale };
        } else {
          const previousCenter = zoom.pinch.center;
          const ratio = zoom.pinch.distance > 0 ? distance / zoom.pinch.distance : 1;
          const nextScale = Math.max(0.5, Math.min(6, zoom.pinch.scale * ratio));
          setFieldHelpZoomAround(zoom, nextScale, previousCenter.x, previousCenter.y);
          zoom.x += center.x - previousCenter.x;
          zoom.y += center.y - previousCenter.y;
          applyFieldHelpImageTransform(zoom);
          zoom.pinch = { center: center, distance: distance, scale: zoom.scale };
        }
      } else {
        zoom.pinch = null;
        if (zoom.pinchStarted) {
          zoom.x += current.x - previous.x;
          zoom.y += current.y - previous.y;
          applyFieldHelpImageTransform(zoom);
        }
      }
    });

    image.addEventListener('pointerup', finishFieldHelpImagePointer);
    image.addEventListener('pointercancel', finishFieldHelpImagePointer);

    fieldHelpDialog = dialog;
    return dialog;
  }

  function openFieldHelpDialog(button, rule) {
    const dialog = ensureFieldHelpDialog();
    resetFieldHelpImage(true);

    const title = String(button.dataset.helpTitle || 'Описание поля').trim();
    const description = getFieldDescription(rule);
    const instruction = typeof rule.instruction === 'string' ? rule.instruction : '';
    const imageUrl = getSafeFieldHelpImageUrl(rule.image);

    dialog.querySelector('.field-help-dialog-title').textContent = title;
    const descriptionNode = dialog.querySelector('.field-help-description');
    descriptionNode.textContent = description;
    descriptionNode.hidden = !description;

    const instructionWrap = dialog.querySelector('.field-help-instruction-wrap');
    const instructionNode = dialog.querySelector('.field-help-instruction');
    instructionNode.textContent = instruction;
    instructionWrap.hidden = !instruction.trim();

    const imageFrame = dialog.querySelector('.field-help-image-frame');
    const image = dialog.querySelector('.field-help-image');
    image.alt = title;
    if (imageUrl) {
      imageFrame.hidden = false;
      image.src = imageUrl;
      if (image.complete) imageFrame.hidden = image.naturalWidth === 0;
    } else {
      imageFrame.hidden = true;
      image.removeAttribute('src');
    }

    if (fieldHelpActiveTrigger && fieldHelpActiveTrigger !== button) {
      fieldHelpActiveTrigger.setAttribute('aria-expanded', 'false');
    }
    fieldHelpActiveTrigger = button;
    button.setAttribute('aria-expanded', 'true');

    const scrollArea = dialog.querySelector('.field-help-dialog-scroll');
    scrollArea.scrollTop = 0;
    if (!dialog.open) {
      fieldHelpPreviousRootOverflow = document.documentElement.style.overflow;
      document.documentElement.style.overflow = 'hidden';
      document.documentElement.classList.add('field-help-open');
      dialog.showModal();
    }
    dialog.querySelector('.field-help-close').focus();
  }

  function activateFieldHelpImageZoom() {
    const dialog = fieldHelpDialog;
    if (!dialog || !dialog.open) return null;
    const image = dialog.querySelector('.field-help-image');
    const frame = dialog.querySelector('.field-help-image-frame');
    if (!image || !frame || !frame.contains(image)) return null;

    const rect = image.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;

    const placeholder = document.createElement('span');
    placeholder.className = 'field-help-image-placeholder';
    placeholder.style.width = rect.width + 'px';
    placeholder.style.height = rect.height + 'px';
    frame.insertBefore(placeholder, image);

    const zoom = {
      image: image,
      frame: frame,
      placeholder: placeholder,
      base: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
      scale: 1,
      x: 0,
      y: 0,
      timer: null,
      restoreTimer: null,
      transitionHandler: null,
      resetting: false,
      pointers: new Map(),
      drag: null,
      pinch: null,
      pinchStarted: false
    };

    fieldHelpZoom = zoom;
    image.classList.add('is-zoomed');
    image.style.left = rect.left + 'px';
    image.style.top = rect.top + 'px';
    image.style.width = rect.width + 'px';
    image.style.height = rect.height + 'px';
    image.style.zIndex = '10001';
    image.style.transform = 'translate3d(0, 0, 0) scale(1)';
    dialog.appendChild(image);
    return zoom;
  }

  function applyFieldHelpImageTransform(zoom) {
    zoom.image.style.transform =
      'translate3d(' + zoom.x + 'px, ' + zoom.y + 'px, 0) scale(' + zoom.scale + ')';
  }

  function setFieldHelpZoomAround(zoom, nextScale, pivotX, pivotY) {
    const boundedScale = Math.max(0.5, Math.min(6, nextScale));
    const factor = boundedScale / zoom.scale;
    const centerX = zoom.base.left + zoom.base.width / 2;
    const centerY = zoom.base.top + zoom.base.height / 2;
    zoom.x = (pivotX - centerX) - (pivotX - centerX - zoom.x) * factor;
    zoom.y = (pivotY - centerY) - (pivotY - centerY - zoom.y) * factor;
    zoom.scale = boundedScale;
    applyFieldHelpImageTransform(zoom);
  }

  function getFieldHelpPinchSnapshot(zoom) {
    const points = Array.from(zoom.pointers.values()).slice(0, 2);
    if (points.length < 2) return null;
    return {
      center: { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 },
      distance: Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y),
      scale: zoom.scale
    };
  }

  function finishFieldHelpImagePointer(event) {
    const zoom = fieldHelpZoom;
    if (!zoom) return;
    zoom.pointers.delete(event.pointerId);

    if (event.pointerType === 'touch') {
      zoom.pinch = null;
      if (zoom.pointers.size === 0) resetFieldHelpImage(true);
      return;
    }

    if (zoom.drag && zoom.drag.pointerId === event.pointerId) {
      zoom.drag = null;
      zoom.image.classList.remove('is-dragging');
    }
    const rect = zoom.image.getBoundingClientRect();
    const outside = event.clientX < rect.left || event.clientX > rect.right ||
      event.clientY < rect.top || event.clientY > rect.bottom;
    if (outside) scheduleFieldHelpImageReset();
  }

  function scheduleFieldHelpImageReset() {
    const zoom = fieldHelpZoom;
    if (!zoom || zoom.resetting || zoom.pointers.size > 0) return;
    if (zoom.timer) window.clearTimeout(zoom.timer);
    const configuredDelayMs = Number(CLIENT_CONFIG.timings.fieldHelpImageResetDelayMs);
    const delayMs = Number.isFinite(configuredDelayMs) && configuredDelayMs >= 0
      ? configuredDelayMs
      : 2000;
    zoom.timer = window.setTimeout(function() {
      zoom.timer = null;
      resetFieldHelpImage(false);
    }, delayMs);
  }

  function resetFieldHelpImage(immediate) {
    const zoom = fieldHelpZoom;
    if (!zoom) return;
    if (zoom.timer) window.clearTimeout(zoom.timer);
    zoom.timer = null;

    if (!immediate && !zoom.resetting) {
      zoom.resetting = true;
      zoom.image.classList.add('is-resetting');
      zoom.image.classList.remove('is-dragging');
      zoom.transitionHandler = function() {
        finishFieldHelpImageZoom(zoom);
      };
      zoom.image.addEventListener('transitionend', zoom.transitionHandler, { once: true });
      zoom.image.style.transform = 'translate3d(0, 0, 0) scale(1)';
      zoom.restoreTimer = window.setTimeout(function() {
        finishFieldHelpImageZoom(zoom);
      }, 450);
      return;
    }

    finishFieldHelpImageZoom(zoom);
  }

  function finishFieldHelpImageZoom(zoom) {
    if (zoom.restoreTimer) window.clearTimeout(zoom.restoreTimer);
    zoom.restoreTimer = null;
    if (zoom.transitionHandler) {
      zoom.image.removeEventListener('transitionend', zoom.transitionHandler);
      zoom.transitionHandler = null;
    }
    if (zoom.placeholder.parentNode) {
      zoom.frame.insertBefore(zoom.image, zoom.placeholder);
      zoom.placeholder.remove();
    }
    zoom.image.classList.remove('is-zoomed', 'is-dragging', 'is-resetting');
    zoom.image.style.removeProperty('position');
    zoom.image.style.removeProperty('left');
    zoom.image.style.removeProperty('top');
    zoom.image.style.removeProperty('width');
    zoom.image.style.removeProperty('height');
    zoom.image.style.removeProperty('z-index');
    zoom.image.style.removeProperty('transform');
    if (fieldHelpZoom === zoom) fieldHelpZoom = null;
  }

  function renderCellValueActionButton(colIndex, value, rule = {}) {
    const isFile = window.DBV6EditRules.isFileRule(rule.ruleKey);
    const fileState = currentDocsRow.fileStates && currentDocsRow.fileStates[colIndex];
    const isUploading = Boolean(currentDocsRow.attachmentUploads && currentDocsRow.attachmentUploads[colIndex]);
    const hasFile = Boolean(fileState && fileState.hasFile);
    const mode = isFile ? 'download' : 'copy';
    const label = isFile ? 'Скачать файл' : 'Копировать значение';
    const disabled = isFile ? (!hasFile || isUploading) : !String(value ?? '').trim();
    return `<button type="button" class="attendance-icon-btn cell-edit-btn" data-col-index="${colIndex}" data-mode="${mode}" title="${label}" aria-label="${label}" ${disabled ? 'disabled' : ''}>${iconSvg(isFile ? 'download' : 'copy')}</button>`;
  }

  function renderCellViewActions(colIndex, editable = true, extraClass = '', rule = {}, value = '') {
    return `<div class="cell-edit-actions cell-view-actions">${renderCellEditButton(colIndex, editable, extraClass, rule)}${renderCellValueActionButton(colIndex, value, rule)}</div>`;
  }

  function renderCellEditActions(colIndex) {
    return `<div class="cell-edit-actions"><button type="button" class="attendance-icon-btn cell-edit-btn" data-col-index="${colIndex}" data-mode="save" title="Сохранить" aria-label="Сохранить" disabled>${iconSvg('save')}</button><button type="button" class="attendance-icon-btn cell-edit-btn" data-col-index="${colIndex}" data-mode="cancel" title="Отмена" aria-label="Отмена">${iconSvg('cancel')}</button></div>`;
  }

  function renderCellDisplayMarkup(colIndex, value, editable = true, extraClass = '', rule = {}) {
    const fileState = currentDocsRow.fileStates && currentDocsRow.fileStates[colIndex];
    const hasFile = Boolean(fileState && fileState.hasFile);
    const isUploading = Boolean(currentDocsRow.attachmentUploads && currentDocsRow.attachmentUploads[colIndex]);
    const fileLabel = hasFile ? 'Файл прикреплён' : 'Нет файла';
    const fileContent = `${iconSvg(hasFile ? 'file' : 'attach')}<span>${fileLabel}</span>`;
    const display = window.DBV6EditRules.isFileRule(rule.ruleKey)
      ? isUploading
        ? '<div class="file-status is-uploading" role="status" aria-live="polite">Загрузка файла…</div>'
        : `<div class="file-status${hasFile ? ' has-file' : ''}" title="${fileLabel}">${hasFile ? `<button type="button" class="file-status-link file-open-btn" data-col-index="${colIndex}" aria-label="Открыть прикреплённый файл">${fileContent}</button>` : fileContent}</div>`
      : `<span class="cell-value-text">${escapeHtml(value)}</span>`;
    return `<div class="cell-edit-shell" tabindex="0"><div class="cell-editor"><div class="cell-value-display">${display}<span class="cell-action-reserve" aria-hidden="true"></span></div></div>${renderCellViewActions(colIndex, editable, extraClass, rule, value)}</div>`;
  }

  const CELL_EDIT_GEOMETRY_PROPERTIES = [
    'width', 'height', 'min-width', 'min-height', 'max-width', 'max-height', 'flex', 'box-sizing'
  ];

  function lockCellGeometryForEdit(cell) {
    const rect = cell.getBoundingClientRect();
    const previousStyles = {};
    CELL_EDIT_GEOMETRY_PROPERTIES.forEach(property => {
      previousStyles[property] = {
        value: cell.style.getPropertyValue(property),
        priority: cell.style.getPropertyPriority(property)
      };
    });
    cell.dataset.editGeometryStyles = JSON.stringify(previousStyles);
    cell.style.setProperty('box-sizing', 'border-box');
    cell.style.setProperty('width', `${rect.width}px`);
    cell.style.setProperty('min-width', `${rect.width}px`);
    cell.style.setProperty('max-width', `${rect.width}px`);
    cell.style.setProperty('height', `${rect.height}px`);
    cell.style.setProperty('min-height', `${rect.height}px`);
    cell.style.setProperty('max-height', `${rect.height}px`);
    cell.style.setProperty('flex', `0 0 ${rect.width}px`);
  }

  function unlockCellGeometryAfterEdit(cell) {
    const previousStyles = JSON.parse(cell.dataset.editGeometryStyles || '{}');
    CELL_EDIT_GEOMETRY_PROPERTIES.forEach(property => {
      const previous = previousStyles[property];
      if (previous && previous.value) cell.style.setProperty(property, previous.value, previous.priority);
      else cell.style.removeProperty(property);
    });
    delete cell.dataset.editGeometryStyles;
  }

  function renderCellDisplay(cell, colIndex, value) {
    const bg = currentDocsRow.colors[colIndex] || '';
    const style = bg ? `background:${bg};` : '';
    const rule = getFieldEditRule(currentDocsRow.header[colIndex]);
    const editable = isDocumentFieldEditable(rule);
    const btnClass = editable ? '' : 'non-editable';
    cell.innerHTML = renderCellDisplayMarkup(colIndex, value, editable, btnClass, rule);
    cell.setAttribute('style', style);
  }

  function openAttachmentFile(colIndex) {
    const columnName = currentDocsRow.header[colIndex];
    if (!columnName) return;
    const docsRowSnapshot = currentDocsRow;
    const operation = logUserActionClient('Нажал: Открыть файл — ' + getLogFieldName(columnName), LOG_SESSION_ID);
    let authSnapshot;
    try {
      authSnapshot = getCurrentAuthCredentials();
    } catch (error) {
      logUserResultClient('Не удалось открыть файл: ' + String(error.message || error), LOG_SESSION_ID, operation);
      showToast(error.message, 'error');
      return;
    }

    const openedWindow = window.open('', '_blank');
    if (!openedWindow) {
      const message = 'Браузер заблокировал открытие файла. Разрешите всплывающие окна для сайта.';
      logUserResultClient('Не удалось открыть файл: ' + message, authSnapshot.logSessionId, operation);
      showToast(message, 'error');
      return;
    }
    openedWindow.document.title = 'Загрузка файла…';
    google.script.run
      .withSuccessHandler(file => {
        if (!isCurrentAuthSnapshotActive(authSnapshot) || currentDocsRow !== docsRowSnapshot) {
          openedWindow.close();
          logUserResultClient('Операция отменена: данные пользователя изменились.', authSnapshot.logSessionId, operation);
          return;
        }
        try {
          const binary = atob(file.base64);
          const bytes = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
          const objectUrl = URL.createObjectURL(new Blob([bytes], { type: file.mimeType || 'application/octet-stream' }));
          openedWindow.location.replace(objectUrl);
          logUserResultClient('Файл открыт: ' + getLogFieldName(columnName), authSnapshot.logSessionId, operation);
          setTimeout(() => URL.revokeObjectURL(objectUrl), UI_TIMINGS.attachmentObjectUrlLifetimeMs);
        } catch (error) {
          openedWindow.close();
          logUserResultClient('Не удалось открыть файл: ' + String(error.message || error), authSnapshot.logSessionId, operation);
          showToast('Ошибка: ' + (error.message || 'Не удалось открыть файл.'), 'error');
        }
      })
      .withFailureHandler(error => {
        openedWindow.close();
        const message = String((error && error.message) || 'Не удалось открыть файл.');
        logUserResultClient('Не удалось открыть файл: ' + message, authSnapshot.logSessionId, operation);
        if (!isCurrentAuthSnapshotActive(authSnapshot) || currentDocsRow !== docsRowSnapshot) return;
        showToast('Ошибка: ' + message, 'error');
      })
      .getDocumentAttachmentContent(authSnapshot.login, authSnapshot.password, authSnapshot.snils, columnName);
  }

  async function copyDocumentCellValue(colIndex, button) {
    const docsRowSnapshot = currentDocsRow;
    const columnName = docsRowSnapshot.header[colIndex];
    const value = String(docsRowSnapshot.serverRow[colIndex] ?? '');
    if (!columnName || !value.trim()) return;
    let authSnapshot;
    try { authSnapshot = getCurrentAuthCredentials(); }
    catch (error) { showToast(error.message, 'error'); return; }

    const operation = logUserActionClient('Нажал: Скопировать значение — ' + getLogFieldName(columnName), authSnapshot.logSessionId);
    if (button) button.disabled = true;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        try {
          await navigator.clipboard.writeText(value);
        } catch (_) {
          const fallback = document.createElement('textarea');
          fallback.value = value;
          fallback.setAttribute('readonly', '');
          fallback.style.position = 'fixed';
          fallback.style.opacity = '0';
          document.body.appendChild(fallback);
          fallback.select();
          const copied = document.execCommand('copy');
          fallback.remove();
          if (!copied) throw new Error('Не удалось скопировать значение.');
        }
      } else {
        const fallback = document.createElement('textarea');
        fallback.value = value;
        fallback.setAttribute('readonly', '');
        fallback.style.position = 'fixed';
        fallback.style.opacity = '0';
        document.body.appendChild(fallback);
        fallback.select();
        const copied = document.execCommand('copy');
        fallback.remove();
        if (!copied) throw new Error('Не удалось скопировать значение.');
      }
      logUserResultClient('Значение скопировано', authSnapshot.logSessionId, operation);
      showToast('Значение скопировано');
    } catch (error) {
      const message = error && error.message ? error.message : 'Не удалось скопировать значение.';
      logUserResultClient('Не удалось скопировать значение: ' + message, authSnapshot.logSessionId, operation);
      showToast('Ошибка: ' + message, 'error');
    } finally {
      if (button && button.isConnected) button.disabled = false;
    }
  }

  function downloadAttachmentFile(colIndex, button) {
    const columnName = currentDocsRow.header[colIndex];
    const fileState = currentDocsRow.fileStates && currentDocsRow.fileStates[colIndex];
    const isUploading = Boolean(currentDocsRow.attachmentUploads && currentDocsRow.attachmentUploads[colIndex]);
    if (!columnName || !fileState || !fileState.hasFile || isUploading) return;
    let authSnapshot;
    try { authSnapshot = getCurrentAuthCredentials(); }
    catch (error) { showToast(error.message, 'error'); return; }
    const docsRowSnapshot = currentDocsRow;

    if (button) button.disabled = true;
    const downloadOperation = logUserActionClient(`Нажал: Скачать файл — ${getLogFieldName(columnName)}`, authSnapshot.logSessionId);
    google.script.run
      .withSuccessHandler(file => {
        if (!isCurrentAuthSnapshotActive(authSnapshot) || currentDocsRow !== docsRowSnapshot) {
          if (button && button.isConnected) button.disabled = false;
          return;
        }
        try {
          if (!file || !file.base64) throw new Error('Содержимое файла не получено.');
          const binary = atob(file.base64);
          const bytes = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
          const blob = new Blob([bytes], { type: file.mimeType || 'application/octet-stream' });
          const objectUrl = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = objectUrl;
          link.download = String(file.fileName || 'document');
          link.style.display = 'none';
          document.body.appendChild(link);
          link.click();
          link.remove();
          setTimeout(() => URL.revokeObjectURL(objectUrl), UI_TIMINGS.attachmentObjectUrlLifetimeMs);
          logUserResultClient(`Скачивание начато: ${getLogFieldName(columnName)}`, authSnapshot.logSessionId, downloadOperation);
          showToast(`Скачивание файла «${file.fileName || 'документ'}» начато.`);
        } catch (error) {
          logUserResultClient(`Ошибка скачивания: ${getLogFieldName(columnName)}`, authSnapshot.logSessionId, downloadOperation);
          showToast(`Ошибка: ${error && error.message ? error.message : 'Не удалось скачать файл.'}`, 'error');
        } finally {
          if (button && button.isConnected) button.disabled = false;
        }
      })
      .withFailureHandler(error => {
        if (button && button.isConnected) button.disabled = false;
        if (!isCurrentAuthSnapshotActive(authSnapshot) || currentDocsRow !== docsRowSnapshot) return;
        const message = error && error.message ? error.message : 'Не удалось скачать файл.';
        logUserResultClient(`Ошибка скачивания: ${getLogFieldName(columnName)}`, authSnapshot.logSessionId, downloadOperation);
        showToast(`Ошибка: ${message}`, 'error');
      })
      .getDocumentAttachmentContent(authSnapshot.login, authSnapshot.password, authSnapshot.snils, columnName);
  }

  function showAttachmentReplacementDialog(onConfirm, onCancel = () => {}) {
    const backdrop = document.createElement('div');
    backdrop.className = 'attachment-confirm-backdrop';
    backdrop.innerHTML = `<section class="attachment-confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="attachmentConfirmTitle"><h2 id="attachmentConfirmTitle">Заменить прикреплённый файл?</h2><p>При загрузке нового файла предыдущий будет перемещён в корзину.</p><div class="attachment-confirm-actions"><button type="button" data-action="cancel">Отмена</button><button type="button" class="attachment-confirm-primary" data-action="confirm">Продолжить</button></div></section>`;
    const close = () => backdrop.remove();
    backdrop.addEventListener('click', event => {
      if (event.target === backdrop || event.target.closest('[data-action="cancel"]')) {
        close();
        onCancel();
        return;
      }
      if (event.target.closest('[data-action="confirm"]')) {
        close();
        // Нажатие этой кнопки — пользовательский жест, поэтому браузер разрешит
        // сразу открыть системный выбор файла даже после долгого ожидания.
        onConfirm();
      }
    });
    document.body.appendChild(backdrop);
    backdrop.querySelector('[data-action="confirm"]').focus();
  }

  function handleAttachmentClick(colIndex) {
    const columnName = currentDocsRow.header[colIndex];
    if (!columnName) return;
    let authSnapshot;
    try { authSnapshot = getCurrentAuthCredentials(); }
    catch (error) { showToast(error.message, 'error'); return; }
    const docsRowSnapshot = currentDocsRow;
    const fieldRule = getFieldEditRule(columnName);

    const uploadLogOperation = logUserActionClient(`Нажал: Прикрепить файл — ${getLogFieldName(columnName)}`, authSnapshot.logSessionId);
    let uploadLogResultRecorded = false;
    const recordUploadLogResult = message => {
      if (uploadLogResultRecorded) return;
      uploadLogResultRecorded = true;
      logUserResultClient(message, authSnapshot.logSessionId, uploadLogOperation);
    };
    const openFileSelector = () => {
      const form = document.createElement('form');
      form.style.display = 'none';
      const addHiddenField = (name, value) => {
        const input = document.createElement('input');
        input.type = 'hidden';
        input.name = name;
        input.value = value;
        form.appendChild(input);
      };
      addHiddenField('login', authSnapshot.login);
      addHiddenField('password', authSnapshot.password);
      addHiddenField('snils', authSnapshot.snils);
      addHiddenField('adminAccessToken', authSnapshot.adminAccessToken || '');
      addHiddenField('columnName', columnName);
      addHiddenField('sourceRowIndex', docsRowSnapshot.sourceRowIndex || '');

      // Один ID связывает исходную отправку и все её сетевые повторы.
      const uploadRequestId = 'att_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 12);
      addHiddenField('uploadRequestId', uploadRequestId);

      const fileInput = document.createElement('input');
      fileInput.type = 'file';
      fileInput.name = 'attachmentFile';
      form.appendChild(fileInput);
      document.body.appendChild(form);

      let fileSelectionSettled = false;
      const handleFileSelectionCancelled = () => {
        if (fileSelectionSettled) return;
        fileSelectionSettled = true;
        form.remove();
        recordUploadLogResult('Выбор файла отменён');
      };
      fileInput.addEventListener('cancel', handleFileSelectionCancelled, { once: true });
      fileInput.addEventListener('change', () => {
        if (!fileInput.files.length) {
          handleFileSelectionCancelled();
          return;
        }
        if (fileSelectionSettled) return;
        fileSelectionSettled = true;
        const selectedFileName = String(fileInput.files[0] && fileInput.files[0].name || 'документ');
        logLocalDataClient('Выбран файл: «' + selectedFileName + '»', authSnapshot.logSessionId, uploadLogOperation);
        // Срок может истечь, пока открыто системное окно выбора файла.
        // Повторно проверяем пометку непосредственно перед отправкой.
        if (!isCurrentAuthSnapshotActive(authSnapshot) || currentDocsRow !== docsRowSnapshot) {
          form.remove();
          recordUploadLogResult('Не удалось прикрепить выбранный файл: активная сессия пользователя изменилась.');
          return;
        }
        const activeAdminFio = getActiveDocumentAthleteAdminFio(authSnapshot.adminFio);
        if (fieldRule.editable === 'admin' && !activeAdminFio) {
          form.remove();
          const resultCell = document.querySelector('.item-value[data-col-index="' + colIndex + '"]');
          if (resultCell) renderCellDisplay(resultCell, colIndex, currentDocsRow.serverRow[colIndex] ?? '');
          recordUploadLogResult('Не удалось прикрепить выбранный файл: срок административного доступа истёк.');
          showToast('Срок административного доступа истёк. Войдите через администратора заново.', 'error');
          return;
        }
        const adminAccessToken = activeAdminFio
          ? String(localStorage.getItem(DOCUMENT_ATHLETE_DIRECTORY_ACCESS_TOKEN_STORAGE_KEY) || '').trim()
          : '';
        const adminAccessTokenInput = form.querySelector('input[name="adminAccessToken"]');
        if (adminAccessTokenInput) adminAccessTokenInput.value = adminAccessToken;
        if (!docsRowSnapshot.attachmentUploads) docsRowSnapshot.attachmentUploads = {};
        docsRowSnapshot.attachmentUploads[colIndex] = true;
        const cell = document.querySelector('.item-value[data-col-index="' + colIndex + '"]');
        if (cell) renderCellDisplay(cell, colIndex, currentDocsRow.serverRow[colIndex] ?? '');

        let finished = false;
        let uploadCallCount = 0;
        let networkFailureCount = 0;
        let statusFailureCount = 0;
        let pendingCheckCount = 0;

        const isTransportFailure = error => {
          const message = String(error && error.message || error || '');
          return /failed to fetch|networkerror|network request failed|connection.*lost/i.test(message);
        };

        let networkToast = null;
        let latestConfirmedCopies = 0;
        const getUploadFileName = response => String((response && response.fileName) || selectedFileName || 'документ');

        const closeNetworkToast = () => {
          if (networkToast) closeToast(networkToast);
          networkToast = null;
        };

        const finishFailure = error => {
          if (finished) return;
          finished = true;
          closeNetworkToast();
          form.remove();
          delete docsRowSnapshot.attachmentUploads[colIndex];
          const copies = Math.max(0, Math.min(2, Number(error && error.attachmentCopies) || 0));
          const reason = String(error && error.message || '').trim();
          const message = 'Не удалось прикрепить файл «' + getUploadFileName() + '». (' + copies + '/2)' +
            (reason ? ' Причина: ' + reason : '');
          recordUploadLogResult(message);
          if (!isCurrentAuthSnapshotActive(authSnapshot) || currentDocsRow !== docsRowSnapshot) return;
          const resultCell = document.querySelector('.item-value[data-col-index="' + colIndex + '"]');
          if (resultCell) renderCellDisplay(resultCell, colIndex, currentDocsRow.serverRow[colIndex] ?? '');
          showToast(message, 'error');
        };

        const finishStillProcessing = () => {
          if (finished) return;
          finished = true;
          closeNetworkToast();
          form.remove();
          delete docsRowSnapshot.attachmentUploads[colIndex];
          const message = 'Файл «' + getUploadFileName() + '» ещё обрабатывается (' + latestConfirmedCopies + '/2).';
          recordUploadLogResult(message);
          if (!isCurrentAuthSnapshotActive(authSnapshot) || currentDocsRow !== docsRowSnapshot) return;
          const resultCell = document.querySelector('.item-value[data-col-index="' + colIndex + '"]');
          if (resultCell) renderCellDisplay(resultCell, colIndex, currentDocsRow.serverRow[colIndex] ?? '');
          showToast(message, 'warning');
        };

        const finishSuccess = response => {
          if (finished) return;
          finished = true;
          closeNetworkToast();
          form.remove();
          delete docsRowSnapshot.attachmentUploads[colIndex];
          const copies = response && response.yandexBackupOk === false ? 1 : 2;
          const message = 'Файл «' + getUploadFileName(response) + '»' +
            (copies === 2 ? ' успешно прикреплён. ' : ' прикреплён. ') +
            '(' + copies + '/2)';
          recordUploadLogResult(message);
          if (!isCurrentAuthSnapshotActive(authSnapshot) || currentDocsRow !== docsRowSnapshot) return;

          if (currentDocsRow.fileStates) {
            currentDocsRow.fileStates[colIndex] = (response && response.fileState) || { hasFile: true };
          }
          const resultCell = document.querySelector('.item-value[data-col-index="' + colIndex + '"]');
          if (resultCell) renderCellDisplay(resultCell, colIndex, currentDocsRow.serverRow[colIndex] ?? '');

          showToast(message, copies === 2 ? 'success' : 'warning');
        };

        const checkUploadStatus = () => {
          if (finished) return;
          google.script.run
            .withSuccessHandler(status => {
              statusFailureCount = 0;
              if (status && status.status === 'complete') {
                finishSuccess(status.result);
                return;
              }
              if (status && status.status === 'failed') {
                finishFailure({
                  message: status.message || 'Не удалось сохранить файл.',
                  attachmentCopies: status.copies
                });
                return;
              }
              if (status && status.status === 'pending') {
                latestConfirmedCopies = Math.max(latestConfirmedCopies, Number(status.copies) || 0);
                pendingCheckCount++;
                if (pendingCheckCount <= 30) {
                  setTimeout(checkUploadStatus, 2000);
                } else {
                  finishStillProcessing();
                }
                return;
              }

              if (status && status.status === 'missing') {
                // Сервер не получил предыдущий запрос. Повторяем передачу того же выбранного файла.
                if (uploadCallCount < 3) {
                  setTimeout(startUpload, 500);
                } else {
                  finishFailure({ message: 'Запрос не дошёл до сервера.', attachmentCopies: 0 });
                }
                return;
              }

              finishStillProcessing();
            })
            .withFailureHandler(error => {
              if (isTransportFailure(error) && statusFailureCount < 5) {
                statusFailureCount++;
                setTimeout(checkUploadStatus, 1200);
                return;
              }
              finishStillProcessing();
            })
            .getAttachmentUploadRequestStatus(
              uploadRequestId,
              authSnapshot.login,
              authSnapshot.password,
              authSnapshot.snils
            );
        };

        const startUpload = () => {
          if (finished) return;
          uploadCallCount++;
          google.script.run
            .withSuccessHandler(response => {
              if (response && response.pending) {
                setTimeout(checkUploadStatus, 900);
                return;
              }
              finishSuccess(response);
            })
            .withFailureHandler(error => {
              if (isTransportFailure(error)) {
                networkFailureCount++;
                if (networkFailureCount === 1) {
                  networkToast = showToast('Проверяю результат прикрепления файла…', 'loading', false);
                }
                // Даже после последней повторной отправки сначала проверяем,
                // не успел ли сервер сохранить файл без возврата ответа.
                setTimeout(checkUploadStatus, Math.min(1000 * networkFailureCount, 3000));
                return;
              }
              // Сервер мог сохранить одну или обе копии до возникновения ошибки.
              // Получаем подтверждённый счётчик из записи операции.
              setTimeout(checkUploadStatus, 0);
            })
            .uploadDocumentAttachment(form);
        };

        startUpload();
      }, { once: true });
      fileInput.click();
    };

    const fileState = currentDocsRow.fileStates && currentDocsRow.fileStates[colIndex];
    if (fileState && fileState.hasFile) {
      showAttachmentReplacementDialog(openFileSelector, () => recordUploadLogResult('Загрузка отменена пользователем.'));
    } else {
      openFileSelector();
    }
  }

  document.addEventListener('click', function(e) {
    const supportsHover = window.matchMedia && window.matchMedia('(hover: hover)').matches;
    if (!supportsHover) {
      const row = e.target.closest('.item');
      document.querySelectorAll('.item.is-actions-active').forEach(node => {
        if (node !== row) node.classList.remove('is-actions-active');
      });
      if (row && row.querySelector('.cell-title-help-actions, .cell-view-actions')) {
        row.classList.add('is-actions-active');
      }
    }

    // Переход к внешнему шаблону — тоже действие текущей авторизованной сессии.
    // Ссылка остаётся обычным target="_blank": запись в журнал не блокирует открытие вкладки.
    const templateLink = e.target.closest('.document-template-link');
    if (templateLink) {
      let authSnapshot = null;
      try {
        authSnapshot = getCurrentAuthCredentials();
      } catch (error) {
        // Не мешаем открыть публичный шаблон, даже если активная сессия уже недоступна.
      }
      const columnName = String(templateLink.dataset.documentColumn || '').trim();
      const linkLabel = String(templateLink.dataset.linkLabel || 'Открыть шаблон документа').trim();
      if (authSnapshot && authSnapshot.logSessionId && columnName) {
        logUserActionClient(
          `Нажал: ${linkLabel} — ${getLogFieldName(columnName)}`,
          authSnapshot.logSessionId
        );
      }
      return;
    }

    const fileOpenButton = e.target.closest('.file-open-btn');
    if (fileOpenButton) {
      e.preventDefault();
      openAttachmentFile(Number(fileOpenButton.dataset.colIndex));
      return;
    }
    const btn = e.target.closest('.cell-edit-btn, .cell-help-trigger');
    if (!btn) return;
    const colIndex = Number(btn.dataset.colIndex);
    const rule = getFieldEditRule(currentDocsRow.header[colIndex]);
    if (Number.isNaN(colIndex)) return;
    const mode = btn.dataset.mode || 'edit';
    if (mode === 'edit' || mode === 'attachment') {
      if (!isDocumentFieldEditable(rule)) {
        btn.disabled = true;
        btn.classList.add('non-editable');
        if (rule.editable === 'admin') {
          showToast('Срок административного доступа истёк. Войдите через администратора заново.', 'warning');
        }
        return;
      }
    }
    if (mode === 'attachment') {
      e.preventDefault();
      e.stopPropagation();
      btn.closest('.item-value')?.classList.remove('is-actions-active');
      handleAttachmentClick(colIndex);
      return;
    }
    const cell = btn.closest('.item-value');
    if (mode === 'help') {
      e.preventDefault();
      e.stopPropagation();
      openFieldHelpDialog(btn, rule);
      return;
    }
    if (mode === 'copy') {
      e.preventDefault();
      e.stopPropagation();
      copyDocumentCellValue(colIndex, btn);
      return;
    }
    if (mode === 'download') {
      e.preventDefault();
      e.stopPropagation();
      downloadAttachmentFile(colIndex, btn);
      return;
    }
    if (mode === 'edit') {
      const docsRowSnapshot = currentDocsRow;
      let editAuthSnapshot;
      try { editAuthSnapshot = getCurrentAuthCredentials(); }
      catch (error) { showToast(error.message, 'error'); return; }
      const columnName = docsRowSnapshot.header[colIndex];
      const editLogOperation = logUserActionClient(`Нажал: Редактировать — ${getLogFieldName(columnName)}`, editAuthSnapshot.logSessionId);
      cell._editLogOperation = editLogOperation;
      cell.classList.remove('is-actions-active');
      lockCellGeometryForEdit(cell);
      const serverValue = String(docsRowSnapshot.serverRow[colIndex] ?? '');
      // Продолжаем незавершённое редактирование, но не используем черновик
      // как значение карточки до входа в режим редактирования.
      const value = Object.hasOwn(docsRowSnapshot.draftValues, columnName)
        ? docsRowSnapshot.draftValues[columnName]
        : serverValue;
      cell.dataset.originalValue = serverValue;
      cell.innerHTML = `<div class="cell-edit-shell"><div class="cell-editor"><div class="cell-edit-inline"><input class="cell-value-input" data-col-index="${colIndex}" value="${escapeHtmlAttr(value)}" /></div></div>${renderCellEditActions(colIndex)}</div>`;
      const input = cell.querySelector('input');
      const valueBeforeEdit = input.value;
      let lastLoggedDraftValue = valueBeforeEdit;
      const suggestConfig = window.DBV6EditRules.getSuggestions(rule.ruleKey, rule);
      let suggestionOptions = [];
      let suggestionOptionsLoaded = false;
      let suggestionLoadError = false;
      let suggestionListRequested = false;
      let suggestionList = null;
      let activeSuggestionIndex = -1;
      const removeSuggestionList = () => {
        if (suggestionList) suggestionList.remove();
        suggestionList = null;
        input.classList.remove('has-suggest-open', 'has-suggest-open-up');
        if (activeCellSuggestionPopup && activeCellSuggestionPopup.input === input) {
          activeCellSuggestionPopup = null;
        }
        activeSuggestionIndex = -1;
      };
      const closeSuggestionList = () => {
        suggestionListRequested = false;
        removeSuggestionList();
      };
      const applySuggestion = value => {
        input.value = value;
        validate();
        closeSuggestionList();
        input.focus();
      };
      input._closeSuggestionList = closeSuggestionList;
      const renderSuggestionList = () => {
        const query = input.value.trim();
        if (!suggestConfig || !suggestionListRequested || !query) {
          removeSuggestionList();
          return;
        }
        const list = suggestionOptionsLoaded ? filterSuggestions(query, suggestionOptions) : [];
        const previousScrollTop = suggestionList ? suggestionList.scrollTop : 0;
        if (!suggestionList) {
          if (activeCellSuggestionPopup && activeCellSuggestionPopup.input !== input) {
            activeCellSuggestionPopup.input._closeSuggestionList?.();
          }
          suggestionList = document.createElement('div');
          suggestionList.className = 'cell-suggest-list';
          suggestionList.setAttribute('role', 'listbox');
          document.body.appendChild(suggestionList);
          input.classList.add('has-suggest-open');
          activeCellSuggestionPopup = { input, list: suggestionList };
        } else {
          suggestionList.replaceChildren();
        }
        activeSuggestionIndex = -1;
        if (!suggestionOptionsLoaded || suggestionLoadError) {
          const status = document.createElement('div');
          status.className = 'cell-suggest-status';
          status.setAttribute('role', 'status');
          status.textContent = suggestionLoadError ? 'Не удалось загрузить варианты. Повторно откройте редактирование поля.' : 'Загрузка списка…';
          suggestionList.appendChild(status);
        } else if (!list.length) {
          const status = document.createElement('div');
          status.className = 'cell-suggest-status';
          status.setAttribute('role', 'status');
          status.textContent = 'Совпадений нет';
          suggestionList.appendChild(status);
        } else {
          list.forEach((item, idx) => {
            const opt = document.createElement('div');
            opt.className = 'cell-suggest-item';
            opt.dataset.index = String(idx);
            opt.setAttribute('role', 'option');
            opt.setAttribute('aria-selected', 'false');
            opt.textContent = item;
            opt.addEventListener('pointerdown', event => {
              event.preventDefault();
              applySuggestion(item);
            });
            suggestionList.appendChild(opt);
          });
        }
        suggestionList.scrollTop = Math.min(previousScrollTop, Math.max(0, suggestionList.scrollHeight - suggestionList.clientHeight));
        positionCellSuggestionPopup(input, suggestionList);
      };
      if (rule.placeholder) input.placeholder = rule.placeholder;
      if (Number.isInteger(rule.maxLength)) input.maxLength = rule.maxLength;
      if (window.DBV6EditRules.isDateRule(rule.ruleKey)) input.placeholder = 'ДД.ММ.ГГГГ';
      if (window.DBV6EditRules.isDateRule(rule.ruleKey)) input.addEventListener('blur', function() {
        const formatted = formatDateInput(input.value, { finalizeYear: true });
        if (formatted !== input.value) input.value = formatted;
        validate();
      });
      input.focus();
      input.select();
      const validate = () => {
        const saveBtn = cell.querySelector('.cell-edit-btn[data-mode="save"]');
        if (!saveBtn) return;
        const trimmed = input.value.trim();
        const ok = isValidFieldValue(trimmed, rule);
        saveBtn.disabled = !ok;
        saveBtn.classList.toggle('save-ready', ok);
      };
      input.addEventListener('input', () => {
        const prepared = applyInputSpecial(input.value, rule);
        if (prepared !== input.value) input.value = prepared;
        suggestionListRequested = Boolean(suggestConfig && input.value.trim());
        validate();
        renderSuggestionList();
      });
      input.addEventListener('keydown', event => {
        const items = suggestionList ? [...suggestionList.querySelectorAll('.cell-suggest-item')] : [];
        const listIsOpen = Boolean(suggestionList && suggestionList.isConnected);
        if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && items.length) {
          event.preventDefault();
          activeSuggestionIndex = event.key === 'ArrowDown'
            ? Math.min(activeSuggestionIndex + 1, items.length - 1)
            : Math.max(activeSuggestionIndex - 1, 0);
          items.forEach((node, idx) => {
            const active = idx === activeSuggestionIndex;
            node.classList.toggle('active', active);
            node.setAttribute('aria-selected', active ? 'true' : 'false');
          });
          items[activeSuggestionIndex].scrollIntoView({ block: 'nearest' });
          return;
        }
        if (event.key === 'Escape') {
          if (listIsOpen || suggestionListRequested) {
            event.preventDefault();
            closeSuggestionList();
          }
          return;
        }
        if (event.key !== 'Enter') return;
        event.preventDefault();
        if (listIsOpen && items.length) {
          const selectedIndex = activeSuggestionIndex >= 0 ? activeSuggestionIndex : 0;
          applySuggestion(items[selectedIndex].textContent || '');
          return;
        }
        if (listIsOpen) closeSuggestionList();
        input.blur();
        setTimeout(() => {
          const saveBtn = cell.querySelector('.cell-edit-btn[data-mode="save"]');
          validate();
          if (!saveBtn || saveBtn.disabled) return;
          saveBtn.click();
        }, 0);
      });
      const saveLocalDraftAfterEdit = () => {
        if (input.value !== lastLoggedDraftValue) {
          lastLoggedDraftValue = input.value;
          setDocumentDraftValue(colIndex, input.value, docsRowSnapshot);
          writeCurrentDocumentDraft(docsRowSnapshot);
          logLocalDataClient(`Локально сохранено: ${getLogFieldName(columnName)} → ${input.value}`, editAuthSnapshot.logSessionId, editLogOperation);
        }
      };
      input._saveLocalDraftAfterEdit = saveLocalDraftAfterEdit;
      input.addEventListener('blur', () => {
        saveLocalDraftAfterEdit();
        closeSuggestionList();
      });
      validate();
      if (suggestConfig) {
        loadFieldSuggestionsOnce(docsRowSnapshot.header[colIndex], editAuthSnapshot)
          .then(options => {
            if (!isCurrentAuthSnapshotActive(editAuthSnapshot) || currentDocsRow !== docsRowSnapshot || !input.isConnected) return;
            suggestionOptions = options;
            suggestionOptionsLoaded = true;
            renderSuggestionList();
          })
          .catch(() => {
            if (!isCurrentAuthSnapshotActive(editAuthSnapshot) || currentDocsRow !== docsRowSnapshot || !input.isConnected) return;
            suggestionOptionsLoaded = true;
            suggestionLoadError = true;
            renderSuggestionList();
          });
      }
      return;
    }
    if (mode === 'cancel') {
      const editLogOperation = cell._editLogOperation;
      const editInput = cell.querySelector('input');
      editInput?._saveLocalDraftAfterEdit?.();
      logUserResultClient('Редактирование отменено', LOG_SESSION_ID, editLogOperation);
      delete cell._editLogOperation;
      const draftValue = editInput?.value ?? cell.dataset.originalValue ?? '';
      editInput?._closeSuggestionList?.();
      delete cell.dataset.originalValue;
      setDocumentDraftValue(colIndex, draftValue, currentDocsRow);
      // После выхода из редактирования снова показываем значение из таблицы.
      unlockCellGeometryAfterEdit(cell);
      renderCellDisplay(cell, colIndex, currentDocsRow.serverRow[colIndex] ?? '');
      return;
    }
    const editLogOperation = cell._editLogOperation;
    const input = cell.querySelector('input');
    const saveValue = (input?.value || '').trim();
    let authSnapshot;
    try { authSnapshot = getCurrentAuthCredentials(); }
    catch (error) {
      logUserResultClient('Не удалось сохранить изменения: ' + String(error.message || error), LOG_SESSION_ID, editLogOperation);
      showToast(error.message, 'error');
      return;
    }
    const docsRowSnapshot = currentDocsRow;
    const oldValue = String(currentDocsRow.serverRow[colIndex] ?? '').trim();
    const identityChanged = Boolean(rule.isIdentityField && saveValue !== oldValue);
    if (!isValidFieldValue(saveValue, rule)) return;
    if (identityChanged && !confirm('Вы изменяете данные, используемые для идентификации пользователя.\n\nПосле успешного сохранения следующие запросы будут использовать новое значение.\n\nПродолжить?')) return;
    btn.disabled = true;
    const cancelBtn = cell.querySelector('.cell-edit-btn[data-mode="cancel"]');
    if (cancelBtn) cancelBtn.disabled = true;
    btn.classList.add('is-saving');
    btn.setAttribute('aria-label', 'Сохранение');
    google.script.run
      .withSuccessHandler(response => {
        logUserResultClient(`Сохранено на сервере: ${getLogFieldName(docsRowSnapshot.header[colIndex])} → ${saveValue}`, authSnapshot.logSessionId, editLogOperation);
        if (!isCurrentAuthSnapshotActive(authSnapshot) || currentDocsRow !== docsRowSnapshot) return;
        currentDocsRow.serverRow[colIndex] = saveValue;
        delete cell.dataset.originalValue;
        removeDocumentDraftValue(colIndex);
        unlockCellGeometryAfterEdit(cell);
        renderCellDisplay(cell, colIndex, saveValue);
        if (identityChanged || (response && response.identityChanged)) {
          const previousDraftKey = currentDocsRow.draftKey;
          updateCurrentIdentityAfterSave(currentDocsRow.header[colIndex], saveValue, response);
          moveCurrentDocumentDraftToCurrentIdentity(previousDraftKey);
        }
        delete cell._editLogOperation;
        showToast('Сохранено');
      })
      .withFailureHandler(error => {
        const message = error && error.message ? error.message : 'Не удалось сохранить изменения.';
        logUserResultClient(`Ошибка сохранения: ${getLogFieldName(docsRowSnapshot.header[colIndex])}: ${message}`, authSnapshot.logSessionId, editLogOperation);
        if (!isCurrentAuthSnapshotActive(authSnapshot) || currentDocsRow !== docsRowSnapshot) return;
        btn.disabled = false;
        const cancelBtn = cell.querySelector('.cell-edit-btn[data-mode="cancel"]');
        if (cancelBtn) cancelBtn.disabled = false;
        btn.classList.remove('is-saving');
        btn.setAttribute('aria-label', 'Сохранить');
        showToast(`Ошибка: ${message}`, 'error');
      })
      .updateResultCell(authSnapshot.login, authSnapshot.password, authSnapshot.snils, currentDocsRow.header[colIndex], saveValue, authSnapshot.adminAccessToken);
  });

  document.addEventListener('pointerdown', function(event) {
    if (!activeCellSuggestionPopup) return;
    const { input, list } = activeCellSuggestionPopup;
    if (input.contains(event.target) || list.contains(event.target)) return;
    input._closeSuggestionList?.();
  });


  function escapeHtmlAttr(s) {
    return escapeHtml(s).replace(/`/g, '&#096;');
  }

  function escapeHtml(s) {
    if (s === undefined || s === null) return '';
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  dom.login.addEventListener('focus', function() {
    renderDocumentAthleteSuggestions();
  });

  dom.login.addEventListener('input', function() {
    selectedAthleteAdminFio = '';
    dom.error.textContent = '';
    renderDocumentAthleteSuggestions();
  });

  dom.login.addEventListener('blur', function() {
    setTimeout(hideDocumentAthleteSuggestions, UI_TIMINGS.suggestionBlurDelayMs);
  });

  dom.login.addEventListener('keydown', function(e) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (dom.loginSuggestions.hidden) renderDocumentAthleteSuggestions();
      if (!athleteSuggestionRecords.length) return;
      e.preventDefault();
      const nextIndex = e.key === 'ArrowDown'
        ? athleteSuggestionActiveIndex + 1
        : (athleteSuggestionActiveIndex < 0 ? athleteSuggestionRecords.length - 1 : athleteSuggestionActiveIndex - 1);
      setActiveAthleteSuggestion(nextIndex);
      return;
    }
    if (e.key === 'Escape') {
      hideDocumentAthleteSuggestions();
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (!dom.loginSuggestions.hidden && athleteSuggestionActiveIndex >= 0) {
        selectDocumentAthlete(athleteSuggestionActiveIndex);
      } else {
        hideDocumentAthleteSuggestions();
        dom.password.focus();
      }
    }
  });

  dom.loginSuggestions.addEventListener('pointerdown', function(e) {
    const option = e.target.closest('[data-athlete-index]');
    if (!option) return;
    e.preventDefault();
    selectDocumentAthlete(Number(option.dataset.athleteIndex));
  });

  dom.password.addEventListener('keydown', function(e) {
    if (!/^\d$/.test(e.key) && e.key !== 'Backspace' && e.key !== 'Delete') return;

    const input = e.target;
    const start = input.selectionStart || 0;
    const end = input.selectionEnd || start;
    let value = normalizeMaskedDateValue(input.value);

    if (/^\d$/.test(e.key)) {
      const position = getMaskedDateDigitIndex(start);
      if (position < 0) return;
      e.preventDefault();
      const chars = getMaskedDateChars(value || e.key);
      DATE_MASK_DIGIT_POSITIONS.forEach(pos => {
        if (!/\d/.test(chars[pos])) chars[pos] = ' ';
      });
      if (end > start) {
        DATE_MASK_DIGIT_POSITIONS.forEach(pos => {
          if (pos >= start && pos < end) chars[pos] = ' ';
        });
      }
      chars[position] = e.key;
      if (position >= 3) chars[2] = '.';
      if (position >= 6) chars[5] = '.';
      input.value = normalizeMaskedDateValue(chars.join(''));
      selectedAthleteAdminFio = '';
      setMaskedDateSelection(input, getNextMaskedDateCursorPosition(position));
      return;
    }

    const position = e.key === 'Backspace'
      ? getMaskedDateDigitIndex(start, { backward: start === end })
      : getMaskedDateDigitIndex(start);
    if (position < 0 && start === end) return;
    e.preventDefault();
    const chars = getMaskedDateChars(value);
    if (end > start) {
      DATE_MASK_DIGIT_POSITIONS.forEach(pos => {
        if (pos >= start && pos < end) chars[pos] = ' ';
      });
    } else {
      chars[position] = ' ';
    }
    input.value = normalizeMaskedDateValue(chars.join(''));
    setMaskedDateSelection(input, end > start ? start : (e.key === 'Backspace' ? position : start));
    selectedAthleteAdminFio = '';
  });

  dom.password.addEventListener('input', function(e) {
    selectedAthleteAdminFio = '';
    const normalized = normalizeMaskedDateValue(e.target.value);
    if (normalized !== e.target.value) e.target.value = normalized;
  });


  dom.password.addEventListener('blur', function(e) {
    const serverDate = toServerDate(e.target.value);
    e.target.value = serverDate || normalizeMaskedDateValue(e.target.value);
  });

  dom.password.addEventListener('keydown', function(e) {
    if (e.key === 'Enter') {
      e.preventDefault();
      loginDocs();
    }
  });

  dom.snils.addEventListener('input', function(e) {
    const formatted = formatSnilsInput(e.target.value);
    if (formatted !== e.target.value) e.target.value = formatted;
  });

  dom.snils.addEventListener('keydown', function(e) {
    if (e.key === 'Enter') {
      e.preventDefault();
      loginDocs();
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    if (localStorage.getItem(AUTH_STORAGE_KEYS.isLoggedIn) !== '1') return;
    const now = Date.now();
    const lastSyncAt = Number(localStorage.getItem(LAST_SILENT_SYNC_KEY) || 0);
    if (now - lastSyncAt < SILENT_SYNC_INTERVAL_MS) return;
    localStorage.setItem(LAST_SILENT_SYNC_KEY, String(now));
    loadDataSilently();
  });

  /*************************************************
   * ПОСЕЩАЕМОСТЬ: РЕДАКТИРУЕМАЯ ТАБЛИЦА И ПОДБОР ФИО
   *************************************************/
  const tbody = document.querySelector('#fioTable tbody');
  const trainingList = document.getElementById('trainingList');
  const trainingSyncButton = document.getElementById('trainingSyncButton');
  const trainingVisibleCountInput = document.getElementById('trainingVisibleCountInput');
  const trainingVisibleCountWrap = document.getElementById('trainingVisibleCountWrap');
  const trainingListView = document.getElementById('trainingListView');
  const trainingTableView = document.getElementById('trainingTableView');
  const trainingViewListBtn = document.getElementById('trainingViewListBtn');
  const trainingViewTableBtn = document.getElementById('trainingViewTableBtn');
  const trainingSortButtons = [...document.querySelectorAll('.training-sort')];
  const trainingFilterMenu = document.getElementById('trainingFilterMenu');
  let debounceTimer = null;
  const attendanceState = {
    nextId: 1,
    rows: new Map()
  };
  let matchInFlight = false;
  let latestMatchPromise = Promise.resolve();
  let attendanceNoticeTimer = null;

  function normalizeAttendanceInput(value) {
    return String(value || '')
      .replace(/ /g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function ensureAttendanceState(rowId) {
    if (!attendanceState.rows.has(rowId)) {
      attendanceState.rows.set(rowId, {
        lastMatchedInput: '',
        selectedFio: '',
        selectionMode: 'auto',
        options: []
      });
    }
    return attendanceState.rows.get(rowId);
  }

  function getRowId(row) {
    if (!row.dataset.rowId) {
      row.dataset.rowId = String(attendanceState.nextId++);
    }
    return row.dataset.rowId;
  }

  function createRow(left = '') {
    const tr = document.createElement('tr');
    tr.innerHTML = `<td class="input" contenteditable="true">${left}</td><td class="result"></td>`;
    const rowId = getRowId(tr);
    ensureAttendanceState(rowId);
    return tr;
  }

  const ATTENDANCE_DRAFT_LOG_DEBOUNCE_MS = 900;
  let attendanceDraftLogOperation = null;
  let attendanceDraftLogTimer = null;
  let attendanceDraftLogPendingText = '';

  function getAttendanceDraftLogText() {
    return [...tbody.rows]
      .map(row => normalizeAttendanceInput(row.cells[0].innerText))
      .filter(Boolean)
      .join(', ');
  }

  function flushAttendanceDraftJournalUpdate() {
    if (attendanceDraftLogTimer !== null) {
      clearTimeout(attendanceDraftLogTimer);
      attendanceDraftLogTimer = null;
    }
    if (!attendanceDraftLogOperation) return;
    updateLogOperationClient(attendanceDraftLogOperation, {
      localData: attendanceDraftLogPendingText,
      result: 'Черновик сохранён на устройстве'
    });
  }

  function saveAttendanceDraft() {
    const rows = [...tbody.rows].map(row => normalizeAttendanceInput(row.cells[0].innerText));
    localStorage.setItem(ATTENDANCE_ROWS_STORAGE_KEY, JSON.stringify(rows));

    attendanceDraftLogPendingText = rows.filter(Boolean).join(', ');
    if (!attendanceDraftLogOperation) {
      attendanceDraftLogOperation = logUserActionClient('Изменил черновик посещаемости', LOG_SESSION_ID);
    }
    if (attendanceDraftLogTimer !== null) clearTimeout(attendanceDraftLogTimer);
    attendanceDraftLogTimer = setTimeout(
      flushAttendanceDraftJournalUpdate,
      ATTENDANCE_DRAFT_LOG_DEBOUNCE_MS
    );
  }

  function restoreAttendanceDraft() {
    const deleteAfterAt = Number(localStorage.getItem(ATTENDANCE_DRAFT_DELETE_AFTER_KEY) || 0);
    if (deleteAfterAt && Date.now() >= deleteAfterAt) {
      localStorage.removeItem(ATTENDANCE_ROWS_STORAGE_KEY);
      localStorage.removeItem(ATTENDANCE_DRAFT_DELETE_AFTER_KEY);
      return false;
    }

    let rows = [];
    try {
      rows = JSON.parse(localStorage.getItem(ATTENDANCE_ROWS_STORAGE_KEY) || '[]');
    } catch (_) {
      rows = [];
    }
    if (!Array.isArray(rows) || !rows.length) return false;
    tbody.innerHTML = '';
    rows
      .map(value => normalizeAttendanceInput(value))
      .forEach(value => tbody.appendChild(createRow(value)));
    return true;
  }

  function hydrateExistingRows() {
    if (restoreAttendanceDraft()) {
      const lastRestored = tbody.lastElementChild;
      if (lastRestored && lastRestored.cells[0].innerText.trim()) {
        tbody.appendChild(createRow());
      }
      scheduleMatch();
      return;
    }
    const rows = [...tbody.rows];
    rows.forEach(row => {
      const rowId = getRowId(row);
      ensureAttendanceState(rowId);
    });

    if (!rows.length) {
      tbody.appendChild(createRow());
      return;
    }

    const last = rows[rows.length - 1];
    if (last && last.cells[0].innerText.trim()) {
      tbody.appendChild(createRow());
    }
  }

  function removeRowAndState(row) {
    const rowId = row.dataset.rowId;
    row.remove();
    if (rowId) attendanceState.rows.delete(rowId);
  }

  function caretPos(el) {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0) return 0;

    const range = selection.getRangeAt(0).cloneRange();
    range.selectNodeContents(el);
    range.setEnd(selection.focusNode, selection.focusOffset);
    return range.toString().length;
  }

  function setCaret(el, pos) {
    const r = document.createRange();
    const s = window.getSelection();
    r.selectNodeContents(el);
    r.collapse(true);

    const textNode = el.firstChild;
    const maxPos = (textNode ? textNode.textContent : el.textContent || '').length;
    const safePos = Math.min(Math.max(pos, 0), maxPos);

    r.setStart(textNode || el, safePos);
    s.removeAllRanges();
    s.addRange(r);
    el.focus();
  }

  function extractLinesFromCell(cell) {
    const html = cell.innerHTML
      .replace(/<div>/gi, '\n')
      .replace(/<\/div>/gi, '')
      .replace(/<br\s*\/?>/gi, '\n');

    return html
      .split(/\n+/)
      .map(s => s.replace(/&nbsp;/g, ' ').trim())
      .filter(Boolean);
  }

  tbody.addEventListener('keydown', e => {
    if (!e.target.classList.contains('input')) return;

    const cell = e.target;
    const row = cell.parentElement;
    const pos = caretPos(cell);
    const text = cell.innerText;

    if (e.key === 'Enter') {
      e.preventDefault();
      cell.innerText = text.slice(0, pos);
      const r = createRow(text.slice(pos));
      row.after(r);
      setCaret(r.cells[0], 0);
      saveAttendanceDraft();
      scheduleMatch();
    }

    if (e.key === 'Backspace' && pos === 0) {
      const prev = row.previousElementSibling;
      if (!prev) return;
      e.preventDefault();
      const p = prev.cells[0];
      const len = p.innerText.length;
      p.innerText += text;
      removeRowAndState(row);
      setCaret(p, len);
      saveAttendanceDraft();
      scheduleMatch();
    }

    if (e.key === 'Delete' && pos === text.length) {
      const next = row.nextElementSibling;
      if (!next) return;
      e.preventDefault();
      const n = next.cells[0];
      const len = text.length;
      cell.innerText += n.innerText;
      removeRowAndState(next);
      setCaret(cell, len);
      saveAttendanceDraft();
      scheduleMatch();
    }

    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const targetRow = e.key === 'ArrowUp' ? row.previousElementSibling : row.nextElementSibling;
      if (!targetRow) return;
      const targetCell = targetRow.cells[0];
      const targetPos = Math.min(pos, targetCell.innerText.length);
      setCaret(targetCell, targetPos);
    }
  });

  tbody.addEventListener('input', e => {
    if (!e.target.classList.contains('input')) return;

    const cell = e.target;
    const row = cell.parentElement;
    const lines = extractLinesFromCell(cell);

    if (lines.length <= 1) {
      const last = tbody.lastElementChild;
      if (last && last.cells[0].innerText.trim()) tbody.appendChild(createRow());
      saveAttendanceDraft();
      scheduleMatch();
      return;
    }

    cell.innerText = lines[0];
    let currentRow = row;
    for (let i = 1; i < lines.length; i++) {
      const r = createRow(lines[i]);
      currentRow.after(r);
      currentRow = r;
    }

    setCaret(currentRow.cells[0], currentRow.cells[0].innerText.length);
    saveAttendanceDraft();
    scheduleMatch();
  });

  tbody.addEventListener('paste', e => {
    if (!e.target.classList.contains('input')) return;
    e.preventDefault();

    const lines = e.clipboardData.getData('text').split(/\r?\n/).filter(Boolean);
    let row = e.target.parentElement;

    lines.forEach((line, i) => {
      if (i === 0) {
        e.target.innerText = line;
      } else {
        const r = createRow(line);
        row.after(r);
        row = r;
      }
    });

    saveAttendanceDraft();
    scheduleMatch();
  });


  function getAttendanceSelectedValues() {
    return [...tbody.rows]
      .map(row => {
        const rowState = ensureAttendanceState(getRowId(row));
        return rowState.selectedFio && rowState.options.includes(rowState.selectedFio)
          ? rowState.selectedFio
          : '';
      })
      .filter(Boolean);
  }

  async function pasteAttendanceToLastCell() {
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) return;

      let targetRow = tbody.lastElementChild;
      if (!targetRow || targetRow.cells[0].innerText.trim()) {
        targetRow = createRow();
        tbody.appendChild(targetRow);
      }

      const lines = text.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
      if (!lines.length) return;

      targetRow.cells[0].innerText = lines[0];
      let row = targetRow;
      for (let i = 1; i < lines.length; i++) {
        const r = createRow(lines[i]);
        row.after(r);
        row = r;
      }

      saveAttendanceDraft();
      scheduleMatch();
    } catch (_) {
      showAttendanceNotice('Не удалось вставить из буфера');
    }
  }

  function clearAttendanceTable() {
    attendanceState.rows.clear();
    attendanceState.nextId = 1;
    tbody.innerHTML = '';
    tbody.appendChild(createRow());
    saveAttendanceDraft();
    localStorage.removeItem(ATTENDANCE_DRAFT_DELETE_AFTER_KEY);
    showAttendanceNotice('Таблица очищена');
  }

  async function copyAttendanceFullFio() {
    const values = getAttendanceSelectedValues();
    if (!values.length) {
      showAttendanceNotice('Нет выбранных ФИО для копирования');
      return;
    }

    try {
      await navigator.clipboard.writeText(values.join('\n'));
      showAttendanceNotice('Полные ФИО скопированы');
    } catch (_) {
      showAttendanceNotice('Не удалось скопировать в буфер');
    }
  }

  function scheduleMatch() {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      latestMatchPromise = runMatch();
    }, UI_TIMINGS.nameMatchDebounceMs);
  }


  function showAttendanceNotice(message) {
    let notice = document.getElementById('attendanceNotice');
    if (!notice) {
      notice = document.createElement('div');
      notice.id = 'attendanceNotice';
      notice.className = 'attendance-notice';
      document.body.appendChild(notice);
    }

    notice.textContent = message;
    notice.classList.add('show');

    if (attendanceNoticeTimer) clearTimeout(attendanceNoticeTimer);
    attendanceNoticeTimer = setTimeout(() => {
      notice.classList.remove('show');
    }, UI_TIMINGS.attendanceNoticeMs);
  }

  const trainingState = {
    items: [],
    isLoaded: false,
    requestId: 0,
    syncState: 'loading',
    syncStateTimer: null,
    view: 'list',
    sortKey: '',
    sortDir: 0,
    opened: new Set(),
    filters: { timestamp: null, date: null, coach: null, place: null },
    activeFilterKey: '',
    visibleCount: CLIENT_CONFIG.ui.initialTrainingVisibleCount,
    filterDrafts: {}
  };
  let collectActiveFilterDraft = null;


  function renderTrainingActionButton() {
    const isTableView = trainingState.view === 'table';
    const state = isTableView ? 'table' : trainingState.syncState;

    trainingSyncButton.classList.toggle('is-loading', state === 'loading');
    trainingSyncButton.classList.toggle('is-success', state === 'success');
    trainingSyncButton.classList.toggle('is-idle', state === 'idle');
    trainingSyncButton.classList.toggle('is-table', state === 'table');
    trainingSyncButton.disabled = !isTableView && state === 'loading';

    if (isTableView) {
      trainingSyncButton.setAttribute('aria-label', 'Открыть таблицу тренировок');
      trainingSyncButton.title = 'Открыть таблицу';
      return;
    }

    if (state === 'loading') {
      trainingSyncButton.setAttribute('aria-label', 'Загружается список тренировок');
      trainingSyncButton.title = 'Загружается список тренировок';
      return;
    }

    if (state === 'success') {
      trainingSyncButton.setAttribute('aria-label', 'Список тренировок загружен');
      trainingSyncButton.title = 'Список тренировок загружен';
      return;
    }

    trainingSyncButton.setAttribute('aria-label', 'Синхронизировать список тренировок');
    trainingSyncButton.title = 'Синхронизировать';
  }

  function setTrainingSyncState(state) {
    if (trainingState.syncStateTimer) {
      clearTimeout(trainingState.syncStateTimer);
      trainingState.syncStateTimer = null;
    }

    trainingState.syncState = state;
    renderTrainingActionButton();

    if (state === 'success') {
      trainingState.syncStateTimer = setTimeout(() => setTrainingSyncState('idle'), UI_TIMINGS.trainingSyncSuccessMs);
    }
  }

  function saveTrainingHistoryCache(items) {
    try {
      localStorage.setItem(TRAINING_HISTORY_STORAGE_KEY, JSON.stringify(items || []));
    } catch (_) {}
  }

  function restoreTrainingHistoryCache() {
    let items = [];
    try {
      items = JSON.parse(localStorage.getItem(TRAINING_HISTORY_STORAGE_KEY) || '[]');
    } catch (_) {
      items = [];
    }

    if (!Array.isArray(items) || !items.length) return false;
    trainingState.items = items;
    trainingState.isLoaded = true;
    renderTrainingHistory(trainingState.items);
    return true;
  }

  function getTrainingItemKey(item) {
    return [item.timestamp || '', item.date || '', item.coach || '', item.place || '', item.fio || ''].join('|');
  }

  function getDistinctFilterValues(key) {
    if (isDateFilterKey(key)) {
      const set = new Set();
      trainingState.items.forEach(item => {
        const value = String(item[key] || '—').trim() || '—';
        set.add(value);
      });
      return [...set].sort((a, b) => a.localeCompare(b, 'ru'));
    }

    const counts = new Map();
    trainingState.items.forEach(item => {
      const values = getItemValuesForFilter(item, key);
      values.forEach(value => {
        counts.set(value, (counts.get(value) || 0) + 1);
      });
    });

    return [...counts.entries()]
      .sort((a, b) => {
        if (b[1] !== a[1]) return b[1] - a[1];
        return a[0].localeCompare(b[0], 'ru');
      })
      .map(([value]) => value);
  }

  function splitCoachValues(raw) {
    const value = String(raw || '').trim();
    if (!value) return ['—'];
    const parts = value.split(',').map(x => x.trim()).filter(Boolean);
    return parts.length ? parts : ['—'];
  }

  function getItemValuesForFilter(item, key) {
    if (key === 'coach') return splitCoachValues(item.coach);
    const value = String(item[key] || '—').trim() || '—';
    return [value];
  }

  function closeTrainingFilterMenu() {
    trainingState.activeFilterKey = '';
    collectActiveFilterDraft = null;
    trainingFilterMenu.classList.remove('show');
  }

  function isDateFilterKey(key) {
    return key === 'timestamp' || key === 'date';
  }

  function hasActiveFilter(key) {
    const filter = trainingState.filters[key];
    if (Array.isArray(filter)) return filter.length > 0;
    if (filter && typeof filter === 'object') {
      const hasRange = filter.start !== null || filter.end !== null;
      const hasValues = Array.isArray(filter.values);
      return hasRange || hasValues;
    }
    return false;
  }

  function getDistinctYearsForKey(key) {
    const years = new Set();
    trainingState.items.forEach(item => {
      const ts = parseRuDateTime(item[key]);
      if (ts === null) return;
      years.add(new Date(ts).getFullYear());
    });
    return [...years].sort((a, b) => a - b);
  }

  function getDateBoundsForKey(key) {
    let min = null;
    let max = null;
    trainingState.items.forEach(item => {
      const ts = parseRuDateTime(item[key]);
      if (ts === null) return;
      if (min === null || ts < min) min = ts;
      if (max === null || ts > max) max = ts;
    });
    return { min, max };
  }

  function formatDateInputFromTs(ts) {
    if (ts === null) return '';
    const d = new Date(ts);
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const yyyy = String(d.getFullYear());
    return `${dd}.${mm}.${yyyy}`;
  }

  function parseDateFilterInput(value, isEnd) {
    const parsed = parseDateString(value);
    if (!parsed) return null;
    return buildDateTimestamp(parsed.year, parsed.month, parsed.day, isEnd);
  }

  function wireMaskedDateInput(inputEl) {
    inputEl.addEventListener('input', e => {
      const prevLen = e.target.value.length;
      const prevPos = e.target.selectionStart || 0;
      const digitsBefore = e.target.value.slice(0, prevPos).replace(/\D/g, '').length;
      const formatted = formatDateInput(e.target.value);
      e.target.value = formatted;

      let nextPos = formatted.length;
      let seenDigits = 0;
      for (let i = 0; i < formatted.length; i++) {
        if (/\d/.test(formatted[i])) seenDigits++;
        if (seenDigits >= digitsBefore) {
          nextPos = i + 1;
          break;
        }
      }

      if (formatted.length > prevLen && (formatted.length === 3 || formatted.length === 6)) {
        nextPos = formatted.length;
      }

      e.target.setSelectionRange(nextPos, nextPos);
    });
  }

  function buildDateTimestamp(year, month, day, isEnd) {
    if (!year) return null;
    const y = Number(year);
    const m = month ? Number(month) : (isEnd ? 12 : 1);
    const maxDay = new Date(y, m, 0).getDate();
    const d = day ? Number(day) : (isEnd ? maxDay : 1);
    const hh = isEnd ? 23 : 0;
    const mi = isEnd ? 59 : 0;
    const ss = isEnd ? 59 : 0;
    return new Date(y, m - 1, d, hh, mi, ss).getTime();
  }

  function setFilterMenuPosition(buttonEl) {
    const rect = buttonEl.getBoundingClientRect();
    const pageRect = document.querySelector('.page')?.getBoundingClientRect();

    trainingFilterMenu.classList.add('show');
    const menuRect = trainingFilterMenu.getBoundingClientRect();

    const minLeft = pageRect ? Math.max(8, pageRect.left + 4) : 8;
    const maxRight = pageRect ? pageRect.right - 4 : (document.documentElement.clientWidth - 8);
    const maxLeft = Math.max(minLeft, maxRight - menuRect.width);
    const preferredLeft = rect.left - 12;

    const minTop = 8;
    const maxBottom = pageRect ? Math.min(pageRect.bottom - 4, window.innerHeight - 8) : (window.innerHeight - 8);
    const openDownTop = rect.bottom + 4;
    const openUpTop = rect.top - menuRect.height - 4;
    let finalTop = openDownTop;
    if (openDownTop + menuRect.height > maxBottom && openUpTop >= minTop) {
      finalTop = openUpTop;
    }
    finalTop = Math.min(Math.max(finalTop, minTop), Math.max(minTop, maxBottom - menuRect.height));

    trainingFilterMenu.style.top = `${finalTop}px`;
    trainingFilterMenu.style.left = `${Math.min(Math.max(preferredLeft, minLeft), maxLeft)}px`;
  }

  function openTrainingFilterMenu(key, buttonEl) {
    const draft = trainingState.filterDrafts[key] || null;
    const allValues = getDistinctFilterValues(key);
    const baseFilter = draft ? draft.filter : trainingState.filters[key];
    const selected = Array.isArray(baseFilter)
      ? new Set(baseFilter)
      : (baseFilter && typeof baseFilter === 'object' && Array.isArray(baseFilter.values) && !isDateFilterKey(key)
        ? new Set(baseFilter.values)
        : new Set(allValues));

    trainingState.activeFilterKey = key;

    let localSortDir = typeof draft?.sortDir === 'number'
      ? draft.sortDir
      : (trainingState.sortKey === key ? trainingState.sortDir : 0);
    const sortAscActive = localSortDir === 1;
    const sortDescActive = localSortDir === -1;

    function saveDraft(filterValue) {
      const filterCopy = Array.isArray(filterValue)
        ? [...filterValue]
        : (filterValue && typeof filterValue === 'object'
          ? { ...filterValue, values: Array.isArray(filterValue.values) ? [...filterValue.values] : filterValue.values }
          : filterValue);
      trainingState.filterDrafts[key] = {
        filter: filterCopy,
        sortDir: localSortDir
      };
    }

    function toggleLocalSort(nextDir) {
      localSortDir = localSortDir === nextDir ? 0 : nextDir;
    }

    if (isDateFilterKey(key)) {
      const dateBounds = getDateBoundsForKey(key);
      const dateFilter = baseFilter && typeof baseFilter === 'object'
        ? baseFilter
        : { start: null, end: null, values: null };

      const selected = Array.isArray(dateFilter.values)
        ? new Set(dateFilter.values)
        : new Set(allValues);

      const defaultStartTs = dateBounds.min;
      const defaultEndTs = dateBounds.max;
      const startInputValue = formatDateInputFromTs(dateFilter.start !== null ? dateFilter.start : defaultStartTs);
      const endInputValue = formatDateInputFromTs(dateFilter.end !== null ? dateFilter.end : defaultEndTs);

      trainingFilterMenu.innerHTML = `
        <div class="training-filter-actions" style="margin-bottom:0.35rem;">
          <button type="button" data-action="sort-asc" class="${sortAscActive ? 'active' : ''}">А > Я</button>
          <button type="button" data-action="sort-desc" class="${sortDescActive ? 'active' : ''}">Я < А</button>
        </div>
        <div style="font-size:0.85rem;margin-bottom:0.25rem;">Дата начала</div>
        <input id="startDateInput" class="training-filter-search" type="text" inputmode="numeric" maxlength="10" placeholder="ДД.ММ.ГГГГ" value="${escapeHtml(startInputValue)}" />
        <div style="font-size:0.85rem;margin:0.35rem 0 0.25rem;">Дата конца</div>
        <input id="endDateInput" class="training-filter-search" type="text" inputmode="numeric" maxlength="10" placeholder="ДД.ММ.ГГГГ" value="${escapeHtml(endInputValue)}" />
        <div class="training-filter-actions" style="margin-top:0.35rem;">
          <button type="button" data-action="all">Все даты</button>
          <button type="button" data-action="reset">Сбросить</button>
        </div>
        <input class="training-filter-search" id="dateSearchInput" type="text" placeholder="Поиск дат..." />
        <div class="training-filter-options" id="dateOptions"></div>
        <div class="training-filter-actions" style="margin-top:0.35rem;">
          <button type="button" data-action="apply">Применить</button>
        </div>
      `;

      const startDateInput = trainingFilterMenu.querySelector('#startDateInput');
      const endDateInput = trainingFilterMenu.querySelector('#endDateInput');
      const dateSearchInput = trainingFilterMenu.querySelector('#dateSearchInput');
      const dateOptions = trainingFilterMenu.querySelector('#dateOptions');

      wireMaskedDateInput(startDateInput);
      wireMaskedDateInput(endDateInput);

      function getRangeFilteredValues() {
        const startTs = parseDateFilterInput(startDateInput.value, false);
        const endTs = parseDateFilterInput(endDateInput.value, true);
        const effectiveStart = startTs !== null ? startTs : defaultStartTs;
        const effectiveEnd = endTs !== null ? endTs : defaultEndTs;

        return allValues.filter(value => {
          const ts = parseRuDateTime(value);
          if (ts === null) return false;
          if (effectiveStart !== null && ts < effectiveStart) return false;
          if (effectiveEnd !== null && ts > effectiveEnd) return false;
          return true;
        });
      }

      function normalizeSelectedByRange() {
        const available = new Set(getRangeFilteredValues());
        [...selected].forEach(v => {
          if (!available.has(v)) selected.delete(v);
        });
      }

      function drawDateOptions(filterText = '') {
        const q = filterText.trim().toLowerCase();
        const rangeValues = getRangeFilteredValues();
        normalizeSelectedByRange();
        dateOptions.innerHTML = '';
        rangeValues
          .filter(v => !q || v.toLowerCase().includes(q))
          .forEach(v => {
            const id = `opt_${key}_${Math.random().toString(36).slice(2)}`;
            const label = document.createElement('label');
            label.className = 'training-filter-option';
            label.htmlFor = id;
            label.innerHTML = `<input id="${id}" type="checkbox" ${selected.has(v) ? 'checked' : ''}> ${escapeHtml(v)}`;
            const cb = label.querySelector('input');
            cb.addEventListener('change', () => {
              if (cb.checked) selected.add(v);
              else selected.delete(v);
              saveDraft({
                start: parseDateFilterInput(startDateInput.value, false),
                end: parseDateFilterInput(endDateInput.value, true),
                values: [...selected]
              });
            });
            dateOptions.appendChild(label);
          });
      }

      drawDateOptions();
      dateSearchInput.addEventListener('input', () => drawDateOptions(dateSearchInput.value));
      startDateInput.addEventListener('input', () => {
        selected.clear();
        getRangeFilteredValues().forEach(v => selected.add(v));
        drawDateOptions(dateSearchInput.value);
        saveDraft({
          start: parseDateFilterInput(startDateInput.value, false),
          end: parseDateFilterInput(endDateInput.value, true),
          values: [...selected]
        });
      });
      endDateInput.addEventListener('input', () => {
        selected.clear();
        getRangeFilteredValues().forEach(v => selected.add(v));
        drawDateOptions(dateSearchInput.value);
        saveDraft({
          start: parseDateFilterInput(startDateInput.value, false),
          end: parseDateFilterInput(endDateInput.value, true),
          values: [...selected]
        });
      });

      collectActiveFilterDraft = () => {
        saveDraft({
          start: parseDateFilterInput(startDateInput.value, false),
          end: parseDateFilterInput(endDateInput.value, true),
          values: [...selected]
        });
      };

      function applyDateFilter() {
        const startTs = parseDateFilterInput(startDateInput.value, false);
        const endTs = parseDateFilterInput(endDateInput.value, true);
        const rangeValues = getRangeFilteredValues();
        const selectedValues = (rangeValues.length > 0 && selected.size === rangeValues.length) ? null : [...selected];

        const effectiveStart = startTs !== null ? startTs : defaultStartTs;
        const effectiveEnd = endTs !== null ? endTs : defaultEndTs;
        const isDefaultRange = effectiveStart === defaultStartTs && effectiveEnd === defaultEndTs;

        if (isDefaultRange && !selectedValues) {
          trainingState.filters[key] = null;
        } else {
          trainingState.filters[key] = { start: effectiveStart, end: effectiveEnd, values: selectedValues };
        }
        if (localSortDir !== 0) {
          trainingState.sortKey = key;
          trainingState.sortDir = localSortDir;
        } else if (trainingState.sortKey === key) {
          trainingState.sortKey = '';
          trainingState.sortDir = 0;
        }
        delete trainingState.filterDrafts[key];
        closeTrainingFilterMenu();
        renderTrainingHistory(trainingState.items);
      }

      trainingFilterMenu.addEventListener('keydown', e => {
        if (e.key !== 'Enter') return;
        const target = e.target;
        if (!(target instanceof HTMLElement)) return;
        if (!target.closest('#startDateInput, #endDateInput, #dateSearchInput')) return;
        e.preventDefault();
        applyDateFilter();
      });

      trainingFilterMenu.querySelectorAll('button[data-action]').forEach(btn => {
        btn.addEventListener('click', () => {
          const action = btn.dataset.action;
          if (action === 'sort-asc') {
            toggleLocalSort(1);
            saveDraft({
              start: parseDateFilterInput(startDateInput.value, false),
              end: parseDateFilterInput(endDateInput.value, true),
              values: [...selected]
            });
            openTrainingFilterMenu(key, buttonEl);
          } else if (action === 'sort-desc') {
            toggleLocalSort(-1);
            saveDraft({
              start: parseDateFilterInput(startDateInput.value, false),
              end: parseDateFilterInput(endDateInput.value, true),
              values: [...selected]
            });
            openTrainingFilterMenu(key, buttonEl);
          } else if (action === 'all') {
            const rangeValues = getRangeFilteredValues();
            const isAllSelected = rangeValues.length > 0 && rangeValues.every(v => selected.has(v));
            if (isAllSelected) {
              rangeValues.forEach(v => selected.delete(v));
            } else {
              rangeValues.forEach(v => selected.add(v));
            }
            drawDateOptions(dateSearchInput.value);
            saveDraft({
              start: parseDateFilterInput(startDateInput.value, false),
              end: parseDateFilterInput(endDateInput.value, true),
              values: [...selected]
            });
          } else if (action === 'reset') {
            trainingState.filters[key] = null;
            delete trainingState.filterDrafts[key];
            openTrainingFilterMenu(key, buttonEl);
            renderTrainingHistory(trainingState.items);
          } else if (action === 'apply') {
            applyDateFilter();
          }
        });
      });
    } else {
      const isCoachFilter = key === 'coach';
      const initialMatchMode = (baseFilter && typeof baseFilter === 'object' && baseFilter.matchMode === 'and') ? 'and' : 'or';
      let localMatchMode = initialMatchMode;

      trainingFilterMenu.innerHTML = `
        <div class="training-filter-actions" style="margin-bottom:0.35rem;">
          <button type="button" data-action="sort-asc" class="${sortAscActive ? 'active' : ''}">А > Я</button>
          <button type="button" data-action="sort-desc" class="${sortDescActive ? 'active' : ''}">Я < А</button>
        </div>
        ${isCoachFilter ? `<div class="training-filter-actions" style="margin-bottom:0.35rem;"><button type="button" data-action="match-mode" class="active">${localMatchMode === 'and' ? 'И' : 'Или'}</button></div>` : ''}
        <input class="training-filter-search" type="text" placeholder="Поиск..." />
        <div class="training-filter-actions">
          <button type="button" data-action="all">Все</button>
          <button type="button" data-action="reset">Сбросить</button>
        </div>
        <div class="training-filter-options"></div>
        <div class="training-filter-actions" style="margin-top:0.35rem;">
          <button type="button" data-action="apply">Применить</button>
        </div>
      `;

      const search = trainingFilterMenu.querySelector('.training-filter-search');
      const optionsBox = trainingFilterMenu.querySelector('.training-filter-options');
      const matchModeBtn = trainingFilterMenu.querySelector('button[data-action="match-mode"]');

      function getFilterPayload() {
        const values = [...selected];
        if (!isCoachFilter) return values;
        return { values, matchMode: localMatchMode };
      }

      function drawOptions(filterText = '') {
        const q = filterText.trim().toLowerCase();
        optionsBox.innerHTML = '';
        allValues
          .filter(v => !q || v.toLowerCase().includes(q))
          .forEach(v => {
            const id = `opt_${key}_${Math.random().toString(36).slice(2)}`;
            const label = document.createElement('label');
            label.className = 'training-filter-option';
            label.htmlFor = id;
            label.innerHTML = `<input id="${id}" type="checkbox" ${selected.has(v) ? 'checked' : ''}> ${escapeHtml(v)}`;
            const cb = label.querySelector('input');
            cb.addEventListener('change', () => {
              if (cb.checked) selected.add(v);
              else selected.delete(v);
              saveDraft(getFilterPayload());
            });
            optionsBox.appendChild(label);
          });
      }

      drawOptions();
      search.addEventListener('input', () => drawOptions(search.value));
      trainingFilterMenu.addEventListener('keydown', e => {
        if (e.key !== 'Enter') return;
        const target = e.target;
        if (!(target instanceof HTMLElement)) return;
        if (!target.closest('.training-filter-search')) return;
        e.preventDefault();
        const applyBtn = trainingFilterMenu.querySelector('button[data-action="apply"]');
        if (applyBtn) applyBtn.click();
      });
      collectActiveFilterDraft = () => saveDraft(getFilterPayload());

      trainingFilterMenu.querySelectorAll('button[data-action]').forEach(btn => {
        btn.addEventListener('click', () => {
          const action = btn.dataset.action;
          if (action === 'sort-asc') {
            toggleLocalSort(1);
            saveDraft(getFilterPayload());
            openTrainingFilterMenu(key, buttonEl);
          } else if (action === 'sort-desc') {
            toggleLocalSort(-1);
            saveDraft(getFilterPayload());
            openTrainingFilterMenu(key, buttonEl);
          } else if (action === 'match-mode') {
            localMatchMode = localMatchMode === 'and' ? 'or' : 'and';
            if (matchModeBtn) {
              matchModeBtn.textContent = localMatchMode === 'and' ? 'И' : 'Или';
            }
            saveDraft(getFilterPayload());
          } else if (action === 'all') {
            const isAllSelected = allValues.length > 0 && allValues.every(v => selected.has(v));
            if (isAllSelected) selected.clear();
            else allValues.forEach(v => selected.add(v));
            drawOptions(search.value);
            saveDraft(getFilterPayload());
          } else if (action === 'reset') {
            selected.clear();
            drawOptions(search.value);
            saveDraft(getFilterPayload());
          } else if (action === 'apply') {
            const allSelected = selected.size === allValues.length;
            if (allSelected && (!isCoachFilter || localMatchMode === 'or')) {
              trainingState.filters[key] = null;
            } else if (isCoachFilter) {
              trainingState.filters[key] = { values: [...selected], matchMode: localMatchMode };
            } else {
              trainingState.filters[key] = [...selected];
            }
            if (localSortDir !== 0) {
              trainingState.sortKey = key;
              trainingState.sortDir = localSortDir;
            } else if (trainingState.sortKey === key) {
              trainingState.sortKey = '';
              trainingState.sortDir = 0;
            }
            delete trainingState.filterDrafts[key];
            closeTrainingFilterMenu();
            renderTrainingHistory(trainingState.items);
          }
        });
      });
    }

    setFilterMenuPosition(buttonEl);
  }

  function parseRuDateTime(value) {
    const str = String(value || '').trim();
    const m = str.match(/^(\d{2})\.(\d{2})\.(\d{4})(?:\s+(\d{2}):(\d{2}):(\d{2}))?$/);
    if (!m) return null;
    const dd = Number(m[1]);
    const mm = Number(m[2]) - 1;
    const yyyy = Number(m[3]);
    const hh = Number(m[4] || 0);
    const mi = Number(m[5] || 0);
    const ss = Number(m[6] || 0);
    return new Date(yyyy, mm, dd, hh, mi, ss).getTime();
  }

  function getSortedTrainingItems(items) {
    const filtered = items.filter(item => {
      return ['timestamp', 'date', 'coach', 'place'].every(key => {
        const filter = trainingState.filters[key];
        if (!filter) return true;

        if (Array.isArray(filter)) {
          const values = getItemValuesForFilter(item, key);
          return values.some(v => filter.includes(v));
        }

        if (key === 'coach' && filter && typeof filter === 'object' && Array.isArray(filter.values)) {
          const values = getItemValuesForFilter(item, key);
          const selectedValues = filter.values;
          if (!selectedValues.length) return false;
          if (filter.matchMode === 'and') {
            return selectedValues.every(v => values.includes(v));
          }
          return selectedValues.some(v => values.includes(v));
        }

        if (isDateFilterKey(key) && typeof filter === 'object') {
          const value = String(item[key] || '—').trim() || '—';
          if (Array.isArray(filter.values) && !filter.values.includes(value)) return false;

          const ts = parseRuDateTime(item[key]);
          if (ts === null) return false;
          if (filter.start !== null && ts < filter.start) return false;
          if (filter.end !== null && ts > filter.end) return false;
          return true;
        }

        return true;
      });
    });

    if (!trainingState.sortKey || trainingState.sortDir === 0) return [...filtered];

    const dir = trainingState.sortDir;
    const key = trainingState.sortKey;

    return [...filtered].sort((a, b) => {
      if (key === 'timestamp' || key === 'date') {
        const at = parseRuDateTime(a[key]);
        const bt = parseRuDateTime(b[key]);
        if (at !== null && bt !== null && at !== bt) return at > bt ? dir : -dir;
      }

      const av = String(a[key] || '').toLowerCase();
      const bv = String(b[key] || '').toLowerCase();
      if (av === bv) return 0;
      return av > bv ? dir : -dir;
    });
  }

  function updateTrainingSortUi() {
    trainingSortButtons.forEach(btn => {
      const active = btn.dataset.sortKey === trainingState.sortKey && trainingState.sortDir !== 0;
      btn.classList.toggle('active', active);
      let mark = '';
      if (active) mark = trainingState.sortDir === 1 ? '↑' : '↓';
      btn.setAttribute('data-sort-mark', mark);
    });

  }

  function preserveViewportOnCollapse(beforeY) {
    requestAnimationFrame(() => {
      const afterY = window.scrollY;
      if (afterY < beforeY) {
        window.scrollTo(0, beforeY);
      }
    });
  }

  function renderTrainingHistory(items) {
    trainingList.innerHTML = '';

    const maxCount = getMaxVisibleCount();
    trainingVisibleCountInput.max = String(maxCount);
    if (trainingState.visibleCount > maxCount) {
      trainingState.visibleCount = maxCount;
      trainingVisibleCountInput.value = String(maxCount);
    }

    if (!items || !items.length) {
      trainingList.innerHTML = '<div class="placeholder" style="padding:0.75rem 0.6rem;font-size:1rem;">История тренировок не найдена.</div>';
      updateTrainingSortUi();
      return;
    }

    const sorted = getSortedTrainingItems(items);

    if (!sorted.length) {
      trainingList.innerHTML = '<div class="placeholder" style="padding:0.75rem 0.6rem;font-size:1rem;">История тренировок не найдена.</div>';
      updateTrainingSortUi();
      return;
    }

    const limitedItems = sorted.slice(0, trainingState.visibleCount);

    limitedItems.forEach(item => {
      const card = document.createElement('div');
      card.className = 'training-item';

      const itemKey = getTrainingItemKey(item);

      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'training-toggle';
      const coachLinesHtml = splitCoachValues(item.coach)
        .map(v => escapeHtml(v))
        .join('<br>');
      toggle.innerHTML = `<span>${escapeHtml(item.date || '')}</span><span>${coachLinesHtml}</span><span>${escapeHtml(item.place || '')}</span>`;

      const isOpen = trainingState.opened.has(itemKey);
      card.classList.toggle('open', isOpen);
      toggle.setAttribute('aria-expanded', String(isOpen));

      const fio = document.createElement('div');
      fio.className = 'training-fio-list';

      const groupsWrap = document.createElement('div');
      groupsWrap.className = 'training-fio-groups';

      const groups = Array.isArray(item.fioGroups) ? item.fioGroups : [];
      if (!groups.length) {
        groupsWrap.textContent = item.fio || '—';
      } else {
        groups.forEach(groupItem => {
          const col = document.createElement('div');
          col.className = 'training-fio-group';

          const title = document.createElement('div');
          title.className = 'training-fio-group-title';
          title.textContent = groupItem.group || NO_GROUP_LABEL;

          col.appendChild(title);

          (groupItem.names || []).forEach(name => {
            const row = document.createElement('div');
            row.className = 'training-fio-name';
            row.textContent = name;
            col.appendChild(row);
          });

          groupsWrap.appendChild(col);
        });
      }

      const timestampMeta = document.createElement('div');
      timestampMeta.className = 'training-meta-timestamp';
      timestampMeta.textContent = `Отметка времени: ${item.timestamp || '—'}`;

      fio.appendChild(timestampMeta);
      fio.appendChild(groupsWrap);

      card.appendChild(toggle);
      card.appendChild(fio);

      toggle.addEventListener('click', () => {
        const beforeY = window.scrollY;
        const willOpen = !card.classList.contains('open');
        card.classList.toggle('open', willOpen);
        toggle.setAttribute('aria-expanded', String(willOpen));
        if (willOpen) trainingState.opened.add(itemKey);
        else {
          trainingState.opened.delete(itemKey);
          preserveViewportOnCollapse(beforeY);
        }
      });

      trainingList.appendChild(card);
    });

    updateTrainingSortUi();
  }

  function loadTrainingHistory(force = false) {
    if (!force && trainingState.isLoaded) {
      setTrainingSyncState('idle');
      return;
    }

    const requestId = ++trainingState.requestId;
    setTrainingSyncState('loading');

    google.script.run
      .withSuccessHandler(items => {
        if (requestId !== trainingState.requestId) return;
        trainingState.items = Array.isArray(items) ? items : [];
        trainingState.isLoaded = true;
        saveTrainingHistoryCache(trainingState.items);
        renderTrainingHistory(trainingState.items);
        setTrainingSyncState('success');
      })
      .withFailureHandler(() => {
        if (requestId !== trainingState.requestId) return;
        setTrainingSyncState('idle');
      })
      .getTrainingHistory();
  }

  trainingSortButtons.forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      const key = btn.dataset.sortKey;
      if (trainingState.activeFilterKey === key && trainingFilterMenu.classList.contains('show')) {
        closeTrainingFilterMenu();
        return;
      }
      openTrainingFilterMenu(key, btn);
    });
  });

  document.addEventListener('mousedown', e => {
    if (!trainingFilterMenu.classList.contains('show')) return;
    if (trainingFilterMenu.contains(e.target)) return;
    if (e.target instanceof Element && e.target.closest('.training-sort')) return;
    if (typeof collectActiveFilterDraft === 'function') {
      collectActiveFilterDraft();
    }
    closeTrainingFilterMenu();
  });

  function getMaxVisibleCount() {
    return Math.max(1, trainingState.items.length || 1);
  }

  function applyVisibleCountFromInput() {
    const maxCount = getMaxVisibleCount();
    trainingVisibleCountInput.max = String(maxCount);
    const parsed = Number.parseInt(trainingVisibleCountInput.value, 10);
    const fallback = Math.min(5, maxCount);
    const safeValue = Number.isFinite(parsed)
      ? Math.min(Math.max(parsed, 1), maxCount)
      : fallback;
    trainingState.visibleCount = safeValue;
    trainingVisibleCountInput.value = String(safeValue);
    renderTrainingHistory(trainingState.items);
  }

  trainingVisibleCountInput.addEventListener('blur', applyVisibleCountFromInput);
  trainingVisibleCountInput.addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    trainingVisibleCountInput.blur();
  });

  function setTrainingView(view) {
    const isTable = view === 'table';
    trainingState.view = isTable ? 'table' : 'list';
    trainingListView.classList.toggle('hidden', isTable);
    trainingTableView.classList.toggle('hidden', !isTable);
    trainingViewListBtn.classList.toggle('active', !isTable);
    trainingViewTableBtn.classList.toggle('active', isTable);
    trainingVisibleCountWrap.classList.toggle('hidden', isTable);
    renderTrainingActionButton();
  }

  trainingViewListBtn.addEventListener('click', () => setTrainingView('list'));
  trainingViewTableBtn.addEventListener('click', () => setTrainingView('table'));
  trainingSyncButton.addEventListener('click', () => {
    if (trainingState.view === 'table') {
      if (!TRAINING_SHEET_URL) {
        showToast('Таблица ответов на тренировки ДБВv6 ещё не подключена.', 'warning');
        return;
      }
      window.open(TRAINING_SHEET_URL, '_blank', 'noopener');
      return;
    }

    loadTrainingHistory(true);
  });

  function renderResult(row, data) {
    const rowId = getRowId(row);
    const rowState = ensureAttendanceState(rowId);
    const cell = row.cells[1];
    cell.innerHTML = '';

    if (!data || !data.options || data.options.length === 0 || data.options.length > 3) {
      rowState.options = [];
      rowState.selectedFio = '';
      rowState.selectionMode = 'auto';
      cell.innerText = '—';
      return;
    }

    rowState.options = [...data.options];

    const hasManualSelection = rowState.selectionMode === 'manual'
      && rowState.options.includes(rowState.selectedFio);
    const selectedValue = hasManualSelection
      ? rowState.selectedFio
      : (rowState.options.includes(data.selected) ? data.selected : '');

    rowState.selectedFio = selectedValue;
    rowState.selectionMode = hasManualSelection ? 'manual' : 'auto';

    const wrap = document.createElement('div');
    wrap.className = 'fio-list';

    rowState.options.forEach(fio => {
      const btn = document.createElement('div');
      btn.className = 'fio-option';
      btn.innerText = fio;
      if (fio === selectedValue) btn.classList.add('selected');

      btn.addEventListener('click', () => {
        [...wrap.children].forEach(b => b.classList.remove('selected'));
        btn.classList.add('selected');
        rowState.selectedFio = fio;
        rowState.selectionMode = 'manual';
      });

      wrap.appendChild(btn);
    });

    cell.appendChild(wrap);
  }

  function runMatch() {
    const rows = [...tbody.rows];
    const changedRows = [];

    rows.forEach(row => {
      const rowId = getRowId(row);
      const rowState = ensureAttendanceState(rowId);
      const input = normalizeAttendanceInput(row.cells[0].innerText);
      if (rowState.lastMatchedInput !== input) {
        changedRows.push({ row, rowState, input });
      }
    });

    if (!changedRows.length) return Promise.resolve();

    const inputs = changedRows.map(item => item.input);
    let authSnapshot;
    try {
      authSnapshot = getCurrentAuthCredentials();
    } catch (_error) {
      matchInFlight = false;
      return Promise.resolve();
    }

    matchInFlight = true;

    return new Promise(resolve => {
      google.script.run
        .withSuccessHandler(results => {
          if (!Array.isArray(results) || results.length !== changedRows.length) {
            matchInFlight = false;
            showAttendanceNotice('Сервер вернул некорректный ответ при подборе ФИО');
            resolve();
            return;
          }
          let hasUnmatchedNames = false;
          results.forEach((data, i) => {
            const changed = changedRows[i];
            if (!changed || !changed.row.isConnected) return;
            if (changed.input && (!data || !Array.isArray(data.options) || !data.options.length)) {
              hasUnmatchedNames = true;
            }
            renderResult(changed.row, data);
            changed.rowState.lastMatchedInput = changed.input;
          });
          matchInFlight = false;
          if (hasUnmatchedNames) {
            showAttendanceNotice('Не удалось подобрать полное ФИО для одной или нескольких строк');
          }
          resolve();
        })
        .withFailureHandler(error => {
          matchInFlight = false;
          const message = String(error && error.message || error || '').trim();
          showAttendanceNotice(message
            ? 'Не удалось подобрать полные ФИО: ' + message
            : 'Не удалось подобрать полные ФИО. Проверьте доступ и данные спортсменов.');
          resolve();
        })
        .findNames(
          inputs,
          authSnapshot.login,
          authSnapshot.password,
          authSnapshot.snils,
          authSnapshot.adminAccessToken
        );
    });
  }

  hydrateExistingRows();
  const hasCachedTrainingHistory = restoreTrainingHistoryCache();
  loadTrainingHistory(hasCachedTrainingHistory);

  // История тренировок запрашивается повторно после восстановления bridge.
  // Если первый запрос ещё ожидает handshake, второй не создаётся.
  window.addEventListener('dbv6:bridge-connected', () => {
    if (trainingState.syncState !== 'loading') {
      loadTrainingHistory(true);
    }
  });
  if (window.DBV6Bridge && window.DBV6Bridge.isConnected() &&
      trainingState.syncState !== 'loading') {
    loadTrainingHistory(true);
  }

  async function openAttendanceForm() {
    // Редактирование черновика и отправка формы — отдельные операции.
    flushAttendanceDraftJournalUpdate();
    attendanceDraftLogOperation = null;
    const formLogSessionId = LOG_SESSION_ID;
    const formLogOperation = logUserActionClient('Нажал кнопку «Заполнить форму»', formLogSessionId);
    logLocalDataClient(getAttendanceDraftLogText(), formLogSessionId, formLogOperation);
    const writeFormLogResult = value => updateLogOperationClient(formLogOperation, { result: value });
    const accessAllowed = currentAuthSession
      ? updateTrainingFillAccessFromAuth({ canFillTraining: currentAuthSession.serverCanFillTraining === true })
      : applyCachedTrainingFillAccess();
    if (!accessAllowed) {
      const message = 'Доступ к отметкам тренировок отсутствует или срок административного доступа истёк.';
      writeFormLogResult('Не удалось открыть форму: ' + message);
      showAttendanceNotice(message);
      return;
    }
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
      latestMatchPromise = runMatch();
    }

    if (matchInFlight) {
      await latestMatchPromise;
    }

    const rows = [...tbody.rows];
    const hasUnselectedRows = rows.some(r => {
      const options = r.querySelectorAll('.fio-option');
      if (!options.length) return false;
      return !r.querySelector('.fio-option.selected');
    });

    if (hasUnselectedRows) {
      const message = 'Выберите все ФИО';
      writeFormLogResult('Не удалось открыть форму: ' + message + '. Выбрано: ' + getAttendanceSelectedValues().join(', '));
      showAttendanceNotice(message);
      return;
    }

    if (!CLIENT_CONFIG.urls.attendanceForm) {
      const message = 'Форма посещаемости ДБВv6 ещё не подключена.';
      writeFormLogResult('Не удалось открыть форму: ' + message + '. Выбрано: ' + getAttendanceSelectedValues().join(', '));
      showAttendanceNotice(message);
      return;
    }

    const values = getAttendanceSelectedValues();

    const prefillValue = encodeURIComponent(values.join('\n'));
    const url = `${CLIENT_CONFIG.urls.attendanceForm}=${prefillValue}`;
    const openedWindow = window.open(url, '_blank');
    if (!openedWindow) {
      const message = 'Браузер заблокировал открытие формы.';
      writeFormLogResult('Не удалось открыть форму: ' + message + ' Выбрано: ' + values.join(', '));
      showAttendanceNotice(message);
      return;
    }
    localStorage.setItem(ATTENDANCE_DRAFT_DELETE_AFTER_KEY, String(Date.now() + ATTENDANCE_DRAFT_TTL_MS));
    writeFormLogResult(values.join(', '));
  }
