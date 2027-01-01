// Mise à jour à la main du pool: ajoute à index.html les matchs terminés selon Wikipedia (score, buts, aides).
// Usage: node maj-wiki.js index.html [fichier-wikitexte]   (sans fichier, lit Wikipedia)
// Chiffres provisoires: les matchs ajoutés vont dans "prov" jusqu'à ce que les stats de l'IIHF les remplacent.
// Seuls des nombres et des équipes connues sont écrits dans la page, jamais du texte de Wikipedia.
const fs = require('fs');
const [page, src] = process.argv.slice(2);
const URL_WIKI = 'https://en.wikipedia.org/w/api.php?action=parse&page=2027_World_Junior_Ice_Hockey_Championships&prop=wikitext&format=json&formatversion=2';
const maintenant = process.env.MAINTENANT ? new Date(process.env.MAINTENANT) : new Date();
const lire = h => new Function(h.slice(h.indexOf('const P={'), h.indexOf('const C={')) + ';return {P,G,E,NOMS,podium,mvp,prov}')();
const simple = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/ø/g, 'o').replace(/ł/g, 'l').replace(/[^a-z .-]/g, '').trim();
const champ = (b, k) => (b.match(new RegExp(`^\\|\\s*${k}\\s*=(.*)$`, 'm')) || [])[1]?.trim() || '';

