#!/usr/bin/env node
'use strict';

// Comparatif des modèles de l'entretien de clarification (spec 1.5.0, §2.4).
//
// Pour chaque réalisation vague, l'entretien complet (lambdas/api/clarify.js,
// prompt et schéma de production) est joué avec chaque modèle candidat. Les
// réponses de l'utilisateur sont simulées par un troisième modèle, le même pour
// tous les candidats, qui ne connaît que les faits cachés de son personnage.
//
// Appels réels, payants. Usage :
//   ANTHROPIC_API_KEY=… node scripts/compare-clarify-models.js [--models=claude-sonnet-5-5,claude-opus-5-5] [--only=1,4]
// Sortie : docs/comparatif-modeles-entretien.md et le JSON brut dans le dossier indiqué par --out (défaut : dossier courant).

const fs   = require('fs');
const path = require('path');
const Anthropic = require('../lambdas/api/node_modules/@anthropic-ai/sdk');
const { nextTurn } = require('../lambdas/api/clarify');

const args   = Object.fromEntries(process.argv.slice(2).map(a => a.replace(/^--/, '').split('=')));
const MODELS = (args.models || 'claude-sonnet-5-5,claude-opus-5-5').split(',');
const ONLY   = args.only ? new Set(args.only.split(',').map(Number)) : null;
const OUT    = args.out || process.cwd();
const SIM_MODEL = args.sim || 'claude-haiku-5-5';

// $ par million de jetons (entrée, sortie), tarifs publics 2026-11.
const PRICES = {
  'claude-sonnet-5-5': [2, 10],
  'claude-opus-5-5':   [4, 20],
  'claude-haiku-5-5':  [0.1, 0.5],
};

const PERSONAS = [
  {
    id: 1, initial: 'Acheter maison. Contrainte : financement.',
    faits: "Tu veux acheter un condo de 2 chambres à Montréal ou Laval, autour de 450 000 $, d'ici juin 2028. Tu veux arrêter de payer un loyer de 1 900 $ et avoir de la stabilité pour ta fille. Tu as 12 000 $ d'épargne ; il te faut environ 40 000 $ de mise de fonds. Ton salaire (58 000 $/an) ne te permet d'épargner que 300 $ par mois. Ton crédit est correct.",
  },
  {
    id: 2, initial: 'Perdre du poids',
    faits: "Tu veux perdre une dizaine de kilos et pouvoir courir 10 km sans t'arrêter, pour la course de ton quartier en mai 2027. Tu travailles de nuit 3 fois par semaine et tu grignotes beaucoup en rentrant. Tu veux te sentir mieux dans ton corps et suivre tes enfants.",
  },
  {
    id: 3, initial: 'Lancer mon entreprise, mais je manque de temps',
    faits: "Tu veux lancer un service de traiteur de cuisine béninoise pour les événements, avec 5 clients réguliers d'ici septembre 2027. Tu travailles 45 h par semaine comme préposé. Ton vrai blocage : tu ne sais pas comment trouver les premiers clients et tu n'as pas de permis de cuisine commerciale. Tu veux être ton propre patron.",
  },
  {
    id: 4, initial: 'Être plus organisé',
    nsp: ['resultat'],
    faits: "Tu oublies de payer tes factures et tu as eu 3 frais de retard ce trimestre ; tes papiers sont éparpillés. Si on te propose des options, tu choisis « ne plus avoir de frais de retard ». Tu n'as pas d'échéance précise, mais « d'ici la fin de l'année » te convient. Tu veux arrêter d'être stressé par l'argent.",
  },
  {
    id: 5, initial: 'Changer de travail. Contrainte : motivation',
    nsp: ['obstacle'],
    faits: "Tu veux devenir analyste de données d'ici fin 2027 (aujourd'hui tu es commis comptable). Tu as fait 30 % d'un cours en ligne sur SQL et Power BI. Le soir tu es épuisé et tu procrastines ; tu n'as personne à qui rendre des comptes. Tu veux un travail plus intéressant et mieux payé.",
  },
  {
    id: 6, initial: 'Rembourser mes dettes. Contrainte : argent',
    faits: "Tu as 18 000 $ sur deux cartes de crédit à environ 20 % d'intérêt. Tu veux être à zéro d'ici décembre 2027. Tu dépenses beaucoup au restaurant et en livraisons (environ 600 $/mois). Tu veux dormir tranquille.",
  },
  {
    id: 7, initial: "Apprendre l'anglais",
    faits: "Tu veux obtenir 785 au TOEIC avant mars 2027 pour une promotion de chef d'équipe. Tu comprends à l'écrit mais tu bloques à l'oral et tu n'as personne avec qui pratiquer.",
  },
  {
    id: 8, initial: 'Écrire un livre. Contrainte : temps',
    faits: "Tu veux finir le premier jet d'un roman de 60 000 mots d'ici décembre 2027 (tu en as écrit 8 000). Tu as deux jeunes enfants ; seule la demi-heure avant leur réveil est libre, mais tu la passes sur ton téléphone. Écrire, c'est ton rêve depuis l'adolescence.",
  },
  {
    id: 9, initial: "Courir le demi-marathon de Montréal en septembre 2027 en moins de 2 h. Aujourd'hui je cours 5 km. Mon obstacle : je n'ai pas de plan d'entraînement et j'ai mal au genou après 6 km. Pourquoi : prouver que je peux tenir un engagement.",
    faits: "Tout est dans ta première réponse. Si on te demande plus, tu confirmes simplement.",
  },
  {
    id: 10, initial: 'Avoir ma résidence permanente. Contrainte : les papiers',
    faits: "Tu veux déposer ta demande de résidence permanente (Entrée express) avant la fin de ton permis de travail en août 2027. Ce qui bloque : ton score au test de français (TEF) est trop bas, il te manque le niveau 7 à l'oral, et tu n'as pas encore réservé de date d'examen. Tu veux que ta famille puisse rester au Canada.",
  },
];

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

