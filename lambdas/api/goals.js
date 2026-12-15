'use strict';

// RedSignal 1.5.0 — réalisations clarifiées, entretien de clarification,
// premières priorités, revue hebdomadaire, cartes de décrochage.
// Spec : docs/spec-clarification-realisations.md.
//
// Les dépendances communes (client DynamoDB, respond, utilitaires de date)
// viennent de index.js par createGoals(deps), pour garder un seul client et
// les mêmes conventions.

const { QueryCommand, GetCommand, UpdateCommand, PutCommand } = require('@aws-sdk/lib-dynamodb');
const { v4: uuidv4 } = require('uuid');
const clarify = require('./clarify');
const { contexteLocal } = require('./goalContext');
const { userLanguage } = require('./i18n');

const TABLE_CLARIFICATIONS = process.env.TABLE_CLARIFICATIONS || 'discipline_clarifications';

const MAX_PROFILS_ACTIFS     = 2;
const MAX_CLARIFICATIONS_JOUR = 5;
const MAX_APPELS_IA_ENTRETIEN = 6;
const CLARIFICATION_TTL_S    = 7 * 86400;
const MAX_VERSIONS           = 20;
const RITUEL_JOURNAL_JOURS   = 14;

const MODES          = new Set(['onboarding', 'nouvelle', 'preciser', 'verification', 'obstacle']);
const MODES_CREATION = new Set(['onboarding', 'nouvelle']);
const STATUSES       = new Set(['active', 'en_pause', 'accomplie']);
const DRIFT_ACTIONS  = new Set(['continue', 'modify', 'pause']);
const ONBOARDING_STEPS = ['promesse', 'entretien', 'priorites', 'capture', 'termine'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const HORS_SUJET_QUESTION = {
  fr: "Je suis là pour t'aider à préciser un objectif personnel. Qu'est-ce que tu veux accomplir ?",
  en: "I'm here to help you sharpen a personal goal. What do you want to achieve?",
};

function statusOf(p) {
  if (STATUSES.has(p.status)) return p.status;
  return p.actif === false ? 'en_pause' : 'active';
}

// title || nom || objectifEmotionnel : seulement pour les réalisations écrites
// avant la 1.5.0 et pas encore migrées (dynamo/evaluate-clarity.js pose title).
function publicProfil(p) {
  return { ...p, status: statusOf(p), title: p.title || p.nom || p.objectifEmotionnel || '' };
}

function str(v, max) {
  return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

function versionOf(p, source, extra = {}) {
  return {
    title: p.title || p.nom || '', mainObstacle: p.mainObstacle || p.contrainte || '',
    lever: p.lever || '', deadline: p.deadline || null, date: new Date().toISOString(), source, ...extra,
  };
}

function withVersion(p, version) {
  return [...(Array.isArray(p.versions) ? p.versions : []), version].slice(-MAX_VERSIONS);
}

function log(event, userId, props = {}) {
  console.log(JSON.stringify({ type: 'analytics', event, userId, ts: new Date().toISOString(), origin: 'server', ...props }));
}

function parseBody(event) {
  try {
    return typeof event.body === 'string' ? JSON.parse(event.body) : (event.body || {});
  } catch {
    return null;
  }
}

function segment(event, fromEnd) {
  const segments = (event.path || event.rawPath || '').split('/').filter(Boolean);
  return segments[segments.length - 1 - fromEnd];
}

function createGoals({ ddb, respond, tables, getProfils, getUserItem, isPremium, slugify, getLocalDateString, rituelDays, localDateOf, getAllTasks, touchTasksUpdatedAt }) {
  const { TABLE_PROFILS, TABLE_USERS, TABLE_TASKS, TABLE_SIGNAUX } = tables;

  const premiumRequired = () => respond(402, { error: 'Fonction réservée à Premium', code: 'premium_required' });

  async function getProfil(userId, profilId) {
    const res = await ddb.send(new GetCommand({ TableName: TABLE_PROFILS, Key: { userId, profilId } }));
    return res.Item || null;
  }

  // Évaluation de clarté : jamais bloquante (null si l'IA ne répond pas).
  async function safeClarity(fields, userId) {
    try {
      return (await clarify.evaluateClarity(fields)).clarity;
    } catch (e) {
      console.error(JSON.stringify({ type: 'clarity_eval_failed', userId, error: `${e.name}: ${e.message}` }));
      return null;
    }
  }

  // Les réalisations actives gardent des priorités 1, 2 consécutives.
  async function recomputePriorites(userId) {
    const actives = (await getProfils(userId))
      .filter(p => p.actif === true)
      .sort((a, b) => (a.priorite ?? 99) - (b.priorite ?? 99));
    for (const [i, p] of actives.entries()) {
      if (p.priorite === i + 1) continue;
      await ddb.send(new UpdateCommand({
        TableName: TABLE_PROFILS, Key: { userId, profilId: p.profilId },
        UpdateExpression: 'SET priorite = :p', ExpressionAttributeValues: { ':p': i + 1 },
      }));
    }
  }

  async function uniqueProfilId(userId, title) {
    const base = slugify(title) || `profil_${Date.now()}`;
    const existing = new Set((await getProfils(userId)).map(p => p.profilId));
    if (!existing.has(base)) return base;
    for (let i = 2; i < 100; i++) if (!existing.has(`${base}_${i}`)) return `${base}_${i}`;
    return `${base}_${Date.now()}`;
  }

  // ─── POST /profils — réalisation saisie sans entretien (« Remplir moi-même ») ─

  async function handleCreateProfils(event, userId) {
    const body = parseBody(event);
    if (!body) return respond(400, { error: 'Corps JSON invalide' });
    const { profils: nouveaux } = body;
    if (!Array.isArray(nouveaux) || nouveaux.length === 0) {
      return respond(400, { error: 'profils (tableau non vide) requis' });
    }
    if (nouveaux.some(p => !p || !str(p.title, 90))) {
      return respond(400, { error: 'Chaque réalisation doit avoir un "title" non vide' });
    }
    if (nouveaux.some(p => p.deadline != null && !(typeof p.deadline === 'string' && DATE_RE.test(p.deadline)))) {
      return respond(400, { error: 'deadline doit être AAAA-MM-JJ ou null' });
    }

    const existants = await getProfils(userId);
    const actifs    = existants.filter(p => p.actif);
    if (actifs.length + nouveaux.length > MAX_PROFILS_ACTIFS) {
      return respond(400, {
        error: `Max ${MAX_PROFILS_ACTIFS} réalisations actives. ${actifs.length} déjà active(s), ${nouveaux.length} demandée(s).`,
        code: 'max_actives',
      });
    }
    const user = await getUserItem(userId);
    const today = getLocalDateString(user?.timezone || 'America/Montreal');
    if (nouveaux.some(p => p.deadline && p.deadline < today)) return respond(400, { error: 'Échéance déjà passée', code: 'deadline_passee' });

    let nextPriorite = actifs.reduce((max, p) => Math.max(max, p.priorite || 0), 0) + 1;
    const now = new Date().toISOString();
    const items = [];
    for (const p of nouveaux) {
      const title = str(p.title, 90);
      const mainObstacle = str(p.mainObstacle, 200);
      const item = {
        userId, profilId: await uniqueProfilId(userId, title), title,
        why: str(p.why, 300), lever: str(p.lever, 200),
        actif: true, status: 'active', nonNegociables: [], priorite: nextPriorite++, createdAt: now,
      };
      if (p.deadline) item.deadline = p.deadline;
      // contrainte / contrainteDate : fraîcheur de l'obstacle (pilotage-soir).
      if (mainObstacle) Object.assign(item, { mainObstacle, contrainte: mainObstacle, contrainteDate: now });
      const clarity = await safeClarity(item, userId);
      if (clarity) Object.assign(item, { clarity, clarityBefore: clarity, clarityEvaluatedAt: now });
      item.versions = [versionOf(item, 'creation')];
      items.push(item);
    }
    for (const item of items) await ddb.send(new PutCommand({ TableName: TABLE_PROFILS, Item: item }));
    return respond(200, { success: true, profils: items.map(publicProfil) });
  }

  // ─── PATCH /profils/:id — { status } ou champs de la réalisation ──────────

  async function setStatus(userId, profil, status) {
    const current = statusOf(profil);
    if (current === status) return null;
    if (status === 'active') {
      const autres = (await getProfils(userId)).filter(p => p.actif && p.profilId !== profil.profilId);
      if (autres.length >= MAX_PROFILS_ACTIFS) {
        return respond(400, { error: `Max ${MAX_PROFILS_ACTIFS} profils actifs autorisés.`, code: 'max_actives' });
      }
    }
    const now = new Date().toISOString();
    const set = ['#st = :st', 'actif = :a'];
    const values = { ':st': status, ':a': status === 'active', ':uid': userId };
    if (status === 'en_pause')  { set.push('pausedAt = :now');   values[':now'] = now; }
    if (status === 'accomplie') { set.push('achievedAt = :now'); values[':now'] = now; }
    if (status === 'active') {
      // Réactivée en dernière position.
      const actives = (await getProfils(userId)).filter(p => p.actif && p.profilId !== profil.profilId);
      set.push('priorite = :prio');
      values[':prio'] = actives.reduce((m, p) => Math.max(m, p.priorite || 0), 0) + 1;
    }
    await ddb.send(new UpdateCommand({
      TableName: TABLE_PROFILS, Key: { userId, profilId: profil.profilId },
      ConditionExpression: 'userId = :uid',
      UpdateExpression: `SET ${set.join(', ')}`,
      ExpressionAttributeNames: { '#st': 'status' },
      ExpressionAttributeValues: values,
    }));
    await recomputePriorites(userId);
    log({ en_pause: 'goal_paused', accomplie: 'goal_achieved', active: 'goal_reactivated' }[status], userId);
    return null;
  }

  async function handlePatchProfil(event, userId) {
    const profilId = segment(event, 0);
    if (!profilId) return respond(400, { error: 'profilId requis' });
    const body = parseBody(event);
    if (!body) return respond(400, { error: 'Corps JSON invalide' });

    const profil = await getProfil(userId, profilId);
    if (!profil) return respond(404, { error: 'Profil introuvable' });

    if (body.status !== undefined) {
      const status = body.status;
      if (!STATUSES.has(status)) return respond(400, { error: 'status doit être active, en_pause ou accomplie' });
      const err = await setStatus(userId, profil, status);
      if (err) return err;
      return respond(200, { success: true, profilId, actif: status === 'active', status });
    }

    // Modification des champs (Réglages › Modifier).
    const FIELDS = { title: 90, why: 300, mainObstacle: 200, lever: 200 };
    const changes = {};
    for (const [k, max] of Object.entries(FIELDS)) {
      if (body[k] === undefined) continue;
      if (typeof body[k] !== 'string') return respond(400, { error: `${k} doit être une chaîne` });
      changes[k] = str(body[k], max);
    }
    if (body.deadline !== undefined) {
      if (body.deadline !== null && !(typeof body.deadline === 'string' && DATE_RE.test(body.deadline))) {
        return respond(400, { error: 'deadline doit être AAAA-MM-JJ ou null' });
      }
      changes.deadline = body.deadline;
    }
    if (Object.keys(changes).length === 0) return respond(400, { error: 'status ou champs de la réalisation requis' });
    if (changes.title === '') return respond(400, { error: 'title ne peut pas être vide' });

    const before = publicProfil(profil);
    // Réalisation non clarifiée : la contrainte tient lieu d'obstacle.
    if (before.mainObstacle === undefined && profil.contrainte) before.mainObstacle = profil.contrainte;
    const norm = v => (v === undefined || v === null ? '' : v);
    const changed = Object.entries(changes).filter(([k, v]) => norm(before[k]) !== norm(v));
    if (changed.length === 0) return respond(200, { success: true, profil: before, clarity: profil.clarity || null });
    // Nouvelle échéance : jamais dans le passé (une échéance passée inchangée reste acceptée).
    if (changed.some(([k, v]) => k === 'deadline' && v)) {
      const user = await getUserItem(userId);
      if (changes.deadline < getLocalDateString(user?.timezone || 'America/Montreal')) {
        return respond(400, { error: 'Échéance déjà passée', code: 'deadline_passee' });
      }
    }

    const next = { ...profil, ...changes };
    const now  = new Date().toISOString();
    const textChanged = changed.some(([k]) => k !== 'why');
    const clarity = textChanged
      ? await safeClarity({ title: next.title, mainObstacle: next.mainObstacle, lever: next.lever, deadline: next.deadline }, userId)
      : (profil.clarity || null);

    // Noms d'attributs toujours échappés (#n0…) : aucun conflit avec les mots réservés DynamoDB.
    const set = [];
    const remove = [];
    const names = {};
    const values = { ':uid': userId };
    let i = 0;
    const put = (attr, val) => { const n = `#n${i}`, v = `:v${i++}`; names[n] = attr; values[v] = val; set.push(`${n} = ${v}`); };
    put('versions', withVersion(profil, versionOf(next, 'modification')));
    for (const [k, v] of changed) {
      if (k === 'deadline' && v === null) { const n = `#n${i++}`; names[n] = 'deadline'; remove.push(n); continue; }
      put(k, v);
    }
    if (changes.mainObstacle !== undefined) {
      put('contrainte', changes.mainObstacle); put('contrainteDate', now); put('besoinConfirmationContrainte', false);
    }
    if (clarity && textChanged) { put('clarity', clarity); put('clarityEvaluatedAt', now); }

    await ddb.send(new UpdateCommand({
      TableName: TABLE_PROFILS, Key: { userId, profilId },
      ConditionExpression: 'userId = :uid',
      UpdateExpression: `SET ${set.join(', ')}${remove.length ? ` REMOVE ${remove.join(', ')}` : ''}`,
      ExpressionAttributeNames: names,
      ExpressionAttributeValues: values,
    }));
    if (textChanged) log('clarity_check_on_edit', userId, { clarity });
    const updated = await getProfil(userId, profilId);
    return respond(200, { success: true, profil: publicProfil(updated), clarity });
  }

  // ─── PATCH /profils/:id/contrainte (écran « Ta situation a-t-elle changé ? ») ─

  async function handlePatchContrainte(event, userId) {
    const profilId = segment(event, 1);
    if (!profilId) return respond(400, { error: 'profilId requis' });
    const body = parseBody(event);
    if (!body) return respond(400, { error: 'Corps JSON invalide' });
    const { contrainte } = body;
    if (typeof contrainte !== 'string') return respond(400, { error: 'contrainte (chaîne, peut être vide) requise' });

    const profil = await getProfil(userId, profilId);
    if (!profil) return respond(404, { error: 'Profil introuvable' });

    const now = new Date().toISOString();
    const value = contrainte.trim();
    const changed = value !== (profil.contrainte || '');
    const clarity = changed
      ? await safeClarity({ title: profil.title || profil.nom, mainObstacle: value, lever: profil.lever, deadline: profil.deadline }, userId)
      : (profil.clarity || null);

    const set = ['contrainte = :c', 'contrainteDate = :d', 'besoinConfirmationContrainte = :f', 'mainObstacle = :c'];
    const values = { ':c': value, ':d': now, ':f': false };
    if (changed) {
      set.push('versions = :v'); values[':v'] = withVersion(profil, versionOf({ ...profil, mainObstacle: value }, 'modification'));
      if (clarity) { set.push('clarity = :cl', 'clarityEvaluatedAt = :d'); values[':cl'] = clarity; }
    }
    await ddb.send(new UpdateCommand({
      TableName: TABLE_PROFILS, Key: { userId, profilId },
      ConditionExpression: 'attribute_exists(userId)',
      UpdateExpression: `SET ${set.join(', ')}`,
      ExpressionAttributeValues: values,
    }));
    if (changed) log('clarity_check_on_edit', userId, { clarity });
    return respond(200, { success: true, profilId, contrainte: value, contrainteDate: now, clarity });
  }

  // ─── Cartes : décrochage et invitation à préciser ─────────────────────────

  async function handleDriftAction(event, userId) {
    const profilId = segment(event, 1);
    const body = parseBody(event);
    if (!body || !DRIFT_ACTIONS.has(body.action)) return respond(400, { error: 'action : continue, modify ou pause' });
    const profil = await getProfil(userId, profilId);
    if (!profil) return respond(404, { error: 'Profil introuvable' });
    await ddb.send(new UpdateCommand({
      TableName: TABLE_PROFILS, Key: { userId, profilId },
      UpdateExpression: 'SET driftCardAt = :now REMOVE driftCard',
      ExpressionAttributeValues: { ':now': new Date().toISOString() },
    }));
    log('drift_card_action', userId, { action: body.action, signaux: profil.driftCard?.signaux || [] });
    if (body.action === 'pause') {
      const err = await setStatus(userId, profil, 'en_pause');
      if (err) return err;
    }
    return respond(200, { success: true, profilId, action: body.action });
  }

  async function handleInvitationVue(event, userId) {
    const profilId = segment(event, 1);
    try {
      await ddb.send(new UpdateCommand({
        TableName: TABLE_PROFILS, Key: { userId, profilId },
        ConditionExpression: 'attribute_exists(userId)',
        UpdateExpression: 'SET invitationPreciserVueAt = :now',
        ExpressionAttributeValues: { ':now': new Date().toISOString() },
      }));
    } catch (e) {
      if (e.name === 'ConditionalCheckFailedException') return respond(404, { error: 'Profil introuvable' });
      throw e;
    }
    return respond(200, { success: true, profilId });
  }

  // ─── Entretien de clarification ───────────────────────────────────────────

  async function getSession(userId, clarificationId) {
    const res = await ddb.send(new GetCommand({ TableName: TABLE_CLARIFICATIONS, Key: { userId, clarificationId } }));
    return res.Item || null;
  }

  function sessionView(s) {
    return { clarificationId: s.clarificationId, mode: s.mode, profilId: s.profilId || null, statut: s.statut, tour: s.dernierTour || null };
  }

  // Compteur d'entretiens démarrés par jour local (écriture optimiste).
  async function takeDailySlot(user, today) {
    const cur = user.clarificationsJour;
    const count = cur && cur.date === today ? cur.count : 0;
    if (count >= MAX_CLARIFICATIONS_JOUR) return false;
    try {
      await ddb.send(new UpdateCommand({
        TableName: TABLE_USERS, Key: { userId: user.userId },
        UpdateExpression: 'SET clarificationsJour = :next',
        ConditionExpression: cur ? 'clarificationsJour = :cur' : 'attribute_not_exists(clarificationsJour)',
        ExpressionAttributeValues: { ':next': { date: today, count: count + 1 }, ...(cur ? { ':cur': cur } : {}) },
      }));
      return true;
    } catch (e) {
      if (e.name === 'ConditionalCheckFailedException') return false;
      throw e;
    }
  }

  // Appel IA d'un tour. hors_sujet devient une relance standard ; detresse arrête l'entretien.
  async function runTurn(session, reponse, timezone, language = 'fr') {
    const result = await clarify.nextTurn({
      mode: session.mode, relancesFaites: session.nbRelances, echanges: session.echanges,
      reponse, champsConnus: session.champsConnus || null, timezone, language,
    });
    let tour = result.tour;
    const max = session.mode === 'verification' || session.mode === 'obstacle' ? 2 : clarify.MAX_RELANCES;
    if (tour.type === 'hors_sujet') {
      tour = session.nbRelances < max
        ? { type: 'question', numero: session.nbRelances + 1, question: HORS_SUJET_QUESTION[language] || HORS_SUJET_QUESTION.fr, options: [], cible: 'resultat', clarity: 'vague' }
        : { type: 'hors_sujet' };
    }
    return tour;
  }

  function iaError(e, userId, clarificationId) {
    console.error(JSON.stringify({ type: 'clarification_ia_error', userId, clarificationId, error: `${e.name}: ${e.message}` }));
    return respond(502, {
      error: "Je n'ai pas pu analyser ta réponse. Réessaie dans un instant.",
      code: e.code === 'refusal' ? 'ia_refus' : 'ia_indisponible',
    });
  }

  async function saveTurn(session, tour, extra = {}) {
    const statut = tour.type === 'detresse' ? 'detresse' : tour.type === 'hors_sujet' ? 'abandonnee' : 'en_cours';
    const next = {
      ...session, ...extra, dernierTour: tour, statut,
      nbRelances: session.nbRelances + (tour.type === 'question' ? 1 : 0),
      updatedAt: new Date().toISOString(),
    };
    await ddb.send(new PutCommand({ TableName: TABLE_CLARIFICATIONS, Item: next }));
    if (tour.type === 'question') {
      log('clarification_question_asked', session.userId, { n: tour.numero, cible: tour.cible, options: (tour.options || []).length > 0, mode: session.mode });
    }
    return next;
  }

  async function handleStartClarification(event, userId) {
    const body = parseBody(event);
    if (!body) return respond(400, { error: 'Corps JSON invalide' });
    const mode = body.mode;
    if (!MODES.has(mode)) return respond(400, { error: 'mode inconnu' });
    const rawInput = str(body.rawInput, 2000);
    if (rawInput.length < 3) return respond(400, { error: 'Réponse trop courte' });

    const user = await getUserItem(userId);
    if (!user) return respond(404, { error: 'Utilisateur introuvable' });
    const premium  = isPremium(user);
    const profils  = await getProfils(userId);
    const timezone = user.timezone || 'America/Montreal';

    // Accès (§6) : seul l'entretien d'onboarding, sans réalisation existante, est gratuit.
    let gratuit = false;
    if (!premium) {
      if (mode !== 'onboarding') return premiumRequired();
      if (user.freeClarificationId) {
        const previous = await getSession(userId, user.freeClarificationId);
        if (previous && previous.statut === 'en_cours') return respond(200, sessionView(previous));
        return premiumRequired();
      }
      if (profils.length > 0) return premiumRequired();
      gratuit = true;
    }

    let profil = null;
    if (MODES_CREATION.has(mode)) {
      if (profils.filter(p => p.actif).length >= MAX_PROFILS_ACTIFS) {
        return respond(400, { error: 'Tu as déjà 2 réalisations actives. Mets-en une en pause pour en ajouter une.', code: 'max_actives' });
      }
    } else {
      profil = profils.find(p => p.profilId === body.profilId) || null;
      if (!profil) return respond(404, { error: 'Profil introuvable' });
    }

    const today = getLocalDateString(timezone);
    if (!(await takeDailySlot(user, today))) {
      return respond(429, { error: 'Tu as fait le tour pour aujourd\'hui. On reprend demain ?', code: 'limite_jour' });
    }

    const now = new Date().toISOString();
    const session = {
      userId, clarificationId: uuidv4(), mode, profilId: profil?.profilId || null,
      rawInput, echanges: [], nbRelances: 0, nbAppelsIA: 1, statut: 'en_cours',
      champsConnus: profil ? {
        titre: profil.title || profil.nom, pourquoi: profil.why || '', echeance: profil.deadline || '',
        obstacle: profil.mainObstacle || profil.contrainte || '', levier: profil.lever || '',
      } : null,
      createdAt: now, ttl: Math.floor(Date.now() / 1000) + CLARIFICATION_TTL_S,
    };

    let tour;
    try {
      tour = await runTurn(session, rawInput, timezone, userLanguage(user));
    } catch (e) {
      return iaError(e, userId, session.clarificationId);
    }
    session.clarityInitiale = tour.clarity || null;
    session.lastTourId = 'start';
    const saved = await saveTurn(session, tour);
    if (gratuit) {
      await ddb.send(new UpdateCommand({
        TableName: TABLE_USERS, Key: { userId },
        UpdateExpression: 'SET freeClarificationId = :id',
        ExpressionAttributeValues: { ':id': session.clarificationId },
      }));
    }
    log('clarification_started', userId, { mode, clarity: session.clarityInitiale });
    if (profil) log('clarity_before', userId, { clarity: profil.clarity || null, mode });
    return respond(200, sessionView(saved));
  }

  async function handleClarificationAnswer(event, userId) {
    const clarificationId = segment(event, 1);
    const body = parseBody(event);
    if (!body) return respond(400, { error: 'Corps JSON invalide' });
    const session = await getSession(userId, clarificationId);
    if (!session) return respond(404, { error: 'Entretien introuvable' });
    if (body.tourId && body.tourId === session.lastTourId) return respond(200, sessionView(session)); // renvoi
    if (session.statut !== 'en_cours' || session.dernierTour?.type !== 'question') {
      return respond(409, { error: 'Aucune question en attente', ...sessionView(session) });
    }
    if (session.nbAppelsIA >= MAX_APPELS_IA_ENTRETIEN) return respond(429, { error: 'Limite de cet entretien atteinte', code: 'limite_entretien' });

    const reponse = body.passer === true
      ? '(La personne préfère passer cette question.)'
      : str(body.option || body.texte, 2000);
    if (!reponse) return respond(400, { error: 'texte, option ou passer requis' });

    const user = await getUserItem(userId);
    const echanges = [...session.echanges, { question: session.dernierTour.question, reponse }];
    const pending = { ...session, echanges, nbAppelsIA: session.nbAppelsIA + 1 };
    let tour;
    try {
      tour = await runTurn(pending, reponse, user?.timezone, userLanguage(user));
    } catch (e) {
      await ddb.send(new PutCommand({ TableName: TABLE_CLARIFICATIONS, Item: { ...session, nbAppelsIA: pending.nbAppelsIA } }));
      return iaError(e, userId, clarificationId);
    }
    const saved = await saveTurn(pending, tour, { lastTourId: body.tourId || uuidv4() });
    return respond(200, sessionView(saved));
  }

  async function handleGetClarification(event, userId) {
    const session = await getSession(userId, segment(event, 0));
    if (!session) return respond(404, { error: 'Entretien introuvable' });
    return respond(200, sessionView(session));
  }

  function readSynthese(s) {
    if (!s || typeof s !== 'object') return null;
    const out = {
      title: str(s.title, 90), why: str(s.why, 300), mainObstacle: str(s.mainObstacle, 200), lever: str(s.lever, 200),
      deadline: typeof s.deadline === 'string' && DATE_RE.test(s.deadline) ? s.deadline : null,
    };
    return out.title ? out : null;
  }

  async function handleValidateClarification(event, userId) {
    const clarificationId = segment(event, 1);
    const body = parseBody(event);
    if (!body) return respond(400, { error: 'Corps JSON invalide' });
    const session = await getSession(userId, clarificationId);
    if (!session) return respond(404, { error: 'Entretien introuvable' });
    if (session.statut === 'validee') return respond(409, { error: 'Entretien déjà validé', profilId: session.profilId });
    if (session.statut !== 'en_cours') return respond(409, { error: 'Entretien terminé' });

    const synthese = readSynthese(body.synthese);
    if (!synthese) return respond(400, { error: 'synthese.title requis' });
    if (synthese.deadline) {
      const user = await getUserItem(userId);
      if (synthese.deadline < getLocalDateString(user?.timezone || 'America/Montreal')) {
        return respond(400, { error: 'Échéance déjà passée', code: 'deadline_passee' });
      }
    }

    const proposee = session.dernierTour?.type === 'synthese' ? session.dernierTour.synthese : null;
    const corrigee = body.corrigee === true || !proposee;
    const champsCorriges = proposee ? Object.keys(synthese).filter(k => (synthese[k] || '') !== (proposee[k] || '')) : Object.keys(synthese);
    const clarity = corrigee
      ? (await safeClarity(synthese, userId)) || session.dernierTour?.clarity || null
      : session.dernierTour.clarity;

    const now = new Date().toISOString();
    let profil;
    if (MODES_CREATION.has(session.mode)) {
      const profils = await getProfils(userId);
      const actifs  = profils.filter(p => p.actif);
      if (actifs.length >= MAX_PROFILS_ACTIFS) {
        return respond(400, { error: 'Tu as déjà 2 réalisations actives.', code: 'max_actives' });
      }
      profil = {
        userId, profilId: await uniqueProfilId(userId, synthese.title),
        title: synthese.title,
        why: synthese.why, mainObstacle: synthese.mainObstacle, lever: synthese.lever,
        contrainte: synthese.mainObstacle, contrainteDate: now, besoinConfirmationContrainte: false,
        clarity, clarityBefore: session.clarityInitiale || clarity, clarityEvaluatedAt: now, clarifiedAt: now,
        rawInput: session.rawInput, status: 'active', actif: true, nonNegociables: [],
        priorite: actifs.reduce((m, p) => Math.max(m, p.priorite || 0), 0) + 1, createdAt: now,
      };
      if (synthese.deadline) profil.deadline = synthese.deadline;
      profil.versions = [versionOf(profil, 'entretien')];
      await ddb.send(new PutCommand({ TableName: TABLE_PROFILS, Item: profil }));
    } else {
      const current = await getProfil(userId, session.profilId);
      if (!current) return respond(404, { error: 'Profil introuvable' });
      const fields = session.mode === 'obstacle'
        ? { mainObstacle: synthese.mainObstacle, lever: synthese.lever }
        : { title: synthese.title, why: synthese.why, mainObstacle: synthese.mainObstacle, lever: synthese.lever, deadline: synthese.deadline };
      profil = { ...current, ...fields };
      Object.assign(profil, {
        contrainte: profil.mainObstacle, contrainteDate: now, besoinConfirmationContrainte: false,
        clarity, clarityEvaluatedAt: now, clarifiedAt: now,
        rawInput: current.rawInput || session.rawInput,
        clarityBefore: current.clarityBefore || current.clarity || session.clarityInitiale || null,
      });
      if (!profil.deadline) delete profil.deadline;
      if (session.mode === 'obstacle') profil.lastReviewedAt = now;
      profil.versions = withVersion(current, versionOf(profil, 'entretien'));
      await ddb.send(new PutCommand({ TableName: TABLE_PROFILS, Item: profil }));
      log('clarity_after', userId, { clarity, avant: current.clarity || null, mode: session.mode });
    }

    await ddb.send(new PutCommand({
      TableName: TABLE_CLARIFICATIONS,
      Item: { ...session, statut: 'validee', profilId: profil.profilId, validatedAt: now },
    }));

    if (session.mode === 'onboarding') {
      await ddb.send(new UpdateCommand({
        TableName: TABLE_USERS, Key: { userId },
        UpdateExpression: 'SET onboardingStep = :s',
        ConditionExpression: 'attribute_not_exists(onboardingStep) OR onboardingStep <> :done',
        ExpressionAttributeValues: { ':s': 'priorites', ':done': 'termine' },
      })).catch(e => { if (e.name !== 'ConditionalCheckFailedException') throw e; });
    }

    log('clarification_completed', userId, { mode: session.mode, n: session.nbRelances, clarity, corrigee });
    if (corrigee && proposee) log('clarification_corrected', userId, { champs: champsCorriges });
    if (MODES_CREATION.has(session.mode)) log('clarity_after', userId, { clarity, avant: session.clarityInitiale || null, mode: session.mode });
    return respond(200, { success: true, profil: publicProfil(profil), clarity });
  }

  // ─── POST /onboarding/premieres-priorites ──────────────────────────────────

  async function handleFirstPriorities(event, userId) {
    const body = parseBody(event) || {};
    const user = await getUserItem(userId);
    if (!user) return respond(404, { error: 'Utilisateur introuvable' });
    const timezone = user.timezone || 'America/Montreal';
    const today = getLocalDateString(timezone);

    const existing = async () => {
      const res = await ddb.send(new GetCommand({ TableName: TABLE_SIGNAUX, Key: { userId, date: today } }));
      return respond(200, { date: today, signaux: res.Item?.signaux || [], deja: true });
    };
    if (user.firstPrioritiesAt) return existing();

    const profil = body.profilId
      ? await getProfil(userId, body.profilId)
      : (await getProfils(userId)).filter(p => p.actif).sort((a, b) => (a.priorite ?? 99) - (b.priorite ?? 99))[0];
    if (!profil) return respond(404, { error: 'Profil introuvable' });

    let actions;
    try {
      ({ actions } = await clarify.firstActions(publicProfil(profil), { timezone, pays: contexteLocal(timezone).pays || null, language: userLanguage(user) }));
    } catch (e) {
      console.error(JSON.stringify({ type: 'first_priorities_error', userId, error: `${e.name}: ${e.message}` }));
      return respond(502, { error: 'Tes priorités arrivent ce soir.', code: 'ia_indisponible' });
    }

    // Une seule fois par utilisateur (deux appels simultanés : le premier gagne).
    const now = new Date().toISOString();
    try {
      await ddb.send(new UpdateCommand({
        TableName: TABLE_USERS, Key: { userId },
        UpdateExpression: 'SET firstPrioritiesAt = :now',
        ConditionExpression: 'attribute_not_exists(firstPrioritiesAt)',
        ExpressionAttributeValues: { ':now': now },
      }));
    } catch (e) {
      if (e.name === 'ConditionalCheckFailedException') return existing();
      throw e;
    }

    const signaux = [];
    for (const a of actions) {
      const taskId = uuidv4();
      // Tâches ordinaires (modifiables et supprimables comme les autres) ;
      // `source` ne sert qu'à la mesure.
      await ddb.send(new PutCommand({
        TableName: TABLE_TASKS,
        Item: {
          userId, taskId, content: a.content, category: a.category, profilLie: profil.profilId,
          nonNegociableLie: null, statut: 'en_cours', createdAt: now, dateCompletion: null, deadline: null, source: 'onboarding',
        },
      }));
      signaux.push({ taskId, content: a.content, signal: a.signal, raison: a.raison, profilLie: profil.profilId, nonNegociableLie: null, question: a.question });
    }
    await ddb.send(new PutCommand({
      TableName: TABLE_SIGNAUX,
      Item: { userId, date: today, signaux, signauxInitiaux: signaux, source: 'onboarding', langue: userLanguage(user), createdAt: now },
    }));
    await touchTasksUpdatedAt(userId);
    log('first_priorities_generated', userId, { count: signaux.length });
    return respond(200, { date: today, signaux });
  }

  // ─── Revue hebdomadaire ───────────────────────────────────────────────────

  function weekdayOf(date) {
    return new Date(`${date}T12:00:00Z`).getUTCDay();
  }

  function addDays(date, n) {
    return new Date(Date.parse(`${date}T12:00:00Z`) + n * 86400e3).toISOString().slice(0, 10);
  }

  /** Revue de la semaine si `bilanDate` est le jour de revue de l'utilisateur, sinon null. */
  async function revueFor(user, bilanDate, tasks, timezone) {
    const jour = Number.isInteger(user?.jourRevue) ? user.jourRevue : 0;
    if (weekdayOf(bilanDate) !== jour) return null;
    const actives = (await getProfils(user.userId)).filter(p => p.actif).sort((a, b) => (a.priorite ?? 99) - (b.priorite ?? 99));
    if (actives.length === 0) return null;
    const debut = addDays(bilanDate, -6);
    return {
      semaine: { debut, fin: bilanDate },
      realisations: actives.map(p => ({
        profilId: p.profilId,
        title: p.title || p.nom || p.objectifEmotionnel || '',
        mainObstacle: p.mainObstacle || p.contrainte || '',
        tachesTerminees: tasks
          .filter(t => t.profilLie === p.profilId && t.statut === 'complete')
          .filter(t => { const d = localDateOf(t.dateCompletion, timezone); return d && d >= debut && d <= bilanDate; })
          .map(t => ({ taskId: t.taskId, content: t.content })),
      })),
    };
  }

  async function handlePostRevue(event, userId) {
    const body = parseBody(event);
    if (!body || !Array.isArray(body.realisations)) return respond(400, { error: 'realisations (tableau) requis' });
    const user = await getUserItem(userId);
    const timezone = user?.timezone || 'America/Montreal';
    const { bilanDate } = rituelDays(timezone);
    const tasks = await getAllTasks(userId);
    const now = new Date().toISOString();
    let count = 0;

    for (const r of body.realisations.slice(0, 5)) {
      const profil = r && typeof r.profilId === 'string' ? await getProfil(userId, r.profilId) : null;
      if (!profil) continue;
      const note = str(r.note, 300);
      const avance = tasks.some(t => t.profilLie === profil.profilId && t.statut === 'complete'
        && (localDateOf(t.dateCompletion, timezone) || '') >= addDays(bilanDate, -6));
      const set = ['lastReviewedAt = :now'];
      const values = { ':now': now };
      if (r.obstacleConfirme === true) {
        set.push('contrainteDate = :now', 'besoinConfirmationContrainte = :f');
        values[':f'] = false;
      }
      if (note || avance) set.push('lastProgressAt = :now');
      if (note) { set.push('versions = :v'); values[':v'] = withVersion(profil, versionOf(profil, 'revue', { note })); }
      await ddb.send(new UpdateCommand({
        TableName: TABLE_PROFILS, Key: { userId, profilId: profil.profilId },
        UpdateExpression: `SET ${set.join(', ')}`, ExpressionAttributeValues: values,
      }));
      count++;
    }
    return respond(200, { success: true, count });
  }

  // ─── Journal du rituel et recalculs (décrochage, §4 bis c) ─────────────────

  async function recordRituel(userId, date, value) {
    const user = await getUserItem(userId);
    if (!user) return;
    const journal = { ...(user.rituelJournal || {}) };
    if (journal[date] === 'termine' && value !== 'termine') return;
    journal[date] = value;
    const limite = addDays(date, -RITUEL_JOURNAL_JOURS);
    for (const d of Object.keys(journal)) if (d < limite) delete journal[d];
    await ddb.send(new UpdateCommand({
      TableName: TABLE_USERS, Key: { userId },
      UpdateExpression: 'SET rituelJournal = :j', ExpressionAttributeValues: { ':j': journal },
    }));
  }

  async function recordRecalcul(userId) {
    const user = await getUserItem(userId);
    if (!user) return;
    const limite = Date.now() - 7 * 86400e3;
    const recalculs = [...(Array.isArray(user.recalculs) ? user.recalculs : []), new Date().toISOString()]
      .filter(d => Date.parse(d) >= limite).slice(-20);
    await ddb.send(new UpdateCommand({
      TableName: TABLE_USERS, Key: { userId },
      UpdateExpression: 'SET recalculs = :r', ExpressionAttributeValues: { ':r': recalculs },
    }));
  }

  return {
    publicProfil, statusOf,
    handleCreateProfils, handlePatchProfil, handlePatchContrainte, handleDriftAction, handleInvitationVue,
    handleStartClarification, handleClarificationAnswer, handleGetClarification, handleValidateClarification,
    handleFirstPriorities, revueFor, handlePostRevue, recordRituel, recordRecalcul,
  };
}

module.exports = {
  createGoals, ONBOARDING_STEPS, MAX_CLARIFICATIONS_JOUR, MAX_APPELS_IA_ENTRETIEN, TABLE_CLARIFICATIONS,
};
