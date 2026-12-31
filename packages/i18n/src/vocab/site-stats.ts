import { byUiLang, type UiLang } from "../lang.ts";
import { createT, type MessageTable, type MessageTables, type Params, type TFunction } from "../t.ts";

/**
 * Privacy copy for the analytics (cs-plan 00-decisions D8 and the owner decisions of 2026-12-11).
 * One source for the three sites:
 *
 * - the Privacy page on the home site (`/privacy/`, `/yi/privacy/`, `/he/privacy/`): `title`,
 *   `description`, `intro`, the sections in `PRIVACY_SECTIONS` order, and the opt-out control
 *   (`optOut.*`: a toggle button with the fixed label `optOut.turnOff` and `aria-pressed`, and a status line);
 * - the "Privacy" link in each site's footer links row (`footerLink`), never next to the dedication.
 *
 * What it states must match the code: pages and a few actions are counted; searches only as
 * buckets (result count, query length), never the words typed; the daily visitor hash (IP and full user agent with a daily salt, salt deleted, IP never
 * stored); the last-visit date kept in the browser's storage and never sent; no cookies for counting
 * (the opt-out cookie is the only one); detailed rows for three months, then daily totals; Do Not
 * Track and Global Privacy Control honoured. A change there changes this text. The `app` section is
 * about the Emunas phone app (lessons2, `apps/emunas`), whose Google Play listing links to the page;
 * Google Play wants "privacy policy" in the title.
 *
 * Copy rules: plain words; brand names Library / Analyze (Hebrew and Yiddish ספריה / עיון); the home
 * site as emunas.com. No "transcript" anywhere (the home build test forbids the word). The Mashgiach
 * is not mentioned.
 *
 * Status: proposed. The English and Hebrew await the owner's sign-off; the Yiddish was written by AI
 * and NEEDS NATIVE REVIEW (docs/sites/copy-review.md, "Privacy").
 */
export const SITE_STATS_COPY_STATUS = "proposed" as const;

const en = {
  title: "Privacy policy",
  description: "What emunas.com, the Library and Analyze count about visits, and how to turn counting off.",
  intro:
    "The three sites, emunas.com, the Library and Analyze, count visits so we can see what helps readers and listeners. The counting is our own: it runs on our sites, the counts are kept in our own account with Cloudflare, which hosts the sites, and nothing is passed to advertisers or anyone else.",
  "counted.heading": "What is counted",
  "counted.pages": "Each page you open: its address, the site you came from, the type of browser and device, and the country.",
  "counted.actions":
    "Some actions on the pages, such as playing or downloading a recording, how much of it was heard, switching the language, or following a link to another site.",
  "counted.search":
    "For a search, only how many results it found and roughly how many letters were typed. What you type in search is never recorded.",
  "how.heading": "How visitors are counted",
  "how.daily":
    "To count daily visitors across our sites, the server combines your IP address and your browser's identification string (its “user agent”) with a random value that changes every day and is then deleted. The result can't be traced back to you, and your IP address is never stored.",
  "how.lastVisit":
    "To count weekly and monthly visitors, your browser keeps the date of your last visit to the site. It is never sent.",
  "not.heading": "What is not collected",
  "not.body":
    "No cookies are used for counting, there are no accounts, your IP address is not stored, and nothing that identifies you is kept. The one cookie involved only remembers that you turned counting off.",
  "kept.heading": "How long it is kept",
  "kept.body":
    "The detailed records are kept for three months. After that only daily totals remain, such as the number of visits to a page.",
  "signals.heading": "Do Not Track and Global Privacy Control",
  "signals.body": "If your browser sends Do Not Track or Global Privacy Control, nothing is counted.",
  "app.heading": "The Emunas app",
  "app.device":
    "The Emunas app for phones has no ads and no tracking, and it does not count visits as the sites do. Unless you sign in, your goals and favorites, the recordings you heard, your place in each one, your settings and your downloads are kept on your device and are never sent to us. If your device backs up its apps, for example to your Google account, they may be part of that backup. Deleting the app deletes them from the device; files you saved to a folder of your own stay there until you delete them.",
  "app.account":
    "Signing in is optional. If you do, we keep your email address, and your goals, what you marked done, your favorites, what you played lately, your place in each recording and your listening settings, only to show them on your other devices. Downloads stay on the device. Signing out removes the account's data from the device. You can delete the account, and everything in it, in the app (Account, Delete account) or at accounts.torahlearningtools.com/delete. More about it: torahlearningtools.com/privacy.",
  "app.audio":
    "The app downloads its catalog and notes from our server, app-data.emunas.com, and looks there for newer ones when you open it. When you play or download a recording, it asks media.emunas.com, also ours, for the audio file. As with any download, Cloudflare, which hosts it for us, sees your IP address and which file was asked for, in order to send it.",
  "app.search":
    "What you type in the app's search is looked up in the names on your device, and also sent to our server, analyze.emunas.com, together with the languages of the recordings you chose to see, to find where in the recordings it is spoken about. A language model that Cloudflare runs for us compares it by meaning. Nothing about you is sent with it. The server keeps the results for ten minutes, for anyone who searches for the same words, and does not record what you typed.",
  "app.contact": "Questions about privacy in the app: admin@torahlearningtools.com.",
  "optOut.heading": "Turn counting off",
  "optOut.body":
    "You can turn counting off for all three sites in this browser. The choice is kept in a cookie; if you clear your cookies, turn it off here again.",
  "optOut.turnOff": "Don't count my visits",
  "optOut.statusCounted": "Your visits are counted in this browser.",
  "optOut.statusOff": "Your visits are not counted in this browser.",
  "optOut.statusSignal": "Your browser asks sites not to track you, so your visits are not counted.",
  "optOut.blocked": "Your browser did not allow the cookie, so the choice could not be saved.",
  "optOut.noScript": "Turning counting off needs JavaScript.",
  footerLink: "Privacy",
} as const;