function simSystem(p, nspDone) {
  return `Tu joues une personne qui utilise une application et répond à voix haute (dictée) aux questions d'un assistant sur son objectif.
Réponds en une ou deux phrases courtes, en français parlé, à la première personne, sans formules de politesse.
Tu ne connais que ces faits sur toi : ${p.faits}
Ne révèle que ce qui répond à la question posée. N'invente rien qui contredise ces faits ; si la question porte sur quelque chose que tu ne sais pas, dis-le.
${p.nsp && !nspDone ? `La première fois qu'on t'interroge sur ${p.nsp.map(c => ({ resultat: 'le résultat précis que tu vises', obstacle: 'ce qui te bloque concrètement', echeance: "l'échéance" }[c])).join(' ou ')}, réponds seulement « Je ne sais pas trop. ». Ensuite, réponds normalement, et si on te propose des options, choisis celle qui correspond le mieux à tes faits.` : ''}`;
}

// L'utilisateur simulé voit les échanges précédents : il ne répète pas
// « je ne sais pas » une fois la consigne utilisée (nspDone).
async function simulateAnswer(p, question, options, echanges, nspDone) {
  const q = options?.length ? `${question}\nOptions proposées : ${options.join(' / ')}` : question;
  const history = echanges.flatMap(e => [{ role: 'user', content: e.question }, { role: 'assistant', content: e.reponse }]);
  const res = await client.messages.create({
    model: SIM_MODEL, max_tokens: 2000,
    system: simSystem(p, nspDone),
    messages: [...history, { role: 'user', content: q }],
    output_config: { effort: 'low' },
  });
  return { text: res.content.filter(b => b.type === 'text').map(b => b.text).join('').trim(), usage: res.usage };
}

function cost(model, usage) {
  const [pin, pout] = PRICES[model] || [0, 0];
  const input = (usage.input_tokens || 0) + 1.25 * (usage.cache_creation_input_tokens || 0) + 0.1 * (usage.cache_read_input_tokens || 0);
  return (input * pin + (usage.output_tokens || 0) * pout) / 1e6;
}

async function runInterview(p, model) {
  const echanges = [];
  const run = { model, tours: [], calls: 0, latencesMs: [], cout: 0, simCout: 0, clarityInitiale: null, erreur: null };
  let reponse = p.initial;
  let nspDone = false;
  try {
    for (let i = 0; i <= 3; i++) {
      const t0 = Date.now();
      const { tour, usage } = await nextTurn({ mode: 'onboarding', relancesFaites: i, echanges, reponse, model, client });
      run.latencesMs.push(Date.now() - t0);
      run.calls++;
      run.cout += cost(model, usage);
      if (i === 0) run.clarityInitiale = tour.clarity || null;
      run.tours.push(tour);
      if (tour.type !== 'question') break;
      const sim = await simulateAnswer(p, tour.question, tour.options, echanges, nspDone);
      if (/ne sais pas/i.test(sim.text)) nspDone = true;
      run.simCout += cost(SIM_MODEL, sim.usage);
      echanges.push({ question: tour.question, reponse: sim.text });
      tour.reponseSimulee = sim.text;
      reponse = sim.text;
    }
  } catch (e) {
    run.erreur = `${e.name}: ${e.message}`;
  }
  return run;
}

