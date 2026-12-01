/**
 * จดไว้ (jodwai) — เซิร์ฟเวอร์ซิงค์โน้ต + เตือนผ่าน LINE
 * ------------------------------------------------------------
 * - เก็บโน้ตเป็นไฟล์ JSON ในโฟลเดอร์ "jodwai-sync" ใน Google Drive ของคุณ
 * - ส่งเตือนเข้า LINE ตามเวลาที่ตั้งในโน้ต (ตรวจทุก 5 นาที)
 * - ส่งข้อความหา LINE OA = จดโน้ตใหม่ทันที
 * - ทุกเช้า 8 โมง ส่ง "วันนี้ในอดีต" ของโน้ตความทรงจำเข้า LINE
 * - สร้างนัดใน Google Calendar ให้โน้ตที่ตั้งเตือน (มือถือเด้งเตือนผ่านแอป Calendar)
 *   และนัดรายปี "วันนี้ในอดีต" ให้โน้ตความทรงจำ
 *
 * วิธีติดตั้งดูใน README ของ repo (หัวข้อ "ซิงค์ข้ามเครื่อง + เตือนผ่าน LINE")
 */

// ===== ตั้งค่า =====
// ใส่ Channel access token (long-lived) จาก LINE Developers ถ้าต้องการเตือนผ่าน LINE (เว้นว่างได้)
const LINE_CHANNEL_ACCESS_TOKEN = '';
// ลิงก์แอป (ใช้ในข้อความเตือน ให้กดเปิดโน้ตได้)
const APP_URL = 'https://focus2541.github.io/jodwai/';
const FOLDER_NAME = 'jodwai-sync';

// ===== Google Calendar =====
const USE_CALENDAR = true;           // false = ไม่ยุ่งกับปฏิทิน
const CALENDAR_NAME = '';            // '' = ปฏิทินหลัก, หรือใส่ชื่อ เช่น 'จดไว้' เพื่อแยกปฏิทิน (ต้องเปิดซิงค์ปฏิทินนั้นในแอป Calendar ด้วย)
const MEMORY_YEARLY_EVENT = true;    // สร้างนัดรายปี 08:00 "✨ วันนี้ในอดีต" ให้โน้ตความทรงจำ

/** รันครั้งแรกครั้งเดียว: สร้าง TOKEN, โฟลเดอร์ และตัวตั้งเวลาตรวจเตือน */
function setup() {
  const props = PropertiesService.getScriptProperties();
  let token = props.getProperty('TOKEN');
  if (!token) {
    token = Utilities.getUuid().replace(/-/g, '');
    props.setProperty('TOKEN', token);
  }
  getFolder_();
  ScriptApp.getProjectTriggers()
    .filter(function (t) { return t.getHandlerFunction() === 'checkReminders'; })
    .forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('checkReminders').timeBased().everyMinutes(5).create();
  ScriptApp.getProjectTriggers()
    .filter(function (t) { return t.getHandlerFunction() === 'dailyMemories'; })
    .forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('dailyMemories').timeBased().everyDays(1).atHour(8).inTimezone('Asia/Bangkok').create();
  try { UrlFetchApp.fetch('https://api.line.me', { muteHttpExceptions: true }); } catch (e) {} // ขอสิทธิ์ต่อเน็ตไว้ก่อน
  if (USE_CALENDAR) { Logger.log('ปฏิทินที่ใช้: ' + getCalendar_().getName()); props.deleteProperty('CAL_ERROR'); }
  Logger.log('✅ ติดตั้งเสร็จ');
  Logger.log('TOKEN สำหรับใส่ในแอป: ' + token);
}

/** ดู TOKEN อีกครั้ง (ถ้าลืม) */
function showToken() {
  Logger.log('TOKEN: ' + PropertiesService.getScriptProperties().getProperty('TOKEN'));
}

/** ออก TOKEN ใหม่ (ถ้าสงสัยว่ารั่ว) — ต้องใส่ TOKEN ใหม่ในแอปทุกเครื่อง */
function resetToken() {
  const token = Utilities.getUuid().replace(/-/g, '');
  PropertiesService.getScriptProperties().setProperty('TOKEN', token);
  Logger.log('TOKEN ใหม่: ' + token);
}

