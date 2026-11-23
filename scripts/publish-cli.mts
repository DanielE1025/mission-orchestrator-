/** Upload a folder of mission documents into MBC_DATA_DIR and publish to the COPY flow (or --dry).
 *  Usage: MBC_DATA_DIR=<dir with reference/> MBC_ENV=<.env> node --import tsx scripts/publish-cli.mts [upload-dir] [--dry] */
import { readFileSync, readdirSync } from 'node:fs';
const args = process.argv.slice(2); const dry = args.includes('--dry');
const dir = args.find(a => !a.startsWith('--')) ?? new URL('../demo-package/upload', import.meta.url).pathname;
const { addDocument, clearDocuments, readiness } = await import('../server/documents.ts');
const { publish, missionSummary } = await import('../server/publish.ts');
const { fetchWeather } = await import('../server/weather.ts');
clearDocuments();
for (const f of readdirSync(dir).sort()) if (/\.(md|txt|csv|pdf|docx)$/i.test(f)) await addDocument(f, readFileSync(`${dir}/${f}`));
const rd = readiness(); console.log('readiness', rd.level, `${rd.score}/${rd.total}`);
const mo = missionSummary();
if (mo?.base.lat != null && mo.base.lon != null) { const w = await fetchWeather(mo.base.lat, mo.base.lon, mo.base.name, mo.takeoff); console.log('weather', w.ok ? `${w.summary} ${w.tempC}C wind ${w.windKt}kt @${w.validFor}` : w.error); }
const r = await publish({ dryRun: dry, force: true });
console.log('published', { version: r.version, missionId: r.missionId, docs: r.docCount, crew: r.crewCount, warnings: r.warnings });