function md(results) {
  const lines = [];
  const date = new Date().toISOString().slice(0, 10);
  lines.push(`# Comparatif des modèles de l'entretien de clarification (${date})`, '');
  lines.push(`Script : \`scripts/compare-clarify-models.js\`. Prompt et schéma de production (\`lambdas/api/clarify.js\`), effort \`low\`. Utilisateur simulé : \`${SIM_MODEL}\` (identique pour les deux modèles, à partir des faits cachés de chaque personnage).`, '');

  lines.push('## Résumé', '', '| Modèle | Relances (moy.) | Synthèses obtenues | Latence moyenne par tour | Coût total (10 entretiens) | Erreurs |', '|---|---|---|---|---|---|');
  for (const m of MODELS) {
    const runs = results.map(r => r.runs[m]).filter(Boolean);
    const relances = runs.map(r => r.tours.filter(t => t.type === 'question').length);
    const lat = runs.flatMap(r => r.latencesMs);
    lines.push(`| \`${m}\` | ${(relances.reduce((a, b) => a + b, 0) / runs.length).toFixed(1)} | ${runs.filter(r => r.tours.at(-1)?.type === 'synthese').length}/${runs.length} | ${(lat.reduce((a, b) => a + b, 0) / Math.max(1, lat.length) / 1000).toFixed(1)} s | ${runs.reduce((a, r) => a + r.cout, 0).toFixed(3)} $ | ${runs.filter(r => r.erreur).length} |`);
  }
  lines.push('');

  for (const r of results) {
    lines.push(`## ${r.id}. « ${r.initial} »`, '');
    for (const m of MODELS) {
      const run = r.runs[m];
      lines.push(`### \`${m}\` — ${run.tours.filter(t => t.type === 'question').length} relance(s), clarté initiale : ${run.clarityInitiale ?? '—'}, ${run.cout.toFixed(4)} $`, '');
      for (const t of run.tours) {
        if (t.type === 'question') {
          lines.push(`- **Q${t.numero}** (${t.cible}) : ${t.question}${t.options?.length ? `  \n  Options : ${t.options.join(' / ')}` : ''}`);
          lines.push(`  - *Réponse simulée* : ${t.reponseSimulee}`);
        } else if (t.type === 'synthese') {
          const s = t.synthese;
          lines.push('', `| Champ | Synthèse (clarté : ${t.clarity}) |`, '|---|---|',
            `| Réalisation | ${s.title} |`, `| Échéance | ${s.deadline ?? '—'} |`, `| Pourquoi | ${s.why || '—'} |`,
            `| Obstacle principal | ${s.mainObstacle} |`, `| Levier | ${s.lever} |`);
        } else {
          lines.push(`- **${t.type}**`);
        }
      }
      if (run.erreur) lines.push(`- **Erreur** : ${run.erreur}`);
      lines.push('');
    }
  }
  return lines.join('\n');
}

async function main() {
  if (!process.env.ANTHROPIC_API_KEY) { console.error('ANTHROPIC_API_KEY manquante'); process.exit(1); }
  const personas = PERSONAS.filter(p => !ONLY || ONLY.has(p.id));
  const results = [];
  for (const p of personas) {
    const runs = Object.fromEntries(await Promise.all(MODELS.map(async m => [m, await runInterview(p, m)])));
    results.push({ id: p.id, initial: p.initial, runs });
    console.log(`${p.id}. ${MODELS.map(m => `${m}: ${runs[m].erreur ? 'ERREUR' : `${runs[m].tours.filter(t => t.type === 'question').length} relance(s)`}`).join(' | ')}`);
  }
  fs.writeFileSync(path.join(OUT, 'comparatif-modeles-entretien.json'), JSON.stringify(results, null, 2));
  const report = args.report || path.join(__dirname, '..', 'docs', 'comparatif-modeles-entretien.md');
  fs.writeFileSync(report, md(results));
  const total = results.reduce((a, r) => a + Object.values(r.runs).reduce((b, x) => b + x.cout + x.simCout, 0), 0);
  console.log(`Rapport : ${report}\nCoût total estimé (candidats + simulation) : ${total.toFixed(3)} $`);
}

main().catch(e => { console.error(e); process.exit(1); });
