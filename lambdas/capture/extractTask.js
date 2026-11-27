const Anthropic = require('@anthropic-ai/sdk');
const { goalForPrompt, contexteBlock } = require('./goalContext');

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

// 1.5.0 : réalisations transmises par goalForPrompt ; une tâche qui agit sur
// l'obstacle ou le levier d'une réalisation y est rattachée même si elle ne
// la nomme pas. La date du jour rend les échéances relatives justes.
// Modèle inchangé.
async function extractTask(content, profilsActifs, contexte = null) {
  const goals = profilsActifs.map(p => goalForPrompt(p));
  const prompt = `Tu es un assistant de coaching comportemental. Voici une tâche capturée vocalement : "${content}"
Voici les réalisations actives de l'utilisateur (titre, échéance, obstacle principal, levier, et règles non négociables éventuelles) :
${JSON.stringify(goals, null, 2)}
Rattache la tâche à une réalisation (profilLie) si elle la fait avancer, y compris quand elle agit sur son obstacle principal ou son levier sans la nommer. Sinon, null.${contexteBlock(contexte)}

Réponds UNIQUEMENT en JSON :
{
  "category": "admin|revenu|projet|personnel",
  "deadline": "YYYY-MM-DD ou null",
  "profilLie": "profilId ou null",
  "nonNegociableLie": "texte exact de la règle concernée ou null"
}`;

  const response = await client.messages.create({
    model: 'claude-sonnet-4-6',
    max_tokens: 256,
    system: 'Tu es un assistant de coaching comportemental. Réponds uniquement en JSON valide, sans markdown, sans explication.',
    messages: [{ role: 'user', content: prompt }],
  });

  const text = response.content[0].text.trim();
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) throw new Error(`Réponse Claude invalide : ${text}`);
  const extracted = JSON.parse(match[0]);
  // Échéance passée (date mal déduite) : ignorée plutôt qu'enregistrée.
  if (contexte?.date_du_jour && typeof extracted.deadline === 'string' && extracted.deadline < contexte.date_du_jour) {
    extracted.deadline = null;
  }
  return extracted;
}

module.exports = { extractTask };
