/* Голубой огонёк · Lava.top → PuzzleBot
 * Скопируйте весь файл в Code.gs вашей таблицы. Заполните строки ниже
 * в своей копии Apps Script. Доступ к ней есть у редакторов таблицы.
 */
const SETTINGS = {
  LAVA_API_KEY: '',       // API-ключ продавца Lava.top
  PUZZLEBOT_TOKEN: '',    // API-токен бота
  ACCESS_COMMAND: '',     // точное название общей команды выдачи
  SECRET: '',             // ваш секрет для вебхука Lava
  COMMAND_1500: '',       // только если у тарифа своя команда
  COMMAND_2500: '',
  COMMAND_3500: '',
  EMAIL_VARIABLE: 'email_ogonek'  // имя переменной почты в PuzzleBot без скобок
};
const cfg = Object.assign({}, PropertiesService.getScriptProperties().getProperties(),
  Object.fromEntries(Object.entries(SETTINGS).filter(([, value]) => value.trim() !== '')));
const LAVA_API_KEY = cfg.LAVA_API_KEY || '';
const PUZZLEBOT_TOKEN = cfg.PUZZLEBOT_TOKEN || '';
const SECRET = cfg.SECRET || '';
const BOT_URL = 'https://t.me/deepmindco_bot';
const REG_SHEET = 'PuzzleBot';
const DEFAULT_OFFERS = {
  '1500': '83543edb-069d-4091-97ea-78e793816a44',
  '2500': '408ff6dc-788e-41a1-a10e-68ccf1ae346a',
  '3500': '34337306-4198-41f6-8941-0579900969d9'
};
const TARIFFS = Object.entries(DEFAULT_OFFERS).map(([name, defaultOffer]) => ({
  name, offer: (cfg['OFFER_' + name] || '').trim() || defaultOffer, sheet: REG_SHEET,
  command: (cfg['COMMAND_' + name] || cfg.ACCESS_COMMAND || '').trim()
}));
function tariffByOffer_(id) {
  return id && TARIFFS.find(t => t.offer === String(id)) || null;
}
function tariffByName_(name) {
  return TARIFFS.find(t => t.name === String(name)) || null;
}
function book_() {
  if (!cfg.SHEET_ID) throw new Error('Сначала выполните настройку через меню «Огонёк».');
  return SpreadsheetApp.openById(cfg.SHEET_ID);
}
function onOpen() {
  SpreadsheetApp.getUi().createMenu('Огонёк')
    .addItem('Включить проверку оплат', 'install_')
    .addItem('Ссылки для кнопок PuzzleBot', 'showBotLinks_')
    .addItem('Проверить оплаты сейчас', 'checkNow_').addToUi();
}

function showBotLinks_() {
  const ui = SpreadsheetApp.getUi();
  const url = ScriptApp.getService().getUrl();
  if (!url || !/^https:\/\/script\.google\.com\/[\w\/-]+\/exec$/.test(url)) {
    ui.alert('Сначала разверните этот проект как веб-приложение. После этого снова откройте ссылки для кнопок.');
    return;
  }
  const name = String(cfg.EMAIL_VARIABLE || 'email_ogonek').trim();
  if (!name || /[{}&#?\s]/.test(name)) {
    ui.alert('Впишите в EMAIL_VARIABLE имя переменной почты без пробелов и скобок.');
    return;
  }
  const page = HtmlService.createHtmlOutput('<style>body{font:15px Arial,sans-serif}label,textarea{display:block}textarea{width:98%;margin:5px 0 14px}p{margin-top:0}</style><p>Скопируйте каждый адрес целиком в URL соответствующей кнопки.</p>');
  for (const t of TARIFFS) {
    const link = url + '?tariff=' + t.name +
      '&uid={{USERNAME_TEXT}}&tid={{USER_ID_TEXT}}&email={{' + name + '}}';
    page.append('<label>' + t.name + ' ₽<textarea readonly rows="3" onclick="this.select()">');
    page.appendUntrusted(link);
    page.append('</textarea></label>');
  }
  ui.showModalDialog(page.setWidth(620).setHeight(340), 'Ссылки для кнопок PuzzleBot');
}
function install_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  for (const name of ['Итоги','PuzzleBot','Lava.top','Счета','Лог']) {
    if (!ss.getSheetByName(name)) throw new Error('Откройте таблицу «Огонек 2026». Отсутствует лист ' + name);
  }
  if (!LAVA_API_KEY || !PUZZLEBOT_TOKEN || TARIFFS.some(t => !t.command)) {
    throw new Error('Укажите LAVA_API_KEY, PUZZLEBOT_TOKEN и команду выдачи в SETTINGS в начале скрипта.');
  }
  if (new Set(TARIFFS.map(t => t.offer)).size !== TARIFFS.length) {
    throw new Error('Каждому тарифу нужен отдельный ID цены Lava. Проверьте свойства OFFER_1500, OFFER_2500 и OFFER_3500.');
  }
  const catalog = lavaOffers_();
  for (const t of TARIFFS) {
    const offer = catalog.find(o => o.offerId === t.offer);
    if (!offer || !offer.prices.some(p => p.currency === 'RUB' && Number(p.amount) === Number(t.name))) {
      throw new Error('Проверьте ID цены для тарифа ' + t.name + ' ₽ в Lava.');
    }
  }
  PropertiesService.getScriptProperties().setProperty('SHEET_ID', ss.getId());
  for (const name of ['PuzzleBot','Lava.top','Счета','Лог']) ss.getSheetByName(name).setFrozenRows(1);
  if (!ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'tick_')) {
    ScriptApp.newTrigger('tick_').timeBased().everyMinutes(5).create();
  }
  SpreadsheetApp.getUi().alert('Тарифы сверены с Lava. Проверка оплат включена.');
}
const LAVA_SHEET = 'Lava.top';
const PAY_SHEET = 'Счета';
const LOG_SHEET = 'Лог';

const REG_EMAIL_COL = 3;         // C
const REG_PAY_COL = 5;           // E
const PAY_YES = 'Успешно';
const PAY_NO = 'Нет оплаты';

