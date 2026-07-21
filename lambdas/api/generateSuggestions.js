'use strict';

// Same duplication pattern as expo-push.js across push-morning/push-evening:
// each Lambda is deployed as an independent zip, so this file is kept
// byte-identical in lambdas/api and lambdas/pilotage-soir rather than pulled
// from a shared layer.

const Anthropic = require('@anthropic-ai/sdk');

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

async function generateSuggestions(profil) {
  const prompt = `Tu es un assistant de coaching comportemental. Voici un objectif (profil) actif de l'utilisateur, qui n'a actuellement aucune tâche active associée :
${JSON.stringify({ nom: profil.nom, nonNegociables: profil.nonNegociables || [] }, null, 2)}

Propose entre 2 et 5 tâches concrètes et actionnables, cohérentes avec cet objectif, que l'utilisateur pourrait ajouter à sa liste de tâches.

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
