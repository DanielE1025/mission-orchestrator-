/** Print the live weather samples and the integrated risk list for the docs in MBC_DATA_DIR (no writes to Jeen). */
import { readFileSync, readdirSync } from 'node:fs';
const dir = process.argv[2] ?? new URL('../demo-package/upload', import.meta.url).pathname;
const { addDocument, clearDocuments, currentByType } = await import('../server/documents.ts');
const { currentRisks } = await import('../server/publish.ts');
const { refreshWeatherPoints, missionTimes, setInjects } = await import('../server/risks.ts');
clearDocuments();
for (const f of readdirSync(dir).sort()) if (/\.(md|csv)$/i.test(f)) await addDocument(f, readFileSync(`${dir}/${f}`));
const t = missionTimes(currentByType().get('MISSION_ORDER')!.extracted); console.log('times', t);
const w = await refreshWeatherPoints(t);
for (const x of w.samples) console.log(x.name, x.phase, x.time, x.ok ? `${x.summary} wind ${x.windDirDeg}/${x.windKt}G${x.gustKt} xw ${x.crosswindKt} vis ${x.visibilityKm} cloud ${x.cloudPct} dust ${x.dustUgm3} sunset ${x.sunset} night ${x.night}` : x.error);
for (const r of currentRisks()) console.log(r.severity.padEnd(8), r.category.padEnd(8), r.audience.padEnd(9), r.title);
setInjects(['haze_target', 'crosswind_home', 'storm_alternate']); console.log('--- with all injects');
for (const r of currentRisks().filter(r => r.injected)) console.log(r.severity.padEnd(8), r.title);