/** ยกเลิกการผูก LINE (ให้ส่งข้อความหา OA ใหม่เพื่อผูกบัญชีอื่น) */
function resetLineUser() {
  PropertiesService.getScriptProperties().deleteProperty('LINE_USER_ID');
  Logger.log('ลบการผูก LINE แล้ว — ส่งข้อความหา OA อีกครั้งเพื่อผูกใหม่');
}

function doGet() {
  return ContentService.createTextOutput('จดไว้ sync server พร้อมใช้งาน ✅');
}

function doPost(e) {
  let req;
  try { req = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, error: 'ข้อมูลไม่ถูกต้อง' }); }

  // Webhook จาก LINE
  if (req && req.events) { handleLineWebhook_(req); return json_({ ok: true }); }

  const props = PropertiesService.getScriptProperties();
  if (!req.token || req.token !== props.getProperty('TOKEN')) return json_({ ok: false, error: 'TOKEN ไม่ถูกต้อง' });

  try {
    if (req.action === 'ping') return json_({ ok: true, lineReady: lineReady_(), calendarReady: calendarReady_(), calendarError: props.getProperty('CAL_ERROR') || '' });
    if (req.action === 'sync') return json_(sync_(req));
    if (req.action === 'testLine') {
      if (!lineReady_()) return json_({ ok: false, error: 'ยังไม่ได้ตั้งค่า LINE (ใส่ token แล้วส่งข้อความหา OA ก่อน)' });
      pushLine_('🔔 ทดสอบจาก จดไว้ — การแจ้งเตือนทำงานปกติ ✅');
      return json_({ ok: true });
    }
    return json_({ ok: false, error: 'ไม่รู้จักคำสั่ง' });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  }
}

/* ================= ซิงค์ ================= */
function sync_(req) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const props = PropertiesService.getScriptProperties();
    const folder = getFolder_();
    const serverTime = new Date();
    const out = {};
    const written = {};

    (req.changes || []).forEach(function (n) {
      if (!n || !n.id) return;
      const name = n.id + '.json';
      const it = folder.getFilesByName(name);
      if (it.hasNext()) {
        const f = it.next();
        const serverUpdated = Number(f.getDescription() || 0);
        if ((n.updatedAt || 0) >= serverUpdated) {
          f.setContent(JSON.stringify(n));
          f.setDescription(String(n.updatedAt || 0));
          written[n.id] = n.updatedAt;
          updateReminder_(props, n); updateMemory_(props, n); syncCalendar_(props, n);
        } else {
          out[n.id] = JSON.parse(f.getBlob().getDataAsString('UTF-8')); // เซิร์ฟเวอร์ใหม่กว่า ส่งกลับไป
        }
      } else {
        const f = folder.createFile(name, JSON.stringify(n), 'application/json');
        f.setDescription(String(n.updatedAt || 0));
        written[n.id] = n.updatedAt;
        updateReminder_(props, n); updateMemory_(props, n); syncCalendar_(props, n);
      }
    });

    // ส่งโน้ตที่เปลี่ยนตั้งแต่ซิงค์ครั้งก่อนกลับไป (เผื่อเวลา 3 นาที)
    let files;
    if (req.since) {
      const since = new Date(new Date(req.since).getTime() - 3 * 60 * 1000);
      files = folder.searchFiles("modifiedDate > '" + Utilities.formatDate(since, 'UTC', "yyyy-MM-dd'T'HH:mm:ss") + "'");
    } else {
      files = folder.getFiles();
    }
    while (files.hasNext()) {
      const f = files.next();
      const id = f.getName().replace(/\.json$/, '');
      if (written[id] !== undefined && String(written[id]) === f.getDescription()) continue;
      try { out[id] = JSON.parse(f.getBlob().getDataAsString('UTF-8')); } catch (e) {}
    }

    // PIN (เก็บแค่ salt + ค่าตรวจสอบ ไม่เก็บ PIN จริง)
    const meta = req.meta;
    if (meta && meta.force) {
      if (meta.pinSalt) { props.setProperty('PIN_SALT', meta.pinSalt); props.setProperty('PIN_CHECK', JSON.stringify(meta.pinCheck)); }
      else { props.deleteProperty('PIN_SALT'); props.deleteProperty('PIN_CHECK'); }
    } else if (meta && meta.pinSalt && !props.getProperty('PIN_SALT')) {
      props.setProperty('PIN_SALT', meta.pinSalt); props.setProperty('PIN_CHECK', JSON.stringify(meta.pinCheck));
    }
    const salt = props.getProperty('PIN_SALT');

    return {
      ok: true,
      serverTime: serverTime.toISOString(),
      notes: Object.keys(out).map(function (k) { return out[k]; }),
      meta: salt ? { pinSalt: salt, pinCheck: JSON.parse(props.getProperty('PIN_CHECK') || 'null') } : null,
      lineReady: lineReady_(),
      calendarReady: calendarReady_(),
      calendarError: props.getProperty('CAL_ERROR') || ''
    };
  } finally {
    lock.releaseLock();
  }
}

