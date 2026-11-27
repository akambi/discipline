import type { Href } from 'expo-router';
import { fetchProfils, OnboardingStep, updateMe } from './api';

// Onboarding 1.5.0 (spec §1) : promesse → entretien → 3 premières priorités →
// (paywall) → capture. L'étape est gardée sur le serveur
// (discipline_users.onboardingStep) pour reprendre au bon endroit.

// Reprise vérifiée au plus une fois par lancement : « Plus tard » ou quitter
// l'entretien renvoie aux onglets sans boucle ; l'onboarding reprendra au
// prochain lancement.
let resumeChecked = false;
export function onboardingResumeDone() { return resumeChecked; }
export function markOnboardingResumeDone() { resumeChecked = true; }

export function setOnboardingStep(step: OnboardingStep) {
  return updateMe({ onboardingStep: step }).catch(() => {});
}

/** Écran où reprendre l'onboarding, ou null s'il est terminé. */
export async function onboardingRoute(step: OnboardingStep | undefined): Promise<Href | null> {
  switch (step) {
    case 'promesse':  return '/(onboarding)/welcome';
    case 'entretien': return { pathname: '/clarifier', params: { mode: 'onboarding', from: 'onboarding' } };
    case 'priorites': {
      const actives = (await fetchProfils().catch(() => ({ profils: [] }))).profils.filter(p => p.actif);
      const profil = actives.sort((a, b) => (a.priorite ?? 99) - (b.priorite ?? 99))[0];
      return profil
        ? { pathname: '/(onboarding)/priorites', params: { profilId: profil.profilId } }
        : { pathname: '/clarifier', params: { mode: 'onboarding', from: 'onboarding' } };
    }
    case 'capture':   return '/(onboarding)/capture';
    default:          return null;
  }
}
