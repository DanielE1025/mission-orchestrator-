# MBC Command Console

A local dashboard for the MBC briefing demo: crew board, command inbox (approve / reject / forward), standby call-up, readiness, live log, and a demo reset. It runs on `127.0.0.1:4310` only. Every Jeen and Langflow call goes through the local server, which reads `.env`; no key ever reaches the browser.

## Run

```bash
npm install
npm run demo            # build the UI and start the server (mock by default)
```

Live mode, on the **copy** agent, flow and channel only:

```bash
MBC_MODE=live \
MBC_COMMANDER_ID=...        `# commander identity for decisions: server env only, never commit` \
MBC_ALLOW_LIVE_RESET=1      `# enables the reset button (DELETE on mbc-console-bus only)` \
npm run demo
```

- Secrets come from `MBC_ENV` or the default `.env` path: `JEEN_API_KEY`, `JEEN_JWT`, and for real voice `JEEN_TALK_USER_TOKEN`. When a variable is missing, startup names it and exits; values are never printed.
- Without `JEEN_TALK_USER_TOKEN` the call window runs in mock voice (simulation buttons) while the bus stays live.
- Without `MBC_ALLOW_LIVE_RESET=1` the reset button stays visible but disabled ("האיפוס כבוי במצב חי").

## Safety rails (enforced in code, covered by tests)

- `assertCopiesSafe()` at startup refuses an original id (flow 03, Agent 03, tool 03) or the DO-NOT-USE agent, and any channel other than `mbc-console-bus`.
- An outbound allowlist (`server/guard.ts`) permits only: run on the copy flow, read and (flagged) DELETE of `mbc-console-bus`, and Jeen Talk `/chat/new` and `/livekit/token` with `agent_id` set to the copy agent. `mbc-command-bus` and the originals are denied.
- Codes are redacted on the server before anything reaches the browser; user speech is never shown in the call window; `tool_calls` are dropped unread.
- The API accepts only our own Host and Origin, and every write needs `X-MBC-Console: 1` (CSRF and DNS-rebinding guard).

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

## Dev

`npm test` (vitest), `npm run typecheck` (server and web), `npm run dev` (mock server with watch), `npx vite web` (UI dev server on :5173, proxied to :4310).
