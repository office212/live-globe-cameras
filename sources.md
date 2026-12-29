# מקורות ורישיונות · Sources and licenses

[עברית](#עברית) · [English](#english)

---

## עברית

### כלל שלב 1

מצלמות מגיעות **רק ממאגרי GitHub פתוחים עם רישיון ברור** (החלטת חנוך, 2026-12-28). בשלב הזה לא נאספו אתרי רשויות רשמיים, אין מצלמות פרטיות או לא מאובטחות, ואין מקורות בסגנון Insecam או Shodan. מקורות רשמיים הם מועמדים לשלב 2 בלבד.

### מה נאסף בפועל

**46,760 מצלמות אחרי ניקוי כפילויות, מ־23 מדינות.** נאספו 79,521 שורות גולמיות ממאגרי GitHub. נשמרו רק שורות עם תמונה או זרם ב־https (מדיה ב־http נחסמת בדפי https, ושורות עם מיקום בלבד לא יכולות להציג תמונה), ואז בוצע ניקוי כפילויות לפי כתובת המדיה או לפי קואורדינטות ושם.

ביקורת נתונים הורידה שורות http בלבד ומקור אחד עם מקור רישיון חלש (OSIRIS APRR, הוסר לגמרי). המספרים כאן הם המספרים הכנים אחרי הביקורת, מתוך `data/cameras/index.json`: **37,806** מצלמות עם תמונה חיה, **9,296** עם זרם וידאו (חלק כוללות את שניהם).

| מקור (GitHub) | רישיון | גולמי | באפליקציה |
|---|---|---:|---:|
| Open Eagle Eye registry | MIT registry, GeoNames CC BY 4.0 derived fields; images belong to the publishing operators | 26,893 | **25,151** |
| OpenTrafficCamMap (legacy v1) | MIT dataset; images belong to the publishing authorities | 30,237 | **11,959** |
| Live Environment Streams | Data CC BY 4.0 with per-camera operator attribution; streams belong to road authorities | 6,619 | **6,168** |
| OpenTrafficCamMap (master) | MIT dataset; images belong to the publishing authorities | 6,672 | **2,159** |
| OpenTrafficCamMap (US DOT cameras) | MIT dataset; images belong to the publishing authorities | 6,711 | **1,182** |
| Oklahoma TrafficVision via gordios45/collector | Apache-2.0 collector; Oklahoma DOT / OU ITS TrafficVision feed | 360 | **141** |
| **סך הכול באפליקציה** | | | **46,760** |

### קרדיטים

- **Live Environment Streams:** נתונים ברישיון **CC BY 4.0**, עם ייחוס למפעיל בכל מצלמה. הזרמים שייכים לרשויות הדרכים.
- **GeoNames:** שדות נגזרים ברישיון **CC BY 4.0**, דרך Open Eagle Eye.
- התמונות והזרמים שייכים למפעילים שפרסמו אותם (רשויות דרכים ומפרסמי מצלמות רשת ציבוריות), לא לפרויקט הזה. האפליקציה מציגה ייחוס למקור בכל כרטיס מצלמה, ופאנל "אודות" מפרט את המקורות.

### מצלמות לפי מדינה

ארצות הברית היא 39,966 מצלמות, כ־86% מהסך הכול. **ישראל: 0 מצלמות במאגר הסטטי, בכנות** (כ־23 נטענות בזמן אמת מ־Windy). לא כי אין מצלמות ציבוריות בישראל, יש ויש, אלא כי מאגרי GitHub הפתוחים שנאספו כאן באמת לא מכילים אף שורה מישראל (אומת בנתונים הגולמיים), ולא הומצא שום דבר. ראו "ישראל: למה 0 ומה הצעד הבא" למטה.

| מדינה | קוד | מצלמות |
|---|---|---:|
| ארצות הברית | US | 39,966 |
| ספרד | ES | 1,930 |
| דרום אפריקה | ZA | 1,004 |
| הונג קונג | HK | 921 |
| פינלנד | FI | 864 |
| בריטניה | GB | 555 |
| אינדונזיה | ID | 329 |
| ניו זילנד | NZ | 258 |
| אוסטרליה | AU | 245 |
| ברזיל | BR | 205 |
| תאילנד | TH | 155 |
| נורווגיה | NO | 95 |
| סינגפור | SG | 90 |
| טייוואן | TW | 53 |
| יפן | JP | 42 |
| קנדה | CA | 19 |
| שווייץ | CH | 12 |
| גרמניה | DE | 11 |
| צרפת | FR | 2 |
| אוסטריה | AT | 1 |
| איטליה | IT | 1 |
| רוסיה | RU | 1 |
| סעודיה | SA | 1 |
| **סך הכול, 23 מדינות** | | **46,760** |

### אימות מדגם

לפני הוראת העצירה על בדיקות, נבדק מדגם אחד של 24 כתובות מדיה (6 מכל מקור קטלוג): 20 החזירו 200, שלוש החזירו 404, אחת התנתקה. שאר כתובות המדיה לא אומתו; חלקן יהיו מתות או ישנות, והאפליקציה מציגה מצב כשל כן במקום תמונה מזויפת.

**בדיקת תקינות יומית** (`tools/check_health.py`, מחליפה את הוראת העצירה): כל יום נבדקת שביעית מהמצלמות, בקשה אחת בכל רגע לכל שרת, עם הפסקה בין בקשות. רק 404, 410 או דף במקום תמונה נחשבים כישלון, ורק שלושה ברצף מסמנים מצלמה ככבויה.

### ניקוי נתונים

`tools/cleaning.py` מתקן קודים כמו `&#x2F;` בשמות, ומעביר 226 מצלמות בוויומינג ממרכז המדינה למקום האמיתי, לפי שורות אחרות של אותו אתר. 96 כפילויות עם קישור ישן ירדו. 305 מצלמות שהמקור מסר להן רק עיר או מדינה (למשל 205 בסאו פאולו) מסומנות "מיקום משוער". לא הומצא שום מיקום.

### נבדקו ולא נאספו

- **OSIRIS APRR/AREA:** נאסף בתחילה, הוסר לגמרי בביקורת הנתונים בגלל מקור רישיון חלש. קטלוגים אחרים של OSIRIS דולגו: מקור לא ברור לכל שורה (כולל Skyline מסחרי), כתובות יחסיות לפרוקסי, או בלי קואורדינטות. מודול OpenCCTV ומצלמות YouTube שלו נדחו.
- **bzsasson/traffic-camera-sources** (CC BY 4.0): נאספו 1,906 מיקומים, אבל המאגר במכוון לא כולל כתובות תמונה או זרם, אז שום דבר לא נכנס. רישום `sources.json` שלו הוא מפת שלב 2 למקורות רשמיים של DOT ו־511 בארצות הברית.
- **Globescope** (קוד MIT): מתאמים בלבד, בלי מאגר נתונים מחויב. 12 מקורות המפעילים בלי מפתח שלו הם מועמדים לשלב 2.
- **Argus "Global Surveillance Interface"** (טוען 215k ומעלה): אומת כמנופח ומפוקפק. הרוב הוא מגרד OpenCCTV (מעל 200k צמתים), ותנאי OpenCCTV אוסרים גירוד והורדה בכמות, בתוספת Windy ו־ipcamlive. דולג בגלל רישיון ומקור.
- **K0rsantan/reverse-engineered-apis** dot-cameras: לקוחות DOT מתועדים, לעיון בלבד; לא אומת רישיון מאגר ברור, דולג בגלל רישיון.
- **ipcrawl** ו־**xero/w3b.cam:** מצלמות רשת פתוחות שהתגלו דרך Shodan, לא פורסמו בכוונה לציבור. נדחו במפורש.
- **שורות Insecam** ב־gordios45/collector: 91 שורות הוחרגו במפורש בקוד.
- **Windy Webcams** (כ־50k עד 69k): חנוך אישר ב־2026-12-28 הרשמה למפתח חינמי עם ccdesign. כתובות תמונה בחינם פגות תוך כ־10 דקות, מגבלת offset היא 1,000, והפצה מחדש של נתוני ה־API אסורה, לכן Windy לא נכנס למאגר הסטטי. החיבור הנכון הוא קריאת API בזמן טעינה דרך פרוקסי שמחזיק את המפתח כסוד, עם קישור לדף Windy וקרדיט "Webcams provided by windy.com — add a webcam". המתאם (`tools/fetch_windy.py`) קורא `WINDY_API_KEY` מהסביבה בלבד ושולף כברירת מחדל את ישראל בלבד לצורך אימות.

### שלב 2: מקורות רשמיים (לא נאספו עדיין)

Caltrans, TfL JamCams, Digitraffic פינלנד (CC BY 4.0), Hong Kong TD, NZTA, Singapore LTA/data.gov.sg, Norway Vegvesen, Ontario/Alberta 511, Travel Midwest, ASFINAG, NYC DOT, SC511 Iteris GeoJSON, Taiwan THB, Netherlands Rijkswaterstaat, DriveBC, ורישום ה־DOT/511 ב־traffic-camera-sources. **ישראל:** ראו הסעיף הבא. מצלמות התנועה של נתיבי ישראל ונתיבי איילון הן למפעילים בלבד, בלי דף צפייה ציבורי או מקור פתוח שנמצא.

### מדינות ומפה

- מדינות: mledoze/countries (ODbL), מרכזים ודגלים, שמות בעברית מ־CLDR.
- גאומטריית מפה: world-atlas countries-110m (ISC), topojson-client (ISC), hls.js (Apache-2.0). גופנים: Heebo וקרנטינה (OFL).

פרטים: `research/catalogs.md`, `research/official-feeds.md`.

### ישראל: למה 0 ומה הצעד הבא

בישראל יש מצלמות ציבוריות אמיתיות, בעיקר חופים, ירושלים והכותל, מלונות וחיות בר, אבל לא כמאגר מצלמות תנועה פתוח. מאגרי GitHub שנאספו בשלב 1 (Open Eagle Eye, OpenTrafficCamMap, Live Environment Streams ועוד) מכילים אפס שורות מישראל, אומת בנתונים הגולמיים. לא נמצא מאגר GitHub עם קואורדינטות וכתובות תמונה או זרם מישראל ברישיון ברור, ואין כתובות אוצרות ברישיון ברור שאפשר לאסוף הלילה בלי סיכון תנאים. לכן ישראל נשארת 0 במאגר הסטטי.

**עדכון:** סעיף 1 למטה בוצע. האתר והאפליקציה טוענים כ־23 מצלמות מישראל מ־Windy דרך `proxy/windy-worker.js`.

הצעד הבא, לפי הסדר:

1. **Windy Webcams:** כ־24 מצלמות בישראל (ירושלים, חופי תל אביב, יפו, הרצליה, חיפה, אשדוד, קיסריה, אילת ועוד). חנוך אישר ב־2026-12-28 הרשמה למפתח חינמי עם ccdesign ושמירתו כסוד. המתאם מוכן ב־`tools/fetch_windy.py`, קורא `WINDY_API_KEY` מהסביבה בלבד, וברירת המחדל שלו היא `countries=IL`. בגלל פקיעת כתובות התמונה ואיסור ההפצה מחדש, מצלמות Windy ייטענו בזמן אמת דרך פרוקסי ולא ייכנסו לקובצי הנתונים הסטטיים.
2. **רשימה אוצרת ביד** (כ־10 עד 15 מצלמות, עם ייחוס וקישור למפעיל, מסומנת כאוצרת ולא כמאגר): חופי beachcam.co.il בזרם HLS (אין רישיון מפורסם, לכן רק עם ייחוס וקישור חזרה או בקשת רשות), מצלמות הכותל של הקרן למורשת הכותל המערבי בהטמעת YouTube רשמית בלבד, ומצלמות חיות הבר של רשות הטבע והגנים (גמלא, חי בר, החולה).
3. **שלב 2 רשמי:** חיפוש ב־data.gov.il, פורטלי הנתונים הפתוחים של תל אביב וירושלים, ובדיקה אם לנתיבי ישראל או נתיבי איילון יש דף תנועה ציבורי (הראיות כרגע: למפעילים בלבד).

לא בשימוש לישראל: Insecam ו־Shodan, קטלוג DedSec, איגוד OpenWebcamDB (התנאים אוסרים מאגרי מצלמות מתחרים), קטלוגי ARGOS ו־GodsView ו־GlobusLive (הנתונים שלהם, בלי רישיון), ומיקומי מצלמות אכיפה כמצלמות חיות מזויפות.

פרטים: `research/israel-cameras-2026-12-28.md`.

---

## English

### Phase 1 rule

Cameras come **only from open-source GitHub repositories and datasets with a clear license** (Hanoch, 2026-12-28). No official agency websites were ingested in this phase, no private or unsecured cameras, and no Insecam or Shodan style sources. Official feeds are phase 2 candidates only.

### What was ingested

**46,760 cameras after dedupe, from 23 countries.** Raw rows fetched from GitHub: 79,521. Shipped data keeps only rows with an https image or stream (http media is mixed-content blocked on GitHub Pages, and location-only rows cannot show a picture), then dedupes by media URL or coordinates and name.

A data audit dropped http-only rows and one source with weak license provenance (OSIRIS APRR, removed entirely). The numbers here are the honest post-audit numbers, from `data/cameras/index.json`: **37,806** shipped cameras have a still image, **9,296** have a stream (some have both).

| Source (GitHub) | License | Raw | Shipped |
|---|---|---:|---:|
| Open Eagle Eye registry | MIT registry, GeoNames CC BY 4.0 derived fields; images belong to the publishing operators | 26,893 | **25,151** |
| OpenTrafficCamMap (legacy v1) | MIT dataset; images belong to the publishing authorities | 30,237 | **11,959** |
| Live Environment Streams | Data CC BY 4.0 with per-camera operator attribution; streams belong to road authorities | 6,619 | **6,168** |
| OpenTrafficCamMap (master) | MIT dataset; images belong to the publishing authorities | 6,672 | **2,159** |
| OpenTrafficCamMap (US DOT cameras) | MIT dataset; images belong to the publishing authorities | 6,711 | **1,182** |
| Oklahoma TrafficVision via gordios45/collector | Apache-2.0 collector; Oklahoma DOT / OU ITS TrafficVision feed | 360 | **141** |
| **Total shipped** | | | **46,760** |

### Credits

- **Live Environment Streams:** data **CC BY 4.0**, with per-camera operator attribution. Streams belong to the road authorities.
- **GeoNames:** derived fields **CC BY 4.0**, via Open Eagle Eye.
- Images and streams belong to the publishing operators (road authorities and public webcam publishers), not to this project. The app credits the source on every camera card, and the About panel lists the sources.

### Cameras by country

The United States is 39,966 cameras, about 86% of the total. **Israel: 0 cameras in the static dataset, honestly** (about 23 load at runtime from Windy). Not because Israel has no public cameras, it does, but because the open GitHub datasets ingested here genuinely contain zero Israel rows (verified in the raw data), and nothing was invented. See "Israel: why 0, and the next step" below.

| Country | Code | Cameras |
|---|---|---:|
| United States | US | 39,966 |
| Spain | ES | 1,930 |
| South Africa | ZA | 1,004 |
| Hong Kong | HK | 921 |
| Finland | FI | 864 |
| United Kingdom | GB | 555 |
| Indonesia | ID | 329 |
| New Zealand | NZ | 258 |
| Australia | AU | 245 |
| Brazil | BR | 205 |
| Thailand | TH | 155 |
| Norway | NO | 95 |
| Singapore | SG | 90 |
| Taiwan | TW | 53 |
| Japan | JP | 42 |
| Canada | CA | 19 |
| Switzerland | CH | 12 |
| Germany | DE | 11 |
| France | FR | 2 |
| Austria | AT | 1 |
| Italy | IT | 1 |
| Russia | RU | 1 |
| Saudi Arabia | SA | 1 |
| **Total, 23 countries** | | **46,760** |

### Sample verification

One batch of 24 media URLs (6 per catalog source) was checked before the no-probing stop order: 20 returned 200, 3 returned 404, 1 reset. The rest of the media URLs are unverified; some will be dead or stale, and the app shows an honest failure state instead of a fake picture.

**Daily health check** (`tools/check_health.py`, replaces the stop order): a seventh of the cameras each day, one request at a time per host, with a pause between requests. Only 404, 410 or a web page in place of an image count as a failure, and only three in a row mark a camera as down.

### Data cleaning

`tools/cleaning.py` fixes codes such as `&#x2F;` in names, and moves 226 Wyoming cameras from the centre of the state to their real place, taken from other rows of the same site. 96 duplicates with an outdated link were dropped. 305 cameras whose source gave only a city or state (205 of them in Sao Paulo) are marked as an approximate location. No location was made up.

### Investigated, not ingested

- **OSIRIS APRR/AREA:** initially ingested, removed entirely in the data audit for weak license provenance. Other OSIRIS generated catalogues were skipped: unclear per-row provenance (including commercial Skyline), proxy-relative URLs, or no coordinates. Its OpenCCTV module and YouTube cameras were rejected.
- **bzsasson/traffic-camera-sources** (CC BY 4.0): 1,906 locations fetched, but the repo deliberately carries no image or stream URLs, so nothing shipped. Its `sources.json` registry is a phase 2 map of official US DOT and 511 feeds.
- **Globescope** (MIT code): adapters only, no committed dataset. Its 12 keyless operator feeds are phase 2 candidates.
- **Argus "Global Surveillance Interface"** (claims 215k+ streams): verified inflated and dubious. The bulk is an OpenCCTV harvester (200k+ nodes); OpenCCTV terms forbid scraping and bulk download; plus Windy and ipcamlive. Skipped for license and provenance.
- **K0rsantan/reverse-engineered-apis** dot-cameras: documented DOT clients, reference only; no clear dataset license verified, skipped for license.
- **ipcrawl** and **xero/w3b.cam:** Shodan-discovered open webcams, not intentionally public. Explicitly rejected.
- **Insecam rows** in gordios45/collector: 91 rows explicitly excluded in code.
- **Windy Webcams** (about 50k to 69k): Hanoch approved a free-key signup with ccdesign on 2026-12-28. Free-tier image URLs expire in about 10 minutes, listing offset is capped at 1,000, and redistribution of API data is forbidden, so Windy is not merged into the static dataset. The correct integration is a page-load API call through a proxy holding the key as a secret, linking each image to Windy with the credit "Webcams provided by windy.com — add a webcam". The adapter (`tools/fetch_windy.py`) reads `WINDY_API_KEY` from the environment only and defaults to Israel for verification.

### Phase 2 candidates (official feeds, NOT ingested)

Caltrans, TfL JamCams, Digitraffic Finland (CC BY 4.0), Hong Kong TD, NZTA, Singapore LTA/data.gov.sg, Norway Vegvesen, Ontario/Alberta 511, Travel Midwest, ASFINAG, NYC DOT, SC511 Iteris GeoJSON, Taiwan THB, Netherlands Rijkswaterstaat, DriveBC, and the US DOT/511 registry in traffic-camera-sources. **Israel:** see the next section. Netivei Israel and Ayalon Highways traffic cameras are operator-only, with no public viewing page or open feed found.

### Israel: why 0, and the next step

Israel has real public cameras, mostly beaches, Jerusalem and the Kotel, hotels and wildlife, but not as an open traffic-camera dataset. The GitHub datasets ingested in phase 1 (Open Eagle Eye, OpenTrafficCamMap, Live Environment Streams and the rest) contain zero Israel rows, verified in the raw data. No GitHub dataset was found with Israeli coordinates plus image or stream URLs under a clear license, and there are no clearly-licensed hand-curated URLs we can ingest tonight without terms risk. So Israel stays an honest 0 in the static dataset.

**Update:** step 1 below is done. The site and the app load about 23 Israeli cameras from Windy through `proxy/windy-worker.js`.

The next step, in order:

1. **Windy Webcams:** about 24 cameras in Israel (Jerusalem, Tel Aviv beaches, Jaffa, Herzliya, Haifa, Ashdod, Caesarea, Eilat and more). Hanoch approved a free-key signup with ccdesign and secret storage on 2026-12-28. The adapter is ready in `tools/fetch_windy.py`, reads `WINDY_API_KEY` from the environment only, and defaults to `countries=IL`. Because image URLs expire and redistribution is forbidden, Windy cameras load at runtime through a proxy rather than entering the static data files.
2. **Hand-curated list** (about 10 to 15 cameras, with operator attribution and page links, marked as curated, not a dataset): beachcam.co.il beaches over HLS (no published license, so attribution and link back, or ask permission), the Western Wall Heritage Foundation Kotel cameras via official YouTube embeds only, and Israel Nature and Parks Authority wildlife cams (Gamla, Hai-Bar, Hula).
3. **Phase 2 official:** search data.gov.il, the Tel Aviv and Jerusalem open data portals, and check whether Netivei Israel or Ayalon Highways has any public traffic page (current evidence: operator-only).

Not used for Israel: Insecam and Shodan, the DedSec catalog, OpenWebcamDB aggregation (its terms bar competing webcam directories), ARGOS, GodsView and GlobusLive catalogs (their data, no license), and enforcement-camera locations dressed up as live cams.

Detail: `research/israel-cameras-2026-12-28.md`.

### Countries and map

- Countries: mledoze/countries (ODbL) centroids and flags, Hebrew names from CLDR.
- Map geometry: world-atlas countries-110m (ISC), topojson-client (ISC), hls.js (Apache-2.0). Fonts: Heebo and Karantina (OFL).

Detail: `research/catalogs.md`, `research/official-feeds.md`.