const LAVA_HEADER = ['Дата', 'Почта', 'Сумма', 'Валюта', 'Статус', 'Telegram', 'ID оплаты', 'Тариф'];
const PAID = 'Успешно';
const REFUNDED = 'Возврат';
// номера колонок листа «Lava.top»
const L_STATUS = 5, L_TG = 6, L_ID = 7, L_TARIFF = 8;

const PAY_HEADER = ['Создан', 'Telegram ID', 'Почта', 'Оффер', 'Сумма', 'Валюта', 'ID счёта', 'Статус', 'Ссылка на оплату', 'Промокод',
                    'Telegram ID (число)', 'Команда в боте', 'Способ оплаты'];
const P_TID = 11, P_SENT = 12, P_METHOD = 13;   // номера колонок листа «Счета»

// Способы оплаты, кроме обычной карты (поля запроса POST /api/v3/invoice — по документации Lava).
// Их нужно включить в Lava → «Платёжные настройки» профиля.
const PAY_METHODS = {
  PAYPAL: { title: 'PayPal', currencies: ['EUR', 'USD'], request: { paymentProvider: 'PAYPAL' } },
  SBP: { title: 'СБП', currencies: ['RUB'], request: { paymentProvider: 'PAY2ME', paymentMethod: 'SBP' } },
};

// Как часто перепроверять неоплаченные счета (вебхук сообщает об оплатах сразу, проверки — страховка)
const FRESH_AGE = 60 * 60 * 1000;            // счета младше часа — при каждой проверке (раз в 5 минут)
const OLD_CHECK_EVERY = 3 * 60 * 60 * 1000;  // более старые — раз в 3 часа
const FETCH_BATCH = 20;                      // сколько счетов спрашивать у Lava одновременно
const PRICES_REFRESH_EVERY = 30 * 60 * 1000;  // как часто обновлять цены тарифов из Lava


function tick_(full) {
  let paid = 0;
  // Цены тарифов держим в кэше свежими, чтобы страница оплаты открывалась быстро
  try {
    const props = PropertiesService.getScriptProperties();
    if (Date.now() - (Number(props.getProperty('lastPrices')) || 0) > PRICES_REFRESH_EVERY) {
      refreshPrices_();
      props.setProperty('lastPrices', String(Date.now()));
    }
  } catch (err) {
    writeLog_(null, 'PAY', { status: 'prices_error', error: String(err.message || err) });
  }
  try {
    // Счета младше часа проверяем каждые 5 минут, старые — раз в 3 часа (или по кнопке в меню)
    const props = PropertiesService.getScriptProperties();
    const lastFull = Number(props.getProperty('lastFullCheck')) || 0;
    if (full !== true) full = Date.now() - lastFull > OLD_CHECK_EVERY;
    if (full) props.setProperty('lastFullCheck', String(Date.now()));
    paid = syncInvoices_('', full);
  } finally {
    updatePayColumn_();
    deliverAccess_();
  }
  return paid;
}

function checkNow_() {
  const paid = tick_(true);
  SpreadsheetApp.getUi().alert('Проверено. Новых оплат: ' + paid);
}



function doGet(e) {
  const p = e && e.parameter || {};
  if (p.api) {
    const out = checkoutApi(p);
    if (p.format === 'text') return ContentService.createTextOutput(out.paid ? 'paid' : 'unpaid');
    return reply_(out);
  }
  return HtmlService.createHtmlOutput(CHECKOUT_HTML).setTitle('Голубой огонёк · Оплата')
    .addMetaTag('viewport','width=device-width, initial-scale=1');
}
function checkoutApi(p) {
  if (!cfg.SHEET_ID || !LAVA_API_KEY) return {ok:false,message:'Продажи пока не открыты.'};
  try {
    const t = tariffByName_(p.tariff) || (!p.tariff && tariffByOffer_(p.offer));
    if (p.api === 'check' && !p.tariff && !p.offer) return api_(p);
    if (!t || !t.offer || !t.command || !PUZZLEBOT_TOKEN) return {ok:false,message:'Этот тариф пока недоступен.'};
    return api_(Object.assign({}, p, {offer:t.offer}));
  } catch (err) {
    writeLog_(null,'API',{status:'error',error:String(err.message || err)});
    return {ok:false,message:'Не удалось проверить оплату. Попробуйте ещё раз.'};
  }
}
function doPost(e) {
  let result;
  try {
    result = handle_(e);
    if (result.status === 'saved' || result.status === 'duplicate' || result.status === 'refunded') updatePayColumn_();
    if (result.status === 'saved') deliverAccess_();
  } catch (err) {
    result = { status: 'error', error: String(err) };
  }
  if (!['forbidden','ignored'].includes(result.status)) writeLog_(e, 'POST', result);
  return reply_(result);
}