(async () => {
  let html = fs.readFileSync(page, 'utf8');
  const {P, G, podium} = lire(html), C = new Function('return ' + html.match(/const C=(\{.*?\});/)[1])();
  let wiki;
  if (src) wiki = fs.readFileSync(src, 'utf8');
  else {
    const r = await fetch(URL_WIKI, {headers: {'User-Agent': 'hockey-pool-scores/1.0'}, signal: AbortSignal.timeout(30000)});
    if (!r.ok) throw Error('Wikipedia ne répond pas (' + r.status + ')');
    wiki = (await r.json()).parse.wikitext;
  }

  const joueur = (eq, brut) => {
    const s = simple(brut), c = Object.keys(P).filter(k => P[k][1] === eq).map(k => [k, simple(P[k][0]).split(' ')]);
    const essais = [x => x.slice(1).join(' ') === s, x => x.join(' ') === s,
      x => { const m = s.match(/^([a-z]+)\.? (.+)$/); return m && x.slice(1).join(' ') === m[2] && x[0].startsWith(m[1]); },
      x => x.join(' ').endsWith(' ' + s),
      x => x.at(-1) === s.split(' ').at(-1)]; // autre prénom (Mike/Michael): nom de famille unique dans l'équipe
    for (const t of essais) { const m = c.filter(x => t(x[1])); if (m.length === 1) return m[0][0]; if (m.length > 1) return null; }
    return null;
  };
  // "[[A|B]] ([[C]], D) (PP) – 12:34 / ..." -> [[buteur, passeurs...], ...]
  const buts = t => t.replace(/<!--[^]*?-->|<ref[^>]*\/>|<ref[^]*?<\/ref>|\{\{[^}]*\}\}|<[^>]*>/g, '').replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1')
    .split(/\s\/\s/).map(x => x.trim()).filter(Boolean).map(x => {
      const y = x.replace(/\d+:\d+/g, '').replace(/\(\s*(?:(?:[A-Z]{2,4}\d?|\d[A-Z])[,\s]*)+\)/g, '').replace(/^[\s–—-]+|[\s–—-]+$/g, '');
      const m = y.match(/^([^()]+?)\s*(?:\(([^()]*)\))?$/);
      return m && [m[1], ...(m[2] || '').split(',')].map(s => s.trim()).filter(s => s && !/^unassisted$/i.test(s));
    });

  const ajoutes = [], attente = [];
  for (const b of wiki.split(/^\| *date +=/m).slice(1)) {
    const bloc = '| date =' + b, d = champ(bloc, 'date').replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1').match(/(December|January) (\d+), (\d{4})/), h = champ(bloc, 'time').match(/^(\d+):(\d\d) ?([ap])m/i);
    if (!d || !h) continue;
    const quand = `${d[3]}-${d[1] === 'January' ? '01' : '12'}-${d[2].padStart(2, '0')}T${String(+h[1] % 12 + (/p/i.test(h[3]) ? 12 : 0)).padStart(2, '0')}:${h[2]}`;
    const [e1, e2] = ['team1', 'team2'].map(k => (champ(bloc, k).match(/\{\{ihj(?:-rt)?\|([A-Z]{3})/) || [])[1]);
    const g = G.find(x => x[0] === quand);
    if (!g || !C[e1] || !C[e2] || e1 === e2) continue;
    const ecrire = v => {
      const re = new RegExp(`\\['${quand}',[^\\]]*\\]`);
      if (!re.test(html)) throw Error('match introuvable dans la page: ' + quand);
      html = html.replace(re, () => '[' + v.map(x => x === null ? 'null' : typeof x === 'number' ? x : x.includes("'") ? `"${x}"` : `'${x}'`).join(',') + ']');
      g.splice(0, g.length, ...v);
    };
    if (g.length < 4) ecrire([quand, e1, null, e2, null, '', g[1]]); // éliminatoires: équipes maintenant connues
    if (g[2] !== null) continue;
    const nom = `${C[e1]} – ${C[e2]}`, sc = champ(bloc, 'score'), n = sc.match(/^(\d+)\s*[–-]\s*(\d+)/);
    if (![g[1], g[3]].includes(e1) || ![g[1], g[3]].includes(e2)) { attente.push(`${nom} : équipes différentes de la page`); continue; }
    if (!n) continue;
    const s1 = +n[1], s2 = +n[2], gras = ['team1', 'team2'].map(k => champ(bloc, k).startsWith("'''"));
    const fini = s1 !== s2 && gras[0] === s1 > s2 && gras[1] === s2 > s1 && maintenant - new Date(quand + ':00-06:00') > 130 * 6e4;
    if (!fini) { attente.push(`${nom} : pas encore final`); continue; }
    const fin = /GWS|shootout|\bSO\b/i.test(sc) ? 'T' : /OT|overtime/i.test(sc) ? 'P' : '';
    const pts = {}, pb = []; let hors = 0;
    for (const [eq, t, s, gagne] of [[e1, 'goals1', s1, s1 > s2], [e2, 'goals2', s2, s2 > s1]]) {
      const L = buts(champ(bloc, t)), voulu = s - (fin === 'T' && gagne ? 1 : 0);
      if (L.length !== voulu || L.includes(null)) { pb.push('les buteurs ne sont pas tous sur Wikipedia'); continue; }
      for (const but of L) but.forEach((x, i) => {
        const k = joueur(eq, x);
        if (!k && i && but.length <= 3 && !Object.keys(P).some(c => P[c][1] === eq && simple(P[c][0]).split(' ').at(-1) === simple(x).split(' ').at(-1))) { hors++; return; } // passe d'un gardien ou d'un joueur absent de la page
        if (!k || but.length > 3) pb.push('joueur non reconnu (' + eq + ')'); else (pts[k] ??= [0, 0])[i ? 1 : 0]++;
      });
    }
    if (pb.length) { attente.push(`${nom} (${s1}–${s2}) : ${[...new Set(pb)].join(', ')}`); continue; }
    const v = g[1] === e1 ? [s1, s2] : [s2, s1];
    ecrire([quand, g[1], v[0], g[3], v[1], ...(g[6] ? [fin, g[6]] : fin ? [fin] : [])]);
    for (const [k, [bu, ai]] of Object.entries(pts)) {
      const re = new RegExp(`(\\b${k}:\\["[^"]+",'[A-Z]{3}',\\d+),(\\d+),(\\d+)`);
      if (!re.test(html)) throw Error('joueur introuvable dans la page: ' + k);
      html = html.replace(re, (_, a, x, y) => `${a},${+x + bu},${+y + ai}`);
    }
    html = html.replace(/const prov=\[([^\]]*)\]/, (_, x) => `const prov=[${x ? x + ',' : ''}'${quand}']`);
    ajoutes.push(`${nom} : ${s1}–${s2}${fin === 'P' ? ' en prolongation' : fin === 'T' ? ' aux tirs de barrage' : ''}${hors ? ` (${hors} passe${hors > 1 ? 's' : ''} hors liste, gardien probable)` : ''}`);
  }

  if (ajoutes.length) {
    // ordre des groupes: points, moins de matchs joués, différentiel, buts pour, sinon l'ordre actuel
    html = html.replace(/const GR=(\{.*?\});/, (_, x) => {
      const GR = new Function('return ' + x)();
      const fiche = t => { const s = [0, 0, 0, 0]; for (const g of G) { if (g[0] > '2027' || g[2] == null || (g[1] !== t && g[3] !== t)) continue; const [f, a] = g[1] === t ? [g[2], g[4]] : [g[4], g[2]]; s[0] += f > a ? (g[5] ? 2 : 3) : g[5] ? 1 : 0; s[1]--; s[2] += f - a; s[3] += f; } return s; };
      const duel = (a, b) => { const g = G.find(g => g[0] < '2027' && g[2] != null && [g[1], g[3]].includes(a) && [g[1], g[3]].includes(b)); return g ? ((g[1] === a) === (g[2] > g[4]) ? -1 : 1) : 0; };
      for (const k in GR) {
        const f = Object.fromEntries(GR[k].map(t => [t, fiche(t)])), seuls = p => GR[k].filter(t => f[t][0] === p).length === 2;
        GR[k] = GR[k].map((t, i) => [t, i]).sort(([a, i], [b, j]) => f[b][0] - f[a][0] || (f[a][1] === f[b][1] && seuls(f[a][0]) && duel(a, b)) || f[b][1] - f[a][1] || f[b][2] - f[a][2] || f[b][3] - f[a][3] || i - j).map(x => x[0]);
      }
      return `const GR={${Object.entries(GR).map(([k, v]) => `${k}:[${v.map(t => `'${t}'`)}]`)}};`;
    });
    // podium, une fois les deux matchs de médaille joués
    const [br, or] = ['2027-01-05T15:30', '2027-01-05T19:30'].map(q => G.find(g => g[0] === q)), gp = g => g[2] > g[4] ? [g[1], g[3]] : [g[3], g[1]];
    if (podium.every(x => !x) && br?.[2] != null && or?.[2] != null) html = html.replace('const podium=[null,null,null]', `const podium=['${gp(or).join("','")}','${gp(br)[0]}']`);
  }

  new Function(html.split('<script>').at(-1).split('</script>')[0]); // la page doit rester valide
  const change = html !== fs.readFileSync(page, 'utf8');
  if (change) fs.writeFileSync(page, html);
  const D = lire(html), pt = k => D.P[k][3] + D.P[k][4];
  const T = D.E.map(e => [D.NOMS[e.k][0], e.j.reduce((s, k) => s + pt(k), 0) + e.m.reduce((s, t, i) => s + (D.podium[i] === t ? 5 : D.podium.includes(t) ? 3 : 0), 0) + (D.mvp && D.mvp === e.v ? 5 : 0)]).sort((a, b) => b[1] - a[1]);
  const out = [ajoutes.length ? '## Page mise à jour' : change ? '## Équipes des éliminatoires ajoutées' : '## Rien de nouveau à ajouter',
    ...ajoutes.map(x => '- ' + x), ...(attente.length ? ['', '**En attente**', ...attente.map(x => '- ' + x)] : []),
    '', '**Classement**', ...T.map(([n, t], i) => `${i + 1}. ${n} : ${t}`), '', '[Voir la page](https://zacharymichaud.github.io/pool-wjc-2027/)', ''].join('\n');
  console.log(out);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, out);
})().catch(e => { console.error('ERREUR: ' + e.message + '. Rien n\'a été écrit.'); if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, '## Erreur\n' + e.message + '\n'); process.exit(1); });
