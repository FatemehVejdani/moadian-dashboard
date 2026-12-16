window.LABELS = {
  title: "داشبورد ایجنت مودیان",
  roleAdmin: "مدیر",
  roleViewer: "مشاهده‌گر",
  startRun: "شروع اجرا",
  stopRun: "توقف اجرا",
  confirmStart: "با این کار ایجنت واقعاً وارد سامانه مودیان می‌شود. ادامه می‌دهید؟",
  confirmStop: "اجرای در حال انجام متوقف شود؟",
  live: "ایجنت هم‌اکنون در حال اجراست",
  ocrUp: "سرور OCR: روشن",
  ocrDown: "سرور OCR: خاموش",
  loadError: "خطا در دریافت اطلاعات: ",
  min: "دقیقه",
  sec: "ثانیه",
  yes: "بله",
  no: "خیر",
  close: "بستن",
  loading: "در حال بارگذاری...",
  showMore: "نمایش بیشتر",
  noMore: "همه موارد نمایش داده شد",
  login: {
    title: "ورود به داشبورد",
    user: "نام کاربری",
    pass: "رمز عبور",
    submit: "ورود",
    wrong: "نام کاربری یا رمز عبور درست نیست",
    wait: "تلاش‌های زیاد. یک دقیقه بعد دوباره امتحان کنید",
    logout: "خروج",
  },

  tabs: {
    overview: "خلاصه",
    activity: "اجرا",
    history: "تاریخچه ورود",
    records: "اطلاعات دریافت‌شده",
    records: "اطلاعات دریافت‌شده",
    files: "فایل‌ها",
    files: "فایل‌ها",
    captchas: "مجموعه کپچا",
    tech: "جزئیات فنی",
  },

  status: {
    success: "موفق",
    failed: "ناموفق",
    running: "در حال اجرا",
    stopped: "متوقف شد",
  },

  summary: {
    lastLogin: "آخرین ورود موفق",
    lastRun: "وضعیت آخرین اجرا",
    today: "اجراهای امروز",
    week: "اجراهای ۷ روز اخیر",
    pending: "رکوردهای ثبت‌نشده در شایگان",
    none: "هنوز ورود موفقی ثبت نشده",
    okOf: (ok, total) => `${ok} موفق از ${total}`,
  },

  records: {
    title: "اطلاعات دریافت‌شده",
    onlyPending: "فقط ثبت‌نشده‌ها",
    cols: ["فیلد", "مقدار", "زمان دریافت", "ثبت شد در شایگان"],
    empty: "هنوز رکوردی ثبت نشده است",
  },

  files: {
    title: "فایل‌های خروجی",
    kinds: {
      excel: "فایل اکسل",
      screenshot: "تصویر داشبورد مالیاتی",
      dump: "متن صفحه داشبورد مالیاتی",
    },
    filterAll: "همه",
    view: "مشاهده",
    download: "دانلود",
    run: "اجرای شماره",
    empty: "هنوز فایلی ساخته نشده است",
    truncated: "فقط بخشی از محتوا نمایش داده شده است",
    previewError: "نمایش فایل ممکن نشد: ",
    sheet: "شیت",
    inv: { "buy": "خرید", "sell-internal": "فروش داخلی", "sell-export": "فروش صادراتی" },
  },

  history: {
    title: "تاریخچه ورود",
    cols: ["شماره", "زمان شروع", "نتیجه", "مدت", "تعداد تلاش"],
    empty: "هنوز اجرایی ثبت نشده است",
  },

  activity: {
    title: "فعالیت ایجنت",
    showAll: "نمایش همه اجراها",
    filtered: n => `فقط اجرای شماره ${n}`,
    run: "اجرا",
    empty: "هنوز فعالیتی ثبت نشده است",
  },

  tech: {
    title: "جزئیات فنی",
    tabs: { steps: "گام‌های فنی", log: "لاگ کنسول" },
    cols: ["زمان", "گام", "جزئیات"],
    pick: "یک اجرا را از تاریخچه انتخاب کنید",
    noLog: "هنوز خروجی کنسولی وجود ندارد",
    noSteps: "گام فنی ثبت نشده است",
    error: "متن خطا: ",
  },

  captchas: {
    title: "مجموعه کپچا",
    stats: s => `کل: ${s.total} | دارای برچسب: ${s.labeled} | دستی: ${s.manual} | خودکار: ${s.auto}`,
    filterAll: "همه",
    filterLabeled: "دارای برچسب",
    filterUnlabeled: "بدون برچسب",
    exportCsv: "خروجی CSV",
    placeholder: "متن کپچا",
    save: "ذخیره برچسب",
    clear: "پاک کردن برچسب",
    saved: "ذخیره شد",
    ocrGuess: "حدس OCR",
    attempts: "تلاش‌ها",
    accepted: "پذیرفته شد",
    rejected: "رد شد",
    source: {
      login_accepted: "خودکار (ورود موفق)",
      manual: "دستی",
    },
    noLabel: "بدون برچسب",
    empty: "هنوز کپچایی ذخیره نشده است",
  },

  // Event code -> sentence. p = params object, nf = number formatter.
  events: {
    run_started: p => (p.source === "dashboard"
      ? "اجرای ایجنت شروع شد"
      : "اجرای ایجنت (دستی) شروع شد"),
    login_attempt: (p, nf) => `تلاش ${nf(p.n)} از حداکثر ${nf(p.max)} برای ورود به سامانه مودیان`,
    login_rejected: (p, nf) => `ورود در تلاش ${nf(p.n)} پذیرفته نشد، دوباره تلاش می‌شود`,
    login_success: (p, nf) => `ورود به سامانه مودیان موفق بود (پس از ${nf(p.attempts)} تلاش)`,
    page_reload: () => "صفحه ورود دوباره بارگذاری شد",
    cooldown: (p, nf) => `مکث ${nf(Math.round(p.seconds / 60))} دقیقه‌ای برای جلوگیری از قفل شدن حساب`,
    snapshot_saved: () => "اطلاعات داشبورد مالیاتی دریافت و ذخیره شد",
    run_succeeded: () => "اجرا با موفقیت تمام شد",
    run_failed: () => "اجرا ناموفق بود",
    run_stopped: () => "اجرا توسط مدیر متوقف شد",
    run_interrupted: () => "اجرا ناقص ماند",
  },
};
Object.assign(window.LABELS, {
  dash: {
    periods: [[1, "امروز"], [7, "۷ روز اخیر"], [30, "۳۰ روز اخیر"], [0, "همه"]],
    runs: "تعداد اجرا",
    rate: "نرخ موفقیت",
    avgAttempts: "میانگین تلاش تا ورود",
    avgDuration: "میانگین مدت ورود موفق",
    daily: "اجراها در طول زمان",
    attemptsDist: "تعداد تلاش تا ورود موفق",
    statusSplit: "وضعیت اجراها",
    recentFail: "آخرین اجراهای ناموفق",
    noFail: "اجرای ناموفقی وجود ندارد",
    noData: "داده‌ای وجود ندارد",
    ok: "موفق",
    bad: "ناموفق",
    stop: "متوقف‌شده / سایر",
  },
  feed: {
    all: "همه",
    keyOnly: "فقط رویدادهای مهم",
    hidden: n => `${n} رویداد جزئی پنهان است`,
    attempts: "تعداد تلاش",
  },
  cx: {
    resultAll: "همه نتیجه‌ها",
    ok: "قبول‌شده",
    bad: "ردشده",
    none: "بدون نتیجه",
    sourceAll: "همه منبع‌های برچسب",
    ocrAll: "درستی حدس OCR",
    ocrYes: "حدس OCR درست بود",
    ocrNo: "حدس OCR غلط بود",
    ocrOk: "حدس اول درست",
    ocrBad: "حدس اول غلط",
    config: "تنظیم OCR",
    exportTraining: "خروجی آموزش (فقط دارای برچسب)",
    exportAll: "خروجی کامل (همه کپچاها)",
  },
  dev: {
    raw: "JSON خام",
    older: "اجرای قدیمی‌تر",
    newer: "اجرای جدیدتر",
    copyReport: "کپی گزارش عیب‌یابی",
    copied: "کپی شد",
    filterSteps: "فیلتر مرحله‌ها...",
    filterLog: "جستجو در لاگ...",
    delta: "فاصله (ثانیه)",
    noMatch: "موردی پیدا نشد",
    status: "وضعیت",
    duration: "مدت",
    attempts: "تعداد تلاش",
    steps: "تعداد مرحله",
  },
});
(function () {
  const L = window.LABELS;
  const T = { "buy": "خرید", "sell-internal": "فروش داخلی", "sell-export": "فروش صادراتی" };
  const t = p => T[p.type] || "";

  L.flow = {
    title: "مسیر اجرای ایجنت",
    none: "هنوز اجرایی ثبت نشده است",
    running: "در حال اجرا",
    last: "آخرین اجرا",
    finished: "اجرا با موفقیت کامل شد",
    reading: "در حال خواندن از پایگاه داده",
    readFail: "خواندن ناموفق بود",
    rows: n => `${n} ردیف`,
    progress: (a, b) => `${a} از ${b} مرحله`,
    ph: {
      login: "ورود به سامانه",
      file: "ورود به پرونده",
      fetch: "دریافت صورتحساب‌ها",
      save: "ذخیره و نمایش",
    },
    st: {
      open: "باز کردن سایت مودیان",
      captcha: "خواندن کپچا",
      form: "پر کردن فرم ورود",
      login: "ثبت ورود",
      otp: "کد تأیید",
      file: "انتخاب پرونده مالیاتی",
      menu: "باز کردن منوی صورتحساب",
      buy_p: "باز کردن صفحه خرید",
      buy_x: "دانلود اکسل خرید",
      sin_p: "باز کردن صفحه فروش داخلی",
      sin_x: "دانلود اکسل فروش داخلی",
      sex_p: "باز کردن صفحه فروش صادراتی",
      sex_x: "دانلود اکسل فروش صادراتی",
      save: "ذخیره در پایگاه داده",
      refresh: "به‌روزرسانی صفحه اطلاعات",
    },

  };

  L.events = Object.assign(L.events || {}, {
    site_slow: (p, nf) => `سایت کند است؛ چند ثانیه صبر و دوباره تلاش می‌شود (تلاش ${nf(p.n)} از ${nf(p.max)})`,
    site_opening: () => "در حال باز کردن سایت مودیان",
    site_loaded: () => "سایت مودیان بارگذاری شد",
    captcha_reading: () => "در حال خواندن کپچا",

    form_filling: () => "در حال پر کردن فرم ورود",
    fetch_counter: () => "در حال باز کردن صفحه پرونده‌ها",
    fetch_enter_file: () => "در حال ورود به پرونده مالیاتی",
    fetch_menu: () => "در حال باز کردن منوی صورتحساب",
    fetch_page: p => `در حال باز کردن صفحه ${t(p)}`,
    fetch_download: p => `در حال دانلود اکسل ${t(p)}`,
    fetch_downloaded: (p, nf) => `اکسل ${t(p)} دانلود شد (${nf(p.rows)} ردیف)`,
    fetch_skipped: p => `دکمه‌ی اکسل ${t(p)} غیرفعال بود و رد شد`,
    import_start: () => "در حال ذخیره‌ی صورتحساب‌ها در پایگاه داده",
    import_done: () => "ذخیره در پایگاه داده انجام شد",
  });
})();
window.LABELS.runs = {
  title: "اجراها",
  route: "مسیر اجرا",
  events: "رویدادها",
  files: "فایل‌های این اجرا",
  error: "متن خطا: ",
  noEvents: "رویدادی ثبت نشده است",
};
if (window.LABELS) window.LABELS.noticeView = { head: "متن ابلاغیه", btn: "مشاهده", close: "بستن" };