function updateReminder_(props, n) {
  const key = 'R_' + n.id;
  if (n.reminderAt && !n.reminderDone && !n.deletedAt && !n.purged) {
    const title = n.locked ? '🔒 โน้ตล็อก' : String(n.title || (n.body || '').split('\n').filter(function (l) { return l.trim(); })[0] || 'โน้ต').slice(0, 120);
    props.setProperty(key, JSON.stringify({ at: n.reminderAt, title: title }));
  } else {
    props.deleteProperty(key);
  }
}

function updateMemory_(props, n) {
  const key = 'M_' + n.id;
  if (n.memory && n.memory.date && !n.deletedAt && !n.purged && !n.isTemplate) {
    const title = n.locked ? '🔒 ความทรงจำที่ล็อกไว้' : String(n.title || (n.body || '').split('\n').filter(function (l) { return l.trim(); })[0] || 'ความทรงจำ').replace(/^#+\s*/, '').slice(0, 120);
    props.setProperty(key, JSON.stringify({ date: n.memory.date, mood: n.memory.mood || '', title: title }));
  } else {
    props.deleteProperty(key);
  }
}

/* ================= วันนี้ในอดีต (ตัวตั้งเวลาเรียกทุกเช้า 8 โมง) ================= */
function dailyMemories() {
  if (!lineReady_()) return;
  const all = PropertiesService.getScriptProperties().getProperties();
  const now = new Date();
  const md = Utilities.formatDate(now, 'Asia/Bangkok', 'MM-dd');
  const year = Number(Utilities.formatDate(now, 'Asia/Bangkok', 'yyyy'));
  const hits = [];
  Object.keys(all).forEach(function (k) {
    if (k.indexOf('M_') !== 0) return;
    let m; try { m = JSON.parse(all[k]); } catch (e) { return; }
    const p = String(m.date).split('-');
    if (p.length === 3 && p[1] + '-' + p[2] === md && Number(p[0]) < year) {
      hits.push({ id: k.slice(2), mood: m.mood, title: m.title, years: year - Number(p[0]) });
    }
  });
  if (!hits.length) return;
  hits.sort(function (a, b) { return b.years - a.years; });
  pushLine_('✨ วันนี้ในอดีต\n\n' + hits.map(function (h) {
    return (h.mood ? h.mood + ' ' : '') + h.title + ' (' + h.years + ' ปีที่แล้ว)\n' + APP_URL + '?note=' + encodeURIComponent(h.id);
  }).join('\n\n'));
}

/* ================= เตือน (ตัวตั้งเวลาเรียกทุก 5 นาที) ================= */
function checkReminders() {
  const line = lineReady_();
  if (!line && !USE_CALENDAR) return;
  const props = PropertiesService.getScriptProperties();
  const all = props.getProperties();
  const now = Date.now();
  Object.keys(all).forEach(function (k) {
    if (k.indexOf('R_') !== 0) return;
    let r;
    try { r = JSON.parse(all[k]); } catch (e) { props.deleteProperty(k); return; }
    if (r.at > now) return;
    const id = k.slice(2);
    const when = Utilities.formatDate(new Date(r.at), 'Asia/Bangkok', 'd/M HH:mm');
    try {
      if (line) pushLine_('⏰ เตือนจาก จดไว้ (' + when + ')\n\n' + r.title + '\n\nเปิดโน้ต: ' + APP_URL + '?note=' + encodeURIComponent(id));
      props.deleteProperty(k);
      markReminderDone_(id);
    } catch (e) {
      Logger.log('ส่งเตือนไม่สำเร็จ: ' + e);
    }
  });
}

function markReminderDone_(id) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const it = getFolder_().getFilesByName(id + '.json');
    if (!it.hasNext()) return;
    const f = it.next();
    const n = JSON.parse(f.getBlob().getDataAsString('UTF-8'));
    n.reminderDone = true;
    n.updatedAt = Date.now();
    f.setContent(JSON.stringify(n));
    f.setDescription(String(n.updatedAt));
  } finally {
    lock.releaseLock();
  }
}

