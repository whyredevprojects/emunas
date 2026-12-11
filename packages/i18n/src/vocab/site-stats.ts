import { byUiLang, type UiLang } from "../lang.ts";
import { createT, type MessageTable, type MessageTables, type Params, type TFunction } from "../t.ts";

/**
 * Privacy copy for the analytics (cs-plan 00-decisions D8 and the owner decisions of 2026-12-11).
 * One source for the three sites:
 *
 * - the Privacy page on the home site (`/privacy/`, `/yi/privacy/`, `/he/privacy/`): `title`,
 *   `description`, `intro`, the sections in `PRIVACY_SECTIONS` order, and the opt-out control
 *   (`optOut.*`: a button that reads `optOut.turnOff` or `optOut.turnOn`, and a status line);
 * - the "Privacy" link in each site's footer links row (`footerLink`), never next to the dedication;
 * - the muted line under the search boxes (`searchNote`).
 *
 * What it states must match the code: pages, a few actions and the (scrubbed) search text are
 * counted; the daily visitor hash (IP and browser type with a daily salt, salt deleted, IP never
 * stored); the last-visit date kept in the browser's storage and never sent; no cookies for counting
 * (the opt-out cookie is the only one); detailed rows for three months, then daily totals; Do Not
 * Track and Global Privacy Control honoured. A change there changes this text.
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
  title: "Privacy",
  description: "What emunas.com, the Library and Analyze count about visits, and how to turn counting off.",
  intro:
    "The three sites, emunas.com, the Library and Analyze, count visits so we can see what helps readers and listeners. The counting is our own: it runs on our sites, the counts are kept in our own account with Cloudflare, which hosts the sites, and nothing is passed to advertisers or anyone else.",
  "counted.heading": "What is counted",
  "counted.pages": "Each page you open: its address, the site you came from, the type of browser and device, and the country.",
  "counted.actions":
    "Some actions on the pages, such as playing or downloading a recording, how much of it was heard, switching the language, or following a link to another site.",
  "counted.search":
    "What you search for, so we can see what people look for and what they don't find. The words are stored in a simplified form, with nothing else about you. A search that looks like an email address, a web address or a phone number is not stored at all.",
  "how.heading": "How visitors are counted",
  "how.daily":
    "To count daily visitors across our sites, the server combines your IP address and browser type with a random value that changes every day and is then deleted. The result can't be traced back to you, and your IP address is never stored.",
  "how.lastVisit":
    "To count weekly and monthly visitors, your browser keeps the date of your last visit to the site. It is never sent.",
  "not.heading": "What is not collected",
  "not.body":
    "No cookies are used for counting, there are no accounts, your IP address is not stored, and nothing that identifies you is kept. The one cookie involved only remembers that you turned counting off.",
  "kept.heading": "How long it is kept",
  "kept.body":
    "The detailed records are kept for three months. After that only daily totals remain, such as the number of visits to a page or the most frequent searches.",
  "signals.heading": "Do Not Track and Global Privacy Control",
  "signals.body": "If your browser sends Do Not Track or Global Privacy Control, nothing is counted.",
  "optOut.heading": "Turn counting off",
  "optOut.body":
    "You can turn counting off for all three sites in this browser. The choice is kept in a cookie; if you clear your cookies, turn it off here again.",
  "optOut.turnOff": "Don't count my visits",
  "optOut.turnOn": "Count my visits again",
  "optOut.statusCounted": "Your visits are counted in this browser.",
  "optOut.statusOff": "Your visits are not counted in this browser.",
  "optOut.statusSignal": "Your browser asks sites not to track you, so your visits are not counted.",
  "optOut.blocked": "Your browser did not allow the cookie, so the choice could not be saved.",
  "optOut.noScript": "Turning counting off needs JavaScript.",
  footerLink: "Privacy",
  searchNote: "Searches are recorded anonymously to improve the site",
} as const;

export type SiteStatsKey = keyof typeof en;

// Yiddish: needs native review (written by AI). Chassidish spelling; the Hebrew word where Yiddish
// has no natural one (פרטיות, בחירה, מכשיר, מדינה, חשבון).
const yi: MessageTable<SiteStatsKey> = {
  title: "פרטיות",
  description: "וואס מען ציילט ביי באזוכן אויף emunas.com, די ספריה און עיון, און ווי אזוי מען שטעלט אפ דאס ציילן.",
  intro:
    "די דריי זייטלעך, emunas.com, די ספריה און עיון, ציילן די באזוכן, כדי מיר זאלן זען וואס העלפט די וואס לייענען און הערן. דאס ציילן איז אונזער אייגנס: עס לויפט אויף אונזערע זייטלעך, די צאלן ווערן געהאלטן אין אונזער אייגענעם חשבון ביי Cloudflare, וואס האלט די זייטלעך, און גארנישט ווערט איבערגעגעבן צו מודעות־פירמעס אדער ווער עס איז.",
  "counted.heading": "וואס מען ציילט",
  "counted.pages":
    "יעדעס בלאט וואס איר עפנט: זיין אדרעס, דער זייטל פון וואו איר זענט געקומען, וועלכער סארט בלעטערער און מכשיר, און די מדינה.",
  "counted.actions":
    "עטליכע זאכן וואס מען טוט אויף די בלעטער, ווי שפילן אדער אראפלאדן א רעקארדירונג, וויפיל דערפון מען האט געהערט, טוישן די שפראך, אדער גיין דורך א לינק צו אן אנדער זייטל.",
  "counted.search":
    "וואס איר זוכט, כדי מיר זאלן זען וואס מען זוכט און וואס מען געפינט נישט. די ווערטער ווערן אפגעהיטן אין א פשוט׳ער פארעם, אן גארנישט מער וועגן אייך. א זוך וואס זעט אויס ווי אן אימעיל אדרעס, א וועבזייטל אדרעס אדער א טעלעפאן נומער ווערט בכלל נישט אפגעהיטן.",
  "how.heading": "ווי אזוי מען ציילט באזוכער",
  "how.daily":
    "כדי צו ציילן וויפיל באזוכער עס זענען יעדן טאג אויף אלע אונזערע זייטלעך, שטעלט דער סערווער צוזאם אייער IP אדרעס און סארט בלעטערער מיט א צופעליגן ווערט וואס טוישט זיך יעדן טאג און ווערט דערנאך אויסגעמעקט. פונעם רעזולטאט קען מען אייך נישט דערקענען, און אייער IP אדרעס ווערט קיינמאל נישט אפגעהיטן.",
  "how.lastVisit":
    "כדי צו ציילן באזוכער יעדע וואך און יעדן חודש, האלט אייער בלעטערער די דאטום פון אייער לעצטן באזוך אויפן זייטל. די דאטום ווערט קיינמאל נישט געשיקט.",
  "not.heading": "וואס מען זאמלט נישט",
  "not.body":
    "מען ניצט נישט קיין cookies צום ציילן, עס זענען נישטא קיין אקאונטס, אייער IP אדרעס ווערט נישט אפגעהיטן, און מען האלט גארנישט וואס דערקענט אייך. דער איינציגער cookie אין דעם געדענקט נאר אז איר האט אפגעשטעלט דאס ציילן.",
  "kept.heading": "ווי לאנג מען האלט עס",
  "kept.body":
    "די פולע פרטים ווערן געהאלטן דריי חדשים. דערנאך בלייבן נאר די סך־הכל פון יעדן טאג, ווי וויפיל מאל מען האט געעפנט א בלאט אדער וואס מען זוכט מערסטנס.",
  "signals.heading": "Do Not Track און Global Privacy Control",
  "signals.body": "אויב אייער בלעטערער שיקט Do Not Track אדער Global Privacy Control, ווערט גארנישט געציילט.",
  "optOut.heading": "אפשטעלן דאס ציילן",
  "optOut.body":
    "איר קענט אפשטעלן דאס ציילן אויף אלע דריי זייטלעך אין דעם בלעטערער. די בחירה ווערט געהאלטן אין א cookie; אויב איר מעקט אויס די cookies, שטעלט עס דא ווידער אפ.",
  "optOut.turnOff": "ציילט נישט מיינע באזוכן",
  "optOut.turnOn": "ציילט ווידער מיינע באזוכן",
  "optOut.statusCounted": "אייערע באזוכן ווערן געציילט אין דעם בלעטערער.",
  "optOut.statusOff": "אייערע באזוכן ווערן נישט געציילט אין דעם בלעטערער.",
  "optOut.statusSignal": "אייער בלעטערער בעט אז זייטלעך זאלן אייך נישט נאכגיין, דערפאר ווערן אייערע באזוכן נישט געציילט.",
  "optOut.blocked": "אייער בלעטערער האט נישט צוגעלאזט דעם cookie, דערפאר האט מען נישט געקענט אפהיטן די בחירה.",
  "optOut.noScript": "צו אפשטעלן דאס ציילן דארף מען JavaScript.",
  footerLink: "פרטיות",
  searchNote: "די זוכן ווערן פארשריבן אן צו וויסן ווער עס זוכט, כדי צו פארבעסערן דעם זייטל",
};

const he: MessageTable<SiteStatsKey> = {
  title: "פרטיות",
  description: "מה נספר על ביקורים ב־emunas.com, בספריה ובעיון, ואיך מכבים את הספירה.",
  intro:
    "שלושת האתרים, emunas.com, הספריה ועיון, סופרים ביקורים כדי שנוכל לראות מה מועיל לקוראים ולשומעים. הספירה שלנו בלבד: היא פועלת באתרים שלנו, הנתונים נשמרים בחשבון שלנו ב־Cloudflare, המארחת את האתרים, ושום דבר אינו מועבר למפרסמים או לכל גורם אחר.",
  "counted.heading": "מה נספר",
  "counted.pages": "כל דף שאתם פותחים: כתובתו, האתר שממנו הגעתם, סוג הדפדפן והמכשיר, והמדינה.",
  "counted.actions": "כמה פעולות בדפים, כגון השמעה או הורדה של הקלטה, כמה ממנה נשמע, החלפת שפה, או מעבר בקישור לאתר אחר.",
  "counted.search":
    "מה שאתם מחפשים, כדי שנראה מה מחפשים ומה לא נמצא. המילים נשמרות בצורה מפושטת, בלי שום דבר נוסף עליכם. חיפוש שנראה ככתובת דוא״ל, כתובת אתר או מספר טלפון אינו נשמר כלל.",
  "how.heading": "איך סופרים מבקרים",
  "how.daily":
    "כדי לספור מבקרים יומיים בכל האתרים שלנו, השרת מצרף את כתובת ה־IP שלכם ואת סוג הדפדפן לערך אקראי שמתחלף מדי יום ואחר כך נמחק. התוצאה אינה מאפשרת לזהות אתכם, וכתובת ה־IP שלכם לעולם אינה נשמרת.",
  "how.lastVisit": "כדי לספור מבקרים שבועיים וחודשיים, הדפדפן שלכם שומר את תאריך הביקור האחרון שלכם באתר. התאריך הזה לעולם אינו נשלח.",
  "not.heading": "מה אינו נאסף",
  "not.body":
    "אין עוגיות (cookies) לצורך הספירה, אין חשבונות, כתובת ה־IP שלכם אינה נשמרת, ושום דבר שמזהה אתכם אינו נשמר. העוגייה היחידה בעניין זוכרת רק שכיביתם את הספירה.",
  "kept.heading": "כמה זמן זה נשמר",
  "kept.body": "הרישומים המפורטים נשמרים שלושה חודשים. אחר כך נשארים רק סיכומים יומיים, כגון מספר הביקורים בדף או החיפושים הנפוצים.",
  "signals.heading": "Do Not Track ו־Global Privacy Control",
  "signals.body": "אם הדפדפן שלכם שולח Do Not Track או Global Privacy Control, דבר אינו נספר.",
  "optOut.heading": "כיבוי הספירה",
  "optOut.body": "אפשר לכבות את הספירה בכל שלושת האתרים בדפדפן הזה. הבחירה נשמרת בעוגייה; אם תמחקו את העוגיות, כבו אותה כאן שוב.",
  "optOut.turnOff": "אל תספרו את הביקורים שלי",
  "optOut.turnOn": "ספרו שוב את הביקורים שלי",
  "optOut.statusCounted": "הביקורים שלכם נספרים בדפדפן הזה.",
  "optOut.statusOff": "הביקורים שלכם אינם נספרים בדפדפן הזה.",
  "optOut.statusSignal": "הדפדפן שלכם מבקש מאתרים לא לעקוב אחריכם, ולכן הביקורים שלכם אינם נספרים.",
  "optOut.blocked": "הדפדפן לא התיר את העוגייה, ולכן לא ניתן היה לשמור את הבחירה.",
  "optOut.noScript": "כיבוי הספירה דורש JavaScript.",
  footerLink: "פרטיות",
  searchNote: "החיפושים נרשמים באופן אנונימי לשיפור האתר",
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
  { id: "opt-out", heading: "optOut.heading", paragraphs: ["optOut.body"] },
];

const T: Readonly<Record<UiLang, TFunction<SiteStatsKey>>> = byUiLang((lang) => createT<SiteStatsKey>(SITE_STATS_COPY, lang));

/** One privacy string, e.g. `siteStatsLabel("footerLink", "he")`. */
export function siteStatsLabel(key: SiteStatsKey, lang: UiLang, params?: Params): string {
  return T[lang](key, params);
}
