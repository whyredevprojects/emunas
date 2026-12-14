import type { MessageTable } from "@emunas/i18n";
import type { UiKey } from "./en.ts";

/**
 * Home UI strings and prose, Hebrew. Typed against the English key union, so a missing key fails
 * `tsc`. Without nikud; he is "המשגיח" (formally הגה"צ רבי משה וולפסון זצ"ל), never "הרב" alone and
 * never שליט"א. Arrows point left (right to left).
 *
 * Wording status: written by AI, unreviewed (docs/sites/copy-review.md).
 */
export const he: MessageTable<UiKey> = {
  "site.name": "אמונת",
  "site.homeTitle": "אמונת · המשגיח, הגה\"צ רבי משה וולפסון זצ\"ל",
  "site.description":
    "השיעורים, המאמרים והספרים של הגה\"צ רבי משה וולפסון זצ\"ל, המשגיח: קישורים לשיעורים, מאמרים להורדה חינם, וספרים באנגלית על פי תורתו.",
  "site.institution": "קהילת אמונת ישראל",
  "site.city": "ברוקלין",
  "site.library": "ספריה",
  "site.analyze": "עיון",

  "skip.toMain": "דלגו לתוכן",
  "top.phone": "שיעורים בטלפון: {phone}",
  "brand.label": "אמונת, דף הבית",
  "nav.label": "ראשי",
  "nav.about": "אודות המשגיח",
  "nav.essays": "מאמרים",
  "nav.sefarim": "ספרים",
  "nav.devarTorah": "דבר תורה שבועי",
  "nav.contact": "צור קשר",
  "lang.label": "שפה",
  "theme.label": "צבעים",
  "theme.light": "בהיר",
  "theme.dark": "כהה",
  "crumbs.label": "מיקום",
  "crumbs.home": "דף הבית",
  "note.inEnglish": "באנגלית",

  "notice.heading": "דבר על האינטרנט",
  "notice.body":
    "אין לראות בקיומו של אתר זה הסכמה של המשגיח לשימוש באינטרנט. אדרבה, המשגיח הזהיר מאוד מפני השימוש באינטרנט, בגלל הסכנות הרוחניות הגדולות שבו. האתר מועמד לרשות מי שמשתמש באינטרנט בכל מקרה ויכול להפיק תועלת מן השיעורים. מי שרוצה יכול לקבל שיעורים מוקלטים בדואר.",
  "notice.asked": "בעניין השימוש באינטרנט ביקש המשגיח שנאמר כך:",
  "notice.quote": "לשמור על טהרת הנשמה בשמירת העיניים מראות דבר אסור, זוהי עבודת השם יקרה מאוד.",

  "footer.about": "השיעורים, המאמרים והספרים של הגה\"צ רבי משה וולפסון זצ\"ל, המשגיח. השיעורים חינם.",
  "footer.support": "תמיכה בהדפסת ספרי המשגיח",
  "footer.site": "באתר זה",
  "footer.shiurim": "השיעורים",
  "footer.byPhone": "בטלפון: {phone}",
  "footer.contact": "צור קשר",
  "footer.inLanguage": "הדף הזה ב{language}",

  "doc.essay": "מאמר",
  "doc.article": "כתבה",
  "doc.pdf": "PDF",

  "home.label": "נפשנו משתוקקת להתעלות",
  "home.h1": "המשגיח",
  "home.name": "הגה\"צ רבי משה וולפסון זצ\"ל, משגיח רוחני בישיבת תורה ודעת",
  "home.quote": "איני יכול להגדיר מהי חסידות. זהו אור שהדליק הבעל שם טוב, ולאורו נוכל למצוא את דרכנו עד ביאת המשיח.",
  "home.quoteBy": "הגה\"צ רבי משה וולפסון זצ\"ל",
  "home.lede":
    "המשגיח חיבר אותנו לדרגה עמוקה יותר בתורה, ונתן לנו הבנה חדשה של יהדות חיה ופועמת. כאן שיעוריו, לקריאה ולהאזנה, עם מאמרים וספרים על פי תורתו.",
  "doors.label": "שני אתרי השיעורים",
  "door.libraryLabel": "קריאה והאזנה",
  "door.libraryBlurb":
    "הדרך הפשוטה פנימה, והמקום להתחיל בו. השיעורים המוקלטים, כל אחד עם סיכום כתוב באנגלית ובאידיש, ותרגומים לעברית הולכים ומתווספים, ועם נושאיו. מסודרים לפי פרשה, יום טוב וסדרה.",
  "door.libraryCta": "לספריה ←",
  "door.analyzeLabel": "לימוד בעיון",
  "door.analyzeBlurb":
    "האתר המתקדם, עם יותר נתונים ויותר ללמוד. השמיעו את השיעורים בקולו של המשגיח, ועיינו בספרים, באישים, במעשיות וברעיונות שבכולם.",
  "door.analyzeCta": "לעיון ←",
  "door.also": "שפות נוספות: {editions}",
  "door.note": "אין אינטרנט בבית? אפשר לשמוע את השיעורים בטלפון {phone}, או {mail}.",
  "door.noteMail": "לבקש הקלטות בדואר",
  "archive.heading": "מן הארכיון",
  "archive.all": "כל {count} המאמרים ←",
  "about.label": "אודות",
  "about.heading": "המשגיח",
  "about.intro":
    "הגה\"צ רבי משה וולפסון זצ\"ל, משגיח רוחני בישיבת תורה ודעת, עמד בראש בית המדרש אמונת ישראל בברוקלין, והיה מגדולי הדמויות התורניות הנערצות בדורנו.",
  "about.name": "השם {emunas} נבחר על שם תורת המשגיח על חשיבותה המיוחדת של האמונה בזמננו.",
  "about.nameWord": "אמונת",
  "about.more": "עוד על המשגיח ←",
  "support.heading": "תמיכה",
  "support.body": "השיעורים חינם. אפשר {link}.",
  "support.link": "לתמוך בהדפסת ספרי המשגיח",
  "shelf.heading": "ספרים באנגלית",
  "shelf.intro": "ספרים על פי תורת המשגיח, באנגלית, להשיג אצל המוציאים לאור.",

  "aboutPage.title": "אודות המשגיח",
  "aboutPage.label": "אודות",
  "aboutPage.description":
    "הגה\"צ רבי משה וולפסון זצ\"ל, משגיח רוחני בישיבת תורה ודעת: היכרות קצרה, ושתי כתבות מגזין על חייו ופועלו.",
  "aboutPage.body":
    "המשגיח חיבר אותנו לדרגה עמוקה יותר בתורה, ונתן לנו הבנה חדשה של יהדות חיה ופועמת. השם {emunas} נבחר על שם תורתו על חשיבותה המיוחדת של האמונה בזמננו.",
  "aboutPage.articles": "שתי כתבות מגזין",
  "aboutPage.articlesIntro": "שתי כתבות באנגלית על חיי המשגיח ופועלו, כפי שנדפסו. שתיהן קבצי PDF.",
  "aboutPage.learn": "ללמוד מן המשגיח",
  "aboutPage.learnBody":
    "שיעוריו נמצאים ב{library}, הדרך הפשוטה פנימה, לשמוע כל שיעור ולקרוא את סיכומו הכתוב. באתר {analyze} יש יותר נתונים, ללימוד בעיון. {essays} שלו על הפרשה והימים הטובים להורדה חינם, ו{sefarim} נכתבו על פי תורתו.",
  "aboutPage.learnEssays": "המאמרים",
  "aboutPage.learnSefarim": "ספרים באנגלית",
  "aboutPage.portrait": "הגה\"צ רבי משה וולפסון זצ\"ל",
  "aboutPage.hear": "לשמוע את השיעורים",
  "aboutPage.hearPhone": "בטלפון: {phone}",
  "aboutPage.hearOnline": "באינטרנט: {library} ו{analyze}",
  "aboutPage.hearMail": "הקלטות בדואר: {link}",
  "aboutPage.hearMailLink": "צרו קשר",

  "essays.title": "מאמרים",
  "essays.label": "הארכיון",
  "essays.description": "{count} מאמרים חינם מאת המשגיח, הגה\"צ רבי משה וולפסון זצ\"ל, על הפרשה והימים הטובים, באנגלית, בקבצי PDF להורדה, להדפסה ולשיתוף.",
  "essays.intro": "מאמרים חינם על הפרשה, הזמנים והימים הטובים, באנגלית. כל מאמר הוא קובץ PDF להורדה, להדפסה ולשיתוף.",
  "essays.filter": "סינון המאמרים",
  "essays.section": "חלק",
  "essays.all": "כל המאמרים",
  "essays.note": "כל חלק הוא קישור שאפשר לשמור או לשתף.",
  "essays.also": "עוד",
  "essays.devarTorah": "דבר תורה בכל שבוע בדואר אלקטרוני",
  "essays.showing": "מוצג: {group}. {link}",
  "essays.showAll": "הצגת כל המאמרים",
  "essays.count": { one: "מאמר אחד", other: "{count} מאמרים" },
  "group.bereishis": "ספר בראשית",
  "group.shemos": "ספר שמות",
  "group.vayikra": "ספר ויקרא",
  "group.bamidbar": "ספר במדבר",
  "group.devarim": "ספר דברים",
  "group.yomim-tovim": "ימים טובים",

  "sefarim.title": "ספרים באנגלית",
  "sefarim.label": "ספרים",
  "sefarim.description": "{count} ספרים באנגלית על פי תורת המשגיח, הגה\"צ רבי משה וולפסון זצ\"ל, עם קישורים למוציאים לאור.",
  "sefarim.intro": "ספרים באנגלית על פי תורת המשגיח. כל אחד מהם אפשר להשיג אצל המוציא לאור.",
  "sefarim.new": "ספרים חדשים",
  "sefarim.newBody": "הירשמו ל{link} כדי לשמוע על ספרים חדשים באנגלית.",
  "sefarim.newLink": "דבר התורה השבועי",

  "contact.title": "צור קשר",
  "contact.label": "צור קשר",
  "contact.description": "פנייה לקהילת אמונת ישראל בעניין המשגיח, הגה\"צ רבי משה וולפסון זצ\"ל, שיעוריו וספריו, והקלטות בדואר.",
  "contact.body": "לפרטים נוספים על המשגיח ותורתו, כתבו אל {email}.",
  "contact.recordings": "הקלטות בדואר",
  "contact.recordingsBody": "מי שרוצה יכול לקבל שיעורים מוקלטים בדואר. כתבו לנו בדואר אלקטרוני או לכתובת שבדף זה.",
  "contact.phone": "השיעורים בטלפון",
  "contact.phoneBody": "התקשרו ל־{phone} כדי לשמוע את השיעורים.",
  "contact.byMail": "בדואר",
  "contact.byEmail": "בדואר אלקטרוני",

  "devarTorah.title": "דבר תורה שבועי",
  "devarTorah.label": "בדואר אלקטרוני",
  "devarTorah.description": "דברי תורה שבועיים חינם מן המשגיח, הגה\"צ רבי משה וולפסון זצ\"ל, בדואר אלקטרוני, עם עדכונים על ספרים חדשים באנגלית.",
  "devarTorah.body": "הירשמו לדברי תורה שבועיים חינם מן המשגיח, הגה\"צ רבי משה וולפסון זצ\"ל. תקבלו גם עדכונים על ספרים חדשים באנגלית.",
  "devarTorah.button": "הרשמה בדואר אלקטרוני",
  "devarTorah.meta": "טופס ההרשמה מופעל על ידי Brevo, שירות דואר אלקטרוני, ונפתח באתר שלו.",

  "notFound.title": "הדף לא נמצא",
  "notFound.label": "לא נמצא",
  "notFound.description": "אין דף בכתובת הזאת.",
  "notFound.body": "אין דף בכתובת הזאת. המאמרים נמצאים ב{essays}, וכל השאר מתחיל ב{home}.",
  "notFound.essays": "דף המאמרים",
  "notFound.home": "דף הבית",
};