function api_(p) {
  const offerId = String(p.offer || '').trim();
  if (p.api !== 'check' && !tariffByOffer_(offerId)) {
    return { ok: false, error: 'offer', message: 'Неизвестный тариф. Вернитесь в бот и нажмите кнопку тарифа ещё раз.' };
  }
  if (p.api === 'prices') {
    return { ok: true, prices: offerPrices_(offerId), bot: BOT_URL, paidUrl: BOT_URL };
  }
  const email = normEmail_(String(p.email || '').replace(/ /g, '+'));
  const validEmail = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) && email.indexOf('{{') < 0;
  if (p.api === 'check') {
    if (!validEmail) return { ok: false, error: 'email', bot: BOT_URL, paidUrl: BOT_URL };
    const found = syncInvoices_(email);
    if (found) { updatePayColumn_(); deliverAccess_(); }
    // &offer=… — проверить оплату только этого тарифа; без offer — любого
    const only = p.offer ? tariffByOffer_(String(p.offer).trim()) : null;
    if (p.offer && !only) return { ok: false, error: 'offer', bot: BOT_URL, paidUrl: BOT_URL };
    return { ok: true, paid: hasPaidInvoice_(email, only), bot: BOT_URL, paidUrl: BOT_URL };
  }
  if (p.api === 'invoice') {
    const uid = String(p.uid || '').trim();
    // Числовой Telegram ID из бота — по нему скрипт после оплаты запускает команду выдачи доступа
    const tid = /^\d{3,15}$/.test(String(p.tid || '').trim()) ? String(p.tid).trim() : '';
    // Отдельные способы оплаты (см. PAY_METHODS): PayPal — в долларах или евро, СБП — в рублях
    if (uid && !/^@?[A-Za-z0-9_]{1,64}$/.test(uid)) return {ok:false,message:'Проверьте Telegram в ссылке из бота.'};
    const m = String(p.method || '').trim().toUpperCase();
    const method = Object.prototype.hasOwnProperty.call(PAY_METHODS, m) ? m : '';
    let currency = String(p.cur || 'RUB').trim().toUpperCase();
    if (method && PAY_METHODS[method].currencies.indexOf(currency) < 0) currency = PAY_METHODS[method].currencies[0];
    if (!offerPrices_(offerId).some(x => x.currency === currency)) return {ok:false,message:'Эта валюта недоступна для тарифа.'};
    const promo = String(p.promo || '').trim().toUpperCase();
    if (!tid) return {ok:false,message:'Откройте ссылку из PuzzleBot, чтобы получить доступ после оплаты.'};
    if (!validEmail) return { ok: false, error: 'email', message: 'Не удалось определить вашу почту. Вернитесь в бот и введите почту ещё раз.' };
    if (promo && !/^[A-Z0-9_-]{3,36}$/.test(promo)) {
      return { ok: false, error: 'promo', message: 'Промокод может состоять только из латинских букв, цифр, «-» и «_».' };
    }
    const tariffName = (tariffByOffer_(offerId) || {}).name || offerId;
    // Защита от повторной оплаты: если этот человек уже оплатил тариф с тем же доступом — второй счёт не создаём
    if (alreadyPaid_(email, tid, tariffByOffer_(offerId))) {
      writeLog_(null, 'PAY', { status: 'already_paid', tariff: tariffName, email: email, uid: uid });
      return { ok: false, error: 'paid', message: PAID_MESSAGE };
    }
    try {
      const inv = getOrCreateInvoice_(email, uid, offerId, currency, promo, tid, method);
      writeLog_(null, 'PAY', { status: 'redirect', tariff: tariffName, method: method || 'card', email: email, uid: uid, promo: promo, invoice: inv.id });
      return { ok: true, paymentUrl: inv.paymentUrl };
    } catch (err) {
      const msg = String(err.message || err);
      writeLog_(null, 'PAY', { status: 'error', tariff: tariffName, method: method || 'card', email: email, uid: uid, promo: promo, error: msg });
      if (method && !promo && / 400: /.test(msg)) {
        return { ok: false, error: 'method', message: 'Оплата через ' + PAY_METHODS[method].title + ' сейчас недоступна. Выберите другой способ оплаты.' };
      }
      if (promo && / 400: /.test(msg)) {
        return { ok: false, error: 'promo', message: 'Промокод не подошёл. Проверьте его или оплатите без промокода.' };
      }
      if (err.alreadyPaid) return { ok: false, error: 'paid', message: PAID_MESSAGE };
      if (err.lavaDown) {
        return { ok: false, error: 'unavailable', message: 'Платёжная система временно недоступна. Попробуйте ещё раз через несколько минут.' };
      }
      return { ok: false, error: 'failed', message: 'Не получилось создать оплату. Попробуйте ещё раз.' };
    }
  }
  return { ok: false, error: 'unknown' };
}

const PAID_MESSAGE = 'Оплата уже подтверждена. Проверьте сообщения в боте.';