if (window.LABELS) window.LABELS.noticeNew = { banner: "ابلاغیه جدید", open: "برای مشاهده کلیک کنید" };

if (window.LABELS && window.LABELS.noticeView) window.LABELS.noticeView.unread = "نخوانده";

if (window.LABELS) window.LABELS.invChanges = { n: "\u062C\u062F\u06CC\u062F", c: "\u062A\u063A\u06CC\u06CC\u0631 \u06A9\u0631\u062F", all: "\u0639\u0644\u0627\u0645\u062A\u200C\u06AF\u0630\u0627\u0631\u06CC \u0647\u0645\u0647" };

if (window.LABELS && window.LABELS.invChanges) window.LABELS.invChanges.only = "\u0641\u0642\u0637 \u062A\u063A\u06CC\u06CC\u0631\u0647\u0627";

Object.assign(window.LABELS.events, {
  session_check: () => "در حال بررسی ورود قبلی (نشست ذخیرهشده)",
  session_expired: () => "ورود قبلی منقضی شده بود ورود دوباره انجام میشود",
  login_success: (p, nf) => p.reused
    ? "ورود با نشست ذخیرهشده انجام شد (بدون کپچا)"
    : `ورود به سامانه مودیان موفق بود (پس از ${nf(p.attempts)} تلاش)`,
});

