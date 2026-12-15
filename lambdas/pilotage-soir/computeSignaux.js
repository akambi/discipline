const Anthropic = require('@anthropic-ai/sdk');
const { goalForPrompt, contexteBlock } = require('./goalContext');

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

// Champs d'une tâche utiles au classement (jamais userId ni champs techniques).
function taskForPrompt(t) {
  const out = { taskId: t.taskId, content: t.content, category: t.category, profilLie: t.profilLie ?? null };
  if (t.deadline) out.deadline = t.deadline;
  if (t.nonNegociableLie) out.nonNegociableLie = t.nonNegociableLie;
  if (t.reconduire) out.reconduire = true;
  if (t.createdAt) out.createdAt = t.createdAt;
  return out;
}

// Règles du champ "question" (lu tel quel dans la notification de midi).
// 1.6.0 : en anglais pour un utilisateur anglophone ; texte français inchangé.
function questionRules(langue) {
  if (langue === 'en') {
    return `Règles pour le champ "question" (en anglais) :
- Courte, directe, en anglais
- Formulation Oui/Non (commence par "Did you" ou "Have you")
- Nomme la tâche concrètement (jamais "your critical task")
- Exemple : si content est "Send the Allaux invoice before 10am tomorrow", question est "Did you send the Allaux invoice?"
- Le champ "raison" est aussi rédigé en anglais.`;
  }
  return `Règles pour le champ "question" :
- Courte, directe, en français
- Formulation Oui/Non (commence par "As-tu" ou "Est-ce que tu as")
- Nomme la tâche concrètement (jamais "ta tâche critique")
- Exemple : si content est "Envoyer la facture Allaux avant demain 10h", question est "As-tu envoyé la facture Allaux ?"`;
}

// 1.5.0 : réalisations transmises par goalForPrompt (titre concret, échéance,
// obstacle principal, levier) ; les tâches qui agissent sur l'obstacle ou le
// levier de la réalisation dominante passent en premier. Modèle inchangé.
async function computeSignaux(profilDominant, profilSecondaire, tasksActives, contexte = null) {
  const dominant   = goalForPrompt(profilDominant);
  const secondaire = profilSecondaire ? goalForPrompt(profilSecondaire) : null;
  const secondaireBlock = secondaire
    ? `- Réalisation secondaire (priorité 2) : ${JSON.stringify(secondaire)}`
    : '- Pas de réalisation secondaire active';

  const prompt = `Tu es un coach de priorisation comportementale. L'utilisateur a les réalisations actives suivantes :
- Réalisation dominante (priorité 1) : ${JSON.stringify(dominant)}
${secondaireBlock}

Règles de priorisation, dans cet ordre :
1. Les tâches avec reconduire:true passent en premier, en signal critique.
2. Les tâches qui agissent directement sur l'obstacle principal ou le levier de la réalisation dominante.
3. Les tâches avec une échéance dans les 48 heures suivantes.
4. Les tâches qui agissent sur l'obstacle ou le levier de la réalisation secondaire.
5. À importance égale, la réalisation dont l'échéance est la plus proche passe devant.
6. Les tâches admin sans lien avec une réalisation sont déprioritisées, sauf échéance imminente.
Les non-négociables, s'il y en a, comptent comme l'obstacle de leur réalisation.

Sélectionne les 3 tâches les plus importantes pour demain.
Pour chaque tâche, attribue un signal :
- critique : agit sur l'obstacle ou le levier de la réalisation dominante, OU échéance < 48h, OU reconduire:true
- important : agit sur la réalisation secondaire, OU impact financier élevé
- opportunite : action rapide à fort levier, pas urgente

Réponds UNIQUEMENT en JSON (tableau de 3 éléments) :
[
  {
    "taskId": "...",
    "content": "...",
    "signal": "critique|important|opportunite",
    "raison": "...",
    "profilLie": "...",
    "nonNegociableLie": "...",
    "question": "As-tu [action concrète] ?"
  }
]

Règles pour le champ "raison" : une phrase courte qui nomme l'obstacle ou le levier visé quand la tâche agit dessus. Si la tâche porte sur un dispositif public (ex. CELIAPP, RAP, une aide), ne donne ni montant, ni plafond, ni avantage fiscal : dis seulement en quoi elle sert le levier, sans conseil financier personnalisé.

${questionRules(contexte?.langue)}${contexteBlock(contexte)}

Tâches actives : ${JSON.stringify(tasksActives.map(taskForPrompt))}`;

  const response = await client.messages.create({
    model: 'claude-sonnet-4-6',
    max_tokens: 1024,
    system: 'Tu es un coach de priorisation comportementale. Réponds uniquement en JSON valide, sans markdown, sans explication.',
    messages: [{ role: 'user', content: prompt }],
  });

  const text = response.content[0].text.trim();
  const match = text.match(/\[[\s\S]*\]/);
  if (!match) throw new Error(`Réponse Claude invalide : ${text}`);
  const signaux = JSON.parse(match[0]);
  return signaux.slice(0, 3);
}

module.exports = { computeSignaux, taskForPrompt, questionRules };