/* ================= Google Calendar ================= */
function calendarReady_() {
  return USE_CALENDAR && !PropertiesService.getScriptProperties().getProperty('CAL_ERROR');
}

function getCalendar_() {
  if (!CALENDAR_NAME) return CalendarApp.getDefaultCalendar();
  const cs = CalendarApp.getCalendarsByName(CALENDAR_NAME);
  return cs.length ? cs[0] : CalendarApp.createCalendar(CALENDAR_NAME);
}

function noteTitle_(n, lockedLabel) {
  if (n.locked) return lockedLabel;
  return String(n.title || (n.body || '').split('\n').filter(function (l) { return l.trim(); })[0] || 'โน้ต').replace(/^#+\s*/, '').slice(0, 120);
}

/** สร้าง/แก้/ลบ นัดในปฏิทินให้ตรงกับโน้ต */
function syncCalendar_(props, n) {
  if (!USE_CALENDAR) return;
  try {
    const cal = getCalendar_();
    const link = APP_URL + '?note=' + encodeURIComponent(n.id);
    const gone = n.deletedAt || n.purged;

    // 1) นัดเตือน
    const rKey = 'E_' + n.id;
    const rOld = JSON.parse(props.getProperty(rKey) || 'null');
    const rWant = (n.reminderAt && !gone) ? { at: n.reminderAt, title: '⏰ ' + noteTitle_(n, '🔒 โน้ตล็อก') } : null;
    if (!rWant) {
      if (rOld) {
        if (rOld.at > Date.now()) { const ev = cal.getEventById(rOld.eventId); if (ev) ev.deleteEvent(); }
        props.deleteProperty(rKey);
      }
    } else if (!rOld || rOld.at !== rWant.at || rOld.title !== rWant.title) {
      let ev = rOld ? cal.getEventById(rOld.eventId) : null;
      if (ev) {
        ev.setTime(new Date(rWant.at), new Date(rWant.at + 15 * 60000));
        ev.setTitle(rWant.title);
      } else if (rWant.at > Date.now() - 60000) {
        ev = cal.createEvent(rWant.title, new Date(rWant.at), new Date(rWant.at + 15 * 60000), { description: 'เตือนจากแอป จดไว้\nเปิดโน้ต: ' + link });
      }
      if (ev) {
        ev.removeAllReminders(); ev.addPopupReminder(0);
        props.setProperty(rKey, JSON.stringify({ eventId: ev.getId(), at: rWant.at, title: rWant.title }));
      }
    }

    // 2) นัดรายปี "วันนี้ในอดีต"
    if (MEMORY_YEARLY_EVENT) {
      const yKey = 'Y_' + n.id;
      const yOld = JSON.parse(props.getProperty(yKey) || 'null');
      const yWant = (n.memory && n.memory.date && !gone && !n.isTemplate)
        ? { date: n.memory.date, title: '✨ วันนี้ในอดีต: ' + (n.memory.mood ? n.memory.mood + ' ' : '') + noteTitle_(n, '🔒 ความทรงจำที่ล็อกไว้') } : null;
      if (yOld && (!yWant || yOld.date !== yWant.date || yOld.title !== yWant.title)) {
        try { const sr = cal.getEventSeriesById(yOld.seriesId); if (sr) sr.deleteEventSeries(); } catch (e) {}
        props.deleteProperty(yKey);
      }
      if (yWant && (!yOld || yOld.date !== yWant.date || yOld.title !== yWant.title)) {
        const p = yWant.date.split('-').map(Number);
        const start = new Date(p[0] + 1, p[1] - 1, p[2], 8, 0, 0); // เริ่มปีถัดไป 08:00
        const sr = cal.createEventSeries(yWant.title, start, new Date(start.getTime() + 15 * 60000),
          CalendarApp.newRecurrence().addYearlyRule(), { description: 'ความทรงจำจากแอป จดไว้ (' + yWant.date + ')\nเปิดโน้ต: ' + link });
        sr.removeAllReminders(); sr.addPopupReminder(0);
        props.setProperty(yKey, JSON.stringify({ seriesId: sr.getId(), date: yWant.date, title: yWant.title }));
      }
    }
    props.deleteProperty('CAL_ERROR');
  } catch (e) {
    props.setProperty('CAL_ERROR', String(e && e.message || e).slice(0, 200));
    Logger.log('Calendar error: ' + e);
  }
}

/** รันเองครั้งเดียว ถ้ามีโน้ตที่ตั้งเตือน/ความทรงจำไว้ก่อนเปิดใช้ปฏิทิน */
function rebuildCalendar() {
  const props = PropertiesService.getScriptProperties();
  props.deleteProperty('CAL_ERROR');
  const files = getFolder_().getFiles();
  let count = 0;
  while (files.hasNext()) {
    try { syncCalendar_(props, JSON.parse(files.next().getBlob().getDataAsString('UTF-8'))); count++; } catch (e) {}
  }
  Logger.log('ตรวจโน้ต ' + count + ' อัน' + (props.getProperty('CAL_ERROR') ? ' · ผิดพลาด: ' + props.getProperty('CAL_ERROR') : ' · เรียบร้อย'));
}

/* ================= LINE ================= */
function lineReady_() {
  return !!(LINE_CHANNEL_ACCESS_TOKEN && PropertiesService.getScriptProperties().getProperty('LINE_USER_ID'));
}

function pushLine_(text) {
  const to = PropertiesService.getScriptProperties().getProperty('LINE_USER_ID');
  const res = UrlFetchApp.fetch('https://api.line.me/v2/bot/message/push', {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + LINE_CHANNEL_ACCESS_TOKEN },
    payload: JSON.stringify({ to: to, messages: [{ type: 'text', text: text.slice(0, 4900) }] }),
    muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 200) throw new Error('LINE ' + res.getResponseCode() + ': ' + res.getContentText());
}

function replyLine_(replyToken, text) {
  if (!LINE_CHANNEL_ACCESS_TOKEN || !replyToken) return;
  UrlFetchApp.fetch('https://api.line.me/v2/bot/message/reply', {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + LINE_CHANNEL_ACCESS_TOKEN },
    payload: JSON.stringify({ replyToken: replyToken, messages: [{ type: 'text', text: text }] }),
    muteHttpExceptions: true
  });
}