Object.assign(window.LABELS.events, {
  notice_open: () => "\u06A9\u0627\u0631\u062A\u0627\u0628\u0644 \u0627\u0628\u0644\u0627\u063A \u0628\u0627\u0632 \u0634\u062F",
  notice_list: (p, nf) => `\u0641\u0647\u0631\u0633\u062A \u0627\u0628\u0644\u0627\u063A\u06CC\u0647\u200C\u0647\u0627 \u0628\u0631\u0631\u0633\u06CC \u0634\u062F (${nf(p.rows)} \u0645\u0648\u0631\u062F\u060C ${nf(p.inserted)} \u062C\u062F\u06CC\u062F\u060C ${nf(p.updated)} \u062A\u063A\u06CC\u06CC\u0631 \u06A9\u0631\u062F\u0647)`,
  notice_content_none: () => "\u0627\u0628\u0644\u0627\u063A\u06CC\u0647\u200C\u06CC \u062C\u062F\u06CC\u062F\u06CC \u0628\u0631\u0627\u06CC \u062F\u0631\u06CC\u0627\u0641\u062A \u0645\u062A\u0646 \u0648\u062C\u0648\u062F \u0646\u062F\u0627\u0634\u062A",
  notice_content_dry: (p, nf) => `${nf(p.n)} \u0627\u0628\u0644\u0627\u063A\u06CC\u0647 \u0628\u0631\u0627\u06CC \u062F\u0631\u06CC\u0627\u0641\u062A \u0645\u062A\u0646 \u0634\u0646\u0627\u0633\u0627\u06CC\u06CC \u0634\u062F (\u062D\u0627\u0644\u062A \u0622\u0632\u0645\u0627\u06CC\u0634\u06CC\u060C \u0686\u06CC\u0632\u06CC \u0628\u0627\u0632 \u0646\u0634\u062F)`,
  notice_content_start: (p, nf) => `\u062F\u0631\u06CC\u0627\u0641\u062A \u0645\u062A\u0646 ${nf(p.n)} \u0627\u0628\u0644\u0627\u063A\u06CC\u0647 \u0634\u0631\u0648\u0639 \u0634\u062F`,
  notice_content_done: (p, nf) => `\u0645\u062A\u0646 ${nf(p.stored)} \u0627\u0628\u0644\u0627\u063A\u06CC\u0647 \u0630\u062E\u06CC\u0631\u0647 \u0634\u062F (${nf(p.left)} \u0645\u0648\u0631\u062F \u0628\u0627\u0642\u06CC\u200C\u0645\u0627\u0646\u062F\u0647)`,
  notices_failed: () => "\u062F\u0631\u06CC\u0627\u0641\u062A \u0627\u0628\u0644\u0627\u063A\u06CC\u0647\u200C\u0647\u0627 \u0646\u0627\u0645\u0648\u0641\u0642 \u0628\u0648\u062F\u061B \u0635\u0648\u0631\u062A\u062D\u0633\u0627\u0628\u200C\u0647\u0627 \u0628\u062F\u0648\u0646 \u0645\u0634\u06A9\u0644 \u0630\u062E\u06CC\u0631\u0647 \u0634\u062F\u0646\u062F",
});