/** Оплатил ли человек (по почте или числовому Telegram ID) тариф с той же командой доступа. */
function alreadyPaid_(email, tid, tariff) {
  if (!tariff) return false;
  const same = function (t) { return t && t.command === tariff.command; };
  const lava = lavaSheet_();
  if (lava.getLastRow() > 1) {
    const hit = lava.getRange(2, 1, lava.getLastRow() - 1, LAVA_HEADER.length).getValues().some(function (r) {
      const name = String(r[L_TARIFF - 1] || '').trim();
      return r[L_STATUS - 1] === PAID && normEmail_(r[1]) === email && same(tariffByName_(name));
    });
    if (hit) return true;
  }
  if (!tid) return false;
  const pay = paySheet_();
  if (pay.getLastRow() < 2) return false;
  return pay.getRange(2, 1, pay.getLastRow() - 1, PAY_HEADER.length).getValues().some(function (r) {
    return r[7] === 'оплачен' && String(r[P_TID - 1] || '').replace(/^'/, '') === tid && same(tariffByOffer_(r[3], r[0]));
  });
}

function hasPaidInvoice_(email, tariff) {
  const lava = lavaSheet_();
  const last = lava.getLastRow();
  if (last < 2) return false;
  return lava.getRange(2, 1, last - 1, LAVA_HEADER.length).getValues()
    .some(function (r) {
      return normEmail_(r[1]) === email && r[L_STATUS - 1] === PAID &&
             (!tariff || tariffByName_(r[L_TARIFF - 1]) === tariff);
    });
}


// ---------------------------------------------------------------- счета

function returnUrls_(email, uid, offerId, tid) {
  // tid обязательно передаём дальше: если оплата не прошла и человек повторяет её со страницы возврата,
  // новый счёт должен знать его Telegram ID, иначе после оплаты некому отправить доступ
  const q = 'email=' + encodeURIComponent(email) + '&uid=' + encodeURIComponent(uid) +
            '&offer=' + encodeURIComponent(offerId) + (tid ? '&tid=' + encodeURIComponent(tid) : '');
  const PAY_PAGE_URL = ScriptApp.getService().getUrl();
  const urls = {};
  if (PAY_PAGE_URL) {
    const base = PAY_PAGE_URL.replace(/[?#].*$/, '');
    urls.successful_return_url = base + '?done=1&' + q;
    urls.failure_return_url = base + '?failed=1&' + q;
  } else {
    urls.successful_return_url = BOT_URL;
  }
  if (BOT_URL) urls.cancel_return_url = BOT_URL;
  return urls;
}

/** Счёт для человека: повторно использует неоплаченный счёт за последние 12 часов. */
function getOrCreateInvoice_(email, uid, offerId, currency, promo, tid, method) {
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    if (alreadyPaid_(email, tid, tariffByOffer_(offerId))) {
      const err = new Error(PAID_MESSAGE);
      err.alreadyPaid = true;
      throw err;
    }
    return createLocked_(email, uid, offerId, currency, promo, tid, method);
  } finally {
    SpreadsheetApp.flush();
    lock.releaseLock();
  }
}

function createLocked_(email, uid, offerId, currency, promo, tid, method) {
  const sheet = paySheet_();


  // 1. Есть ли у человека свежий неоплаченный счёт с теми же параметрами — тогда отдаём его
  let reuse = null;
  {
    const last = sheet.getLastRow();
    if (last > 1) {
      const rows = sheet.getRange(2, 1, last - 1, PAY_HEADER.length).getValues();
      for (let i = rows.length - 1; i >= 0; i--) {
        const r = rows[i];
        const fresh = (Date.now() - new Date(r[0]).getTime()) < 12 * 3600 * 1000;
        if (fresh && r[2] === email && String(r[1]) === uid && r[3] === offerId && r[5] === currency &&
            String(r[P_TID - 1] || '').replace(/^'/,'') === tid && r[7] === 'ожидает оплаты' && r[8] && String(r[9] || '') === promo &&
            String(r[P_METHOD - 1] || '') === method) {
          
          reuse = { row: i + 2, id: r[6], paymentUrl: r[8] };
          break;
        }
      }
    }
  }
  if (reuse) {
    // Старый счёт отдаём, только если по нему ещё можно платить: после отказа банка Lava его закрывает,
    // и человек снова попадал бы на неработающую оплату
    let status = '';
    try { status = String(lavaGet_('https://gate.lava.top/api/v1/invoices/' + encodeURIComponent(reuse.id)).status || '').toUpperCase(); }
    catch (err) { status = ''; }   // Lava не ответила — отдаём старый счёт, как раньше
    if (status === 'COMPLETED' || status === 'SUBSCRIPTION-ACTIVE' || status === 'SUBSCRIPTION_ACTIVE') {
      const e = new Error('счёт ' + reuse.id + ' уже оплачен');
      e.alreadyPaid = true;
      throw e;
    }
    if (!status || status === 'NEW' || status === 'IN-PROGRESS' || status === 'IN_PROGRESS') {
      return { id: reuse.id, paymentUrl: reuse.paymentUrl };
    }
    sheet.getRange(reuse.row, 8).setValue('не оплачен');   // FAILED / CANCELLED и т. п. — создаём новый счёт
  }

  const request = {
    method: 'post',
    contentType: 'application/json',
    headers: { 'X-Api-Key': LAVA_API_KEY, Accept: 'application/json' },
    payload: JSON.stringify(Object.assign({
      email: email,
      offerId: offerId,
      currency: currency,
      buyerLanguage: 'RU',
      clientUtm: { utm_source: 'puzzlebot', utm_content: uid },
    }, promo ? { promoCode: promo } : {}, method ? PAY_METHODS[method].request : {},
       returnUrls_(email, uid, offerId, tid))),
    muteHttpExceptions: true,
  };
  const response = UrlFetchApp.fetch('https://gate.lava.top/api/v3/invoice', request);
  const code = response.getResponseCode();
  const text = response.getContentText();
  if (code !== 200 && code !== 201) {
    const e = new Error('Lava ответила кодом ' + code + ': ' + text.slice(0, 300));
    e.lavaDown = code === 0 || code >= 500;
    throw e;
  }
  const data = JSON.parse(text);
  if (!data.id || !/^https:\/\//i.test(data.paymentUrl || '')) throw new Error('Lava не вернула ссылку на оплату: ' + text.slice(0, 300));
  const money = data.amountTotal || {};

  // Сохраняем счёт до освобождения блокировки.
  {
    sheet.appendRow([new Date(), textCell_(uid), textCell_(email), offerId, money.amount == null ? '' : Number(money.amount), String(money.currency || currency),
                     data.id, 'ожидает оплаты', data.paymentUrl, promo, tid ? "'" + tid : '', '', method]);
  }
  return { id: data.id, paymentUrl: data.paymentUrl };
}

/**
 * Проверить в Lava статус неоплаченных счетов из листа «Счета» и записать оплаченные на лист «Lava.top».
 *   onlyEmail — проверить только счета этой почты (любого возраста);
 *   full      — проверить и старые счета (старше часа), иначе только свежие.
 * Счета спрашиваем у Lava пачками по FETCH_BATCH одновременно. Возвращает число новых оплат.
 */
function syncInvoices_(onlyEmail, full) {
  if (typeof onlyEmail !== 'string') onlyEmail = '';
  const sheet = paySheet_();
  const last = sheet.getLastRow();
  if (last < 2) return 0;
  const rows = sheet.getRange(2, 1, last - 1, PAY_HEADER.length).getValues();
  const paid = [];
  const errors = [];
  const todo = [];
  rows.forEach(function (r, i) {
    if (r[7] !== 'ожидает оплаты' || !r[6]) return;
    if (onlyEmail && r[2] !== onlyEmail) return;
    const age = Date.now() - new Date(r[0]).getTime();

    if (!onlyEmail && !full && age > FRESH_AGE) return;
    todo.push({ row: i + 2, r: r });
  });

  for (let b = 0; b < todo.length; b += FETCH_BATCH) {
    const batch = todo.slice(b, b + FETCH_BATCH);
    let responses;
    try {
      responses = UrlFetchApp.fetchAll(batch.map(function (x) {
        return {
          url: 'https://gate.lava.top/api/v1/invoices/' + encodeURIComponent(x.r[6]),
          headers: { 'X-Api-Key': LAVA_API_KEY, Accept: 'application/json' },
          muteHttpExceptions: true,
        };
      }));
    } catch (err) {
      errors.push('пачка счетов: ' + String(err.message || err).slice(0, 200));
      continue;
    }
    batch.forEach(function (x, k) {
      const res = responses[k];
      const code = res.getResponseCode();
      if (code !== 200) {
        errors.push(x.r[6] + ': Lava ответила кодом ' + code + ': ' + res.getContentText().slice(0, 150));
        return;
      }
      let inv;
      try { inv = JSON.parse(res.getContentText()); } catch (e) { errors.push(x.r[6] + ': не JSON'); return; }
      const status = String(inv.status || '').toUpperCase();
      if (status === 'COMPLETED' || status === 'SUBSCRIPTION-ACTIVE' || status === 'SUBSCRIPTION_ACTIVE') {
        paid.push({ row: x.row, r: x.r, inv: inv });
      } else if (['FAILED','CANCELLED','CANCELED','EXPIRED'].includes(status) && sheet.getRange(x.row,8).getValue() === 'ожидает оплаты') {
        sheet.getRange(x.row, 8).setValue('не оплачен');
      }
    });
  }

  if (paid.length) {
    const lock = LockService.getScriptLock();
    lock.waitLock(25000);
    try {
      const lava = lavaSheet_();
      paid.forEach(function (x) {
        const r = x.r;
        const ids = lava.getLastRow() > 1
          ? lava.getRange(2, L_ID, lava.getLastRow() - 1, 1).getValues().map(function (v) { return String(v[0]); })
          : [];
        const at = ids.indexOf(String(r[6]));
        if (at >= 0 && lava.getRange(at + 2, L_STATUS).getValue() === REFUNDED) {
          sheet.getRange(x.row,8).setValue('возврат');
          return;
        }
        if (at < 0) {
          const t = tariffByOffer_(r[3]);
          if (!t) return;
          const money = x.inv.amountTotal || {};
          lava.appendRow([
            x.inv.datetime ? new Date(x.inv.datetime) : new Date(), textCell_(r[2]),
            money.amount == null ? r[4] : Number(money.amount), String(money.currency || r[5]).toUpperCase(), PAID, textCell_(r[1]), r[6], t ? t.name : '',
          ]);
        } else {
          // Оплату уже записал вебхук — допишем Telegram и тариф
          if (!lava.getRange(at + 2, L_TG).getValue()) lava.getRange(at + 2, L_TG).setValue(r[1]);
          const t = tariffByOffer_(r[3], r[0]);
          if (t && !lava.getRange(at + 2, L_TARIFF).getValue()) lava.getRange(at + 2, L_TARIFF).setValue(t.name);
        }
        sheet.getRange(x.row, 8).setValue('оплачен');
      });
    } finally {
      SpreadsheetApp.flush();
    lock.releaseLock();
    }
  }
  if (paid.length || errors.length) {
    writeLog_(null, 'INVOICES', { status: 'checked', paid: paid.length, errors: errors });
  }
  return paid.length;
}


// ---------------------------------------------------------------- автовыдача доступа через PuzzleBot

/**
 * Для каждого оплаченного счёта с числовым Telegram ID, по которому ещё не запускали выдачу,
 * вызывает в PuzzleBot команду его тарифа (TARIFFS → command) этому человеку (метод API sendCommand).
 * Результат пишется в колонку «Команда в боте» листа «Счета». При ошибке — до 3 попыток
 * (раз в 5 минут). Если что-то не сработает, остаются проверки по таймерам в самом боте.
 */
function deliverAccess_() {
  if (!PUZZLEBOT_TOKEN) return 0;
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return 0;
  let sent = 0;
  try {
    const sheet = paySheet_();
    const last = sheet.getLastRow();
    if (last < 2) return 0;
    const rows = sheet.getRange(2, 1, last - 1, PAY_HEADER.length).getValues();
    // одному человеку — одна команда каждого вида, даже если оплаченных счетов несколько
    const done = {};
    const key = function (tid, cmd) { return tid + '|' + cmd; };
    rows.forEach(function (r) {
      const t = tariffByOffer_(r[3], r[0]);
      const tid = String(r[P_TID - 1] || '').replace(/^'/, '');
      if (t && r[7] === 'оплачен' && String(r[P_SENT - 1]).indexOf('отправлено') === 0) done[key(tid, t.command)] = true;
    });
    rows.forEach(function (r, i) {
      const tid = String(r[P_TID - 1] || '').replace(/^'/, '');
      const mark = String(r[P_SENT - 1] || '');
      if (r[7] !== 'оплачен' || !/^\d+$/.test(tid) || mark.indexOf('отправлено') === 0) return;
      const tries = (mark.match(/^ошибка (\d)/) || [])[1] | 0;
      if (tries >= 3) return;
      const t = tariffByOffer_(r[3], r[0]);
      if (!t) {
        if (!mark) sheet.getRange(i + 2, P_SENT).setValue('ошибка 3/3: неизвестный тариф');
        return;
      }
      if (!t.command) return;   // команда этого тарифа ещё не вписана
      if (done[key(tid, t.command)]) {
        sheet.getRange(i + 2, P_SENT).setValue('отправлено ранее');
        return;
      }
      const res = puzzleSendCommand_(tid, t.command);
      if (res.ok) {
        sheet.getRange(i + 2, P_SENT).setValue('отправлено ' +
          Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'dd.MM HH:mm') + ' — ' + t.command);
        done[key(tid, t.command)] = true;
        sent++;
      } else {
        sheet.getRange(i + 2, P_SENT).setValue('ошибка ' + (tries + 1) + '/3: ' + res.error);
      }
    });
  } finally {
    SpreadsheetApp.flush();
    lock.releaseLock();
  }
  if (sent) writeLog_(null, 'BOT', { status: 'access_sent', count: sent });
  return sent;
}

function puzzleSendCommand_(tid, command) {
  const url = 'https://api.puzzlebot.top/?token=' + encodeURIComponent(PUZZLEBOT_TOKEN) +
    '&method=sendCommand&command_name=' + encodeURIComponent(command) +
    '&platform_chat_id=' + encodeURIComponent(tid) + '&platform=tg';
  try {
    const res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
    const text = res.getContentText();
    let data = {};
    try { data = JSON.parse(text); } catch (e) { /* не JSON */ }
    if (res.getResponseCode() === 200 && data.code != null && Number(data.code) === 0) return { ok: true };
    return { ok: false, error: String(data.description || text).slice(0, 150) };
  } catch (err) {
    return { ok: false, error: 'Ошибка соединения с PuzzleBot' };
  }
}

function updatePayColumn_() {
  const reg = book_().getSheetByName(REG_SHEET);
  if (reg.getLastRow() < 2) return;
  const emails = new Set();
  const tags = new Set();
  for (const row of lavaSheet_().getDataRange().getValues().slice(1)) {
    if (row[L_STATUS-1] !== PAID || !tariffByName_(row[L_TARIFF-1])) continue;
    if (row[1]) emails.add(normEmail_(row[1]));
    const tag = normTag_(row[L_TG-1]);
    if (tag) tags.add(tag);
  }
  const rows = reg.getRange(2,1,reg.getLastRow()-1,REG_PAY_COL).getValues();
  const values = rows.map(row => {
    const email = normEmail_(row[REG_EMAIL_COL-1]);
    const tag = normTag_(row[1]);
    if (!email && !tag) return [''];
    return [emails.has(email) || tags.has(tag) ? PAY_YES : PAY_NO];
  });
  if (rows.some((r,i) => r[REG_PAY_COL-1] !== values[i][0])) {
    reg.getRange(2,REG_PAY_COL,values.length,1).setValues(values);
  }
}

/** Тег Telegram в одном виде: без @, без HTML-ссылки, строчными. «test» не считаем тегом. */
function normTag_(v) {
  const t = String(v || '').replace(/<[^>]*>/g, '').replace(/^@/, '').trim().toLowerCase();
  return t && t !== 'test' ? t : '';
}


// ---------------------------------------------------------------- уведомления (вебхук) Lava — необязательно

function handle_(e) {
  if (!e || !e.parameter || !SECRET || e.parameter.key !== SECRET) {
    return { status: 'forbidden', reason: 'нет ключа или ключ не совпадает с SECRET' };
  }
  let p;
  try {
    p = JSON.parse(e.postData.contents);
  } catch (err) {
    return { status: 'ignored', reason: 'not json' };
  }
  const event = p.eventType || p.event_type || '';
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    if (event === 'payment.success' || event === 'subscription.recurring.payment.success') return savePayment_(p);
    if (event === 'refund.success') return markRefund_(p);
    return { status: 'ignored', event: event };
  } finally {
    SpreadsheetApp.flush();
    lock.releaseLock();
  }
}


function savePayment_(p) {
  const id = String(p.contractId || '');
  if (!id) return {status:'ignored'};
  const sheet = lavaSheet_();
  const pay = paySheet_();
  const rows = pay.getDataRange().getValues();
  const row = rows.findIndex((r,i) => i > 0 && String(r[6]) === id);
  const r = rows[row];
  const t = tariffByOffer_(r ? r[3] : p.offer && p.offer.id);
  if (!t) return {status:'ignored'};
  const email = normEmail_(r ? r[2] : p.buyer && p.buyer.email);
  const amount = p.amount == null ? (r && r[4]) : p.amount;
  const currency = String(p.currency || (r && r[5]) || '').toUpperCase();
  if (!email || amount == null || amount === '' || !Number.isFinite(Number(amount)) || !currency) return {status:'incomplete'};
  const found = sheet.getDataRange().getValues().find((v,i) => i > 0 && String(v[L_ID-1]) === id);
  if (!found) sheet.appendRow([new Date(),textCell_(email),Number(amount),currency,PAID,r ? textCell_(r[1]) : '',id,t.name]);
  if (r) pay.getRange(row+1,8).setValue(found && found[L_STATUS-1] === REFUNDED ? 'возврат' : 'оплачен');
  return {status:found ? 'duplicate' : 'saved'};
}
function markRefund_(p) {
  const d = p.data || {};
  const t = tariffByOffer_(d.product && d.product.tier_id);
  if (!t) return {status:'ignored'};
  const email = normEmail_(d.customer_email);
  const currency = String(d.currency || '').toUpperCase();
  const sheet = lavaSheet_();
  const matches = sheet.getDataRange().getValues().map((r,i)=>({r,i})).filter(x =>
    x.i > 0 && normEmail_(x.r[1]) === email && tariffByName_(x.r[7]) === t &&
    String(x.r[3]) === currency && Number(x.r[2]) === Number(d.amount));
  if (d.refund_type !== 'full' || matches.length !== 1) return {status:'refund_review',id:d.refund_id};
  const payment = matches[0];
  const pay = paySheet_();
  const i = pay.getDataRange().getValues().findIndex((r,i)=>i>0 && String(r[6])===String(payment.r[6]));
  if (i>0) pay.getRange(i+1,8).setValue('возврат');
  sheet.getRange(payment.i+1,L_STATUS).setValue(REFUNDED);
  return {status:'refunded',id:d.refund_id};
}
function lavaOffers_() {
  const out = [];
  let url = 'https://gate.lava.top/api/v2/products?feedVisibility=ALL';
  for (let i = 0; url && i < 20; i++) {
    const data = lavaGet_(url);
    (data.items || []).forEach(function (it) {
      const d = it.data || it;
      (d.offers || []).forEach(function (o) {
        out.push({
          productId: d.id, title: d.title || '', offerId: o.id, offerName: o.name || '',
          prices: (o.prices || []).filter(function (x) { return x.currency; })
            .map(function (x) { return { currency: String(x.currency).toUpperCase(), amount: x.amount }; }),
        });
      });
    });
    url = data.nextPage || null;
    if (url && !String(url).startsWith('https://gate.lava.top/')) throw new Error('Некорректная ссылка каталога Lava.');
  }
  return out;
}

/** Цены оффера в разных валютах: [{currency, amount}]. Кэш на 10 минут. */
function offerPrices_(offerId) {
  const hit = CacheService.getScriptCache().get('prices_' + offerId);
  if (hit) {
    const prices = JSON.parse(hit);
    if (prices.some(p => p.currency === 'RUB' && Number(p.amount) === Number(tariffByOffer_(offerId).name))) return prices;
  }
  let prices = [];
  try {
    prices = refreshPrices_()[offerId] || [];
  } catch (err) {
    writeLog_(null, 'PAY', { status: 'prices_error', error: String(err.message || err) });
  }
  if (!prices.some(p => p.currency === 'RUB' && Number(p.amount) === Number(tariffByOffer_(offerId).name))) return [];
  return prices;
}

/**
 * Загрузить из Lava цены всех тарифов и сохранить в кэш на 6 часов. Вызывается по расписанию раз в
 * PRICES_REFRESH_EVERY, поэтому страница оплаты получает цены из кэша мгновенно, не дожидаясь Lava.
 * Возвращает { offerId: [{currency, amount}] }.
 */
function refreshPrices_() {
  const cache = CacheService.getScriptCache();
  const out = {};
  lavaOffers_().forEach(function (o) {
    const tariff = tariffByOffer_(o.offerId);
    if (!tariff || !o.prices.some(p => p.currency === 'RUB' && Number(p.amount) === Number(tariff.name))) return;
    out[o.offerId] = o.prices;
    cache.put('prices_' + o.offerId, JSON.stringify(o.prices), 21600);
  });
  return out;
}

function lavaGet_(url) {
  const res = UrlFetchApp.fetch(url, {
    headers: { 'X-Api-Key': LAVA_API_KEY, Accept: 'application/json' },
    muteHttpExceptions: true,
  });
  const code = res.getResponseCode();
  if (code === 401 || code === 403) {
    throw new Error('Lava не приняла API-ключ (код ' + code + '). Проверьте LAVA_API_KEY.');
  }
  if (code !== 200) {
    throw new Error('Lava ответила кодом ' + code + ': ' + res.getContentText().slice(0, 300));
  }
  return JSON.parse(res.getContentText());
}


function lavaSheet_() {
  const ss = book_();
  let sheet = ss.getSheetByName(LAVA_SHEET);
  if (!sheet) sheet = ss.insertSheet(LAVA_SHEET);
  if (sheet.getRange(1, LAVA_HEADER.length).getValue() !== LAVA_HEADER[LAVA_HEADER.length - 1]) {
    sheet.getRange(1, 1, 1, LAVA_HEADER.length).setValues([LAVA_HEADER]).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function paySheet_() {
  const ss = book_();
  let sheet = ss.getSheetByName(PAY_SHEET);
  if (!sheet) {
    sheet = ss.insertSheet(PAY_SHEET);
    sheet.appendRow(PAY_HEADER);
    sheet.setFrozenRows(1);
    sheet.getRange('1:1').setFontWeight('bold');
  } else if (sheet.getRange(1, PAY_HEADER.length).getValue() !== PAY_HEADER[PAY_HEADER.length - 1]) {
    // Лист создан прошлой версией скрипта — дописываем новые колонки в шапку
    sheet.getRange(1, 1, 1, PAY_HEADER.length).setValues([PAY_HEADER]).setFontWeight('bold');
  }
  return sheet;
}

function writeLog_(e, method, result) {
  try {
    const ss = book_();
    let log = ss.getSheetByName(LOG_SHEET);
    if (!log) {
      log = ss.insertSheet(LOG_SHEET);
      log.appendRow(['Время', 'Метод', 'Ключ верный', 'Ответ скрипта', 'Что прислали (начало)']);
      log.setFrozenRows(1);
      log.getRange('1:1').setFontWeight('bold');
    }
    const keyOk = !!(SECRET && e && e.parameter && e.parameter.key === SECRET);
    const body = (result.status === 'refund_review' && e && e.postData && e.postData.contents) || '';
    log.appendRow([new Date(), method, keyOk ? 'да' : 'нет', JSON.stringify(result), "'" + body.slice(0, 1500)]);
  } catch (err) {
    // журнал не должен мешать записи оплаты
  }
}

function normEmail_(v) {
  return String(v || '').trim().toLowerCase();
}

function reply_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function textCell_(value) {
  const text = String(value || '');
  return /^[=+@-]/.test(text) ? "'" + text : text;
}

// Страница оплаты в этом же файле.
const CHECKOUT_HTML = String.raw`<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<base target="_top"><title>Голубой огонёк · Оплата</title>
<style>
  :root { --fg:#213e68; --muted:#666; --line:#ddd; --bg:#fff; --err-bg:#fdecec; --err:#a11; --ok:#2a9d74; }
  * { box-sizing: border-box; }
  body { margin:0; font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif; background:var(--bg); color:var(--fg); }
  .box { max-width:420px; margin:0 auto; padding:32px 16px 40px; }
  h1 { font-size:22px; margin:0 0 6px; }
  .mail { color:var(--muted); font-size:15px; margin:0 0 24px; word-break:break-all; }
  .lbl { font-size:15px; color:#444; margin:0 0 8px; }
  .opts { display:flex; gap:8px; flex-wrap:wrap; margin-bottom:22px; min-height:54px; }
  .opt { flex:1; min-width:90px; }
  .opt input { position:absolute; opacity:0; pointer-events:none; }
  .opt span { display:block; text-align:center; padding:14px 8px; border:1.5px solid var(--line); border-radius:12px; font-size:17px; cursor:pointer; }
  .opt input:checked + span { border-color:var(--fg); background:var(--fg); color:#fff; }
  .skel { flex:1; height:54px; border-radius:12px; background:#f2f2f2; }
  .opts.small .opt span { font-size:16px; padding:12px 8px; }
  input[type=text] { width:100%; padding:14px; border:1.5px solid var(--line); border-radius:12px; font-size:17px; text-transform:uppercase; margin-bottom:22px; }
  button, .btn { display:block; width:100%; padding:16px; border:0; border-radius:14px; background:var(--fg); color:#fff; font-size:18px; cursor:pointer; text-align:center; text-decoration:none; }
  button:disabled { opacity:.6; cursor:default; }
  .err { background:var(--err-bg); color:var(--err); padding:12px; border-radius:10px; margin-bottom:18px; font-size:15px; }
  .center { text-align:center; padding-top:40px; }
  .check { width:72px; height:72px; border-radius:50%; border:3px solid var(--ok); color:var(--ok); font-size:38px; line-height:66px; margin:0 auto 18px; }
  .note { color:var(--muted); font-size:15px; margin:14px 0 26px; }
  #done .note { margin:0 0 12px; line-height:1.5; }
  #done .thanks { font-size:18px; color:var(--fg); margin:6px 0 16px; }
  #done .msg { font-size:16px; color:var(--fg); word-break:break-word; }
  #done .small { font-size:14px; margin-top:22px; }
  [hidden] { display:none !important; }
</style>
</head><body><main class="box">
<h1>Голубой огонёк</h1>
<p class="mail" id="mail"></p>
<p role="status" id="status">Загружаем тариф…</p>
<form id="pay" hidden>
  <p class="lbl">Валюта</p><div id="opts" class="opts"></div>
  <p class="lbl">Способ оплаты</p><div id="methods" class="opts small"></div>
  <label for="promo">Промокод (если есть)</label>
  <input type="text" id="promo" maxlength="36" autocomplete="off">
  <button type="submit" id="go">Создать счёт</button>
</form>
<a id="payment" class="btn" hidden>Перейти к оплате</a>
<p><a href="https://t.me/deepmindco_bot">Вернуться в бот</a></p>
</main><script>
const SIGNS = { RUB:'₽', EUR:'€', USD:'$' };
const wantCur = 'RUB';
function $(id) { return document.getElementById(id); }
function ask(p) {
  return new Promise((resolve,reject) => google.script.run.withSuccessHandler(resolve)
    .withFailureHandler(reject).checkoutApi(p));
}
async function start(loc) {
  const p = loc.parameter;
  const email = (p.email || '').replace(/ /g,'+').trim();
  const order = {email,uid:p.uid || '',tid:p.tid || '',tariff:p.tariff || '',offer:p.offer || ''};
  $('mail').textContent = [p.tariff ? 'Тариф ' + p.tariff + ' ₽' : '', email].filter(Boolean).join(' · ');
  if (!email || !/^\d{3,15}$/.test(order.tid)) {
    $('status').textContent = 'Откройте кнопку тарифа в боте после регистрации.'; return;
  }
  if (p.done) {
    const check = await ask({...order, api:'check'});
    $('status').textContent = check.paid ? 'Оплата подтверждена. Доступ придёт в бот.' :
      'Ожидаем подтверждения от Lava. Статус обновится в боте.';
    return;
  }
  const d = await ask({...order,api:'prices'});
  if (!d.ok || !d.prices.length) {
    $('status').textContent = d.message || 'Продажи этого тарифа пока недоступны.'; return;
  }
  renderPrices(d.prices);
  $('status').textContent = p.failed ? 'Оплата не прошла. Можно выбрать другой способ и повторить.' : '';
  $('pay').hidden = false;
  $('pay').onsubmit = async ev => {
    ev.preventDefault(); $('go').disabled = true; $('status').textContent = 'Создаём счёт…';
    try {
      const form = new FormData(ev.target);
      const inv = await ask({...order,api:'invoice',cur:form.get('cur'),method:form.get('method'),promo:$('promo').value.trim()});
      if (!inv.ok) { $('status').textContent = inv.message || 'Попробуйте ещё раз.'; return; }
      $('payment').href = inv.paymentUrl;
      $('payment').hidden = false;
      $('pay').hidden = true;
      $('status').textContent = 'Счёт готов.';
    } catch (_) { $('status').textContent = 'Нет связи. Попробуйте ещё раз.'; }
    finally { $('go').disabled = false; }
  };
}
google.script.url.getLocation(loc => start(loc).catch(() => {
  $('status').textContent = 'Не удалось загрузить оплату. Откройте ссылку ещё раз.';
}));
function renderPrices(prices) {
  var checked = (document.querySelector('input[name=cur]:checked') || {}).value || wantCur;
  if (!prices.some(function (p) { return p.currency === checked; })) checked = prices[0].currency;
  var box = $('opts');
  box.innerHTML = '';
  prices.forEach(function (p) {
    var label = document.createElement('label');
    label.className = 'opt';
    var input = document.createElement('input');
    input.type = 'radio'; input.name = 'cur'; input.value = p.currency; input.checked = p.currency === checked;
    var span = document.createElement('span');
    var sum = p.amount != null && p.amount !== '' ? Number(p.amount).toLocaleString('ru-RU') + ' ' : '';
    span.textContent = sum + (SIGNS[p.currency] || p.currency);
    label.appendChild(input); label.appendChild(span); box.appendChild(label);
    input.addEventListener('change', renderMethods);
  });
  renderMethods();
}

function renderMethods() {
  // Способы оплаты для выбранной валюты: '' — карта, SBP — СБП (рубли), PAYPAL — PayPal (доллары и евро)
  var METHODS = {
    RUB: [['', 'Картой'], ['SBP', 'СБП']],
    USD: [['', 'Картой'], ['PAYPAL', 'PayPal']],
    EUR: [['', 'Картой'], ['PAYPAL', 'PayPal']]
  };
  var cur = (document.querySelector('input[name=cur]:checked') || {}).value || 'RUB';
  var list = METHODS[cur] || [['', 'Картой']];
  var was = (document.querySelector('input[name=method]:checked') || {}).value || '';
  if (!list.some(function (m) { return m[0] === was; })) was = '';
  var box = $('methods');
  box.innerHTML = '';
  list.forEach(function (m) {
    var label = document.createElement('label');
    label.className = 'opt';
    var input = document.createElement('input');
    input.type = 'radio'; input.name = 'method'; input.value = m[0]; input.checked = m[0] === was;
    var span = document.createElement('span');
    span.textContent = m[1];
    label.appendChild(input); label.appendChild(span); box.appendChild(label);
  });
}

</script></body></html>`;