export type SiteStatsKey = keyof typeof en;

// Yiddish: needs native review (written by AI). Chassidish spelling; the Hebrew word where Yiddish
// has no natural one (פרטיות, בחירה, מכשיר, מדינה, חשבון).
const yi: MessageTable<SiteStatsKey> = {
  title: "מדיניות פרטיות",
  description: "וואס מען ציילט ביי באזוכן אויף emunas.com, די ספריה און עיון, און ווי אזוי מען שטעלט אפ דאס ציילן.",
  intro:
    "די דריי זייטלעך, emunas.com, די ספריה און עיון, ציילן די באזוכן, כדי מיר זאלן זען וואס העלפט די וואס לייענען און הערן. דאס ציילן איז אונזער אייגנס: עס לויפט אויף אונזערע זייטלעך, די צאלן ווערן געהאלטן אין אונזער אייגענעם חשבון ביי Cloudflare, וואס האלט די זייטלעך, און גארנישט ווערט איבערגעגעבן צו מודעות־פירמעס אדער ווער עס איז.",
  "counted.heading": "וואס מען ציילט",
  "counted.pages":
    "יעדעס בלאט וואס איר עפנט: זיין אדרעס, דער זייטל פון וואו איר זענט געקומען, וועלכער סארט בלעטערער און מכשיר, און די מדינה.",
  "counted.actions":
    "עטליכע זאכן וואס מען טוט אויף די בלעטער, ווי שפילן אדער אראפלאדן א רעקארדירונג, וויפיל דערפון מען האט געהערט, טוישן די שפראך, אדער גיין דורך א לינק צו אן אנדער זייטל.",
  "counted.search":
    "ביים זוכן, נאר וויפיל רעזולטאטן עס האט געפונען און בערך וויפיל אותיות מען האט אריינגעשריבן. וואס איר שרייבט אריין צו זוכן ווערט קיינמאל נישט פארשריבן.",
  "how.heading": "ווי אזוי מען ציילט באזוכער",
  "how.daily":
    "כדי צו ציילן וויפיל באזוכער עס זענען יעדן טאג אויף אלע אונזערע זייטלעך, שטעלט דער סערווער צוזאם אייער IP אדרעס און דעם בלעטערער'ס אידענטיפיקאציע (user agent) מיט א צופעליגן ווערט וואס טוישט זיך יעדן טאג און ווערט דערנאך אויסגעמעקט. פונעם רעזולטאט קען מען אייך נישט דערקענען, און אייער IP אדרעס ווערט קיינמאל נישט אפגעהיטן.",
  "how.lastVisit":
    "כדי צו ציילן באזוכער יעדע וואך און יעדן חודש, האלט אייער בלעטערער די דאטום פון אייער לעצטן באזוך אויפן זייטל. די דאטום ווערט קיינמאל נישט געשיקט.",
  "not.heading": "וואס מען זאמלט נישט",
  "not.body":
    "מען ניצט נישט קיין cookies צום ציילן, עס זענען נישטא קיין אקאונטס, אייער IP אדרעס ווערט נישט אפגעהיטן, און מען האלט גארנישט וואס דערקענט אייך. דער איינציגער cookie אין דעם געדענקט נאר אז איר האט אפגעשטעלט דאס ציילן.",
  "kept.heading": "ווי לאנג מען האלט עס",
  "kept.body":
    "די פולע פרטים ווערן געהאלטן דריי חדשים. דערנאך בלייבן נאר די סך־הכל פון יעדן טאג, ווי וויפיל מאל מען האט געעפנט א בלאט.",
  "signals.heading": "Do Not Track און Global Privacy Control",
  "signals.body": "אויב אייער בלעטערער שיקט Do Not Track אדער Global Privacy Control, ווערט גארנישט געציילט.",
  "app.heading": "די Emunas עפ",
  "app.device":
    "די Emunas עפ פאר טעלעפאנען האט נישט קיין רעקלאמעס און קיין נאכגיין, און זי ציילט נישט קיין באזוכן ווי די זייטלעך. אויב איר גייט נישט אריין אין א חשבון, אייערע צילן, וואס איר האט אויסגעקליבן, די רעקארדירונגען וואס איר האט געהערט, וואו איר האלט אין יעדע איינע, אייערע הגדרות און וואס איר האט אראפגעלאדנט ווערן געהאלטן אויף אייער מכשיר און ווערן קיינמאל נישט געשיקט צו אונז. אויב אייער מכשיר מאכט א גיבוי פון די עפס, למשל צו אייער Google חשבון, קענען זיי זיין א טייל דערפון. אויב מען מעקט אויס די עפ, ווערן זיי אויסגעמעקט פונעם מכשיר; פיילס וואס איר האט אפגעהיטן אין אן אייגענער טעקע בלייבן דארט ביז איר מעקט זיי אויס.",
  "app.account":
    "אריינגיין אין א חשבון איז נאר אויב איר ווילט. אויב יא, האלטן מיר אייער אימעיל אדרעס, און אייערע צילן, וואס איר האט אנגעצייכנט אלס געענדיגט, וואס איר האט אויסגעקליבן, וואס איר האט לעצטנס געהערט, וואו איר האלט אין יעדע רעקארדירונג און די הגדרות פונעם הערן, נאר כדי עס צו ווייזן אויף אייערע אנדערע מכשירים. וואס איר האט אראפגעלאדנט בלייבט אויפן מכשיר. ווען מען גייט ארויס פונעם חשבון ווערט עס אראפגענומען פונעם מכשיר. מען קען אויסמעקן דעם חשבון, מיט אלעס וואס איז דערין, אין די עפ (חשבון, מחיקת החשבון) אדער אויף accounts.torahlearningtools.com/delete. מער דערוועגן: torahlearningtools.com/privacy.",
  "app.audio":
    "די עפ לאדנט אראפ די רשימה פון די שיעורים און די סיכומים פון אונזער סערווער, app-data.emunas.com, און קוקט דארט אויב עס איז דא נייערע ווען איר עפנט איר. ווען איר שפילט אדער לאדנט אראפ א רעקארדירונג, בעט זי דעם פייל פון media.emunas.com, אויך אונזערער. ווי ביי יעדן אראפלאדן, זעט Cloudflare, וואס האלט עס פאר אונז, אייער IP אדרעס און וועלכן פייל מען האט געבעטן, כדי עס צו שיקן.",
  "app.search":
    "וואס איר שרייבט אין די זוך פון די עפ ווערט געזוכט אין די נעמען אויף אייער מכשיר, און ווערט אויך געשיקט צו אונזער סערווער, analyze.emunas.com, צוזאמען מיט די שפראכן פון די רעקארדירונגען וואס איר האט אויסגעקליבן צו זען, כדי צו געפינען וואו אין די רעקארדירונגען מען רעדט דערפון. א שפראך־מאדעל וואס Cloudflare לאזט לויפן פאר אונז פארגלייכט עס לויט'ן מיין. גארנישט וועגן אייך ווערט מיטגעשיקט. דער סערווער האלט די רעזולטאטן צען מינוט, פאר יעדן וואס זוכט די זעלבע ווערטער, און פארשרייבט נישט וואס איר האט געשריבן.",
  "app.contact": "שאלות וועגן פרטיות אין די עפ: admin@torahlearningtools.com.",
  "optOut.heading": "אפשטעלן דאס ציילן",
  "optOut.body":
    "איר קענט אפשטעלן דאס ציילן אויף אלע דריי זייטלעך אין דעם בלעטערער. די בחירה ווערט געהאלטן אין א cookie; אויב איר מעקט אויס די cookies, שטעלט עס דא ווידער אפ.",
  "optOut.turnOff": "ציילט נישט מיינע באזוכן",
  "optOut.statusCounted": "אייערע באזוכן ווערן געציילט אין דעם בלעטערער.",
  "optOut.statusOff": "אייערע באזוכן ווערן נישט געציילט אין דעם בלעטערער.",
  "optOut.statusSignal": "אייער בלעטערער בעט אז זייטלעך זאלן אייך נישט נאכגיין, דערפאר ווערן אייערע באזוכן נישט געציילט.",
  "optOut.blocked": "אייער בלעטערער האט נישט צוגעלאזט דעם cookie, דערפאר האט מען נישט געקענט אפהיטן די בחירה.",
  "optOut.noScript": "צו אפשטעלן דאס ציילן דארף מען JavaScript.",
  footerLink: "פרטיות",
};

