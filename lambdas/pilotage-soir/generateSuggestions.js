'use strict';

// Same duplication pattern as expo-push.js across push-morning/push-evening:
// each Lambda is deployed as an independent zip, so this file is kept
// byte-identical in lambdas/api and lambdas/pilotage-soir rather than pulled
// from a shared layer.
//
// 1.5.0 : la réalisation est transmise par goalForPrompt (titre concret,
// échéance, obstacle principal, levier) et les suggestions visent d'abord
// l'obstacle et le levier. Date du jour et pays dans le prompt. Modèle inchangé.

const Anthropic = require('@anthropic-ai/sdk');
const { goalForPrompt, contexteBlock } = require('./goalContext');

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

async function generateSuggestions(profil, tachesCompletees = [], suggestionsExistantes = [], contexte = null) {
  const goal = goalForPrompt(profil);
  const cibleBlock = goal.mainObstacle
    ? `\n\nObstacle principal : ${goal.mainObstacle}.${goal.lever ? ` Levier choisi : ${goal.lever}.` : ''}
Au moins deux suggestions sur trois doivent faire progresser directement ce levier ou lever cet obstacle.`
    : '';

  const historique = [...tachesCompletees, ...suggestionsExistantes];
  const historiqueBlock = historique.length > 0
    ? `\n\nVoici les tâches déjà complétées ou déjà suggérées pour cet objectif -- ne propose jamais de suggestion équivalente ou trop similaire à celles-ci :\n${historique.map(c => `- ${c}`).join('\n')}`
    : '';

  const prompt = `Tu es un assistant de coaching comportemental. Voici une réalisation active de l'utilisateur, qui n'a actuellement aucune tâche active associée :
${JSON.stringify(goal, null, 2)}${cibleBlock}${historiqueBlock}${contexteBlock(contexte)}

Propose entre 2 et 5 tâches concrètes et actionnables, cohérentes avec cette réalisation, que l'utilisateur pourrait ajouter à sa liste de tâches. Chacune se fait en moins de 2 heures, commence par un verbe et tutoie l'utilisateur. Aucun conseil financier, médical ou juridique personnalisé (pas de montant, de dose ou de démarche juridique recommandés) : des actions, pas des conseils.
Dispositifs publics (programmes, comptes enregistrés, aides, crédits d'impôt, ex. CELIAPP, RAP) : si tu en cites un, présente-le uniquement comme une piste à vérifier sur la source officielle, en nommant cette source (ex. « Vérifier sur canada.ca si le CELIAPP peut s'appliquer à ta situation »). Jamais de montant, de plafond, de taux ni d'avantage fiscal, jamais de recommandation de l'ouvrir ou d'y cotiser : ce n'est pas un conseil financier personnalisé.

Réponds UNIQUEMENT en JSON (tableau de 2 à 5 éléments) :
[
  {
    "content": "...",
    "category": "admin|revenu|projet|personnel"
  }
]`;

  const response = await client.messages.create({
    model: 'claude-sonnet-4-6',
    max_tokens: 512,
    system: 'Tu es un assistant de coaching comportemental. Réponds uniquement en JSON valide, sans markdown, sans explication.',
    messages: [{ role: 'user', content: prompt }],
  });

  const text = response.content[0].text.trim();
  const match = text.match(/\[[\s\S]*\]/);
  if (!match) throw new Error(`Réponse Claude invalide : ${text}`);
  const suggestions = JSON.parse(match[0]);
  return suggestions.slice(0, 5);
}

module.exports = { generateSuggestions };