// Flow widget: notices phase labels.
(function () {
  const F = window.LABELS && window.LABELS.flow;
  if (!F) return;
  F.ph = Object.assign(F.ph || {}, { notices: "ابلاغیه\u200Cها" });
  F.st = Object.assign(F.st || {}, {
    n_open: "باز کردن کارتابل ابلاغ",
    n_list: "بررسی فهرست ابلاغیه\u200Cها",
    n_text: "دریافت متن ابلاغیه\u200Cهای جدید",
  });
  F.nsub = {
    list: (p, nf) => `${nf(p.rows)} ردیف` + (p.inserted ? ` \u00b7 ${nf(p.inserted)} جدید` : "") + (p.updated ? ` \u00b7 ${nf(p.updated)} تغییرکرده` : ""),
    none: "ابلاغیه جدیدی نبود",
    dry: (p, nf) => `${nf(p.n)} مورد شناسایی شد (حالت آزمایشی)`,
    start: (p, nf) => `${nf(p.n)} مورد`,
    done: (p, nf) => `${nf(p.stored)} متن ذخیره شد`,
    failed: "ناموفق",
  };
})();
if (window.LABELS && window.LABELS.noticeView) window.LABELS.noticeView.status = "\u0648\u0636\u0639\u06CC\u062A";
Object.assign(window.LABELS.events, { otp_waiting: () => "در حال انتظار برای کد تأیید پیامکی", otp_received: () => "کد تأیید دریافت شد و وارد می\u200cشود", otp_skipped: () => "کد تأیید لازم نبود", otp_done: () => "کد تأیید پذیرفته شد" });