const he: MessageTable<SiteStatsKey> = {
  title: "מדיניות פרטיות",
  description: "מה נספר על ביקורים ב־emunas.com, בספריה ובעיון, ואיך מכבים את הספירה.",
  intro:
    "שלושת האתרים, emunas.com, הספריה ועיון, סופרים ביקורים כדי שנוכל לראות מה מועיל לקוראים ולשומעים. הספירה שלנו בלבד: היא פועלת באתרים שלנו, הנתונים נשמרים בחשבון שלנו ב־Cloudflare, המארחת את האתרים, ושום דבר אינו מועבר למפרסמים או לכל גורם אחר.",
  "counted.heading": "מה נספר",
  "counted.pages": "כל דף שאתם פותחים: כתובתו, האתר שממנו הגעתם, סוג הדפדפן והמכשיר, והמדינה.",
  "counted.actions": "כמה פעולות בדפים, כגון השמעה או הורדה של הקלטה, כמה ממנה נשמע, החלפת שפה, או מעבר בקישור לאתר אחר.",
  "counted.search": "בחיפוש, רק כמה תוצאות נמצאו ובערך כמה אותיות הוקלדו. מה שאתם מקלידים בחיפוש לעולם אינו נרשם.",
  "how.heading": "איך סופרים מבקרים",
  "how.daily":
    "כדי לספור מבקרים יומיים בכל האתרים שלנו, השרת מצרף את כתובת ה־IP שלכם ואת מחרוזת הזיהוי של הדפדפן (user agent) לערך אקראי שמתחלף מדי יום ואחר כך נמחק. התוצאה אינה מאפשרת לזהות אתכם, וכתובת ה־IP שלכם לעולם אינה נשמרת.",
  "how.lastVisit": "כדי לספור מבקרים שבועיים וחודשיים, הדפדפן שלכם שומר את תאריך הביקור האחרון שלכם באתר. התאריך הזה לעולם אינו נשלח.",
  "not.heading": "מה אינו נאסף",
  "not.body":
    "אין עוגיות (cookies) לצורך הספירה, אין חשבונות, כתובת ה־IP שלכם אינה נשמרת, ושום דבר שמזהה אתכם אינו נשמר. העוגייה היחידה בעניין זוכרת רק שכיביתם את הספירה.",
  "kept.heading": "כמה זמן זה נשמר",
  "kept.body": "הרישומים המפורטים נשמרים שלושה חודשים. אחר כך נשארים רק סיכומים יומיים, כגון מספר הביקורים בדף.",
  "signals.heading": "Do Not Track ו־Global Privacy Control",
  "signals.body": "אם הדפדפן שלכם שולח Do Not Track או Global Privacy Control, דבר אינו נספר.",
  "app.heading": "אפליקציית Emunas",
  "app.device":
    "באפליקציית Emunas לטלפון אין פרסומות ואין מעקב, והיא אינה סופרת ביקורים כמו האתרים. אם לא נכנסתם לחשבון, היעדים, המועדפים, ההקלטות ששמעתם, המקום שבו עצרתם בכל אחת, ההגדרות וההורדות נשמרים במכשיר שלכם ולעולם אינם נשלחים אלינו. אם המכשיר מגבה את האפליקציות שלו, למשל לחשבון Google שלכם, הם עשויים להיכלל בגיבוי. מחיקת האפליקציה מוחקת אותם מהמכשיר; קבצים ששמרתם בתיקייה משלכם נשארים שם עד שתמחקו אותם.",
  "app.account":
    "הכניסה לחשבון היא רשות. אם נכנסתם, אנחנו שומרים את כתובת האימייל שלכם, ואת היעדים, מה שסימנתם כגמור, המועדפים, מה ששמעתם לאחרונה, המקום שבו עצרתם בכל הקלטה והגדרות ההאזנה, רק כדי להציג אותם במכשירים האחרים שלכם. ההורדות נשארות במכשיר. יציאה מהחשבון מסירה את נתוני החשבון מהמכשיר. אפשר למחוק את החשבון וכל מה שבו באפליקציה (חשבון, מחיקת החשבון) או בכתובת accounts.torahlearningtools.com/delete. פרטים נוספים: torahlearningtools.com/privacy.",
  "app.audio":
    "האפליקציה מורידה את רשימת השיעורים ואת הסיכומים מהשרת שלנו, app-data.emunas.com, ובודקת שם אם יש חדשים יותר כשאתם פותחים אותה. כשאתם משמיעים או מורידים הקלטה, היא מבקשת את קובץ השמע מ־media.emunas.com, שגם הוא שלנו. כמו בכל הורדה, Cloudflare, המארחת אותו עבורנו, רואה את כתובת ה־IP שלכם ואיזה קובץ התבקש, כדי לשלוח אותו.",
  "app.search":
    "מה שמקלידים בחיפוש שבאפליקציה מחופש בשמות שבמכשיר, וגם נשלח לשרת שלנו, analyze.emunas.com, יחד עם שפות ההקלטות שבחרתם לראות, כדי למצוא היכן בהקלטות מדברים על כך. מודל שפה ש־Cloudflare מפעילה עבורנו משווה אותו לפי המשמעות. שום דבר עליכם אינו נשלח איתו. השרת שומר את התוצאות עשר דקות, לכל מי שמחפש אותן מילים, ואינו רושם מה הקלדתם.",
  "app.contact": "שאלות על פרטיות באפליקציה: admin@torahlearningtools.com.",
  "optOut.heading": "כיבוי הספירה",
  "optOut.body": "אפשר לכבות את הספירה בכל שלושת האתרים בדפדפן הזה. הבחירה נשמרת בעוגייה; אם תמחקו את העוגיות, כבו אותה כאן שוב.",
  "optOut.turnOff": "אל תספרו את הביקורים שלי",
  "optOut.statusCounted": "הביקורים שלכם נספרים בדפדפן הזה.",
  "optOut.statusOff": "הביקורים שלכם אינם נספרים בדפדפן הזה.",
  "optOut.statusSignal": "הדפדפן שלכם מבקש מאתרים לא לעקוב אחריכם, ולכן הביקורים שלכם אינם נספרים.",
  "optOut.blocked": "הדפדפן לא התיר את העוגייה, ולכן לא ניתן היה לשמור את הבחירה.",
  "optOut.noScript": "כיבוי הספירה דורש JavaScript.",
  footerLink: "פרטיות",
};

