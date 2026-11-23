const { refreshGeo, geoDocText } = await import('../server/geo.ts');
const g = await refreshGeo(true); console.log(g?.error ?? '', g?.pois.map(p => `${p.kind} ${p.name} ${p.distanceKm}km near ${p.near}${p.military ? ' (mil)' : ''}`).join('\n')); console.log(geoDocText());