/** รับข้อความจาก LINE: ครั้งแรก = ผูกบัญชี, ครั้งต่อไป = จดเป็นโน้ตใหม่ */
function handleLineWebhook_(req) {
  const props = PropertiesService.getScriptProperties();
  (req.events || []).forEach(function (ev) {
    const userId = ev.source && ev.source.userId;
    if (!userId) return;
    const owner = props.getProperty('LINE_USER_ID');
    if (!owner) {
      props.setProperty('LINE_USER_ID', userId);
      replyLine_(ev.replyToken, '✅ เชื่อม "จดไว้" กับ LINE นี้แล้ว\n\n• เตือนจากโน้ตจะส่งมาที่นี่\n• พิมพ์ข้อความส่งมา = จดเป็นโน้ตใหม่ทันที');
      return;
    }
    if (owner !== userId) return; // รับเฉพาะเจ้าของ
    if (ev.type === 'message' && ev.message && ev.message.type === 'text') {
      const text = String(ev.message.text || '').trim();
      if (!text) return;
      saveNoteFromLine_(text);
      replyLine_(ev.replyToken, '💡 จดไว้แล้ว\nเปิดแอปเพื่อดูโน้ต: ' + APP_URL);
    } else if (ev.type === 'message') {
      replyLine_(ev.replyToken, 'ตอนนี้จดผ่าน LINE ได้เฉพาะข้อความนะ 🙏');
    }
  });
}

function saveNoteFromLine_(text) {
  const now = Date.now();
  const id = now.toString(36) + Math.random().toString(36).slice(2, 8);
  const n = {
    id: id, title: '', body: text + '\n\n#จากLINE', images: [], pinned: false, color: '', isTemplate: false,
    locked: false, enc: null, reminderAt: null, reminderDone: false,
    createdAt: now, updatedAt: now, deletedAt: null, purged: false
  };
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const f = getFolder_().createFile(id + '.json', JSON.stringify(n), 'application/json');
    f.setDescription(String(now));
  } finally {
    lock.releaseLock();
  }
}

/* ================= ตัวช่วย ================= */
function getFolder_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('FOLDER_ID');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) {} }
  const it = DriveApp.getFoldersByName(FOLDER_NAME);
  const folder = it.hasNext() ? it.next() : DriveApp.createFolder(FOLDER_NAME);
  props.setProperty('FOLDER_ID', folder.getId());
  return folder;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