/** Every language's table; a missing language or key fails `tsc`. */
export const SITE_STATS_COPY: MessageTables<SiteStatsKey> = { en, yi, he };

/** A section of the Privacy page: a heading and its paragraphs, in page order. */
export interface PrivacySection {
  readonly id: string;
  readonly heading: SiteStatsKey;
  readonly paragraphs: readonly SiteStatsKey[];
}

/** The page's sections in order (`id` is the section's anchor). The opt-out section comes last. */
export const PRIVACY_SECTIONS: readonly PrivacySection[] = [
  { id: "counted", heading: "counted.heading", paragraphs: ["counted.pages", "counted.actions", "counted.search"] },
  { id: "how", heading: "how.heading", paragraphs: ["how.daily", "how.lastVisit"] },
  { id: "not", heading: "not.heading", paragraphs: ["not.body"] },
  { id: "kept", heading: "kept.heading", paragraphs: ["kept.body"] },
  { id: "signals", heading: "signals.heading", paragraphs: ["signals.body"] },
  { id: "app", heading: "app.heading", paragraphs: ["app.device", "app.account", "app.audio", "app.search", "app.contact"] },
  { id: "opt-out", heading: "optOut.heading", paragraphs: ["optOut.body"] },
];

const T: Readonly<Record<UiLang, TFunction<SiteStatsKey>>> = byUiLang((lang) => createT<SiteStatsKey>(SITE_STATS_COPY, lang));

/** One privacy string, e.g. `siteStatsLabel("footerLink", "he")`. */
export function siteStatsLabel(key: SiteStatsKey, lang: UiLang, params?: Params): string {
  return T[lang](key, params);
}
