> **Superseded.** The current demo script is [`dashboard/DEMO-SCRIPT.md`](dashboard/DEMO-SCRIPT.md) (v6.1, Hebrew). This v5 file is kept only for its fallback section.

# Demo script (about 4 minutes)

Before: `MBC_MODE=live MBC_COMMANDER_ID=… MBC_ALLOW_LIVE_RESET=1 npm run demo`, open `http://127.0.0.1:4310`, and press **איפוס דמו**. All crew show "לא נקרא".

1. **Daniel's call.** On Daniel's card press **התחל שיחה**. The window shows "מכין את השיחה עבור סרן דניאל…". Wait until the agent addresses him by name, then say Daniel's own code when asked (never on screen).
   - **If the code is rejected:** the card stays on "ממתין לזיהוי". Say the full code again, slowly, in one breath; the agent keeps the last code it heard, so a partial correction won't work. Don't switch to the fallback for this.
2. **Weather and threats.** Ask about weather and threats. The log shows the turn and Daniel's card moves to "בשיחה" (it reaches "תדריך הושלם" only after the summary topic).
3. **Maya is sick.** Call Maya; she reports she's sick. A request appears in the inbox as "בקשה #1" with Noa suggested as the replacement.
4. **Approve.** Press **אשר**. After about 10 s it reads "ממתין לאישור מהערוץ…"; it shows "אושר" only once the decision is on the channel. Don't press again.
5. **Call up Noa.** In the standby panel press **קריאה** for Noa. Once the call-up record arrives she shows "הוקפצה ✓", replacing Maya.
6. **Daniel hears it.** Call Daniel again (new session, code again; the card shows "ממתין לזיהוי" until the channel has his record) and ask for updates; the agent tells him about the approval and Noa.
7. End: press **איפוס דמו** to clear `mbc-console-bus`.

<!-- Included verbatim from ../DEMO-FALLBACK.md (Rollo). Edit there, then re-sync. -->
## גיבוי לדמו: מעבר ל־Agent 03 המקורי
מקטע להכללה בתסריט הדמו וב־README (רולו). ההחלטה של דניאל: בדמו משתמשים בעותק; אם יש רגרסיה, חוזרים ל־Agent 03 המקורי.

### מתי עוברים
עוברים לגיבוי רק אם אחד מאלה קורה **פעמיים ברצף** בחזרה הגנרלית או בדמו:
- חלון השיחה לא מתחבר או נופל (שגיאה, אין קול) גם אחרי "התחבר מחדש".
- הסוכן בעותק לא מזהה קוד נכון, או עונה תשובות שגויות לשאלות של `DEMO-SCRIPT.md`.
- בקשה לא מופיעה בתיבת הפיקוד תוך 30 שניות.

תקלה בקונסולה בלבד (תצוגה, SSE) **אינה** סיבה לעבור: השיחות עדיין עובדות, ואפשר להציג את ההחלטה דרך שיחה עם רון בעותק.

### מה הגיבוי כולל, ומה לא
הגיבוי הוא בדיוק התסריט הישן `DEMO-SCRIPT.md` (2026-11-19), **בלי קונסולה ובלי כוננים**:
| יכולת | בעותק (הדמו הראשי) | בגיבוי (Agent 03 המקורי) |
|---|---|---|
| קונסולת פיקוד | כן | לא: הקונסולה קוראת רק את `mbc-console-bus` ותישאר ריקה. לסגור אותה. |
| "התחל שיחה" מהקונסולה, בלי התחברות | כן | לא: נכנסים ידנית ל־talk.jeenai.app ← ארגון Test ← Agents ← **Agent 03** (לא "backup" ולא "Console") ← Test ← Start with Voice |
| הסוכן פונה בשם, מבקש רק קוד | כן | לא: אומרים שם + קוד |
| אישור מהקונסולה | כן | לא: האישור נעשה בשיחה קולית עם רון ("מה ממתין לי?" ← "מאשר"), שיחה 3 בתסריט הישן |
| קריאה לנועה אדלר | כן | לא: נועה וגיל לא קיימים ב־roster של המקורי. מזכירים בעל פה שהמחליפה אושרה. |
| איפוס דמו | כן (רק `mbc-console-bus`) | **לא**: אסור לאפס את `mbc-command-bus`. אומת ב־12:27: יש בו 5 רשומות מ־19/11, 18:40–18:41 (שעון ישראל). |

### לפני הדמו (דניאל בלבד)
- הבדיקה אם `mbc-command-bus` נקי, והחלטה מה לעשות אם לא, נשארות בידיים של דניאל. הצוות לא קורא ולא מנקה אותו לצורך הדמו.
- להשאיר טאב מחובר מראש ל־talk.jeenai.app בארגון Test, כדי שהמעבר ייקח פחות מדקה.

### מה אומרים לקהל במעבר
"נעבור לגרסה היציבה של הסוכן. הקול והתדריך זהים; את מסך הפיקוד נראה אחר כך." (משפט אחד, בלי להיכנס לתקלה.)
